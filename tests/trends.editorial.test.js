'use strict';
// Real adapter/session/cache, simulated HTTP. Never talks to OpenAI or YouTube.
process.env.STUDIO_STORE_DRIVER = 'local';
process.env.OPENAI_API_KEY = 'fake-editorial-key';
process.env.OPENAI_TEXT_MODEL = 'editorial-test-model';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { openaiText } = require('../studio/providers/openai');
const { loadConfig } = require('../studio/config');
const { localStore } = require('../studio/store');
const { normalizeVideo, DAY_MS } = require('../studio/trends/model');
const { analyzeTrends, editorialOptions, PROMPT_LIMIT } = require('../studio/trends/editorial');
const { runTrendsCommand } = require('../studio/trends/cli');
const { SYSTEM } = require('../studio/trends/editorial-prompts');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'editorial-test-'));
const AT = new Date().toISOString(), now = () => new Date(AT);
const saved = { fetchImpl: openaiText.fetchImpl, cacheNow: openaiText.cacheNow, price: loadConfig().pricing['openai-text'], fetch: globalThis.fetch };
loadConfig().pricing['openai-text'] = { inputPerMTokEur: 0.1, outputPerMTokEur: 0.5 };
openaiText.cacheNow = now;
globalThis.fetch = async () => { throw new Error('External requests forbidden by test'); };
test.after(() => {
  openaiText.fetchImpl = saved.fetchImpl; openaiText.cacheNow = saved.cacheNow;
  loadConfig().pricing['openai-text'] = saved.price; globalThis.fetch = saved.fetch;
  fs.rmSync(TMP, { recursive: true, force: true });
});
function video(n, title = `La gravedad del planeta ${n}`, description) {
  return normalizeVideo({ id: `v${String(n).padStart(10, '0')}`, snippet: { title, ...(description !== undefined ? { description } : {}), channelTitle: 'Canal de prueba', channelId: 'channel', publishedAt: new Date(Date.parse(AT) - DAY_MS).toISOString() }, contentDetails: { duration: 'PT1M' }, statistics: { viewCount: '8123456789012345', likeCount: '999999', commentCount: '777777' } }, AT);
}
function fixture(videos = [video(1), video(2)]) {
  const store = localStore(fs.mkdtempSync(path.join(TMP, 'store-')));
  for (const v of videos) store.put('trend_videos', v.id, v);
  return { store, config: {}, provider: openaiText, now };
}
function mockModel(transform) {
  const calls = [], niches = new Map();
  openaiText.fetchImpl = async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/responses');
    const body = JSON.parse(init.body), input = JSON.parse(body.input); calls.push({ body, input });
    let data;
    if (input.task === 'classify') {
      data = { decisions: input.candidates.map(c => {
        const rejected = /fútbol|sketch|anuncio/i.test(c.title), uncertain = /ambiguo/i.test(c.title);
        const niche = /historia/i.test(c.title) ? 'history' : /naturaleza/i.test(c.title) ? 'nature' : 'science';
        niches.set(c.ref, [niche]);
        return { ref: c.ref, decision: rejected ? 'irrelevant' : uncertain ? 'uncertain' : 'relevant', niches: rejected || uncertain ? [] : [niche], reason: rejected ? 'Entretenimiento ajeno a la divulgación.' : uncertain ? 'Falta contexto suficiente.' : 'Plantea una explicación divulgativa concreta.', concept: `Concepto ${c.ref}`, cartoon2dSuitable: !/inviable/i.test(c.title), narrativeOpportunity: 'Representar el mecanismo con objetos y capas sencillas.', duplicateOf: null };
      }) };
    } else if (input.task === 'merge') {
      const groups = [];
      for (let i = 0; i < input.groups.length; i += 2) groups.push({ label: `Mecanismos naturales ${i}`, summary: 'Preguntas concretas que pueden explicarse con metáforas visuales.', groupIds: input.groups.slice(i, i + 2).map(g => g.groupId) });
      const water = input.groups.flatMap(g => g.representatives).filter(r => /agua|water/i.test(r.title));
      data = { groups, duplicatePairs: water.length > 1 ? [{ left: water[0].ref, right: water[1].ref }] : [] };
    } else {
      const refs = input.groups.flatMap(g => g.representatives).map(r => r.ref);
      data = { language: 'es', ideas: Array.from({ length: 10 }, (_, n) => ({
        title: `El laboratorio imposible: experimento visual ${n + 1}`,
        niche: niches.get(refs[n % refs.length])?.[0] ?? 'science',
        premise: `Un objeto cartoon plantea una pregunta distinta sobre fuerzas en el experimento ${n + 1}.`,
        editorialInterest: 'Convierte una duda cotidiana en una explicación visual comprensible.',
        originalAngle: `Una situación propia con una solución visual independiente número ${n + 1}.`,
        cartoon2dTreatment: 'Capas planas, un objeto protagonista y flechas animadas durante unos cincuenta segundos.',
        sourceRefs: [refs[n % refs.length]], verificationNeeded: ['Contrastar el mecanismo en una fuente científica primaria.'],
      })) };
    }
    const replacement = transform?.({ data, input, body, calls });
    if (replacement instanceof Error) throw replacement;
    if (replacement instanceof Response) return replacement;
    if (replacement !== undefined) data = replacement;
    return new Response(JSON.stringify({ output_text: JSON.stringify(data), usage: { input_tokens: 100, output_tokens: 50 } }));
  };
  return calls;
}

