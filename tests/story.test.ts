import { Color } from 'tsshogi';
import { expect, it } from 'vitest';
import { parseAndSanitizeGame } from '../src/sanitizer';
import { profile, remember } from '../src/story';
import { cardAt } from '../src/studio-media';

const game = parseAndSanitizeGame('position startpos moves 7g7f 3c3d 8h2b+ 3a2b B*5e B*4d');
it('tracks both exchanged bishops through promotion, capture and drops', () => {
  const { actors, links } = remember(game);
  expect(actors[2]).toBe(actors[5]);
  expect(actors[4]).not.toBe(actors[5]);
  expect(links[4]).toContain('3手目');
  expect(links[5]).toContain('4手目');
  expect(actors[2].events.map((e) => e.ply)).toEqual([3, 4, 6]);
});
it('limits sharing to the selected position and three plies', () => {
  expect(cardAt(game, 2)).toEqual({
    v: 1,
    persona: 'tv',
    ply: 2,
    sfen: game.positions[1].sfen,
    actual: ['3c3d', '8h2b+', '3a2b'],
  });
  expect(profile([game, game], Color.BLACK)).toMatchObject({
    moves: 6,
    counts: { 駒打ち: 2, 成り: 2 },
  });
});
