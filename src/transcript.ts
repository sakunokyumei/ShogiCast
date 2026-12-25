import type { Evaluation } from './analysis';
import type { Frame } from './broadcast';
import { highlights } from './highlights';
import { toSpokenShogiJapanese } from './pronunciation';
import { studioDialogue, type Tone } from './studio-dialogue';
import type { DialogueLine, PersonaId } from './types';

// Restore the missing context between non-consecutive highlights without revealing the next move.
export function bridgeScenes(frames: Frame[], plies: number[], ply: number, lines: DialogueLine[]) {
  const prior = plies[plies.indexOf(ply) - 1];
  if (!prior || ply - prior < 3) return lines;
  const gap = frames.slice(prior, ply - 1);
  const checks = gap.filter((f) => f.check).length;
  const key = gap
    .slice()
    .reverse()
    .find((f) => f.promoted || (f.capture && /飛車|角|馬|竜/.test(f.capture)));
  const last = gap.at(-1)!;
  const changes = last.theme
    .split(' ・ ')
    .filter((t) => t && !frames[prior - 1].theme.split(' ・ ').includes(t));
  const exchanges = gap.filter(
    (f) => f.capture === '歩' && f.move.endsWith('飛') && f.explanation.includes('飛車先の歩交換'),
  );
  const text = last.check
    ? '直前の' + last.move + 'が王手です。'
    : checks >= 2
      ? 'この間に王手が' + checks + '回ありました。直前の手は' + last.move + 'です。'
      : key
        ? 'この間に' +
          (prior + gap.indexOf(key) + 1) +
          '手目の' +
          key.move +
          'で' +
          (key.promoted ? key.promoted + 'ができました。' : key.capture + 'を取りました。')
        : changes.length
          ? '局面が進み、' + changes.join('、') + 'の形になりました。'
          : exchanges.length >= 2
            ? '飛車先で歩を交換し、' +
              exchanges.map((f) => f.move).join('、') +
              'と飛車が動きました。'
            : last.target
              ? '直前の' + last.move + 'が狙うのは、' + last.target + 'です。'
              : '前の場面から' + gap.length + '手進みました。直前は' + last.move + 'です。';
  return [
    {
      role: 'commentator',
      speakerLabel: '経過',
      text,
      speechText: toSpokenShogiJapanese(text),
      pauseMs: 220,
    } satisfies DialogueLine,
    ...lines,
  ];
}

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
        (digest ? bridgeScenes(frames, plies, n, narration(n)) : narration(n))
          .map((l) => l.speakerLabel + '　' + l.text)
          .join('\n'),
      ),
    ].join('\n\n') + '\n'
  );
}
