'use strict';
process.env.STUDIO_STORE_DRIVER = 'local';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { ROOT, hashValue } = require('../studio/core/fsx');
const { tokens } = require('../studio/catalog/compiler');
const { parseMarkdownDocument } = require('../studio/editorial/markdown');
const { produceDocument: produceDocumentOriginal, readContinuity, makePrompt, supersedeStaleTitleFindings, loadPriorStageCache } = require('../studio/editorial/markdown-produce');
const produceDocument=(options,deps)=>produceDocumentOriginal({...options,declarative:false},deps);
const { reviewLocal, combineReview, assessEditorialWarningAcceptance, assessEditorialOverride, repairReviewEvidence, containsEvidence } = require('../studio/editorial/review');
const { loadLibrary } = require('../studio/editorial/library');
const { CRITERIA } = require('../studio/editorial/schemas');
const { localStore } = require('../studio/store');
const { registerGeneratedResources, registerInventoryResources } = require('../studio/catalog/generated-assets');
const { extractSpriteSheet } = require('../studio/catalog/sprites');
const { analyzeChannelData, analyzeYoutubePackage, parseRetentionCsv, scoreHook, lintTitle } = require('../studio/editorial/youtube-intelligence');
const { createCanvas } = require('@napi-rs/canvas');
const { loadCatalog } = require('../studio/catalog');
const { loadConfig } = require('../studio/config');
const { openaiText } = require('../studio/providers/openai');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'markdown-production-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
const youtubePackage = {
  hookAlternatives: ['¿Y si el espejo recuerda?', 'El espejo guarda un secreto.', 'La respuesta estaba detrás del vidrio.'],
  titles: ['El espejo que recordaba', 'Un secreto detrás del espejo', 'La historia del cuaderno perdido'],
  thumbnailText: '¿QUÉ OCULTA?', thumbnailConcept: 'Un cuaderno abierto refleja una silueta.',
  description: 'Una ficción breve sobre un espejo y un cuaderno.', tags: ['misterio', 'ficción'],
  searchQueries: ['misterio del espejo'], audienceHypothesis: 'Puede atraer a público de misterio.',
  retentionHypothesis: 'La revelación final puede sostener curiosidad; es una hipótesis.',
  nextShortIdeas: ['La primera pista', 'La decisión final'],
};

function narrativeFor(text, title = 'Relato de prueba') {
  const words = text.trim().split(/\s+/u);
  return {
    title, language: 'es-ES', genre: 'fiction', audience: 'Público general',
    question: '¿Qué cambiará al final?', hook: words.slice(0, 8).join(' '), promise: 'Resolver la amenaza planteada.',
    narration: text, payoff: words.slice(-10).join(' '),
    arc: { setup: 'Se plantea la situación.', complication: 'Aparece una amenaza.', causalTurn: 'La amenaza cambia de forma.', resolution: 'El protagonista comprende el desenlace.' },
    claims: [],
  };
}

function mockReflejoDirection() {
  const story = JSON.parse(fs.readFileSync(path.join(ROOT, 'projects', 'reflejo-parte-2-hd', 'catalog-storyboard.json'), 'utf8'));
  const scene = story.scenes.find(scene => scene.id === 'cuaderno');
  // The historical storyboard predates masked reflections for this unused prop.
  scene.objects = scene.objects.filter(object => object.id !== 'espejo-suelo');
  return story;
}

test('Markdown importer selects an episode and preserves explicitly approved narration', () => {
  const parsed = parseMarkdownDocument([
    '# A series',
    '## Episode 1: Old title',
    '### Approved narration',
    'First episode words.',
    '## Episodio 2: Cuaderno',
    '### Narración definitiva',
    '> Esta narración conserva las palabras aprobadas.',
    '### Instrucciones visuales',
    'Plano cenital y cámara fija.',
    '## Episodio 3: Draft',
    'Texto futuro.',
  ].join('\n'), { episode: 2, series: 'reflejo' });
  assert.equal(parsed.episode, 2);
  assert.equal(parsed.title, 'Cuaderno');
  assert.equal(parsed.series, 'reflejo');
  assert.equal(parsed.approvedNarration, true);
  assert.equal(parsed.titleExplicit, true);
  assert.equal(parsed.narration, 'Esta narración conserva las palabras aprobadas.');
  assert.match(parsed.instructions, /Plano cenital/u);
  assert.throws(() => parseMarkdownDocument('## Episodio 1: Uno\nx', { episode: 2 }), e => e.code === 'DOCUMENT_EPISODE');
});

test('explicit Markdown title and stable continuity do not inherit the previous episode plot', () => {
  const parsed = parseMarkdownDocument([
    '## Parte 2: Está aprendiendo a ser yo',
    '### Narración aprobada',
    'Mi reflejo no está fallando. Está aprendiendo a ser yo.',
  ].join('\n'), { episode: 2, series: 'reflejo' });
  const continuity = readContinuity({ series: 'reflejo', document: parsed, episode: 2 });
  assert.equal(parsed.title, 'Está aprendiendo a ser yo');
  assert.equal(parsed.titleSource, 'episode-heading');
  assert.equal(continuity.episodeTitle, 'El cuaderno detrás del espejo (Parte 2)', 'the legacy metadata remains discoverable but is not the document title');
  assert.equal(continuity.previous.id, 'reflejo-parte-1-hd');
  assert.equal(Object.hasOwn(continuity.previous, 'title'), false);
  assert.equal(Object.hasOwn(continuity.previous, 'narrationEnding'), false);
  assert.doesNotMatch(continuity.continuity, /cuaderno|baño|cronómetro|móvil/iu);

  const cachedFailure = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'editorial-review-evidence-actual.json'), 'utf8'));
  const rebased = supersedeStaleTitleFindings(cachedFailure.review, 'El cuaderno detrás del espejo (Parte 2)', parsed.title, cachedFailure.narration);
  assert.equal(rebased.semantic.issues.length, 1);
  assert.equal(rebased.semantic.issues[0].criterion, 'causality');
  assert.doesNotMatch(rebased.semantic.summary, /cuaderno/iu);
  assert.equal(rebased.findings[0].status, 'superseded');

  const prompt = JSON.parse(makePrompt('evaluate', {
    input: parsed, narrative: narrativeFor(cachedFailure.narration), catalog: {}, continuity,
    library: { selected: [], skills: { 'editorial-review': '' } }, options: {},
  }));
  assert.equal(Object.hasOwn(prompt, 'continuity'), false, 'the narrative critic must not receive prior-episode plot or production context');
});

test('definitive Part 2 Markdown preserves narration and pause anchors exactly', () => {
  const markdown = fs.readFileSync(path.join(ROOT, 'editorial', 'series', 'reflejo', 'parte-2-definitiva.md'), 'utf8');
  const reference = JSON.parse(fs.readFileSync(path.join(ROOT, 'projects', 'reflejo-parte-2-hd', 'catalog-storyboard.json'), 'utf8'));
  const parsed = parseMarkdownDocument(markdown, { episode: 2, series: 'reflejo' });
  assert.equal(parsed.approvedNarration, true);
  assert.equal(parsed.narration, reference.narration);
  assert.deepEqual(parsed.pauses, reference.performance.pauses);
  assert.equal(tokens(parsed.narration).length, 157);
  assert.doesNotMatch(parsed.narration, /voz muy baja|pausa/iu);
});

test('dry-run makes no provider calls and reports a budgeted plan', async () => {
  const document = path.join(TMP, 'dry.md');
  fs.writeFileSync(document, '# Prueba\n\nUna historia sobre una puerta que solo se abre al retroceder.');
  let calls = 0;
  const provider = { model: () => 'mock-model', estimate: () => ({ eur: 0.01 }), isCached: () => false, complete: async () => { calls++; throw new Error('must not call'); } };
  const result = await produceDocument({ document, id: 'markdown-dry-run', budget: 1, dryRun: true, projectsDir: path.join(TMP, 'projects') }, { provider, loadLibrary: () => ({ selected: [], skills: { narrative: '', 'editorial-review': '', 'art-direction': '' }, fingerprint: 'test' }), loadCatalog });
  assert.equal(result.status, 'planned');
  assert.ok(result.estimateImagesEur > 0);
  assert.ok(result.estimateEur >= result.estimateImagesEur);
  assert.equal(result.maximumImageCalls, 16);
  assert.equal(result.maximumTextCalls, 11, 'the estimate reserves a narrative revision, two evidence repairs, a storyboard repair, and one truncation retry');
  assert.equal(calls, 0);
  assert.equal(fs.existsSync(path.join(TMP, 'projects', 'markdown-dry-run')), false);
});

