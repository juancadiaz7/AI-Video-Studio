'use strict';
/**
 * Creative direction on top of the provider layer: video idea -> short script -> character sheet -> background.
 * Text comes back as schema-validated JSON (the model never runs commands); images come back as PNG layers
 * plus a `*.layers.json` manifest the layered 2D animation engine can consume.
 *
 * Every paid call goes through the same budget guard and cost ledger as the video pipeline, and every
 * identical request is served from the provider cache without charge.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { StudioError } = require('../core/errors');
const { ROOT, ensureDir, hashValue, writeJson } = require('../core/fsx');
const { getProvider } = require('../providers');
const cost = require('../cost');

const str = (description, extra = {}) => ({ type: 'string', description, ...extra });
const arr = (items, extra = {}) => ({ type: 'array', items, ...extra });
const obj = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });

const SCHEMAS = {
  idea: obj({ title: str('Catchy title'), logline: str('One sentence premise'), hook: str('First 3 seconds, one line'), audience: str('Target audience'), tone: str('Emotional tone'), twist: str('Surprising ending') }),
  script: obj({ title: str('Title'), language: str('ISO language code'), scenes: arr(obj({ id: str('scene-1, scene-2...'), narration: str('Narration for this scene'), visual: str('What the viewer sees, concrete'), seconds: { type: 'number', description: 'Duration in seconds' }, characters: arr(str('Character id')), background: str('Background id or description') })) }),
  character: obj({ id: str('Slug id'), name: str('Name'), description: str('Personality and role'), appearance: str('Detailed look: shape, colours, clothing, silhouette'), palette: arr(str('Hex colour'), { description: 'Up to 5 hex colours' }), expressions: arr(str('Expression name'), { description: 'Useful expressions for layered animation' }), movableParts: arr(str('Part that is animated separately (e.g. left arm, mouth)')) }),
  background: obj({ id: str('Slug id'), description: str('Setting and mood'), composition: str('Camera, depth layers and empty areas for characters'), palette: arr(str('Hex colour')), props: arr(str('Separable props worth rendering as their own layers')) }),
};

const STYLE = 'Minimal expressive 2D cartoon / vector illustration, clearly defined bold outlines, flat solid colours, simple readable shapes, sparse backgrounds, separable articulated characters. No cinematic lighting, bloom, yellow glow, gradients, photorealism or painterly texture. No text, no watermark';
const SYSTEM = 'You are the creative director of a short-form vertical video studio (TikTok, YouTube Shorts). Answer only with the requested JSON. Be concrete, original and concise; keep claims factual.';

/** Accounted paid work: budget check -> call -> ledger entry (failures included). Cached calls cost nothing. */
function createSession({ project, store, allowSpend = false, offline = false, log = () => {}, label = 'ai', textProvider, imageProvider }) {
  if (!project?.id) throw new StudioError('AI_NO_PROJECT', 'A project is required: costs are attributed to it.', { hint: 'Pass --project <id>.' });
  const runId = `${label}-${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(3).toString('hex')}`, startedAt = new Date().toISOString();
  let spent = 0;
  const runDoc = (status, error = null) => ({ runId, projectId: project.id, title: project.title ?? null, status, startedAt, durationMs: null, targets: null, steps: [], costEur: spent, error });
  // The remote runs/cost_entries rows reference projects(id): the project record must be queued first.
  const specHash = hashValue(project.meta?.raw ?? { id: project.id }), prev = store.get('projects', project.id);
  store.put('projects', project.id, { id: project.id, title: project.title, schemaVersion: project.schemaVersion, specHash, spec: project.meta?.raw ?? { id: project.id, title: project.title }, sourceUpdatedAt: prev?.specHash === specHash ? prev.sourceUpdatedAt : new Date().toISOString() });
  store.put('runs', runId, runDoc('running'));

  async function paid(step, provider, est, call, usageOf) {
    if (est.cached) return call();
    cost.checkBudget({ store, project, step, estimateEur: est.eur, runSpentEur: spent, allowSpend });
    const t0 = Date.now();
    try {
      const out = await call();
      const row = cost.record(store, { runId, projectId: project.id, step, provider: provider.id, model: out.model ?? est.model, ...usageOf(out), estimatedEur: out.costEur ?? est.eur, units: 1, retries: Math.max(0, (out.attempts ?? 1) - 1), durationMs: Date.now() - t0, outcome: 'succeeded' });
      spent += Number(row.actualEur ?? row.estimatedEur ?? 0);
      return out;
    } catch (e) {
      // Certain refusal: nothing billed. Billed-but-unusable answer: charge by usage. Ambiguous failure: keep the estimate.
      const eur = e.billed === false ? 0 : ((e.usage && provider.costOfUsage ? provider.costOfUsage(e.usage) : null) ?? est.eur);
      const row = cost.record(store, { runId, projectId: project.id, step, provider: provider.id, model: est.model, estimatedEur: eur, tokensIn: e.usage?.tokensIn, tokensOut: e.usage?.tokensOut, units: 1, retries: Math.max(0, (e.attempts ?? 1) - 1), durationMs: Date.now() - t0, outcome: 'failed' });
      spent += Number(row.estimatedEur ?? 0);
      throw e;
    }
  }

  const text = async (step, name, prompt, schema, opts = {}) => {
    const p = textProvider ?? getProvider('llm', 'openai-text'), req = { system: SYSTEM, prompt, schema, schemaName: name, ...opts, model: p.model(opts.model) };
    const est = { ...p.estimate(req), model: req.model, cached: p.isCached(req) };
    // A cached request cannot fall through to a paid HTTP call if the file expires
    // or disappears between the cache check and the read.
    const out = await paid(step, p, est, () => p.complete({ ...req, cacheOnly: Boolean(req.cacheOnly || est.cached) }, { log }), o => ({ tokensIn: o.usage?.tokensIn, tokensOut: o.usage?.tokensOut }));
    log(`  ${step}: ${out.cached ? 'cache' : `${out.usage ? `${out.usage.tokensIn}+${out.usage.tokensOut} tokens` : 'usage unavailable'}, €${(out.costEur ?? est.eur)?.toFixed(4) ?? 'unknown'}`}`);
    return out.data;
  };

  const image = async (step, req, dims = {}) => {
    const p = req.provider ? getProvider('image', req.provider) : imageProvider ?? getProvider('image', 'openai-image');
    if (typeof p.requestOf !== 'function' || typeof p.image !== 'function') throw new StudioError('PROVIDER_NOT_CONFIGURED', `Image provider ${p.id} is not integrated for beat illustrations.`);
    const { provider: _selectedProvider, ...request } = req, r = p.requestOf(request, dims);
    if (request.transparent && !r.transparent) throw new StudioError('IMAGE_TRANSPARENCY_UNSUPPORTED', 'The configured image provider cannot produce transparent layers.');
    const cached = p.isCached ? p.isCached(request, dims) : fs.existsSync(path.join(p.cacheDir(request, dims), 'image.png'));
    if (offline && !cached) throw Object.assign(new StudioError('OPENAI_CACHE_MISS', 'This image request is not cached; offline mode made no provider call.'), { billed: false });
    const est = { ...p.estimate(1, { quality: r.quality, size: r.size, promptChars: r.prompt.length }), model: r.model, cached };
    const out = await paid(step, p, est, () => p.image(request, dims, { log }), o => ({ tokensIn: o.usage?.tokensIn, tokensOut: o.usage?.tokensOut }));
    log(`  ${step}: ${out.cached ? 'cache' : `€${(out.costEur ?? 0).toFixed(4)}`}`);
    return out;
  };

  return { runId, text, image, finish: (status = 'succeeded', error = null) => store.put('runs', runId, { ...runDoc(status, error), durationMs: Date.now() - Date.parse(startedAt) }), get spent() { return spent; } };
}

