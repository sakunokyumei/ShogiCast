import type { Evaluation } from './analysis';
import type { Frame } from './broadcast';

// Freeze the programme when playback starts so later worker updates cannot skip scenes.
export function highlights(frames: Frame[], scores: (Evaluation | undefined)[]) {
  const count = frames.length;
  if (count <= 10) return frames.map((_, i) => i + 1);
  const selected = new Set<number>([1, count - 2, count - 1, count]);
  const weight = (f: Frame, i: number) => {
    const a = scores[i];
    if (a?.missedMate || a?.allowsMate || a?.forcedThree) return 10;
    if (f.feature === 'sidePawn') return 9;
    if (f.theme && f.theme !== frames[i - 1]?.theme && !frames[i - 1]?.theme) return 7;
    if (f.story && f.usi[1] === '*') return 8;
    if (a && a.loss >= 600 && a.reply) return 8;
    if (f.feature === 'fork' || f.tactic || f.responses === 1) return 7;
    if (f.story || f.insight || f.theme !== frames[i - 1]?.theme) return 6;
    if (f.feature || f.promoted || f.check) return 5;
    if (f.capture || f.important) return 3;
    return 0;
  };
  const width = Math.max(6, Math.ceil((count - 4) / 5));
  for (let start = 1; start < count - 3; start += width) {
    let top = 0,
      index = 0;
    for (let j = start; j < Math.min(start + width, count - 3); j++) {
      const value = weight(frames[j], j);
      if (value > top) {
        top = value;
        index = j;
      }
    }
    if (top) {
      selected.add(index + 1);
      if (top >= 7 || frames[index].check)
        selected.add(index + (frames[index].feature === 'sidePawn' ? 3 : 2));
    }
  }
  return [...selected].sort((a, b) => a - b);
}
