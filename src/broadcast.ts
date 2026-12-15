import {
  Color,
  formatMove,
  standardPieceName as name,
  PieceType as P,
  Position,
  reverseColor,
  Square,
  unpromotedPieceType,
} from 'tsshogi';
import type { Evaluation } from './analysis';
import { PERSONAS } from './commentary';
import { toSpokenShogiJapanese } from './pronunciation';
import { listLegalMoves, PIECE_VALUE } from './sanitizer';
import type { DialogueLine, PersonaId, SanitizedGameTimeline } from './types';

const side = (c: Color) => (c === Color.BLACK ? '先手' : '後手');
const at = (s: Square) => '１２３４５６７８９'[s.file - 1] + '一二三四五六七八九'[s.rank - 1];
const distance = (a: Square, b: Square) =>
  Math.max(Math.abs(a.file - b.file), Math.abs(a.rank - b.rank));
const pieceName = (p: P) =>
  p === P.PROM_PAWN
    ? 'と金'
    : p === P.ROOK
      ? '飛車'
      : p === P.LANCE
        ? '香車'
        : p === P.KNIGHT
          ? '桂馬'
          : name(p);

export function formations(pos: Position, c: Color) {
  const has = (file: number, rank: number, type: P) => {
    const p = pos.board.at(
      c === Color.BLACK ? new Square(file, rank) : new Square(10 - file, 10 - rank),
    );
    return p?.color === c && p.type === type;
  };
  const found: string[] = [];
  if (has(2, 8, P.KING) && has(3, 8, P.SILVER) && has(4, 9, P.GOLD)) found.push('美濃囲い');
  if (has(8, 8, P.KING) && has(7, 8, P.GOLD) && has(7, 7, P.SILVER) && has(6, 7, P.GOLD))
    found.push('金矢倉');
  if (has(7, 8, P.KING) && has(6, 8, P.SILVER) && has(5, 8, P.GOLD) && has(6, 9, P.GOLD))
    found.push('舟囲い');
  if (
    (has(9, 9, P.KING) && has(9, 8, P.LANCE) && has(8, 8, P.SILVER)) ||
    (has(1, 9, P.KING) && has(1, 8, P.LANCE) && has(2, 8, P.SILVER))
  )
    found.push('穴熊');
  for (const [file, label] of [
    [5, '中飛車'],
    [6, '四間飛車'],
    [7, '三間飛車'],
    [8, '向かい飛車'],
  ] as const) {
    if (has(file, 8, P.ROOK)) found.push(label);
  }
  return found;
}

export interface Frame {
  usi: string;
  sfenAfter: string;
  feature?: 'sidePawn' | 'mirror' | 'chase' | 'fork' | 'return';
  priorMove?: string;
  story?: [string, string];
  threat?: string;
  responses?: number;
  target?: string;
  capture?: string;
  promoted?: string;
  defense: boolean;
  move: string;
  explanation: string;
  important: boolean;
  check: boolean;
  mate: boolean;
  theme: string;
  end: string;
}

