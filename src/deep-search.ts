import { Color, formatMove, Position } from 'tsshogi';
import type { Evaluation } from './analysis';
import { ILLEGAL, PIECE_VAL, SearchBoard, usi } from './search-board';

const MATE = 30000,
  MATE_THRESHOLD = MATE - 100,
  INF = 32000,
  MAX_PLY = 64,
  MAX_MOVES = 768,
  PROMOTE = 65536,
  TT_SIZE = 1 << 17,
  TT_MASK = TT_SIZE - 1,
  TT_EXACT = 1,
  TT_LOWER = 2,
  TT_UPPER = 3,
  HIST_SIDE = 15 * 169,
  STOP = Symbol('deadline');

// Reusable module-level buffers avoid ~2.5 MB of typed-array allocation per search call.
const ttLo = new Int32Array(TT_SIZE);
const ttHi = new Int32Array(TT_SIZE);
const ttScore = new Int16Array(TT_SIZE);
const ttDepth = new Int8Array(TT_SIZE);
const ttFlag = new Uint8Array(TT_SIZE);
const ttMove = new Int32Array(TT_SIZE);
const ttGen = new Uint8Array(TT_SIZE);
const pvTable = new Int32Array(MAX_PLY * MAX_PLY);
const pvLen = new Int8Array(MAX_PLY);
const pathLo = new Int32Array(MAX_PLY);
const pathHi = new Int32Array(MAX_PLY);
const killer1 = new Int32Array(MAX_PLY);
const killer2 = new Int32Array(MAX_PLY);
const counterMove = new Int32Array(512);
const history = new Int16Array(2 * HIST_SIDE);
const moveBuf = new Int32Array(MAX_PLY * MAX_MOVES);
const scoreBuf = new Int32Array(MAX_PLY * MAX_MOVES);
const quietHistBuf = new Int32Array(MAX_PLY * 64);
let searchGen = 0;

const mateDistance = (score: number) =>
  Math.abs(score) > MATE_THRESHOLD ? Math.sign(score) * (MATE - Math.abs(score)) : undefined;

const toTTScore = (score: number, ply: number) =>
  score > MATE_THRESHOLD ? score + ply : score < -MATE_THRESHOLD ? score - ply : score;

const fromTTScore = (score: number, ply: number) =>
  score > MATE_THRESHOLD ? score - ply : score < -MATE_THRESHOLD ? score + ply : score;

export interface DeepResult extends Evaluation {
  depth: number;
  nodes: number;
  elapsed: number;
  actualLine: string[];
  candidateText: string;
  actualText: string;
}

function notation(sfen: string, moves: string[]) {
  const pos = Position.newBySFEN(sfen)!;
  return moves.map((u) => {
    const m = pos.createMoveByUSI(u);
    if (!m || !pos.isValidMove(m)) throw new Error('読み筋の検証に失敗しました');
    const label = formatMove(pos, m);
    pos.doMove(m, { ignoreValidation: true });
    return label;
  });
}