test('Madrid dry-run skips revision and preserves complete creative context', async t => {
  const document = path.join(ROOT, 'editorial', 'historias', 'madrid-semaforos.md');
  const input = parseMarkdownDocument(fs.readFileSync(document, 'utf8'));
  const requests = [];
  const provider = {
    ...openaiText, model: () => 'madrid-text-test',
    estimate(req) { requests.push(req); return openaiText.estimate(req); },
    complete: () => assert.fail('dry-run must not complete requests'),
  };
  const options = { document, id: 'madrid-semaforos-v1', budget: 1, dryRun: true, projectsDir: TMP };
  const config = loadConfig(), saved = config.editorial;
  t.after(() => { config.editorial = saved; });
  config.editorial = { stageTokenLimits: {
    'narration-revision': { maxInputTokens: 1 },
    'evaluate-evidence-repair': { maxOutputTokens: 900 },
  } };
  const result = await produceDocument(options, { provider });
  assert.equal(result.status, 'planned');
  assert.equal(result.approvedNarration, true);
  assert.equal(result.words, 163);
  assert.equal(result.maximumTextCalls, 8);
  assert.ok(result.estimateEur > 0 && result.estimateEur < result.budget);
  assert.ok(!requests.some(req => req.schemaName === 'markdown_narration-revision'));
  assert.equal(result.textStages.find(stage => stage.stage === 'evaluate-evidence-repair').tokensOut, 900);
  const getPrompt = stage => JSON.parse(requests.find(req => req.schemaName === `markdown_${stage}`).prompt);
  const interpretation = getPrompt('interpret').input;
  const storyboard = getPrompt('storyboard');
  assert.equal(interpretation.narration, input.narration);
  assert.equal(storyboard.narrative.narration, input.narration);
  assert.equal(storyboard.creativeInstructions, input.creativeSource);
  assert.match(storyboard.creativeInstructions, /### Recursos visuales sugeridos[\s\S]+resolución final\.$/u);
  assert.ok(!storyboard.creativeInstructions.includes('### Narración aprobada'));
  assert.deepEqual(storyboard.performance.pauses, input.pauses);
  assert.equal(storyboard.performance.pauses.length, 2);
  assert.ok(storyboard.references.every(ref => ref.kind === 'audiovisual'));
  assert.deepEqual(Object.keys(getPrompt('youtube-package').skills), ['youtube-intelligence', 'yt-package', 'yt-seo']);
  assert.equal(fs.existsSync(path.join(TMP, options.id)), false);

  config.editorial.stageTokenLimits.storyboard = { maxInputTokens: 100 };
  await assert.rejects(produceDocument(options, { provider }),
    error => error.code === 'EDITORIAL_CONTEXT_LIMIT' && /storyboard on madrid-text-test.*stage limit 100/u.test(error.message));
});

test('cached production review reproduces the real evidence failure and repairs only to a verifiable narration span offline', async () => {
  const cachedFailure = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'editorial-review-evidence-actual.json'), 'utf8'));
  const projectId = 'cached-evidence-recovery', projectsDir = path.join(TMP, 'projects'), projectDir = path.join(projectsDir, projectId);
  const documentFile = path.join(TMP, 'cached-evidence.md'), store = localStore(path.join(TMP, 'cached-evidence-store'));
  const markdown = `## Episodio 2: El cuaderno detrás del espejo\n\n### Narración aprobada\n${cachedFailure.narration}\n`;
  fs.writeFileSync(documentFile, markdown);
  const words = tokens(cachedFailure.narration);
  const narration = {
    title: 'El cuaderno detrás del espejo', language: 'es-ES', genre: 'fiction', audience: 'Público de suspense sobrenatural',
    question: '¿Qué significa «ya casi»?', hook: words.slice(0, 8).join(' '), promise: 'Resolver la amenaza del reflejo.',
    narration: cachedFailure.narration, payoff: words.slice(-10).join(' '),
    arc: { setup: 'Alex prueba el espejo.', complication: 'El retraso disminuye.', causalTurn: 'El reflejo se mueve primero.', resolution: 'El reflejo intenta ocupar su lugar.' },
    claims: [],
  };
  const cacheDir = path.join(TMP, 'cached-review-fixture'), requestHash = 'c'.repeat(64), outputHash = hashValue(cachedFailure.review);
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(path.join(cacheDir, `evaluate-${requestHash}.json`), JSON.stringify({ data: cachedFailure.review, outputHash, promptHash: 'd'.repeat(64) }));
  const cachedTrace = { stages: [{ stage: 'evaluate', requestHash, status: 'succeeded', outputHash }] };
  const recoveredFixture = loadPriorStageCache(cachedTrace, cacheDir, 'evaluate');
  assert.deepEqual(recoveredFixture.data, cachedFailure.review, 'replays the original cached provider answer');
  assert.equal(containsEvidence(cachedFailure.narration, cachedFailure.review.issues[0].quote), true);
  assert.equal(containsEvidence(cachedFailure.narration, cachedFailure.review.issues[1].quote), false);
  assert.throws(() => combineReview({ narration: cachedFailure.narration }, { passed: true }, recoveredFixture.data, { referenceHash: 'test', reviewedAt: 'test' }), error => {
    assert.equal(error.code, 'EDITORIAL_REVIEW_EVIDENCE');
    assert.deepEqual(error.details.invalidEvidence.map(issue => [issue.issueIndex, issue.quote]), [[1, 'El cuaderno detrás del espejo (Parte 2)']]);
    return true;
  });
  const punctuationVariant = `${cachedFailure.review.issues[0].quote.toLocaleUpperCase('es').normalize('NFD').replace(/\./gu, ' —').replace(/\s+/gu, '\u00a0 ')}`;
  assert.equal(containsEvidence(cachedFailure.narration, punctuationVariant), true, 'Unicode, case, punctuation, and spacing changes normalize safely');
  assert.doesNotThrow(() => combineReview({ narration: cachedFailure.narration }, { passed: true }, {
    ...cachedFailure.review, issues: [{ ...cachedFailure.review.issues[0], quote: punctuationVariant }],
  }, { referenceHash: 'test', reviewedAt: 'test' }));
  const claimDocument = {
    ...narration, genre: 'explainer',
    claims: [{ id: 'claim-1', text: punctuationVariant, sourceIds: ['source-1'], needsVerification: false }],
  };
  const claimReview = reviewLocal(claimDocument, { seconds: 45, library: { selected: [{ id: 'source-1', kind: 'source' }], entries: [] } });
  assert.equal(claimReview.errors.some(error => error.code === 'claims'), false, 'claim citations use the same normalized evidence matcher');

  const repair = {
    repairs: [{ issueIndex: 1, startWord: 35, endWord: 42, excerpt: 'Durante los siguientes días apunté cada retraso.' }],
    unresolved: [],
  };
  const resolved = repairReviewEvidence({ narration: cachedFailure.narration }, recoveredFixture.data, repair);
  assert.equal(resolved.semantic.issues[1].quote, 'Durante los siguientes días apunté cada retraso.');
  assert.equal(resolved.resolutions[0].originalQuote, 'El cuaderno detrás del espejo (Parte 2)');
  assert.deepEqual(resolved.semantic.scores, cachedFailure.review.scores);
  assert.equal(resolved.semantic.verdict, cachedFailure.review.verdict);
  assert.throws(() => repairReviewEvidence({ narration: cachedFailure.narration }, recoveredFixture.data, {
    repairs: [{ issueIndex: 1, startWord: 35, endWord: 42, excerpt: 'Cita inventada.' }], unresolved: [],
  }), error => error.code === 'EDITORIAL_REVIEW_EVIDENCE');

  const initialCalls = [];
  const model = 'cached-recovery-model';
  const initialProvider = {
    model: () => model,
    estimate: () => ({ eur: 0.01 }),
    isCached: () => false,
    async complete(request) {
      initialCalls.push(request.schemaName);
      if (request.schemaName === 'markdown_interpret') return { data: narration, usage: { tokensIn: 10, tokensOut: 10 }, model, costEur: 0.01, cached: false };
      if (request.schemaName === 'markdown_evaluate') return { data: cachedFailure.review, usage: { tokensIn: 10, tokensOut: 10 }, model, costEur: 0.01, cached: false };
      if (request.schemaName === 'markdown_evaluate-evidence-repair') throw Object.assign(new Error('simulated cache miss'), { code: 'OPENAI_CACHE_MISS', billed: false });
      throw new Error(`unexpected initial stage ${request.schemaName}`);
    },
  };
  await assert.rejects(produceDocument({
    document: documentFile, episode: 2, id: projectId, budget: 1, allowSpend: true, planOnly: true, projectsDir, store,
  }, { provider: initialProvider, store, loadLibrary, loadCatalog }), error => error.code === 'OPENAI_CACHE_MISS');
  assert.deepEqual(initialCalls, ['markdown_interpret', 'markdown_evaluate', 'markdown_evaluate-evidence-repair']);
  const projectTraceFile = path.join(projectDir, 'editorial.json'), trace = JSON.parse(fs.readFileSync(projectTraceFile, 'utf8'));
  trace.errorCode = 'EDITORIAL_REVIEW_EVIDENCE';
  trace.errorMessage = 'The reviewer cited text that does not occur in the narration.';
  trace.inputHash = 'older-run-context';
  fs.writeFileSync(projectTraceFile, JSON.stringify(trace));
  const recovered = loadPriorStageCache(trace, path.join(projectDir, 'editorial-records', 'stages'), 'evaluate');
  assert.deepEqual(recovered.data, cachedFailure.review, 'the resume path reads the prior successful evaluation artifact');

  let providerCalls = 0;
  const provider = {
    model: () => model,
    estimate: () => ({ eur: 0.01 }),
    isCached: request => request.schemaName === 'markdown_evaluate-evidence-repair',
    async complete(request) {
      providerCalls++;
      assert.equal(request.cacheOnly, true);
      assert.equal(request.schemaName, 'markdown_evaluate-evidence-repair');
      return { data: repair, usage: { tokensIn: 0, tokensOut: 0 }, model, costEur: 0, cached: true };
    },
  };
  const costCountBeforeResume = store.list('costs').length;
  const result = await produceDocument({
    document: documentFile, episode: 2, id: projectId, budget: 1, offline: true, planOnly: true, projectsDir, store,
  }, { provider, store, loadLibrary, loadCatalog });
  assert.equal(result.status, 'needs_revision', 'the original critical review is retained, not bypassed');
  assert.equal(providerCalls, 1, 'only the cached evidence-repair stage runs');
  assert.equal(fs.readFileSync(path.join(projectDir, 'narration.json'), 'utf8').includes(cachedFailure.narration), true);
  const savedEvaluation = JSON.parse(fs.readFileSync(path.join(projectDir, 'evaluation.json'), 'utf8'));
  assert.equal(savedEvaluation.semantic.issues[1].quote, 'Durante los siguientes días apunté cada retraso.');
  assert.deepEqual(savedEvaluation.evidenceResolutions.map(x => x.originalQuote), ['El cuaderno detrás del espejo (Parte 2)']);
  const savedTrace = JSON.parse(fs.readFileSync(path.join(projectDir, 'editorial.json'), 'utf8'));
  assert.equal(savedTrace.status, 'needs_revision');
  assert.equal(savedTrace.errorCode, undefined);
  assert.equal(store.list('costs').length, costCountBeforeResume, 'cache-only recovery adds no provider charges');
});

