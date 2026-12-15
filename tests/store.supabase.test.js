'use strict';
/**
 * Supabase adapter: local-first store, durable outbox, idempotent delivery,
 * stale-write protection, pagination, budget guards and credential hygiene.
 * Runs against an in-memory PostgREST stand-in: no network, no cost.
 */
process.env.STUDIO_STORE_DRIVER = 'supabase'; // set before any module reads the config
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-sb-'));
process.env.STUDIO_STORE_DIR = path.join(TMP, 'e2e-store');
process.env.STUDIO_PAID_EXECUTOR = 'false';

const { ROOT } = require('../studio/core/fsx');
const { localStore } = require('../studio/store');
const { replicatedStore, createClient } = require('../studio/store/supabase');
const { tableFor } = require('../studio/store/mapping');
const { backfillPlan, backfillApply } = require('../studio/store/backfill');
const cost = require('../studio/cost');
const { createMockPostgrest } = require('./helpers/mock-postgrest');

test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const uuid = () => crypto.randomUUID();
const projectDoc = (id, extra = {}) => ({ id, title: `Project ${id}`, schemaVersion: 1, specHash: 'h1', spec: { id }, sourceUpdatedAt: new Date().toISOString(), ...extra });
const runDoc = (runId, projectId, status = 'running', extra = {}) => ({ runId, projectId, title: 't', status, startedAt: new Date().toISOString(), durationMs: status === 'running' ? null : 5, targets: null, steps: [], costEur: 0, error: null, ...extra });
const costDoc = (projectId, extra = {}) => ({ projectId, step: 's', provider: 'local', estimatedEur: 0, actualEur: 0, ...extra });

async function withServer(fn, { mock = {}, store: storeOpts = {}, key } = {}) {
  const m = createMockPostgrest(mock), url = await m.start();
  const dir = fs.mkdtempSync(path.join(TMP, 's-'));
  const make = (extra = {}) => replicatedStore({ local: localStore(dir), client: createClient({ url, key: key ?? m.key }), executorId: 'test', paidExecutor: true, retryDelayMs: 0, ...storeOpts, ...extra });
  try { await fn({ m, url, dir, store: make(), make }); } finally { await m.stop(); }
}
const outboxFiles = dir => fs.readdirSync(path.join(dir, '_outbox')).filter(f => f.endsWith('.json'));

test('mapping: strict validation, unknown costs stay NULL, unmapped collections are refused', () => {
  assert.throws(() => tableFor('memories'), e => e.code === 'STORE_UNMAPPED_COLLECTION');
  assert.throws(() => tableFor('costs').toRow({ id: 'not-a-uuid', at: new Date().toISOString(), projectId: 'p', step: 's' }), e => e.code === 'STORE_INVALID_RECORD');
  assert.throws(() => tableFor('costs').toRow({ id: uuid(), at: new Date().toISOString(), projectId: 'p', step: 's', estimatedEur: -1 }), e => e.code === 'STORE_INVALID_RECORD');
  assert.throws(() => tableFor('runs').toRow(runDoc('r', 'p', 'weird')), e => e.code === 'STORE_INVALID_RECORD');
  const unknown = tableFor('costs').toRow({ id: uuid(), at: new Date().toISOString(), projectId: 'p', step: 's', provider: 'paid' });
  assert.equal(unknown.estimated_eur, null); assert.equal(unknown.actual_eur, null); assert.equal(unknown.cost_status, 'unknown');
  const row = tableFor('costs').toRow({ id: uuid(), at: new Date().toISOString(), projectId: 'p', step: 's', secretField: 'x' });
  assert.ok(!('secretField' in row), 'only whitelisted columns leave the machine');
});

