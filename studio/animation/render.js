'use strict';
/**
 * Reusable 2D layered animation engine (declarative scene -> frames -> MP4). No project content lives here.
 *
 * Scene (JSON, version 1):
 *   { version, id, size:{width,height}, fps, duration, output?, cuts?:[seconds],
 *     assets:{ name: "repo/relative/path.png" },
 *     camera:{ x, y, zoom, rotation, shake }         // tracks; two keyframes at the same time = a camera cut
 *     layers:[ { id, type, z?, from?, to?, depth?, parent?, group?, blend?, <tracks...> } ] }
 *
 * Layer types: null (transform node) | image | fill | vignette | light | cone | shadow | particles.
 * Common tracks: x y scale scaleX scaleY rotation (deg) opacity. `depth` (default 1) gives parallax: the camera moves
 * and zooms a layer by that factor, so a background with depth 0.8 lags behind the foreground.
 * `parent` makes x/y relative to another layer (and multiplies its opacity). `group` marks layers of which only one
 * may be visible at a time (e.g. the expression variants of a character); swaps between them are only allowed at a
 * camera cut, so the change is hidden. See ARCHITECTURE.md ("Animación 2D por capas").
 */
const fs = require('fs');
const path = require('path');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { ROOT, replaceFile } = require('../core/fsx');
const { evalTrack, normalizeTrack, fail } = require('./timeline');
const { buildParticles, particleAt } = require('./particles');

const LAYER_TYPES = new Set(['null', 'image', 'fill', 'vignette', 'light', 'cone', 'shadow', 'particles']);
const TRACK_KEYS = ['x', 'y', 'scale', 'scaleX', 'scaleY', 'rotation', 'opacity', 'r', 'length', 'widthStart', 'widthEnd', 'angle', 'rx', 'ry', 'strength', 'lit', 'rate'];
const BLENDS = new Set(['source-over', 'lighter', 'multiply', 'screen', 'overlay']);
const MAX_DURATION = 120, EPS = 1e-6;

