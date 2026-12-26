import {
  Color,
  formatMove,
  type Move,
  movableDirections,
  standardPieceName as name,
  PieceType as P,
  Position,
  reverseColor,
  Square,
  unpromotedPieceType,
} from 'tsshogi';
import type { Evaluation } from './analysis';
import { at, type BoardGuide, boardGuide, pieceName } from './board-guide';
import { PERSONAS } from './commentary';
import { listLegalMoves, PIECE_VALUE } from './moves';
import { castleStories, formations, isHirate, openingTracker, silverPlan } from './opening';
import { toSpokenShogiJapanese } from './pronunciation';
import { roleDialogue } from './role-script';
import type { DialogueLine, PersonaId, SanitizedGameTimeline } from './types';

const side = (c: Color) => (c === Color.BLACK ? '先手' : '後手');
const distance = (a: Square, b: Square) =>
  Math.max(Math.abs(a.file - b.file), Math.abs(a.rank - b.rank));

export { formations };

function canCapture(pos: Position, from: Square, to: Square) {
  const target = pos.board.at(to);
  if (!target || target.color === pos.color || target.type === P.KING) return false;
  const move = pos.createMove(from, to);
  return !!move && (pos.isValidMove(move) || pos.isValidMove(move.withPromote()));
}

function openedLine(before: Position, attack: Position, move: Move): Frame['tactic'] {
  const sliders = attack.board.listSquaresByColor(move.color).filter((square) => {
    const type = attack.board.at(square)!.type;
    return !square.equals(move.to) && [P.ROOK, P.BISHOP, P.DRAGON, P.HORSE, P.LANCE].includes(type);
  });
  if (!sliders.length) return;
  const targets = attack.board
    .listSquaresByColor(reverseColor(move.color))
    .filter((square) => {
      const type = attack.board.at(square)!.type;
      return type !== P.KING && PIECE_VALUE[type] >= PIECE_VALUE[P.SILVER];
    })
    .sort((a, b) => PIECE_VALUE[attack.board.at(b)!.type] - PIECE_VALUE[attack.board.at(a)!.type]);
  for (const target of targets) {
    const previous = before.listAttackers(target);
    const slider = sliders.find(
      (square) =>
        !previous.some((from) => from.equals(square)) && canCapture(attack, square, target),
    );
    if (!slider) continue;
    const attacker = at(slider) + 'の' + pieceName(attack.board.at(slider)!.type);
    const victim = at(target) + 'の' + pieceName(attack.board.at(target)!.type);
    return [
      '動いた駒の奥に、何が見えますか？',
      attacker + 'の利きが通り、' + victim + 'に当たりました。',
    ];
  }
}

// Explain the supplied reply by replaying it on the actual board.
export function replyConsequence(frame: Frame, evaluation: Evaluation) {
  if (!evaluation.replyUsi) return;
  const pos = Position.newBySFEN(frame.sfenAfter);
  const move = pos?.createMoveByUSI(evaluation.replyUsi);
  if (!pos || !move || !pos.isValidMove(move)) return;
  const label = formatMove(pos, move);
  pos.doMove(move, { ignoreValidation: true });
  const victim = move.capturedPieceType;
  if (victim && PIECE_VALUE[victim] >= PIECE_VALUE[P.SILVER]) {
    const recapture = pos.listAttackers(move.to).some((from) => canCapture(pos, from, move.to));
    return {
      label,
      piece: pieceName(victim),
      recapture,
      square: move.to.usi,
      text:
        label +
        'で' +
        at(move.to) +
        'の' +
        pieceName(victim) +
        (recapture
          ? 'を取る手があります。取り返す順まで読みたいところです。'
          : 'を取られると、すぐには取り返せません。'),
    };
  }
  if (pos.checked) return { label, text: label + 'と王手をかける手があります。' };
  if (move.promote)
    return {
      label,
      text: label + 'で' + pieceName(pos.board.at(move.to)!.type) + 'を作る手があります。',
    };
}

