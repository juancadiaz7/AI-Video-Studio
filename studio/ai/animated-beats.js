'use strict';
/**
 * Animated beats of a written storyboard. Higgsfield can use the beat visual prompt directly (Text-to-Video)
 * or animate its illustration (Image-to-Video). Jobs, caching, budget and ledger are the validated
 * Higgsfield ones (./higgsfield-test.js), charged to the production's project.
 */
const fs = require('fs');
const path = require('path');
const { StudioError } = require('../core/errors');
const { ROOT, sha256File, ensureDir, hashValue, readJson } = require('../core/fsx');
const { getProvider } = require('../providers');
const cost = require('../cost');
const { runHiggsfieldTest, SECONDS } = require('./higgsfield-test');

const KEEP_STYLE = 'Keep the 2D illustration style, the character design and the composition unchanged. No text, no new characters.';
const styleLock = plan => /\b3d\b/i.test(`${plan.style?.look ?? ''} ${plan.style?.illustration ?? ''}`)
  ? 'Preserve the reference image character design, 3D materials and composition. No text, no new characters.' : KEEP_STYLE;
const availableImageProvider = id => {
  const provider = getProvider('image', id);
  if (id !== 'placeholder' && (typeof provider.requestOf !== 'function' || typeof provider.image !== 'function' || typeof provider.isCached !== 'function' && typeof provider.cacheDir !== 'function')) throw new Error(`imageProvider ${id} is not integrated for beat illustrations`);
};
const settingsOf = animate => {
  const model = animate.model ?? 'wan-3.0', spec = getProvider('video', 'higgsfield').model(model);
  return { model, resolution: animate.resolution ?? (spec.mode === 'text' ? '720p' : spec.resolutions[0]), seconds: SECONDS };
};
const sourceFile = source => {
  const file = path.resolve(ROOT, source);
  if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) throw new StudioError('PRODUCE_ASSET', `Storyboard asset not found inside the workspace: ${source}`);
  return file;
};
const animated = plan => plan.beats.map((beat, index) => ({ beat, index })).filter(x => x.beat.animate?.provider === 'higgsfield');

/** Problems of the optional `animate` fields; storyboards without them are unaffected. */
function animationProblems(plan) {
  const provider = getProvider('video', 'higgsfield');
  return plan.beats.flatMap((beat, index) => {
    const a = beat.animate, at = `beat ${index + 1}.animate`;
    if (!a) return [];
    try {
      if (a.provider === 'graphics') {
        if (typeof a.source !== 'string' || !/\.svg$/i.test(a.source)) throw new Error('graphics needs an existing SVG source');
        sourceFile(a.source); return [];
      }
      if (a.provider === 'local') {
        if (a.image) { if (!/\.(png|jpe?g|webp|svg)$/i.test(a.image)) throw new Error('local image must be PNG, JPEG, WebP or SVG'); sourceFile(a.image); }
        else availableImageProvider(a.imageProvider ?? 'openai-image');
        return [];
      }
      if (a.provider !== 'higgsfield') throw new Error('provider must be higgsfield, local or graphics');
      const settings = settingsOf(a), mode = provider.model(settings.model).mode;
      if (a.clip) { if (!/\.mp4$/i.test(a.clip)) throw new Error('existing clip must be MP4'); sourceFile(a.clip); return []; }
      if (mode === 'text' && (a.image || a.imageProvider)) throw new Error('Text-to-Video uses the beat visual prompt without an image');
      if (mode !== 'text' && !a.motion?.trim()) throw new Error('Image-to-Video needs a motion prompt');
      if (mode !== 'text' && !a.image) availableImageProvider(a.imageProvider ?? 'openai-image');
      if (a.image) sourceFile(a.image);
      provider.validate({ ...settings, prompt: mode === 'text' ? beat.visual : a.motion });
      return [];
    } catch (e) { return [`${at}: ${e.message}`]; }
  });
}

