import { Color, handPieceTypes, PieceType, Position, Square } from 'tsshogi';
import { encodeCard } from './codec';
import { PERSONAS } from './commentary';
import { PIECE_KANJI_TV } from './element';
import type { Language, NextMoveCard } from './types';

const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHUNK_KEYWORD = 'shogi-cast';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function isPng(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
}

/**
 * Injects the compact card token into a standard PNG `tEXt` chunk right before `IEND`.
 * Turns any board PNG into a self-contained "Cartridge PNG" (PICO-8 style).
 */
export function injectTokenIntoPng(pngBytes: Uint8Array, token: string): Uint8Array {
  if (!isPng(pngBytes)) {
    throw new Error('Invalid PNG binary data.');
  }
  const encoder = new TextEncoder();
  const keyBytes = encoder.encode(CHUNK_KEYWORD);
  const valBytes = encoder.encode(token);
  const dataLen = keyBytes.length + 1 + valBytes.length;

  // Build tEXt chunk: [length:4B]['tEXt':4B][keyword + 0x00 + token][crc:4B]
  const chunk = new Uint8Array(12 + dataLen);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, dataLen, false);
  chunk[4] = 0x74; // 't'
  chunk[5] = 0x45; // 'E'
  chunk[6] = 0x58; // 'X'
  chunk[7] = 0x74; // 't'
  chunk.set(keyBytes, 8);
  chunk[8 + keyBytes.length] = 0x00;
  chunk.set(valBytes, 8 + keyBytes.length + 1);

  const crcInput = chunk.subarray(4, 8 + dataLen);
  view.setUint32(8 + dataLen, crc32(crcInput), false);

  // Locate IEND chunk to insert right before it
  let offset = 8;
  let iendOffset = -1;
  const srcView = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength);

  while (offset + 12 <= pngBytes.length) {
    const len = srcView.getUint32(offset, false);
    const type = String.fromCharCode(
      pngBytes[offset + 4],
      pngBytes[offset + 5],
      pngBytes[offset + 6],
      pngBytes[offset + 7],
    );
    if (type === 'IEND') {
      iendOffset = offset;
      break;
    }
    offset += 12 + len;
  }

  if (iendOffset < 0) {
    throw new Error('Malformed PNG: missing IEND chunk.');
  }

  const out = new Uint8Array(pngBytes.length + chunk.length);
  out.set(pngBytes.subarray(0, iendOffset), 0);
  out.set(chunk, iendOffset);
  out.set(pngBytes.subarray(iendOffset), iendOffset + chunk.length);
  return out;
}

/**
 * Extracts a compact card token from a Cartridge PNG's `tEXt` (or `iTXt`) chunk.
 */
export function extractTokenFromPng(pngBytes: Uint8Array): string | null {
  if (!isPng(pngBytes)) return null;
  const view = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength);
  const decoder = new TextDecoder('utf-8');
  let offset = 8;

  while (offset + 12 <= pngBytes.length) {
    const len = view.getUint32(offset, false);
    if (offset + 12 + len > pngBytes.length) break;
    const type = String.fromCharCode(
      pngBytes[offset + 4],
      pngBytes[offset + 5],
      pngBytes[offset + 6],
      pngBytes[offset + 7],
    );

    if ((type === 'tEXt' || type === 'iTXt') && len <= 4200) {
      const payload = pngBytes.subarray(offset + 8, offset + 8 + len);
      const nulIdx = payload.indexOf(0x00);
      if (nulIdx > 0) {
        const keyword = decoder.decode(payload.subarray(0, nulIdx));
        if (keyword === CHUNK_KEYWORD || keyword === 'shogi-next-move') {
          if (
            crc32(pngBytes.subarray(offset + 4, offset + 8 + len)) !==
            view.getUint32(offset + 8 + len)
          )
            return null;
          let rest = payload.subarray(nulIdx + 1);
          // Skip leading null bytes if iTXt uncompressed header flags are present
          while (rest.length > 0 && rest[0] === 0x00) {
            rest = rest.subarray(1);
          }
          const token = decoder.decode(rest).trim();
          if (token) return token;
        }
      }
    }

    if (type === 'IEND') break;
    offset += 12 + len;
  }

  return null;
}

