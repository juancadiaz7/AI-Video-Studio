'use strict';
/**
 * Cost control. Every step execution is recorded in the "costs" collection with
 * provider, model, tokens, estimated/actual cost, generated media seconds,
 * retries and wall time. Before any step with a non-zero estimate runs, the
 * budget guard checks: explicit --allow-spend, the project's budget.maxEur, the
 * per-run cap and the monthly cap from studio.config.json.
 */
const { StudioError } = require('../core/errors');
const { loadConfig, executorId } = require('../config');

const amount = e => Number(e.actualEur ?? e.estimatedEur ?? 0);
const monthStart = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString();
const inScope = ({ projectId, since } = {}) => e => (!projectId || e.projectId === projectId) && (!since || e.at >= since);

function spent(store, scope = {}) {
  return store.list('costs', inScope(scope)).reduce((s, e) => s + amount(e), 0);
}

/** Paid entries with neither actual nor estimated cost that nobody has settled (resolvesId). A missing price is never treated as zero. */
function unresolvedUnknown(store, { projectId, since } = {}) {
  const all = store.list('costs');
  const settled = new Set(all.map(e => e.resolvesId).filter(Boolean));
  return all.filter(e => e.actualEur == null && e.estimatedEur == null && e.provider !== 'local' && !settled.has(e.id) && (inScope({ since })(e) || inScope({ projectId })(e)));
}

/**
 * @param {{store:object, project:object, step:string, estimateEur:number|null, runSpentEur:number, allowSpend:boolean}} a
 */
function checkBudget({ store, project, step, estimateEur, runSpentEur = 0, allowSpend = false }) {
  if (estimateEur === 0) return;
  const cfg = loadConfig().budget;
  if (estimateEur == null) throw new StudioError('BUDGET_UNKNOWN_COST', `Step ${step} uses a provider without a known price.`, { hint: 'Add the price to studio.config.json "pricing" before enabling paid providers.' });
  const blocked = store.paidGuard?.();
  if (blocked) throw new StudioError(blocked.code, blocked.message, { hint: blocked.hint });
  if (cfg.requireAllowSpend && !allowSpend) throw new StudioError('BUDGET_SPEND_NOT_ALLOWED', `Step ${step} would cost about €${estimateEur.toFixed(2)}.`, { hint: 'Re-run with --allow-spend to authorise paid operations.' });
  const unknown = unresolvedUnknown(store, { projectId: project.id, since: monthStart() });
  if (unknown.length) throw new StudioError('BUDGET_UNRESOLVED_COST', `${unknown.length} paid entr${unknown.length === 1 ? 'y has' : 'ies have'} no known cost (e.g. ${unknown[0].provider}/${unknown[0].step}), so the budget cannot be verified.`, { hint: 'Record the real cost with a new entry whose resolvesId is the unknown entry id.' });
  const projectMax = project.budget?.maxEur ?? 0, projectSpent = spent(store, { projectId: project.id });
  if (projectSpent + estimateEur > projectMax) throw new StudioError('BUDGET_PROJECT_EXCEEDED', `Project ${project.id}: €${projectSpent.toFixed(2)} spent + €${estimateEur.toFixed(2)} > budget €${projectMax}.`);
  if (runSpentEur + estimateEur > cfg.perRunMaxEur) throw new StudioError('BUDGET_RUN_EXCEEDED', `This run would exceed the per-run cap of €${cfg.perRunMaxEur}.`);
  const month = spent(store, { since: monthStart() });
  if (month + estimateEur > cfg.monthlyMaxEur) throw new StudioError('BUDGET_MONTH_EXCEEDED', `Monthly spend €${month.toFixed(2)} + €${estimateEur.toFixed(2)} > cap €${cfg.monthlyMaxEur}.`);
}

function record(store, entry) {
  if (entry.runId) { // the ledger must never attribute a run to a different project
    const run = store.get('runs', entry.runId);
    if (run && run.projectId !== entry.projectId) throw new StudioError('COST_RUN_PROJECT_MISMATCH', `Run ${entry.runId} belongs to project ${run.projectId}, not ${entry.projectId}.`);
  }
  const provider = entry.provider ?? 'local';
  return store.append('costs', {
    runId: entry.runId, projectId: entry.projectId, step: entry.step,
    provider, model: entry.model ?? null,
    tokensIn: entry.tokensIn ?? 0, tokensOut: entry.tokensOut ?? 0,
    // Local deterministic work is free; for anything else a missing price stays null (unknown), never 0.
    estimatedEur: entry.estimatedEur ?? (provider === 'local' ? 0 : null), actualEur: entry.actualEur ?? null,
    mediaSeconds: entry.mediaSeconds ?? 0, units: entry.units ?? null,
    retries: entry.retries ?? 0, durationMs: entry.durationMs ?? 0, cached: Boolean(entry.cached),
    outcome: entry.outcome ?? 'succeeded', attempt: entry.attempt ?? null, executorId: entry.executorId ?? executorId(), resolvesId: entry.resolvesId ?? null,
  });
}

function summary(store, { projectId, since } = {}) {
  const rows = store.list('costs', inScope({ projectId, since }));
  const by = {};
  for (const e of rows) { const k = `${e.provider}${e.model ? `/${e.model}` : ''}`; by[k] ??= { eur: 0, runs: 0, mediaSeconds: 0, retries: 0 }; by[k].eur += amount(e); by[k].runs++; by[k].mediaSeconds += e.mediaSeconds; by[k].retries += e.retries; }
  return { totalEur: rows.reduce((s, e) => s + amount(e), 0), entries: rows.length, unknownEntries: unresolvedUnknown(store, { projectId, since }).length, byProvider: by, monthEur: spent(store, { since: monthStart() }), monthlyCapEur: loadConfig().budget.monthlyMaxEur };
}

module.exports = { checkBudget, record, spent, summary, monthStart, unresolvedUnknown };