test('cached Part 2 review resumes under the Markdown title and excludes its superseded title objection', async () => {
  const cachedFailure = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'editorial-review-evidence-actual.json'), 'utf8'));
  const projectId = 'cached-title-recovery', projectsDir = path.join(TMP, 'cached-title-projects'), projectDir = path.join(projectsDir, projectId);
  const documentFile = path.join(TMP, 'cached-title-recovery.md'), store = localStore(path.join(TMP, 'cached-title-store'));
  const markdown = `## Parte 2: Está aprendiendo a ser yo\n\n### Narración aprobada\n${cachedFailure.narration}\n`;
  fs.writeFileSync(documentFile, markdown);
  const parsed = parseMarkdownDocument(markdown, { episode: 2, series: 'reflejo' });
  const savedNarrative = narrativeFor(cachedFailure.narration, 'El cuaderno detrás del espejo (Parte 2)');
  fs.mkdirSync(path.join(projectDir, 'editorial-records', 'stages'), { recursive: true });
  fs.writeFileSync(path.join(projectDir, 'narration.json'), JSON.stringify(savedNarrative));
  const requestHash = 'e'.repeat(64), outputHash = hashValue(cachedFailure.review);
  fs.writeFileSync(path.join(projectDir, 'editorial-records', 'stages', `evaluate-${requestHash}.json`), JSON.stringify({
    data: cachedFailure.review, outputHash, promptHash: 'f'.repeat(64),
  }));
  const relativeDocument = path.relative(ROOT, documentFile).split(path.sep).join('/');
  fs.writeFileSync(path.join(projectDir, 'editorial.json'), JSON.stringify({
    version: 1, id: projectId, inputHash: 'prior-context', status: 'failed', errorCode: 'EDITORIAL_REVIEW_EVIDENCE',
    document: { path: relativeDocument, hash: parsed.sourceHash },
    narrationSourceHash: 'prior-context', narrationArtifactHash: hashValue(savedNarrative), narrationHash: hashValue(savedNarrative.narration),
    stages: [{ stage: 'evaluate', requestHash, status: 'succeeded', outputHash, model: 'cached-title-model' }],
  }));
  const calls = [];
  const provider = {
    model: () => 'cached-title-model', estimate: () => ({ eur: 0.01 }), isCached: () => false,
    async complete(request) {
      calls.push(request.schemaName);
      if (request.schemaName === 'markdown_youtube-package') return { data: structuredClone(youtubePackage), usage: {}, model: 'cached-title-model', costEur: 0, cached: true };
      if (request.schemaName === 'markdown_inventory') throw Object.assign(new Error('intentional test stop after editorial gate'), { code: 'TEST_STOP' });
      throw new Error(`unexpected provider stage ${request.schemaName}`);
    },
  };
  await assert.rejects(produceDocument({
    document: documentFile, episode: 2, series: 'reflejo', id: projectId, budget: 1,
    acceptEditorialWarnings: true, allowSpend: true, planOnly: true, projectsDir, store,
  }, { provider, store, loadLibrary, loadCatalog }), error => error.code === 'TEST_STOP');
  assert.deepEqual(calls, ['markdown_youtube-package', 'markdown_inventory'], 'the cached evaluator response is reused without an evaluator or evidence-repair call');
  const saved = JSON.parse(fs.readFileSync(path.join(projectDir, 'narration.json'), 'utf8'));
  assert.equal(saved.title, 'Está aprendiendo a ser yo');
  assert.equal(saved.narration, cachedFailure.narration);
  const evaluation = JSON.parse(fs.readFileSync(path.join(projectDir, 'evaluation.json'), 'utf8'));
  assert.equal(evaluation.semantic.issues.length, 1);
  assert.equal(evaluation.semantic.issues[0].criterion, 'causality');
  assert.doesNotMatch(evaluation.semantic.summary, /cuaderno/iu);
  assert.equal(evaluation.supersededEditorialFindings[0].quote, 'El cuaderno detrás del espejo (Parte 2)');
  assert.equal(evaluation.productionGate.eligible, true);
  const trace = JSON.parse(fs.readFileSync(path.join(projectDir, 'editorial.json'), 'utf8'));
  assert.equal(trace.editorialAuthorization.status, 'accepted');
  assert.equal(trace.recoveries[0].supersededFindings[0].status, 'superseded');
});

