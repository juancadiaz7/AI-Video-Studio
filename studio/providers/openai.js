'use strict';
/**
 * OpenAI adapters (official REST API, native fetch, no SDK):
 *  - `openai-text` (kind "llm"): structured JSON generation through POST /v1/responses (json_schema output).
 *  - `openai-image` (kind "image"): POST /v1/images/generations, PNG output (transparent when asked).
 *
 * Money safety (same policy as ElevenLabs):
 *  - Every request is cached by its full content: an identical request is never billed twice.
 *  - Only failures that cannot have been billed (429, 503, refused connection) are retried; after an
 *    ambiguous failure (timeout, 5xx) nothing is re-sent. Errors carry `billed: false` when certain.
 *  - Billing is by tokens. Prices live in studio.config.json "pricing" (EUR per million tokens):
 *      "openai-text":  { inputPerMTokEur, outputPerMTokEur, cachedInputPerMTokEur? }
 *      "openai-image": { textInputPerMTokEur, imageInputPerMTokEur, imageOutputPerMTokEur,
 *                        outputTokensEstimate: { <quality>: { <WxH>: tokens } } }   (conservative, for the budget guard)
 *    The estimate is an upper bound; the real cost comes from the response `usage`. Without `usage` the
 *    estimate is booked (never 0). A missing price makes the estimate null and the guard refuses to run.
 * The API key is read from OPENAI_API_KEY at call time and never appears in errors or logs.
 */
const fs = require('fs');
const path = require('path');
const Ajv = require('ajv');
const { StudioError } = require('../core/errors');
const { retry } = require('../core/retry');
const { ROOT, ensureDir, hashValue, readJson, writeJson } = require('../core/fsx');
const { loadConfig } = require('../config');
const { cachePolicy, readTextCache, checkCacheExpiry } = require('./text-cache');

const CACHE = path.join(ROOT, '.studio', 'cache');
const BASE_URL = 'https://api.openai.com';
const MODEL_ID = /^[A-Za-z0-9_.:-]{1,64}$/;
const IMAGE_SIZES = ['1024x1024', '1024x1536', '1536x1024'];
const QUALITIES = ['low', 'medium', 'high'];
const MAX_PROMPT_CHARS = 8000;
// Reasoning tokens are billed as output and count against max_output_tokens, so the allowance is generous.
const DEFAULT_MAX_OUTPUT_TOKENS = 4000, REASONING_EFFORTS = ['none', 'low', 'medium', 'high', 'xhigh', 'max'];
const COMPLEXITIES = ['low', 'medium', 'high'];
const isReasoningModel = m => /^(gpt-[56]|o\d)/.test(m);
const responseAjv = new Ajv({ allErrors: true, strict: false });

const fail = (code, message, extra = {}) => new StudioError(code, message, extra);
const model = (envName, explicit) => { loadConfig(); return explicit || process.env[envName] || ''; };
const num = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