export function describeGame(game: SanitizedGameTimeline): Frame[] {
  const themes = new Map<string, string>();
  let opening = '';
  let lastCapture = false;
  let lastJoke = -10,
    mirrorCount = 0;
  const acquired = new Map<string, number>();
  let previousMove = '';
  return game.positions.slice(0, -1).map((entry, i) => {
    const before = Position.newBySFEN(entry.sfen)!;
    const pos = Position.newBySFEN(game.positions[i + 1].sfen)!;
    const m = before.createMoveByUSI(entry.nextActualMovesUsi[0])!;
    const move = formatMove(before, m);
    const c = m.color,
      who = side(c),
      other = reverseColor(c);
    const king = pos.board.findKing(other);
    const own = pos.board.findKing(c);
    const responses = pos.checked ? listLegalMoves(pos).length : undefined;
    const mate = responses === 0;
    let story: Frame['story'], threat: string | undefined;
    const handKey = who + unpromotedPieceType(m.pieceType);
    if (!(m.from instanceof Square)) {
      const since = acquired.get(handKey);
      if (since && (mate || i + 1 - since >= 4)) {
        const label = pieceName(m.pieceType);
        story = [
          label + 'を打つのは、ここでしたか。',
          since + '手目に手に入れた' + label + 'です。',
        ];
      }
      acquired.delete(handKey);
    }
    if (m.capturedPieceType) {
      const piece = unpromotedPieceType(m.capturedPieceType);
      if ([P.BISHOP, P.ROOK, P.GOLD, P.SILVER].includes(piece)) {
        if (before.hand(c).count(piece) === 0) acquired.set(who + piece, i + 1);
        else acquired.delete(who + piece);
      }
    }
    const drop = !(m.from instanceof Square);
    const last = i + 1 === game.totalPlies;
    const end = last
      ? mate
        ? who + 'の詰み勝ちです。'
        : game.ending === '投了' || game.ending === '時間切れ'
          ? side(other) + 'の' + game.ending + 'で、' + who + 'の勝ちです。'
          : game.ending
            ? '棋譜の終局理由は「' + game.ending + '」です。'
            : '記録はここまでです。'
      : '';
    const reasons: string[] = [];
    let feature: Frame['feature'], attacked: string | undefined;
    const lastUsi = entry.lastMoveUsi;
    const rotate = (sq: Square) => new Square(10 - sq.file, 10 - sq.rank).usi;
    const mirrored = m.from instanceof Square && lastUsi === rotate(m.from) + rotate(m.to);
    if (i % 2 === 1) mirrorCount = mirrored ? mirrorCount + 1 : 0;
    if (i % 2 === 1 && mirrorCount === 3 && !m.capturedPieceType && !drop && !m.promote)
      feature = 'mirror';
    if (
      i >= 2 &&
      m.from instanceof Square &&
      game.positions[i - 1].lastMoveUsi === m.to.usi + m.from.usi &&
      !m.capturedPieceType &&
      !m.promote &&
      m.pieceType === P.ROOK
    )
      feature = 'return';
    const old = formations(before, c);
    const added = formations(pos, c).filter((x) => !old.includes(x));
    for (const label of added) {
      const rook = label.includes('飛車');
      if (rook && (i >= 40 || drop)) continue;
      themes.set(who + (rook ? '飛' : '囲'), who + label);
      if (rook && m.pieceType === P.ROOK)
        story = [
          '飛車の行き先は、ここですか。',
          label === '中飛車'
            ? '真ん中の５筋に飛車を据えました。中央の歩をどこまで伸ばすか、注目です。'
            : '飛車が' + m.to.file + '筋に回りました。次は玉をどちらに運ぶか、見ていきましょう。',
        ];
      else if (label === '美濃囲い')
        story = [
          '玉がすっぽり収まりましたね。',
          '美濃囲いです。玉の脇に銀、その銀を斜め後ろから金が支えています。',
        ];
      else if (label === '舟囲い')
        story = [
          'こちらの守りはどうでしょう。',
          '舟囲いですね。玉の隣の銀に、そのすぐ後ろの金が利いています。',
        ];
      reasons.push(who + 'は' + label + (rook ? 'に構えました。' : 'を完成させました。'));
    }
    if (i < 30 && !opening && ![...themes.keys()].some((k) => k.endsWith('飛'))) {
      const hasRook = (f: number, r: number, color: Color) => {
        const piece = pos.board.at(new Square(f, r));
        return piece?.type === P.ROOK && piece.color === color;
      };
      if (
        (m.usi === '2d3d' || m.usi === '8f7f') &&
        m.capturedPieceType === P.PAWN &&
        m.pieceType === P.ROOK
      )
        opening = '横歩取り';
      else if (hasRook(2, 8, Color.BLACK) && hasRook(8, 2, Color.WHITE)) {
        if (m.pieceType === P.BISHOP && m.capturedPieceType === P.BISHOP) opening = '角交換';
        else if (
          ['2e2d', '8e8f'].includes(m.usi) &&
          pos.board.at(new Square(3, 3))?.type === P.PAWN &&
          pos.board.at(new Square(7, 7))?.type === P.PAWN
        )
          opening = '相掛かり';
      }
      if (opening) reasons.push(opening + 'の展開です。');
      if (opening === '角交換' && pos.board.hasPower(m.to, other))
        story = [
          'もう角を交換しに行くんですか？',
          'ええ。取り返せば、お互いに角を手にします。自陣に角を打たれる隙がないか、気になりますね。',
        ];
      if (opening === '横歩取り') feature = 'sidePawn';
    }
    if (entry.isCheck)
      reasons.push(
        m.pieceType === P.KING
          ? '玉を移して王手をかわします。'
          : m.capturedPieceType
            ? '駒を取り、王手を解きます。'
            : '合駒で王手の筋を遮ります。',
      );
    if (m.capturedPieceType && !entry.isCheck) {
      const back = lastCapture && entry.lastMoveUsi?.slice(2, 4) === m.to.usi;
      if (back && m.capturedPieceType === P.HORSE && before.hand(other).count(P.BISHOP) > 0)
        story = [
          'これで、お互いに角を持ちましたね。',
          'ここからは盤上にない角が怖いんです。飛車と金を一度に狙える場所がないか、探してみてください。',
        ];
      const captured = pieceName(m.capturedPieceType);
      const hand = pieceName(unpromotedPieceType(m.capturedPieceType));
      reasons.push(
        captured === hand
          ? back && m.pieceType === P.ROOK && hand === '歩'
            ? '飛車で取り返し、飛車先の歩交換が成立しました。'
            : captured + (back ? 'を取り返します。' : 'を持駒にしました。')
          : captured + 'を取り、' + hand + 'が持駒に加わります。',
      );
    }
    lastCapture = !!m.capturedPieceType;
    const moved = pos.board.at(m.to)!;
    if (m.promote)
      reasons.push(
        pieceName(moved.type) +
          'に成り、' +
          (m.pieceType === P.ROOK
            ? '斜めにも一歩動けます。'
            : m.pieceType === P.BISHOP
              ? '縦横にも一歩動けます。'
              : '金と同じ動きができます。'),
      );
    if (mate) reasons.push('王手に対する合法手がなく、ここで詰みです。');
    else if (pos.checked) {
      const count = responses!;
      reasons.push(
        '王手です。' +
          (count === 1 ? '応じる手は一つしかありません。' : '応じ方は' + count + '通りあります。'),
      );
    } else {
      const targets = pos.board
        .listSquaresByColor(other)
        .filter((s) => pos.listAttackers(s).some((a) => a.equals(m.to)))
        .sort((a, b) => PIECE_VALUE[pos.board.at(b)!.type] - PIECE_VALUE[pos.board.at(a)!.type]);
      const target = targets[0];
      if (target) {
        const label = at(target) + 'の' + pieceName(pos.board.at(target)!.type);
        attacked = label;
        threat = target.usi;
        if (drop && m.pieceType === P.PAWN && pos.board.at(target)?.type === P.ROOK)
          feature = 'chase';
        const fork = targets[1];
        if (fork && PIECE_VALUE[pos.board.at(fork)!.type] >= 300) {
          feature = 'fork';
          reasons.push(
            label + 'と' + at(fork) + 'の' + pieceName(pos.board.at(fork)!.type) + 'の両取りです。',
          );
        } else if (m.pieceType === P.PAWN && pos.board.at(target)?.type === P.PAWN)
          reasons.push(m.to.file + '筋で歩をぶつけ、交換を迫ります。');
        else reasons.push(label + 'に当てています。');
      } else if (king && distance(king, m.to) <= 2)
        reasons.push('相手玉の近くに' + name(moved.type) + 'を配置し、寄せを狙える位置です。');
    }
    if (
      i < 12 &&
      (m.usi === '6g6f' || m.usi === '4c4d') &&
      before.board.at(c === Color.BLACK ? new Square(8, 8) : new Square(2, 2))?.type === P.BISHOP &&
      before.board.at(c === Color.BLACK ? new Square(7, 7) : new Square(3, 3)) === null &&
      before.board.at(c === Color.BLACK ? new Square(2, 2) : new Square(8, 8))?.type === P.BISHOP &&
      before.board.at(c === Color.BLACK ? new Square(3, 3) : new Square(7, 7)) === null &&
      before.board.at(new Square(5, 5)) === null &&
      before.board.at(c === Color.BLACK ? new Square(4, 4) : new Square(6, 6)) === null
    )
      story = [
        'あれ、せっかく開けた角道を閉じるんですか？',
        'そうなんです。角のにらみ合いをいったん解いて、駒組みに時間をかけられます。',
      ];
    if (!reasons.length && [P.GOLD, P.SILVER].includes(m.pieceType)) {
      const guard = pos.board
        .listSquaresByColor(c)
        .filter((s) => !s.equals(m.to) && pos.listAttackers(s).some((a) => a.equals(m.to)))
        .sort((a, b) => PIECE_VALUE[pos.board.at(b)!.type] - PIECE_VALUE[pos.board.at(a)!.type])[0];
      if (guard)
        reasons.push(
          pieceName(m.pieceType) +
            'を' +
            at(m.to) +
            'に置き、' +
            at(guard) +
            'の' +
            pieceName(pos.board.at(guard)!.type) +
            'を支えます。',
        );
    }
    if (!reasons.length) {
      if (drop)
        reasons.push(
          '持駒の' + name(m.pieceType) + 'を打ち、' + m.to.file + '筋に利きを足します。',
        );
      else if (m.pieceType === P.KING)
        reasons.push(
          ['5i5h', '5a5b'].includes(m.usi)
            ? '玉を一段上げる中住まいです。左右どちらにも動ける余地を残します。'
            : at(m.from as Square) + 'から玉を移し、守りの形を変えます。',
        );
      else if (
        ['7g7f', '3c3d'].includes(m.usi) &&
        pos.board.at(c === Color.BLACK ? new Square(8, 8) : new Square(2, 2))?.type === P.BISHOP
      )
        reasons.push(
          pos.board
            .listSquaresByColor(other)
            .some(
              (s) =>
                pos.board.at(s)?.type === P.BISHOP &&
                pos
                  .listAttackers(s)
                  .some((a) => pos.board.at(a)?.type === P.BISHOP && pos.board.at(a)?.color === c),
            )
            ? 'こちらも角道を開けました。両者の角が向かい合い、角交換が可能です。'
            : '角道を開け、角を使えるようにします。',
        );
      else if (m.pieceType === P.PAWN) {
        const rook = pos.board
          .listSquaresByColor(c)
          .find((s) => pos.board.at(s)?.type === P.ROOK && s.file === m.to.file);
        reasons.push(
          rook
            ? m.to.rank === 5
              ? 'さらに飛車先の歩を伸ばしました。もう一つ突けば相手陣に迫ります。'
              : who + 'は' + m.to.file + '筋の飛車先を伸ばします。'
            : [1, 9].includes(m.to.file)
              ? '端歩を突いて、端の空間を広げます。'
              : m.to.file + '筋の歩を突き、ひとつ前のマスに利かせます。',
        );
      } else if (own && distance(own, m.to) <= 1 && [P.SILVER, P.GOLD].includes(m.pieceType))
        reasons.push('玉のすぐ隣に' + name(m.pieceType) + 'を寄せ、守りを固めます。');
      else
        reasons.push(
          at(m.from as Square) +
            'から' +
            pieceName(m.pieceType) +
            'を移し、' +
            m.to.file +
            '筋に展開します。',
        );
    }
    const important =
      mate ||
      pos.checked ||
      entry.isCheck ||
      m.promote ||
      added.length > 0 ||
      !!(m.capturedPieceType && PIECE_VALUE[m.capturedPieceType] >= 500) ||
      game.highlights.some((h) => h.ply === i + 1);
    if (entry.isCheck || pos.checked || last || i - lastJoke < 8) feature = undefined;
    if (feature) lastJoke = i;
    const priorMove = previousMove;
    previousMove = move;
    return {
      move,
      story,
      threat,
      responses,
      usi: m.usi,
      sfenAfter: pos.sfen,
      feature,
      target: attacked,
      priorMove,
      capture: m.capturedPieceType ? pieceName(m.capturedPieceType) : undefined,
      promoted: m.promote ? pieceName(moved.type) : undefined,
      defense: entry.isCheck,
      explanation: reasons.join(''),
      important,
      check: pos.checked,
      mate,
      theme: [opening, ...themes.values()].filter(Boolean).join(' ・ '),
      end,
    };
  });
}

