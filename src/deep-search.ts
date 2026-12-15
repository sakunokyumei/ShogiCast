import { Color, formatMove, Position } from 'tsshogi';
import type { Evaluation } from './analysis';
import { ILLEGAL, SearchBoard, usi } from './search-board';

const MATE = 30000,
  INF = 32000,
  CAPACITY = 32768,
  STOP = Symbol('deadline');
const mateDistance = (score: number) =>
  Math.abs(score) > MATE - 100 ? Math.sign(score) * (MATE - Math.abs(score)) : undefined;
interface Line {
  score: number;
  moves: number[];
}
interface Entry extends Line {
  depth: number;
  bound: 'lower' | 'upper' | 'exact';
}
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
  const table = new Map<string, Entry>();
  const killers: number[] = [];
  const history = new Int32Array(1 << 17);
  const path = new Set<string>();
  const roots = board.moves();
  const actual = roots.find((m) => usi(m) === played);
  const recorded = pos.createMoveByUSI(played);
  if (!actual || !recorded || !pos.isValidMove(recorded)) throw new Error('本譜の手が不正です');
  let nodes = 0,
    previous = 0;
  let completed: DeepResult | undefined;

  function search(depth: number, alpha: number, beta: number, ply: number): Line {
    if ((++nodes & 127) === 1 && performance.now() >= deadline) throw STOP;
    const checked = board.inCheck(),
      quiet = depth <= 0 && !checked;
    const initialAlpha = alpha;
    let best = -INF,
      moves: number[] = [];
    if (quiet) {
      best = board.evaluate();
      if (best >= beta || depth <= -5) return { score: best, moves };
      alpha = Math.max(alpha, best);
    }
    const key = depth > 0 ? board.key() : '';
    if (key && path.has(key)) return { score: 0, moves };
    const hit = key ? table.get(key) : undefined;
    if (
      hit &&
      hit.depth === depth &&
      (hit.bound === 'exact' || (hit.bound === 'lower' ? hit.score >= beta : hit.score <= alpha))
    )
      return hit;
    if (key) path.add(key);
    const hint = ply === 0 ? previous : hit?.moves[0];
    const candidates = ply === 0 ? roots : board.moves(quiet);
    const rank = (m: number) =>
      ply === 0 && m === actual
        ? 1e7
        : m === hint
          ? 1e6
          : board.priority(m) * 16 + (m === killers[ply] ? 50000 : 0) + history[m];
    // Score each move only once. Late moves often never get searched.
    const order = candidates.map(rank);
    const ranked = candidates.map((_, i) => i);
    ranked.sort((a, b) => order[b] - order[a]);
    let legal = 0;
    for (const i of ranked) {
      const move = candidates[i];
      const cap = board.make(move);
      if (cap === ILLEGAL) continue;
      legal++;
      let child: Line;
      // Quiescence always considers evasions. Bound consecutive checks too.
      if (depth <= -6) child = { score: board.evaluate(), moves: [] };
      else if (legal === 1 || beta - alpha === 1) child = search(depth - 1, -beta, -alpha, ply + 1);
      else {
        child = search(depth - 1, -alpha - 1, -alpha, ply + 1);
        if (-child.score > alpha && -child.score < beta)
          child = search(depth - 1, -beta, -alpha, ply + 1);
      }
      board.undo(move, cap);
      const score = -child.score;
      if (score > best) {
        best = score;
        moves = [move, ...child.moves];
      }
      if (ply === 0 && move === actual) playedLine = { score, moves: [move, ...child.moves] };
      alpha = Math.max(alpha, best);
      if (alpha >= beta || best === MATE - ply - 1) {
        if (!cap && depth > 0) {
          killers[ply] = move;
          history[move] = Math.min(30000, history[move] + depth * depth);
        }
        break;
      }
    }
    if (key) path.delete(key);
    if (!legal && !quiet) best = checked ? -MATE + ply : 0;
    if (key && (table.size < CAPACITY || hit)) {
      table.set(key, {
        depth,
        score: best,
        moves,
        bound: best <= initialAlpha ? 'upper' : best >= beta ? 'lower' : 'exact',
      });
    }
    return { score: best, moves };
  }

  let playedLine: Line = { score: 0, moves: [] };
  try {
    for (let depth = 2; depth <= maxDepth; depth++) {
      const best = search(depth, -INF, INF, 0);
      if (!playedLine.moves.length) throw new Error('本譜の手を再現できません');
      previous = best.moves[0];
      const bestLine = best.moves.map(usi),
        actualLine = playedLine.moves.map(usi);
      const pv = notation(sfen, bestLine),
        line = notation(sfen, actualLine);
      completed = {
        depth,
        nodes,
        elapsed: Math.round(performance.now() - start),
        replyUsi: actualLine[1],
        actualMateDistance: mateDistance(playedLine.score),
        bestMateDistance: mateDistance(best.score),
        bestLine,
        actualLine,
        best: bestLine[0],
        bestText: pv[0],
        bestReply: pv[1] ?? '',
        reply: line[1] ?? '',
        candidateText: pv.join(' → '),
        actualText: line.join(' → '),
        score: (pos.color === Color.BLACK ? 1 : -1) * playedLine.score,
        loss: best.score - playedLine.score,
        mate: playedLine.score === MATE - 1,
        missedMate: best.score === MATE - 1 && best.moves[0] !== actual,
        allowsMate: playedLine.score === -MATE + 2,
        forcedThree: best.score === MATE - 3,
      };
      progress?.(completed);
      if (best.score === MATE - 1 || performance.now() >= deadline) break;
    }
  } catch (error) {
    if (error !== STOP) throw error;
  }
  return completed;
}