test('delivers in dependency order, is idempotent and leaves nothing queued', () => withServer(async ({ m, store, dir }) => {
  const c = store.append('costs', costDoc('p1', { runId: 'r1' })); // queued BEFORE its run and project exist
  store.put('runs', 'r1', runDoc('r1', 'p1'));
  store.put('projects', 'p1', projectDoc('p1'));
  store.put('runs', 'r1', runDoc('r1', 'p1', 'succeeded'));
  const st = await store.sync({ projectId: 'p1' });
  assert.equal(st.ok, true, JSON.stringify(st));
  assert.equal(outboxFiles(dir).length, 0);
  assert.deepEqual([...new Set(m.log.filter(r => r.method === 'POST').map(r => r.table))], ['projects', 'runs', 'cost_entries']);
  assert.equal(m.tables.runs.get('r1').status, 'succeeded');
  assert.equal(m.tables.cost_entries.get(c.id).run_id, 'r1');
  assert.equal(m.log.find(r => r.method === 'POST').headers.authorization, undefined, 'sb_secret_ keys are never sent as Bearer');

  // Re-delivering an acknowledged entry (crash between ack and delete) changes nothing.
  store.put('projects', 'p1', projectDoc('p1', { sourceUpdatedAt: m.tables.projects.get('p1').source_updated_at }));
  fs.writeFileSync(path.join(dir, '_outbox', `${String(Date.now()).padStart(15, '0')}-999999-1-dup.json`), JSON.stringify({ collection: 'costs', table: 'cost_entries', mode: 'insert', key: c.id, row: tableFor('costs').toRow(c), queuedAt: new Date().toISOString() }));
  assert.equal((await store.flush()).pending, 0);
  assert.equal(m.tables.cost_entries.size, 1);
}));

test('ai session registers its project before the run, so the remote FK never rejects it (STORE_DEPENDENCY_MISSING)', () => withServer(async ({ m, store }) => {
  const ai = require('../studio/ai/creative');
  const project = { id: 'p-ai', title: 'AI demo', schemaVersion: 1, budget: { maxEur: 1 }, meta: { raw: { id: 'p-ai', title: 'AI demo' } } };
  const s = ai.createSession({ project, store, allowSpend: true });
  store.append('costs', costDoc('p-ai', { runId: s.runId, provider: 'openai-text', estimatedEur: 0.001 }));
  s.finish();
  const res = await store.flush();
  assert.equal(res.pending, 0, JSON.stringify(res)); assert.equal(res.rejected ?? 0, 0);
  assert.ok(m.tables.projects.has('p-ai'));
  assert.equal(m.tables.runs.get(s.runId).status, 'succeeded');
  assert.equal(m.tables.cost_entries.size, 1);
  await store.flush();
  assert.equal(m.tables.cost_entries.size, 1, 'no duplicates on re-delivery');
}));

test('crash recovery: leftovers, stale lock, corrupt entries and torn local lines do not lose data', () => withServer(async ({ m, make, store, dir }) => {
  store.put('projects', 'p2', projectDoc('p2'));
  for (let i = 0; i < 3; i++) store.append('costs', costDoc('p2', { step: `s${i}` }));
  // wreckage a killed process could leave behind
  const outbox = path.join(dir, '_outbox'), tmp = path.join(outbox, 'half.json.4242.tmp');
  fs.writeFileSync(tmp, '{"half'); const old = new Date(Date.now() - 2 * 3600e3); fs.utimesSync(tmp, old, old);
  fs.writeFileSync(path.join(outbox, '000000000000001-000000-1-corrupt.json'), '{broken');
  fs.writeFileSync(path.join(outbox, 'flush.lock'), JSON.stringify({ pid: 2 ** 22 - 3, at: Date.now() }));
  fs.appendFileSync(path.join(dir, 'costs.jsonl'), '{"id":"torn');

  const revived = make(); // a fresh process
  revived.append('costs', costDoc('p2', { step: 'after-crash' }));
  assert.equal(revived.list('costs').length, 4, 'a torn line must not swallow the next record');
  const st = await revived.sync({ projectId: 'p2' });
  assert.equal(m.tables.cost_entries.size, 4);
  assert.equal(fs.existsSync(tmp), false);
  assert.equal(st.error.code, 'STORE_QUEUE_REJECTED', 'the corrupt entry is quarantined and reported');
  assert.equal(fs.readdirSync(path.join(outbox, 'rejected')).filter(f => f.endsWith('.json')).length, 1);
}));

