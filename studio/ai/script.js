'use strict';
/**
 * Creative planning apart from audiovisual production.
 *
 *   draft    idea -> script + storyboard (ONE text call; no images, audio or video) -> projects/<id>/guion.json
 *   show     prints hook, full narration, scenes, words, estimated duration and expected cost
 *   approve  records the hash of the reviewed guion.json (any later edit invalidates it)
 *   produce  produces the approved guion.json through produce --storyboard (never rewrites it)
 *
 * guion.json has the exact shape that `produce --storyboard` reads, so it can be edited by hand. The text call goes through
 * the same provider cache as `produce "<topic>"`: repeating the same request is free.
 */
const fs = require('fs');
const path = require('path');
const { StudioError } = require('../core/errors');
const { ensureDir, hashValue, readJson, writeFileAtomic, rel } = require('../core/fsx');
const { PROJECTS_DIR } = require('../project/load');
const { getStore } = require('../store');
const cost = require('../cost');
const creative = require('./creative');
const P = require('./produce');

const DEFAULT_SECONDS = 75, MIN_SECONDS = 45, MAX_SECONDS = 110, TARGET = [60, 90];
const words = s => String(s ?? '').trim().split(/\s+/).filter(Boolean).length;
const eur = n => `€${n.toFixed(4)}`;
const dirOf = id => path.join(PROJECTS_DIR, id);
const fileOf = id => path.join(dirOf(id), 'guion.json');
const stateFileOf = id => path.join(dirOf(id), 'guion.estado.json');
const save = (file, data) => writeFileAtomic(file, `${JSON.stringify(data, null, 2)}\n`);

function checkId(id) {
  if (!/^[a-z0-9][a-z0-9-]{1,63}$/.test(id ?? '')) throw new StudioError('SCRIPT_USAGE', `Invalid project id "${id}".`, { hint: 'Use lowercase letters, digits and hyphens (2-64 characters), e.g. --id=mi-video.' });
}

/** Reads guion.json with the same validation `produce --storyboard` applies; returns the normalised plan and its problems. */
function inspect(id) {
  checkId(id);
  const file = fileOf(id);
  if (!fs.existsSync(file)) throw new StudioError('SCRIPT_NOT_FOUND', `projects/${id}/guion.json does not exist.`, { hint: `node studio/cli.js script draft "<idea>" --id=${id} --allow-spend` });
  const raw = P.loadStoryboard(file), plan = P.normalizePlan(raw);
  const seconds = Math.round(P.estimateSeconds(plan));
  const problems = P.checkPlan(plan, { seconds, beatRange: { min: P.LIMITS.storyboard.minBeats, max: P.LIMITS.storyboard.maxBeats }, limits: P.LIMITS.storyboard, written: true });
  return { file, raw, plan, seconds, problems, hash: hashValue(raw) };
}

const stateOf = id => (fs.existsSync(stateFileOf(id)) ? readJson(stateFileOf(id)) : {});

/** @param {{idea:string,id?:string,seconds?:number,language?:string,budget?:number,allowSpend?:boolean,dryRun?:boolean,force?:boolean,offline?:boolean,log?:Function,store?:object}} o */
async function draft(o) {
  const log = o.log ?? (() => {}), idea = String(o.idea ?? '').trim();
  if (idea.length < 8) throw new StudioError('SCRIPT_USAGE', 'An idea of at least 8 characters is required.', { hint: 'node studio/cli.js script draft "Por qué el cielo es azul" --allow-spend' });
  const id = o.id ?? P.slug(idea, 'video'), seconds = o.seconds ?? DEFAULT_SECONDS, language = o.language ?? 'es-ES', budget = o.budget ?? 1;
  checkId(id);
  if (!(seconds >= MIN_SECONDS && seconds <= MAX_SECONDS)) throw new StudioError('SCRIPT_USAGE', `--seconds must be between ${MIN_SECONDS} and ${MAX_SECONDS} (usual target ${TARGET[0]}-${TARGET[1]}).`);
  if (!/^[a-z]{2}(-[A-Z]{2})?$/.test(language)) throw new StudioError('SCRIPT_USAGE', '--language must look like es-ES.');
  if (!(budget > 0)) throw new StudioError('SCRIPT_USAGE', '--budget must be a positive number of euros.');
  const projectFile = path.join(dirOf(id), 'project.json');
  if (fs.existsSync(projectFile) && !readJson(projectFile).production) throw new StudioError('PRODUCE_ID_TAKEN', `projects/${id} is a hand-made project; it was not modified.`, { hint: 'Choose another identifier with --id=<new-id>.' });
  if (fs.existsSync(fileOf(id)) && !o.force) throw new StudioError('SCRIPT_EXISTS', `projects/${id}/guion.json already exists (it may hold your edits); it was not modified.`, { hint: `Edit it, or use --force to replace it, or choose another --id.` });

  // Each beat is one phrase of ~6 words (about 2.7 s on screen): the beat range follows the requested length.
  const beatRange = { min: Math.max(P.LIMITS.storyboard.minBeats, Math.round(seconds / 3.3)), max: Math.min(P.LIMITS.storyboard.maxBeats, Math.round(seconds / 2.3)) };
  const estimate = P.textCost();
  if (o.dryRun) { log(`Dry run: one text call, estimated ${eur(estimate)}. Nothing was billed.`); return { dryRun: true, id, estimateEur: estimate, beats: beatRange }; }

  const store = o.store ?? getStore(), stub = { id, title: idea.slice(0, 80), schemaVersion: 1, budget: { maxEur: budget } };
  await store.sync?.({ projectId: id, offline: Boolean(o.offline) });
  const session = creative.createSession({ project: stub, store, allowSpend: Boolean(o.allowSpend), log, label: 'script' });
  let plan;
  try {
    log('Writing script and storyboard (no images, audio or video)...');
    plan = await P.planVideo(session, { topic: idea, language, seconds, beatRange, limits: P.LIMITS.storyboard });
    session.finish();
  } catch (e) { session.finish('failed', { code: e.code ?? 'ERROR', message: e.message }); await store.flush?.(); throw e; }
  await store.flush?.();
  ensureDir(dirOf(id));
  save(fileOf(id), plan);
  const costEur = cost.spent(store, { projectId: id });
  save(stateFileOf(id), { status: 'draft', idea, language, targetSeconds: seconds, scriptCostEur: costEur, createdAt: new Date().toISOString() });
  return { id, file: rel(fileOf(id)), plan, costEur };
}

