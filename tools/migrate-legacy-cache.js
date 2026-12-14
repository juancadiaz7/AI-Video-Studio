#!/usr/bin/env node
'use strict';
/**
 * One-off migration of the caches created by the original scripts, so the
 * legacy projects re-render offline without new TTS calls or model downloads:
 *   tmp/voice-N/{audio.mp3,metadata.json}  -> .studio/cache/tts/<key>/
 *   tmp/models/                            -> .studio/models/
 * Safe to run repeatedly; it never deletes the originals.
 */
const fs = require('fs');
const path = require('path');
const { ROOT, ensureDir } = require('../studio/core/fsx');
const { edgeTts } = require('../studio/providers');

const LEGACY_VOICE = { voice: 'es-ES-AlvaroNeural', rate: 1.04, pitch: '-5Hz' };
const scenes = JSON.parse(fs.readFileSync(path.join(ROOT, 'script.json'), 'utf8'));
let migrated = 0;
scenes.forEach((s, i) => {
  const src = path.join(ROOT, 'tmp', `voice-${i}`);
  if (!fs.existsSync(path.join(src, 'audio.mp3')) || !fs.existsSync(path.join(src, 'metadata.json'))) return;
  const dir = path.dirname(edgeTts.cachePath({ text: s.text, ...LEGACY_VOICE }));
  if (fs.existsSync(path.join(dir, 'metadata.json'))) return;
  ensureDir(dir);
  for (const f of ['audio.mp3', 'metadata.json']) fs.copyFileSync(path.join(src, f), path.join(dir, f));
  migrated++;
});
console.log(`TTS clips migrated: ${migrated}`);

const models = path.join(ROOT, 'tmp', 'models'), target = path.join(ROOT, '.studio', 'models');
if (fs.existsSync(models) && !fs.existsSync(target)) {
  fs.cpSync(models, target, { recursive: true });
  console.log('Whisper models copied to .studio/models');
}
