'use strict';
/**
 * Automated quality gate. Verifies the deliverable rather than trusting the
 * pipeline: source narration unchanged, durations, the voice really present
 * in the final mix (waveform correlation at the longest phrase of every scene
 * and at the last phrase), loudness, subtitles, and review frames.
 */
const fs = require('fs');
const { ffmpeg, probe, decodePcm, volumeStats } = require('../core/ffmpeg');
const { readJson, sha256File, writeJson } = require('../core/fsx');
const { StudioError } = require('../core/errors');

/** Best normalised cross-correlation of a 1 s window within ±10 ms. */
function correlate(reference, signal, startSeconds, rate = 16000) {
  const start = Math.round(startSeconds * rate), length = Math.min(rate, reference.length - start - 200);
  let best = -1, lag = 0;
  if (length <= 0) return { correlation: 0, offsetSeconds: 0 };
  for (let offset = -160; offset <= 160; offset += 4) {
    let xy = 0, xx = 0, yy = 0;
    for (let j = 0; j < length; j++) { const a = reference[start + j], b = signal[start + j + offset] ?? 0; xy += a * b; xx += a * a; yy += b * b; }
    const r = xy / Math.sqrt(xx * yy);
    if (r > best) { best = r; lag = offset / rate; }
  }
  return { correlation: +best.toFixed(4), offsetSeconds: lag };
}

function voiceCheckpoints(timeline) {
  const checks = timeline.scenes.filter(s => s.lastPhrase >= s.firstPhrase).map(s => {
    const longest = timeline.phrases.slice(s.firstPhrase, s.lastPhrase + 1).reduce((a, b) => (a.end - a.start > b.end - b.start ? a : b));
    return { name: s.name, start: longest.start + 0.15 };
  });
  if (timeline.phrases.length) checks.push({ name: 'last phrase', start: timeline.phrases.at(-1).start + 0.12 });
  return checks;
}

module.exports = {
  id: 'quality.verify', version: 1, title: 'Verify deliverable',
  description: 'Automatic QA of the final file: durations, voice presence and sync, loudness, subtitles, review frames.',
  permissions: ['fs:read-output', 'fs:write-output'], cost: 'local',
  deps: ['video.mux'],
  enabled: () => true,
  key: ({ project }) => ({ verify: project.verify, reviewFrames: project.export.reviewFrames }),
  outputs: ({ out }) => [out('comprobacion.json')],
  async run({ project, work, out, log }) {
    const timeline = readJson(work('timeline.json')), file = out(project.export.filename), v = project.verify, problems = [];
    const info = probe(file), video = info.streams.find(s => s.codec_type === 'video'), audio = info.streams.find(s => s.codec_type === 'audio');
    writeJson(out('verificacion.json'), info);
    if (!video || !audio) throw new StudioError('QUALITY_STREAMS', 'The output must contain one video and one audio stream.');
    if (+video.width !== project.format.width || +video.height !== project.format.height) problems.push(`resolution ${video.width}x${video.height}`);
    if (project.narration.provider === 'file' && sha256File(project.narration.file) !== timeline.sourceSha256) problems.push('source narration changed after synchronisation');
    const speechEnd = timeline.decodedDuration ?? timeline.words.at(-1)?.end ?? timeline.phrases.at(-1)?.end ?? 0;
    if (+video.duration < timeline.duration - 0.1) problems.push(`video lasts ${video.duration} s, expected ${timeline.duration}`);
    if (+audio.duration < speechEnd) problems.push(`audio ends at ${audio.duration} s before the speech (${speechEnd})`);
    const stats = await volumeStats(file);
    fs.writeFileSync(out('niveles-audio.txt'), stats.log);
    if (!Number.isFinite(stats.meanDb) || stats.meanDb < v.minMeanDb) problems.push(`mean volume ${stats.meanDb} dB < ${v.minMeanDb} dB`);
    let voiceChecks = [];
    if (v.voice && project.narration.provider !== 'none' && timeline.phrases.length) {
      const [reference, mix] = await Promise.all([decodePcm(work('narration.wav')), decodePcm(file)]);
      voiceChecks = voiceCheckpoints(timeline).map(c => ({ ...c, ...correlate(reference, mix, c.start) }));
      for (const c of voiceChecks) if (c.correlation < v.minCorrelation) problems.push(`voice correlation ${c.correlation} at ${c.name}`);
    }
    let captionEvents = 0;
    if (project.captions.mode !== 'none') {
      const ass = fs.readFileSync(work('captions.ass'), 'utf8');
      captionEvents = (ass.match(/^Dialogue:/gm) ?? []).length;
      if (!captionEvents) problems.push('no subtitle events');
    }
    const frames = project.export.reviewFrames.length ? project.export.reviewFrames : timeline.scenes.map((s, i) => ({ time: (s.start + s.end) / 2, label: `escena-${i + 1}` }));
    for (const f of frames) if (f.time < timeline.duration) await ffmpeg(['-ss', String(f.time), '-i', file, '-frames:v', '1', '-q:v', '3', out(`revision-${f.label}.jpg`)]);
    const audit = {
      file: project.export.filename, passed: problems.length === 0, problems,
      videoDuration: +video.duration, audioDuration: +audio.duration, timelineDuration: timeline.duration, speechEnd,
      meanVolumeDb: stats.meanDb, peakVolumeDb: stats.peakDb, voiceChecks, captionEvents,
      tempos: timeline.scenes.map(s => s.tempo), speedAltered: timeline.scenes.some(s => s.tempo !== 1),
      reviewFrames: frames.map(f => `revision-${f.label}.jpg`),
    };
    writeJson(out('comprobacion.json'), audit);
    if (problems.length) throw new StudioError('QUALITY_FAILED', `Quality checks failed: ${problems.join('; ')}`, { details: audit });
    log(`  OK · ${audit.videoDuration.toFixed(2)} s · ${stats.meanDb} dB · voice ${voiceChecks.map(c => c.correlation).join('/') || 'n/a'}`);
    return { passed: true, meanVolumeDb: stats.meanDb, minCorrelation: Math.min(...voiceChecks.map(c => c.correlation), 1) };
  },
  correlate, voiceCheckpoints,
};
