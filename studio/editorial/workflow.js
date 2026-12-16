'use strict';
const fs = require('fs');
const path = require('path');
const { StudioError } = require('../core/errors');
const { hashValue, writeJson, readJson, ensureDir } = require('../core/fsx');
const { getProvider } = require('../providers');
const { getStore } = require('../store');
const { createSession } = require('../ai/creative');
const cost = require('../cost');
const P = require('../ai/produce');
const { loadLibrary } = require('./library');
const { NARRATIVE_SCHEMA, STORYBOARD_SCHEMA, SCHEMAS, validate } = require('./schemas');
const { reviewLocal, combineReview, canonical } = require('./review');
const { VERSIONS, SYSTEM, IMPLEMENTATION_HASH, makeRequest, promptStamp } = require('./prompts');

const VERSION = 'narration-review-storyboard-v1';
const names = { narration: 'narracion.json', evaluation: 'evaluacion.json', direction: 'direccion.json', storyboard: 'guion.json', trace: 'editorial.json', state: 'guion.estado.json' };
const filesAt = dir => Object.fromEntries(Object.entries(names).map(([k, v]) => [k, path.join(dir, v)]));
const optional = file => fs.existsSync(file) ? readJson(file) : null;

function contextFor(options, dependencies = {}) {
  const library = loadLibrary({ root: dependencies.libraryRoot, referenceIds: options.referenceIds });
  const provider = dependencies.provider ?? getProvider('llm', 'openai-text');
  const seconds = options.seconds ?? 75, language = options.language ?? 'es-ES', genre = options.genre ?? 'explainer';
  if (!Number.isFinite(seconds) || seconds < 45 || seconds > 110 || !/^[a-z]{2}(?:-[A-Z]{2})?$/.test(language) || !['explainer', 'fiction'].includes(genre)) throw new StudioError('SCRIPT_USAGE', 'Use 45-110 seconds, a language such as es-ES, and genre explainer or fiction.');
  const beatRange = { min: Math.max(10, Math.round(seconds / 3.3)), max: Math.min(40, Math.round(seconds / 2.3)) };
  const model = provider.model(options.model);
  const input = { idea: options.idea, seconds, language, genre, model, referenceIds: library.selected.map(r => r.id), referenceHash: library.fingerprint, promptVersions: VERSIONS, promptHash: IMPLEMENTATION_HASH };
  return { ...input, library, provider, beatRange, fingerprint: hashValue(input) };
}
function estimateWorkflow(context) {
  const req = { system: SYSTEM, prompt: 'x'.repeat(7900), maxOutputTokens: 9000, schema: STORYBOARD_SCHEMA, model: context.model };
  const per = context.provider.estimate(req).eur;
  return { stages: ['narration', 'evaluation', 'storyboard'], maximumTextCalls: 3, estimateEur: per == null ? null : per * 3, promptVersions: VERSIONS, references: context.library.selected.map(r => ({ id: r.id, quality: r.quality, hash: r.hash })), knowledgeHash: context.library.version };
}
function traceFor(context, previous, now) {
  return {
    ...previous,
    schemaVersion: 1, workflowVersion: VERSION, createdAt: previous?.createdAt ?? now().toISOString(), updatedAt: now().toISOString(),
    input: { idea: context.idea, seconds: context.seconds, language: context.language, genre: context.genre, model: context.model, referenceIds: context.referenceIds },
    inputHash: context.fingerprint, referenceHash: context.library.fingerprint,
    references: context.library.selected.map(r => ({ id: r.id, version: r.version, quality: r.quality, kind: r.kind, hash: r.hash, review: r.review })),
    knowledgeHash: context.library.version, upstream: context.library.provenance, promptVersions: VERSIONS, promptHash: IMPLEMENTATION_HASH,
    stages: previous?.stages?.map(s => ({ ...s })) ?? [], status: 'draft', approval: undefined, errorCode: undefined, errorMessage: undefined,
  };
}
function assertStoryboard(result, document, context) {
  validate(STORYBOARD_SCHEMA, result);
  const raw = result.storyboard, plan = P.normalizePlan(raw);
  if (canonical(raw.beats.map(b => b.narration).join(' ')) !== canonical(document.narration) || canonical(plan.beats.map(b => b.narration).join(' ')) !== canonical(document.narration)) throw new StudioError('SCRIPT_NARRATION_CHANGED', 'The storyboard rewrote or omitted evaluated narration. Nothing was produced.');
  if (canonical(plan.beats[0].narration) !== canonical(document.hook)) throw new StudioError('SCRIPT_NARRATION_CHANGED', 'The storyboard changed the evaluated opening hook.');
  // The title is presentation metadata: the evaluated one always wins; a longer subtitle from the model is not a rewrite of the narration.
  plan.title = document.title;
  // `look` is the detailed art direction derived from `medium`; it need not repeat it verbatim, but must stay recognisably the same style.
  const stems = s => new Set(canonical(s).toLowerCase().split(/[^\p{L}\d]+/u).filter(w => w.length >= 5).map(w => w.slice(0, 6)));
  const medium = stems(result.direction.medium), shared = [...stems(raw.style.look)].filter(w => medium.has(w)).length;
  if (shared < Math.min(2, medium.size)) throw new StudioError('SCRIPT_INVALID', 'The storyboard style (style.look) does not follow the art direction medium.');
  const problems = P.checkPlan(plan, { seconds: context.seconds, beatRange: { min: 10, max: 40 }, limits: P.LIMITS.storyboard, written: true });
  if (problems.length) throw new StudioError('SCRIPT_INVALID', `Storyboard rejected: ${problems.join('; ')}`);
  return plan;
}

