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
  SILVER = 4,
  GOLD = 5,
  BISHOP = 6,
  ROOK = 7,
  KING = 8,
  HORSE = 13,
  DRAGON = 14;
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
export const PIECE_VAL = new Int16Array([0, ...types.map((t) => PIECE_VALUE[t])]);
// Hand pieces are slightly more flexible than board pieces in Shogi.
const HAND_VAL = new Int16Array([0, 110, 340, 385, 535, 595, 860, 1040]);
const promote = new Int8Array([
  0,
  ...types.map((t) => (isPromotable(t) ? code(promotedPieceType(t)) : 0)),
]);
const plain = new Int8Array([0, ...types.map((t) => code(unpromotedPieceType(t)))]);
const squares = new Int16Array(Square.all.map((s) => (s.y + 2) * W + s.x + 2));
const names: string[] = [];
Square.all.forEach((s, i) => (names[squares[i]] = s.usi));

// Precomputed coordinate tables eliminate division and modulo in hot loops.
const fileOf = new Int8Array(W * W);
const rankOf = new Int8Array(W * W);
const relRankB = new Int8Array(W * W);
const relRankW = new Int8Array(W * W);
for (let sq = 0; sq < W * W; sq++) {
  fileOf[sq] = sq % W;
  rankOf[sq] = Math.floor(sq / W);
  relRankB[sq] = rankOf[sq] - 1;
  relRankW[sq] = 11 - rankOf[sq];
}

// Compact procedural Piece-Square Tables (material + positional value) indexed by (sq << 5) | (id + 15).
const PST = new Int16Array(W * W * 32);
for (let i = 0; i < 81; i++) {
  const sq = squares[i];
  const f = fileOf[sq] - 2; // 0..8
  const centerDist = Math.abs(f - 4); // 0 at file 5, 4 at edges
  for (let side = -1; side <= 1; side += 2) {
    const r = side > 0 ? relRankB[sq] : relRankW[sq]; // 1 (enemy back rank) .. 9 (own back rank)
    const adv = 9 - r; // 0..8
    for (let t = 1; t <= 14; t++) {
      let val = t === KING ? 0 : PIECE_VAL[t];
      if (t === KING) {
        // Prefer castled king on back two ranks away from center file.
        const backBonus = r === 9 ? 25 : r === 8 ? 35 : r === 7 ? 0 : -(7 - r) * 35;
        const castleBonus = centerDist === 2 || centerDist === 3 ? 25 : centerDist === 0 ? -25 : 5;
        val += backBonus + castleBonus;
      } else if (t === PAWN) {
        val += adv * 8 + (4 - centerDist) * 2;
      } else if (t === LANCE) {
        val += adv * 4;
      } else if (t === KNIGHT) {
        val += adv * 5 + (r <= 5 ? 15 : 0) - (centerDist === 4 ? 12 : 0);
      } else if (t === SILVER) {
        val += adv * 4 + (4 - centerDist) * 4;
      } else if (t === GOLD || (t >= 9 && t <= 12)) {
        val += adv * 4 + (4 - centerDist) * 5 + (r <= 3 ? 18 : 0);
      } else if (t === BISHOP) {
        val += adv * 3 + (4 - centerDist) * 6;
      } else if (t === ROOK) {
        val += adv * 4 + (r <= 3 ? 40 : 0);
      } else if (t === HORSE) {
        val += adv * 4 + (4 - centerDist) * 10 + (r <= 3 ? 35 : 0);
      } else if (t === DRAGON) {
        val += adv * 5 + (4 - centerDist) * 6 + (r <= 3 ? 55 : 0);
      }
      PST[(sq << 5) | (side * t + 15)] = side * val;
    }
  }
}

// Precomputed 5x5 neighborhood offsets and weights around a king (distance 1..2).
const KING_RING_OFFSETS: number[] = [];
const KING_RING_GUARD: number[] = [];
const KING_RING_ATTACK: number[] = [];
for (let dy = -2; dy <= 2; dy++) {
  for (let dx = -2; dx <= 2; dx++) {
    if (dx === 0 && dy === 0) continue;
    const d = Math.max(Math.abs(dx), Math.abs(dy));
    KING_RING_OFFSETS.push(dy * W + dx);
    KING_RING_GUARD.push((3 - d) * 18); // d=1 -> 36, d=2 -> 18
    KING_RING_ATTACK.push((4 - d) * 15); // d=1 -> 45, d=2 -> 30
  }
}
const RING_LEN = KING_RING_OFFSETS.length;

