'use strict';
/**
 * Director: turns a "production" (which illustration, camera, transition and effect each scene uses) plus the
 * narration timeline into a layered animation scene for studio/animation/render.js. Pure and deterministic: the same
 * input always gives the same scene, so it can be cached by hash. No project content lives here.
 */
const { StudioError } = require('../core/errors');

const CHAR_X = { left: 380, center: 540, right: 700 };
const FEET_Y = 1640, ANCHOR_Y = 0.973, DEFAULT_HEIGHT = 1000, BG_OVERSCAN = 1.12, BG_DEPTH = 0.9;
const GLOW_COLOR = '#ffffff', SPARKLES = ['#ffd166', '#fff1b0', '#7ee8fa', '#ff9ad5'], DUST = ['#fff3d6', '#ffe2a8'];
const FOCUS_MAX_X = 90, FOCUS_MAX_Y = 130;
const r2 = n => Math.round(n * 100) / 100;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Camera keys [from, to] per movement. Zoom stays >= 1 so the overscanned background never shows its edges. */
const MOVES = {
  'push-in': { zoom: [1.0, 1.2], x: [0, 25], y: [0, -35] },
  'pull-out': { zoom: [1.2, 1.0], x: [25, 0], y: [-35, 0] },
  'pan-left': { zoom: [1.1, 1.1], x: [70, -70], y: [-10, -10] },
  'pan-right': { zoom: [1.1, 1.1], x: [-70, 70], y: [-10, -10] },
  hold: { zoom: [1.0, 1.04], x: [0, 0], y: [0, 0] },
};

function bad(code, message) { return new StudioError(code, message); }

/**
 * @param {object} production {characters:{id:{height?,expressions:{name:file}}}, backgrounds:{id:file}, shots:[...]}
 *   File paths must be repository-relative (the engine only loads assets inside the repository).
 * @param {object} timeline narration timeline ({duration, scenes:[{id,start,end}]})
 * @returns {object} animation scene (version 1)
 */
