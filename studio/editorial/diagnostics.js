'use strict';
const fs = require('fs'), path = require('path');
const { ROOT, writeJson, rel, readJson } = require('../core/fsx');
const { loadProject } = require('../project/load');
const { resolveProduction } = require('../steps/animation-render');
const { buildScene } = require('../animation/director');
const { createAnimator } = require('../animation/render');
const { ffmpeg } = require('../core/ffmpeg');
const { sheet } = require('../integrations/givemotion/review');
async function diagnoseProduction(id, { output } = {}) {
  const project = loadProject(id), timeline = readJson(path.join(project.meta.workDir, 'timeline.json'));
  const prod = resolveProduction(project), spec = buildScene(prod, timeline, { id, ...project.format }), animator = await createAnimator(spec);
  const target = output ?? path.join(ROOT, 'output', `${id}-diagnostics-${Date.now()}`);fs.mkdirSync(target, { recursive: true });
  const originalVideo = path.join(project.export.dir, project.export.filename), indices = [...new Set([Math.min(5, timeline.scenes.length - 1), Math.floor(timeline.scenes.length / 2), Math.max(0, timeline.scenes.length - 2)])];
  const pictures = [], labels = [], samples = [];
  for (const i of indices) {
    const sc = timeline.scenes[i], shot = prod.shots[i], time = (sc.start + sc.end) / 2, original = path.join(ROOT, prod.backgrounds[shot.background]);
    const old = path.join(target, `original-mp4-scene-${i + 1}.png`), fixed = path.join(target, `fixed-scene-${i + 1}.png`);
    await ffmpeg(['-ss', String(time), '-i', originalVideo, '-frames:v', '1', old]);
    animator.frame(time);fs.writeFileSync(fixed, animator.canvas.toBuffer('image/png'));
    pictures.push(original, old, fixed);labels.push(`PNG · escena ${i + 1}`, `MP4 anterior · ${time.toFixed(1)}s`, 'Render corregido');
    samples.push({ scene: sc.id, time, effect: shot.effect, currentActiveLights: spec.layers.filter(l => l.type === 'light' && time >= l.from && time < l.to).length });
  }
  animator.close();
  const comparison = await sheet(pictures, path.join(target, 'png-original-render-fixed.png'), labels, { cellWidth: 360, cellHeight: 640 });
  const sourceResults = readJson(path.join(ROOT, '.studio', 'cache', 'steps', id, 'tts.synthesize.json')).result;
  const gaps = timeline.scenes.slice(1).map((scene, i) => { const before = timeline.words.filter(w => w.scene === i).at(-1), after = timeline.words.find(w => w.scene === i + 1);return { at: scene.start, seconds: before && after ? after.start - before.end : null }; });
  const deliveries = project.scenes.map(s => s.narration?.delivery).filter(Boolean);
  const result = { id, comparison: rel(comparison), samples, narration: { sourceClips: sourceResults.scenes.length, mode: sourceResults.mode ?? 'scenes', explicitPaddingSeconds: project.scenes.length * (project.narration.tts.leadIn + project.narration.tts.tail), taggedPauseScenes: deliveries.filter(d => d.pause !== 'none').length, sceneBoundaryGaps: gaps, explanation: 'Relleno por escena + silencios y prosodia de peticiones independientes + pausas/entonación en delivery. La nueva modalidad continuous usa una sola petición y solo relleno global.' }, costEur: 0, originalsChanged: false };
  writeJson(path.join(target, 'diagnostics.json'), result);return result;
}
module.exports = { diagnoseProduction };
