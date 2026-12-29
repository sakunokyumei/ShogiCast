import { formatMove, Position } from 'tsshogi';
import { createMoveDescriber, describeGame, judgement } from './broadcast';
import {
  drawBroadcastBoardCanvas,
  extractTokenFromPng,
  generateCartridgePng,
} from './cartridge-png';
import { buildCardUrl, decodeCard, extractTokenFromUrl, sanitizePlainText } from './codec';
import { PERSONAS } from './commentary';
import { registerShogiCastElement, type ShogiCastElement } from './element';
import { briefCommentary, studioDialogue } from './live-script';
import { ModelHub } from './model-client';
import { setupModels } from './model-settings';
import { listLegalMoves, suggestAlternativeLine } from './moves';
import { toSpokenShogiJapanese } from './pronunciation';
import { createReview } from './review';
import { PRACTICE_GAMES, PUBLIC_DOMAIN_SAMPLES } from './samples';
import type { Language, NextMoveCard, PersonaId, SanitizedGameTimeline } from './types';
import { exportTeaserVideoBlob } from './video-exporter';
import { startWorker } from './worker-loader';

registerShogiCastElement();

export function initStudioApp(): void {
  const player = document.getElementById('main-card-player') as ShogiCastElement | null;
  if (!player) return;
  player.audioEngine.rejectOnSpeechError = true;

  let currentLang: Language = 'ja';
  let currentTimeline: SanitizedGameTimeline | null = null;
  let activeCard: NextMoveCard = PUBLIC_DOMAIN_SAMPLES[0].card;

  const statusToast = document.getElementById('status-toast') as HTMLElement | null;
  const urlPreview = document.getElementById('share-url-input') as HTMLInputElement | null;
  const urlLenBadge = document.getElementById('url-len-badge') as HTMLElement | null;
  const embedPreview = document.getElementById('embed-code-input') as HTMLInputElement | null;
  const creatorSection = document.getElementById('creator-studio') as HTMLElement | null;

  const kifTextarea = document.getElementById('kif-input') as HTMLTextAreaElement | null;
  const plySlider = document.getElementById('ply-slider') as HTMLInputElement | null;
  const plyLabel = document.getElementById('ply-label') as HTMLElement | null;
  const highlightsRow = document.getElementById('highlights-row') as HTMLElement | null;
  const actualSelect = document.getElementById('actual-move-select') as HTMLSelectElement | null;
  const altSelect = document.getElementById('alt-move-select') as HTMLSelectElement | null;
  const personaSelect = document.getElementById('persona-select') as HTMLSelectElement | null;
  const titleInput = document.getElementById('card-title-input') as HTMLInputElement | null;
  const noteInput = document.getElementById('card-note-input') as HTMLInputElement | null;
  const flipCheckbox = document.getElementById('flip-board-check') as HTMLInputElement | null;

  type AppMode = 'play' | 'review' | 'card';
  let revision = 0;
  let importId = 0;
  let pendingPosition = false;
  let selectedPly: number | undefined;
  const drafts = new Map<number, NextMoveCard>();
  const preview = document.querySelector<HTMLDetailsElement>('#image-preview')!;
  function drawPreview() {
    if (preview.open && !share.hidden)
      drawBroadcastBoardCanvas(
        preview.querySelector('canvas')!.getContext('2d')!,
        1080,
        activeCard,
        { lang: currentLang },
      );
  }
  preview.ontoggle = drawPreview;
  const share = document.querySelector<HTMLElement>('.share-grid')!;
  const errorBox = document.getElementById('import-error')!;
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const publicLink = document.querySelector<HTMLInputElement>('#public-link')!;
  publicLink.parentElement!.hidden = !loopback;
  const button = (id: string) => document.getElementById(id) as HTMLButtonElement;
  function invalidateShare() {
    revision++;
    share.hidden = true;
    if (urlPreview) urlPreview.value = '';
    if (embedPreview) embedPreview.value = '';
    if (urlLenBadge) urlLenBadge.textContent = '';
    for (const id of ['copy-url-btn', 'copy-embed-btn', 'web-share-btn'])
      button(id).disabled = true;
  }
  let toastTimer = 0;
  let original = activeCard;
  let mode: AppMode = 'play';
  const localFile = location.protocol === 'file:';
  const details = document.querySelector<HTMLDetailsElement>('#edit-details');
  const reviewPanel = document.getElementById('review');
  const modeTabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.mode-tab'));
  const modelHub = new ModelHub();
  const workspace = player.closest('main');
  let boardFitFrame = 0;
  function scheduleBoardFit() {
    if (boardFitFrame || !workspace || !player) return;
    boardFitFrame = requestAnimationFrame(() => {
      boardFitFrame = 0;
      if (mode !== 'play' && !document.body.classList.contains('reviewing')) return;
      const grid = player.shadowRoot?.querySelector('.board-grid')?.getBoundingClientRect();
      if (!grid?.height) return;

      const viewport = window.visualViewport;
      const height = viewport?.scale === 1 ? Math.min(viewport.height, innerHeight) : innerHeight;
      // Use the top of the layout in document coordinates. Scrolling a sticky board
      // changes its screen position and should not change the size of the squares.
      const top =
        workspace.getBoundingClientRect().top +
        scrollY +
        Number.parseFloat(getComputedStyle(workspace).paddingTop);
      const playerBounds = player.getBoundingClientRect();
      // Measure both hands with their current contents, including any wrapped rows.
      const singleColumn = innerWidth < 900 && !(innerWidth >= 640 && height <= 500);
      const reserved = singleColumn ? (mode === 'play' ? 110 : 186) : 10;
      const spaceForGrid =
        height -
        (mode === 'review' && singleColumn ? 0 : top) -
        reserved -
        (playerBounds.height - grid.height);
      const fittedGridWidth = Math.max(
        9 * 24,
        Math.floor((spaceForGrid * grid.width) / grid.height),
      );
      const maxWidth = Math.ceil(fittedGridWidth + playerBounds.width - grid.width);
      const value = maxWidth + 'px';
      if (workspace.style.getPropertyValue('--studio-board-width') !== value)
        workspace.style.setProperty('--studio-board-width', value);
    });
  }
  if (typeof ResizeObserver !== 'undefined') {
    const boardObserver = new ResizeObserver(scheduleBoardFit);
    boardObserver.observe(player);
    for (const header of document.querySelectorAll('.topbar, .mode-tabs, #voice-credit'))
      boardObserver.observe(header);
  }
  window.addEventListener('resize', scheduleBoardFit);
  window.visualViewport?.addEventListener('resize', scheduleBoardFit);
  const review = createReview(
    player,
    (index) => {
      if (index !== undefined) {
        loadPlyIntoEditor(index);
        setMode('card');
        player.scrollIntoView({ block: 'start' });
      } else {
        setMode('review');
        creatorSection?.scrollIntoView({ block: 'start' });
      }
    },
    modelHub,
  );
  document.getElementById('preview-btn')?.addEventListener('click', () => player.scrollIntoView());
  if (localFile) {
    for (const field of [urlPreview, embedPreview]) {
      const row = field?.parentElement?.parentElement;
      if (row) row.hidden = true;
    }
    document.getElementById('web-share-btn')?.setAttribute('hidden', '');
    document
      .querySelector('.share-grid')
      ?.append('単体版では復元用PNGを相手に渡して共有できます。');
  }
  const showToast = (msg: string) => {
    if (!statusToast) return;
    statusToast.textContent = msg;
    statusToast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => (statusToast.hidden = true), 5500);
  };

  const syncShareOutputs = async (card: NextMoveCard) => {
    invalidateShare();
    if (pendingPosition || mode !== 'card') return;
    const id = revision;
    try {
      if (player.cardData !== card) player.cardData = card;
      activeCard = player.cardData;
      document
        .querySelectorAll('.sample-chip')
        .forEach((btn, i) =>
          btn.setAttribute(
            'aria-pressed',
            String(!currentTimeline && original === PUBLIC_DOMAIN_SAMPLES[i].card),
          ),
        );
      if (selectedPly !== undefined) drafts.set(selectedPly, activeCard);
      share.hidden = false;
      drawPreview();
      if (localFile) return;
      const base =
        loopback && publicLink.checked
          ? 'https://sakunokyumei.github.io/ShogiCast/'
          : window.location.origin + window.location.pathname;
      const { url, token } = await buildCardUrl(base, card, false);
      if (id !== revision) return;
      for (const key of ['copy-url-btn', 'copy-embed-btn', 'web-share-btn'])
        button(key).disabled = false;
      if (urlPreview) urlPreview.value = url;
      if (urlLenBadge) {
        urlLenBadge.textContent =
          currentLang === 'en' ? `Token: ${token.length} chars` : `圧縮データ: ${token.length}文字`;
      }
      if (embedPreview) {
        embedPreview.value = `<script type="module" src="${new URL('./embed.min.js', base).href}"></script><shogi-cast creator-url="${base}" card="${token}"></shogi-cast>`;
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'URL生成エラー');
    }
  };

  publicLink.onchange = () => void syncShareOutputs(activeCard);
  player.addEventListener('sc-persona', () => {
    if (personaSelect) personaSelect.value = player.cardData.persona;
    void syncShareOutputs(player.cardData);
  });
  const sampleContainer = document.getElementById('sample-list');
  if (sampleContainer) {
    const renderSamples = () => {
      sampleContainer.replaceChildren();
      for (const s of PUBLIC_DOMAIN_SAMPLES) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'sample-chip';
        btn.textContent = currentLang === 'en' ? s.labelEn : s.labelJa;
        btn.title = currentLang === 'en' ? s.eraEn : s.eraJa;
        btn.addEventListener('click', () => {
          openCard(s.card);
          player.scrollIntoView({ block: 'start' });
          if (!localFile) window.history.replaceState(null, '', window.location.pathname);
        });
        sampleContainer.appendChild(btn);
      }
    };
    renderSamples();

    // Language & International Piece toggles
    const langBtn = document.getElementById('toggle-lang-btn');
    langBtn?.addEventListener('click', () => {
      currentLang = currentLang === 'ja' ? 'en' : 'ja';
      player.langMode = currentLang;
      langBtn.textContent = currentLang === 'ja' ? 'カードを英語表示' : 'Card in Japanese';
      renderSamples();
      void syncShareOutputs(player.cardData);
    });
  }

  const intlBtn = document.getElementById('toggle-intl-btn');
  intlBtn?.addEventListener('click', () => {
    player.intlPieces = !player.intlPieces;
    intlBtn.setAttribute('aria-pressed', player.intlPieces ? 'true' : 'false');
  });

  const pauseForSettings = () => {
    if (play.isActive()) play.pause();
    else review.pause();
  };
  const voices = window.storyStudio.setupVoices(player.audioEngine, pauseForSettings, showToast, {
    openModels: () => modelsUi.open(),
    onVoiceOverride: () => modelsUi.onExternalVoiceSelected(),
    sample: (role, tone) => {
      const studio = window.storyStudio;
      const frames = describeGame(studio.parse(PRACTICE_GAMES[0].record));
      return studioDialogue(
        frames,
        frames.map((f, i) => (i === 34 ? studio.analyse(f.sfenBefore!, f.usi) : undefined)),
        35,
        role,
        tone,
      );
    },
  });
  const play = window.storyStudio.createPlay(player, modelHub, {
    createMoveDescriber: (sfen) =>
      createMoveDescriber(sfen, window.storyStudio.createStrategyTracker()),
    judgement,
    studioDialogue,
    briefCommentary,
    toSpokenShogiJapanese,
    startWorker,
    onReviewGame: openTimelineForReview,
    openModels: () => modelsUi.open(),
    notify: showToast,
  });
  document.getElementById('review-continue')!.onclick = () => {
    const line = review.lineAtBoard();
    if (!line) return;
    review.pause();
    if (!play.fromRecord(line)) return;
    setMode('play');
    player.scrollIntoView({ block: 'start' });
  };
  for (const button of document.querySelectorAll<HTMLButtonElement>('#play-drills button')) {
    button.onclick = () => {
      const sample = PRACTICE_GAMES[Number(button.dataset.game)];
      const { positions } = window.storyStudio.parse(sample.record);
      const line = positions
        .slice(0, Number(button.dataset.ply))
        .map((p) => p.nextActualMovesUsi[0]);
      if (play.fromRecord(line, play.mode) && player.getBoundingClientRect().top < -10)
        player.scrollIntoView({ block: 'start' });
    };
  }
  const modelsUi = setupModels(modelHub, player.audioEngine, {
    pause: pauseForSettings,
    refreshVoices: voices.refresh,
    onReviewChange: () => {
      review.onModelsChanged();
      play.syncModels();
    },
    notify: showToast,
  });

  function setMode(next: AppMode) {
    if (next !== 'card') invalidateShare();
    mode = next;
    document.body.dataset.mode = next;
    scheduleBoardFit();
    for (const tab of modeTabs) {
      tab.setAttribute('aria-selected', String(tab.dataset.mode === next));
    }
    if (next === 'play') {
      review.suspend();
      if (reviewPanel) reviewPanel.hidden = true;
      document.body.classList.remove('reviewing');
      play.activate();
      return;
    }
    play.deactivate();
    if (next === 'card') {
      review.suspend();
      if (reviewPanel) reviewPanel.hidden = true;
      document.body.classList.remove('reviewing');
      if (pendingPosition && currentTimeline) {
        player!.showReviewPosition(currentTimeline.initialSfen, undefined, !!flipCheckbox?.checked);
      } else void syncShareOutputs(activeCard);
      return;
    }
    if (reviewPanel?.hidden !== false) {
      player!.cardData = PUBLIC_DOMAIN_SAMPLES[0].card;
    }
  }

  for (const tab of modeTabs) {
    tab.addEventListener('click', () => {
      const target = tab.dataset.mode as AppMode | undefined;
      if (target === 'card' && !reviewPanel?.hidden) {
        review.toCard();
        return;
      }
      if (target === 'card' && currentTimeline?.totalPlies && selectedPly === undefined)
        loadPlyIntoEditor(0);
      if (target) setMode(target);
      if (target === 'review' && reviewPanel?.hidden) kifTextarea?.focus({ preventScroll: true });
    });
  }
  const kokoroBtn = document.getElementById('toggle-kokoro-btn');
  kokoroBtn?.addEventListener('click', async () => {
    if (player.audioEngine.tier === 'kokoro-ai') {
      player.audioEngine.useOsNeuralVoice();
      kokoroBtn.setAttribute('aria-pressed', 'false');
      kokoroBtn.textContent = '🎙️ AI高音質 (Kokoro-82M)';
      showToast('標準のOS内蔵ニューラル音声（通信0MB）に戻しました。');
    } else {
      if (
        !confirm(
          '実験機能です。外部サイトから音声ライブラリと大容量のモデルをダウンロードします。続けますか？',
        )
      )
        return;
      kokoroBtn.setAttribute('disabled', '');
      kokoroBtn.textContent = '⏳ AI音声準備中…';
      const ok = await player.audioEngine.enableKokoroStudioVoice((msg) => showToast(msg));
      if (ok) modelsUi.onExternalVoiceSelected();
      voices.refresh();
      kokoroBtn.removeAttribute('disabled');
      kokoroBtn.setAttribute('aria-pressed', ok ? 'true' : 'false');
      kokoroBtn.textContent = ok ? '🎙️ AI高音質 ON' : '🎙️ AI高音質 (OS音声使用中)';
    }
  });

  // Listen to viral "Create from your game" event from inside <shogi-cast>
  player.addEventListener('sc-open-creator', (e) => {
    e.preventDefault();
    setMode('card');
    creatorSection?.scrollIntoView({ behavior: 'smooth' });
    kifTextarea?.focus();
  });

  // Populate Studio Move Selectors when timeline & ply change
  const loadPlyIntoEditor = (plyIdx: number, presetAlt?: string[]) => {
    if (!currentTimeline) return;
    const entry = currentTimeline.positions[plyIdx];
    if (!entry) return;
    const pos = Position.newBySFEN(entry.sfen);
    if (!pos) return;

    if (plySlider) plySlider.value = String(plyIdx);
    if (plyLabel) {
      plyLabel.textContent = currentTimeline.totalPlies
        ? `${plyIdx + 1}手目の局面（全${currentTimeline.totalPlies}手）`
        : '単独局面';
    }

    const legal = listLegalMoves(pos);
    if (!legal.length) throw new Error('合法手のない局面は出題できません。');

    selectedPly = plyIdx;
    const saved = drafts.get(plyIdx);
    if (saved) {
      openCard(saved, true);
      return;
    }
    const defaultActual = entry.nextActualMovesUsi[0];
    pendingPosition = !defaultActual;
    const autoAltLine = pendingPosition
      ? undefined
      : presetAlt && presetAlt.length > 0
        ? presetAlt
        : suggestAlternativeLine(pos, defaultActual);
    openCard(
      {
        v: 1,
        sfen: entry.sfen,
        ply: currentTimeline.totalPlies ? plyIdx + 1 : currentTimeline.startPly,
        lastMove: entry.lastMoveUsi,
        actual: entry.nextActualMovesUsi,
        alt: autoAltLine,
        persona: personaSelect?.value as PersonaId,
        title: pendingPosition
          ? undefined
          : ((presetAlt
              ? currentTimeline.highlights.find((h) => h.ply === plyIdx + 1)?.reasonJa
              : undefined) ?? plyIdx + 1 + '手目の次の一手'),
        flip: flipCheckbox?.checked,
      },
      true,
    );
  };

  function openCard(card: NextMoveCard, fromGame = false) {
    if (!fromGame) {
      importId++;
      pendingPosition = false;
      selectedPly = undefined;
      drafts.clear();
      review.reset();
      if (details) details.open = false;
      currentTimeline = null;
      document.getElementById('studio-step-2')!.hidden = true;
      highlightsRow?.replaceChildren();
    }
    original = card;
    if (titleInput) titleInput.value = card.title ?? '';
    if (noteInput) noteInput.value = card.note ?? '';
    if (flipCheckbox) flipCheckbox.checked = !!card.flip;
    if (personaSelect) personaSelect.value = card.persona;
    const pos = Position.newBySFEN(card.sfen)!;
    const legal = listLegalMoves(pos);

    const populateSelect = (
      sel: HTMLSelectElement | null,
      selectedUsi: string,
      allowEmpty: boolean,
    ) => {
      if (!sel) return;
      sel.replaceChildren();
      if (allowEmpty) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = '（別案なし）';
        sel.appendChild(opt);
      }
      for (const m of legal) {
        const opt = document.createElement('option');
        opt.value = m.usi;
        opt.textContent = `${formatMove(pos, m)} [${m.usi}]`;
        if (m.usi === selectedUsi) opt.selected = true;
        sel.appendChild(opt);
      }
    };

    populateSelect(actualSelect, card.actual[0], false);
    if (pendingPosition && actualSelect) {
      const empty = new Option('出題する手を選択', '', true, true);
      empty.disabled = true;
      actualSelect.prepend(empty);
      actualSelect.value = '';
    }
    populateSelect(altSelect, card.alt?.[0] ?? '', true);
    activeCard = card;
    if (!fromGame) {
      if (mode !== 'card') setMode('card');
      else void syncShareOutputs(card);
    }
  }

  const rebuildEditorCard = () => {
    if (pendingPosition && !actualSelect?.value) return;
    pendingPosition = false;
    const chosenActual = actualSelect?.value || original.actual[0];
    if (altSelect?.value === chosenActual) altSelect.value = '';
    const chosenAlt = altSelect?.value;
    const line = (usi: string) =>
      [original.actual, original.alt].find((seq) => seq?.[0] === usi) ?? [usi];
    const actual = line(chosenActual);
    const alt = chosenAlt ? line(chosenAlt) : undefined;

    const persona = (personaSelect?.value as PersonaId) || activeCard.persona || 'tv';
    const title = sanitizePlainText(titleInput?.value, 40) || undefined;
    const note = sanitizePlainText(noteInput?.value, 140) || undefined;
    const flip = Boolean(flipCheckbox?.checked);

    const nextCard: NextMoveCard = {
      v: 1,
      sfen: original.sfen,
      ply: original.ply,
      lastMove: original.lastMove,
      actual,
      ...(alt ? { alt } : {}),
      persona,
      ...(title ? { title } : {}),
      ...(note ? { note } : {}),
      ...(flip ? { flip: true } : {}),
    };
    void syncShareOutputs(nextCard);
  };

  window.storyStudio.init((game) => {
    openTimelineForReview(game);
    document.getElementById('review-digest')?.click();
  });
  function openTimelineForReview(
    timeline: SanitizedGameTimeline,
    preset?: Parameters<typeof review.load>[1],
  ) {
    importId++;
    invalidateShare();
    review.reset();
    errorBox.hidden = true;
    errorBox.replaceChildren();
    selectedPly = undefined;
    drafts.clear();
    pendingPosition = false;
    activeCard = original = PUBLIC_DOMAIN_SAMPLES[0].card;
    player!.cardData = activeCard;
    actualSelect?.replaceChildren();
    altSelect?.replaceChildren();
    if (flipCheckbox) flipCheckbox.checked = false;
    if (plyLabel) plyLabel.textContent = '';
    if (plySlider) {
      plySlider.value = '0';
      plySlider.parentElement!.hidden = !timeline.totalPlies;
    }
    currentTimeline = timeline;
    if (kifTextarea) kifTextarea.value = '';
    if (noteInput) noteInput.value = '';
    if (titleInput) titleInput.value = '';
    if (!localFile) history.replaceState(null, '', location.pathname);
    if (details) details.open = !timeline.totalPlies;

    const editorControls = document.getElementById('studio-step-2');
    if (editorControls) editorControls.hidden = false;

    if (plySlider) {
      plySlider.max = String(Math.max(0, timeline.totalPlies - 1));
    }

    if (highlightsRow) {
      highlightsRow.replaceChildren();
      highlightsRow.parentElement!.hidden = !timeline.highlights.length;
      timeline.highlights.forEach((hl, i) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'highlight-chip';
        btn.textContent = `★候補${i + 1}: ${hl.ply}手目（${hl.reasonJa}）`;
        btn.addEventListener('click', () => {
          loadPlyIntoEditor(hl.ply - 1, hl.alt);
          setMode('card');
        });
        highlightsRow.appendChild(btn);
      });
    }

    if (!timeline.totalPlies) {
      loadPlyIntoEditor(0);
      setMode('card');
      actualSelect?.focus();
      return;
    }

    setMode('review');
    review.load(timeline, preset);
  }

  kifTextarea?.addEventListener('input', () => {
    errorBox.hidden = true;
    errorBox.replaceChildren();
    importId++;
  });
  function importError(error: unknown) {
    const message = error instanceof Error ? error.message : '棋譜を読み込めませんでした。';
    errorBox.textContent = message;
    if (
      error instanceof Error &&
      'prefix' in error &&
      typeof error.prefix === 'string' &&
      'plies' in error &&
      error.plies
    ) {
      const prefix = error.prefix;
      const partial = document.createElement('button');
      partial.type = 'button';
      partial.className = 'pill-btn';
      partial.textContent = error.plies + '手目までを開く';
      partial.onclick = () => handleParseGameInput(prefix);
      errorBox.append(partial);
    }
    errorBox.hidden = false;
    showToast(message);
  }
  const handleParseGameInput = (input: string | ArrayBuffer) => {
    try {
      const timeline = window.storyStudio.parse(input);
      if (!timeline.totalPlies && !listLegalMoves(Position.newBySFEN(timeline.initialSfen)!).length)
        throw new Error('合法手のない局面は出題できません。');
      openTimelineForReview(timeline);
      if (!timeline.totalPlies) showToast('単独の局面を読み込みました。本譜の手を選んでください。');
      else if (statusToast) statusToast.hidden = true;
    } catch (err) {
      importError(err);
    }
  };

  document.getElementById('parse-kif-btn')?.addEventListener('click', () => {
    if (kifTextarea?.value.trim()) {
      handleParseGameInput(kifTextarea.value);
    } else {
      importError(Error('棋譜テキストを貼り付けてください。'));
    }
  });

  const sample = document.getElementById('practice-game') as HTMLSelectElement;
  for (const game of PRACTICE_GAMES) sample.add(new Option(game.title));
  document.getElementById('load-sample-kif-btn')?.addEventListener('click', () => {
    if (kifTextarea) {
      kifTextarea.value = PRACTICE_GAMES[sample.selectedIndex].record.trim();
      handleParseGameInput(kifTextarea.value);
    }
  });

  // File input: supports BOTH .kif/.ki2/.csa/.jkf AND Cartridge .png restoration!
  const fileInput = document.getElementById('record-file-input') as HTMLInputElement | null;
  button('open-record').onclick = () => fileInput?.click();
  const handleFile = async (file: File, id: number) => {
    const buf = await file.arrayBuffer();
    if (id !== importId) return;
    const bytes = new Uint8Array(buf);
    const pngToken = extractTokenFromPng(bytes);
    if (pngToken) {
      const restored = await decodeCard(pngToken);
      if (id !== importId) return;
      errorBox.hidden = true;
      if (!localFile) history.replaceState(null, '', location.pathname);
      openCard(restored);
      showToast('カートリッジPNG画像から対話型カードと解説を完全復元しました！');
      player.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    if (file.name.toLowerCase().endsWith('.png') || file.type === 'image/png')
      throw new Error('カード情報を復元できません。再圧縮前のPNGを選んでください。');
    handleParseGameInput(buf);
  };

  const importFile = async (file: File) => {
    try {
      if (file.size > 8 * 1024 * 1024) throw new Error('8 MB 以下のファイルを選んでください。');
      await handleFile(file, ++importId);
    } catch (error) {
      importError(error);
    } finally {
      if (fileInput) fileInput.value = '';
    }
  };

  fileInput?.addEventListener('change', () => {
    const f = fileInput.files?.[0];
    if (f) void importFile(f);
  });

  // Global Drag & Drop for Cartridge PNG or KIF file anywhere on the page!
  window.addEventListener('dragover', (e) => {
    e.preventDefault();
  });
  window.addEventListener('drop', (e) => {
    const f = e.dataTransfer?.files?.[0];
    if (f) {
      e.preventDefault();
      void importFile(f);
    }
  });

  plySlider?.addEventListener('input', () => {
    loadPlyIntoEditor(Number(plySlider.value));
    if (mode !== 'card') setMode('card');
    else void syncShareOutputs(activeCard);
  });

  for (const el of [actualSelect, altSelect, personaSelect, titleInput, noteInput, flipCheckbox]) {
    el?.addEventListener('change', () => rebuildEditorCard());
  }
  noteInput?.addEventListener('input', () => rebuildEditorCard());
  titleInput?.addEventListener('input', () => rebuildEditorCard());

  // Populate Persona dropdown
  if (personaSelect) {
    for (const pId of ['tv', 'study', 'hot', 'class'] as PersonaId[]) {
      const opt = document.createElement('option');
      opt.value = pId;
      opt.textContent = PERSONAS[pId].nameJa;
      personaSelect.appendChild(opt);
    }
  }

  for (const [button, field] of [
    ['copy-url-btn', urlPreview],
    ['copy-embed-btn', embedPreview],
  ] as const) {
    document.getElementById(button)?.addEventListener('click', async () => {
      if (!field?.value) return;
      try {
        await navigator.clipboard.writeText(field.value);
        showToast('コピーしました。');
      } catch {
        field.select();
        showToast('自動コピーできませんでした。選択中の文字列をコピーしてください。');
      }
    });
  }

  document.getElementById('download-png-btn')?.addEventListener('click', async () => {
    try {
      if (share.hidden) return;
      const id = revision;
      const { blob } = await generateCartridgePng(activeCard, currentLang);
      if (revision !== id) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `shogi-cast-${activeCard.ply ?? 'card'}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      showToast('局面データ埋め込み済みの「カートリッジPNG」を保存しました！');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'PNG生成エラー');
    }
  });

  document.getElementById('web-share-btn')?.addEventListener('click', async () => {
    try {
      const id = revision;
      const url = urlPreview?.value;
      if (share.hidden || !url) return;
      if (
        loopback &&
        !publicLink.checked &&
        !confirm('このURLはこのPC専用です。別の端末には復元用PNGを渡してください。続けますか？')
      )
        return;
      const { blob } = await generateCartridgePng(activeCard, currentLang);
      if (revision !== id) return;
      const file = new File([blob], 'shogi-cast.png', { type: 'image/png' });
      const text = activeCard.title
        ? `${activeCard.title}｜この局面、あなたならどう指す？ #将棋 #次の一手`
        : 'この局面、あなたならどう指す？（リンク先で駒を動かして大盤解説を再生） #将棋 #次の一手';

      const nav = navigator as Navigator & { canShare?: (data?: ShareData) => boolean };
      if (typeof nav.share === 'function') {
        if (nav.canShare?.({ files: [file] })) {
          await nav.share({ title: 'ShogiCast', text, url, files: [file] });
        } else {
          await nav.share({ title: 'ShogiCast', text, url });
        }
        showToast('共有シートを開きました。');
      } else {
        await navigator.clipboard.writeText(`${text}\n${url}`);
        showToast('投稿テキストとURLをクリップボードにコピーしました！');
      }
    } catch {
      showToast('共有を中止しました。URLコピーも利用できます。');
    }
  });

  document.getElementById('export-video-btn')?.addEventListener('click', async () => {
    const btn = document.getElementById('export-video-btn') as HTMLButtonElement | null;
    if (share.hidden) return;
    const id = revision;
    if (btn) btn.disabled = true;
    try {
      showToast('駒音付きの4秒ティザー動画をブラウザ内で録画生成中…（約4秒お待ちください）');
      const { blob, ext } = await exportTeaserVideoBlob(
        activeCard,
        player.audioEngine,
        currentLang,
      );
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      if (id !== revision) {
        URL.revokeObjectURL(a.href);
        return;
      }
      a.download = `shogi-teaser-${activeCard.ply ?? 'clip'}.${ext}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      showToast(`短尺ティザー動画 (.${ext}) を保存しました！SNS投稿にご利用いただけます。`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '動画生成エラー');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  // Initial URL hydration (`#c=...` or `?c=...` or `#create=1`)
  const hydrateFromLocation = async () => {
    const token = extractTokenFromUrl(window.location);
    if (token) {
      try {
        const id = ++importId;
        const card = await decodeCard(token);
        if (id !== importId) return;
        openCard(card);
        return;
      } catch {
        showToast('URLを読み込めなかったため、練習問題を表示しています。');
        openCard(PUBLIC_DOMAIN_SAMPLES[0].card);
        return;
      }
    }
    if (window.location.hash.includes('create=1')) {
      openCard(PUBLIC_DOMAIN_SAMPLES[0].card);
      creatorSection?.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    setMode('play');
  };

  window.addEventListener('hashchange', hydrateFromLocation);

  openCard(activeCard, true);
  button('review-open').addEventListener('click', () => setMode('review'), { capture: true });
  void hydrateFromLocation();
  const query = new URLSearchParams(location.search);
  const modelServerParam = query.get('model-server');
  if (modelServerParam) {
    // A launch link is a one-time request. Reload must respect a later disconnect.
    query.delete('model-server');
    const url = new URL(location.href);
    url.search = query.toString();
    if (!localFile) history.replaceState(history.state, '', url);
    void modelsUi.connect(modelServerParam, false);
  } else if (modelHub.shouldAutoConnect()) {
    void modelsUi.refresh();
  }
  if (location.hostname === '127.0.0.1' && query.get('voicevox') === '1') {
    void voices.connect();
  }
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initStudioApp);
  } else {
    initStudioApp();
  }
}
