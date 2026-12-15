import { describe, expect, it } from 'vitest';
import { analyse } from '../src/analysis';
import { describeGame } from '../src/broadcast';
import { toSpokenShogiJapanese } from '../src/pronunciation';
import { SAMPLE_KIF_FOR_STUDIO } from '../src/samples';
import { parseAndSanitizeGame } from '../src/sanitizer';
import { studioDialogue } from '../src/studio-dialogue';

const game = parseAndSanitizeGame(SAMPLE_KIF_FOR_STUDIO);
const frames = describeGame(game);
const scores = frames.map((f, i) => analyse(game.positions[i].sfen, f.usi));
const at = (n: number) => studioDialogue(frames, scores, n, 'tv', 'live');
const transcript = (n: number) =>
  at(n)
    .map((l) => l.text)
    .join('');

describe('実況の掛け合い', () => {
  it('grounds a joke in the side pawn capture, and spaces laughs apart', () => {
    expect(transcript(15)).toContain('飛車は無事に帰れます');
    expect(at(15).map((l) => l.role)).toEqual([
      'listener',
      'commentator',
      'listener',
      'commentator',
    ]);
    const laughs = frames
      .map((_, i) => i + 1)
      .filter((n) => at(n).some((l) => l.delivery === 'laugh'));
    expect(laughs).toContain(15);
    for (let i = 1; i < laughs.length; i++)
      expect(laughs[i] - laughs[i - 1]).toBeGreaterThanOrEqual(8);
    expect(transcript(28)).toContain('両取りをかけた駒');
  });
  it('backs up a rebuke with a legal rook capture and responds to the actual next move', () => {
    expect(transcript(35)).toContain('いやあ、この手はないですね。');
    expect(transcript(35)).toContain(scores[34].reply + 'で飛車を取られて');
    expect(transcript(35)).toContain(scores[34].bestText);
    expect(transcript(36)).toContain('飛車を取らなかった');
    expect(transcript(36)).toContain('記録はここまで');
    const altered = [...scores];
    altered[34] = { ...scores[34], replyUsi: undefined };
    expect(
      studioDialogue(frames, altered, 35, 'hot', 'spicy')
        .map((l) => l.text)
        .join(''),
    ).not.toContain('この手はない');
    altered[34] = { ...scores[34], loss: 0 };
    expect(
      studioDialogue(frames, altered, 36, 'hot', 'live')
        .map((l) => l.text)
        .join(''),
    ).not.toContain('取らなかった');
  });
  it('avoids scolding in class and drops all banter in calm mode', () => {
    for (const n of [6, 15, 28, 35, 36]) {
      expect(
        studioDialogue(frames, scores, n, 'class', 'spicy')
          .map((l) => l.text)
          .join(''),
      ).not.toContain('この手はない');
      expect(studioDialogue(frames, scores, n, 'tv', 'calm').every((l) => !l.delivery)).toBe(true);
    }
  });
  it('keeps the notation readable in speech', () => {
    expect(toSpokenShogiJapanese('横歩取り。３二の金。自玉を守る。')).toBe(
      'よこふどり。さんにのきん。じぎょくを守る。',
    );
    expect(
      at(35)
        .map((l) => l.speechText)
        .join(''),
    ).toContain('後手、にーろく、かく');
  });
  it('avoids repeated interview questions when evaluations fluctuate', () => {
    const questions = frames.map((_, i) =>
      at(i + 1)[0]
        .text.split('。')
        .slice(1)
        .join('。'),
    );
    questions.forEach((q, i) => {
      if (i && q.endsWith('？')) expect(q).not.toBe(questions[i - 1]);
    });
  });
});
