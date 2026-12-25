'use strict';
// Text-only HTTP simulation; audiovisual production is replaced with an assertion stub.
process.env.STUDIO_STORE_DRIVER = 'local';
process.env.OPENAI_API_KEY = 'fake-script-editorial-key';
process.env.OPENAI_TEXT_MODEL = 'script-editorial-test-model';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { createScriptService } = require('../studio/ai/script');
const { localStore } = require('../studio/store');
const { openaiText, openaiImage } = require('../studio/providers/openai');
const { loadConfig } = require('../studio/config');
const { hashValue } = require('../studio/core/fsx');
const { CRITERIA } = require('../studio/editorial/schemas');
const { loadLibrary, LIBRARY_ROOT } = require('../studio/editorial/library');
const { reviewLocal } = require('../studio/editorial/review');
const { runScriptCommand } = require('../studio/editorial/cli');
const { filesAt } = require('../studio/editorial/workflow');
const { SHOT_TYPES } = require('../studio/ai/produce');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-script-editorial-'));
const saved = { fetch: globalThis.fetch, textFetch: openaiText.fetchImpl, imageFetch: openaiImage.fetchImpl, cacheDir: openaiText.cacheDir, pricing: loadConfig().pricing['openai-text'] };
loadConfig().pricing['openai-text'] = { inputPerMTokEur: 0.1, outputPerMTokEur: 0.5 };
globalThis.fetch = async () => { throw new Error('External requests forbidden'); };
openaiImage.fetchImpl = async () => { throw new Error('Image generation forbidden'); };
openaiText.cacheDir = req => path.join(TMP, 'cache', openaiText.cacheKey(req));
test.after(() => {
  Object.assign(openaiText, { fetchImpl: saved.textFetch, cacheDir: saved.cacheDir }); openaiImage.fetchImpl = saved.imageFetch; globalThis.fetch = saved.fetch;
  loadConfig().pricing['openai-text'] = saved.pricing; fs.rmSync(TMP, { recursive: true, force: true });
});

