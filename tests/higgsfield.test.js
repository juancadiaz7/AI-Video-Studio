'use strict';
// Every Higgsfield response is simulated; the API is never called. The MP4 fixture is a 5 s local colour clip.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createCanvas } = require('@napi-rs/canvas');
const { ffmpeg } = require('../studio/core/ffmpeg');
const { ROOT } = require('../studio/core/fsx');
const { localStore } = require('../studio/store');
const { higgsfield, BASE_URL } = require('../studio/providers/higgsfield');
const { runHiggsfieldTest, runHiggsfieldCommand } = require('../studio/ai/higgsfield-test');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-higgsfield-'));
const IMAGE = path.join(TMP, 'reference.png'), VIDEO = path.join(TMP, 'fixture.mp4');
const saved = { id: process.env.HF_API_KEY_ID, secret: process.env.HF_API_KEY_SECRET };
test.before(async () => {
  const canvas = createCanvas(90, 160); canvas.getContext('2d').fillRect(0, 0, 45, 80);
  fs.writeFileSync(IMAGE, canvas.toBuffer('image/png'));
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=navy:s=90x160:r=24:d=5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', VIDEO]);
  process.env.HF_API_KEY_ID = 'test-id'; process.env.HF_API_KEY_SECRET = 'test-secret';
});
test.after(() => {
  higgsfield.fetchImpl = null;
  for (const [name, value] of [['HF_API_KEY_ID', saved.id], ['HF_API_KEY_SECRET', saved.secret]]) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
  fs.rmSync(TMP, { recursive: true, force: true });
});

const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
const REQUEST = 'd7e6c0f3-6699-4f6c-bb45-2ad7fd9158ff';
/** Simulated API; `override` may replace any answer. */
function api(override = () => undefined) {
  const calls = [];
  higgsfield.fetchImpl = async (input, options = {}) => {
    const url = new URL(input), headers = options.headers ?? {};
    const kind = url.host === 'storage.example.com' ? 'put' : url.host === 'cdn.example.com' ? 'download'
      : url.pathname === '/files/generate-upload-url' ? 'slot' : url.pathname.startsWith('/estimate/') ? 'estimate' : url.pathname.startsWith('/requests/') ? 'status' : 'submit';
    calls.push({ kind, url: url.href, headers, body: kind === 'put' || !options.body ? null : JSON.parse(options.body) });
    const custom = await override(kind, calls);
    if (custom) return custom;
    if (kind === 'slot') return json({ public_url: 'https://cdn.example.com/input.png', upload_url: 'https://storage.example.com/put', upload_headers: { 'Content-Type': 'image/png' } });
    if (kind === 'put') return new Response('');
    if (kind === 'estimate') return json({ usd: '0.188' });
    if (kind === 'submit') return json({ status: 'queued', request_id: REQUEST, status_url: `${BASE_URL}/requests/${REQUEST}/status` });
    if (kind === 'status') return json({ status: 'completed', request_id: REQUEST, video: { url: 'https://cdn.example.com/output.mp4' } });
    return new Response(fs.readFileSync(VIDEO));
  };
  return { calls, count: kind => calls.filter(c => c.kind === kind).length };
}
function setup(extra = {}) {
  const root = fs.mkdtempSync(path.join(TMP, 'run-'));
  const store = localStore(path.join(root, 'store'));
  return { store, dependencies: { store, jobsDir: path.join(root, 'jobs'), env: { STUDIO_PAID_EXECUTOR: 'true' }, sleep: async () => {}, ...extra } };
}
const input = (extra = {}) => ({ image: IMAGE, prompt: 'Slow push in; the traffic light turns red.', allowSpend: true, budget: 1, ...extra });
const costs = store => store.list('costs', () => true);

test('dry-run estimates from the price list without any call, file or ledger entry', async () => {
  const mock = api(), { store, dependencies } = setup();
  const result = await runHiggsfieldTest(input({ allowSpend: false, dryRun: true }), dependencies);
  assert.equal(result.status, 'planned'); assert.ok(Math.abs(result.estimateEur - 0.1875) < 1e-9); assert.equal(result.newChargeEur, result.estimateEur);
  assert.equal(mock.calls.length, 0); assert.equal(costs(store).length, 0); assert.equal(fs.existsSync(dependencies.jobsDir), false);
});

