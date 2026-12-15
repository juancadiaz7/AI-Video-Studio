'use strict';
// ElevenLabs adapter and step against a mocked HTTP layer: no network, no credits, no real key.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

process.env.STUDIO_STORE_DRIVER = 'local';
const KEY = `fake-key-${crypto.randomBytes(6).toString('hex')}`;
process.env.ELEVENLABS_API_KEY = KEY;
process.env.ELEVENLABS_VOICE_ID = 'VoiceId1234567890ab';
process.env.ELEVENLABS_MODEL_ID = 'eleven_test_model';

const { elevenlabs, alignmentToWords } = require('../studio/providers/elevenlabs');
const { getProvider } = require('../studio/providers');
const { loadConfig } = require('../studio/config');
const { ffmpeg } = require('../studio/core/ffmpeg');
const { validateProject } = require('../studio/project/load');
const step = require('../studio/steps/tts-synthesize');

const uniq = label => `${label} ${crypto.randomUUID()}`;
const created = [];
let mp3;
test.before(async () => { // a real, tiny mp3 so mediaDuration works in the step test
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'el-')), 'a.mp3');
  await ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'libmp3lame', '-b:a', '64k', file]);
  mp3 = fs.readFileSync(file);
  assert.ok(mp3.length > 1000);
  elevenlabs.retryDelayMs = 0;
});
test.after(() => { for (const r of created) fs.rmSync(elevenlabs.cacheDir(r), { recursive: true, force: true }); elevenlabs.fetchImpl = null; });

const alignmentFor = text => ({ characters: [...text], character_start_times_seconds: [...text].map((_, i) => i * 0.05), character_end_times_seconds: [...text].map((_, i) => i * 0.05 + 0.04) });
const ok = (text, headers = {}) => ({ ok: true, status: 200, headers: { get: k => headers[k.toLowerCase()] ?? null }, text: async () => JSON.stringify({ audio_base64: mp3.toString('base64'), alignment: alignmentFor(text) }) });
const err = (status, body = {}) => ({ ok: false, status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
/** Installs a fake fetch that serves queued responses and records the calls. */
function fakeFetch(...responses) {
  const calls = [];
  elevenlabs.fetchImpl = async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); const r = responses.length > 1 ? responses.shift() : responses[0]; if (r instanceof Error) throw r; return typeof r === 'function' ? r(calls.at(-1)) : r; };
  return calls;
}
const req = (text, extra = {}) => { const r = { text, voice: 'VoiceId1234567890ab', model: 'eleven_test_model', ...extra }; created.push(r); return r; };

test('alignment becomes word timings', () => {
  const w = alignmentToWords(alignmentFor('Hola  mundo.'));
  assert.deepEqual(w.map(x => x.text), ['Hola', 'mundo.']);
  assert.ok(Math.abs(w[0].offset) < 1e-9 && Math.abs(w[0].duration - 0.19) < 1e-9);
  assert.deepEqual(alignmentToWords({ characters: ['a'], character_start_times_seconds: [] }), []);
});

test('request follows the REST contract and the result is cached (never billed twice)', async () => {
  const r = req(uniq('Hola mundo'));
  const calls = fakeFetch(ok(r.text, { 'character-cost': String(r.text.length) }));
  const a = await elevenlabs.synthesize(r);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /^https:\/\/api\.elevenlabs\.io\/v1\/text-to-speech\/VoiceId1234567890ab\/with-timestamps\?output_format=mp3_44100_128$/);
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers['xi-api-key'], KEY);
  assert.deepEqual(calls[0].body, { text: r.text, model_id: 'eleven_test_model' });
  assert.equal(a.cached, false); assert.equal(a.billedChars, r.text.length);   assert.ok(a.words.length >= 2 && fs.existsSync(a.audio));
  const b = await elevenlabs.synthesize(r);
  assert.equal(calls.length, 1, 'cache hit: no second request');
  assert.equal(b.cached, true); assert.deepEqual(b.words, a.words);
  const other = await (async () => { fakeFetch(ok(r.text)); return elevenlabs.synthesize(req(r.text, { voice: 'OtherVoice12345678' })); })();
  assert.equal(other.cached, false, 'another voice is another asset');
  assert.deepEqual(await fakeFetchBody(req(uniq('rapido'), { speed: 1.1 })), { speed: 1.1 });
});
async function fakeFetchBody(r) { const calls = fakeFetch(ok(r.text)); await elevenlabs.synthesize(r); return calls[0].body.voice_settings; }

