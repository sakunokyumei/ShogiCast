import {
  handPieceTypes,
  isPromotable,
  type Move,
  MoveType,
  movableDirections,
  PieceType,
  type Position,
  resolveMoveType,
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
