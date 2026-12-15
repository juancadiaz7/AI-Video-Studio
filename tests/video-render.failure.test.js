'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { encodeFrames } = require('../studio/steps/video-render');

// A fake FFmpeg: node running a script. Frames are large so stdin backpressure ("drain") is hit quickly.
const FRAME = Buffer.alloc(4 * 1024 * 1024);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'render-fail-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function fake(name, body) {
  const pidFile = path.join(tmp, `${name}.pid`), output = path.join(tmp, `${name}.mp4`);
  fs.writeFileSync(output, 'partial');
  const script = `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); ${body}`;
  return { ffmpeg: process.execPath, args: ['-e', script], output, pidFile };
}
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const pidOf = f => +fs.readFileSync(f, 'utf8');

test('FFmpeg dying mid-render rejects with its error instead of waiting for drain forever', async () => {
  const f = fake('dies', `setTimeout(() => { console.error('boom: invalid filter'); process.exit(3); }, 300); process.stdin.pause();`);
  const started = Date.now();
  await assert.rejects(
    encodeFrames({ ...f, frames: 500, drawFrame: () => FRAME, stallMs: 30000 }),
    e => e.code === 'RENDER_FAILED' && /boom: invalid filter/.test(e.message));
  assert.ok(Date.now() - started < 10000, 'must fail fast');
  assert.ok(!fs.existsSync(f.output), 'partial file removed');
  assert.ok(!alive(pidOf(f.pidFile)), 'process reaped');
});

test('a stalled FFmpeg is killed by the watchdog (RENDER_TIMEOUT) and its partial output removed', async () => {
  const f = fake('hangs', `process.stdin.pause(); setInterval(() => {}, 1000);`);
  await assert.rejects(
    encodeFrames({ ...f, frames: 500, drawFrame: () => FRAME,     stallMs: 3000 }),
    e => e.code === 'RENDER_TIMEOUT' && e.retryable === true);
  assert.ok(!fs.existsSync(f.output));
  assert.ok(!alive(pidOf(f.pidFile)));
});

test('an error while drawing a frame kills FFmpeg, removes the partial file and keeps the original error', async () => {
  const f = fake('draw', `process.stdin.resume(); setInterval(() => {}, 1000);`);
  await assert.rejects(
    encodeFrames({ ...f, frames: 50, drawFrame: n => { if (n === 3) throw new RangeError('radius is negative'); return FRAME; }, stallMs: 30000 }),
    e => e instanceof RangeError && /radius is negative/.test(e.message));
  assert.ok(!fs.existsSync(f.output));
  assert.ok(!alive(pidOf(f.pidFile)));
});

test('a missing FFmpeg binary is reported as RENDER_FAILED', async () => {
  const output = path.join(tmp, 'missing.mp4');
  await assert.rejects(
    encodeFrames({ ffmpeg: path.join(tmp, 'no-such-ffmpeg'), args: [], output, frames: 3, drawFrame: () => FRAME }),
    e => e.code === 'RENDER_FAILED' && /Could not start FFmpeg/.test(e.message));
});

test('a healthy FFmpeg consumes every frame and exits cleanly, keeping the output', async () => {
  const f = fake('ok', `let n = 0; process.stdin.on('data', d => { n += d.length; }); process.stdin.on('end', () => process.exit(n === ${FRAME.length * 6} ? 0 : 9));`);
  await encodeFrames({ ...f, frames: 6, drawFrame: () => FRAME, stallMs: 30000 });
  assert.ok(fs.existsSync(f.output));
});
