import { describe, expect, it } from 'vitest';
import { analyse } from '../src/analysis';
import { describeGame } from '../src/broadcast';
import { PRACTICE_GAMES } from '../src/samples';
import { MAX_GAME_BYTES, parseAndSanitizeGame } from '../src/sanitizer';
import { transcript } from '../src/transcript';

describe('台本出力', () => {
  it('preserves moves without copying headers and comments', () => {
    const game = parseAndSanitizeGame(
      '先手：非公開の対局者\n手数----指手---------消費時間--\n1 ７六歩(77)\n*秘密の感想\n2 ３四歩(33)\n',
    );
    const frames = describeGame(game);
    const scores = frames.map(({ usi }, i) => analyse(game.positions[i].sfen, usi));
    const body = transcript(frames, scores);
    expect(body).toContain('2手目');
    expect(body).not.toMatch(/秘密|非公開|未解析/);
    expect(transcript(frames, [])).toContain('未解析');
  });
  it('condenses a game with the final result', () => {
    const frames = describeGame(parseAndSanitizeGame(PRACTICE_GAMES[2].record));
    const body = transcript(frames, [], 'tv', 'calm', true);
    expect(body.length).toBeLessThan(transcript(frames, []).length);
    expect(body).toContain('95手目');
    expect(body).toContain('詰み勝ち');
  });
  it('applies the byte limit to both pasted and binary input', () => {
    for (const input of [
      new Uint8Array(MAX_GAME_BYTES + 1),
      '歩'.repeat(Math.ceil(MAX_GAME_BYTES / 3)),
    ])
      expect(() => parseAndSanitizeGame(input)).toThrow('8 MiB');
  });
});