function legalMove(pos: Position, usi: string) {
  const move = pos.createMoveByUSI(usi);
  return move && pos.isValidMove(move) ? move : undefined;
}

function defended(pos: Position, square: Square) {
  return pos.listAttackers(square).some((from) => canCapture(pos, from, square));
}

function openingBishopSpace(pos: Position, color: Color) {
  let space = 0;
  for (const from of pos.board.listSquaresByColor(color)) {
    const piece = pos.board.at(from)!;
    if (piece.type !== P.BISHOP) continue;
    for (const dir of movableDirections(piece)) {
      for (let to = from.neighbor(dir); to.valid && !pos.board.at(to); to = to.neighbor(dir))
        space++;
    }
  }
  return space;
}

// Compare material at the same ply, after the opponent has had a chance to reply.
function materialLine(before: Position, line: string[], plies: number) {
  const pos = before.clone();
  let balance = 0;
  const taken: string[] = [];
  const given: string[] = [];
  const notation: string[] = [];
  for (let i = 0; i < plies; i++) {
    const move = legalMove(pos, line[i]);
    if (!move) return;
    notation.push(formatMove(pos, move));
    const victim = move.capturedPieceType;
    if (victim) {
      (i % 2 === 0 ? taken : given).push(pieceName(victim));
      const value = PIECE_VALUE[victim] + PIECE_VALUE[unpromotedPieceType(victim)];
      balance += i % 2 === 0 ? value : -value;
    }
    pos.doMove(move, { ignoreValidation: true });
  }
  return { balance, notation, taken, given };
}

export function isSuboptimalComparison(a?: Evaluation) {
  return !!(
    a &&
    a.loss >= 50 &&
    a.loss < 300 &&
    (a.depth !== undefined
      ? a.depth >= 6
      : (a.actualLine?.length ?? 0) >= 2 && a.bestLine.length >= 3)
  );
}