const PROMOTED_SET = new Set<PieceType>([
  PieceType.PROM_PAWN,
  PieceType.PROM_LANCE,
  PieceType.PROM_KNIGHT,
  PieceType.PROM_SILVER,
  PieceType.HORSE,
  PieceType.DRAGON,
]);

const RANK_KANJI = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];

/**
 * Draws a broadcast-grade Shogi frame onto a 2D Canvas (shared by Cartridge PNG & Video Exporter).
 */
// Break only at grapheme boundaries. Fit the final line using Canvas's
// maxWidth rather than discarding the end of a heading or caption.
export function wrapText(ctx: CanvasRenderingContext2D, text: string, width: number, rows: number) {
  const lines = [''];
  const units =
    typeof Intl.Segmenter === 'function'
      ? Array.from(new Intl.Segmenter('ja').segment(text), (part) => part.segment)
      : Array.from(text);
  for (const char of units) {
    const i = lines.length - 1;
    if (
      lines.length < rows &&
      lines[i] &&
      ctx.measureText(lines[i] + char).width > width &&
      !/^[。、！？」]/.test(char)
    )
      lines.push(char);
    else lines[i] += char;
  }
  return lines;
}
export function drawBroadcastBoardCanvas(
  ctx: CanvasRenderingContext2D,
  size: number,
  card: NextMoveCard,
  options?: {
    lang?: Language;
    overridePos?: Position;
    highlightSq?: Square | null;
    subtitleOverride?: string;
    progressRatio?: number;
  },
): void {
  const lang = options?.lang ?? 'ja';
  const pos = options?.overridePos ?? Position.newBySFEN(card.sfen);
  if (!pos) return;

  const scale = size / 1080;
  ctx.save();
  ctx.scale(scale, scale);

  // 1. Studio Navy Gradient Backdrop
  const bgGrad = ctx.createLinearGradient(0, 0, 0, 1080);
  bgGrad.addColorStop(0, '#0f172a');
  bgGrad.addColorStop(1, '#1e293b');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, 1080, 1080);

  // 2. Top TV Studio Header Bar
  const meta = PERSONAS[card.persona] ?? PERSONAS.tv;
  ctx.fillStyle = '#b91c1c';
  ctx.beginPath();
  ctx.roundRect(48, 34, 170, 48, 10);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 25px "Hiragino Kaku Gothic ProN", "Yu Gothic UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(lang === 'en' ? meta.badgeEn : meta.badgeJa, 133, 58);

  ctx.textAlign = 'left';
  ctx.font = 'bold 34px "Hiragino Kaku Gothic ProN", "Yu Gothic UI", sans-serif';
  const titleText =
    card.title || (lang === 'en' ? 'What is your next move?' : '次の一手・あなたならどう指す？');
  if (ctx.measureText(titleText).width > 580) ctx.font = 'bold 26px sans-serif';
  const heading = wrapText(ctx, titleText, 580, 2);
  heading.forEach((line, i) =>
    ctx.fillText(line, 236, heading.length === 1 ? 58 : 43 + i * 30, 580),
  );

  // Turn Badge
  const isBlackTurn = pos.color === Color.BLACK;
  ctx.fillStyle = isBlackTurn ? '#fde047' : '#38bdf8';
  ctx.beginPath();
  ctx.roundRect(840, 34, 192, 48, 24);
  ctx.fill();
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 24px "Hiragino Kaku Gothic ProN", "Yu Gothic UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(
    lang === 'en'
      ? isBlackTurn
        ? '☗ Black Turn'
        : '☖ White Turn'
      : isBlackTurn
        ? '▲ 先手番'
        : '△ 後手番',
    936,
    58,
  );

  const flip = Boolean(card.flip);
  const topColor = flip ? Color.BLACK : Color.WHITE;
  const bottomColor = flip ? Color.WHITE : Color.BLACK;

  const formatHandStr = (c: Color): string => {
    const h = pos.hand(c);
    const items: string[] = [];
    for (const pt of handPieceTypes) {
      const n = h.count(pt);
      if (n > 0) items.push(`${PIECE_KANJI_TV[pt]}${n > 1 ? n : ''}`);
    }
    const prefix =
      lang === 'en'
        ? c === Color.BLACK
          ? '☗ Black Hand: '
          : '☖ White Hand: '
        : c === Color.BLACK
          ? '▲先手持駒：'
          : '△後手持駒：';
    return prefix + (items.length ? items.join('  ') : lang === 'en' ? 'None' : 'なし');
  };

  // 3. Top Komadai Bar
  ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
  ctx.beginPath();
  ctx.roundRect(140, 98, 800, 48, 10);
  ctx.fill();
  ctx.fillStyle = '#e2e8f0';
  ctx.font = 'bold 24px "Hiragino Kaku Gothic ProN", "Yu Gothic UI", sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(formatHandStr(topColor), 164, 123);

  // 4. Kaya Wooden Board (740 x 740 centered)
  const bx = 170;
  const by = 160;
  const bw = 740;
  const bh = 740;

  const woodGrad = ctx.createLinearGradient(bx, by, bx + bw, by + bh);
  woodGrad.addColorStop(0, '#f0ca81');
  woodGrad.addColorStop(1, '#dead58');
  ctx.fillStyle = woodGrad;
  ctx.beginPath();
  ctx.roundRect(bx - 28, by - 28, bw + 62, bh + 56, 12);
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#5c4018';
  ctx.stroke();

  const cellW = bw / 9;
  const cellH = bh / 9;
  const files = flip ? [1, 2, 3, 4, 5, 6, 7, 8, 9] : [9, 8, 7, 6, 5, 4, 3, 2, 1];
  const ranks = flip ? [9, 8, 7, 6, 5, 4, 3, 2, 1] : [1, 2, 3, 4, 5, 6, 7, 8, 9];

  // Coordinates
  ctx.fillStyle = '#3f2b0d';
  ctx.font = 'bold 20px sans-serif';
  ctx.textAlign = 'center';
  files.forEach((f, idx) => {
    ctx.fillText(String(f), bx + idx * cellW + cellW / 2, by - 12);
  });
  ranks.forEach((r, idx) => {
    ctx.fillText(
      lang === 'en' ? String(r) : RANK_KANJI[r - 1],
      bx + bw + 17,
      by + idx * cellH + cellH / 2,
    );
  });

  // Highlight last move square
  const hlSq =
    options?.highlightSq !== undefined
      ? options.highlightSq
      : card.lastMove
        ? Square.newByUSI(card.lastMove.slice(2, 4))
        : null;

  if (hlSq) {
    const colIdx = files.indexOf(hlSq.file);
    const rowIdx = ranks.indexOf(hlSq.rank);
    if (colIdx >= 0 && rowIdx >= 0) {
      ctx.fillStyle = 'rgba(217, 119, 6, 0.42)';
      ctx.fillRect(bx + colIdx * cellW, by + rowIdx * cellH, cellW, cellH);
    }
  }

  // Grid lines
  ctx.strokeStyle = '#4a3210';
  ctx.lineWidth = 2;
  ctx.strokeRect(bx, by, bw, bh);
  ctx.lineWidth = 1.4;
  for (let i = 1; i < 9; i++) {
    ctx.beginPath();
    ctx.moveTo(bx + i * cellW, by);
    ctx.lineTo(bx + i * cellW, by + bh);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(bx, by + i * cellH);
    ctx.lineTo(bx + bw, by + i * cellH);
    ctx.stroke();
  }

  // Hoshi dots
  for (const hr of [3, 6]) {
    for (const hc of [3, 6]) {
      ctx.fillStyle = '#4a3210';
      ctx.beginPath();
      ctx.arc(bx + hc * cellW, by + hr * cellH, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Pieces
  for (let rIdx = 0; rIdx < 9; rIdx++) {
    for (let fIdx = 0; fIdx < 9; fIdx++) {
      const sq = new Square(files[fIdx], ranks[rIdx]);
      const piece = pos.board.at(sq);
      if (!piece) continue;

      const cx = bx + fIdx * cellW + cellW / 2;
      const cy = by + rIdx * cellH + cellH / 2;
      const isGoteView = flip ? piece.color === Color.BLACK : piece.color === Color.WHITE;

      ctx.save();
      ctx.translate(cx, cy);
      if (isGoteView) ctx.rotate(Math.PI);

      // Pentagon Koma shape
      const kw = cellW * 0.82;
      const kh = cellH * 0.84;
      ctx.beginPath();
      ctx.moveTo(0, -kh * 0.48);
      ctx.lineTo(kw * 0.42, -kh * 0.28);
      ctx.lineTo(kw * 0.48, kh * 0.46);
      ctx.lineTo(-kw * 0.48, kh * 0.46);
      ctx.lineTo(-kw * 0.42, -kh * 0.28);
      ctx.closePath();

      ctx.fillStyle = '#fdf4dc';
      ctx.shadowColor = 'rgba(0,0,0,0.28)';
      ctx.shadowBlur = 4;
      ctx.shadowOffsetY = 2;
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#8b6934';
      ctx.stroke();

      ctx.fillStyle = PROMOTED_SET.has(piece.type) ? '#b91c1c' : '#18130d';
      ctx.font =
        'bold 42px "Hiragino Mincho ProN", "Yu Mincho", "Hiragino Kaku Gothic ProN", serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(PIECE_KANJI_TV[piece.type], 0, 4);

      ctx.restore();
    }
  }

  // 5. Bottom Komadai Bar
  ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
  ctx.beginPath();
  ctx.roundRect(140, 932, 800, 48, 10);
  ctx.fill();
  ctx.fillStyle = '#e2e8f0';
  ctx.font = 'bold 24px "Hiragino Kaku Gothic ProN", "Yu Gothic UI", sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(formatHandStr(bottomColor), 164, 957);

  // 6. TV Footer Callout (Cartridge PNG badge + Spoiler-free prompt)
  ctx.fillStyle = '#090d16';
  ctx.fillRect(0, 996, 1080, 84);

  if (typeof options?.progressRatio === 'number') {
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(0, 996, 1080 * Math.max(0, Math.min(1, options.progressRatio)), 6);
  }

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 23px "Hiragino Kaku Gothic ProN", "Yu Gothic UI", sans-serif';
  ctx.textAlign = 'center';
  const footerMsg =
    options?.subtitleOverride ??
    (lang === 'en'
      ? 'Play your move via the card link — or drop this Cartridge PNG into the app!'
      : 'リンク先で実際に駒を指して大盤解説を再生 ｜ このPNG画像自体からも局面を復元可能');
  const captions = wrapText(ctx, footerMsg, 980, 2);
  captions.forEach((line, i) =>
    ctx.fillText(line, 540, captions.length === 1 ? 1038 : 1025 + i * 28, 980),
  );

  ctx.restore();
}

/**
 * Renders a 1080x1080 Cartridge PNG Blob with the card token embedded inside a PNG `tEXt` chunk.
 */
export async function generateCartridgePng(
  card: NextMoveCard,
  lang: Language = 'ja',
): Promise<{ blob: Blob; token: string }> {
  const token = await encodeCard(card);
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1080;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  drawBroadcastBoardCanvas(ctx, 1080, card, { lang });

  const rawBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG export failed.'))), 'image/png');
  });

  const rawBytes = new Uint8Array(await rawBlob.arrayBuffer());
  const cartridgeBytes = injectTokenIntoPng(rawBytes, token);
  const blob = new Blob([cartridgeBytes as unknown as BlobPart], { type: 'image/png' });
  return { blob, token };
}
