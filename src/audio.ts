import { smoothSpokenProsody } from './pronunciation';
import type { DialogueLine, Language } from './types';
import { type Pair, synthesize } from './voicevox';

export type VoiceEngineTier = 'os-neural' | 'kokoro-ai' | 'voicevox' | 'natural' | 'local-model';

/**
 * 3-Tier Audio Engine:
 * - Tier 3: 0KB Web Audio procedural Hon-kaya wooden piece snap ("パチン!") & Byoyomi beep
 * - Tier 1: 0MB instant OS Neural TTS dialogue (Male Commentator × Female Listener)
 * - Tier 2: Optional Apache-2.0 Kokoro-82M Studio AI Voice (on-demand lazy load via CDN)
 */
export class ShogiBroadcastAudio {
  #ctx: AudioContext | null = null;
  #muted = false;
  #tier: VoiceEngineTier = 'os-neural';
  #speakingId = 0;
  #pair: Pair = { commentator: 11, listener: 14 };
  #request?: AbortController;
  #next?: { key: string; request: AbortController; data: Promise<ArrayBuffer | null> };
  #externalTts?: (line: DialogueLine, signal: AbortSignal) => Promise<ArrayBuffer>;
  #externalTtsLabel = '';
  clearNext() {
    this.#next?.request.abort();
    this.#next = undefined;
  }
  get localStudio() {
    return this.#tier === 'voicevox' || this.#tier === 'natural' || this.#tier === 'local-model';
  }
  get externalTtsLabel() {
    return this.#externalTtsLabel;
  }

  useNatural() {
    this.clearNext();
    this.stopSpeech();
    this.#tier = 'natural';
  }

  useExternalTts(
    render: (line: DialogueLine, signal: AbortSignal) => Promise<ArrayBuffer>,
    label: string,
  ) {
    this.clearNext();
    this.stopSpeech();
    this.#externalTts = render;
    this.#externalTtsLabel = label;
    this.#tier = 'local-model';
  }

