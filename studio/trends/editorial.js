'use strict';
const fs = require('fs');
const path = require('path');
const { StudioError } = require('../core/errors');
const { hashValue } = require('../core/fsx');
const { loadConfig } = require('../config');
const { getProvider } = require('../providers');
const { getStore, localStore } = require('../store');
const { createSession } = require('../ai/creative');
const cost = require('../cost');
const { acquireLock } = require('./index');
const { TOPICS, integer, expired } = require('./model');
const { classificationSchema, mergeSchema, ideasSchema, validate, wire } = require('./editorial-schema');
const { VERSION, DISCLOSURE, SYSTEM, classifyPrompt, mergePrompt, ideasPrompt } = require('./editorial-prompts');

const PROMPT_LIMIT = 7500, OUTPUT_TOKENS = 6000, MERGE_SIZE = 12, TARGET_GROUPS = 8, MAX_PAID_RECOVERIES = 2, MAX_RECOVERY_ROUNDS = 12;
const normalized = text => String(text ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/#\S+/gu, ' ').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/gu, ' ').trim();
const fail = (code, message) => { throw new StudioError(code, message); };
function editorialOptions(input = {}, config = {}) {
  const opt = { batchSize: input.batchSize ?? config.batchSize ?? 24, maxCandidates: input.maxCandidates ?? config.maxCandidates ?? 2000, maxCalls: input.maxCalls ?? config.maxCalls ?? 250, descriptionChars: input.descriptionChars ?? config.descriptionChars ?? 800 };
  for (const [k, low, high] of [['batchSize', 1, 40], ['maxCandidates', 1, 10000], ['maxCalls', 1, 500], ['descriptionChars', 0, 2000]]) opt[k] = integer(opt[k], k, low, high);
  opt.budget = Number(input.budget ?? config.budget ?? 1);
  if (typeof input.budget === 'boolean' || !Number.isFinite(opt.budget) || opt.budget <= 0) fail('TRENDS_INVALID_OPTIONS', 'Editorial budget must be a positive EUR amount.');
  opt.model = input.model ?? config.model;
  if (opt.model !== undefined && (typeof opt.model !== 'string' || !/^[A-Za-z0-9_.:-]{1,64}$/.test(opt.model))) fail('TRENDS_INVALID_OPTIONS', 'Invalid text model.');
  if (input.offline && input.allowSpend) fail('TRENDS_INVALID_OPTIONS', '--offline cannot authorize paid requests.');
  return opt;
}
function pack(items, maxItems, promptOf) {
  const batches = []; let batch = [];
  for (const item of items) {
    if (batch.length && (batch.length >= maxItems || promptOf([...batch, item]).length > PROMPT_LIMIT)) { batches.push(batch); batch = []; }
    batch.push(item);
    if (promptOf(batch).length > PROMPT_LIMIT) fail('TRENDS_EDITORIAL_INPUT', 'A text input is too large for the LLM prompt limit.');
  }
  if (batch.length) batches.push(batch);
  return batches;
}
function duplicatesTracker() {
  const parent = new Map();
  function root(v) { if (!parent.has(v)) parent.set(v, v); if (parent.get(v) !== v) parent.set(v, root(parent.get(v))); return parent.get(v); }
  return {
    add(a, b) { const x = root(a), y = root(b); if (x !== y) parent.set(y, x); },
    groups() { const groups = new Map(); for (const ref of parent.keys()) { const r = root(ref); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(ref); } return [...groups.values()].filter(g => g.length > 1).map(g => g.sort()); },
  };
}
/**
 * Splits a classification response into the decisions that can be trusted and the candidates that must be asked again.
 * A decision is trusted only when its ref is exactly one of the expected refs and appears once; omitted, repeated and unknown
 * refs (and decisions pointing at refs that are not expected or are themselves affected) are never repaired by guessing.
 */
function reconcile(decisions, expectedRefs) {
  const expected = new Set(expectedRefs), counts = new Map();
  for (const d of decisions) counts.set(d.ref, (counts.get(d.ref) ?? 0) + 1);
  const report = { missing: expectedRefs.filter(r => !counts.has(r)), duplicated: expectedRefs.filter(r => counts.get(r) > 1), unknown: [...counts.keys()].filter(r => !expected.has(r)) };
  const kept = decisions.filter(d => expected.has(d.ref) && counts.get(d.ref) === 1), affected = new Set([...report.missing, ...report.duplicated]);
  for (const d of kept) if (d.duplicateOf != null && !expected.has(d.duplicateOf)) affected.add(d.ref);
  for (let changed = true; changed;) {
    changed = false;
    for (const d of kept) if (!affected.has(d.ref) && d.duplicateOf != null && affected.has(d.duplicateOf)) { affected.add(d.ref); changed = true; }
  }
  return { valid: new Map(kept.filter(d => !affected.has(d.ref)).map(d => [d.ref, d])), affected: expectedRefs.filter(r => affected.has(r)), report };
}
function checkPartition(groups, ids) {
  const actual = groups.flatMap(g => g.groupIds);
  if (actual.length !== ids.length || new Set(actual).size !== actual.length || actual.some(id => !ids.includes(id))) fail('TRENDS_EDITORIAL_REFERENCES', 'Editorial groups must partition exactly the supplied references.');
}
function checkDecisions(data, rows) {
  const refs = rows.map(r => r.ref), decisions = data.decisions;
  if (new Set(decisions.map(d => d.ref)).size !== refs.length || decisions.some(d => !refs.includes(d.ref))) fail('TRENDS_EDITORIAL_REFERENCES', 'Every candidate must have exactly one editorial decision.');
  const byRef = new Map(decisions.map(d => [d.ref, d]));
  for (const d of decisions) {
    if (d.decision === 'relevant' && !d.niches.length) fail('TRENDS_EDITORIAL_RESPONSE', 'Relevant candidates must name a niche.');
    if (d.duplicateOf != null) {
      if (d.duplicateOf === d.ref || d.decision !== 'relevant' || byRef.get(d.duplicateOf)?.decision !== 'relevant') fail('TRENDS_EDITORIAL_REFERENCES', 'A duplicate must reference another relevant candidate in the batch.');
      const visited = new Set([d.ref]); let next = d.duplicateOf;
      while (next != null) { if (visited.has(next)) fail('TRENDS_EDITORIAL_REFERENCES', 'Circular semantic duplicate references.'); visited.add(next); next = byRef.get(next)?.duplicateOf; }
    }
  }
}
function checkOriginality(ideas, sources) {
  const titles = new Set(), premises = new Set(), sourceTitles = new Set(sources.map(s => normalized(s.title)));
  const sourcePhrases = new Set();
  for (const s of sources) {
    const words = normalized(`${s.title} ${s.description ?? ''}`).split(' ');
    for (let i = 0; i + 10 <= words.length; i++) sourcePhrases.add(words.slice(i, i + 10).join(' '));
  }
  for (const idea of ideas) {
    const title = normalized(idea.title), premise = normalized(idea.premise);
    if (sourceTitles.has(title) || titles.has(title) || premises.has(premise)) fail('TRENDS_EDITORIAL_ORIGINALITY', 'An idea repeats a source title or another proposal; editorial review is required.');
    titles.add(title); premises.add(premise);
    for (const field of ['title', 'premise', 'editorialInterest', 'originalAngle', 'cartoon2dTreatment']) {
      const words = normalized(idea[field]).split(' ');
      for (let i = 0; i + 10 <= words.length; i++) if (sourcePhrases.has(words.slice(i, i + 10).join(' '))) fail('TRENDS_EDITORIAL_ORIGINALITY', 'A proposal copies a long phrase from source metadata. No automatic paid repair was attempted.');
    }
  }
}

async function analyzeTrends(input = {}, dependencies = {}) {
  const store = dependencies.store ?? getStore(), local = localStore(store.dir), cfg = dependencies.config ?? loadConfig().trends?.editorial ?? {};
  const opt = editorialOptions(input, cfg), now = dependencies.now ?? (() => new Date());
  const provider = dependencies.provider ?? getProvider('llm', 'openai-text');
  const model = provider.model(opt.model);
  const release = acquireLock(store.dir);
  let session;
  let reportResult;
  try {
    store.pruneTrends({ now: now() });
    // Analyze the cached pool directly. No top-N-by-views cut and no YouTube request.
    const byId = new Map();
    for (const v of store.all('trend_videos')) if (v.provider === 'youtube' && !expired(v, now())) {
      if (typeof v.title !== 'string' || !/^youtube_[\w-]{11}$/.test(v.id) || v.id !== `youtube_${v.videoId}`) fail('TRENDS_EDITORIAL_INPUT', 'Invalid candidate metadata.');
      const previous = byId.get(v.id);
      if (!previous || Date.parse(v.queriedAt) > Date.parse(previous.queriedAt)) byId.set(v.id, v);
    }
    const sources = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
    if (!sources.length) fail('TRENDS_NO_CANDIDATES', 'No unexpired research candidates are available. Run trends research first.');
    if (sources.length > opt.maxCandidates) fail('TRENDS_EDITORIAL_LIMIT', 'Candidate count exceeds --max-candidates; no candidates were silently omitted.');
    let deadline = Math.min(...sources.map(v => Date.parse(v.expiresAt)));
    const rows = [], aliases = new Map(), exact = new Map();
    for (const v of sources) {
      const description = typeof v.description === 'string' ? v.description : null;
      const exactText = text => String(text).normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
      const key = hashValue({ title: exactText(v.title), description: description == null ? null : exactText(description) });
      if (exact.has(key)) { aliases.get(exact.get(key)).push(v.id); continue; }
      exact.set(key, v.id); aliases.set(v.id, []);
      rows.push({ ref: v.id, title: v.title, description: description?.slice(0, opt.descriptionChars) ?? null, descriptionTruncated: description != null && description.length > opt.descriptionChars });
    }
    const batches = pack(rows, opt.batchSize, classifyPrompt);
    const contentHash = hashValue({ version: VERSION, model, batchSize: opt.batchSize, descriptionChars: opt.descriptionChars, sources: sources.map(v => ({ ref: v.id, title: v.title, description: v.description ?? null })) });
    const cachedReport = local.get('trend_editorial', contentHash);
    if (!input.dryRun && cachedReport && !expired(cachedReport, now()) && Date.parse(cachedReport.expiresAt) <= deadline) return { ...cachedReport, cached: true, costEur: 0 };

    const request = (prompt, schema, name) => ({ model, system: SYSTEM, prompt, schema: wire(schema), schemaName: name, maxOutputTokens: OUTPUT_TOKENS, reasoningEffort: 'low', cacheOnly: !input.allowSpend || Boolean(input.offline), cachePolicy: { scope: 'trends-editorial', storeDir: path.resolve(store.dir), expiresAt: new Date(deadline).toISOString() } });
    const classRequests = batches.map(b => request(classifyPrompt(b), classificationSchema(b.length), 'editorial_classify'));
    const cachedBatches = classRequests.filter(r => provider.isCached(r)).length;
    // Conservative call-count bound: every retained candidate could be its own group.
    let groupBound = rows.length, mergeBound = 0;
    // At least six bounded representative summaries fit each merge prompt.
    while (groupBound > TARGET_GROUPS) {
      const full = Math.floor(groupBound / 6), tail = groupBound % 6;
      mergeBound += full + (tail > 1 ? 1 : 0); groupBound = full * 3 + Math.ceil(tail / 2);
    }
    if (groupBound > 1) mergeBound++;
    const worstCalls = batches.length + mergeBound + 1;
    const estimates = classRequests.map(r => provider.isCached(r) ? 0 : provider.estimate(r).eur);
    const extraEstimate = provider.estimate(request('x'.repeat(PROMPT_LIMIT), ideasSchema, 'editorial_ideas')).eur;
    const estimateEur = estimates.some(e => e == null) || extraEstimate == null ? null : estimates.reduce((a, b) => a + b, 0) + (mergeBound + 1) * extraEstimate;
    const plan = {
      dryRun: true, disclosure: DISCLOSURE, version: VERSION, model, candidates: sources.length, uniqueInputs: rows.length, exactMetadataDuplicates: sources.length - rows.length,
      descriptions: { available: sources.filter(s => typeof s.description === 'string').length, missing: sources.filter(s => typeof s.description !== 'string').length, excerptChars: opt.descriptionChars },
      classificationBatches: batches.length, cachedClassificationBatches: cachedBatches, maximumCallsEstimate: worstCalls, maxCalls: opt.maxCalls,
      estimateEur, budgetEur: opt.budget, expiresAt: new Date(deadline).toISOString(), requiresAllowSpend: !input.allowSpend,
    };
    if (input.dryRun || !input.allowSpend && !input.offline) return plan;

    const project = { id: `trends-editorial-${contentHash.slice(0, 20)}`, title: 'Investigación editorial de tendencias', schemaVersion: 1, budget: { maxEur: opt.budget }, meta: { raw: { kind: 'editorial-accounting', promptVersion: VERSION } } };
    if (input.allowSpend) {
      if (estimateEur == null) fail('BUDGET_UNKNOWN_COST', 'The text provider has no configured price.');
      if (estimateEur > opt.budget) fail('TRENDS_EDITORIAL_BUDGET', 'The conservative analysis estimate exceeds --budget. Inspect --dry-run before authorizing a larger budget.');
      const sync = await store.sync?.();
      if (sync && !sync.ok) fail('BUDGET_REMOTE_UNAVAILABLE', 'The accounting ledger could not be synchronized. No LLM call was made.');
      cost.checkBudget({ store, project, step: 'trends.editorial', estimateEur, allowSpend: true });
    }
    let calls = 0;
    const accountedProvider = { ...provider, complete: async (...args) => {
      const out = await provider.complete(...args);
      if (out.expiresAt) deadline = Math.min(deadline, Date.parse(out.expiresAt));
      return out;
    } };
    session = createSession({ project, store, allowSpend: Boolean(input.allowSpend), label: 'editorial', textProvider: accountedProvider, log: dependencies.log });
    const say = dependencies.progress ?? (() => {}), eur = n => `€${n.toFixed(4)}`;
    async function run(stage, prompt, schema, name) {
      if (++calls > opt.maxCalls) fail('TRENDS_EDITORIAL_CALL_LIMIT', 'Editorial LLM call limit reached. Completed batches remain cached.');
      if (deadline <= now().getTime()) fail('TRENDS_EDITORIAL_EXPIRED', 'A source or cached analysis expired while the analysis was running.');
      const req = request(prompt, schema, name);
      if (input.offline && !provider.isCached(req)) fail('OPENAI_CACHE_MISS', 'Offline analysis requires every LLM request to be cached.');
      const before = session.spent;
      // The provider writes every answer to the cache as soon as it arrives, before it is validated.
      const data = await session.text(`trends.editorial.${stage}`, name, prompt, req.schema, req);
      say(`  ${stage}: ${session.spent > before ? `+${eur(session.spent - before)}` : 'caché'} · coste acumulado ${eur(session.spent)} de ${eur(opt.budget)}`);
      if (deadline <= now().getTime()) fail('TRENDS_EDITORIAL_EXPIRED', 'The analysis expired before it could be used.');
      return validate(schema, data);
    }
    /** One trustworthy decision per candidate: only the affected candidates are asked again, with opaque refs and smaller requests. */
    async function classifyBatch(index, batch, data) {
      const refs = batch.map(r => r.ref);
      let { valid, affected, report } = reconcile(data.decisions, refs);
      if (affected.length) say(`  lote ${index + 1}: ${report.missing.length} omitidos, ${report.duplicated.length} duplicados, ${report.unknown.length} desconocidos; se repiten solo ${affected.length} de ${refs.length} candidatos (el resto queda válido).`);
      let paid = 0;
      for (let round = 1; affected.length; round++) {
        if (round > MAX_RECOVERY_ROUNDS) fail('TRENDS_EDITORIAL_REFERENCES', `Recovery for batch ${index + 1} exhausted; ${affected.length} candidates still have no valid decision. No decisions were invented.`);
        const pending = batch.filter(r => affected.includes(r.ref)), size = round === 1 ? pending.length : Math.ceil(pending.length / 2);
        for (let k = 0; k < pending.length; k += size) {
          const chunk = pending.slice(k, k + size), alias = chunk.map((r, n) => ({ ...r, ref: `c${n + 1}` })), back = new Map(alias.map((r, n) => [r.ref, chunk[n].ref]));
          const prompt = classifyPrompt(alias, round), schema = classificationSchema(alias.length);
          // Replaying an already cached (invalid) answer is free and does not count; fresh paid recoveries are capped per run.
          if (!provider.isCached(request(prompt, schema, 'editorial_classify')) && ++paid > MAX_PAID_RECOVERIES) fail('TRENDS_EDITORIAL_REFERENCES', `Batch ${index + 1}: ${affected.length} candidates still have no valid decision after ${MAX_PAID_RECOVERIES} paid recovery attempts. Valid decisions remain cached; run the command again to continue. No decisions were invented.`);
          const answer = await run(`classify.${index}.recover${round}.${k / size}`, prompt, schema, 'editorial_classify');
          for (const d of reconcile(answer.decisions, alias.map(r => r.ref)).valid.values()) valid.set(back.get(d.ref), { ...d, ref: back.get(d.ref), duplicateOf: d.duplicateOf == null ? null : back.get(d.duplicateOf) });
        }
        affected = refs.filter(ref => !valid.has(ref));
        if (!affected.length) break;
        // A decision that points at a candidate that is still unresolved has to be asked again together with it.
        const resolved = refs.filter(ref => valid.has(ref) && valid.get(ref).duplicateOf != null && affected.includes(valid.get(ref).duplicateOf));
        for (const ref of resolved) { valid.delete(ref); affected.push(ref); }
        affected = refs.filter(ref => affected.includes(ref));
      }
      return { decisions: refs.map(ref => valid.get(ref)) };
    }
    let processed = 0;

    const decisions = [], tracker = duplicatesTracker(), sourceById = new Map(sources.map(s => [s.id, s]));
    let groups = [], serial = 0;
    for (let i = 0; i < batches.length; i++) {
      const batch = batches[i], first = await run(`classify.${i}`, classifyPrompt(batch), classificationSchema(batch.length), 'editorial_classify');
      const data = await classifyBatch(i, batch, first);
      checkDecisions(data, batch);
      processed += batch.reduce((n, r) => n + 1 + aliases.get(r.ref).length, 0);
      say(`[lote ${i + 1}/${batches.length}] ${batch.length} candidatos · procesados ${processed}/${sources.length} · coste acumulado ${eur(session.spent)}`);
      const concepts = new Map();
      for (const d of data.decisions) {
        decisions.push(d);
        if (d.duplicateOf) tracker.add(d.ref, d.duplicateOf);
        for (const alias of aliases.get(d.ref)) {
          decisions.push({ ...d, ref: alias, duplicateOf: d.decision === 'relevant' ? d.ref : null });
          if (d.decision === 'relevant') tracker.add(d.ref, alias);
        }
        if (d.decision !== 'relevant' || !d.cartoon2dSuitable) continue;
        const key = normalized(d.concept);
        if (!concepts.has(key)) concepts.set(key, { id: `g${serial++}`, label: d.concept, summary: d.narrativeOpportunity, members: [], niches: [] });
        const group = concepts.get(key);
        group.members.push(d.ref, ...aliases.get(d.ref)); group.niches = [...new Set([...group.niches, ...d.niches])];
      }
      groups.push(...concepts.values());
    }
    if (!groups.length) fail('TRENDS_NO_EDITORIAL_MATCHES', 'No candidates have sufficient relevance and cartoon 2D suitability. No unsupported ideas were invented.');
    const decisionById = new Map(decisions.map(d => [d.ref, d]));
    function compact(group, limit = 2) {
      const selected = [], covered = new Set(), seenTitles = new Set();
      const add = ref => { const title = normalized(sourceById.get(ref).title); if (!seenTitles.has(title)) { selected.push(ref); seenTitles.add(title); for (const n of decisionById.get(ref).niches) covered.add(n); } };
      for (const ref of group.members) if (selected.length < limit && decisionById.get(ref).niches.some(n => !covered.has(n))) add(ref);
      for (const ref of group.members) if (selected.length < limit) add(ref);
      return { groupId: group.id, label: group.label, summary: group.summary, niches: group.niches, representatives: selected.map(ref => ({ ref, title: sourceById.get(ref).title.slice(0, 160) })) };
    }
    let round = 0;
    while (groups.length > TARGET_GROUPS) {
      const before = groups.length, chunks = pack(groups, MERGE_SIZE, g => mergePrompt(g.map(item => compact(item)))), reduced = [];
      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        if (chunk.length === 1) { reduced.push(chunk[0]); continue; }
        const max = Math.ceil(chunk.length / 2), schema = mergeSchema(max);
        const data = await run(`merge.${round}.${i}`, mergePrompt(chunk.map(g => compact(g))), schema, 'editorial_merge');
        checkPartition(data.groups, chunk.map(g => g.id));
        const shownRefs = new Set(chunk.flatMap(g => compact(g).representatives.map(r => r.ref)));
        for (const pair of data.duplicatePairs) {
          if (pair.left === pair.right || !shownRefs.has(pair.left) || !shownRefs.has(pair.right)) fail('TRENDS_EDITORIAL_REFERENCES', 'A semantic duplicate references an unseen source.');
          tracker.add(pair.left, pair.right);
        }
        for (const g of data.groups) {
          const children = chunk.filter(c => g.groupIds.includes(c.id));
          reduced.push({ id: `g${serial++}`, label: g.label, summary: g.summary, members: children.flatMap(c => c.members), niches: [...new Set(children.flatMap(c => c.niches))] });
        }
      }
      groups = reduced; round++;
      if (groups.length >= before) fail('TRENDS_EDITORIAL_RESPONSE', 'The editorial grouping did not reduce its input.');
    }
    // One final global pass also compares representatives when only a few groups remain.
    if (groups.length > 1) {
      const schema = mergeSchema(Math.ceil(groups.length / 2));
      const data = await run('merge.final', mergePrompt(groups.map(g => compact(g))), schema, 'editorial_merge');
      checkPartition(data.groups, groups.map(g => g.id));
      const shown = new Set(groups.flatMap(g => compact(g).representatives.map(r => r.ref)));
      for (const p of data.duplicatePairs) { if (p.left === p.right || !shown.has(p.left) || !shown.has(p.right)) fail('TRENDS_EDITORIAL_REFERENCES', 'Invalid final semantic duplicate references.'); tracker.add(p.left, p.right); }
      groups = data.groups.map(g => {
        const children = groups.filter(c => g.groupIds.includes(c.id));
        return { id: `g${serial++}`, label: g.label, summary: g.summary, members: children.flatMap(c => c.members), niches: [...new Set(children.flatMap(c => c.niches))] };
      });
    }
    const finalGroups = groups.map(g => compact(g, 6)), finalRefs = new Set(finalGroups.flatMap(g => g.representatives.map(s => s.ref)));
    if (ideasPrompt(finalGroups).length > PROMPT_LIMIT) fail('TRENDS_EDITORIAL_INPUT', 'The consolidated idea prompt exceeds its size limit.');
    const final = await run('ideas', ideasPrompt(finalGroups), ideasSchema, 'editorial_ideas');
    for (const idea of final.ideas) for (const ref of idea.sourceRefs) {
      const d = decisionById.get(ref);
      if (!finalRefs.has(ref) || d?.decision !== 'relevant' || !d.cartoon2dSuitable || !d.niches.includes(idea.niche)) fail('TRENDS_EDITORIAL_REFERENCES', 'An idea references an irrelevant, unsuitable, unseen or mismatched source.');
    }
    checkOriginality(final.ideas, sources);
    const result = reportResult = {
      id: contentHash, kind: 'editorial', version: VERSION, disclosure: DISCLOSURE, language: 'es', model, analyzedAt: now().toISOString(), expiresAt: new Date(deadline).toISOString(),
      cached: false, costEur: session.spent, runId: session.runId, calls, coverage: plan.descriptions,
      decisions, groups: groups.map(g => ({ label: g.label, summary: g.summary, niches: g.niches, sourceRefs: g.members })),
      possibleDuplicateGroups: tracker.groups(), ideas: final.ideas,
      sources: sources.map(v => ({ ref: v.id, title: v.title, url: `https://www.youtube.com/watch?v=${v.videoId}`, channel: v.channelTitle, publishedAt: v.publishedAt, queriedAt: v.queriedAt, expiresAt: v.expiresAt })),
    };
    local.put('trend_editorial', contentHash, result);
    session.finish();
    return result;
  } catch (e) {
    session?.finish('failed', { code: e.code ?? 'TRENDS_EDITORIAL_FAILED' });
    throw e;
  } finally {
    try {
      if (session) {
        const delivery = await store.flush?.({ collections: ['projects', 'runs', 'costs'] });
        if (reportResult) reportResult.accounting = delivery;
      }
    } finally { release(); }
  }
}
module.exports = { analyzeTrends, editorialOptions, pack, normalized, reconcile, checkDecisions, checkPartition, checkOriginality, PROMPT_LIMIT };