/** Explain a candidate using legal moves and facts visible on the board. */
export function bestMoveRationale(frame: Frame, a: Evaluation) {
  if (!frame.sfenBefore || a.best === frame.usi) return;
  const before = Position.newBySFEN(frame.sfenBefore);
  if (!before) return;
  const best = legalMove(before, a.best);
  if (!best) return;
  const label = formatMove(before, best);
  const result = (kind: 'prevent' | 'tactic' | 'pv' | 'position', detail: string) => ({
    kind,
    text: label + 'なら、' + detail + '。',
  });
  const after = before.clone();
  after.doMove(best, { ignoreValidation: true });

  if (a.replyUsi && !after.checked) {
    const actual = Position.newBySFEN(frame.sfenAfter);
    const reply = actual && legalMove(actual, a.replyUsi);
    const victim = reply?.capturedPieceType;
    if (actual && reply && victim && PIECE_VALUE[victim] >= PIECE_VALUE[P.SILVER]) {
      const threat = before.clone();
      threat.setColor(after.color);
      if (legalMove(threat, a.replyUsi)?.capturedPieceType === victim) {
        const alternative = legalMove(after, a.replyUsi);
        if (alternative?.capturedPieceType !== victim) {
          return result(
            'prevent',
            formatMove(actual, reply) + 'で' + pieceName(victim) + 'を取られる筋を防げます',
          );
        }
        const counter = after.clone();
        counter.doMove(alternative, { ignoreValidation: true });
        actual.doMove(reply, { ignoreValidation: true });
        if (defended(counter, reply.to) && !defended(actual, reply.to)) {
          return result('prevent', formatMove(threat, reply) + 'に対して取り返せます');
        }
      }
    }
  }
  const captured = best.capturedPieceType;
  if (captured && PIECE_VALUE[captured] >= PIECE_VALUE[P.SILVER] && !defended(after, best.to)) {
    return result('tactic', pieceName(captured) + 'を取り、すぐに取り返されません');
  }
  if (after.checked) return result('tactic', '先に王手をかけられます');
  if (best.promote && !defended(after, best.to)) {
    return result('tactic', pieceName(after.board.at(best.to)!.type) + 'を作れます');
  }
  if (captured && PIECE_VALUE[captured] >= PIECE_VALUE[P.SILVER]) {
    return result('tactic', '先に' + pieceName(captured) + 'を取れます');
  }

  const opponent = after.color;
  after.setColor(best.color);
  const targets = after.board
    .listSquaresByColor(opponent)
    .filter(
      (to) =>
        PIECE_VALUE[after.board.at(to)!.type] >= PIECE_VALUE[P.SILVER] &&
        canCapture(after, best.to, to),
    );
  if (targets.length >= 2) return result('tactic', '両取りをかけられます');
  after.setColor(opponent);

  const played = a.actualLine ?? (a.replyUsi ? [frame.usi, a.replyUsi] : []);
  if (a.bestLine[0] === best.usi && played[0] === frame.usi) {
    const plies = Math.min(a.bestLine.length, played.length) >= 4 ? 4 : 2;
    if (Math.min(a.bestLine.length, played.length) >= plies) {
      const alternative = materialLine(before, a.bestLine, plies);
      const actual = materialLine(before, played, plies);
      if (alternative && actual && alternative.balance - actual.balance >= 180) {
        const explain = (line: typeof actual) => {
          const gain = line.taken.join('と'),
            loss = line.given.join('と');
          return gain && loss
            ? gain + 'を取って' + loss + 'を渡す'
            : gain
              ? gain + 'を取る'
              : loss
                ? loss + 'を渡す'
                : '駒の取り合いを避ける';
        };
        return result(
          'pv',
          alternative.notation.slice(1).join('、') +
            'と続く読みです。' +
            plies +
            '手進めたとき、本譜からは' +
            explain(actual) +
            '順、こちらは' +
            explain(alternative) +
            '順です',
        );
      }
    }
  }

  if (best.from instanceof Square && best.pieceType === P.PAWN && !captured) {
    const fromRank = best.from.rank;
    const forward = best.color === Color.BLACK ? -1 : 1;
    if (openingBishopSpace(after, best.color) - openingBishopSpace(before, best.color) >= 3) {
      return result('position', '角道が開きます');
    }
    const rookBehind = before.board
      .listSquaresByColor(best.color)
      .some(
        (from) =>
          before.board.at(from)?.type === P.ROOK &&
          from.file === best.to.file &&
          forward * (fromRank - from.rank) > 0 &&
          !Square.all.some(
            (s) =>
              s.file === from.file &&
              forward * (s.rank - from.rank) > 0 &&
              forward * (best.to.rank - s.rank) > 0 &&
              after.board.at(s),
          ),
      );
    if (rookBehind) return result('position', at(best.to)[0] + '筋の飛車先を伸ばせます');
    if (best.to.rank === 5 && best.to.file >= 4 && best.to.file <= 6) {
      return result('position', '中央の五段目に歩を進められます');
    }
    if (best.to.file === 1 || best.to.file === 9) return result('position', '端の歩を伸ばせます');
  }
  if ([P.KING, P.GOLD, P.SILVER].includes(best.pieceType) && !captured) {
    const previous = formations(before, best.color);
    const castle = formations(after, best.color).find(
      (name) => !previous.includes(name) && name in castleStories,
    );
    if (castle) return result('position', castle + 'の形になります');
  }
}

type CommentaryTurn =
  | { kind: 'takesAttacker'; threatened: string }
  | { kind: 'counterattack'; threatened: string; target: string }
  | { kind: 'exchange'; previousCapture: string }
  | { kind: 'reentry'; acquiredAt: number; target: string };