test('approved Markdown runs editorial and catalog stages with continuity, without changing its narration', async () => {
  const sourceStory = mockReflejoDirection();
  const sourcePath = path.join(TMP, 'parte-2.md');
  const firstEight = tokens(sourceStory.narration).slice(0, 8).join(' ');
  const lastTen = tokens(sourceStory.narration).slice(-10).join(' ');
  fs.writeFileSync(sourcePath, `# El cuaderno detrás del espejo\n\nSerie: reflejo\n\n## Episodio 2: El cuaderno detrás del espejo\n\n### Narración aprobada\n${sourceStory.narration}\n\n### Instrucciones creativas\nConservar continuidad visual de la Parte 1.\n`);
  const output = path.join(TMP, 'projects'), store = localStore(path.join(TMP, 'store')), calls = [], prompts = [];
  const provider = {
    model: () => 'markdown-mock-model',
    estimate: () => ({ eur: 0.01 }),
    isCached: () => false,
    async complete(request) {
      const task = request.schemaName.replace('markdown_', ''); calls.push(task); prompts.push(JSON.parse(request.prompt));
      let data;
      if (task === 'interpret') data = {
        title: 'El cuaderno detrás del espejo', language: 'es-ES', genre: 'fiction', audience: 'Público general',
        question: '¿Qué esconde el espejo?', hook: firstEight, promise: 'Resolver el misterio del cuaderno.',
        narration: sourceStory.narration, payoff: lastTen,
        arc: { setup: 'Se plantea un misterio.', complication: 'Aparecen señales.', causalTurn: 'El personaje descubre una pista.', resolution: 'La pista resuelve el misterio.' }, claims: [],
      };
      else if (task === 'evaluate') data = {
        verdict: 'pass', summary: 'La historia conserva continuidad y resuelve su promesa.',
        scores: Object.fromEntries(CRITERIA.map(c => [c, 4])), strengths: ['La acción y la revelación sostienen la progresión.'], issues: [],
      };
      else if (task === 'youtube-package') data = structuredClone(youtubePackage);
      else if (task === 'inventory') data = { resources: [] };
      else if (task === 'storyboard' || task === 'storyboard-repair') {
        data = structuredClone(sourceStory);
        if (task === 'storyboard') data.narration = 'Different narration.';
      }
      else throw new Error(`unexpected stage: ${task}`);
      return { data, usage: { tokensIn: 100, tokensOut: 100 }, model: 'markdown-mock-model', costEur: 0.01, cached: false };
    },
  };
  const result = await produceDocument({ document: sourcePath, episode: 2, series: 'reflejo', id: 'markdown-reflejo-test', budget: 1, allowSpend: true, planOnly: true, projectsDir: output, store }, {
    provider, store, loadLibrary, produceCatalog: async () => { throw new Error('planOnly must not produce audiovisual media'); },
  });
  assert.equal(result.status, 'ready');
  assert.equal(result.approvedNarration, true);
  assert.deepEqual(calls, ['interpret', 'evaluate', 'youtube-package', 'inventory', 'storyboard', 'storyboard-repair']);
  assert.equal(prompts.find(p => p.task === 'direct_catalog_storyboard_v2').continuity.previous.id, 'reflejo-parte-1-hd');
  const saved = JSON.parse(fs.readFileSync(path.join(output, 'markdown-reflejo-test', 'narration.json'), 'utf8'));
  assert.equal(saved.narration, sourceStory.narration);
  const savedPackage = JSON.parse(fs.readFileSync(path.join(output, 'markdown-reflejo-test', 'youtube-package.json'), 'utf8'));
  assert.equal(savedPackage.evidence.retention.status, 'not-provided');
  assert.equal(savedPackage.evidence.channelAudit.status, 'not-performed');
  assert.equal(savedPackage.evidence.observedMetrics.length, 0);
  assert.equal(savedPackage.hookScore.caveat.includes('no predice'), true);
  const trace = JSON.parse(fs.readFileSync(path.join(output, 'markdown-reflejo-test', 'editorial.json'), 'utf8'));
  assert.equal(trace.status, 'ready');
  assert.deepEqual(trace.stages.map(s => [s.stage, s.status]), [
    ['interpret', 'succeeded'], ['evaluate', 'succeeded'], ['youtube-package', 'succeeded'], ['inventory', 'succeeded'],
    ['storyboard', 'succeeded'], ['storyboard-repair', 'succeeded'],
  ]);
  assert.equal(result.words, tokens(sourceStory.narration).length);

  let offlineProviderCalls = 0;
  const recovered = await produceDocument({
    document: sourcePath, episode: 2, series: 'reflejo', id: 'markdown-reflejo-test',
    budget: 1, offline: true, planOnly: true, projectsDir: output, store,
  }, {
    provider: {
      model: () => 'markdown-mock-model', estimate: () => ({ eur: 0.01 }), isCached: () => false,
      complete: async () => { offlineProviderCalls++; throw new Error('offline cache miss must not call a provider'); },
    },
    store, loadLibrary, produceCatalog: async () => { throw new Error('planOnly must not produce audiovisual media'); },
  });
  assert.equal(recovered.status,'ready');
  assert.equal(offlineProviderCalls, 0);
});

test('approved narration may proceed only after an explicit creative-warning authorization', async () => {
  const sourceStory = mockReflejoDirection();
  const sourcePath = path.join(TMP, 'approved-warnings.md'), output = path.join(TMP, 'approved-warnings-projects');
  fs.writeFileSync(sourcePath, `## Parte 2: Está aprendiendo a ser yo\n\n### Narración aprobada\n${sourceStory.narration}\n`);
  const store = localStore(path.join(TMP, 'approved-warnings-store')), calls = [], prompts = [];
  const quote = sourceStory.narration.split(/\s+/u).slice(25, 38).join(' ');
  const semanticReview = {
    verdict: 'revise', summary: 'Hay una objeción narrativa de causalidad.',
    scores: Object.fromEntries(CRITERIA.map(c => [c, c === 'originality' ? 3 : 4])),
    strengths: ['La historia mantiene una progresión visual clara.'],
    issues: [{ criterion: 'causality', severity: 'blocking', quote, reason: 'Una acción necesita una transición causal más clara.', suggestion: 'Aclarar la transición.' }],
  };
  const provider = {
    model: () => 'markdown-warning-model', estimate: () => ({ eur: 0.01 }), isCached: () => false,
    async complete(request) {
      const task = request.schemaName.replace('markdown_', ''); calls.push(task); prompts.push(JSON.parse(request.prompt));
      let data;
      if (task === 'interpret') data = narrativeFor(sourceStory.narration, 'Título heredado incorrecto');
      else if (task === 'evaluate') data = semanticReview;
      else if (task === 'youtube-package') data = structuredClone(youtubePackage);
      else if (task === 'inventory') data = { resources: [] };
      else if (task === 'storyboard') data = structuredClone(sourceStory);
      else throw new Error(`unexpected stage: ${task}`);
      return { data, usage: { tokensIn: 100, tokensOut: 100 }, model: 'markdown-warning-model', costEur: 0.01, cached: false };
    },
  };
  const result = await produceDocument({
    document: sourcePath, episode: 2, series: 'reflejo', id: 'markdown-approved-warnings',
    budget: 1, allowSpend: true, acceptEditorialWarnings: true, planOnly: true, projectsDir: output, store,
  }, { provider, store, loadLibrary, produceCatalog: async () => { throw new Error('planOnly must not produce audiovisual media'); } });
  assert.equal(result.status, 'ready');
  assert.deepEqual(calls, ['interpret', 'evaluate', 'youtube-package', 'inventory', 'storyboard']);
  const projectDir = path.join(output, 'markdown-approved-warnings');
  const savedNarrative = JSON.parse(fs.readFileSync(path.join(projectDir, 'narration.json'), 'utf8'));
  assert.equal(savedNarrative.title, 'Está aprendiendo a ser yo');
  assert.equal(savedNarrative.narration, sourceStory.narration);
  const savedEvaluation = JSON.parse(fs.readFileSync(path.join(projectDir, 'evaluation.json'), 'utf8'));
  assert.equal(savedEvaluation.passed, false, 'user authorization must not rewrite the critic verdict');
  assert.equal(savedEvaluation.productionGate.eligible, true);
  assert.equal(savedEvaluation.productionGate.basis, 'user-accepted-editorial-warnings');
  assert.ok(savedEvaluation.productionGate.authorization.acceptedWarnings.length >= 2);
  const trace = JSON.parse(fs.readFileSync(path.join(projectDir, 'editorial.json'), 'utf8'));
  assert.equal(trace.editorialAuthorization.status, 'accepted');
  assert.equal(trace.editorialAuthorization.flag, '--accept-editorial-warnings');
  assert.equal(trace.status, 'ready');
  assert.equal(assessEditorialWarningAcceptance({
    local: { passed: true, errors: [], warnings: [] },
    semantic: { ...semanticReview, issues: [{ ...semanticReview.issues[0], criterion: 'factualCare' }] },
  }).eligible, false, 'factual objections are never eligible for this authorization');
  assert.equal(assessEditorialWarningAcceptance({
    local: { passed: false, errors: [{ code: 'duration' }], warnings: [] },
    semantic: semanticReview,
  }).eligible, false, 'local structural failures remain blocking');
});