test('only failures that cannot have been billed are retried', async () => {
  let r = req(uniq('retry 429')), calls = fakeFetch(err(429), ok(r.text));
  const out = await elevenlabs.synthesize(r);
  assert.equal(calls.length, 2); assert.equal(out.attempts, 2);

  for (const [status, code, billed] of [[401, 'ELEVENLABS_AUTH', false], [402, 'ELEVENLABS_QUOTA', false], [422, 'ELEVENLABS_REJECTED', false], [500, 'ELEVENLABS_SERVER_ERROR', undefined]]) {
    r = req(uniq(`fail ${status}`)); calls = fakeFetch(err(status, { detail: { message: `bad ${KEY}` } }));
    await assert.rejects(elevenlabs.synthesize(r), e => e.code === code && e.billed === billed && !JSON.stringify(e.toJSON?.() ?? e.message).includes(KEY) && !e.message.includes(KEY));
    assert.equal(calls.length, 1, `${status} is not retried`);
    assert.equal(elevenlabs.isCached(r), false, 'nothing cached after a failure');
  }
  r = req(uniq('timeout')); calls = fakeFetch(Object.assign(new Error('aborted'), { name: 'TimeoutError' }));
  await assert.rejects(elevenlabs.synthesize(r), e => e.code === 'ELEVENLABS_NETWORK' && e.billed === undefined && !e.retryable);
  assert.equal(calls.length, 1);
  r = req(uniq('refused')); calls = fakeFetch(Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } }));
  await assert.rejects(elevenlabs.synthesize(r), e => e.code === 'ELEVENLABS_NETWORK' && e.billed === false);
  assert.equal(calls.length, 3, 'connection refused is retried (bounded)');
  r = req(uniq('empty')); fakeFetch({ ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ audio_base64: '', alignment: alignmentFor('x') }) });
  await assert.rejects(elevenlabs.synthesize(r), e => e.code === 'ELEVENLABS_BAD_RESPONSE');
});

test('invalid input is refused before any request', async () => {
  const calls = fakeFetch(ok('x'));
  for (const [bad, code] of [[{ voice: '../x' }, 'ELEVENLABS_BAD_VOICE'], [{ model: 'bad model!' }, 'ELEVENLABS_BAD_MODEL'], [{ speed: 2 }, 'ELEVENLABS_BAD_SPEED'], [{ text: 'x'.repeat(5001) }, 'ELEVENLABS_BAD_TEXT']])
    await assert.rejects(elevenlabs.synthesize({ text: uniq('v'), voice: 'VoiceId1234567890ab', model: 'm', ...bad }), e => e.code === code);
  const saved = process.env.ELEVENLABS_API_KEY; process.env.ELEVENLABS_API_KEY = ''; // empty, so .env cannot refill it
  try { await assert.rejects(elevenlabs.synthesize(req(uniq('nokey'))), e => e.code === 'ELEVENLABS_NOT_CONFIGURED'); } finally { process.env.ELEVENLABS_API_KEY = saved; }
  assert.equal(calls.length, 0);
});

const projectWith = (texts, extra = {}) => ({
  characters: [], narration: { tts: { engine: 'elevenlabs', rate: 1, ...extra } },
  scenes: texts.map((text, i) => ({ id: `s${i}`, narration: { text } })),
});
async function withPrice(price, fn) {
  const cfg = loadConfig(), saved = cfg.pricing; cfg.pricing = price == null ? {} : { elevenlabs: price };
  try { return await fn(); } finally { cfg.pricing = saved; }
}

