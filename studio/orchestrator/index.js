'use strict';
/**
 * Deterministic workflow runner (DAG of steps).
 *  - Every step has a cache key = hash(step id + version + its declared inputs
 *    + the output hashes of the steps it depends on). A step re-runs only when
 *    its key changes, an output disappears/changes, or it is forced.
 *  - Runs are resumable: completed steps stay cached when a later step fails.
 *  - A lock prevents two runs of the same project from overlapping.
 *  - Every run is recorded (store "runs") and every executed step is entered
 *    in the cost ledger (store "costs").
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ROOT, ensureDir, hashValue, readJson, writeJson, sha256File, rel } = require('../core/fsx');
const { StudioError, toStudioError } = require('../core/errors');
const { retry } = require('../core/retry');
const { STEPS, STEP_MAP } = require('../steps');
const { getStore } = require('../store');
const cost = require('../cost');
const { loadConfig } = require('../config');

const CACHE_DIR = path.join(ROOT, '.studio', 'cache', 'steps');
const LOCK_DIR = path.join(ROOT, '.studio', 'locks');

function makeContext(project, options, records, log) {
  const work = name => path.join(project.meta.workDir, name);
  const out = name => path.join(project.export.dir, name);
  return {
    project, options, work, out, log,
    has: id => Boolean(records[id]),
    result: id => { if (!records[id]) throw new StudioError('STEP_DEPENDENCY', `Result of ${id} is not available`); return records[id].result; },
  };
}

const activeSteps = (project, options) => STEPS.filter(s => s.enabled(project, options));
const depsOf = (step, active) => step.deps.filter(d => active.some(a => a.id === d));

/** Steps needed to produce the targets (targets + transitive dependencies), in order. */
function plan(project, options = {}) {
  const active = activeSteps(project, options);
  const targets = options.targets?.length ? options.targets : active.map(s => s.id);
  for (const t of targets) if (!STEP_MAP[t]) throw new StudioError('STEP_UNKNOWN', `Unknown step "${t}"`, { hint: `Steps: ${STEPS.map(s => s.id).join(', ')}` });
  const needed = new Set();
  const visit = id => { if (needed.has(id)) return; const s = active.find(a => a.id === id); if (!s) return; needed.add(id); depsOf(s, active).forEach(visit); };
  targets.forEach(visit);
  return { active, steps: active.filter(s => needed.has(s.id)) };
}

const cacheFile = (project, id) => path.join(CACHE_DIR, project.id, `${id}.json`);
const fileStamp = f => { const st = fs.statSync(f); return { file: rel(f), size: st.size, mtimeMs: st.mtimeMs }; };
function outputsIntact(record) {
  return record.outputs.every(o => { const f = path.join(ROOT, o.file); if (!fs.existsSync(f)) return false; const st = fs.statSync(f); return st.size === o.size && st.mtimeMs === o.mtimeMs; });
}
function stepKey(step, ctx, active, records) {
  const deps = (step.hashDeps ?? step.deps).filter(d => active.some(a => a.id === d)).map(d => [d, records[d]?.outputHash ?? null]);
  return hashValue({ step: step.id, version: step.version, input: step.key(ctx), deps });
}

function acquireLock(projectId) {
  const file = path.join(ensureDir(LOCK_DIR), `${projectId}.lock`);
  if (fs.existsSync(file)) {
    const { pid } = readJson(file);
    let alive = false; try { process.kill(pid, 0); alive = pid !== process.pid; } catch { alive = false; }
    if (alive) throw new StudioError('PROJECT_LOCKED', `Project ${projectId} is being processed by PID ${pid}.`, { hint: `If that process is gone, delete ${rel(file)}.` });
  }
  writeJson(file, { pid: process.pid, startedAt: new Date().toISOString() });
  return () => fs.rmSync(file, { force: true });
}

/**
 * @param {object} project loaded project
 * @param {{targets?:string[], force?:true|string[], allowSpend?:boolean, asr?:boolean, log?:Function}} options
 */
