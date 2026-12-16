'use strict';
/**
 * Builds the master timeline (scene boundaries, phrases, words) and the
 * narration track (48 kHz stereo WAV covering the whole video).
 *  - file: timing comes from measured pauses in the recording; the reviewed
 *    transcript in the project supplies the text. Speed is never altered.
 *  - tts:  one clip per scene; scenes fit the speech ("natural") or the speech
 *    is time-stretched into fixed slots within safe tempo limits ("slot").
 *  - none: fixed scene durations and a silent narration track.
 */
const fs = require('fs');
const path = require('path');
const { ffmpeg } = require('../core/ffmpeg');
const { writeJson, readJson, sha256File } = require('../core/fsx');
const { StudioError } = require('../core/errors');

const frameCeil = (t, fps) => Math.ceil(t * fps - 1e-6) / fps;

function validatePhrases(phrases) {
  phrases.forEach((p, i) => {
    if (!(p.end > p.start) || p.start < (phrases[i - 1]?.end ?? 0)) throw new StudioError('NARRATION_INTERVALS', `Invalid phrase interval ${i + 1}: ${p.start}–${p.end}`);
  });
}

function fileTimeline(project, inspect) {
  if (project.narration.alignment) {
    const record = readJson(project.narration.alignment);
    if (record.audioHash && record.audioHash !== inspect.sourceSha256) throw new StudioError('NARRATION_ALIGNMENT', 'Alignment was prepared for different audio bytes.');
    const timeline = require('../core/continuous-narration').continuousTimeline({ ...project, narration: { ...project.narration, tts: { ...project.narration.tts, leadIn: 0, tail: project.narration.analysis.tail } } }, { audio: project.narration.file, duration: inspect.decodedDuration, words: record.words.map(w => ({ text: w.text, offset: w.start, duration: w.end - w.start })) });
    return { ...timeline, sourceSha256: inspect.sourceSha256, decodedDuration: inspect.decodedDuration };
  }
  const groups = project.scenes.map(s => s.narration.phrases), texts = groups.flat(), speech = inspect.speech;
  if (speech.length !== texts.length) {
    throw new StudioError('NARRATION_SEGMENTATION', `The recording has ${speech.length} pause-delimited speech intervals but the project lists ${texts.length} phrases.`, {
      hint: 'Each entry of scenes[].narration.phrases must match one interval. Adjust the phrases or narration.analysis.silenceDb/minSilence. Run with --asr to see what was said in each interval.',
      details: speech.map((s, i) => `${i + 1}: ${s.start.toFixed(2)}–${s.end.toFixed(2)}`),
    });
  }
  let index = 0;
  const firsts = groups.map(g => { const f = index; index += g.length; return f; });
  const phrases = speech.map((s, i) => ({ start: s.start, end: s.end, text: texts[i], scene: firsts.findLastIndex(f => i >= f) }));
  validatePhrases(phrases);
  const duration = frameCeil(inspect.decodedDuration + project.narration.analysis.tail, project.format.fps);
  const starts = firsts.map((f, i) => (i === 0 ? 0 : (phrases[f - 1].end + phrases[f].start) / 2));
  const scenes = project.scenes.map((s, i) => ({ id: s.id, name: s.name ?? s.id, start: starts[i], end: starts[i + 1] ?? duration, firstPhrase: firsts[i], lastPhrase: (firsts[i + 1] ?? phrases.length) - 1, tempo: 1 }));
  return { duration, decodedDuration: inspect.decodedDuration, sourceSha256: inspect.sourceSha256, scenes, phrases, words: [] };
}

/** Sentence-level phrases from word timings; falls back to one phrase per scene if tokens do not line up. */
function sentencePhrases(text, words, sceneIndex) {
  const sentences = text.match(/[^.!?…;:]+[.!?…;:]*/g)?.map(s => s.trim()).filter(Boolean) ?? [text];
  const counts = sentences.map(s => s.split(/\s+/).length);
  if (!words.length) return [];
  if (counts.reduce((a, b) => a + b, 0) !== words.length) return [{ start: words[0].start, end: words.at(-1).end, text, scene: sceneIndex }];
  let k = 0;
  return sentences.map((s, i) => { const w = words.slice(k, k + counts[i]); k += counts[i]; return { start: w[0].start, end: w.at(-1).end, text: s, scene: sceneIndex }; });
}