// Keep the last fully completed depth. Each iteration evaluates the played move
// with a full window before using its value as the lower bound for alternatives.
export function deepSearch(
  sfen: string,
  played: string,
  budgetMs: number,
  progress?: (result: DeepResult) => void,
  maxDepth = 20,
) {
  const start = performance.now(),
    deadline = start + budgetMs;
  const pos = Position.newBySFEN(sfen)!;
  const board = new SearchBoard(pos);
  const roots = board.moves();
  const actual = roots.find((m) => usi(m) === played);
  const recorded = pos.createMoveByUSI(played);
  if (!actual || !recorded || !pos.isValidMove(recorded)) throw new Error('本譜の手が不正です');

  // Advance generation instead of zeroing the entire TT every call.
  searchGen = (searchGen + 1) & 255;
  if (searchGen === 0) {
    ttFlag.fill(0);
    searchGen = 1;
  }
  killer1.fill(0);
  killer2.fill(0);
  counterMove.fill(0);
  history.fill(0);

  const curGen = searchGen;
  let nodes = 0,
    previous = 0,
    iterDepth = 0,
    prevPlayedScore = 0;
  let completed: DeepResult | undefined;
  let playedScore = 0;
  let playedMoves: number[] = [];

  function extractPv(ply: number): number[] {
    const base = ply * MAX_PLY;
    const len = pvLen[ply];
    const out: number[] = new Array(len);
    for (let i = 0; i < len; i++) out[i] = pvTable[base + i];
    return out;
  }

  function search(
    depth: number,
    alpha: number,
    beta: number,
    ply: number,
    allowNull: boolean,
    prevTo: number,
  ): number {
    if ((++nodes & 511) === 1 && performance.now() >= deadline) throw STOP;
    pvLen[ply] = 0;

    if (ply >= MAX_PLY - 1) return board.evaluate();

    // Mate distance pruning.
    if (ply > 0) {
      const mateAlpha = -MATE + ply;
      const mateBeta = MATE - ply - 1;
      if (alpha < mateAlpha) alpha = mateAlpha;
      if (beta > mateBeta) beta = mateBeta;
      if (alpha >= beta) return alpha;
    }

    const isPv = beta - alpha > 1;
    const checked = board.inCheck();

    // Check extension (bounded to prevent search explosion on perpetual checks).
    if (checked && ply > 0 && depth > 0 && ply < iterDepth + 4) {
      depth++;
    }

    const quiet = depth <= 0 && !checked;

    const hLo = board.hashLo;
    const hHi = board.hashHi;

    // Repetition detection along current search path.
    if (ply > 0 && depth > 0) {
      for (let i = ply - 2; i >= 0; i -= 2) {
        if (pathLo[i] === hLo && pathHi[i] === hHi) return 0;
      }
    }

    const initialAlpha = alpha;
    let best = -INF;
    let staticEval = -INF;

    if (quiet) {
      staticEval = board.evaluate();
      best = staticEval;
      if (best >= beta || depth <= -5) return best;
      if (best > alpha) alpha = best;
    }

    // Transposition table lookup (ignore stale entries from previous searches).
    let ttBest = 0;
    const ttIdx = hLo & TT_MASK;
    if (
      depth > 0 &&
      ttGen[ttIdx] === curGen &&
      ttFlag[ttIdx] !== 0 &&
      ttLo[ttIdx] === hLo &&
      ttHi[ttIdx] === hHi
    ) {
      ttBest = ttMove[ttIdx];
      if (!isPv && ply > 0 && ttDepth[ttIdx] >= depth) {
        const sc = fromTTScore(ttScore[ttIdx], ply);
        const flag = ttFlag[ttIdx];
        if (
          flag === TT_EXACT ||
          (flag === TT_LOWER && sc >= beta) ||
          (flag === TT_UPPER && sc <= alpha)
        ) {
          return sc;
        }
      }
    }

    // Internal Iterative Reduction when no TT move is available at high depth.
    if (depth >= 4 && ttBest === 0 && !checked && ply > 0) {
      depth--;
    }

    pathLo[ply] = hLo;
    pathHi[ply] = hHi;

    // Pruning on non-PV, non-check interior nodes.
    if (!isPv && !checked && depth > 0 && ply > 0) {
      staticEval = board.evaluate();
      const nonMateBeta = Math.abs(beta) < MATE_THRESHOLD;

      // Reverse Futility Pruning (Static Null Move Pruning).
      if (depth <= 3 && nonMateBeta && staticEval - 130 * depth >= beta) {
        return staticEval;
      }

      // Null Move Pruning.
      if (allowNull && depth >= 3 && nonMateBeta && staticEval >= beta) {
        const r = depth >= 6 ? 3 : 2;
        board.makeNull();
        const nullScore = -search(depth - 1 - r, -beta, -beta + 1, ply + 1, false, 0);
        board.makeNull();
        if (nullScore >= beta && nullScore < MATE_THRESHOLD) {
          return beta;
        }
      }
    }

    const canFutility =
      !isPv &&
      !checked &&
      depth > 0 &&
      depth <= 2 &&
      alpha > -MATE_THRESHOLD &&
      alpha < MATE_THRESHOLD;
    const futilityMargin = canFutility ? staticEval + 150 * depth : INF;

    const hint = ply === 0 ? previous : ttBest;
    const mBase = ply * MAX_MOVES;
    let n: number;
    if (ply === 0) {
      n = roots.length;
      for (let i = 0; i < n; i++) moveBuf[mBase + i] = roots[i];
    } else {
      n = board.generateMoves(moveBuf, mBase, quiet, false);
    }

    const sideBase = board.side > 0 ? 0 : HIST_SIDE;
    const cmSlot = (board.side > 0 ? 0 : 256) | prevTo;
    const qBase = ply * 64;
    const k1 = killer1[ply];
    const k2 = killer2[ply];
    const cm = prevTo ? counterMove[cmSlot] : 0;

    for (let i = 0; i < n; i++) {
      const m = moveBuf[mBase + i];
      const hIdx = sideBase + board.pieceType(m) * 169 + (m & 255);
      scoreBuf[mBase + i] =
        ply === 0 && m === actual
          ? 10000000
          : m === hint
            ? 5000000
            : board.priority(m) * 16 +
              (m === k1 ? 60000 : m === k2 ? 50000 : m === cm ? 42000 : 0) +
              history[hIdx];
    }

    let legal = 0;
    let quietsTried = 0;
    let bestMove = 0;
    let futilityPruned = false;
    const pvBase = ply * MAX_PLY;
    const childPvBase = (ply + 1) * MAX_PLY;

    for (let i = 0; i < n; i++) {
      // Incremental selection sort: pick highest-scored remaining move.
      let bestIdx = i;
      let bestOrd = scoreBuf[mBase + i];
      for (let j = i + 1; j < n; j++) {
        const ord = scoreBuf[mBase + j];
        if (ord > bestOrd) {
          bestOrd = ord;
          bestIdx = j;
        }
      }
      if (bestIdx !== i) {
        const tmpM = moveBuf[mBase + i];
        moveBuf[mBase + i] = moveBuf[mBase + bestIdx];
        moveBuf[mBase + bestIdx] = tmpM;
        scoreBuf[mBase + bestIdx] = scoreBuf[mBase + i];
      }

      const move = moveBuf[mBase + i];
      const isPromote = (move & PROMOTE) !== 0;
      const mover = board.pieceType(move);

      // Delta pruning in quiescence search.
      if (quiet && alpha < MATE_THRESHOLD) {
        const v = board.board[move & 255];
        const victim = v < 0 ? -v : v;
        if (staticEval + PIECE_VAL[victim] + (isPromote ? 500 : 0) + 200 < alpha) {
          continue;
        }
      }

      const cap = board.make(move);
      if (cap === ILLEGAL) continue;
      legal++;

      const isQuietMove = cap === 0 && !isPromote;
      const isKiller = move === k1 || move === k2;
      const moveTo = move & 255;

      // Lazy check detection: only compute board.inCheck() when pruning/reduction needs it.
      if (canFutility && legal > 1 && isQuietMove && !isKiller && futilityMargin <= alpha) {
        if (!board.inCheck()) {
          board.undo(move, cap);
          futilityPruned = true;
          continue;
        }
      }

      let score: number;
      // Quiescence always considers evasions. Bound consecutive checks too.
      if (depth <= -6) {
        pvLen[ply + 1] = 0;
        score = -board.evaluate();
      } else if (
        ply === 0 &&
        move === actual &&
        depth >= 4 &&
        Math.abs(prevPlayedScore) < MATE_THRESHOLD
      ) {
        // Aspiration window for the played move at root.
        let delta = 65;
        let a = prevPlayedScore - delta;
        let b = prevPlayedScore + delta;
        while (true) {
          score = -search(depth - 1, -b, -a, ply + 1, true, moveTo);
          if (score <= a && a > -INF) {
            a = Math.max(-INF, a - delta);
            delta <<= 1;
          } else if (score >= b && b < INF) {
            b = Math.min(INF, b + delta);
            delta <<= 1;
          } else {
            break;
          }
        }
      } else if (legal === 1) {
        score = -search(depth - 1, -beta, -alpha, ply + 1, true, moveTo);
      } else {
        // Late Move Reductions (LMR) on late quiet non-checking moves.
        let reduction = 0;
        if (depth >= 3 && legal >= 4 && !checked && isQuietMove && !isKiller && !board.inCheck()) {
          reduction = 1;
          if (legal >= 10 && depth >= 5) reduction = 2;
          if (!isPv && legal >= 18 && depth >= 7) reduction = 3;
        }

        if (reduction > 0) {
          score = -search(depth - 1 - reduction, -alpha - 1, -alpha, ply + 1, true, moveTo);
          if (score > alpha) {
            score = -search(depth - 1, -alpha - 1, -alpha, ply + 1, true, moveTo);
          }
        } else {
          score = -search(depth - 1, -alpha - 1, -alpha, ply + 1, true, moveTo);
        }

        if (isPv && score > alpha) {
          score = -search(depth - 1, -beta, -alpha, ply + 1, true, moveTo);
        }
      }
      board.undo(move, cap);

      if (ply === 0 && move === actual) {
        playedScore = score;
        const cLen = pvLen[ply + 1];
        playedMoves = new Array(cLen + 1);
        playedMoves[0] = move;
        for (let k = 0; k < cLen; k++) playedMoves[k + 1] = pvTable[childPvBase + k];
      }

      if (score > best) {
        best = score;
        bestMove = move;
        pvTable[pvBase] = move;
        const cLen = pvLen[ply + 1];
        for (let k = 0; k < cLen; k++) pvTable[pvBase + 1 + k] = pvTable[childPvBase + k];
        pvLen[ply] = cLen + 1;
      }

      if (best > alpha) alpha = best;
      if (alpha >= beta || best === MATE - ply - 1) {
        if (isQuietMove && depth > 0) {
          if (move !== k1) {
            killer2[ply] = k1;
            killer1[ply] = move;
          }
          if (prevTo) counterMove[cmSlot] = move;
          const bonus = depth * depth;
          const hIdx = sideBase + mover * 169 + moveTo;
          history[hIdx] = Math.min(20000, history[hIdx] + bonus);
          // Penalize earlier quiet moves that failed to cause a cutoff.
          const malus = bonus >> 1;
          for (let q = 0; q < quietsTried; q++) {
            const qIdx = quietHistBuf[qBase + q];
            history[qIdx] = Math.max(-15000, history[qIdx] - malus);
          }
        }
        break;
      }

      if (isQuietMove && depth > 0 && quietsTried < 64) {
        quietHistBuf[qBase + quietsTried++] = sideBase + mover * 169 + moveTo;
      }
    }

    if (!legal && !quiet) {
      best = checked ? -MATE + ply : 0;
    } else if (futilityPruned && best < alpha) {
      best = alpha;
    }

    if (depth > 0 && (ttFlag[ttIdx] === 0 || depth >= ttDepth[ttIdx] || ttGen[ttIdx] !== curGen)) {
      ttLo[ttIdx] = hLo;
      ttHi[ttIdx] = hHi;
      ttScore[ttIdx] = toTTScore(best, ply);
      ttDepth[ttIdx] = depth;
      ttFlag[ttIdx] = best <= initialAlpha ? TT_UPPER : best >= beta ? TT_LOWER : TT_EXACT;
      ttMove[ttIdx] = bestMove;
      ttGen[ttIdx] = curGen;
    }

    return best;
  }

  try {
    for (let depth = 2; depth <= maxDepth; depth++) {
      iterDepth = depth;
      playedMoves = [];
      const bestScore = search(depth, -INF, INF, 0, true, 0);
      if (!playedMoves.length) throw new Error('本譜の手を再現できません');
      prevPlayedScore = playedScore;
      const bestMoves = extractPv(0);
      previous = bestMoves[0];
      const bestLine = bestMoves.map(usi),
        actualLine = playedMoves.map(usi);
      const pv = notation(sfen, bestLine),
        line = notation(sfen, actualLine);
      completed = {
        depth,
        nodes,
        elapsed: Math.round(performance.now() - start),
        replyUsi: actualLine[1],
        actualMateDistance: mateDistance(playedScore),
        bestMateDistance: mateDistance(bestScore),
        bestLine,
        actualLine,
        best: bestLine[0],
        bestText: pv[0],
        bestReply: pv[1] ?? '',
        reply: line[1] ?? '',
        candidateText: pv.join(' → '),
        actualText: line.join(' → '),
        score: (pos.color === Color.BLACK ? 1 : -1) * playedScore,
        loss: bestScore - playedScore,
        mate: playedScore === MATE - 1,
        missedMate: bestScore === MATE - 1 && bestMoves[0] !== actual,
        allowsMate: playedScore === -MATE + 2,
        forcedThree: bestScore === MATE - 3,
      };
      progress?.(completed);
      if (bestScore === MATE - 1 || performance.now() >= deadline) break;
    }
  } catch (error) {
    if (error !== STOP) throw error;
  }
  return completed;
}