const sentences = [
  'El reloj dejó de contar las horas.',
  'Aquella mañana solo contaba pasos hacia atrás.',
  'En este cuento, Clara intenta llegar al tren.',
  'Pero cada atajo aumenta el número del reloj.',
  'Ella se detiene delante de un muro.',
  'Al otro lado escucha salir una locomotora.',
  'Si rodea la estación, perderá su viaje.',
  'Entonces observa una puerta cubierta de carteles.',
  'El reloj se detiene al mirarla directamente.',
  'Clara aparta el papel y encuentra una manivela.',
  'Intenta girarla, pero la puerta sigue cerrada.',
  'Una cuerda la mantiene unida al viejo muro.',
  'Clara tira hacia atrás para soltar el nudo.',
  'El reloj descuenta por primera vez un paso.',
  'Ella comprende que avanzar no siempre es acercarse.',
  'Retrocede hasta ver el recorrido de la cuerda.',
  'Su extremo sostiene una tabla sobre la entrada.',
  'Al aflojarlo, la tabla cae sobre el charco.',
  'Clara cruza por ella y alcanza el andén.',
  'El tren todavía espera junto al reloj grande.',
  'Por fin las dos agujas vuelven a moverse.',
  'El pequeño reloj nunca había contado el tiempo.',
  'Contaba los pasos que faltaban para comprender el camino.',
];
function document(tag = '') {
  return { title: `El reloj de los pasos ${tag}`.trim(), language: 'es-ES', genre: 'fiction', audience: 'Público general.', question: '¿Por qué retroceder acerca a Clara al tren?', hook: sentences[0], promise: 'Resolver la regla del reloj mediante una decisión de Clara.', narration: sentences.join(' '), payoff: sentences.slice(-2).join(' '), arc: { setup: 'Clara busca el tren.', complication: 'Los atajos aumentan el contador.', causalTurn: 'Retrocede para ver la cuerda completa.', resolution: 'Encuentra la entrada y comprende el contador.' }, claims: [] };
}
function storyboard(doc) {
  const cams = ['push-in', 'pan-left', 'pull-out', 'pan-right', 'hold'];
  const direction = { medium: 'Cartoon 2D con contornos azules y papel cálido.', visualDevice: 'La estación es un rompecabezas que cambia al retroceder.', continuityMotif: 'El mismo reloj y la cuerda unen los planos.', openingFrame: 'El reloj ocupa el encuadre junto a una maleta.', closingFrame: 'El reloj pequeño se alinea con el de la estación.', motionRules: 'Los acercamientos siguen descubrimientos, no cambios aleatorios.' };
  return { direction, storyboard: { title: doc.title, musicMood: 'mystery', style: { look: direction.medium, palette: ['#17243A', '#E8DCC5', '#D66B4D', '#8AA6A3'] }, entities: [], beats: sentences.map((narration, i) => ({ narration, seconds: 2.8, shotType: SHOT_TYPES[i % SHOT_TYPES.length], visual: `Plano ${i}: una viajera observa el reloj junto al muro de la estación y la cuerda cercana`, elements: ['reloj', `objeto-${i}`], emotion: 'curiosidad', entities: [], camera: cams[i % cams.length], focusX: 0.5, focusY: 0.4, transition: 'cut', effect: 'none', delivery: { emotion: 'curious', intonation: 'falling', pause: 'none', emphasis: [] } })) } };
}
function mockModel(transform) {
  const calls = [];
  openaiText.fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body), input = JSON.parse(body.input); calls.push({ input, body });
    let data = input.task === 'narration' ? document(input.idea) : input.task === 'evaluation' ? { verdict: 'pass', summary: 'Una decisión concreta resuelve la regla inicial y el cierre.', scores: Object.fromEntries(CRITERIA.map(c => [c, 4])), strengths: ['La cuerda conecta la decisión con el desenlace.'], issues: [] } : storyboard(input.document);
    const replacement = transform?.({ input, body, data, calls });
    if (replacement instanceof Error) throw replacement;
    if (replacement !== undefined) data = replacement;
    return new Response(JSON.stringify({ output_text: JSON.stringify(data), usage: { input_tokens: 100, output_tokens: 50 } }));
  };
  return calls;
}
function fixture({ libraryRoot, producer } = {}) {
  const base = fs.mkdtempSync(path.join(TMP, 'case-')), store = localStore(path.join(base, 'store'));
  const produced = [];
  const provider = { ...openaiText, model: explicit => explicit ?? `script-test-${path.basename(base)}` };
  const service = createScriptService({ projectsDir: path.join(base, 'projects'), store, libraryRoot, provider, producer: producer ?? (async opts => { produced.push(opts); return { dryRun: true, estimateEur: 0.2, id: opts.id }; }) });
  return { base, store, service, produced, files: id => filesAt(path.join(base, 'projects', id)) };
}
const opts = extra => ({ id: 'editorial-test', idea: 'Una viajera descubre por qué su reloj cuenta pasos.', genre: 'fiction', allowSpend: true, ...extra });

test('pinned documents and active skills load with notices; labeled examples remain distinct from factual sources', () => {
  const lib = loadLibrary();
  assert.equal(lib.provenance.packages.length, 3);
  assert.ok(lib.entries.some(e => e.id === 'la-vida-recordada' && e.quality === 'rejected' && e.review.authority === 'user'));
  assert.ok(lib.entries.some(e => e.quality === 'approved' && e.review.scope === 'synthetic-editorial-example'));
  for (const e of lib.entries) if (e.document && e.id !== 'la-vida-recordada-v2') assert.equal(reviewLocal(e.document, { library: lib, blind: true }).passed, e.quality === 'approved');
  const v2 = lib.entries.find(e => e.id === 'la-vida-recordada-v2');
  assert.equal(v2.review.permanent, true);
  assert.equal(reviewLocal(v2.document, { library: lib, blind: true }).passed, true, 'structural validity does not establish creative quality');
  assert.ok(reviewLocal(v2.document, { library: lib }).errors.some(e => e.code === 'known_rejection'));
  assert.match(fs.readFileSync(path.join(LIBRARY_ROOT, 'NOTICE.md'), 'utf8'), /MIT/);
});