test('default analyze plans all candidates without LLM calls, spend or accounting writes', async () => {
  const deps = fixture([video(1), video(2, '¿Por qué se congela el agua?', ''), video(3, 'Naturaleza', 'Texto disponible')]);
  const calls = mockModel(); const plan = await analyzeTrends({}, deps);
  assert.equal(plan.dryRun, true); assert.equal(plan.candidates, 3); assert.equal(calls.length, 0);
  assert.equal(plan.descriptions.available, 2); assert.equal(plan.descriptions.missing, 1);
  assert.ok(plan.estimateEur > 0); assert.equal(deps.store.list('costs').length, 0); assert.equal(deps.store.all('projects').length, 0);
});

test('editorial pipeline discards irrelevant/uncertain candidates, emits 10 Spanish ideas and exact source references', async () => {
  const videos = [video(1, 'Por qué flota el hielo', 'El agua sólida tiene una estructura peculiar.'), video(2, 'Historia del calendario'), video(3, 'Fútbol: resumen del partido'), video(4, 'Sketch de oficina'), video(5, 'Contenido ambiguo'), video(6, 'Naturaleza de las raíces'), video(7, 'Experimento inviable')];
  const deps = fixture(videos), calls = mockModel();
  const result = await analyzeTrends({ allowSpend: true }, deps);
  assert.equal(result.language, 'es'); assert.equal(result.ideas.length, 10); assert.equal(result.decisions.length, videos.length);
  assert.equal(result.decisions.filter(d => d.decision === 'irrelevant').length, 2);
  assert.equal(result.decisions.filter(d => d.decision === 'uncertain').length, 1);
  for (const idea of result.ideas) for (const ref of idea.sourceRefs) assert.ok(![3, 4, 5, 7].map(n => video(n).id).includes(ref));
  assert.equal(result.sources[0].queriedAt, AT); assert.equal(result.sources[0].url, 'https://www.youtube.com/watch?v=v0000000001');
  assert.match(result.disclosure, /no son métricas/); assert.ok(result.costEur > 0);
  assert.ok(deps.store.list('costs').length >= 2); assert.equal(deps.store.all('runs')[0].status, 'succeeded');
  for (const { body } of calls) {
    assert.ok(body.input.length <= PROMPT_LIMIT); assert.equal(body.instructions, SYSTEM);
    for (const forbidden of ['viewCount', 'likeCount', 'commentCount', '8123456789012345', '999999', '777777', 'channelTitle']) assert.ok(!body.input.includes(forbidden));
    assert.equal(body.store, false); assert.ok(!('tools' in body));
  }
});

