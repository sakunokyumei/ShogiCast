import type { ShogiBroadcastAudio } from './audio';
import type { Tone } from './studio-dialogue';
import type { DialogueLine, PersonaId } from './types';
import { type Pair, speakers } from './voicevox';

export function setupVoices(
  audio: ShogiBroadcastAudio,
  pause: () => void,
  notify: (msg: string) => void,
  hooks: {
    openModels?: () => void;
    onVoiceOverride?: () => void;
    sample: (role: PersonaId, tone: Tone) => DialogueLine[];
  },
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

  const program = el<HTMLSelectElement>('program'),
    tone = el<HTMLSelectElement>('tone');
  const select = (id: string) => document.getElementById(id) as HTMLSelectElement;
  const activeProgram = () =>
    select(document.body.dataset.mode === 'play' ? 'play-style' : 'review-style')
      .value as PersonaId;
  program.replaceChildren(
    ...Array.from(select('review-style').options, (o) => new Option(o.text, o.value)),
  );
  const defaults = {
    tv: [100, 100, 150],
    study: [95, 93, 240],
    hot: [112, 108, 80],
    class: [90, 104, 260],
  };
  const prefs = new Map<string, Record<string, string>>();
  const storage = (role: string) => key + '.program.' + role;
  function settings(role: string) {
    if (!prefs.has(role)) {
      let saved: Record<string, string> = {};
      try {
        const data = JSON.parse(localStorage.getItem(storage(role)) ?? '{}');
        if (data && typeof data === 'object') saved = data;
      } catch {}
      prefs.set(role, saved);
    }
    return prefs.get(role)!;
  }
  const current = () => (audition ? (program.value as PersonaId) : activeProgram());
  const get = (key: string) => settings(current())[key];
  const number = (key: string, fallback: number, min: number, max: number) =>
    Math.min(max, Math.max(min, Number(get(key) ?? fallback))) || 0;
  audio.arrange = (line, prev) => {
    const role = current();
    const gap = prev
      ? role === 'class' && prev.text.endsWith('？')
        ? number('think', 1200, 0, 5000)
        : number('gap', defaults[role]?.[2] ?? 150, 0, 1000)
      : line.pauseMs;
    return { ...line, role: get('mode') === 'solo' ? 'commentator' : line.role, pauseMs: gap };
  };
  audio.omitPly = () => get('ply') === 'first';
  const voices = () =>
    window.speechSynthesis?.getVoices().filter((v) => v.localService && /^ja/i.test(v.lang)) ?? [];
  function cast(role: PersonaId, id: string) {
    const pool = voices();
    if (pool.length < 2) return pool[0];
    // Keep both parts distinguishable even on devices with just two voices.
    const first = pool.find((v) => /ichiro|otoya|keita|takumi/i.test(v.name)) ?? pool[0];
    const others = pool.filter((v) => v !== first);
    const second = others[0],
      third = others[1] ?? first,
      fourth = others[2] ?? second;
    const pair = {
      tv: [first, second],
      study: [first, others[1] ?? second],
      hot: [third, fourth],
      class: [fourth, third],
    }[role] ?? [first, second];
    return pair[id === 'listener' ? 1 : 0];
  }
  audio.configureVoice = (utter, line) => {
    const [rate, pitch] = defaults[current()] ?? defaults.tv;
    const id = line.role;
    const chosen = voices().find((v) => v.name === get(id)) ?? cast(current(), id);
    if (chosen) utter.voice = chosen;
    if (
      get('mode') !== 'solo' &&
      voices().length > 1 &&
      !get(id) &&
      cast(current(), id)?.name === get(id === 'listener' ? 'commentator' : 'listener')
    )
      utter.voice = voices().find((v) => v.name !== chosen?.name) ?? utter.voice;
    utter.rate *= number(id + 'Speed', rate, 70, 145) / 100;
    utter.pitch *= number(id + 'Pitch', pitch, 75, 130) / 100;
    utter.volume *= number(id + 'Volume', 100, 0, 100) / 100;
  };
  audio.snapVolume = () => number('snap', 100, 0, 100) / 100;
  const standard = el('standard'),
    spacing = el('spacing');
  function render() {
    const role = program.value as PersonaId;
    const values = settings(role);
    const [rate, pitch, gap] = defaults[role];
    const bind = (input: HTMLInputElement | HTMLSelectElement, id: string, initial: string) => {
      input.value = values[id] ?? initial;
      if (!input.value) input.value = initial;
      input.oninput = () => {
        stopPreview();
        values[id] = input.value;
        try {
          localStorage.setItem(storage(role), JSON.stringify(values));
        } catch {
          status.textContent = 'この画面だけに反映されます。';
        }
      };
    };
    function slider(
      box: HTMLElement,
      id: string,
      label: string,
      min: number,
      max: number,
      initial: number,
    ) {
      const l = document.createElement('label'),
        input = document.createElement('input'),
        out = document.createElement('output');
      input.type = 'range';
      input.id = 'voice-' + id;
      input.min = String(min);
      input.max = String(max);
      input.step = id === 'gap' ? '10' : '1';
      bind(input, id, String(initial));
      const update = () => {
        out.value = input.value + (id === 'gap' ? ' ms' : '%');
      };
      input.addEventListener('input', update);
      update();
      l.append(label, out, input);
      box.append(l);
    }
    bind(el<HTMLSelectElement>('mode'), 'mode', 'duo');
    bind(el<HTMLSelectElement>('ply'), 'ply', 'all');
    bind(el<HTMLSelectElement>('think'), 'think', '1200');
    el('question').hidden = role !== 'class';
    standard.replaceChildren();
    spacing.replaceChildren();
    slider(spacing, 'gap', '話者の間', 0, 1000, gap);
    slider(spacing, 'snap', '駒音', 0, 100, 100);
    standard.hidden = audio.tier !== 'os-neural';
    if (standard.hidden) return;
    const available = voices();
    for (const [id, title] of [
      ['commentator', '解説'],
      ['listener', '聞き手'],
    ]) {
      const l = document.createElement('label'),
        list = document.createElement('select'),
        row = document.createElement('div');
      list.id = 'voice-os-' + id;
      list.add(
        new Option(available.length ? '自動 · ' + cast(role, id)?.name : '日本語音声なし', ''),
      );
      for (const v of available) list.add(new Option(v.name, v.name));
      bind(list, id, '');
      l.append(title + 'の声', list);
      row.className = 'voice-row';
      slider(row, id + 'Speed', '速さ', 70, 145, rate);
      slider(row, id + 'Pitch', '高さ', 75, 130, pitch);
      slider(row, id + 'Volume', '音量', 0, 100, 100);
      standard.append(l, row);
    }
  }
  program.onchange = () => {
    stopPreview();
    render();
  };
  tone.onchange = stopPreview;
  el('reset').onclick = () => {
    stopPreview();
    prefs.delete(program.value);
    try {
      localStorage.removeItem(storage(program.value));
    } catch {}
    render();
  };
  window.speechSynthesis?.addEventListener?.('voiceschanged', () => {
    if (dialog.open) render();
  });
  function stopPreview() {
    if (!audition) return;
    serial++;
    audio.stopSpeech();
    audio.muted = originalMute;
    audition = false;

    preview.textContent = '掛け合いを試聴';
  }
  function refresh() {
    if (dialog.open) render();
    const active = audio.tier === 'voicevox';
    const ai = audio.tier === 'natural';
    const localModel = audio.tier === 'local-model';
    natural.hidden = !studio || ai;
    el('settings-label').textContent = localModel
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
    program.value = activeProgram();
    dialog.showModal();
    refresh();
    if (audio.tier === 'os-neural' && !audio.hasVoice('ja')) {
      status.textContent = '日本語の音声を準備しています…';
      void audio.ready('ja').then((ok) => {
        if (dialog.open && audio.tier === 'os-neural') {
          refresh();
          if (!ok) status.textContent = '端末の日本語音声がありません。字幕で利用できます。';
        }
      });
    }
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
      if (!(await audio.ready('ja'))) {
        status.textContent = '日本語音声が見つかりません。';
        return;
      }
      if (serial !== id) return;

      audio.playKomaSnap();
      await audio.speakDialogue(hooks.sample(program.value as PersonaId, tone.value as Tone));
    } catch {
      status.textContent = '試聴できませんでした。音声を確認して再試行してください。';
    } finally {
      if (id === serial) stopPreview();
    }
  };
  return { connect, refresh };
}
