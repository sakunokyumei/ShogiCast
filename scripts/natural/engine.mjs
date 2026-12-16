import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../../.studio/package.json', import.meta.url));
const { InferenceSession, Tensor } = require('onnxruntime-node');
const index = require('./unicode_indexer.json');
const { ae, ttl } = require('./tts.json');
const rate = ae.sample_rate;
const float = (data, shape) => new Tensor('float32', Float32Array.from(data), shape);
const mask = (n) => float(new Float32Array(n).fill(1), [1, 1, n]);
const scalar = (n) => float([n], [1]);

// Deterministic PRNG seeded by utterance text/voice so the same line always sounds consistent.
function hashSeed(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h || 1;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function voice(name) {
  const { style_dp, style_ttl } = require('./' + name + '.json');
  const unpack = (x) => float(x.data.flat(Infinity), x.dims);
  return { style_dp: unpack(style_dp), style_ttl: unpack(style_ttl) };
}
const voices = { M2: voice('M2'), F1: voice('F1') };

function wav(samples) {
  // Preserve soft consonants but leave the conversational pause to the player.
  const audible = (x) => Math.abs(x) > 0.002;
  const first = samples.findIndex(audible),
    last = samples.findLastIndex(audible);
  if (first < 0) throw Error('Silent output');
  samples = samples.subarray(
    Math.max(0, first - Math.round(rate * 0.09)),
    last + Math.round(rate * 0.13),
  );
  const size = samples.length * 2;
  const b = Buffer.alloc(44 + size);
  b.write('RIFF');
  b.writeUInt32LE(36 + size, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(size, 40);
  let peak = 0;
  for (const x of samples) peak = Math.max(peak, Math.abs(x));
  if (!(peak > 0.001 && Number.isFinite(peak))) throw Error('Invalid output');
  const gain = Math.min(2, 0.92 / peak) * 32767;
  samples.forEach((x, i) => b.writeInt16LE(Math.round(x * gain), 44 + 2 * i));
  return b;
}

export async function loadEngine() {
  const load = (name) =>
    InferenceSession.create(
      fileURLToPath(new URL('../../.studio/' + name + '.onnx', import.meta.url)),
      {
        intraOpNumThreads: 3,
        interOpNumThreads: 1,
        executionMode: 'sequential',
        extra: { session: { 'intra_op.allow_spinning': '0' } },
      },
    );
  const dp = await load('duration_predictor'),
    encoder = await load('text_encoder');
  const flow = await load('vector_estimator'),
    vocoder = await load('vocoder');
  return async function render({ text, voice, delivery }, signal) {
    const { style_dp, style_ttl } = voices[voice];
    const speed =
      delivery === 'dry' ? 0.96 : delivery === 'surprise' ? 1.07 : voice === 'F1' ? 1.04 : 1;
    const clean = text
      .replace(/^ははっ[。、]/, 'ははは、')
      .replace(/先手/g, 'せんて')
      .replace(/後手/g, 'ごて')
      .replace(/飛車/g, 'ひしゃ')
      .replace(/この手/g, 'このて')
      .replace(/(?<![0-9０-９])[1１]手目/g, 'いってめ')
      .replace(/(?<![0-9０-９])(?:10|１０)手目/g, 'じゅってめ')
      .replace(/(?<=[0-9０-９])手目/g, 'てめ')
      .replace(/持ち駒|持駒/g, 'もちごま')
      .replace(/王手/g, 'おうて')
      .replace(/詰み/g, 'つみ')
      .replace(/角(?=を|が|は|に|の|で|も|、|。)/g, 'かく')
      .replace(/玉(?=を|が|は|に|の|で|も|、|。)/g, 'ぎょく')
      .replace(/歩(?=を|が|は|に|の|で|も|、|。)/g, 'ふ')
      .replace(/金(?=を|が|は|に|の|で|も|、|。)/g, 'きん')
      .replace(/銀(?=を|が|は|に|の|で|も|、|。)/g, 'ぎん')
      .replace(/(せんて|ごて)、([いちにーさんよごろくなはきゅう]+)、(どう)、/g, '$1、$2$3')
      .replace(/(せんて|ごて)、(どう)、/g, '$1、$2')
      .replace(/(せんて|ごて)、([いちにーさんよごろくなはきゅう]+)、/g, '$1、$2')
      .replace(/……|…/g, '、')
      .replace(/^(ふふっ|ははっ|あははっ)[。！]\s*/, '$1、')
      .replace(/[<>]/g, '')
      .normalize('NFKD');
    const ids = Array.from('<ja>' + clean + '</ja>', (c) => BigInt(index[c.codePointAt(0)] ?? -1));
    const input = {
      text_ids: new Tensor('int64', BigInt64Array.from(ids), [1, ids.length]),
      text_mask: mask(ids.length),
    };
    const seconds = (await dp.run({ ...input, style_dp })).duration.data[0] / speed;
    if (!(seconds > 0 && seconds < 35)) throw Error('Invalid duration');
    const length = Math.floor(seconds * rate);
    const n = Math.ceil(length / (ae.base_chunk_size * ttl.chunk_compress_factor));
    const channels = ttl.latent_dim * ttl.chunk_compress_factor;
    const rng = mulberry32(hashSeed(`${voice}|${delivery ?? ''}|${clean}`));
    const noise = Float32Array.from({ length: channels * n }, () => {
      const u1 = Math.max(1e-7, 1 - rng());
      const u2 = rng();
      return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    });
    let latent = float(noise, [1, channels, n]);
    const { text_emb } = await encoder.run({ ...input, style_ttl });
    const steps = 8;
    const shared = {
      text_emb,
      style_ttl,
      text_mask: input.text_mask,
      latent_mask: mask(n),
      total_step: scalar(steps),
    };
    for (let step = 0; step < steps; step++) {
      signal?.throwIfAborted();
      latent = (await flow.run({ ...shared, noisy_latent: latent, current_step: scalar(step) }))
        .denoised_latent;
    }
    signal?.throwIfAborted();
    return wav((await vocoder.run({ latent })).wav_tts.data.subarray(0, length));
  };
}
