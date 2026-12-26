import { describe, expect, it } from 'vitest';
import { analyse } from '../src/analysis';
import { bestMoveRationale, commentary, describeGame } from '../src/broadcast';
import { toSpokenShogiJapanese } from '../src/pronunciation';
import { SAMPLE_KIF_FOR_STUDIO } from '../src/samples';
import { parseAndSanitizeGame } from '../src/sanitizer';
import { briefCommentary, studioDialogue } from '../src/studio-dialogue';

const game = parseAndSanitizeGame(SAMPLE_KIF_FOR_STUDIO);
const frames = describeGame(game);
const scores = frames.map((f, i) => analyse(game.positions[i].sfen, f.usi));
const at = (n: number) => studioDialogue(frames, scores, n, 'tv', 'live');
const transcript = (n: number) =>
  at(n)
    .map((l) => l.text)
    .join('');

describe('実況の掛け合い', () => {
  it('grounds a joke in the side pawn capture, and spaces laughs apart', () => {
    expect(transcript(15)).toContain('３二の金にも当てました');
    expect(at(15).map((l) => l.role)).toEqual(['listener', 'commentator']);
    const laughs = frames
      .map((_, i) => i + 1)
      .filter((n) => at(n).some((l) => l.delivery === 'laugh'));
    expect(laughs).toContain(15);
    for (let i = 1; i < laughs.length; i++)
      expect(laughs[i] - laughs[i - 1]).toBeGreaterThanOrEqual(8);
    expect(transcript(28)).toContain('両取りをかけた駒');
  });
  it('backs up a rebuke with a legal rook capture and responds to the actual next move', () => {
    expect(transcript(35)).toContain('すぐには取り返せません。');
    expect(transcript(35)).toContain(scores[34].reply + 'で飛車を取られる筋');
    expect(transcript(35)).toContain(scores[34].bestText);
    expect(transcript(36)).toContain('飛車を取らなかった');
    expect(transcript(36)).toContain('記録はここまで');
    const altered = [...scores];
    altered[34] = { ...scores[34], replyUsi: undefined };
    expect(
      studioDialogue(frames, altered, 35, 'hot', 'spicy')
        .map((l) => l.text)
        .join(''),
    ).not.toContain('この手はない');
    altered[34] = { ...scores[34], loss: 0 };
    expect(
      studioDialogue(frames, altered, 36, 'hot', 'live')
        .map((l) => l.text)
        .join(''),
    ).not.toContain('取らなかった');
  });
  it('avoids scolding in class and drops all banter in calm mode', () => {
    for (const n of [6, 15, 28, 35, 36]) {
      expect(
        studioDialogue(frames, scores, n, 'class', 'spicy')
          .map((l) => l.text)
          .join(''),
      ).not.toContain('この手はない');
      expect(studioDialogue(frames, scores, n, 'tv', 'calm').every((l) => !l.delivery)).toBe(true);
    }
  });
  it('keeps the notation readable in speech', () => {
    expect(toSpokenShogiJapanese('横歩取り。３二の金。自玉を守る。')).toBe(
      'よこふどり。さんにのきん。じぎょくを守る。',
    );
    expect(
      at(35)
        .map((l) => l.speechText)
        .join(''),
    ).toContain('後手、にーろく、かく');
  });
  it('avoids repeated interview questions when evaluations fluctuate', () => {
    const questions = frames.map((_, i) =>
      at(i + 1)[0]
        .text.split('。')
        .slice(1)
        .join('。'),
    );
    questions.forEach((q, i) => {
      if (i && q.endsWith('？')) expect(q).not.toBe(questions[i - 1]);
    });
  });

  it('varies ordinary live commentary by style and keeps it stable when seeking', () => {
    const styles = ['tv', 'study', 'hot', 'class'] as const;
    const full = styles.map((style) => studioDialogue(frames, [], 1, style, 'live'));
    expect(new Set(full.map((lines) => lines.map((line) => line.text).join(''))).size).toBe(4);
    styles.forEach((style, i) => {
      expect(studioDialogue(frames.slice(0, 1), [], 1, style, 'live')).toEqual(full[i]);
      expect(studioDialogue(frames, scores, 1, style, 'calm')).toEqual(
        commentary(frames[0], 1, style, scores[0]),
      );
    });
  });

  it('explains a quiet candidate when deep or external analysis supports the comparison', () => {
    const positions = describeGame(parseAndSanitizeGame('position startpos moves 6i7h 3c3d'));
    const evaluation = {
      ...scores[0],
      best: '2g2f',
      bestText: '☗２六歩',
      bestLine: ['2g2f', '8c8d', '2f2e'],
      loss: 80,
    };
    const read = (a: typeof evaluation & { depth?: number; actualLine?: string[] }) =>
      studioDialogue(positions, [a], 1, 'tv', 'live')
        .map((line) => line.text)
        .join('');
    expect(read(evaluation)).not.toContain('AIの第一候補');
    expect(read({ ...evaluation, depth: 5 })).not.toContain('AIの第一候補');
    expect(read({ ...evaluation, depth: 6 })).toContain('２筋の飛車先を伸ばせます');
    expect(read({ ...evaluation, actualLine: ['6i7h', '3c3d'] })).toContain(
      '２筋の飛車先を伸ばせます',
    );
    expect(bestMoveRationale(positions[0], { ...evaluation, best: '5e5d' })).toBeUndefined();
  });

  it('only compares material at the end of an equally long legal pair of lines', () => {
    const [frame] = describeGame(
      parseAndSanitizeGame('position sfen 4k4/9/9/9/4p4/9/4P4/9/4K4 b - 1 moves 5i4i'),
    );
    const evaluation = {
      ...scores[0],
      best: '5g5f',
      bestLine: ['5g5f', '5a4a', '5f5e'],
      actualLine: ['5i4i', '5a4a', '5g5f', '4a3a'],
      replyUsi: undefined,
    };
    expect(bestMoveRationale(frame, evaluation)).toBeUndefined();
    expect(
      bestMoveRationale(frame, { ...evaluation, bestLine: [...evaluation.bestLine, '4a3a'] }),
    ).toMatchObject({
      kind: 'pv',
      text: expect.stringContaining('4手進めたとき'),
    });
    expect(
      bestMoveRationale(frame, { ...evaluation, bestLine: [...evaluation.bestLine, '1a1b'] }),
    ).toBeUndefined();
  });

  it('distinguishes a pre-existing threat from a capture offered by the played move', () => {
    const [frame] = describeGame(
      parseAndSanitizeGame('position sfen 4k4/9/9/9/4p4/5R3/9/9/4K4 b - 1 moves 4f5f'),
    );
    const evaluation = { ...scores[0], best: '5i4i', bestLine: [], replyUsi: '5e5f' };
    expect(bestMoveRationale(frame, evaluation)).toBeUndefined();
    expect(bestMoveRationale(frames[30], scores[30])).toMatchObject({ kind: 'tactic' });
  });
});

