'use strict';
/**
 * Keyframe timeline for 2D layered animation (no content, no drawing).
 *
 * A *track* is a number (constant) or a list of keyframes `{ t, v, ease }` / `[t, v, ease]`:
 *  - between two keyframes the value is interpolated with the `ease` of the FIRST one (default "inOutSine");
 *  - two keyframes at the same time are a hard cut: from that time on the later one applies;
 *  - before the first / after the last keyframe the value stays constant.
 */
const { StudioError } = require('../core/errors');

const EASE = {
  linear: t => t,
  hold: () => 0,
  inQuad: t => t * t, outQuad: t => 1 - (1 - t) * (1 - t),
  inOutQuad: t => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  inCubic: t => t ** 3, outCubic: t => 1 - Math.pow(1 - t, 3),
  inOutCubic: t => (t < 0.5 ? 4 * t ** 3 : 1 - Math.pow(-2 * t + 2, 3) / 2),
  inSine: t => 1 - Math.cos((t * Math.PI) / 2), outSine: t => Math.sin((t * Math.PI) / 2),
  inOutSine: t => -(Math.cos(Math.PI * t) - 1) / 2,
  outBack: t => 1 + 2.70158 * Math.pow(t - 1, 3) + 1.70158 * Math.pow(t - 1, 2),
  outElastic: t => (t === 0 || t === 1 ? t : Math.pow(2, -10 * t) * Math.sin(((t * 10 - 0.75) * 2 * Math.PI) / 3) + 1),
};
const DEFAULT_EASE = 'inOutSine';

const fail = (code, message, hint) => new StudioError(code, message, { hint });

/** Normalises a track definition to a number or a sorted keyframe array; throws on anything ambiguous. */
function normalizeTrack(def, where) {
  if (def == null) return null;
  if (typeof def === 'number') { if (!Number.isFinite(def)) throw fail('ANIM_BAD_TRACK', `${where}: not a finite number.`); return def; }
  if (!Array.isArray(def) || !def.length) throw fail('ANIM_BAD_TRACK', `${where}: a track is a number or a non-empty keyframe list.`);
  const keys = def.map((k, i) => {
    const key = Array.isArray(k) ? { t: k[0], v: k[1], ease: k[2] } : k;
    if (!Number.isFinite(key?.t) || !Number.isFinite(key?.v)) throw fail('ANIM_BAD_KEYFRAME', `${where}[${i}]: needs a numeric t and v.`);
    if (key.ease != null && !EASE[key.ease]) throw fail('ANIM_BAD_EASE', `${where}[${i}]: unknown easing "${key.ease}".`, `Available: ${Object.keys(EASE).join(', ')}`);
    return { t: key.t, v: key.v, ease: key.ease ?? DEFAULT_EASE };
  });
  for (let i = 1; i < keys.length; i++) if (keys[i].t < keys[i - 1].t) throw fail('ANIM_BAD_KEYFRAME', `${where}: keyframes must be sorted by time.`);
  return keys;
}

function evalTrack(track, t, fallback = 0) {
  if (track == null) return fallback;
  if (typeof track === 'number') return track;
  if (t < track[0].t) return track[0].v;
  let i = track.length - 1;
  while (i > 0 && track[i].t > t) i--;           // last keyframe with time <= t (a later duplicate wins: hard cut)
  const a = track[i], b = track[i + 1];
  if (!b || b.t === a.t) return a.v;
  const p = Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t)));
  return a.v + (b.v - a.v) * EASE[a.ease](p);
}

/** Deterministic PRNG (mulberry32): the same seed always gives the same particles and shake. */
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let x = a; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
}

module.exports = { EASE, normalizeTrack, evalTrack, rng, fail };
