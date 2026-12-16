import { formatMove, Position } from 'tsshogi';
import type { Evaluation } from './analysis';
import { describeGame, type Frame, judgement } from './broadcast';
import type { DeepResult } from './deep-search';
import type { ShogiCastElement } from './element';
import { highlights } from './highlights';
import { type ModelHub, remoteAnalyze, remoteCommentary, remoteDeepSearch } from './model-client';
import { studioDialogue, type Tone } from './studio-dialogue';
import { transcript } from './transcript';
import type { DialogueLine, PersonaId, SanitizedGameTimeline } from './types';

declare const __REVIEW_WORKER__: string;
const workerSource = __REVIEW_WORKER__;

function startWorker() {
  const inline = (globalThis as { __SC_WORKER__?: string }).__SC_WORKER__ || workerSource;
  if (!inline) {
    return new Worker(new URL('./review-worker.js', import.meta.url));
  }
  const url = URL.createObjectURL(new Blob([inline], { type: 'text/javascript;charset=utf-8' }));
  try {
    return new Worker(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function createReview(
  player: ShogiCastElement,
  exit: (index?: number) => void,
  hub?: ModelHub,
) {
  const el = <T extends HTMLElement = HTMLElement>(id: string) =>
    document.getElementById('review-' + id) as T;
  const panel = document.getElementById('review')!;
  const seek = el<HTMLInputElement>('seek'),
    voice = el<HTMLInputElement>('voice');
  const flip = el<HTMLInputElement>('flip'),
    style = el<HTMLSelectElement>('style');
  const tone = el<HTMLSelectElement>('tone'),
    listen = el<HTMLButtonElement>('listen');
  const digest = el<HTMLButtonElement>('digest');
  let programme: number[] | undefined;
  const scene = el<HTMLButtonElement>('scene');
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
  let variation = 0;
  let actualVariation = false;
  let deepWorker: Worker | undefined;
  let analyseAbort: AbortController | undefined;
  let deepAbort: AbortController | undefined;
  let commentaryAbort: AbortController | undefined;
  let prefetchAbort: AbortController | undefined;
  let activeEngineId = hub?.activeEngine;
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
              hub!.endpoint,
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
    audio.stopSpeech();
    listen.textContent = 'この手だけ聴く';
    play.textContent = n === frames.length ? '↺ 最初から' : '▶ 再生';
    el('caption')
      .querySelectorAll('p')
      .forEach((p) => p.removeAttribute('data-speaking'));
  }

  function reset() {
    endDeep();
    const wasOpen = !panel.hidden;
    stop();
    worker?.terminate();
    worker = undefined;
    analyseAbort?.abort();
    analyseAbort = undefined;
    commentaryCache.clear();
    setCaptionStatus();
    panel.hidden = true;
    document.body.classList.remove('reviewing');
    if (wasOpen) player.cardData = player.cardData;
    game = undefined;
    frames = [];
    scores = [];
    list.replaceChildren();
    el('open').hidden = true;
  }

  function drawChart() {
    const ctx = chart.getContext('2d')!;
    const w = chart.width,
      h = chart.height,
      x = (ply: number) => (ply * w) / frames.length;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#80808080';
    ctx.fillRect(0, h / 2, w, 2);
    for (let i = 0; i < scores.length; i++) {
      const a = scores[i];
      if (!a) continue;
      const size = Math.tanh(a.score / 1100) * (h / 2 - 4);
      ctx.fillStyle = size > 0 ? '#269778' : '#ce8043';
      ctx.fillRect(x(i), h / 2, Math.max(1, x(1) - 1), -size);
    }
    ctx.fillStyle = getComputedStyle(panel).color;
    ctx.fillRect(Math.min(w - 3, x(n)), 0, 3, h);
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

  function dialogue(ply: number) {
    return studioDialogue(frames, scores, ply, style.value as PersonaId, tone.value as Tone);
  }

  function commentaryKey(ply: number, modelId: string) {
    const a = scores[ply - 1];
    return JSON.stringify([
      modelId,
      ply,
      style.value,
      tone.value,
      a?.score ?? null,
      a?.loss ?? null,
    ]);
  }

  function renderLines(lines: DialogueLine[]) {
    const box = el('caption');
    box.replaceChildren();
    if (!n) box.textContent = '開始局面です。再生すると初手から解説します。';
    for (const line of lines) {
      const p = document.createElement('p'),
        tag = document.createElement('strong');
      tag.textContent = line.speakerLabel;
      p.dataset.role = line.role;
      p.append(tag, line.text);
      box.append(p);
    }
    return lines;
  }

  function cachedOrBuiltinDialogue(ply: number) {
    const modelId = hub?.activeCommentary;
    if (modelId && ply > 0) {
      const hit = commentaryCache.get(commentaryKey(ply, modelId));
      if (hit) return hit;
    }
    return dialogue(ply);
  }

  function fetchCommentary(ply: number, signal?: AbortSignal): Promise<DialogueLine[] | null> {
    const modelId = hub?.activeCommentary;
    const f = frames[ply - 1];
    const entry = game?.positions[ply - 1];
    if (!modelId || !f || !entry || !game) return Promise.resolve(null);
    const key = commentaryKey(ply, modelId);
    const cached = commentaryCache.get(key);
    if (cached) return Promise.resolve(cached);
    const a = scores[ply - 1];
    const recentMoves = frames.slice(Math.max(0, ply - 5), ply).map((x) => x.move);
    return remoteCommentary(
      hub!.endpoint,
      modelId,
      {
        sfen: entry.sfen,
        sfenAfter: game.positions[ply]?.sfen ?? f.sfenAfter,
        ply,
        move: f.move,
        usi: f.usi,
        persona: style.value as PersonaId,
        tone: tone.value as Tone,
        ...(f.theme ? { theme: f.theme } : {}),
        recentMoves,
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
    const modelId = hub?.activeCommentary;
    if (!modelId || ply <= 0) {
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
    listen.disabled = !n;
    scene.hidden = tone.value === 'calm';
    const modelId = hub?.activeCommentary;
    if (modelId && n > 0 && commentaryCache.has(commentaryKey(n, modelId))) {
      setCaptionStatus('✦ 解説モデル: ' + engineLabel(modelId));
    } else {
      setCaptionStatus();
    }
    return renderLines(cachedOrBuiltinDialogue(n));
  }

  function important(i: number) {
    return frames[i].important || !!judgement(scores[i]);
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
      f.explanation +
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
    worker?.terminate();
    worker = undefined;
    analyseAbort?.abort();
    analyseAbort = undefined;
    const remoteModel = hub?.activeEngine;
    if (!remoteModel) {
      runBuiltinAnalyseAll();
      return;
    }
    const ctrl = (analyseAbort = new AbortController());
    const label = engineLabel(remoteModel);
    void (async () => {
      let failed = 0;
      for (let index = 0; index < frames.length; index++) {
        if (analyseAbort !== ctrl || ctrl.signal.aborted || !game) return;
        const entry = game.positions[index];
        try {
          const result = await remoteAnalyze(
            hub!.endpoint,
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

  function show(ply: number, autoplay = false, once = false, reel?: number[]) {
    if (!game || panel.hidden) return;
    if (!batch && (ply !== n || autoplay)) endDeep();
    variation = 0;
    el('compare').textContent = 'AIの手順を盤上で見る';
    el('actual').textContent = '本譜からの読み筋';
    stop(autoplay && playing && !once && (ply === n + 1 || !!reel));
    programme = reel;
    const next = reel?.find((p) => p > ply) ?? ply + 1;
    if (reel) digest.textContent = '■ 見どころを停止';
    n = Math.min(frames.length, Math.max(0, ply));
    seek.value = String(n);
    const entry = game.positions[n];
    player.showReviewPosition(entry.sfen, entry.lastMoveUsi, flip.checked);
    el('title').textContent =
      (reel ? '見どころ ' + (reel.indexOf(n) + 1) + ' / ' + reel.length + '　' : '一局解説　') +
      n +
      ' / ' +
      frames.length +
      '手';
    el('theme').textContent = frames[n - 1]?.theme || '';
    el<HTMLButtonElement>('prev').disabled = n === 0;
    el<HTMLButtonElement>('next').disabled = n === frames.length;
    list.children[previous - 1]?.removeAttribute('aria-current');
    previous = n;
    const row = list.children[n - 1] as HTMLElement | undefined;
    row?.setAttribute('aria-current', 'true');
    list.scrollTop = row
      ? row.offsetTop - list.offsetTop - list.clientHeight / 2 + row.offsetHeight / 2
      : 0;
    let lines = caption();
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
      if (hub?.activeCommentary && n > 0) {
        const modelId = hub.activeCommentary;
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
        if (!once && next <= frames.length) {
          prefetchAbort?.abort();
          prefetchAbort = new AbortController();
          void fetchCommentary(next, prefetchAbort.signal);
        }
      }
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
        else show(next, true, false, reel);
      };
      const delay =
        Math.max(
          important(n - 1) ? 6400 : 3200,
          lines.reduce((ms, line) => ms + line.text.length * 105, 0),
        ) / Number(speed.value);
      if (spoken) {
        timer = window.setTimeout(
          advance,
          Math.max(18000, lines.map((l) => l.text).join('').length * 420) +
            (audio.localStudio ? 25000 * lines.length : 0),
        );
        void audio
          .speakDialogue(lines, 'ja', (idx) => {
            if (id !== epoch) return;
            if (audio.localStudio && !once && idx === lines.length - 1 && n < frames.length)
              audio.prepareNext(cachedOrBuiltinDialogue(next)[0]);
            el('caption')
              .querySelectorAll('p')
              .forEach((p, i) => (p.dataset.speaking = String(i === idx)));
          })
          .then(() => {
            if (id !== epoch) return;
            clearTimeout(timer);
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
          .catch(() => {
            if (id === epoch) {
              clearTimeout(timer);
              timer = window.setTimeout(advance, delay);
            }
          });
      } else timer = window.setTimeout(advance, delay);
    };
    void startPlayback();
  }

  function open() {
    if (!game) return;
    panel.hidden = false;
    document.body.classList.add('reviewing');
    show(n);
    player.scrollIntoView({ block: 'start' });
  }

  function close(useMove: boolean) {
    endDeep();
    stop();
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
    for (const usi of moves.slice(0, variation)) {
      const move = pos.createMoveByUSI(usi)!;
      line.push(formatMove(pos, move));
      pos.doMove(move);
    }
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
  el('save').onclick = () => {
    const body = transcript(frames, scores, style.value as PersonaId, tone.value as Tone);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(
      new Blob(['\ufeff', body], { type: 'text/plain;charset=utf-8' }),
    );
    link.download = 'shogi-commentary-' + frames.length + '.txt';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  };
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
    if (playing) show(n);
    else {
      if (voice.checked) player.removeAttribute('muted');
      show(n === frames.length || n === 0 ? 1 : n, true);
    }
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
  for (const input of [style, tone, flip, voice, speed])
    input.onchange = () => {
      if (voice.checked && playing) player.removeAttribute('muted');
      show(n, playing && !singlePlayback, false, programme);
    };
  return {
    reset,
    pause: stop,
    onModelsChanged() {
      commentaryCache.clear();
      const nextEngine = hub?.activeEngine;
      const engineChanged = nextEngine !== activeEngineId;
      activeEngineId = nextEngine;
      if (!game || panel.hidden) return;
      if (engineChanged) {
        endDeep();
        scores = [];
        frames.forEach((_, i) => renderRow(i));
        analysisText();
        analyseAll();
      }
      if (!playing && !variation) {
        caption();
        loadRemoteCaption(n);
      }
    },
    load(t: SanitizedGameTimeline) {
      reset();
      if (!t.totalPlies) return;
      activeEngineId = hub?.activeEngine;
      game = t;
      frames = describeGame(t);
      estimate();
      n = 1;
      previous = 0;
      seek.max = String(frames.length);
      voice.checked = !audio.muted;
      style.value = player.cardData.persona;
      flip.checked = !!player.cardData.flip;
      el('progress').textContent = 'AI解析中…';
      frames.forEach((_, i) => {
        const row = document.createElement('button');
        row.onclick = () => show(i + 1);
        list.append(row);
        renderRow(i);
      });
      el('open').hidden = false;
      open();
      analyseAll();
    },
  };
}
