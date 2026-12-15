#!/usr/bin/env node
'use strict';
/**
 * AI Video Studio command line.
 *   node studio/cli.js run <project> [--only step,...] [--preview] [--force[=step,...]] [--asr] [--allow-spend] [--offline]
 *   node studio/cli.js status <project>
 *   node studio/cli.js validate [project]
 *   node studio/cli.js list | skills | providers | costs [project] | runs [project]
 *   node studio/cli.js store status | store sync | store backfill [--dry-run]
 *   node studio/cli.js ai flow <project> --brief="..." [--expressions=a,b] [--allow-spend]
 *   node studio/cli.js animate <project>/<scene> [--frame=<seconds>]   (2D layered animation)
 *   node studio/cli.js produce "<topic>" | --storyboard=<file.json> [--id=] [--budget=EUR] [--seconds=52] [--voice=] [--voice-model=] [--only=2,9] [--allow-spend] [--dry-run] [--plan-only]
 *   node studio/cli.js script draft "<idea>" | show <id> | approve <id> | produce <id>   (script + storyboard first, production after approval)
 *   node studio/cli.js ai models      (free GET /v1/models/{id} access check)
 *   node studio/cli.js trends research | top | status | analyze [--json] [--offline]
 *   node studio/cli.js youtube auth | status | channel | videos [--limit] | publish <project|file.mp4> [--apply]
 */
const { loadProject, validateProject, listProjects, resolveProjectFile } = require('./project/load');
const { runWorkflow, status } = require('./orchestrator');
const { STEPS } = require('./steps');
const { listProviders } = require('./providers');
const { getStore } = require('./store');
const cost = require('./cost');
const { readJson } = require('./core/fsx');
const { toStudioError } = require('./core/errors');

// Options that always take a value: accepted as "--id=x" and as "--id x". A missing value is an error, never silently `true`.
const VALUE_FLAGS = new Set(['only', 'storyboard', 'brief', 'expressions', 'language', 'seconds', 'frame', 'id', 'budget', 'tts', 'voice', 'voice-model', 'provider', 'days', 'min-views', 'max-pages', 'max-requests', 'topics', 'languages', 'limit', 'model', 'batch-size', 'max-candidates', 'max-calls', 'description-chars', 'title', 'description', 'tags', 'category', 'privacy', 'made-for-kids', 'synthetic']);
function parseArgs(argv) {
  const args = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const m = argv[i].match(/^--([\w-]+)(?:=(.*))?$/);
    if (!m) { args._.push(argv[i]); continue; }
    let value = m[2] ?? true;
    if (value === true && VALUE_FLAGS.has(m[1])) {
      if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw Object.assign(new Error(`Option --${m[1]} needs a value (--${m[1]}=<value>).`), { code: 'CLI_USAGE' });
      value = argv[++i];
    }
    args.flags[m[1]] = value;
  }
  return args;
}
const list = v => (typeof v === 'string' ? v.split(',').map(s => s.trim()).filter(Boolean) : undefined);
const table = rows => console.table(rows);

const KNOWN_FLAGS = new Set(['only', 'storyboard', 'preview', 'force', 'asr', 'allow-spend', 'offline', 'dry-run', 'apply', 'json', 'brief', 'expressions', 'language', 'seconds', 'frame', 'id', 'budget', 'tts', 'voice', 'voice-model', 'plan-only', 'provider', 'days', 'min-views', 'max-pages', 'max-requests', 'topics', 'languages', 'limit', 'model', 'batch-size', 'max-candidates', 'max-calls', 'description-chars', 'title', 'description', 'tags', 'category', 'privacy', 'made-for-kids', 'synthetic']);

