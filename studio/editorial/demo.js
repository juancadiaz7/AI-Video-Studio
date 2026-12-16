'use strict';
const fs = require('fs'), path = require('path');
const { ROOT, readJson, writeJson, rel, sha256File } = require('../core/fsx');
const { StudioError } = require('../core/errors');
const { renderAnimation, createAnimator } = require('../animation/render');
const { ffmpeg, probe } = require('../core/ffmpeg');
const { reviewVideo } = require('../integrations/givemotion/review');
const { captionPages, captionLayout } = require('../integrations/givemotion/captions');
const { checkComposition } = require('../integrations/givemotion/composition');

function svg(content, width, height) { return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${content}</svg>`; }
async function createLocalDemo({ log = console.log, configFile = path.join(ROOT, 'projects/editorial-demo-local/demo.json'), output } = {}) {
  const config = readJson(configFile);
  if (config.apiBudgetEur !== 0) throw new StudioError('DEMO_BUDGET', 'This demonstration is strictly local with an API budget of zero.');
  const recording = readJson(path.join(ROOT, config.audioRecord)).result.scenes.find(s => s.id === config.audioScene);
  if (!recording || !fs.existsSync(recording.audio)) throw new StudioError('DEMO_RESOURCE_MISSING', 'The existing demonstration recording is missing. No audio will be synthesized.');
  const originalAudioHash = sha256File(recording.audio), { width: W, height: H, fps } = config.format;
  const duration = Math.ceil(recording.duration * fps) / fps;
  if (duration < 10 || duration > 15) throw new StudioError('DEMO_DURATION', 'The existing take must last 10-15 seconds.');
  const out = output ?? path.join(ROOT, 'output', `${config.id}-${Date.now()}`);
  if (fs.existsSync(out)) throw new StudioError('DEMO_OUTPUT_EXISTS', 'Choose a new output directory; existing media is preserved.');
  fs.mkdirSync(path.join(out, 'assets'), { recursive: true });
  const saveSvg = (name, body, w, h) => { const f = path.join(out, 'assets', `${name}.svg`);fs.writeFileSync(f, svg(body, w, h));return rel(f); };
  const ink = '#17263D', assets = {};
  assets.earth = saveSvg('earth', `<circle cx="320" cy="320" r="309" fill="#78D4E1" stroke="${ink}" stroke-width="8"/><path d="M50 239 Q85 128 161 124 L185 169 239 174 255 227 220 270 260 316 230 366 165 368 120 334 63 332Z M374 43 L445 70 470 129 540 169 594 236 559 279 483 266 459 330 420 340 402 281 356 247 365 184 337 126Z M352 395 L426 380 475 422 488 481 442 558 383 588 335 535 339 464Z" fill="#8CD6AC" stroke="${ink}" stroke-width="6"/>`, 640, 640);
  const title = (name, text, small, color = ink) => saveSvg(name, `<text x="240" y="53" fill="${color}" text-anchor="middle" font-family="Arial" font-weight="900" font-size="${text.length > 16 ? 31 : 44}">${text}</text><text x="240" y="94" fill="#52617B" text-anchor="middle" font-family="Arial" font-weight="700" font-size="21">${small}</text>`, 480, 120);
  assets.first = title('question', '¿SALDRÍAS VOLANDO?', '5 segundos sin gravedad');
  assets.second = title('contrast', 'NO TAN RÁPIDO.', 'El movimiento ya estaba ahí.');
  assets.last = title('payoff', 'SOLO 40 cm', 'La curva del suelo bajo tus pies.', '#187B80');
  assets.speed = saveSvg('speed', `<rect x="3" y="3" width="344" height="64" rx="20" fill="#E7F5F2" stroke="${ink}" stroke-width="3"/><text x="175" y="46" fill="${ink}" text-anchor="middle" font-family="Arial" font-weight="800" font-size="32">1.670 km/h</text>`, 350, 70);
  assets.arrow = saveSvg('distance', `<path d="M28 10V130 M15 25L28 10 41 25 M15 115L28 130 41 115" fill="none" stroke="#187B80" stroke-width="7" stroke-linecap="round"/><text x="60" y="82" fill="#187B80" font-family="Arial" font-weight="900" font-size="35">40 cm</text>`, 200, 145);
  const words = recording.words.map(w => ({ text: w.text, start: w.offset, end: w.offset + w.duration }));
  const spec = { version: 1, id: config.id, size: { width: W, height: H }, fps, duration, audio: rel(recording.audio), assets, cuts: config.cuts, camera: { x: W / 2, y: H / 2, zoom: 1 }, layers: [
    { id: 'paper', type: 'fill', color: '#F6F7FB', z: 0 },
    { id: 'earth', type: 'image', src: 'earth', x: W / 2, y: 920, height: 640, rotation: [[0, -8], [duration, 18]], z: 1 },
    { id: 'question', type: 'image', src: 'first', x: W / 2, y: 187, height: 112, from: 0, to: config.cuts[0], z: 3 },
    { id: 'contrast', type: 'image', src: 'second', x: W / 2, y: 187, height: 112, from: config.cuts[0], to: config.cuts[1], z: 3 },
    { id: 'payoff', type: 'image', src: 'last', x: W / 2, y: 187, height: 112, from: config.cuts[1], to: duration, z: 3 },
    { id: 'speed', type: 'image', src: 'speed', x: W / 2, y: 302, height: 58, from: 1.46, to: config.cuts[0], z: 3 },
    { id: 'distance', type: 'image', src: 'arrow', x: 398, y: 568, height: 135, from: 10.97, to: duration, z: 4 },
    { id: 'actor', type: 'character', x: 255, y: [[0, 605], [6.3, 605], [8, 591], [10.97, 595], [duration, 590]], scale: 1.08, cues: config.acting, words, z: 4 },
    { id: 'captions', type: 'captions', words, maxWords: 3, z: 10, captionStyle: { size: 36, y: 730, accent: '#66D9CC' } },
  ] };
  const composition = checkComposition([{ id: 'hook', role: 'text', x: 48, y: 140, width: 444, height: 110 }, { id: 'actor', role: 'subject', x: 165, y: 350, width: 185, height: 270 }, { id: 'captions', role: 'captions', x: 46, y: 702, width: 448, height: 54 }], W, H);
  if (!composition.passed) throw new StudioError('DEMO_COMPOSITION', JSON.stringify(composition.problems));
  writeJson(path.join(out, 'scene.json'), spec);
  const an = await createAnimator(spec), pages = captionPages(words, { maxWords: 3 });
  for (const page of pages) captionLayout(an.ctx, page.words, { width: W, height: H, size: 36, y: 730 });
  for (const t of [0.4, 4, 7, 11.8]) { an.frame(t);fs.writeFileSync(path.join(out, `frame-${t}.png`), an.canvas.toBuffer('image/png')); }
  const silent = path.join(out, 'animation.mp4'), video = path.join(out, 'demo.mp4');
  log('Rendering local cartoon: articulated poses, expressions and measured captions; API budget €0.');
  await renderAnimation(spec, { output: silent, preset: 'fast', crf: 18, log });
  await ffmpeg(['-i', silent, '-i', recording.audio, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-af', 'apad', '-t', String(duration), '-movflags', '+faststart', video]);
  const review = await reviewVideo(video, { output: path.join(out, 'review'), cuts: config.cuts });
  if (sha256File(recording.audio) !== originalAudioHash) throw new StudioError('DEMO_SOURCE_CHANGED', 'The original recording changed.');
  const result = { id: config.id, video: rel(video), duration, frames: Math.round(duration * fps), sourceAudio: rel(recording.audio), sourceAudioSha256: originalAudioHash, sourceAudioReusedWithoutSynthesis: true, sourceTranscript: words.map(w => w.text).join(' '), words, composition, review: rel(path.join(out, 'review/verification.json')), overview: rel(review.artifacts.overview), apiCalls: 0, costEur: 0, imageApiGenerations: 0, programmaticSvgAssets: Object.keys(assets).length, newTtsRequests: 0, backend: 'layers', humanApproval: 'pending' };
  fs.writeFileSync(path.join(out, 'index.html'), '<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Demo editorial local</title><style>body{margin:0;padding:24px;background:#F6F7FB;color:#17263D;font:18px Arial}main{max-width:1000px;margin:auto}video{height:80vh;max-width:100%;border-radius:16px;background:#17263D}img{width:100%;max-width:900px}a{color:#187B80}</style><main><h1>Cartoon 2D · demostración local</h1><p>14,27 segundos · una toma de voz existente · presupuesto de APIs: 0 €.</p><video controls preload="metadata" src="demo.mp4"></video><p><a href="review/overview.png">Revisar fotogramas</a> · <a href="review/verification.json">Verificación técnica</a> · <a href="demo.json">Recursos y trazabilidad</a></p><p>Observa gestos, expresiones, palabras resaltadas y continuidad de voz al cambiar los rótulos. La valoración creativa corresponde al usuario.</p></main></html>');
  writeJson(path.join(out, 'demo.json'), result);log(`Demo: ${result.video} (${duration.toFixed(2)} s).`);return result;
}
module.exports = { createLocalDemo };
