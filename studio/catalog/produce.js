'use strict';
const fs = require('fs'), path = require('path');
const { ROOT, readJson, writeJson, hashValue, rel } = require('../core/fsx');
const { StudioError } = require('../core/errors');
const { loadCatalog } = require('./index');
const { validateStory, canonical, tokens } = require('./compiler');
const { recordingInfo, prepareRecording } = require('./audio');
const { getBackend } = require('../animation/backends');
const { loadProject, validateProject } = require('../project/load');
const { getStore } = require('../store');
const cost = require('../cost');

async function produceCatalog(options) {
  const story = options.story ?? readJson(path.resolve(options.storyboard)), catalog = loadCatalog();
  validateStory(story, { catalog });
  if (story.version === 2 && !options.recording) {
    const { preflight, requireValid } = require('./preflight');
    requireValid(preflight(story, { catalog, normalize:false }).report);
  }
  const id = options.id ?? story.id, backend = options.backend ?? 'layers', budget = options.budget ?? 0;
  if (!/^[a-z0-9][a-z0-9-]{1,63}$/.test(id) || !Number.isFinite(budget) || budget < 0) throw new StudioError('CATALOG_USAGE', 'Use a safe project id and a finite nonnegative budget.');
  if (options.allowSpend && options.offline) throw new StudioError('CATALOG_USAGE', 'Offline mode cannot authorize spending.');
  const adapter = getBackend(backend);
  if (backend !== 'layers' && story.scenes.some(s => s.staging)) throw new StudioError('CATALOG_BACKEND','Masked compositions require layers.');
  if (!adapter.available) throw new StudioError('MOTION_CANVAS_NOT_INSTALLED', 'The selected optional backend is not installed.');
  const existing = options.recording ? recordingInfo(options.recording, { catalog }) : null;
  if (existing && canonical(existing.transcript) !== canonical(story.narration)) throw new StudioError('CATALOG_AUDIO_TEXT', 'Existing audio must match the complete narration, word for word.');
  const projectDir = options.projectsDir ? path.join(options.projectsDir, id) : path.join(ROOT, 'projects', id), projectFile = path.join(projectDir, 'project.json');
  const copyFile = path.join(projectDir, 'catalog-storyboard.json'), metadata = path.join(projectDir, 'recording.json');
  if (fs.existsSync(projectFile)) {
    const previous = readJson(projectFile);
    if (previous.production?.engine !== 'catalog' || !fs.existsSync(copyFile) || hashValue(readJson(copyFile)) !== hashValue(story) || previous.production.backend !== backend) throw new StudioError('PRODUCE_ID_TAKEN', 'The project id contains different work. Choose a new id; no existing project was changed.');
  }
  const plain = tokens(story.narration), toProject = file => path.relative(projectDir, file).split(path.sep).join('/');
  const spec = {
    schemaVersion: 1, id, title: story.title, topic: story.title, audience: 'PlotRush', language: story.language, format: story.format,
    style: { name: 'plotrush-approved-v1', font: 'Arial', palette: { ink: '#17263D', accent: '#66D9CC' }, background: { type: 'color', color: '#F6F7FB' } },
    narration: existing ? { provider: 'file', file: '', alignment: 'recording.json', analysis: { silenceDb: -38, minSilence: 0.25, tail: 0 } } : { provider: 'tts', tts: { engine: options.tts ?? 'elevenlabs', mode: 'continuous', fit: 'natural', rate: 1, leadIn: 0.08, tail: 0.12, ...(options.voice ? { voiceId: options.voice } : {}), ...(options.voiceModel ? { modelId: options.voiceModel } : {}) } },
    timing: { mode: 'narration', minSceneDuration: 0.5, endPadding: 0 },
    scenes: story.scenes.map(s => ({ id: s.id, name: s.id, narration: { text: plain.slice(s.fromWord, s.toWord).join(' ') } })),
    production: { engine: 'catalog', storyboard: 'catalog-storyboard.json', catalogHash: catalog.fingerprint, backend, characters: {}, backgrounds: {}, shots: [] },
    captions: { mode: 'dynamic', groupSize: 3, maxLines: 2, style: { font: 'Arial', size: story.format.width * 0.067, color: '#FFFFFF', highlight: '#66D9CC', outlineColor: '#17263D', outline: 4, shadow: 0, marginL: Math.round(story.format.width * 0.085), marginR: Math.round(story.format.width * 0.085), marginV: Math.round(story.format.height * 0.24) } },
    music: { generator: 'none' }, mix: { mode: 'envelope', loudnorm: Boolean(options.loudnorm), fadeOut: 0 }, budget: { maxEur: budget }, verify: { voice: true, minMeanDb: -45, minCorrelation: 0.5 },
    export: { dir: options.output ?? `output/${id}`, filename: `${id}.mp4`, crf: 18, preset: 'fast', audioBitrate: '160k', reviewFrames: [{ time: 1, label: 'gancho' }, { time: 7, label: 'accion' }, { time: 13, label: 'desenlace' }] },
  };
  if (story.performance) {
    spec.captions.style.size = story.format.width * story.performance.captionSize;
    spec.export.reviewFrames = [];
    if (!existing) {
      spec.timing.dramaticPauses = story.performance.pauses;
      spec.narration.tts.tail = story.performance.tail;
    }
  }
  const store = options.store ?? (options.dryRun ? null : getStore());let estimate = 0;
  if (!existing) {
    const errors = validateProject(spec);
    if (errors.length) throw new StudioError('CATALOG_PROJECT', errors.join('; '));
    const estimated = require('../steps/tts-synthesize').estimate({ project: spec });estimate = estimated.eur;
    if (!options.dryRun) {
      await store.sync?.({ projectId: id, offline: Boolean(options.offline) });
      cost.checkBudget({ store, project: spec, step: 'catalog.narration', estimateEur: estimate, allowSpend: Boolean(options.allowSpend) });
    }
  }
  if (options.dryRun) return { id, dryRun: true, backend, estimateEur: estimate, budget, scenes: story.scenes.length, actions: story.scenes.reduce((n, s) => n + s.actions.length, 0), images: 0, recording: options.recording ?? null, catalogHash: catalog.fingerprint };
  if (existing) { const take = await prepareRecording(options.recording, { catalog });spec.narration.file = toProject(take.audio);writeJson(metadata, take); }
  const problems = validateProject(spec);
  if (problems.length) throw new StudioError('CATALOG_PROJECT', problems.join('; '));
  writeJson(copyFile, story);writeJson(projectFile, spec);
  const project = loadProject(projectFile), result = await require('../orchestrator').runWorkflow(project, { store, allowSpend: Boolean(options.allowSpend), offline: Boolean(options.offline), log: options.log ?? (() => {}) });
  return { id, backend, output: rel(result.output), projectFile: rel(projectFile), sceneFile: rel(path.join(project.meta.workDir, 'catalog-scene.json')), runId: result.runId, costEur: result.costEur, recording: options.recording ?? null, scenes: story.scenes.length, actions: story.scenes.reduce((n, s) => n + s.actions.length, 0), steps: result.steps, catalogHash: catalog.fingerprint };
}
module.exports = { produceCatalog };
