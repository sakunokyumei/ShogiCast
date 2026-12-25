import {
  Color,
  formatMove,
  type Move,
  PieceType as P,
  Position,
  Square,
  unpromotedPieceType,
} from 'tsshogi';
import type { Evaluation } from './analysis';
import { at, pieceName } from './board-guide';
import type { Frame } from './broadcast';
import { PERSONAS } from './commentary';
import { listLegalMoves, PIECE_VALUE } from './moves';
import { toSpokenShogiJapanese } from './pronunciation';
import type { Tone } from './studio-dialogue';
import type { DialogueLine, PersonaId } from './types';

type Role = Exclude<PersonaId, 'tv'>;
type Script = { short: string; lead?: string; detail: string; joke?: string };
type Context = {
  f: Frame;
  pos: Position;
  to: Square;
  type: P;
  who: string;
  next: string;
  name: string;
  last?: Frame;
  previous?: Frame;
  repeat?: boolean;
  a?: Evaluation;
  n: number;
};
function context(f: Frame, n: number, a?: Evaluation, frames?: Frame[]): Context | undefined {
  const pos = Position.newBySFEN(f.sfenAfter),
    to = Square.newByUSI(f.usi.slice(2, 4));
  const mover = to && pos?.board.at(to);
  if (!pos || !to || !mover) return;
  const black = mover.color === Color.BLACK;
  return {
    f,
    n,
    pos,
    to,
    type: mover.type,
    name: pieceName(mover.type),
    who: black ? '先手' : '後手',
    next: black ? '後手' : '先手',
    a,
    last: frames?.[n - 2],
    previous: frames?.[n - 3],
  };
}
function legal(pos: Position, usi?: string) {
  const m = usi && pos.createMoveByUSI(usi);
  return m && pos.isValidMove(m) ? m : undefined;
}
const coord = (usi: string) => at(Square.newByUSI(usi)!);
const joined = (squares: string[]) => squares.map(coord).join('、');
function effect(pos: Position, m: Move) {
  const after = pos.clone();
  after.doMove(m);
  if (after.checked) return '王手をかける';
  if (m.capturedPieceType) return pieceName(m.capturedPieceType) + 'を取る';
  if (m.promote) return pieceName(after.board.at(m.to)!.type) + 'を作る';
  if (m.pieceType === P.KING) return '玉を移す';
  if (m.pieceType === P.PAWN)
    return m.to.file + '筋に歩を' + (m.from instanceof Square ? '進める' : '打つ');
  const cover = after.board
    .listSquaresByColor(m.color)
    .find(
      (s) =>
        !s.equals(m.to) &&
        after.listAttackers(s).some((from) => from.equals(m.to)) &&
        (!(m.from instanceof Square) ||
          !pos.listAttackers(s).some((from) => from.usi === m.usi.slice(0, 2))),
    );
  if (cover) return at(cover) + 'の' + pieceName(after.board.at(cover)!.type) + 'を支える';
  return pieceName(m.pieceType) + (m.from instanceof Square ? 'の位置を変える' : 'を打つ');
}