export interface Frame {
  insight?: {
    short: string;
    question: string;
    detail: string;
    kind: 'castle' | 'attack' | 'opening' | 'style';
  };
  plans?: string[];
  guide?: BoardGuide;
  usi: string;
  sfenBefore?: string;
  sfenAfter: string;
  feature?: 'sidePawn' | 'mirror' | 'chase' | 'fork' | 'return';
  priorMove?: string;
  story?: [string, string];
  commentaryTurn?: CommentaryTurn;
  tactic?: [string, string];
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

export type StrategyTracker = (pos: Position, move: Move, frame: Frame, ply: number) => void;

export function describeGame(game: SanitizedGameTimeline, track?: StrategyTracker): Frame[] {
  const describe = createMoveDescriber(game.initialSfen, track);
  const highlights = new Set(game.highlights.map((highlight) => highlight.ply));
  return game.positions
    .slice(0, -1)
    .map((entry, i) =>
      describe(
        entry,
        game.positions[i + 1].sfen,
        highlights.has(i + 1),
        i + 1 === game.totalPlies ? { reason: game.ending, winner: game.winner } : undefined,
      ),
    );
}

/** Keeps opening and tactical context as moves are played in order. */
export function createMoveDescriber(initialSfen: string, track?: StrategyTracker) {
  const themes = new Map<string, string>();
  let opening: string | undefined;
  const detectOpening = openingTracker(initialSfen);
  const hirate = isHirate(initialSfen);
  const rookPlans = new Map<Color, string>();
  const firstCastles = Position.newBySFEN(initialSfen);
  if (firstCastles) {
    for (const c of [Color.BLACK, Color.WHITE]) {
      const castle = formations(firstCastles, c).find((label) => label in castleStories);
      if (castle) themes.set(side(c) + '囲', side(c) + castle);
    }
  }
  let previousFrame: Frame | undefined;
  let capturesOnSquare = 0;
  let lastJoke = -10,
    mirrorCount = 0;
  const acquired = new Map<string, number>();
  const usedTurns = new Set<CommentaryTurn['kind']>();
  let previousMove = '';
  let earlierUsi: string | undefined;
  return (
    entry: SanitizedGameTimeline['positions'][number],
    sfenAfter: string,
    highlight = false,
    ending?: { reason?: string; winner?: string },
  ): Frame => {
    const i = entry.ply;
    const before = Position.newBySFEN(entry.sfen)!;
    const pos = Position.newBySFEN(sfenAfter)!;
    const m = before.createMoveByUSI(entry.nextActualMovesUsi[0])!;
    const move = formatMove(before, m);
    const c = m.color,
      who = side(c),
      other = reverseColor(c);
    const king = pos.board.findKing(other);
    const own = pos.board.findKing(c);
    const replies = pos.checked ? listLegalMoves(pos) : undefined;
    const responses = replies?.length;
    let targets: Square[] = [];
    const mate = responses === 0;
    let story: Frame['story'], threat: string | undefined;
    let acquiredAt: number | undefined;
    const handKey = who + unpromotedPieceType(m.pieceType);
    if (!(m.from instanceof Square)) {
      const since = acquired.get(handKey);
      if (since && (mate || i + 1 - since >= 4)) {
        acquiredAt = since;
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
    const last = ending !== undefined;
    const end = last
      ? mate
        ? who + 'の詰み勝ちです。'
        : ending.reason === '千日手'
          ? '千日手です。'
          : ending.reason === '投了' && ending.winner
            ? ending.winner === Color.BLACK
              ? '後手の投了で、先手の勝ちです。'
              : '先手の投了で、後手の勝ちです。'
            : ending.reason === '投了' || ending.reason === '時間切れ'
              ? side(other) + 'の' + ending.reason + 'で、' + who + 'の勝ちです。'
              : ending.reason
                ? '棋譜の終局理由は「' + ending.reason + '」です。'
                : '記録はここまでです。'
      : '';
    const reasons: string[] = [];
    let feature: Frame['feature'], tactic: Frame['tactic'], attacked: string | undefined;
    let targetValue = 0;
    const lastUsi = entry.lastMoveUsi;
    const rotate = (sq: Square) => new Square(10 - sq.file, 10 - sq.rank).usi;
    const mirrored = m.from instanceof Square && lastUsi === rotate(m.from) + rotate(m.to);
    if (i % 2 === 1) mirrorCount = mirrored ? mirrorCount + 1 : 0;
    if (i % 2 === 1 && mirrorCount === 3 && !m.capturedPieceType && !drop && !m.promote)
      feature = 'mirror';
    if (
      i >= 2 &&
      m.from instanceof Square &&
      earlierUsi === m.to.usi + m.from.usi &&
      !m.capturedPieceType &&
      !m.promote &&
      m.pieceType === P.ROOK
    )
      feature = 'return';
    const old = formations(before, c);
    const added = formations(pos, c).filter((label) => !old.includes(label));
    const castle = added.find((label) => label in castleStories);
    if (castle) {
      themes.set(who + '囲', who + castle);
      reasons.push(who + 'は' + castle + 'に組みました。');
      story = castleStories[castle];
    }
    const rook = added.find((label) => label.endsWith('飛車'));
    const homeRank = c === Color.BLACK ? 8 : 2;
    const originalFile = c === Color.BLACK ? 2 : 8;
    if (
      i < 40 &&
      (!opening || opening === '角交換') &&
      rook &&
      m.pieceType === P.ROOK &&
      m.from instanceof Square &&
      m.from.rank === homeRank &&
      m.from.file !== m.to.file &&
      !m.capturedPieceType
    ) {
      rookPlans.set(c, rook);
      const opponentRook = rookPlans.get(other);
      story = opponentRook
        ? [
            '相手も飛車を振ってきましたね。',
            '相振り飛車です。' +
              who +
              'は' +
              rook +
              '、相手は' +
              opponentRook +
              '。お互いの飛車先と玉の位置を見比べましょう。',
          ]
        : [
            '飛車の行き先は、ここですか。',
            rook === '中飛車'
              ? '真ん中の５筋に飛車を据えました。中央の歩をどこまで伸ばすか、注目です。'
              : '飛車が' + m.to.file + '筋に回りました。次は玉をどちらに運ぶか、見ていきましょう。',
          ];
      reasons.push(who + 'は' + rook + 'に構えました。');
    } else if (
      i < 40 &&
      (!opening || opening === '角交換') &&
      m.pieceType === P.ROOK &&
      m.from instanceof Square &&
      m.to.rank === homeRank &&
      m.to.file === originalFile &&
      m.from.rank === homeRank
    ) {
      rookPlans.delete(c);
    }
    const detected = !rookPlans.size ? detectOpening(pos, m, i + 1) : undefined;
    if (detected && detected !== opening) {
      opening = detected;
      reasons.push(opening + 'の展開です。');
      if (opening === '横歩取り') feature = 'sidePawn';
      else if (opening === '相掛かり')
        story = [
          'お互いに飛車先の歩を交換しましたね。',
          '相掛かりです。両方の飛車が前に出ました。どこに引いて次の攻めに備えるか、見比べましょう。',
        ];
    }
    if (
      hirate &&
      !opening &&
      i < 30 &&
      !rookPlans.size &&
      m.pieceType === P.BISHOP &&
      m.capturedPieceType === P.BISHOP &&
      pos.board.hasPower(m.to, other)
    )
      story = [
        'もう角を交換しに行くんですか？',
        'ええ。取り返せば、お互いに角を手にします。自陣に角を打たれる隙がないか、気になりますね。',
      ];
    const plan = hirate && i < 40 && !rookPlans.size && silverPlan(pos, m, opening === '角交換');
    if (plan) {
      const [label, question, explanation] = plan;
      if (themes.get(who + '銀') !== who + label) {
        themes.set(who + '銀', who + label);
        reasons.push(who + 'は' + label + 'の形にしました。');
        story = [question, explanation];
      }
    }
    if (entry.isCheck)
      reasons.push(
        m.pieceType === P.KING
          ? '玉を移して王手をかわします。'
          : m.capturedPieceType
            ? '駒を取り、王手を解きます。'
            : '合駒で王手の筋を遮ります。',
      );
    const back =
      !!m.capturedPieceType && !!previousFrame?.capture && lastUsi?.slice(2, 4) === m.to.usi;
    capturesOnSquare = m.capturedPieceType ? (back ? capturesOnSquare + 1 : 1) : 0;
    if (m.capturedPieceType && !entry.isCheck) {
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
      const checking = king
        ? pos.listAttackers(king).filter((square) => pos.board.at(square)?.color === c)
        : [];
      const first = checking[0];
      if (checking.some((square) => square.equals(m.to))) {
        const attack = pos.clone();
        attack.setColor(c);
        const rook = pos.board
          .listSquaresByColor(other)
          .find(
            (square) => pos.board.at(square)?.type === P.ROOK && canCapture(attack, m.to, square),
          );
        if (rook)
          tactic = [
            '王手ですが、もう一枚狙われていますね。',
            '王手飛車です。王手をかけた' +
              pieceName(moved.type) +
              'が' +
              at(rook) +
              'の飛車にも利いています。',
          ];
      }
      const count = responses!;
      reasons.push(
        (checking.length > 1
          ? '両王手です。二枚から同時に王手がかかり、玉を動かす必要があります。'
          : first && !first.equals(m.to)
            ? at(first) +
              'の' +
              pieceName(pos.board.at(first)!.type) +
              'の利きが通って、開き王手です。'
            : '王手です。') +
          (count === 1 ? '応じる手は一つしかありません。' : '応じ方は' + count + '通りあります。'),
      );
      if (tactic) reasons.push(tactic[1]);
    } else {
      const attack = pos.clone();
      attack.setColor(c);
      targets = pos.board
        .listSquaresByColor(other)
        .filter((s) => canCapture(attack, m.to, s))
        .sort((a, b) => PIECE_VALUE[pos.board.at(b)!.type] - PIECE_VALUE[pos.board.at(a)!.type]);
      const target = targets[0];
      if (target) {
        targetValue = PIECE_VALUE[pos.board.at(target)!.type];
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
      }
      if (m.from instanceof Square && !m.capturedPieceType && feature !== 'fork') {
        tactic = openedLine(before, attack, m);
        if (tactic) reasons.push(tactic[1]);
      }
      if (!target && !tactic && king && distance(king, m.to) <= 2)
        reasons.push('相手玉から二マス以内に' + name(moved.type) + 'を配置します。');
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
          at(m.from as Square) + 'から' + at(m.to) + 'へ' + pieceName(m.pieceType) + 'を移します。',
        );
    }
    const important =
      mate ||
      pos.checked ||
      entry.isCheck ||
      m.promote ||
      !!story ||
      !!tactic ||
      !!feature ||
      !!(m.capturedPieceType && PIECE_VALUE[m.capturedPieceType] >= 500) ||
      highlight;
    const canJoke = !entry.isCheck && !pos.checked && !last && i - lastJoke >= 8;
    if (!canJoke) feature = undefined;
    let commentaryTurn: CommentaryTurn | undefined;
    if (canJoke && !feature && !tactic && i >= 16 && previousFrame) {
      const threatened = previousFrame.threat === m.usi.slice(0, 2) && previousFrame.target;
      if (threatened && m.capturedPieceType && m.to.usi === lastUsi?.slice(2, 4)) {
        commentaryTurn = { kind: 'takesAttacker', threatened };
      } else if (
        threatened &&
        attacked &&
        !m.capturedPieceType &&
        !m.promote &&
        targetValue >= PIECE_VALUE[P.SILVER]
      ) {
        commentaryTurn = { kind: 'counterattack', threatened, target: attacked };
      } else if (acquiredAt && attacked && targetValue >= PIECE_VALUE[P.SILVER]) {
        commentaryTurn = { kind: 'reentry', acquiredAt, target: attacked };
      } else if (
        capturesOnSquare === 3 &&
        m.capturedPieceType &&
        previousFrame.capture &&
        previousFrame.capture !== pieceName(m.capturedPieceType)
      ) {
        commentaryTurn = { kind: 'exchange', previousCapture: previousFrame.capture };
      }
      // Each setup can land once per game. Replaying or seeking uses the same scene.
      if (commentaryTurn && usedTurns.has(commentaryTurn.kind)) commentaryTurn = undefined;
      if (commentaryTurn) usedTurns.add(commentaryTurn.kind);
    }
    if (feature || commentaryTurn) lastJoke = i;
    const priorMove = previousMove;
    previousMove = move;
    earlierUsi = entry.lastMoveUsi;
    const frame: Frame = {
      move,
      story,
      commentaryTurn,
      tactic,
      threat,
      responses,
      usi: m.usi,
      sfenBefore: entry.sfen,
      sfenAfter: pos.sfen,
      guide: boardGuide(before, pos, m, targets, replies),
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
      theme: [
        opening ?? (rookPlans.size === 2 ? '相振り飛車' : ''),
        ...[...rookPlans].map(([color, label]) => side(color) + label),
        ...themes.values(),
      ]
        .filter(Boolean)
        .join(' ・ '),
      end,
    };
    if (hirate) track?.(pos, m, frame, i + 1);
    previousFrame = frame;
    return frame;
  };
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

export function mateNote(frame: Frame, a?: Evaluation) {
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
  else if (a?.allowsMate && frame.check) analysis = '次に' + a.reply + 'で詰みます。';
  return analysis;
}

export function commentary(
  frame: Frame,
  n: number,
  persona: PersonaId,
  a?: Evaluation,
): DialogueLine[] {
  if (persona !== 'tv')
    return roleDialogue(frame, n, persona, 'calm', a, undefined, mateNote(frame, a));
  const meta = PERSONAS[persona];
  const flag = judgement(a);
  const major = frame.important || !!flag;
  const lead = ['この一手の狙いは？', '先生、どこに注目しましょうか。', 'さて、どう見ますか。'];
  const question = frame.mate
    ? ''
    : frame.check
      ? (frame.tactic?.[0] ?? '王手です。どうしのぎますか？')
      : frame.defense
        ? 'これで王手をしのぎましたね。'
        : frame.promoted
          ? 'ここで' + frame.promoted + 'ができました。'
          : frame.capture
            ? 'ここで' + frame.capture + 'を取りましたね。'
            : (frame.story?.[0] ?? frame.tactic?.[0] ?? lead[n % 3]);
  const intro = n + '手目、' + frame.move + '。';
  let analysis = mateNote(frame, a);
  if (a?.allowsMate && !analysis) analysis = '次に' + a.reply + 'で詰みます。';
  else if (!analysis && a && flag && !a.mate)
    analysis =
      (replyConsequence(frame, a)?.text ??
        (a.reply ? '本譜には' + a.reply + 'が気になります。' : '')) +
      '代わりに' +
      a.bestText +
      'も検討できます。';
  const line = (listener: boolean, text: string): DialogueLine => ({
    role: listener ? 'listener' : 'commentator',
    speakerLabel: listener ? meta.listenerJa : meta.commentatorJa,
    text,
    speechText: toSpokenShogiJapanese(text),
  });
  const detail =
    (frame.check && frame.responses === 1 && frame.guide?.response
      ? frame.guide.response
      : frame.explanation) +
    (frame.story && !frame.check && !frame.defense && !frame.end && (!a || a.loss < 300)
      ? frame.story[1]
      : '') +
    analysis +
    frame.end;
  return major && detail
    ? [line(true, intro + question), line(false, detail)]
    : [line(false, intro + frame.explanation + frame.end)];
}
