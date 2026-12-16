'use strict';
/** Script CLI facade. Editorial planning is separate from unchanged audiovisual production. */
const fs = require('fs');
const path = require('path');
const { StudioError } = require('../core/errors');
const { readJson, writeJson, hashValue, rel } = require('../core/fsx');
const { PROJECTS_DIR } = require('../project/load');
const P = require('./produce');
const E = require('../editorial/workflow');
const { loadLibrary } = require('../editorial/library');
const { words } = require('../editorial/review');
const eur = n => n == null ? 'unknown' : `€${n.toFixed(4)}`;

function createScriptService(dependencies = {}) {
  const root = dependencies.projectsDir ?? PROJECTS_DIR;
  function checkId(id) { if (!/^[a-z0-9][a-z0-9-]{1,63}$/.test(id ?? '')) throw new StudioError('SCRIPT_USAGE', 'Use a 2-64 character project id with lowercase letters, digits and hyphens.'); }
  const dirOf = id => { checkId(id); return path.join(root, id); };
  const fileOf = id => path.join(dirOf(id), 'guion.json');
  const filesOf = id => E.filesAt(dirOf(id));
  const optional = file => fs.existsSync(file) ? readJson(file) : null;
  function inspect(id) {
    const files = filesOf(id), raw = fs.existsSync(files.storyboard) ? P.loadStoryboard(files.storyboard) : null;
    const editorial = E.inspectEditorial(dirOf(id), raw, dependencies), state = optional(files.state) ?? {};
    if (!raw && !editorial) throw new StudioError('SCRIPT_NOT_FOUND', `No script exists for ${id}.`);
    const plan = raw ? P.normalizePlan(raw) : null, seconds = plan ? Math.round(P.estimateSeconds(plan)) : state.targetSeconds ?? 75;
    const problems = plan ? P.checkPlan(plan, { seconds, beatRange: { min: 10, max: 40 }, limits: P.LIMITS.storyboard, written: true }) : ['La narración aún no tiene storyboard aprobado por la evaluación.'];
    problems.push(...(editorial?.problems ?? []));
    return { file: files.storyboard, raw, plan, seconds, problems, hash: raw ? hashValue(raw) : null, editorial, state };
  }
  async function draft(options) {
    const idea = String(options.idea ?? '').trim();
    if (idea.length < 8 || idea.length > 700) throw new StudioError('SCRIPT_USAGE', 'Provide an idea of 8-700 characters.');
    const id = options.id ?? P.slug(idea, 'video'), dir = dirOf(id), files = filesOf(id);
    const projectFile = path.join(dir, 'project.json');
    if (fs.existsSync(projectFile) && !readJson(projectFile).production) throw new StudioError('PRODUCE_ID_TAKEN', `${id} is a hand-made audiovisual project. Choose another id.`);
    if (fs.existsSync(files.storyboard) && !fs.existsSync(files.trace) && !options.force) throw new StudioError('SCRIPT_EXISTS', 'This script contains existing work. Choose another id or explicitly use --force.');
    const previous = optional(files.trace);
    const context = E.contextFor({ ...options, idea }, dependencies);
    if (previous && previous.inputHash !== context.fingerprint && !options.force) throw new StudioError('SCRIPT_EXISTS', 'The idea, references or planning options changed. Use a new id or --force; existing work was not modified.');
    const result = await E.runWorkflow({ id, dir, options: { ...options, idea }, dependencies });
    return { ...result, ...(result.file ? { file: rel(result.file) } : {}) };
  }
  async function followStage(id, options, mode) {
    const trace = optional(filesOf(id).trace);
    if (!trace) throw new StudioError('SCRIPT_NARRATION_MISSING', 'This legacy storyboard has no narration-first record. Keep it as a manual script or draft a new project id.');
    const definedOptions = Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined));
    return E.runWorkflow({ id, dir: dirOf(id), mode, options: { ...trace.input, ...definedOptions }, dependencies });
  }
  async function show(id, options = {}) {
    const { plan, seconds, problems, hash, editorial, state } = inspect(id), log = options.log ?? console.log;
    const approved = state.approvedHash === hash && (!editorial || state.approvedBundleHash === editorial.bundleHash) && !problems.length;
    const narration = editorial?.document?.narration ?? plan?.beats.map(b => b.narration).join(' ') ?? '';
    log(`\n"${editorial?.document?.title ?? plan?.title}" [${id}] · ${approved ? 'APPROVED' : state.status ?? 'draft'}`);
    log(`\nNarration:\n${narration}\n`);
    if (editorial) {
      log(`Editorial: ${editorial.evaluation?.passed ? 'passed' : 'needs revision'} · ${editorial.trace?.workflowVersion ?? 'incomplete'} · references: ${(editorial.trace?.references ?? []).map(r => `${r.id}@${r.version}`).join(', ')}`);
      for (const issue of editorial.evaluation?.local?.errors ?? []) log(`  [${issue.code}] ${issue.message} «${issue.quote}»`);
      for (const issue of editorial.evaluation?.semantic?.issues ?? []) log(`  [${issue.severity}/${issue.criterion}] ${issue.reason} «${issue.quote}» → ${issue.suggestion}`);
      if (editorial.evaluation?.semantic) log(`Review: ${editorial.evaluation.semantic.summary}`);
      if (editorial.trace?.status === 'failed') {
        const why = E.storyboardRejection(dirOf(id), editorial.trace, editorial.document);
        log(`Storyboard rejected${why ? ` [${why.code}]: ${why.message}` : ` [${editorial.trace.errorCode ?? 'unknown'}]${editorial.trace.errorMessage ? `: ${editorial.trace.errorMessage}` : ''}`}`);
      }
      if (editorial.direction) log(`Art direction: ${editorial.direction.medium}\nContinuity: ${editorial.direction.continuityMotif}`);
    }
    for (const [i, beat] of (plan?.beats ?? []).entries()) log(`  ${String(i + 1).padStart(2)}. ${beat.narration}\n      [${beat.shotType}/${beat.camera}] ${beat.visual}`);
    log(`${words(narration)} words · ${plan?.beats.length ?? 0} scenes · ~${seconds} s · script cost ${eur(state.scriptCostEur)}`);
    if (problems.length) log('Pending:\n  - ' + problems.join('\n  - '));
    else {
      try {
        const out = await (dependencies.producer ?? P.produce)({ storyboard: fileOf(id), id, budget: options.budget, tts: options.tts, voice: options.voice, voiceModel: options.voiceModel, language: options.language ?? state.language, dryRun: true });
        log(`Expected production cost: ${eur(out.estimateEur)} (estimate only).`);
      } catch (e) { log(`Expected production cost unavailable: ${e.code ?? 'ERROR'}`); }
    }
    return { approved, problems, narration, evaluation: editorial?.evaluation ?? null, direction: editorial?.direction ?? null, references: editorial?.trace?.references ?? [], promptVersions: editorial?.trace?.promptVersions ?? null, scriptCostEur: state.scriptCostEur ?? null };
  }
  function approve(id) {
    const { problems, hash, plan, seconds, editorial, state } = inspect(id);
    if (problems.length) throw new StudioError('SCRIPT_INVALID', `Script cannot be approved:\n  - ${problems.join('\n  - ')}`);
    const approvedAt = new Date().toISOString();
    writeJson(filesOf(id).state, { ...state, status: 'approved', approvedHash: hash, approvedAt, ...(editorial ? { approvedBundleHash: editorial.bundleHash } : { approvalMode: 'legacy-manual' }) });
    if (editorial) writeJson(filesOf(id).trace, { ...editorial.trace, approval: { approvedAt, bundleHash: editorial.bundleHash, authority: 'user-cli' } });
    return { id, title: plan.title, seconds, beats: plan.beats.length };
  }
  async function produceApproved(id, options = {}) {
    const { problems, hash, file, editorial, state } = inspect(id);
    if (!state.approvedHash) throw new StudioError('SCRIPT_NOT_APPROVED', 'Review the complete script and run script approve first.');
    if (state.approvedHash !== hash || editorial && state.approvedBundleHash !== editorial.bundleHash) throw new StudioError('SCRIPT_CHANGED', 'Narration, evaluation, direction or storyboard changed after approval. Review and approve again.');
    if (problems.length) throw new StudioError('SCRIPT_INVALID', problems.join('; '));
    return (dependencies.producer ?? P.produce)({ ...options, topic: undefined, storyboard: file, id, language: options.language ?? state.language });
  }
  return { draft, show, inspect, approve, produceApproved, fileOf, evaluate: (id, opts = {}) => followStage(id, opts, 'evaluate'), storyboard: (id, opts = {}) => followStage(id, opts, 'storyboard'), references: () => loadLibrary({ root: dependencies.libraryRoot }).entries.map(e => ({ id: e.id, kind: e.kind, quality: e.quality, version: e.version, authority: e.review.authority, scope: e.review.scope, hash: e.hash })) };
}
const defaultService = createScriptService();
module.exports = { ...defaultService, createScriptService };