/** Prints the review sheet. The production estimate is local arithmetic (no calls). */
async function show(id, { budget, tts, voice, voiceModel, language, log = console.log } = {}) {
  const { plan, seconds, problems, hash } = inspect(id), state = stateOf(id), lines = plan.beats.map(b => b.narration), total = words(lines.join(' '));
  const approved = state.approvedHash === hash ? 'APPROVED' : state.approvedHash ? 'EDITED since approval: run script approve again' : 'draft (not approved)';
  log(`\n"${plan.title}"  [${id}]  status: ${approved}`);
  log(`Hook: ${plan.beats[0].narration}\n`);
  log('Narration:\n' + lines.join(' ') + '\n');
  log('Scenes:');
  plan.beats.forEach((b, i) => log(`  ${String(i + 1).padStart(2)}. [${(words(b.narration) / 2.5 + 0.3).toFixed(1)} s · ${words(b.narration)}w · ${b.shotType}/${b.camera}] ${b.narration}\n      shows: ${b.visual}`));
  log(`\n${plan.beats.length} scenes · ${total} words · ~${seconds} s${seconds < TARGET[0] || seconds > TARGET[1] ? ` (usual target ${TARGET[0]}-${TARGET[1]} s)` : ''} · mood ${plan.musicMood}`);
  const spent = state.scriptCostEur;
  log(`Script cost: ${spent != null ? eur(spent) : 'unknown'} (already spent)`);
  if (problems.length) log(`\nProblems to fix in projects/${id}/guion.json before approving:\n  - ${problems.join('\n  - ')}`);
  else {
    try {
      const res = await P.produce({ storyboard: fileOf(id), id, budget, tts, voice, voiceModel, language: language ?? state.language, dryRun: true });
      log(`Expected production cost: ${eur(res.estimateEur)} (illustrations ${eur(res.parts.images)} + narration ${eur(res.parts.narration)}) within a €${res.budget} budget.`);
    } catch (e) { log(`Expected production cost: not available (${e.message.split('\n')[0]})`); }
  }
  return { problems, approved: state.approvedHash === hash };
}

function approve(id) {
  const { problems, hash, plan, seconds } = inspect(id);
  if (problems.length) throw new StudioError('SCRIPT_INVALID', `projects/${id}/guion.json cannot be approved:\n  - ${problems.join('\n  - ')}`, { hint: 'Fix the file and run again.' });
  save(stateFileOf(id), { ...stateOf(id), status: 'approved', approvedHash: hash, approvedAt: new Date().toISOString() });
  return { id, title: plan.title, seconds, beats: plan.beats.length };
}

/** Produces the approved script as it is: produce --storyboard reads the very same file. */
async function produceApproved(id, opts = {}) {
  const { problems, hash, file } = inspect(id), state = stateOf(id);
  if (!state.approvedHash) throw new StudioError('SCRIPT_NOT_APPROVED', `projects/${id}/guion.json is not approved.`, { hint: `node studio/cli.js script show ${id}  &&  node studio/cli.js script approve ${id}` });
  if (state.approvedHash !== hash) throw new StudioError('SCRIPT_CHANGED', `projects/${id}/guion.json was edited after it was approved.`, { hint: `Review it (script show ${id}) and approve it again (script approve ${id}).` });
  if (problems.length) throw new StudioError('SCRIPT_INVALID', `projects/${id}/guion.json is invalid:\n  - ${problems.join('\n  - ')}`);
  return P.produce({ ...opts, topic: undefined, storyboard: file, id, language: opts.language ?? state.language });
}

module.exports = { draft, show, approve, produceApproved, inspect, fileOf };
