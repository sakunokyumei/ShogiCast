import { Position, Square } from 'tsshogi';
import type { Frame } from './broadcast';
import { drawBroadcastBoardCanvas, injectTokenIntoPng, wrapText } from './cartridge-png';
import { encodeCard } from './codec';
import type { SanitizedGameTimeline as Game, NextMoveCard } from './types';

export function download(blob: Blob, name: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
function canvas(h: number) {
  const c = document.createElement('canvas');
  c.width = 1080;
  c.height = h;
  return c;
}
function png(c: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(Error('画像を作成できません。')))),
  );
}
export function cardAt(game: Game, ply: number): NextMoveCard {
  const p = game.positions[ply - 1];
  return { v: 1, sfen: p.sfen, ply, actual: p.nextActualMovesUsi.slice(0, 3), persona: 'tv' };
}
function band(
  ctx: CanvasRenderingContext2D,
  y: number,
  text: string,
  size: number,
  color = '#152e40',
) {
  ctx.fillStyle = color;
  ctx.font = 'bold ' + size + 'px sans-serif';
  ctx.fillText(text, 54, y, 972);
}
export async function paper(game: Game, ply: number, f: Frame, story: string, puzzle = false) {
  const c = canvas(1536),
    ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff9eb';
  ctx.fillRect(0, 0, c.width, c.height);
  band(ctx, 84, '将 棋 通 信　 /　ShogiCast　 全' + game.totalPlies + '手', 46, '#ad3f22');
  band(ctx, 188, ply + '手目　' + (puzzle ? '次の一手' : f.move), 78);
  band(ctx, 265, puzzle ? 'あなたなら、ここでどう指しますか？' : story || f.explanation, 36);
  const card = cardAt(game, ply);
  ctx.save();
  ctx.translate(0, 330);
  drawBroadcastBoardCanvas(
    ctx,
    1080,
    { ...card, title: 'この手を指す直前の局面' },
    { subtitleOverride: '盤上で本譜の一手を再現してみましょう。' },
  );
  ctx.restore();
  band(ctx, 1496, 'この画像を ShogiCast で開くと、次の一手を試せます。', 32);
  const data = injectTokenIntoPng(
    new Uint8Array(await (await png(c)).arrayBuffer()),
    await encodeCard(card),
  );
  download(
    new Blob([new Uint8Array(data)], { type: 'image/png' }),
    puzzle ? 'shogicast-puzzle.png' : 'shogicast-news.png',
  );
}
export async function report(title: string, lines: string[]) {
  const c = canvas(800),
    ctx = c.getContext('2d')!;
  ctx.fillStyle = '#102939';
  ctx.fillRect(0, 0, c.width, c.height);
  band(ctx, 96, 'SHOGICAST    /    棋風レポート', 40, '#75dfce');
  band(ctx, 230, title, 74, '#ffffff');
  lines.forEach((line, i) => band(ctx, 345 + i * 90, line, 42, '#ffffff'));
  download(await png(c), 'shogicast-style.png');
}

export function drawScene(
  c: HTMLCanvasElement,
  game: Game,
  frames: Frame[],
  links: string[],
  plies: number[],
  short: boolean,
  i: number,
) {
  const ctx = c.getContext('2d')!;
  const ply = plies[i];
  const f = frames[ply - 1];
  const chapter =
    i === 0
      ? '開幕'
      : i === plies.length - 1
        ? '最終局面'
        : f.check
          ? '王手'
          : f.capture
            ? '駒の攻防'
            : '局面の進展';
  const text = links[ply - 1] || f.explanation;
  const title = chapter + '　' + ply + '手目 ' + f.move;
  ctx.fillStyle = '#102939';
  ctx.fillRect(0, 0, c.width, c.height);
  if (short) {
    band(ctx, 156, 'SHOGICAST    /    見どころ', 46, '#75dfce');
    band(ctx, 294, title, 68, 'white');
    ctx.font = 'bold 46px sans-serif';
    wrapText(ctx, text, 972, 4).forEach((line, j) => band(ctx, 1620 + j * 70, line, 46, 'white'));
  }
  ctx.save();
  ctx.translate(0, short ? 420 : 0);
  drawBroadcastBoardCanvas(
    ctx,
    1080,
    { ...cardAt(game, ply), title },
    {
      overridePos: Position.newBySFEN(f.sfenAfter)!,
      highlightSq: Square.newByUSI(f.usi.slice(2, 4)),
      subtitleOverride: short ? f.move : text,
      progressRatio: (i + 1) / plies.length,
    },
  );
  ctx.restore();
}
export function sceneSteps(short: boolean) {
  return short ? 18 : 32;
}
export async function movie(
  game: Game,
  frames: Frame[],
  links: string[],
  plies: number[],
  short: boolean,
  signal: AbortSignal,
  progress: (s: string) => void,
) {
  if (typeof MediaRecorder === 'undefined') throw Error('このブラウザでは録画できません。');
  const c = canvas(short ? 1920 : 1080),
    ctx = c.getContext('2d')!;
  const stream = c.captureStream(15);
  const chunks: Blob[] = [];
  try {
    const recorder = new MediaRecorder(stream);
    recorder.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    const stopped = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
    });
    let failed = false;
    recorder.onerror = () => {
      failed = true;
    };
    recorder.start();
    for (const i of plies.keys()) {
      signal.throwIfAborted();
      if (failed) throw Error('録画に失敗しました。');
      drawScene(c, game, frames, links, plies, short, i);

      const steps = sceneSteps(short);
      for (let step = 1; step <= steps; step++) {
        if (step === 1 || step % 10 === 0)
          progress(
            '録画中　' +
              (i + 1) +
              ' / ' +
              plies.length +
              ' 場面　残り約' +
              Math.ceil(((plies.length - i) * steps - step + 1) / 10) +
              '秒',
          );
        await new Promise((resolve) => setTimeout(resolve, 100));
        signal.throwIfAborted();
        ctx.fillStyle = '#75dfce';
        ctx.fillRect(0, c.height - 8, (c.width * step) / steps, 8);
      }
    }
    if (recorder.state !== 'inactive') recorder.stop();
    await stopped;
    signal.throwIfAborted();
    if (failed || !chunks.length) throw Error('録画に失敗しました。');
    download(
      new Blob(chunks, { type: recorder.mimeType }),
      'shogicast-' +
        (short ? 'short' : 'movie') +
        (recorder.mimeType.includes('mp4') ? '.mp4' : '.webm'),
    );
  } finally {
    for (const t of stream.getTracks()) t.stop();
  }
}