test('dry run uses all three stage estimates without a provider call or project writes', async () => {
  const f = fixture(), calls = mockModel();
  const result = await f.service.draft(opts({ allowSpend: false }));
  assert.equal(result.dryRun, true); assert.equal(result.maximumTextCalls, 3); assert.ok(result.estimateEur > 0);
  assert.equal(calls.length, 0); assert.ok(!fs.existsSync(f.files('editorial-test').narration)); assert.equal(f.store.list('costs').length, 0);
});

test('full narration is saved before evaluation; storyboard follows only a passing critique', async () => {
  const f = fixture(), files = f.files('editorial-test');
  const calls = mockModel(({ input }) => {
    if (input.task === 'evaluation') { assert.ok(fs.existsSync(files.narration)); assert.ok(!fs.existsSync(files.storyboard)); }
    if (input.task === 'storyboard') assert.equal(JSON.parse(fs.readFileSync(files.evaluation)).passed, true);
  });
  const result = await f.service.draft(opts());
  assert.equal(result.status, 'ready'); assert.deepEqual(calls.map(c => c.input.task), ['narration', 'evaluation', 'storyboard']);
  assert.equal(result.plan.beats.map(b => b.narration).join(' '), document().narration);
  assert.equal(f.produced.length, 0);
  const trace = JSON.parse(fs.readFileSync(files.trace));
  assert.equal(trace.stages.length, 3); assert.ok(trace.stages.every(s => s.prompt.version && s.outputHash && s.runId && s.costEur > 0));
  assert.equal(trace.references.length, loadLibrary().selected.length); assert.equal(f.store.list('costs').length, 3);
  for (const { body } of calls) {
    assert.equal(body.text.format.strict, true);
    assert.ok(!JSON.stringify(body.text.format.schema).includes('uniqueItems'));
    const visit = schema => {
      if (schema.type === 'object') { assert.equal(schema.additionalProperties, false); assert.deepEqual([...schema.required].sort(), Object.keys(schema.properties).sort()); }
      if (schema.properties) Object.values(schema.properties).forEach(visit);
      if (schema.items) visit(schema.items);
    };
    visit(body.text.format.schema);
  }
  const shown = await f.service.show('editorial-test', { log: () => {} });
  assert.equal(shown.narration, document().narration); assert.equal(shown.evaluation.passed, true); assert.equal(shown.approved, false);
  await assert.rejects(() => f.service.produceApproved('editorial-test'), e => e.code === 'SCRIPT_NOT_APPROVED');
  f.service.approve('editorial-test');
  await f.service.produceApproved('editorial-test', { dryRun: true });
  assert.equal(f.produced.length, 2); assert.ok(f.produced.every(o => o.storyboard === files.storyboard));
});

test('semantic rejection persists the intact narration and concrete critique without requesting storyboard', async () => {
  const f = fixture(), calls = mockModel(({ input, data }) => input.task === 'evaluation' ? { ...data, verdict: 'revise', scores: { ...data.scores, payoff: 2 }, issues: [{ criterion: 'payoff', severity: 'blocking', quote: sentences.at(-1), reason: 'El cierre debe responder de forma más concreta.', suggestion: 'Mostrar la consecuencia final de la decisión.' }] } : undefined);
  const result = await f.service.draft(opts());
  assert.equal(result.status, 'needs_revision'); assert.equal(calls.length, 2); assert.ok(!fs.existsSync(f.files('editorial-test').storyboard));
  assert.equal(JSON.parse(fs.readFileSync(f.files('editorial-test').narration)).narration, document().narration);
  assert.throws(() => f.service.approve('editorial-test'), e => e.code === 'SCRIPT_INVALID');
});

test('unsupported factual claims stop locally before review or storyboard; examples do not verify facts', async () => {
  const f = fixture(), calls = mockModel(({ input, data }) => input.task === 'narration' ? { ...data, genre: 'explainer', claims: [{ id: 'claim-1', text: sentences[1], sourceIds: ['el-puente-de-papel'], needsVerification: false }] } : undefined);
  const result = await f.service.draft(opts({ genre: 'explainer' }));
  assert.equal(result.status, 'needs_revision'); assert.equal(calls.length, 1);
  assert.ok(result.evaluation.local.errors.some(e => e.code === 'factualCare'));
});

