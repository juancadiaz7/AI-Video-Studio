'use strict';
/**
 * Functional skills of AI Video Studio, in topological order. Each step is a
 * skill with a manifest: id, version, description, deps, permissions, cost
 * class, inputs (key), outputs and run(). See SKILLS.md.
 */
const STEPS = [
  require('./audio-inspect'),
  require('./asr-transcribe'),
  require('./tts-synthesize'),
  require('./narration-sync'),
  require('./music-generate'),
  require('./captions-build'),
  require('./audio-mix'),
  require('./assets-generate'),
  require('./video-preview'),
  require('./video-render'),
  require('./video-mux'),
  require('./quality-verify'),
];
const STEP_MAP = Object.fromEntries(STEPS.map(s => [s.id, s]));

module.exports = { STEPS, STEP_MAP };
