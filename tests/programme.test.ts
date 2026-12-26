import { describe, expect, it } from 'vitest';
import { analyse } from '../src/analysis';
import { describeGame } from '../src/broadcast';
import { highlights } from '../src/highlights';
import { briefCommentary, studioDialogue } from '../src/live-script';
import { toSpokenShogiJapanese } from '../src/pronunciation';
import { PRACTICE_GAMES } from '../src/samples';
import { parseAndSanitizeGame } from '../src/sanitizer';
import { createStrategyTracker } from '../src/strategy';

describe('創作棋譜の通し実況', () => {
  it('reads gold and mate in context', () => {
    expect(toSpokenShogiJapanese('と金は金と同じ動き。詰み勝ち。')).toBe(
      'ときんはきんと同じ動き。つみがち。',
    );
  });
  for (const [id, sample] of PRACTICE_GAMES.entries())
    it(sample.title, () => {
      const game = parseAndSanitizeGame(sample.record);
      const frames = describeGame(game, createStrategyTracker());
      expect(frames.length).toBe([36, 77, 95, 145][id]);
      const scores = frames.map((f, i) => analyse(game.positions[i].sfen, f.usi));
      const roles = ['tv', 'study', 'hot', 'class'] as const;
      for (const [i, frame] of frames.entries()) {
        for (const tone of ['live', 'spicy', 'calm', 'brief'] as const) {
          const scripts = roles.map((role) => {
            const lines =
              tone === 'brief'
                ? [briefCommentary(frame, i + 1, role, scores[i], frames)]
                : studioDialogue(frames, scores, i + 1, role, tone);
            const body = lines.map((l) => l.text).join('');
            expect(body.startsWith(i + 1 + '手目、' + frame.move + '。')).toBe(true);
            expect(body).not.toMatch(/undefined|null|NaN/);
            if (frame.end) expect(body.split(frame.end)).toHaveLength(2);
            if (tone === 'calm') expect(lines.every((l) => !l.delivery)).toBe(true);
            expect(lines.every((l) => l.speechText && !/[☗☖]/.test(l.speechText))).toBe(true);
            return body.replace(/[！？。、]/g, '');
          });
          expect(new Set(scripts).size).toBe(4);
        }
      }
      const reel = highlights(frames, scores);
      expect(reel[0]).toBe(1);
      expect(reel.slice(-3)).toEqual([frames.length - 2, frames.length - 1, frames.length]);
      expect(reel.length).toBeLessThanOrEqual(14);
      expect(reel).toEqual([...new Set(reel)].sort((a, b) => a - b));
      expect(frames.at(-1)?.mate).toBe(id !== 0);
      let lastLaugh = -8;
      const text = frames.map((frame, i) => {
        const lines = studioDialogue(frames, scores, i + 1, 'tv', 'live');
        if (lines.some((line) => line.delivery === 'laugh')) {
          expect(frame.check || frame.defense || frame.mate).toBe(false);
          expect(i - lastLaugh).toBeGreaterThanOrEqual(8);
          lastLaugh = i;
        }
        const t = lines.map((l) => l.text).join('');
        expect(t).toContain(frame.move);
        expect(t).not.toMatch(/undefined|null|王手です。どうしのぎますか？王手です。/);
        expect(lines.every((l) => l.speechText && l.speechText.length <= 220)).toBe(true);
        return t;
      });
      expect(text.at(-1)).toContain(frames.at(-1)!.end);
      if (id === 0) expect(text[16]).toContain('さっきの飛車');
      if (id === 1) {
        expect(text[25]).toContain('８四の飛車');
        expect(text[25]).toContain('６六の角');
        expect(text[41]).toContain('後手の飛車が先手の飛車');
        expect(text[41]).toContain('７五の角');
        expect(
          studioDialogue(frames, scores, 26, 'tv', 'calm').every((line) => !line.delivery),
        ).toBe(true);
      }
      if (id === 2) {
        expect(text[30]).toContain('3手目に手に入れた角');
        expect(text[94]).toContain('91手目に手に入れた銀');
        expect(text[93]).not.toContain('８二銀');
        expect(text[2]).toContain('角を交換');
        expect(text[3]).toContain('お互いに角');
      }
      if (id === 3) {
        expect(text[2]).toContain('角道を閉じる');
        expect(text[14]).toContain('美濃囲い');
      }
    }, 30000);
});
