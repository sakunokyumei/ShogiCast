import { Color, Position } from 'tsshogi';
import { describe, expect, it } from 'vitest';
import { listLegalMoves } from '../src/moves';
import { cpuPlan, quickMove } from '../src/play-cpu';
import {
  applyPlayMove,
  createPlayState,
  resignPlay,
  STARTPOS_SFEN,
  toUsiRecord,
  undoPlayMoves,
} from '../src/play-state';
import { parseAndSanitizeGame } from '../src/sanitizer';

describe('Play Mode state machine', () => {
  it('initializes at Hirate startpos and tracks legal moves, undo, resign, and USI export', () => {
    let state = createPlayState();
    expect(state.sfen).toBe(STARTPOS_SFEN);
    expect(state.turn).toBe(Color.BLACK);
    expect(state.status).toBe('playing');

    expect(() => applyPlayMove(state, '7g7e')).toThrow();

    state = applyPlayMove(state, '7g7f');
    state = applyPlayMove(state, '3c3d');
    expect(state.movesUsi).toEqual(['7g7f', '3c3d']);
    expect(state.movesJa).toEqual(['☗７六歩', '☖３四歩']);
    expect(state.lastMove).toBe('3c3d');
    expect(state.turn).toBe(Color.BLACK);

    const record = toUsiRecord(state);
    expect(record).toBe('position startpos moves 7g7f 3c3d');
    const timeline = parseAndSanitizeGame(record);
    expect(timeline.totalPlies).toBe(2);

    const undone = undoPlayMoves(state, 2);
    expect(undone.movesUsi).toEqual([]);
    expect(undone.sfen).toBe(STARTPOS_SFEN);

    const resigned = resignPlay(state, Color.BLACK);
    expect(resigned.status).toBe('resigned');
    expect(resigned.winner).toBe(Color.WHITE);
    expect(() => applyPlayMove(resigned, '2g2f')).toThrow();
    expect(undoPlayMoves(resigned, 0).status).toBe('playing');
  });

  it('detects checkmate and 4-fold repetition cleanly', () => {
    const mateReady = {
      ...createPlayState(),
      sfen: '4k4/9/4P4/9/9/9/9/9/4K4 b G 1',
    };
    const mated = applyPlayMove(mateReady, 'G*5b');
    expect(mated.status).toBe('checkmate');
    expect(mated.winner).toBe(Color.BLACK);

    let rep = createPlayState();
    for (let cycle = 0; cycle < 3; cycle++) {
      rep = applyPlayMove(rep, '2h3h');
      rep = applyPlayMove(rep, '8b7b');
      rep = applyPlayMove(rep, '3h2h');
      rep = applyPlayMove(rep, '7b8b');
    }
    expect(rep.status).toBe('repetition');
    expect(rep.winner).toBeUndefined();
  });
});

describe('CPU play', () => {
  const pos = Position.newBySFEN(STARTPOS_SFEN)!;
  const moves = listLegalMoves(pos);
  it('separates depth from the per-move time limit', () => {
    const plans = ['entry', 'easy', 'medium', 'hard'].map((level) =>
      cpuPlan(level, '3000', false, moves),
    );
    expect(plans.map((p) => p.depth)).toEqual([1, 4, 7, 20]);
    expect(plans.map((p) => p.budget)).toEqual([0, 3000, 3000, 3000]);
    expect(pos.isValidMove(quickMove(pos, moves))).toBe(true);
    expect(pos.sfen).toBe(STARTPOS_SFEN);
  });
  it('spends more time under check and skips search for forced moves', () => {
    const plan = (checked: boolean) => cpuPlan('medium', 'auto', checked, moves);
    expect(plan(true).budget).toBeGreaterThan(plan(false).budget);
    expect(cpuPlan('hard', '30000', true, moves.slice(0, 1)).budget).toBe(0);
  });
});