test('step: estimate counts only uncached characters; a missing price is unknown, never zero', async () => {
  const texts = [uniq('uno'), uniq('dos')], project = projectWith(texts);
  await withPrice(0.001, () => {
    const e = step.estimate({ project });
    assert.equal(e.provider, 'elevenlabs'); assert.ok(Math.abs(e.eur - 0.001 * (texts[0].length + texts[1].length)) < 1e-9);
  });
  await withPrice(null, () => assert.equal(step.estimate({ project }).eur, null));
  assert.equal(getProvider('tts', 'edge').paid, undefined);
  assert.equal(step.estimate({ project: { ...projectWith(texts), narration: { tts: { engine: 'edge', rate: 1, voice: 'v', pitch: '+0Hz' } } } }).eur, 0);
});

test('step: bills each scene once, reports spends as they happen and reuses the cache', async () => {
  const texts = [uniq('primera'), uniq('segunda')], project = projectWith(texts);
  texts.forEach(t => created.push({ text: t, voice: 'VoiceId1234567890ab', model: 'eleven_test_model' }));
  const calls = fakeFetch(r => ok(r.body.text)), spends = [];
  await withPrice(0.001, async () => {
    const run = await step.run({ project, log: () => {}, spend: s => spends.push(s) });
    assert.equal(calls.length, 2); assert.equal(run.synthesised, 2);
    assert.deepEqual(spends.map(s => [s.provider, s.outcome, s.units]), texts.map(t => ['elevenlabs', 'succeeded', t.length]));
    assert.ok(spends.every((s, i) => Math.abs(s.estimatedEur - 0.001 * texts[i].length) < 1e-9));
    assert.equal(step.estimate({ project }).eur, 0, 'fully cached: nothing to authorise');
    spends.length = 0;
    await step.run({ project, log: () => {}, spend: s => spends.push(s) });
    assert.equal(calls.length, 2, 'second run makes no request');
    assert.deepEqual(spends.map(s => [s.cached, s.estimatedEur, s.actualEur]), [[true, 0, 0]]);
  });
});

test('step: a failed scene keeps earlier charges and books the right amount for the failure', async () => {
  const texts = [uniq('ok'), uniq('boom')], project = projectWith(texts);
  texts.forEach(t => created.push({ text: t, voice: 'VoiceId1234567890ab', model: 'eleven_test_model' }));
  for (const [response, expected] of [[err(401), { eur: 0 }], [err(500), { eur: 0.001 * texts[1].length }]]) {
    fs.rmSync(elevenlabs.cacheDir({ text: texts[1], voice: 'VoiceId1234567890ab', model: 'eleven_test_model' }), { recursive: true, force: true });
    fakeFetch(c => (c.body.text === texts[0] ? ok(texts[0]) : response));
    const spends = [];
    await withPrice(0.001, () => assert.rejects(step.run({ project, log: () => {}, spend: s => spends.push(s) })));
    const failed = spends.at(-1);
    assert.equal(failed.outcome, 'failed'); assert.ok(Math.abs((failed.actualEur ?? failed.estimatedEur) - expected.eur) < 1e-9);
    assert.equal(spends.filter(s => s.outcome === 'succeeded').length <= 1, true);
  }
});

test('projects can select ElevenLabs and Edge stays valid', () => {
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'projects', 'amistad-faro', 'project.json'), 'utf8'));
  assert.deepEqual(validateProject(JSON.parse(JSON.stringify(raw))), []);
  raw.narration.tts = { engine: 'elevenlabs', voiceId: 'VoiceId1234567890ab', modelId: 'eleven_multilingual_v2', rate: 1 };
  assert.deepEqual(validateProject(raw), []);
  raw.narration.tts.voiceId = 'not a voice!';
  assert.ok(validateProject(raw).length > 0);
});

/* ------------------------------------------------------- performance (v3 / v4) */

const perf = require('../studio/core/performance');
const VOICE = '851ejYcv2BoNPjrkw93G';

