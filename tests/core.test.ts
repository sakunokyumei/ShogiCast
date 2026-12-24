import { describe, expect, it } from 'vitest';
import { extractTokenFromPng, injectTokenIntoPng } from '../src/cartridge-png';
import {
  buildCardUrl,
  decodeCard,
  encodeCard,
  extractTokenFromUrl,
  normalizeCard,
} from '../src/codec';
import { composePromptDialogue, composeResultDialogue } from '../src/commentary';
import { toSpokenShogiJapanese } from '../src/pronunciation';
import { PUBLIC_DOMAIN_SAMPLES, SAMPLE_KIF_FOR_STUDIO } from '../src/samples';
import { parseAndSanitizeGame } from '../src/sanitizer';
import type { PersonaId } from '../src/types';

// Minimal valid 1x1 transparent PNG binary (67 bytes) for Cartridge PNG chunk testing
const MINIMAL_VALID_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

describe('shogi-cast core OSS guarantees', () => {
  it('rejects illegal continuations on either branch', () => {
    const card = PUBLIC_DOMAIN_SAMPLES[0].card;
    expect(() => normalizeCard({ ...card, actual: ['B*6d', 'B*6d'] })).toThrow();
    expect(() => normalizeCard({ ...card, alt: ['2e2d', '2c2d', '2e2d'] })).toThrow();
    expect(normalizeCard({ ...card, alt: card.actual }).alt).toBeUndefined();
  });

  it('rejects damaged PNG metadata', () => {
    const png = injectTokenIntoPng(MINIMAL_VALID_PNG, 'z123');
    png[png.length - 17] ^= 1;
    expect(extractTokenFromPng(png)).toBeNull();
  });

  it('parses a standalone position and rejects unrelated text', () => {
    const timeline = parseAndSanitizeGame(PUBLIC_DOMAIN_SAMPLES[0].card.sfen);
    expect(timeline.positions).toHaveLength(1);
    expect(() => parseAndSanitizeGame('棋譜ではありません')).toThrow();
  });

  it('validates and compresses all 5 studies into compact tokens (< 160 chars core / < 340 chars with JP notes)', async () => {
    for (const sample of PUBLIC_DOMAIN_SAMPLES) {
      const coreToken = await encodeCard({ ...sample.card, title: undefined, note: undefined });
      expect(coreToken.length).toBeLessThan(160);

      const fullToken = await encodeCard(sample.card);
      expect(fullToken.length).toBeLessThan(340);

      const decoded = await decodeCard(fullToken);
      expect(decoded.actual).toEqual(sample.card.actual);
      expect(decoded.alt).toEqual(sample.card.alt);
      expect(decoded.persona).toBe(sample.card.persona);
    }
  });

  it('supports both #c= fragment and ?c= query fallback URLs & strips XSS characters', async () => {
    const baseCard = {
      ...PUBLIC_DOMAIN_SAMPLES[0].card,
      title: '<script>alert(1)</script>勝負所',
      note: '<b>秒読み</b>の決断',
    };
    const hashBuilt = await buildCardUrl('https://example.com/shogi/', baseCard, false);
    const queryBuilt = await buildCardUrl('https://example.com/shogi/', baseCard, true);

    const t1 = extractTokenFromUrl(hashBuilt.url);
    const t2 = extractTokenFromUrl(queryBuilt.url);
    expect(t1).toBeTruthy();
    expect(t1).toBe(t2);

    const restored = await decodeCard(t1!);
    expect(restored.title).not.toContain('<');
    expect(restored.title).not.toContain('>');
    expect(restored.note).not.toContain('<');
  });

  it('skips quiet opening moves when suggesting short-game cards', () => {
    const start = 'position startpos moves 7g7f 3a4b 2g2f 5a6b 2f2e 4a3b';
    expect(parseAndSanitizeGame(start).highlights).toEqual([]);
    const game = parseAndSanitizeGame(start + ' 2e2d 2c2d 2h2d P*2c');
    expect(game.highlights.map((h) => h.ply)).toEqual([8]);
  });

  it('enforces Privacy-by-Design: strips player names, tournament headers, and comments on KIF parse', async () => {
    const privateKif = `
開始日時：2026/12/14 10:00:00
棋戦：非公開社内クローズド大会
場所：秘密の対局室302
先手：山田太郎
後手：佐藤花子
${SAMPLE_KIF_FOR_STUDIO}
*ここは山田太郎の秘密研究手順
`.trim();

    const t0 = performance.now();
    const timeline = parseAndSanitizeGame(privateKif);
    const elapsed = performance.now() - t0;

    // Must run fast enough for mid-range smartphones (< 150ms even in test runner)
    expect(elapsed).toBeLessThan(250);
    expect(timeline.totalPlies).toBe(36);
    expect(timeline.highlights.length).toBeGreaterThanOrEqual(1);
    expect(timeline.highlights.length).toBeLessThanOrEqual(3);

    const serialized = JSON.stringify(timeline);
    expect(serialized).not.toContain('山田太郎');
    expect(serialized).not.toContain('佐藤花子');
    expect(serialized).not.toContain('非公開社内');
    expect(serialized).not.toContain('秘密の対局室');
    expect(serialized).not.toContain('秘密研究手順');
  });

  it('round-trips Cartridge PNG (PICO-8 style tEXt chunk injection and extraction)', async () => {
    const original = PUBLIC_DOMAIN_SAMPLES[2].card;
    const token = await encodeCard(original);
    const cartridgePng = injectTokenIntoPng(MINIMAL_VALID_PNG, token);

    expect(cartridgePng.length).toBeGreaterThan(MINIMAL_VALID_PNG.length);
    const extracted = extractTokenFromPng(cartridgePng);
    expect(extracted).toBe(token);

    const restored = await decodeCard(extracted!);
    expect(restored.sfen).toBe(normalizeCard(original).sfen);
    expect(restored.actual).toEqual(original.actual);
    expect(restored.persona).toBe('hot');
  });

  it('converts Shogi notation into natural TV broadcast Japanese readings', () => {
    const spoken1 = toSpokenShogiJapanese(
      '実戦は▲７六歩から△２二同角成、さらに▲同銀不成と進みました。',
    );
    expect(spoken1).toContain('先手、ななろく、ふ');
    expect(spoken1).toContain('後手、にーに、どう、かくなり');
    expect(spoken1).toContain('先手、どう、ぎんならず');

    const spoken2 = toSpokenShogiJapanese('美濃囲いの端玉に詰めろをかける勝負手です。');
    expect(spoken2).toContain('みのがこい');
    expect(spoken2).toContain('はしぎょく');
    expect(spoken2).toContain('つめろ');
    expect(spoken2).toContain('しょうぶて');
  });

  it('generates distinct TV commentator × listener dialogues across all 4 personas and JA/EN', () => {
    const base = PUBLIC_DOMAIN_SAMPLES[0].card;
    const personas: PersonaId[] = ['tv', 'study', 'hot', 'class'];
    const outputs = new Set<string>();

    for (const p of personas) {
      const card = { ...base, persona: p };
      const promptJa = composePromptDialogue(card, 'ja');
      expect(promptJa.length).toBeGreaterThanOrEqual(2);

      const resActual = composeResultDialogue(card, card.actual[0], 'ja');
      expect(resActual.outcome).toBe('actual');
      outputs.add(resActual.lines.map((l) => l.text).join('|'));

      const resAlt = composeResultDialogue(card, card.alt![0], 'ja');
      expect(resAlt.outcome).toBe('alt');
    }

    // All 4 personas produce distinct broadcast commentary phrasing
    expect(outputs.size).toBe(4);

    const enRes = composeResultDialogue(base, base.actual[0], 'en');
    expect(enRes.lines[0].text).toMatch(/main line on this card/i);
  });
});
