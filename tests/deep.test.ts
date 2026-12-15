import { Position } from 'tsshogi';
import { describe, expect, it } from 'vitest';
import { type DeepResult, deepSearch } from '../src/deep-search';
import { PUBLIC_DOMAIN_SAMPLES, SAMPLE_KIF_FOR_STUDIO } from '../src/samples';
import { listLegalMoves, parseAndSanitizeGame } from '../src/sanitizer';
import { ILLEGAL, SearchBoard, usi } from '../src/search-board';

function verifyMoves(pos: Position) {
  const b = new SearchBoard(pos),
    initial = b.key(),
    initialLo = b.hashLo,
    initialHi = b.hashHi,
    initialEval = b.baseEval;
  const legal = listLegalMoves(pos)
    .map((m) => m.usi)
    .sort();
  expect(b.inCheck()).toBe(pos.checked);
  const actual: string[] = [];
  for (const m of b.moves()) {
    const cap = b.make(m);
    if (cap !== ILLEGAL) {
      actual.push(usi(m));
      const ref = pos.createMoveByUSI(usi(m))!;
      if (!ref || !pos.doMove(ref)) throw new Error(pos.sfen + ' ' + usi(m));
      const fresh = new SearchBoard(pos);
      expect(b.key()).toBe(fresh.key());
      expect(b.hashLo).toBe(fresh.hashLo);
      expect(b.hashHi).toBe(fresh.hashHi);
      expect(b.baseEval).toBe(fresh.baseEval);
      expect(b.inCheck()).toBe(pos.checked);
      pos.undoMove(ref);
      b.undo(m, cap);
    }
    expect(b.key()).toBe(initial);
    expect(b.hashLo).toBe(initialLo);
    expect(b.hashHi).toBe(initialHi);
    expect(b.baseEval).toBe(initialEval);
  }
  expect(actual.sort()).toEqual(legal);
}

describe('deep search', () => {
  it('matches tsshogi on all sample plies, drops, checks and mandatory promotions', () => {
    const game = parseAndSanitizeGame(SAMPLE_KIF_FOR_STUDIO);
    for (const { sfen } of game.positions) verifyMoves(Position.newBySFEN(sfen)!);
    for (const { card } of PUBLIC_DOMAIN_SAMPLES) verifyMoves(Position.newBySFEN(card.sfen)!);
    for (const sfen of [
      '3lkl3/9/4G4/9/9/9/9/9/4K4 b P 1',
      '4k4/9/9/9/9/9/9/3g1g3/4K4 b RBSNLP 1',
      '4k4/1P7/6N2/9/9/9/9/9/4K4 b NPL 1',
    ])
      verifyMoves(Position.newBySFEN(sfen)!);
  });
  it('preserves legality through mixed-color play and hand changes', () => {
    let seed = 37;
    for (let game = 0; game < 3; game++) {
      const pos = new Position();
      for (let i = 0; i < 80; i++) {
        if (i % 4 === 0) verifyMoves(pos);
        const moves = listLegalMoves(pos);
        if (!moves.length) break;
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        pos.doMove(moves[seed % moves.length]);
      }
    }
  });
  it('reports only completed iterations, with two replayable variations', () => {
    const initial = new Position();
    const steps: DeepResult[] = [];
    const result = deepSearch(initial.sfen, '7g7f', 5000, (a) => steps.push(a), 5)!;
    expect(steps.map((a) => a.depth)).toEqual([2, 3, 4, 5]);
    expect(result).toBe(steps.at(-1));
    for (const a of steps) {
      expect(a.actualLine[0]).toBe('7g7f');
      expect(a.loss).toBeGreaterThanOrEqual(0);
      for (const line of [a.actualLine, a.bestLine]) {
        const pos = new Position();
        for (const move of line) expect(pos.doMove(pos.createMoveByUSI(move)!)).toBe(true);
      }
    }
    expect(deepSearch(initial.sfen, '7g7f', 0)).toBeUndefined();
  });
  it('finds mate and correctly scores both players', () => {
    const a = deepSearch('4k4/9/4G4/9/9/9/9/9/4K4 b G 1', 'G*5b', 2000)!;
    const b = deepSearch('4k4/9/9/9/9/9/4g4/9/4K4 w g 1', 'G*5h', 2000)!;
    expect(a.mate && b.mate).toBe(true);
    expect(a.score).toBe(-b.score);
    const c = deepSearch('8k/6S2/9/9/9/9/9/9/4K4 b 2G 1', '5i5h', 2000, undefined, 3)!;
    expect(c.forcedThree).toBe(true);
    expect(c.bestLine).toHaveLength(3);
  });
  it('distinguishes a slower winning line from a missed win at depth five', () => {
    const sfen = '8k/6S2/9/9/9/9/9/9/4K4 b 2G 1';
    const a = deepSearch(sfen, '5i5h', 10000, undefined, 5)!;
    expect(a.bestMateDistance).toBe(3);
    expect(a.actualMateDistance).toBe(5);
    for (const line of [a.actualLine, a.bestLine]) {
      const pos = Position.newBySFEN(sfen)!;
      for (const move of line) expect(pos.doMove(pos.createMoveByUSI(move)!)).toBe(true);
      expect(pos.checked).toBe(true);
      expect(listLegalMoves(pos)).toHaveLength(0);
    }
  }, 15000);
  it('detects forced mate against the side to move despite pruning', () => {
    const sfen = '4k4/9/9/9/9/9/4P4/2s6/K8 b 2g 1';
    const res = deepSearch(sfen, '5g5f', 3000, undefined, 4)!;
    expect(res.actualMateDistance).toBe(-4);
  });
  it('isolates transposition table across consecutive deepSearch calls', () => {
    const mateRes = deepSearch('4k4/9/4G4/9/9/9/9/9/4K4 b G 1', 'G*5b', 1000, undefined, 4)!;
    expect(mateRes.mate).toBe(true);
    const startRes = deepSearch(new Position().sfen, '7g7f', 1000, undefined, 4)!;
    expect(startRes.depth).toBe(4);
    expect(startRes.mate).toBe(false);
    const mirrorMate = deepSearch('4k4/9/9/9/9/9/4g4/9/4K4 w g 1', 'G*5h', 1000, undefined, 4)!;
    expect(mirrorMate.mate).toBe(true);
    expect(mirrorMate.score).toBe(-mateRes.score);
  });
});