test('performance: deliveries compile to audio tags only for tag models; subtitles get the plain words back', () => {
  const d = { emotion: 'suspenseful', intonation: 'suspended', pause: 'long', emphasis: ['nadie', 'inventada'] };
  const text = '¿Y si nadie supiera la verdad?';
  assert.equal(perf.performanceText(text, d, { tags: false }), text, 'older models would read tags aloud');
  assert.equal(perf.performanceText(text, undefined, { tags: true }), text);
  const performed = perf.performanceText(text, d, { tags: true });
  assert.equal(performed, '[suspenseful] [trailing off] ¿Y si NADIE supiera la verdad? … [pauses]', 'unknown emphasis words are dropped');
  const aligned = alignmentToWords(alignmentFor(performed), { tags: true });
  assert.ok(!aligned.some(w => /[[\]]/.test(w.text)));
  const words = perf.restoreWords(aligned, text);
  assert.deepEqual(words.map(w => w.text), text.split(' '));
  assert.equal(perf.restoreWords(aligned, 'otro texto distinto'), null, 'a mismatch is reported, never guessed');
  assert.deepEqual(perf.normalizeDelivery({ emotion: 'rage', intonation: 'x', pause: 'eternal', emphasis: ['a', 'b', 'c'] }, 'a b c'), { emotion: 'neutral', intonation: 'neutral', pause: 'none', emphasis: ['a', 'b'] });
  assert.deepEqual(perf.checkDelivery({ emphasis: ['zz'] }, 'hola mundo'), ['emphasis word "zz" is not in the narration text']);
});

test('provider: eleven_v4 sends tags, continuity and settings; captions stay plain; voice, model and settings change the cache', async () => {
  const plain = uniq('Nadie esperaba encontrar esto'), performed = perf.performanceText(plain, { emotion: 'amazed', emphasis: ['Nadie'] }, { tags: true });
  const r = req(performed, { voice: VOICE, model: 'eleven_v4', plain, previousText: 'Antes.', nextText: 'Despues.', settings: { stability: 0.4, similarity: 0.8 }, seed: 7 });
  const calls = fakeFetch(c => ok(c.body.text));
  const out = await elevenlabs.synthesize(r);
  assert.deepEqual(calls[0].body, { text: performed, model_id: 'eleven_v4', voice_settings: { stability: 0.4, similarity_boost: 0.8 }, previous_text: 'Antes.', next_text: 'Despues.', seed: 7 });
  assert.match(calls[0].url, new RegExp(`/text-to-speech/${VOICE}/with-timestamps`));
  assert.deepEqual(out.words.map(w => w.text), plain.split(' '), 'no tags or capitals in the subtitles');
  for (const change of [{ voice: 'VoiceId1234567890ab' }, { model: 'eleven_multilingual_v2', plain: undefined, text: plain }, { settings: { stability: 0.5, similarity: 0.8 } }]) {
    assert.notEqual(elevenlabs.cachePath(req(r.text, { ...r, ...change })), elevenlabs.cachePath(r), JSON.stringify(change));
  }
  // Requests without the new options keep their old cache key (cached narration is never billed again).
  assert.equal(elevenlabs.cachePath({ text: 'hola', voice: VOICE, model: 'eleven_v4' }), elevenlabs.cachePath({ text: 'hola', voice: VOICE, model: 'eleven_v4', previousText: undefined, settings: undefined }));
});

test('provider: unsupported options per model are refused before any request', async () => {
  const calls = fakeFetch(ok('x'));
  const base = { text: uniq('v'), voice: VOICE };
  for (const [bad, code] of [
    [{ model: 'eleven_v3', previousText: 'a' }, 'ELEVENLABS_UNSUPPORTED'], // no request stitching on v3
    [{ model: 'eleven_v3', speed: 1.1 }, 'ELEVENLABS_UNSUPPORTED'],
    [{ model: 'eleven_v4', speed: 1.1 }, 'ELEVENLABS_UNSUPPORTED'],
    [{ model: 'eleven_v3', settings: { stability: 0.3 } }, 'ELEVENLABS_UNSUPPORTED'],
    [{ model: 'eleven_multilingual_v2', plain: 'v' }, 'ELEVENLABS_UNSUPPORTED'], // tags would be read aloud
    [{ model: 'eleven_v4', settings: { similarity: 2 } }, 'ELEVENLABS_BAD_SETTINGS'],
    [{ model: 'eleven_v4', seed: -1 }, 'ELEVENLABS_BAD_SETTINGS'],
  ]) await assert.rejects(elevenlabs.synthesize({ ...base, ...bad }), e => e.code === code, JSON.stringify(bad));
  assert.equal(calls.length, 0);
});

