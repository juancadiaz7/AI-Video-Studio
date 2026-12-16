'use strict';
/**
 * ElevenLabs text-to-speech adapter (official REST API, native fetch, no SDK).
 * Endpoint: POST /v1/text-to-speech/{voice_id}/with-timestamps, which returns the audio (base64)
 * plus character-level alignment; word timings are derived from it so captions and sync work
 * exactly as with Edge TTS.
 *
 * Money safety:
 *  - Every request is cached by text/voice/model/settings: an unchanged scene is never billed twice.
 *  - Only failures that cannot have been billed (rate limit, refused request, no connection) are retried;
 *    after an ambiguous failure (timeout, 5xx) nothing is re-sent automatically. The error carries
 *    `billed: false | undefined` so the step can book the right ledger entry.
 *  - Price: studio.config.json "pricing.elevenlabs" = EUR per character. Without it the estimate is
 *    unknown and the budget guard refuses to run (never treated as zero).
 * The API key is read from ELEVENLABS_API_KEY at call time and never appears in errors or logs.
 */
const fs = require('fs');
const path = require('path');
const { StudioError } = require('../core/errors');
const { retry } = require('../core/retry');
const { ROOT, ensureDir, hashValue, readJson, writeJson } = require('../core/fsx');
const { loadConfig } = require('../config');
const { stripTagChars, restoreWords } = require('../core/performance');

const CACHE = path.join(ROOT, '.studio', 'cache');
const BASE_URL = 'https://api.elevenlabs.io';
const OUTPUT_FORMAT = 'mp3_44100_128';
const DEFAULT_MODEL = 'eleven_multilingual_v2';
const MAX_CHARS = 5000;
const VOICE_ID = /^[A-Za-z0-9]{10,40}$/, MODEL_ID = /^[A-Za-z0-9_.-]{1,64}$/;
const SPEED_RANGE = [0.7, 1.2];
/**
 * What each text-to-speech model accepts (official docs, checked 2026-12):
 *  - tags: audio tags such as [curious] direct the delivery (v3, v4); older models would read them aloud.
 *  - continuity: previous_text / next_text ("request stitching"); not available for eleven_v3.
 *  - speed / style: voice settings; Eleven v4 only has stability and similarity, v3 is treated the same way.
 *  - stability: allowed values (v3 only accepts 0, 0.5 and 1: Creative / Natural / Robust).
 * All of them return character timings through /with-timestamps and cost the same per character on the API.
 * Unknown models keep the previous plain behaviour (no tags, no continuity).
 */
const MODELS = {
  eleven_v4: { label: 'Eleven v4', tags: true, continuity: true, speed: false, style: false },
  eleven_v3: { label: 'Eleven v3', tags: true, continuity: false, speed: false, style: false, stability: [0, 0.5, 1] },
  eleven_multilingual_v2: { label: 'Eleven Multilingual v2', tags: false, continuity: true, speed: true, style: true },
  eleven_flash_v2_5: { label: 'Eleven Flash v2.5', tags: false, continuity: true, speed: true, style: true },
};
const PLAIN = { label: 'unknown model', tags: false, continuity: false, speed: true, style: true, known: false };
const modelCapabilities = model => (MODELS[model] ? { ...MODELS[model], known: true } : PLAIN);

const fail = (code, message, extra = {}) => new StudioError(code, message, extra);

/** Voice and model for a request: explicit project values first, then the .env defaults. */
function resolveVoice(explicit) { loadConfig(); return explicit || process.env.ELEVENLABS_VOICE_ID || ''; }
function resolveModel(explicit) { loadConfig(); return explicit || process.env.ELEVENLABS_MODEL_ID || DEFAULT_MODEL; }
const looksLikeVoiceId = v => typeof v === 'string' && VOICE_ID.test(v);

/** Character alignment -> words {text, offset, duration} in seconds. With `tags`, audio tags such as [curious] are not words. */
function alignmentToWords(alignment, { tags = false } = {}) {
  const raw = alignment?.characters, starts = alignment?.character_start_times_seconds, ends = alignment?.character_end_times_seconds;
  if (!Array.isArray(raw) || raw.length !== starts?.length || raw.length !== ends?.length) return [];
  const chars = tags ? stripTagChars(raw) : raw;
  const words = [];
  let cur = null;
  chars.forEach((ch, i) => {
    if (/\s/.test(ch)) { cur = null; return; }
    if (!cur) { cur = { text: '', offset: Number(starts[i]), duration: 0 }; words.push(cur); }
    cur.text += ch; cur.duration = Number(ends[i]) - cur.offset;
  });
  return words.filter(w => Number.isFinite(w.offset) && Number.isFinite(w.duration) && w.duration >= 0);
}

