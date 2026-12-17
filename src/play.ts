import { Color, Position } from 'tsshogi';
import type { Evaluation } from './analysis';
import { createMoveDescriber, type Frame } from './broadcast';
import type { DeepResult } from './deep-search';
import type { ShogiCastElement } from './element';
import { type ModelHub, remoteAnalyze, remoteDeepSearch } from './model-client';
import { listLegalMoves } from './moves';
import {
  applyPlayMove,
  createPlayState,
  type PlayState,
  resignPlay,
  toUsiRecord,
  undoPlayMoves,
} from './play-state';
import { parseAndSanitizeGame } from './sanitizer';
import { studioDialogue } from './studio-dialogue';
import type { SanitizedGameTimeline } from './types';
import { startWorker } from './worker-loader';

type OpponentMode = 'ai' | 'pvp';
type AiLevel = 'entry' | 'easy' | 'medium' | 'hard';

const LEVEL_BUDGET: Record<AiLevel, number> = {
  entry: 0,
  easy: 500,
  medium: 1500,
  hard: 3000,
};

/**
 * Coordinates interactive Hirate Play Mode against the built-in engine,
 * a connected shogicast/v1 local model, or a second human on one board.
 */
export function createPlay(
  player: ShogiCastElement,
  hub: ModelHub,
  hooks: {
    onReviewGame: (timeline: SanitizedGameTimeline) => void;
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
  const newBtn = byId<HTMLButtonElement>('new');
  const undoBtn = byId<HTMLButtonElement>('undo');
  const flipBtn = byId<HTMLButtonElement>('flip');
  const resignBtn = byId<HTMLButtonElement>('resign');
  const copyUsiBtn = byId<HTMLButtonElement>('copy-usi');
  const reviewBtn = byId<HTMLButtonElement>('review');
  const openModelsBtn = byId<HTMLButtonElement>('open-models');
  const movesEl = byId('moves');
  const commentaryMode = byId<HTMLSelectElement>('commentary');
  const caption = byId('caption');
  const audio = player.audioEngine;

  let state: PlayState = createPlayState();
  let describeMove = createMoveDescriber(state.sfen);
  let frames: Frame[] = [];
  let active = false;
  let flip = false;
  let epoch = 0;
  let worker: Worker | undefined;
  let aiAbort: AbortController | undefined;
  let lastEngineNote = '';

  const opponentMode = (): OpponentMode => (opponentSel.value === 'pvp' ? 'pvp' : 'ai');
  const humanSide = (): Color => (sideSel.value === 'white' ? Color.WHITE : Color.BLACK);
  const aiLevel = (): AiLevel => (levelSel.value as AiLevel) || 'easy';
  const isAiTurn = () =>
    active && opponentMode() === 'ai' && state.status === 'playing' && state.turn !== humanSide();

  function activeEngineLabel(): string {
    const id = hub.activeEngine;
    if (!id) return '内蔵AI';
    return hub.models.find((m) => m.id === id)?.name ?? id;
  }

  function stopAi() {
    epoch++;
    worker?.terminate();
    worker = undefined;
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
    levelSel.parentElement!.hidden = pvp;
    const aiBusy = isAiTurn();
    const plies = state.movesUsi.length;

    undoBtn.disabled = !plies;
    resignBtn.disabled = state.status !== 'playing';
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

  function renderAll() {
    renderBoard();
    renderControls();
  }

  function renderCommentary(speak = false) {
    const mode = commentaryMode.value;
    caption.hidden = mode === 'off';
    caption.replaceChildren();
    if (mode === 'off') return;
    const lines = studioDialogue(frames, [], frames.length, player.cardData.persona, 'live');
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
    if (speak && mode === 'audio' && audio.hasVoice('ja')) {
      player.removeAttribute('muted');
      void audio.speakDialogue(lines, 'ja').catch(() => {});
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
    state = next;
  }

  function rewindCommentary() {
    const timeline = parseAndSanitizeGame(toUsiRecord(state));
    describeMove = createMoveDescriber(timeline.initialSfen);
    frames = timeline.positions
      .slice(0, -1)
      .map((entry, i) => describeMove(entry, timeline.positions[i + 1].sfen));
  }

  function runBuiltinWorker(
    sfen: string,
    usi: string,
    budget: number,
    myEpoch: number,
  ): Promise<Evaluation | DeepResult | null> {
    return new Promise((resolve) => {
      try {
        const w = (worker = startWorker());
        let latest: Evaluation | DeepResult | null = null;
        w.onerror = () => {
          if (worker === w) {
            w.terminate();
            worker = undefined;
          }
          resolve(latest);
        };
        w.onmessage = ({
          data,
        }: MessageEvent<{
          index: number;
          result?: Evaluation | DeepResult | null;
          done?: true;
        }>) => {
          if (myEpoch !== epoch || worker !== w) {
            w.terminate();
            resolve(null);
            return;
          }
          if (data.result) latest = data.result;
          if (!budget || data.done || data.result === null) {
            w.terminate();
            worker = undefined;
            resolve(latest);
          }
        };
        w.postMessage(budget ? { index: 0, sfen, usi, budget } : { index: 0, sfen, usi });
      } catch {
        resolve(null);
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

    const budget = LEVEL_BUDGET[aiLevel()];
    const fallbackUsi = legal[0].usi;
    const engineId = hub.activeEngine;
    let engineUsed = activeEngineLabel();
    let result: Evaluation | DeepResult | null = null;

    if (engineId) {
      const ctrl = (aiAbort = new AbortController());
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
        if (myEpoch !== epoch || ctrl.signal.aborted) return;
        engineUsed = '内蔵AI（ローカルモデル切替）';
        result = null;
      } finally {
        if (aiAbort === ctrl) aiAbort = undefined;
      }
    }

    if (myEpoch !== epoch || !isAiTurn()) return;
    if (!result) {
      result = await runBuiltinWorker(state.sfen, fallbackUsi, budget, myEpoch);
    }
    if (myEpoch !== epoch || !isAiTurn()) return;

    const chosenMove = (result?.best && legal.find((m) => m.usi === result.best)) || legal[0];
    playMove(chosenMove.usi);
    player.audioEngine.playKomaSnap(chosenMove.promote || !!chosenMove.capturedPieceType);

    if (result) {
      const depthLabel = 'depth' in result ? `深さ${result.depth} / ` : '';
      lastEngineNote = `${engineUsed}（${depthLabel}評価 ${result.score > 0 ? '+' : ''}${result.score}）`;
    } else {
      lastEngineNote = `対戦相手: ${engineUsed}`;
    }
    renderAll();
    renderCommentary(true);
  }

  function startNewGame(syncFlip = false) {
    stopAi();
    state = createPlayState();
    describeMove = createMoveDescriber(state.sfen);
    frames = [];
    audio.stopSpeech();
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

  newBtn.onclick = () => startNewGame(true);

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
    audio.stopSpeech();
    rewindCommentary();
    renderCommentary();
    lastEngineNote = '';
    renderAll();
    if (isAiTurn()) void requestAiMove();
  };

  flipBtn.onclick = () => {
    flip = !flip;
    renderBoard();
  };

  resignBtn.onclick = () => {
    if (state.status !== 'playing') return;
    stopAi();
    const loser = opponentMode() === 'ai' ? humanSide() : state.turn;
    state = resignPlay(state, loser);
    audio.stopSpeech();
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
    const timeline = parseAndSanitizeGame(toUsiRecord(state));
    if (state.status === 'resigned' && state.winner) {
      timeline.ending =
        state.winner === Color.WHITE
          ? '先手の投了で、後手の勝ちです。'
          : '後手の投了で、先手の勝ちです。';
    } else if (state.status === 'checkmate' && state.winner) {
      timeline.ending =
        state.winner === Color.BLACK ? '詰みで先手の勝ちです。' : '詰みで後手の勝ちです。';
    } else if (state.status === 'repetition') {
      timeline.ending = '千日手（同一局面4回）です。';
    }
    hooks.onReviewGame(timeline);
  };

  openModelsBtn.onclick = hooks.openModels;

  opponentSel.onchange = () => {
    stopAi();
    if (opponentMode() === 'ai' && isAiTurn()) {
      renderAll();
      void requestAiMove();
    } else {
      renderAll();
    }
  };

  commentaryMode.onchange = () => {
    audio.stopSpeech();
    renderCommentary();
  };
  sideSel.onchange = () => startNewGame(true);
  levelSel.onchange = () => renderControls();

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
      audio.stopSpeech();
      stopAi();
    },
    syncModels() {
      if (!active) return;
      renderControls();
    },
    isActive() {
      return active;
    },
  };
}
