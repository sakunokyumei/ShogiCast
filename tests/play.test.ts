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
import { hintSteps, playKif } from '../src/play-tools';
import { PRACTICE_GAMES } from '../src/samples';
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
  it('allows unlimited time within the selected depth only for actual searches', () => {
    expect(cpuPlan('hard', 'infinite', false, moves)).toMatchObject({
      depth: 20,
      budget: Infinity,
    });
    expect(cpuPlan('easy', 'infinite', false, moves).depth).toBe(4);
    expect(cpuPlan('entry', 'infinite', false, moves).budget).toBe(0);
    expect(cpuPlan('hard', 'infinite', true, moves.slice(0, 1)).budget).toBe(0);
  });
  it('finds the unique mate in the endgame drill even without a worker', () => {
    const sfen = parseAndSanitizeGame(PRACTICE_GAMES[2].record).positions[94].sfen;
    const position = Position.newBySFEN(sfen)!;
    expect(quickMove(position, listLegalMoves(position)).usi).toBe('S*8b');
    expect(position.sfen).toBe(sfen);
  });
});

describe('盤上ヒントと棋譜の持ち出し', () => {
  it('違法な読み筋を表示せず、ヒントから候補手を隠す', () => {
    const line = hintSteps(STARTPOS_SFEN, ['7g7f', '3c3d', '8h2b+', '8b8i', '3a2b']);
    expect(line).toHaveLength(3);
    expect(line[0].idea).toContain('７七の歩');
    expect(line[0].idea).not.toContain('７六');
    expect(line[0].guide.arrows).toEqual([['7g', '7f']]);
    expect(line[2].effect).toContain('角を取ります');
    expect(hintSteps(STARTPOS_SFEN, ['7g7e'])).toEqual([]);
    expect(hintSteps(STARTPOS_SFEN, ['P*5e'])).toEqual([]);
  });
  it('持ち駒は打つ場所だけを示し、詰みのあとに手を足さない', () => {
    const steps = hintSteps('4k4/9/4P4/9/9/9/9/9/4K4 b G 1', ['G*5b', '5a5b']);
    expect(steps).toHaveLength(1);
    expect(steps[0].idea).toContain('持ち駒の金');
    expect(steps[0].guide).toMatchObject({ arrows: [], escapes: ['5b'] });
    expect(steps[0].effect).toBe('詰みです。５三の歩が５二を支えていて、玉では取れません。');
  });
  it.each(PRACTICE_GAMES)('$title の全手をKIFで復元しヒントの局面と照合する', ({ record }) => {
    const game = parseAndSanitizeGame(record);
    let state = createPlayState();
    for (let i = 0; i < game.totalPlies; i++) {
      const move = game.positions[i].nextActualMovesUsi[0];
      const [step] = hintSteps(state.sfen, [move]);
      state = applyPlayMove(state, move);
      expect(step.sfen).toBe(state.sfen);
      expect(step.effect).not.toMatch(/undefined|null/);
    }
    const text = playKif(state);
    expect(text).not.toMatch(/先手：|後手：|開始日時|棋戦：|0:00/);
    const parsed = parseAndSanitizeGame(text);
    expect(parsed.positions.map((p) => p.sfen)).toEqual(game.positions.map((p) => p.sfen));
    expect(parsed.positions.every((p) => p.lastMoveElapsedMs === undefined)).toBe(true);
    if (state.status === 'checkmate') expect(parsed.ending).toBe('詰み');
  });
  it('投了と千日手の終局理由を保存する', () => {
    let state = applyPlayMove(createPlayState(), '7g7f');
    expect(parseAndSanitizeGame(playKif(resignPlay(state))).ending).toBe('投了');
    expect(playKif(resignPlay(state, Color.BLACK))).toContain('後手の勝ち');
    state = createPlayState();
    for (let n = 0; n < 3; n++)
      for (const usi of ['2h3h', '8b7b', '3h2h', '7b8b']) state = applyPlayMove(state, usi);
    expect(parseAndSanitizeGame(playKif(state)).ending).toBe('千日手');
  });
});
