import { Position } from 'tsshogi';
import type { NextMoveCard, PersonaId } from './types';

const PERSONA_TO_CODE: Record<PersonaId, string> = {
  tv: 't',
  study: 's',
  hot: 'h',
  class: 'c',
};

const CODE_TO_PERSONA: Record<string, PersonaId> = {
  t: 'tv',
  s: 'study',
  h: 'hot',
  c: 'class',
};

const MAX_TITLE_LEN = 40;
const MAX_NOTE_LEN = 140;
const MAX_USI_MOVES = 3;

/**
 * Sanitize user-supplied plain text: strips control chars, HTML angle brackets, and trims length.
 */
export function sanitizePlainText(input: string | undefined, maxLen: number): string {
  if (!input) return '';
  const text = input
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= maxLen) return text;
  const units =
    typeof Intl.Segmenter === 'function'
      ? new Intl.Segmenter('ja').segment(text)
      : Array.from(text);
  let result = '';
  for (const unit of units) {
    const char = typeof unit === 'string' ? unit : unit.segment;
    if (result.length + char.length > maxLen) break;
    result += char;
  }
  return result;
}

function sanitizeUsiList(moves: string[] | undefined): string[] {
  if (!Array.isArray(moves)) return [];
  const clean: string[] = [];
  for (const m of moves.slice(0, MAX_USI_MOVES)) {
    const trimmed = String(m).trim();
    if (/^([1-9][a-i][1-9][a-i]\+?|[PLNSGBRK]\*[1-9][a-i])$/.test(trimmed)) {
      clean.push(trimmed);
    } else {
      throw new Error('Invalid move notation.');
    }
  }
  return clean;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const mod = padded.length % 4;
  const b64 = mod ? padded + '='.repeat(4 - mod) : padded;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

async function deflateRaw(data: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const stream = new Blob([data as unknown as BlobPart])
      .stream()
      .pipeThrough(new CompressionStream('deflate-raw'));
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('DecompressionStream is not supported in this browser.');
  }
  const stream = new Blob([data as unknown as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  const buf = await new Response(stream).arrayBuffer();
  return new Uint8Array(buf);
}

/**
 * Strips trailing move counter " 1" from SFEN to shave bytes before compression.
 */
function compactSfen(sfen: string): string {
  const parts = sfen.trim().split(/\s+/);
  if (parts.length >= 3) {
    return `${parts[0]} ${parts[1]} ${parts[2]}`;
  }
  return sfen.trim();
}

function expandSfen(shortSfen: string): string {
  const parts = shortSfen.trim().split(/\s+/);
  if (parts.length === 3) {
    return `${parts[0]} ${parts[1]} ${parts[2]} 1`;
  }
  return shortSfen.trim();
}

/**
 * Validates and normalizes a NextMoveCard object.
 */
export function normalizeCard(card: NextMoveCard): NextMoveCard {
  const sfen = expandSfen(card.sfen);
  const pos = Position.newBySFEN(sfen);
  if (!pos) {
    throw new Error('Invalid SFEN position in card.');
  }
  const actual = sanitizeUsiList(card.actual);
  if (actual.length === 0) {
    throw new Error('Card must include at least one actual move.');
  }
  function validateLine(line: string[]) {
    const replay = pos!.clone();
    for (const usi of line) {
      const move = replay.createMoveByUSI(usi);
      if (!move || !replay.doMove(move)) {
        throw new Error(`この局面では指せない手です（${usi}）`);
      }
    }
  }
  validateLine(actual);
  const alt = sanitizeUsiList(card.alt);
  if (alt[0] === actual[0]) alt.length = 0;
  validateLine(alt);

  const lastMoveList = card.lastMove ? sanitizeUsiList([card.lastMove]) : [];
  const title = sanitizePlainText(card.title, MAX_TITLE_LEN);
  const note = sanitizePlainText(card.note, MAX_NOTE_LEN);
  const persona: PersonaId = Object.hasOwn(PERSONA_TO_CODE, card.persona) ? card.persona : 'tv';
  const ply =
    typeof card.ply === 'number' &&
    Number.isFinite(card.ply) &&
    card.ply > 0 &&
    Number.isSafeInteger(card.ply)
      ? Math.floor(card.ply)
      : undefined;

  return {
    v: 1,
    sfen: pos.sfen,
    ...(ply ? { ply } : {}),
    ...(lastMoveList[0] ? { lastMove: lastMoveList[0] } : {}),
    actual,
    ...(alt.length > 0 ? { alt } : {}),
    persona,
    ...(title ? { title } : {}),
    ...(note ? { note } : {}),
    ...(card.flip ? { flip: true } : {}),
  };
}

/**
 * Encodes a NextMoveCard into a compact URL-safe token (~100-160 chars).
 */
export async function encodeCard(input: NextMoveCard): Promise<string> {
  const card = normalizeCard(input);
  const fields = [
    '1',
    compactSfen(card.sfen),
    card.ply ? String(card.ply) : '',
    card.lastMove ?? '',
    card.actual.join(','),
    (card.alt ?? []).join(','),
    PERSONA_TO_CODE[card.persona],
    card.flip ? '1' : '',
    (card.title ?? '').replace(/\t/g, ' '),
    (card.note ?? '').replace(/\t/g, ' '),
  ];
  // Strip trailing empty fields to save bytes
  while (fields.length > 5 && fields[fields.length - 1] === '') {
    fields.pop();
  }
  const rawBytes = new TextEncoder().encode(fields.join('\t'));
  const compressed = await deflateRaw(rawBytes);
  if (compressed && compressed.length < rawBytes.length) {
    return 'z' + bytesToBase64Url(compressed);
  }
  return 'u' + bytesToBase64Url(rawBytes);
}

/**
 * Decodes a compact URL-safe token back into a validated NextMoveCard.
 */
export async function decodeCard(token: string): Promise<NextMoveCard> {
  const clean = token.trim();
  if (!clean || clean.length > 4096) {
    throw new Error('Invalid or oversized card token.');
  }
  const mode = clean[0];
  const payload = clean.slice(1);
  let rawBytes: Uint8Array;
  if (mode === 'z') {
    rawBytes = await inflateRaw(base64UrlToBytes(payload));
  } else if (mode === 'u') {
    rawBytes = base64UrlToBytes(payload);
  } else {
    throw new Error('Unsupported card token format.');
  }
  if (rawBytes.length > 8192) {
    throw new Error('Decoded payload exceeds safety limit.');
  }
  const text = new TextDecoder('utf-8', { fatal: true }).decode(rawBytes);
  const fields = text.split('\t');
  if (fields[0] !== '1' || fields.length < 5) {
    throw new Error('Unsupported card schema version.');
  }
  const [, sfenShort, plyStr, lastMove, actualStr, altStr, personaCode, flipStr, title, note] =
    fields;
  return normalizeCard({
    v: 1,
    sfen: expandSfen(sfenShort),
    ply: plyStr ? Number(plyStr) : undefined,
    lastMove: lastMove || undefined,
    actual: actualStr ? actualStr.split(',') : [],
    alt: altStr ? altStr.split(',') : undefined,
    persona: CODE_TO_PERSONA[personaCode ?? 't'] ?? 'tv',
    flip: flipStr === '1',
    title: title || undefined,
    note: note || undefined,
  });
}

/**
 * Builds a shareable stateless URL using hash fragment `#c=...` by default
 * (zero server log leakage), with optional `?c=...` fallback mode.
 */
export async function buildCardUrl(
  baseUrl: string,
  card: NextMoveCard,
  useQueryFallback = false,
): Promise<{ url: string; token: string }> {
  const token = await encodeCard(card);
  const u = new URL(baseUrl);
  u.searchParams.delete('c');
  if (useQueryFallback) {
    u.hash = '';
    u.searchParams.set('c', token);
  } else {
    u.hash = `c=${token}`;
  }
  return { url: u.toString(), token };
}

/**
 * Extracts card token from either `#c=...` (preferred) or `?c=...` (fallback for fragment-stripping apps).
 */
export function extractTokenFromUrl(urlOrLocation: string | Location): string | null {
  try {
    const u =
      typeof urlOrLocation === 'string'
        ? new URL(urlOrLocation, 'https://example.invalid')
        : new URL(urlOrLocation.href);
    if (u.hash && u.hash.length > 1) {
      const hashParams = new URLSearchParams(u.hash.slice(1));
      const hc = hashParams.get('c');
      if (hc) return hc;
    }
    const qc = u.searchParams.get('c');
    if (qc) return qc;
    return null;
  } catch {
    return null;
  }
}
