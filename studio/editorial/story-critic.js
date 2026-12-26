'use strict';
const { reviewLocal, normalizeEvidenceText, words } = require('./review');
const { estimate } = require('../steps/tts-synthesize');

// Critique only the assembled text and production constraints, never the generator's ranking.
function critique(doc, { library, seconds, limit, assets, motif, character, stakes }) {
  const local = reviewLocal(doc, { library, seconds });
  const errors = local.errors.map(e => e.code);
  const text = normalizeEvidenceText(doc.narration);
  const occurrences = part => (' ' + text + ' ').split(' ' + normalizeEvidenceText(part) + ' ').length - 1;
  const arc = Object.values(doc.arc);
  const order = arc.map(line => doc.narration.indexOf(line));
  const ordered = order.every((n, i) => n >= 0 && (!i || n > order[i - 1]));
  const closure = doc.narration.endsWith(doc.payoff) && normalizeEvidenceText(doc.payoff).includes(normalizeEvidenceText(motif));
  const cliche = /todo (era|fue) un sueño|nada (es|era) lo que parece|no lo vas a creer/u.test(text);
  const distance = Math.abs(local.estimatedSpeechSeconds - seconds);
  const missing = assets.filter(a => !['station','mind','lounge','human','brain','memory','dog','silhouette'].includes(a));
  const voice = estimate({ project: { id: 'story-preview', language: 'es', scenes: [{ id: 'one', narration: { text: doc.narration } }],
    narration: { provider: 'tts', tts: { engine: 'elevenlabs', mode: 'continuous', modelId: 'eleven_v4', voiceId: '851ejYcv2BoNPjrkw93G', rate: 1 } } } });
  if (!ordered) errors.push('arc');
  if (!closure || occurrences(motif) < 2) errors.push('motif');
  if (cliche) errors.push('cliche');
  if (distance > seconds * 0.1) errors.push('timing');
  if (!(voice.eur <= limit)) errors.push('budget');
  if (missing.length) errors.push('assets');
  const rubric = {
    hook: errors.includes('hook') ? 0 : words(doc.hook) <= 6 ? 2 : 1,
    originality: cliche || errors.some(e => ['originality','known_rejection'].includes(e)) ? 0 : 1,
    coherence: ordered && new Set(arc).size === 4 ? 2 : 0,
    tension: ordered && order[1] < doc.narration.length / 2 && order[2] > doc.narration.length / 2 ? 2 : 1,
    pacing: distance <= seconds * 0.05 ? 2 : distance <= seconds * 0.1 ? 1 : 0,
    resolution: closure && occurrences(motif) >= 2 ? 2 : 0,
    emotion: Number(occurrences(character) > 0) + Number(doc.narration.includes(stakes)),
    audiovisual: missing.length || voice.eur > limit ? 0 : 1,
  };
  return { local, errors, rubric, score: Object.values(rubric).reduce((a,b) => a+b, 0), missing, voice, distance };
}
module.exports = { critique };
