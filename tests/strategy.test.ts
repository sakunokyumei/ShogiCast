import { describe, expect, it } from 'vitest';
import { analyse } from '../src/analysis';
import { describeGame } from '../src/broadcast';
import { briefCommentary, studioDialogue } from '../src/live-script';
import { toSpokenShogiJapanese } from '../src/pronunciation';
import { quietOpening } from '../src/review-timing';
import { PRACTICE_GAMES } from '../src/samples';
import { parseAndSanitizeGame as parse } from '../src/sanitizer';
import { createStrategyTracker } from '../src/strategy';
import { transcript } from '../src/transcript';

const line = (moves: string) =>
  describeGame(parse('position startpos moves ' + moves), createStrategyTracker());
const samples = PRACTICE_GAMES.map((s) => describeGame(parse(s.record), createStrategyTracker()));
const text = (frames: ReturnType<typeof line>, ply: number) =>
  studioDialogue(frames, [], ply, 'tv', 'live')
    .map((l) => l.text)
    .join('');

describe('局面の構想と棋風の実況', () => {
  it('区別するのは囲いの候補、完成、発展。前の局面に後の情報を混ぜない', () => {
    const moves =
      '7g7f 3c3d 6g6f 8c8d 2h6h 8d8e 8h7g 4a5b 3i3h 5a4b 5i4h 4b3b 4h3i 3a4b 3i2h 1c1d 6i5h 9c9d 4g4f 5c5d 5h4g 7c7d 2g2f 6c6d 3h2g 9d9e 4i3h';
    const frames = line(moves);
    expect(text(frames, 5)).toMatch(/四間飛車.*角道/);
    expect(text(frames, 13)).toMatch(/美濃囲いを目指し.*２八.*３八/);
    expect(text(frames, 15)).toContain('美濃囲いが完成');
    expect(text(frames, 17)).toContain('本美濃');
    expect(text(frames, 19)).toContain('高美濃を目指し');
    expect(text(frames, 21)).toContain('高美濃が完成');
    expect(text(frames, 23)).toContain('銀冠を目指し');
    expect(text(frames, 27)).toContain('銀冠が完成');
    const prefix = line(moves.split(' ').slice(0, 13).join(' '));
    expect(prefix[12].insight).toEqual(frames[12].insight);
    expect(prefix[12].plans).toEqual(frames[12].plans);
    expect(quietOpening(frames[12], 13, true)).toBe(false);
    expect(samples[3][22].plans?.join('')).not.toContain('美濃');
  });
  it('後手からの構想を盤の絶対座標で伝える', () => {
    const frames = line(
      '2g2f 3c3d 7g7f 4c4d 2f2e 8b4b 2h2f 2b3c 3i3h 7a7b 5i4h 5a6b 4h3i 6b7a 3i2h 7a8b',
    );
    expect(text(frames, 6)).toMatch(/４筋.*後手は四間飛車/);
    expect(text(frames, 14)).toMatch(/後手は美濃囲い.*８二.*７二/);
    expect(text(frames, 16)).toContain('後手の美濃囲いが完成');
    expect(text(samples[3], 10)).toMatch(/舟囲いを目指し.*３二.*４二/);
    expect(text(samples[3], 14)).toContain('舟囲いが完成');
  });
  it.each([
    [
      '金矢倉',
      '7g7f 3c3d 6g6f 8c8d 7i6h 8d8e 6h7g 4a3b 6i7h 3a4b 4i5h 5a4a 5h6g 4a3a 5i6i 1c1d 8h7i 9c9d 7i6h 5c5d 6i7i 7c7d 7i8h',
      15,
      23,
    ],
    [
      '穴熊',
      '7g7f 3c3d 6g6f 8c8d 8h7g 8d8e 5i6h 5c5d 6h7h 4c4d 7h8h 5a6b 9i9h 6b7b 8h9i 1c1d 7i8h',
      13,
      17,
    ],
  ] as const)('%s の要点を完成前後で変える', (name, moves, early, late) => {
    const frames = line(moves);
    expect(text(frames, early)).toContain(name + 'を目指し');
    expect(text(frames, late)).toContain(name + 'が完成');
  });
  it.each([
    ['棒銀', '2g2f 8c8d 2f2e 8d8e 3i3h 1c1d 3h2g 9c9d 2g2f 4c4d', 7, 9],
    ['早繰り銀', '7g7f 3c3d 8h2b+ 3a2b 2g2f 8c8d 3i3h 8d8e 3g3f 1c1d 3h3g 9c9d 3g4f', 11, 13],
    ['腰掛け銀', '7g7f 3c3d 8h2b+ 3a2b 2g2f 8c8d 3i4h 8d8e 4g4f 1c1d 4h4g 9c9d 4g5f', 11, 13],
  ] as const)('%s の進路が見えてから名を挙げる', (name, moves, early, late) => {
    const frames = line(moves);
    expect(text(frames, early - 2)).not.toContain(name);
    expect(text(frames, early)).toContain(name);
    expect(text(frames, late)).toContain(name);
    expect(frames[late - 1].plans?.join('')).toContain(name);
  });
  it('予想と実際が分かれたら新しい銀の行き先を話す', () => {
    const frames = samples[2];
    expect(text(frames, 16)).toContain('８筋の突破');
    expect(text(frames, 17)).toContain('２筋の突破');
    expect(text(frames, 18)).toContain('棒銀');
    expect(text(frames, 19)).toMatch(/３六.*４五/);
    expect(frames[18].plans?.some((p) => p.includes('先手') && p.includes('棒銀'))).toBe(false);
  });
  it('戦型の手順、中央や端への仕掛けを区別する', () => {
    expect(samples[1][13].theme).toBe('相掛かり');
    expect(samples[0][13].theme).toBe('');
    expect(samples[0][14].theme).toBe('横歩取り');
    expect(text(samples[2], 6)).toContain('角換わり');
    expect(text(samples[0], 9)).toMatch(/２筋.*飛車が２四/);
    expect(text(samples[0], 12)).toMatch(/８筋.*飛車が８六/);
    expect(text(line('5g5f 3c3d 2h5h 8c8d 5f5e'), 5)).toContain('５筋');
    expect(text(line('1g1f 3c3d 1f1e 8c8d 1e1d'), 5)).toContain('香車で取り返せ');
    expect(text(line('7g7f 3c3d 7f7e 8c8d 2h7h 8d8e 7h7f'), 7)).toContain('石田流');
    expect(text(line('7g7f 3c3d 8h2b+ 3a2b 2h6h'), 5)).toContain('角交換からの振り飛車');
  });
  it('棋風は先後別に集計し、同じ傾向は連呼せず、詰み筋や大きな損失を優先', () => {
    expect(samples.flat().filter((f) => f.insight?.kind === 'style').length).toBeGreaterThan(4);
    for (const frames of samples) {
      let last = 0;
      for (const [i, f] of frames.entries()) {
        if (f.insight?.kind !== 'style') continue;
        expect(i + 1 - last).toBeGreaterThanOrEqual(10);
        last = i + 1;
        expect(f.check || f.defense || !!f.capture).toBe(false);
      }
    }
    expect(text(samples[0], 26)).toMatch(/後手の直近8手.*4手.*積極/);
    expect(text(samples[3], 18)).toMatch(/後手の直近8手.*5手.*慎重/);
    const f = samples[3][12];
    const a = analyse(f.sfenBefore!, f.usi);
    expect(briefCommentary(f, 13, 'tv', a).text).toContain('美濃');
    const scores = [];
    scores[12] = { ...a, allowsMate: true };
    expect(
      studioDialogue(samples[3], scores, 13, 'tv', 'live')
        .map((l) => l.text)
        .join(''),
    ).not.toContain('美濃');
    const partial = describeGame(
      parse('position sfen 4k4/9/9/9/9/9/9/3R2S2/5GK2 b - 1 moves 3i2h'),
      createStrategyTracker(),
    );
    expect(partial[0].insight).toBeUndefined();
    expect(partial[0].plans).toBeUndefined();
  });
  it('4つの解説役と要点実況、台本、音声に戦略を反映', () => {
    const frames = samples[3];
    for (const role of ['tv', 'study', 'class', 'hot'] as const) {
      for (const tone of ['calm', 'live', 'spicy'] as const) {
        const lines = studioDialogue(frames, [], 13, role, tone);
        expect(lines.map((l) => l.text).join('')).toContain('美濃囲い');
        expect(lines.map((l) => l.speechText).join('')).toContain('みのがこい');
      }
      expect(briefCommentary(frames[12], 13, role).text).toContain('美濃囲い');
      const script = transcript(frames, [], role, 'live', false, (n) =>
        studioDialogue(frames, [], n, role, 'live'),
      );
      expect(script).toMatch(/四間飛車[\s\S]*美濃囲いを目指し[\s\S]*美濃囲いが完成/);
    }
    expect(toSpokenShogiJapanese('石田流、浮き飛車、本美濃、端攻め、棋風')).toBe(
      'いしだりゅう、うきびしゃ、ほんみの、はしぜめ、きふう',
    );
  });
});