test('generated narration gets at most one cached revision and warning authorization cannot approve it', async () => {
  const sourceStory = JSON.parse(fs.readFileSync(path.join(ROOT, 'projects', 'reflejo-parte-2-hd', 'catalog-storyboard.json'), 'utf8'));
  const sourcePath = path.join(TMP, 'generated-revision.md'), output = path.join(TMP, 'generated-revision-projects');
  fs.writeFileSync(sourcePath, '# Historia por desarrollar\n\n### Instrucciones creativas\nCuenta el relato con causalidad clara y sin cambiar su desenlace.\n');
  const store = localStore(path.join(TMP, 'generated-revision-store')), calls = [];
  const quote = sourceStory.narration.split(/\s+/u).slice(25, 38).join(' ');
  const semanticReview = {
    verdict: 'revise', summary: 'La causalidad necesita una mejora.',
    scores: Object.fromEntries(CRITERIA.map(c => [c, c === 'originality' ? 3 : 4])),
    strengths: ['La premisa es visual.'],
    issues: [{ criterion: 'causality', severity: 'blocking', quote, reason: 'El paso a la última acción causal resulta abrupto.', suggestion: 'Añadir una transición causal.' }],
  };
  const provider = {
    model: () => 'markdown-revision-model', estimate: () => ({ eur: 0.01 }), isCached: () => false,
    async complete(request) {
      const task = request.schemaName.replace('markdown_', ''); calls.push(task);
      let data;
      if (task === 'interpret') data = narrativeFor(sourceStory.narration, 'Borrador inicial');
      else if (task === 'evaluate') data = semanticReview;
      else if (task === 'narration-revision') data = narrativeFor(`${sourceStory.narration} De pronto.`, 'Borrador revisado');
      else throw new Error(`unexpected stage: ${task}`);
      return { data, usage: { tokensIn: 100, tokensOut: 100 }, model: 'markdown-revision-model', costEur: 0.01, cached: false };
    },
  };
  const result = await produceDocument({
    document: sourcePath, id: 'markdown-generated-revision', budget: 1, seconds: 75, allowSpend: true,
    acceptEditorialWarnings: true, planOnly: true, projectsDir: output, store,
  }, { provider, store, loadLibrary, produceCatalog: async () => { throw new Error('storyboard must not run after a failed generated-narration review'); } });
  assert.equal(result.status, 'needs_revision');
  assert.deepEqual(calls, ['interpret', 'evaluate', 'narration-revision', 'evaluate']);
  const projectDir = path.join(output, 'markdown-generated-revision');
  const savedNarrative = JSON.parse(fs.readFileSync(path.join(projectDir, 'narration.json'), 'utf8'));
  assert.ok(savedNarrative.narration.endsWith('De pronto.'));
  const evaluation = JSON.parse(fs.readFileSync(path.join(projectDir, 'evaluation.json'), 'utf8'));
  assert.equal(evaluation.productionGate.eligible, false);
  const trace = JSON.parse(fs.readFileSync(path.join(projectDir, 'editorial.json'), 'utf8'));
  assert.equal(trace.revisions.length, 1);
  assert.equal(trace.editorialAuthorization.status, 'denied');
  assert.equal(trace.editorialAuthorization.blockers[0].code, 'approved_narration_required');
});

function overrideFixture(label, { claims } = {}) {
  const sourceStory = mockReflejoDirection();
  const words = sourceStory.narration.split(/\s+/u);
  const quote = (from, to) => words.slice(from, to).join(' ');
  const document = path.join(TMP, `${label}.md`), projectsDir = path.join(TMP, `${label}-projects`);
  fs.writeFileSync(document, `## Parte 2: Está aprendiendo a ser yo\n\n### Narración aprobada\n${sourceStory.narration}\n`);
  const review = {
    verdict: 'revise', summary: 'Objeciones narrativas y factuales.',
    scores: Object.fromEntries(CRITERIA.map(c => [c, c === 'factualCare' ? 2 : c === 'originality' ? 3 : 4])),
    strengths: ['La progresión visual es clara.'],
    issues: [
      { criterion: 'causality', severity: 'blocking', quote: quote(25, 38), reason: 'La transición necesita causalidad.', suggestion: 'Aclararla.' },
      { criterion: 'factualCare', severity: 'blocking', quote: quote(2, 12), reason: 'Dato pendiente de fuente.', suggestion: 'Verificarlo.' },
    ],
  };
  const narrative = narrativeFor(sourceStory.narration, 'Título heredado');
  narrative.claims = claims ?? [
    { id: 'c1', text: quote(2, 12), sourceIds: [], needsVerification: true },
    { id: 'c2', text: 'Una paráfrasis que no aparece en la narración', sourceIds: [], needsVerification: false },
  ];
  const calls = [], store = localStore(path.join(TMP, `${label}-store`));
  const provider = {
    model: () => 'markdown-override-model', estimate: () => ({ eur: 0.01 }), isCached: () => false,
    async complete(request) {
      const task = request.schemaName.replace('markdown_', ''); calls.push(task);
      const data = task === 'interpret' ? narrative : task === 'evaluate' ? review : task === 'youtube-package' ? structuredClone(youtubePackage)
        : task === 'inventory' ? { resources: [] } : task === 'storyboard' ? structuredClone(sourceStory) : assert.fail(`unexpected stage ${task}`);
      return { data, usage: { tokensIn: 100, tokensOut: 100 }, model: 'markdown-override-model', costEur: 0.01, cached: false };
    },
  };
  const run = (extra = {}) => produceDocument({
    document, episode: 2, series: 'reflejo', id: label, budget: 1, allowSpend: true, planOnly: true, projectsDir, store, ...extra,
  }, { provider, store, loadLibrary, produceCatalog: async () => { throw new Error('planOnly must not render'); } });
  return { run, calls, dir: path.join(projectsDir, label), sourceStory };
}

