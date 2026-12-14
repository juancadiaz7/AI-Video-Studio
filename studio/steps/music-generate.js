'use strict';
/**
 * Original procedural score: sustained chords with harmonics, bass pulses,
 * synthetic drums, risers on "hits" and stereo ambience. Fully deterministic:
 * the same parameters always produce byte-identical audio (seeded noise).
 */
const fs = require('fs');
const { writeFileAtomic } = require('../core/fsx');
const { StudioError } = require('../core/errors');

function renderProcedural(m) {
  const sr = 48000, seconds = m.duration, N = Math.round(sr * seconds);
  const left = new Float32Array(N), right = new Float32Array(N);
  const chords = m.chords, beatLen = m.beat, energyTable = m.energy ?? [], energyEnd = m.energyEnd ?? 0.55, hits = m.hits ?? [];
  const drums = m.drums ?? 1, fadeIn = m.fadeIn ?? 2, fadeOut = m.fadeOut ?? 3;
  let seed = m.seed ?? 1;
  const noise = () => { seed = (Math.imul(seed, 1664525) + 1013904223) | 0; return (seed >>> 0) / 2147483648 - 1; };
  for (let k = 0; k < N; k++) {
    const t = k / sr, beat = t / beatLen, bar = Math.floor(beat / 4), phase = beat % 1;
    const chord = chords[bar % chords.length], swell = .45 + .55 * Math.sin(Math.PI * ((beat / 4) % 1));
    const energy = energyTable.find(e => t < e.until)?.level ?? energyEnd;
    let l = 0, r = 0;
    for (let j = 0; j < chord.length; j++) {
      const f = chord[j];
      for (let h = 1; h <= 4; h++) {
        const a = .023 * energy * swell / h;
        l += a * Math.sin(2 * Math.PI * f * h * t + .008 * Math.sin(t * 4));
        r += a * Math.sin(2 * Math.PI * f * 1.0015 * h * t);
      }
    }
    const bass = chord[0] / 2;
    const pulse = Math.exp(-phase * 6) * (.09 * Math.sin(2 * Math.PI * bass * t) + .03 * Math.sin(2 * Math.PI * bass * 2 * t));
    const drumAge = (beat % 2) * beatLen;
    const drum = drums * .21 * energy * Math.exp(-drumAge * 13) * Math.sin(2 * Math.PI * (43 * drumAge + 3 * (1 - Math.exp(-drumAge * 20))));
    const hiss = noise() * .045 * energy * Math.exp(-phase * 22);
    let rise = 0;
    for (const hit of hits) {
      const age = t - hit;
      if (age >= -1.6 && age < 0) rise += noise() * .035 * (1 + age / 1.6);
      if (age >= 0 && age < 2) rise += noise() * .11 * Math.exp(-age * 3) + .12 * Math.sin(2 * Math.PI * 38 * age) * Math.exp(-age * 4);
    }
    const fade = Math.min(1, t / fadeIn, (seconds - t) / fadeOut);
    left[k] = (l + pulse + drum + hiss + rise) * fade; right[k] = (r + pulse + drum - hiss * .45 + rise) * fade;
  }
  for (let k = 18000; k < N; k++) { left[k] += right[k - 18000] * .17; right[k] += left[k - 23000 < 0 ? 0 : k - 23000] * .14; }
  const wav = Buffer.alloc(44 + N * 4);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(sr, 24); wav.writeUInt32LE(sr * 4, 28); wav.writeUInt16LE(4, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(N * 4, 40);
  for (let k = 0; k < N; k++) { wav.writeInt16LE(Math.round(Math.tanh(left[k]) * 28000), 44 + k * 4); wav.writeInt16LE(Math.round(Math.tanh(right[k]) * 28000), 46 + k * 4); }
  return wav;
}

const PROCEDURAL_DEFAULTS = { seed: 173, beat: 0.625, chords: [[146.832, 174.614, 220], [116.541, 146.832, 174.614], [130.813, 174.614, 220], [130.813, 164.814, 195.998]], energy: [], energyEnd: 0.7, hits: [] };
const params = (project, timeline) => ({ ...PROCEDURAL_DEFAULTS, ...project.music, duration: project.music.duration ?? Math.ceil(timeline.duration) });

module.exports = {
  id: 'music.generate', version: 1, title: 'Generate music',
  description: 'Creates the music bed: deterministic procedural score or a user-supplied file.',
  permissions: ['fs:write-work'], cost: 'local',
  deps: ['narration.sync'], hashDeps: [],
  enabled: project => project.music.generator !== 'none',
  key: ({ project, result }) => (project.music.generator === 'file' ? { file: require('../core/fsx').sha256File(project.music.file) } : params(project, result('narration.sync'))),
  outputs: ({ work }) => [work('music.wav')],
  async run({ project, work, result }) {
    if (project.music.generator === 'file') {
      if (!fs.existsSync(project.music.file)) throw new StudioError('MUSIC_MISSING', `Music file not found: ${project.music.file}`);
      const { ffmpeg } = require('../core/ffmpeg');
      await ffmpeg(['-i', project.music.file, '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', work('music.wav')]);
      return { generator: 'file' };
    }
    const p = params(project, result('narration.sync'));
    writeFileAtomic(work('music.wav'), renderProcedural(p));
    return { generator: 'procedural', duration: p.duration, seed: p.seed };
  },
  renderProcedural,
};
