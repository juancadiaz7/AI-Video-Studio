'use strict';
const { StudioError } = require('./errors');
const { restoreWords } = require('./performance');
const VERSION = 1;
// Providers quantise word ends (about 40 ms) and may report the last word past the decoded audio. Larger overshoots are real faults.
const END_ROUNDING = 0.25;

/** Align visual scenes to one spoken take. Cuts never split, delay or time-stretch the voice. */
function continuousTimeline(project, narration) {
  const text = project.scenes.map(s => s.narration.text).join(' ');
  const aligned = restoreWords(narration.words ?? [], text);
  if (!aligned?.length) throw new StudioError('NARRATION_ALIGNMENT', 'Continuous narration requires exact word timings for the complete text.');
  let duration = Number(narration.duration);
  const lead = project.narration.tts.leadIn ?? 0;
  let last = 0;
  for (const w of aligned) {
    if (!Number.isFinite(w.offset) || !Number.isFinite(w.duration) || w.offset < last - 0.001 || w.duration < 0 || w.offset + w.duration > duration + END_ROUNDING) throw new StudioError('NARRATION_ALIGNMENT', `Word timings exceed the recording or overlap: "${w.text}" at ${w.offset} s (+${w.duration}) after ${last} s, recording ${duration} s.`);
    last = w.offset + w.duration;
  }
  // The final word may end slightly past the file; the track is padded with silence, nothing is cut.
  duration = Math.max(duration, last);
  // Only top up explicit punctuation beats. Visual cuts never insert silence.
  const gaps = [];
  let added = 0, prior = 0;
  for (const {beforeWord:i,seconds} of project.timing.dramaticPauses ?? []) {
    if (i<=prior || i>=aligned.length || !/[.!?…]["»]?$/u.test(aligned[i-1].text))
      throw new StudioError('NARRATION_PAUSE','Invalid dramatic pause anchor.');
    prior=i;
    const end=aligned[i-1].offset+aligned[i-1].duration;
    const gap=Math.max(0,aligned[i].offset-end);
    const samples=Math.round((seconds-gap)*48000);
    if (samples<=0) continue;
    gaps.push({beforeWord:i,sourceSample:Math.round((end+gap/2)*48000),samples});
    added+=samples/48000;
  }
  for (const g of gaps) for (let j=g.beforeWord;j<aligned.length;j++) aligned[j].offset+=g.samples/48000;
  const fps = project.format.fps, total = Math.ceil((lead + duration + added + (project.narration.tts.tail ?? 0) + project.timing.endPadding) * fps - 1e-6) / fps;
  const scenes = [], words = [], phrases = []; let index = 0;
  project.scenes.forEach((s, scene) => {
    const count = s.narration.text.trim().split(/\s+/u).length, selected = aligned.slice(index, index + count); index += count;
    const timed = selected.map(w => ({ text: w.text, start: lead + w.offset, end: lead + w.offset + w.duration, scene }));
    const start = scene === 0 ? 0 : timed[0].start;
    if (scene) scenes[scene - 1].end = start;
    scenes.push({ id: s.id, name: s.name ?? s.id, start, end: total, firstPhrase: scene, lastPhrase: scene, tempo: 1 });
    phrases.push({ text: s.narration.text, start: timed[0].start, end: timed.at(-1).end, scene }); words.push(...timed);
  });
  return { version: VERSION, mode: 'continuous', duration: total, scenes, phrases, words, recording: { audio: narration.audio, duration, leadIn: lead, ...(gaps.length ? {gaps} : {}) }, addedScenePadding: 0 };
}
module.exports = { continuousTimeline, VERSION };