const outDir = projectId => ensureDir(path.join(ROOT, '.studio', 'ai', projectId));

const generateIdea = (s, { brief, language = 'es' }) => s.text('ai.idea', 'video_idea', `Invent ONE original idea for a 30-45 s vertical animated short in language "${language}". Brief: ${brief}`, SCHEMAS.idea, { temperature: 0.9 });
const generateScript = (s, { idea, language = 'es', seconds = 40 }) => s.text('ai.script', 'video_script', `Write a ${seconds}-second script (4-7 scenes, ids scene-1...) in language "${language}" for this idea. The first scene must hook in 3 seconds. Idea: ${JSON.stringify(idea)}`, SCHEMAS.script);
const generateCharacterSheet = (s, { idea }) => s.text('ai.character', 'character_sheet', `Design the main character for this idea. Style: ${STYLE}. Idea: ${JSON.stringify(idea)}`, SCHEMAS.character);
const generateBackgroundSheet = (s, { idea, scene }) => s.text('ai.background', 'background_sheet', `Describe a background for this scene in a portrait 9:16 frame. Style: ${STYLE}. Idea: ${JSON.stringify(idea)}. Scene: ${JSON.stringify(scene)}`, SCHEMAS.background);

function writeManifest(dir, name, body) {
  const file = path.join(dir, name);
  writeJson(file, { version: 1, ...body, layers: body.layers.map(l => ({ ...l, file: path.relative(ROOT, l.file).split(path.sep).join('/') })) });
  return file;
}

