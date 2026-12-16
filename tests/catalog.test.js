'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { validateStory, compileStory, tokens } = require('../studio/catalog/compiler');
const { produceCatalog } = require('../studio/catalog/produce');

const story = () => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'projects', 'egypt-catalog-demo', 'storyboard.json'), 'utf8'));

test('catalog: the second demo story satisfies the scene contract with 2+ characters and 3+ scenarios', () => {
  const s = story();
  validateStory(s);
  assert.ok(new Set(s.scenes.flatMap(x => x.actors.map(a => a.character ?? a.id))).size >= 2);
  assert.ok(new Set(s.scenes.map(x => x.environment)).size >= 3);
});

test('catalog: unknown actions and scenarios are refused before any render or spend', async () => {
  const bad = story(); bad.scenes[0].actions[0].action = 'teleport';
  assert.throws(() => validateStory(bad), e => e.code === 'CATALOG_CONTRACT' && /actions\/0\/action/.test(e.message));
  const noEnv = story(); noEnv.scenes[0].environment = 'moon-base';
  assert.throws(() => validateStory(noEnv), e => e.code === 'CATALOG_CONTRACT');
  await assert.rejects(produceCatalog({ story: bad, id: 'catalog-test-rejected', budget: 0, dryRun: true }), e => e.code === 'CATALOG_CONTRACT');
});

test('catalog: offline mode can never authorize spending', async () => {
  await assert.rejects(produceCatalog({ story: story(), id: 'catalog-test-offline', budget: 0, offline: true, allowSpend: true, dryRun: true }), e => e.code === 'CATALOG_USAGE');
});

const directed = () => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'projects', 'catalog-directed-demo', 'storyboard.json'), 'utf8'));
const timing = s => { const words = tokens(s.narration).map((w, i) => ({ text: w, start: i * 0.4, end: i * 0.4 + 0.35 })); return { words, duration: words.length * 0.4 + 0.5, audio: 'a.wav' }; };

test('catalog v2: the directed demo is valid and every direction lint rejects its violation', () => {
  validateStory(directed());
  const cases = [
    ['CATALOG_SHOTS', s => { s.scenes[0].shots[1].type = 'wide'; s.scenes[0].shots[0].type = 'wide'; s.scenes[0].shots[2].type = 'wide'; s.scenes[1].shots.forEach(x => { x.type = 'wide'; }); s.scenes[2].shots.forEach(x => { x.type = 'wide'; }); }],
    ['CATALOG_REPETITION', s => { Object.assign(s.scenes[0].shots[1], { type: 'wide', focus: [] }); }],
    ['CATALOG_COMPOSITION', s => { s.scenes[0].objects[0].support = 'air'; }],
    ['CATALOG_INTERACTION', s => { s.scenes[0].actions[2].target = 'nora'; }],
    ['CATALOG_LABEL', s => { s.scenes[0].labels[0].text = 'EL SECRETO DE LAS MOMIAS'; }],
    ['CATALOG_MEANING', s => { s.scenes[1].actions[0].illustrates = { fromWord: 14, toWord: 31 }; }],
    ['CATALOG_STATIC', s => { s.scenes[1].actions = s.scenes[1].actions.filter(a => a.target !== 'sami' || a.action === 'express'); }],
    ['CATALOG_DIAGRAM', s => { s.scenes[1].diagrams[0].nodes.forEach(n => { delete n.level; n.level = null; }); }],
  ];
  for (const [code, mutate] of cases) {
    const s = directed(); mutate(s);
    assert.throws(() => validateStory(s), e => e.code === code, `${code} should be raised`);
  }
});

test('catalog v2: compiling yields camera cuts, outfits, held objects and screen-space diagrams', () => {
  const s = directed(), spec = compileStory(s, timing(s));
  assert.ok(spec.camera.zoom.length >= 2 * s.scenes.flatMap(x => x.shots).length);
  assert.ok(new Set(spec.resolvedShots.map(x => x.type)).size >= 3);
  const nora = spec.layers.find(l => l.id === 'laboratorio-nora'), jar = spec.layers.find(l => l.id === 'laboratorio-vasija');
  assert.ok(nora.accessories.includes('lab-coat'));
  assert.ok(Array.isArray(jar.x) && jar.x.length > 10, 'take/place must be sampled into position keys');
  assert.ok(spec.layers.filter(l => l.type === 'diagram').every(l => l.screen === true));
  const base = spec.layers.find(l => l.id === 'taller-lino');
  assert.ok(base.y[0][1] < spec.layers.find(l => l.id === 'taller-caja').y, 'an object on a surface rests above its support');
});

test('catalog v2: the references record the technical-only demo and keep the approved one positive', () => {
  const dir = path.join(__dirname, '..', 'editorial', 'visual-references', 'catalog-demo-v1-technical-only'), m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  assert.equal(m.verdict.technical, 'valid');
  assert.equal(m.verdict.creative, 'insufficient');
  assert.equal(m.positiveReference, 'plotrush-approved-v1');
});