  async #render(line: DialogueLine, id: number, signal: AbortSignal) {
    if (this.#tier === 'local-model' && this.#externalTts) return this.#externalTts(line, signal);
    if (this.#tier !== 'natural') return synthesize(line, id, signal);
    const response = await fetch('/natural.wav', {
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      mode: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: line.speechText || line.text,
        delivery: line.delivery,
        voice: line.role === 'listener' ? 'F1' : 'M2',
      }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(25000)]),
    });
    if (!response.ok) throw Error('Supertonic ' + response.status);
    return response.arrayBuffer();
  }

  async #renderWithRetry(line: DialogueLine, id: number, signal: AbortSignal) {
    try {
      return await this.#render(line, id, signal);
    } catch {
      if (signal.aborted) return null;
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          signal.removeEventListener('abort', done);
          resolve();
        };
        const timer = window.setTimeout(done, 150);
        signal.addEventListener('abort', done, { once: true });
      });
      if (signal.aborted) return null;
      return this.#render(line, id, signal).catch(() => null);
    }
  }

  prepareNext(line: DialogueLine) {
    this.clearNext();
    if (!this.localStudio || this.#muted) return;
    const request = new AbortController();
    const id = line.role === 'listener' ? this.#pair.listener : this.#pair.commentator;
    const cacheTag = this.#tier === 'local-model' ? this.#externalTtsLabel : id;
    this.#next = {
      key: JSON.stringify([cacheTag, line]),
      request,
      data: this.#render(line, id, request.signal).catch(() => null),
    };
  }
  onVoiceFallback?: () => void;
  /** Stop and reject on a system speech error event. Defaults to continuing as in v1.5. */
  rejectOnSpeechError = false;
  snapVolume?: () => number;
  configureVoice?: (utter: SpeechSynthesisUtterance, line: DialogueLine) => void;
  arrange?: (line: DialogueLine, previous?: DialogueLine) => DialogueLine;
  omitPly?: () => boolean;

  useVoicevox(pair: Pair) {
    this.clearNext();
    this.stopSpeech();
    this.#pair = { ...pair };
    this.#tier = 'voicevox';
  }
  #cancelPause?: () => void;
  #finishUtterance?: () => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  #kokoroInstance: any = null;
  #kokoroLoading = false;
  #activeAudioSource: AudioBufferSourceNode | null = null;
  #recordDest: MediaStreamAudioDestinationNode | null = null;

  get muted(): boolean {
    return this.#muted;
  }

  set muted(value: boolean) {
    this.#muted = value;
    if (value) this.stopSpeech();
  }

  get tier(): VoiceEngineTier {
    return this.#tier;
  }

  #ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.#ctx) {
      this.#ctx = new AudioCtx();
    }
    if (this.#ctx.state === 'suspended') {
      void this.#ctx.resume();
    }
    return this.#ctx;
  }

  /**
   * Attaches a MediaStream destination for short video export (captures piece snap & AI voice!).
   */
  createRecordingStream(): MediaStream | null {
    const ctx = this.#ensureContext();
    if (!ctx) return null;
    this.#recordDest = ctx.createMediaStreamDestination();
    return this.#recordDest.stream;
  }

  clearRecordingStream(): void {
    this.#recordDest = null;
  }

  /**
   * Tier 3: Synthesizes a crisp wooden Hon-kaya piece snap ("パチン!") in 0 bytes of asset size.
   */
  playKomaSnap(strong = false): void {
    if (this.#muted) return;
    const ctx = this.#ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const master = ctx.createGain();
    master.gain.setValueAtTime((strong ? 0.55 : 0.4) * (this.snapVolume?.() ?? 1), now);
    master.connect(ctx.destination);
    if (this.#recordDest) master.connect(this.#recordDest);

    // 1. Crisp high-frequency wooden impact noise burst (32ms)
    const bufferSize = Math.floor(ctx.sampleRate * 0.035);
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      const env = (1 - i / bufferSize) ** 3.2;
      data[i] = (Math.random() * 2 - 1) * env;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;

    const bandpass = ctx.createBiquadFilter();
    bandpass.type = 'bandpass';
    bandpass.frequency.setValueAtTime(strong ? 2250 : 1950, now);
    bandpass.Q.setValueAtTime(2.6, now);

    noise.connect(bandpass);
    bandpass.connect(master);
    noise.start(now);

    // 2. Kaya board resonant body thud (260Hz -> 88Hz transient)
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(strong ? 310 : 265, now);
    osc.frequency.exponentialRampToValueAtTime(85, now + 0.032);

    oscGain.gain.setValueAtTime(0.65, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.038);

    osc.connect(oscGain);
    oscGain.connect(master);
    osc.start(now);
    osc.stop(now + 0.04);
  }

  /**
   * Tier 3: Synthesizes TV rapid-shogi Byoyomi countdown beep ("ピッ").
   */
  playByoyomiBeep(high = false): void {
    if (this.#muted) return;
    const ctx = this.#ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(high ? 1760 : 880, now);

    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

    osc.connect(gain);
    gain.connect(ctx.destination);
    if (this.#recordDest) gain.connect(this.#recordDest);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  get speakingNow() {
    return !!this.#finishUtterance || !!this.#activeAudioSource;
  }
  stopSpeech(): void {
    this.#speakingId++;
    this.#request?.abort();
    this.#request = undefined;
    this.#cancelPause?.();
    // Do not cancel the system queue between naturally completed utterances.
    if (this.#finishUtterance) {
      this.#finishUtterance();
      window.speechSynthesis.cancel();
    }
    if (this.#activeAudioSource) {
      try {
        this.#activeAudioSource.stop();
      } catch {
        // ignore already stopped
      }
      this.#activeAudioSource = null;
    }
  }

  #pause(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        this.#cancelPause = undefined;
        resolve();
      };
      const timer = window.setTimeout(finish, ms);
      this.#cancelPause = finish;
    });
  }

  /**
   * Tier 2: Lazily initializes Apache-2.0 Kokoro-82M ONNX in browser (only when explicitly requested).
   * Automatically protects low-RAM mobile devices by falling back gracefully if unavailable.
   */
  async enableKokoroStudioVoice(onProgress?: (msg: string) => void): Promise<boolean> {
    if (this.#kokoroInstance) {
      this.#tier = 'kokoro-ai';
      return true;
    }
    if (this.#kokoroLoading) return false;

    const nav =
      typeof navigator !== 'undefined'
        ? (navigator as Navigator & { deviceMemory?: number; gpu?: unknown })
        : null;
    if (nav?.deviceMemory && nav.deviceMemory < 4) {
      onProgress?.('メモリ保護のため、この端末では軽快なOS内蔵ニューラル音声を使用します。');
      this.#tier = 'os-neural';
      return false;
    }

    this.#kokoroLoading = true;
    try {
      onProgress?.('スタジオAI音声 (Kokoro-82M Apache-2.0) を準備中… 初回のみキャッシュします');
      const cdnUrl = 'https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/+esm';
      const mod = await import(/* @vite-ignore */ cdnUrl);
      const hasWebGpu = Boolean(nav && 'gpu' in nav && nav.gpu);
      this.#kokoroInstance = await mod.KokoroTTS.from_pretrained(
        'onnx-community/Kokoro-82M-v1.0-ONNX',
        {
          dtype: 'q8',
          device: hasWebGpu ? 'webgpu' : 'wasm',
          revision: '1939ad2a8e416c0acfeecc08a694d14ef25f2231',
        },
      );
      this.#tier = 'kokoro-ai';
      onProgress?.('スタジオAI音声 (Kokoro-82M) が有効になりました');
      return true;
    } catch {
      this.#tier = 'os-neural';
      onProgress?.('OS内蔵ニューラル音声モードへ自動切替しました');
      return false;
    } finally {
      this.#kokoroLoading = false;
    }
  }

  useOsNeuralVoice(): void {
    this.clearNext();
    this.#tier = 'os-neural';
  }

  hasVoice(lang: Language): boolean {
    return (this.#tier !== 'os-neural' && lang === 'ja') || !!this.#pickOsVoices(lang).commentator;
  }

  async ready(lang: Language): Promise<boolean> {
    if (this.hasVoice(lang)) return true;
    if (typeof window === 'undefined' || !window.speechSynthesis) return false;
    const synth = window.speechSynthesis;
    return new Promise((resolve) => {
      const check = () => {
        if (this.hasVoice(lang)) done();
      };
      const done = () => {
        clearTimeout(timer);
        synth.removeEventListener?.('voiceschanged', check);
        resolve(this.hasVoice(lang));
      };
      const timer = window.setTimeout(done, 1800);
      synth.addEventListener?.('voiceschanged', check);
      check();
    });
  }

  #pickOsVoices(lang: Language): {
    commentator: SpeechSynthesisVoice | null;
    listener: SpeechSynthesisVoice | null;
  } {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      return { commentator: null, listener: null };
    }
    const prefix = lang === 'en' ? 'en' : 'ja';
    const voices = window.speechSynthesis
      .getVoices()
      .filter((v) => v.localService && v.lang.toLowerCase().startsWith(prefix));

    if (voices.length === 0) return { commentator: null, listener: null };

    // Rank neural / natural OS voices highest
    const scoreVoice = (v: SpeechSynthesisVoice): number => {
      const n = v.name.toLowerCase();
      let s = 0;
      if (n.includes('natural') || n.includes('neural') || n.includes('online')) s += 50;
      if (n.includes('siri') || n.includes('enhanced') || n.includes('premium')) s += 40;
      if (n.includes('google')) s += 30;
      return s;
    };

    const sorted = [...voices].sort((a, b) => scoreVoice(b) - scoreVoice(a));

    const maleHints = ['keita', 'otoya', 'ichiro', 'takumi', 'daniel', 'guy', 'david'];
    const femaleHints = [
      'nanami',
      'kyoko',
      'haruka',
      'ayumi',
      'female',
      'samantha',
      'aria',
      'jenny',
    ];

    const male =
      sorted.find((v) => maleHints.some((h) => v.name.toLowerCase().includes(h))) ?? sorted[0];
    const female =
      sorted.find((v) => v !== male && femaleHints.some((h) => v.name.toLowerCase().includes(h))) ??
      sorted.find((v) => v !== male) ??
      sorted[0];

    return { commentator: male, listener: female };
  }

  /**
   * Reads the lines in order. See rejectOnSpeechError for system error events.
   * Explicit cancellation via stopSpeech() resolves normally.
   */
  async speakDialogue(
    lines: DialogueLine[],
    lang: Language = 'ja',
    onLineChange?: (index: number) => void,
    canStartLine?: (index: number) => boolean,
  ): Promise<void> {
    this.stopSpeech();
    if (this.#muted || lines.length === 0) return;

    const sessionId = ++this.#speakingId;
    const canSpeak = (i: number) => this.#speakingId === sessionId && (canStartLine?.(i) ?? true);
    const localStudio = this.localStudio && lang === 'ja';
    const parts = lines.map((line, index) => ({
      line: lang === 'ja' && this.arrange ? this.arrange(line, lines[index - 1]) : line,
      index,
    }));

    let start = 0;
    if (localStudio || (this.#tier === 'kokoro-ai' && this.#kokoroInstance && lang === 'ja')) {
      const ctx = this.#ensureContext();
      if (ctx) {
        const controller = (this.#request = new AbortController());
        const prepare = (i: number) => {
          const l = parts[i].line;
          const id = l.role === 'listener' ? this.#pair.listener : this.#pair.commentator;
          const cacheTag = this.#tier === 'local-model' ? this.#externalTtsLabel : id;
          const next = this.#next;
          if (i === 0 && next?.key === JSON.stringify([cacheTag, l])) {
            this.#next = undefined;
            controller.signal.addEventListener('abort', () => next.request.abort(), { once: true });
            return next.data
              .then((data) => (data ? ctx.decodeAudioData(data) : null))
              .catch(() => null);
          }
          this.clearNext();
          return this.#renderWithRetry(l, id, controller.signal)
            .then((data) => (data ? ctx.decodeAudioData(data) : null))
            .catch(() => null);
        };
        let pending = localStudio ? prepare(0) : undefined;
        for (let i = 0; i < parts.length; i++) {
          if (!canSpeak(i)) return;
          const { line, index } = parts[i];
          if (line.pauseMs) await this.#pause(line.pauseMs);
          if (!canSpeak(i)) return;
          const voiceId = line.role === 'listener' ? 'jf_alpha' : 'jm_kumo';
          try {
            let buf: AudioBuffer;
            if (pending) {
              const decoded = await pending;
              if (!decoded) throw new Error('音声を生成できませんでした');
              buf = decoded;
              if (!canSpeak(i)) return;
              // Limit speculative synthesis to the next line of the current dialogue.
              if (i + 1 < parts.length) pending = prepare(i + 1);
            } else {
              const rawText = line.speechText ?? line.text;
              const audioObj = await this.#kokoroInstance.generate(
                lang === 'ja' ? smoothSpokenProsody(rawText) : rawText,
                { voice: voiceId },
              );
              const samples: Float32Array = audioObj.audio;
              buf = ctx.createBuffer(1, samples.length, audioObj.sampling_rate || 24000);
              buf.getChannelData(0).set(samples);
            }
            if (!canSpeak(i)) return;
            onLineChange?.(index);

            await new Promise<void>((resolve) => {
              const src = ctx.createBufferSource();
              src.buffer = buf;
              src.connect(ctx.destination);
              if (!localStudio && this.#recordDest) src.connect(this.#recordDest);
              this.#activeAudioSource = src;
              src.onended = () => {
                if (this.#activeAudioSource === src) this.#activeAudioSource = null;
                resolve();
              };
              src.start();
            });
          } catch {
            if (!canSpeak(i)) return;
            start = i;
            controller.abort();
            this.useOsNeuralVoice();
            this.onVoiceFallback?.();
            break;
          }
        }
        if (this.#tier !== 'os-neural') {
          if (this.#speakingId === sessionId) onLineChange?.(-1);
          return;
        }
      }
    }

    // Tier 1: Instant 0MB OS Neural TTS with dual-persona pitch/rate separation
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;

    await this.ready(lang);
    if (!canSpeak(start)) return;

    const { commentator, listener } = this.#pickOsVoices(lang);
    if (!commentator || !listener) {
      onLineChange?.(-1);
      return;
    }
    const sameVoice = commentator && listener && commentator.name === listener.name;

    for (let i = start; i < parts.length; i++) {
      if (!canSpeak(i)) return;
      const { line, index } = parts[i];
      if (line.pauseMs) await this.#pause(line.pauseMs);
      if (!canSpeak(i)) return;
      onLineChange?.(index);
      const rawText = line.speechText ?? line.text;
      const textToRead =
        lang === 'ja'
          ? smoothSpokenProsody(rawText).replace(/^(ふふっ|ははっ|あははっ)[。！]\s*/, '$1、')
          : rawText;

      await new Promise<void>((resolve, reject) => {
        const utter = new SpeechSynthesisUtterance(textToRead);
        utter.lang = lang === 'en' ? 'en-US' : 'ja-JP';
        if (line.role === 'listener') {
          if (listener) utter.voice = listener;
          utter.pitch = sameVoice ? 1.14 : 1.06;
          utter.rate = 1.03;
        } else {
          if (commentator) utter.voice = commentator;
          utter.pitch = sameVoice ? 0.88 : 0.94;
          utter.rate = 0.97;
        }
        if (line.delivery === 'laugh') {
          utter.pitch += 0.16;
          utter.rate = 1.16;
        }
        if (line.delivery === 'surprise') {
          utter.pitch += 0.09;
          utter.rate = 1.08;
        }
        if (line.delivery === 'dry') {
          utter.pitch -= 0.06;
          utter.rate = 0.86;
        }
        if (line.delivery === 'quiet') {
          utter.volume = 0.92;
          utter.rate = 0.93;
        }
        if (lang === 'ja') this.configureVoice?.(utter, line);
        const finish = () => {
          utter.onend = utter.onerror = null;
          if (this.#finishUtterance === finish) this.#finishUtterance = undefined;
          resolve();
        };
        this.#finishUtterance = finish;
        utter.onend = finish;
        utter.onerror = () => {
          if (this.rejectOnSpeechError && this.#speakingId === sessionId)
            reject(new Error('音声合成に失敗しました'));
          finish();
        };
        try {
          window.speechSynthesis.speak(utter);
        } catch (e) {
          reject(e);
          finish();
        }
      });
    }

    if (this.#speakingId === sessionId) {
      onLineChange?.(-1);
    }
  }
}
