'use strict';
/**
 * Higgsfield Image-to-Video and isolated Text-to-Video adapter (official REST API, native fetch, no SDK).
 * Checked against https://docs.higgsfield.ai/docs on 2026-12-21: authentication, model pages, requests,
 * idempotency, file uploads, errors and billing.
 *
 * Money safety: a generation is submitted exactly once per call and never retried here. Errors carry
 * `billed: false` only when the request certainly was not accepted. Credentials are read at call time,
 * sent only to api.higgsfield.ai and removed from error messages.
 */
const { StudioError } = require('../core/errors');
const { loadConfig } = require('../config');

const BASE_URL = 'https://api.higgsfield.ai';
const MAX_DOWNLOAD_BYTES = 300 * 1024 * 1024;
const MODELS = {
  'wan-3.0': {
    endpoint: 'alibaba/wan-3.0/image-to-video', resolutions: ['480p', '720p', '1080p'], seconds: [2, 30],
    // Audio stays off: narration is ElevenLabs' job.
    body: ({ prompt, imageUrl, seconds, resolution }) => ({ prompt, image_url: imageUrl, duration: seconds, resolution, aspect_ratio: '9:16', generate_audio: false }),
  },
  'kling-4.5-preview': {
    // No aspect ratio parameter: the clip follows the reference image. 480p is a draft.
    endpoint: 'kling-video/v4.5-preview/image-to-video', resolutions: ['480p', '1080p'], seconds: [3, 45], followsImageRatio: true,
    body: ({ prompt, imageUrl, seconds, resolution }) => ({ image_url: imageUrl, prompt, duration: seconds, resolution }),
  },
  'seedance-2.0': {
    endpoint: 'bytedance/seedance-2.0/text-to-video', mode: 'text', resolutions: ['480p', '720p', '1080p', '4k'], seconds: [4, 15],
    body: ({ prompt, seconds, resolution }) => ({ prompt, duration: seconds, resolution, aspect_ratio: '9:16', generate_audio: false }),
  },
  'kling-3.0-turbo': {
    endpoint: 'kling-video/v3.0-turbo/text-to-video', mode: 'text', resolutions: ['720p', '1080p'], seconds: [3, 15],
    body: ({ prompt, seconds, resolution }) => ({ prompt, duration: seconds, resolution, aspect_ratio: '9:16' }),
  },
  'kling-3.0-turbo-i2v': {
    endpoint: 'kling-video/v3.0-turbo/image-to-video', resolutions: ['720p', '1080p'], seconds: [3, 15], followsImageRatio: true,
    body: ({ prompt, imageUrl, seconds, resolution }) => ({ prompt, duration: seconds, image_url: imageUrl, resolution }),
  },
};

const fail = (code, message, extra = {}) => new StudioError(code, message, extra);
const httpsUrl = value => { try { return new URL(value).protocol === 'https:'; } catch { return false; } };

function credentials() {
  loadConfig();
  const { HF_API_KEY_ID: id, HF_API_KEY_SECRET: secret, HF_CREDENTIALS: pair } = process.env;
  const value = id && secret ? `${id.trim()}:${secret.trim()}` : pair?.trim();
  if (!value || !value.includes(':')) throw Object.assign(fail('HIGGSFIELD_NOT_CONFIGURED', 'Higgsfield credentials are missing.', { hint: 'Set HF_API_KEY_ID and HF_API_KEY_SECRET in .env (see .env.example).' }), { billed: false });
  return value;
}

