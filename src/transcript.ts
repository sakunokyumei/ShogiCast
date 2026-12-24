import type { Evaluation } from './analysis';
import type { Frame } from './broadcast';
import { highlights } from './highlights';
import { studioDialogue, type Tone } from './studio-dialogue';
import type { PersonaId } from './types';

/** Plain text for sharing. Contains the move sequence but no original headers or comments. */
export function transcript(
  frames: Frame[],
  scores: (Evaluation | undefined)[],
  persona: PersonaId = 'tv',
  tone: Tone = 'live',
  digest = false,
  narration = (n: number) => studioDialogue(frames, scores, n, persona, tone),
) {
  const plies = digest ? highlights(frames, scores) : frames.map((_, i) => i + 1);
  const complete = frames.every((_, i) => scores[i]);
  return (
    [
      'ShogiCast　' + (digest ? '見どころ' : '一局解説') + '（全' + frames.length + '手）',
      '自動生成の実況です。' + (complete ? '' : '未解析の手を含みます。'),
      ...plies.map((n) =>
        narration(n)
          .map((l) => l.speakerLabel + '　' + l.text)
          .join('\n'),
      ),
    ].join('\n\n') + '\n'
  );
}
