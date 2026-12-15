'use strict';
/**
 * Deterministic particle emitter. Births are precomputed from the (possibly keyframed) spawn rate, and every
 * particle is a closed-form function of its age, so any frame can be drawn independently and identically.
 */
const { evalTrack, rng } = require('./timeline');

const MAX_PARTICLES = 1500;
const pick = (r, [a, b]) => a + (b - a) * r();

function buildParticles(def, { duration }) {
  const r = rng(def.seed ?? 1), from = def.from ?? 0, to = Math.min(def.to ?? duration, duration), list = [];
  const [lifeMin, lifeMax] = def.life ?? [1, 2];
  const step = 1 / 240;
  let acc = 0;
  for (let t = from; t < to && list.length < MAX_PARTICLES; t += step) {
    acc += Math.max(0, evalTrack(def.rate, t, 0)) * step;
    while (acc >= 1 && list.length < MAX_PARTICLES) {
      acc -= 1;
      const ang = (pick(r, def.angle ?? [0, 360]) * Math.PI) / 180, sp = pick(r, def.speed ?? [20, 60]), life = lifeMin + (lifeMax - lifeMin) * r();
      list.push({
        birth: t, life,
        x: (def.emitter?.x ?? 0) + (r() - 0.5) * (def.emitter?.w ?? 0), y: (def.emitter?.y ?? 0) + (r() - 0.5) * (def.emitter?.h ?? 0),
        vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, size: pick(r, def.size ?? [4, 10]),
        color: def.colors?.[Math.floor(r() * def.colors.length)] ?? '#ffffff', phase: r() * Math.PI * 2, twinkle: 2 + r() * 4,
      });
    }
  }
  return list;
}

/** State of one particle at time t, or null when it is not alive. */
function particleAt(p, def, t) {
  const age = t - p.birth;
  if (age < 0 || age >= p.life) return null;
  const k = age / p.life, g = def.gravity ?? 0, sw = def.swirl;
  const swirl = sw ? Math.sin(age * sw.hz * Math.PI * 2 + p.phase) * sw.amp * Math.min(1, age) : 0;
  const fadeIn = Math.min(1, age / Math.max(1e-3, (def.fadeIn ?? 0.15) * p.life)), fadeOut = Math.min(1, (1 - k) / 0.4);
  return {
    x: p.x + p.vx * age + swirl, y: p.y + p.vy * age + 0.5 * g * age * age + (sw ? Math.cos(age * sw.hz * Math.PI * 2 + p.phase) * sw.amp * 0.3 * Math.min(1, age) : 0),
    size: p.size * (1 - 0.35 * k) * (0.75 + 0.25 * Math.sin(age * p.twinkle + p.phase)),
    alpha: fadeIn * fadeOut, rot: p.phase + age * (p.twinkle - 3) * 0.5, color: p.color,
  };
}

module.exports = { buildParticles, particleAt, MAX_PARTICLES };