function buildScene(production, timeline, { id = 'production', width = 1080, height = 1920, fps = 30, output } = {}) {
  const sceneById = Object.fromEntries(timeline.scenes.map((s, i) => [s.id, { ...s, index: i }]));
  const starts = timeline.scenes.map((s, i) => (i === 0 ? 0 : s.start));
  const bounds = i => [starts[i], i + 1 < starts.length ? starts[i + 1] : timeline.duration];
  const assets = {}, videos = {}, layers = [], cuts = [];
  const cam = { x: [], y: [], zoom: [], shake: [] };
  const cx = width / 2, cy = height / 2;
  let prevBackground = null;

  production.shots.forEach((shot, i) => {
    const sc = sceneById[shot.scene];
    if (!sc) throw bad('PRODUCTION_SCENE', `Shot ${i + 1} references scene "${shot.scene}", which is not in the timeline.`);
    const [a0, b] = bounds(sc.index), a = r2(a0), e = r2(b), dur = e - a;
    if (!(dur > 0.2)) throw bad('PRODUCTION_SCENE', `Scene "${shot.scene}" lasts ${dur}s, too short to animate.`);
    const bgFile = production.backgrounds[shot.background];
    if (!bgFile) throw bad('PRODUCTION_ASSET', `Shot ${i + 1}: unknown background "${shot.background}".`);
    const bgName = `bg:${shot.background}`;
    if (shot.clip) videos[`clip:${shot.scene}`] = shot.clip; else assets[bgName] = bgFile;
    if (i > 0) cuts.push(a);

    // Camera: a hard cut at every shot boundary (two keys at the same time) hides expression and background swaps.
    const mv = MOVES[shot.camera ?? 'hold'];
    if (!mv) throw bad('PRODUCTION_CAMERA', `Shot ${i + 1}: unknown camera "${shot.camera}".`);
    const t1 = e;
    // The point of interest shifts the whole move towards it (bounded so the overscanned plate never shows its edges).
    const fx = shot.focus ? clamp((shot.focus.x - 0.5) * width * 0.3, -FOCUS_MAX_X, FOCUS_MAX_X) : 0, fy = shot.focus ? clamp((shot.focus.y - 0.5) * height * 0.3, -FOCUS_MAX_Y, FOCUS_MAX_Y) : 0;
    const zoomIn = mv.zoom[1] > mv.zoom[0];
    cam.zoom.push([a, mv.zoom[0]], [t1, mv.zoom[1]]);
    cam.x.push([a, cx + mv.x[0] + (zoomIn ? 0 : fx)], [t1, cx + mv.x[1] + (zoomIn ? fx : 0)]);
    cam.y.push([a, cy + mv.y[0] + (zoomIn ? 0 : fy)], [t1, cy + mv.y[1] + (zoomIn ? fy : 0)]);
    const kick = shot.transition === 'flash' ? 7 : 0;
    cam.shake.push([a, kick, 'outCubic'], [r2(Math.min(a + 0.4, e)), 0, 'hold']);

    layers.push({
      id: `bg${i}`, ...(shot.clip ? { type: 'video', src: `clip:${shot.scene}` } : { type: 'image', src: bgName }), fit: 'cover', overscan: BG_OVERSCAN, depth: BG_DEPTH, z: 0, from: a, to: e,
      ...(prevBackground === shot.background ? { flipX: true } : {}),
    });
    prevBackground = shot.background;

    const effect = production.visualProfile === 'minimal-cartoon-v1' ? 'none' : shot.effect ?? 'none';
    if (effect === 'glow') {
      // Scope the effect to its shot. Unbounded lights used to accumulate (including future shots)
      // and add a permanent yellow burn over the original PNGs.
      layers.push({ id: `glow${i}`, type: 'light', from: a, to: e, z: 3, depth: BG_DEPTH, x: CHAR_X[shot.position ?? 'center'], y: height * 0.47, color: GLOW_COLOR, r: [[a, width * 0.16], [e, width * 0.22]], opacity: [[a, 0.03, 'outQuad'], [r2(a + dur * 0.6), 0.12]] });
    } else if (effect === 'sparkles') {
      layers.push({ id: `sparks${i}`, type: 'particles', z: 6, depth: 1.1, seed: 100 + i, from: a, to: e, shape: 'star', rate: 14, life: [1.5, 3], speed: [30, 90], angle: [200, 340], gravity: -30, size: [5, 12], colors: SPARKLES, emitter: { x: cx, y: 1000, w: 900, h: 1100 }, swirl: { amp: 30, hz: 0.7 } });
    } else if (effect === 'dust') {
      layers.push({ id: `dust${i}`, type: 'particles', z: 2, depth: 0.95, seed: 200 + i, from: a, to: e, shape: 'dot', rate: 6, life: [4, 7], speed: [4, 14], angle: [250, 290], gravity: -3, size: [2, 4], colors: DUST, emitter: { x: cx, y: 1000, w: 1100, h: 1500 }, swirl: { amp: 12, hz: 0.3 }, opacity: 0.7 });
    } else if (effect !== 'none') throw bad('PRODUCTION_EFFECT', `Shot ${i + 1}: unknown effect "${effect}".`);

    if (shot.character) {
      const ch = production.characters[shot.character];
      if (!ch) throw bad('PRODUCTION_ASSET', `Shot ${i + 1}: unknown character "${shot.character}".`);
      const expression = shot.expression ?? Object.keys(ch.expressions)[0], file = ch.expressions[expression];
      if (!file) throw bad('PRODUCTION_ASSET', `Shot ${i + 1}: character "${shot.character}" has no expression "${expression}".`);
      const name = `ch:${shot.character}:${expression}`, x = CHAR_X[shot.position ?? 'center'];
      if (!x) throw bad('PRODUCTION_POSITION', `Shot ${i + 1}: unknown position "${shot.position}".`);
      assets[name] = file;
      const side = shot.position === 'left' ? -50 : 50;
      layers.push(
        { id: `cn${i}`, type: 'null', from: a, to: e, x: [[a, x + side, 'outCubic'], [r2(a + 0.5), x]], y: FEET_Y, opacity: [[a, 0, 'outQuad'], [r2(a + 0.18), 1]] },
        { id: `shadow${i}`, type: 'shadow', z: 4, depth: 1, parent: `cn${i}`, from: a, to: e, x: -15, rx: 190, ry: 28, opacity: 0.45 },
        {
          id: `ch${i}`, type: 'image', src: name, group: 'character', z: 5, parent: `cn${i}`, from: a, to: e, height: ch.height ?? DEFAULT_HEIGHT, anchor: { x: 0.5, y: ANCHOR_Y },
          scale: [[a, 0.9, 'outBack'], [r2(a + 0.45), 1]], breathe: { amp: 0.012, hz: 0.55 }, sway: { deg: 1.0, hz: 0.3, phase: i },
          lit: effect === 'glow' ? [[a, 0.5], [e, 1]] : 0.85, shading: { dark: '#0b1226', darkAlpha: 0.3, ...(effect === 'glow' ? { rim: { color: GLOW_COLOR, side: shot.position === 'left' ? 'left' : 'right', alpha: 0.55, reach: 0.5 } } : {}) },
        },
      );
    }

    if (i > 0 && shot.transition === 'flash') {
      layers.push({ id: `flash${i}`, type: 'fill', z: 99, color: '#fff3d6', blend: 'lighter', from: a, to: r2(a + 0.35), opacity: [[a, 0.6, 'outQuad'], [r2(a + 0.3), 0]] });
    } else if (i > 0 && shot.transition === 'fade') {
      layers.push({ id: `fade${i}`, type: 'fill', z: 99, color: '#000000', from: a, to: r2(a + 0.45), opacity: [[a, 0.9, 'outQuad'], [r2(a + 0.4), 0]] });
    }
  });

  if (production.visualProfile !== 'minimal-cartoon-v1') layers.push({ id: 'vignette', type: 'vignette', z: 98, strength: 0.5, color: '#050a18' });
  return {
    version: 1, id, size: { width, height }, fps, duration: timeline.duration, ...(output ? { output } : {}),
    cuts, assets, ...(Object.keys(videos).length ? { videos } : {}), camera: cam, layers,
  };
}

module.exports = { buildScene, MOVES, CHAR_X };