function ttsTimeline(project, tts) {
  if (tts.mode === 'continuous') return require('../core/continuous-narration').continuousTimeline(project, tts.narration);
  const cfg = project.narration.tts, fps = project.format.fps, fixed = project.timing.mode === 'fixed';
  const byId = Object.fromEntries(tts.scenes.map(s => [s.id, s]));
  const scenes = [], phrases = [], words = [];
  let cursor = 0;
  project.scenes.forEach((s, i) => {
    const clip = byId[s.id], speech = clip?.duration ?? 0;
    let tempo = 1, duration;
    if (cfg.fit === 'slot') {
      tempo = speech ? speech / cfg.slot.length : 1; duration = s.duration;
    } else if (fixed) {
      duration = s.duration; const room = duration - cfg.leadIn - 0.1;
      if (speech > room) tempo = speech / room;
    } else duration = Math.max(project.timing.minSceneDuration, s.duration ?? 0, cfg.leadIn + speech + cfg.tail);
    if (tempo < cfg.tempo.min || tempo > cfg.tempo.max) {
      throw new StudioError('TEMPO_OUT_OF_RANGE', `Scene ${s.id} would need narration tempo ×${tempo.toFixed(3)}, outside the allowed ${cfg.tempo.min}–${cfg.tempo.max}.`, { hint: 'Shorten the scene text, lengthen the scene/slot, or use fit "natural" so the scene follows the speech.' });
    }
    if (i === project.scenes.length - 1) duration += project.timing.endPadding;
    duration = frameCeil(duration, fps);
    const start = cursor, end = cursor + duration; cursor = end;
    const sceneWords = (clip?.words ?? []).map(w => ({ text: w.text, start: start + cfg.leadIn + w.offset / tempo, end: start + cfg.leadIn + (w.offset + w.duration) / tempo, scene: i }));
    const firstPhrase = phrases.length;
    phrases.push(...sentencePhrases(s.narration?.text ?? '', sceneWords, i));
    words.push(...sceneWords);
    scenes.push({ id: s.id, name: s.name ?? s.id, start, end, firstPhrase, lastPhrase: phrases.length - 1, tempo: +tempo.toFixed(6), speech, audio: clip?.audio ?? null });
  });
  return { duration: cursor, scenes, phrases, words };
}

function fixedTimeline(project) {
  let cursor = 0;
  const scenes = project.scenes.map((s, i) => {
    let d = s.duration; if (i === project.scenes.length - 1) d += project.timing.endPadding;
    d = frameCeil(d, project.format.fps); const start = cursor; cursor += d;
    return { id: s.id, name: s.name ?? s.id, start, end: cursor, firstPhrase: 0, lastPhrase: -1, tempo: 1 };
  });
  return { duration: cursor, scenes, phrases: [], words: [] };
}