test('editorial override produces a private review plan, keeps every warning and blocks publication on factual objections', async () => {
  const f = overrideFixture('override-approved');
  assert.equal((await f.run()).status, 'needs_revision');
  assert.deepEqual(f.calls, ['interpret', 'evaluate']);
  assert.equal((await f.run({ acceptEditorialWarnings: true })).status, 'needs_revision', 'factual objections are outside --accept-editorial-warnings');
  const result = await f.run({ editorialOverride: true });
  assert.equal(result.status, 'ready');
  assert.deepEqual(f.calls, ['interpret', 'evaluate', 'youtube-package', 'inventory', 'storyboard'], 'the cached review is not repeated');
  const evaluation = JSON.parse(fs.readFileSync(path.join(f.dir, 'evaluation.json'), 'utf8'));
  assert.equal(evaluation.passed, false, 'the critic verdict is not rewritten');
  assert.equal(evaluation.productionGate.basis, 'user-editorial-override');
  const trace = JSON.parse(fs.readFileSync(path.join(f.dir, 'editorial.json'), 'utf8'));
  const auth = trace.editorialAuthorization;
  assert.equal(auth.flag, '--editorial-override');
  assert.equal(auth.status, 'accepted');
  assert.equal(auth.publication.blocked, true);
  assert.ok(auth.authorizedAt);
  assert.ok(auth.acceptedWarnings.some(w => w.source === 'semantic_issue' && w.criterion === 'causality'));
  assert.ok(auth.acceptedWarnings.some(w => w.source === 'local_error' && w.code === 'claims'));
  assert.ok(auth.pendingFactual.some(w => w.source === 'local_error') && auth.pendingFactual.some(w => w.source === 'semantic_issue'));
  assert.equal(auth.pendingFactual.length, evaluation.semantic.issues.filter(i => i.criterion === 'factualCare').length
    + evaluation.local.errors.filter(e => e.code === 'factualCare').length + 1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.dir, 'narration.json'), 'utf8')).narration, f.sourceStory.narration);
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.dir, 'publication-block.json'), 'utf8')).blocked, true);
  await f.run({ editorialOverride: true });
  assert.equal(f.calls.length, 5, 'resuming repeats no paid stage');
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.dir, 'editorial.json'), 'utf8')).editorialAuthorization.authorizedAt, auth.authorizedAt);
});

test('editorial override cannot waive technical failures or apply to generated narration', async () => {
  const technical = {
    local: { passed: false, errors: [{ code: 'duration' }, { code: 'factualCare', quote: 'x' }], warnings: [] },
    semantic: { verdict: 'revise', scores: {}, issues: [] },
  };
  const assessment = assessEditorialOverride(technical);
  assert.equal(assessment.eligible, false);
  assert.deepEqual(assessment.blockers.map(b => b.error.code), ['duration']);
  assert.equal(assessEditorialOverride({ local: { passed: true, errors: [] }, semantic: null }).eligible, false);
  const generated = path.join(TMP, 'override-generated.md');
  fs.writeFileSync(generated, '# Historia por desarrollar\n\n### Instrucciones creativas\nCuenta un relato breve.\n');
  await assert.rejects(produceDocument({ document: generated, id: 'override-generated', budget: 1, dryRun: true, editorialOverride: true, projectsDir: path.join(TMP, 'override-generated-projects') }, {}),
    error => error.code === 'EDITORIAL_OVERRIDE_APPROVED_ONLY');
});

test('a publication block written by an editorial override cannot be forced past', async () => {
  const dir = path.join(TMP, 'blocked-publication');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'video.mp4'), 'not a real video');
  fs.writeFileSync(path.join(dir, 'publication-block.json'), JSON.stringify({ blocked: true, reason: 'editorial-override' }));
  const { publish } = require('../studio/youtube/publish');
  await assert.rejects(publish({ ref: path.join(dir, 'video.mp4'), force: true, metadata: { title: 'x' } }), error => error.code === 'YOUTUBE_PUBLICATION_BLOCKED');
  fs.rmSync(path.join(dir, 'publication-block.json'));
  await assert.rejects(publish({ ref: path.join(dir, 'video.mp4'), metadata: { title: 'x' } }), error => error.code !== 'YOUTUBE_PUBLICATION_BLOCKED');
});

test('Madrid definitive project resumes under the override reusing cached interpretation and review', {
  skip: !fs.existsSync(path.join(ROOT, 'projects', 'madrid-semaforos-definitivo')),
}, async () => {
  const projectsDir = path.join(TMP, 'madrid-override-projects'), dir = path.join(projectsDir, 'madrid-semaforos-definitivo');
  fs.cpSync(path.join(ROOT, 'projects', 'madrid-semaforos-definitivo'), dir, { recursive: true });
  const before = JSON.parse(fs.readFileSync(path.join(dir, 'editorial.json'), 'utf8')), requests = [];
  const store = localStore(path.join(TMP, 'madrid-override-store'));
  const provider = {
    model: () => 'gpt-6-luna', estimate: () => ({ eur: 0.01 }), isCached: () => true,
    async complete(request) {
      requests.push(request.schemaName);
      assert.equal(request.cacheOnly, true);
      throw Object.assign(new Error('intentional stop before any paid request'), { code: 'OPENAI_CACHE_MISS', billed: false });
    },
  };
  await assert.rejects(produceDocument({
    document: path.join(ROOT, 'editorial', 'historias', 'madrid-semaforos-definitivo.md'), id: 'madrid-semaforos-definitivo',
    budget: 1, offline: true, planOnly: true, editorialOverride: true, projectsDir, store,
  }, { provider, store, loadLibrary, loadCatalog }), error => error.code === 'OPENAI_CACHE_MISS');
  assert.deepEqual(requests, ['markdown_youtube-package'], 'interpretation and evaluation come from the cache');
  const after = JSON.parse(fs.readFileSync(path.join(dir, 'editorial.json'), 'utf8'));
  assert.deepEqual(after.stages.slice(0, before.stages.length), before.stages);
  assert.equal(after.editorialAuthorization.status, 'accepted');
  assert.equal(after.editorialAuthorization.publication.blocked, true);
  assert.ok(after.editorialAuthorization.acceptedWarnings.length > 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'evaluation.json'), 'utf8')).passed, false);
  assert.equal(store.list('costs').length, 0);
});

function storyboardRecoveryFixture(label, onStoryboard, { budget = 1, offline = false } = {}) {
  const story = mockReflejoDirection();
  const document = path.join(TMP, `${label}.md`), projectsDir = path.join(TMP, label);
  fs.writeFileSync(document, `# Prueba de recuperación\n\n### Narración aprobada\n${story.narration}\n`);
  const store = localStore(path.join(TMP, `${label}-store`)), requests = [];
  const model = 'storyboard-recovery-model';
  const provider = {
    id: 'mock-text', model: () => model, estimate: () => ({ eur: 0.01 }), isCached: () => offline,
    costOfUsage: () => 0.01,
    async complete(request) {
      requests.push(request);
      let data;
      if (request.schemaName === 'markdown_interpret') data = narrativeFor(story.narration);
      else if (request.schemaName === 'markdown_evaluate') data = {
        verdict: 'pass', summary: 'La historia es comprensible.',
        scores: Object.fromEntries(CRITERIA.map(c => [c, 4])), strengths: [], issues: [],
      };
      else if (request.schemaName === 'markdown_youtube-package') data = structuredClone(youtubePackage);
      else if (request.schemaName === 'markdown_inventory') data = { resources: [] };
      else return onStoryboard(request, story);
      return { data, usage: { tokensIn: 100, tokensOut: 100 }, model, costEur: offline ? 0 : 0.01, cached: offline };
    },
  };
  return {
    story, store, requests, provider,
    options: { document, id: label, budget, allowSpend: !offline, offline, planOnly: true, projectsDir, store },
    dependencies: { provider, store, loadLibrary, loadCatalog, produceCatalog: async () => { throw new Error('Tests must not render.'); } },
    dir: path.join(projectsDir, label),
  };
}
function truncatedResponse() {
  return Object.assign(new Error('Output truncated at the configured allowance.'), {
    code: 'OPENAI_OUTPUT_TRUNCATED', usage: { tokensIn: 100, tokensOut: 16000 },
    responseDetails: { status: 'incomplete', incompleteDetails: { reason: 'max_output_tokens' }, maxOutputTokens: 16000 },
  });
}

