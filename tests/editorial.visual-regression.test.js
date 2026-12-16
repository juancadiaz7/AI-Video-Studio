'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), crypto = require('node:crypto'), path = require('node:path');
const { ROOT, readJson, sha256File } = require('../studio/core/fsx');
const { createAnimator } = require('../studio/animation/render');
test('the user-approved PlotRush demo remains pixel-identical at four independent moments', async () => {
  const base = path.join(ROOT, 'editorial/visual-references/plotrush-approved-v1'), manifest = readJson(path.join(base, 'manifest.json')), spec = readJson(path.join(base, 'scene.json'));
  assert.equal(manifest.authority, 'user');assert.equal(manifest.scope, 'visual-style-only');assert.equal(manifest.permanent, true);
  assert.equal(sha256File(path.join(base, 'demo.mp4')), manifest.videoSha256);
  for (const asset of manifest.assets) { assert.equal(sha256File(path.join(ROOT, asset.file)), asset.sha256);spec.assets[asset.id] = asset.file; }
  const animator = await createAnimator(spec);
  for (const frame of manifest.frames) { animator.frame(frame.time);assert.equal(crypto.createHash('sha256').update(animator.pixels()).digest('hex'), frame.pixelSha256, `Approved frame at ${frame.time}s changed`); }
});
