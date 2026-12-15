import {
  Color,
  directionToDeltaMap,
  isPromotable,
  MoveType,
  movableDirections,
  PieceType as P,
  Piece,
  type Position,
  pieceTypeToSFEN,
  promotedPieceType,
  resolveMoveType,
  Square,
  unpromotedPieceType,
} from 'tsshogi';
import { PIECE_VALUE } from './sanitizer';

// Two sentinel ranks/files on each side let sliders and knights stop without edge cases.
// Signed piece ids: positive = sente, negative = gote. Drop sources 1..7 are off-board.
const W = 13,
  WALL = 99,
  PAWN = 1,
  LANCE = 2,
  KNIGHT = 3,
  GOLD = 5,
  KING = 8;
const types = [
  P.PAWN,
  P.LANCE,
  P.KNIGHT,
  P.SILVER,
  P.GOLD,
  P.BISHOP,
  P.ROOK,
  P.KING,
  P.PROM_PAWN,
  P.PROM_LANCE,
  P.PROM_KNIGHT,
  P.PROM_SILVER,
  P.HORSE,
  P.DRAGON,
];
const code = (type: P) => types.indexOf(type) + 1;
const value = [0, ...types.map((t) => PIECE_VALUE[t])];
const promote = [0, ...types.map((t) => (isPromotable(t) ? code(promotedPieceType(t)) : 0))];
const plain = [0, ...types.map((t) => code(unpromotedPieceType(t)))];
const squares = Square.all.map((s) => (s.y + 2) * W + s.x + 2);
const names: string[] = [];
Square.all.forEach((s, i) => (names[squares[i]] = s.usi));
const rays = [
  [],
  ...types.map((t) => {
    const piece = new Piece(Color.BLACK, t);
    return movableDirections(piece).map((dir) => {
      const d = directionToDeltaMap[dir];
      return { delta: d.y * W + d.x, slide: resolveMoveType(piece, dir) === MoveType.LONG };
    });
  }),
];
const attacks = Array.from({ length: 65 }, () => new Int8Array(15));
const offsets = new Set<number>();
for (let t = 1; t < rays.length; t++)
  for (const { delta, slide } of rays[t]) {
    offsets.add(delta);
    attacks[32 + delta][t] = slide ? 2 : 1;
  }
const directions = [...offsets];
const relativeRank = (sq: number, side: number) =>
  side > 0 ? Math.floor(sq / W) - 1 : 11 - Math.floor(sq / W);
const mandatory = (type: number, rank: number) =>
  (rank <= 1 && (type === PAWN || type === LANCE)) || (rank <= 2 && type === KNIGHT);
const PROMOTE = 65536;
const fromOf = (m: number) => (m >> 8) & 255;
export function usi(m: number) {
  const from = fromOf(m);
  return (
    (from <= 7 ? pieceTypeToSFEN(types[from - 1]) + '*' : names[from]) +
    names[m & 255] +
    (m & PROMOTE ? '+' : '')
  );
}

export class SearchBoard {
  readonly board = new Int8Array(W * W).fill(WALL);
  readonly hands = new Int8Array(16);
  readonly kings = new Int16Array(3);
  side: number;
  // Byte pairs encode every square and hand count without hash collisions.
  private packed = new Uint16Array(50);
  constructor(pos: Position) {
    this.side = pos.color === Color.BLACK ? 1 : -1;
    Square.all.forEach((s, i) => {
      const p = pos.board.at(s),
        sq = squares[i];
      const id = p ? code(p.type) * (p.color === Color.BLACK ? 1 : -1) : 0;
      this.board[sq] = id;
      if (Math.abs(id) === KING) this.kings[1 + Math.sign(id)] = sq;
    });
    for (let t = 1; t <= 7; t++) {
      this.hands[t] = pos.hand(Color.BLACK).count(types[t - 1]);
      this.hands[8 + t] = pos.hand(Color.WHITE).count(types[t - 1]);
    }
  }

  key() {
    for (let i = 0; i < 80; i += 2)
      this.packed[i >> 1] = (this.board[squares[i]] + 15) * 32 + this.board[squares[i + 1]] + 15;
    this.packed[40] = this.board[squares[80]] + 15 + (this.side > 0 ? 32 : 0);
    for (let i = 0; i < 16; i += 2)
      this.packed[41 + (i >> 1)] = this.hands[i] * 256 + this.hands[i + 1];
    return String.fromCharCode(...this.packed);
  }

  inCheck(side = this.side) {
    const king = this.kings[1 + side];
    if (!king) return false;
    for (const d of directions) {
      const step = d * side;
      let sq = king + step;
      const power = attacks[32 + d];
      if (power[-this.board[sq] * side]) return true;
      if (Math.abs(d) > W + 1) continue;
      while (!this.board[sq]) sq += step;
      if (power[-this.board[sq] * side] === 2) return true;
    }
    return false;
  }