// Show the two branches from their own root positions. Never treat the next recorded move as a prediction.
function study(c: Context): Script {
  const { pos, f, a, to, last, name, next, previous } = c;
  const guide = f.guide;
  if (f.mate)
    return {
      short: '王手への応手はゼロです。',
      detail: (guide?.text.split('。')[0] ?? '王手です') + '。' + (guide?.response ?? ''),
    };
  if (f.check) {
    const replies = listLegalMoves(pos);
    const first = legal(pos, a?.replyUsi) ?? replies[0];
    if (first) {
      const notation = formatMove(pos, first);
      const alternative =
        replies.find((m) => !m.to.equals(first.to)) ?? replies.find((m) => m.usi !== first.usi);
      const only = !alternative;
      const line =
        first.pieceType === P.KING
          ? '玉を動かす'
          : first.capturedPieceType
            ? '王手の駒を取る'
            : '間に駒を入れる';
      return {
        short: only ? '王手には' + notation + 'の一手。' : '王手には例えば' + notation + '。',
        lead: guide?.text ?? '王手です。',
        detail: only
          ? '合法手は' +
            notation +
            'だけです。' +
            (first.pieceType !== P.KING ? '玉を逃がす順はありません。' : '合駒ではしのげません。')
          : notation +
            'と' +
            line +
            '順と、' +
            formatMove(pos, alternative) +
            'の順を比べます。' +
            (replies.length > 2
              ? 'ほかに' + (replies.length - 2) + '通りあります。'
              : '応手はこの二通りです。'),
      };
    }
  }
  if (f.defense && last?.responses === 1)
    return {
      short: '唯一の受けです。',
      detail: last.move + 'に対する唯一の受けです。' + (guide?.text ?? f.explanation),
    };
  const reply = legal(pos, a?.replyUsi);
  const before = f.sfenBefore ? Position.newBySFEN(f.sfenBefore) : null;
  const best = before && legal(before, a?.best);
  const compared = before && best && best.usi !== f.usi && a && a.loss >= 50;
  if (compared) {
    const alt = formatMove(before, best);
    const after = before.clone();
    after.doMove(best);
    const r = a.bestLine[0] === best.usi ? legal(after, a.bestLine[1]) : undefined;
    const other =
      alt +
      'で' +
      effect(before, best) +
      '順です。' +
      (r ? 'これには' + formatMove(after, r) + 'が応手の一例です。' : '');
    return {
      short: '別案は' + alt + '。',
      lead: reply
        ? '本譜には' + formatMove(pos, reply) + 'で' + effect(pos, reply) + '手があります。'
        : '別の候補も読みます。',
      detail: 'ここで' + c.n + '手目に戻します。別案は' + other,
    };
  }
  if (
    reply &&
    (!c.repeat || f.defense || reply.to.equals(to)) &&
    (!previous || f.capture || f.defense || f.target || f.important || c.n % 3 === 0)
  ) {
    const notation = formatMove(pos, reply);
    const follow = pos.clone();
    follow.doMove(reply);
    const continuation =
      a?.actualLine?.[0] === f.usi && a.actualLine[1] === reply.usi
        ? legal(follow, a.actualLine[2])
        : undefined;
    const take = reply.capturedPieceType
      ? listLegalMoves(follow).find((m) => m.to.equals(reply.to))
      : undefined;
    const answer = continuation
      ? 'さらに' + formatMove(follow, continuation) + 'までが解析の一例です。'
      : take
        ? 'そこで' + formatMove(follow, take) + 'と取り返す順があります。'
        : reply.capturedPieceType
          ? reply.capturedPieceType === P.PAWN && reply.pieceType === P.PAWN
            ? ''
            : at(reply.to) +
              'の' +
              pieceName(follow.board.at(reply.to)!.type) +
              'はすぐには取れません。'
          : '';
    if (
      f.feature === 'sidePawn' &&
      reply.pieceType === P.ROOK &&
      reply.capturedPieceType === P.PAWN &&
      reply.from instanceof Square &&
      reply.from.rank === reply.to.rank &&
      !follow.listAttackers(to).some((s) => s.equals(reply.to))
    )
      return {
        short: notation + 'と横歩を取る案です。',
        lead: '横歩を取った飛車を、すぐに追いますか？',
        detail: 'ここでは追わず、' + notation + 'と横歩を取る案です。' + answer,
      };
    const lead =
      f.guide?.label === '両取り' && reply.to.equals(to)
        ? '両取りですが、仕掛けた駒を取れますか？'
        : f.defense
          ? '王手を外したあと、どの手を読みますか？'
          : undefined;
    return {
      short: f.explanation.includes('角道を開')
        ? '角道を開けた手に、' + notation + 'で' + effect(pos, reply) + '案です。'
        : '候補は' + notation + '。',
      lead:
        lead ?? (f.explanation.includes('角道を開') ? c.who + 'は角道を開けました。' : undefined),
      detail:
        (reply.to.equals(to) && reply.capturedPieceType ? '今の' + name + 'には、' : '') +
        notation +
        'で' +
        effect(pos, reply) +
        '手を読みます。' +
        answer,
    };
  }
  if (guide?.label === '開いた筋') {
    const [src, dst] = guide.arrows[0];
    const target = pos.board.at(Square.newByUSI(dst)!);
    if (target?.color === pos.color) {
      const take = legal(pos, dst + src + '+') ?? legal(pos, dst + src);
      if (take)
        return {
          short: formatMove(pos, take) + 'で取れます。',
          detail: guide.text + '逆に' + formatMove(pos, take) + 'と取る手も調べます。',
        };
    }
    const [from, end] = guide.arrows[0];
    return {
      short: coord(from) + 'から' + coord(end) + 'まで通ります。',
      detail: guide.text + 'この筋を遮る手と、開けたまま駒組みを進める手を考えます。',
    };
  }
  // In live play there may be no engine. Count legal choices, including pins and mandatory promotion.
  const moves = listLegalMoves(pos);
  const takes = moves.filter((m) => m.to.equals(to) && m.capturedPieceType);
  if (takes.length) {
    const label = formatMove(pos, takes[0]);
    return {
      short: label + 'で取れます。',
      detail:
        at(to) +
        'の' +
        name +
        'を取るなら' +
        label +
        'があります。' +
        (guide?.kind === 'attack' ? guide.text : '取り合いのあとに残る駒を比べましょう。'),
    };
  }
  if (f.threat) {
    const retreat = moves.find((m) => m.from instanceof Square && m.from.usi === f.threat);
    if (retreat)
      return {
        short: formatMove(pos, retreat) + 'と動けます。',
        detail: f.target + 'に当たりました。' + formatMove(pos, retreat) + 'と動かすのが一例です。',
      };
  }
  const friends = pos.listAttackers(to).filter((s) => pos.board.at(s)?.color !== pos.color);
  const guards = friends.map((s) => at(s) + 'の' + pieceName(pos.board.at(s)!.type));
  if (guards.length)
    return {
      short: at(to) + 'を味方の' + guards.length + '枚が支えます。',
      detail:
        at(to) +
        'の' +
        name +
        'には' +
        guards.slice(0, 2).join('と') +
        'の利きがあります。' +
        (guide?.kind === 'attack' ? guide.text : ''),
    };
  const checks = moves.find((m) => {
    const test = pos.clone();
    test.doMove(m);
    return test.checked;
  });
  return checks
    ? {
        short: formatMove(pos, checks) + 'の王手があります。',
        detail:
          'ここで' + next + 'から王手をかけるなら、' + formatMove(pos, checks) + 'があります。',
      }
    : {
        short: at(to) + 'に味方の利きはありません。',
        detail:
          at(to) + 'の' + name + 'には味方の利きがありません。' + (guide?.text ?? f.explanation),
      };
}