test('identical metadata is classified once and all duplicate sources are conserved', async () => {
  const deps = fixture([video(1, 'La ciencia del hielo', 'Una descripción.'), video(2, 'La ciencia del hielo', 'Una descripción.')]);
  const calls = mockModel(), result = await analyzeTrends({ allowSpend: true }, deps);
  assert.equal(calls.find(c => c.input.task === 'classify').input.candidates.length, 1);
  assert.equal(result.decisions.length, 2); assert.deepEqual(result.possibleDuplicateGroups, [[video(1).id, video(2).id]]);
  assert.equal(result.sources.length, 2);
});

test('a global consolidation detects semantic duplicates across classification batches', async () => {
  const deps = fixture([video(1, '¿Por qué el agua se expande al congelarse?'), video(2, 'Why does water expand when freezing?')]);
  const calls = mockModel(), result = await analyzeTrends({ allowSpend: true, batchSize: 1 }, deps);
  assert.equal(calls.filter(c => c.input.task === 'classify').length, 2);
  assert.ok(result.possibleDuplicateGroups.some(g => g.includes(video(1).id) && g.includes(video(2).id)));
});

test('report cache ignores performance counters and never extends source expiry', async () => {
  const deps = fixture(), calls = mockModel();
  const first = await analyzeTrends({ allowSpend: true }, deps), used = calls.length;
  const v = deps.store.get('trend_videos', video(1).id); v.viewCount = '10000'; v.likeCount = null; deps.store.put('trend_videos', v.id, v);
  const next = await analyzeTrends({}, deps);
  assert.equal(next.cached, true); assert.equal(next.costEur, 0); assert.equal(calls.length, used); assert.equal(next.expiresAt, first.expiresAt);
});

test('intermediate provider caches resume a missing report without spending and are scoped away from production caches', async () => {
  const deps = fixture(), calls = mockModel(); const first = await analyzeTrends({ allowSpend: true }, deps), used = calls.length;
  fs.unlinkSync(path.join(deps.store.dir, 'trend_editorial', `${first.id}.json`));
  const next = await analyzeTrends({ offline: true }, deps);
  assert.equal(next.ideas.length, 10); assert.equal(next.costEur, 0); assert.equal(calls.length, used);
  assert.ok(fs.readdirSync(path.join(deps.store.dir, 'trend_editorial_cache')).length >= 2);
});

test('cache-only requests cannot accidentally send a paid request after a cache miss', async () => {
  const deps = fixture(), calls = mockModel();
  await assert.rejects(() => analyzeTrends({ offline: true }, deps), e => e.code === 'OPENAI_CACHE_MISS');
  assert.equal(calls.length, 0); assert.equal(deps.store.list('costs').length, 0);
  await assert.rejects(() => openaiText.complete({ model: 'editorial-test-model', prompt: 'A never cached request', schema: { type: 'object', properties: {}, required: [], additionalProperties: false }, cacheOnly: true }), e => e.code === 'OPENAI_CACHE_MISS');
  assert.equal(calls.length, 0);
});

test('changed text invalidates analysis; descriptions are excerpts and never invented', async () => {
  const deps = fixture([video(1, 'La luz', 'A'.repeat(1500))]), calls = mockModel();
  const first = await analyzeTrends({ allowSpend: true }, deps);
  const c = calls[0].input.candidates[0]; assert.equal(c.description.length, 800); assert.equal(c.descriptionTruncated, true);
  const v = deps.store.get('trend_videos', video(1).id); v.title = 'La luz y las ondas'; deps.store.put('trend_videos', v.id, v);
  const plan = await analyzeTrends({}, deps); assert.equal(plan.dryRun, true); assert.equal(first.cached, false);
});

