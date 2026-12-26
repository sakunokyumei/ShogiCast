import { formatMove, Position } from 'tsshogi';
import type { Evaluation } from './analysis';
import {
  bestMoveRationale,
  describeGame,
  type Frame,
  isSuboptimalComparison,
  judgement,
  replyConsequence,
} from './broadcast';
import type { DeepResult } from './deep-search';
import type { ShogiCastElement } from './element';
import { highlights } from './highlights';
import { briefCommentary, studioDialogue, type Tone } from './live-script';
import { type ModelHub, remoteAnalyze, remoteCommentary, remoteDeepSearch } from './model-client';
import { isHirate } from './opening';
import { toSpokenShogiJapanese } from './pronunciation';
import {
  broadcastTiming,
  countdownLabel,
  moveTimeLabel,
  quietOpening,
  speechWindow,
} from './review-timing';
import { bridgeScenes, transcript } from './transcript';
import type { DialogueLine, PersonaId, SanitizedGameTimeline } from './types';
import { startWorker } from './worker-loader';

export function createReview(
  player: ShogiCastElement,
  exit: (index?: number) => void,
  hub?: ModelHub,
) {
  const el = <T extends HTMLElement = HTMLElement>(id: string) =>
    document.getElementById('review-' + id) as T;
  const studio = window.storyStudio;
  const strict = el<HTMLInputElement>('verified');
  let memory: ReturnType<typeof studio.remember> | undefined;
  const panel = document.getElementById('review')!;
  const seek = el<HTMLInputElement>('seek'),
    voice = el<HTMLInputElement>('voice');
  const flip = el<HTMLInputElement>('flip'),
    style = el<HTMLSelectElement>('style');
  let selectedRole = false;
  const tone = el<HTMLSelectElement>('tone'),
    listen = el<HTMLButtonElement>('listen');
  const digest = el<HTMLButtonElement>('digest');
  let programme: number[] | undefined;
  const scene = el<HTMLButtonElement>('scene');
  const pacing = el<HTMLSelectElement>('pacing');
  const diagram = el('diagram');
  const guideButton = el<HTMLButtonElement>('guide');
  const beforeButton = el<HTMLButtonElement>('before');
  const evidence = el('evidence');
  let drawGuide = true;
  let beforeMove = false;
  const skip = el('skip');
  const cap = el<HTMLSelectElement>('cap');
  skip.onclick = () => show(n + 1, playing);
  const replayClock = el('clock');
  const speed = el<HTMLSelectElement>('speed'),
    play = el<HTMLButtonElement>('play');
  const list = el('list'),
    chart = el<HTMLCanvasElement>('chart');
  const audio = player.audioEngine;
  let game: SanitizedGameTimeline | undefined;
  let frames: Frame[] = [],
    scores: (Evaluation | undefined)[] = [];
  let worker: Worker | undefined;
  let n = 0,
    playing = false,
    singlePlayback = false,
    epoch = 0,
    timer = 0,
    previous = 0;
  let clockUpdate = 0;
  let captionTimer = 0;
  const cancelFollow = () => clearTimeout(captionTimer);
  const captionBox = el('caption');
  for (const event of ['wheel', 'touchstart', 'pointerdown', 'keydown'])
    captionBox.addEventListener(event, cancelFollow, { passive: true });
  function followCaptions(ms: number) {
    cancelFollow();
    if (
      ms < 1800 ||
      captionBox.scrollHeight <= captionBox.clientHeight ||
      matchMedia('(prefers-reduced-motion:reduce)').matches
    )
      return;
    const id = epoch;
    const pages =
      1 +
      Math.ceil(
        (captionBox.scrollHeight - captionBox.clientHeight) /
          Math.max(1, captionBox.clientHeight - 24),
      );
    const step = () => {
      if (epoch !== id || !playing) return;
      captionBox.scrollTop += Math.max(1, captionBox.clientHeight - 24);
      if (captionBox.scrollTop + captionBox.clientHeight < captionBox.scrollHeight - 1)
        captionTimer = window.setTimeout(step, ms / pages);
    };
    captionTimer = window.setTimeout(step, ms / pages);
  }
  let recordedDeadline: number | undefined;
  let pausedRemaining: number | undefined;
  let hasRecordedTimes = false;
  let variation = 0;
  let previewLine: string[] = [];
  let actualVariation = false;
  let deepWorker: Worker | undefined;
  let analyseAbort: AbortController | undefined;
  let deepAbort: AbortController | undefined;
  let commentaryAbort: AbortController | undefined;
  let prefetchAbort: AbortController | undefined;
  const engineKey = () =>
    hub?.activeEngine ? JSON.stringify([hub.endpoint, hub.activeEngine]) : '';
  let activeEngineId = engineKey();
  let needsAnalysis = false;
  const displayed = new Map<number, { source: string; lines: DialogueLine[] }>();
  const commentaryCache = new Map<string, DialogueLine[]>();
  const isDeepRunning = () => Boolean(deepWorker || deepAbort);
  const engineLabel = (id: string) => hub?.models.find((m) => m.id === id)?.name ?? id;
  let batch = false;
  const budget = el<HTMLSelectElement>('budget');
  const single = el<HTMLButtonElement>('deep'),
    all = el<HTMLButtonElement>('deep-all');
  const cancel = el<HTMLButtonElement>('deep-stop');
  const info = el('deep-info');
  function estimate() {
    const seconds = (frames.length * Number(budget.value)) / 1000;
    all.textContent =
      '全手を深読み（目安 ' +
      (seconds >= 60 ? Math.ceil(seconds / 60) + '分' : seconds + '秒') +
      '）';
  }
  budget.onchange = estimate;
  const deepAt = (i: number) => {
    const result = scores[i];
    return result && 'depth' in result ? (result as DeepResult) : undefined;
  };

  function endDeep(message = '') {
    deepWorker?.terminate();
    deepWorker = undefined;
    deepAbort?.abort();
    deepAbort = undefined;
    batch = false;
    cancel.hidden = true;
    budget.disabled = all.disabled = false;
    single.disabled = n === 0;
    info.textContent = message;
  }

  function applyDeepResult(index: number, result: DeepResult) {
    if ((deepAt(index)?.depth ?? 0) > result.depth) return;
    scores[index] = result;
    renderRow(index);
    if (n === index + 1 && !playing) caption();
    analysisText();
  }

  function runDeep(every: boolean) {
    if (!game || isDeepRunning() || (!every && !n)) return;
    show(n);
    const perMove = Number(budget.value);
    const total = frames.length;
    const remoteModel = hub?.activeEngine;
    if (remoteModel) {
      const endpoint = hub!.endpoint;
      const ctrl = (deepAbort = new AbortController());
      const label = engineLabel(remoteModel);
      batch = every;
      cancel.hidden = false;
      budget.disabled = single.disabled = all.disabled = true;
      void (async () => {
        let failed = 0;
        const startIdx = every ? 0 : n - 1;
        const endIdx = every ? total : startIdx + 1;
        for (let index = startIdx; index < endIdx; index++) {
          if (deepAbort !== ctrl || ctrl.signal.aborted) return;
          const entry = game!.positions[index];
          info.textContent =
            (every ? '全手を深読み中　' + (index + 1) + ' / ' + total + '手' : '深読み中…') +
            '（' +
            label +
            '）';
          let received = false;
          try {
            const finalRes = await remoteDeepSearch(
              endpoint,
              remoteModel,
              entry.sfen,
              entry.nextActualMovesUsi[0],
              perMove,
              (result) => {
                if (deepAbort !== ctrl || ctrl.signal.aborted) return;
                received = true;
                applyDeepResult(index, result);
              },
              ctrl.signal,
            );
            if (!received && finalRes && deepAbort === ctrl && !ctrl.signal.aborted) {
              received = true;
              applyDeepResult(index, finalRes);
            }
          } catch {
            if (deepAbort !== ctrl || ctrl.signal.aborted) return;
          }
          if (received && n === index + 1 && !playing && !variation) loadRemoteCaption(n);
          if (!received) failed++;
        }
        if (deepAbort === ctrl && !ctrl.signal.aborted) {
          endDeep(failed ? '深読み終了　未完了 ' + failed + '手' : '深読み完了（' + label + '）');
        }
      })();
      return;
    }
    try {
      const task = (deepWorker = startWorker());
      batch = every;
      cancel.hidden = false;
      budget.disabled = single.disabled = all.disabled = true;
      let failed = 0;
      const send = (index: number) => {
        const entry = game!.positions[index];
        info.textContent = every
          ? '全手を深読み中　' + (index + 1) + ' / ' + total + '手'
          : '深読み中…';
        task.postMessage({
          index,
          sfen: entry.sfen,
          usi: entry.nextActualMovesUsi[0],
          budget: perMove,
        });
      };
      let received = false;
      task.onerror = () => {
        if (deepWorker === task) endDeep('深読みを続行できませんでした。');
      };
      task.onmessage = ({ data }: MessageEvent<{ index: number; result?: DeepResult }>) => {
        if (deepWorker !== task) return;
        const { index, result } = data;
        if (result) {
          received = true;
          applyDeepResult(index, result);
          return;
        }
        if (received && n === index + 1 && !playing && !variation) loadRemoteCaption(n);
        if (!received || data.result === null) failed++;
        received = false;
        if (every && index + 1 < total) send(index + 1);
        else endDeep(failed ? '深読み終了　未完了 ' + failed + '手' : '深読み完了');
      };
      send(every ? 0 : n - 1);
    } catch {
      endDeep('深読みを開始できませんでした。');
    }
  }
  single.onclick = () => runDeep(false);
  all.onclick = () => runDeep(true);
  cancel.onclick = () => endDeep('停止しました。完了した深さの結果を表示します。');

  function stop(continuing = false) {
    if (!continuing) audio.clearNext();
    commentaryAbort?.abort();
    commentaryAbort = undefined;
    prefetchAbort?.abort();
    prefetchAbort = undefined;
    programme = undefined;
    digest.textContent = '▶ 見どころ再生';
    playing = false;
    singlePlayback = false;
    epoch++;
    clearTimeout(timer);
    clearInterval(clockUpdate);
    cancelFollow();
    recordedDeadline = pausedRemaining = undefined;
    skip.hidden = replayClock.hidden = true;
    audio.stopSpeech();
    if (drawGuide && !beforeMove && frames[n - 1]?.guide?.blocks?.length)
      player.showGuide(frames[n - 1]?.guide);
    listen.textContent = 'この手だけ聴く';
    play.textContent = n === frames.length ? '↺ 最初から' : '▶ 再生';
    el('caption')
      .querySelectorAll('p')
      .forEach((p) => p.removeAttribute('data-speaking'));
  }

  function suspend() {
    stop();
    endDeep();
    if (worker || analyseAbort) needsAnalysis = true;
    worker?.terminate();
    worker = undefined;
    analyseAbort?.abort();
    analyseAbort = undefined;
  }

  function reset() {
    const wasOpen = !panel.hidden;
    suspend();
    needsAnalysis = false;
    commentaryCache.clear();
    displayed.clear();
    setCaptionStatus();
    panel.hidden = true;
    document.body.classList.remove('reviewing');
    if (wasOpen) player.cardData = player.cardData;
    game = undefined;
    frames = [];
    memory = undefined;
    scores = [];
    list.replaceChildren();
    el('open').hidden = true;
  }

  const zoom = el<HTMLInputElement>('zoom');
  const point = el('point');
  function describePoint(ply: number) {
    const score = scores[ply - 1]?.score;
    return !ply
      ? '開始局面'
      : ply + '手目　' + (score === undefined ? '未解析' : (score > 0 ? '+' : '') + score + '点');
  }
  zoom.onchange = drawChart;
  chart.onkeydown = (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    show(n + (e.key === 'ArrowLeft' ? -1 : 1));
  };
  chart.onpointermove = (e) => {
    point.textContent = describePoint(Math.ceil((e.offsetX / chart.clientWidth) * frames.length));
  };
  chart.onpointerleave = () => {
    point.textContent = describePoint(n);
  };
  function drawChart() {
    const ctx = chart.getContext('2d')!;
    const w = chart.width,
      h = chart.height - 32,
      x = (ply: number) => (ply * w) / frames.length;
    ctx.clearRect(0, 0, w, chart.height);
    ctx.fillStyle = '#80808080';
    ctx.fillRect(0, h / 2, w, 2);
    for (let i = 0; i < frames.length; i++) {
      const a = scores[i];
      if (!a) {
        ctx.fillStyle = '#8a939a35';
        ctx.fillRect(x(i), 0, x(1), h);
        continue;
      }
      const size =
        Math.sign(a.score) *
        Math.max(4, Math.tanh(Math.abs(a.score) / (zoom.checked ? 100 : 1100)) * (h / 2 - 4));
      ctx.fillStyle = size > 0 ? '#269778' : '#ce8043';
      ctx.fillRect(x(i), h / 2, Math.max(1, x(1) - 1), -size);
    }
    ctx.fillStyle = getComputedStyle(panel).color;
    ctx.fillRect(Math.min(w - 3, x(n)), 0, 3, h);
    ctx.font = '26px sans-serif';
    const ticks = Math.min(5, frames.length);
    for (let j = 0; j <= ticks; j++) {
      const ply = Math.round((frames.length * j) / ticks);
      ctx.textAlign = j === 0 ? 'left' : j === ticks ? 'right' : 'center';
      ctx.fillText(String(ply), x(ply), chart.height - 3);
    }
    point.textContent = describePoint(n);
    chart.setAttribute(
      'aria-label',
      '形勢推移。上が先手優勢、灰色は未解析。左右キーで移動。' + point.textContent,
    );
  }

  function analysisText() {
    const a = scores[n - 1];
    const deep = deepAt(n - 1);
    single.disabled = isDeepRunning() || !n;
    el('depth').textContent = deep
      ? '深さ ' +
        deep.depth +
        '手まで完了　' +
        deep.nodes.toLocaleString('ja-JP') +
        '局面　' +
        (deep.elapsed / 1000).toFixed(2) +
        '秒' +
        (hub?.activeEngine ? '　(' + engineLabel(hub.activeEngine) + ')' : '')
      : '';
    el('score').textContent = !a
      ? '形勢推移'
      : (a.actualMateDistance
          ? (a.score > 0 ? '先手' : '後手') + '優勢'
          : a.mate || a.allowsMate || (a.forcedThree && !a.loss)
            ? (a.score > 0 ? '先手' : '後手') + 'に詰み筋'
            : '先手視点 ' + (a.score > 0 ? '+' : '') + a.score) +
        '　' +
        judgement(a);
    el('best').textContent = deep
      ? '第一候補　' +
        deep.candidateText +
        (deep.best === deep.actualLine[0]
          ? '\n本譜と第一候補が一致'
          : '\n本譜から　' +
            deep.actualText +
            (deep.actualMateDistance || deep.bestMateDistance
              ? ''
              : '\n評価差　' + deep.loss + '点'))
      : !a
        ? ''
        : '着手前のAI第一候補　' +
          a.bestText +
          (a.bestReply ? ' → ' + a.bestReply : '') +
          (a.reply && a.best !== game?.positions[n].lastMoveUsi
            ? '　／　本譜への応手候補 ' + a.reply
            : '');
    drawChart();
    el('compare').hidden = !a;
    el('actual').hidden = !deep || deep.best === deep.actualLine[0];
  }

  function showDiagram() {
    const guide = frames[n - 1]?.guide;
    diagram.hidden = !guide || !!variation;
    if (diagram.hidden || !guide) return;
    beforeButton.setAttribute('aria-pressed', String(beforeMove));
    beforeButton.textContent = beforeMove ? '着手後に戻る' : '着手前を見る';
    guideButton.setAttribute('aria-pressed', String(drawGuide));
    guideButton.disabled = beforeMove;
    el('focus').textContent = beforeMove ? n + '手目の直前' : guide.label;
    evidence.hidden = !drawGuide && !beforeMove;
    evidence.textContent = beforeMove
      ? 'この局面から ' + frames[n - 1].move + ' と指しました。'
      : (captionBox.textContent?.includes(guide.text) ? '' : guide.text) +
        (guide.escapes?.length ? ' 青枠は玉の移動先。' : '') +
        (guide.blocks?.length ? ' 緑枠には合駒ができます。' : '');
  }
  guideButton.onclick = () => {
    drawGuide = !drawGuide;
    player.showGuide(drawGuide ? frames[n - 1]?.guide : undefined);
    showDiagram();
  };
  beforeButton.onclick = () => {
    if (!game || !n || variation) return;
    if (beforeMove) {
      show(n);
      return;
    }
    stop();
    beforeMove = true;
    el('continue').hidden = !isHirate(game.initialSfen);
    const before = game.positions[n - 1];
    player.showReviewPosition(before.sfen, before.lastMoveUsi, flip.checked);
    showDiagram();
  };
  function dialogue(ply: number) {
    if (pacing.value === 'brief' && frames[ply - 1])
      return [
        briefCommentary(frames[ply - 1], ply, style.value as PersonaId, scores[ply - 1], frames),
      ];
    const lines = studioDialogue(frames, scores, ply, style.value as PersonaId, tone.value as Tone);
    const link = memory?.links[ply - 1];
    // Keep the full piece history in the studio. Speak only relevant, unambiguous re-entries.
    const frame = frames[ply - 1];
    if (
      style.value === 'tv' &&
      link?.includes('手目に取った') &&
      frame.usi[0] !== 'P' &&
      frame.usi[1] === '*' &&
      !frame.story &&
      !frame.commentaryTurn &&
      !frame.end &&
      !frame.check &&
      !frame.defense &&
      lines.length < 3 &&
      tone.value !== 'calm'
    ) {
      const text = studio.callback(link, style.value as PersonaId);
      lines.push({
        role: 'listener',
        speakerLabel: lines.find((l) => l.role === 'listener')?.speakerLabel ?? '聞き手',
        text,
        speechText: toSpokenShogiJapanese(text),
      });
    }
    return lines;
  }

  function commentaryModelAt(ply: number) {
    const modelId = hub?.activeCommentary;
    if (!modelId || ply <= 0 || pacing.value === 'brief') return;
    // Preserve the scripted exchange at its chosen position, including the answer.
    if (frames[ply - 1]?.commentaryTurn && dialogue(ply).some((line) => line.delivery === 'dry'))
      return;
    return modelId;
  }

  function commentaryKey(ply: number, modelId: string) {
    const a = scores[ply - 1];
    return JSON.stringify([
      modelId,
      strict.checked,
      ply,
      style.value,
      tone.value,
      a?.score ?? null,
      a?.loss ?? null,
      a?.best,
      a?.depth,
      a?.bestLine,
      a?.actualLine,
      a?.replyUsi,
      a?.actualMateDistance,
      a?.bestMateDistance,
    ]);
  }

  function renderLines(lines: DialogueLine[]) {
    const model = commentaryModelAt(n);
    if (model && lines === commentaryCache.get(commentaryKey(n, model)))
      displayed.set(n, { source: engineLabel(model), lines });
    else displayed.delete(n);
    if (programme) lines = bridgeScenes(frames, programme, n, lines);
    const box = el('caption');
    box.replaceChildren();
    box.scrollTop = 0;
    if (!n) box.textContent = '開始局面です。再生すると初手から解説します。';
    for (const line of lines) {
      const p = document.createElement('p'),
        tag = document.createElement('strong');
      tag.textContent = line.speakerLabel;
      p.dataset.role = line.role;
      p.append(tag, line.text);
      box.append(p);
    }
    showDiagram();
    return lines;
  }

  function cachedOrBuiltinDialogue(ply: number) {
    const modelId = commentaryModelAt(ply);
    if (modelId) {
      const hit = commentaryCache.get(commentaryKey(ply, modelId));
      if (hit) return hit;
    }
    return dialogue(ply);
  }

  function fetchCommentary(ply: number, signal?: AbortSignal): Promise<DialogueLine[] | null> {
    const modelId = commentaryModelAt(ply);
    const f = frames[ply - 1];
    const entry = game?.positions[ply - 1];
    if (!modelId || !f || !entry || !game) return Promise.resolve(null);
    const key = commentaryKey(ply, modelId);
    const cached = commentaryCache.get(key);
    if (cached) return Promise.resolve(cached);
    const a = scores[ply - 1];
    const recentMoves = frames.slice(Math.max(0, ply - 5), ply - 1).map((x) => x.move);
    const fact = a && a.loss >= 300 ? replyConsequence(f, a)?.text : undefined;
    const rationale =
      a && (a.loss >= 300 || isSuboptimalComparison(a)) ? bestMoveRationale(f, a)?.text : undefined;
    const point =
      !strict.checked && f.insight && !judgement(a)
        ? '内蔵解説の見立て　' + f.insight.detail
        : f.story?.[1];
    const positionFacts = [f.explanation, point, fact, rationale, f.end].filter(
      (text): text is string => !!text,
    );
    const verifiedOnly = strict.checked;
    return remoteCommentary(
      hub!.endpoint,
      modelId,
      {
        verifiedOnly,
        sfen: entry.sfen,
        sfenAfter: game.positions[ply]?.sfen ?? f.sfenAfter,
        ply,
        move: f.move,
        usi: f.usi,
        persona: style.value as PersonaId,
        tone: tone.value as Tone,
        ...(f.theme ? { theme: f.theme } : {}),
        recentMoves,
        positionFacts,
        ...(a
          ? {
              evaluation: {
                score: a.score,
                loss: a.loss,
                bestText: a.bestText,
                reply: a.reply,
                mate: a.mate,
                missedMate: a.missedMate,
                allowsMate: a.allowsMate,
              },
            }
          : {}),
      },
      signal,
    )
      .then((lines) => {
        if (verifiedOnly && lines.some((l) => !studio?.verified(entry.sfen, f.usi, l))) return null;
        if (signal?.aborted) return null;
        commentaryCache.set(key, lines);
        return lines;
      })
      .catch(() => null);
  }

  function setCaptionStatus(text = '') {
    const status = el('caption-status');
    status.textContent = text;
    status.hidden = !text;
  }

  function loadRemoteCaption(ply: number) {
    const modelId = commentaryModelAt(ply);
    if (!modelId) {
      setCaptionStatus();
      return;
    }
    if (commentaryCache.has(commentaryKey(ply, modelId))) {
      setCaptionStatus('✦ 解説モデル: ' + engineLabel(modelId));
      return;
    }
    commentaryAbort?.abort();
    const ctrl = (commentaryAbort = new AbortController());
    const label = engineLabel(modelId);
    setCaptionStatus('⏳ ' + label + ' が解説を作成中…');
    void fetchCommentary(ply, ctrl.signal).then((lines) => {
      if (commentaryAbort !== ctrl || n !== ply || playing || variation || panel.hidden) return;
      if (lines) {
        renderLines(lines);
        setCaptionStatus('✦ 解説モデル: ' + label);
      } else if (!ctrl.signal.aborted) {
        setCaptionStatus('内蔵解説を表示中（' + label + ' から取得できませんでした）');
      }
    });
  }

  function caption() {
    const modelId = commentaryModelAt(n);
    if (modelId && commentaryCache.has(commentaryKey(n, modelId))) {
      setCaptionStatus('✦ 解説モデル: ' + engineLabel(modelId));
    } else {
      setCaptionStatus();
    }
    return renderLines(cachedOrBuiltinDialogue(n));
  }

  function important(i: number) {
    return !!frames[i]?.important || !!judgement(scores[i]);
  }

  function renderRow(i: number) {
    const f = frames[i],
      a = scores[i];
    list.children[i].textContent =
      (important(i) ? '★ ' : '') +
      (i + 1) +
      '　' +
      f.move +
      '　' +
      (judgement(a) || (f.check ? '王手' : '')) +
      ' ' +
      ((!judgement(a) && f.insight?.short) || f.explanation) +
      f.end;
  }

  function runBuiltinAnalyseAll() {
    const fail = () => {
      worker?.terminate();
      worker = undefined;
      el('progress').textContent = 'AI解析を利用できません';
    };
    try {
      const task = (worker = startWorker());
      const send = (index: number) => {
        const entry = game!.positions[index];
        task.postMessage({ index, sfen: entry.sfen, usi: entry.nextActualMovesUsi[0] });
      };
      let failed = 0;
      task.onerror = () => {
        if (task === worker) fail();
      };
      task.onmessage = ({ data }: { data: { index: number; result: Evaluation | null } }) => {
        if (worker !== task) return;
        const { index, result } = data;
        if (result) {
          if (!deepAt(index)) scores[index] = result;
        } else failed++;
        renderRow(index);
        const done = index + 1;
        el('progress').textContent =
          'AI解析 ' + done + ' / ' + frames.length + (failed ? '（失敗 ' + failed + '）' : '');
        if (done === n && !playing && !variation) caption();
        if (!panel.hidden && (done === n || done % 4 === 0 || done === frames.length))
          analysisText();
        if (done < frames.length) send(done);
        else {
          task.terminate();
          worker = undefined;
        }
      };
      send(0);
    } catch {
      fail();
    }
  }

  function analyseAll() {
    needsAnalysis = false;
    el('progress').textContent = 'AI解析中…';
    worker?.terminate();
    worker = undefined;
    analyseAbort?.abort();
    analyseAbort = undefined;
    const remoteModel = hub?.activeEngine;
    if (!remoteModel) {
      runBuiltinAnalyseAll();
      return;
    }
    const endpoint = hub!.endpoint;
    const ctrl = (analyseAbort = new AbortController());
    const label = engineLabel(remoteModel);
    void (async () => {
      let failed = 0;
      for (let index = 0; index < frames.length; index++) {
        if (analyseAbort !== ctrl || ctrl.signal.aborted || !game) return;
        const entry = game.positions[index];
        try {
          const result = await remoteAnalyze(
            endpoint,
            remoteModel,
            entry.sfen,
            entry.nextActualMovesUsi[0],
            ctrl.signal,
          );
          if (analyseAbort !== ctrl || ctrl.signal.aborted) return;
          if (!deepAt(index)) scores[index] = result;
        } catch {
          if (analyseAbort !== ctrl || ctrl.signal.aborted) return;
          if (index === 0) {
            el('progress').textContent = 'ローカルモデル接続失敗、内蔵AIで解析中…';
            runBuiltinAnalyseAll();
            return;
          }
          failed++;
        }
        renderRow(index);
        const done = index + 1;
        el('progress').textContent =
          'AI解析 (' +
          label +
          ') ' +
          done +
          ' / ' +
          frames.length +
          (failed ? '（失敗 ' + failed + '）' : '');
        if (done === n && !playing && !variation) {
          caption();
          loadRemoteCaption(n);
        }
        if (!panel.hidden && (done === n || done % 4 === 0 || done === frames.length))
          analysisText();
      }
      if (analyseAbort === ctrl) analyseAbort = undefined;
    })();
  }

  function openingQuiet(ply: number) {
    return quietOpening(
      frames[ply - 1],
      ply,
      isHirate(game!.initialSfen),
      scores[ply - 1],
      game!.positions[ply + 1]?.lastMoveElapsedMs,
    );
  }

  function markSpeaking(index: number) {
    const guide = frames[n - 1]?.guide;
    if (
      style.value === 'class' &&
      drawGuide &&
      !beforeMove &&
      guide?.blocks?.length &&
      captionBox.querySelectorAll('p').length > 1
    )
      player.showGuide(index === 0 ? { ...guide, blocks: [] } : guide);
    const box = el('caption');
    box.querySelectorAll('p').forEach((p, i) => {
      p.dataset.speaking = String(i === index);
      if (i === index && box.scrollHeight > box.clientHeight)
        box.scrollTop += p.getBoundingClientRect().top - box.getBoundingClientRect().top - 8;
    });
  }

  // Estimate the call and commentary separately, then learn from completed utterances only.
  const calibration = new Map<string, number>();
  function estimateSpeech(lines: DialogueLine[]) {
    const [move, ...body] = lines
      .map((l) => l.speechText ?? l.text)
      .join('。')
      .split('。');
    const cost = (text: string) =>
      text.length * 105 + (text.match(/[、。？！]/g)?.length ?? 0) * 180;
    const moveMs = cost(move) + (move.match(/\d+手目/)?.[0].length ?? 0) * 120;
    const pauses = lines.reduce(
      (ms, l, i) => ms + ((audio.arrange?.(l, lines[i - 1]) ?? l).pauseMs ?? 0),
      0,
    );
    return moveMs + cost(body.join('。')) + pauses;
  }
  const profile = () => style.value + audio.tier;
  function readingTime(lines: DialogueLine[]) {
    return Math.max(
      pacing.value === 'brief' ? 2000 : important(n - 1) ? 6400 : 3200,
      estimateSpeech(lines) * (calibration.get(profile()) ?? 1),
    );
  }
  function learn(lines: DialogueLine[], started: number) {
    const ratio = (performance.now() - started) / Math.max(1, estimateSpeech(lines));
    if (ratio > 0.45 && ratio < 4)
      calibration.set(profile(), 0.6 * (calibration.get(profile()) ?? 1) + 0.4 * ratio);
  }
  function failed(id: number) {
    if (id !== epoch) return;
    stop();
    setCaptionStatus('読み上げに失敗しました。字幕を確認し、「この手だけ聴く」で再試行できます。');
  }
  function speechTimeout(lines: DialogueLine[]) {
    return (
      Math.max(32000, estimateSpeech(lines) * 5) + (audio.localStudio ? 25000 * lines.length : 0)
    );
  }

  function currentRemaining() {
    return recordedDeadline === undefined
      ? pausedRemaining
      : Math.max(0, recordedDeadline - performance.now());
  }

  function showClock(left: number, paused = false) {
    skip.hidden = replayClock.hidden = false;
    replayClock.textContent =
      (paused ? '一時停止 · 残り ' : '次の着手まで ') + countdownLabel(left);
  }

  function playBroadcast(
    next: number,
    quiet: boolean,
    lines: DialogueLine[],
    shownAt: number,
    remaining?: number,
  ) {
    const id = epoch;
    const frame = frames[n - 1];
    const nextExists = next <= frames.length;
    const timing = broadcastTiming(
      game!.positions[next]?.lastMoveElapsedMs,
      quiet,
      readingTime(lines),
      Number(speed.value),
    );
    const delay = timing.recorded
      ? Math.min(remaining ?? timing.delay, Number(cap.value) || Infinity)
      : timing.delay;
    if (hub?.activeCommentary && nextExists && delay > 1000 && !openingQuiet(next)) {
      prefetchAbort = new AbortController();
      void fetchCommentary(next, prefetchAbort.signal);
    }
    if (voice.checked && n) audio.playKomaSnap(!quiet && important(n - 1));
    const advance = () => {
      if (id !== epoch) return;
      if (nextExists) show(next, true);
      else stop();
    };
    const voiceAvailable = voice.checked && audio.hasVoice('ja');
    // A fixed deadline must not turn the first half of a question into the whole commentary.

    const windowMode = timing.recorded ? speechWindow(delay, readingTime(lines)) : 'full';
    const short =
      !!frame &&
      !quiet &&
      voiceAvailable &&
      (windowMode !== 'full' ||
        (n === 1 && !timing.recorded && !frame.check && !frame.important && !displayed.has(n)));
    const call = short
      ? briefCommentary(frame, n, style.value as PersonaId, scores[n - 1], frames)
      : undefined;
    const voiceLines = call
      ? [
          windowMode === 'move'
            ? {
                ...call,
                text: n + '手目、' + frame.move + '。',
                speechText: toSpokenShogiJapanese(n + '手目、' + frame.move + '。'),
              }
            : call,
        ]
      : lines;
    if (call && n > 1 && audio.omitPly?.())
      voiceLines[0].speechText = voiceLines[0].speechText?.replace(/^\d+手目、/, '');
    const spoken = !quiet && voiceAvailable && remaining !== 0;
    if (short && spoken) {
      renderLines(voiceLines);
      setCaptionStatus(windowMode === 'move' ? '短縮中 · 指し手のみ' : '短縮中 · 要点実況');
    } else if (quiet && voiceAvailable && n) setCaptionStatus('序盤のため駒音のみ');
    let arrived = false;
    let done = false;

    const started = performance.now();

    if (timing.recorded) {
      const deadline = (recordedDeadline = shownAt + delay);
      const update = () => showClock(deadline - performance.now());
      const waitForMove = () => {
        const left = deadline - performance.now();
        // Long records can exceed the native setTimeout range.
        if (left > 0) timer = window.setTimeout(waitForMove, Math.min(left, 2147483647));
        else if (spoken && !done && (audio.speakingNow || windowMode === 'move')) {
          // The clock closes the window for new lines. Let the current line
          // finish, including a short move call still being synthesized.
          arrived = true;
          clearInterval(clockUpdate);
          replayClock.textContent = '読み上げ後に着手';
          timer = window.setTimeout(() => failed(id), speechTimeout(voiceLines));
        } else advance();
      };
      update();
      clockUpdate = window.setInterval(update, 250);
      timer = window.setTimeout(waitForMove, Math.min(deadline - performance.now(), 2147483647));
    } else {
      timer = window.setTimeout(() => {
        arrived = true;
        if (!spoken || done) advance();
        else timer = window.setTimeout(() => failed(id), speechTimeout(voiceLines));
      }, delay);
    }
    if (!spoken) {
      followCaptions(delay);
      if (!quiet && voice.checked && !voiceAvailable)
        el('theme').textContent += '　端末の日本語音声がないため字幕で表示します。';
      return;
    }
    const finished = () => {
      if (id !== epoch) return;
      done = true;
      markSpeaking(-1);
      if (!timing.recorded || !arrived || voiceLines.length === 1) learn(voiceLines, started);
      if (arrived) advance();
    };
    void audio
      .speakDialogue(
        voiceLines,
        'ja',
        (index) => {
          if (id !== epoch) return;
          markSpeaking(index);
          if (index < 0) return;

          if (
            audio.localStudio &&
            index === voiceLines.length - 1 &&
            nextExists &&
            !openingQuiet(next)
          )
            audio.prepareNext(cachedOrBuiltinDialogue(next)[0]);
        },
        (i) =>
          (i === 0 && windowMode === 'move') ||
          recordedDeadline === undefined ||
          performance.now() < recordedDeadline,
      )
      .then(finished, () => failed(id));
  }

  function show(ply: number, autoplay = false, once = false, reel?: number[], remaining?: number) {
    if (!game || panel.hidden) return;
    if (!batch && (ply !== n || autoplay)) endDeep();
    variation = 0;
    previewLine = [];
    el('compare').textContent = 'AIの手順を盤上で見る';
    el('actual').textContent = '本譜からの読み筋';
    stop(autoplay && playing && !once && (ply === n + 1 || !!reel));
    programme = reel;
    const next = reel?.find((p) => p > ply) ?? ply + 1;
    if (reel) digest.textContent = '■ 見どころを停止';
    n = Math.min(frames.length, Math.max(0, ply));
    seek.value = String(n);
    listen.disabled = !n;
    scene.hidden = tone.value === 'calm' || pacing.value === 'brief';
    const entry = game.positions[n];
    const moveTime = el('move-time');
    moveTime.textContent = moveTimeLabel(entry.lastMoveElapsedMs);
    moveTime.hidden = !moveTime.textContent;
    beforeMove = false;
    el('continue').hidden = !isHirate(game.initialSfen) || !!frames[n - 1]?.mate;
    player.showReviewPosition(
      entry.sfen,
      entry.lastMoveUsi,
      flip.checked,
      drawGuide ? frames[n - 1]?.guide : undefined,
    );
    const shownAt = performance.now();
    el('title').textContent =
      (reel ? '見どころ ' + (reel.indexOf(n) + 1) + ' / ' + reel.length + '　' : '一局解説　') +
      n +
      ' / ' +
      frames.length +
      '手';
    el('theme').textContent = frames[n - 1]?.plans?.join('\n') ?? frames[n - 1]?.theme ?? '';
    el<HTMLButtonElement>('prev').disabled = n === 0;
    el<HTMLButtonElement>('next').disabled = n === frames.length;
    list.children[previous - 1]?.removeAttribute('aria-current');
    previous = n;
    const row = list.children[n - 1] as HTMLElement | undefined;
    row?.setAttribute('aria-current', 'true');
    list.scrollTop = row
      ? row.offsetTop - list.offsetTop - list.clientHeight / 2 + row.offsetHeight / 2
      : 0;
    const broadcast = autoplay && !once && !reel && pacing.value === 'broadcast';
    const quiet = broadcast && (!n || openingQuiet(n));
    el('speed-label').textContent =
      pacing.value !== 'broadcast' ? '再生間隔' : '記録のない手の速さ';
    tone.disabled = pacing.value === 'brief';
    el('pacing-hint').textContent =
      pacing.value === 'brief'
        ? '解説役ごとに要点を一言で伝えます。口調は固定で、台本も要点だけを保存します。'
        : pacing.value === 'complete'
          ? 'すべての手を、解説が終わるまで表示します。'
          : hasRecordedTimes
            ? Number(cap.value)
              ? '記録時間は最大' + Number(cap.value) / 1000 + '秒で進みます。'
              : '記録された消費時間で進みます。時間のない手は局面に応じて進みます。'
            : '消費時間の記録がないため、局面に応じた間で進みます。';
    if (pacing.value === 'broadcast')
      el('pacing-hint').textContent +=
        ' 静かな序盤は駒音のみ。音声では早指しの指し手も読み、台詞の終わりを待ちます。';
    let lines: DialogueLine[] = [];
    if (quiet) {
      setCaptionStatus();
      el('caption').textContent = n
        ? briefCommentary(frames[n - 1], n, style.value as PersonaId, scores[n - 1], frames).text
        : '開始局面です。';
      showDiagram();
    } else {
      lines = caption();
    }
    analysisText();
    if (!autoplay) {
      play.textContent = n === frames.length && n > 1 ? '↺ 最初から' : '▶ 再生';
      loadRemoteCaption(n);
      return;
    }
    playing = true;
    singlePlayback = once;
    play.textContent = 'Ⅱ 一時停止';
    if (once) listen.textContent = '■ 読み上げ停止';
    const id = epoch;
    const startPlayback = async () => {
      if ((once || voice.checked) && !audio.hasVoice('ja')) {
        setCaptionStatus('日本語の音声を準備しています…');
        await audio.ready('ja');
        if (id !== epoch) return;
        setCaptionStatus();
      }
      const compact = (rows: DialogueLine[]) =>
        !once && !reel && n > 1 && audio.omitPly?.()
          ? rows.map((l, i) =>
              i ? l : { ...l, speechText: (l.speechText ?? l.text).replace(/^\d+手目、/, '') },
            )
          : rows;
      if (broadcast) {
        playBroadcast(next, quiet, compact(lines), shownAt, remaining);
        return;
      }
      const modelId = commentaryModelAt(n);
      if (modelId) {
        const label = engineLabel(modelId);
        const key = commentaryKey(n, modelId);
        if (!commentaryCache.has(key)) {
          const ctrl = (commentaryAbort = new AbortController());
          setCaptionStatus('⏳ ' + label + ' が解説を作成中…');
          const fetched = await fetchCommentary(n, ctrl.signal);
          if (id !== epoch) return;
          if (fetched) {
            lines = renderLines(fetched);
            setCaptionStatus('✦ 解説モデル: ' + label);
          } else {
            setCaptionStatus('内蔵解説を表示中（' + label + ' から取得できませんでした）');
          }
        }
      }
      if (!once && next <= frames.length && commentaryModelAt(next)) {
        prefetchAbort?.abort();
        prefetchAbort = new AbortController();
        void fetchCommentary(next, prefetchAbort.signal);
      }
      lines = compact(lines);
      const spoken = (once || voice.checked) && audio.hasVoice('ja');
      if ((voice.checked || once) && !spoken) {
        el('theme').textContent += '　端末の日本語音声がないため字幕で表示します。';
        if (once) {
          stop();
          return;
        }
      }
      if (voice.checked || once) audio.playKomaSnap(important(n - 1));
      const started = performance.now();
      const advance = () => {
        if (id !== epoch) return;
        clearTimeout(timer);
        if (once || n >= frames.length) stop();
        else if (reel && el<HTMLInputElement>('quiz').checked && memory)
          openStudio(next, () => show(next, true, false, reel));
        else show(next, true, false, reel);
      };
      const delay = readingTime(lines) / Number(speed.value);
      if (spoken) {
        timer = window.setTimeout(() => failed(id), speechTimeout(lines));
        void audio
          .speakDialogue(lines, 'ja', (idx) => {
            if (id !== epoch) return;
            if (audio.localStudio && !once && idx === lines.length - 1 && n < frames.length)
              audio.prepareNext(cachedOrBuiltinDialogue(next)[0]);
            markSpeaking(idx);
          })
          .then(() => {
            if (id !== epoch) return;
            clearTimeout(timer);
            learn(lines, started);
            timer = window.setTimeout(
              advance,
              once
                ? 0
                : Math.max(
                    scores[n - 1]?.allowsMate ? 2000 : 300,
                    delay - (performance.now() - started),
                  ),
            );
          })
          .catch(() => failed(id));
      } else {
        followCaptions(delay);
        timer = window.setTimeout(advance, delay);
      }
    };
    void startPlayback();
  }

  function open() {
    if (!game) return;
    panel.hidden = false;
    document.body.classList.add('reviewing');
    show(n);
    if (needsAnalysis) analyseAll();
    player.scrollIntoView({ block: 'start' });
  }

  function close(useMove: boolean) {
    suspend();
    panel.hidden = true;
    document.body.classList.remove('reviewing');
    player.cardData = player.cardData;
    exit(useMove ? Math.max(0, n - 1) : undefined);
  }

  function compare(actual: boolean) {
    const a = scores[n - 1];
    if (!game || !a) return;
    if (isDeepRunning()) endDeep('読み筋を確認するため深読みを停止しました。');
    if (actual !== actualVariation) {
      variation = 0;
      actualVariation = actual;
      el('compare').textContent = 'AIの手順を盤上で見る';
      el('actual').textContent = '本譜からの読み筋';
    }
    const moves = actual ? deepAt(n - 1)!.actualLine : a.bestLine;
    if (variation === moves.length) {
      show(n);
      return;
    }
    stop();
    const pos = Position.newBySFEN(game.positions[n - 1].sfen)!;
    const line: string[] = [];
    variation++;
    previewLine = moves.slice(0, variation);
    for (const usi of previewLine) {
      const move = pos.createMoveByUSI(usi)!;
      line.push(formatMove(pos, move));
      pos.doMove(move);
    }
    diagram.hidden = true;
    el('continue').hidden = !isHirate(game.initialSfen);
    player.showReviewPosition(pos.sfen, moves[variation - 1], flip.checked);
    el('caption').textContent =
      (actual ? '本譜からの読み筋' : 'AIの検討手順') + '（' + n + '手目から）　' + line.join(' → ');
    el(actual ? 'actual' : 'compare').textContent =
      variation === moves.length ? '本譜に戻る' : '検討手順を進める';
  }
  el('compare').onclick = () => compare(false);
  el('actual').onclick = () => compare(true);
  listen.onclick = () => {
    if (singlePlayback) {
      stop();
      return;
    }
    player.removeAttribute('muted');
    show(n, true, true);
  };
  function saveTranscript(digestOnly: boolean) {
    const body = transcript(
      frames,
      scores,
      style.value as PersonaId,
      tone.value as Tone,
      digestOnly,
      (ply) => {
        if (!hub?.activeCommentary || pacing.value === 'brief') return dialogue(ply);
        const external = displayed.get(ply);
        return (external?.lines ?? dialogue(ply)).map((line, i) =>
          i === 0
            ? {
                ...line,
                speakerLabel: '[' + (external?.source ?? '内蔵補完') + '] ' + line.speakerLabel,
              }
            : line,
        );
      },
    );
    const link = document.createElement('a');
    link.href = URL.createObjectURL(
      new Blob(['\ufeff', body], { type: 'text/plain;charset=utf-8' }),
    );
    link.download =
      (digestOnly ? 'shogi-highlights-' : 'shogi-commentary-') + frames.length + '.txt';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
  el('save').onclick = () => saveTranscript(false);
  el('save-digest').onclick = () => saveTranscript(true);
  el('studio').hidden = !studio;
  el('studio').onclick = () => openStudio(Math.max(n, 1));
  function openStudio(ply: number, resume?: () => void) {
    if (!game || !memory) return;
    stop();
    studio.open({
      game,
      frames,
      scores,
      hub,
      memory,
      ply,
      resume,
      show,
      tv: () => digest.click(),
    });
  }
  digest.onclick = () => {
    if (programme) {
      show(n);
      return;
    }
    if (voice.checked) player.removeAttribute('muted');
    show(1, true, false, highlights(frames, scores));
  };
  scene.onclick = () => {
    let fallback = 0;
    for (let step = 1; step <= frames.length; step++) {
      const ply = ((n + step - 1) % frames.length) + 1;
      const lines = dialogue(ply);
      if (lines.some((l) => l.delivery === 'laugh' || l.delivery === 'dry')) {
        show(ply);
        return;
      }
      if (!fallback && lines.length > 1) fallback = ply;
    }
    if (fallback) show(fallback);
    else el('theme').textContent = 'この棋譜には掛け合いの場面がありません。';
  };
  play.onclick = () => {
    const remaining = currentRemaining();
    if (playing) {
      show(n);
      pausedRemaining = remaining;
      if (remaining !== undefined) showClock(remaining, true);
      return;
    }
    if (voice.checked) player.removeAttribute('muted');
    const first =
      pacing.value === 'broadcast' && game?.positions[1]?.lastMoveElapsedMs !== undefined ? 0 : 1;
    show(n === frames.length || n === 0 ? first : n, true, false, undefined, remaining);
  };
  el('start').onclick = () => show(0);
  el('end').onclick = () => show(frames.length);
  el('prev').onclick = () => show(n - 1);
  el('next').onclick = () => show(n + 1);
  el('exit').onclick = () => close(true);
  el('close').onclick = () => close(false);
  el('open').onclick = open;
  el('key').onclick = () => {
    let i = frames.findIndex((_, i) => i >= n && important(i));
    if (i < 0) i = frames.findIndex((_, i) => important(i));
    show(i < 0 ? frames.length : i + 1);
  };
  seek.oninput = () => show(Number(seek.value));
  chart.onclick = (e) => show(Math.ceil((e.offsetX / chart.clientWidth) * frames.length));
  for (const input of [style, tone, flip, voice, speed, pacing, strict, cap])
    input.onchange = () => {
      if (input === style) selectedRole = true;
      if (input === tone || input === style || input === strict) displayed.clear();
      if (voice.checked && playing) player.removeAttribute('muted');
      const continuePlaying = playing && !singlePlayback;
      const remaining = pacing.value === 'broadcast' ? currentRemaining() : undefined;
      show(
        n,
        continuePlaying && (n > 0 || pacing.value === 'broadcast'),
        false,
        programme,
        remaining,
      );
      if (!continuePlaying && remaining !== undefined) {
        pausedRemaining = remaining;
        showClock(remaining, true);
      }
    };
  return {
    reset,
    lineAtBoard() {
      if (!game || panel.hidden || !isHirate(game.initialSfen)) return;
      const count = n - (beforeMove || variation ? 1 : 0);
      return frames
        .slice(0, count)
        .map((f) => f.usi)
        .concat(previewLine);
    },
    pause: stop,
    suspend,
    toCard: () => close(true),
    onModelsChanged() {
      stop();
      commentaryCache.clear();
      displayed.clear();
      const nextEngine = engineKey();
      const engineChanged = nextEngine !== activeEngineId;
      activeEngineId = nextEngine;
      if (!game) return;
      if (engineChanged) {
        suspend();
        scores = [];
        needsAnalysis = true;
        frames.forEach((_, i) => renderRow(i));
        if (!panel.hidden) {
          show(n);
          analyseAll();
        }
        return;
      }
      if (!panel.hidden && !playing && !variation) {
        caption();
        loadRemoteCaption(n);
      }
    },
    load(t: SanitizedGameTimeline, preset?: { persona: PersonaId; tone: Tone }) {
      reset();
      if (!t.totalPlies) return;
      activeEngineId = engineKey();
      game = t;
      frames = describeGame(t, studio.createStrategyTracker());
      memory = studio?.remember(t);
      estimate();
      hasRecordedTimes = t.positions.some((entry) => entry.lastMoveElapsedMs !== undefined);
      n = t.positions[1].lastMoveElapsedMs !== undefined ? 0 : 1;
      previous = 0;
      seek.max = String(frames.length);

      if (preset) {
        style.value = preset.persona;
        selectedRole = true;
        tone.value = preset.tone;
      } else if (!selectedRole) style.value = player.cardData.persona;
      flip.checked = !!player.cardData.flip;
      el('progress').textContent = 'AI解析中…';
      frames.forEach((_, i) => {
        const row = document.createElement('button');
        row.onclick = () => show(i + 1);
        list.append(row);
        renderRow(i);
      });
      el('open').hidden = false;
      needsAnalysis = true;
      open();
    },
  };
}
