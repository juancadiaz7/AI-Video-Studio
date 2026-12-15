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

const DEFAULT_STALL_MS = 120000;

/**
 * Streams raw frames into an FFmpeg process. It never waits on a dead process: backpressure waits race against the
 * process exit, a watchdog kills FFmpeg if no frame is accepted for `stallMs`, and on any failure the process is
 * killed and reaped and the partial output is deleted before the error is rethrown.
 */
async function encodeFrames({ ffmpeg = ffmpegPath, args, frames, drawFrame, output, log = () => {}, logEvery = 300, stallMs = DEFAULT_STALL_MS }) {
  const child = spawn(ffmpeg, args, { cwd: ROOT, stdio: ['pipe', 'ignore', 'pipe'] });
  let errors = '', timedOut = false, exited = false, timer;
  child.stderr.on('data', d => { errors = (errors + d).slice(-20000); });
  const closed = new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve); });
  closed.then(() => { exited = true; }, () => { exited = true; });
  child.stdin.on('error', () => {});
  const arm = () => { clearTimeout(timer); timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, stallMs); };
  const failure = code => (timedOut
    ? new StudioError('RENDER_TIMEOUT', `FFmpeg accepted no data for ${Math.round(stallMs / 1000)} s and was stopped.`, { hint: 'Re-run the render; cached audio is not regenerated or billed again.', retryable: true })
    : new StudioError('RENDER_FAILED', errors.trim() || `FFmpeg exited ${code}`));
  try {
    arm();
    for (let n = 0; n < frames && !exited; n++) {
      if (!child.stdin.write(drawFrame(n))) await Promise.race([once(child.stdin, 'drain').catch(() => {}), closed]);
      arm();
      if (n % logEvery === 0) log(`  frame ${n}/${frames}`);
    }
    child.stdin.end();
    const code = await closed;
    if (code !== 0) throw failure(code);
  } catch (e) {
    child.kill('SIGKILL');
    await closed.catch(() => {});
    fs.rmSync(output, { force: true });
    if (e instanceof StudioError) throw e;
    if (e?.code === 'ENOENT' || e?.code === 'EACCES') throw new StudioError('RENDER_FAILED', `Could not start FFmpeg: ${e.message}`, { cause: e });
    throw e;
  } finally { clearTimeout(timer); }
}

async function encode(project, timeline, { assets, work, output, captions, log }) {
  const comp = await createCompositor(project, timeline, { assets, workDir: work('.') });
  const { width: W, height: H, fps } = project.format, frames = Math.ceil(timeline.duration * fps - 1e-6);
  const filters = [];
  if (captions) filters.push(`ass=${rel(captions)}`);
  for (const e of project.effects) if (e.type === 'vignette') filters.push(`vignette=a=${((e.strength ?? 0.5) * Math.PI / 4).toFixed(4)}`);
  const e = project.export;
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pixel_format', 'rgba', '-video_size', `${W}x${H}`, '-framerate', String(fps), '-i', 'pipe:0',
    ...(filters.length ? ['-vf', filters.join(',')] : []), '-frames:v', String(frames), '-c:v', 'libx264', '-preset', e.preset, '-crf', String(e.crf), '-pix_fmt', 'yuv420p', '-an', output];
  try {
    await encodeFrames({
      args, frames, output, log, logEvery: Math.max(1, Math.round(10 * fps)),
      stallMs: Number(process.env.STUDIO_RENDER_STALL_SECONDS) * 1000 || DEFAULT_STALL_MS,
      drawFrame: n => { comp.frame(n / fps); return Buffer.from(comp.ctx.getImageData(0, 0, W, H).data.buffer); },
    });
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
  visualCodeHash, visualSlice, imageHashes, encodeFrames,
};
