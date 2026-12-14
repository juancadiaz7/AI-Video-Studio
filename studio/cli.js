#!/usr/bin/env node
'use strict';
/**
 * AI Video Studio command line.
 *   node studio/cli.js run <project> [--only step,...] [--preview] [--force[=step,...]] [--asr] [--allow-spend]
 *   node studio/cli.js status <project>
 *   node studio/cli.js validate [project]
 *   node studio/cli.js list | skills | providers | costs [project] | runs [project]
 */
const { loadProject, validateProject, listProjects, resolveProjectFile } = require('./project/load');
const { runWorkflow, status } = require('./orchestrator');
const { STEPS } = require('./steps');
const { listProviders } = require('./providers');
const { getStore } = require('./store');
const cost = require('./cost');
const { readJson } = require('./core/fsx');
const { toStudioError } = require('./core/errors');

function parseArgs(argv) {
  const args = { _: [], flags: {} };
  for (const a of argv) {
    const m = a.match(/^--([\w-]+)(?:=(.*))?$/);
    if (m) args.flags[m[1]] = m[2] ?? true; else args._.push(a);
  }
  return args;
}
const list = v => (typeof v === 'string' ? v.split(',').map(s => s.trim()).filter(Boolean) : undefined);
const table = rows => console.table(rows);

const KNOWN_FLAGS = new Set(['only', 'preview', 'force', 'asr', 'allow-spend', 'json']);

async function main() {
  const { _: [command = 'help', ref], flags } = parseArgs(process.argv.slice(2));
  for (const f of Object.keys(flags)) if (!KNOWN_FLAGS.has(f)) throw Object.assign(new Error(`Unknown option --${f}`), { code: 'CLI_USAGE' });
  switch (command) {
    case 'run': {
      if (!ref) throw Object.assign(new Error('Usage: run <project>'), { code: 'CLI_USAGE' });
      const project = loadProject(ref);
      const targets = flags.preview ? ['video.preview'] : list(flags.only);
      const force = flags.force === true ? true : list(flags.force);
      console.log(`Project ${project.id}: ${project.title}`);
      const res = await runWorkflow(project, { targets, force, asr: Boolean(flags.asr), allowSpend: Boolean(flags['allow-spend']), log: m => console.log(m) });
      const ran = res.steps.filter(s => s.status === 'ran').length;
      console.log(`\nRun ${res.runId}: ${ran} step(s) executed, ${res.steps.length - ran} cached, cost €${res.costEur.toFixed(2)}`);
      if (res.output) console.log(`Video: ${res.output}`);
      return;
    }
    case 'status': {
      const project = loadProject(ref);
      table(status(project));
      return;
    }
    case 'validate': {
      const refs = ref ? [ref] : listProjects();
      let bad = 0;
      for (const r of refs) {
        const problems = validateProject(readJson(resolveProjectFile(r)));
        if (problems.length) { bad++; console.log(`✗ ${r}\n  - ${problems.join('\n  - ')}`); } else console.log(`✓ ${r}`);
      }
      if (bad) process.exitCode = 1;
      return;
    }
    case 'list':
      table(listProjects().map(id => { const p = loadProject(id); return { id, title: p.title, topic: p.topic, format: `${p.format.width}x${p.format.height}`, narration: p.narration.provider, scenes: p.scenes.length }; }));
      return;
    case 'skills':
      table(STEPS.map(s => ({ id: s.id, version: s.version, cost: s.cost, deps: s.deps.join(', '), permissions: s.permissions.join(', ') })));
      return;
    case 'providers':
      table(listProviders());
      return;
    case 'costs': {
      const s = cost.summary(getStore(), { projectId: ref });
      console.log(`Total €${s.totalEur.toFixed(2)} · this month €${s.monthEur.toFixed(2)} of €${s.monthlyCapEur} · ${s.entries} entries`);
      table(s.byProvider);
      return;
    }
    case 'runs':
      table(getStore().all('runs').filter(r => !ref || r.projectId === ref).sort((a, b) => a.startedAt.localeCompare(b.startedAt)).slice(-20)
        .map(r => ({ run: r.runId, project: r.projectId, status: r.status, seconds: +(r.durationMs / 1000).toFixed(1), executed: r.steps.filter(s => s.status === 'ran').length, eur: r.costEur, error: r.error?.code ?? '' })));
      return;
    default:
      console.log(require('fs').readFileSync(__filename, 'utf8').split('\n').slice(3, 9).map(l => l.replace(/^ \* ?/, '')).join('\n'));
  }
}

main().catch(e => {
  const err = toStudioError(e, e.code === 'CLI_USAGE' ? 'CLI_USAGE' : undefined);
  console.error(`\n✗ [${err.code}] ${err.message}`);
  if (err.hint) console.error(`  → ${err.hint}`);
  if (process.env.STUDIO_DEBUG && err.cause?.stack) console.error(err.cause.stack);
  process.exitCode = 1;
});