async function main(argv = process.argv.slice(2)) {
  const { _: positional, flags } = parseArgs(argv);
  const [command = 'help', ref] = positional;
  for (const f of Object.keys(flags)) if (!KNOWN_FLAGS.has(f)) throw Object.assign(new Error(`Unknown option --${f}`), { code: 'CLI_USAGE' });
  switch (command) {
    case 'trends': {
      const { runTrendsCommand } = require('./trends/cli');
      return runTrendsCommand({ positional, flags, table });
    }
    case 'youtube': {
      const { runYoutubeCommand } = require('./youtube/cli');
      await runYoutubeCommand({ positional, flags, table });
      return;
    }
    case 'run': {
      if (!ref) throw Object.assign(new Error('Usage: run <project>'), { code: 'CLI_USAGE' });
      const project = loadProject(ref);
      const targets = flags.preview ? ['video.preview'] : list(flags.only);
      const force = flags.force === true ? true : list(flags.force);
      console.log(`Project ${project.id}: ${project.title}`);
      const res = await runWorkflow(project, { targets, force, asr: Boolean(flags.asr), allowSpend: Boolean(flags['allow-spend']), offline: Boolean(flags.offline), log: m => console.log(m) });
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
      const store = getStore();
      const sync = await store.sync?.({ projectId: ref, offline: Boolean(flags.offline) });
      if (sync && !sync.ok) console.log(`(remote ledger not included: ${sync.offline ? 'offline' : sync.error?.code})`);
      const s = cost.summary(store, { projectId: ref });
      console.log(`Total €${s.totalEur.toFixed(2)} · this month €${s.monthEur.toFixed(2)} of €${s.monthlyCapEur} · ${s.entries} entries${s.unknownEntries ? ` · ${s.unknownEntries} with unknown cost` : ''}`);
      table(s.byProvider);
      return;
    }
    case 'store': {
      const store = getStore();
      if (ref === 'sync') {
        if (store.driver === 'local') return console.log('Store driver is "local": nothing to synchronise.');
        const st = await store.sync({ offline: Boolean(flags.offline) });
        console.log(st.ok ? '✓ Remote ledger in sync.' : `✗ Sync incomplete: ${st.offline ? 'offline' : `[${st.error?.code}] ${st.error?.message}`}`);
        if (!st.ok) process.exitCode = 1;
        return;
      }
      if (ref === 'backfill') {
        const { backfillPlan, backfillApply } = require('./store/backfill');
        if (flags.apply && flags['dry-run']) throw Object.assign(new Error('Use either --dry-run or --apply, not both.'), { code: 'CLI_USAGE' });
        if (!flags.apply) { console.log(JSON.stringify(backfillPlan(store, { knownProjects: listProjects() }), null, 2)); return; }
        const res = await backfillApply(store, { knownProjects: listProjects(), loadProject });
        console.log(JSON.stringify(res, null, 2));
        if (!res.applied) process.exitCode = 1;
        return;
      }
      if (ref === 'status' || !ref) { console.log(JSON.stringify(store.status?.() ?? { driver: store.driver }, null, 2)); return; }
      throw Object.assign(new Error('Usage: store status | store sync | store backfill [--dry-run]'), { code: 'CLI_USAGE' });
    }
    case 'animate': {
      const [proj, name] = String(ref ?? '').split('/');
      if (!proj || !name) throw Object.assign(new Error('Usage: animate <project>/<scene> [--frame=<seconds>]'), { code: 'CLI_USAGE' });
      const anim = require('./animation'), path = require('path'), fs = require('fs');
      const spec = readJson(path.join(__dirname, '..', 'projects', proj, 'animation', `${name}.json`));
      if (flags.frame !== undefined) {
        const t = Number(flags.frame), file = path.join(__dirname, '..', '.studio', 'animation', proj, `${name}.frame-${t}.png`);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        await anim.renderStill(spec, t, file);
        console.log(file);
        return;
      }
      console.log(await anim.renderAnimation(spec, { log: m => console.log(m) }));
      return;
    }
    case 'ai': {
      if (ref === 'models') {
        const checks = await require('./providers/openai').checkModels();
        table(checks);
        if (checks.some(c => !c.available)) process.exitCode = 1;
        return;
      }
      if (ref !== 'flow' || !process.argv[4]) throw Object.assign(new Error('Usage: ai flow <project> --brief="..." [--expressions=a,b] [--language=es] [--seconds=40] [--allow-spend] | ai models'), { code: 'CLI_USAGE' });
      if (typeof flags.brief !== 'string') throw Object.assign(new Error('--brief="..." is required.'), { code: 'CLI_USAGE' });
      const ai = require('./ai/creative'), project = loadProject(process.argv[4]), store = getStore();
      await store.sync?.({ projectId: project.id, offline: Boolean(flags.offline) });
      const session = ai.createSession({ project, store, allowSpend: Boolean(flags['allow-spend']), log: m => console.log(m) });
      try {
        const res = await ai.runExampleFlow(session, { project, brief: flags.brief, language: flags.language, seconds: flags.seconds ? Number(flags.seconds) : undefined, expressions: list(flags.expressions) ?? [], log: m => console.log(m) });
        session.finish();
        console.log(`\nCost €${res.costEur.toFixed(4)} · character: ${res.characterLayers} · background: ${res.backgroundLayers}`);
      } catch (e) { session.finish('failed', toStudioError(e).toJSON()); throw e; } finally { await store.flush?.(); }
      return;
    }
    case 'produce': {
      const storyboard = typeof flags.storyboard === 'string' ? flags.storyboard : undefined;
      if ((!ref && !storyboard) || positional.length > 2 || (flags.storyboard !== undefined && !storyboard)) throw Object.assign(new Error('Usage: produce "<topic>" | --storyboard=<file.json> [--id=<slug>] [--budget=<EUR>] [--seconds=52] [--language=es-ES] [--tts=elevenlabs|edge] [--voice=<id|name>] [--voice-model=<model>] [--only=2,9,17] [--allow-spend] [--dry-run] [--plan-only] [--offline] (quote the topic)'), { code: 'CLI_USAGE' });
      const num = v => (v === undefined ? undefined : Number(v));
      const strFlag = v => (typeof v === 'string' ? v : undefined);
      const only = flags.only === undefined ? undefined : String(flags.only).split(',').map(s => s.trim()).filter(Boolean).map(Number);
      const res = await require('./ai/produce').produce({
        topic: ref, storyboard, only, id: strFlag(flags.id), budget: num(flags.budget), seconds: num(flags.seconds), language: strFlag(flags.language), tts: strFlag(flags.tts), voice: strFlag(flags.voice), voiceModel: strFlag(flags['voice-model']),
        allowSpend: Boolean(flags['allow-spend']), dryRun: Boolean(flags['dry-run']), planOnly: Boolean(flags['plan-only']), offline: Boolean(flags.offline), log: m => console.log(m),
      });
      if (res.dryRun) console.log(`\nDry run: estimated €${res.estimateEur.toFixed(4)} of €${res.budget}. Nothing was billed.`);
      else if (res.only) console.log(`\nTest illustrations for beats ${res.only.join(', ')} ready in .studio/ai/${res.id}/ (€${res.costEur.toFixed(4)} spent). Review them, then run again without --only.`);
      else if (res.planOnly) console.log(`\nPlan and illustrations ready (€${res.costEur.toFixed(4)} spent): ${res.projectFile}\nContinue with: node studio/cli.js run ${res.id} --allow-spend`);
      else console.log(`\nVideo: ${res.output}\n${res.verification.duration.toFixed(1)} s · ${res.verification.width}x${res.verification.height} · total cost €${res.costEur.toFixed(4)} · report: output/${res.id}/produccion.json`);
      return;
    }
    case 'script': {
      const [, sub, arg] = positional, S = require('./ai/script');
      const usage = 'Usage: script draft "<idea>" [--id=<slug>] [--seconds=75] [--language=es-ES] [--budget=<EUR>] [--allow-spend] [--dry-run] [--force] | script show <id> [--budget=<EUR>] [--tts=] | script approve <id> | script produce <id> [--budget=<EUR>] [--tts=] [--voice=] [--allow-spend] [--dry-run]';
      if (!['draft', 'show', 'approve', 'produce'].includes(sub) || !arg || positional.length > 3) throw Object.assign(new Error(usage), { code: 'CLI_USAGE' });
      const num = v => (v === undefined ? undefined : Number(v)), strFlag = v => (typeof v === 'string' ? v : undefined);
      const log = m => console.log(m);
      if (sub === 'draft') {
        const res = await S.draft({ idea: arg, id: strFlag(flags.id), seconds: num(flags.seconds), language: strFlag(flags.language), budget: num(flags.budget), allowSpend: Boolean(flags['allow-spend']), dryRun: Boolean(flags['dry-run']), force: Boolean(flags.force), offline: Boolean(flags.offline), log });
        if (!res.dryRun) console.log(`\nScript saved (€${res.costEur.toFixed(4)}): ${res.file}\nReview: node studio/cli.js script show ${res.id}\nEdit the file by hand if you want changes, then: node studio/cli.js script approve ${res.id}`);
      } else if (sub === 'show') await S.show(arg, { budget: num(flags.budget), tts: strFlag(flags.tts), voice: strFlag(flags.voice), voiceModel: strFlag(flags['voice-model']), language: strFlag(flags.language) });
      else if (sub === 'approve') {
        const res = S.approve(arg);
        console.log(`Approved "${res.title}" (${res.beats} scenes, ~${res.seconds} s).\nProduce it with: node studio/cli.js script produce ${res.id} --allow-spend`);
      } else {
        const res = await S.produceApproved(arg, { budget: num(flags.budget), language: strFlag(flags.language), tts: strFlag(flags.tts), voice: strFlag(flags.voice), voiceModel: strFlag(flags['voice-model']), only: flags.only === undefined ? undefined : String(flags.only).split(',').map(s => s.trim()).filter(Boolean).map(Number), allowSpend: Boolean(flags['allow-spend']), dryRun: Boolean(flags['dry-run']), planOnly: Boolean(flags['plan-only']), offline: Boolean(flags.offline), log });
        if (res.dryRun) console.log(`\nDry run: estimated €${res.estimateEur.toFixed(4)} of €${res.budget}. Nothing was billed.`);
        else if (res.planOnly || res.only) console.log(`\nIllustrations ready (€${res.costEur.toFixed(4)} spent): ${res.projectFile}`);
        else console.log(`\nVideo: ${res.output}\n${res.verification.duration.toFixed(1)} s · total cost €${res.costEur.toFixed(4)}`);
      }
      return;
    }
    case 'runs':
      table(getStore().all('runs').filter(r => !ref || r.projectId === ref).sort((a, b) => a.startedAt.localeCompare(b.startedAt)).slice(-20)
        .map(r => ({ run: r.runId, project: r.projectId, status: r.status, seconds: +(r.durationMs / 1000).toFixed(1), executed: r.steps.filter(s => s.status === 'ran').length, eur: r.costEur, error: r.error?.code ?? '' })));
      return;
    default:
      console.log(require('fs').readFileSync(__filename, 'utf8').split('\n').slice(3, 16).map(l => l.replace(/^ \* ?/, '')).join('\n'));
  }
}

if (require.main === module) {
  main().catch(e => {
    const err = toStudioError(e, e.code === 'CLI_USAGE' ? 'CLI_USAGE' : undefined);
    console.error(`\n✗ [${err.code}] ${err.message}`);
    if (err.hint) console.error(`  → ${err.hint}`);
    if (process.env.STUDIO_DEBUG && err.cause?.stack) console.error(err.cause.stack);
    process.exitCode = 1;
  });
}

module.exports = { parseArgs };
