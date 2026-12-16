'use strict';
/**
 * Automated quality gate. Verifies the deliverable rather than trusting the
 * pipeline: source narration unchanged, durations, the voice really present
 * in the final mix, loudness, subtitles, and review frames. Continuous takes
 * use all aligned speech spans, independent of cuts and dramatic pauses.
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

// Sum the dot products over real word intervals at ONE common lag. Do not
// concatenate samples across pauses or include the musical tail of a short line.
function alignedCorrelation(reference, signal, words, rate = 16000) {
  const spans = words.map(w => [Math.round(w.start * rate), Math.round(w.end * rate)]);
  const invalid = { correlation: 0, offsetSeconds: 0 };
  if (!spans.length || spans.some(([a,b],i) => !(a >= 0 && b > a && b <= reference.length && b <= signal.length)
    || (i && a < spans[i-1][1] - rate*.002))) return invalid;
  let best = -1, lag = 0;
  for (let offset=-160; offset<=160; offset+=4) {
    let xx=0, xy=0, yy=0;
    for (const [a,b] of spans) for (let i=a; i<b; i++) {
      const x=reference[i], y=signal[i+offset] ?? 0;
      xx+=x*x; xy+=x*y; yy+=y*y;
    }
    if (!xx || !yy) continue;
    const r=xy/Math.sqrt(xx*yy);
    if (r>best) { best=r; lag=offset; }
  }
  return { correlation:+best.toFixed(4), offsetSeconds:lag/rate };
}

function estimateMasterGain(reference, score, signal, word, rate = 16000) {
  const margin = Math.round(0.3 * rate);
  const start = Math.max(0, Math.round(word.start * rate) - margin);
  const end = Math.min(reference.length, score.length, signal.length, Math.round(word.end * rate) + margin);
  let xy = 0, xx = 0;
  for (let i = start; i < end; i++) {
    const expected = reference[i] + score[i];
    xy += expected * signal[i];
    xx += expected * expected;
  }
  if (!xx || !Number.isFinite(xy / xx)) throw new StudioError('QUALITY_ALIGNMENT', `Cannot estimate master gain around word at ${word.start}s.`);
  return xy / xx;
}

function alignedCorrelationWithScore(reference, signal, words, score, rate = 16000) {
  const spans = words.map(w => [Math.round(w.start * rate), Math.round(w.end * rate)]);
  const invalid = { correlation: 0, offsetSeconds: 0 };
  if (!spans.length || spans.some(([a,b],i) => !(a >= 0 && b > a && b <= reference.length && b <= signal.length && b <= score.length)
    || (i && a < spans[i-1][1] - rate*.002))) return invalid;
  const gains = words.map(w => estimateMasterGain(reference, score, signal, w, rate));
  let best = -1, lag = 0;
  for (let offset=-160; offset<=160; offset+=4) {
    let xx=0, xy=0, yy=0;
    for (const [index,[a,b]] of spans.entries()) for (let i=a; i<b; i++) {
      const sample = i + offset;
      const x=reference[i], y=(signal[sample] ?? 0)-(score[sample] ?? 0)*gains[index];
      xx+=x*x; xy+=x*y; yy+=y*y;
    }
    if (!xx || !yy) continue;
    const r=xy/Math.sqrt(xx*yy);
    if (r>best) { best=r; lag=offset; }
  }
  return { correlation:+best.toFixed(4), offsetSeconds:lag/rate };
}

function continuousChecks(timeline, reference, mix, score) {
  const {words, scenes, phrases} = timeline;
  if (!words?.length || !scenes.length || !phrases.length || words.some(w => !Number.isInteger(w.scene) || !scenes[w.scene]))
    throw new StudioError('QUALITY_ALIGNMENT','Missing or invalid continuous word alignment.');
  const check = (name, spans) => ({
    name, start:spans[0]?.start, end:spans.at(-1)?.end, words:spans.length,
    ...alignedCorrelation(reference,mix,spans),
  });
  const checks=scenes.map((s,i)=>check(s.name ?? s.id,words.filter(w=>w.scene===i)));
  const last=phrases.at(-1);
  checks.push(check('last phrase',words.filter(w=>w.start>=last.start && w.end<=last.end)));
  if (score) {
    // Master loudness processing scales the score with the narration. Estimate
    // that gain around each word before isolating it from the final mix.
    for (const [i,w] of words.entries()) checks.push({
      name:'word '+(i+1), start:w.start, end:w.end, source:'mp4-minus-score',
      ...alignedCorrelationWithScore(reference,mix,[w],score),
    });
  }
  return checks;
}

module.exports = {
  id: 'quality.verify', version: 3, title: 'Verify deliverable',
  description: 'Automatic QA of the final file: durations, voice presence and sync, loudness, subtitles, review frames.',
  permissions: ['fs:read-output', 'fs:write-output'], cost: 'local',
  deps: ['video.mux'],
  enabled: () => true,
  key: ({ project }) => ({ verify: project.verify, reviewFrames: project.export.reviewFrames }),
  outputs: ({ out }) => [out('comprobacion.json')],
  async run({ project, work, out, log, result }) {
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
    if (v.voice && project.narration.provider !== 'none' && (timeline.phrases.length || timeline.mode === 'continuous')) {
      const [reference, mix] = await Promise.all([decodePcm(work('narration.wav')), decodePcm(file)]);
      if (timeline.mode === 'continuous') {
        const score = result?.('audio.mix')?.mode === 'catalog-score' ? await decodePcm(work('catalog-score.wav')) : null;
        voiceChecks = continuousChecks(timeline,reference,mix,score);
      } else {
        voiceChecks = voiceCheckpoints(timeline).map(c => ({ ...c, ...correlate(reference, mix, c.start) }));
      }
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
    const sceneChecks = voiceChecks.filter(c => !c.source);
    log(`  OK · ${audit.videoDuration.toFixed(2)} s · ${stats.meanDb} dB · voice ${sceneChecks.map(c => c.correlation).join('/') || 'n/a'}`);
    return { passed: true, meanVolumeDb: stats.meanDb, minCorrelation: Math.min(...voiceChecks.map(c => c.correlation), 1) };
  },
  correlate, voiceCheckpoints, continuousChecks,
};