async function buildNarrationTrack(project, timeline, work) {
  const out = work('narration.wav'), samples = Math.round(timeline.duration * 48000);
  if (project.narration.provider === 'file') {
    // Preserve the supplied voice. Reset timestamps and pad by sample count rather than by presentation time.
    await ffmpeg(['-i', project.narration.file, '-af', `aresample=48000,asetpts=N/SR/TB,apad=whole_len=${samples},atrim=end_sample=${samples},asetpts=N/SR/TB`, '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', out]);
  } else if (project.narration.provider === 'tts') {
    if (timeline.mode === 'continuous') {
      if (timeline.recording.gaps?.length) {
        const {audio,leadIn,gaps}=timeline.recording;
        const {stdout}=await ffmpeg(['-i',audio,'-ar','48000','-ac','2','-f','s16le','pipe:1'],{capture:true});
        const raw=work('continuous-padded.pcm');
        fs.writeFileSync(raw,insertSilence(stdout,gaps));
        await ffmpeg(['-f','s16le','-ar','48000','-ac','2','-i',raw,'-af',
          `adelay=${Math.round(leadIn*48000)}S:all=1,apad=whole_len=${samples},atrim=end_sample=${samples}`,'-c:a','pcm_s16le',out]);
        return;
      }
      // Decode the single take once. No per-shot adelay/apad/atempo/concat operations.
      await ffmpeg(['-i', timeline.recording.audio, '-af', `aresample=48000,adelay=${Math.round(timeline.recording.leadIn * 1000)}:all=1,apad=whole_len=${samples},atrim=end_sample=${samples},asetpts=N/SR/TB`, '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', out]);
      return;
    }
    const lead = Math.round(project.narration.tts.leadIn * 1000), list = [];
    for (const [i, s] of timeline.scenes.entries()) {
      const part = work(`narration-${i}.wav`), n = Math.round((s.end - s.start) * 48000);
      if (s.audio) {
        const tempo = s.tempo !== 1 ? `atempo=${s.tempo},` : '';
        await ffmpeg(['-i', s.audio, '-af', `aresample=48000,${tempo}adelay=${lead}:all=1,apad,atrim=end_sample=${n}`, '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', part]);
      } else await ffmpeg(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-af', `atrim=end_sample=${n}`, '-c:a', 'pcm_s16le', part]);
      list.push(`file '${path.basename(part)}'`);
    }
    fs.writeFileSync(work('narration-list.txt'), list.join('\n'));
    await ffmpeg(['-f', 'concat', '-safe', '0', '-i', work('narration-list.txt'), '-c', 'copy', out]);
    for (let i = 0; i < timeline.scenes.length; i++) fs.rmSync(work(`narration-${i}.wav`), { force: true });
  } else {
    await ffmpeg(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-af', `atrim=end_sample=${samples}`, '-c:a', 'pcm_s16le', out]);
  }
}

function insertSilence(pcm,gaps) {
  const parts=[];
  let cursor=0;
  for (const {sourceSample,samples} of gaps) {
    const end=sourceSample*4;
    if (end<cursor || end>pcm.length) throw new Error('Dramatic pause outside decoded take.');
    parts.push(pcm.subarray(cursor,end),Buffer.alloc(samples*4));
    cursor=end;
  }
  return Buffer.concat([...parts,pcm.subarray(cursor)]);
}

function storyOf(project) {
  return project.production?.engine === 'catalog' ? readJson(path.resolve(project.meta.dir, project.production.storyboard)) : null;
}

/** Splices an archived clip over quoted words of the single take. Only the stored take changes; the cache stays untouched. */
async function repriseTake(project, tts, work) {
  const cues = storyOf(project)?.performance?.reprise ?? [];
  if (!cues.length || tts.mode !== 'continuous') return tts;
  const { replaceQuote } = require('../catalog/reprise'), { restoreWords } = require('../core/performance');
  const text = project.scenes.map(s => s.narration.text).join(' ').normalize('NFC').replace(/\s+/gu, ' ').trim();
  const { stdout } = await ffmpeg(['-i', tts.narration.audio, '-ar', '48000', '-ac', '2', '-f', 's16le', 'pipe:1'], { capture: true });
  const aligned = restoreWords(tts.narration.words, text);
  if (!aligned?.length) throw new StudioError('NARRATION_ALIGNMENT', 'The archived clip needs exact word timings for the complete text.');
  let take = { ...tts.narration, words: aligned }, pcm = stdout;
  for (const cue of [...cues].sort((a, b) => a.word - b.word)) ({ pcm, take } = replaceQuote(cue, text, take, pcm));
  const raw = work('reprise.pcm'), wav = work('reprise.wav');
  fs.writeFileSync(raw, pcm);
  await ffmpeg(['-f', 's16le', '-ar', '48000', '-ac', '2', '-i', raw, '-c:a', 'pcm_s16le', wav]);
  fs.rmSync(raw, { force: true });
  return { ...tts, narration: { ...take, duration: pcm.length / 4 / 48000, audio: wav } };
}

module.exports = {
  insertSilence,
  id: 'narration.sync', version: 3, title: 'Synchronise narration and scenes',
  description: 'Produces timeline.json (scene boundaries, phrases, words) and the full-length narration track.',
  permissions: ['fs:read-work', 'fs:write-work'], cost: 'local',
  deps: ['audio.inspect', 'tts.synthesize'],
  enabled: () => true,
  key: ({ project }) => ({
    narration: { provider: project.narration.provider, tail: project.narration.analysis.tail, tts: project.narration.provider === 'tts' ? project.narration.tts : null },
    timing: project.timing, fps: project.format.fps,
    scenes: project.scenes.map(s => ({ id: s.id, name: s.name, duration: s.duration, narration: s.narration })),
    ...(project.narration.alignment ? { alignment: sha256File(project.narration.alignment) } : {}),
    ...(storyOf(project)?.performance?.reprise ? { reprise: storyOf(project).performance.reprise, repriseCode: sha256File(path.join(__dirname, '../catalog/reprise.js')) } : {}),
  }),
  outputs: ({ work }) => [work('timeline.json'), work('narration.wav')],
  async run({ project, work, result, log }) {
    const provider = project.narration.provider;
    const tts = provider === 'tts' ? await repriseTake(project, result('tts.synthesize'), work) : null;
    const timeline = provider === 'file' ? fileTimeline(project, result('audio.inspect')) : provider === 'tts' ? ttsTimeline(project, tts) : fixedTimeline(project);
    timeline.provider = provider; timeline.fps = project.format.fps; timeline.voice = 'narration.wav';
    for (const s of timeline.scenes) if (s.end - s.start < project.timing.minSceneDuration) log(`  Warning: scene ${s.id} lasts only ${(s.end - s.start).toFixed(2)} s`);
    await buildNarrationTrack(project, timeline, work);
    writeJson(work('timeline.json'), timeline);
    log(`  ${timeline.scenes.length} scenes, ${timeline.phrases.length} phrases, ${timeline.duration.toFixed(3)} s`);
    return { duration: timeline.duration, scenes: timeline.scenes.length, phrases: timeline.phrases.length, words: timeline.words.length, tempos: timeline.scenes.map(s => s.tempo) };
  },
  fileTimeline, ttsTimeline, fixedTimeline, sentencePhrases,
};
