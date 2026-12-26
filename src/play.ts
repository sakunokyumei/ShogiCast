import { Color, Position } from 'tsshogi';
import type { Evaluation } from './analysis';
import type { Frame } from './broadcast';
import type { DeepResult } from './deep-search';
import type { ShogiCastElement } from './element';
import { type ModelHub, remoteAnalyze, remoteDeepSearch } from './model-client';
import { listLegalMoves } from './moves';
import { cpuPlan, quickMove } from './play-cpu';
import { createHints } from './play-hints';
import {
  applyPlayMove,
  createPlayState,
  type PlayState,
  resignPlay,
  STARTPOS_SFEN,
  toUsiRecord,
  undoPlayMoves,
} from './play-state';
import { playKif } from './play-tools';

import type { Tone } from './studio-dialogue';
import type { DialogueLine, PersonaId, SanitizedGameTimeline } from './types';

type OpponentMode = 'ai' | 'pvp' | 'watch';
/**
 * Coordinates interactive Hirate Play Mode against the built-in engine,
 * a connected shogicast/v1 local model, or a second human on one board.
 */
export function createPlay(
  player: ShogiCastElement,
  hub: ModelHub,
  hooks: {
    createMoveDescriber: typeof import('./broadcast').createMoveDescriber;
    judgement: typeof import('./broadcast').judgement;
    briefCommentary: typeof import('./studio-dialogue').briefCommentary;
    studioDialogue: typeof import('./studio-dialogue').studioDialogue;
    toSpokenShogiJapanese: typeof import('./pronunciation').toSpokenShogiJapanese;
    startWorker: typeof import('./worker-loader').startWorker;
    onReviewGame: (
      timeline: SanitizedGameTimeline,
      preset: { persona: PersonaId; tone: Tone },
    ) => void;
    openModels: () => void;
    notify: (msg: string) => void;
  },
) {
  const byId = <T extends HTMLElement = HTMLElement>(id: string) =>
    document.getElementById('play-' + id) as T;

  const btn = (id: string) => byId<HTMLButtonElement>(id);
  const {
    createMoveDescriber,
    briefCommentary,
    studioDialogue,
    toSpokenShogiJapanese,
    startWorker,
  } = hooks;
  const statusEl = byId('status');
  const evalEl = byId('eval');
  const opponentSel = byId<HTMLSelectElement>('opponent');
  const sideSel = byId<HTMLSelectElement>('side');
  const levelSel = byId<HTMLSelectElement>('level');
  const timeSel = byId<HTMLSelectElement>('time');
  const skip = byId<HTMLButtonElement>('skip');
  const newBtn = byId<HTMLButtonElement>('new');
  const undoBtn = byId<HTMLButtonElement>('undo');
  const flipBtn = byId<HTMLButtonElement>('flip');
  const resignBtn = byId<HTMLButtonElement>('resign');
  const copyUsiBtn = byId<HTMLButtonElement>('copy-usi');
  const reviewBtn = byId<HTMLButtonElement>('review');
  const openModelsBtn = byId<HTMLButtonElement>('open-models');
  const movesEl = byId('moves');
  const commentaryMode = byId<HTMLSelectElement>('commentary');
  const speechPace = byId<HTMLSelectElement>('pace');
  const style = byId<HTMLSelectElement>('style');
  const tone = byId<HTMLSelectElement>('tone');
  style.value = player.cardData.persona;
  const caption = byId('caption');
  const audio = player.audioEngine;
  const whiteLevel = byId<HTMLSelectElement>('white-level');
  const interval = byId<HTMLSelectElement>('interval');
  const seek = byId<HTMLInputElement>('seek');
  const diagrams = byId<HTMLInputElement>('guide');
  const stream = btn('stream');
  const single = btn('step');
  const watch = () => opponentMode() === 'watch';
  let running: 'paused' | 'step' | 'auto' = 'paused';
  let waiting = false;
  let nextTimer: number | undefined;
  let cursor: number | null = null;
  const ply = () => cursor ?? frames.length;
  const frame = () => frames[ply() - 1];
  const sfen = () => frame()?.sfenAfter ?? STARTPOS_SFEN;
  const hints = createHints(player, byId, {
    position: sfen,
    recorded: () => frames[ply()],
    flip: () => flip,
    search: runBuiltinWorker,
    cancel: () => cancelSearch?.(),
    board: renderBoard,
    judgement: hooks.judgement,
  });
  let original:
    | {
        state: PlayState;
        mode: OpponentMode;
        side: string;
        flip: boolean;
        note: string;
        at: number;
      }
    | undefined;

  let state: PlayState = createPlayState();
  let describeMove = createMoveDescriber(state.sfen);
  let frames: Frame[] = [];
  let active = false;
  let flip = false;
  let epoch = 0;
  let cancelSearch: (() => void) | undefined;
  let clock: number | undefined;
  let aiAbort: AbortController | undefined;
  let lastEngineNote = '';

  const opponentMode = (): OpponentMode => opponentSel.value as OpponentMode;
  const humanSide = (): Color => (sideSel.value === 'white' ? Color.WHITE : Color.BLACK);
  const isAiTurn = () =>
    active &&
    cursor === null &&
    state.status === 'playing' &&
    (watch() ? running !== 'paused' : opponentMode() === 'ai' && state.turn !== humanSide());
  const level = () => (watch() && state.turn === Color.WHITE ? whiteLevel : levelSel);
  const localCPU = () => watch() || !hub.activeEngine;
  const moveNow = btn('now');
  let skipPace = false;
  let releaseReply: (() => void) | undefined;
  moveNow.onclick = () => {
    if (isAiTurn() && (localCPU() || releaseReply) && !waiting) {
      skipPace = true;
      cancelSearch?.();
      releaseReply?.();
    }
  };

  function activeEngineLabel(): string {
    const id = hub.activeEngine;
    if (watch() || !id) return '内蔵AI';
    return hub.models.find((m) => m.id === id)?.name ?? id;
  }

  function stopAi() {
    epoch++;
    waiting = false;
    skipPace = false;
    releaseReply?.();
    window.clearTimeout(nextTimer);
    window.clearInterval(clock);
    moveNow.hidden = true;
    hints.reset();
    cancelSearch?.();
    aiAbort?.abort();
    aiAbort = undefined;
  }

  function pauseWatch() {
    if (watch()) {
      running = 'paused';
      stopAi();
    }
  }
  function leavePosition() {
    running = 'paused';
    cursor = null;
    stopAi();
    stopCommentary();
  }

  function renderBoard() {
    if (!active) return;
    const interactive = cursor === null && !watch() && state.status === 'playing' && !isAiTurn();
    player.showPlayPosition(sfen(), frame()?.usi, flip, interactive);
    renderGuide();
  }
  function renderGuide() {
    const guide = diagrams.checked ? frame()?.guide : undefined;
    byId('guide-text').hidden = !guide;
    byId('guide-text').textContent = guide
      ? guide.label + '　' + guide.text + (guide.response ?? '')
      : '';
    player.showGuide(guide);
    hints.redraw();
  }
  diagrams.onchange = () => {
    hints.reset();
    renderBoard();
  };

  const sideName = (side: Color) => (side === Color.BLACK ? '▲先手' : '△後手');
  function renderControls() {
    const pvp = opponentMode() === 'pvp';
    sideSel.parentElement!.hidden = pvp || watch();
    byId('cpu').hidden = pvp;
    // The Runner protocol requires a finite budget. Do not send Infinity in JSON.
    timeSel.querySelector<HTMLOptionElement>('[value=infinite]')!.disabled = !localCPU();
    if (!localCPU() && timeSel.value === 'infinite') timeSel.value = 'auto';
    byId('unlimited').hidden = pvp || timeSel.value !== 'infinite';
    byId('watch').hidden = whiteLevel.parentElement!.hidden = !watch();
    byId('level-label').textContent = watch() ? '先手CPU' : 'CPUの強さ';
    const aiBusy = isAiTurn();
    const plies = state.movesUsi.length;
    const past = cursor !== null;
    const ended = state.status !== 'playing';
    const current = ply();
    byId('drills').hidden = !!plies || !!original || pendingResume;
    byId('sheet').hidden = !plies;
    undoBtn.disabled =
      past ||
      !plies ||
      (opponentMode() === 'ai' && humanSide() === Color.WHITE && plies === 1 && !ended);
    resignBtn.hidden = watch();
    resignBtn.disabled = past || !plies || ended;
    reviewBtn.disabled = copyUsiBtn.disabled = btn('save').disabled = !plies;
    btn('hint').disabled = aiBusy || (!past && ended) || pendingResume;
    btn('listen').disabled = !current || commentaryMode.value === 'off' || (watch() && aiBusy);
    stream.disabled = past || ended || pendingResume;
    stream.textContent = running === 'paused' ? '連続再生' : '一時停止';
    single.disabled = stream.disabled || aiBusy;
    btn('prev').disabled = !current;
    btn('next').disabled = btn('latest').disabled = !past;
    byId('past').hidden = !past;
    byId('trial').hidden = !original;
    if (original) byId('trial-from').textContent = original.at + '手目から試し指し中';
    btn('branch').hidden = !!original;
    btn('new').disabled = !!original;
    sideSel.disabled = !!original;
    seek.max = String(plies);
    seek.value = String(current);
    seek.disabled = !plies;
    byId('count').textContent = current + ' / ' + plies + ' 手';
    const sideText = sideName(state.turn);
    statusEl.dataset.state = past ? 'past' : ended ? 'end' : aiBusy ? 'busy' : 'ready';
    if (past) statusEl.textContent = current ? current + '手目　' + frame().move : '開始局面';
    else if (state.status === 'checkmate' || state.status === 'resigned') {
      statusEl.textContent =
        (state.status === 'checkmate' ? '詰み' : '投了') +
        ' · ' +
        sideName(state.winner!) +
        'の勝ち（' +
        plies +
        '手）';
    } else if (state.status === 'repetition') {
      statusEl.textContent = '千日手 · 同一局面4回（' + plies + '手）';
    } else if (waiting) statusEl.textContent = plies + '手目　' + frame().move;
    else if (releaseReply) statusEl.textContent = sideText + '　実況待ち';
    else if (aiBusy) statusEl.textContent = sideText + '　' + activeEngineLabel() + 'が思考中…';
    else if (watch()) statusEl.textContent = '観戦を一時停止中 · 次は' + sideText;
    else if (pvp) statusEl.textContent = sideText + '番';
    else statusEl.textContent = sideText + '　あなたの番';
    if (frame()?.check && !frame().mate && (past || !ended))
      statusEl.textContent += '　' + (frame().guide?.label ?? '王手');
    evalEl.textContent = past
      ? '振り返り中 · ' + plies + '手目まで記録済み'
      : pvp
        ? '2人対局・検討盤'
        : lastEngineNote || (watch() ? '内蔵AI同士の対局' : '対戦相手　' + activeEngineLabel());
    byId('move-no').textContent = past
      ? '振り返り'
      : ended
        ? '終局'
        : waiting
          ? '観戦中'
          : '第 ' + (plies + 1) + ' 手';
    renderMoves(current);
  }

  function renderMoves(current: number) {
    const plies = state.movesJa.length;
    if (!plies) {
      movesEl.textContent = '指し手はここに記録されます。';
      return;
    }
    if (!movesEl.firstElementChild) movesEl.replaceChildren();
    while (movesEl.childElementCount > plies) movesEl.lastElementChild!.remove();
    for (let i = movesEl.childElementCount; i < plies; i++) {
      const item = document.createElement('button');
      item.className = 'play-move-item';
      item.textContent = i + 1 + ' ' + state.movesJa[i];
      item.onclick = () => {
        jump(i + 1);
        if (player.getBoundingClientRect().top < -10) player.scrollIntoView({ block: 'start' });
      };
      movesEl.append(item);
    }
    const old = movesEl.querySelector('[aria-current]');
    old?.removeAttribute('aria-current');
    const chosen = movesEl.children[current - 1] as HTMLElement | undefined;
    if (chosen) {
      chosen.setAttribute('aria-current', 'true');
      if (chosen !== old)
        movesEl.scrollTop = chosen.offsetTop - (movesEl.clientHeight - chosen.offsetHeight) / 2;
    } else movesEl.scrollTop = 0;
  }

  function jump(target: number) {
    if (target === ply() || target < 0 || target > frames.length) return;
    leavePosition();
    cursor = target === frames.length ? null : target;
    renderAll();
    renderCommentary();
    if (isAiTurn()) void requestAiMove();
  }
  seek.oninput = () => jump(seek.valueAsNumber);
  btn('prev').onclick = () => jump(ply() - 1);
  btn('next').onclick = () => jump(ply() + 1);
  btn('latest').onclick = byId('return').onclick = () => jump(frames.length);

  btn('branch').onclick = () => {
    if (cursor === null || original) return;
    const at = cursor;
    original = { state, mode: opponentMode(), side: sideSel.value, flip, note: lastEngineNote, at };
    leavePosition();
    state = undoPlayMoves(state, frames.length - at);
    if (watch()) opponentSel.value = 'pvp';
    if (opponentMode() === 'ai')
      sideSel.value = previousSide = state.turn === Color.BLACK ? 'black' : 'white';
    replaceLine('');
  };
  btn('back').onclick = () => {
    if (!original) return;
    leavePosition();
    state = original.state;
    opponentSel.value = original.mode;
    sideSel.value = previousSide = original.side;
    flip = original.flip;
    const note = original.note;
    original = undefined;
    replaceLine(note);
  };
  function replaceLine(note: string) {
    movesEl.replaceChildren();
    lastEngineNote = note;
    rewindCommentary();
    renderAll();
    renderCommentary();
    if (isAiTurn()) void requestAiMove();
  }

  const remember = byId<HTMLInputElement>('remember');
  const resume = byId('resume');
  const saveKey = 'shogicast.play.v1';
  let pendingResume = false;
  try {
    pendingResume = !!sessionStorage.getItem(saveKey);
    remember.checked = pendingResume;
    resume.hidden = !pendingResume;
  } catch {
    remember.disabled = true;
  }
  function discard() {
    pendingResume = false;
    resume.hidden = true;
    try {
      sessionStorage.removeItem(saveKey);
    } catch {
      hooks.notify('このタブの保存領域にアクセスできません。');
    }
  }
  function persist() {
    if (!remember.checked || pendingResume) return;
    const main = original?.state ?? state;
    if (!main.movesUsi.length || main.status !== 'playing') {
      discard();
      return;
    }
    try {
      sessionStorage.setItem(
        saveKey,
        JSON.stringify({
          moves: main.movesUsi,
          side: original?.side ?? sideSel.value,
          opponent: original?.mode ?? opponentMode(),
          white: whiteLevel.value,
          interval: interval.value,
          level: levelSel.value,
          time: timeSel.value,
          flip: original?.flip ?? flip,
        }),
      );
    } catch {
      remember.checked = false;
      discard();
      hooks.notify('一時保存できません。棋譜をコピーしてください。');
    }
  }
  remember.onchange = () => {
    if (remember.checked) persist();
    else discard();
    renderControls();
  };
  byId('discard').onclick = () => {
    remember.checked = false;
    discard();
    renderControls();
  };
  byId('restore').onclick = () => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(saveKey) ?? 'null');
      if (!Array.isArray(saved?.moves) || !saved.moves.length) throw Error();
      let next = createPlayState();
      for (const usi of saved.moves) next = applyPlayMove(next, usi);
      if (next.status !== 'playing') throw Error();
      leavePosition();
      state = next;
      sideSel.value = previousSide = saved.side === 'white' ? 'white' : 'black';
      opponentSel.value = ['watch', 'pvp'].includes(saved.opponent) ? saved.opponent : 'ai';
      levelSel.value = saved.level;
      if (!levelSel.value) levelSel.value = 'medium';
      whiteLevel.value = saved.white;
      if (!whiteLevel.value) whiteLevel.value = 'medium';
      interval.value = saved.interval;
      if (!interval.value) interval.value = '1500';
      timeSel.value = saved.time ?? 'auto';
      if (!timeSel.value) timeSel.value = 'auto';
      lastEngineNote = '';
      flip = !!saved.flip;
      resume.hidden = true;
      pendingResume = false;
      rewindCommentary();
      renderAll();
      renderCommentary();
      if (isAiTurn()) void requestAiMove();
    } catch {
      discard();
      renderControls();
      hooks.notify('対局を復元できませんでした。');
    }
  };
  window.addEventListener('beforeunload', (event) => {
    const main = original?.state ?? state;
    if (!remember.checked && main.movesUsi.length && main.status === 'playing') {
      event.preventDefault();
      event.returnValue = true;
    }
  });
  function renderAll() {
    renderControls();
    persist();
    renderBoard();
  }

  let speechEpoch = 0;
  let speech = Promise.resolve();
  let queued = 0;
  let speaking: number | undefined;
  const voiceStatus = byId('speaking');
  function updatePace() {
    byId('pace-row').hidden = !commentaryMode.value.endsWith('audio') || watch();
    const ai = opponentMode() === 'ai';
    byId('pace-hint').textContent =
      speechPace.value === 'free'
        ? '対局をそのまま進め、全手の解説を順に読みます。'
        : speechPace.value === 'rapid'
          ? (ai ? '指し手を読み終えたらAIが応手します。' : '先後の指し手を順に読みます。') +
            '解説は字幕で表示します。'
          : (ai ? '実況が終わるとAIが応手します。' : '') +
            '次の手を指すと、今の台詞を読み切ってから新しい手に移ります。';
    if (speechPace.value === 'free' && !watch()) releaseReply?.();
  }
  speechPace.onchange = updatePace;
  function updateSpeech() {
    if (!queued) releaseReply?.();
    skip.hidden = queued === 0;
    voiceStatus.textContent = !queued
      ? ''
      : (speaking ? speaking + '手目を再生中' : '音声準備中') +
        (queued > 1 ? ' · あと' + (queued - 1) + '手' : '');
  }
  function stopCommentary() {
    speechEpoch++;
    speech = Promise.resolve();
    queued = 0;
    speaking = undefined;
    updateSpeech();
    audio.stopSpeech();
  }
  skip.onclick = stopCommentary;

  async function narrate(
    lines: DialogueLine[],
    move: string,
    ticket: number,
    n: number,
    once: boolean,
  ) {
    if (ticket !== speechEpoch) return;
    if (!(await audio.ready('ja'))) {
      if (ticket === speechEpoch) hooks.notify('日本語の音声が見つかりません。字幕で実況します。');
      return;
    }
    if (ticket !== speechEpoch) return;
    const [first, ...rest] = lines;
    const text = first.text.replace(/^\d+手目、[^。]+。/, '');
    if (text) rest.unshift({ ...first, text, speechText: toSpokenShogiJapanese(text) });
    const call = {
      ...first,
      text: move,
      speechText: toSpokenShogiJapanese(move + '。'),
      pauseMs: 0,
    };
    const full = () => once || watch() || speechPace.value === 'free';
    // Announce every move. When play overtakes the commentary, finish the current
    // line and drop only explanations that have not started yet.
    const explain = () => full() || (speechPace.value !== 'rapid' && n === ply());
    const parts = explain() ? [call, ...rest] : [call];
    let watchdog: number | undefined;
    const track = (i: number) => {
      window.clearTimeout(watchdog);
      if (i < 0 || ticket !== speechEpoch) return;
      const line = parts[i];
      const timeout = Math.max(32000, (line.speechText ?? line.text).length * 500);
      watchdog = window.setTimeout(
        () => {
          if (ticket !== speechEpoch) return;
          stopCommentary();
          hooks.notify('音声が応答しないため、実況をスキップしました。');
        },
        timeout + (audio.localStudio ? 60000 : 0),
      );
    };
    track(0);
    try {
      await audio.speakDialogue(parts, 'ja', track, (i) => !i || explain());
    } finally {
      window.clearTimeout(watchdog);
    }
  }

  btn('listen').onclick = () => {
    stopCommentary();
    renderCommentary(true, true);
  };
  function renderCommentary(speak = false, once = false) {
    updatePace();
    const mode = commentaryMode.value;
    btn('listen').disabled = !ply() || mode === 'off' || (watch() && isAiTurn());
    caption.hidden = mode === 'off';
    byId('plans').textContent = mode === 'off' ? '' : (frame()?.plans?.join('\n') ?? '');
    const n = ply();
    caption.replaceChildren();
    if (mode === 'off') return;
    const role = style.value as PersonaId;
    const lines =
      mode.startsWith('brief') && n
        ? [briefCommentary(frame(), n, role, undefined, frames)]
        : studioDialogue(frames, [], n, role, tone.value as Tone);
    if (!lines.length) {
      caption.textContent =
        cursor !== null
          ? '開始局面です。棋譜から手を選ぶと解説を読めます。'
          : watch()
            ? '連続再生か「1手進める」で内蔵AI同士の対局を始めます。'
            : '駒を選んで、移動先を押してください。初手から一手ずつ解説します。';
      return;
    }
    for (const line of lines) {
      const paragraph = document.createElement('p');
      const label = document.createElement('strong');
      label.textContent = line.speakerLabel;
      paragraph.dataset.role = line.role;
      paragraph.append(label, line.text);
      caption.append(paragraph);
    }
    if (speak && (once || mode.endsWith('audio'))) {
      player.removeAttribute('muted');
      audio.muted = false;
      const move = frame().move;
      const ticket = speechEpoch;
      queued++;
      updateSpeech();
      speech = speech
        .then(() => {
          if (ticket !== speechEpoch) return;
          speaking = n;
          updateSpeech();
          return narrate(lines, move, ticket, n, once);
        })
        .catch(() => {
          if (ticket === speechEpoch)
            hooks.notify('読み上げに失敗しました。音声設定を確認してください。');
        })
        .finally(() => {
          if (ticket === speechEpoch) {
            queued--;
            speaking = undefined;
            updateSpeech();
          }
        });
    }
  }

  function playMove(usi: string) {
    const next = applyPlayMove(state, usi);
    hints.reset();
    frames.push(
      describeMove(
        {
          ply: state.movesUsi.length,
          sfen: state.sfen,
          lastMoveUsi: state.lastMove,
          isCheck: Position.newBySFEN(state.sfen)!.checked,
          nextActualMovesUsi: [usi],
        },
        next.sfen,
        false,
        next.status === 'playing'
          ? undefined
          : { reason: next.status === 'repetition' ? '千日手' : undefined },
      ),
    );
    if (!state.movesUsi.length) byId<HTMLDetailsElement>('settings').open = false;
    state = next;
  }

  function rewindCommentary() {
    const pos = Position.newBySFEN(STARTPOS_SFEN)!;
    describeMove = createMoveDescriber(pos.sfen);
    frames = state.movesUsi.map((usi, i) => {
      const entry = {
        ply: i,
        sfen: pos.sfen,
        lastMoveUsi: state.movesUsi[i - 1],
        isCheck: pos.checked,
        nextActualMovesUsi: [usi],
      };
      pos.doMove(pos.createMoveByUSI(usi)!, { ignoreValidation: true });
      return describeMove(
        entry,
        pos.sfen,
        false,
        i === state.movesUsi.length - 1 && state.status !== 'playing'
          ? {
              reason:
                state.status === 'repetition'
                  ? '千日手'
                  : state.status === 'resigned'
                    ? '投了'
                    : undefined,
              winner: state.winner,
            }
          : undefined,
      );
    });
  }

  function runBuiltinWorker(
    sfen: string,
    usi: string,
    budget: number,
    maxDepth: number,
    progress?: (result: DeepResult) => void,
  ): Promise<DeepResult | null> {
    return new Promise((resolve) => {
      let w: Worker | undefined;
      let latest: DeepResult | null = null;
      const finish = () => {
        if (cancelSearch !== finish) return;
        cancelSearch = undefined;
        window.clearTimeout(timer);
        w?.terminate();
        resolve(latest);
      };
      cancelSearch = finish;
      const timer = Number.isFinite(budget) ? window.setTimeout(finish, budget + 1200) : undefined;
      try {
        w = startWorker();
        w.onerror = w.onmessageerror = finish;
        w.onmessage = ({ data }) => {
          if (cancelSearch !== finish) return;
          if (data.result) {
            latest = data.result;
            progress?.(data.result);
          }
          if (data.done || data.result === null) finish();
        };
        w.postMessage({ index: 0, sfen, usi, budget, maxDepth });
      } catch {
        finish();
      }
    });
  }

  async function requestAiMove() {
    if (!isAiTurn()) return;
    stopAi();
    const myEpoch = epoch;
    const pos = Position.newBySFEN(state.sfen);
    if (!pos) return;
    const legal = listLegalMoves(pos);
    if (!legal.length) return;
    renderAll();

    const { budget, depth, pace } = cpuPlan(level().value, timeSel.value, pos.checked, legal);
    const start = performance.now();
    const elapsed = () => ((performance.now() - start) / 1000).toFixed(1) + '秒';
    let progress = '';
    const showTime = () => {
      evalEl.textContent =
        level().selectedOptions[0].text +
        ' · ' +
        elapsed() +
        (budget === Infinity ? ' / 時間上限なし' : budget ? ' / 最大' + budget / 1000 + '秒' : '') +
        progress;
    };
    showTime();
    clock = window.setInterval(showTime, 200);
    const fallbackUsi = legal[0].usi;
    const engineId = watch() ? undefined : hub.activeEngine;
    let engineUsed = activeEngineLabel();
    let result: Evaluation | DeepResult | null = null;

    if (engineId && legal.length > 1) {
      const ctrl = (aiAbort = new AbortController());
      const timeout = window.setTimeout(() => ctrl.abort(), budget + 2000);
      try {
        result = budget
          ? await remoteDeepSearch(
              hub.endpoint,
              engineId,
              state.sfen,
              fallbackUsi,
              budget,
              undefined,
              ctrl.signal,
            )
          : await remoteAnalyze(hub.endpoint, engineId, state.sfen, fallbackUsi, ctrl.signal);
      } catch {
        if (myEpoch !== epoch) return;
        engineUsed = '内蔵AI（ローカルモデル切替）';
        result = null;
      } finally {
        window.clearTimeout(timeout);
        if (aiAbort === ctrl) aiAbort = undefined;
      }
    }

    if (myEpoch !== epoch || !isAiTurn()) return;
    if (!result && budget) {
      engineUsed = engineId ? '内蔵AI（代替）' : '内蔵AI';
      moveNow.hidden = !!engineId;
      result = await runBuiltinWorker(state.sfen, fallbackUsi, budget, depth, (partial) => {
        progress =
          ' · 深さ' + partial.depth + ' / ' + partial.nodes.toLocaleString('ja-JP') + '局面';
        showTime();
      });
    }
    if (myEpoch !== epoch || !isAiTurn()) return;
    const remaining = pace - (performance.now() - start);
    if (!skipPace && remaining > 0) {
      await new Promise<void>((resolve) => {
        const finish = () => {
          window.clearTimeout(timer);
          cancelSearch = undefined;
          resolve();
        };
        const timer = window.setTimeout(finish, remaining);
        cancelSearch = finish;
      });
      if (myEpoch !== epoch || !isAiTurn()) return;
    }
    window.clearInterval(clock);
    const thinkingTime = elapsed();
    const candidate = legal.find((m) => m.usi === result?.best);
    if (!candidate) result = null;
    const chosenMove = candidate ?? quickMove(pos, legal);
    // Search in parallel with the voice. Only the move on the board waits.
    if (!skipPace && queued && (watch() || speechPace.value !== 'free')) {
      await new Promise<void>((resolve) => {
        releaseReply = () => {
          releaseReply = undefined;
          resolve();
        };
        moveNow.hidden = false;
        renderControls();
        evalEl.textContent = '応手決定 · ' + thinkingTime;
      });
      if (myEpoch !== epoch || !isAiTurn()) return;
    }
    moveNow.hidden = true;
    const side = state.turn;
    playMove(chosenMove.usi);
    player.audioEngine.playKomaSnap(chosenMove.promote || !!chosenMove.capturedPieceType);

    if (result) {
      const depthLabel = 'depth' in result ? `深さ${result.depth} / ` : '';
      // score describes the probe move. loss is relative to the moving side.
      const score =
        result.score +
        (chosenMove.usi === fallbackUsi ? 0 : side === Color.BLACK ? result.loss : -result.loss);
      lastEngineNote = `${engineUsed}（${depthLabel}先手視点 ${score > 0 ? '+' : ''}${score}）`;
    } else {
      lastEngineNote =
        legal.length === 1
          ? '応手は1通り'
          : budget
            ? '内蔵AI（簡易探索に切替）'
            : '内蔵AI（1手読み）';
    }
    lastEngineNote += ' · ' + thinkingTime;
    if (running === 'step' || state.status !== 'playing') running = 'paused';
    waiting = running === 'auto';
    renderAll();
    renderCommentary(true);
    if (waiting) {
      // No overlap in spectator mode, even on a very fast machine.
      await speech;
      if (myEpoch !== epoch || !isAiTurn()) return;
      nextTimer = window.setTimeout(() => {
        if (myEpoch === epoch && isAiTurn()) void requestAiMove();
      }, Number(interval.value));
    }
  }

  function pause() {
    stopCommentary();
    if (watch()) {
      pauseWatch();
      renderAll();
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (active && watch() && document.hidden) pause();
  });
  function observe(mode: 'step' | 'auto') {
    if (!watch() || cursor !== null || pendingResume || state.status !== 'playing') return;
    if (running !== 'paused') return pause();
    running = mode;
    void requestAiMove();
  }
  stream.onclick = () => observe('auto');
  single.onclick = () => observe('step');

  function startNewGame(syncFlip = false) {
    leavePosition();
    if (pendingResume) discard();
    state = createPlayState();
    byId<HTMLDetailsElement>('settings').open = true;
    describeMove = createMoveDescriber(state.sfen);
    frames = [];
    renderCommentary();
    lastEngineNote = '';
    if (syncFlip) {
      flip = opponentMode() === 'ai' && humanSide() === Color.WHITE;
    }
    renderAll();
    if (isAiTurn()) void requestAiMove();
  }

  player.addEventListener('sc-play-move', (e) => {
    if (
      !active ||
      state.status !== 'playing' ||
      isAiTurn() ||
      watch() ||
      cursor !== null ||
      hints.previewing()
    )
      return;
    if (pendingResume && !allowRestart()) {
      renderBoard();
      return;
    }
    if (pendingResume) discard();
    const usi = (e as CustomEvent<{ usi: string }>).detail?.usi;
    if (!usi) return;
    try {
      playMove(usi);
    } catch {
      renderAll();
      return;
    }
    renderAll();
    renderCommentary(true);
    if (isAiTurn()) void requestAiMove();
  });

  const allowRestart = () =>
    pendingResume
      ? confirm('保存された対局を削除して新しく始めますか？')
      : state.status !== 'playing' ||
        !state.movesUsi.length ||
        confirm(
          '現在の対局を終了し、' +
            (watch()
              ? 'AI観戦'
              : opponentMode() === 'pvp'
                ? '2人対局'
                : humanSide() === Color.WHITE
                  ? '後手'
                  : '先手') +
            'で新しく始めますか？ 現在の手順は消えます。',
        );
  newBtn.onclick = () => {
    if (allowRestart()) startNewGame(true);
  };

  undoBtn.onclick = () => {
    if (!state.movesUsi.length) return;
    const busy = isAiTurn();
    leavePosition();
    let popCount = 1;
    if (state.status === 'resigned') {
      popCount = 0;
    } else if (opponentMode() === 'ai') {
      if (busy) popCount = 1;
      else if (state.status === 'playing') popCount = Math.min(2, state.movesUsi.length);
      else popCount = state.turn === humanSide() ? Math.min(2, state.movesUsi.length) : 1;
    }
    state = undoPlayMoves(state, popCount);
    rewindCommentary();
    renderCommentary();
    lastEngineNote = '';
    renderAll();
    if (isAiTurn()) void requestAiMove();
  };

  flipBtn.onclick = () => {
    flip = !flip;
    persist();
    renderBoard();
  };

  resignBtn.onclick = () => {
    if (state.status !== 'playing') return;
    stopAi();
    const loser = opponentMode() === 'ai' ? humanSide() : state.turn;
    state = resignPlay(state, loser);
    stopCommentary();
    rewindCommentary();
    renderAll();
    renderCommentary();
  };

  btn('save').onclick = () => {
    const url = URL.createObjectURL(
      new Blob([playKif(state)], { type: 'text/plain;charset=utf-8' }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = 'ShogiCast-' + state.movesUsi.length + '手.kifu';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
  };

  copyUsiBtn.onclick = async () => {
    const usiText = toUsiRecord(state);
    try {
      await navigator.clipboard.writeText(usiText);
      hooks.notify('対局の USI 棋譜をコピーしました。');
    } catch {
      hooks.notify('クリップボードへコピーできませんでした。');
    }
  };

  reviewBtn.onclick = () => {
    if (!state.movesUsi.length) return;
    stopAi();
    const timeline = window.storyStudio.parse(toUsiRecord(state));
    if (state.status === 'resigned') {
      timeline.ending = '投了';
      timeline.winner = state.winner;
    } else if (state.status === 'repetition') timeline.ending = '千日手';
    hooks.onReviewGame(timeline, { persona: style.value as PersonaId, tone: tone.value as Tone });
  };

  openModelsBtn.onclick = hooks.openModels;

  opponentSel.onchange = () => {
    stopCommentary();
    stopAi();
    running = 'paused';
    lastEngineNote = '';
    renderAll();
    renderCommentary();
    if (isAiTurn()) void requestAiMove();
  };

  for (const select of [commentaryMode, style, tone])
    select.onchange = () => {
      tone.disabled = commentaryMode.value.startsWith('brief') || commentaryMode.value === 'off';
      style.disabled = commentaryMode.value === 'off';
      stopCommentary();
      renderCommentary();
    };
  let previousSide = sideSel.value;
  sideSel.onchange = () => {
    if (!allowRestart()) {
      sideSel.value = previousSide;
      return;
    }
    previousSide = sideSel.value;
    startNewGame(true);
  };
  interval.onchange = persist;
  levelSel.onchange =
    whiteLevel.onchange =
    timeSel.onchange =
      () => {
        if (isAiTurn() && !waiting) void requestAiMove();
        else {
          persist();
          renderControls();
        }
      };

  return {
    pause,
    fromRecord(line: string[], mode: OpponentMode = 'ai') {
      let next = createPlayState();
      try {
        for (const usi of line) next = applyPlayMove(next, usi);
      } catch {
        hooks.notify('平手からの手順を再現できませんでした。');
        return false;
      }
      if (next.status !== 'playing') {
        hooks.notify('終局しています。手を戻してからお試しください。');
        return false;
      }
      if (
        (original || state.movesUsi.length || pendingResume) &&
        !confirm('対局画面の手順と一時保存を置き換えて、表示中の局面からAIと対局しますか？')
      )
        return false;
      leavePosition();
      original = undefined;
      if (pendingResume) discard();
      state = next;
      flip = next.turn === Color.WHITE;
      sideSel.value = previousSide = flip ? 'white' : 'black';
      opponentSel.value = mode;
      byId<HTMLDetailsElement>('settings').open = false;
      replaceLine('');
      return true;
    },
    get mode() {
      return opponentMode();
    },
    activate() {
      active = true;
      renderAll();
      renderCommentary();
      if (isAiTurn()) void requestAiMove();
    },
    deactivate() {
      if (!active) return;
      active = false;
      running = 'paused';
      stopCommentary();
      stopAi();
    },
    syncModels() {
      if (!active || watch()) return;
      stopAi();
      stopCommentary();
      lastEngineNote = '';
      renderAll();
      if (isAiTurn()) void requestAiMove();
    },
    isActive() {
      return active;
    },
  };
}