test('Text-to-Video uses the same budget guard and submits no image', async () => {
  const mock = api(kind => kind === 'estimate' ? json({ type: 'description', pricing_description: 'Standard self-serve rates in USD per video second: 720p: $0.0839; 1080p: $0.1049.' }) : undefined);
  const { store, dependencies } = setup();
  const request = { model: 'kling-3.0-turbo', resolution: '720p', prompt: 'A cinematic 3D scene.', budget: 1, id: 'higgsfield-text-test' };
  const plan = await runHiggsfieldTest({ ...request, dryRun: true }, dependencies);
  assert.equal(plan.status, 'planned'); assert.equal(plan.image, null); assert.equal(plan.estimateEur, 0.4195);
  assert.equal(mock.calls.length, 0);
  await assert.rejects(runHiggsfieldTest({ ...request, allowSpend: true, budget: 0.4 }, dependencies), { code: 'BUDGET_PROJECT_EXCEEDED' });
  assert.equal(mock.calls.length, 0);
  const result = await runHiggsfieldTest({ ...request, allowSpend: true }, dependencies);
  assert.equal(result.status, 'generated'); assert.equal(result.costEur, 0.4195);
  assert.equal(mock.count('slot'), 0); assert.equal(mock.count('put'), 0);
  const submit = mock.calls.find(c => c.kind === 'submit');
  assert.equal(submit.url, `${BASE_URL}/kling-video/v3.0-turbo/text-to-video`);
  assert.deepEqual(submit.body, { prompt: request.prompt, duration: 5, resolution: '720p', aspect_ratio: '9:16' });
  assert.equal(costs(store).length, 1);
});

test('a storyboard Text-to-Video beat generates from its visual prompt and reuses the clip', async () => {
  const { generateClips } = require('../studio/ai/animated-beats');
  const mock = api(kind => kind === 'estimate' ? json({ usd: '0.4195' }) : undefined);
  const { store, dependencies } = setup();
  const clip = path.join(TMP, `beat-${Date.now()}.mp4`);
  const plan = { beats: [{ visual: 'A character walks through snow.', animate: { provider: 'higgsfield', model: 'kling-3.0-turbo', resolution: '720p' } }] };
  const run = () => generateClips(plan, { projectId: 'text-beat-test', budget: 1, allowSpend: true, store,
    illustration: () => { throw new Error('Text-to-Video must not request an illustration'); },
    clip: () => clip, promptForBeat: beat => `${beat.visual} Cinematic 3D animation.`, log: () => {}, dependencies });
  await run(); await run();
  assert.equal(mock.count('submit'), 1); assert.equal(mock.count('slot'), 0);
  assert.equal(mock.calls.find(c => c.kind === 'submit').body.prompt, 'A character walks through snow. Cinematic 3D animation.');
  assert.ok(fs.existsSync(clip)); fs.rmSync(clip);
});

test('an explicit existing clip is copied without a provider call or budget charge', async () => {
  const { generateClips, clipsRemaining } = require('../studio/ai/animated-beats');
  const mock = api(), { store, dependencies } = setup();
  const source = path.join(ROOT, '.studio', `higgsfield-existing-${Date.now()}.mp4`), clip = path.join(TMP, `reused-${Date.now()}.mp4`);
  fs.copyFileSync(VIDEO, source);
  try {
    const plan = { beats: [{ animate: { provider: 'higgsfield', model: 'kling-3.0-turbo', clip: path.relative(ROOT, source) } }] };
    assert.equal(clipsRemaining(plan, store, 'reused-beat'), 0);
    await generateClips(plan, { projectId: 'reused-beat', budget: 0, allowSpend: false, store,
      illustration: () => { throw new Error('not needed'); }, clip: () => clip, promptForBeat: () => '', log: () => {}, dependencies });
    assert.equal(mock.calls.length, 0); assert.deepEqual(fs.readFileSync(clip), fs.readFileSync(source));
  } finally { fs.rmSync(source, { force: true }); fs.rmSync(clip, { force: true }); }
});