test('expired candidates, editorial reports and provider caches are physically removed together', async () => {
  const deps = fixture(), calls = mockModel(); await analyzeTrends({ allowSpend: true }, deps); const used = calls.length;
  const after = new Date(Date.parse(AT) + 29 * DAY_MS);
  await assert.rejects(() => analyzeTrends({}, { ...deps, now: () => after }), e => e.code === 'TRENDS_NO_CANDIDATES');
  assert.equal(deps.store.all('trend_videos').length, 0); assert.equal(deps.store.all('trend_editorial').length, 0);
  assert.deepEqual(fs.readdirSync(path.join(deps.store.dir, 'trend_editorial_cache')), []); assert.equal(calls.length, used);
});

test('interrupted editorial cache/report writes follow source expiry even when the fragment is fresh', () => {
  const deps = fixture(), oldExpiry = new Date(Date.parse(AT) - 1000).toISOString();
  const root = path.join(deps.store.dir, 'trend_editorial_cache');
  const partial = path.join(root, `${'a'.repeat(64)}.partial`); fs.mkdirSync(partial, { recursive: true });
  fs.writeFileSync(path.join(partial, 'expiry.json'), JSON.stringify({ expiresAt: oldExpiry }));
  fs.writeFileSync(path.join(partial, 'response.json'), '{"data":{"source');
  const reports = path.join(deps.store.dir, 'trend_editorial'); fs.mkdirSync(reports);
  fs.writeFileSync(path.join(reports, 'fragment.json.123.tmp'), `{"expiresAt":"${oldExpiry}","sources":[`);
  deps.store.pruneTrends({ now: now() });
  assert.equal(fs.readdirSync(root).length, 0); assert.equal(fs.readdirSync(reports).length, 0);
});

test('missing Supabase budget synchronization or executor authorization blocks every paid request', async () => {
  const deps = fixture(), calls = mockModel();
  deps.store.sync = async () => ({ ok: false });
  await assert.rejects(() => analyzeTrends({ allowSpend: true }, deps), e => e.code === 'BUDGET_REMOTE_UNAVAILABLE');
  deps.store.sync = async () => ({ ok: true }); deps.store.paidGuard = () => ({ code: 'BUDGET_EXECUTOR_NOT_AUTHORISED', message: 'Not the paid executor.' });
  await assert.rejects(() => analyzeTrends({ allowSpend: true }, deps), e => e.code === 'BUDGET_EXECUTOR_NOT_AUTHORISED');
  assert.equal(calls.length, 0); assert.equal(deps.store.list('costs').length, 0);
});

test('source expiry during a billed request prevents publishing or using expired analysis', async () => {
  let time = new Date(AT), clock = () => time;
  const v = video(1); v.expiresAt = new Date(Date.parse(AT) + 1000).toISOString();
  const deps = { ...fixture([v]), now: clock }; openaiText.cacheNow = clock;
  mockModel(({ input }) => { if (input.task === 'classify') time = new Date(Date.parse(AT) + 2000); });
  try { await assert.rejects(() => analyzeTrends({ allowSpend: true }, deps), e => e.code === 'TRENDS_EDITORIAL_EXPIRED'); }
  finally { openaiText.cacheNow = now; }
  assert.equal(deps.store.all('trend_editorial').length, 0); assert.ok(deps.store.list('costs')[0].estimatedEur > 0);
});

test('foreign references, missing decisions, circular duplicate links and invented metrics are rejected', async () => {
  for (const mode of ['foreign', 'missing', 'cycle', 'score']) {
    const deps = fixture();
    mockModel(({ data, input }) => {
      if (input.task !== 'classify') return;
      if (mode === 'foreign') data.decisions[0].ref = 'unknown-source';
      if (mode === 'missing') data.decisions.pop();
      if (mode === 'cycle') { data.decisions[0].duplicateOf = data.decisions[1].ref; data.decisions[1].duplicateOf = data.decisions[0].ref; }
      if (mode === 'score') data.decisions[0].viralScore = 100;
      return data;
    });
    await assert.rejects(() => analyzeTrends({ allowSpend: true }, deps), e => ['TRENDS_EDITORIAL_REFERENCES', 'TRENDS_EDITORIAL_RESPONSE'].includes(e.code));
    assert.equal(deps.store.all('trend_editorial').length, 0); assert.equal(deps.store.all('runs')[0].status, 'failed');
    assert.ok(deps.store.list('costs')[0].estimatedEur > 0, 'unusable paid output is still accounted');
  }
});

