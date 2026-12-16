'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), os = require('os');
const { ROOT, hashValue, sha256File } = require('../studio/core/fsx');
const TMP = fs.mkdtempSync(path.join(ROOT, 'tmp', 'editorial-av-test-'));
process.env.STUDIO_STORE_DRIVER = 'local';process.env.STUDIO_STORE_DIR = path.join(TMP, 'store');
const originalFetch = global.fetch;global.fetch = async () => { throw new Error('All external requests are forbidden'); };
test.after(() => { global.fetch = originalFetch; assert.ok(path.resolve(TMP).startsWith(path.join(ROOT, 'tmp') + path.sep));fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
const { buildScene } = require('../studio/animation/director');
const { createAnimator } = require('../studio/animation/render');
const { captionPages } = require('../studio/integrations/givemotion/captions');
const { checkComposition } = require('../studio/integrations/givemotion/composition');
const { actingAt, solveTwoBone } = require('../studio/integrations/schu/acting');
const { continuousTimeline } = require('../studio/core/continuous-narration');
const tts = require('../studio/steps/tts-synthesize');
const { CRITERIA } = require('../studio/editorial/schemas');
const { loadLibrary } = require('../studio/editorial/library');
const { reviewLocal, combineReview } = require('../studio/editorial/review');
const word = (text, start, scene = 0) => ({ text, start, end: start + 0.18, scene });
const p = extra => ({ format: { width: 540, height: 960, fps: 30 }, characters: [], narration: { provider: 'tts', tts: { engine: 'elevenlabs', voiceId: 'exampleVoice000000', modelId: 'eleven_v4', mode: 'continuous', rate: 1, fit: 'natural', leadIn: 0.08, tail: 0.12, performance: { continuity: true } } }, timing: { mode: 'narration', minSceneDuration: 0, endPadding: 0 }, scenes: [{ id: 'a', narration: { text: 'La Tierra', delivery: { emotion: 'curious', intonation: 'suspended', pause: 'long', emphasis: [] } } }, { id: 'b', narration: { text: 'sigue girando.' } }], ...extra });
const take = { audio: 'existing-recording.mp3', duration: 2, words: ['La', 'Tierra', 'sigue', 'girando.'].map((text, i) => ({ text, offset: i * 0.4, duration: 0.25 })) };

test('upstream sources and licences remain byte-identical to reviewed commits', () => {
  const base = path.join(ROOT, 'studio/integrations/vendor'), provenance = JSON.parse(fs.readFileSync(path.join(base, 'provenance.json')));
  assert.equal(provenance.packages.length, 3);
  for (const pkg of provenance.packages) { assert.equal(pkg.license, 'MIT'); for (const f of pkg.files) assert.equal(sha256File(path.join(base, pkg.name, f.path)), f.sha256); }
});

test('the v2 rejection is permanent and points to intact original assets; changing id cannot bypass it', () => {
  const lib = loadLibrary(), ref = lib.entries.find(e => e.id === 'la-vida-recordada-v2');
  assert.equal(ref.review.authority, 'user');assert.equal(ref.review.permanent, true);
  assert.equal(sha256File(path.join(ROOT, ref.origin.file)), ref.origin.sha256);
  assert.ok(reviewLocal({ ...ref.document }, { library: { ...lib, selected: [] } }).errors.some(e => e.code === 'known_rejection'));
});

test('perfect coherence cannot compensate for weak entertainment, curiosity, originality or ending', () => {
  const lib = loadLibrary(), doc = lib.entries.find(e => e.quality === 'approved').document;
  const local = reviewLocal(doc, { library: lib, blind: true });assert.equal(local.passed, true);
  const semantic = { verdict: 'pass', summary: 'Coherente.', scores: Object.fromEntries(CRITERIA.map(c => [c, 5])), strengths: ['La solución tiene consecuencias.'], issues: [] };
  for (const c of ['entertainment', 'curiosity', 'originality', 'endingQuality']) {
    const result = combineReview(doc, local, { ...semantic, scores: { ...semantic.scores, [c]: 3 } }, { referenceHash: lib.fingerprint, reviewedAt: new Date().toISOString() });assert.equal(result.passed, false, c);
  }
});

test('visual scene fragmentation does not change the continuous TTS request or add performance pauses', () => {
  const project = p(), changed = p({ scenes: [{ id: 'x', narration: { text: 'La' } }, { id: 'y', narration: { text: 'Tierra sigue' } }, { id: 'z', narration: { text: 'girando.' } }] });
  const a = tts.key({ project }).requests, b = tts.key({ project: changed }).requests;
  assert.equal(a.length, 1);assert.deepEqual(a, b);assert.equal(a[0].text, 'La Tierra sigue girando.');assert.ok(!a[0].text.includes('['));assert.ok(!a[0].text.includes('…'));
  const legacy = p();delete legacy.narration.tts.mode;assert.equal(tts.key({ project: legacy }).requests.length, 2);
});

test('continuous alignment adds padding once and leaves the same voice timing across different cuts', () => {
  const a = continuousTimeline(p(), take), b = continuousTimeline(p({ scenes: [{ id: 'x', narration: { text: 'La' } }, { id: 'y', narration: { text: 'Tierra sigue' } }, { id: 'z', narration: { text: 'girando.' } }] }), take);
  assert.equal(a.duration, 2.2);assert.equal(a.addedScenePadding, 0);assert.equal(a.scenes[1].start, 0.88);
  assert.deepEqual(a.words.map(({ scene, ...w }) => w), b.words.map(({ scene, ...w }) => w));assert.equal(a.recording.audio, take.audio);assert.equal(a.scenes.at(-1).end, a.duration);
});

test('continuous narration rejects missing, mismatched and out-of-range word alignments', () => {
  for (const bad of [{ ...take, words: take.words.slice(1) }, { ...take, words: [{ ...take.words[0], text: 'Otra' }, ...take.words.slice(1)] }, { ...take, duration: 0.3 }]) assert.throws(() => continuousTimeline(p(), bad), { code: 'NARRATION_ALIGNMENT' });
});

test('continuous narration refuses a multi-voice project before contacting a provider', () => {
  const project = p();project.scenes[1].narration.voice = 'differentVoice0000';assert.throws(() => tts.key({ project }), { code: 'TTS_MULTIPLE_VOICES' });
});

test('lights are bounded to their own shot and absent in the following shot or before they start', () => {
  const scene = buildScene({ backgrounds: { a: 'unused.png' }, characters: {}, shots: [{ scene: 'a', background: 'a', effect: 'glow' }, { scene: 'b', background: 'a', effect: 'none' }, { scene: 'c', background: 'a', effect: 'glow' }] }, { duration: 6, scenes: [{ id: 'a', start: 0, end: 2 }, { id: 'b', start: 2, end: 4 }, { id: 'c', start: 4, end: 6 }] });
  const active = time => scene.layers.filter(l => l.type === 'light' && time >= l.from && time < l.to);
  assert.equal(active(0).length, 1);assert.equal(active(3).length, 0);assert.equal(active(4).length, 1);assert.equal(active(6).length, 0);
  assert.ok(active(1).every(l => l.color === '#ffffff'));
});

test('minimal profile never overlays lights, vignette or particles on a plate', () => {
  const scene = buildScene({ visualProfile: 'minimal-cartoon-v1', backgrounds: { a: 'unused.png' }, characters: {}, shots: [{ scene: 'a', background: 'a', effect: 'glow' }] }, { duration: 2, scenes: [{ id: 'a', start: 0, end: 2 }] });
  assert.ok(!scene.layers.some(l => ['light', 'vignette', 'particles'].includes(l.type)));
});

test('balanced caption pages preserve every word, avoid an orphan and can cross visual cuts', () => {
  const words = ['Un', 'relato', 'avanza', 'cuando', 'cambia', 'algo', 'concreto.'].map((t, i) => word(t, i * 0.2, i < 2 ? 0 : 1));
  const pages = captionPages(words, { maxWords: 3 });assert.deepEqual(pages.flatMap(p => p.words), words);assert.ok(pages.every(p => p.words.length >= 2 && p.words.length <= 3));
  assert.ok(captionPages(words.slice(0, 3), { maxWords: 3 })[0].words.some(w => w.scene === 1));
  assert.throws(() => captionPages([word('fuera', 3), word('de orden', 1)]), { code: 'CAPTION_TIMING' });
});

test('composition checks detect unsafe titles and captions covering the protagonist', () => {
  assert.equal(checkComposition([{ id: 'title', x: 40, y: 120, width: 400, height: 100 }], 540, 960).passed, true);
  assert.equal(checkComposition([{ id: 'title', x: 0, y: 0, width: 600, height: 300 }], 540, 960).passed, false);
  assert.ok(checkComposition([{ id: 'actor', role: 'subject', x: 100, y: 300, width: 160, height: 200 }, { id: 'captions', role: 'captions', x: 80, y: 450, width: 200, height: 50 }], 540, 960).problems.some(p => p.code === 'CAPTION_OCCLUSION'));
});

test('Schu two-bone port reaches targets, supports both bends and handles unreachable targets', () => {
  for (const bend of [-1, 1]) { const solution = solveTwoBone([0, 0], [1, 1], 1, 1, bend), a = solution.direction * Math.PI / 180, b = (solution.direction + solution.bend) * Math.PI / 180;assert.equal(solution.reached, true);assert.ok(Math.abs(Math.cos(a) + Math.cos(b) - 1) < 1e-8);assert.ok(Math.abs(Math.sin(a) + Math.sin(b) - 1) < 1e-8); }
  assert.equal(solveTwoBone([0, 0], [4, 0], 1, 1).reached, false);assert.throws(() => solveTwoBone([0, 0], [1, 1], 0, 1));
});

test('acting interpolates articulated poses and allows a facial expression independently of the gesture', () => {
  const cues = [{ at: 0, pose: 'stand', expression: 'neutral' }, { at: 1, pose: 'pointing', expression: 'surprised', transition: 0.4 }];
  const initial = actingAt(cues, 1), middle = actingAt(cues, 1.15), final = actingAt(cues, 2);
  assert.equal(initial.angles.arm_left, 0);assert.ok(middle.angles.arm_left > 0 && middle.angles.arm_left < 82);assert.equal(final.angles.arm_left, 82);assert.equal(final.expression, 'surprised');
  assert.equal(actingAt([{ at: 0, pose: 'thinking', expression: 'happy', transition: 0 }], 0).angles.arm_left, 110);
});

test('the character renderer paints different poses deterministically without generated images', async () => {
  const spec = { version: 1, duration: 3, fps: 30, size: { width: 270, height: 480 }, assets: {}, layers: [{ id: 'flat', type: 'fill', color: '#ffffff' }, { id: 'actor', type: 'character', x: 135, y: 350, cues: [{ at: 0, pose: 'waving', expression: 'happy' }, { at: 1.5, pose: 'thinking', expression: 'thinking' }] }] };
  const an = await createAnimator(spec);an.frame(0.7);const a = hashValue([...an.pixels()]);an.frame(2.2);const b = hashValue([...an.pixels()]);an.frame(0.7);assert.equal(hashValue([...an.pixels()]), a);assert.notEqual(a, b);
});

test('dynamic ASS captions escape untrusted text and span scene cuts without guessing word timings', () => {
  const project = require('../studio/project/load').loadProject('tierra-cinematica');project.captions = { ...project.captions, mode: 'dynamic', groupSize: 3, style: { font: 'Arial', size: 40 } };
  const text = ['Mira', 'esto{\\pos(0,0)}', 'bien.'];const timeline = { duration: 2, scenes: [{ start: 0, end: 0.3 }, { start: 0.3, end: 2 }], words: text.map((t, i) => word(t, i * 0.3, i ? 1 : 0)) };
  const captions = require('../studio/steps/captions-build').buildCaptions(project, timeline);assert.equal(captions.events, 1);assert.ok(captions.ass.includes('\\t(0,100,'));assert.ok(!captions.ass.includes('esto{\\pos(0,0)}'));assert.ok(captions.srt.includes(text.join(' ')));
  assert.equal((captions.ass.match(/Dialogue:/g) ?? []).length, 3, 'every word, including the last, has a measured event');
});

test('Motion Canvas export is isolated, preserves originals and rejects unsupported effects explicitly', () => {
  const backends = require('../studio/animation/backends');assert.equal(backends.getBackend().id, 'layers');
  const spec = { version: 1, id: 'native', duration: 1, fps: 10, size: { width: 270, height: 480 }, assets: {}, layers: [{ id: 'paper', type: 'fill', color: '#ffffff' }] };
  const out = path.join(TMP, 'motion-canvas');const result = backends.getBackend('motion-canvas').exportProject(spec, { output: out });assert.equal(result.rendered, false);assert.equal(result.dependenciesInstalled, false);assert.ok(fs.existsSync(path.join(out, 'src/scene.tsx')));assert.ok(!fs.existsSync(path.join(out, 'node_modules')));
  assert.throws(() => backends.getBackend('motion-canvas').exportProject({ ...spec, layers: [{ id: 'light', type: 'light' }] }, { output: path.join(TMP, 'unsupported') }), { code: 'MOTION_CANVAS_UNSUPPORTED' });
  assert.throws(() => backends.getBackend('motion-canvas').exportProject(spec, { output: out }), { code: 'MOTION_CANVAS_OUTPUT' });
});

test('the local CLI cannot authorize API spending', async () => {
  const cli = require('../studio/editorial/local-cli');await assert.rejects(() => cli.runLocalEditorial({ positional: ['editorial', 'demo'], flags: { 'allow-spend': true } }), { code: 'CLI_USAGE' });
});