test('concurrent local writers: no lost, torn or duplicated entries', () => withServer(async ({ m, store, dir }) => {
  const workers = 4, each = 30, worker = path.join(__dirname, 'helpers', 'append-worker.js');
  await Promise.all(Array.from({ length: workers }, (_, i) => new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [worker, dir, 'pc', String(each), String(i)], { stdio: 'inherit' });
    p.on('exit', code => (code === 0 ? resolve() : reject(new Error(`worker ${i} exited with ${code}`))));
  })));
  const rows = store.list('costs');
  assert.equal(rows.length, workers * each);
  assert.equal(new Set(rows.map(r => r.id)).size, workers * each);
  assert.equal(outboxFiles(dir).length, workers * each);
  store.put('projects', 'pc', projectDoc('pc'));
  assert.equal((await store.sync({ projectId: 'pc' })).ok, true);
  assert.equal(m.tables.cost_entries.size, workers * each);
}));

test('an old sync never overwrites a final run state or a newer project', () => withServer(async ({ m, store }) => {
  store.put('projects', 'p3', projectDoc('p3', { title: 'new', sourceUpdatedAt: '2026-06-02T00:00:00.000Z' }));
  store.put('runs', 'r3', runDoc('r3', 'p3', 'succeeded'));
  await store.flush();
  // stale writes arriving later
  store.put('runs', 'r3', runDoc('r3', 'p3', 'running'));
  store.put('projects', 'p3', projectDoc('p3', { title: 'old', sourceUpdatedAt: '2026-06-01T00:00:00.000Z' }));
  await store.flush();
  assert.equal(m.tables.runs.get('r3').status, 'succeeded');
  assert.equal(m.tables.projects.get('p3').title, 'new');
  // within one batch the final state wins whatever the queue order
  store.put('runs', 'r4', runDoc('r4', 'p3', 'succeeded'));
  store.put('runs', 'r4', runDoc('r4', 'p3', 'running'));
  await store.flush();
  assert.equal(m.tables.runs.get('r4').status, 'succeeded');
}));

test('remote cost download is paginated even when the server caps the page size', () => withServer(async ({ m, store }) => {
  const at = new Date().toISOString();
  for (let i = 0; i < 7; i++) { const id = uuid(); m.tables.cost_entries.set(id, { id, at, run_id: null, project_id: 'pg', step: `s${i}`, provider: 'x', model: null, tokens_in: 0, tokens_out: 0, estimated_eur: 1, actual_eur: null, media_seconds: 0, units: null, retries: 0, duration_ms: 0, cached: false, outcome: 'succeeded', attempt: null, cost_status: 'estimated', executor_id: 'other', resolves_id: null }); }
  const st = await store.sync({ projectId: 'pg' });
  assert.equal(st.ok, true);
  assert.equal(store.list('costs', c => c.projectId === 'pg').length, 7);
  assert.ok(m.log.filter(r => r.method === 'GET').length >= 4, 'several pages were requested');
}, { mock: { maxRows: 2 }, store: { pageSize: 3 } }));

test('paid operations: blocked without a fresh sync, offline or on a non-authorised executor; remote spend counts', () => withServer(async ({ m, make, store }) => {
  const project = { id: 'pb', budget: { maxEur: 50 } }, paid = s => cost.checkBudget({ store: s, project, step: 's', estimateEur: 0.5, allowSpend: true });
  assert.doesNotThrow(() => cost.checkBudget({ store, project, step: 's', estimateEur: 0 }), 'free operations never need the remote');
  assert.throws(() => paid(store), e => e.code === 'BUDGET_REMOTE_UNAVAILABLE', 'no sync yet');
  await store.sync({ offline: true });
  assert.throws(() => paid(store), e => e.code === 'BUDGET_REMOTE_UNAVAILABLE' && /offline/.test(e.message));
  assert.doesNotThrow(() => cost.checkBudget({ store, project, step: 's', estimateEur: 0 }));
  m.opts.failNext = 99; assert.equal((await store.sync()).ok, false);
  assert.throws(() => paid(store), e => e.code === 'BUDGET_REMOTE_UNAVAILABLE');
  m.opts.failNext = 0;
  assert.throws(() => paid(make({ paidExecutor: false })), e => e.code === 'BUDGET_EXECUTOR_NOT_AUTHORISED');

  // spend made by another machine is visible after a sync
  const id = uuid();
  m.tables.cost_entries.set(id, { id, at: new Date().toISOString(), run_id: null, project_id: 'elsewhere', step: 's', provider: 'x', model: null, tokens_in: 0, tokens_out: 0, estimated_eur: null, actual_eur: 99.9, media_seconds: 0, units: null, retries: 0, duration_ms: 0, cached: false, outcome: 'succeeded', attempt: null, cost_status: 'actual', executor_id: 'other', resolves_id: null });
  assert.equal((await store.sync({ projectId: 'pb' })).ok, true);
  assert.doesNotThrow(() => cost.checkBudget({ store, project, step: 's', estimateEur: 0 }));
  assert.throws(() => paid(store), e => e.code === 'BUDGET_MONTH_EXCEEDED');
}));

