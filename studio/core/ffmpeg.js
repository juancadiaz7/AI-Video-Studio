'use strict';
const { spawn, execFileSync } = require('child_process');
const ffmpegPath = require('ffmpeg-static');
const ffprobePath = require('ffprobe-static').path;
const { StudioError } = require('./errors');
const { ROOT } = require('./fsx');

const BASE = ['-hide_banner', '-loglevel', 'error', '-y'];

/** Runs FFmpeg asynchronously from the repository root (filter paths are root-relative). */
function ffmpeg(args, { quiet = true, capture = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, quiet ? [...BASE, ...args] : ['-hide_banner', ...args], { cwd: ROOT, stdio: ['ignore', capture ? 'pipe' : 'ignore', 'pipe'] });
    const out = [], err = [];
    child.stdout?.on('data', d => out.push(d));
    child.stderr.on('data', d => err.push(d));
    child.on('error', e => reject(new StudioError('FFMPEG_SPAWN', e.message, { cause: e })));
    child.on('close', code => {
      const stderr = Buffer.concat(err).toString();
      if (code === 0 || !quiet) resolve({ code, stdout: Buffer.concat(out), stderr });
      else reject(new StudioError('FFMPEG_FAILED', stderr.trim() || `FFmpeg exited with code ${code}`, { details: { args } }));
    });
  });
}

function probe(file) {
  try {
    return JSON.parse(execFileSync(ffprobePath, ['-v', 'quiet', '-show_format', '-show_streams', '-of', 'json', file], { cwd: ROOT }));
  } catch (e) {
    throw new StudioError('PROBE_FAILED', `Cannot read media file ${file}`, { cause: e, hint: 'Check that the file exists and is a valid audio/video/image file.' });
  }
}
const mediaDuration = file => Number(probe(file).format.duration);

/** Decodes any audio to mono float32 PCM. */
async function decodePcm(file, { rate = 16000, stream = '0:a:0' } = {}) {
  const { stdout } = await ffmpeg(['-i', file, '-map', stream, '-ar', String(rate), '-ac', '1', '-c:a', 'pcm_f32le', '-f', 'f32le', 'pipe:1'], { capture: true });
  return bufferToFloat32(stdout);
}
const bufferToFloat32 = b => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));

async function volumeStats(file, stream = '0:a:0') {
  const { stderr } = await ffmpeg(['-i', file, '-map', stream, '-af', 'volumedetect', '-f', 'null', '-'], { quiet: false });
  return { log: stderr, meanDb: Number(stderr.match(/mean_volume: ([-\d.]+)/)?.[1]), peakDb: Number(stderr.match(/max_volume: ([-\d.]+)/)?.[1]) };
}

module.exports = { ffmpeg, ffmpegPath, ffprobePath, probe, mediaDuration, decodePcm, bufferToFloat32, volumeStats };
