import { describe, expect, it } from 'vitest';
import { analyse } from '../src/analysis';
import { describeGame } from '../src/broadcast';
import { wrapText } from '../src/cartridge-png';
import { sanitizePlainText } from '../src/codec';
import { composeResultDialogue } from '../src/commentary';
import { PRACTICE_GAMES, PUBLIC_DOMAIN_SAMPLES } from '../src/samples';
import { parseAndSanitizeGame as parse } from '../src/sanitizer';
import { studioDialogue } from '../src/studio-dialogue';

const exchange = 'position startpos moves 7g7f 3c3d 8h2b+ 3a2b';
function script(sample: number) {
  const game = parse(PRACTICE_GAMES[sample].record);
  const frames = describeGame(game);
  const scores = frames.map((frame, i) => analyse(game.positions[i].sfen, frame.usi));
  return (ply: number) =>
    studioDialogue(frames, scores, ply, 'tv', 'live')
      .map((l) => l.text)
      .join('');
}

describe('実使用レビューの再現局面', () => {
  it('破損したUSIとKIFをそのまま受け入れない', () => {
    expect(() => parse('position startpos moves 7g7f 3c3d typo 2g2f')).toThrow(/3手目/);
    expect(() =>
      parse('手数----指手---------消費時間--\n1 ７六歩(77)\n2 エラー\n3 ２六歩(27)'),
    ).toThrow(/3行目（2手目）/);
  });
  it('直後に取り返された角を角交換として示す', () => {
    expect(parse(exchange).highlights).toContainEqual(
      expect.objectContaining({ ply: 3, reasonJa: '角交換' }),
    );
    expect(parse(PRACTICE_GAMES[0].record).highlights).toContainEqual(
      expect.objectContaining({ ply: 28, reasonJa: '角交換' }),
    );
  });
  it('受けが一つの王手を明示する', () => {
    const at = script(2);
    for (const n of [59, 81]) expect(at(n).match(/王手/g)).toHaveLength(1);
    expect(at(59)).toContain('王手です。受けは一つです');
  }, 30000);
  it('千日手と投了を一度だけ説明する', () => {
    const game = parse(exchange);
    expect(describeGame({ ...game, ending: '千日手' }).at(-1)?.end).toBe('千日手です。');
    expect(describeGame(parse(exchange + ' resign')).at(-1)?.end).toBe(
      '先手の投了で、後手の勝ちです。',
    );
  });
  it('カードの別案に架空の出典を付けない', () => {
    const card = PUBLIC_DOMAIN_SAMPLES[0].card;
    for (const persona of ['tv', 'study', 'hot', 'class'] as const) {
      const text = composeResultDialogue({ ...card, persona }, card.alt![0])
        .lines.map((l) => l.text)
        .join('');
      expect(text).toContain('別案');
      expect(text).not.toMatch(/大盤解説|実戦|対局者メモ/);
    }
  });
  it('長い見出しと字幕の末尾や絵文字を失わない', () => {
    const ctx = {
      measureText: (s: string) => ({ width: Array.from(s).length }),
    } as CanvasRenderingContext2D;
    const title = '将棋'.repeat(9) + '👨‍👩‍👧' + '棋譜'.repeat(9);
    expect(sanitizePlainText('題'.repeat(39) + '👩‍👩‍👦', 40)).toBe('題'.repeat(39));
    const lines = wrapText(ctx, title, 20, 2);
    expect(lines).toHaveLength(2);
    expect(lines.join('')).toBe(title);
    expect(lines[1]).toContain('👨‍👩‍👧');
    expect(wrapText(ctx, '長'.repeat(110), 20, 4).join('')).toHaveLength(110);
  });
  it('応手と代案の手番を区別し、同じ候補には前回との差を添える', () => {
    const at = script(0);
    expect(at(30)).toMatch(/先手の応手.*☗２一飛成.*後手の代案.*☖８五歩/);
    expect(at(33)).toMatch(/まだ☗２一飛成.*前回.*☖６三銀/);
  });
});