  // Pseudo-legal candidates. Validate self-check lazily, after ordering.
  moves(tactical = false, boardOnly = false) {
    const out: number[] = [];
    const b = this.board,
      side = this.side;
    let pawnFiles = 0;
    for (const from of squares) {
      const t = b[from] * side;
      if (t <= 0) continue;
      if (t === PAWN) pawnFiles |= 1 << (from % W);
      const canPromote = promote[t] && relativeRank(from, side) <= 3;
      for (const { delta, slide } of rays[t]) {
        const step = delta * side;
        for (let to = from + step; b[to] !== WALL; to += step) {
          const target = b[to] * side;
          if (target > 0 || target === -KING) break;
          const rank = relativeRank(to, side),
            m = (from << 8) | to;
          if (canPromote || (promote[t] && rank <= 3)) out.push(m | PROMOTE);
          if ((!tactical || target) && !mandatory(t, rank)) out.push(m);
          if (!slide || target) break;
        }
      }
    }
    if (!tactical && !boardOnly)
      for (let t = 1; t <= 7; t++) {
        if (!this.hands[t + (side > 0 ? 0 : 8)]) continue;
        for (const to of squares) {
          if (b[to] || mandatory(t, relativeRank(to, side))) continue;
          if (t === PAWN && pawnFiles & (1 << (to % W))) continue;
          out.push((t << 8) | to);
        }
      }
    return out;
  }

  // Returns the signed captured piece, or WALL for an illegal move (already undone).
  make(m: number) {
    const from = fromOf(m),
      to = m & 255,
      side = this.side,
      b = this.board;
    const captured = b[to],
      hand = side > 0 ? 0 : 8;
    if (from <= 7) {
      this.hands[hand + from]--;
      b[to] = side * from;
    } else {
      b[to] = m & PROMOTE ? side * promote[b[from] * side] : b[from];
      b[from] = 0;
      if (captured) this.hands[hand + plain[Math.abs(captured)]]++;
      if (b[to] === side * KING) this.kings[1 + side] = to;
    }
    this.side = -side;
    if (
      this.inCheck(side) ||
      (from === PAWN && to - side * W === this.kings[1 - side] && !this.hasBoardReply())
    ) {
      this.undo(m, captured);
      return WALL;
    }
    return captured;
  }

  // A pawn checking from the adjacent square cannot be blocked by a drop.
  private hasBoardReply() {
    for (const m of this.moves(false, true)) {
      const cap = this.make(m);
      if (cap === WALL) continue;
      this.undo(m, cap);
      return true;
    }
    return false;
  }

  undo(m: number, captured: number) {
    const from = fromOf(m),
      to = m & 255,
      b = this.board;
    const side = (this.side = -this.side),
      hand = side > 0 ? 0 : 8;
    if (from <= 7) this.hands[hand + from]++;
    else {
      b[from] = m & PROMOTE ? side * plain[b[to] * side] : b[to];
      if (b[from] === side * KING) this.kings[1 + side] = from;
      if (captured) this.hands[hand + plain[Math.abs(captured)]]--;
    }
    b[to] = captured;
  }

  priority(m: number) {
    const from = fromOf(m),
      victim = Math.abs(this.board[m & 255]);
    const t = from <= 7 ? from : Math.abs(this.board[from]);
    return (
      (victim ? 10000 + value[victim] * 8 - value[t] : 0) +
      (m & PROMOTE ? 4000 + value[promote[t]] - value[t] : 0)
    );
  }

  evaluate() {
    let total = 0;
    for (let t = 1; t <= 7; t++) total += value[t] * (this.hands[t] - this.hands[t + 8]);
    for (const sq of squares) {
      const piece = this.board[sq];
      if (!piece || Math.abs(piece) === KING) continue;
      const side = Math.sign(piece),
        t = Math.abs(piece);
      const own = this.kings[1 + side],
        enemy = this.kings[1 - side];
      const x = sq % W,
        y = Math.floor(sq / W);
      const near = (k: number) => Math.max(Math.abs((k % W) - x), Math.abs(Math.floor(k / W) - y));
      const guard = own && (t === GOLD || t === 4) ? Math.max(0, 3 - near(own)) * 17 : 0;
      const attack = enemy ? Math.max(0, 4 - near(enemy)) * 14 : 0;
      total +=
        side * (value[t] + guard + attack + (9 - relativeRank(sq, side)) * (t === PAWN ? 7 : 3));
    }
    return this.side * total;
  }
}
export { WALL as ILLEGAL };
