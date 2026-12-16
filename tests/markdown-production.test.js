'use strict';
process.env.STUDIO_STORE_DRIVER = 'local';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { ROOT } = require('../studio/core/fsx');
const { tokens } = require('../studio/catalog/compiler');
const { parseMarkdownDocument } = require('../studio/editorial/markdown');
const { produceDocument } = require('../studio/editorial/markdown-produce');
const { loadLibrary } = require('../studio/editorial/library');
const { CRITERIA } = require('../studio/editorial/schemas');
const { localStore } = require('../studio/store');
const { registerGeneratedResources } = require('../studio/catalog/generated-assets');
const { loadCatalog } = require('../studio/catalog');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'markdown-production-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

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
  assert.equal(parsed.narration, 'Esta narración conserva las palabras aprobadas.');
  assert.match(parsed.instructions, /Plano cenital/u);
  assert.throws(() => parseMarkdownDocument('## Episodio 1: Uno\nx', { episode: 2 }), e => e.code === 'DOCUMENT_EPISODE');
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
  assert.ok(Math.abs(result.estimateEur - 0.23) < 0.0001);
  assert.equal(calls, 0);
  assert.equal(fs.existsSync(path.join(TMP, 'projects', 'markdown-dry-run')), false);
});

test('approved Markdown runs editorial and catalog stages with continuity, without changing its narration', async () => {
  const sourceStory = JSON.parse(fs.readFileSync(path.join(ROOT, 'projects', 'reflejo-parte-2-hd', 'catalog-storyboard.json'), 'utf8'));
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
      else if (task === 'inventory') data = { resources: [] };
      else if (task === 'storyboard' || task === 'storyboard-repair') {
        data = structuredClone(sourceStory);
        if (task === 'storyboard') data.scenes[0].actions[0].action = 'teleport';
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
  assert.deepEqual(calls, ['interpret', 'evaluate', 'inventory', 'storyboard', 'storyboard-repair']);
  assert.equal(prompts.find(p => p.task === 'direct_catalog_storyboard_v2').continuity.previous.id, 'reflejo-parte-1-hd');
  const saved = JSON.parse(fs.readFileSync(path.join(output, 'markdown-reflejo-test', 'narration.json'), 'utf8'));
  assert.equal(saved.narration, sourceStory.narration);
  const trace = JSON.parse(fs.readFileSync(path.join(output, 'markdown-reflejo-test', 'editorial.json'), 'utf8'));
  assert.equal(trace.status, 'ready');
  assert.deepEqual(trace.stages.map(s => [s.stage, s.status]), [
    ['interpret', 'succeeded'], ['evaluate', 'succeeded'], ['inventory', 'succeeded'],
    ['storyboard', 'failed'], ['storyboard-repair', 'succeeded'],
  ]);
  assert.equal(result.words, tokens(sourceStory.narration).length);

  let offlineProviderCalls = 0;
  await assert.rejects(produceDocument({
    document: sourcePath, episode: 2, series: 'reflejo', id: 'markdown-reflejo-test',
    budget: 1, offline: true, planOnly: true, projectsDir: output, store,
  }, {
    provider: {
      model: () => 'markdown-mock-model', estimate: () => ({ eur: 0.01 }), isCached: () => false,
      complete: async () => { offlineProviderCalls++; throw new Error('offline cache miss must not call a provider'); },
    },
    store, loadLibrary, produceCatalog: async () => { throw new Error('planOnly must not produce audiovisual media'); },
  }), error => error.code === 'BUDGET_SPEND_NOT_ALLOWED');
  assert.equal(offlineProviderCalls, 0);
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