test('invalid clustering partitions and citations are rejected without paid repair', async () => {
  for (const mode of ['partition', 'citation', 'ten']) {
    const deps = fixture(); const calls = mockModel(({ data, input }) => {
      if (mode === 'partition' && input.task === 'merge') data.groups[0].groupIds = ['invented'];
      if (mode === 'citation' && input.task === 'ideas') data.ideas[0].sourceRefs = ['invented'];
      if (mode === 'ten' && input.task === 'ideas') data.ideas.pop();
      return data;
    });
    await assert.rejects(() => analyzeTrends({ allowSpend: true }, deps), e => ['TRENDS_EDITORIAL_REFERENCES', 'TRENDS_EDITORIAL_RESPONSE'].includes(e.code));
    assert.ok(calls.length <= 3); assert.equal(deps.store.all('trend_editorial').length, 0);
  }
});

test('copying a title, long source phrase or a duplicate idea is rejected', async () => {
  const description = 'Estos diez términos describen una frase original extensa atribuible al creador de referencia y deben evitarse';
  for (const mode of ['title', 'phrase', 'duplicate']) {
    const v = video(1, 'Un título ajeno que no debe copiarse', description), deps = fixture([v]);
    mockModel(({ data, input }) => {
      if (input.task !== 'ideas') return;
      if (mode === 'title') data.ideas[0].title = v.title;
      if (mode === 'phrase') data.ideas[0].premise = description;
      if (mode === 'duplicate') data.ideas[1].title = data.ideas[0].title;
      return data;
    });
    await assert.rejects(() => analyzeTrends({ allowSpend: true }, deps), e => e.code === 'TRENDS_EDITORIAL_ORIGINALITY');
  }
});

test('unsupported candidate pools, limits, unknown prices and budgets stop before HTTP', async () => {
  const deps = fixture(), calls = mockModel();
  await assert.rejects(() => analyzeTrends({ allowSpend: true, budget: 0.0000001 }, deps), e => e.code === 'TRENDS_EDITORIAL_BUDGET');
  await assert.rejects(() => analyzeTrends({ maxCandidates: 1 }, deps), e => e.code === 'TRENDS_EDITORIAL_LIMIT');
  const old = loadConfig().pricing['openai-text']; delete loadConfig().pricing['openai-text'];
  try { await assert.rejects(() => analyzeTrends({ allowSpend: true }, deps), e => e.code === 'BUDGET_UNKNOWN_COST'); } finally { loadConfig().pricing['openai-text'] = old; }
  assert.equal(calls.length, 0);
  for (const option of [{ budget: true }, { budget: -1 }, { maxCalls: 0 }, { batchSize: 41 }, { descriptionChars: 2001 }, { allowSpend: true, offline: true }]) assert.throws(() => editorialOptions(option), e => e.code === 'TRENDS_INVALID_OPTIONS');
});

test('LLM call caps preserve already paid batch cache for an explicit later retry', async () => {
  const deps = fixture(), calls = mockModel();
  await assert.rejects(() => analyzeTrends({ allowSpend: true, maxCalls: 1 }, deps), e => e.code === 'TRENDS_EDITORIAL_CALL_LIMIT');
  assert.equal(calls.length, 1); const used = calls.length;
  const completed = await analyzeTrends({ allowSpend: true }, deps);
  assert.equal(completed.ideas.length, 10); assert.ok(calls.length <= used + 2);
});

test('no relevant or suitable candidates means no invented ideas', async () => {
  const deps = fixture([video(1, 'Fútbol del domingo'), video(2, 'Sketch de viernes')]), calls = mockModel();
  await assert.rejects(() => analyzeTrends({ allowSpend: true }, deps), e => e.code === 'TRENDS_NO_EDITORIAL_MATCHES');
  assert.equal(calls.length, 1); assert.equal(deps.store.all('trend_editorial').length, 0);
});