async function runWorkflow(project, options = {}) {
  const log = options.log ?? (() => {});
  const store = getStore(), runId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(3).toString('hex')}`;
  const { active, steps } = plan(project, options);
  ensureDir(project.meta.workDir); ensureDir(project.export.dir);
  const release = acquireLock(project.id);
  const records = {}, report = [], startedAt = Date.now();
  let runSpent = 0, failure = null;
  const forced = id => options.force === true || (Array.isArray(options.force) && options.force.includes(id));
  try {
    for (const step of steps) {
      const ctx = makeContext(project, options, records, log), t0 = Date.now();
      const key = stepKey(step, ctx, active, records), file = cacheFile(project, step.id);
      const cached = fs.existsSync(file) ? readJson(file) : null;
      if (cached && cached.key === key && outputsIntact(cached) && !forced(step.id)) {
        records[step.id] = cached; report.push({ id: step.id, status: 'cached' }); log(`= ${step.id} (up to date)`);
        continue;
      }
      log(`> ${step.id}: ${step.title}`);
      const timeline = fs.existsSync(ctx.work('timeline.json')) ? readJson(ctx.work('timeline.json')) : null;
      const estimate = step.estimate ? step.estimate({ ...ctx, timeline }) : { eur: 0 };
      cost.checkBudget({ store, project, step: step.id, estimateEur: estimate.eur, runSpentEur: runSpent, allowSpend: options.allowSpend });
      const spends = [];
      ctx.spend = entry => spends.push(entry);
      let attempts = 0;
      try {
        const result = await retry(async n => { attempts = n; spends.length = 0; return step.run(ctx); }, { attempts: step.retries ?? loadConfig().retries.attempts, delayMs: loadConfig().retries.delayMs, onRetry: (e, n) => log(`  retry ${n} after: ${e.message}`) });
        const outputs = step.outputs(ctx).filter(Boolean).map(fileStamp);
        const outputHash = hashValue({ result, files: step.outputs(ctx).filter(Boolean).map(f => sha256File(f)) });
        const record = { step: step.id, version: step.version, key, outputHash, outputs, result, finishedAt: new Date().toISOString(), runId };
        writeJson(file, record); records[step.id] = record;
        const durationMs = Date.now() - t0;
        if (!spends.length) spends.push({ provider: 'local', estimatedEur: 0, actualEur: 0, mediaSeconds: result?.mediaSeconds ?? 0 });
        for (const s of spends) { const row = cost.record(store, { ...s, runId, projectId: project.id, step: step.id, durationMs: Math.round(durationMs / spends.length), retries: (s.retries ?? 0) + attempts - 1 }); runSpent += Number(row.actualEur ?? row.estimatedEur ?? 0); }
        report.push({ id: step.id, status: 'ran', durationMs, attempts });
        log(`  done in ${(durationMs / 1000).toFixed(1)} s`);
      } catch (e) {
        const err = toStudioError(e);
        report.push({ id: step.id, status: 'failed', durationMs: Date.now() - t0, attempts, error: err.toJSON() });
        throw err;
      }
    }
  } catch (e) {
    failure = toStudioError(e);
    throw failure;
  } finally {
    release();
    store.put('runs', runId, { runId, projectId: project.id, title: project.title, status: failure ? 'failed' : 'succeeded', startedAt: new Date(startedAt).toISOString(), durationMs: Date.now() - startedAt, targets: options.targets ?? null, steps: report, costEur: runSpent, error: failure?.toJSON() ?? null });
  }
  return { runId, steps: report, costEur: runSpent, records, output: records['video.mux']?.result?.file ?? null };
}

/** Freshness of each step without running anything. */
function status(project, options = {}) {
  const { active, steps } = plan(project, options), records = {}, rows = [];
  let upstreamStale = new Set();
  for (const step of steps) {
    const file = cacheFile(project, step.id), cached = fs.existsSync(file) ? readJson(file) : null;
    if (step.deps.some(d => upstreamStale.has(d))) { rows.push({ id: step.id, state: 'stale (upstream)' }); upstreamStale.add(step.id); continue; }
    if (!cached) { rows.push({ id: step.id, state: 'missing' }); upstreamStale.add(step.id); continue; }
    let key;
    try { key = stepKey(step, makeContext(project, options, records, () => {}), active, records); } catch (e) { key = null; }
    if (key !== cached.key) { rows.push({ id: step.id, state: 'stale (inputs changed)' }); upstreamStale.add(step.id); continue; }
    if (!outputsIntact(cached)) { rows.push({ id: step.id, state: 'stale (outputs changed)' }); upstreamStale.add(step.id); continue; }
    records[step.id] = cached; rows.push({ id: step.id, state: 'fresh', finishedAt: cached.finishedAt });
  }
  return rows;
}

module.exports = { runWorkflow, status, plan };
