'use strict';
// Automatic production, scene-driven: storyboard plan -> one illustration per beat -> layered project. All HTTP is mocked; no full video is rendered.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { createCanvas } = require('@napi-rs/canvas');

process.env.STUDIO_STORE_DRIVER = 'local';
const KEY = `fake-key-${crypto.randomBytes(6).toString('hex')}`;
process.env.OPENAI_API_KEY = KEY;
process.env.OPENAI_TEXT_MODEL = 'text-test-model';
process.env.OPENAI_IMAGE_MODEL = 'gpt-image-test';

const { openaiText, openaiImage } = require('../studio/providers/openai');
const { loadConfig } = require('../studio/config');
const { localStore } = require('../studio/store');
const { ROOT, readJson, ensureDir } = require('../studio/core/fsx');
const { produce, checkPlan, normalizePlan, illustrationPrompt, allocateQuality, SHOT_TYPES } = require('../studio/ai/produce');
const { buildScene } = require('../studio/animation/director');
const { compileScene, renderStill, cameraAt } = require('../studio/animation/render');
const { loadProject, validateProject } = require('../studio/project/load');
const { plan: workflowPlan } = require('../studio/orchestrator');

const pricing = loadConfig().pricing, savedPricing = { ...pricing };
Object.assign(pricing, {
  elevenlabs: 0.0002,
  'openai-text': { inputPerMTokEur: 2, cachedInputPerMTokEur: 0.5, outputPerMTokEur: 8 },
  'openai-image': { textInputPerMTokEur: 5, imageInputPerMTokEur: 8, imageOutputPerMTokEur: 30, outputTokensEstimate: { low: { '1024x1536': 600 }, medium: { '1024x1536': 2400 }, high: { '1024x1536': 7000 } } },
});

const canvas = createCanvas(64, 96), g = canvas.getContext('2d');
g.fillStyle = '#e07a5f'; g.fillRect(8, 8, 48, 80);
const PNG = canvas.toBuffer('image/png');
const CACHE_KINDS = ['llm', 'openai-image'].map(k => path.join(ROOT, '.studio', 'cache', k));
const snapshot = () => CACHE_KINDS.flatMap(d => (fs.existsSync(d) ? fs.readdirSync(d).map(n => path.join(d, n)) : []));
const beforeCache = new Set(snapshot()), cleanup = [];

test.before(() => { openaiText.retryDelayMs = 0; openaiImage.retryDelayMs = 0; });
test.after(() => {
  openaiText.fetchImpl = null; openaiImage.fetchImpl = null;
  for (const k of ['elevenlabs', 'openai-text', 'openai-image']) { if (savedPricing[k] === undefined) delete pricing[k]; else pricing[k] = savedPricing[k]; }
  for (const d of [...cleanup, ...snapshot().filter(d => !beforeCache.has(d))]) fs.rmSync(d, { recursive: true, force: true });
});

const res = (status, body) => ({ ok: status < 400, status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const textOk = (data, usage = { input_tokens: 900, output_tokens: 1500 }) => res(200, { output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(data) }] }], usage });
const imageOk = () => res(200, { data: [{ b64_json: PNG.toString('base64') }], usage: { input_tokens: 40, output_tokens: 1000 } });
function mockHttp(planFor) {
  const calls = { text: [], image: [] };
  openaiText.fetchImpl = async (url, init) => { const body = JSON.parse(init.body); calls.text.push(body); return textOk(planFor(calls.text.length, body)); };
  openaiImage.fetchImpl = async (url, init) => { calls.image.push(JSON.parse(init.body)); return imageOk(); };
  return calls;
}

const sentence = (n, tag) => Array.from({ length: n }, (_, i) => `${tag}${i}`).join(' ');
/** A storyboard with a different, concrete visual per beat (tag keeps ids unique across tests). */
function makePlan(tag, { beats = 17, hookWords = 6 } = {}) {
  const cams = ['push-in', 'pan-left', 'pull-out', 'pan-right', 'hold'], fx = ['none', 'glow', 'sparkles', 'dust'];
  return {
    title: `Titulo ${tag}`, musicMood: 'mystery',
    style: { look: `flat vector, thick ink outlines, warm desert light ${tag}`, palette: ['#e07a5f', '#f2cc8f', '#3d405b', '#81b29a'] },
    entities: [{ id: `Faraón ${tag}`, description: 'young pharaoh with a blue striped headdress' }, { id: 'sin-uso', description: 'never drawn' }],
    beats: Array.from({ length: beats }, (_, i) => ({
      narration: sentence(i === 0 ? hookWords : 7, `w${i}x`), seconds: 2.8, shotType: SHOT_TYPES[i % SHOT_TYPES.length],
      visual: `Escena ${i} ${tag}: workers pulling a giant stone block on a wooden sledge across wet sand`,
      elements: [`bloque ${i}`, 'trineo de madera', 'arena húmeda'], emotion: 'asombro', entities: i === 3 ? [`faraon-${tag}`] : [],
      camera: cams[i % cams.length], focusX: 0.3 + (i % 5) * 0.1, focusY: 0.5, transition: i % 4 === 1 ? 'flash' : 'cut', effect: fx[i % 4],
    })),
  };
}
const options = (tag, extra = {}) => {
  const id = `prod-test-${tag}`;
  cleanup.push(path.join(ROOT, 'projects', id), path.join(ROOT, '.studio', 'production', id), path.join(ROOT, '.studio', 'ai', id), path.join(ROOT, 'output', id));
  return { topic: `Cómo se construían las pirámides ${tag}`, id, budget: 2, allowSpend: true, planOnly: true, store: localStore(fs.mkdtempSync(path.join(os.tmpdir(), 'prod-'))), ...extra };
};
const tagOf = () => crypto.randomBytes(3).toString('hex');