test('retries are bounded; rejected rows are quarantined without blocking others; a missing schema keeps the queue', async t => {
  await t.test('transient failures are retried, then delivered', () => withServer(async ({ m, store }) => {
    store.put('projects', 'p5', projectDoc('p5')); m.opts.failNext = 2;
    assert.equal((await store.flush()).pending, 0);
    assert.equal(m.log.filter(r => r.method === 'POST').length, 3);
  }));
  await t.test('persistent failures stop after the retry limit and keep the entries', () => withServer(async ({ m, store }) => {
    store.put('projects', 'p5', projectDoc('p5')); m.opts.failNext = 999;
    const r = await store.flush();
    assert.equal(r.pending, 1); assert.equal(r.error.code, 'STORE_REMOTE_UNAVAILABLE');
    assert.equal(m.log.filter(x => x.method === 'POST').length, 3);
  }));
  await t.test('one poisoned row is isolated', () => withServer(async ({ m, store, dir }) => {
    store.put('projects', 'p6', projectDoc('p6'));
    store.append('costs', costDoc('p6', { step: 'a' })); store.append('costs', costDoc('p6', { step: 'POISON' })); store.append('costs', costDoc('p6', { step: 'b' }));
    const st = await store.sync({ projectId: 'p6' });
    assert.equal(m.tables.cost_entries.size, 2);
    assert.equal(st.ok, false); assert.equal(st.error.code, 'STORE_QUEUE_REJECTED');
    assert.equal(outboxFiles(dir).length, 0);
    assert.equal(fs.readdirSync(path.join(dir, '_outbox', 'rejected')).filter(f => f.endsWith('.reason')).length, 1);
  }));
  await t.test('missing migration: nothing is rejected, everything stays queued', () => withServer(async ({ m, store, dir }) => {
    m.opts.schemaMissing = true;
    store.put('projects', 'p7', projectDoc('p7'));
    const st = await store.sync();
    assert.equal(st.ok, false); assert.equal(st.error.code, 'STORE_SCHEMA_MISSING');
    assert.equal(outboxFiles(dir).length, 1);
  }));
});

test('credentials never appear in state, errors or queue files', async () => {
  const secret = 'sb_secret_wrong_key_9999999999';
  await withServer(async ({ m, store, dir }) => {
    store.put('projects', 'p8', projectDoc('p8'));
    m.opts.echoKey = true;
    const st = await store.sync();
    const flush = await store.flush();
    const everything = JSON.stringify([st, flush, store.status()]) + fs.readdirSync(path.join(dir, '_outbox')).map(f => (f.endsWith('.json') ? fs.readFileSync(path.join(dir, '_outbox', f), 'utf8') : '')).join('');
    assert.equal(st.error.code, 'STORE_AUTH');
    assert.ok(!everything.includes(secret) && !everything.includes(m.key), 'no key in anything the app can log');
    assert.ok(m.log.some(r => r.headers.apikey === secret), 'the wrong key really was sent (the test is meaningful)');
  }, { key: secret, mock: { key: 'sb_secret_server_side_key_000' } });
});