test('storyboard truncation receives one accounted compact retry and successful stages survive a token-limit change', async () => {
  const f = storyboardRecoveryFixture('storyboard-truncation-recovery', async (request, story) => {
    if (request.schemaName === 'markdown_storyboard') throw truncatedResponse();
    assert.equal(request.schemaName, 'markdown_storyboard-truncation-retry');
    assert.equal(request.maxOutputTokens, 32000);
    assert.match(JSON.parse(request.prompt).outputConstraint, /JSON compacto/u);
    return { data: structuredClone(story), usage: { tokensIn: 100, tokensOut: 5000 }, model: 'storyboard-recovery-model', costEur: 0.01, cached: false };
  });
  const result = await produceDocument(f.options, f.dependencies);
  assert.equal(result.status, 'ready');
  assert.equal(f.requests.filter(r => r.schemaName.startsWith('markdown_storyboard')).length, 2);
  const trace = JSON.parse(fs.readFileSync(path.join(f.dir, 'editorial.json'), 'utf8'));
  const failed = trace.stages.find(entry => entry.errorCode === 'OPENAI_OUTPUT_TRUNCATED');
  assert.ok(Math.abs(failed.costEur - 0.01) < 1e-12);
  assert.equal(failed.responseDetails.incompleteDetails.reason, 'max_output_tokens');
  assert.equal(f.store.list('costs').filter(row => row.outcome === 'failed').length, 1);
  const costsBefore = f.store.list('costs').length;
  f.requests.length = 0;
  await produceDocument({ ...f.options, storyboardMaxOutputTokens: 18000 }, f.dependencies);
  assert.equal(f.requests.length, 0, 'successful stage artifacts, including the compact retry, must not be billed again when only the limit changes');
  assert.equal(f.store.list('costs').length, costsBefore);
});

test('storyboard repair uses the full allowance and reuses a successful legacy 12000-token storyboard', async () => {
  let resuming = false;
  const f = storyboardRecoveryFixture('storyboard-legacy-repair', async (request, story) => {
    if (request.schemaName === 'markdown_storyboard') {
      const invalid = structuredClone(story);
      invalid.narration = 'Different narration.';
      return { data: invalid, usage: { tokensIn: 100, tokensOut: 4000 }, model: 'storyboard-recovery-model', costEur: 0.01, cached: false };
    }
    if (!resuming) {
      assert.equal(request.maxOutputTokens, 12000);
      throw Object.assign(new Error('legacy failed repair'), { code: 'OPENAI_INVALID_JSON', usage: { tokensIn: 100, tokensOut: 100 } });
    }
    assert.equal(request.maxOutputTokens, 32000, 'repairs and compact retries must use the configured allowance');
    if (request.schemaName === 'markdown_storyboard-repair') throw truncatedResponse();
    assert.equal(request.schemaName, 'markdown_storyboard-repair-truncation-retry');
    return { data: structuredClone(story), usage: { tokensIn: 100, tokensOut: 5000 }, model: 'storyboard-recovery-model', costEur: 0.01, cached: false };
  });
  await assert.rejects(produceDocument({ ...f.options, storyboardMaxOutputTokens: 12000 }, f.dependencies), error => error.code === 'OPENAI_INVALID_JSON');
  resuming = true;
  f.requests.length = 0;
  const resumed = await produceDocument(f.options, f.dependencies);
  assert.equal(resumed.status, 'ready');
  assert.deepEqual(f.requests.map(request => request.schemaName), ['markdown_storyboard-repair', 'markdown_storyboard-repair-truncation-retry']);
});

test('storyboard truncation retry stops at the remaining budget and records the failed call once', async () => {
  const f = storyboardRecoveryFixture('storyboard-truncation-budget', async () => { throw truncatedResponse(); }, { budget: 0.055 });
  await assert.rejects(produceDocument(f.options, f.dependencies), error => error.code === 'BUDGET_PROJECT_EXCEEDED');
  assert.equal(f.requests.filter(r => r.schemaName.startsWith('markdown_storyboard')).length, 1);
  assert.equal(f.store.list('costs').filter(row => row.outcome === 'failed').length, 1);
  assert.equal(f.store.list('costs').length, 5);
});

test('storyboard invalid JSON is not mistaken for truncation and the compact retry is bounded', async () => {
  const invalid = storyboardRecoveryFixture('storyboard-invalid-json', async () => {
    throw Object.assign(new Error('Completed response has invalid JSON.'), { code: 'OPENAI_INVALID_JSON', usage: { tokensIn: 10, tokensOut: 20 } });
  });
  await assert.rejects(produceDocument(invalid.options, invalid.dependencies), error => error.code === 'OPENAI_INVALID_JSON');
  assert.equal(invalid.requests.filter(r => r.schemaName.startsWith('markdown_storyboard')).length, 1);
  const repeated = storyboardRecoveryFixture('storyboard-truncation-bounded', async () => { throw truncatedResponse(); });
  await assert.rejects(produceDocument(repeated.options, repeated.dependencies), error => error.code === 'OPENAI_OUTPUT_TRUNCATED');
  assert.equal(repeated.requests.filter(r => r.schemaName.startsWith('markdown_storyboard')).length, 2);
  repeated.requests.length = 0;
  await assert.rejects(produceDocument(repeated.options, repeated.dependencies), error => error.code === 'OPENAI_OUTPUT_TRUNCATED');
  assert.equal(repeated.requests.length, 0, 'resuming cannot silently repeat the same already-billed truncated requests');
});

test('storyboard offline truncation cannot authorize a paid retry', async () => {
  const f = storyboardRecoveryFixture('storyboard-truncation-offline', async request => {
    assert.equal(request.cacheOnly, true);
    if (request.schemaName === 'markdown_storyboard') throw truncatedResponse();
    throw Object.assign(new Error('Retry not cached.'), { code: 'OPENAI_CACHE_MISS', billed: false });
  }, { offline: true });
  await assert.rejects(produceDocument(f.options, f.dependencies), error => error.code === 'OPENAI_CACHE_MISS');
  assert.ok(f.requests.every(request => request.cacheOnly));
  assert.equal(f.store.list('costs').length, 0);
});

test('storyboard local errors block inventory and voice without regenerating direction', async () => {
  const f=storyboardRecoveryFixture('storyboard-local-invalid',async (request,story)=>{
    const data=structuredClone(story);
    data.scenes[0].actions[0].action='teleport';
    return {data,usage:{tokensIn:100,tokensOut:100},model:'storyboard-recovery-model',costEur:.01,cached:false};
  });
  const mock=f.provider.complete;
  f.provider.complete=async request=>{
    const response=await mock(request);
    if(request.schemaName==='markdown_inventory') response.data.resources.push({
      kind:'objects',id:'pending-clock',description:'Test inventory',shape:'clock',palette:['#112233','#445566'],
      height:100,set:false,assetFormat:'png',imagePrompt:'A clock isolated on transparent background.',
      transparent:true,anchor:{x:.5,y:1},elements:[],
    });
    return response;
  };
  f.dependencies.registerResources=()=>assert.fail('preflight must precede registration');
  await assert.rejects(produceDocument(f.options,f.dependencies),e=>e.code==='CATALOG_PREFLIGHT');
  assert.deepEqual(f.requests.filter(r=>r.schemaName.includes('storyboard')).map(r=>r.schemaName),['markdown_storyboard']);
  assert.match(fs.readFileSync(path.join(f.dir,'preflight.json'),'utf8'),/actions\/0\/action/);
});

