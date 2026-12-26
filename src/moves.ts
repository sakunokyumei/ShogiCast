import {
  handPieceTypes,
  isPromotable,
  type Move,
  MoveType,
  movableDirections,
  PieceType,
  type Position,
  resolveMoveType,
  reverseColor,
  Square,
} from 'tsshogi';

export const PIECE_VALUE: Record<PieceType, number> = {
  [PieceType.PAWN]: 100,
  [PieceType.LANCE]: 320,
  [PieceType.KNIGHT]: 360,
  [PieceType.SILVER]: 500,
  [PieceType.GOLD]: 560,
  [PieceType.BISHOP]: 820,
  [PieceType.ROOK]: 980,
  [PieceType.KING]: 15000,
  [PieceType.PROM_PAWN]: 540,
  [PieceType.PROM_LANCE]: 530,
  [PieceType.PROM_KNIGHT]: 540,
  [PieceType.PROM_SILVER]: 550,
  [PieceType.HORSE]: 1120,
  [PieceType.DRAGON]: 1300,
};

/**
 * Enumerates legal candidate moves for a position (fast tactical scan for smartphones).
 */
export function listLegalMoves(pos: Position): Move[] {
  const moves: Move[] = [];
  const side = pos.color;

  // Board piece moves
  for (const from of pos.board.listNonEmptySquares()) {
    const piece = pos.board.at(from);
    if (!piece || piece.color !== side) continue;
    for (const dir of movableDirections(piece)) {
      const slide = resolveMoveType(piece, dir) === MoveType.LONG;
      for (let to = from.neighbor(dir); to.valid; to = to.neighbor(dir)) {
        const target = pos.board.at(to);
        if (target?.color === side || target?.type === PieceType.KING) break;
        const base = pos.createMove(from, to)!;
        if (isPromotable(piece.type)) {
          const prom = base.withPromote();
          if (pos.isValidMove(prom)) moves.push(prom);
        }
        if (pos.isValidMove(base)) moves.push(base);
        if (!slide || target) break;
      }
    }
  }

  // Hand drops (limit pawn drops to non-occupied files quickly via isValidMove)
  const hand = pos.hand(side);
  for (const pt of handPieceTypes) {
    if (hand.count(pt) <= 0) continue;
    for (const to of Square.all) {
      if (pos.board.at(to)) continue;
      const drop = pos.createMove(pt, to);
      if (drop && pos.isValidMove(drop)) {
        moves.push(drop);
      }
    }
  }

  return moves;
}

export function kingDistance(a: Square, b: Square): number {
  return Math.max(Math.abs(a.file - b.file), Math.abs(a.rank - b.rank));
}

export function scoreMoveTactically(pos: Position, move: Move): number {
  let score = 0;
  const enemyColor = reverseColor(pos.color);
  const enemyKing = pos.board.findKing(enemyColor);
  const ownKing = pos.board.findKing(pos.color);

  if (move.capturedPieceType) {
    score += PIECE_VALUE[move.capturedPieceType] * 1.15;
  }
  if (move.promote) {
    score += 320;
  }
  if (!(move.from instanceof Square)) {
    // Drop move
    score += 110;
  }
  if (enemyKing) {
    const dist = kingDistance(move.to, enemyKing);
    if (dist === 1) score += 450;
    else if (dist === 2) score += 220;
  }
  if (ownKing && kingDistance(move.to, ownKing) <= 2 && move.capturedPieceType) {
    score += 240; // Defensive recapture near own King
  }

  const clone = pos.clone();
  if (clone.doMove(move)) {
    if (clone.checked) {
      score += 480;
    }
    // Penalize hanging destination square slightly unless checking
    const enemyAttackers = clone.board.hasPower(move.to, enemyColor);
    const ownDefenders = clone.board.hasPower(move.to, pos.color);
    if (enemyAttackers && !ownDefenders) {
      score -= PIECE_VALUE[move.pieceType] * 0.55;
    }
  }
  return score;
}

/**
 * Picks a sharp alternative move + 1-ply opponent reply for a turning-point position.
 */
export function suggestAlternativeLine(pos: Position, actualUsi: string): string[] {
  const legal = listLegalMoves(pos);
  let bestAlt: Move | null = null;
  let bestScore = -Infinity;

  for (const m of legal) {
    if (m.usi === actualUsi) continue;
    // Avoid trivial unpromoted versions of the exact same move unless meaningful
    if (actualUsi === m.usi + '+') continue;
    const s = scoreMoveTactically(pos, m);
    if (s > bestScore) {
      bestScore = s;
      bestAlt = m;
    }
  }

  if (!bestAlt) return [];

  const line = [bestAlt.usi];
  const nextPos = pos.clone();
  if (nextPos.doMove(bestAlt)) {
    const replies = listLegalMoves(nextPos);
    let topReply: Move | null = null;
    let topReplyScore = -Infinity;
    for (const r of replies) {
      const rs = scoreMoveTactically(nextPos, r);
      if (rs > topReplyScore) {
        topReplyScore = rs;
        topReply = r;
      }
    }
    if (topReply) line.push(topReply.usi);
  }
  return line;
}