test('client refuses unsafe configuration', () => {
  const jwt = role => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ role })).toString('base64url')}.signaturesignature`;
  assert.throws(() => createClient({ url: 'https://x.supabase.co', key: '' }), e => e.code === 'STORE_NOT_CONFIGURED');
  assert.throws(() => createClient({ url: 'https://x.supabase.co', key: 'sb_publishable_abc' }), e => e.code === 'STORE_BAD_KEY');
  assert.throws(() => createClient({ url: 'https://x.supabase.co', key: jwt('anon') }), e => e.code === 'STORE_BAD_KEY');
  assert.throws(() => createClient({ url: 'http://example.com', key: 'sb_secret_abc' }), e => e.code === 'STORE_NOT_CONFIGURED');
  assert.doesNotThrow(() => createClient({ url: 'https://x.supabase.co', key: jwt('service_role') }));
});

test('the ledger keeps run and project coherent and never turns unknown costs into zero', () => {
  const store = localStore(fs.mkdtempSync(path.join(TMP, 'l-')));
  store.put('runs', 'rr', runDoc('rr', 'a'));
  assert.throws(() => cost.record(store, { runId: 'rr', projectId: 'b', step: 's' }), e => e.code === 'COST_RUN_PROJECT_MISMATCH');
  assert.equal(cost.record(store, { projectId: 'a', step: 's' }).estimatedEur, 0, 'local work is free');
  const unknown = cost.record(store, { projectId: 'a', step: 'gen', provider: 'paid-x' });
  assert.equal(unknown.estimatedEur, null); assert.equal(unknown.actualEur, null);
  const project = { id: 'a', budget: { maxEur: 10 } };
  assert.throws(() => cost.checkBudget({ store, project, step: 's', estimateEur: 0.1, allowSpend: true }), e => e.code === 'BUDGET_UNRESOLVED_COST');
  cost.record(store, { projectId: 'a', step: 'gen', provider: 'paid-x', actualEur: 0.2, resolvesId: unknown.id });
  assert.doesNotThrow(() => cost.checkBudget({ store, project, step: 's', estimateEur: 0.1, allowSpend: true }));
  assert.equal(cost.summary(store).unknownEntries, 0);
});

test('backfill is dry-run only and reports what an import would reject', () => {
  const store = localStore(fs.mkdtempSync(path.join(TMP, 'b-')));
  store.put('runs', 'r1', runDoc('r1', 'known'));
  cost.record(store, { runId: 'r1', projectId: 'known', step: 's' });
  cost.record(store, { runId: 'ghost', projectId: 'orphan', step: 's' });
  store.append('costs', { projectId: 'bad id!', step: 's' });
  const plan = backfillPlan(store, { knownProjects: ['known'] });
  assert.equal(plan.dryRun, true);
  assert.equal(plan.costs.total, 3); assert.equal(plan.costs.valid, 2); assert.equal(plan.costs.invalid.length, 1);
  assert.equal(plan.costs.withoutRunRecord, 1);
  assert.deepEqual(plan.projects.withoutProjectFile.includes('orphan'), true);
  assert.equal(fs.existsSync(path.join(store.dir, '_outbox')), false, 'dry-run writes nothing');
});

test('backfill --apply is idempotent and skips what the database would reject', async () => {
  const m = createMockPostgrest(), url = await m.start();
  try {
    const dir = fs.mkdtempSync(path.join(TMP, 'ba-'));
    const local = localStore(dir);
    const store = replicatedStore({ local, client: createClient({ url, key: m.key }), executorId: 'x', retries: 1, retryDelayMs: 1 });
    // history written by the local driver, before replication existed
    local.put('runs', 'r1', runDoc('r1', 'known'));
    local.put('runs', 'r2', runDoc('r2', 'other'));
    local.put('projects', 'known', projectDoc('known'));
    cost.record(local, { runId: 'r1', projectId: 'known', step: 's' });
    local.append('costs', { id: crypto.randomUUID(), at: new Date().toISOString(), runId: 'r1', projectId: 'other', step: 's' }); // mismatch
    cost.record(local, { runId: 'ghost', projectId: 'known', step: 's' }); // no run record
    cost.record(local, { projectId: 'known', step: 's', provider: 'paid-x' }); // unknown cost stays unknown
    const loadProject = id => { throw new Error(`unexpected load ${id}`); };
    const first = await backfillApply(store, { knownProjects: ['known'], loadProject });
    assert.equal(first.applied, true);
    assert.deepEqual(first.queued, { projects: 1, runs: 1, costs: 2 });
    assert.equal(first.skipped.runs.length, 1); assert.equal(first.skipped.costs.length, 2);
    const snapshot = JSON.stringify(Object.values(m.tables).map(t => [...t]));
    const second = await backfillApply(store, { knownProjects: ['known'], loadProject });
    assert.equal(second.applied, true);
    assert.equal(JSON.stringify(Object.values(m.tables).map(t => [...t])), snapshot, 'second import changes nothing');
    const unknown = [...m.tables.cost_entries.values()].find(r => r.provider === 'paid-x');
    assert.equal(unknown.estimated_eur, null); assert.equal(unknown.cost_status, 'unknown');
    await assert.rejects(backfillApply(localStore(fs.mkdtempSync(path.join(TMP, 'bl-'))), { loadProject }), e => e.code === 'STORE_BACKFILL_UNSUPPORTED');
  } finally { await m.stop(); }
});

test('orchestrator end to end with the Supabase driver; remote outage never fails a free run', async () => {
  const m = createMockPostgrest(), url = await m.start();
  process.env.SUPABASE_URL = url; process.env.SUPABASE_SECRET_KEY = m.key;
  const { loadConfig } = require('../studio/config');
  loadConfig().store.retryDelayMs = 0;
  const { getStore } = require('../studio/store');
  const { loadProject } = require('../studio/project/load');
  const { runWorkflow } = require('../studio/orchestrator');
  const ID = `test-supabase-${process.pid}`;
  const file = path.join(TMP, 'project.json');
  fs.writeFileSync(file, JSON.stringify({
    schemaVersion: 1, id: ID, title: 'Supabase e2e', topic: 'test', audience: 'tests', language: 'es-ES', format: { width: 320, height: 180, fps: 12 },
    style: { font: 'Arial', palette: { ink: '#202020', accent: '#D63B32' }, background: { type: 'color', color: '#F0F0F0' } },
    narration: { provider: 'none' }, timing: { mode: 'fixed' }, captions: { mode: 'none' }, music: { generator: 'none' },
    scenes: [{ id: 'dos', duration: 1, engine: 'ai-image', ai: { prompt: 'a calm test landscape' } }],
    export: { dir: path.join(TMP, 'out'), filename: 'test.mp4' },
  }));
  const project = loadProject(file), store = getStore();
  try {
    assert.equal(store.driver, 'supabase');
    const first = await runWorkflow(project, { targets: ['assets.generate'] });
    assert.equal(m.tables.projects.get(ID).spec_hash.length, 64);
    assert.equal(m.tables.runs.get(first.runId).status, 'succeeded');
    const entries = [...m.tables.cost_entries.values()].filter(c => c.project_id === ID);
    assert.ok(entries.length >= 1 && entries.every(c => c.run_id === first.runId));
    assert.equal(store.status().pending, 0);

    m.opts.down = true;
    const second = await runWorkflow(project, { targets: ['assets.generate'], force: ['assets.generate'] });
    assert.ok(second.runId && store.status().pending > 0, 'run succeeded locally; delivery is pending');
    m.opts.down = false;
    assert.equal((await store.sync({ projectId: ID })).ok, true);
    assert.equal(m.tables.runs.get(second.runId).status, 'succeeded');

    // --offline: free work still runs
    const third = await runWorkflow(project, { targets: ['assets.generate'], force: ['assets.generate'], offline: true });
    assert.ok(third.runId);
  } finally {
    await m.stop();
    for (const d of [path.join(ROOT, '.studio', 'work', ID), path.join(ROOT, '.studio', 'cache', 'steps', ID)]) fs.rmSync(d, { recursive: true, force: true });
  }
});