/** Replays the saved (already paid) storyboard answer through the validations; returns why it is rejected, or null. No calls. */
function storyboardRejection(dir, trace, document) {
  const stage = [...(trace?.stages ?? [])].reverse().find(s => s.stage === 'storyboard' && s.status === 'succeeded');
  const file = stage && path.join(dir, 'editorial-records', 'stages', `storyboard-${stage.outputHash}.json`);
  if (!document || !file || !fs.existsSync(file)) return trace?.errorMessage ? { code: trace.errorCode, message: trace.errorMessage } : null;
  try { assertStoryboard(readJson(file).data, document, { seconds: trace.input.seconds }); return null; } catch (e) { return { code: e.code ?? 'SCRIPT_INVALID', message: e.message }; }
}

/** Text only. Every stage is saved separately before the next one is allowed. */
async function runWorkflow({ id, dir, options, mode = 'draft', dependencies = {} }) {
  const now = dependencies.now ?? (() => new Date()), files = filesAt(dir);
  const oldTrace = optional(files.trace), context = contextFor(options, dependencies), estimate = estimateWorkflow(context);
  const budget = options.budget ?? 1;
  if (!Number.isFinite(budget) || budget <= 0 || options.offline && options.allowSpend) throw new StudioError('SCRIPT_USAGE', 'Use a positive finite budget; --offline cannot authorize spending.');
  if (options.dryRun || mode !== 'evaluate' && !options.allowSpend && !options.offline) return { dryRun: true, id, ...estimate };
  const store = dependencies.store ?? options.store ?? getStore();
  const project = { id, title: options.idea.slice(0, 100), schemaVersion: 1, budget: { maxEur: budget } };
  if (options.allowSpend) {
    const sync = await store.sync?.({ projectId: id });
    if (sync && !sync.ok) throw new StudioError('BUDGET_REMOTE_UNAVAILABLE', 'The cost ledger could not be synchronized. No text call was made.');
    cost.checkBudget({ store, project, step: 'script.editorial', estimateEur: estimate.estimateEur, allowSpend: true });
  }
  ensureDir(dir);
  const trace = traceFor(context, oldTrace, now);
  writeJson(path.join(dir, 'editorial-records', 'references', `${context.library.fingerprint}.json`), { knowledgeHash: context.library.version, references: context.library.selected, skills: context.library.skills, upstream: context.library.provenance });
  const previousState = optional(files.state) ?? {};
  const saveState = status => writeJson(files.state, { idea: options.idea, language: context.language, genre: context.genre, targetSeconds: context.seconds, status, workflowVersion: VERSION, scriptCostEur: cost.spent(store, { projectId: id }), createdAt: previousState.createdAt ?? now().toISOString() });
  let session, last;
  const provider = { ...context.provider, complete: async (...args) => { last = await context.provider.complete(...args); return last; } };
  const sessionOf = () => session ??= createSession({ project, store, allowSpend: Boolean(options.allowSpend), label: 'script', textProvider: provider, log: options.log });
  async function stage(name, document) {
    const req = makeRequest(name, context, document), entry = { stage: name, prompt: promptStamp(req), inputHash: hashValue(document ?? context.fingerprint), referenceHash: context.library.fingerprint, at: now().toISOString(), status: 'running' };
    req.model = context.model; req.cacheOnly = !options.allowSpend || Boolean(options.offline);
    trace.stages.push(entry); writeJson(files.trace, trace);
    const spent = session?.spent ?? 0; last = null;
    try {
      if (req.cacheOnly && !provider.isCached(req)) throw new StudioError('OPENAI_CACHE_MISS', 'This editorial request is not cached; no external call was made.');
      const data = await sessionOf().text(`script.${name}`, req.schemaName, req.prompt, req.schema, req);
      Object.assign(entry, { status: 'succeeded', outputHash: hashValue(data), model: last.model, cached: last.cached, tokens: last.usage, costEur: session.spent - spent, runId: session.runId });
      writeJson(path.join(dir, 'editorial-records', 'stages', `${name}-${entry.outputHash}.json`), { prompt: entry.prompt, data });
      validate(SCHEMAS[name], data); writeJson(files.trace, trace); return data;
    } catch (e) {
      Object.assign(entry, { status: 'failed', errorCode: e.code ?? 'EDITORIAL_STAGE_FAILED', costEur: (session?.spent ?? 0) - spent, runId: session?.runId });
      trace.status = 'failed'; writeJson(files.trace, trace); throw e;
    }
  }
  let document = optional(files.narration), evaluation = optional(files.evaluation), evaluationChanged = false;
  try {
    if (mode === 'draft' && (!document || options.force)) {
      document = await stage('narration'); validate(NARRATIVE_SCHEMA, document);
      if (document.language !== context.language || document.genre !== context.genre) throw new StudioError('EDITORIAL_INVALID_RESPONSE', 'The narration changed the requested language or genre.');
      if (options.force) {
        const history = path.join(dir, 'editorial-history', now().toISOString().replace(/[:.]/g, '-') + '-' + hashValue(optional(files.narration)).slice(0, 8));
        for (const file of Object.values(files)) if (fs.existsSync(file)) {
          ensureDir(history);
          if (file === files.trace) writeJson(path.join(history, path.basename(file)), oldTrace);
          else fs.copyFileSync(file, path.join(history, path.basename(file)));
        }
      }
      writeJson(files.narration, document); evaluation = null; saveState('draft');
    }
    if (!document) throw new StudioError('SCRIPT_NARRATION_MISSING', 'No narracion.json exists. Start with script draft.');
    validate(NARRATIVE_SCHEMA, document);
    const local = reviewLocal(document, { library: context.library, seconds: context.seconds });
    let matchingEvaluation = evaluation?.narrationHash === hashValue(document) && evaluation.referenceHash === context.library.fingerprint && evaluation.version === require('./review').VERSION && evaluation.promptHash === IMPLEMENTATION_HASH && oldTrace?.evaluationHash === hashValue(evaluation);
    if (mode !== 'storyboard' && (!matchingEvaluation || mode === 'evaluate' && options.allowSpend)) {
      const semantic = local.passed && (options.allowSpend || options.offline) ? await stage('evaluation', document) : null;
      evaluation = combineReview(document, local, semantic, { referenceHash: context.library.fingerprint, reviewedAt: now().toISOString() });
      evaluation.promptHash = IMPLEMENTATION_HASH;
      evaluationChanged = true;
      writeJson(path.join(dir, 'editorial-records', 'evaluations', `${hashValue(evaluation)}.json`), evaluation);
      writeJson(files.evaluation, evaluation); saveState(evaluation.passed ? 'evaluated' : 'needs_revision');
      trace.evaluationHash = hashValue(evaluation); matchingEvaluation = true;
    }
    if (!matchingEvaluation || !evaluation.passed || !local.passed) {
      trace.status = 'needs_revision'; trace.updatedAt = now().toISOString(); writeJson(files.trace, trace);
      session?.finish();
      return { id, status: 'needs_revision', file: files.narration, evaluation, costEur: session?.spent ?? 0 };
    }
    if (mode !== 'evaluate') {
      const oldPlan = optional(files.storyboard), matchingPlan = oldTrace?.narrationHash === hashValue(document) && oldTrace?.storyboardHash === hashValue(oldPlan) && oldTrace.inputHash === context.fingerprint && !options.force;
      if (!matchingPlan) {
        const result = await stage('storyboard', document), plan = assertStoryboard(result, document, context);
        writeJson(files.direction, result.direction); writeJson(files.storyboard, plan);
      }
      trace.narrationHash = hashValue(document); trace.storyboardHash = hashValue(readJson(files.storyboard)); trace.directionHash = hashValue(readJson(files.direction));
      trace.status = 'ready'; saveState('ready');
    } else trace.status = evaluationChanged ? 'evaluated' : oldTrace?.status ?? 'evaluated';
    trace.evaluationHash = hashValue(evaluation); trace.updatedAt = now().toISOString();
    writeJson(files.trace, trace); session?.finish();
    return { id, status: trace.status, file: files.storyboard, narration: files.narration, plan: optional(files.storyboard), evaluation, costEur: session?.spent ?? 0 };
  } catch (e) {
    trace.status = 'failed'; trace.errorCode = e.code ?? 'EDITORIAL_FAILED'; trace.errorMessage = String(e.message).slice(0, 600); trace.updatedAt = now().toISOString();
    writeJson(files.trace, trace); saveState('needs_revision'); session?.finish('failed', { code: e.code ?? 'EDITORIAL_FAILED' }); throw e;
  } finally { if (session) await store.flush?.({ collections: ['projects', 'runs', 'costs'] }); }
}

