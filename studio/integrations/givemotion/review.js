'use strict';
/** Local adaptation of GiveMotion's overview / holds / transitions inspection protocol.
 * MIT, copyright (c) 2026 Leonardo Grigorio and givemotion contributors; vendor/NOTICE.md.
 */
const fs = require('fs'), path = require('path');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { ffmpeg, probe, volumeStats } = require('../../core/ffmpeg');
const { writeJson } = require('../../core/fsx');
const { StudioError } = require('../../core/errors');

async function sheet(files, output, labels, { columns = 3, cellWidth = 270, cellHeight = 480 } = {}) {
  const c = createCanvas(columns * cellWidth, Math.ceil(files.length / columns) * (cellHeight + 32)), ctx = c.getContext('2d');
  ctx.fillStyle = '#14263D';ctx.fillRect(0, 0, c.width, c.height);ctx.font = 'bold 16px Arial';
  for (const [i, file] of files.entries()) { const img = await loadImage(file), x = i % columns * cellWidth, y = Math.floor(i / columns) * (cellHeight + 32);ctx.drawImage(img, x, y + 32, cellWidth, cellHeight);ctx.fillStyle = '#FFFFFF';ctx.fillText(labels[i], x + 10, y + 22); }
  fs.writeFileSync(output, c.toBuffer('image/png'));return output;
}
async function reviewVideo(file, { output, cuts = [], frames = 9 } = {}) {
  const info = probe(file), video = info.streams.find(s => s.codec_type === 'video'), audio = info.streams.find(s => s.codec_type === 'audio'), duration = Number(info.format.duration);
  if (!video || !audio) throw new StudioError('AV_REVIEW_STREAMS', 'Review needs one video and one audio stream.');
  fs.mkdirSync(output, { recursive: true });
  const grab = async (label, times) => { const files = []; for (const [i, t] of times.entries()) { const f = path.join(output, `${label}-${i}.png`);await ffmpeg(['-ss', String(Math.max(0, Math.min(duration - 0.06, t))), '-i', file, '-frames:v', '1', f]);files.push(f); }return sheet(files, path.join(output, `${label}.png`), times.map(t => `${t.toFixed(2)} s`)); };
  const overviewTimes = Array.from({ length: frames }, (_, i) => i * (duration - 0.1) / (frames - 1));
  const overview = await grab('overview', overviewTimes);
  const holds = await grab('holds', [0.8, ...cuts.map((t, i) => (t + (cuts[i + 1] ?? duration)) / 2), duration - 0.3].slice(0, 6));
  let transitions = null;
  if (cuts.length) transitions = await grab('transitions', cuts.slice(0, 3).flatMap(t => [Math.max(0, t - 0.1), t, Math.min(duration - 0.1, t + 0.1)]));
  const volume = await volumeStats(file), { stderr } = await ffmpeg(['-i', file, '-af', 'silencedetect=noise=-38dB:d=0.25', '-f', 'null', '-'], { quiet: false });
  const starts = [...stderr.matchAll(/silence_start: ([\d.]+)/g)].map(m => +m[1]), ends = [...stderr.matchAll(/silence_end: ([\d.]+)/g)].map(m => +m[1]);
  const report = { scope: 'technical-local-review-not-artistic-approval', source: file, reviewedAt: new Date().toISOString(), duration, width: video.width, height: video.height, frames: +video.nb_frames, fps: video.r_frame_rate, audio: { codec: audio.codec_name, peakDb: volume.peakDb, meanDb: volume.meanDb, silences: starts.map((start, i) => ({ start, end: ends[i] ?? duration })) }, artifacts: { overview, holds, transitions }, costEur: 0, humanReview: 'pending', checks: { finiteDuration: duration > 0, audible: volume.meanDb > -45, noClipping: volume.peakDb < 0 } };
  report.passed = Object.values(report.checks).every(Boolean);writeJson(path.join(output, 'verification.json'), report);return report;
}
module.exports = { reviewVideo, sheet };
