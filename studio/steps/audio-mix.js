'use strict';
/**
 * Mixes narration and music into a full-length 48 kHz stereo track.
 *  - envelope:  music ducks under each phrase with smooth attack/release ramps.
 *  - sidechain: music compressed by the (optionally loudness-normalised) voice.
 *  - constant:  fixed music level.
 */
const fs = require('fs');
const { ffmpeg, probe } = require('../core/ffmpeg');
const { readJson } = require('../core/fsx');
const { StudioError } = require('../core/errors');
const MASTER_LUFS = -15;
const MASTER_TRUE_PEAK = -1.5;

function envelopeExpression(phrases, { musicBase, duckDepth, attack, release }) {
  if (!phrases.length) return String(musicBase);
  const envelopes = phrases.map(p => `min(clip((t-(${p.start - attack}))/${attack},0,1),clip(((${p.end + release})-t)/${release},0,1))`);
  const envelope = envelopes.reduce((a, b) => (a ? `max(${a},${b})` : b), '');
  return `${musicBase}-${duckDepth}*(${envelope})`;
}

function catalogScore(project) {
  if (project.production?.engine !== 'catalog') return null;
  return readJson(require('path').resolve(project.meta.dir,project.production.storyboard)).score ?? null;
}
function parseLoudnormStats(stderr) {
  const json = stderr.match(/\{\s*"input_i"[\s\S]*?\}/)?.[0];
  if (!json) throw new StudioError('AUDIO_LOUDNESS_MEASURE', 'FFmpeg did not return loudness measurements for the master mix.');
  const stats = JSON.parse(json);
  for (const key of ['input_i', 'input_tp', 'input_lra', 'input_thresh', 'target_offset'])
    if (!Number.isFinite(Number(stats[key]))) throw new StudioError('AUDIO_LOUDNESS_MEASURE', `FFmpeg returned an invalid ${key} loudness measurement.`);
  return stats;
}
module.exports = {
  id: 'audio.mix', version: 4, title: 'Mix audio',
  description: 'Combines narration and music (ducking, fades, limiter) into the final audio track.',
  permissions: ['fs:read-work', 'fs:write-work'], cost: 'local',
  deps: ['narration.sync', 'music.generate'],
  enabled: () => true,
  key: ({ project }) => {
    const score = catalogScore(project);
    return { mix: project.mix, music: project.music.generator, ...(score ? { score, scoreVersion: 2, scoreCode: require('../core/fsx').sha256File(require('path').join(__dirname, '../catalog/score.js')) } : {}) };
  },
  outputs: ({ work }) => [work('mix.wav')],
  async run({ project, work }) {
    const timeline = readJson(work('timeline.json')), duration = timeline.duration, m = project.mix, out = work('mix.wav');
    const voice = work('narration.wav'), hasMusic = project.music.generator !== 'none';
    // loudnorm shifts timestamps and the limiter can drop a few ms at the end: regenerate PTS, pad, then -t trims exactly.
    const pad = `,apad=whole_dur=${duration}`;
    const voiceChain = m.loudnorm ? 'loudnorm=I=-16:TP=-2:LRA=8,aresample=48000,asetpts=N/SR/TB' : 'anull';
    const score = catalogScore(project);
    if (score) {
      const bed = work('catalog-score.wav');
      fs.writeFileSync(bed,require('../catalog/score').renderScore(score,timeline));
      const mixed = '[0:a][1:a]amix=inputs=2:duration=first:normalize=0';
      if (m.loudnorm) {
        const analysis = await ffmpeg(['-i', voice, '-i', bed, '-filter_complex', `${mixed},loudnorm=I=${MASTER_LUFS}:TP=${MASTER_TRUE_PEAK}:LRA=8:print_format=json`, '-f', 'null', 'NUL'], { quiet: false });
        const stats = parseLoudnormStats(analysis.stderr);
        const normalizer = `loudnorm=I=${MASTER_LUFS}:TP=${MASTER_TRUE_PEAK}:LRA=8:measured_I=${stats.input_i}:measured_TP=${stats.input_tp}:measured_LRA=${stats.input_lra}:measured_thresh=${stats.input_thresh}:offset=${stats.target_offset}:linear=true:print_format=summary`;
        const master = `${normalizer},aresample=48000,asetpts=N/SR/TB,apad=whole_dur=${duration},atrim=duration=${duration}`;
        await ffmpeg(['-i', voice, '-i', bed, '-filter_complex', `${mixed},${master}`, '-t', String(duration), '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', out]);
      } else {
        await ffmpeg(['-i',voice,'-i',bed,'-filter_complex',`${mixed},alimiter=limit=0.95:latency=1${pad}`,'-t',String(duration),'-ar','48000','-ac','2','-c:a','pcm_s16le',out]);
      }
    } else if (!hasMusic) {
      await ffmpeg(['-i', voice, '-af', `${voiceChain},alimiter=limit=0.95:latency=1${pad}`, '-t', String(duration), '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', out]);
    } else if (m.mode === 'sidechain') {
      const music = `[1:a]volume=${m.musicVolume ?? 0.75},afade=t=out:st=${Math.max(0, duration - m.fadeOut)}:d=${m.fadeOut},atrim=duration=${duration}[score]`;
      await ffmpeg(['-i', voice, '-stream_loop', '-1', '-i', work('music.wav'), '-filter_complex',
        `[0:a]${voiceChain},asplit=2[voice][side];${music};[score][side]sidechaincompress=threshold=0.025:ratio=5:attack=20:release=450[duck];[voice][duck]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95:latency=1${pad}[a]`,
        '-map', '[a]', '-t', String(duration), '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', out]);
    } else {
      const volume = m.mode === 'envelope' ? envelopeExpression(timeline.phrases, m) : String(m.musicVolume ?? 0.25);
      const bed = work('music-bed.wav');
      await ffmpeg(['-stream_loop', '-1', '-i', work('music.wav'), '-af', `volume='${volume}':eval=frame,afade=t=out:st=${Math.max(0, duration - m.fadeOut)}:d=${m.fadeOut},atrim=duration=${duration}`, '-t', String(duration), '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', bed]);
      await ffmpeg(['-i', voice, '-i', bed, '-filter_complex', `[0:a]${voiceChain}[v];[v][1:a]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95:latency=1${pad}[a]`, '-map', '[a]', '-t', String(duration), '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', out]);
      fs.rmSync(bed, { force: true });
    }
    const got = +probe(out).format.duration;
    if (got < duration - 0.01) throw new StudioError('MIX_TOO_SHORT', `Mixed audio lasts ${got} s, timeline needs ${duration} s.`);
    return { duration: got, mode: score ? 'catalog-score' : hasMusic ? m.mode : 'voice-only' };
  },
  envelopeExpression,
};
