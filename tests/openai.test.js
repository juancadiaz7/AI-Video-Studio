'use strict';
// OpenAI text/image adapters and the creative flow against a mocked HTTP layer: no network, no credits, no real key.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

process.env.STUDIO_STORE_DRIVER = 'local';
const KEY = `fake-key-${crypto.randomBytes(6).toString('hex')}`;
process.env.OPENAI_API_KEY = KEY;
process.env.OPENAI_TEXT_MODEL = 'text-test-model';
process.env.OPENAI_IMAGE_MODEL = 'gpt-image-test';

const { openaiText, openaiImage, pickSize, checkModels } = require('../studio/providers/openai');
const { getProvider } = require('../studio/providers');
const { loadConfig } = require('../studio/config');
const { localStore } = require('../studio/store');
const cost = require('../studio/cost');
const ai = require('../studio/ai/creative');
const { ROOT } = require('../studio/core/fsx');

const uniq = label => `${label} ${crypto.randomUUID()}`;
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), crypto.randomBytes(64)]);
const SCHEMA = { type: 'object', properties: { a: { type: 'string' } }, required: ['a'], additionalProperties: false };
const projectId = `openai-test-${crypto.randomBytes(3).toString('hex')}`;
const cacheRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'openai-test-cache-'));
const storeDirs = [];
const textCacheDir = openaiText.cacheDir, imageCacheDir = openaiImage.cacheDir;
openaiText.cacheDir = req => path.join(cacheRoot, 'llm', openaiText.cacheKey(req));
openaiImage.cacheDir = (req, dims) => path.join(cacheRoot, 'image', openaiImage.cacheKey(req, dims));
const pricing = loadConfig().pricing;
// Test prices only: the shipped config has none on purpose (the owner sets the real ones).
const PRICES = {
  'openai-text': { inputPerMTokEur: 2, cachedInputPerMTokEur: 0.5, outputPerMTokEur: 8 },
  'openai-image': { textInputPerMTokEur: 5, imageInputPerMTokEur: 8, imageOutputPerMTokEur: 30, outputTokensEstimate: { low: { '1024x1024': 500, '1024x1536': 600 }, medium: { '1024x1024': 2000, '1024x1536': 2400 }, high: { '1024x1024': 4500, '1024x1536': 7000 } } },
};
Object.assign(pricing, PRICES);
const savedPricing = { ...pricing };

test.before(() => { openaiText.retryDelayMs = 0; openaiImage.retryDelayMs = 0; });
test.after(() => {
  openaiText.fetchImpl = null; openaiImage.fetchImpl = null; for (const k of ['openai-text', 'openai-image']) delete pricing[k];
  openaiText.cacheDir = textCacheDir; openaiImage.cacheDir = imageCacheDir;
  fs.rmSync(cacheRoot, { recursive: true, force: true });
  for (const dir of storeDirs) fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(path.join(ROOT, '.studio', 'ai', projectId), { recursive: true, force: true });
});
test.beforeEach(() => { Object.assign(pricing, savedPricing); });

const res = (status, body, headers = {}) => ({ ok: status < 400, status, headers: { get: k => headers[k.toLowerCase()] ?? null }, text: async () => JSON.stringify(body) });
const textOk = (data, usage = { input_tokens: 100, output_tokens: 50 }) => res(200, { output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(data) }] }], usage });
const imageOk = (usage = { input_tokens: 40, output_tokens: 1000 }) => res(200, { data: [{ b64_json: PNG.toString('base64') }], usage });
function fakeFetch(provider, ...responses) {
  const calls = [];
  provider.fetchImpl = async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); const r = responses.length > 1 ? responses.shift() : responses[0]; if (r instanceof Error) throw r; return typeof r === 'function' ? r(calls.at(-1)) : r; };
  return calls;
}
const treq = (extra = {}) => ({ prompt: uniq('idea'), schema: SCHEMA, schemaName: 'demo', ...extra });

test('providers are registered under the existing registry', () => {
  assert.equal(getProvider('llm', 'openai-text'), openaiText);
  assert.equal(getProvider('image', 'openai-image'), openaiImage);
});