const elevenlabs = {
  id: 'elevenlabs', kind: 'tts', local: false, network: true, paid: true,
  description: 'ElevenLabs neural voices (paid per character; REST API with word timings).',
  fetchImpl: null, // tests inject a mock; default is the global fetch
  baseUrl: BASE_URL, timeoutMs: 60000, retryDelayMs: 1500,

  price() { const p = loadConfig().pricing?.elevenlabs; return typeof p === 'number' && p >= 0 ? p : null; },
  /** Estimated EUR for a number of characters, or null when no price is configured. */
  estimate(chars) { const p = elevenlabs.price(); return { eur: p == null ? null : p * chars, unit: 'chars' }; },

  // Everything that changes the audio is in the key (voice, model, performed text, settings, neighbours, seed); optional
  // fields are left out when unset, so assets cached before they existed keep their key.
  cacheKey: req => hashValue({ provider: 'elevenlabs', text: req.text, voice: req.voice, model: req.model, speed: req.speed ?? null, format: OUTPUT_FORMAT,
    plain: req.plain, settings: req.settings, previousText: req.previousText, nextText: req.nextText, seed: req.seed }),
  cacheDir: req => path.join(CACHE, 'tts', elevenlabs.cacheKey(req)),
  cachePath: req => path.join(elevenlabs.cacheDir(req), 'audio.mp3'),
  isCached(req) { const d = elevenlabs.cacheDir(req); return fs.existsSync(path.join(d, 'audio.mp3')) && fs.existsSync(path.join(d, 'metadata.json')); },

  /** @returns {Promise<{audio:string, words:object[], cached:boolean, attempts:number, billedChars:number|null}>} */
  async synthesize(req, { log = () => {}, cacheOnly = false } = {}) {
    const dir = elevenlabs.cacheDir(req), audio = path.join(dir, 'audio.mp3'), meta = path.join(dir, 'metadata.json');
    if (elevenlabs.isCached(req)) return { audio, words: readJson(meta).words, cached: true, attempts: 0, billedChars: 0 };
    if (cacheOnly) throw Object.assign(fail('ELEVENLABS_CACHE_MISS', 'Voice cache unavailable. No request was sent.'), { billed:false });

    const key = process.env.ELEVENLABS_API_KEY ?? (loadConfig(), process.env.ELEVENLABS_API_KEY);
    if (!key) throw fail('ELEVENLABS_NOT_CONFIGURED', 'ELEVENLABS_API_KEY is not set.', { hint: 'Add it to .env (see .env.example).' });
    if (!VOICE_ID.test(req.voice ?? '')) throw fail('ELEVENLABS_BAD_VOICE', 'Missing or invalid ElevenLabs voice id.', { hint: 'Set ELEVENLABS_VOICE_ID in .env or narration.tts.voiceId in project.json.' });
    if (!MODEL_ID.test(req.model ?? '')) throw fail('ELEVENLABS_BAD_MODEL', 'Invalid ElevenLabs model id.', { hint: 'Set ELEVENLABS_MODEL_ID in .env or narration.tts.modelId in project.json.' });
    if (!req.text || req.text.length > MAX_CHARS) throw fail('ELEVENLABS_BAD_TEXT', `Text must have 1-${MAX_CHARS} characters (got ${req.text?.length ?? 0}).`, { hint: 'Split the scene narration.' });
    if (req.speed != null && !(req.speed >= SPEED_RANGE[0] && req.speed <= SPEED_RANGE[1])) throw fail('ELEVENLABS_BAD_SPEED', `ElevenLabs speed must be between ${SPEED_RANGE[0]} and ${SPEED_RANGE[1]}.`);
    const caps = modelCapabilities(req.model), unsupported = what => fail('ELEVENLABS_UNSUPPORTED', `${caps.label} (${req.model}) does not support ${what}.`, { hint: 'Change narration.tts (rate, performance) or use another --voice-model.' });
    if (req.speed != null && req.speed !== 1 && !caps.speed) throw unsupported('speed (narration.tts.rate must be 1)');
    if ((req.previousText || req.nextText) && !caps.continuity) throw unsupported('previous_text / next_text');
    if (req.plain && !caps.tags) throw unsupported('audio tags');
    const s = req.settings ?? {};
    for (const k of ['stability', 'similarity']) if (s[k] != null && !(s[k] >= 0 && s[k] <= 1)) throw fail('ELEVENLABS_BAD_SETTINGS', `Voice ${k} must be between 0 and 1.`);
    if (s.stability != null && caps.stability && !caps.stability.includes(s.stability)) throw unsupported(`stability ${s.stability} (allowed: ${caps.stability.join(', ')})`);
    if (req.seed != null && !(Number.isInteger(req.seed) && req.seed >= 0 && req.seed <= 4294967295)) throw fail('ELEVENLABS_BAD_SETTINGS', 'The seed must be an integer between 0 and 4294967295.');

    const redact = s => String(s ?? '').split(key).join('[redacted]').slice(0, 300);
    const voiceSettings = {
      ...(s.stability != null ? { stability: s.stability } : {}), ...(s.similarity != null ? { similarity_boost: s.similarity } : {}),
      ...(req.speed != null && req.speed !== 1 ? { speed: req.speed } : {}),
    };
    const body = {
      text: req.text, model_id: req.model, ...(Object.keys(voiceSettings).length ? { voice_settings: voiceSettings } : {}),
      ...(req.previousText ? { previous_text: req.previousText } : {}), ...(req.nextText ? { next_text: req.nextText } : {}), ...(req.seed != null ? { seed: req.seed } : {}),
    };
    const url = `${elevenlabs.baseUrl}/v1/text-to-speech/${encodeURIComponent(req.voice)}/with-timestamps?output_format=${OUTPUT_FORMAT}`;
    const doFetch = elevenlabs.fetchImpl ?? globalThis.fetch;

    const call = async () => {
      let res;
      try {
        res = await doFetch(url, { method: 'POST', headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(elevenlabs.timeoutMs) });
      } catch (e) {
        const refused = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'].includes(e?.cause?.code ?? e?.code);
        throw Object.assign(fail('ELEVENLABS_NETWORK', `ElevenLabs request failed (${redact(e?.name === 'TimeoutError' ? 'timeout' : (e?.cause?.code ?? e?.message ?? 'network error'))}).`,
          { retryable: refused, hint: 'Check the connection. A timeout may still have been billed: check the ElevenLabs dashboard before retrying.' }), refused ? { billed: false } : {});
      }
      const text = await res.text().catch(() => '');
      if (!res.ok) {
        let detail = ''; try { const j = JSON.parse(text); detail = typeof j.detail === 'string' ? j.detail : (j.detail?.message ?? ''); } catch { /* not JSON */ }
        const msg = redact(detail || `HTTP ${res.status}`);
        if (res.status === 401 || res.status === 403) throw Object.assign(fail('ELEVENLABS_AUTH', `ElevenLabs rejected the credentials (${res.status}).`, { hint: 'Check ELEVENLABS_API_KEY and its permissions.' }), { billed: false });
        if (res.status === 402) throw Object.assign(fail('ELEVENLABS_QUOTA', `ElevenLabs quota or payment problem: ${msg}`, { hint: 'Check the subscription and remaining credits.' }), { billed: false });
        if (res.status === 429) throw Object.assign(fail('ELEVENLABS_RATE_LIMIT', 'ElevenLabs rate limit reached.', { retryable: true }), { billed: false });
        if (res.status === 503) throw Object.assign(fail('ELEVENLABS_UNAVAILABLE', 'ElevenLabs is temporarily unavailable.', { retryable: true }), { billed: false });
        if (res.status >= 500) throw fail('ELEVENLABS_SERVER_ERROR', `ElevenLabs server error (${res.status}).`, { hint: 'It may have been billed; check the dashboard before retrying.' });
        throw Object.assign(fail('ELEVENLABS_REJECTED', `ElevenLabs refused the request (${res.status}): ${msg}`, { hint: 'Check the voice id, model id and text.' }), { billed: false });
      }
      let json; try { json = JSON.parse(text); } catch { throw fail('ELEVENLABS_BAD_RESPONSE', 'ElevenLabs returned an unreadable response.'); }
      const bytes = typeof json.audio_base64 === 'string' ? Buffer.from(json.audio_base64, 'base64') : null;
      if (!bytes || bytes.length < 1000) throw fail('ELEVENLABS_BAD_RESPONSE', 'ElevenLabs returned empty audio.', { hint: 'It may have been billed; check the dashboard.' });
      const aligned = alignmentToWords(json.alignment ?? json.normalized_alignment, { tags: Boolean(req.plain) });
      // A performed text (tags, capitals, pauses) is mapped back onto the narration words: subtitles show what is said.
      const words = req.plain ? restoreWords(aligned, req.plain) : aligned;
      if (!words) throw fail('ELEVENLABS_BAD_RESPONSE', 'The word timings of the performed text do not match the narration words.', { hint: 'The audio was probably billed. Check the scene text and its delivery (emphasis words) in project.json.' });
      if (!words.length) throw fail('ELEVENLABS_BAD_RESPONSE', 'ElevenLabs returned no word timings.', { hint: 'Captions and sync need them; the audio was probably billed.' });
      const billed = Number(res.headers?.get?.('character-cost'));
      return { bytes, words, billedChars: Number.isFinite(billed) && billed > 0 ? billed : req.text.length };
    };

    let attempts = 0;
    const out = await retry(async n => { attempts = n; return call(); }, { attempts: 3, delayMs: elevenlabs.retryDelayMs, onRetry: (e, n) => log(`  ElevenLabs retry ${n}: ${e.code}`) });
    // Atomic publish: the billed result is on disk before anything else can fail.
    const tmp = ensureDir(`${dir}.partial`);
    fs.writeFileSync(path.join(tmp, 'audio.mp3'), out.bytes);
    writeJson(path.join(tmp, 'metadata.json'), { provider: 'elevenlabs', model: req.model, voice: req.voice, ...(req.plain ? { performed: req.text } : {}), ...(req.settings ? { settings: req.settings } : {}), words: out.words, billedChars: out.billedChars });
    fs.rmSync(dir, { recursive: true, force: true }); fs.renameSync(tmp, dir);
    return { audio, words: out.words, cached: false, attempts, billedChars: out.billedChars };
  },
};

module.exports = { elevenlabs, alignmentToWords, resolveVoice, resolveModel, looksLikeVoiceId, modelCapabilities, MODELS, SPEED_RANGE };
