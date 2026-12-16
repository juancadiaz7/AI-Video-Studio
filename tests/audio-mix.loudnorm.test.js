'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ffmpeg } = require('../studio/core/ffmpeg');
const audioMix = require('../studio/steps/audio-mix');
const { parseArgs } = require('../studio/cli');

test('catalog master loudness reaches the delivery range without filling a silent dramatic gap', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-loudnorm-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const work = name => path.join(dir, name);
  const raw = Buffer.alloc(6 * 48000 * 4);
  for (let frame = 0; frame < 6 * 48000; frame++) {
    const time = frame / 48000;
    const sample = time < 1.8 || time > 5 ? Math.round(5000 * Math.sin(2 * Math.PI * 220 * time)) : 0;
    raw.writeInt16LE(sample, frame * 4);
    raw.writeInt16LE(sample, frame * 4 + 2);
  }
  fs.writeFileSync(work('source.pcm'), raw);
  await ffmpeg(['-f', 's16le', '-ar', '48000', '-ac', '2', '-i', work('source.pcm'), '-c:a', 'pcm_s16le', work('narration.wav')]);
  fs.writeFileSync(work('story.json'), JSON.stringify({ score: { humHz: 50, ticks: [], silence: [{ beforeWord: 1, seconds: 3 }], hits: [], swell: [] } }));
  fs.writeFileSync(work('timeline.json'), JSON.stringify({
    duration: 6,
    words: [{ start: 0.6, end: 1 }, { start: 5, end: 5.4 }],
  }));
  const project = {
    meta: { dir },
    production: { engine: 'catalog', storyboard: 'story.json' },
    mix: { loudnorm: true },
    music: { generator: 'none' },
  };
  await audioMix.run({ project, work });

  const measured = await ffmpeg(['-i', work('mix.wav'), '-af', 'ebur128=peak=true', '-f', 'null', 'NUL'], { quiet: false });
  const integrated = Number(measured.stderr.match(/Integrated loudness:\s*I:\s*(-?[\d.]+) LUFS/)?.[1]);
  const truePeak = Number(measured.stderr.match(/True peak:\s*Peak:\s*(-?[\d.]+) dBFS/)?.[1]);
  assert.ok(integrated >= -16 && integrated <= -14, `integrated loudness ${integrated} LUFS`);
  assert.ok(truePeak <= -1.3, `true peak ${truePeak} dBFS`);
  const pcm = await ffmpeg(['-i', work('mix.wav'), '-f', 's16le', '-ar', '48000', '-ac', '2', 'pipe:1'], { capture: true });
  const from = Math.round(2.2 * 48000) * 4, to = Math.round(4.8 * 48000) * 4;
  for (let offset = from; offset < to; offset += 2)
    assert.ok(Math.abs(pcm.stdout.readInt16LE(offset)) <= 2, `non-silent sample in dramatic pause at ${(offset / 4 / 48000).toFixed(3)} s`);
});

test('produce CLI accepts the explicit offline loudnorm option', () => {
  assert.equal(parseArgs(['produce', '--storyboard=x.json', '--loudnorm']).flags.loudnorm, true);
});
