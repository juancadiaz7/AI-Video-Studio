'use strict';
/**
 * Backfill planning for historical local data. Dry-run only for now: it reads the
 * local store, validates every record against the table mapping and reports what a
 * future import would send and what it would reject. It never writes and never
 * touches the network. `backfillApply` performs the idempotent import (explicit --apply only).
 */
const fs = require('fs');
const { StudioError } = require('../core/errors');
const { hashValue } = require('../core/fsx');
const { TABLES } = require('./mapping');

function backfillPlan(store, { knownProjects = [] } = {}) {
  const known = new Set(knownProjects);
  const runs = store.all('runs'), costs = store.list('costs');
  const runById = new Map(runs.map(r => [r.runId, r]));
  const report = { dryRun: true, runs: { total: runs.length, valid: 0, invalid: [] }, costs: { total: costs.length, valid: 0, invalid: [], withoutRunRecord: 0, runProjectMismatch: 0, unknownCost: 0 }, projects: { referenced: [], withoutProjectFile: [] } };
  const referenced = new Set();
  for (const r of runs) {
    referenced.add(r.projectId);
    try { TABLES.runs.toRow(r); report.runs.valid++; } catch (e) { report.runs.invalid.push({ id: r.runId, reason: e.message }); }
  }
  for (const c of costs) {
    referenced.add(c.projectId);
    try { TABLES.costs.toRow(c); report.costs.valid++; } catch (e) { report.costs.invalid.push({ id: c.id, reason: e.message }); }
    if (c.runId && !runById.has(c.runId)) report.costs.withoutRunRecord++;
    if (c.runId && runById.has(c.runId) && runById.get(c.runId).projectId !== c.projectId) report.costs.runProjectMismatch++;
    if (c.actualEur == null && c.estimatedEur == null) report.costs.unknownCost++;
  }
  report.projects.referenced = [...referenced].sort();
  report.projects.withoutProjectFile = report.projects.referenced.filter(p => !known.has(p));
  return report;
}

/**
 * Idempotent import of the local history into the remote store. Everything is queued in the
 * outbox (stable ids; projects/runs are upserts, costs are insert-ignore) and delivered in
 * dependency order, so running it twice never duplicates anything. Records that the database
 * would reject are skipped and reported instead of being repaired or invented:
 *  - runs/costs of a project without a project record,
 *  - costs whose run has no record or belongs to another project,
 *  - records that fail the mapping validation.
 * `loadProject(id)` must return the validated project (or throw) and is only used for projects
 * that have no stored project record.
 */
async function backfillApply(store, { knownProjects = [], loadProject }) {
  if (typeof store.queue !== 'function') throw new StudioError('STORE_BACKFILL_UNSUPPORTED', 'The active store driver has no remote replica to import into.', { hint: 'Set STUDIO_STORE_DRIVER=supabase.' });
  const known = new Set(knownProjects);
  const runs = store.all('runs'), costs = store.list('costs').filter(c => !c.costStatus); // remote rows are already there
  const skipped = { projects: [], runs: [], costs: [] }, queued = { projects: 0, runs: 0, costs: 0 };
  const projectIds = [...new Set([...runs.map(r => r.projectId), ...costs.map(c => c.projectId)])].filter(Boolean).sort();
  const okProject = new Set();
  for (const id of projectIds) {
    try {
      let doc = store.get('projects', id);
      if (!doc) {
        if (!known.has(id)) throw new StudioError('STORE_BACKFILL_NO_PROJECT', 'no project file or record');
        const p = loadProject(id);
        doc = { id: p.id, title: p.title, schemaVersion: p.schemaVersion, specHash: hashValue(p.meta.raw), spec: p.meta.raw, sourceUpdatedAt: new Date(fs.statSync(p.meta.file).mtimeMs).toISOString() };
      }
      TABLES.projects.toRow(doc); store.queue('projects', doc); okProject.add(id); queued.projects++;
    } catch (e) { skipped.projects.push({ id, reason: e.message }); }
  }
  const okRun = new Map();
  for (const r of runs) {
    try {
      if (!okProject.has(r.projectId)) throw new StudioError('STORE_BACKFILL_NO_PROJECT', 'project not importable');
      TABLES.runs.toRow(r); store.queue('runs', r); okRun.set(r.runId, r.projectId); queued.runs++;
    } catch (e) { skipped.runs.push({ id: r.runId, reason: e.message }); }
  }
  for (const c of costs) {
    try {
      if (!okProject.has(c.projectId)) throw new StudioError('STORE_BACKFILL_NO_PROJECT', 'project not importable');
      if (c.runId && !okRun.has(c.runId)) throw new StudioError('STORE_BACKFILL_NO_RUN', 'run record missing or not importable');
      if (c.runId && okRun.get(c.runId) !== c.projectId) throw new StudioError('COST_RUN_PROJECT_MISMATCH', 'run belongs to another project');
      TABLES.costs.toRow(c); store.queue('costs', c); queued.costs++;
    } catch (e) { skipped.costs.push({ id: c.id, reason: e.message }); }
  }
  const flushed = await store.flush();
  return { applied: !flushed.error && !flushed.pending && !flushed.rejected, queued, skipped, pending: flushed.pending, rejected: flushed.rejected, error: flushed.error };
}

module.exports = { backfillPlan, backfillApply };
