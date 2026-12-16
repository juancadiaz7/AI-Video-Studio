'use strict';
const { getProvider } = require('../providers');
const { mediaDuration } = require('../core/ffmpeg');
const { resolveVoice, resolveModel, looksLikeVoiceId, modelCapabilities } = require('../providers/elevenlabs');
const { performanceText } = require('../core/performance');

/** Resolves the voice of a scene: scene override > speaking character > project default. */
function sceneVoice(project, scene) {
  const n = scene.narration ?? {};
  if (n.voice) return n.voice;
  const character = n.character && project.characters.find(c => c.id === n.character);
  return character?.voice ?? project.narration.tts.voice;
}
/** ElevenLabs voices are ids: only an id-shaped scene/character voice overrides the project default (Edge names never do). */
function elevenVoice(project, scene) {
  const n = scene.narration ?? {};
  const character = n.character && project.characters.find(c => c.id === n.character);
  const own = [n.voice, character?.voice].find(looksLikeVoiceId);
  return own ?? resolveVoice(project.narration.tts.voiceId);
}
const requests = project => {
  const tts = project.narration.tts, narrated = project.scenes.filter(s => s.narration?.text);
  if (tts.mode === 'continuous') {
    const voices = new Set(narrated.map(s => tts.engine === 'elevenlabs' ? elevenVoice(project, s) : sceneVoice(project, s)));
    if (voices.size !== 1) throw new (require('../core/errors').StudioError)('TTS_MULTIPLE_VOICES', 'Continuous narration needs one voice. Use scene mode for a multi-speaker project.');
    const text = narrated.map(s => s.narration.text.trim()).join(' '), voice = [...voices][0];
    // One unfragmented request: scene delivery tags and trailing ellipses must not interrupt a sentence.
    if (tts.engine !== 'elevenlabs') return [{ scene: '__narration__', text, voice, rate: tts.rate, pitch: tts.pitch }];
    const perf = tts.performance ?? {}, settings = perf.stability != null || perf.similarity != null ? { stability: perf.stability, similarity: perf.similarity } : undefined;
    return [{ scene: '__narration__', text, voice, model: resolveModel(tts.modelId), speed: tts.rate !== 1 ? tts.rate : undefined, ...(settings ? { settings } : {}), ...(perf.seed != null ? { seed: perf.seed } : {}) }];
  }
  if (tts.engine !== 'elevenlabs') return narrated.map(s => ({ scene: s.id, text: s.narration.text, voice: sceneVoice(project, s), rate: tts.rate, pitch: tts.pitch }));
  const model = resolveModel(tts.modelId), caps = modelCapabilities(model), perf = tts.performance ?? {};
  const settings = perf.stability != null || perf.similarity != null ? { stability: perf.stability, similarity: perf.similarity } : undefined;
  return narrated.map((s, i) => {
    const plain = s.narration.text, text = performanceText(plain, s.narration.delivery, { tags: caps.tags && perf.tags !== false });
    // Continuity: the neighbouring phrases (plain text, never tags) keep one fluent narration across separate clips.
    const continuity = perf.continuity && caps.continuity;
    return {
      scene: s.id, text, voice: elevenVoice(project, s), model, speed: tts.rate !== 1 ? tts.rate : undefined,
      ...(text !== plain ? { plain } : {}), ...(settings ? { settings } : {}), ...(perf.seed != null ? { seed: perf.seed } : {}),
      ...(continuity ? { previousText: narrated[i - 1]?.narration.text, nextText: narrated[i + 1]?.narration.text } : {}),
    };
  });
};
/** Characters that would be billed now: scenes already in the cache cost nothing. */
const billableChars = (project, provider) => requests(project).filter(r => !provider.isCached?.(r)).reduce((s, r) => s + r.text.length, 0);

/** Paid providers report each billed request as soon as it happens, so a later failure never loses a charge. */
async function synthesizeOne(provider, req, { log, spend, cacheOnly }) {
  if (!provider.paid) return provider.synthesize(req, { log });
  const eurFor = n => (provider.price() == null ? null : provider.price() * n);
  try {
    const out = await provider.synthesize(req, { log, cacheOnly });
    if (!out.cached) spend({ provider: provider.id, model: req.model, units: out.billedChars, estimatedEur: eurFor(out.billedChars), retries: Math.max(0, out.attempts - 1), outcome: 'succeeded' });
    return out;
  } catch (e) {
    // Refused requests were not billed (0); ambiguous failures keep the estimate, never zero.
    if (e?.billed === false) spend({ provider: provider.id, model: req.model, units: 0, estimatedEur: 0, actualEur: 0, outcome: 'failed' });
    else spend({ provider: provider.id, model: req.model, units: req.text.length, estimatedEur: eurFor(req.text.length), outcome: 'failed' });
    throw e;
  }
}

module.exports = {
  id: 'tts.synthesize', version: 1, title: 'Synthesize narration',
  description: 'Word-timed narration: one continuous take when tts.mode=continuous; legacy scene clips retain their original cache keys.',
  permissions: ['network:tts', 'fs:write-cache'], cost: 'provider',
  retries: 1, // the provider already retries transient failures internally
  deps: [],
  enabled: project => project.narration.provider === 'tts',
  key: ({ project }) => ({ engine: project.narration.tts.engine, requests: requests(project) }),
  outputs: ({ project }) => requests(project).map(r => getProvider('tts', project.narration.tts.engine).cachePath(r)),
  estimate: ({ project }) => {
    const engine = project.narration.tts.engine, provider = getProvider('tts', engine);
    if (!provider.paid) return { eur: 0, provider: engine, units: requests(project).reduce((s, r) => s + r.text.length, 0) };
    const chars = billableChars(project, provider);
    return { ...(chars === 0 ? { eur: 0 } : provider.estimate(chars)), provider: engine, model: requests(project)[0]?.model, units: chars };
  },
  async run({ project, log, spend, options }) {
    const provider = getProvider('tts', project.narration.tts.engine), scenes = [];
    let attempts = 0, chars = 0, fresh = 0;
    for (const r of requests(project)) {
      const out = await synthesizeOne(provider, r, { log, spend, cacheOnly: options && (!options.allowSpend || options.offline) });
      attempts += Math.max(0, out.attempts - 1); chars += r.text.length; if (!out.cached) fresh++;
      if (!out.words.length) log(`  Warning: no word timings for scene ${r.scene}`);
      scenes.push({ id: r.scene, voice: r.voice, audio: out.audio, duration: mediaDuration(out.audio), words: out.words, cached: out.cached });
      log(`  ${r.scene}: ${scenes.at(-1).duration.toFixed(2)} s${out.cached ? ' (cache)' : ''}`);
    }
    if (!provider.paid) spend({ provider: provider.id, model: 'neural-voices', units: chars, estimatedEur: 0, actualEur: 0, retries: attempts, cached: fresh === 0 });
    else if (fresh === 0) spend({ provider: provider.id, model: scenes.length ? requests(project)[0].model : null, units: 0, estimatedEur: 0, actualEur: 0, cached: true, outcome: 'succeeded' });
    return { provider: provider.id, scenes, chars, synthesised: fresh, ...(project.narration.tts.mode === 'continuous' ? { mode: 'continuous', narration: scenes[0] } : {}) };
  },
  sceneVoice,
};
