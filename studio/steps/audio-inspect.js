'use strict';
const fs = require('fs');
const { ffmpeg, probe, bufferToFloat32 } = require('../core/ffmpeg');
const { sha256File, writeFileAtomic } = require('../core/fsx');
const { StudioError } = require('../core/errors');

/** Parses ffmpeg silencedetect output into speech intervals between pauses. */
function speechIntervals(log, duration) {
  const starts = [...log.matchAll(/silence_start: ([-\d.]+)/g)].map(m => Math.max(0, +m[1]));
  const ends = [...log.matchAll(/silence_end: ([\d.]+)/g)].map(m => +m[1]);
  const out = [];
  for (let i = 0; i <= starts.length; i++) {
    const start = i === 0 ? 0 : ends[i - 1], end = i === starts.length ? duration : starts[i];
    if (start === undefined) break; // trailing silence reaching the end of the file
    if (end - start > 0.02) out.push({ start, end });
  }
  return { silences: starts.map((s, i) => ({ start: s, end: ends[i] ?? duration })), speech: out };
}

module.exports = {
  id: 'audio.inspect', version: 1, title: 'Inspect narration audio',
  description: 'Probes the narration file, detects pauses and decodes 16 kHz PCM for analysis and verification.',
  permissions: ['fs:read-input', 'fs:write-work'], cost: 'local',
  deps: [],
  enabled: project => project.narration.provider === 'file',
  key: ({ project }) => ({ source: sha256File(project.narration.file), silenceDb: project.narration.analysis.silenceDb, minSilence: project.narration.analysis.minSilence }),
  outputs: ({ work }) => [work('narration-16k.f32')],
  async run({ project, work }) {
    const file = project.narration.file;
    if (!fs.existsSync(file)) throw new StudioError('NARRATION_MISSING', `Narration file not found: ${file}`);
    const info = probe(file), audio = info.streams.find(s => s.codec_type === 'audio');
    if (!audio) throw new StudioError('NARRATION_NO_AUDIO', `${file} has no audio stream`);
    const { analysis } = project.narration;
    const { stderr } = await ffmpeg(['-i', file, '-af', `silencedetect=noise=${analysis.silenceDb}dB:d=${analysis.minSilence.toFixed(2)},volumedetect`, '-f', 'null', '-'], { quiet: false });
    const { stdout } = await ffmpeg(['-i', file, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_f32le', '-f', 'f32le', 'pipe:1'], { capture: true });
    writeFileAtomic(work('narration-16k.f32'), stdout);
    const decodedDuration = bufferToFloat32(stdout).length / 16000;
    const { silences, speech } = speechIntervals(stderr, decodedDuration);
    return {
      sourceSha256: sha256File(file), decodedDuration, silences, speech,
      meanDb: Number(stderr.match(/mean_volume: ([-\d.]+)/)?.[1]), peakDb: Number(stderr.match(/max_volume: ([-\d.]+)/)?.[1]),
      format: { codec: audio.codec_name, sampleRate: +audio.sample_rate, channels: audio.channels, duration: +info.format.duration },
    };
  },
  speechIntervals,
};
