'use strict';
const { getProvider } = require('../providers');
const { mediaDuration } = require('../core/ffmpeg');

/** Resolves the voice of a scene: scene override > speaking character > project default. */
function sceneVoice(project, scene) {
  const n = scene.narration ?? {};
  if (n.voice) return n.voice;
  const character = n.character && project.characters.find(c => c.id === n.character);
  return character?.voice ?? project.narration.tts.voice;
}
const requests = project => project.scenes.filter(s => s.narration?.text).map(s => ({ scene: s.id, text: s.narration.text, voice: sceneVoice(project, s), rate: project.narration.tts.rate, pitch: project.narration.tts.pitch }));

module.exports = {
  id: 'tts.synthesize', version: 1, title: 'Synthesize narration',
  description: 'Generates one narration clip per scene with word timings. Results are cached by text, voice, rate and pitch, so unchanged scenes are never re-synthesised.',
  permissions: ['network:tts', 'fs:write-cache'], cost: 'provider',
  retries: 1, // the provider already retries transient failures internally
  deps: [],
  enabled: project => project.narration.provider === 'tts',
  key: ({ project }) => ({ engine: project.narration.tts.engine, requests: requests(project) }),
  outputs: ({ project }) => requests(project).map(r => getProvider('tts', project.narration.tts.engine).cachePath(r)),
  estimate: ({ project }) => ({ eur: 0, provider: project.narration.tts.engine, units: requests(project).reduce((s, r) => s + r.text.length, 0) }),
  async run({ project, log, spend }) {
    const provider = getProvider('tts', project.narration.tts.engine), scenes = [];
    let attempts = 0, chars = 0, fresh = 0;
    for (const r of requests(project)) {
      const out = await provider.synthesize(r, { log });
      attempts += Math.max(0, out.attempts - 1); chars += r.text.length; if (!out.cached) fresh++;
      if (!out.words.length) log(`  Warning: no word timings for scene ${r.scene}`);
      scenes.push({ id: r.scene, voice: r.voice, audio: out.audio, duration: mediaDuration(out.audio), words: out.words, cached: out.cached });
      log(`  ${r.scene}: ${scenes.at(-1).duration.toFixed(2)} s${out.cached ? ' (cache)' : ''}`);
    }
    spend({ provider: provider.id, model: 'neural-voices', units: chars, estimatedEur: 0, actualEur: 0, retries: attempts, cached: fresh === 0 });
    return { provider: provider.id, scenes, chars, synthesised: fresh };
  },
  sceneVoice,
};
