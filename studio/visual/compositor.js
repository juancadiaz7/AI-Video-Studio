'use strict';
/** Builds frames for a project: background, chrome, scenes (any engine) and transitions. */
const fs = require('fs');
const path = require('path');
const { createCanvas, loadImage, ImageData } = require('@napi-rs/canvas');
const { createPainter } = require('./draw');
const { createGlobe } = require('./globe');
const { drawComponents, sceneScope } = require('./components');
const { engineFor, AI_ENGINES } = require('./engines');
const { clamp, FUNCTIONS } = require('../core/expr');
const { ffmpeg } = require('../core/ffmpeg');
const { StudioError } = require('../core/errors');

const ease = FUNCTIONS.ease;

function paperBackground(W, H, color, grain, seed0) {
  const c = createCanvas(W, H), x = c.getContext('2d');
  x.fillStyle = color; x.fillRect(0, 0, W, H);
  if (grain) {
    const pixels = x.getImageData(0, 0, W, H); let seed = seed0;
    for (let i = 0; i < pixels.data.length; i += 4) { seed = (Math.imul(seed, 1664525) + 1013904223) | 0; const n = ((seed >>> 24) / 255 - .5) * grain; for (let j = 0; j < 3; j++) pixels.data[i + j] += n; }
    x.putImageData(pixels, 0, 0);
  }
  return c;
}

/**
 * @param {object} project validated project (paths absolute)
 * @param {object} timeline output of the narration.sync step
 * @param {{assets?:Record<string,string>, workDir:string}} options
 */