test('plan-only: 15-20 illustrations, each one drawn from its own beat; valid project, storyboard and ledger; resume is free', async () => {
  const tag = tagOf(), o = options(tag), source = makePlan(tag);
  const calls = mockHttp(() => source);
  const out = await produce(o);
  assert.equal(calls.text.length, 1); assert.equal(calls.image.length, 17, 'one illustration per beat, no recurring mascot');
  for (const [i, b] of source.beats.entries()) {
    const sent = calls.image.filter(c => c.prompt.includes(`Escena ${i} ${tag}`));
    assert.equal(sent.length, 1, `beat ${i} has its own prompt`); assert.match(sent[0].prompt, new RegExp(`bloque ${i}`)); assert.match(sent[0].prompt, /bottom 25%/);
    assert.equal(sent[0].size, '1024x1536'); assert.equal(sent[0].prompt.includes('young pharaoh'), i === 3, 'recurring entity only where the beat names it');
  }
  assert.equal(new Set(calls.image.map(c => c.prompt)).size, 17);

  const spec = readJson(path.join(ROOT, 'projects', o.id, 'project.json'));
  assert.deepEqual(validateProject(spec), []);
  assert.equal(spec.scenes.length, 17); assert.deepEqual(spec.production.characters, {}); assert.equal(spec.production.shots.length, 17);
  assert.equal(spec.production.shots[0].transition, 'cut'); assert.equal(spec.production.shots[3].scene, 'escena-04'); assert.equal(spec.narration.tts.engine, 'elevenlabs');
  assert.ok(spec.production.shots.every(s => s.focus.y <= 0.7));
  for (const f of Object.values(spec.production.backgrounds)) assert.ok(fs.existsSync(path.resolve(ROOT, 'projects', o.id, f)), f);

  const sb = readJson(path.join(ROOT, 'projects', o.id, 'storyboard.json'));
  assert.equal(sb.beats.length, 17); assert.match(sb.beats[2].shows, /Escena 2/); assert.equal(sb.beats[2].says, source.beats[2].narration);
  assert.deepEqual(sb.entities.map(e => e.id), [`faraon-${tag}`], 'unused entities are dropped');
  assert.ok(sb.beats.every(b => b.elements.length >= 2 && b.emotion && b.estimatedSeconds >= 2 && b.estimatedSeconds <= 3.6));

  const rows = o.store.list('costs', () => true);
  assert.equal(rows.length, 18); assert.ok(rows.every(r => r.projectId === o.id && r.provider.startsWith('openai')));
  assert.ok(o.store.get('projects', o.id)); assert.ok(!JSON.stringify(rows).includes(KEY)); assert.ok(out.costEur > 0 && out.costEur < 2);

  const again = await produce({ ...o, store: localStore(fs.mkdtempSync(path.join(os.tmpdir(), 'prod-'))) });
  assert.equal(calls.text.length, 1); assert.equal(calls.image.length, 17); assert.equal(again.costEur, 0);

  // Layered renderer instead of the classic compositor.
  const project = loadProject(o.id), ids = workflowPlan(project).steps.map(s => s.id);
  assert.ok(ids.includes('animation.render') && !ids.includes('video.render') && !ids.includes('video.preview') && ids.includes('captions.build') && ids.includes('video.mux'));

  // Director: one illustration per beat, hard camera cut at every beat, focus point moves the camera; one low-res frame renders.
  const prod = require('../studio/steps/animation-render').resolveProduction(project);
  const timeline = { duration: 51, scenes: spec.scenes.map((s, i) => ({ id: s.id, start: i * 3, end: (i + 1) * 3 })) };
  const scene = buildScene(prod, timeline, { id: o.id });
  const compiled = compileScene(scene);
  assert.equal(compiled.W, 1080); assert.equal(scene.cuts.length, 16); assert.equal(Object.keys(scene.assets).length, 17);
  assert.notEqual(cameraAt(compiled, 2.99).zoom, cameraAt(compiled, 3.0).zoom);
  const left = buildScene({ ...prod, shots: [{ ...prod.shots[0], camera: 'push-in', focus: { x: 0, y: 0.5 } }, ...prod.shots.slice(1)] }, timeline, { id: o.id });
  const right = buildScene({ ...prod, shots: [{ ...prod.shots[0], camera: 'push-in', focus: { x: 1, y: 0.5 } }, ...prod.shots.slice(1)] }, timeline, { id: o.id });
  assert.ok(cameraAt(compileScene(left), 2.9).x < cameraAt(compileScene(right), 2.9).x, 'the camera moves towards the key element');
  const still = path.join(ROOT, '.studio', 'production', o.id, 'frame.png');
  await renderStill(scene, 8, still);
  assert.ok(fs.statSync(still).size > 1000);
});

test('budget: beats and quality adapt to what is left, and the total never exceeds it', async () => {
  const price = { low: 0.0215, medium: 0.0755 };
  const q = allocateQuality(18, 0.75, price);
  assert.equal(q.length, 18); assert.equal(q.filter(x => x === 'medium').length, 6); assert.equal(q[0], 'medium', 'the hook gets the best quality'); assert.equal(q[17], 'medium', 'and so does the final twist');
  assert.ok(q.reduce((s, x) => s + price[x], 0) <= 0.75);
  assert.ok(allocateQuality(18, 2, price).every(x => x === 'medium')); assert.ok(allocateQuality(18, 0.4, price).every(x => x === 'low')); assert.equal(allocateQuality(18, 0.3, price), null);

  const tag = tagOf(), o = options(tag, { budget: 1 }), source = makePlan(tag, { beats: 17 });
  const calls = mockHttp(() => source);
  const out = await produce(o);
  const by = calls.image.reduce((m, c) => ({ ...m, [c.quality]: (m[c.quality] ?? 0) + 1 }), {});
  assert.equal(calls.image.length, 17); assert.ok(by.low > 0, 'a 1 € budget cannot afford every image at medium'); assert.ok(out.costEur <= 1);
  assert.deepEqual(readJson(path.join(ROOT, '.studio', 'production', o.id, 'state.json')).qualities.filter(x => x === 'medium').length, by.medium ?? 0);
});

