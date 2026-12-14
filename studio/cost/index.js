'use strict';
/**
 * Cost control. Every step execution is recorded in the "costs" collection with
 * provider, model, tokens, estimated/actual cost, generated media seconds,
 * retries and wall time. Before any step with a non-zero estimate runs, the
 * budget guard checks: explicit --allow-spend, the project's budget.maxEur, the
 * per-run cap and the monthly cap from studio.config.json.
 */
const { StudioError } = require('../core/errors');
const { loadConfig } = require('../config');

const amount = e => Number(e.actualEur ?? e.estimatedEur ?? 0);
const monthStart = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString();

function spent(store, { projectId, since } = {}) {
  return store.list('costs', e => (!projectId || e.projectId === projectId) && (!since || e.at >= since)).reduce((s, e) => s + amount(e), 0);
}

/**
 * @param {{store:object, project:object, step:string, estimateEur:number|null, runSpentEur:number, allowSpend:boolean}} a
 */
function checkBudget({ store, project, step, estimateEur, runSpentEur = 0, allowSpend = false }) {
  if (estimateEur === 0) return;
  const cfg = loadConfig().budget;
  if (estimateEur == null) throw new StudioError('BUDGET_UNKNOWN_COST', `Step ${step} uses a provider without a known price.`, { hint: 'Add the price to studio.config.json "pricing" before enabling paid providers.' });
  if (cfg.requireAllowSpend && !allowSpend) throw new StudioError('BUDGET_SPEND_NOT_ALLOWED', `Step ${step} would cost about €${estimateEur.toFixed(2)}.`, { hint: 'Re-run with --allow-spend to authorise paid operations.' });
  const projectMax = project.budget?.maxEur ?? 0, projectSpent = spent(store, { projectId: project.id });
  if (projectSpent + estimateEur > projectMax) throw new StudioError('BUDGET_PROJECT_EXCEEDED', `Project ${project.id}: €${projectSpent.toFixed(2)} spent + €${estimateEur.toFixed(2)} > budget €${projectMax}.`);
  if (runSpentEur + estimateEur > cfg.perRunMaxEur) throw new StudioError('BUDGET_RUN_EXCEEDED', `This run would exceed the per-run cap of €${cfg.perRunMaxEur}.`);
  const month = spent(store, { since: monthStart() });
  if (month + estimateEur > cfg.monthlyMaxEur) throw new StudioError('BUDGET_MONTH_EXCEEDED', `Monthly spend €${month.toFixed(2)} + €${estimateEur.toFixed(2)} > cap €${cfg.monthlyMaxEur}.`);
}

function record(store, entry) {
  return store.append('costs', {
    runId: entry.runId, projectId: entry.projectId, step: entry.step,
    provider: entry.provider ?? 'local', model: entry.model ?? null,
    tokensIn: entry.tokensIn ?? 0, tokensOut: entry.tokensOut ?? 0,
    estimatedEur: entry.estimatedEur ?? 0, actualEur: entry.actualEur ?? null,
    mediaSeconds: entry.mediaSeconds ?? 0, units: entry.units ?? null,
    retries: entry.retries ?? 0, durationMs: entry.durationMs ?? 0, cached: Boolean(entry.cached),
  });
}

function summary(store, { projectId, since } = {}) {
  const rows = store.list('costs', e => (!projectId || e.projectId === projectId) && (!since || e.at >= since));
  const by = {};
  for (const e of rows) { const k = `${e.provider}${e.model ? `/${e.model}` : ''}`; by[k] ??= { eur: 0, runs: 0, mediaSeconds: 0, retries: 0 }; by[k].eur += amount(e); by[k].runs++; by[k].mediaSeconds += e.mediaSeconds; by[k].retries += e.retries; }
  return { totalEur: rows.reduce((s, e) => s + amount(e), 0), entries: rows.length, byProvider: by, monthEur: spent(store, { since: monthStart() }), monthlyCapEur: loadConfig().budget.monthlyMaxEur };
}

module.exports = { checkBudget, record, spent, summary, monthStart };