const higgsfield = {
  id: 'higgsfield', kind: 'video', local: false, network: true, paid: true,
  description: 'Higgsfield Image-to-Video or Text-to-Video (paid per second; isolated test: higgsfield test).',
  fetchImpl: null, // tests inject a mock
  timeoutMs: 60000,
  MODELS,

  model(id) {
    if (!Object.hasOwn(MODELS, id)) throw fail('HIGGSFIELD_BAD_MODEL', `Unsupported Higgsfield model "${id}".`, { hint: `Available: ${Object.keys(MODELS).join(', ')}.` });
    return MODELS[id];
  },
  validate({ model, resolution, seconds, prompt }) {
    const spec = higgsfield.model(model);
    if (!spec.resolutions.includes(resolution)) throw fail('HIGGSFIELD_BAD_RESOLUTION', `${model} supports ${spec.resolutions.join(', ')} (got ${resolution}).`);
    if (!Number.isInteger(seconds) || seconds < spec.seconds[0] || seconds > spec.seconds[1]) throw fail('HIGGSFIELD_BAD_DURATION', `${model} supports ${spec.seconds[0]}-${spec.seconds[1]} whole seconds.`);
    if (typeof prompt !== 'string' || !prompt.trim()) throw fail('HIGGSFIELD_BAD_PROMPT', 'A motion prompt is required.');
    return spec;
  },
  /** List price from studio.config.json (no network). A missing price stays unknown, never zero. */
  estimate({ model, resolution, seconds }) {
    const price = loadConfig().pricing?.higgsfield?.[model]?.[resolution];
    return { eur: typeof price === 'number' && price > 0 ? price * seconds : null, unit: 'seconds' };
  },
  credentials,

  async call(url, { method = 'POST', body, headers = {} } = {}) {
    const key = credentials();
    if (new URL(url).origin !== BASE_URL) throw Object.assign(fail('HIGGSFIELD_BAD_URL', 'Refusing to send credentials outside api.higgsfield.ai.'), { billed: false });
    const redact = text => [key, ...key.split(':')].reduce((out, part) => out.split(part).join('[redacted]'), String(text ?? '')).slice(0, 300);
    let res;
    try {
      res = await (higgsfield.fetchImpl ?? globalThis.fetch)(url, {
        method, redirect: 'error', signal: AbortSignal.timeout(higgsfield.timeoutMs),
        headers: { Authorization: `Key ${key}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch (e) {
      const refused = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'].includes(e?.cause?.code ?? e?.code);
      throw Object.assign(fail('HIGGSFIELD_NETWORK', `Higgsfield request failed (${redact(e?.name === 'TimeoutError' ? 'timeout' : e?.cause?.code ?? e?.message)}).`, { retryable: true }), refused ? { billed: false } : {});
    }
    const text = await res.text().catch(() => '');
    let json = null; try { json = JSON.parse(text); } catch { /* handled below */ }
    if (!res.ok) {
      const detail = typeof json?.detail === 'string' ? json.detail : json?.detail ? JSON.stringify(json.detail) : '';
      const message = `Higgsfield answered ${res.status}${detail ? `: ${redact(detail)}` : ''}.`;
      const hints = { 401: 'Check the API key id and secret.', 403: 'The account may have insufficient balance.', 404: 'The model or request is not available for this account.', 422: 'The parameters were rejected.', 429: 'The generation queue is full; try later.' };
      // 4xx and 503 are documented rejections; other 5xx leave the outcome unknown.
      const rejected = res.status < 500 || res.status === 503;
      throw Object.assign(fail(rejected ? 'HIGGSFIELD_REJECTED' : 'HIGGSFIELD_SERVER_ERROR', message, { retryable: res.status >= 500, hint: hints[res.status] }), { status: res.status, ...(rejected ? { billed: false } : {}) });
    }
    if (!json) throw fail('HIGGSFIELD_BAD_RESPONSE', 'Higgsfield returned an unreadable response.', { retryable: true });
    return json;
  },

  /** Presigned upload of a local reference image; returns its public URL. Credentials never reach the storage host. */
  async upload(bytes, contentType) {
    const slot = await higgsfield.call(`${BASE_URL}/files/generate-upload-url`, { body: { content_type: contentType } });
    if (!httpsUrl(slot.upload_url) || !httpsUrl(slot.public_url)) throw Object.assign(fail('HIGGSFIELD_BAD_RESPONSE', 'Invalid upload URLs.'), { billed: false });
    let res;
    try { res = await (higgsfield.fetchImpl ?? globalThis.fetch)(slot.upload_url, { method: 'PUT', headers: slot.upload_headers ?? { 'Content-Type': contentType }, body: bytes, signal: AbortSignal.timeout(higgsfield.timeoutMs) }); }
    catch { throw Object.assign(fail('HIGGSFIELD_UPLOAD_FAILED', 'The reference image upload failed; nothing was generated.'), { billed: false }); }
    if (!res.ok) throw Object.assign(fail('HIGGSFIELD_UPLOAD_FAILED', `The reference image upload failed (${res.status}); nothing was generated.`), { billed: false });
    return slot.public_url;
  },
  /** Free price check for exactly these parameters, in USD. */
  async quote(endpoint, body) {
    const json = await higgsfield.call(`${BASE_URL}/estimate/${endpoint}`, { body });
    let usd = typeof json.usd === 'string' && json.usd.trim() ? Number(json.usd) : NaN;
    // The video models answer with their per-second rates as text ({type:"description"}) instead of an amount.
    if (json.type === 'description' && typeof json.pricing_description === 'string') {
      const pattern = new RegExp(`\\b${body.resolution}(?: draft)?:\\s*\\$(\\d+(?:\\.\\d+)?)`, 'g');
      const rates = new Set([...json.pricing_description.matchAll(pattern)].map(match => Number(match[1])));
      if (rates.size === 1) usd = [...rates][0] * body.duration;
    }
    if (!Number.isFinite(usd) || usd <= 0) throw Object.assign(fail('HIGGSFIELD_BAD_RESPONSE', 'The price estimate is unreadable; nothing was generated.'), { billed: false });
    return usd;
  },
  async submit(endpoint, body, idempotencyKey) {
    const json = await higgsfield.call(`${BASE_URL}/${endpoint}`, { body, headers: { 'Idempotency-Key': idempotencyKey } });
    if (typeof json.request_id !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(json.request_id)) throw fail('HIGGSFIELD_BAD_RESPONSE', 'The submission returned no request id.');
    return { requestId: json.request_id, statusUrl: typeof json.status_url === 'string' && json.status_url.startsWith(`${BASE_URL}/`) ? json.status_url : `${BASE_URL}/requests/${json.request_id}/status` };
  },
  status: statusUrl => higgsfield.call(statusUrl, { method: 'GET' }),
  async download(url) {
    if (!httpsUrl(url)) throw fail('HIGGSFIELD_BAD_RESPONSE', 'The output URL is not HTTPS.');
    let res;
    try { res = await (higgsfield.fetchImpl ?? globalThis.fetch)(url, { signal: AbortSignal.timeout(5 * higgsfield.timeoutMs) }); }
    catch { throw fail('HIGGSFIELD_DOWNLOAD_FAILED', 'The video download failed.', { retryable: true, hint: 'Run the same command again; nothing is generated twice.' }); }
    if (!res.ok) throw fail('HIGGSFIELD_DOWNLOAD_FAILED', `The video download failed (${res.status}).`, { retryable: true, hint: 'Outputs are kept for at least seven days.' });
    if (Number(res.headers?.get?.('content-length')) > MAX_DOWNLOAD_BYTES) throw fail('HIGGSFIELD_BAD_OUTPUT', 'The video is larger than 300 MB.');
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > MAX_DOWNLOAD_BYTES) throw fail('HIGGSFIELD_BAD_OUTPUT', 'The video is larger than 300 MB.');
    return bytes;
  },
  /** Not wired into the production pipeline yet. */
  async clip() { throw fail('PROVIDER_NOT_CONFIGURED', 'Higgsfield is not part of the production pipeline yet.', { hint: 'Use: node studio/cli.js higgsfield test' }); },
};

module.exports = { higgsfield, BASE_URL };
