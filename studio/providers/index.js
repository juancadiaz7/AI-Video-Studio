'use strict';
/**
 * Provider registry. A provider is an adapter to an external or local service
 * (TTS, ASR, image, video, LLM). Steps never talk to services directly, so a
 * provider can be swapped without touching the engine. Every provider declares
 * whether it is local, whether it needs network, and how to estimate its cost.
 * Paid providers are registered as stubs: they refuse to run until configured
 * and explicitly authorised (see studio/cost).
 */
const fs = require('fs');
const path = require('path');
const { StudioError } = require('../core/errors');
const { retry } = require('../core/retry');
const { ROOT, ensureDir, hashValue, writeJson, readJson } = require('../core/fsx');
const { loadConfig } = require('../config');

const CACHE = path.join(ROOT, '.studio', 'cache');

// ---------------------------------------------------------------- TTS: Edge
const edgeTts = {
  id: 'edge', kind: 'tts', local: false, network: true, description: 'Microsoft Edge read-aloud voices (free, no account).',
  estimate: () => ({ eur: 0, unit: 'chars' }),
  cacheKey: req => hashValue({ provider: 'edge', text: req.text, voice: req.voice, rate: req.rate, pitch: req.pitch, format: 'AUDIO_24KHZ_48KBITRATE_MONO_MP3' }),
  cachePath: req => path.join(CACHE, 'tts', edgeTts.cacheKey(req), 'audio.mp3'),
  /** @returns {Promise<{audio:string, words:{text:string,offset:number,duration:number}[], cached:boolean, attempts:number}>} */
  async synthesize(req, { log = () => {} } = {}) {
    const dir = path.join(CACHE, 'tts', edgeTts.cacheKey(req));
    const audio = path.join(dir, 'audio.mp3'), meta = path.join(dir, 'metadata.json');
    if (fs.existsSync(audio) && fs.existsSync(meta)) return { audio, words: parseEdgeWords(readJson(meta)), cached: true, attempts: 0 };
    const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');
    let attempts = 0;
    await retry(async attempt => {
      attempts = attempt;
      const tmp = ensureDir(`${dir}.partial`);
      const tts = new MsEdgeTTS({ connectionTimeoutMs: 20000, synthesisTimeoutMs: 45000 });
      try {
        await tts.setMetadata(req.voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3, { wordBoundaryEnabled: true });
        const r = await tts.toFile(tmp, req.text, { rate: req.rate, pitch: req.pitch });
        if (!fs.existsSync(r.audioFilePath) || fs.statSync(r.audioFilePath).size < 1000) throw new StudioError('TTS_EMPTY', 'Edge TTS returned empty audio', { retryable: true });
      } catch (e) {
        throw e instanceof StudioError ? e : new StudioError('TTS_FAILED', `Edge TTS failed: ${e?.message ?? e}`, { retryable: true, cause: e, hint: 'Check the network connection and the voice name.' });
      } finally { tts.close(); }
      fs.rmSync(dir, { recursive: true, force: true }); fs.renameSync(tmp, dir);
    }, { attempts: 3, delayMs: 2000, onRetry: (e, n) => log(`  TTS retry ${n}: ${e.message}`) });
    return { audio, words: parseEdgeWords(readJson(meta)), cached: false, attempts };
  },
};
function parseEdgeWords(meta) {
  return (meta.Metadata ?? []).filter(m => m.Type === 'WordBoundary').map(m => ({ text: m.Data.text.Text, offset: m.Data.Offset / 1e7, duration: m.Data.Duration / 1e7 }));
}

// ---------------------------------------------------------------- ASR: local Whisper
const whisperLocal = {
  id: 'whisper-local', kind: 'asr', local: true, network: 'first-run model download', description: 'Whisper through transformers.js on CPU (free, offline after download).',
  estimate: () => ({ eur: 0, unit: 'seconds' }),
  async transcribeSegments(pcm16k, segments, { model, padBefore = 0.07, padAfter = 0.1, language = 'spanish', log = () => {} }) {
    const { pipeline } = await import('@huggingface/transformers');
    const asr = await pipeline('automatic-speech-recognition', model, { dtype: 'q8', device: 'cpu', cache_dir: path.join(ROOT, '.studio', 'models') });
    try {
      const out = [], total = pcm16k.length / 16000;
      for (const [i, s] of segments.entries()) {
        const sample = pcm16k.slice(Math.floor(Math.max(0, s.start - padBefore) * 16000), Math.ceil(Math.min(total, s.end + padAfter) * 16000));
        const r = await asr(sample, { language, task: 'transcribe', return_timestamps: false });
        out.push({ ...s, text: r.text.trim() }); log(`  ASR ${i + 1}/${segments.length}: ${r.text.trim()}`);
      }
      return out;
    } finally { await asr.dispose(); }
  },
};

