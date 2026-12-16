'use strict';
const path = require('path'), fs = require('fs');
const { ROOT, readJson, writeJson, sha256File, hashValue } = require('../core/fsx');
const { StudioError } = require('../core/errors');
const { loadCatalog } = require('../catalog');
const { compileStory } = require('../catalog/compiler');
const { getBackend } = require('../animation/backends');
const storyFile = project => path.resolve(project.meta.dir, project.production.storyboard);
module.exports = {
  id: 'catalog.render', version: 4, title: 'Render catalog-directed scenes',
  description: 'Validate resources and word-anchored independent actions, then render with the selected local backend.',
  permissions: ['fs:read-work', 'fs:write-work', 'cpu:heavy'], cost: 'local', deps: ['narration.sync', 'captions.build'],
  enabled: project => project.production?.engine === 'catalog',
  key: ({ project }) => ({ storyboard: sha256File(storyFile(project)), catalog: loadCatalog().fingerprint, backend: project.production.backend, encode: project.export, code: hashValue([require('./animation-render').animationCodeHash(), sha256File(path.join(ROOT, 'studio/catalog/compiler.js')), sha256File(path.join(ROOT, 'studio/catalog/director.js')), sha256File(path.join(ROOT, 'studio/catalog/schema.js')), ...['export.js', 'render.js'].map(f => sha256File(path.join(ROOT, 'studio/integrations/motion-canvas', f))), sha256File(path.join(ROOT, 'tools/motion-canvas-backend/src/scene.tsx'))]) }),
  outputs: ({ work }) => [work('video.mp4'), work('catalog-scene.json')],
  async run({ project, work, log }) {
    const catalog = loadCatalog();
    if (catalog.fingerprint !== project.production.catalogHash) throw new StudioError('CATALOG_VERSION_CHANGED', 'The catalog changed after project preparation; review and prepare the production again.');
    const story = readJson(storyFile(project)), timeline = readJson(work('timeline.json'));
    const spec = compileStory(story, { words: timeline.words, duration: timeline.duration, audio: project.narration.provider === 'file' ? project.narration.file : work('narration.wav') }, { catalog });
    writeJson(work('catalog-scene.json'), spec);
    const result = await getBackend(project.production.backend).render(spec, { output: work('video.mp4'), preset: project.export.preset, crf: project.export.crf, log });
    return { backend: project.production.backend, frames: result.frames, actions: spec.resolvedActions, catalogHash: catalog.fingerprint, apiCalls: 0, costEur: 0 };
  },
};