test('ambiguous network billing is recorded and never automatically retried', async () => {
  const deps = fixture(), calls = mockModel(() => new Error('timeout'));
  await assert.rejects(() => analyzeTrends({ allowSpend: true }, deps), e => e.code === 'OPENAI_NETWORK');
  assert.equal(calls.length, 1); const row = deps.store.list('costs')[0]; assert.equal(row.outcome, 'failed'); assert.ok(row.estimatedEur > 0);
  assert.ok(!JSON.stringify(deps.store.all('runs')).includes('8123456789012345'));
});

test('576 candidates are classified in bounded batches; every decision and source survives hierarchical grouping', async () => {
  const deps = fixture(Array.from({ length: 576 }, (_, n) => video(n + 1))), calls = mockModel();
  const result = await analyzeTrends({ allowSpend: true }, deps);
  assert.equal(result.decisions.length, 576); assert.equal(result.sources.length, 576); assert.equal(result.ideas.length, 10);
  assert.equal(calls.filter(c => c.input.task === 'classify').length, 24);
  assert.equal(new Set(result.groups.flatMap(g => g.sourceRefs)).size, 576);
  assert.ok(calls.every(c => c.body.input.length <= PROMPT_LIMIT)); assert.ok(calls.length <= 250);
});

test('CLI analyze routes safe plans, validates options and leaves the other trend commands intact', async () => {
  const deps = fixture(), calls = mockModel(), logs = [];
  const result = await runTrendsCommand({ positional: ['trends', 'analyze'], flags: { json: true }, service: { analyze: input => analyzeTrends(input, deps) }, log: line => logs.push(line) });
  assert.equal(result.dryRun, true); assert.equal(JSON.parse(logs[0]).candidates, 2); assert.equal(calls.length, 0);
  for (const flags of [{ topics: 'science' }, { 'max-calls': true }, { 'allow-spend': 'false' }]) await assert.rejects(() => runTrendsCommand({ positional: ['trends', 'analyze'], flags, service: {} }), e => e.code === 'CLI_USAGE');
  const empty = fixture([]);
  const child = spawnSync(process.execPath, ['studio/cli.js', 'trends', 'analyze', '--dry-run', '--json'], { cwd: path.join(__dirname, '..'), encoding: 'utf8', env: { ...process.env, STUDIO_STORE_DRIVER: 'local', STUDIO_STORE_DIR: empty.store.dir } });
  assert.equal(child.status, 1); assert.match(child.stderr, /TRENDS_NO_CANDIDATES/);
});

// Structured Outputs (strict) regressions: the schemas that really reach OpenAI.
const STRICT_FORBIDDEN = ['uniqueItems', 'allOf', 'anyOf', 'oneOf', 'not', 'if', 'then', 'else', 'patternProperties', 'minProperties', 'maxProperties', 'dependentRequired', 'dependentSchemas', 'default', '$ref'];
function strictProblems(node, where = 'root') {
  if (node === null || typeof node !== 'object') return [];
  if (Array.isArray(node)) return node.flatMap((n, i) => strictProblems(n, `${where}[${i}]`));
  const out = Object.keys(node).filter(k => STRICT_FORBIDDEN.includes(k)).map(k => `${where}: "${k}" is not permitted`);
  if (node.type === 'object') {
    if (node.additionalProperties !== false) out.push(`${where}: additionalProperties must be false`);
    if (JSON.stringify([...(node.required ?? [])].sort()) !== JSON.stringify(Object.keys(node.properties ?? {}).sort())) out.push(`${where}: every property must be required`);
  }
  for (const [k, v] of Object.entries(node)) out.push(...strictProblems(v, k === 'properties' ? where : `${where}.${k}`));
  return out;
}

