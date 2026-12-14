'use strict';
/**
 * Regression against the original implementation (commit ad6211a): the new
 * data-driven engine must reproduce the original video exactly.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const baseline = require('./fixtures/tierra-baseline.json');
const reference = require('./fixtures/tierra-timeline.json');
const { loadProject } = require('../studio/project/load');
const { createCompositor } = require('../studio/visual/compositor');
const { renderProcedural } = require('../studio/steps/music-generate');
const { buildCaptions } = require('../studio/steps/captions-build');
const { fixedTimeline } = require('../studio/steps/narration-sync');

const sha = data => crypto.createHash('sha256').update(data).digest('hex');

async function frameHashes(project, timeline, times) {
  const comp = await createCompositor(project, timeline, { workDir: project.meta.workDir });
  try {
    return Object.fromEntries(times.map(t => { comp.frame(+t); return [t, sha(comp.ctx.getImageData(0, 0, project.format.width, project.format.height).data)]; }));
  } finally { comp.close(); }
}

test('source-narration video: every reference frame is pixel identical', async () => {
  const project = loadProject('tierra-cinco-segundos');
  const got = await frameHashes(project, reference, Object.keys(baseline.frames.source));
  assert.deepEqual(got, baseline.frames.source);
});

test('legacy 60 s video: every reference frame is pixel identical', async () => {
  const project = loadProject('tierra-grafica-60s');
  const got = await frameHashes(project, fixedTimeline(project), Object.keys(baseline.frames.legacy));
  assert.deepEqual(got, baseline.frames.legacy);
});

test('procedural score is byte identical to the original', () => {
  const project = loadProject('tierra-cinco-segundos');
  const wav = renderProcedural({ ...project.music, chords: project.music.chords, duration: 60 });
  assert.equal(sha(wav), baseline.music.sha256);
});

test('phrase subtitles (ASS and SRT) are byte identical to the original', () => {
  const project = loadProject('tierra-cinco-segundos');
  const { ass, srt } = buildCaptions(project, reference);
  assert.equal(sha(ass), baseline['output/demo-grafica-narracion/subtitulos.ass']);
  assert.equal(sha(srt), baseline['output/demo-grafica-narracion/subtitulos.srt']);
});