/** List price of every animated beat, minus what this project has already paid Higgsfield. */
function cachedClip(beat, index, plan, { promptForBeat, illustration } = {}) {
  if (!promptForBeat) return false;
  const settings = settingsOf(beat.animate), spec = getProvider('video', 'higgsfield').model(settings.model);
  let imageHash = null;
  if (spec.mode !== 'text') {
    const image = illustration?.(index);
    if (!image || !fs.existsSync(image)) return false;
    const crop = image.replace(/\.[^.]+$/, `.motion-${sha256File(image).slice(0, 12)}.png`);
    if (!fs.existsSync(crop)) return false;
    imageHash = sha256File(crop);
  }
  const prompt = spec.mode === 'text' ? promptForBeat(beat) : `${beat.animate.motion.trim()} ${styleLock(plan)}`;
  const body = spec.body({ prompt, imageUrl: null, seconds: SECONDS, resolution: settings.resolution });
  const key = hashValue({ endpoint: spec.endpoint, body, image: imageHash });
  const dir = path.join(ROOT, '.studio', 'higgsfield', key.slice(0, 32));
  if (!fs.existsSync(path.join(dir, 'job.json')) || !fs.existsSync(path.join(dir, 'clip.mp4'))) return false;
  try {
    const job = readJson(path.join(dir, 'job.json'));
    return job.state === 'downloaded' && job.clipSha256 === sha256File(path.join(dir, 'clip.mp4'));
  } catch { return false; }
}
function clipsRemaining(plan, store, projectId, options = {}) {
  const provider = getProvider('video', 'higgsfield');
  let total = 0;
  for (const { beat, index } of animated(plan)) {
    if (beat.animate.clip || cachedClip(beat, index, plan, options)) continue;
    const eur = provider.estimate(settingsOf(beat.animate)).eur;
    if (eur == null) throw new StudioError('BUDGET_UNKNOWN_COST', 'The Higgsfield price is not configured.', { hint: 'Add "higgsfield" to studio.config.json "pricing".' });
    total += eur;
  }
  const paid = store ? store.list('costs', e => e.projectId === projectId && e.provider === 'higgsfield').reduce((s, e) => s + Number(e.actualEur ?? e.estimatedEur ?? 0), 0) : 0;
  return Math.max(0, total - paid);
}

/** Fails before the first paid call of the production if the clips could not be generated later. */
function assertCanAnimate(plan, { store, projectId, offline, env = process.env, provider = getProvider('video', 'higgsfield'), ...options }) {
  if (!animated(plan).length || clipsRemaining(plan, store, projectId, options) === 0) return;
  if (offline) throw new StudioError('HIGGSFIELD_OFFLINE', 'The animated clips are not generated yet; offline mode cannot create them.');
  if (env.STUDIO_PAID_EXECUTOR !== 'true') throw new StudioError('BUDGET_EXECUTOR_NOT_AUTHORISED', 'Animated beats need STUDIO_PAID_EXECUTOR=true. Nothing was billed.');
  provider.credentials();
}

/** 9:16 centre crop of the illustration: the same framing the still would have on screen. */
async function referenceImage(illustration) {
  const file = illustration.replace(/\.[^.]+$/, `.motion-${sha256File(illustration).slice(0, 12)}.png`);
  if (fs.existsSync(file)) return file;
  const { createCanvas, loadImage } = require('@napi-rs/canvas');
  const image = await loadImage(illustration);
  const width = Math.min(image.width, Math.round(image.height * 9 / 16)), height = Math.min(image.height, Math.round(width * 16 / 9));
  const canvas = createCanvas(width, height);
  canvas.getContext('2d').drawImage(image, (image.width - width) / 2, (image.height - height) / 2, width, height, 0, 0, width, height);
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, canvas.toBuffer('image/png'));
  return file;
}

async function generateClips(plan, { projectId, budget, allowSpend, store, illustration, clip, promptForBeat, log, dependencies = {} }) {
  for (const { beat, index } of animated(plan)) {
    if (beat.animate.clip) {
      ensureDir(path.dirname(clip(index)));
      fs.copyFileSync(sourceFile(beat.animate.clip), clip(index));
      log(`  beat ${index + 1}: existing clip reused`);
      continue;
    }
    log(`  Higgsfield, beat ${index + 1}:`);
    const mode = getProvider('video', 'higgsfield').model(settingsOf(beat.animate).model).mode;
    const result = await runHiggsfieldTest({
      ...(mode === 'text' ? { prompt: promptForBeat(beat) } : {
        image: await referenceImage(illustration(index)), prompt: `${beat.animate.motion.trim()} ${styleLock(plan)}`,
      }),
      ...settingsOf(beat.animate), budget, id: projectId, allowSpend,
    }, { store, log, ...dependencies });
    ensureDir(path.dirname(clip(index)));
    fs.copyFileSync(result.video, clip(index));
    log(`  beat ${index + 1}: ${result.status === 'cached' ? 'clip reused' : `clip generated (€${result.costEur.toFixed(4)})`}`);
  }
}

module.exports = { animated, animationProblems, clipsRemaining, assertCanAnimate, referenceImage, generateClips, sourceFile, settingsOf };
