import { Color, Position } from 'tsshogi';
import type { Evaluation } from './analysis';
import { createMoveDescriber, type Frame } from './broadcast';
import type { DeepResult } from './deep-search';
import type { ShogiCastElement } from './element';
import { type ModelHub, remoteAnalyze, remoteDeepSearch } from './model-client';
import { listLegalMoves } from './moves';
import { cpuPlan, quickMove } from './play-cpu';
import {
  applyPlayMove,
  createPlayState,
  type PlayState,
  resignPlay,
  toUsiRecord,
  undoPlayMoves,
} from './play-state';
import { toSpokenShogiJapanese } from './pronunciation';

import { briefCommentary, studioDialogue, type Tone } from './studio-dialogue';
import type { DialogueLine, PersonaId, SanitizedGameTimeline } from './types';
import { startWorker } from './worker-loader';

type OpponentMode = 'ai' | 'pvp';
/**
 * Coordinates interactive Hirate Play Mode against the built-in engine,
 * a connected shogicast/v1 local model, or a second human on one board.
 */
export function createPlay(
  player: ShogiCastElement,
  hub: ModelHub,
  hooks: {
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
  const style = byId<HTMLSelectElement>('style');
  const tone = byId<HTMLSelectElement>('tone');
  style.value = player.cardData.persona;
  const caption = byId('caption');
  const audio = player.audioEngine;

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

  const opponentMode = (): OpponentMode => (opponentSel.value === 'pvp' ? 'pvp' : 'ai');
  const humanSide = (): Color => (sideSel.value === 'white' ? Color.WHITE : Color.BLACK);
  const isAiTurn = () =>
    active && opponentMode() === 'ai' && state.status === 'playing' && state.turn !== humanSide();

  function activeEngineLabel(): string {
    const id = hub.activeEngine;
    if (!id) return '内蔵AI';
    return hub.models.find((m) => m.id === id)?.name ?? id;
  }

  function stopAi() {
    epoch++;
    window.clearInterval(clock);
    cancelSearch?.();
    aiAbort?.abort();
    aiAbort = undefined;
  }

  function renderBoard() {
    if (!active) return;
    const interactive = state.status === 'playing' && !isAiTurn();
    player.showPlayPosition(state.sfen, state.lastMove, flip, interactive);
  }

  function renderControls() {
    const pvp = opponentMode() === 'pvp';
    sideSel.parentElement!.hidden = pvp;
    byId('cpu').hidden = pvp;
    const aiBusy = isAiTurn();
    const plies = state.movesUsi.length;

    undoBtn.disabled =
      !plies || (!pvp && humanSide() === Color.WHITE && plies === 1 && state.status === 'playing');
    resignBtn.disabled = !plies || state.status !== 'playing';
    reviewBtn.disabled = !plies;
    copyUsiBtn.disabled = !plies;

    const sideText = state.turn === Color.BLACK ? '▲先手' : '△後手';
    if (state.status === 'checkmate') {
      const winnerText = state.winner === Color.BLACK ? '▲先手' : '△後手';
      statusEl.textContent = `詰み · ${winnerText}の勝ち（${plies}手）`;
    } else if (state.status === 'repetition') {
      statusEl.textContent = `千日手 · 同一局面4回（${plies}手）`;
    } else if (state.status === 'resigned') {
      const winnerText = state.winner === Color.BLACK ? '▲先手' : '△後手';
      statusEl.textContent = `投了 · ${winnerText}の勝ち（${plies}手）`;
    } else if (aiBusy) {
      statusEl.textContent = `🤔 ${activeEngineLabel()} が思考中…（${plies + 1}手目 ${sideText}）`;
    } else if (pvp) {
      statusEl.textContent = `${plies}手完了 · 次は ${sideText}番`;
    } else {
      statusEl.textContent = `${plies}手完了 · あなたの番（${sideText}）`;
    }

    evalEl.textContent = pvp
      ? '自由対局（2人交互 / 検討盤）'
      : lastEngineNote || `対戦相手: ${activeEngineLabel()}`;

    movesEl.replaceChildren();
    if (!state.movesJa.length) {
      const empty = document.createElement('span');
      empty.className = 'play-moves-empty';
      empty.textContent = '初手をお待ちしています（盤面の駒を選んで指してください）';
      movesEl.append(empty);
    } else {
      state.movesJa.forEach((text, i) => {
        const item = document.createElement('span');
        item.className = 'play-move-item';
        if (i === state.movesJa.length - 1) item.dataset.current = 'true';
        item.textContent = `${i + 1} ${text}`;
        movesEl.append(item);
      });
      movesEl.scrollTop = movesEl.scrollHeight;
    }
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
    if (!state.movesUsi.length || state.status !== 'playing') {
      discard();
      return;
    }
    try {
      sessionStorage.setItem(
        saveKey,
        JSON.stringify({
          moves: state.movesUsi,
          side: sideSel.value,
          opponent: opponentMode(),
          level: levelSel.value,
          time: timeSel.value,
          flip,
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
  };
  byId('discard').onclick = () => {
    remember.checked = false;
    discard();
  };
  byId('restore').onclick = () => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(saveKey) ?? 'null');
      if (!Array.isArray(saved?.moves) || !saved.moves.length) throw Error();
      let next = createPlayState();
      for (const usi of saved.moves) next = applyPlayMove(next, usi);
      if (next.status !== 'playing') throw Error();
      stopAi();
      stopCommentary();
      state = next;
      sideSel.value = previousSide = saved.side;
      opponentSel.value = saved.opponent;
      levelSel.value = saved.level;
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
      hooks.notify('対局を復元できませんでした。');
    }
  };
  window.addEventListener('beforeunload', (event) => {
    if (!remember.checked && state.movesUsi.length && state.status === 'playing') {
      event.preventDefault();
      event.returnValue = true;
    }
  });
  function renderAll() {
    persist();
    renderBoard();
    renderControls();
  }

  let speechEpoch = 0;
  let speech = Promise.resolve();
  let queued = 0;
  function stopCommentary() {
    speechEpoch++;
    speech = Promise.resolve();
    queued = 0;
    skip.hidden = true;
    audio.stopSpeech();
  }
  skip.onclick = stopCommentary;

  async function narrate(lines: DialogueLine[], move: string, ticket: number) {
    if (ticket !== speechEpoch) return;
    if (!(await audio.ready('ja'))) {
      if (ticket === speechEpoch) hooks.notify('日本語の音声が見つかりません。字幕で実況します。');
      return;
    }
    if (ticket !== speechEpoch) return;
    const first = lines[0];
    await audio.speakDialogue([
      {
        ...first,
        text: move,
        speechText: toSpokenShogiJapanese(move + '。'),
        pauseMs: 0,
      },
    ]);
    if (ticket !== speechEpoch) return;
    const rest = lines.slice(1);
    const text = first.text.replace(/^\d+手目、[^。]+。/, '');
    if (text) rest.unshift({ ...first, text, speechText: toSpokenShogiJapanese(text) });
    if (rest.length) await audio.speakDialogue(rest);
  }

  function renderCommentary(speak = false) {
    const mode = commentaryMode.value;
    caption.hidden = mode === 'off';
    caption.replaceChildren();
    if (mode === 'off') return;
    const role = style.value as PersonaId;
    const lines =
      mode.startsWith('brief') && frames.length
        ? [briefCommentary(frames.at(-1)!, frames.length, role, undefined, frames)]
        : studioDialogue(frames, [], frames.length, role, tone.value as Tone);
    if (!lines.length) {
      caption.textContent = '着手すると、直前の一手を解説します。';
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
    if (speak && mode.endsWith('audio')) {
      player.removeAttribute('muted');
      const move = frames.at(-1)!.move;
      const ticket = speechEpoch;
      queued++;
      skip.hidden = false;
      speech = speech
        .then(() => narrate(lines, move, ticket))
        .catch(() => {
          if (ticket === speechEpoch)
            hooks.notify('読み上げに失敗しました。音声設定を確認してください。');
        })
        .finally(() => {
          if (ticket === speechEpoch && --queued === 0) skip.hidden = true;
        });
    }
  }

  function playMove(usi: string) {
    const next = applyPlayMove(state, usi);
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
    const timeline = window.storyStudio.parse(toUsiRecord(state));
    describeMove = createMoveDescriber(timeline.initialSfen);
    frames = timeline.positions
      .slice(0, -1)
      .map((entry, i) => describeMove(entry, timeline.positions[i + 1].sfen));
  }

  function runBuiltinWorker(
    sfen: string,
    usi: string,
    budget: number,
    maxDepth: number,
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
      const timer = window.setTimeout(finish, budget + 1200);
      try {
        w = startWorker();
        w.onerror = w.onmessageerror = finish;
        w.onmessage = ({ data }) => {
          if (data.result) latest = data.result;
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

    const { budget, depth, pace } = cpuPlan(levelSel.value, timeSel.value, pos.checked, legal);
    const start = performance.now();
    const elapsed = () => ((performance.now() - start) / 1000).toFixed(1) + '秒';
    const showTime = () => {
      evalEl.textContent =
        levelSel.selectedOptions[0].text +
        ' · ' +
        elapsed() +
        (budget ? ' / 最大' + budget / 1000 + '秒' : '');
    };
    showTime();
    clock = window.setInterval(showTime, 200);
    const fallbackUsi = legal[0].usi;
    const engineId = hub.activeEngine;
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
      result = await runBuiltinWorker(state.sfen, fallbackUsi, budget, depth);
    }
    if (myEpoch !== epoch || !isAiTurn()) return;
    const remaining = pace - (performance.now() - start);
    if (remaining > 0) {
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
    const chosenMove = legal.find((m) => m.usi === result?.best) ?? quickMove(pos, legal);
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
    lastEngineNote += ' · ' + elapsed();
    renderAll();
    renderCommentary(true);
  }

  function startNewGame(syncFlip = false) {
    stopAi();
    if (pendingResume) discard();
    state = createPlayState();
    byId<HTMLDetailsElement>('settings').open = true;
    describeMove = createMoveDescriber(state.sfen);
    frames = [];
    stopCommentary();
    renderCommentary();
    lastEngineNote = '';
    if (syncFlip) {
      flip = opponentMode() === 'ai' && humanSide() === Color.WHITE;
    }
    renderAll();
    if (isAiTurn()) void requestAiMove();
  }

  player.addEventListener('sc-play-move', (e) => {
    if (!active || state.status !== 'playing' || isAiTurn()) return;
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
            (opponentMode() === 'pvp' ? '2人対局' : humanSide() === Color.WHITE ? '後手' : '先手') +
            'で新しく始めますか？ 現在の手順は消えます。',
        );
  newBtn.onclick = () => {
    if (allowRestart()) startNewGame(true);
  };

  undoBtn.onclick = () => {
    if (!state.movesUsi.length) return;
    const busy = isAiTurn();
    stopAi();
    let popCount = 1;
    if (state.status === 'resigned') {
      popCount = 0;
    } else if (opponentMode() === 'ai') {
      if (busy) popCount = 1;
      else if (state.status === 'playing') popCount = Math.min(2, state.movesUsi.length);
      else popCount = state.turn === humanSide() ? Math.min(2, state.movesUsi.length) : 1;
    }
    state = undoPlayMoves(state, popCount);
    stopCommentary();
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
    renderAll();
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
    if (opponentMode() === 'ai' && isAiTurn()) {
      renderAll();
      void requestAiMove();
    } else {
      renderAll();
    }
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
  levelSel.onchange = timeSel.onchange = () => {
    if (isAiTurn()) void requestAiMove();
    else {
      persist();
      renderControls();
    }
  };

  return {
    activate() {
      active = true;
      renderAll();
      renderCommentary();
      if (isAiTurn()) void requestAiMove();
    },
    deactivate() {
      if (!active) return;
      active = false;
      stopCommentary();
      stopAi();
    },
    syncModels() {
      if (!active) return;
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
