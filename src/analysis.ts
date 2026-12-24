import {
  Color,
  formatMove,
  handPieceTypes,
  isPromotable,
  type Move,
  PieceType as P,
  Position,
  promotedPieceType,
  reverseColor,
  Square,
  unpromotedPieceType,
} from 'tsshogi';
import { listLegalMoves, PIECE_VALUE as value } from './moves';

export interface Evaluation {
  depth?: number;
  actualLine?: string[];
  /** Signed distance from the root, positive for the mover's mating line. */
  actualMateDistance?: number;
  bestMateDistance?: number;
  best: string;
  bestText: string;
  bestReply: string;
  bestLine: string[];
  reply: string;
  replyUsi?: string;
  score: number;
  loss: number;
  mate: boolean;
  missedMate: boolean;
  allowsMate: boolean;
  forcedThree: boolean;
}

const MATE = 30000;
const sign = (c: Color) => (c === Color.BLACK ? 1 : -1);
const dist = (a: Square, b: Square) =>
  Math.max(Math.abs(a.file - b.file), Math.abs(a.rank - b.rank));
const capture = (p: P) => value[p] + value[unpromotedPieceType(p)];

function placement(type: P, sq: Square, side: Color, own?: Square | null, enemy?: Square | null) {
  if (type === P.KING) return 0;
  const advance = side === Color.BLACK ? 9 - sq.rank : sq.rank - 1;
  const guard =
    own && (type === P.GOLD || type === P.SILVER) ? Math.max(0, 3 - dist(sq, own)) * 17 : 0;
  const pressure = enemy ? Math.max(0, 4 - dist(sq, enemy)) * 14 : 0;
  return advance * (type === P.PAWN ? 7 : 3) + guard + pressure;
}

function staticScore(pos: Position) {
  let score = 0;
  for (const side of [Color.BLACK, Color.WHITE]) {
    const own = pos.board.findKing(side),
      enemy = pos.board.findKing(reverseColor(side));
    for (const sq of pos.board.listSquaresByColor(side)) {
      const type = pos.board.at(sq)!.type;
      score += sign(side) * (value[type] + placement(type, sq, side, own, enemy));
    }
    for (const type of handPieceTypes)
      score += sign(side) * pos.hand(side).count(type) * value[type];
  }
  return score;
}

// Static exchange evaluation. Either side can decline the next capture.
function exchange(pos: Position, target: Square, depth = 4): number {
  const victim = pos.board.at(target)!;
  if (depth === 0 || victim.type === P.KING || !pos.board.hasPower(target, pos.color)) return 0;
  let gain = 0;
  for (const from of pos.listAttackers(target)) {
    if (pos.board.at(from)?.color !== pos.color) continue;
    const m = pos.createMove(from, target)!;
    const take =
      isPromotable(m.pieceType) && pos.isValidMove(m.withPromote()) ? m.withPromote() : m;
    if (!pos.doMove(take)) continue;
    gain = Math.max(gain, priority(take) - exchange(pos, target, depth - 1));
    pos.undoMove(take);
  }
  return gain;
}

function priority(m: Move) {
  return (
    (m.capturedPieceType ? capture(m.capturedPieceType) : 0) +
    (m.promote ? value[promotedPieceType(m.pieceType)] - value[m.pieceType] : 0)
  );
}

function mateInOne(pos: Position) {
  for (const m of listLegalMoves(pos)) {
    pos.doMove(m, { ignoreValidation: true });
    const mate = pos.checked && listLegalMoves(pos).length === 0;
    pos.undoMove(m);
    if (mate) return m;
  }
}

// Two-ply minimax. Search the played move first, then prune alternatives once a refutation is found.
export function analyse(sfen: string, usi: string): Evaluation {
  const pos = Position.newBySFEN(sfen)!;
  const side = sign(pos.color);
  const legal = listLegalMoves(pos);
  const actual = legal.find((m) => m.usi === usi);
  if (!actual) throw new Error('本譜の手が不正です');
  const moves = [
    actual,
    ...legal.filter((m) => m !== actual).sort((a, b) => priority(b) - priority(a)),
  ];
  let best = actual,
    bestScore = -Infinity,
    actualScore = 0;
  let bestReply = '',
    reply = '';
  let replyUsi: string | undefined;
  let bestLine: string[] = [];
  for (const m of moves) {
    pos.doMove(m, { ignoreValidation: true });
    const base = staticScore(pos) * side;
    const replies = listLegalMoves(pos).sort((a, b) => priority(b) - priority(a));
    // Prove a three-ply mate only if every legal defense is covered.
    let forcing = pos.checked && replies.length > 0 && replies.length <= 6;
    let finish: Move | undefined;
    const own = pos.board.findKing(pos.color),
      enemy = pos.board.findKing(m.color);
    let worst = replies.length ? Infinity : pos.checked ? MATE : base;
    let response: Move | undefined;
    for (const r of replies) {
      const end = r.promote ? promotedPieceType(r.pieceType) : r.pieceType;
      let score = base - priority(r) - placement(end, r.to, r.color, own, enemy);
      if (r.from instanceof Square) score += placement(r.pieceType, r.from, r.color, own, enemy);
      if (r.capturedPieceType) score -= placement(r.capturedPieceType, r.to, m.color, enemy, own);
      pos.doMove(r, { ignoreValidation: true });
      const mate = forcing ? mateInOne(pos) : undefined;
      if (mate) score = MATE - 1;
      else {
        forcing = false;
        if (pos.checked && !listLegalMoves(pos).length) score = -MATE;
        else score += exchange(pos, r.to);
      }
      pos.undoMove(r);
      if (score < worst) {
        worst = score;
        response = r;
        finish = mate;
      }
      if (worst <= bestScore || worst === -MATE) break;
    }
    if (m === actual || worst > bestScore) {
      const text = response ? formatMove(pos, response) : '';
      if (m === actual) {
        actualScore = worst;
        reply = text;
        replyUsi = response?.usi;
      }
      bestScore = worst;
      best = m;
      bestReply = text;
      bestLine = [m.usi];
      if (response) bestLine.push(response.usi);
      if (finish) bestLine.push(finish.usi);
    }
    pos.undoMove(m);
    if (bestScore === MATE) break;
  }
  return {
    best: best.usi,
    bestText: formatMove(pos, best),
    bestReply,
    bestLine,
    reply,
    replyUsi,
    forcedThree: bestScore === MATE - 1,
    score: side * actualScore,
    loss: bestScore - actualScore,
    mate: actualScore === MATE,
    missedMate: bestScore === MATE && best !== actual,
    allowsMate: actualScore === -MATE,
  };
}