function forkTargets(c: Context) {
  return c.f
    .guide!.arrows.map(([, dst]) => pieceName(c.pos.board.at(Square.newByUSI(dst)!)!.type))
    .join('と');
}
function lesson(c: Context, frames?: Frame[]): Script {
  const { f, pos, to, name, type, n } = c,
    g = f.guide;
  const sq = at(to);
  if (f.mate)
    return {
      short: g?.response ?? '王手を外せなければ詰みです。',
      lead: '玉で取る、逃げる、間に駒を入れる。どの方法が使えますか？',
      detail: (g?.response ?? 'どれも使えません。') + '王手を外す手が一つもないのが詰みです。',
    };
  if (f.check) {
    const blocks = g?.blocks ?? [],
      escapes = g?.escapes ?? [];
    if (!escapes.length && blocks.length === 1 && f.responses === 1)
      return {
        short: (g?.response?.split('と')[0] ?? joined(blocks)) + 'の合駒です。',
        lead: '王手の線をどこで切れますか？',
        detail: (g?.response ?? '') + 'このように王手の線を切る駒を合駒といいます。',
      };
    if (g?.label === '両王手')
      return {
        short: '両王手は玉を動かして防ぎます。',
        lead: '二枚から同時に王手です。玉を動かさずに防げますか？',
        detail: '一方を防いでも、もう一方の利きが残ります。' + (g.response ?? ''),
      };
    if (escapes.length && c.previous?.check)
      return {
        short:
          f.responses === 1
            ? '逃げ道は' + joined(escapes) + 'だけ。'
            : '玉の移動先は' + escapes.length + 'か所。',
        lead: 'また王手です。逃げ道は何か所残っていますか？',
        detail: joined(escapes) + 'の' + escapes.length + 'か所です。',
      };
    if (escapes.length)
      return {
        short:
          f.responses === 1
            ? '玉は' + joined(escapes) + 'へ。'
            : '玉が動けるのは' + escapes.length + 'か所。',
        lead: '王手です。玉はどこに動けますか？',
        detail: joined(escapes) + 'です。相手の駒が利いているマスには逃げられません。',
      };
    return {
      short: blocks.length
        ? '王手の線を切る場所を探しましょう。'
        : '王手をかけた駒を取りましょう。',
      lead: '玉を動かせない王手です。どうやって防ぎますか？',
      detail: g?.response ?? f.explanation,
    };
  }
  if (f.defense) {
    if (g?.label === '合駒')
      return {
        short: '間に入れた駒を合駒と呼びます。',
        lead: 'なぜ玉を動かさずに済みましたか？',
        detail: g.text + '遠くからの王手には、この合駒が使えることがあります。',
      };
    if (f.capture)
      return {
        short: '駒を取って王手を外しました。',
        lead: '駒を取ったあと、何を確認しますか？',
        detail: (g?.text ?? f.explanation) + 'ほかの駒からも玉が狙われていないかを確認します。',
      };
    return {
      short: '逃げた先の利きを確認しましょう。',
      lead: '王手を逃れた玉の周りはどうなっていますか？',
      detail: g?.text ?? f.explanation,
    };
  }
  if (g?.label === '両取り')
    return {
      short: '二枚を一度に狙う両取りです。',
      lead: '一枚の' + name + 'で、どの二枚を狙いましたか？',
      detail: g.text + 'これが両取りです。仕掛けた駒を相手が取れるかも確かめましょう。',
    };
  if (f.feature === 'sidePawn')
    return {
      short: '飛車が横に動いて取る横歩です。',
      lead: '横歩取りの「横」はどの動きでしょう？',
      detail: '飛車が横に動いて' + sq + 'の歩を取りました。次は飛車の帰り道を探しましょう。',
    };
  if (f.promoted) {
    const rule =
      type === P.DRAGON
        ? '飛車の動きに斜め一歩が加わります。'
        : type === P.HORSE
          ? '角の動きに縦横一歩が加わります。'
          : '金と同じ動きになります。';
    return {
      short: rule,
      lead: name + 'に成ると、動き方はどう変わりますか？',
      detail: rule + (g?.kind === 'attack' ? g.text : ''),
    };
  }
  const recapture = (i: number) =>
    frames?.[i]?.capture &&
    frames[i - 1]?.capture &&
    frames[i].usi.slice(2, 4) === frames[i - 1].usi.slice(2, 4);
  const countEarlier = (same: boolean) => {
    let count = 0;
    if (frames)
      for (let i = n - 2; i >= 0 && count < 2; i--) {
        const h = frames[i];
        if (
          !h.capture ||
          h.defense ||
          h.check ||
          h.promoted ||
          h.guide?.label === '両取り' ||
          h.feature === 'sidePawn'
        )
          continue;
        if (
          same
            ? recapture(i)
            : !recapture(i) && h.capture === '歩' && (h.guide?.kind !== 'attack' || i % 2 === 1)
        )
          count++;
      }
    return count;
  };
  if (f.capture && recapture(n - 1)) {
    const times = countEarlier(true);
    if (times)
      return {
        short: sq + 'で' + f.capture + 'を取り返しました。',
        lead: times === 1 ? 'ここで「同」と書くと、どのマスですか？' : undefined,
        detail:
          (times === 1 ? sq + 'です。' : '同じ' + sq + 'で、') +
          (name === f.capture ? c.who + 'が相手の' : name + 'が') +
          f.capture +
          'を取り返しました。' +
          (g?.kind === 'attack' ? g.text : ''),
      };
    return {
      short: sq + 'で取り返しました。',
      lead: 'さっきと同じマスですね。',
      detail:
        'はい。' + sq + 'で取り返しました。棋譜では同じマスへの着手を「同」と書くことがあります。',
    };
  }
  if (f.capture && f.sfenBefore) {
    const victim = Position.newBySFEN(f.sfenBefore)?.board.at(to);
    if (victim) {
      const hand = unpromotedPieceType(victim.type),
        base = pieceName(hand);
      if (victim.type !== hand)
        return {
          short: f.capture + 'は' + base + 'に戻ります。',
          lead: f.capture + 'を取ったら、何を持駒にできますか？',
          detail: '成った駒は元に戻るので、持駒は' + base + 'です。',
        };
      if (g?.kind !== 'attack' || n % 2 === 0) {
        const times = base === '歩' ? countEarlier(false) : 0;
        if (times === 1)
          return {
            short: '二歩に気をつけましょう。',
            lead: '取った歩を打てない筋はどこですか？',
            detail: '自分の歩が残る筋には打てません。と金は数えません。',
          };
        if (times > 1)
          return {
            short: sq + 'で持駒に歩が加わりました。',
            detail:
              sq +
              'で歩を取り、' +
              c.who +
              'の持駒の歩は' +
              pos.hand(victim.color === Color.BLACK ? Color.WHITE : Color.BLACK).count(hand) +
              '枚です。' +
              (g?.kind === 'attack' ? g.text : ''),
          };
        return {
          short:
            '持駒の' +
            base +
            'は今' +
            pos.hand(victim.color === Color.BLACK ? Color.WHITE : Color.BLACK).count(hand) +
            '枚です。',
          lead: '取った' + base + 'はどう使えますか？',
          detail:
            base === '歩'
              ? '歩を打つときは、同じ筋に自分の歩がないか確認します。二歩を防ぐためです。'
              : '次の自分の手番から、持駒の' +
                base +
                'を空いているマスに打つことができます。打つときは成れません。',
        };
      }
    }
  }
  if (g?.label === '開いた筋' && c.last?.guide?.label === '開いた筋')
    return {
      short: coord(g.arrows[0][0]) + 'から利きをたどりましょう。',
      lead: '今度は反対側から利きをたどれますか？',
      detail: g.text,
    };
  if (g?.label === '開いた筋')
    return {
      short: '動いた駒の後ろを見ましょう。',
      lead: '動かしていないのに、働きが変わった駒はどれですか？',
      detail:
        (f.explanation.includes('角道を開')
          ? '角です。' + coord(g.arrows[0][1]) + 'まで道が開きました。'
          : g.text) + '駒が動ける先や味方を支えるマスに「利き」があります。',
    };
  if (g?.kind === 'attack')
    return {
      short: (f.target ?? '相手の駒') + 'に利いています。',
      lead: '相手が動かなければ次に何が取れそうですか？',
      detail: g.text + '相手が守っているかも見てみましょう。',
    };
  if (g?.label === '守り' && c.last?.guide?.label === '守り')
    return {
      short: coord(g.arrows[0][1]) + 'に利きを足しました。',
      detail: g.text + '味方の駒も支え合えるのが、利きの大切な働きです。',
    };
  if (g?.label === '守り' || g?.label === '玉の守り')
    return {
      short:
        type === P.KING
          ? '玉と味方の位置を見比べましょう。'
          : coord(g.arrows[0][1]) + 'を支えます。',
      lead:
        type === P.KING
          ? '玉の近くに味方の助けはありますか？'
          : name + 'が新しく支えた駒はどれですか？',
      detail: g.text,
    };
  if (type === P.PAWN && g?.arrows.length) {
    const ahead = coord(g.arrows[0][1]);
    if (c.previous?.usi.slice(2, 4) === f.usi.slice(0, 2))
      return {
        short: '歩の利きが' + ahead + 'へ移りました。',
        detail: sq + 'まで進むと、この歩の利きも一つ前の' + ahead + 'に移ります。',
      };
    if (c.last?.guide?.label === '歩の利き')
      return {
        short: '歩の前は' + ahead + 'です。',
        lead: '向きが逆になると、前はどちらですか？',
        detail: g.text,
      };
    return {
      short: '歩は一つ前の' + ahead + 'に利きます。',
      lead:
        n % 2
          ? 'この歩から見て、一つ前はどこですか？'
          : '後ろに戻れない歩です。次の利きはどこですか？',
      detail: g.text + (to.file === 1 || to.file === 9 ? '盤の端の歩を端歩と呼びます。' : ''),
    };
  }
  const rule: Partial<Record<P, string>> = {
    [P.KNIGHT]: '桂馬は途中の駒を飛び越えられます。',
    [P.LANCE]: '香車は前にまっすぐ進み、戻れません。',
    [P.GOLD]: '金は斜め後ろに動けません。',
    [P.SILVER]: '銀は斜め後ろに引けますが、真横には動けません。',
    [P.ROOK]: '飛車は縦と横に利きます。',
    [P.BISHOP]: '角は斜めに利きます。',
    [P.DRAGON]: '竜は斜めにも一歩動けます。',
    [P.HORSE]: '馬は縦横にも一歩動けます。',
  };
  const point = rule[type] ?? '金と同じ動きです。';
  return {
    short: point,
    lead: sq + 'の' + name + 'はどう動けますか？',
    detail: point + (g?.text ?? f.explanation),
  };
}

