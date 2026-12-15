'use strict';
/**
 * Workflow behaviour on a tiny project (graphics + AI placeholder scene, no
 * narration): end-to-end render, caching, selective invalidation, status,
 * budget guard. Uses an isolated store and removes everything it creates.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test-'));
process.env.STUDIO_STORE_DRIVER = 'local'; // a developer's .env must never redirect tests to a remote store
process.env.STUDIO_STORE_DIR = path.join(TMP, 'store');

const { ROOT } = require('../studio/core/fsx');
const { loadProject, validateProject } = require('../studio/project/load');
const { runWorkflow, status } = require('../studio/orchestrator');
const { probe } = require('../studio/core/ffmpeg');
const { getStore, localStore } = require('../studio/store');
const cost = require('../studio/cost');

const ID = `test-workflow-${process.pid}`;
const cleanup = () => {
  for (const d of [path.join(ROOT, '.studio', 'work', ID), path.join(ROOT, '.studio', 'cache', 'steps', ID)]) fs.rmSync(d, { recursive: true, force: true });
  fs.rmSync(TMP, { recursive: true, force: true });
};
test.after(cleanup);

function writeProject(mutate = p => p) {
  const project = mutate({
    schemaVersion: 1, id: ID, title: 'Workflow test', topic: 'test', audience: 'tests', language: 'es-ES',
    format: { width: 320, height: 180, fps: 12 },
    style: { font: 'Arial', palette: { ink: '#202020', accent: '#D63B32' }, background: { type: 'color', color: '#F0F0F0' } },
    narration: { provider: 'none' }, timing: { mode: 'fixed' },
    scenes: [
      { id: 'uno', duration: 1, components: [{ type: 'text', text: 'Hola', x: 20, y: 90, size: 40, color: 'ink' }] },
      { id: 'dos', duration: 1, engine: 'ai-image', ai: { prompt: 'a calm test landscape' } },
    ],
    captions: { mode: 'none' }, music: { generator: 'none' },
    verify: { voice: false, minMeanDb: -200, minCorrelation: 0.5 },
    export: { dir: path.join(TMP, 'out'), filename: 'test.mp4' },
  });
  const file = path.join(TMP, 'project.json');
  fs.writeFileSync(file, JSON.stringify(project));
  return loadProject(file);
}
const ran = res => res.steps.filter(s => s.status === 'ran').map(s => s.id);

test('renders end to end, then reuses the cache and re-runs only affected steps', async () => {
  let project = writeProject();
  const first = await runWorkflow(project);
  assert.ok(ran(first).includes('assets.generate'));
  const info = probe(first.output), video = info.streams.find(s => s.codec_type === 'video');
  assert.equal(`${video.width}x${video.height}`, '320x180');
  assert.ok(Math.abs(+info.format.duration - 2) < 0.1);

  const second = await runWorkflow(project);
  assert.deepEqual(ran(second), []);
  assert.ok(status(project).every(r => r.state === 'fresh'));

  project = writeProject(p => { p.scenes[0].components[0].text = 'Adiós'; return p; });
  assert.ok(status(project).some(r => r.id === 'video.render' && r.state.startsWith('stale')));
  const third = await runWorkflow(project);
  assert.ok(ran(third).includes('video.render'));
  assert.ok(!ran(third).includes('narration.sync'));
  assert.ok(!ran(third).includes('assets.generate'));

  fs.rmSync(third.output);
  const fourth = await runWorkflow(project);
  assert.ok(ran(fourth).includes('video.mux'));
  assert.ok(!ran(fourth).includes('video.render'));

  const runs = getStore().all('runs').filter(r => r.projectId === ID);
  assert.equal(runs.length, 4);
  assert.ok(getStore().list('costs', c => c.projectId === ID).every(c => c.estimatedEur === 0));
});

test('charges of failed attempts are recorded, never dropped or zeroed', async () => {
  const { STEP_MAP } = require('../studio/steps');
  const step = STEP_MAP['assets.generate'], original = { run: step.run, estimate: step.estimate, retries: step.retries };
  const project = writeProject(p => { p.budget = { maxEur: 5 }; return p; });
  const before = getStore().list('costs', c => c.projectId === ID).length;
  try {
    // (a) the provider bills a failed first attempt and reports it, the retry succeeds
    let calls = 0;
    step.estimate = () => ({ eur: 0.5, provider: 'fake' }); step.retries = 2;
    step.run = async ctx => { calls++; ctx.spend({ provider: 'fake', model: 'm', actualEur: 0.2 }); if (calls === 1) throw Object.assign(new Error('boom'), { retryable: true }); return original.run(ctx); };
    await runWorkflow(project, { targets: ['assets.generate'], force: ['assets.generate'], allowSpend: true });
    let rows = getStore().list('costs', c => c.projectId === ID && c.provider === 'fake').slice(0);
    assert.deepEqual(rows.map(r => [r.outcome, r.attempt, r.actualEur]), [['failed', 1, 0.2], ['succeeded', 2, 0.2]]);

    // (b) a paid step fails without reporting anything: the estimate is charged, not zero
    step.retries = 1; step.run = async () => { throw new Error('provider down'); };
    await assert.rejects(runWorkflow(project, { targets: ['assets.generate'], force: ['assets.generate'], allowSpend: true }), /provider down/);
    rows = getStore().list('costs', c => c.projectId === ID && c.provider === 'fake').slice(2);
    assert.equal(rows.length, 1);
    assert.deepEqual([rows[0].outcome, rows[0].estimatedEur, rows[0].provider], ['failed', 0.5, 'fake']);
    const run = getStore().all('runs').filter(r => r.projectId === ID && r.status === 'failed').pop();
    assert.equal(run.costEur, 0.5);
  } finally { Object.assign(step, original); }
});

test('paid providers without a configured price are refused before running', async () => {
  const project = writeProject(p => { p.scenes[1].ai.provider = 'stability-image'; return p; });
  await assert.rejects(runWorkflow(project, { targets: ['assets.generate'] }), e => e.code === 'BUDGET_UNKNOWN_COST');
  const failed = getStore().all('runs').filter(r => r.projectId === ID && r.status === 'failed');
  assert.ok(failed.length >= 1);
});

test('budget guard: authorisation, project budget and monthly cap', () => {
  const store = localStore(path.join(TMP, 'budget'));
  const project = { id: 'p', budget: { maxEur: 1 } };
  assert.doesNotThrow(() => cost.checkBudget({ store, project, step: 's', estimateEur: 0 }));
  assert.throws(() => cost.checkBudget({ store, project, step: 's', estimateEur: 0.5 }), e => e.code === 'BUDGET_SPEND_NOT_ALLOWED');
  assert.doesNotThrow(() => cost.checkBudget({ store, project, step: 's', estimateEur: 0.5, allowSpend: true }));
  assert.throws(() => cost.checkBudget({ store, project, step: 's', estimateEur: 1.5, allowSpend: true }), e => e.code === 'BUDGET_PROJECT_EXCEEDED');
  cost.record(store, { projectId: 'other', step: 's', provider: 'x', estimatedEur: 99.9 });
  assert.throws(() => cost.checkBudget({ store, project: { id: 'q', budget: { maxEur: 50 } }, step: 's', estimateEur: 0.5, allowSpend: true }), e => e.code === 'BUDGET_MONTH_EXCEEDED');
  assert.equal(cost.summary(store).totalEur, 99.9);
});

test('project validation reports every problem with its location', () => {
  const problems = validateProject({
    schemaVersion: 1, id: 'xx', title: 'x', topic: 'x', audience: 'x', language: 'es-ES', format: { width: 320, height: 180, fps: 12 },
    style: { font: 'Arial', palette: { ink: '#000000' } }, narration: { provider: 'tts' }, timing: { mode: 'fixed' }, captions: { mode: 'karaoke' },
    export: { filename: 'x.mp4' },
    scenes: [{ id: 'a', engine: 'still' }, { id: 'a', duration: 1, narration: { text: 'hola', character: 'nadie' } }],
  });
  for (const expected of ['duplicate scene id', 'requires image.src', 'requires a duration', 'requires narration.text', 'unknown character']) {
    assert.ok(problems.some(p => p.includes(expected)), `${expected}: ${problems.join(' | ')}`);
  }
  assert.ok(validateProject({ id: 'x' }).length > 0);
});