test('a reviewer must cite actual narration and its invalid billed reply is recorded', async () => {
  const f = fixture(); mockModel(({ input, data }) => input.task === 'evaluation' ? { ...data, issues: [{ criterion: 'fluency', severity: 'warning', quote: 'Una frase inventada por el evaluador.', reason: 'Una razón.', suggestion: 'Una sugerencia.' }] } : undefined);
  await assert.rejects(() => f.service.draft(opts()), e => e.code === 'EDITORIAL_REVIEW_EVIDENCE');
  assert.equal(f.store.list('costs').length, 2); assert.ok(!fs.existsSync(f.files('editorial-test').storyboard));
  assert.equal(f.store.all('runs')[0].status, 'failed');
});

test('storyboard cannot rewrite, drop, rearrange or normalize away evaluated words', async () => {
  const f = fixture(), calls = mockModel(({ input, data }) => { if (input.task === 'storyboard') { data.storyboard.beats[3].narration = 'Una frase nueva que cambia el relato.'; return data; } });
  await assert.rejects(() => f.service.draft(opts()), e => e.code === 'SCRIPT_NARRATION_CHANGED');
  assert.equal(calls.length, 3); assert.equal(f.store.list('costs').length, 3); assert.ok(!fs.existsSync(f.files('editorial-test').storyboard));
});

test('cached text responses resume a failed last stage without charging the narration again', async () => {
  const f = fixture(), calls = mockModel(({ input }) => input.task === 'storyboard' && calls.filter(c => c.input.task === 'storyboard').length === 1 ? new Error('ambiguous timeout') : undefined);
  await assert.rejects(() => f.service.draft(opts()), e => e.code === 'OPENAI_NETWORK');
  const result = await f.service.draft(opts());
  assert.equal(result.status, 'ready'); assert.equal(calls.filter(c => c.input.task === 'narration').length, 1); assert.equal(calls.filter(c => c.input.task === 'evaluation').length, 1);
  assert.equal(f.store.list('costs').filter(e => e.step === 'script.storyboard').length, 2);
});

test('any edit to narration/evaluation/direction/storyboard invalidates approval before production', async () => {
  for (const field of ['narration', 'evaluation', 'direction', 'storyboard']) {
    const f = fixture(); mockModel(); await f.service.draft(opts()); f.service.approve('editorial-test');
    const file = f.files('editorial-test')[field], doc = JSON.parse(fs.readFileSync(file));
    if (field === 'narration') doc.narration = doc.narration.replace('Aquella mañana', 'Esa misma mañana');
    if (field === 'evaluation') doc.semantic.summary += ' Editado.';
    if (field === 'direction') doc.medium += ' Otro estilo.';
    if (field === 'storyboard') doc.beats[1].visual += ' Añadido.';
    fs.writeFileSync(file, JSON.stringify(doc));
    await assert.rejects(() => f.service.produceApproved('editorial-test'), e => ['SCRIPT_CHANGED', 'SCRIPT_INVALID'].includes(e.code)); assert.equal(f.produced.length, 0);
  }
});

test('source library changes invalidate approval; upstream documents are checked against provenance', async () => {
  const root = path.join(fs.mkdtempSync(path.join(TMP, 'library-')), 'editorial'); fs.cpSync(LIBRARY_ROOT, root, { recursive: true });
  const f = fixture({ libraryRoot: root }); mockModel(); await f.service.draft(opts()); f.service.approve('editorial-test');
  const file = path.join(root, 'library', 'approved-el-puente-de-papel.json'), ref = JSON.parse(fs.readFileSync(file)); ref.lessons.push('Una nueva lección.'); ref.version++; fs.writeFileSync(file, JSON.stringify(ref));
  await assert.rejects(() => f.service.produceApproved('editorial-test'), e => ['SCRIPT_CHANGED', 'SCRIPT_INVALID'].includes(e.code));
  const upstream = path.join(root, 'vendor', 'manimvox', 'LICENSE'); fs.appendFileSync(upstream, 'tampered');
  assert.throws(() => loadLibrary({ root }), e => e.code === 'EDITORIAL_PROVENANCE_CHANGED');
});

