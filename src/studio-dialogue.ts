import { Square } from 'tsshogi';
import type { Evaluation } from './analysis';
import { at } from './board-guide';
import {
  bestMoveRationale,
  commentary,
  type Frame,
  isSuboptimalComparison,
  mateNote,
  replyConsequence,
} from './broadcast';
import { PERSONAS } from './commentary';
import { toSpokenShogiJapanese } from './pronunciation';
import { roleDialogue, rolePoint } from './role-script';
import type { DialogueLine, PersonaId } from './types';

export type Tone = 'calm' | 'live' | 'spicy';
type Voice = DialogueLine['delivery'];
type Score = Evaluation | undefined;

function mating(a: Score) {
  return !!(
    a?.mate ||
    a?.missedMate ||
    a?.allowsMate ||
    a?.forcedThree ||
    a?.actualMateDistance ||
    a?.bestMateDistance
  );
}

// Only give a strong opinion when we can also explain a concrete consequence.
function exposed(frame: Frame, a: Score) {
  if (
    !a?.replyUsi ||
    a.loss < 600 ||
    a.best === frame.usi ||
    frame.check ||
    frame.defense ||
    frame.end ||
    mating(a)
  )
    return;
  const reply = replyConsequence(frame, a);
  if (!reply?.piece || reply.recapture || !['飛車', '角'].includes(reply.piece)) return;
  return { piece: reply.piece, reply: reply.label, square: reply.square };
}

function sharpAt(frames: Frame[], scores: Score[], i: number, tone: Tone) {
  if (i < 0 || tone === 'calm') return;
  const a = scores[i];
  if (!a || a.loss < (tone === 'spicy' ? 600 : 900)) return;
  const risk = exposed(frames[i], a);
  if (!risk) return;
  for (let j = Math.max(0, i - 10); j < i; j++) if (exposed(frames[j], scores[j])) return;
  return risk;
}

function comparisonAt(frames: Frame[], scores: Score[], index: number) {
  let previous = -4;
  for (let i = 0; i <= index; i++) {
    const a = scores[i];
    const f = frames[i];
    if (
      i - previous < 4 ||
      !a ||
      !isSuboptimalComparison(a) ||
      mating(a) ||
      a.best === f.usi ||
      f.check ||
      f.defense ||
      f.end
    )
      continue;
    if (i === index) return bestMoveRationale(f, a);
    previous = i;
  }
}

function deliveryVariant(frames: Frame[], i: number, persona: PersonaId) {
  let seed = 2166136261;
  const fingerprint = frames
    .slice(0, Math.min(i + 1, 10))
    .map((f) => f.usi)
    .join('');
  for (const char of fingerprint) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
  return (Math.imul(seed ^ (i + persona.charCodeAt(0)), 16777619) >>> 0) % 3;
}

function variedExplanation(text: string, variant: number) {
  if (variant) {
    text = text
      .replace(
        '歩を持駒にしました。',
        variant === 1 ? '取った歩が持駒に加わります。' : '歩を一枚、手持ちに加えます。',
      )
      .replace(
        '玉を移して王手をかわします。',
        variant === 1 ? '玉を逃がして王手を外します。' : '玉を移動させて王手をしのぎます。',
      )
      .replace(
        '端歩を突いて、端の空間を広げます。',
        variant === 1
          ? '端の歩を進めて、駒を動かす余地を作ります。'
          : '端歩を進めて、端に空間を作ります。',
      )
      .replace(
        '歩をぶつけ、交換を迫ります。',
        variant === 1 ? '歩を合わせて、交換を促します。' : '歩を突き合わせました。',
      )
      .replace(
        '守りを固めます。',
        variant === 1 ? '玉の守りを厚くします。' : '玉の守りを補います。',
      )
      .replace('に当てています。', variant === 1 ? 'を狙っています。' : 'に利きが届いています。');
  }
  return text;
}