function live(c: Context, frames?: Frame[]): Script {
  const { f, who, next, name, to, last, previous, n, pos } = c;
  const g = f.guide,
    sq = at(to);
  if (f.mate)
    return {
      short: 'ここで決着！',
      lead: who + 'が決めました！',
      detail: last?.defense
        ? last.move + 'としのいだ玉を、さらに追い詰めました。'
        : (g?.text ?? '詰みです。'),
    };
  if (f.check) {
    let count = 1;
    if (frames) for (let i = n - 3; i >= 0 && frames[i].check; i -= 2) count++;
    const call = f.defense
      ? '王手を返した！'
      : count > 1
        ? count + '回連続の王手！'
        : f.promoted
          ? name + 'を作って王手！'
          : f.capture
            ? f.capture + 'を取って王手！'
            : who + 'から王手！';
    const only = f.responses === 1 && listLegalMoves(pos)[0];
    if (only) {
      const answer = '防ぐなら、' + formatMove(pos, only) + 'だけ！';
      return { short: '王手！' + answer, lead: call, detail: answer };
    }
    const detail =
      f.responses === 1
        ? next + '、残された受けはたった一手です！'
        : g?.escapes?.length === 0
          ? '玉は動けません！　' + (g.response ?? '')
          : next + '、ここは' + f.responses + '通りの応手があります。';
    return { short: call, lead: call, detail };
  }
  if (f.defense)
    return {
      short: f.capture
        ? f.capture + 'を取ってしのいだ！'
        : g?.label === '合駒'
          ? name + 'で止めた！'
          : sq + 'へ脱出！',
      lead: last?.responses === 1 ? undefined : who + '、王手をしのぎます！',
      detail:
        g?.label === '合駒'
          ? sq + 'に' + name + 'を入れて、王手を止めた！'
          : f.capture
            ? f.capture + 'を取り、今度は' + next + 'の手番です。'
            : sq + 'へ玉が逃れました。',
    };
  if (g?.label === '両取り')
    return {
      short: forkTargets(c) + 'の両取り！',
      lead: name + 'が両取りをかけた！',
      detail: g.text,
      joke: frames?.slice(Math.max(0, n - 13), n - 1).some((h) => h.guide?.label === '両取り')
        ? undefined
        : '両方逃がしたいけど、指せるのは一手です！',
    };
  if (f.feature === 'sidePawn')
    return {
      short: '横歩までさらった！',
      lead: '飛車が横に走った！',
      detail: sq + 'の歩も取りました。さあ、' + next + 'はこの飛車を追いますか？',
      joke: '歩を拾いに来た飛車、帰りの道も確保したいですね。',
    };
  if (f.promoted)
    return {
      short: name + 'が誕生！',
      lead: who + '、' + sq + 'に' + name + 'を作った！',
      detail: f.target
        ? 'さっそく' + f.target + 'を狙っています！'
        : f.capture
          ? f.capture + 'まで持駒に加わりました。'
          : f.explanation,
    };
  if (f.capture) {
    const back = last?.capture && last.usi.slice(2, 4) === to.usi;
    const third = back && previous?.capture && previous.usi.slice(2, 4) === to.usi;
    const lead = third
      ? sq + 'で三手続けて取り合いです！'
      : back
        ? f.capture + 'をすぐに取り返した！'
        : last?.capture
          ? '今度は' + who + 'が' + f.capture + 'を取った！'
          : who + '、' + f.capture + 'を奪った！';
    return {
      short:
        (third ? f.capture + 'を取り返した！' : lead) + (f.target ? f.target + 'にも当てた！' : ''),
      lead,
      detail: f.target
        ? 'さらに' + f.target + 'にも当たっています！'
        : back
          ? last.move + 'に、' + name + 'で応じました。'
          : sq + 'まで' + name + 'が出てきました。',
      joke: third ? '盤面を追うカメラが動かずに済みますね。' : undefined,
    };
  }
  if (f.target)
    return {
      short: f.target + 'を狙った！',
      lead:
        last?.threat === f.usi.slice(0, 2)
          ? '逃げながら反撃だ！'
          : f.usi[1] === '*'
            ? '持駒を打って攻めに出た！'
            : who + 'が仕掛けます！',
      detail: sq + 'の' + name + 'が' + f.target + 'を狙います。',
    };
  if (g?.label === '開いた筋') {
    const [from, end] = g.arrows[0];
    const slider = pieceName(pos.board.at(Square.newByUSI(from)!)!.type);
    return {
      short: slider + 'の利きが' + coord(end) + 'まで伸びた！',
      lead:
        last?.guide?.label === '開いた筋'
          ? next + 'に続いて' + who + 'も道を開けた！'
          : who + '、' + slider + 'の道が開きました！',
      detail: coord(from) + 'から一気に' + coord(end) + 'まで利いています。',
    };
  }
  if (g?.label === '守り')
    return {
      short: coord(g.arrows[0][1]) + 'に援軍！',
      lead:
        last?.threat === g.arrows[0][1]
          ? '狙われた駒を守った！'
          : sq + 'に' + name + 'が加わります！',
      detail: g.text,
    };
  if (c.type === P.KING)
    return {
      short: '玉が' + sq + 'へ！',
      lead:
        previous?.usi.slice(2, 4) === f.usi.slice(0, 2)
          ? '玉を続けて動かします！'
          : who + '、玉を' + sq + 'へ！',
      detail: g?.text ?? f.explanation,
    };
  if (f.feature === 'mirror')
    return {
      short: 'また鏡写しです！',
      lead: '三度続けて鏡写し！',
      detail: 'どちらが先に形を変えるでしょうか。',
      joke: '盤をひっくり返しても気づかれそうにありませんね。',
    };
  const push = previous?.usi.slice(2, 4) === f.usi.slice(0, 2);
  const lead = push
    ? name + 'を続けて動かした！'
    : f.usi[1] === '*'
      ? sq + 'に持駒を投入！'
      : last?.usi[2] === f.usi[2]
        ? to.file + '筋に両者の手が集まります！'
        : who + 'は' + to.file + '筋から動きます！';
  return { short: lead, lead, detail: g?.label === '歩の利き' ? g.text : f.explanation };
}

