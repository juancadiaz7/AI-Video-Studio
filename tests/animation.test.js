'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createCanvas } = require('@napi-rs/canvas');
const { normalizeTrack, evalTrack } = require('../studio/animation/timeline');
const { buildParticles } = require('../studio/animation/particles');
const { compileScene, createAnimator } = require('../studio/animation/render');

const tmp = fs.mkdtempSync(path.join(__dirname, '..', '.studio', 'anim-test-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function png(name, color) {
  const c = createCanvas(40, 80), x = c.getContext('2d');
  x.fillStyle = color; x.fillRect(10, 10, 20, 60);
  const f = path.join(tmp, name); fs.writeFileSync(f, c.toBuffer('image/png'));
  return f;
}
const A = png('a.png', '#ff0000'), B = png('b.png', '#00ff00');
const scene = extra => ({
  version: 1, id: 't', size: { width: 64, height: 128 }, fps: 10, duration: 2, cuts: [1],
  assets: { a: A, b: B },
  layers: [
    { id: 'a', type: 'image', src: 'a', group: 'g', from: 0, to: 1, height: 80, x: 32, y: 100, anchor: { x: 0.5, y: 1 } },
    { id: 'b', type: 'image', src: 'b', group: 'g', from: 1, to: 2, height: 80, x: 32, y: 100, anchor: { x: 0.5, y: 1 } },
    ...(extra ?? []),
  ],
});

test('tracks interpolate and equal-time keys make a hard cut', () => {
  const tr = normalizeTrack([[0, 0, 'linear'], [1, 10], [1, 100]], 'x');
  assert.equal(evalTrack(tr, 0.5, 0), 5);
  assert.equal(evalTrack(tr, 1, 0), 100);
  assert.equal(evalTrack(normalizeTrack(7, 'x'), 3, 0), 7);
});

test('particles are deterministic for a seed', () => {
  const def = { seed: 5, rate: 20, life: [1, 2] };
  assert.deepEqual(buildParticles(def, { duration: 3 }), buildParticles(def, { duration: 3 }));
});

test('exclusive group swaps only on a declared cut and never overlap', () => {
  assert.doesNotThrow(() => compileScene(scene()));
  const late = scene(); late.cuts = [1.5];
  assert.throws(() => compileScene(late), { code: 'ANIM_SWAP_OUTSIDE_CUT' });
  const overlap = scene(); overlap.layers[1].from = 0.5;
  assert.throws(() => compileScene(overlap));
});

test('invalid colours and missing assets fail clearly', () => {
  assert.throws(() => compileScene(scene([{ id: 'f', type: 'fill', color: 'red' }])), { code: 'ANIM_BAD_COLOR' });
  assert.throws(() => compileScene({ ...scene(), assets: { a: path.join(tmp, 'missing.png'), b: B } }));
});

test('only one variant is painted at a time', async () => {
  const an = await createAnimator(scene());
  const px = t => { an.frame(t); return an.ctx.getImageData(32, 60, 1, 1).data; };
  const [r1, g1] = px(0.5), [r2, g2] = px(1.5);
  assert.ok(r1 > 200 && g1 < 50);
  assert.ok(g2 > 200 && r2 < 50);
});
