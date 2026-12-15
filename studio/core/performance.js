'use strict';
/**
 * Narration performance ("interpretación"): how a phrase is spoken, kept apart from what is said.
 *
 * The creative director picks values from a closed vocabulary (emotion, intonation, pause, emphasis words); the engine
 * compiles them into the text sent to a model that understands audio tags (Eleven v3 / v4):
 *   "[curious] [questioning] ¿Y si las momias NO fueran egipcias? …"
 * Tags are never free text (no injection, no sound effects by accident), and the subtitle text is always the plain
 * narration: word timings coming back from the TTS are mapped onto the original words (restoreWords).
 */
const EMOTIONS = {
  neutral: null, curious: 'curious', intrigued: 'intrigued', excited: 'excited', amazed: 'amazed', surprised: 'surprised',
  serious: 'serious', mysterious: 'mysterious', suspenseful: 'suspenseful', tense: 'tense', dramatic: 'dramatic',
  playful: 'playful', warm: 'warm', thoughtful: 'thoughtful', urgent: 'urgent', whispering: 'whispers',
};
const INTONATIONS = { neutral: null, rising: 'questioning', falling: 'matter-of-fact', suspended: 'trailing off' };
const PAUSES = { none: '', short: ' …', long: ' … [pauses]' };
const MAX_EMPHASIS = 2;

const key = s => String(s ?? '').normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
const tokens = text => String(text ?? '').trim().split(/\s+/).filter(Boolean);

/** Keeps only known values and emphasis words that really are in the phrase (at most 2). */
function normalizeDelivery(delivery, text) {
  if (!delivery || typeof delivery !== 'object') return undefined;
  const words = new Set(tokens(text).map(key));
  const emphasis = [...new Set((delivery.emphasis ?? []).map(w => String(w).trim()).filter(w => key(w) && words.has(key(w))))].slice(0, MAX_EMPHASIS);
  return {
    emotion: delivery.emotion in EMOTIONS ? delivery.emotion : 'neutral',
    intonation: delivery.intonation in INTONATIONS ? delivery.intonation : 'neutral',
    pause: delivery.pause in PAUSES ? delivery.pause : 'none',
    emphasis,
  };
}

/** Problems of a delivery written by hand in project.json (an empty list means it is usable). */
function checkDelivery(delivery, text) {
  if (!delivery) return [];
  const words = new Set(tokens(text).map(key));
  return (delivery.emphasis ?? []).filter(w => !words.has(key(w))).map(w => `emphasis word "${w}" is not in the narration text`);
}

/** Text to synthesise. Without tag support (or without a delivery) it is exactly the narration text. */
function performanceText(text, delivery, { tags = false } = {}) {
  const plain = String(text ?? '').trim();
  if (!tags || !delivery) return plain;
  const d = normalizeDelivery(delivery, plain);
  const wanted = new Set(d.emphasis.map(key)), done = new Set();
  // Capitals add emphasis in v3/v4; only the first occurrence of each chosen word.
  const body = plain.split(/(\s+)/).map(part => {
    const k = key(part);
    if (!k || !wanted.has(k) || done.has(k)) return part;
    done.add(k); return part.toLocaleUpperCase();
  }).join('');
  const lead = [EMOTIONS[d.emotion], INTONATIONS[d.intonation]].filter(Boolean).map(t => `[${t}] `).join('');
  return `${lead}${body}${PAUSES[d.pause]}`;
}

/** Removes audio tags from aligned characters: everything between "[" and "]" becomes a word boundary. */
function stripTagChars(chars) {
  let depth = 0;
  return chars.map(ch => {
    if (ch === '[') { depth++; return ' '; }
    if (ch === ']' && depth > 0) { depth--; return ' '; }
    return depth > 0 ? ' ' : ch;
  });
}

/**
 * Maps timed words of the performed text back onto the original narration words, so subtitles never show tags,
 * capitals added for emphasis or pause marks. Returns null when the words cannot be matched one to one.
 */
function restoreWords(words, plainText) {
  const plain = tokens(plainText), out = [];
  let j = 0;
  for (const w of words) {
    const k = key(w.text);
    if (!k && (j >= plain.length || key(plain[j]))) continue; // pause marks added by the performance
    if (j >= plain.length || k !== key(plain[j])) return null;
    out.push({ ...w, text: plain[j++] });
  }
  return j === plain.length ? out : null;
}

module.exports = { EMOTIONS, INTONATIONS, PAUSES, MAX_EMPHASIS, normalizeDelivery, checkDelivery, performanceText, stripTagChars, restoreWords };