// ---------------------------------------------------------------- Images / video
/** Local, free placeholder used to exercise AI modes end to end without spending money. */
const placeholder = {
  id: 'placeholder', kind: 'image+video', local: true, network: false, description: 'Deterministic local placeholder art for AI scenes (testing only, cost 0).',
  estimate: () => ({ eur: 0, unit: 'asset' }),
  async image(req, { width, height }) {
    const { createCanvas } = require('@napi-rs/canvas');
    const file = path.join(ensureDir(path.join(CACHE, 'assets')), `placeholder-${hashValue({ req, width, height })}.png`);
    if (fs.existsSync(file)) return { file, cached: true };
    const c = createCanvas(width, height), x = c.getContext('2d'), h = parseInt(hashValue(req.prompt).slice(0, 6), 16);
    const g = x.createLinearGradient(0, 0, width, height);
    g.addColorStop(0, `hsl(${h % 360},55%,62%)`); g.addColorStop(1, `hsl(${(h >> 9) % 360},60%,28%)`);
    x.fillStyle = g; x.fillRect(0, 0, width, height);
    for (let i = 0; i < 14; i++) { x.fillStyle = `hsla(${(h + i * 47) % 360},70%,80%,0.18)`; x.beginPath(); x.arc(((h >> i) % 997) / 997 * width, ((h * (i + 3)) % 991) / 991 * height, 40 + (i * 37) % 160, 0, Math.PI * 2); x.fill(); }
    x.fillStyle = '#FFFFFFCC'; x.font = `600 ${Math.round(width / 28)}px Arial`; x.textAlign = 'center';
    x.fillText('PLACEHOLDER · AI', width / 2, height * 0.12);
    writeFile(file, c.toBuffer('image/png'));
    return { file, cached: false };
  },
  async clip(req, { width, height, fps, seconds }) {
    const { ffmpeg } = require('../core/ffmpeg');
    const { file: still } = await placeholder.image(req, { width, height });
    const file = path.join(CACHE, 'assets', `placeholder-clip-${hashValue({ req, width, height, fps, seconds })}.mp4`);
    if (fs.existsSync(file)) return { file, cached: true };
    const frames = Math.ceil(seconds * fps);
    await ffmpeg(['-loop', '1', '-i', still, '-vf', `zoompan=z='1+0.0015*on':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=${frames}:s=${width}x${height}:fps=${fps}`, '-frames:v', String(frames), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', file]);
    return { file, cached: false };
  },
};
function writeFile(file, data) { ensureDir(path.dirname(file)); fs.writeFileSync(file, data); }

/** Paid services, registered so projects can reference them; they refuse to run until configured. */
function paidStub(id, kind, description) {
  return {
    id, kind, local: false, network: true, paid: true, description,
    estimate(units) {
      const price = loadConfig().pricing?.[id];
      return price == null ? { eur: null, unit: kind } : { eur: price * (units ?? 1), unit: kind };
    },
    async image() { throw notConfigured(id); },
    async clip() { throw notConfigured(id); },
  };
}
const notConfigured = id => new StudioError('PROVIDER_NOT_CONFIGURED', `Provider "${id}" is not integrated yet.`, { hint: 'Integrations with paid services require explicit authorisation, credentials in .env and a price in studio.config.json "pricing".' });

const PROVIDERS = {
  research: { youtube: require('./youtube').youtube },
  tts: { edge: edgeTts, elevenlabs: require('./elevenlabs').elevenlabs },
  asr: { 'whisper-local': whisperLocal },
  llm: { 'openai-text': require('./openai').openaiText },
  image: { placeholder, 'openai-image': require('./openai').openaiImage, 'stability-image': paidStub('stability-image', 'image', 'Stability AI images (not integrated).') },
  video: { placeholder, higgsfield: require('./higgsfield').higgsfield, 'runway-video': paidStub('runway-video', 'video', 'Runway image-to-video (not integrated).'), 'luma-video': paidStub('luma-video', 'video', 'Luma Dream Machine (not integrated).') },
};

function getProvider(kind, id) {
  const p = PROVIDERS[kind]?.[id];
  if (!p) throw new StudioError('PROVIDER_UNKNOWN', `Unknown ${kind} provider "${id}"`, { hint: `Available: ${Object.keys(PROVIDERS[kind] ?? {}).join(', ')}` });
  return p;
}
const listProviders = () => Object.entries(PROVIDERS).flatMap(([kind, m]) => Object.values(m).map(p => ({ kind, id: p.id, local: p.local, paid: Boolean(p.paid), description: p.description })));

module.exports = { PROVIDERS, getProvider, listProviders, parseEdgeWords, edgeTts, writeJson };
