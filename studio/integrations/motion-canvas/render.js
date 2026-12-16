'use strict';
const fs = require('fs'), path = require('path');
const { ROOT, writeJson, hashValue } = require('../../core/fsx');
const { StudioError } = require('../../core/errors');
const { ffmpeg, probe } = require('../../core/ffmpeg');
const { exportProject } = require('./export');
const runtime = path.join(ROOT, 'tools/motion-canvas-backend');
function available() { return fs.existsSync(path.join(runtime, 'node_modules/@motion-canvas/core')) && fs.existsSync(path.join(runtime, 'node_modules/playwright-core')); }
async function renderMotionCanvas(spec, { output, log = () => {}, preset = 'fast', crf = 18, browserExecutable } = {}) {
  if (!available()) throw new StudioError('MOTION_CANVAS_NOT_INSTALLED', 'Install the isolated tools/motion-canvas-backend package. No automatic download or fallback occurs.');
  if (!output) throw new StudioError('MOTION_CANVAS_OUTPUT', 'An explicit video output is required.');
  const projectDir = path.join(path.dirname(output), `motion-canvas-${hashValue(spec).slice(0, 10)}-${Date.now()}`);
  exportProject(spec, { output: projectDir });
  fs.symlinkSync(path.join(runtime, 'node_modules'), path.join(projectDir, 'node_modules'), 'junction');
  const { createServer } = require(path.join(runtime, 'node_modules/vite'));
  const motionCanvas = require(path.join(runtime, 'node_modules/@motion-canvas/vite-plugin')).default;
  const { chromium } = require(path.join(runtime, 'node_modules/playwright-core'));
  const executable = browserExecutable ?? process.env.STUDIO_BROWSER_EXECUTABLE ?? ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium', '/usr/bin/google-chrome'].find(fs.existsSync);
  if (!executable) throw new StudioError('MOTION_CANVAS_BROWSER', 'Set STUDIO_BROWSER_EXECUTABLE to an existing local Chromium browser. No browser is downloaded.');
  const frames = Math.round(spec.duration * spec.fps), framesDir = path.join(projectDir, 'frames');fs.mkdirSync(framesDir);
  const server = await createServer({ root: projectDir, configFile: false, cacheDir: path.join(projectDir, '.vite'), plugins: [motionCanvas({ project: path.join(projectDir, 'src/project.ts'), output: path.join(projectDir, 'unused-export') })], server: { host: '127.0.0.1', port: 0, fs: { allow: [ROOT] } }, logLevel: 'error' });
  let browser;const received = new Set(), errors = [];
  try {
    await server.listen();const port = server.httpServer.address().port, origin = `http://127.0.0.1:${port}`;
    browser = await chromium.launch({ executablePath: executable, headless: true });
    const page = await browser.newPage({ viewport: { width: spec.size.width, height: spec.size.height } });
    await page.route('**/*', route => { const url = new URL(route.request().url());return url.origin === origin || ['data:', 'blob:'].includes(url.protocol) ? route.continue() : route.abort('blockedbyclient'); });
    page.on('pageerror', e => errors.push(e.message));
    page.on('response', response => { if (response.status() >= 400) log(`Native HTTP ${response.status()}: ${response.url()}`); });
    await page.exposeFunction('__studioFrame', (data, frame) => {
      if (!Number.isInteger(frame) || frame < 0 || frame >= frames || received.has(frame) || typeof data !== 'string' || !data.startsWith('data:image/png;base64,') || data.length > 32e6) throw new Error('Invalid native export frame.');
      fs.writeFileSync(path.join(framesDir, `${String(frame).padStart(6, '0')}.png`), Buffer.from(data.slice(data.indexOf(',') + 1), 'base64'));received.add(frame);
      if (frame % spec.fps === 0) log(`Motion Canvas ${frame}/${frames}`);
    });
    await page.goto(origin + '/headless.html', { waitUntil: 'domcontentloaded' });
    const rendered = await page.evaluate(async ({ width, height, fps, frames }) => {
      const { Renderer, Vector2, project } = await import('/headless-entry.ts');
      const messages = [];project.logger.onLogged.subscribe(event => { if (event.level === 'error') messages.push(event.message); });
      project.meta.rendering.exporter.exporters.push({ id: 'studio-local-bridge', displayName: 'Local frames', async create() { return { async handleFrame(canvas, frame) { await window.__studioFrame(canvas.toDataURL('image/png'), frame); } }; } });
      const renderer = new Renderer(project);let result = null;renderer.onFinished.subscribe(value => { result = value; });
      await renderer.render({ ...project.meta.getFullRenderingSettings(), size: new Vector2(width, height), resolutionScale: 1, fps, range: [0, (frames - 1) / fps], name: 'plotrush', exporter: { name: 'studio-local-bridge', options: {} } });
      return { result, messages };
    }, { width: spec.size.width, height: spec.size.height, fps: spec.fps, frames });
    if (rendered.result !== 0 || received.size !== frames || errors.length || rendered.messages.length) throw new StudioError('MOTION_CANVAS_RENDER', JSON.stringify({ ...rendered, received: received.size, expected: frames, errors }));
    await ffmpeg(['-framerate', String(spec.fps), '-start_number', '0', '-i', path.join(framesDir, '%06d.png'), '-frames:v', String(frames), '-c:v', 'libx264', '-preset', preset, '-crf', String(crf), '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', output]);
    const video = probe(output).streams.find(s => s.codec_type === 'video');
    if (+video.nb_frames !== frames) throw new StudioError('MOTION_CANVAS_FRAMES', 'Native frame count does not match the scene contract.');
    const report = { backend: 'motion-canvas', rendered: true, fallback: false, browser: await browser.version(), version: require(path.join(runtime, 'node_modules/@motion-canvas/core/package.json')).version, node: process.versions.node, width: video.width, height: video.height, frames, fps: spec.fps, apiCalls: 0, costEur: 0, projectDir, output };
    writeJson(path.join(projectDir, 'native-render.json'), report);return report;
  } finally { if (browser) await browser.close();await server.close(); }
}
module.exports = { available, renderMotionCanvas };
