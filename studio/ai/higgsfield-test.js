'use strict';
/**
 * Isolated video test: a text prompt, optionally with a reference image, -> one 5 s clip.
 * The job (and its request id) lives in .studio/higgsfield/<hash>/, so the same inputs never pay twice.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { StudioError } = require('../core/errors');
const { ROOT, ensureDir, readJson, writeJson, sha256, sha256File, hashValue } = require('../core/fsx');
const { ffmpeg, probe } = require('../core/ffmpeg');
const { loadConfig } = require('../config');
const { getStore } = require('../store');
const { getProvider } = require('../providers');
const cost = require('../cost');

const SECONDS = 5;
const STEP = 'video.higgsfield';
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const TERMINAL_FAILURES = ['failed', 'nsfw', 'canceled'];
const fail = (code, message, extra) => new StudioError(code, message, extra);

async function readImage(file) {
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) throw fail('HIGGSFIELD_IMAGE_NOT_FOUND', 'Use --image=<existing JPEG, PNG or WebP file>.');
  if (fs.statSync(file).size > MAX_IMAGE_BYTES) throw fail('HIGGSFIELD_BAD_IMAGE', 'The reference image exceeds 20 MB.');
  const bytes = fs.readFileSync(file);
  const type = bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? 'image/jpeg'
    : bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) ? 'image/png'
      : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP' ? 'image/webp' : null;
  if (!type) throw fail('HIGGSFIELD_BAD_IMAGE', 'The reference image must be a JPEG, PNG or WebP file.');
  let image;
  try { image = await require('@napi-rs/canvas').loadImage(bytes); }
  catch (e) { throw fail('HIGGSFIELD_BAD_IMAGE', 'The reference image cannot be decoded.', { cause: e }); }
  return { bytes, type, width: image.width, height: image.height, sha256: sha256(bytes) };
}

async function inspectClip(file, seconds) {
  let info;
  try { info = probe(file); await ffmpeg(['-xerror', '-i', file, '-f', 'null', '-']); }
  catch (e) { throw fail('HIGGSFIELD_BAD_OUTPUT', 'The downloaded file is not a complete, playable video.', { cause: e }); }
  const video = info.streams.find(s => s.codec_type === 'video'), duration = Number(info.format.duration);
  if (!video || !info.format.format_name.includes('mp4') || !(Math.abs(duration - seconds) <= 1)) throw fail('HIGGSFIELD_BAD_OUTPUT', `Expected an MP4 of about ${seconds} s (got ${duration || 'no'} s).`);
  return { width: video.width, height: video.height, codec: video.codec_name, duration };
}

async function runHiggsfieldTest(input, dependencies = {}) {
  const {
    provider = getProvider('video', 'higgsfield'), jobsDir = path.join(ROOT, '.studio', 'higgsfield'),
    env = process.env, sleep = ms => new Promise(r => setTimeout(r, ms)), pollTimeoutMs = 900000, log = () => {},
  } = dependencies;
  loadConfig();
  const model = input.model ?? 'wan-3.0', resolution = input.resolution ?? (provider.model(model).mode === 'text' ? '720p' : provider.model(model).resolutions[0]), seconds = SECONDS;
  const spec = provider.validate({ model, resolution, seconds, prompt: input.prompt });
  const budget = Number(input.budget ?? 1), id = input.id ?? 'higgsfield-test';
  if (!Number.isFinite(budget) || budget < 0) throw fail('CLI_USAGE', '--budget must be a non-negative number.');
  if (!/^[a-z0-9][a-z0-9-]{1,63}$/.test(id)) throw fail('CLI_USAGE', '--id must be a lower-case slug.');
  if (spec.mode === 'text' && input.image) throw fail('CLI_USAGE', 'Text-to-Video takes a prompt without --image.');
  const image = spec.mode === 'text' ? null : await readImage(input.image);
  const template = spec.body({ prompt: input.prompt.trim(), imageUrl: null, seconds, resolution });
  const key = hashValue({ endpoint: spec.endpoint, body: template, image: image?.sha256 ?? null });
  const dir = path.join(jobsDir, key.slice(0, 32)), jobFile = path.join(dir, 'job.json'), clip = path.join(dir, 'clip.mp4');
  let job = fs.existsSync(jobFile) ? readJson(jobFile) : null;
  const estimateEur = provider.estimate({ model, resolution, seconds }).eur;
  const warnings = image && spec.followsImageRatio && Math.abs(image.width / image.height - 9 / 16) > 0.02 ? [`La imagen es ${image.width}x${image.height}; ${model} conserva su proporción y el clip no será 9:16.`] : [];
  const summary = { model, endpoint: spec.endpoint, resolution, seconds, image: image ? { width: image.width, height: image.height } : null, estimateEur, budgetEur: budget, projectId: id, jobDir: dir, warnings };

  if (job?.state === 'downloaded' && fs.existsSync(clip) && sha256File(clip) === job.clipSha256) {
    return { ...summary, status: 'cached', costEur: 0, requestId: job.requestId, video: clip, media: job.media };
  }
  const store = dependencies.store ?? getStore();
  const project = { id, title: `Higgsfield ${spec.mode === 'text' ? 'Text-to-Video' : 'Image-to-Video'} test`, schemaVersion: 1, budget: { maxEur: budget } };
  if (input.dryRun) {
    return { ...summary, status: 'planned', jobState: job?.state ?? null, newChargeEur: !job || TERMINAL_FAILURES.includes(job.state) ? estimateEur : job.ledgered ? 0 : estimateEur, spentEur: cost.spent(store, { projectId: id }) };
  }

  const save = changes => { job = { ...job, ...changes, updatedAt: new Date().toISOString() }; writeJson(jobFile, job); };
  const ledger = (eur, outcome) => {
    const runId = `higgsfield-${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(3).toString('hex')}`, now = new Date().toISOString();
    // Inside a production the project record already exists and must not be replaced.
    if (!store.get('projects', id)) store.put('projects', id, { id, title: project.title, schemaVersion: 1, specHash: hashValue({ id }), spec: { id }, sourceUpdatedAt: now });
    store.put('runs', runId, { runId, projectId: id, title: project.title, status: outcome, startedAt: now, durationMs: 0, targets: null, steps: [], costEur: eur, error: null });
    cost.record(store, { runId, projectId: id, step: STEP, provider: provider.id, model, estimatedEur: eur, mediaSeconds: seconds, units: 1, outcome });
    save({ ledgered: true, costEur: eur });
  };

  let charged = 0;
  const resumable = job && ['accepted', 'completed', 'downloaded'].includes(job.state);
  if (!resumable) {
    const replay = job?.state === 'submitting';
    if (replay && !input.resubmitUncertain) throw fail('HIGGSFIELD_UNCERTAIN', 'A previous submission has an unknown outcome; nothing was sent again.', { hint: `Check the request in console.higgsfield.ai. --resubmit-uncertain --allow-spend replays it with the same idempotency key. Job: ${jobFile}` });
    if (TERMINAL_FAILURES.includes(job?.state) && !input.retryFailed) throw fail('HIGGSFIELD_GENERATION_FAILED', `The previous generation ended as "${job.state}" (not charged by Higgsfield).`, { hint: 'Change the prompt or image, or add --retry-failed --allow-spend.' });
    if (!input.allowSpend) throw fail('BUDGET_SPEND_NOT_ALLOWED', `This generation would cost about €${estimateEur?.toFixed(2) ?? 'unknown'}.`, { hint: 'Use --dry-run to plan, or --allow-spend to authorise it.' });
    if (env.STUDIO_PAID_EXECUTOR !== 'true') throw fail('BUDGET_EXECUTOR_NOT_AUTHORISED', 'Paid operations are restricted to the authorised executor.', { hint: 'Set STUDIO_PAID_EXECUTOR=true on exactly one machine.' });
    provider.credentials();
    const sync = await store.sync?.({ projectId: id });
    if (sync && !sync.ok) throw fail('BUDGET_REMOTE_UNAVAILABLE', 'The cost ledger could not be synchronized. No provider call was made.');
    const guard = eur => { if (!job?.ledgered || TERMINAL_FAILURES.includes(job.state)) cost.checkBudget({ store, project, step: STEP, estimateEur: eur, allowSpend: true }); };
    guard(estimateEur);

    ensureDir(dir);
    let quoteEur = job?.quoteEur;
    if (!replay) {
      if (image) log('  Subiendo la imagen de referencia...');
      const body = spec.body({ prompt: input.prompt.trim(), imageUrl: image ? await provider.upload(image.bytes, image.type) : null, seconds, resolution });
      // Higgsfield bills in USD; 1 USD is counted as 1 EUR (conservative), like the other providers.
      quoteEur = await provider.quote(spec.endpoint, body);
      log(`  Precio según Higgsfield: ${quoteEur.toFixed(4)} USD`);
      guard(quoteEur);
      const fresh = { version: 1, state: 'submitting', model, endpoint: spec.endpoint, body, imageSha256: image?.sha256 ?? null, idempotencyKey: crypto.randomUUID(), quoteEur, ledgered: false, createdAt: new Date().toISOString() };
      // "wx" makes two concurrent first runs impossible: only one can create the job.
      if (!job) {
        try { fs.writeFileSync(jobFile, JSON.stringify(fresh, null, 2), { flag: 'wx' }); }
        catch (e) { throw e.code === 'EEXIST' ? fail('HIGGSFIELD_LOCKED', 'Another command is already generating this clip.') : e; }
        job = fresh;
      } else { job = {}; save(fresh); }
    }
    const spent = job.ledgered;
    try {
      const accepted = await provider.submit(job.endpoint, job.body, job.idempotencyKey);
      save({ state: 'accepted', ...accepted });
    } catch (error) {
      // A certain rejection of a first submission leaves no job behind; anything doubtful is counted and kept.
      if (error.billed === false) { if (!replay) fs.rmSync(jobFile, { force: true }); }
      else if (!job.ledgered) ledger(quoteEur, 'failed');
      throw error;
    }
    if (!spent) { ledger(quoteEur, 'succeeded'); charged = quoteEur; }
  }

  if (job.state === 'accepted') {
    log(`  Request ${job.requestId}: esperando...`);
    const deadline = Date.now() + pollTimeoutMs;
    for (let delay = 2000, errors = 0; ; delay = Math.min(delay * 1.5, 10000)) {
      let result;
      try { result = await provider.status(job.statusUrl); errors = 0; }
      catch (error) { if (!error.retryable || ++errors > 5) throw error; }
      if (result?.status === 'completed') {
        if (typeof result.video?.url !== 'string') throw fail('HIGGSFIELD_BAD_RESPONSE', 'The completed request has no video URL.');
        save({ state: 'completed', outputUrl: result.video.url }); break;
      }
      if (TERMINAL_FAILURES.includes(result?.status)) {
        save({ state: result.status });
        throw fail('HIGGSFIELD_GENERATION_FAILED', `Higgsfield ended the request as "${result.status}".`, { hint: 'Failed and moderated requests are refunded by Higgsfield; the local ledger keeps the estimate.' });
      }
      if (Date.now() >= deadline) throw fail('HIGGSFIELD_PENDING', 'The generation is still running.', { retryable: true, hint: 'Run the same command again to resume; nothing is generated or charged twice.' });
      await sleep(delay);
    }
  }

  if (!job.outputUrl) throw fail('HIGGSFIELD_BAD_RESPONSE', `The job has no output URL: ${jobFile}`);
  const partial = `${clip}.partial`;
  fs.writeFileSync(partial, await provider.download(job.outputUrl));
  let media;
  try { media = await inspectClip(partial, seconds); }
  catch (error) { fs.renameSync(partial, path.join(dir, 'clip.rejected.mp4')); throw error; }
  fs.renameSync(partial, clip);
  save({ state: 'downloaded', clipSha256: sha256File(clip), media });
  await store.flush?.();
  return { ...summary, status: 'generated', costEur: charged, requestId: job.requestId, video: clip, media };
}

function formatResult(r) {
  const eur = value => value == null ? 'desconocido (falta el precio)' : `€${value.toFixed(4)}`;
  const lines = [`Higgsfield ${r.image ? 'Image-to-Video' : 'Text-to-Video'} · ${r.model} · ${r.resolution} · ${r.seconds} s${r.image ? ` · imagen ${r.image.width}x${r.image.height}` : ' · 9:16'}`];
  if (r.status === 'planned') lines.push(`Estimación de tarifa: ${eur(r.estimateEur)} · cargo nuevo previsto: ${eur(r.newChargeEur)}`, `Presupuesto ${eur(r.budgetEur)} · gastado en ${r.projectId}: ${eur(r.spentEur)}`, `Trabajo previo: ${r.jobState ?? 'ninguno'} · sin llamadas ni gasto (dry-run)`);
  else lines.push(`${r.status === 'cached' ? 'Clip ya generado; sin coste nuevo' : `Clip descargado y validado · cargo registrado ${eur(r.costEur)}`}`, `Request: ${r.requestId}`, `Vídeo: ${r.video} (${r.media.width}x${r.media.height}, ${r.media.duration.toFixed(2)} s, ${r.media.codec})`);
  for (const warning of r.warnings) lines.push(`Aviso: ${warning}`);
  return lines.join('\n');
}

async function runHiggsfieldCommand({ positional, flags, log = console.log, dependencies }) {
  const allowed = ['image', 'prompt', 'model', 'resolution', 'budget', 'id', 'dry-run', 'allow-spend', 'resubmit-uncertain', 'retry-failed'];
  if (positional[1] !== 'test' || positional.length !== 2 || Object.keys(flags).some(k => !allowed.includes(k)) || (flags.image !== undefined && typeof flags.image !== 'string') || typeof flags.prompt !== 'string'
    || ['dry-run', 'allow-spend', 'resubmit-uncertain', 'retry-failed'].some(k => flags[k] !== undefined && flags[k] !== true) || flags['dry-run'] && flags['allow-spend']) {
    throw fail('CLI_USAGE', 'Usage: higgsfield test --prompt="..." --model=seedance-2.0|kling-3.0-turbo [--resolution=720p] [--budget=1] --dry-run | --allow-spend; Image-to-Video also needs --image=<file>.');
  }
  if (!flags.image && !['seedance-2.0', 'kling-3.0-turbo'].includes(flags.model)) throw fail('CLI_USAGE', 'Image-to-Video needs --image=<file>; Text-to-Video needs --model=seedance-2.0 or kling-3.0-turbo.');
  const result = await runHiggsfieldTest({
    image: flags.image, prompt: flags.prompt, model: flags.model, resolution: flags.resolution, budget: flags.budget, id: flags.id,
    dryRun: Boolean(flags['dry-run']), allowSpend: Boolean(flags['allow-spend']), resubmitUncertain: Boolean(flags['resubmit-uncertain']), retryFailed: Boolean(flags['retry-failed']),
  }, { log, ...dependencies });
  log(formatResult(result));
  return result;
}

module.exports = { runHiggsfieldTest, runHiggsfieldCommand, SECONDS };