test('editing narration requires fresh critique, then a verbatim storyboard; follow-up commands keep the chosen model', async () => {
  const f = fixture(), calls = mockModel(({ input, data }) => {
    if (input.task === 'storyboard') data.storyboard.beats.forEach((b, i) => { b.narration = input.document.narration.split(/(?<=[.!?])\s+/u)[i]; });
  });
  await f.service.draft(opts());
  const files = f.files('editorial-test'), doc = JSON.parse(fs.readFileSync(files.narration));
  doc.narration = doc.narration.replace('Aquella mañana', 'Aquella tarde');
  fs.writeFileSync(files.narration, JSON.stringify(doc));
  const local = await f.service.evaluate('editorial-test');
  assert.equal(local.status, 'needs_revision'); assert.equal(calls.length, 3);
  const reviewed = await f.service.evaluate('editorial-test', { allowSpend: true, model: undefined });
  assert.equal(reviewed.status, 'evaluated'); assert.equal(calls.length, 4);
  assert.throws(() => f.service.approve('editorial-test'), e => e.code === 'SCRIPT_INVALID');
  const ready = await f.service.storyboard('editorial-test', { allowSpend: true, model: undefined });
  assert.equal(ready.status, 'ready'); assert.equal(calls.length, 5);
  assert.equal(new Set(calls.map(c => c.body.model)).size, 1);
  f.service.approve('editorial-test');
  assert.equal((await f.service.show('editorial-test', { log: () => {} })).approved, true);
});

test('storyboard cannot bypass a tampered review and force preserves the previous trace exactly', async () => {
  const f = fixture(), calls = mockModel(); await f.service.draft(opts());
  const files = f.files('editorial-test'), review = JSON.parse(fs.readFileSync(files.evaluation));
  review.semantic.summary = 'Edited outside the critic'; fs.writeFileSync(files.evaluation, JSON.stringify(review));
  const blocked = await f.service.storyboard('editorial-test', { allowSpend: true });
  assert.equal(blocked.status, 'needs_revision'); assert.equal(calls.length, 3);
  const previous = JSON.parse(fs.readFileSync(files.trace));
  await f.service.draft(opts({ force: true }));
  const history = path.join(path.dirname(files.trace), 'editorial-history');
  const saved = JSON.parse(fs.readFileSync(path.join(history, fs.readdirSync(history)[0], 'editorial.json')));
  assert.deepEqual(saved, previous);
});

test('legacy hand-written storyboards retain explicit manual approval and unchanged production handoff', async () => {
  const f = fixture(), files = f.files('legacy-script'); fs.mkdirSync(path.dirname(files.storyboard), { recursive: true }); fs.writeFileSync(files.storyboard, JSON.stringify(storyboard(document()).storyboard));
  assert.equal(f.service.inspect('legacy-script').editorial, null); f.service.approve('legacy-script');
  assert.equal(JSON.parse(fs.readFileSync(files.state)).approvalMode, 'legacy-manual');
  await f.service.produceApproved('legacy-script', { dryRun: true }); assert.equal(f.produced.length, 1);
  await assert.rejects(() => f.service.draft(opts({ id: 'legacy-script' })), e => e.code === 'SCRIPT_EXISTS');
});

test('force replacement is explicit and archived; input changes do not silently overwrite drafts', async () => {
  const f = fixture(); mockModel(); await f.service.draft(opts());
  await assert.rejects(() => f.service.draft(opts({ idea: 'Una idea completamente distinta para otra historia.' })), e => e.code === 'SCRIPT_EXISTS');
  await f.service.draft(opts({ force: true }));
  assert.ok(fs.existsSync(path.join(path.dirname(f.files('editorial-test').narration), 'editorial-history')));
});

test('planning budgets and offline cache misses block all external work', async () => {
  const f = fixture(), calls = mockModel();
  await assert.rejects(() => f.service.draft(opts({ budget: 0.00000001 })), e => e.code === 'BUDGET_PROJECT_EXCEEDED');
  await assert.rejects(() => f.service.draft(opts({ allowSpend: false, offline: true })), e => e.code === 'OPENAI_CACHE_MISS');
  assert.equal(calls.length, 0);
  await assert.rejects(() => f.service.draft(opts({ allowSpend: true, offline: true })), e => e.code === 'SCRIPT_USAGE');
});

