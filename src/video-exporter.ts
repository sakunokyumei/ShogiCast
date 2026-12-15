import { Position, Square } from 'tsshogi';
import type { ShogiBroadcastAudio } from './audio';
import { drawBroadcastBoardCanvas } from './cartridge-png';
import { composePromptDialogue } from './commentary';
import type { Language, NextMoveCard } from './types';

/**
 * Generates a spoiler-free ~4.5-second looping broadcast teaser video (WebM / MP4)
 * entirely client-side for 0 yen using Canvas + MediaRecorder + Web Audio koma-oto!
 */
export async function exportTeaserVideoBlob(
  card: NextMoveCard,
  audio: ShogiBroadcastAudio,
  lang: Language = 'ja',
): Promise<{ blob: Blob; ext: string }> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('お使いのブラウザは動画書き出し（MediaRecorder）に対応していません。');
  }

  const size = 720;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  const videoStream = canvas.captureStream(30);
  try {
    return await recordTeaser(videoStream, ctx, size, card, audio, lang);
  } finally {
    videoStream.getTracks().forEach((track) => track.stop());
    audio.clearRecordingStream();
  }
}

async function recordTeaser(
  videoStream: MediaStream,
  ctx: CanvasRenderingContext2D,
  size: number,
  card: NextMoveCard,
  audio: ShogiBroadcastAudio,
  lang: Language,
) {
  const audioStream = audio.createRecordingStream();
  if (audioStream) {
    for (const track of audioStream.getAudioTracks()) {
      videoStream.addTrack(track);
    }
  }

  const mimeCandidates = [
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
  const ext = mimeType.startsWith('video/mp4') ? 'mp4' : 'webm';

  const recorder = new MediaRecorder(videoStream, mimeType ? { mimeType } : undefined);
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  const pos = Position.newBySFEN(card.sfen);
  if (!pos) throw new Error('Invalid card SFEN.');
  const hlSq = card.lastMove ? Square.newByUSI(card.lastMove.slice(2, 4)) : null;
  const promptLines = composePromptDialogue(card, lang);
  const promptSubtitle =
    promptLines[0]?.text ??
    (lang === 'en' ? 'What would you play here?' : 'さあ、この局面あなたならどう指しますか？');

  const durationMs = 4200;
  const startTime = performance.now();
  let snapped = false;
  let beeped = false;

  recorder.start();

  await new Promise<void>((resolve) => {
    const tick = () => {
      const elapsed = performance.now() - startTime;
      const ratio = Math.min(1, elapsed / durationMs);

      if (!snapped && elapsed >= 650) {
        snapped = true;
        audio.playKomaSnap(true);
      }
      if (!beeped && card.persona === 'hot' && elapsed >= 2200) {
        beeped = true;
        audio.playByoyomiBeep(false);
      }

      drawBroadcastBoardCanvas(ctx, size, card, {
        lang,
        overridePos: pos,
        highlightSq: elapsed >= 650 ? hlSq : null,
        subtitleOverride: promptSubtitle.slice(0, 42),
        progressRatio: ratio,
      });

      if (elapsed < durationMs) {
        requestAnimationFrame(tick);
      } else {
        resolve();
      }
    };
    requestAnimationFrame(tick);
  });

  const blob = await new Promise<Blob>((resolve) => {
    recorder.onstop = () => {
      resolve(new Blob(chunks, { type: mimeType || 'video/webm' }));
    };
    recorder.stop();
  });

  if (!blob.size) throw new Error('録画データを取得できませんでした。');
  return { blob, ext };
}