function inspectEditorial(dir, raw, { libraryRoot } = {}) {
  const files = filesAt(dir), trace = optional(files.trace), state = optional(files.state);
  if (!trace && !state?.workflowVersion && !fs.existsSync(files.narration)) return null;
  const document = optional(files.narration), evaluation = optional(files.evaluation), direction = optional(files.direction), problems = [];
  if (!trace || !document || !evaluation || !direction || !raw) problems.push('Faltan artefactos editoriales completos.');
  if (trace && trace.status !== 'ready') problems.push('El flujo editorial aún no tiene un storyboard vigente: ejecutar script storyboard tras la evaluación.');
  if (document && trace) {
    validate(NARRATIVE_SCHEMA, document);
    const library = loadLibrary({ root: libraryRoot, referenceIds: trace.input.referenceIds });
    if (library.fingerprint !== trace.referenceHash || hashValue(VERSIONS) !== hashValue(trace.promptVersions) || trace.promptHash !== IMPLEMENTATION_HASH || evaluation?.promptHash !== IMPLEMENTATION_HASH) problems.push('Han cambiado las referencias, skills o versiones de prompts: evaluar de nuevo.');
    if (!reviewLocal(document, { library, seconds: trace.input.seconds }).passed) problems.push('La narración no supera la revisión local.');
    if (!evaluation?.passed || evaluation.narrationHash !== hashValue(document) || evaluation.referenceHash !== library.fingerprint) problems.push('La evaluación semántica falta o corresponde a otra narración.');
    if (evaluation && hashValue(evaluation) !== trace.evaluationHash) problems.push('La evaluación fue modificada después de registrarse.');
    if (direction && hashValue(direction) !== trace.directionHash) problems.push('La dirección artística fue modificada después de registrarse.');
    if (raw && canonical(raw.beats.map(b => b.narration).join(' ')) !== canonical(document.narration)) problems.push('El storyboard no conserva literalmente la narración evaluada.');
  }
  const bundleHash = hashValue({ raw, document, evaluation, direction, inputHash: trace?.inputHash });
  return { document, evaluation, direction, trace, problems, bundleHash };
}
module.exports = { runWorkflow, contextFor, estimateWorkflow, inspectEditorial, assertStoryboard, storyboardRejection, filesAt, VERSION };