test('schemas sent to OpenAI satisfy strict Structured Outputs; uniqueness is still enforced locally', async () => {
  const videos = [video(1, 'Por qué flota el hielo', 'El agua sólida tiene una estructura peculiar.'), video(2, 'Historia del calendario'), video(3, 'Naturaleza de las raíces')];
  const calls = mockModel();
  await analyzeTrends({ allowSpend: true }, fixture(videos));
  const sent = new Map(calls.map(c => [c.body.text.format.name, c.body.text.format]));
  assert.deepEqual([...sent.keys()].sort(), ['editorial_classify', 'editorial_ideas', 'editorial_merge']);
  for (const [name, format] of sent) {
    assert.equal(format.strict, true); assert.equal(format.type, 'json_schema'); assert.equal(format.schema.type, 'object');
    assert.deepEqual(strictProblems(format.schema), [], name);
    assert.ok(!JSON.stringify(format.schema).includes('uniqueItems'), name);
  }
  // Size limits that strict mode accepts are kept on the wire.
  assert.equal(sent.get('editorial_ideas').schema.properties.ideas.maxItems, 10);

  const { classificationSchema, mergeSchema, ideasSchema, validate, wire } = require('../studio/trends/editorial-schema');
  const decision = { ref: 'r1', decision: 'relevant', niches: ['science'], reason: 'x', concept: 'c', cartoon2dSuitable: true, narrativeOpportunity: 'n', duplicateOf: null };
  const idea = { title: 't', niche: 'science', premise: 'p', editorialInterest: 'e', originalAngle: 'o', cartoon2dTreatment: 'c', sourceRefs: ['r1'], verificationNeeded: ['v'] };
  assert.doesNotThrow(() => validate(classificationSchema(1), { decisions: [decision] }));
  assert.throws(() => validate(classificationSchema(1), { decisions: [{ ...decision, niches: ['science', 'science'] }] }), e => e.code === 'TRENDS_EDITORIAL_RESPONSE');
  assert.throws(() => validate(mergeSchema(2), { groups: [{ label: 'l', summary: 's', groupIds: ['g1', 'g1'] }], duplicatePairs: [] }), e => e.code === 'TRENDS_EDITORIAL_RESPONSE');
  assert.throws(() => validate(ideasSchema, { language: 'es', ideas: Array.from({ length: 10 }, () => ({ ...idea, sourceRefs: ['r1', 'r1'] })) }), e => e.code === 'TRENDS_EDITORIAL_RESPONSE');
  assert.ok(JSON.stringify(ideasSchema).includes('uniqueItems'), 'the local schema keeps the keyword');
  assert.ok(!JSON.stringify(wire(ideasSchema)).includes('uniqueItems'));
});

// ---- Regressions: exactly one trustworthy decision per candidate ----
const refsOf = result => result.decisions.map(d => d.ref).sort();

test('reconcile: omitted, repeated and unknown refs (and decisions depending on them) are isolated, never guessed', () => {
  const { reconcile } = require('../studio/trends/editorial');
  const d = (ref, duplicateOf = null) => ({ ref, decision: 'relevant', niches: ['science'], duplicateOf });
  const out = reconcile([d('a'), d('b'), d('b'), d('X'), d('e', 'a'), d('f', 'zz'), d('g', 'c')], ['a', 'b', 'c', 'd', 'e', 'f', 'g']);
  assert.deepEqual(out.report, { missing: ['c', 'd'], duplicated: ['b'], unknown: ['X'] });
  assert.deepEqual(out.affected, ['b', 'c', 'd', 'f', 'g']); assert.deepEqual([...out.valid.keys()], ['a', 'e']);
});