test('storyboard existing v3 project resumes from completed repair without network', {
  skip: !fs.existsSync(path.join(ROOT, 'projects', 'reflejo-parte-2-autonomo-v3')),
}, async () => {
  const sourceDir = path.join(ROOT, 'projects', 'reflejo-parte-2-autonomo-v3');
  const projectsDir = path.join(TMP, 'v3-resume-projects'), dir = path.join(projectsDir, 'reflejo-parte-2-autonomo-v3');
  fs.cpSync(sourceDir, dir, { recursive: true });
  const traceBefore = JSON.parse(fs.readFileSync(path.join(dir, 'editorial.json'), 'utf8'));
  const source = traceBefore.document.path.split('/').join(path.sep), requests = [];
  const store = localStore(path.join(TMP, 'v3-resume-store'));
  const provider = {
    id: 'mock-text', model: () => 'gpt-6-luna', estimate: () => ({ eur: 0.01 }), isCached: () => true,
    async complete(request) {
      requests.push(request);
      assert.equal(request.schemaName, 'markdown_storyboard-repair');
      assert.equal(request.maxOutputTokens, 16000);
      assert.equal(request.cacheOnly, true);
      throw Object.assign(new Error('intentional test stop before any paid request'), { code: 'OPENAI_CACHE_MISS', billed: false });
    },
  };
  const result=await produceDocument({
    document: path.join(ROOT, source), episode: 2, series: 'reflejo', id: 'reflejo-parte-2-autonomo-v3',
    budget: 1, offline: true, planOnly: true, acceptEditorialWarnings: true, projectsDir, store,
  }, { provider, store, loadLibrary, loadCatalog });
  assert.equal(result.status,'ready');
  assert.equal(result.words,95);
  assert.equal(result.costEur,0);
  assert.equal(requests.length,0);
  const traceAfter = JSON.parse(fs.readFileSync(path.join(dir, 'editorial.json'), 'utf8'));
  assert.equal(traceAfter.stages.length, traceBefore.stages.length);
  assert.deepEqual(traceAfter.stages.slice(0, traceBefore.stages.length), traceBefore.stages);
  assert.equal(store.list('costs').length, 0);
});

test('generated resources are built only from safe SVG primitives and appear in the catalog overlay', () => {
  const root = path.join(TMP, 'generated-catalog');
  const result = registerGeneratedResources([{
    kind: 'objects', id: 'safe-generated-book', description: 'A small book', shape: 'book',
    palette: ['#112233', '#445566', '#778899'], height: 120, set: false,
  }], { root });
  const svg = fs.readFileSync(path.join(root, 'assets', 'safe-generated-book.svg'), 'utf8');
  assert.match(svg, /<svg/u);
  assert.doesNotMatch(svg, /<script|foreignObject|<image|href=/iu);
  assert.ok(result.catalog.data.objects['safe-generated-book']);
  assert.ok(result.catalog.assets['objects:safe-generated-book']);
  assert.throws(() => registerGeneratedResources([{
    kind: 'objects', id: '../unsafe', description: 'x', shape: 'book', palette: ['#112233', '#445566'], height: 120, set: false,
  }], { root }), e => e.code === 'CATALOG_RESOURCE_INVALID');
});

test('YouTube utilities score hooks, lint title pairs, and keep actual analytics data distinct', () => {
  assert.equal(scoreHook('El espejo guarda una fecha que nadie esperaba.').caveat.includes('no predice'), true);
  assert.ok(lintTitle('La fecha oculta del espejo', '¿QUIÉN?').score > 0);
  const retention = parseRetentionCsv(['position,retention', '0,100', '10,90', '20,75', '30,60', '40,58', '50,54', '60,45', '70,42', '80,30'].join('\n'));
  assert.equal(retention.status, 'measured-user-data');
  assert.equal(retention.hookLeakPercent, 10);
  const channel = analyzeChannelData({ videos: [{ title: 'El secreto del espejo', thumbnailText: '¿QUIÉN?', views: 1200, ctr: 4.2 }] });
  const report = analyzeYoutubePackage({ narration: 'El espejo guarda un cuaderno y revela un secreto.' }, youtubePackage, { retention, channel });
  assert.equal(report.evidence.retention.status, 'measured-user-data');
  assert.equal(report.evidence.audienceAnalysis, 'user-provided-channel-data');
  assert.deepEqual(report.evidence.observedMetrics.map(x => x.metric), ['views', 'ctr']);
  assert.throws(() => parseRetentionCsv('position,retention\n0,100\n1,90'), e => e.code === 'YOUTUBE_RETENTION_INVALID');
});

test('two different missing-asset inventories register safe SVG and simulated PNG assets for the existing renderer', async () => {
  const baseStory = JSON.parse(fs.readFileSync(path.join(ROOT, 'projects', 'reflejo-parte-2-hd', 'catalog-storyboard.json'), 'utf8'));
  const stories = [
    { id: 'mystery', env: 'mystery-room-generated', object: 'evidence-card-generated', objectFormat: 'svg', envFormat: 'png' },
    { id: 'science', env: 'deep-sea-generated', object: 'sample-jar-generated', objectFormat: 'png', envFormat: 'svg' },
  ];
  for (const story of stories) {
    const root = path.join(TMP, `generated-${story.id}`);
    const resources = [
      { kind: 'environments', id: story.env, description: `${story.id} setting`, shape: 'room', palette: ['#112233', '#445566'], height: 240, set: true, assetFormat: story.envFormat, imagePrompt: story.envFormat === 'png' ? `A detailed ${story.id} environment, empty, vertical composition.` : '', transparent: false, anchor: { x: 0.5, y: 0.5 }, elements: [{ type: 'rect', x: 0.1, y: 0.1, width: 0.8, height: 0.8, fill: '#112233', stroke: '#445566', strokeWidth: 0.01, opacity: 1 }] },
      { kind: 'objects', id: story.object, description: `${story.id} prop`, shape: 'book', palette: ['#112233', '#445566'], height: 105, set: false, assetFormat: story.objectFormat, imagePrompt: story.objectFormat === 'png' ? `An isolated ${story.id} artifact with transparent background.` : '', transparent: story.objectFormat === 'png', anchor: { x: 0.5, y: 0.6 }, elements: [{ type: 'rect', x: 0.15, y: 0.1, width: 0.7, height: 0.8, fill: '#112233', stroke: '#445566', strokeWidth: 0.02, opacity: 1 }] },
    ];
    let simulatedImageCalls = 0;
    const registered = await registerInventoryResources(resources, {
      root,
      generateImage: async resource => {
        simulatedImageCalls++;
        const canvas = createCanvas(64, 64), ctx = canvas.getContext('2d');
        if (resource.kind === 'objects') {
          ctx.fillStyle = '#cc8844';
          ctx.fillRect(16, 8, 32, 48);
          return { bytes: canvas.toBuffer('image/png'), transparent: true, cached: false, costEur: 0 };
        }
        ctx.fillStyle = '#202040';
        ctx.fillRect(0, 0, 64, 64);
        return { bytes: canvas.toBuffer('image/png'), transparent: false, cached: false, costEur: 0 };
      },
    });
    assert.ok(registered.catalog.data.environments[story.env]);
    assert.ok(registered.catalog.data.objects[story.object]);
    const storyboard = structuredClone(baseStory);
    for (const scene of storyboard.scenes) scene.environment = story.env;
    const { validateStory } = require('../studio/catalog/compiler');
    assert.equal(validateStory(storyboard, { catalog: registered.catalog }).valid, true);
    assert.equal(simulatedImageCalls, Number(story.envFormat === 'png') + Number(story.objectFormat === 'png'));
    assert.ok(registered.created.length === 2);
  }
});

test('sprite-sheet extraction preserves aligned pivots and rejects empty cells', async () => {
  const canvas = createCanvas(64, 32), ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(4, 4, 8, 20);
  ctx.fillRect(36, 4, 8, 20);
  const output = path.join(TMP, 'sprite-extract');
  const result = await extractSpriteSheet(canvas.toBuffer('image/png'), { outputDir: output, rows: 1, columns: 2, prefix: 'pose' });
  assert.equal(result.frames.length, 2);
  assert.deepEqual(result.frames.map(frame => frame.pivot), [{ x: 0.5, y: 1 }, { x: 0.5, y: 1 }]);
  const empty = createCanvas(32, 16), emptyContext = empty.getContext('2d');
  emptyContext.fillStyle = '#fff'; emptyContext.fillRect(2, 2, 8, 8);
  await assert.rejects(extractSpriteSheet(empty.toBuffer('image/png'), { outputDir: path.join(TMP, 'sprite-empty'), rows: 1, columns: 2, prefix: 'pose' }), e => e.code === 'CATALOG_SPRITE_EMPTY');
});
