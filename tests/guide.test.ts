import { PieceType, Position, Square } from 'tsshogi';
import { describe, expect, it } from 'vitest';
import { describeGame } from '../src/broadcast';
import { listLegalMoves } from '../src/moves';
import { PRACTICE_GAMES } from '../src/samples';
import { parseAndSanitizeGame as parse } from '../src/sanitizer';
import { briefCommentary, studioDialogue } from '../src/studio-dialogue';
import { bridgeScenes, transcript } from '../src/transcript';

const games = PRACTICE_GAMES.map((s) => describeGame(parse(s.record)));
const lines = (ply: number) =>
  studioDialogue(games[2], [], ply, 'tv', 'live')
    .map((l) => l.text)
    .join('');

describe('局面に基づく解説図と実況', () => {
  it('4局353手の図が盤内で、王手への応手はその場の合法手と一致する', () => {
    let total = 0;
    for (const frames of games)
      for (const [i, f] of frames.entries()) {
        total++;
        const guide = f.guide!;
        expect(guide.text).not.toMatch(/undefined|null/);
        for (const [from, to] of guide.arrows) {
          expect(Square.newByUSI(from)?.valid).toBe(true);
          expect(Square.newByUSI(to)?.valid).toBe(true);
          expect(from).not.toBe(to);
        }
        const short = briefCommentary(f, i + 1, 'tv');
        expect(short.text).toContain(f.move);
        expect(short.speechText).not.toMatch(/[☗☖]/);
        if (f.end) expect(short.text).toContain(f.end);
        if (!f.check) continue;
        const legal = listLegalMoves(Position.newBySFEN(f.sfenAfter)!);
        expect(guide.escapes).toEqual(
          legal.filter((m) => m.pieceType === PieceType.KING).map((m) => m.to.usi),
        );
        expect(guide.blocks).toEqual([
          ...new Set(
            legal
              .filter((m) => m.pieceType !== PieceType.KING && !m.capturedPieceType)
              .map((m) => m.to.usi),
          ),
        ]);
      }
    expect(total).toBe(353);
  });
  it('唯一の合駒と唯一の玉移動を区別する', () => {
    expect(lines(59)).toContain('王手です。受けは一つです！');
    expect(lines(59).match(/３一角/g)).toHaveLength(1);
    expect(lines(59)).toContain('☖３一角と間に入れる一手です');
    expect(games[2][58].guide).toMatchObject({
      arrows: [['2a', '4a']],
      blocks: ['3a'],
      escapes: [],
    });
    expect(lines(81)).toContain('☖６二玉と逃げるしかありません');
    expect(games[2][80].guide?.escapes).toEqual(['6b']);
  });
  it('同じ王手を合法手、攻めの連続、合駒の原理からそれぞれ説明する', () => {
    const body = (n: number, p: 'study' | 'hot' | 'class') =>
      studioDialogue(games[2], [], n, p, 'live')
        .map((l) => l.text)
        .join('');
    for (const [n, answer] of [
      [59, '３一角'],
      [81, '６二玉'],
      [93, '９一玉'],
    ] as const) {
      for (const tone of ['live', 'calm', 'spicy'] as const) {
        for (const role of ['tv', 'hot', 'study'] as const) {
          const lines = studioDialogue(games[2], [], n, role, tone);
          expect(lines.map((l) => l.text).join('')).toContain(answer);
          expect(lines[0].role).toBe('listener');
        }
      }
    }
    expect(body(59, 'study')).toContain('合法手は☖３一角だけ');
    expect(body(59, 'class')).toContain('☖３一角と間に入れる一手です');
    expect(body(81, 'hot')).toContain('2回連続の王手');
    expect(body(95, 'class')).toContain('９四の桂馬');
  });
  it('詰む直前は答えを明かさず、詰んだら支えている駒を説明する', () => {
    expect(lines(94)).not.toContain('８二銀');
    expect(lines(95)).toContain('９四の桂馬が８二を支えて');
    expect(games[2][94].guide?.arrows).toContainEqual(['9d', '8b']);
    expect(lines(95).match(/詰み勝ち/g)).toHaveLength(1);
  });
  it('駒を動かして開いた筋と両取りを描き分ける', () => {
    expect(games[0][0].guide?.arrows).toEqual([['8h', '3c']]);
    expect(games[0][27].guide?.arrows).toEqual([
      ['7g', '7h'],
      ['7g', '9i'],
    ]);
    expect(games[0][17].guide?.kind).toBe('guard');
    expect(games[0][17].guide?.arrows).toEqual([['2b', '3c']]);
  });
  it('先の手がない局面でも同じ図になる', () => {
    const f = games[2][58];
    const only = describeGame(parse('position sfen ' + f.sfenBefore + ' moves ' + f.usi));
    expect(only[0].guide).toEqual(f.guide);
  });
  it('見どころの間だけ、直前までの変化をまとめる', () => {
    const frames = games[0];
    const plies = [3, 15, 16];
    expect(bridgeScenes(frames, plies, 15, [])[0].text).toContain('飛車先');
    expect(bridgeScenes(frames.slice(0, 15), plies, 15, [])).toEqual(
      bridgeScenes(frames, plies, 15, []),
    );
    expect(bridgeScenes(frames, plies, 16, [])).toEqual([]);
    expect(transcript(frames, [], 'tv', 'live', true)).toContain('経過　');
    expect(transcript(frames, [])).not.toContain('経過　');
  });
});