test('a ref returned with changed letter case is recovered by asking only that candidate again, with an opaque ref', async () => {
  const videos = [video(1, 'Por qué flota el hielo'), video(2, 'Historia del calendario'), video(3, 'Naturaleza de las raíces'), video(4, 'Por qué brilla el sol')];
  const progress = [], deps = { ...fixture(videos), progress: m => progress.push(m) };
  const calls = mockModel(({ data, input }) => {
    if (input.task === 'classify' && !input.recovery) { data.decisions[1].ref = data.decisions[1].ref.toUpperCase(); return data; }
  });
  const result = await analyzeTrends({ allowSpend: true }, deps);
  const classify = calls.filter(c => c.input.task === 'classify');
  assert.equal(classify.length, 2); assert.equal(classify[1].input.recovery.round, 1);
  assert.deepEqual(classify[1].input.candidates.map(c => c.ref), ['c1']);
  assert.equal(classify[1].input.candidates[0].title, 'Historia del calendario');
  assert.deepEqual(refsOf(result), videos.map(v => v.id).sort(), 'one decision per candidate, with the original refs');
  assert.equal(result.ideas.length, 10);
  assert.ok(progress.some(m => /1 omitidos, 0 duplicados, 1 desconocidos; se repiten solo 1 de 4/.test(m)));
  assert.ok(progress.some(m => /\[lote 1\/1\] 4 candidatos · procesados 4\/4 · coste acumulado €/.test(m)));
  assert.ok(progress.some(m => /classify\.0: \+€/.test(m)));
});

test('omitted + repeated + unknown refs in one batch: only the affected candidates are requested again', async () => {
  const videos = Array.from({ length: 6 }, (_, i) => video(i + 1, `Por qué ocurre el fenómeno ${i + 1}`));
  const deps = fixture(videos), calls = mockModel(({ data, input }) => {
    if (input.task === 'classify' && !input.recovery) { data.decisions[0] = { ...data.decisions[1] }; data.decisions[2].ref = 'zzz'; return data; }
  });
  const result = await analyzeTrends({ allowSpend: true }, deps);
  const recovery = calls.filter(c => c.input.recovery);
  assert.equal(recovery.length, 1);
  assert.deepEqual(recovery[0].input.candidates.map(c => c.title).sort(), ['Por qué ocurre el fenómeno 1', 'Por qué ocurre el fenómeno 2', 'Por qué ocurre el fenómeno 3']);
  assert.deepEqual(refsOf(result), videos.map(v => v.id).sort());
});

test('recovery is bounded, never invents decisions, keeps valid answers cached and resumes without repeating them', async () => {
  const videos = [video(1, 'Por qué flota el hielo'), video(2, 'Por qué brilla el sol'), video(3, 'Por qué sube la marea')];
  const deps = fixture(videos);
  const bad = ({ data, input }) => { if (input.task === 'classify') { data.decisions[0].ref = data.decisions[0].ref.toUpperCase(); if (input.recovery) data.decisions.forEach(d => { d.ref = `X${d.ref}`; }); return data; } };
  let calls = mockModel(bad);
  await assert.rejects(analyzeTrends({ allowSpend: true }, deps), e => e.code === 'TRENDS_EDITORIAL_REFERENCES' && /paid recovery attempts/.test(e.message));
  assert.equal(calls.length, 3, '1 batch + 2 paid recoveries, then stop'); assert.equal(deps.store.all('trend_editorial').length, 0, 'no report is published');
  const spent = deps.store.list('costs').length;

  calls = mockModel(({ data, input }) => { if (input.task === 'classify' && !input.recovery) return bad({ data, input }); });
  const result = await analyzeTrends({ allowSpend: true }, deps);
  const classify = calls.filter(c => c.input.task === 'classify');
  assert.equal(classify.length, 1, 'the paid batch and the two failed recoveries are replayed from cache for free');
  assert.equal(classify[0].input.recovery.round, 3); assert.equal(result.ideas.length, 10);
  assert.ok(deps.store.list('costs').length > spent); assert.deepEqual(refsOf(result), videos.map(v => v.id).sort());
});

test('the budget also stops recovery calls', async () => {
  const videos = [video(1, 'Por qué flota el hielo'), video(2, 'Historia del calendario')];
  const deps = fixture(videos);
  const calls = mockModel(({ data, input }) => { if (input.task === 'classify') { data.decisions[0].ref = 'nope'; return data; } });
  await assert.rejects(analyzeTrends({ allowSpend: true, budget: 0.0001, maxCalls: 2 }, deps));
  assert.ok(calls.length <= 2);
});