function commentaryFlow(frames: Frame[], scores: Score[], i: number) {
  const frame = frames[i];
  const current = scores[i],
    prior = scores[i - 2];
  if (
    i < 9 ||
    !current ||
    !prior ||
    frame.capture ||
    frame.promoted ||
    frame.important ||
    current.loss >= 300 ||
    mating(prior)
  )
    return;
  const change = current.score - prior.score;
  const side = change > 0 ? '先手' : '後手';
  const crossed =
    Math.abs(prior.score) >= 120 &&
    Math.abs(current.score) >= 120 &&
    prior.score * current.score < 0;
  if (i % 3 === 0 && (crossed || Math.abs(change) >= 280)) {
    return 'ここ二手で評価値が' + side + 'に' + (crossed ? '傾きました。' : '動きました。');
  }
}

// Also used when the next recorded move is imminent. No later moves are consulted.
export function briefCommentary(
  frame: Frame,
  n: number,
  persona: PersonaId,
  a?: Evaluation,
  frames?: Frame[],
): DialogueLine {
  const guide = frame.guide;
  const point =
    persona !== 'tv'
      ? rolePoint(frame, n, persona, a, frames)
      : frame.mate
        ? ''
        : frame.check
          ? guide?.label === '両王手'
            ? '両王手です。' + (guide.response ?? '')
            : frame.responses === 1
              ? '王手。' + (guide?.response ?? '受けは一つです。')
              : '王手です。'
          : frame.defense
            ? frame.capture
              ? frame.capture + 'を取って王手を外します。'
              : guide?.label === '合駒'
                ? '合駒でしのぎました。'
                : '玉が逃げました。'
            : frame.feature === 'sidePawn'
              ? '横歩を取りました。'
              : guide?.label === '両取り'
                ? '両取りです。'
                : frame.target
                  ? frame.target + 'を狙います。'
                  : frame.capture
                    ? frame.capture + 'を取りました。'
                    : frame.explanation.split('。')[0] + '。';
  const text = n + '手目、' + frame.move + '。' + point + frame.end;
  return {
    role: 'commentator',
    speakerLabel: PERSONAS[persona].commentatorJa,
    text,
    speechText: toSpokenShogiJapanese(text),
  };
}