/** Shared transport: auth, timeout, error mapping and retry policy. Returns the parsed JSON body. */
async function post(self, endpoint, body, { log = () => {}, method = 'POST' } = {}) {
  const key = process.env.OPENAI_API_KEY ?? (loadConfig(), process.env.OPENAI_API_KEY);
  if (!key) throw fail('OPENAI_NOT_CONFIGURED', 'OPENAI_API_KEY is not set.', { hint: 'Add it to .env (see .env.example).' });
  const redact = s => String(s ?? '').split(key).join('[redacted]').slice(0, 300);
  const doFetch = self.fetchImpl ?? globalThis.fetch;
  const call = async () => {
    let res;
    try {
      res = await doFetch(`${self.baseUrl}${endpoint}`, { method, headers: { Authorization: `Bearer ${key}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(self.timeoutMs) });
    } catch (e) {
      const refused = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'].includes(e?.cause?.code ?? e?.code);
      throw Object.assign(fail('OPENAI_NETWORK', `OpenAI request failed (${redact(e?.name === 'TimeoutError' ? 'timeout' : (e?.cause?.code ?? e?.message ?? 'network error'))}).`,
        { retryable: refused, hint: 'A timeout may still have been billed: check the OpenAI usage page before retrying.' }), refused ? { billed: false } : {});
    }
    const text = await res.text().catch(() => '');
    if (!res.ok) {
      let detail = ''; try { detail = JSON.parse(text)?.error?.message ?? ''; } catch { /* not JSON */ }
      const msg = redact(detail || `HTTP ${res.status}`);
      if (res.status === 401 || res.status === 403) throw Object.assign(fail('OPENAI_AUTH', `OpenAI rejected the credentials (${res.status}).`, { hint: 'Check OPENAI_API_KEY, the project and model access.' }), { billed: false });
      if (res.status === 429) throw Object.assign(fail('OPENAI_RATE_LIMIT', `OpenAI rate limit or quota reached: ${msg}`, { retryable: true, hint: 'If it persists, check billing and quota.' }), { billed: false });
      if (res.status === 503) throw Object.assign(fail('OPENAI_UNAVAILABLE', 'OpenAI is temporarily unavailable.', { retryable: true }), { billed: false });
      if (res.status >= 500) throw fail('OPENAI_SERVER_ERROR', `OpenAI server error (${res.status}).`, { hint: 'It may have been billed; check the usage page before retrying.' });
      throw Object.assign(fail('OPENAI_REJECTED', `OpenAI refused the request (${res.status}): ${msg}`, { hint: 'Check the model name, prompt and parameters.' }), { billed: false });
    }
    try { return JSON.parse(text); } catch { throw fail('OPENAI_BAD_RESPONSE', 'OpenAI returned an unreadable response.', { hint: 'It may have been billed.' }); }
  };
  let attempts = 0;
  const json = await retry(async n => { attempts = n; return call(); }, { attempts: 3, delayMs: self.retryDelayMs, onRetry: (e, n) => log(`  OpenAI retry ${n}: ${e.code}`) });
  return { json, attempts };
}

/** Atomic publish of a cache directory: nothing partial is ever visible. */
function publish(dir, files) {
  const tmp = ensureDir(`${dir}.partial`);
  for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(tmp, name), content);
  fs.rmSync(dir, { recursive: true, force: true }); fs.renameSync(tmp, dir);
}

/* ------------------------------------------------------------------ text */

const openaiText = {
  id: 'openai-text', kind: 'llm', local: false, network: true, paid: true,
  description: 'OpenAI text models: ideas, scripts, scene descriptions and character sheets (structured JSON).',
  fetchImpl: null, baseUrl: BASE_URL, timeoutMs: 90000, retryDelayMs: 1500,
  cacheNow: () => new Date(),

  model: explicit => model('OPENAI_TEXT_MODEL', explicit),
  outputTokenLimit(modelId) {
    const limit = loadConfig().providers?.['openai-text']?.modelOutputTokenLimits?.[modelId];
    if (limit === undefined) return null;
    if (!Number.isSafeInteger(limit) || limit < 1) throw fail('OPENAI_BAD_TOKEN_LIMIT', 'Configured model output token limits must be positive integers.');
    return limit;
  },
  contextTokenLimit(modelId) {
    const limit = loadConfig().providers?.['openai-text']?.modelContextTokenLimits?.[modelId];
    if (limit === undefined) return null;
    if (!Number.isSafeInteger(limit) || limit < 1) throw fail('OPENAI_BAD_TOKEN_LIMIT', 'Configured model context token limits must be positive integers.');
    return limit;
  },
  validateOutputTokens(modelId, tokens = DEFAULT_MAX_OUTPUT_TOKENS) {
    const limit = openaiText.outputTokenLimit(modelId);
    if (!Number.isSafeInteger(tokens) || tokens < 1 || limit !== null && tokens > limit) {
      throw Object.assign(fail('OPENAI_BAD_TOKEN_LIMIT', `Invalid output token allowance ${tokens}${limit !== null ? `; configured limit for ${modelId} is ${limit}` : ''}.`), { billed: false });
    }
    return tokens;
  },
  price() { const p = loadConfig().pricing?.['openai-text']; const i = num(p?.inputPerMTokEur), o = num(p?.outputPerMTokEur); return i == null || o == null ? null : { i, o, c: num(p?.cachedInputPerMTokEur) ?? i }; },
  /** EUR for a token count (cached input tokens are a subset of tokensIn); null when no price is configured. */
  cost(tokensIn, tokensOut, cachedIn = 0) { const p = openaiText.price(); const c = Math.min(Math.max(cachedIn, 0), tokensIn); return p ? (p.i * (tokensIn - c) + p.c * c + p.o * tokensOut) / 1e6 : null; },
  costOfUsage: u => openaiText.cost(u.tokensIn, u.tokensOut, u.cachedIn),
  /** Estimate from UTF-8 bytes plus request framing and the full output allowance. */
  estimate(req) {
    const bytesPerToken = loadConfig().providers?.['openai-text']?.modelInputBytesPerToken?.[req.model] ?? 3;
    if (!Number.isFinite(bytesPerToken) || bytesPerToken < 1) throw fail('OPENAI_BAD_TOKEN_LIMIT', 'Configured model input bytes per token must be a finite number of at least 1.');
    const bytes = [req.system ?? '', req.prompt ?? '', JSON.stringify(req.schema ?? {})].reduce((sum, text) => sum + Buffer.byteLength(text), 0);
    const inTok = 64 + Math.ceil(bytes / bytesPerToken), outTok = req.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS;
    return { eur: openaiText.cost(inTok, outTok), unit: 'tokens', tokensIn: inTok, tokensOut: outTok };
  },

  cacheKey: req => hashValue({ provider: 'openai-text', model: req.model, system: req.system ?? '', prompt: req.prompt, schema: req.schema ?? null, schemaName: req.schemaName ?? null, temperature: req.temperature ?? null, effort: openaiText.effortOf(req), max: req.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS, ...(req.cachePolicy ? { cacheScope: cachePolicy(req).scope } : {}) }),
  /** Reasoning effort sent to reasoning models only ("low" by default: cheapest useful setting). */
  effortOf: req => (isReasoningModel(req.model ?? '') ? (req.reasoningEffort ?? 'low') : null),
  cacheDir: req => path.join(cachePolicy(req)?.root ?? path.join(CACHE, 'llm'), openaiText.cacheKey(req)),
  isCached: req => Boolean(readTextCache(req, openaiText.cacheDir(req), openaiText.cacheNow())),

  /**
   * @param {{model?:string, system?:string, prompt:string, schema:object, schemaName?:string, temperature?:number, maxOutputTokens?:number}} input
   * @returns {Promise<{data:object, usage:{tokensIn:number, tokensOut:number}, model:string, costEur:number|null, cached:boolean, attempts:number}>}
   */
  async complete(input, { log = () => {} } = {}) {
    const req = { ...input, model: openaiText.model(input.model) };
    if (!MODEL_ID.test(req.model)) throw fail('OPENAI_BAD_MODEL', 'Missing or invalid OpenAI text model.', { hint: 'Set OPENAI_TEXT_MODEL in .env.' });
    if (typeof req.prompt !== 'string' || !req.prompt.trim()) throw fail('OPENAI_BAD_PROMPT', 'A non-empty text prompt is required.');
    if (!req.schema || typeof req.schema !== 'object') throw fail('OPENAI_BAD_SCHEMA', 'A JSON schema is required (structured output only).');
    const maxOutputTokens = openaiText.validateOutputTokens(req.model, req.maxOutputTokens);
    const effort = openaiText.effortOf(req);
    if (effort && !REASONING_EFFORTS.includes(effort)) throw fail('OPENAI_BAD_EFFORT', `reasoningEffort must be one of ${REASONING_EFFORTS.join(', ')}.`);
    const dir = openaiText.cacheDir(req), file = path.join(dir, 'response.json');
    const cached = readTextCache(req, dir, openaiText.cacheNow());
    if (cached) return { data: cached.data, usage: cached.usage, model: cached.model, costEur: 0, cached: true, attempts: 0, ...(req.cachePolicy ? { expiresAt: cached.expiresAt } : {}) };
    if (req.cacheOnly) throw Object.assign(fail('OPENAI_CACHE_MISS', 'This text request is not cached; no network call was made.'), { billed: false });
    checkCacheExpiry(req, openaiText.cacheNow());
    const contextLimit = openaiText.contextTokenLimit(req.model);
    if (contextLimit !== null && openaiText.estimate(req).tokensIn + maxOutputTokens > contextLimit) {
      throw Object.assign(fail('OPENAI_CONTEXT_LIMIT', `Estimated input and reserved output exceed the configured ${contextLimit}-token context for ${req.model}.`), { billed: false });
    }

    const body = {
      model: req.model, store: false,
      ...(req.system ? { instructions: req.system } : {}),
      input: req.prompt,
      max_output_tokens: maxOutputTokens,
      ...(effort ? { reasoning: { effort } } : {}),
      // Reasoning models do not accept sampling parameters.
      ...(req.temperature != null && !effort ? { temperature: req.temperature } : {}),
      text: { format: { type: 'json_schema', name: req.schemaName ?? 'result', schema: req.schema, strict: true } },
    };
    const { json, attempts } = await post(openaiText, '/v1/responses', body, { log });
    const usage = json.usage ? { tokensIn: Number(json.usage.input_tokens ?? 0), tokensOut: Number(json.usage.output_tokens ?? 0), cachedIn: Number(json.usage.input_tokens_details?.cached_tokens ?? 0), reasoningOut: Number(json.usage.output_tokens_details?.reasoning_tokens ?? 0) } : null;
    const responseDetails = {
      responseId: json.id ?? null, status: json.status ?? null,
      incompleteDetails: json.incomplete_details ?? null, maxOutputTokens,
    };
    const responseError = (code, message, hint, details = {}) => Object.assign(
      fail(code, message, { hint, details: { ...responseDetails, ...details } }),
      { usage, attempts, responseDetails },
    );
    // The model answer sits in output[].content[].text (or the output_text shortcut).
    const out = json.output_text ?? (json.output ?? []).flatMap(o => o.content ?? []).filter(c => c.type === 'output_text').map(c => c.text).join('');
    const refusal = (json.output ?? []).flatMap(o => o.content ?? []).find(c => c.type === 'refusal');
    if (refusal) throw responseError('OPENAI_REFUSED', 'The model refused to answer this prompt.', 'Rephrase the request.');
    if (json.status === 'incomplete') {
      if (json.incomplete_details?.reason === 'max_output_tokens') {
        throw responseError('OPENAI_OUTPUT_TRUNCATED', 'The response exceeded max_output_tokens before completion.', 'The call is accounted for but is not a successful cache entry. A bounded editorial retry requires budget and authorization.');
      }
      throw responseError('OPENAI_INCOMPLETE', 'OpenAI returned an incomplete response.', 'Inspect incompleteDetails; this is not eligible for a token-limit retry.');
    }
    if (json.status && json.status !== 'completed') throw responseError('OPENAI_RESPONSE_FAILED', `OpenAI response status: ${json.status}.`, 'The response was not completed; inspect the provider status before retrying.');
    let data;
    try { data = JSON.parse(out); } catch {
      throw responseError('OPENAI_INVALID_JSON', 'The completed model response is not valid JSON.', 'No automatic truncation retry: the provider did not report a token-limit interruption.', { outputCharacters: out?.length ?? 0 });
    }
    if (!responseAjv.validate(req.schema, data)) {
      throw responseError('OPENAI_SCHEMA_INVALID', 'The JSON response does not satisfy the requested schema.', 'JSON parsing succeeded; inspect schemaErrors rather than increasing tokens.', {
        schemaErrors: responseAjv.errors.map(error => ({ at: error.instancePath, rule: error.keyword, message: error.message })),
      });
    }
    const costEur = usage ? openaiText.cost(usage.tokensIn, usage.tokensOut, usage.cachedIn) : openaiText.estimate(req).eur;
    // A long HTTP call must not publish metadata that expired while it ran.
    const expiresAt = req.cachePolicy?.expiresAt;
    if (!expiresAt || Date.parse(expiresAt) > openaiText.cacheNow().getTime()) publish(dir, { ...(expiresAt ? { 'expiry.json': JSON.stringify({ expiresAt }) } : {}), 'response.json': JSON.stringify({ provider: 'openai-text', model: req.model, data, usage, costEur, responseDetails, ...(expiresAt ? { expiresAt } : {}) }, null, 2) });
    return { data, usage, model: req.model, costEur, cached: false, attempts, responseDetails, ...(expiresAt ? { expiresAt } : {}) };
  },
};

/* ----------------------------------------------------------------- image */

/** Nearest supported canvas for the requested format (portrait / landscape / square). */
function pickSize(width, height) {
  if (!width || !height) return '1024x1024';
  const r = width / height;
  return r < 0.85 ? '1024x1536' : r > 1.18 ? '1536x1024' : '1024x1024';
}

const openaiImage = {
  id: 'openai-image', kind: 'image', local: false, network: true, paid: true,
  description: 'OpenAI image generation: characters, backgrounds, props and expressions as PNG layers.',
  fetchImpl: null, baseUrl: BASE_URL, timeoutMs: 180000, retryDelayMs: 1500, defaultQuality: 'medium',

  model: explicit => model('OPENAI_IMAGE_MODEL', explicit),
  price() {
    const p = loadConfig().pricing?.['openai-image'];
    const t = num(p?.textInputPerMTokEur), i = num(p?.imageInputPerMTokEur), o = num(p?.imageOutputPerMTokEur);
    return t == null || i == null || o == null ? null : { t, i, o, table: p.outputTokensEstimate ?? {} };
  },
  /** EUR from token counts: text input, image input (edits) and image output are billed at different rates. */
  cost(textIn, tokensOut, imageIn = 0) { const p = openaiImage.price(); return p ? (p.t * textIn + p.i * imageIn + p.o * tokensOut) / 1e6 : null; },
  costOfUsage: u => openaiImage.cost(u.textIn ?? u.tokensIn, u.tokensOut, u.imageIn ?? 0),
  /** Upper-bound output tokens for a quality/size; with no size, the worst case of that quality. null if not configured. */
  outputTokensFor(quality, size) {
    const row = openaiImage.price()?.table?.[quality]; if (!row || typeof row !== 'object') return null;
    const v = size ? num(row[size]) : Math.max(...Object.values(row).map(x => num(x) ?? -1));
    return v == null || v < 0 ? null : v;
  },
  /** Conservative EUR estimate for N images (prompt tokens counted at 3 chars/token plus a fixed overhead). */
  estimate(units = 1, { quality = openaiImage.defaultQuality, size, promptChars = MAX_PROMPT_CHARS } = {}) {
    const out = openaiImage.outputTokensFor(quality, size), per = out == null ? null : openaiImage.cost(Math.ceil(promptChars / 3) + 200, out);
    return { eur: per == null ? null : per * units, unit: 'images' };
  },

  /** Layer images keep their alpha channel only on models that support it (gpt-image-*). */
  supportsTransparency: m => /^gpt-image/.test(m),
  /** `complexity` exists on the GPT-Image-2.5+ families ("low" by default: cheapest planning). */
  supportsComplexity: m => /^gpt-image-2\.([5-9]|\d{2,})/.test(m),
  requestOf(req, { width, height } = {}) {
    const m = openaiImage.model(req.model), size = req.size ?? pickSize(width, height), quality = req.quality ?? openaiImage.defaultQuality;
    return { model: m, size, quality, complexity: openaiImage.supportsComplexity(m) ? (req.complexity ?? 'low') : null, transparent: Boolean(req.transparent) && openaiImage.supportsTransparency(m), prompt: [req.prompt, req.negative && `Avoid: ${req.negative}.`].filter(Boolean).join(' ') };
  },
  cacheKey: (req, dims) => hashValue({ provider: 'openai-image', ...openaiImage.requestOf(req, dims), seed: req.seed ?? null }),
  cacheDir: (req, dims) => path.join(CACHE, 'openai-image', openaiImage.cacheKey(req, dims)),

  /**
   * Compatible with the assets.generate step: image(req, {width,height}) -> {file, cached}.
   * `req.transparent` asks for a cut-out layer; `req.seed` only separates cache entries (variations).
   */
  async image(input, dims = {}, { log = () => {} } = {}) {
    const r = openaiImage.requestOf(input, dims);
    if (!MODEL_ID.test(r.model)) throw fail('OPENAI_BAD_MODEL', 'Missing or invalid OpenAI image model.', { hint: 'Set OPENAI_IMAGE_MODEL in .env.' });
    if (!input.prompt || input.prompt.length > MAX_PROMPT_CHARS) throw fail('OPENAI_BAD_PROMPT', `Prompt must have 1-${MAX_PROMPT_CHARS} characters.`);
    if (!IMAGE_SIZES.includes(r.size)) throw fail('OPENAI_BAD_SIZE', `Image size must be one of ${IMAGE_SIZES.join(', ')}.`);
    if (!QUALITIES.includes(r.quality)) throw fail('OPENAI_BAD_QUALITY', `Image quality must be one of ${QUALITIES.join(', ')}.`);
    if (r.complexity && !COMPLEXITIES.includes(r.complexity)) throw fail('OPENAI_BAD_COMPLEXITY', `Image complexity must be one of ${COMPLEXITIES.join(', ')}.`);
    const dir = openaiImage.cacheDir(input, dims), file = path.join(dir, 'image.png');
    if (fs.existsSync(file) && fs.existsSync(path.join(dir, 'metadata.json'))) return { file, cached: true, attempts: 0, usage: null, costEur: 0, transparent: readJson(path.join(dir, 'metadata.json')).transparent };

    const body = { model: r.model, prompt: r.prompt, n: 1, size: r.size, quality: r.quality, ...(r.complexity ? { complexity: r.complexity } : {}), ...(openaiImage.supportsTransparency(r.model) ? { output_format: 'png', ...(r.transparent ? { background: 'transparent' } : {}) } : {}) };
    const { json, attempts } = await post(openaiImage, '/v1/images/generations', body, { log });
    const b64 = json.data?.[0]?.b64_json, bytes = typeof b64 === 'string' ? Buffer.from(b64, 'base64') : null;
    const u = json.usage, imageIn = Number(u?.input_tokens_details?.image_tokens ?? 0);
    const usage = u ? { tokensIn: Number(u.input_tokens ?? 0), textIn: Math.max(0, Number(u.input_tokens ?? 0) - imageIn), imageIn, tokensOut: Number(u.output_tokens ?? 0) } : null;
    if (!bytes || bytes.length < 8 || bytes.subarray(1, 4).toString('latin1') !== 'PNG') throw Object.assign(fail('OPENAI_BAD_RESPONSE', 'OpenAI returned no valid PNG image.', { hint: 'It may have been billed; check the usage page.' }), { usage });
    // Real cost from usage; without usage the conservative estimate is booked (never zero). Unknown price -> null.
    const costEur = (usage && usage.tokensOut > 0 ? openaiImage.costOfUsage(usage) : null) ?? openaiImage.estimate(1, { quality: r.quality, size: r.size, promptChars: r.prompt.length }).eur;
    publish(dir, { 'image.png': bytes, 'metadata.json': JSON.stringify({ provider: 'openai-image', model: r.model, size: r.size, quality: r.quality, complexity: r.complexity, transparent: r.transparent, usage, costEur, revisedPrompt: json.data?.[0]?.revised_prompt ?? null }, null, 2) });
    return { file, cached: false, attempts, usage, costEur, transparent: r.transparent };
  },
};

/**
 * Free access check (GET /v1/models/{id}, no generation, no cost) for the configured text and image models.
 * Returns [{ role, model, available, status, error? }]; never throws for an unavailable model.
 */
async function checkModels({ text, image } = {}) {
  const out = [];
  for (const [role, provider, explicit] of [['text', openaiText, text], ['image', openaiImage, image]]) {
    const id = provider.model(explicit);
    if (!MODEL_ID.test(id)) { out.push({ role, model: id || null, available: false, error: 'not configured' }); continue; }
    try { const { json } = await post(provider, `/v1/models/${encodeURIComponent(id)}`, null, { method: 'GET' }); out.push({ role, model: id, available: json?.id === id }); }
    catch (e) { out.push({ role, model: id, available: false, error: e.code ?? 'ERROR', detail: e.code === 'OPENAI_REJECTED' ? e.message : undefined }); }
  }
  return out;
}

module.exports = { openaiText, openaiImage, pickSize, checkModels, IMAGE_SIZES };