export function judgement(a?: Evaluation) {
  if (!a) return '';
  if (a.mate) return '詰み';
  if (a.actualMateDistance)
    return a.actualMateDistance > 0
      ? '本譜から' + a.actualMateDistance + '手で詰み筋'
      : '相手に' + (-a.actualMateDistance - 1) + '手の詰み筋';
  if (a.bestMateDistance && a.bestMateDistance > 0) return a.bestMateDistance + '手の詰み筋あり';
  if (a.missedMate) return '一手詰めを逃す';
  if (a.forcedThree) return a.loss ? '三手詰めを逃す' : '三手詰め';
  if (a.allowsMate) return '次に詰みあり';
  return a.loss >= 600 ? '悪手候補' : a.loss >= 300 ? '疑問手候補' : '';
}

export function commentary(
  frame: Frame,
  n: number,
  persona: PersonaId,
  a?: Evaluation,
): DialogueLine[] {
  const meta = PERSONAS[persona];
  const flag = judgement(a);
  const major = frame.important || !!flag;
  const lead = {
    tv: ['この一手の狙いは？', '先生、どこに注目しましょうか。', 'さて、どう見ますか。'],
    study: [
      'ここ、別の順もありますか。',
      '少し手を止めて考えたいですね。',
      'この局面、何を読みますか。',
    ],
    hot: ['さあ、勝負に出た！', 'ここで踏み込みました！', '一気に動きましたね！'],
    class: [
      'どの駒を見るといいですか？',
      'この手にはどんな意味がありますか？',
      '先生、ここでのポイントは？',
    ],
  };
  const question = frame.mate
    ? ''
    : frame.check
      ? '王手です。どうしのぎますか？'
      : frame.defense
        ? 'これで王手をしのぎましたね。'
        : frame.promoted
          ? 'ここで' + frame.promoted + 'ができました。'
          : frame.capture
            ? 'ここで' + frame.capture + 'を取りましたね。'
            : lead[persona][n % 3];
  const intro = n + '手目、' + frame.move + '。';
  let analysis = '';
  if (a?.actualMateDistance && !a.mate) {
    analysis =
      a.actualMateDistance > 0
        ? '本譜から' + a.actualMateDistance + '手で詰ませる筋が見つかりました。'
        : '相手に' + a.reply + 'から詰ませる筋があります。';
  } else if (a?.bestMateDistance && a.bestMateDistance > 0 && !a.mate)
    analysis = a.bestText + 'から' + a.bestMateDistance + '手で詰ませる筋があります。';
  else if (a?.missedMate) analysis = 'ここでは' + a.bestText + 'なら一手詰めでした。';
  else if (a?.forcedThree)
    analysis = a.loss
      ? a.bestText + 'から三手詰めがありました。'
      : 'どの応手にも次の一手で詰ませられます。';
  else if (a?.allowsMate) analysis = '次に' + a.reply + 'で詰みます。';
  else if (a && flag && !a.mate)
    analysis = '本譜には' + a.reply + 'が気になります。代わりに' + a.bestText + 'も検討できます。';
  const line = (listener: boolean, text: string): DialogueLine => ({
    role: listener ? 'listener' : 'commentator',
    speakerLabel: listener ? meta.listenerJa : meta.commentatorJa,
    text,
    speechText: toSpokenShogiJapanese(text),
  });
  return major
    ? [line(true, intro + question), line(false, frame.explanation + analysis + frame.end)]
    : [line(false, intro + frame.explanation + frame.end)];
}
