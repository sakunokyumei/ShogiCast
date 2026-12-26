import type { Move, Position } from 'tsshogi';
import { listLegalMoves, scoreMoveTactically } from './moves';

const levels = {
  entry: { depth: 1, ms: 0 },
  easy: { depth: 4, ms: 700 },
  medium: { depth: 7, ms: 1800 },
  hard: { depth: 20, ms: 4500 },
};

export function cpuPlan(level: string, time: string, checked: boolean, legal: Move[]) {
  const { depth, ms } =
    levels[Object.hasOwn(levels, level) ? (level as keyof typeof levels) : 'medium'];
  const tactical = legal.filter((m) => m.capturedPieceType || m.promote).length;
  const factor = checked ? 2 : tactical >= 3 || legal.length >= 60 ? 1.6 : tactical ? 1 : 0.55;
  const limit =
    time === 'infinite'
      ? Infinity
      : ['500', '3000', '10000', '30000'].includes(time)
        ? Number(time)
        : Math.round(ms * factor);
  const pace = legal.length === 1 ? 300 : Math.round(650 * factor);
  return {
    depth,
    budget: ms && legal.length > 1 ? limit : 0,
    pace: time === 'auto' ? pace : Math.min(limit, pace),
  };
}

// One-ply play for beginners, also available when the search worker is unavailable.
export function quickMove(pos: Position, legal: Move[]) {
  let best = legal[0];
  let score = -Infinity;
  let ties = 0;
  for (const move of legal) {
    // A forced win takes priority over a high-value capture even on fallback.
    pos.doMove(move, { ignoreValidation: true });
    const mate = pos.checked && listLegalMoves(pos).length === 0;
    pos.undoMove(move);
    if (mate) return move;
    const value = scoreMoveTactically(pos, move);
    if (value > score) ties = 0;
    if (value >= score && Math.random() * ++ties < 1) {
      score = value;
      best = move;
    }
  }
  return best;
}
