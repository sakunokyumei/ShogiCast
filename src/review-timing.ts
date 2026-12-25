import type { Evaluation } from './analysis';
import { type Frame, judgement } from './broadcast';

export function quietOpening(
  frame: Frame,
  ply: number,
  hirate: boolean,
  score?: Evaluation,
  nextElapsedMs = 0,
) {
  return (
    hirate &&
    ply > 1 &&
    ply <= 16 &&
    (ply <= 8 || nextElapsedMs < 15000) &&
    !frame.end &&
    !frame.check &&
    !frame.defense &&
    !frame.promoted &&
    !frame.story &&
    !frame.tactic &&
    (!frame.feature || frame.feature === 'mirror') &&
    !judgement(score)
  );
}

export function broadcastTiming(
  nextElapsedMs: number | undefined,
  _forcedReply: boolean,
  quiet: boolean,
  readingMs: number,
  speed: number,
) {
  if (nextElapsedMs !== undefined)
    return { delay: nextElapsedMs, canInterrupt: true, recorded: true };
  if (quiet) return { delay: Math.max(500, 1150 / speed), canInterrupt: false, recorded: false };
  const delay = Math.max(1200, readingMs / speed);
  return { delay, canInterrupt: false, recorded: false };
}

export function speechWindow(remainingMs: number, fullMs: number) {
  if (remainingMs < 1500) return 'silent';
  if (remainingMs < 3500) return 'move';
  return remainingMs < fullMs ? 'brief' : 'full';
}

export function moveTimeLabel(ms?: number) {
  if (ms === undefined) return '';
  const minutes = Math.floor(ms / 60000);
  return '消費時間 ' + (minutes ? minutes + '分' : '') + (ms % 60000) / 1000 + '秒';
}

export function countdownLabel(ms: number) {
  const seconds = Math.ceil(Math.max(0, ms) / 1000);
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}
