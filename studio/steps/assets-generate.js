'use strict';
/**
 * Produces local assets for AI scenes (ai-image, ai-animate, ai-clip) through
 * the provider registry. Rendering never calls providers: it only draws the
 * files recorded here. Cost is estimated before running and checked against
 * the budget by the orchestrator.
 */
const { getProvider } = require('../providers');
const { AI_ENGINES } = require('../visual/engines');
const { readJson, sha256File } = require('../core/fsx');

const aiScenes = project => project.scenes.filter(s => AI_ENGINES[s.engine]);
const providerFor = (scene, kind) => getProvider(kind === 'image' ? 'image' : 'video', scene.ai.provider ?? 'placeholder');
const describe = (project, scene) => {
  const chars = (scene.ai.characters ?? []).map(id => project.characters.find(c => c.id === id)).filter(Boolean).map(c => `${c.name}: ${c.description ?? ''}`);
  return { prompt: [project.style.name && `Style: ${project.style.name}.`, scene.ai.prompt, chars.length && `Characters: ${chars.join('; ')}`].filter(Boolean).join(' '), negative: scene.ai.negative, model: scene.ai.model, seed: scene.ai.seed };
};

module.exports = {
  id: 'assets.generate', version: 1, title: 'Generate AI assets',
  description: 'Generates images or clips for AI scenes via the configured provider (placeholder by default, cost 0).',
  permissions: ['provider:image', 'provider:video', 'fs:write-cache'], cost: 'provider',
  deps: ['narration.sync'],
  enabled: project => aiScenes(project).length > 0,
  key: ({ project, result }) => ({ format: project.format, scenes: aiScenes(project).map(s => ({ id: s.id, engine: s.engine, ai: describe(project, s), provider: s.ai.provider ?? 'placeholder' })), timing: result('narration.sync').duration }),
  outputs: () => [],
  estimate: ({ project, timeline }) => {
    let eur = 0;
    for (const s of aiScenes(project)) {
      const kind = AI_ENGINES[s.engine].kind, seconds = timeline ? timeline.scenes.find(x => x.id === s.id).end - timeline.scenes.find(x => x.id === s.id).start : s.duration ?? 5;
      const e = providerFor(s, kind).estimate(kind === 'image' ? 1 : seconds).eur;
      if (e == null) return { eur: null, provider: s.ai.provider };
      eur += e;
    }
    return { eur, provider: [...new Set(aiScenes(project).map(s => s.ai.provider ?? 'placeholder'))].join(',') };
  },
  async run({ project, work, log, spend }) {
    const timeline = readJson(work('timeline.json')), { width, height, fps } = project.format, assets = {};
    let seconds = 0;
    for (const s of aiScenes(project)) {
      const kind = AI_ENGINES[s.engine].kind, provider = providerFor(s, kind), req = describe(project, s);
      const t = timeline.scenes.find(x => x.id === s.id), dur = t.end - t.start + 1;
      const out = kind === 'image' ? await provider.image(req, { width, height }) : await provider.clip(req, { width, height, fps, seconds: dur });
      assets[s.id] = out.file; if (kind !== 'image') seconds += dur;
      spend({ provider: provider.id, model: req.model ?? null, units: 1, mediaSeconds: kind === 'image' ? 0 : dur, estimatedEur: provider.estimate(kind === 'image' ? 1 : dur).eur ?? 0, cached: out.cached });
      log(`  ${s.id}: ${kind} via ${provider.id}${out.cached ? ' (cache)' : ''}`);
    }
    return { assets, hashes: Object.fromEntries(Object.entries(assets).map(([k, f]) => [k, sha256File(f)])), mediaSeconds: seconds };
  },
};