test('spending needs --allow-spend, STUDIO_PAID_EXECUTOR and budget; nothing is called otherwise', async () => {
  const mock = api(), { dependencies } = setup();
  await assert.rejects(runHiggsfieldTest(input({ allowSpend: false }), dependencies), { code: 'BUDGET_SPEND_NOT_ALLOWED' });
  await assert.rejects(runHiggsfieldTest(input(), { ...dependencies, env: {} }), { code: 'BUDGET_EXECUTOR_NOT_AUTHORISED' });
  await assert.rejects(runHiggsfieldTest(input({ budget: 0.1 }), dependencies), { code: 'BUDGET_PROJECT_EXCEEDED' });
  await assert.rejects(runHiggsfieldTest(input({ resolution: '4k' }), dependencies), { code: 'HIGGSFIELD_BAD_RESOLUTION' });
  assert.equal(mock.calls.length, 0);
});

test('a real run submits once, downloads a valid MP4, books the quoted price and is then reused', async () => {
  const mock = api(), { store, dependencies } = setup();
  const result = await runHiggsfieldTest(input(), dependencies);
  assert.equal(result.status, 'generated'); assert.equal(result.costEur, 0.188); assert.equal(result.requestId, REQUEST);
  assert.equal(result.media.width, 90); assert.ok(Math.abs(result.media.duration - 5) < 0.1);
  const submit = mock.calls.find(c => c.kind === 'submit');
  assert.equal(submit.url, `${BASE_URL}/alibaba/wan-3.0/image-to-video`);
  assert.deepEqual(submit.body, { prompt: input().prompt, image_url: 'https://cdn.example.com/input.png', duration: 5, resolution: '480p', aspect_ratio: '9:16', generate_audio: false });
  assert.match(submit.headers['Idempotency-Key'], /^[0-9a-f-]{36}$/);
  assert.equal(submit.headers.Authorization, 'Key test-id:test-secret');
  for (const c of mock.calls.filter(c => ['put', 'download'].includes(c.kind))) assert.equal(c.headers.Authorization, undefined);
  assert.deepEqual(costs(store).map(c => [c.provider, c.model, c.estimatedEur, c.mediaSeconds, c.outcome]), [['higgsfield', 'wan-3.0', 0.188, 5, 'succeeded']]);
  const spent = mock.calls.length;
  const again = await runHiggsfieldTest(input({ allowSpend: false }), dependencies);
  assert.equal(again.status, 'cached'); assert.equal(again.costEur, 0); assert.equal(mock.calls.length, spent);
});

test('the account quote is checked against the budget before submitting', async () => {
  const mock = api(kind => kind === 'estimate' ? json({ usd: '2.50' }) : undefined), { store, dependencies } = setup();
  await assert.rejects(runHiggsfieldTest(input(), dependencies), { code: 'BUDGET_PROJECT_EXCEEDED' });
  assert.equal(mock.count('submit'), 0); assert.equal(costs(store).length, 0);
});

// Answers returned by the real /estimate endpoint on 2026-12-21 for the two supported models.
const DESCRIPTIONS = {
  'wan-3.0': 'Standard self-serve rates in USD per video second: 480p: $0.0375; 720p: $0.0750; 1080p: $0.1500. Total price = selected rate × output duration in seconds.',
  'kling-4.5-preview': 'Rates in USD per video second: 480p draft: $0.049; 1080p: $0.197. Total price = selected rate × output duration in seconds.\n\nA draft and its finalization are billed separately: the 480p draft at $0.049 per second, then Finalize Draft at $0.197 per second of the draft. Generating at 1080p directly costs $0.197 per second with no draft charge.',
};

test('a rate description from /estimate is priced by resolution and duration', async () => {
  for (const [model, resolution, expected] of [['wan-3.0', '480p', 0.1875], ['wan-3.0', '1080p', 0.75], ['kling-4.5-preview', '480p', 0.245], ['kling-4.5-preview', '1080p', 0.985]]) {
    api(kind => kind === 'estimate' ? json({ type: 'description', pricing_description: DESCRIPTIONS[model] }) : undefined);
    assert.ok(Math.abs(await higgsfield.quote(higgsfield.model(model).endpoint, { resolution, duration: 5 }) - expected) < 1e-9, `${model} ${resolution}`);
  }
  const mock = api(kind => kind === 'estimate' ? json({ type: 'description', pricing_description: 'Contact sales for pricing.' }) : undefined), { store, dependencies } = setup();
  await assert.rejects(runHiggsfieldTest(input(), dependencies), { code: 'HIGGSFIELD_BAD_RESPONSE' });
  assert.equal(mock.count('submit'), 0); assert.equal(costs(store).length, 0);
});