test('CLI validates spending flags, lists references and supports a free default draft', async () => {
  const f = fixture(), calls = mockModel(), output = [];
  const result = await runScriptCommand({ positional: ['script', 'draft', opts().idea], flags: { id: 'safe-preview', genre: 'fiction', json: true }, service: f.service, log: s => output.push(s) });
  assert.equal(result.dryRun, true); assert.equal(calls.length, 0); assert.equal(JSON.parse(output[0]).maximumTextCalls, 3);
  await assert.rejects(() => runScriptCommand({ positional: ['script', 'draft', opts().idea], flags: { 'allow-spend': 'false' }, service: f.service }), e => e.code === 'CLI_USAGE');
  const child = spawnSync(process.execPath, ['studio/cli.js', 'script', 'references', '--json'], { cwd: path.join(__dirname, '..'), encoding: 'utf8', env: { ...process.env } });
  assert.equal(child.status, 0, child.stderr); assert.ok(JSON.parse(child.stdout).some(r => r.id === 'la-vida-recordada'));
});

test('independent Promptfoo provider compares fixtures without their expected labels or model calls', async () => {
  const Provider = require('../tools/editorial-eval/provider.cjs'), provider = new Provider(), calls = mockModel();
  const negative = await provider.callApi('la-vida-recordada'), positive = await provider.callApi('el-puente-de-papel');
  assert.equal(JSON.parse(negative.output).passed, false); assert.equal(JSON.parse(positive.output).passed, true); assert.equal(positive.cost, 0); assert.equal(calls.length, 0);
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '../tools/editorial-eval/package.json'))); assert.equal(pkg.devDependencies.promptfoo, '0.128.0'); assert.equal(pkg.engines.node, '^24.15.0');
});

test('a paraphrased payoff is a warning for the semantic critic, not a blocking structural error', async () => {
  const doc = { ...document('paraphrase'), payoff: 'Clara comprende que retroceder la acerca al tren y cierra el cuento.' };
  const local = reviewLocal(doc, { library: loadLibrary() });
  assert.equal(local.passed, true); assert.ok(local.warnings.some(w => w.code === 'payoff_mismatch'));
  const f = fixture(), calls = mockModel(({ input }) => (input.task === 'narration' ? doc : undefined));
  const result = await f.service.draft(opts({ id: 'payoff-paraphrase' }));
  assert.ok(calls.some(c => c.input.task === 'evaluation'), 'the critic runs instead of being skipped');
  assert.notEqual(result.status, 'needs_revision');
});

test('storyboard keeps the evaluated title, accepts a richer look and a protagonist; show explains any rejection', async () => {
  const f = fixture(), calls = mockModel(({ input, data }) => {
    if (input.task !== 'storyboard') return undefined;
    const sb = structuredClone(data); sb.storyboard.title += ': subtítulo del modelo'; sb.storyboard.style.look = `${sb.direction.medium} con luz cálida y sombras planas suaves`;
    sb.storyboard.entities = [{ id: 'clara', description: 'niña con abrigo rojo' }]; sb.storyboard.beats.forEach(b => { b.entities = ['clara']; });
    return sb;
  });
  const ok = await f.service.draft(opts({ id: 'sb-lenient' }));
  assert.equal(ok.status, 'ready'); assert.equal(ok.plan.title, document(opts().idea).title);

  const g = fixture(); mockModel(({ input, data }) => { if (input.task === 'storyboard') { const sb = structuredClone(data); sb.storyboard.beats[0].narration = 'Otro gancho distinto.'; return sb; } return undefined; });
  await assert.rejects(g.service.draft(opts({ id: 'sb-bad' })), e => e.code === 'SCRIPT_NARRATION_CHANGED');
  const lines = []; await g.service.show('sb-bad', { log: m => lines.push(m) });
  assert.match(lines.join('\n'), /Storyboard rejected \[SCRIPT_NARRATION_CHANGED\]: The storyboard rewrote/);
  assert.ok(calls.length > 0);
});
