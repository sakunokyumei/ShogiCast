import type { ShogiBroadcastAudio } from './audio';
import { type ModelHub, remoteTts } from './model-client';
import type { ShogiCastModel } from './model-protocol';

export function setupModels(
  hub: ModelHub,
  audio: ShogiBroadcastAudio,
  hooks: {
    pause: () => void;
    refreshVoices: () => void;
    onReviewChange: () => void;
    notify: (msg: string) => void;
  },
) {
  const byId = <T extends HTMLElement = HTMLElement>(id: string) =>
    document.getElementById(id) as T;
  const el = <T extends HTMLElement = HTMLElement>(id: string) => byId<T>('model-' + id);
  const dialog = el<HTMLDialogElement>('dialog');
  const form = el<HTMLFormElement>('form');
  const openBtn = el<HTMLButtonElement>('settings');
  const closeBtn = el<HTMLButtonElement>('close');
  const statusEl = el('status');
  const endpointInput = el<HTMLInputElement>('endpoint');
  const presetsBox = el('presets');
  const connectBtn = el<HTMLButtonElement>('connect');
  const disconnectBtn = el<HTMLButtonElement>('disconnect');
  const selectorsBox = el('selectors');
  const engineSel = el<HTMLSelectElement>('engine');
  const commentarySel = el<HTMLSelectElement>('commentary');
  const ttsSel = el<HTMLSelectElement>('tts');
  const ttsPreviewBtn = el<HTMLButtonElement>('tts-preview');
  const reviewSummary = byId('review-model-summary');
  const reviewEngineWrap = byId('review-engine-wrap');
  const reviewEngineSel = byId<HTMLSelectElement>('review-engine-select');
  const reviewCommWrap = byId('review-commentary-wrap');
  const reviewCommSel = byId<HTMLSelectElement>('review-commentary-select');
  const reviewOpenBtn = byId<HTMLButtonElement>('review-open-models');

  let audition = false;
  let originalMute = false;
  let serial = 0;

  function stopPreview() {
    if (!audition) return;
    serial++;
    audio.stopSpeech();
    audio.muted = originalMute;
    audition = false;
    ttsPreviewBtn.textContent = '音声モデルを試聴';
  }

  function syncTts() {
    stopPreview();
    const ttsId = hub.activeTts;
    if (ttsId) {
      const model = hub.modelsFor('tts').find((m) => m.id === ttsId);
      const voices = model?.voices ?? [];
      const commentatorVoice = voices.find((v) => v.role === 'commentator')?.id ?? voices[0]?.id;
      const listenerVoice = voices.find((v) => v.role === 'listener')?.id ?? voices[0]?.id;
      audio.useExternalTts(
        (line, signal) =>
          remoteTts(
            hub.endpoint,
            ttsId,
            line,
            line.role === 'listener' ? listenerVoice : commentatorVoice,
            signal,
          ),
        'ローカル音声 · ' + (model?.name ?? ttsId),
      );
      hooks.refreshVoices();
      return;
    }
    if (audio.tier === 'local-model') {
      audio.useOsNeuralVoice();
      hooks.refreshVoices();
    }
  }

  function populate(
    sel: HTMLSelectElement,
    models: ShogiCastModel[],
    selected: string | undefined,
    fallbackLabel: string,
    emptyLabel?: string,
  ) {
    sel.replaceChildren();
    sel.disabled = !models.length;
    sel.parentElement?.classList.toggle('is-empty', !models.length);
    sel.append(new Option(models.length || !emptyLabel ? fallbackLabel : emptyLabel, ''));
    for (const m of models) {
      sel.append(new Option(m.name, m.id));
    }
    sel.value = selected ?? '';
    if (sel.selectedIndex < 0) sel.selectedIndex = 0;
  }

  function renderPresets() {
    presetsBox.replaceChildren();
    for (const url of hub.history) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'model-preset';
      btn.textContent = url.replace('http://', '');
      if (hub.connected && hub.endpoint === url) btn.setAttribute('aria-current', 'true');
      btn.onclick = () => {
        endpointInput.value = url;
        void connect(url, false);
      };
      presetsBox.append(btn);
    }
  }

  function render() {
    el('settings-label').textContent = hub.connected ? 'ローカルモデル · 接続中' : 'ローカルモデル';
    openBtn.setAttribute('aria-pressed', hub.connected ? 'true' : 'false');
    endpointInput.value = hub.endpoint;
    renderPresets();
    disconnectBtn.hidden = !hub.connected;
    selectorsBox.hidden = !hub.connected;
    ttsPreviewBtn.hidden = !hub.activeTts;
    const engines = hub.modelsFor('engine');
    const comms = hub.modelsFor('commentary');
    const ttsList = hub.modelsFor('tts');
    populate(
      engineSel,
      engines,
      hub.selected.engine,
      '内蔵エンジン（デフォルト）',
      '内蔵エンジン（このサーバーは思考モデル未提供）',
    );
    populate(
      commentarySel,
      comms,
      hub.selected.commentary,
      '内蔵解説（デフォルト）',
      '内蔵解説（このサーバーは解説モデル未提供）',
    );
    populate(
      ttsSel,
      ttsList,
      hub.selected.tts,
      '「実況の声」の設定を使用',
      '「実況の声」を使用（音声モデル未提供）',
    );

    reviewEngineWrap.hidden = !hub.connected || !engines.length;
    reviewCommWrap.hidden = !hub.connected || !comms.length;
    if (!reviewEngineWrap.hidden) {
      populate(reviewEngineSel, engines, hub.selected.engine, '内蔵エンジン');
    }
    if (!reviewCommWrap.hidden) {
      populate(reviewCommSel, comms, hub.selected.commentary, '内蔵解説');
    }
    const hasInlineSelects = !reviewEngineWrap.hidden || !reviewCommWrap.hidden;
    reviewSummary.hidden = hasInlineSelects;
    if (!hasInlineSelects) {
      reviewSummary.textContent = hub.connected ? 'ローカル接続中（音声のみ）' : '思考: 内蔵';
    }
    reviewOpenBtn.textContent = hub.connected ? '接続設定' : 'ローカルモデル接続';

    if (hub.connected) {
      const serverName = hub.serverInfo?.name || hub.endpoint;
      statusEl.textContent = `接続済み: ${serverName}（思考 ${engines.length} / 解説 ${comms.length} / 音声 ${ttsList.length}）`;
    } else {
      statusEl.textContent = '未接続（内蔵エンジンで動作中）';
    }
  }

  function formatConnectError(err: unknown): string {
    if (err instanceof Error && !/fetch|network/i.test(err.message)) {
      return err.message;
    }
    if (location.protocol === 'https:') {
      return 'ローカルモデルサーバーに接続できませんでした。サーバー起動後に Chrome / Edge でローカルネットワークアクセスを許可してください（Firefox / Safari ではローカル起動版をご利用ください）。';
    }
    if (location.protocol === 'file:') {
      return '単体HTMLから接続できませんでした。ModelServer.cmd（または npm run model:server -- --allow-null-origin）を起動して再試行してください。';
    }
    return 'ローカルモデルサーバーに接続できませんでした。ModelServer.cmd または npm run model:server を起動して再試行してください。';
  }

  async function connect(rawUrl = endpointInput.value, silent = false) {
    connectBtn.disabled = true;
    statusEl.textContent = 'ローカルモデルサーバーに接続中…';
    try {
      await hub.connect(rawUrl, !silent);
      syncTts();
      render();
      hooks.onReviewChange();
      if (!silent && !dialog.open) {
        const name = hub.serverInfo?.name || 'ローカルモデル';
        hooks.notify(`「${name}」に接続しました！このまま対局・解説できます。`);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      render();
      const msg = formatConnectError(err);
      statusEl.textContent = msg;
      if (!silent && !dialog.open) hooks.notify(msg);
    } finally {
      connectBtn.disabled = false;
    }
  }

  function open() {
    hooks.pause();
    render();
    dialog.showModal();
  }

  openBtn.onclick = open;
  reviewOpenBtn.onclick = open;
  closeBtn.onclick = () => dialog.close();
  dialog.onclick = (e) => {
    if (e.target === dialog) dialog.close();
  };
  dialog.onclose = stopPreview;
  form.onsubmit = (e) => {
    e.preventDefault();
    void connect(endpointInput.value, false);
  };
  disconnectBtn.onclick = () => {
    hub.disconnect();
    syncTts();
    render();
    hooks.onReviewChange();
  };

  function selectEngine(value: string) {
    hub.select('engine', value);
    render();
    hooks.onReviewChange();
  }

  function selectCommentary(value: string) {
    hub.select('commentary', value);
    render();
    hooks.onReviewChange();
  }

  engineSel.onchange = () => selectEngine(engineSel.value);
  reviewEngineSel.onchange = () => selectEngine(reviewEngineSel.value);
  commentarySel.onchange = () => selectCommentary(commentarySel.value);
  reviewCommSel.onchange = () => selectCommentary(reviewCommSel.value);

  ttsSel.onchange = () => {
    hub.select('tts', ttsSel.value);
    syncTts();
    render();
  };

  ttsPreviewBtn.onclick = async () => {
    if (audition) {
      stopPreview();
      return;
    }
    const id = ++serial;
    audition = true;
    originalMute = audio.muted;
    audio.muted = false;
    ttsPreviewBtn.textContent = '試聴を停止';
    try {
      await audio.speakDialogue([
        { role: 'listener', speakerLabel: '聞き手', text: 'ここから面白い勝負ですね。' },
        { role: 'commentator', speakerLabel: '解説', text: 'ええ、２六歩と突く手が力強いですね。' },
      ]);
    } catch {
      hooks.notify('試聴に失敗しました。');
    } finally {
      if (id === serial) stopPreview();
    }
  };

  function onExternalVoiceSelected() {
    stopPreview();
    if (hub.selected.tts) {
      hub.select('tts', '');
      render();
    }
  }

  render();
  return { connect, render, open, onExternalVoiceSelected };
}
