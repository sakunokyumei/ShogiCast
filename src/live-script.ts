import type { Evaluation } from './analysis';
import { type Frame, judgement } from './broadcast';
import { PERSONAS } from './commentary';
import { toSpokenShogiJapanese } from './pronunciation';
import {
  briefCommentary as baseBrief,
  studioDialogue as baseDialogue,
  type Tone,
} from './studio-dialogue';
import type { DialogueLine, PersonaId } from './types';

export type { Tone };

// Give the strategic point the place of an ordinary move description. Never
// append another speech to a tactical warning, a mating line or an ending.
function insightFor(frame: Frame, n: number, role: PersonaId, score?: Evaluation, tone?: Tone) {
  const idea = frame.insight;
  if (
    !idea ||
    judgement(score) ||
    frame.check ||
    frame.defense ||
    frame.mate ||
    (frame.end && !frame.end.includes('ここまで'))
  )
    return;
  const intro = n + '手目、' + frame.move + '。';
  const cast = PERSONAS[role];
  const line = (text: string, listener = false): DialogueLine => ({
    role: listener ? 'listener' : 'commentator',
    speakerLabel: listener ? cast.listenerJa : cast.commentatorJa,
    text,
    speechText: toSpokenShogiJapanese(text),
  });
  const { short, detail, kind, question } = idea;
  const subject = { castle: '玉の守り', attack: '攻め筋', opening: '戦型', style: '指し回し' }[
    kind
  ];
  if (!tone) {
    const prefix = {
      tv: '',
      study: subject + 'に注目です。',
      hot: 'ここに注目！',
      class: 'ポイントは' + subject + 'です。',
    }[role];
    return [line(intro + prefix + short + frame.end)];
  }
  const who = frame.move.startsWith('☗') ? '先手' : '後手';
  const lead = {
    tv: question,
    study: who + 'の' + subject + 'を見てみましょう。',
    hot:
      kind === 'attack'
        ? 'さあ、どこから仕掛けるか！'
        : who + 'の' + subject + 'が見えてきました！',
    class: {
      castle: 'どの駒が玉を守るのでしょうか？',
      attack: '攻める場所と、それを支える駒はどこですか？',
      opening: '戦型を見分ける目印は何ですか？',
      style: 'どんな手が多かったか、数えてみましょう。',
    }[kind],
  }[role];
  if (tone === 'calm' || role === 'hot') {
    const prefix =
      role === 'tv'
        ? ''
        : role === 'study'
          ? subject + 'を検討します。'
          : role === 'class'
            ? subject + 'のポイントを確認しましょう。'
            : tone === 'calm'
              ? subject + 'に注目です。'
              : lead;
    return [line(intro + prefix + detail + frame.end)];
  }
  return [line(intro + lead, true), line(detail + frame.end)];
}

export function briefCommentary(...args: Parameters<typeof baseBrief>): DialogueLine {
  const [frame, n, role, score] = args;
  return insightFor(frame, n, role, score)?.[0] ?? baseBrief(...args);
}

export function studioDialogue(...args: Parameters<typeof baseDialogue>): DialogueLine[] {
  const [frames, scores, n, role, tone] = args;
  const frame = frames[n - 1];
  return (frame && insightFor(frame, n, role, scores[n - 1], tone)) ?? baseDialogue(...args);
}