export function studioDialogue(
  frames: Frame[],
  scores: Score[],
  n: number,
  persona: PersonaId,
  tone: Tone,
): DialogueLine[] {
  const i = n - 1,
    frame = frames[i],
    a = scores[i],
    meta = PERSONAS[persona];
  if (!frame) return [];
  if (persona !== 'tv') {
    const prior = scores[i - 2];
    const swing =
      persona === 'hot' &&
      a &&
      prior &&
      !frame.check &&
      !frame.defense &&
      !frame.end &&
      !mating(a) &&
      !mating(prior) &&
      a.score * prior.score < 0 &&
      Math.min(Math.abs(a.score), Math.abs(prior.score)) >= 180;
    const extra = swing
      ? '二手前から評価が逆転し、' + (a.score > 0 ? '先手' : '後手') + 'に傾きました！'
      : mateNote(frame, a);
    return roleDialogue(
      frame,
      n,
      persona,
      tone,
      a,
      frames,
      extra,
      !!a?.replyUsi && prior?.replyUsi === a.replyUsi,
    );
  }
  const intro = n + '手目、' + frame.move + '。';
  const say = (host: boolean, text: string, delivery?: Voice, pauseMs = 130): DialogueLine => ({
    role: host ? 'listener' : 'commentator',
    speakerLabel: host ? meta.listenerJa : meta.commentatorJa,
    text,
    delivery,
    pauseMs,
    speechText: toSpokenShogiJapanese(text),
  });
  const host = (s: string, v?: Voice, ms?: number) => say(true, s, v, ms);
  const pro = (s: string, v?: Voice, ms?: number) => say(false, s, v, ms);
  const base = commentary(frame, n, persona, a);
  const guide = frame.guide;
  const recentTakes = frames.slice(Math.max(0, i - 4), i).filter((f) => f.capture);
  const transition =
    i >= 4 &&
    !frame.check &&
    !frame.defense &&
    !frame.capture &&
    !frame.end &&
    !mating(a) &&
    recentTakes.length >= 3 &&
    frames[i - 1]?.capture;
  if (tone === 'calm')
    return transition
      ? [
          pro(
            intro +
              '直前の四手で' +
              recentTakes.length +
              '回、駒を取り合いました。' +
              base.at(-1)!.text.replace(intro, ''),
          ),
        ]
      : base;
  const variant = deliveryVariant(frames, i, persona);
  const last = frames[i - 1];
  const recent = frames.slice(Math.max(0, i - 6), i);
  const answer = last?.threat && last.threat === frame.usi.slice(0, 2);
  if (frame.mate) {
    const lines = [
      host(
        intro +
          (scores[i - 1]?.allowsMate
            ? 'ここでしたか！'
            : last?.defense
              ? '追いかけて、ここまでです！'
              : 'ここで決まりました！'),
        'surprise',
      ),
      pro((guide?.response ?? '逃げる手も、王手を外す手もありません。') + frame.end, 'quiet', 340),
    ];
    if (frame.story && frame.usi[1] === '*')
      lines.push(
        host('今打った駒、いつ手に入れたんでしたっけ？'),
        pro(frame.story[1] + 'あの一手が、最後に生きましたね。', 'quiet', 240),
      );
    else if (last?.defense && last.priorMove)
      lines.push(
        host('最後の寄せ、もう一度見たいですね。'),
        pro(
          n -
            2 +
            '手目の' +
            last.priorMove +
            'からです。' +
            last.move +
            'に、今の' +
            frame.move +
            '。',
          'quiet',
        ),
      );
    return lines;
  }
  if (a?.allowsMate && a.reply && !frame.end && !frame.check) {
    return [
      host(
        intro +
          (frame.defense
            ? '王手をしのぎましたが、まだ続きますか？'
            : 'ここで、ちょっと盤面を止めたいですね。'),
      ),
      pro('一手で詰ませる手があります。皆さんなら、どこから王手をかけますか？', 'quiet', 240),
    ];
  }
  if (mating(a) && !frame.check && !frame.defense) {
    return base;
  }
  if (frame.check || frame.defense) {
    if (
      frame.check &&
      frame.responses === 1 &&
      !frame.end &&
      (a?.actualMateDistance === 3 || (a?.forcedThree && !a.loss))
    )
      return [
        host(intro + '王手です。どうやってしのぎますか？', 'surprise'),
        pro(
          (guide?.response ?? '受けは一つだけです。') + 'その先に、もう一手あります。',
          'quiet',
          230,
        ),
      ];
    const detail = base.at(-1)!.text;
    const again = frames[i - 2]?.check;
    if (frame.check) {
      const streak = again && frames[i - 4]?.check;
      const lead = frame.defense
        ? '王手をしのいで、今度はこちらが王手です！'
        : frame.responses === 1
          ? '王手です。受けは一つです！'
          : again
            ? streak
              ? frames[i - 6]?.check
                ? 'まだ王手が続きます！'
                : 'これで三度続けて王手です！'
              : 'また王手です！'
            : 'ここで王手です！';
      const special = /開き王手|両王手|王手飛車/.test(frame.explanation);
      const body =
        guide?.response && !special
          ? (frame.responses === 1 ? '' : '応じ方は' + frame.responses + '通り。') +
            guide.response +
            (frame.story && frame.usi[1] === '*' ? frame.story[1] : '') +
            (mating(a) ? detail.slice(frame.explanation.length) : frame.end)
          : detail
              .replace(/(^|。)王手です。/, '$1')
              .replace('どの応手にも次の一手で詰ませられます。', '次の一手で詰ませられます。')
              .replace('応じる手は一つしかありません。', guide?.response ?? '');
      return [host(intro + lead, 'surprise'), ...(body ? [pro(body)] : [])];
    }
    if (guide && !mating(a) && !frame.end && (!a || a.loss < 300)) {
      const reply =
        guide.label === '合駒'
          ? guide.text
          : frame.capture
            ? frame.explanation
            : frame.target
              ? '玉を逃がしながら、' + frame.target + 'に当てました。'
              : guide.arrows.length && guide.arrows[0][0] !== frame.usi.slice(0, 2)
                ? guide.text
                : frames[i - 3]?.check && last?.responses !== 1
                  ? '王手が続きましたが、ここも玉をかわしました。'
                  : frame.explanation;
      return [pro(intro + reply, 'quiet')];
    }
    const only = last?.responses === 1;
    return [
      pro(intro + (only ? 'この一手です。' : '') + variedExplanation(detail, variant), 'quiet'),
    ];
  }

  const prior = sharpAt(frames, scores, i - 1, tone);
  if (prior) {
    const taken = frame.usi.slice(2, 4) === prior.square && frame.capture === prior.piece;
    if (taken)
      return [
        host(intro + 'やっぱり、' + prior.piece + 'を取りましたね。'),
        pro(
          'ええ。これで持駒に' +
            prior.piece +
            'が加わりました。今度はどこに打つか、ですね。' +
            frame.end,
        ),
      ];
    const correction = frame.capture
      ? 'そちらの棋譜は閉じましょう。実戦は' + frame.capture + 'を取りました。'
      : '先生、脳内の盤は置いといて、こっちをお願いします。';
    return [
      host(intro + 'あれっ、' + prior.piece + 'を取らなかった！', 'surprise', 220),
      pro(
        '私の読みの中では' + prior.piece + 'を取りました。そっちは棋譜に書かないでください。',
        'dry',
        320,
      ),
      host(correction),
      pro((a?.reply ? '今度は' + a.reply + 'が気になります。' : frame.explanation) + frame.end),
    ];
  }

  const risk = sharpAt(frames, scores, i, tone);
  if (risk && a) {
    return [
      host(intro + a.reply + 'で' + risk.piece + 'を取られる筋がありますね。'),
      pro(
        (tone === 'spicy' ? 'すぐに取り返せないのが痛いです。' : 'すぐには取り返せません。') +
          (bestMoveRationale(frame, a)?.text ?? '代わりに' + a.bestText + 'を考えます。'),
        'dry',
        190,
      ),
    ];
  }
  if (frame.end) {
    const turn = frames
      .slice(0, i)
      .findIndex((f) => f.feature === 'sidePawn' || f.feature === 'fork' || f.tactic);
    if (turn >= 0 && i - turn >= 5)
      return [
        ...base,
        host('一局を振り返るなら、どこでしょう？'),
        pro(
          turn +
            1 +
            '手目の' +
            frames[turn].move +
            'ですね。' +
            (frames[turn].feature === 'sidePawn'
              ? '横歩を取ったあと、飛車がどこへ動いたか。そこをもう一度追ってみてください。'
              : frames[turn].tactic
                ? frames[turn].tactic[1] + '相手がどう応じたか、見てみましょう。'
                : '両取りにどう応じたか、盤面を戻して見てみましょう。'),
          'quiet',
          280,
        ),
      ];
    return base;
  }
  if (
    tone === 'spicy' &&
    a &&
    a.loss >= 300 &&
    a.best !== frame.usi &&
    !scores.slice(Math.max(0, i - 3), i).some((s) => s && s.loss >= 300)
  ) {
    const reply = replyConsequence(frame, a);
    const alternative = bestMoveRationale(frame, a);
    if (reply && alternative && !reply.recapture)
      return [
        host(intro + 'このまま進めて大丈夫ですか？'),
        pro('そこは甘く見られません。' + reply.text, 'dry'),
        host('では、どこを変えましょう？'),
        pro(alternative.text),
      ];
  }
  if (transition && !frame.important && (!a || a.loss < 300))
    return [
      host(intro + 'ここで取り合いが止まりましたね。'),
      pro(
        '直前の四手で' +
          recentTakes.length +
          '回、駒を取り合いました。' +
          (guide?.text ?? frame.explanation),
      ),
    ];
  const comparison = a && isSuboptimalComparison(a) && comparisonAt(frames, scores, i);
  if (comparison && a)
    return [
      host(intro + 'AIの第一候補は' + a.bestText + 'ですね。'),
      pro(comparison.text, 'quiet'),
    ];
  if (frame.commentaryTurn && (!a || a.loss < 300)) {
    const turn = frame.commentaryTurn;
    switch (turn.kind) {
      case 'takesAttacker':
        if (frame.capture === '飛車' && frame.move.endsWith('飛')) {
          const black = frame.move.startsWith('☗');
          return [
            host(
              intro +
                (black ? '先手' : '後手') +
                'の' +
                frame.capture +
                'が' +
                (black ? '後手' : '先手') +
                'の' +
                frame.capture +
                'を取りました。',
            ),
            pro(
              frame.target
                ? 'さらに' + frame.target + 'も狙っています。'
                : '追われた側が逆に取り返しました。',
              'dry',
            ),
          ];
        }
        return [
          pro(intro + turn.threatened + 'を逃がすかと思いました。'),
          host('盤からいなくなったのは、追っていた' + frame.capture + 'のほうですね。', 'dry', 240),
          pro(frame.explanation),
        ];
      case 'counterattack':
        return [
          host(intro + turn.threatened + 'は逃げました。これで一息つけますね。'),
          pro('どちら側の話です？　今度は相手の' + turn.target + 'に当たっています。', 'dry', 230),
        ];
      case 'reentry':
        return [
          host(intro + turn.acquiredAt + '手目に取った駒ですね。あの話、終わったと思ってました。'),
          pro(
            '取った側はまだ話の途中です。今度は' + turn.target + 'に当たっています。',
            'dry',
            230,
          ),
        ];
      case 'exchange':
        return [
          host(
            intro +
              'さっきは' +
              turn.previousCapture +
              '、今度は' +
              frame.capture +
              '。盤面の矢印、消します？',
          ),
          pro('先っぽはそのままで。三手続けて同じマスです。', 'dry', 240),
          pro(frame.explanation),
        ];
    }
  }
  if (frame.story && (!a || a.loss < 300)) {
    const [question, comment] = frame.story;
    return [host(intro + question), pro(comment + (frame.usi[1] === '*' ? frame.explanation : ''))];
  }
  if (
    frame.feature &&
    (!a || a.loss < 300) &&
    !frames.slice(0, i).some((f) => f.feature === frame.feature)
  ) {
    const laugh = 'ははっ。';
    switch (frame.feature) {
      case 'sidePawn':
        return [
          host(intro + '横歩取りです。' + (frame.target ? frame.target + 'にも当てました。' : '')),
          pro('ふふっ。歩を一枚取ったあとが問題です。飛車の帰り道はありますか？', 'laugh', 160),
        ];
      case 'mirror':
        return [
          host(intro + '中継、同じ映像が二回流れてませんか？', 'surprise'),
          pro(laugh + ' カメラは別です。先手と後手がそろって鏡写しに指しています。', 'laugh', 200),
          pro(frame.explanation),
        ];
      case 'chase':
        return [
          host(intro + '歩一枚で飛車を追うんですか？'),
          pro(laugh + ' 飛車のほうがずっと高いのに、逃げる役は飛車なんですよ。', 'laugh', 230),
          pro(frame.explanation + (a?.reply ? '例えば' + a.reply + 'を考えてみましょう。' : '')),
        ];
      case 'return':
        return [
          host(intro + '巻き戻しを押しました？　飛車がさっきの場所です。'),
          pro(
            laugh + ' 戻ったのは飛車だけです。' + last.move + 'はちゃんと残っています。',
            'laugh',
            220,
          ),
          pro(frame.explanation),
        ];
      case 'fork':
        if (a?.replyUsi?.slice(2, 4) === frame.usi.slice(2, 4))
          return [
            host(intro + '両取りです。どっちを逃がすか、二択ですね。'),
            pro('三択です。' + a.reply + 'で、両取りをかけた駒を取れます。', 'dry', 230),
            host('二択を出した駒のほうが取られるとは。'),
          ];
        return [
          host(intro + 'これ、どっちを助けましょう？', 'surprise'),
          pro(frame.explanation),
          pro(
            a?.reply
              ? 'まずは' + a.reply + 'を読んでみましょう。'
              : '王手で切り返す手も探してみましょう。',
          ),
        ];
    }
  }

  if (frame.tactic && (!a || a.loss < 300))
    return [host(intro + frame.tactic[0]), pro(frame.tactic[1])];

  if (!a || a.loss < 300) {
    if (guide?.label === '両取り')
      return [host(intro + '一枚動かして、狙いは二つですか？'), pro(guide.text)];
    if (
      frames[i - 2]?.feature === 'sidePawn' &&
      frame.usi.slice(0, 2) === frames[i - 2].usi.slice(2, 4)
    )
      return [
        host(intro + 'さっきの飛車、ここに引きましたね。'),
        pro('横歩を取った飛車を、今度はここから使います。' + frame.explanation),
      ];
    if (
      answer &&
      last.target &&
      !frame.capture &&
      !frame.promoted &&
      !recent.slice(0, -1).some((f, k) => f.threat && f.threat === recent[k + 1].usi.slice(0, 2))
    )
      return [
        host(intro + last.target + 'が動きましたね。'),
        pro(
          frame.target
            ? '逃げながら、今度は' + frame.target + 'を狙っています。'
            : frame.explanation,
        ),
      ];
    if (
      last?.capture &&
      frame.capture &&
      frame.usi.slice(2, 4) === last.usi.slice(2, 4) &&
      !frame.promoted &&
      !frame.target
    )
      return [
        pro(
          intro +
            (frames[i - 2]?.capture && frames[i - 2].usi.slice(2, 4) === frame.usi.slice(2, 4)
              ? '同じ場所で、まだ取り合います。'
              : '') +
            variedExplanation(frame.explanation, variant),
        ),
      ];
    if (last?.explanation === frame.explanation && !frame.capture && !frame.promoted)
      return [pro(intro + 'こちらも同じ形を選びました。')];
  }
  // Compare the actual response to the engine line, even when playback starts here.
  const prev = scores[i - 1];
  if (prev && prev.loss >= 300 && prev.replyUsi === frame.usi && !mating(prev)) {
    if (frame.capture && scores[i - 2]?.replyUsi === last.usi && last.capture)
      return [pro(intro + frame.explanation)];
    if (frame.capture)
      return [
        host(intro + '狙っていたのは、この' + frame.capture + 'ですか。'),
        pro(
          frame.target
            ? 'ええ。しかも、もう' + frame.target + 'に当たっています。'
            : frame.explanation,
        ),
      ];
    return [
      host(intro + '解析が読んでいた応手ですね。', 'surprise'),
      pro('ええ。' + frame.explanation + (a?.reply ? '次は' + a.reply + 'が一つの候補です。' : '')),
    ];
  }
  if (a && a.loss >= 300 && a.reply && a.best !== frame.usi) {
    const alternative = bestMoveRationale(frame, a)?.text;
    const mover = frame.move.startsWith('☗') ? '先手' : '後手';
    const responder = mover === '先手' ? '後手' : '先手';
    const prior = scores[i - 2];
    if (prior && prior.best === a.best && prior.loss >= 300) {
      // Don't turn the same engine preference into an interview every other move.
      if (scores[i - 4]?.best === a.best || frame.capture) return [pro(intro + frame.explanation)];
      if (guide?.kind === 'attack' || guide?.kind === 'guard')
        return [host(intro + 'ここは' + a.bestText + 'を見送りましたね。'), pro(guide.text)];
      const detail = guide?.label === '歩の利き' ? guide.text : frame.explanation;
      return [
        host(intro + mover + 'にはまだ' + a.bestText + 'の筋が残っていますね。'),
        pro('前回から変わったのは、' + last.move + 'が入ったことです。' + detail),
      ];
    }
    if (prev && prev.loss >= 300 && !mating(prev)) {
      if (
        guide &&
        (guide.kind === 'attack' || guide.kind === 'guard') &&
        !frame.promoted &&
        !frame.capture
      )
        return [pro(intro + guide.text)];
      if (prev.replyUsi === a.best)
        return [
          host(intro + prev.reply + 'という手もありましたね。'),
          pro(
            alternative ??
              frame.explanation + 'ただ、ここで' + a.reply + 'とされる順は気になります。',
            'quiet',
          ),
        ];
      if (scores[i - 2]?.replyUsi === a.replyUsi && a.replyUsi)
        return [pro(intro + frame.explanation)];
      return [
        host(intro + frame.explanation),
        pro(
          alternative ??
            'ここで' + a.reply + 'と来たらどうするか。少し先まで読んでみたいところです。',
        ),
      ];
    }
    const consequence = replyConsequence(frame, a)?.text;
    if (scores.slice(Math.max(0, i - 7), i).some((s) => s && s.loss >= 300))
      return [
        pro(intro + frame.explanation),
        host('ここで' + a.reply + 'と来たら？'),
        pro(alternative ?? 'それが気になります。' + a.bestText + 'も比べたいですね。', 'quiet'),
      ];
    const q = '本譜に対する' + responder + 'の応手は何が気になりますか？';
    return [
      host(intro + q),
      pro(consequence ?? '私が気になるのは、本譜に' + a.reply + 'と来る順です。', 'quiet', 210),
      host('では、' + mover + 'の代案は？'),
      pro(
        alternative ??
          a.bestText +
            (a.bestReply ? '、それに' + a.bestReply : '') +
            '。この順と比べたいですね。' +
            frame.explanation,
      ),
    ];
  }
  if (a && a.loss >= 300) {
    const alternative = bestMoveRationale(frame, a);
    if (alternative) return [base[0], pro(alternative.text, 'quiet')];
  }
  if (
    a &&
    frame.important &&
    a.best === frame.usi &&
    a.reply &&
    !recent.some((f, k) => f.important && scores[i - recent.length + k]?.best === f.usi)
  ) {
    return [
      host(intro + 'この手、解析の第一候補ですね。', 'surprise'),
      pro(frame.explanation + 'ここからは' + a.reply + 'と応じる順に注目です。'),
    ];
  }
  if (guide && (!a || a.loss < 300)) {
    if (
      !frame.capture &&
      !frame.promoted &&
      !frame.important &&
      last?.explanation.includes('飛車先') &&
      frame.explanation.includes('飛車先') &&
      last.usi[2] !== frame.usi[2]
    )
      return [
        pro(
          intro +
            '互いに飛車先を伸ばしました。' +
            last.usi[2] +
            '筋と' +
            frame.usi[2] +
            '筋、どちらから歩を交換するでしょうか。',
        ),
      ];
    if (guide.label === '開いた筋' && !frame.capture && !frame.promoted) {
      if (i === 0 && frame.explanation.includes('角道'))
        return [
          pro(
            intro +
              '角道が開き、角の利きが' +
              at(Square.newByUSI(guide.arrows[0][1])!) +
              'まで伸びました。',
          ),
        ];
      if (!frame.important) return [pro(intro + guide.text)];
    }
    if (guide.label === '玉の守り' && !frame.capture && !frame.explanation.includes('中住まい')) {
      const path = frames[i - 2];
      if (path?.move.includes('玉') && path.usi.slice(2, 4) === frame.usi.slice(0, 2)) {
        return [host(intro + path.move + 'から、玉を続けて運びますね。'), pro(guide.text)];
      }
      return [pro(intro + guide.text)];
    }
    if (guide.label === '守り' && last?.threat && guide.arrows[0][1] === last.threat)
      return [host(intro + '狙われていた' + last.target + 'はどうなりますか？'), pro(guide.text)];
    if (guide.label === '歩の利き' && frame.explanation.includes('ひとつ前'))
      return [pro(intro + guide.text)];
    if (
      frame.target &&
      !frame.promoted &&
      !frame.capture &&
      last?.target &&
      last.usi.slice(2, 4) === frame.threat
    )
      return [host(intro + '今度はどちらが狙われていますか？'), pro(guide.text)];
  }
  const body = variedExplanation(frame.explanation, variant);
  if (base.length === 1 || frame.capture || frame.promoted) {
    const flow = commentaryFlow(frames, scores, i);
    return flow ? [host(intro + flow), pro(body)] : [pro(intro + body)];
  }
  if (body === frame.explanation) return base;
  return [base[0], pro(body + base[1].text.slice(frame.explanation.length))];
}
