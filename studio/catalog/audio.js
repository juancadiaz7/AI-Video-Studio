'use strict';
const fs = require('fs'), path = require('path');
const { ROOT, readJson, writeJson, hashValue, sha256File } = require('../core/fsx');
const { decodePcm, ffmpeg } = require('../core/ffmpeg');
const { StudioError } = require('../core/errors');
const { loadCatalog } = require('./index');
function recordingInfo(id, { catalog = loadCatalog() } = {}) {
  const definition = catalog.data.recordings[id];
  if (!definition) throw new StudioError('CATALOG_RECORDING', `Unknown existing recording ${id}.`);
  const source = path.resolve(ROOT, definition.record);
  if (!fs.existsSync(source)) throw new StudioError('CATALOG_RECORDING_MISSING', `Existing recording metadata is missing: ${id}. No TTS fallback is allowed.`);
  const result = readJson(source).result, clips = definition.scenes.map(scene => result.scenes?.find(s => s.id === scene));
  if (clips.some(c => !c || !c.words?.length || !fs.existsSync(c.audio))) throw new StudioError('CATALOG_RECORDING_MISSING', `Audio or exact alignment for ${id} is missing. Nothing will be synthesized.`);
  const transcript = clips.flatMap(c => c.words.map(w => w.text)).join(' ');
  return { definition, clips, transcript, fingerprint: hashValue({ definition, clips: clips.map(c => ({ id: c.id, audioHash: sha256File(c.audio), words: c.words })) }) };
}
/** Local editing of existing takes, never synthesis: only edge silence is removed, with safety margins. */
async function prepareRecording(id, { catalog = loadCatalog(), cacheRoot = path.join(ROOT, '.studio/cache/catalog-audio') } = {}) {
  const info = recordingInfo(id, { catalog }), dir = path.join(cacheRoot, info.fingerprint), metadata = path.join(dir, 'recording.json'), audio = path.join(dir, 'narration.wav');
  if (fs.existsSync(metadata) && fs.existsSync(audio)) { const cached = readJson(metadata);if (cached.audioHash === sha256File(audio)) return { ...cached, audio, cached: true }; }
  fs.mkdirSync(dir, { recursive: true });
  const parts = [], words = [], sources = [];let cursor = 0;
  for (const [index, clip] of info.clips.entries()) {
    const samples = await decodePcm(clip.audio), window = 160, active = [];
    for (let i = 0; i + window <= samples.length; i += window) { let power = 0;for (let j = 0; j < window; j++) power += samples[i + j] ** 2;if (Math.sqrt(power / window) > 0.006) active.push(i / 16000); }
    if (!active.length) throw new StudioError('CATALOG_AUDIO_SILENT', 'The existing source contains no measurable speech.');
    const start = Math.max(0, Math.min(clip.words[0].offset, active[0]) - 0.05), end = Math.min(samples.length / 16000, active.at(-1) + 0.1);
    const length = Math.round((end - start) * 48000) / 48000, gap = index + 1 < info.clips.length ? info.definition.sentenceGap : 0.08;
    const output = path.join(dir, `part-${index}.wav`);
    await ffmpeg(['-i', clip.audio, '-af', `atrim=start=${start}:end=${start + length},asetpts=N/SR/TB,aresample=48000,apad=pad_dur=${gap}`, '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', output]);
    for (const word of clip.words) {
      const offset = Math.max(0, word.offset - start), wordEnd = Math.min(length, word.offset + word.duration - start);
      if (wordEnd <= offset) throw new StudioError('CATALOG_ALIGNMENT', 'Removing edge silence would remove a spoken word; operation stopped.');
      words.push({ text: word.text, start: cursor + offset, end: cursor + wordEnd });
    }
    sources.push({ id: clip.id, file: clip.audio, sha256: sha256File(clip.audio), trimmedStart: start, trimmedEnd: end, sentenceGap: gap });
    parts.push(output);cursor += length + gap;
  }
  const list = path.join(dir, 'concat.txt');fs.writeFileSync(list, parts.map(file => `file '${path.basename(file)}'`).join('\n'));
  await ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', audio]);
  const record = { version: 1, recording: id, fingerprint: info.fingerprint, audio, audioHash: sha256File(audio), duration: cursor, words, transcript: info.transcript, sources, apiCalls: 0, costEur: 0 };
  writeJson(metadata, record);return { ...record, cached: false };
}
module.exports = { recordingInfo, prepareRecording };