// Piece-specific attack weight multiplier around enemy king (scaled by 16).
const ATK_WEIGHT = new Int8Array([0, 8, 10, 14, 16, 18, 16, 18, 0, 18, 16, 16, 18, 22, 24]);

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
const sliderDirs: number[] = [];
const knightDirs: number[] = [];
{
  const offsets = new Set<number>();
  for (let t = 1; t < rays.length; t++)
    for (const { delta, slide } of rays[t]) {
      offsets.add(delta);
      attacks[32 + delta][t] = slide ? 2 : 1;
    }
  for (const d of offsets) {
    if (Math.abs(d) > W + 1) knightDirs.push(d);
    else sliderDirs.push(d);
  }
}

// Deterministic 64-bit (2x32-bit) Zobrist tables for O(1) incremental position hashing.
let zSeed = 0x9e3779b9 | 0;
function nextRand32(): number {
  zSeed = (zSeed + 0x6d2b79f5) | 0;
  let t = Math.imul(zSeed ^ (zSeed >>> 15), 1 | zSeed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return (t ^ (t >>> 14)) | 0;
}
const Z_BOARD_LO = new Int32Array(W * W * 32);
const Z_BOARD_HI = new Int32Array(W * W * 32);
for (let i = 0; i < Z_BOARD_LO.length; i++) {
  Z_BOARD_LO[i] = nextRand32();
  Z_BOARD_HI[i] = nextRand32();
}
const Z_HAND_LO = new Int32Array(16 * 20);
const Z_HAND_HI = new Int32Array(16 * 20);
for (let i = 0; i < Z_HAND_LO.length; i++) {
  Z_HAND_LO[i] = nextRand32();
  Z_HAND_HI[i] = nextRand32();
}
const Z_SIDE_LO = nextRand32();
const Z_SIDE_HI = nextRand32();

const mandatory = (type: number, rank: number) =>
  (rank <= 1 && (type === PAWN || type === LANCE)) || (rank <= 2 && type === KNIGHT);
const PROMOTE = 65536;
const fromOf = (m: number) => (m >> 8) & 255;
const scratchMoves = new Int32Array(768);

export function usi(m: number) {
  const from = fromOf(m);
  return (
    (from <= 7 ? `${pieceTypeToSFEN(types[from - 1])}*` : names[from]) +
    names[m & 255] +
    (m & PROMOTE ? '+' : '')
  );
}

export class SearchBoard {
  readonly board = new Int8Array(W * W).fill(WALL);
  readonly hands = new Int8Array(16);
  readonly kings = new Int16Array(3);
  side: number;
  hashLo = 0;
  hashHi = 0;
  // Incrementally maintained material + PST score from Sente's perspective.
  baseEval = 0;
  // Byte pairs encode every square and hand count without hash collisions.
  private packed = new Uint16Array(50);

  constructor(pos: Position) {
    this.side = pos.color === Color.BLACK ? 1 : -1;
    let hLo = this.side < 0 ? Z_SIDE_LO : 0;
    let hHi = this.side < 0 ? Z_SIDE_HI : 0;
    let evalSum = 0;
    Square.all.forEach((s, i) => {
      const p = pos.board.at(s),
        sq = squares[i];
      const id = p ? code(p.type) * (p.color === Color.BLACK ? 1 : -1) : 0;
      this.board[sq] = id;
      if (id) {
        const idx = (sq << 5) | (id + 15);
        hLo ^= Z_BOARD_LO[idx];
        hHi ^= Z_BOARD_HI[idx];
        evalSum += PST[idx];
        if (Math.abs(id) === KING) this.kings[1 + Math.sign(id)] = sq;
      }
    });
    for (let t = 1; t <= 7; t++) {
      const bCnt = pos.hand(Color.BLACK).count(types[t - 1]);
      const wCnt = pos.hand(Color.WHITE).count(types[t - 1]);
      this.hands[t] = bCnt;
      this.hands[8 + t] = wCnt;
      evalSum += HAND_VAL[t] * (bCnt - wCnt);
      if (bCnt) {
        hLo ^= Z_HAND_LO[t * 20 + bCnt];
        hHi ^= Z_HAND_HI[t * 20 + bCnt];
      }
      if (wCnt) {
        hLo ^= Z_HAND_LO[(8 + t) * 20 + wCnt];
        hHi ^= Z_HAND_HI[(8 + t) * 20 + wCnt];
      }
    }
    this.hashLo = hLo;
    this.hashHi = hHi;
    this.baseEval = evalSum;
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
    const b = this.board;
    const enemyKnight = -side * KNIGHT;
    if (b[king + knightDirs[0] * side] === enemyKnight) return true;
    if (b[king + knightDirs[1] * side] === enemyKnight) return true;
    for (let i = 0; i < 8; i++) {
      const d = sliderDirs[i];
      const step = d * side;
      let sq = king + step;
      const power = attacks[32 + d];
      let p = b[sq];
      if (p) {
        const ep = -p * side;
        if (ep > 0 && ep <= 14 && power[ep]) return true;
        continue;
      }
      do {
        sq += step;
        p = b[sq];
      } while (!p);
      const ep = -p * side;
      if (ep > 0 && ep <= 14 && power[ep] === 2) return true;
    }
    return false;
  }

  // Zero-allocation pseudo-legal move generator writing into a preallocated buffer.
  generateMoves(out: Int32Array, offset: number, tactical = false, boardOnly = false): number {
    let n = offset;
    const b = this.board,
      side = this.side;
    const relRank = side > 0 ? relRankB : relRankW;
    let pawnFiles = 0;
    for (let i = 0; i < 81; i++) {
      const from = squares[i];
      const t = b[from] * side;
      if (t <= 0) continue;
      if (t === PAWN) pawnFiles |= 1 << fileOf[from];
      const prom = promote[t];
      const canPromote = prom !== 0 && relRank[from] <= 3;
      const pieceRays = rays[t];
      for (let r = 0; r < pieceRays.length; r++) {
        const { delta, slide } = pieceRays[r];
        const step = delta * side;
        for (let to = from + step; b[to] !== WALL; to += step) {
          const target = b[to] * side;
          if (target > 0 || target === -KING) break;
          const rank = relRank[to],
            m = (from << 8) | to;
          if (canPromote || (prom !== 0 && rank <= 3)) out[n++] = m | PROMOTE;
          if ((!tactical || target !== 0) && !mandatory(t, rank)) out[n++] = m;
          if (!slide || target !== 0) break;
        }
      }
    }
    if (!tactical && !boardOnly) {
      const handBase = side > 0 ? 0 : 8;
      for (let t = 1; t <= 7; t++) {
        if (!this.hands[handBase + t]) continue;
        const dropPrefix = t << 8;
        for (let i = 0; i < 81; i++) {
          const to = squares[i];
          if (b[to] !== 0 || mandatory(t, relRank[to])) continue;
          if (t === PAWN && (pawnFiles & (1 << fileOf[to])) !== 0) continue;
          out[n++] = dropPrefix | to;
        }
      }
    }
    return n - offset;
  }

  // Pseudo-legal candidates. Validate self-check lazily, after ordering.
  moves(tactical = false, boardOnly = false) {
    const count = this.generateMoves(scratchMoves, 0, tactical, boardOnly);
    const out: number[] = new Array(count);
    for (let i = 0; i < count; i++) out[i] = scratchMoves[i];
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
    let hLo = this.hashLo ^ Z_SIDE_LO;
    let hHi = this.hashHi ^ Z_SIDE_HI;
    let ev = this.baseEval;
    if (from <= 7) {
      const slot = hand + from;
      const oldCnt = this.hands[slot];
      const newCnt = oldCnt - 1;
      this.hands[slot] = newCnt;
      const hOff = slot * 20;
      hLo ^= Z_HAND_LO[hOff + oldCnt] ^ (newCnt ? Z_HAND_LO[hOff + newCnt] : 0);
      hHi ^= Z_HAND_HI[hOff + oldCnt] ^ (newCnt ? Z_HAND_HI[hOff + newCnt] : 0);
      const placed = side * from;
      b[to] = placed;
      const tIdx = (to << 5) | (placed + 15);
      hLo ^= Z_BOARD_LO[tIdx];
      hHi ^= Z_BOARD_HI[tIdx];
      ev += PST[tIdx] - side * HAND_VAL[from];
    } else {
      const orig = b[from];
      const fIdx = (from << 5) | (orig + 15);
      hLo ^= Z_BOARD_LO[fIdx];
      hHi ^= Z_BOARD_HI[fIdx];
      ev -= PST[fIdx];
      const moved = m & PROMOTE ? side * promote[orig * side] : orig;
      b[from] = 0;
      if (captured) {
        const cIdx = (to << 5) | (captured + 15);
        hLo ^= Z_BOARD_LO[cIdx];
        hHi ^= Z_BOARD_HI[cIdx];
        ev -= PST[cIdx];
        const pt = plain[captured < 0 ? -captured : captured];
        const slot = hand + pt;
        const oldCnt = this.hands[slot];
        const newCnt = oldCnt + 1;
        this.hands[slot] = newCnt;
        const hOff = slot * 20;
        hLo ^= (oldCnt ? Z_HAND_LO[hOff + oldCnt] : 0) ^ Z_HAND_LO[hOff + newCnt];
        hHi ^= (oldCnt ? Z_HAND_HI[hOff + oldCnt] : 0) ^ Z_HAND_HI[hOff + newCnt];
        ev += side * HAND_VAL[pt];
      }
      b[to] = moved;
      const tIdx = (to << 5) | (moved + 15);
      hLo ^= Z_BOARD_LO[tIdx];
      hHi ^= Z_BOARD_HI[tIdx];
      ev += PST[tIdx];
      if (moved === side * KING) this.kings[1 + side] = to;
    }
    this.hashLo = hLo;
    this.hashHi = hHi;
    this.baseEval = ev;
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
    const count = this.generateMoves(scratchMoves, 0, false, true);
    for (let i = 0; i < count; i++) {
      const m = scratchMoves[i];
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
    let hLo = this.hashLo ^ Z_SIDE_LO;
    let hHi = this.hashHi ^ Z_SIDE_HI;
    let ev = this.baseEval;
    if (from <= 7) {
      const placed = b[to];
      const tIdx = (to << 5) | (placed + 15);
      hLo ^= Z_BOARD_LO[tIdx];
      hHi ^= Z_BOARD_HI[tIdx];
      ev -= PST[tIdx] - side * HAND_VAL[from];
      const slot = hand + from;
      const oldCnt = this.hands[slot];
      const newCnt = oldCnt + 1;
      this.hands[slot] = newCnt;
      const hOff = slot * 20;
      hLo ^= (oldCnt ? Z_HAND_LO[hOff + oldCnt] : 0) ^ Z_HAND_LO[hOff + newCnt];
      hHi ^= (oldCnt ? Z_HAND_HI[hOff + oldCnt] : 0) ^ Z_HAND_HI[hOff + newCnt];
    } else {
      const moved = b[to];
      const tIdx = (to << 5) | (moved + 15);
      hLo ^= Z_BOARD_LO[tIdx];
      hHi ^= Z_BOARD_HI[tIdx];
      ev -= PST[tIdx];
      const orig = m & PROMOTE ? side * plain[moved * side] : moved;
      b[from] = orig;
      const fIdx = (from << 5) | (orig + 15);
      hLo ^= Z_BOARD_LO[fIdx];
      hHi ^= Z_BOARD_HI[fIdx];
      ev += PST[fIdx];
      if (orig === side * KING) this.kings[1 + side] = from;
      if (captured) {
        const cIdx = (to << 5) | (captured + 15);
        hLo ^= Z_BOARD_LO[cIdx];
        hHi ^= Z_BOARD_HI[cIdx];
        ev += PST[cIdx];
        const pt = plain[captured < 0 ? -captured : captured];
        const slot = hand + pt;
        const oldCnt = this.hands[slot];
        const newCnt = oldCnt - 1;
        this.hands[slot] = newCnt;
        const hOff = slot * 20;
        hLo ^= Z_HAND_LO[hOff + oldCnt] ^ (newCnt ? Z_HAND_LO[hOff + newCnt] : 0);
        hHi ^= Z_HAND_HI[hOff + oldCnt] ^ (newCnt ? Z_HAND_HI[hOff + newCnt] : 0);
        ev -= side * HAND_VAL[pt];
      }
    }
    b[to] = captured;
    this.hashLo = hLo;
    this.hashHi = hHi;
    this.baseEval = ev;
  }

  // Make/undo a null move (passing the turn) for Null Move Pruning.
  makeNull() {
    this.side = -this.side;
    this.hashLo ^= Z_SIDE_LO;
    this.hashHi ^= Z_SIDE_HI;
  }

  priority(m: number) {
    const from = fromOf(m),
      v = this.board[m & 255];
    const victim = v < 0 ? -v : v;
    const f = from <= 7 ? from : this.board[from];
    const t = f < 0 ? -f : f;
    return (
      (victim ? 10000 + PIECE_VAL[victim] * 8 - PIECE_VAL[t] : 0) +
      (m & PROMOTE ? 4000 + PIECE_VAL[promote[t]] - PIECE_VAL[t] : 0)
    );
  }

  evaluate() {
    let total = this.baseEval;
    const b = this.board;
    const bk = this.kings[2];
    const wk = this.kings[0];
    // Evaluate local king safety (guards & attackers within 5x5 neighborhood).
    if (bk) {
      for (let i = 0; i < RING_LEN; i++) {
        const p = b[bk + KING_RING_OFFSETS[i]];
        if (p === 0 || p === WALL) continue;
        if (p > 0) {
          if (p === GOLD || p === SILVER || (p >= 9 && p <= 12)) total += KING_RING_GUARD[i];
        } else {
          total -= (KING_RING_ATTACK[i] * ATK_WEIGHT[-p]) >> 4;
        }
      }
    }
    if (wk) {
      for (let i = 0; i < RING_LEN; i++) {
        const p = b[wk + KING_RING_OFFSETS[i]];
        if (p === 0 || p === WALL) continue;
        if (p < 0) {
          const t = -p;
          if (t === GOLD || t === SILVER || (t >= 9 && t <= 12)) total -= KING_RING_GUARD[i];
        } else {
          total += (KING_RING_ATTACK[i] * ATK_WEIGHT[p]) >> 4;
        }
      }
    }
    return this.side * total;
  }
}
export { WALL as ILLEGAL };