async function createCompositor(project, timeline, { assets = {}, workDir }) {
  const { width: W, height: H, fps } = project.format, style = project.style;
  const canvas = createCanvas(W, H), ctx = canvas.getContext('2d');
  const p = createPainter(ctx, { font: style.font, palette: style.palette });
  const scenes = project.scenes.map((s, i) => {
    const t = timeline.scenes[i], ai = AI_ENGINES[s.engine];
    const scene = { ...s, start: t.start, end: t.end };
    if (ai?.draws === 'still') scene.image = { ...(s.image ?? {}), src: assets[s.id] };
    if (ai?.draws === 'clip') scene.clip = { ...(s.clip ?? {}), src: assets[s.id] };
    return scene;
  });

  const images = new Map();
  for (const s of scenes) {
    const srcs = [s.image?.src, ...collectImageSources(s.components)].filter(Boolean);
    for (const src of srcs) if (!images.has(src)) {
      if (!fs.existsSync(src)) throw new StudioError('ASSET_MISSING', `Image not found: ${src}`, { hint: `Scene ${s.id}` });
      images.set(src, await loadImage(src));
    }
  }
  const clips = new Map();
  for (const s of scenes) if (engineFor(s).id === 'clip') {
    if (!s.clip?.src || !fs.existsSync(s.clip.src)) throw new StudioError('ASSET_MISSING', `Clip not found for scene ${s.id}`);
    const raw = path.join(workDir, `clip-${s.id}.rgba`);
    await ffmpeg(['-ss', String(s.clip.start ?? 0), ...(s.clip.loop ? ['-stream_loop', '-1'] : []), '-i', s.clip.src, '-vf', `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${fps}`, '-t', String(s.end - s.start + 1), '-pix_fmt', 'rgba', '-f', 'rawvideo', raw]);
    clips.set(s.id, { fd: fs.openSync(raw, 'r'), count: Math.floor(fs.statSync(raw).size / (W * H * 4)), raw });
  }
  if ([...clips.values()].some(c => c.count === 0)) throw new StudioError('ASSET_INVALID', 'A clip decoded to zero frames.');

  let globe, scratch;
  const env = {
    W, H, fps, ImageData, scenes, layout: style.layout ?? {}, characters: Object.fromEntries((project.characters ?? []).map(c => [c.id, c])),
    thousands: style.numberFormat?.thousands ?? '.',
    globe: () => (globe ??= createGlobe({ ocean: style.palette?.globeOcean ?? '#B8CFCE', land: style.palette?.globeLand ?? '#537F70' })),
    image: src => images.get(src) ?? (() => { throw new StudioError('ASSET_MISSING', `Image not loaded: ${src}`); })(),
    clipFrames: s => clips.get(s.id),
    scratch: () => (scratch ??= createCanvas(W, H)),
  };

  const bg = style.background ?? { type: 'color', color: '#000000' };
  const background = bg.type === 'paper' ? paperBackground(W, H, p.color(bg.color), bg.grain ?? 7, bg.seed ?? 7) : null;
  function drawBackground() {
    if (background) return ctx.drawImage(background, 0, 0);
    if (bg.type === 'gradient') {
      const g = ctx.createLinearGradient(0, 0, bg.angle === 'horizontal' ? W : 0, bg.angle === 'horizontal' ? 0 : H);
      (bg.stops ?? [p.color(bg.from), p.color(bg.to)]).forEach((c, i, a) => g.addColorStop(i / (a.length - 1), p.color(c)));
      ctx.fillStyle = g;
    } else ctx.fillStyle = p.color(bg.color);
    ctx.fillRect(0, 0, W, H);
  }

  const defaults = project.transitions ?? { type: 'cut' };
  function drawScene(i, t, T) {
    const s = scenes[i], d = s.end - s.start;
    const scope = sceneScope({ t, d, p: t / d, T, n: Math.floor(t * fps), sceneIndex: i }, s.vars);
    engineFor(s).draw(p, s, scope, env);
  }

  function frame(T) {
    ctx.globalAlpha = 1; drawBackground();
    const chromeScope = { T, t: T, sceneIndex: 0 };
    const i = Math.max(0, scenes.findLastIndex(c => T >= c.start)), s = scenes[i], elapsed = T - s.start;
    chromeScope.sceneIndex = i;
    drawComponents(p, style.chrome?.under, chromeScope, env);
    const tr = { ...defaults, ...(s.transition ?? {}) };
    if (tr.type === 'slide-fade') {
      const dur = tr.duration ?? .65, k = ease(elapsed / dur);
      if (i > 0 && elapsed < dur) {
        const prev = scenes[i - 1];
        ctx.save(); ctx.globalAlpha = 1 - k; ctx.translate(-(tr.offsetOut ?? 24) * k, 0); drawScene(i - 1, prev.end - prev.start, T); ctx.restore();
      }
      ctx.save(); ctx.globalAlpha = k; ctx.translate((tr.offsetIn ?? 30) * (1 - k), 0); drawScene(i, elapsed, T); ctx.restore();
    } else if (tr.type === 'crossfade') {
      const dur = tr.duration ?? .5;
      if (i > 0 && elapsed < dur) { const prev = scenes[i - 1]; drawScene(i - 1, prev.end - prev.start, T); ctx.save(); ctx.globalAlpha = clamp(elapsed / dur); drawScene(i, elapsed, T); ctx.restore(); }
      else drawScene(i, elapsed, T);
    } else {
      drawScene(i, elapsed, T);
      if (tr.type === 'fade') {
        const d = s.end - s.start, fin = tr.in ? clamp(elapsed / tr.in) : 1, fout = tr.out ? clamp((d - elapsed) / tr.out) : 1, a = 1 - Math.min(fin, fout);
        if (a > 0) { ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = p.color(tr.color ?? '#000000'); ctx.fillRect(0, 0, W, H); ctx.restore(); }
      }
    }
    drawComponents(p, style.chrome?.over, chromeScope, env);
    return ctx;
  }

  function contactSheet() {
    const cols = 3, tw = 480, th = Math.round(tw * H / W), cellH = th + 135, rows = Math.ceil(scenes.length / cols);
    const sheet = createCanvas(tw * cols, cellH * rows), cc = sheet.getContext('2d'), stills = [];
    scenes.forEach((s, i) => {
      frame((s.start + s.end) / 2); stills.push(canvas.toBuffer('image/png'));
      const x = (i % cols) * tw, y = Math.floor(i / cols) * cellH;
      cc.drawImage(canvas, x, y, tw, th); cc.fillStyle = '#EDE7DB'; cc.fillRect(x, y + th, tw, 135);
      cc.fillStyle = '#20211F'; cc.font = `bold 22px ${style.font}`; cc.fillText(`${i + 1}. ${s.name ?? s.id}`, x + 24, y + th + 43);
    });
    return { sheet: sheet.toBuffer('image/png'), stills };
  }

  const close = () => { for (const c of clips.values()) { fs.closeSync(c.fd); fs.rmSync(c.raw, { force: true }); } };
  return { canvas, ctx, frame, contactSheet, close, W, H, fps };
}

function collectImageSources(list = []) {
  const out = [];
  for (const c of list) { if (c.type === 'image') out.push(c.src); if (c.type === 'group') out.push(...collectImageSources(c.components)); }
  return out;
}

module.exports = { createCompositor };