test('plan: out-of-range storyboards get one repair attempt; a second failure stops before any image is billed', async () => {
  const tag = tagOf(), o = options(tag);
  let calls = mockHttp(n => (n === 1 ? makePlan(tag, { beats: 8 }) : makePlan(tag)));
  await produce(o);
  assert.equal(calls.text.length, 2); assert.match(calls.text[1].input.at(-1).content?.[0]?.text ?? JSON.stringify(calls.text[1]), /rejected/);
  assert.match(JSON.stringify(calls.text[1]), /it has 8 beats/);
  const tag2 = tagOf(), o2 = options(tag2);
  calls = mockHttp(() => makePlan(tag2, { hookWords: 30 }));
  await assert.rejects(produce(o2), e => e.code === 'PRODUCE_PLAN_INVALID');
  assert.equal(calls.text.length, 2); assert.equal(calls.image.length, 0);
  assert.equal(fs.existsSync(path.join(ROOT, 'projects', o2.id)), false);
});

test('budget: pre-flight refuses before any call; dry-run estimates without calling; spending needs --allow-spend', async () => {
  const tag = tagOf(), calls = mockHttp(() => makePlan(tag));
  await assert.rejects(produce(options(tag, { budget: 0.3 })), e => e.code === 'BUDGET_PRODUCTION_EXCEEDED' && /Nothing was billed/.test(e.hint));
  const dry = await produce(options(tag, { dryRun: true }));
  assert.ok(dry.dryRun && dry.estimateEur > 0 && dry.estimateEur < 2 && dry.parts.narration > 0 && dry.beats.max === 20);
  await assert.rejects(produce(options(tag, { allowSpend: false })), e => /SPEND/.test(e.code));
  assert.equal(calls.text.length, 0); assert.equal(calls.image.length, 0);
});

function writeStoryboard(tag, beats = 30, mutate = sb => sb) {
  const sb = makePlan(tag, { beats });
  sb.beats = sb.beats.map((b, i) => ({ ...b, narration: sentence(6, `w${i}x`), delivery: { emotion: 'tense', intonation: 'falling', pause: 'short', emphasis: [] } }));
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-')), 'storyboard.json');
  fs.writeFileSync(file, JSON.stringify(mutate(sb)));
  return file;
}

const animatedStoryboard = (tag, mutate = sb => sb) => writeStoryboard(tag, 17, sb => {
  sb.beats[8].animate = { provider: 'higgsfield', model: 'wan-3.0', resolution: '480p', motion: 'Waves roll in.' };
  return mutate(sb);
});

test('animated beats: dry-run adds the clips, bad settings or a missing executor stop before any call', async () => {
  const tag = tagOf(), calls = mockHttp(() => { throw new Error('no call expected'); });
  const o = options(tag, { topic: undefined, storyboard: animatedStoryboard(tag), budget: 3, dryRun: true, allowSpend: false, planOnly: false });
  const dry = await produce(o);
  assert.ok(Math.abs(dry.parts.clips - 0.1875) < 1e-9); assert.ok(dry.estimateEur <= 3);
  const bad = tagOf();
  await assert.rejects(produce(options(bad, { topic: undefined, storyboard: animatedStoryboard(bad, sb => { sb.beats[8].animate.resolution = '4k'; return sb; }) })), e => e.code === 'PRODUCE_STORYBOARD_INVALID' && /480p/.test(e.message));
  const executor = process.env.STUDIO_PAID_EXECUTOR;
  delete process.env.STUDIO_PAID_EXECUTOR;
  try { await assert.rejects(produce({ ...o, dryRun: false, allowSpend: true }), e => e.code === 'BUDGET_EXECUTOR_NOT_AUTHORISED'); }
  finally { if (executor !== undefined) process.env.STUDIO_PAID_EXECUTOR = executor; }
  assert.equal(calls.image.length + calls.text.length, 0);
});

