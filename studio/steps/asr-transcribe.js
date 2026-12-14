'use strict';
const fs = require('fs');
const { bufferToFloat32 } = require('../core/ffmpeg');
const { getProvider } = require('../providers');

const normalise = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9ñ ]/g, ' ').replace(/\s+/g, ' ').trim();
/** Word-level similarity (0..1) between the reviewed transcript and ASR output. */
function similarity(a, b) {
  const x = normalise(a).split(' '), y = normalise(b).split(' ');
  const dp = Array.from({ length: x.length + 1 }, (_, i) => [i, ...Array(y.length).fill(0)]);
  for (let j = 1; j <= y.length; j++) dp[0][j] = j;
  for (let i = 1; i <= x.length; i++) for (let j = 1; j <= y.length; j++) dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
  return 1 - dp[x.length][y.length] / Math.max(x.length, y.length, 1);
}

module.exports = {
  id: 'asr.transcribe', version: 1, title: 'Cross-check transcript with ASR',
  description: 'Optional: transcribes every detected speech interval with local Whisper and compares it with the reviewed phrases in the project. Never changes timing.',
  permissions: ['fs:read-work', 'cpu:heavy', 'network:model-download-once'], cost: 'local',
  deps: ['audio.inspect'],
  enabled: (project, options) => project.narration.provider === 'file' && (project.narration.analysis.asr === true || options.asr === true),
  key: ({ project }) => ({ model: project.narration.analysis.asrModel, padBefore: project.narration.analysis.padBefore, padAfter: project.narration.analysis.padAfter, language: project.language, phrases: project.scenes.map(s => s.narration?.phrases) }),
  outputs: () => [],
  async run({ project, work, result, log }) {
    const inspect = result('audio.inspect'), a = project.narration.analysis;
    const pcm = bufferToFloat32(fs.readFileSync(work('narration-16k.f32')));
    const language = { es: 'spanish', en: 'english', pt: 'portuguese', fr: 'french', it: 'italian', de: 'german' }[project.language.slice(0, 2)] ?? 'spanish';
    const recognised = await getProvider('asr', 'whisper-local').transcribeSegments(pcm, inspect.speech, { model: a.asrModel, padBefore: a.padBefore, padAfter: a.padAfter, language, log });
    const reviewed = project.scenes.flatMap(s => s.narration.phrases);
    const phrases = recognised.map((r, i) => ({ ...r, reviewed: reviewed[i] ?? null, similarity: reviewed[i] ? +similarity(reviewed[i], r.text).toFixed(3) : 0 }));
    const low = phrases.filter(p => p.similarity < 0.6);
    if (low.length) log(`  Warning: ${low.length} phrase(s) differ from the reviewed transcript; check asr.transcribe output.`);
    return { model: a.asrModel, phrases, lowSimilarity: low.length };
  },
  similarity,
};