test('a certain rejection books nothing and leaves no job behind', async () => {
  const mock = api(kind => kind === 'submit' ? json({ detail: 'Insufficient balance for test-secret' }, 403) : undefined), { store, dependencies } = setup();
  await assert.rejects(runHiggsfieldTest(input(), dependencies), e => e.code === 'HIGGSFIELD_REJECTED' && !e.message.includes('test-secret'));
  assert.equal(mock.count('submit'), 1); assert.equal(costs(store).length, 0);
  api();
  assert.equal((await runHiggsfieldTest(input(), dependencies)).status, 'generated');
});

test('an uncertain submission is never resent without permission and replays the same key', async () => {
  let broken = true;
  const mock = api(kind => kind === 'submit' && broken ? json({ detail: 'boom' }, 500) : undefined), { store, dependencies } = setup();
  await assert.rejects(runHiggsfieldTest(input(), dependencies), { code: 'HIGGSFIELD_SERVER_ERROR' });
  await assert.rejects(runHiggsfieldTest(input(), dependencies), { code: 'HIGGSFIELD_UNCERTAIN' });
  assert.equal(mock.count('submit'), 1); assert.equal(costs(store).length, 1);
  broken = false;
  const result = await runHiggsfieldTest(input({ resubmitUncertain: true }), dependencies);
  const [first, second] = mock.calls.filter(c => c.kind === 'submit');
  assert.equal(second.headers['Idempotency-Key'], first.headers['Idempotency-Key']); assert.deepEqual(second.body, first.body);
  assert.equal(mock.count('slot'), 1); assert.equal(result.costEur, 0); assert.equal(costs(store).length, 1);
});

test('a pending request resumes by polling only, without a new charge', async () => {
  let running = true;
  const mock = api(kind => kind === 'status' && running ? json({ status: 'in_progress', request_id: REQUEST }) : undefined);
  const { store, dependencies } = setup({ pollTimeoutMs: 0 });
  await assert.rejects(runHiggsfieldTest(input(), dependencies), { code: 'HIGGSFIELD_PENDING' });
  running = false;
  const result = await runHiggsfieldTest(input({ allowSpend: false }), dependencies);
  assert.equal(result.status, 'generated'); assert.equal(mock.count('submit'), 1); assert.equal(costs(store).length, 1);
});

test('failed generations need --retry-failed; a broken file is rejected and downloaded again for free', async () => {
  let status = 'nsfw', broken = true;
  const mock = api(kind => kind === 'status' && status ? json({ status, request_id: REQUEST }) : kind === 'download' && broken ? new Response('not a video') : undefined);
  const { dependencies } = setup();
  await assert.rejects(runHiggsfieldTest(input(), dependencies), { code: 'HIGGSFIELD_GENERATION_FAILED' });
  await assert.rejects(runHiggsfieldTest(input(), dependencies), { code: 'HIGGSFIELD_GENERATION_FAILED' });
  assert.equal(mock.count('submit'), 1);
  status = null;
  await assert.rejects(runHiggsfieldTest(input({ retryFailed: true }), dependencies), { code: 'HIGGSFIELD_BAD_OUTPUT' });
  assert.equal(mock.count('submit'), 2);
  broken = false;
  assert.equal((await runHiggsfieldTest(input({ allowSpend: false }), dependencies)).status, 'generated');
  assert.equal(mock.count('submit'), 2);
});

test('CLI requires image and prompt and prints the plan', async () => {
  api();
  const { dependencies } = setup();
  let output = '';
  await runHiggsfieldCommand({ positional: ['higgsfield', 'test'], flags: { image: IMAGE, prompt: 'Pan left', model: 'kling-4.5-preview', 'dry-run': true }, log: s => { output += s; }, dependencies });
  assert.match(output, /kling-4\.5-preview · 480p · 5 s/); assert.match(output, /€0\.2450/);
  for (const flags of [{ prompt: 'x' }, { image: IMAGE, prompt: 'x', 'dry-run': true, 'allow-spend': true }]) {
    await assert.rejects(runHiggsfieldCommand({ positional: ['higgsfield', 'test'], flags, dependencies }), { code: 'CLI_USAGE' });
  }
});
