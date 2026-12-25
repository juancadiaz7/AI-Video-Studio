'use strict';
/**
 * Functional skills of AI Video Studio, in topological order. Each step is a
 * skill with a manifest: id, version, description, deps, permissions, cost
 * class, inputs (key), outputs and run(). See SKILLS.md.
 */
const isLayers = project => ['layers', 'catalog', 'three'].includes(project.production?.engine);
// Layered 2D projects render through animation.render; the classic compositor steps stay untouched for every other project.
const classicOnly = step => ({ ...step, enabled: (project, options) => !isLayers(project) && step.enabled(project, options) });
const videoMux = require('./video-mux');

const STEPS = [
  require('./audio-inspect'),
  require('./asr-transcribe'),
  require('./tts-synthesize'),
  require('./narration-sync'),
  require('./music-generate'),
  require('./captions-build'),
  require('./audio-mix'),
  require('./assets-generate'),
  classicOnly(require('./video-preview')),
  require('./animation-render'),
  require('./catalog-render'),
  require('./three-render'),
  classicOnly(require('./video-render')),
  { ...videoMux, deps: ['video.render', 'animation.render', 'catalog.render', 'three.render', 'audio.mix'] },
  require('./quality-verify'),
];
const STEP_MAP = Object.fromEntries(STEPS.map(s => [s.id, s]));

module.exports = { STEPS, STEP_MAP };
