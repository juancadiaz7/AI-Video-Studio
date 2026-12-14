'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { once } = require('events');
const { ffmpegPath, probe } = require('../core/ffmpeg');
const { ROOT, readJson, rel, sha256File, hashValue } = require('../core/fsx');
const { StudioError } = require('../core/errors');
const { createCompositor } = require('../visual/compositor');

/** Hash of the drawing code, so frames are re-rendered when the visual engine changes. */
let codeHash;
function visualCodeHash() {
  if (codeHash) return codeHash;
  const files = [];
  const walk = d => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (f.endsWith('.js')) files.push(p); } };
  walk(path.join(ROOT, 'studio', 'visual'));
  files.push(path.join(ROOT, 'studio', 'core', 'expr.js'), __filename);
  codeHash = hashValue(files.sort().map(f => [rel(f), sha256File(f)]));
  return codeHash;
}
const visualSlice = project => ({
  format: project.format, style: project.style, transitions: project.transitions, effects: project.effects, characters: project.characters,
  scenes: project.scenes.map(({ narration, ...s }) => s),
});
const imageHashes = project => {
  const files = new Set();
  const collect = list => (list ?? []).forEach(c => { if (c.type === 'image') files.add(c.src); collect(c.components); });
  for (const s of project.scenes) { if (s.image?.src) files.add(s.image.src); if (s.clip?.src) files.add(s.clip.src); collect(s.components); }
  collect(project.style.chrome?.under); collect(project.style.chrome?.over);
  return [...files].sort().map(f => [rel(f), fs.existsSync(f) ? sha256File(f) : 'missing']);
};

async function encode(project, timeline, { assets, work, output, captions, log }) {
  const comp = await createCompositor(project, timeline, { assets, workDir: work('.') });
  const { width: W, height: H, fps } = project.format, frames = Math.ceil(timeline.duration * fps - 1e-6);
  const filters = [];
  if (captions) filters.push(`ass=${rel(captions)}`);
  for (const e of project.effects) if (e.type === 'vignette') filters.push(`vignette=a=${((e.strength ?? 0.5) * Math.PI / 4).toFixed(4)}`);
  const e = project.export;
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pixel_format', 'rgba', '-video_size', `${W}x${H}`, '-framerate', String(fps), '-i', 'pipe:0',
    ...(filters.length ? ['-vf', filters.join(',')] : []), '-frames:v', String(frames), '-c:v', 'libx264', '-preset', e.preset, '-crf', String(e.crf), '-pix_fmt', 'yuv420p', '-an', output];
  const child = spawn(ffmpegPath, args, { cwd: ROOT, stdio: ['pipe', 'ignore', 'pipe'] });
  let errors = '';
  child.stderr.on('data', d => { errors += d; });
  const done = new Promise((resolve, reject) => { child.on('error', reject); child.on('close', code => (code === 0 ? resolve() : reject(new StudioError('RENDER_FAILED', errors.trim() || `FFmpeg exited ${code}`)))); });
  done.catch(() => {}); child.stdin.on('error', () => {});
  try {
    const step = Math.max(1, Math.round(10 * fps));
    for (let n = 0; n < frames; n++) {
      if (child.exitCode !== null) break;
      comp.frame(n / fps);
      if (!child.stdin.write(Buffer.from(comp.ctx.getImageData(0, 0, W, H).data.buffer))) await once(child.stdin, 'drain');
      if (n % step === 0) log(`  frame ${n}/${frames} (${(n / fps).toFixed(0)} s)`);
    }
    child.stdin.end();
    await done;
  } finally { comp.close(); }
  return frames;
}

module.exports = {
  id: 'video.render', version: 1, title: 'Render video',
  description: 'Draws every frame (code graphics, stills, clips, AI assets), burns subtitles and encodes a video-only file.',
  permissions: ['fs:read-work', 'fs:write-work', 'cpu:heavy'], cost: 'local',
  deps: ['narration.sync', 'captions.build', 'assets.generate'],
  enabled: () => true,
  key: ({ project }) => ({ visual: visualSlice(project), images: imageHashes(project), code: visualCodeHash(), encode: { crf: project.export.crf, preset: project.export.preset } }),
  outputs: ({ work }) => [work('video.mp4')],
  async run({ project, work, result, has, log }) {
    const timeline = readJson(work('timeline.json'));
    const assets = has('assets.generate') ? result('assets.generate').assets : {};
    const captions = has('captions.build') ? work('captions.ass') : null;
    const tmp = work('video.partial.mp4');
    const frames = await encode(project, timeline, { assets, work, output: tmp, captions, log });
    fs.renameSync(tmp, work('video.mp4'));
    const v = probe(work('video.mp4')).streams.find(s => s.codec_type === 'video');
    if (+v.nb_frames && +v.nb_frames !== frames) throw new StudioError('RENDER_FRAMES', `Encoded ${v.nb_frames} frames, expected ${frames}`);
    return { frames, duration: frames / project.format.fps, mediaSeconds: frames / project.format.fps };
  },
  visualCodeHash, visualSlice, imageHashes,
};
