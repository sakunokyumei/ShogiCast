import type { ShogiBroadcastAudio } from './audio';
import { type Pair, speakers } from './voicevox';

export function setupVoices(
  audio: ShogiBroadcastAudio,
  pause: () => void,
  notify: (msg: string) => void,
  hooks?: { openModels?: () => void; onVoiceOverride?: () => void },
) {
  const el = <T extends HTMLElement = HTMLElement>(id: string) =>
    document.getElementById('voice-' + id) as T;
  const dialog = el<HTMLDialogElement>('dialog'),
    status = el('status'),
    credit = el('credit');
  const left = el<HTMLSelectElement>('commentator'),
    right = el<HTMLSelectElement>('listener');
  const button = el<HTMLButtonElement>('connect'),
    preview = el<HTMLButtonElement>('preview');
  const extra = document.getElementById('toggle-kokoro-btn') as HTMLButtonElement;
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
  const key = 'shogi-cast.voices';
  let audition = false;
  let originalMute = false;
  let serial = 0;
  const natural = el<HTMLButtonElement>('natural');
  const studio = location.origin === 'http://127.0.0.1:4174';
  button.disabled = !local;
  if (!local)
    el('help').textContent =
      'ローカル音声を使うには配布ZIPを展開し、Windowsで「NaturalVoice.cmd」または「VOICEVOX.cmd」を開いてください。単体HTMLと公開サイトでは端末の音声を使えます。';

  function stopPreview() {
    if (!audition) return;
    serial++;
    audio.stopSpeech();
    audio.muted = originalMute;
    audition = false;
    preview.textContent = '掛け合いを試聴';
  }
  function refresh() {
    const active = audio.tier === 'voicevox';
    const ai = audio.tier === 'natural';
    const localModel = audio.tier === 'local-model';
    natural.hidden = !studio || ai;
    el('settings').textContent = localModel
      ? '実況の声 · ローカル'
      : ai
        ? '実況の声 · Supertonic 3'
        : active
          ? '実況の声 · VOICEVOX'
          : audio.tier === 'kokoro-ai'
            ? '実況の声 · Kokoro'
            : '実況の声';
    el('roles').hidden = credit.hidden = !audio.localStudio;
    left.parentElement!.hidden = right.parentElement!.hidden = ai || localModel;
    if (localModel) {
      credit.textContent = el('cast').textContent = audio.externalTtsLabel || 'ローカルモデル音声';
    } else if (ai) {
      credit.textContent = el('cast').textContent =
        'AI合成音声 · Supertonic 3　解説 M2 ／ 聞き手 F1';
    }
    status.textContent = localModel
      ? 'ローカルモデルサーバーで音声を合成します。'
      : ai
        ? 'このPCで音声を合成します。台詞は外部に送信しません。'
        : active
          ? '接続済み。変更はすぐに反映されます。'
          : audio.tier === 'kokoro-ai'
            ? 'Kokoroを使用中です。'
            : '端末の日本語音声を使用します。';
    if (audio.tier !== 'kokoro-ai') {
      extra.setAttribute('aria-pressed', 'false');
      extra.textContent = 'Kokoro-82M';
    }
  }
  function choose() {
    stopPreview();
    const pair = { commentator: Number(left.value), listener: Number(right.value) };
    audio.useVoicevox(pair);
    hooks?.onVoiceOverride?.();
    const credits = [left, right].map((s) => 'VOICEVOX:' + s.selectedOptions[0].dataset.name);
    credit.textContent = el('cast').textContent =
      '解説　' + credits[0] + '　／　聞き手　' + credits[1];
    try {
      localStorage.setItem(key, JSON.stringify(pair));
    } catch {
      /* Session only. */
    }
    refresh();
  }
  async function connect() {
    if (!local || button.disabled) return;
    stopPreview();
    button.disabled = extra.disabled = true;
    status.textContent = 'このPCのVOICEVOXに接続中…';
    try {
      const cast = await speakers();
      let pair: Pair = { commentator: 11, listener: 14 };
      try {
        const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
        if (saved && Number.isInteger(saved.commentator) && Number.isInteger(saved.listener))
          pair = saved;
      } catch {
        /* Use defaults. */
      }
      for (const select of [left, right]) {
        select.replaceChildren();
        for (const person of cast) {
          const group = document.createElement('optgroup');
          group.label = person.name;
          for (const v of person.styles) {
            const opt = new Option(person.name + ' ・ ' + v.name, String(v.id));
            opt.dataset.name = person.name;
            group.append(opt);
          }
          select.append(group);
        }
        select.value = String(select === left ? pair.commentator : pair.listener);
        if (select.selectedIndex < 0) select.selectedIndex = 0;
      }
      choose();
    } catch {
      status.textContent = '接続できませんでした。VOICEVOXを起動してから再接続してください。';
      if (!dialog.open) notify(status.textContent);
    } finally {
      button.disabled = extra.disabled = false;
    }
  }
  audio.onVoiceFallback = () => {
    refresh();
    status.textContent = '音声を生成できなかったため、端末の声に切り替えました。';
    if (!dialog.open) notify(status.textContent);
  };
  natural.onclick = () => {
    stopPreview();
    audio.useNatural();
    hooks?.onVoiceOverride?.();
    refresh();
  };
  if (studio) {
    audio.useNatural();
    refresh();
  }
  button.onclick = connect;
  left.onchange = right.onchange = choose;
  el('settings').onclick = () => {
    pause();
    dialog.showModal();
  };
  el('close').onclick = () => dialog.close();
  dialog.onclick = (e) => {
    if (e.target === dialog) dialog.close();
  };
  dialog.onclose = stopPreview;
  el('open-models').onclick = () => {
    dialog.close();
    hooks?.openModels?.();
  };
  el('os').onclick = () => {
    stopPreview();
    audio.useOsNeuralVoice();
    hooks?.onVoiceOverride?.();
    refresh();
  };
  extra.addEventListener('click', stopPreview);
  preview.onclick = async () => {
    if (audition) {
      stopPreview();
      return;
    }
    const id = ++serial;
    audition = true;
    originalMute = audio.muted;
    audio.muted = false;
    preview.textContent = '試聴を停止';
    try {
      await audio.speakDialogue([
        {
          role: 'listener',
          speakerLabel: '聞き手',
          text: '先生、飛車は大丈夫ですか？',
          delivery: 'surprise',
        },
        {
          role: 'commentator',
          speakerLabel: '解説',
          text: 'いやあ、この手はないですね。',
          delivery: 'dry',
          pauseMs: 320,
        },
        {
          role: 'listener',
          speakerLabel: '聞き手',
          text: '先生、今のはずいぶんバッサリですね！',
          delivery: 'surprise',
          pauseMs: 240,
        },
        ...(audio.tier === 'natural'
          ? [
              {
                role: 'commentator' as const,
                speakerLabel: '解説',
                text: 'ふふっ、でも、ちょっと待ってくださいよ。',
                delivery: 'laugh' as const,
                pauseMs: 220,
              },
            ]
          : []),
      ]);
    } finally {
      if (id === serial) stopPreview();
    }
  };
  return { connect, refresh };
}