const rgb = hex => { const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? ''); if (!m) throw fail('ANIM_BAD_COLOR', `Invalid colour "${hex}" (use #rrggbb).`); const n = parseInt(m[1], 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const rgba = (hex, a) => { const [r, g, b] = rgb(hex); return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, a))})`; };

/** Validates a scene and returns a normalised copy with compiled tracks. Throws ANIM_* errors, never guesses. */
function compileScene(spec) {
  if (spec?.version !== 1) throw fail('ANIM_BAD_SCENE', 'Scene "version" must be 1.');
  const W = spec.size?.width, H = spec.size?.height, fps = spec.fps ?? 30, duration = spec.duration;
  if (!Number.isInteger(W) || !Number.isInteger(H) || W < 16 || H < 16 || W % 2 || H % 2) throw fail('ANIM_BAD_SCENE', 'size.width/height must be even integers.');
  if (!(fps >= 1 && fps <= 60)) throw fail('ANIM_BAD_SCENE', 'fps must be between 1 and 60.');
  if (!(duration > 0 && duration <= MAX_DURATION)) throw fail('ANIM_BAD_SCENE', `duration must be in (0, ${MAX_DURATION}] seconds.`);
  const cuts = (spec.cuts ?? []).map(Number);
  if (cuts.some(c => !Number.isFinite(c))) throw fail('ANIM_BAD_SCENE', 'cuts must be numbers (seconds).');

  const assets = {};
  for (const [name, p] of Object.entries(spec.assets ?? {})) {
    const file = path.resolve(ROOT, p);
    if (!file.startsWith(ROOT + path.sep)) throw fail('ANIM_BAD_ASSET', `Asset "${name}" must live inside the repository.`);
    if (!fs.existsSync(file)) throw fail('ANIM_BAD_ASSET', `Asset "${name}" not found: ${p}`, 'Generate it first or fix the path.');
    assets[name] = file;
  }
  const camera = {};
  for (const k of ['x', 'y', 'zoom', 'rotation', 'shake']) camera[k] = normalizeTrack(spec.camera?.[k], `camera.${k}`);

  const ids = new Set(), layers = (spec.layers ?? []).map((raw, index) => {
    const L = { ...raw, index }, where = `layers[${index}]${raw.id ? ` (${raw.id})` : ''}`;
    if (!L.id || ids.has(L.id)) throw fail('ANIM_BAD_LAYER', `${where}: missing or duplicate id.`);
    ids.add(L.id);
    if (!LAYER_TYPES.has(L.type)) throw fail('ANIM_BAD_LAYER', `${where}: unknown type "${L.type}".`, `Available: ${[...LAYER_TYPES].join(', ')}`);
    if (L.type === 'image' && !assets[L.src]) throw fail('ANIM_BAD_LAYER', `${where}: image "src" must name an entry of "assets".`);
    if (L.blend && !BLENDS.has(L.blend)) throw fail('ANIM_BAD_LAYER', `${where}: unknown blend "${L.blend}".`);
    for (const k of TRACK_KEYS) if (L[k] != null && !(L.type === 'particles' && k === 'angle')) L[k] = normalizeTrack(L[k], `${where}.${k}`);
    L.from = L.from ?? 0; L.to = L.to ?? duration;
    if (!(L.to > L.from)) throw fail('ANIM_BAD_LAYER', `${where}: "to" must be greater than "from".`);
    for (const c of [L.color, ...(L.colors ?? [])]) if (typeof c === 'string') rgb(c);
    if (L.shading) { rgb(L.shading.dark ?? '#000000'); if (L.shading.rim) rgb(L.shading.rim.color); }
    return L;
  });
  const byId = Object.fromEntries(layers.map(l => [l.id, l]));
  for (const L of layers) {
    for (let p = L.parent, hops = 0; p; p = byId[p]?.parent, hops++) {
      if (!byId[p]) throw fail('ANIM_BAD_LAYER', `Layer "${L.id}": parent "${p}" does not exist.`);
      if (hops > layers.length) throw fail('ANIM_BAD_LAYER', `Layer "${L.id}": parent cycle.`);
    }
  }
  // Exclusive groups: never two visible at once; a swap is only legal on a camera cut.
  const groups = {};
  for (const L of layers) if (L.group) (groups[L.group] ??= []).push(L);
  for (const [g, members] of Object.entries(groups)) {
    const sorted = [...members].sort((a, b) => a.from - b.from);
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1], cur = sorted[i];
      if (cur.from < prev.to - EPS) throw fail('ANIM_GROUP_OVERLAP', `Group "${g}": "${prev.id}" and "${cur.id}" overlap in time.`, 'Only one variant of a group may be visible at a time.');
      if (!cuts.some(c => Math.abs(c - cur.from) < EPS))
        throw fail('ANIM_SWAP_OUTSIDE_CUT', `Group "${g}": swap to "${cur.id}" at ${cur.from}s is not a camera cut.`, 'Add the time to "cuts" and give the camera a hard cut (two keyframes at that time).');
    }
  }
  for (const L of layers) if (L.type === 'particles') L.birthList = buildParticles(L, { duration });
  layers.sort((a, b) => (a.z ?? a.index) - (b.z ?? b.index) || a.index - b.index);
  return { id: spec.id ?? 'scene', W, H, fps, duration, frames: Math.round(duration * fps), assets, camera, layers, byId, output: spec.output };
}

/* ------------------------------------------------------------- drawing */

function applyCamera(ctx, cam, depth, W, H) {
  const cx = W / 2, cy = H / 2, ze = Math.pow(cam.zoom, depth), px = cx + (cam.x - cx) * depth, py = cy + (cam.y - cy) * depth;
  ctx.translate(cx + cam.shakeX * depth, cy + cam.shakeY * depth);
  ctx.rotate((cam.rotation * depth * Math.PI) / 180);
  ctx.scale(ze, ze);
  ctx.translate(-px, -py);
}

function cameraAt(scene, t) {
  const c = scene.camera, shake = evalTrack(c.shake, t, 0);
  return {
    x: evalTrack(c.x, t, scene.W / 2), y: evalTrack(c.y, t, scene.H / 2), zoom: Math.max(0.05, evalTrack(c.zoom, t, 1)), rotation: evalTrack(c.rotation, t, 0),
    shakeX: shake * (Math.sin(t * 61.3) * 0.6 + Math.sin(t * 37.1 + 1.7) * 0.4), shakeY: shake * (Math.sin(t * 53.9 + 0.6) * 0.6 + Math.sin(t * 29.3 + 2.4) * 0.4),
  };
}

/** Position, opacity and scale of a layer at time t, including what it inherits from its parent chain. */
function stateOf(scene, L, t) {
  let x = evalTrack(L.x, t, 0), y = evalTrack(L.y, t, 0), opacity = evalTrack(L.opacity, t, 1);
  for (let p = scene.byId[L.parent]; p; p = scene.byId[p.parent]) { x += evalTrack(p.x, t, 0); y += evalTrack(p.y, t, 0); opacity *= evalTrack(p.opacity, t, 1); }
  if (L.flicker) opacity *= 1 + L.flicker.amp * (Math.sin(t * L.flicker.hz * 2 * Math.PI) * 0.6 + Math.sin(t * L.flicker.hz * 5.3 + 1.3) * 0.4);
  return { x, y, opacity: Math.max(0, Math.min(1, opacity)) };
}

function drawStar(ctx, s, rot) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) { const r = i % 2 ? s * 0.26 : s, a = (i * Math.PI) / 4 + rot; ctx[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); }
  ctx.closePath(); ctx.fill();
}

function radial(ctx, r, color, stops = [[0, 1], [0.4, 0.45], [1, 0]]) {
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, Math.max(1, r));
  for (const [o, a] of stops) g.addColorStop(o, rgba(color, a));
  return g;
}

const DRAW = {
  null() {},
  image(ctx, scene, L, t, st, assets) {
    const img = assets[L.src], cover = L.fit === 'cover';
    const base = cover ? Math.max(scene.W / img.width, scene.H / img.height) * (L.overscan ?? 1) : L.height / img.height;
    const w = img.width * base, h = img.height * base, ax = (L.anchor?.x ?? 0.5) * w, ay = (L.anchor?.y ?? 0.5) * h;
    const br = L.breathe ? Math.sin(t * L.breathe.hz * 2 * Math.PI + (L.breathe.phase ?? 0)) * L.breathe.amp : 0;
    const sway = L.sway ? Math.sin(t * L.sway.hz * 2 * Math.PI + (L.sway.phase ?? 0)) * L.sway.deg : 0;
    const s = evalTrack(L.scale, t, 1);
    ctx.translate(st.x + (cover && L.x == null ? scene.W / 2 : 0), st.y + (cover && L.y == null ? scene.H / 2 : 0));
    ctx.rotate(((evalTrack(L.rotation, t, 0) + sway) * Math.PI) / 180);
    ctx.scale(s * evalTrack(L.scaleX, t, 1) * (L.flipX ? -1 : 1) * (1 - br * 0.5), s * evalTrack(L.scaleY, t, 1) * (1 + br));
    let source = img;
    if (L.shading) {
      const lit = evalTrack(L.lit, t, 1), sh = L.shading, c = (L._off ??= createCanvas(img.width, img.height)), o = c.getContext('2d');
      o.globalCompositeOperation = 'source-over'; o.clearRect(0, 0, c.width, c.height); o.drawImage(img, 0, 0);
      o.globalCompositeOperation = 'source-atop';
      o.fillStyle = rgba(sh.dark ?? '#000000', (sh.darkAlpha ?? 0.4) * (1 - lit)); o.fillRect(0, 0, c.width, c.height);
      if (sh.rim) {
        const fromRight = (sh.rim.side ?? 'right') === 'right', g = o.createLinearGradient(fromRight ? c.width : 0, 0, fromRight ? c.width * (1 - (sh.rim.reach ?? 0.6)) : c.width * (sh.rim.reach ?? 0.6), 0);
        g.addColorStop(0, rgba(sh.rim.color, (sh.rim.alpha ?? 0.5) * lit)); g.addColorStop(1, rgba(sh.rim.color, 0));
        o.fillStyle = g; o.fillRect(0, 0, c.width, c.height);
      }
      source = c;
    }
    ctx.drawImage(source, -ax, -ay, w, h);
  },
  fill(ctx, scene, L) { ctx.fillStyle = L.color ?? '#000000'; ctx.fillRect(0, 0, scene.W, scene.H); },
  vignette(ctx, scene, L, t) {
    const k = evalTrack(L.strength, t, 0.5), r = Math.hypot(scene.W, scene.H) / 2;
    ctx.translate(scene.W / 2, scene.H / 2);
    const g = ctx.createRadialGradient(0, 0, r * 0.45, 0, 0, r);
    g.addColorStop(0, rgba(L.color ?? '#000000', 0)); g.addColorStop(1, rgba(L.color ?? '#000000', k));
    ctx.fillStyle = g; ctx.fillRect(-scene.W, -scene.H, scene.W * 2, scene.H * 2);
  },
  light(ctx, scene, L, t, st) {
    const r = evalTrack(L.r, t, 200);
    ctx.translate(st.x, st.y); ctx.scale(L.aspect ?? 1, 1);
    ctx.fillStyle = radial(ctx, r, L.color ?? '#ffffff'); ctx.fillRect(-r, -r, r * 2, r * 2);
  },
  cone(ctx, scene, L, t, st) {
    const len = evalTrack(L.length, t, 400), ws = evalTrack(L.widthStart, t, 20), we = evalTrack(L.widthEnd, t, 200);
    ctx.translate(st.x, st.y); ctx.rotate(((evalTrack(L.angle, t, 90) - 90) * Math.PI) / 180);
    const g = ctx.createLinearGradient(0, 0, 0, len);
    g.addColorStop(0, rgba(L.color ?? '#ffffff', 0.9)); g.addColorStop(1, rgba(L.color ?? '#ffffff', 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(-ws / 2, 0); ctx.lineTo(ws / 2, 0); ctx.lineTo(we / 2, len); ctx.lineTo(-we / 2, len); ctx.closePath(); ctx.fill();
  },
  shadow(ctx, scene, L, t, st) {
    const rx = evalTrack(L.rx, t, 100), ry = evalTrack(L.ry, t, 20);
    ctx.translate(st.x, st.y); ctx.scale(1, ry / rx);
    ctx.fillStyle = radial(ctx, rx, L.color ?? '#000000', [[0, 0.9], [0.6, 0.5], [1, 0]]); ctx.fillRect(-rx, -rx, rx * 2, rx * 2);
  },
  particles(ctx, scene, L, t) {
    for (const p of L.birthList) {
      const s = particleAt(p, L, t); if (!s || s.alpha <= 0.01) continue;
      ctx.save(); ctx.translate(s.x, s.y); ctx.globalAlpha *= s.alpha;
      if (L.glow !== false) { ctx.fillStyle = radial(ctx, s.size * 3.2, s.color, [[0, 0.55], [1, 0]]); ctx.fillRect(-s.size * 3.2, -s.size * 3.2, s.size * 6.4, s.size * 6.4); }
      ctx.fillStyle = s.color;
      if ((L.shape ?? 'star') === 'star') drawStar(ctx, s.size, s.rot); else { ctx.beginPath(); ctx.arc(0, 0, s.size * 0.5, 0, Math.PI * 2); ctx.fill(); }
      ctx.restore();
    }
  },
};
const SCREEN_SPACE = new Set(['fill', 'vignette']);
const DEFAULT_BLEND = { light: 'lighter', cone: 'lighter', particles: 'lighter' };

/** Opens a scene for drawing: frame(t) paints into `ctx`. Assets are decoded once. */
async function createAnimator(spec) {
  const scene = compileScene(spec), assets = {};
  for (const [name, file] of Object.entries(scene.assets)) assets[name] = await loadImage(file);
  const canvas = createCanvas(scene.W, scene.H), ctx = canvas.getContext('2d');
  function frame(t) {
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, scene.W, scene.H);
    const cam = cameraAt(scene, t);
    for (const L of scene.layers) {
      if (t < L.from - EPS || t >= L.to - EPS) continue;
      const st = stateOf(scene, L, t);
      if (st.opacity <= 0.002) continue;
      ctx.save();
      ctx.globalAlpha = st.opacity; ctx.globalCompositeOperation = L.blend ?? DEFAULT_BLEND[L.type] ?? 'source-over';
      if (!SCREEN_SPACE.has(L.type)) applyCamera(ctx, cam, L.depth ?? 1, scene.W, scene.H);
      DRAW[L.type](ctx, scene, L, t, st, assets);
      ctx.restore();
    }
  }
  return { scene, canvas, ctx, frame, pixels: () => Buffer.from(ctx.getImageData(0, 0, scene.W, scene.H).data.buffer) };
}

/** Renders the whole scene to a video-only H.264 MP4 (atomic: the output appears only when complete). */
async function renderAnimation(spec, { output, log = () => {}, crf = 18, preset = 'medium', filters = [], stallMs } = {}) {
  const { encodeFrames } = require('../steps/video-render');
  const an = await createAnimator(spec), { scene } = an;
  const out = path.resolve(ROOT, output ?? scene.output ?? `.studio/animation/${scene.id}/${scene.id}.mp4`), tmp = `${out}.partial.mp4`;
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pixel_format', 'rgba', '-video_size', `${scene.W}x${scene.H}`, '-framerate', String(scene.fps), '-i', 'pipe:0',
      ...(filters.length ? ['-vf', filters.join(',')] : []),
    '-frames:v', String(scene.frames), '-c:v', 'libx264', '-preset', preset, '-crf', String(crf), '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', tmp];
    await encodeFrames({ args, frames: scene.frames, output: tmp, log, logEvery: scene.fps * 2, ...(stallMs ? { stallMs } : {}), drawFrame: n => { an.frame(n / scene.fps); return an.pixels(); } });
  await replaceFile(tmp, out);
  return { output: out, frames: scene.frames, duration: scene.duration, width: scene.W, height: scene.H, fps: scene.fps };
}

/** Writes one frame as PNG (cheap visual check, no video encoding). */
async function renderStill(spec, t, file) {
  const an = await createAnimator(spec);
  an.frame(t);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, an.canvas.toBuffer('image/png'));
  return file;
}

module.exports = { compileScene, createAnimator, renderAnimation, renderStill, cameraAt, stateOf, LAYER_TYPES };