test('step: performance requests per model; delivery never changes the subtitle text and old projects are unchanged', async () => {
  const texts = [uniq('Primera frase'), uniq('Segunda frase'), uniq('Tercera frase')];
  const directed = (modelId, performance) => {
    const p = projectWith(texts, { voiceId: VOICE, modelId, ...(performance ? { performance } : {}) });
    p.scenes[1].narration.delivery = { emotion: 'mysterious', pause: 'short', emphasis: ['Segunda'] };
    return p;
  };
  const v4 = step.key({ project: directed('eleven_v4', { continuity: true, stability: 0.5 }) }).requests;
  assert.equal(v4[1].text, `[mysterious] ${texts[1].replace('Segunda', 'SEGUNDA')} …`);
  assert.equal(v4[1].plain, texts[1]); assert.equal(v4[0].plain, undefined, 'scenes without delivery are sent as written');
  assert.deepEqual([v4[1].previousText, v4[1].nextText], [texts[0], texts[2]]); assert.equal(v4[0].previousText, undefined);
  assert.deepEqual(v4[1].settings, { stability: 0.5, similarity: undefined });
  const v3 = step.key({ project: directed('eleven_v3', { continuity: true }) }).requests;
  assert.ok(v3[1].text.startsWith('[mysterious]')); assert.equal(v3[1].previousText, undefined, 'v3 has no request stitching');
  const v2 = step.key({ project: directed('eleven_multilingual_v2', { continuity: true }) }).requests;
  assert.equal(v2[1].text, texts[1], 'no tags for models that would read them'); assert.equal(v2[1].previousText, texts[0]);
  assert.equal(step.key({ project: directed('eleven_v4', { tags: false }) }).requests[1].text, texts[1]);
  assert.deepEqual(step.key({ project: projectWith(texts) }).requests[0], { scene: 's0', text: texts[0], voice: 'VoiceId1234567890ab', model: 'eleven_test_model', speed: undefined });
  await withPrice(0.001, () => assert.ok(Math.abs(step.estimate({ project: directed('eleven_v4') }).eur - 0.001 * v4.reduce((s, r) => s + r.text.length, 0)) < 1e-9, 'tags are billed characters'));

  const created4 = v4.map(r => ({ ...r })); created.push(...created4);
  fakeFetch(c => ok(c.body.text));
  const out = await step.run({ project: directed('eleven_v4', { continuity: true, stability: 0.5 }), log: () => {}, spend: () => {} });
  assert.deepEqual(out.scenes[1].words.map(w => w.text), texts[1].split(' '));
});

test('schema: per-scene delivery and tts performance are validated; emphasis must be in the phrase', () => {
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'projects', 'amistad-faro', 'project.json'), 'utf8'));
  const scene = raw.scenes.find(s => s.narration?.text), word = scene.narration.text.split(/\s+/)[0];
  raw.narration.tts = { engine: 'elevenlabs', voiceId: VOICE, modelId: 'eleven_v4', rate: 1, performance: { continuity: true, stability: 0.5, seed: 3 } };
  scene.narration.delivery = { emotion: 'curious', intonation: 'rising', pause: 'short', emphasis: [word] };
  assert.deepEqual(validateProject(raw), []);
  scene.narration.delivery.emphasis = ['palabrainexistente'];
  assert.ok(validateProject(raw).some(p => p.includes('palabrainexistente')));
  scene.narration.delivery = { emotion: 'furious' };
  assert.ok(validateProject(raw).length > 0);
});