test('animated beats: one clip per beat from a 9:16 crop, charged to the project, and drawn by the renderer', async () => {
  const { generateClips, clipsRemaining } = require('../studio/ai/animated-beats');
  const { higgsfield } = require('../studio/providers/higgsfield');
  const { ffmpeg } = require('../studio/core/ffmpeg');
  const id = `prod-test-anim-${tagOf()}`, dir = ensureDir(path.join(ROOT, '.studio', 'ai', id)), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'anim-'));
  cleanup.push(dir, tmp);
  const fixture = path.join(tmp, 'green.mp4'), illustration = path.join(dir, 'escena-01.scene.png'), clip = path.join(dir, 'escena-01.clip.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x00ff00:s=90x160:r=24:d=5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', fixture]);
  fs.writeFileSync(illustration, PNG);
  const uploads = [], submits = [], saved = higgsfield.fetchImpl;
  higgsfield.fetchImpl = async (input, init = {}) => {
    const url = new URL(input), reply = data => new Response(JSON.stringify(data));
    if (url.pathname === '/files/generate-upload-url') return reply({ public_url: 'https://cdn.example.com/a.png', upload_url: 'https://storage.example.com/put' });
    if (url.host === 'storage.example.com') { uploads.push(Buffer.from(init.body)); return new Response(''); }
    if (url.pathname.startsWith('/estimate/')) return reply({ usd: '0.1875' });
    if (url.pathname.startsWith('/requests/')) return reply({ status: 'completed', video: { url: 'https://cdn.example.com/a.mp4' } });
    if (url.host === 'cdn.example.com') return new Response(fs.readFileSync(fixture));
    submits.push(JSON.parse(init.body)); return reply({ request_id: 'd7e6c0f3-6699-4f6c-bb45-2ad7fd9158ff' });
  };
  try {
    const plan = { beats: [{ animate: { provider: 'higgsfield', motion: 'Waves roll in.' } }] };
    const store = localStore(path.join(tmp, 'store'));
    const provider = { ...higgsfield, credentials: () => 'id:secret', call: higgsfield.call };
    const run = () => generateClips(plan, { projectId: id, budget: 1, allowSpend: true, store, illustration: () => illustration, clip: () => clip, log: () => {}, dependencies: { provider, jobsDir: path.join(tmp, 'jobs'), env: { STUDIO_PAID_EXECUTOR: 'true' } } });
    assert.ok(Math.abs(clipsRemaining(plan, store, id) - 0.1875) < 1e-9);
    const env = { id: process.env.HF_API_KEY_ID, secret: process.env.HF_API_KEY_SECRET };
    Object.assign(process.env, { HF_API_KEY_ID: 'test-id', HF_API_KEY_SECRET: 'test-secret' });
    try { await run(); await run(); }
    finally { for (const [k, v] of [['HF_API_KEY_ID', env.id], ['HF_API_KEY_SECRET', env.secret]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
    assert.equal(submits.length, 1); assert.equal(clipsRemaining(plan, store, id), 0);
    assert.deepEqual(store.list('costs', () => true).map(c => [c.projectId, c.provider, c.estimatedEur]), [[id, 'higgsfield', 0.1875]]);
    const { loadImage } = require('@napi-rs/canvas');
    const reference = await loadImage(uploads[0]);
    assert.ok(Math.abs(reference.width / reference.height - 9 / 16) < 0.01);

    const rel = file => path.relative(ROOT, file).split(path.sep).join('/');
    const production = { backgrounds: { a: rel(illustration) }, characters: {}, visualProfile: 'minimal-cartoon-v1', shots: [{ scene: 's', background: 'a', clip: rel(clip), camera: 'hold' }] };
    const scene = buildScene(production, { duration: 2, scenes: [{ id: 's', start: 0, end: 2 }] }, { width: 90, height: 160 });
    const still = path.join(dir, 'frame.png');
    await renderStill(scene, 1, still);
    const image = await loadImage(still), probeCanvas = createCanvas(90, 160);
    probeCanvas.getContext('2d').drawImage(image, 0, 0);
    const [r, gr, b] = probeCanvas.getContext('2d').getImageData(45, 80, 1, 1).data;
    assert.ok(gr > 200 && r < 80 && b < 80, `the clip is drawn, not the still (${r},${gr},${b})`);
  } finally { higgsfield.fetchImpl = saved; }
});

test('hybrid storyboard skips OpenAI images for Text-to-Video and keeps mixed beats on the same timeline', async () => {
  const tag = tagOf(), calls = mockHttp(() => { throw new Error('OpenAI must not be called'); });
  const image = path.join(ROOT, '.studio', `hybrid-reference-${tag}.png`);
  fs.writeFileSync(image, PNG); cleanup.push(image);
  const storyboard = writeStoryboard(tag, 17, sb => {
    sb.style.look = 'cinematic 3D animation with physical character motion';
    for (let i = 0; i < 5; i++) sb.beats[i].animate = { provider: 'higgsfield', model: 'kling-3.0-turbo', resolution: '720p' };
    sb.beats[5].animate = { provider: 'higgsfield', model: 'kling-3.0-turbo-i2v', resolution: '720p', image: path.relative(ROOT, image), motion: 'The subject turns and walks.' };
    for (let i = 6; i < 16; i++) sb.beats[i].animate = { provider: 'local', imageProvider: 'placeholder' };
    sb.beats[16].animate = { provider: 'graphics', source: 'studio/catalog/assets/desk.svg' };
    return sb;
  });
  const o = options(tag, { topic: undefined, storyboard, budget: 3, tts: 'edge', dryRun: true, planOnly: false, allowSpend: false });
  const dry = await produce(o);
  assert.equal(dry.parts.images, 0); assert.ok(Math.abs(dry.parts.clips - 2.517) < 1e-9);
  assert.equal(calls.image.length + calls.text.length, 0);
  const planned = await produce({ ...o, dryRun: false, planOnly: true, allowSpend: true });
  assert.ok(planned.planOnly);
  const spec = readJson(path.join(ROOT, 'projects', o.id, 'project.json'));
  assert.deepEqual(validateProject(spec), []);
  assert.equal(spec.narration.tts.mode, 'continuous'); assert.equal(spec.captions.mode, 'dynamic');
  assert.ok(spec.production.shots.slice(0, 6).every(s => s.clip));
  assert.ok(!fs.existsSync(path.join(ROOT, '.studio', 'ai', o.id, 'escena-01.scene.png')));
  assert.ok(fs.existsSync(path.join(ROOT, '.studio', 'ai', o.id, 'escena-07.scene.png')));
  assert.match(spec.production.backgrounds['escena-17'], /desk\.svg$/);
  const renderKey = require('../studio/steps/animation-render').key({ project: loadProject(o.id) });
  assert.ok(!renderKey.images.some(([file]) => /escena-01\.scene\.png$/.test(file)));
  assert.equal(calls.image.length + calls.text.length, 0);
});

test('storyboard: a human-written storyboard is produced without any planning call, beyond the topic-mode limits', async () => {
  const tag = tagOf(), calls = mockHttp(() => { throw new Error('no planning call expected'); });
  const o = options(tag, { topic: undefined, storyboard: writeStoryboard(tag), budget: 3 });
  await produce(o);
  assert.equal(calls.text.length, 0); assert.equal(calls.image.length, 30, '30 beats: above the 20-beat limit of topic mode');
  const spec = readJson(path.join(ROOT, 'projects', o.id, 'project.json'));
  assert.deepEqual(validateProject(spec), []); assert.equal(spec.scenes.length, 30); assert.equal(spec.scenes[4].narration.text, sentence(6, 'w4x'));
  await assert.rejects(produce({ ...o, seconds: 50 }), e => e.code === 'PRODUCE_USAGE' && /--seconds/.test(e.message));
});

test('storyboard: --dry-run prices the whole storyboard (qualities included) and writes nothing', async () => {
  const tag = tagOf(), calls = mockHttp(() => { throw new Error('no call expected'); });
  const o = options(tag, { topic: undefined, storyboard: writeStoryboard(tag), budget: 3, dryRun: true, allowSpend: false });
  const dirs = ['projects', '.studio/production', '.studio/ai'].map(d => path.join(ROOT, d, o.id));
  const mediums = [];
  for (const budget of [1.2, 3]) {
    const dry = await produce({ ...o, budget });
    assert.ok(dry.dryRun && dry.qualities.length === 30 && dry.parts.narration > 0 && dry.estimateEur <= budget);
    mediums.push(dry.qualities.filter(q => q === 'medium').length);
  }
  assert.ok(mediums[0] < mediums[1], `every simulation recomputes the qualities for its own budget (${mediums})`);
  const only = await produce({ ...o, only: [1, 2] });
  assert.equal(only.parts.narration, 0); assert.ok(only.parts.images > 0);
  assert.ok(dirs.every(d => !fs.existsSync(d))); assert.equal(o.store.all('runs').length, 0); assert.equal(calls.image.length + calls.text.length, 0);
});

test('storyboard: invalid or out-of-range files are refused before any call; --only renders just the test beats', async () => {
  const calls = mockHttp(() => { throw new Error('no planning call expected'); });
  const t1 = tagOf();
  await assert.rejects(produce(options(t1, { topic: undefined, storyboard: writeStoryboard(t1, 30, sb => { delete sb.beats[2].visual; sb.beats[5].camera = 'zoom'; return sb; }) })),
    e => e.code === 'PRODUCE_STORYBOARD_INVALID' && /beats\[2\]\.visual is missing/.test(e.message) && /beats\[5\]\.camera must be one of/.test(e.message));
  await assert.rejects(produce(options(t1, { topic: undefined, storyboard: writeStoryboard(t1, 45) })), e => e.code === 'PRODUCE_STORYBOARD_INVALID' && /45 beats/.test(e.message));
  await assert.rejects(produce(options(t1, { topic: undefined, storyboard: path.join(os.tmpdir(), 'no-existe-sb.json') })), e => e.code === 'PRODUCE_STORYBOARD_INVALID');
  assert.equal(calls.image.length, 0);

  const t2 = tagOf(), o = options(t2, { topic: undefined, storyboard: writeStoryboard(t2), budget: 3, planOnly: false, only: [1, 9, 30] });
  const out = await produce(o);
  assert.deepEqual(out.only, [1, 9, 30]); assert.equal(calls.image.length, 3);
  for (const n of [1, 9, 30]) assert.ok(calls.image.some(c => c.prompt.includes(`Escena ${n - 1} ${t2}`)), `beat ${n}`);
  assert.equal(fs.existsSync(path.join(ROOT, 'output', o.id)), false, 'no narration or render during a style test');
  await produce({ ...o, only: undefined, planOnly: true });
  assert.equal(calls.image.length, 30, 'the full run only pays the 27 missing illustrations');
  await assert.rejects(produce({ ...o, only: [0] }), e => e.code === 'PRODUCE_USAGE');

  const { parseArgs } = require('../studio/cli');
  assert.deepEqual(parseArgs(['produce', '--storyboard', 'sb.json', '--only=2,9']).flags, { storyboard: 'sb.json', only: '2,9' });
});

test('plan checks: narration-aligned visuals, variety, rhythm and no character-driven plans', () => {
  const tag = 'zz', ok = normalizePlan(makePlan(tag));
  assert.deepEqual(checkPlan(ok, { seconds: 52 }), []);
  assert.equal(ok.entities.length, 1); assert.equal(ok.entities[0].id, 'faraon-zz');
  assert.equal(ok.beats.filter(b => b.transition !== 'cut').length, 4, 'extra flashes become hard cuts (floor(17/4))');

  const bad = normalizePlan(makePlan(tag));
  bad.beats[0].narration = sentence(20, 'h'); bad.beats[4].visual = 'dibujo'; bad.beats[5].elements = ['solo uno']; bad.beats[7].visual = bad.beats[6].visual;
  bad.beats.slice(9, 12).forEach(b => { b.shotType = 'wide'; }); bad.beats[8].narration = 'ya';
  bad.beats.forEach(b => { b.entities = ['faraon-zz']; });
  const problems = checkPlan(bad, { seconds: 52 }).join(' | ');
  for (const re of [/hook/, /beat 5 does not describe what must be seen/, /beat 6 must list at least 2/, /beat 8 repeats the visual/, /same shot type "wide"/, /beat 9 narrates 1 words/, /scene-driven, not character-driven/]) assert.match(problems, re);
  const flat = normalizePlan(makePlan(tag)); flat.beats.forEach((b, i) => { b.shotType = i % 2 ? 'wide' : 'medium'; b.camera = 'hold'; });
  assert.match(checkPlan(flat, { seconds: 52 }).join(), /at least 5 different shot types/); assert.match(checkPlan(flat, { seconds: 52 }).join(), /at least 3 different camera/);
  assert.match(checkPlan(normalizePlan(makePlan(tag, { beats: 16 })), { seconds: 52, beatRange: { min: 15, max: 15 } }).join(), /it has 16 beats; it must have between 15 and 15/);
});

test('illustration prompt: literal beat content, shared art direction, recurring subject only when declared, subtitle-safe', () => {
  const plan = normalizePlan(makePlan('pp')), [a, b] = [plan.beats[3], plan.beats[4]];
  const pa = illustrationPrompt(plan, a), pb = illustrationPrompt(plan, b);
  for (const p of [pa, pb]) { assert.match(p, /flat vector, thick ink outlines/); assert.match(p, /#e07a5f/); assert.match(p, /No text/); assert.match(p, /bottom 25%/); }
  assert.match(pa, /young pharaoh/); assert.doesNotMatch(pb, /young pharaoh/);
  assert.match(pa, /Escena 3 pp/); assert.match(pa, /bloque 3; trineo de madera; arena húmeda/); assert.match(pa, /Shot: detail/);
  assert.notEqual(pa, pb);
});

test('project semantics: shots must follow scenes and use declared illustrations, characters and expressions', () => {
  const base = readJson(path.join(ROOT, 'projects', 'demo-cartoon-puerta', 'project.json'));
  const spec = production => ({ ...base, scenes: [{ id: 'a', narration: { text: 'Hola mundo.' } }], production });
  const prod = { engine: 'layers', backgrounds: { bg: 'x.png' }, characters: {}, shots: [{ scene: 'a', background: 'bg', focus: { x: 0.4, y: 0.5 } }] };
  assert.deepEqual(validateProject(spec(prod)), []);
  assert.match(validateProject(spec({ ...prod, shots: [{ scene: 'a', background: 'nope' }] })).join(), /unknown background/);
  assert.match(validateProject(spec({ ...prod, shots: [{ scene: 'a', background: 'bg', character: 'c' }] })).join(), /unknown character/);
  assert.match(validateProject(spec({ ...prod, shots: [{ scene: 'zzz', background: 'bg' }] })).join(), /unknown scene/);
  assert.notDeepEqual(validateProject(spec({ ...prod, shots: [{ scene: 'a', background: 'bg', focus: { x: 2, y: 0.5 } }] })), []);
  assert.notDeepEqual(validateProject(spec({ ...prod, shots: [] })), []);
});

test('registry: classic projects keep the original render path', () => {
  const ids = workflowPlan(loadProject('demo-cartoon-puerta')).steps.map(s => s.id);
  assert.ok(ids.includes('video.render') && ids.includes('video.preview') && !ids.includes('animation.render'));
});

// ---- Regressions from the first autonomous productions ----

test('cli: "--id x" and "--budget 1" (space-separated) are read as values, never silently dropped', () => {
  const { parseArgs } = require('../studio/cli');
  const a = parseArgs(['produce', 'Por qué el cielo es azul', '--id', 'cielo-v2', '--budget', '0.8', '--seconds', '50', '--allow-spend']);
  assert.deepEqual(a._, ['produce', 'Por qué el cielo es azul']);
  assert.deepEqual(a.flags, { id: 'cielo-v2', budget: '0.8', seconds: '50', 'allow-spend': true });
  assert.equal(parseArgs(['produce', 't', '--id=cielo-v3']).flags.id, 'cielo-v3');
  assert.equal(parseArgs(['run', 'p', '--force']).flags.force, true);
  assert.throws(() => parseArgs(['produce', 't', '--id']), e => e.code === 'CLI_USAGE');
  assert.throws(() => parseArgs(['produce', 't', '--id', '--allow-spend']), e => e.code === 'CLI_USAGE');
});

test('ids: same topic under two ids coexist; costs and budgets are per id; the second one reuses the cache for free', async () => {
  const tag = tagOf(), store = localStore(fs.mkdtempSync(path.join(os.tmpdir(), 'prod-')));
  const a = options(tag, { store }), b = { ...options(`${tag}b`, { store }), topic: a.topic };
  const calls = mockHttp(() => makePlan(tag));
  const ra = await produce(a), rb = await produce(b);
  assert.equal(calls.text.length, 1); assert.equal(calls.image.length, 17);
  for (const o of [a, b]) {
    const spec = readJson(path.join(ROOT, 'projects', o.id, 'project.json'));
    assert.equal(spec.id, o.id); assert.equal(spec.export.filename.includes(o.id), true, 'the MP4 is named after the id');
    assert.equal(readJson(path.join(ROOT, '.studio', 'production', o.id, 'state.json')).plan.beats.length, 17);
    for (let i = 1; i <= 17; i++) assert.ok(fs.existsSync(path.join(ROOT, '.studio', 'ai', o.id, `escena-${String(i).padStart(2, '0')}.scene.png`)));
  }
  assert.ok(ra.costEur > 0); assert.equal(rb.costEur, 0);
  assert.ok(store.list('costs', r => r.projectId === a.id).length >= 18);
  assert.equal(store.list('costs', r => r.projectId === b.id && Number(r.actualEur ?? r.estimatedEur ?? 0) > 0).length, 0, 'the second production is not charged for the first one');
});

test('ids: an id holding another topic or a hand-made project is refused and left untouched', async () => {
  const tag = tagOf(), o = options(tag), calls = mockHttp(() => makePlan(tag));
  await produce(o);
  const file = path.join(ROOT, 'projects', o.id, 'project.json'), before = fs.readFileSync(file);
  const imgs = fs.readdirSync(path.join(ROOT, '.studio', 'ai', o.id)).length;
  await assert.rejects(produce({ ...o, topic: `Otro tema distinto ${tag}` }), e => e.code === 'PRODUCE_ID_TAKEN' && /--id/.test(e.hint));
  assert.deepEqual(fs.readFileSync(file), before); assert.equal(fs.readdirSync(path.join(ROOT, '.studio', 'ai', o.id)).length, imgs);

  const classic = path.join(ROOT, 'projects', 'demo-cartoon-puerta', 'project.json'), classicBefore = fs.readFileSync(classic);
  await assert.rejects(produce({ ...o, id: 'demo-cartoon-puerta' }), e => e.code === 'PRODUCE_ID_TAKEN');
  assert.deepEqual(fs.readFileSync(classic), classicBefore); assert.equal(fs.existsSync(path.join(ROOT, '.studio', 'production', 'demo-cartoon-puerta')), false);
  assert.equal(calls.text.length, 1);
});

test('resume: the paid plan survives a budget failure, and an interrupted image batch only pays the missing images', async () => {
  // The plan call costs more than estimated, so the illustrations no longer fit: the plan must be kept.
  const tag = tagOf(), o = options(tag, { budget: 1 }), source = makePlan(tag);
  let text = 0;
  openaiText.fetchImpl = async () => { text++; return textOk(source, { input_tokens: 900, output_tokens: 87500 }); };
  openaiImage.fetchImpl = async () => imageOk();
  await assert.rejects(produce(o), e => e.code === 'BUDGET_PRODUCTION_EXCEEDED' && /plan is saved/.test(e.hint));
  const stateFile = path.join(ROOT, '.studio', 'production', o.id, 'state.json');
  assert.equal(readJson(stateFile).plan.beats.length, 17);
  const resumed = await produce({ ...o, budget: 3 });
  assert.equal(text, 1, 'no second plan call'); assert.equal(resumed.plan.beats.length, 17);

  // Images fail half-way (e.g. connection lost): the rerun pays only what is missing.
  const tag2 = tagOf(), o2 = options(tag2);
  let images = 0;
  mockHttp(() => makePlan(tag2));
  openaiImage.fetchImpl = async () => (++images > 6 ? res(400, { error: { message: 'boom' } }) : imageOk());
  await assert.rejects(produce(o2));
  const dir = path.join(ROOT, '.studio', 'ai', o2.id), done = fs.readdirSync(dir).filter(n => n.endsWith('.scene.png')).length;
  assert.ok(done >= 6 && done < 17);
  const calls = mockHttp(() => { throw new Error('the plan must not be requested again'); });
  const again = await produce(o2);
  assert.equal(calls.text.length, 0); assert.equal(calls.image.length, 17 - done);
  assert.equal(o2.store.list('costs', r => r.provider === 'openai-image' && Number(r.actualEur ?? r.estimatedEur ?? 0) > 0).length, 17, 'each illustration billed once');
  assert.equal(again.qualities.length, 17);
});

test('output: a destination locked by another program (Windows EPERM) is retried, then fails clearly without leaving partials', async () => {
  const { replaceFile } = require('../studio/core/fsx');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lock-')), final = path.join(dir, 'video.mp4'), tmp = `${final}.partial.mp4`;
  fs.writeFileSync(final, 'old'); fs.writeFileSync(tmp, 'new');
  const rename = fs.renameSync;
  let fails = 2;
  fs.renameSync = (...args) => { if (fails-- > 0) throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' }); return rename(...args); };
  try {
    await replaceFile(tmp, final, { delayMs: 1 });
    assert.equal(fs.readFileSync(final, 'utf8'), 'new'); assert.equal(fs.existsSync(tmp), false);

    fs.writeFileSync(tmp, 'newer'); fails = Infinity;
    await assert.rejects(replaceFile(tmp, final, { attempts: 3, delayMs: 1 }), e => e.code === 'OUTPUT_LOCKED' && e.retryable && /Close the video/.test(e.hint));
    assert.equal(fs.readFileSync(final, 'utf8'), 'new', 'the previous video is kept'); assert.equal(fs.existsSync(tmp), false, 'no partial left behind');

    fails = Infinity;
    fs.renameSync = () => { throw Object.assign(new Error('no space'), { code: 'ENOSPC' }); };
    fs.writeFileSync(tmp, 'x');
    await assert.rejects(replaceFile(tmp, final, { delayMs: 1 }), e => e.code === 'ENOSPC');
  } finally { fs.renameSync = rename; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('voice: --voice/--voice-model per production, directed delivery reaches the TTS but never the subtitles; resume keeps the voice', async () => {
  const step = require('../studio/steps/tts-synthesize');
  const VOICE = '851ejYcv2BoNPjrkw93G', tag = tagOf(), source = makePlan(tag);
  source.beats = source.beats.map((b, i) => ({ ...b, delivery: { emotion: i === 0 ? 'intrigued' : 'rage', intonation: 'rising', pause: i === 5 ? 'long' : 'none', emphasis: [`w${i}x1`, 'inventada'] } }));
  source.beats[2].narration = `[whispers] ${source.beats[2].narration}`;
  const calls = mockHttp(() => source), o = options(tag, { voice: VOICE, voiceModel: 'eleven_v4' });
  await produce(o);
  assert.ok(calls.text[0].text.format.schema.properties.beats.items.properties.delivery, 'the creative director is asked for a delivery');
  assert.match(calls.text[0].input, /PERFORMANCE/);

  const spec = readJson(path.join(ROOT, 'projects', o.id, 'project.json'));
  assert.deepEqual(validateProject(spec), []);
  assert.equal(spec.narration.tts.voiceId, VOICE); assert.equal(spec.narration.tts.modelId, 'eleven_v4'); assert.deepEqual(spec.narration.tts.performance, { continuity: true });
  assert.equal(spec.scenes[2].narration.text, source.beats[2].narration.replace('[whispers] ', ''), 'directions never stay in the narration');
  assert.deepEqual(spec.scenes[0].narration.delivery, { emotion: 'intrigued', intonation: 'rising', pause: 'none', emphasis: ['w0x1'] });
  assert.equal(spec.scenes[1].narration.delivery.emotion, 'neutral', 'unknown emotions are neutral');
  const sb = readJson(path.join(ROOT, 'projects', o.id, 'storyboard.json'));
  assert.equal(sb.beats[5].delivery.pause, 'long');

  const project = loadProject(o.id), reqs = step.key({ project }).requests;
  assert.equal(reqs.length, 1, 'directed scripts synthesize one continuous take');
  assert.equal(spec.narration.tts.mode, 'continuous');
  assert.equal(reqs[0].text, spec.scenes.map(s => s.narration.text).join(' '));
  assert.equal(reqs[0].voice, VOICE); assert.equal(reqs[0].model, 'eleven_v4');
  assert.equal(reqs[0].previousText, undefined); assert.equal(reqs[0].plain, undefined);
  const state = readJson(path.join(ROOT, '.studio', 'production', o.id, 'state.json'));
  assert.equal(state.voice, VOICE); assert.equal(state.voiceModel, 'eleven_v4');

  // Resume without flags: same voice and model, nothing billed again.
  await produce({ ...o, voice: undefined, voiceModel: undefined, store: localStore(fs.mkdtempSync(path.join(os.tmpdir(), 'prod-'))) });
  assert.equal(calls.text.length, 1);
  assert.equal(readJson(path.join(ROOT, 'projects', o.id, 'project.json')).narration.tts.voiceId, VOICE);
});

test('voice: defaults are unchanged without flags, and bad voice options are refused before any call', async () => {
  const tag = tagOf(), calls = mockHttp(() => makePlan(tag)), o = options(tag);
  await produce(o);
  const tts = readJson(path.join(ROOT, 'projects', o.id, 'project.json')).narration.tts;
  assert.deepEqual(tts, { engine: 'elevenlabs', rate: 1, fit: 'natural', leadIn: 0.1, tail: 0.2 }, 'voice and model still come from .env');
  const t2 = tagOf();
  for (const [extra, re] of [[{ voiceModel: 'eleven_v9' }, /voice-model/], [{ voice: 'no es un id' }, /voice/], [{ tts: 'edge', voiceModel: 'eleven_v4' }, /only applies/], [{ tts: 'edge', voice: '851ejYcv2BoNPjrkw93G' }, /Edge voice/]])
    await assert.rejects(produce(options(t2, extra)), e => e.code === 'PRODUCE_USAGE' && re.test(e.message), JSON.stringify(extra));
  assert.equal(calls.text.length, 1);
  const { parseArgs } = require('../studio/cli');
  assert.deepEqual(parseArgs(['produce', 'tema', '--voice', 'abc', '--voice-model=eleven_v3']).flags, { voice: 'abc', 'voice-model': 'eleven_v3' });
});

// Narration-first draft/review/storyboard contracts are tested without media in editorial.workflow.test.js.
test('script: legacy approval still hands the original storyboard to production without text calls', async () => {
  const S = require('../studio/ai/script'), tag = tagOf(), o = options(tag);
  const calls = mockHttp(() => { throw new Error('Legacy storyboard must not call the LLM'); });
  const original = makePlan(tag, { beats: 28 });
  original.beats.forEach(b => { b.narration = sentence(6, b.narration.slice(0, 4)); b.delivery = { emotion: 'tense', intonation: 'falling', pause: 'short', emphasis: [] }; });
  const file = S.fileOf(o.id);
  ensureDir(path.dirname(file)); fs.writeFileSync(file, JSON.stringify(original));
  const logs = [];
  await assert.rejects(S.draft({ idea: o.topic, id: o.id, allowSpend: true, store: o.store }), e => e.code === 'SCRIPT_EXISTS');
  const shown = await S.show(o.id, { log: m => logs.push(m), budget: 3 });
  assert.equal(shown.approved, false); assert.ok(logs.join('\n').includes('Expected production cost'));
  await assert.rejects(S.produceApproved(o.id, { ...o, dryRun: true }), e => e.code === 'SCRIPT_NOT_APPROVED');
  S.approve(o.id);
  const dryProd = await S.produceApproved(o.id, { ...o, budget: 3, dryRun: true, allowSpend: false });
  assert.ok(dryProd.dryRun); assert.equal(calls.text.length, 0); assert.equal(calls.image.length, 0);
  const sb = readJson(file);
  sb.beats[2].narration = sentence(6, 'editado'); fs.writeFileSync(file, JSON.stringify(sb));
  await assert.rejects(S.produceApproved(o.id, { ...o, dryRun: true }), e => e.code === 'SCRIPT_CHANGED');
});