describe('ライブ実況の王手の説明', () => {
  it.each([
    ['5c4d', '５五の飛車の利きが通って、開き王手です。'],
    ['5c4b', '両王手です。二枚から同時に王手がかかり、玉を動かす必要があります。'],
    ['5c5b', '応じ方は'],
  ])('%s の戦術説明を残し、単独の王手宣言だけを省く', (move, expected) => {
    const record = 'position sfen 4k4/9/4S4/9/4R4/9/9/9/K8 b - 1 moves ' + move;
    const sample = parseAndSanitizeGame(record);
    const lines = studioDialogue(describeGame(sample), [], 1, 'tv', 'live');
    expect(lines[1].text).toContain(expected);
    expect(lines[1].text).not.toMatch(/(?:^|。)王手です。/);
    expect(lines[1].speechText).toContain(toSpokenShogiJapanese(expected));
    if (move === '5c4b') {
      expect(lines[1].speechText).toContain('りょうおうて');
      expect(briefCommentary(describeGame(sample)[0], 1, 'tv').speechText).toContain(
        'りょうおうて',
      );
    }
  });
});

describe('解説役の着眼点', () => {
  const read = (
    n: number,
    role: 'study' | 'hot' | 'class',
    tone: 'spicy' | 'live' | 'calm' = 'live',
  ) =>
    studioDialogue(frames, scores, n, role, tone)
      .map((l) => l.text)
      .join('');
  it('控室の初手は短縮しても角道と候補の目的を伝え、手番を重複させない', () => {
    const line = briefCommentary(frames[0], 1, 'study', scores[0], frames);
    expect(line.text).toMatch(/角道.*☖６二銀.*玉を支える/);
    expect(line.speechText?.match(/後手/g)).toHaveLength(1);
  });
  it('同じ両取りで応手、勢い、手筋の問いを分ける', () => {
    expect(read(28, 'study')).toContain('☗７七桂');
    expect(read(28, 'hot')).toContain('７八の金と９九の香車');
    expect(read(28, 'class')).toContain('どの二枚を狙いましたか');
    expect(read(35, 'study', 'spicy')).toMatch(/☖２六角で飛車.*☗５三桂成.*☖５三玉/);
    expect(read(35, 'class', 'spicy')).toContain('金と銀の両取りでも、自分の飛車は安全ですか？');
    expect(read(35, 'class', 'live')).not.toContain('金と銀の両取りでも、自分の飛車は安全ですか？');
  });
  it('検討順は本譜と別案を混ぜず、合法手だけを読む', () => {
    const forged = [...scores];
    forged[34] = {
      ...scores[34],
      replyUsi: '5e5d',
      reply: '☖５四歩',
      bestLine: [scores[34].best, '5e5d'],
    };
    const body = studioDialogue(frames, forged, 35, 'study', 'spicy')
      .map((l) => l.text)
      .join('');
    expect(body).toContain('☗５三桂成');
    expect(body).not.toMatch(/☖５四歩|☖５三玉|本譜の難点/);
  });
  it('解析がない対局でも、先の手を参照せずに解説する', () => {
    for (const role of ['study', 'hot', 'class'] as const)
      for (const n of [2, 9, 15, 28, 35]) {
        const fromHere = studioDialogue(frames.slice(0, n), [], n, role, 'live');
        expect(studioDialogue(frames, [], n, role, 'live')).toEqual(fromHere);
      }
  });
});