test('text: REST contract, structured output, usage and cache (never billed twice)', async () => {
  const r = treq({ system: 'sys' });
  const calls = fakeFetch(openaiText, textOk({ a: 'hola' }));
  const a = await openaiText.complete(r);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.openai.com/v1/responses');
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${KEY}`);
  assert.equal(calls[0].body.model, 'text-test-model');
  assert.equal(calls[0].body.text.format.type, 'json_schema');
  assert.equal(calls[0].body.text.format.strict, true);
  assert.equal(calls[0].body.instructions, 'sys');
  assert.equal(calls[0].body.store, false);
  assert.ok(!('reasoning' in calls[0].body) && !('temperature' in calls[0].body), 'non-reasoning model: no reasoning block');
  assert.deepEqual(a.data, { a: 'hola' }); assert.deepEqual(a.usage, { tokensIn: 100, tokensOut: 50, cachedIn: 0, reasoningOut: 0 });
  assert.ok(Math.abs(a.costEur - (100 * 2 + 50 * 8) / 1e6) < 1e-12);
  const b = await openaiText.complete(r);
  assert.equal(calls.length, 1, 'cache hit: no second request'); assert.equal(b.cached, true); assert.equal(b.costEur, 0);
  await openaiText.complete({ ...r, prompt: `${r.prompt} v2` });
  assert.equal(calls.length, 2, 'another prompt is another request');
});

test('text: invalid JSON or refusals are reported with the billed usage and not cached', async () => {
  const r = treq();
  fakeFetch(openaiText, res(200, { output: [{ content: [{ type: 'output_text', text: '{cut' }] }], usage: { input_tokens: 10, output_tokens: 20 } }));
  await assert.rejects(openaiText.complete(r), e => e.code === 'OPENAI_INVALID_JSON' && e.usage.tokensOut === 20);
  assert.equal(openaiText.isCached({ ...r, model: 'text-test-model' }), false);
  fakeFetch(openaiText, res(200, { output: [{ content: [{ type: 'refusal', refusal: 'no' }] }], usage: { input_tokens: 5, output_tokens: 1 } }));
  await assert.rejects(openaiText.complete(r), e => e.code === 'OPENAI_REFUSED');
});

test('text: long prompts reach Responses intact and configured context is checked before HTTP', async t => {
  const config = loadConfig(), saved = config.providers;
  t.after(() => { config.providers = saved; });
  const req = treq({ model: 'long-text-test', prompt: uniq('Dirección audiovisual. '.repeat(430)), maxOutputTokens: 1000 });
  config.providers = { 'openai-text': { modelInputBytesPerToken: { [req.model]: 2.5 } } };
  const estimate = openaiText.estimate(req);
  const limits = { [req.model]: estimate.tokensIn + req.maxOutputTokens - 1 };
  config.providers['openai-text'].modelContextTokenLimits = limits;
  const calls = fakeFetch(openaiText, textOk({ a: 'ok' }));
  await assert.rejects(openaiText.complete(req), e => e.code === 'OPENAI_CONTEXT_LIMIT' && e.billed === false);
  assert.equal(calls.length, 0);
  limits[req.model]++;
  const result = await openaiText.complete(req);
  assert.equal(result.data.a, 'ok');
  assert.ok(req.prompt.length > 8000);
  assert.equal(calls[0].body.input, req.prompt);
});

test('text: Responses status distinguishes truncation, incomplete responses, invalid JSON and schema errors', async () => {
  const usage = { input_tokens: 300, output_tokens: 16000, output_tokens_details: { reasoning_tokens: 900 } };
  for (const [body, code] of [
    [{ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output_text: '{"a":', usage }, 'OPENAI_OUTPUT_TRUNCATED'],
    [{ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output_text: '{"a":"valid but unfinished response"}', usage }, 'OPENAI_OUTPUT_TRUNCATED'],
    [{ status: 'incomplete', incomplete_details: { reason: 'content_filter' }, output_text: '', usage }, 'OPENAI_INCOMPLETE'],
    [{ status: 'completed', output_text: '{"a":', usage }, 'OPENAI_INVALID_JSON'],
    [{ status: 'completed', output_text: '{"a":42}', usage }, 'OPENAI_SCHEMA_INVALID'],
    [{ status: 'failed', output_text: '', usage }, 'OPENAI_RESPONSE_FAILED'],
  ]) {
    const request = treq({ maxOutputTokens: 16000 });
    const calls = fakeFetch(openaiText, res(200, { id: 'mock-response', ...body }));
    await assert.rejects(openaiText.complete(request), error => {
      assert.equal(error.code, code);
      assert.equal(error.usage.tokensOut, 16000);
      assert.equal(error.responseDetails.status, body.status);
      assert.equal(error.responseDetails.responseId, 'mock-response');
      assert.equal(error.responseDetails.maxOutputTokens, 16000);
      if (code === 'OPENAI_SCHEMA_INVALID') assert.ok(error.details.schemaErrors.length);
      return true;
    });
    assert.equal(calls.length, 1, 'the provider never retries a billed response on its own');
    assert.equal(openaiText.isCached({ ...request, model: 'text-test-model' }), false);
  }
});

test('text: configured model output limit is checked before any HTTP request', async () => {
  const config = loadConfig(), old = config.providers;
  config.providers = { 'openai-text': { modelOutputTokenLimits: { 'small-text-test': 8192 } } };
  const calls = fakeFetch(openaiText, textOk({ a: 'unused' }));
  try {
    await assert.rejects(openaiText.complete(treq({ model: 'small-text-test', maxOutputTokens: 16000 })), error => error.code === 'OPENAI_BAD_TOKEN_LIMIT' && error.billed === false);
    assert.equal(calls.length, 0);
    assert.equal(openaiText.validateOutputTokens('small-text-test', 8192), 8192);
  } finally { config.providers = old; }
});

test('text: failed Responses calls and missing usage are charged conservatively by the session', async () => {
  const { store, project } = setup(1), session = ai.createSession({ project, store, allowSpend: true });
  const request = treq({ maxOutputTokens: 16000 });
  fakeFetch(openaiText, res(200, {
    status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output_text: '{"a":',
    usage: { input_tokens: 100, output_tokens: 16000 },
  }));
  await assert.rejects(session.text('markdown.storyboard', 'demo', request.prompt, SCHEMA, { maxOutputTokens: 16000 }), error => error.code === 'OPENAI_OUTPUT_TRUNCATED');
  const failed = store.list('costs').find(row => row.outcome === 'failed');
  assert.equal(failed.tokensIn, 100);
  assert.equal(failed.tokensOut, 16000);
  assert.equal(failed.estimatedEur, openaiText.cost(100, 16000));
  const noUsage = treq({ system: ai.SYSTEM });
  fakeFetch(openaiText, res(200, { status: 'completed', output_text: '{"a":"ok"}' }));
  await session.text('markdown.no-usage', 'demo', noUsage.prompt, SCHEMA);
  const succeeded = store.list('costs').find(row => row.outcome === 'succeeded');
  assert.ok(succeeded.estimatedEur > 0, 'missing usage must not turn a billed response into a free call');
});

test('errors: key never leaks; only unbilled failures are retried', async () => {
  let r = treq(), calls = fakeFetch(openaiText, res(429, { error: { message: 'slow down' } }), textOk({ a: 'x' }));
  assert.equal((await openaiText.complete(r)).attempts, 2); assert.equal(calls.length, 2);

  r = treq(); calls = fakeFetch(openaiText, res(500, {}));
  await assert.rejects(openaiText.complete(r), e => e.code === 'OPENAI_SERVER_ERROR' && e.billed === undefined);
  assert.equal(calls.length, 1, 'ambiguous failure: no automatic retry');

  r = treq(); calls = fakeFetch(openaiText, res(401, { error: { message: `bad key ${KEY}` } }));
  await assert.rejects(openaiText.complete(r), e => { assert.equal(e.code, 'OPENAI_AUTH'); assert.equal(e.billed, false); assert.ok(!JSON.stringify(e.toJSON()).includes(KEY)); return true; });

  r = treq(); fakeFetch(openaiText, res(400, { error: { message: `invalid ${KEY}` } }));
  await assert.rejects(openaiText.complete(r), e => e.code === 'OPENAI_REJECTED' && !e.message.includes(KEY) && e.message.includes('[redacted]'));

  r = treq(); fakeFetch(openaiText, Object.assign(new Error('boom'), { name: 'TimeoutError' }));
  calls = fakeFetch(openaiText, Object.assign(new Error('x'), { name: 'TimeoutError' }));
  await assert.rejects(openaiText.complete(r), e => e.code === 'OPENAI_NETWORK' && e.billed === undefined);
  assert.equal(calls.length, 1);

  delete process.env.OPENAI_API_KEY;
  try { await assert.rejects(openaiText.complete(treq()), e => e.code === 'OPENAI_NOT_CONFIGURED'); } finally { process.env.OPENAI_API_KEY = KEY; }
  await assert.rejects(openaiText.complete({ prompt: 'x' }), e => e.code === 'OPENAI_BAD_SCHEMA');
});

test('image: REST contract, transparent layer, PNG cache', async () => {
  const r = { prompt: uniq('hero'), transparent: true, size: '1024x1536', seed: 1 };
  const calls = fakeFetch(openaiImage, imageOk());
  const a = await openaiImage.image(r);
  assert.equal(calls[0].url, 'https://api.openai.com/v1/images/generations');
  assert.deepEqual(calls[0].body, { model: 'gpt-image-test', prompt: r.prompt, n: 1, size: '1024x1536', quality: 'medium', output_format: 'png', background: 'transparent' });
  assert.equal(a.cached, false); assert.equal(a.transparent, true); assert.ok(Math.abs(a.costEur - (40 * 5 + 1000 * 30) / 1e6) < 1e-12, 'real cost from usage tokens');
  assert.deepEqual(fs.readFileSync(a.file), PNG);
  const b = await openaiImage.image(r);
  assert.equal(calls.length, 1); assert.equal(b.cached, true);
  await openaiImage.image({ ...r, seed: 2 });
  assert.equal(calls.length, 2, 'a variation is a different asset');
});

test('image: compatible with assets.generate (req + dims), size picking and validation', async () => {
  assert.equal(pickSize(1080, 1920), '1024x1536'); assert.equal(pickSize(1920, 1080), '1536x1024'); assert.equal(pickSize(1000, 1000), '1024x1024');
  const r = { prompt: uniq('fondo') }, dims = { width: 1080, height: 1920 };
  const calls = fakeFetch(openaiImage, imageOk());
  const out = await openaiImage.image(r, dims);
  assert.equal(calls[0].body.size, '1024x1536'); assert.ok(!('background' in calls[0].body));
  assert.ok(out.file.endsWith('image.png'));
  await assert.rejects(openaiImage.image({ prompt: 'x', size: '10x10' }), e => e.code === 'OPENAI_BAD_SIZE');
  await assert.rejects(openaiImage.image({ prompt: 'x', quality: 'ultra' }), e => e.code === 'OPENAI_BAD_QUALITY');
  fakeFetch(openaiImage, res(200, { data: [{ b64_json: Buffer.from('not a png at all').toString('base64') }] }));
  await assert.rejects(openaiImage.image({ prompt: uniq('bad') }), e => e.code === 'OPENAI_BAD_RESPONSE');
});

test('a missing price gives an unknown estimate, never zero', () => {
  delete pricing['openai-image']; delete pricing['openai-text'];
  assert.equal(openaiImage.estimate(1).eur, null);
  assert.equal(openaiText.estimate({ prompt: 'x', schema: SCHEMA }).eur, null);
  assert.throws(() => cost.checkBudget({ store: localStore(fs.mkdtempSync(path.join(os.tmpdir(), 'oa-'))), project: { id: projectId, budget: { maxEur: 5 } }, step: 's', estimateEur: null, allowSpend: true }), e => e.code === 'BUDGET_UNKNOWN_COST');
});

test('gpt-6-luna: reasoning.effort low, no temperature, usage with cached tokens priced separately', async () => {
  const r = treq({ model: 'gpt-6-luna', temperature: 0.9 });
  const calls = fakeFetch(openaiText, textOk({ a: 'x' }, { input_tokens: 1000, output_tokens: 600, input_tokens_details: { cached_tokens: 400 }, output_tokens_details: { reasoning_tokens: 500 } }));
  const a = await openaiText.complete(r);
  assert.deepEqual(calls[0].body.reasoning, { effort: 'low' }); assert.ok(!('temperature' in calls[0].body));
  assert.equal(calls[0].body.max_output_tokens, 4000);
  assert.equal(a.usage.reasoningOut, 500);
  assert.ok(Math.abs(a.costEur - (600 * 2 + 400 * 0.5 + 600 * 8) / 1e6) < 1e-12);
  await assert.rejects(openaiText.complete(treq({ model: 'gpt-6-luna', reasoningEffort: 'turbo' })), e => e.code === 'OPENAI_BAD_EFFORT');
});

test('gpt-image-2.6-flare: complexity low, token cost split text/image/output, conservative estimates', async () => {
  const r = { prompt: uniq('flare'), model: 'gpt-image-2.6-flare', size: '1024x1536', quality: 'low', transparent: true };
  const calls = fakeFetch(openaiImage, imageOk({ input_tokens: 300, input_tokens_details: { image_tokens: 100, text_tokens: 200 }, output_tokens: 400 }));
  const a = await openaiImage.image(r);
  assert.equal(calls[0].body.complexity, 'low'); assert.equal(calls[0].body.background, 'transparent'); assert.equal(calls[0].body.model, 'gpt-image-2.6-flare');
  assert.deepEqual(a.usage, { tokensIn: 300, textIn: 200, imageIn: 100, tokensOut: 400 });
  assert.ok(Math.abs(a.costEur - (200 * 5 + 100 * 8 + 400 * 30) / 1e6) < 1e-12);
  // estimate: worst case of the quality when no size, always >= any real size; unknown size/quality -> null, never 0
  const e = (q, s) => openaiImage.estimate(1, { quality: q, size: s, promptChars: 300 }).eur;
  assert.ok(e('high', '1024x1536') > e('medium', '1024x1536') && e('medium', '1024x1536') > e('low', '1024x1536'));
  assert.equal(e('high'), e('high', '1024x1536')); assert.equal(e('high', '1536x1024'), null);
  assert.ok(Math.abs(e('high', '1024x1536') - ((100 + 200) * 5 + 7000 * 30) / 1e6) < 1e-12);
  // image without usage books the estimate
  const r2 = { prompt: uniq('nousage'), model: 'gpt-image-2.6-flare', size: '1024x1024', quality: 'medium' };
  fakeFetch(openaiImage, res(200, { data: [{ b64_json: PNG.toString('base64') }] }));
  const b = await openaiImage.image(r2);
  assert.equal(b.costEur, openaiImage.estimate(1, { quality: 'medium', size: '1024x1024', promptChars: r2.prompt.length }).eur); assert.ok(b.costEur > 0);
  await assert.rejects(openaiImage.image({ prompt: 'x', model: 'gpt-image-2.6-flare', complexity: 'max' }), e2 => e2.code === 'OPENAI_BAD_COMPLEXITY');
});

test('checkModels: free GET /v1/models/{id}, reports availability without leaking the key', async () => {
  const seen = [];
  const f = async (url, init) => {
    seen.push({ url, method: init.method, body: init.body });
    return url.endsWith('gpt-6-luna') ? res(200, { id: 'gpt-6-luna' }) : res(404, { error: { message: `The model does not exist ${KEY}` } });
  };
  openaiText.fetchImpl = f; openaiImage.fetchImpl = f;
  const out = await checkModels({ text: 'gpt-6-luna', image: 'gpt-image-gone' });
  assert.deepEqual(seen.map(s => [s.method, s.url, s.body]), [['GET', 'https://api.openai.com/v1/models/gpt-6-luna', undefined], ['GET', 'https://api.openai.com/v1/models/gpt-image-gone', undefined]]);
  assert.equal(out[0].available, true); assert.equal(out[1].available, false); assert.equal(out[1].error, 'OPENAI_REJECTED');
  assert.ok(!JSON.stringify(out).includes(KEY));
});

function setup(maxEur = 1) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oa-'));
  storeDirs.push(dir);
  const store = localStore(dir), project = { id: projectId, title: 'T', budget: { maxEur } };
  return { store, project };
}

test('session: budget guard blocks without --allow-spend and over the project budget; nothing is called', async () => {
  const { store, project } = setup(0.0001);
  const calls = fakeFetch(openaiText, textOk({ a: 'x' }));
  const t = { prompt: uniq('p'), schema: SCHEMA };
  let s = ai.createSession({ project, store, allowSpend: false });
  await assert.rejects(s.text('ai.idea', 'demo', t.prompt, SCHEMA), e => /SPEND|ALLOW/i.test(e.code));
  s = ai.createSession({ project, store, allowSpend: true });
  await assert.rejects(s.text('ai.idea', 'demo', t.prompt, SCHEMA), e => e.code === 'BUDGET_PROJECT_EXCEEDED');
  assert.equal(calls.length, 0);
});

test('session: ledger records tokens, model and cost; failures are booked; cached calls are free', async () => {
  const { store, project } = setup(1);
  const prompt = uniq('ledger');
  const s = ai.createSession({ project, store, allowSpend: true });
  const calls = fakeFetch(openaiText, textOk({ a: 'ok' }, { input_tokens: 1000, output_tokens: 500 }));
  await s.text('ai.idea', 'demo', prompt, SCHEMA);
  const rows = store.list('costs', () => true);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].provider, 'openai-text'); assert.equal(rows[0].model, 'text-test-model');
  assert.equal(rows[0].tokensIn, 1000); assert.equal(rows[0].tokensOut, 500); assert.equal(rows[0].projectId, projectId); assert.equal(rows[0].runId, s.runId);
  assert.ok(Math.abs(rows[0].estimatedEur - 0.006) < 1e-9);
  await s.text('ai.idea', 'demo', prompt, SCHEMA);
  assert.equal(calls.length, 1); assert.equal(store.list('costs', () => true).length, 1, 'cache hit books nothing');

  fakeFetch(openaiText, res(401, { error: { message: 'no' } }));
  await assert.rejects(s.text('ai.script', 'demo', uniq('other'), SCHEMA), e => e.code === 'OPENAI_AUTH');
  const failed = store.list('costs', () => true).find(r => r.outcome === 'failed');
  assert.equal(failed.estimatedEur, 0, 'refused request: nothing billed');
});

test('example flow: idea -> script -> character -> background with layer manifests', async () => {
  const { store, project } = setup(5);
  const brief = uniq('amistad');
  const answers = {
    video_idea: { title: 'Un amigo', logline: 'l', hook: 'h', audience: 'a', tone: 't', twist: 'w' },
    video_script: { title: 'Un amigo', language: 'es', scenes: [{ id: 'scene-1', narration: 'n', visual: 'v', seconds: 8, characters: ['zorro'], background: 'bosque' }] },
    character_sheet: { id: 'zorro', name: 'Zorro', description: 'd',     appearance: `naranja ${brief}`, palette: ['#f60'], expressions: ['feliz'], movableParts: ['cola'] },
        background_sheet: { id: 'bosque', description: `bosque ${brief}`, composition: 'c', palette: ['#0a0'], props: ['tronco'] },
  };
  fakeFetch(openaiText, ({ body }) => textOk(answers[body.text.format.name]));
  const imgCalls = fakeFetch(openaiImage, imageOk());
  const s = ai.createSession({ project, store, allowSpend: true });
  const out = await ai.runExampleFlow(s, { project, brief, expressions: ['feliz'] });
  assert.equal(out.idea.title, 'Un amigo'); assert.equal(imgCalls.length, 3, 'character base + 1 expression + background');
  const cm = JSON.parse(fs.readFileSync(out.characterLayers, 'utf8')), bm = JSON.parse(fs.readFileSync(out.backgroundLayers, 'utf8'));
  assert.deepEqual(cm.layers.map(l => l.id), ['base', 'expr-feliz']); assert.ok(cm.layers.every(l => l.transparent && fs.existsSync(path.join(ROOT, l.file))));
  assert.equal(bm.layers[0].role, 'background'); assert.equal(bm.layers[0].transparent, false);
  assert.equal(store.list('costs', () => true).length, 7, '4 text + 3 images');
  assert.ok(out.costEur > 0 && out.costEur <= 5);
  assert.ok(!JSON.stringify(store.list('costs', () => true)).includes(KEY));
});