function script(c: Context, role: Role, frames?: Frame[]) {
  if (c.a?.allowsMate && !c.f.end && !c.f.check && !c.f.mate) {
    const warning =
      role === 'class'
        ? '相手が次に一手で詰ませる場所を探しましょう。'
        : role === 'study'
          ? '相手に一手詰めがあります。王手の候補を洗い出しましょう。'
          : '次の一手で決着のチャンス！';
    return {
      short: role === 'study' ? '相手に一手詰めがあります。' : warning,
      lead: c.f.defense ? '王手を外しました。' : undefined,
      detail: warning,
    };
  }
  return role === 'class' ? lesson(c, frames) : role === 'study' ? study(c) : live(c, frames);
}

export function rolePoint(f: Frame, n: number, role: Role, a?: Evaluation, frames?: Frame[]) {
  const c = context(f, n, a, frames);
  if (!c) return f.explanation;
  const point = script(c, role, frames).short;
  return (f.check && !f.mate && !point.includes('王手') ? '王手。' : '') + point;
}

export function roleDialogue(
  f: Frame,
  n: number,
  role: Role,
  tone: Tone,
  a?: Evaluation,
  frames?: Frame[],
  analysis = '',
  repeat = false,
): DialogueLine[] {
  const c = context(f, n, a, frames);
  if (c) c.repeat = repeat;
  const s: Script = c ? script(c, role, frames) : { detail: f.explanation, short: f.explanation };
  const calm = tone === 'calm',
    hot = role === 'hot';
  const intro = n + '手目、' + f.move + '。';
  const lines: DialogueLine[] = [];
  const add = (listener: boolean, text: string, delivery?: DialogueLine['delivery']) => {
    const meta = PERSONAS[role];
    lines.push({
      role: listener ? 'listener' : 'commentator',
      speakerLabel: listener ? meta.listenerJa : meta.commentatorJa,
      text,
      speechText: toSpokenShogiJapanese(text),
      ...(!calm && delivery ? { delivery, pauseMs: delivery === 'dry' ? 240 : 150 } : {}),
    });
  };
  if (c && a && !f.mate && !f.check && !f.end && !a.allowsMate && !analysis) {
    const reply = legal(c.pos, a.replyUsi);
    const victim = reply?.capturedPieceType;
    if (
      tone === 'spicy' &&
      reply &&
      victim &&
      PIECE_VALUE[victim] >= 300 &&
      a.loss >= 300 &&
      a.best !== f.usi
    ) {
      const label = formatMove(c.pos, reply);
      const risk = label + 'で' + pieceName(victim) + 'を取られる筋';
      if (role === 'class') {
        s.lead =
          (f.guide?.label === '両取り' ? forkTargets(c) + 'の両取りでも、' : '') +
          '自分の' +
          pieceName(victim) +
          'は安全ですか？';
        s.detail = risk + 'があります。攻める前に相手の利きも確かめましょう。';
      } else if (role === 'study') s.lead = '本譜の難点は' + risk + 'です。';
      else {
        if (f.guide?.label === '両取り') s.lead = forkTargets(c) + 'の両取り！';
        s.detail = 'ここは危ない！　' + risk + 'があります。';
        s.joke = undefined;
      }
    }
  }
  if (c && role === 'study' && f.feature === 'mirror' && !s.lead)
    s.lead = '互いに鏡写しの手が続きますね。';
  if (f.defense && !f.check && role === 'study' && !s.lead && !s.detail.includes('受け'))
    s.lead = '王手をしのぎました。';
  if (
    !calm &&
    !analysis &&
    !f.end &&
    !f.check &&
    !f.defense &&
    !s.joke &&
    (tone !== 'spicy' || !a || a.loss < 300)
  ) {
    if (f.feature === 'mirror' && role === 'study') s.joke = '検討用の盤も、半分で足りそうですね。';
    if (f.feature === 'sidePawn' && role === 'class')
      s.joke = '歩を一枚もらって、飛車を置き忘れないようにします。';
    if (f.feature === 'return' && role === 'hot') s.joke = '飛車だけ巻き戻しましたね。';
  }
  if (
    role === 'class' &&
    !f.check &&
    !f.defense &&
    !f.mate &&
    f.guide?.label !== '両取り' &&
    n % 3 === 0 &&
    !s.detail.startsWith('はい') &&
    !s.lead?.includes('安全') &&
    !s.lead?.includes('「同」') &&
    !s.lead?.includes('打てない筋')
  )
    s.lead = s.detail === f.guide?.text ? s.short : undefined;
  const peak =
    hot &&
    (f.mate ||
      analysis.includes('逆転') ||
      ['角', '飛車', '馬', '竜'].includes(f.capture ?? '') ||
      (f.check && !c?.previous?.check));
  const restrained = calm || (hot && !peak && !f.check && !f.capture && !f.target && !f.promoted);
  if (s.lead)
    add(
      true,
      intro + (restrained ? s.lead.replaceAll('！', '。') : s.lead),
      peak ? 'surprise' : undefined,
    );
  const detail = restrained ? s.detail.replaceAll('！', '。') : s.detail;
  add(
    false,
    (lines.length ? '' : intro) +
      detail +
      (calm ? analysis.replaceAll('！', '。') : analysis) +
      f.end,
    hot && f.mate ? 'quiet' : undefined,
  );
  if (!calm && !f.end && s.joke && !analysis) add(true, s.joke, 'dry');
  return lines;
}