/** Character as separable PNG layers: a neutral base plus optional expression variations (transparent). */
async function renderCharacter(s, { project, character, expressions = [] }) {
  const dir = outDir(project.id), layers = [];
  const base = `${STYLE}. Full-body character on a transparent background, front view, neutral pose, arms slightly away from the body so limbs can be animated separately, centred. ${character.name}: ${character.appearance}. Palette: ${(character.palette ?? []).join(', ')}.`;
  const jobs = [{ id: 'base', role: 'body', prompt: base, seed: 0 }, ...expressions.map((e, i) => ({ id: `expr-${e}`, role: 'expression', prompt: `${base} Same character and same pose, only the face changes: expression "${e}".`, seed: i + 1 }))];
  for (const j of jobs) {
    const out = await s.image(`ai.character.${j.id}`, { prompt: j.prompt, transparent: true, seed: j.seed, size: '1024x1536' });
    const file = path.join(dir, `${character.id}.${j.id}.png`); fs.copyFileSync(out.file, file);
    layers.push({ id: j.id, role: j.role, file, transparent: out.transparent, anchor: { x: 0.5, y: 1 }, z: j.role === 'body' ? 1 : 2 });
  }
  return writeManifest(dir, `${character.id}.layers.json`, { kind: 'character', id: character.id, name: character.name, movableParts: character.movableParts ?? [], palette: character.palette ?? [], layers });
}

/** Opaque portrait background; props (optional) become transparent layers to animate in front of it. */
async function renderBackground(s, { project, background, props = [] }) {
  const dir = outDir(project.id), layers = [];
  const bg = await s.image('ai.background.image', { prompt: `${STYLE}. Portrait 9:16 background, no characters, free space in the lower middle. ${background.description}. ${background.composition}. Palette: ${(background.palette ?? []).join(', ')}.`, size: '1024x1536' });
  const bgFile = path.join(dir, `${background.id}.bg.png`); fs.copyFileSync(bg.file, bgFile);
  layers.push({ id: 'bg', role: 'background', file: bgFile, transparent: false, z: 0 });
  for (const [i, prop] of props.entries()) {
    const out = await s.image(`ai.prop.${i}`, { prompt: `${STYLE}. A single prop, isolated on a transparent background, centred: ${prop}.`, transparent: true, size: '1024x1024' });
    const file = path.join(dir, `${background.id}.prop-${i}.png`); fs.copyFileSync(out.file, file);
    layers.push({ id: `prop-${i}`, role: 'prop', file, transparent: out.transparent, label: prop, z: 1 + i });
  }
  return writeManifest(dir, `${background.id}.layers.json`, { kind: 'background', id: background.id, layers });
}

/** One complete, opaque portrait illustration for a narrated beat (no layers): the prompt is built by the caller. */
async function renderIllustration(s, { project, id, prompt, quality, seed = 0, providerId = 'openai-image' }) {
  const dir = outDir(project.id);
  const out = providerId === 'placeholder'
    ? await getProvider('image', 'placeholder').image({ prompt, seed }, { width: 1024, height: 1536 })
    : await s.image(`ai.scene.${id}`, { prompt, size: '1024x1536', seed, ...(quality ? { quality } : {}), provider: providerId });
  const file = path.join(dir, `${id}.scene.png`); fs.copyFileSync(out.file, file);
  return { file, cached: out.cached, costEur: out.costEur ?? 0 };
}

/** Example flow: idea -> short script -> main character (layers) -> first-scene background (layers). */
async function runExampleFlow(s, { project, brief, language = 'es', seconds = 40, expressions = [], log = () => {} }) {
  const idea = await generateIdea(s, { brief, language }); log(`Idea: ${idea.title}`);
  const script = await generateScript(s, { idea, language, seconds }); log(`Script: ${script.scenes.length} scenes`);
  const character = await generateCharacterSheet(s, { idea }); log(`Character: ${character.name}`);
  const background = await generateBackgroundSheet(s, { idea, scene: script.scenes[0] });
  const dir = outDir(project.id);
  writeJson(path.join(dir, 'creative.json'), { version: 1, idea, script, character, background });
  const characterLayers = await renderCharacter(s, { project, character, expressions });
  const backgroundLayers = await renderBackground(s, { project, background });
  return { idea, script, character, background, characterLayers, backgroundLayers, costEur: s.spent };
}

module.exports = { SCHEMAS, STYLE, createSession, generateIdea, generateScript, generateCharacterSheet, generateBackgroundSheet, renderCharacter, renderBackground, renderIllustration, runExampleFlow };
