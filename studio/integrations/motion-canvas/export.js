'use strict';
/** Optional native vector backend, adapted from the MIT Motion Canvas 2D starter.
 * © 2022 motion-canvas. See ../vendor/motion-canvas/LICENSE.
 * The existing renderer remains the default. Exporting never installs or executes external code.
 */
const fs = require('fs'), path = require('path');
const { ROOT, writeJson } = require('../../core/fsx');
const { compileScene } = require('../../animation/render');
const { evalTrack } = require('../../animation/timeline');
const { actingAt } = require('../schu/acting');
const { captionPages } = require('../givemotion/captions');
const { captionLayout } = require('../givemotion/captions');
const { createCanvas } = require('@napi-rs/canvas');
const { StudioError } = require('../../core/errors');
function exportProject(spec, { output } = {}) {
  const scene = compileScene(spec), allowed = new Set(['fill', 'image', 'character', 'captions', 'label']);
  if (scene.layers.some(l => !allowed.has(l.type))) throw new StudioError('MOTION_CANVAS_UNSUPPORTED', 'This optional backend currently supports flat fills, images/SVG, articulated characters and captions.');
  const defaults = { x: scene.W / 2, y: scene.H / 2, zoom: 1, rotation: 0, shake: 0 };
  if (Object.entries(spec.camera ?? {}).some(([k, v]) => v != null && v !== defaults[k]) || scene.layers.some(l => l.parent || l.shading || l.breathe || l.sway || l.fit === 'cover' || l.blend && l.blend !== 'source-over')) throw new StudioError('MOTION_CANVAS_UNSUPPORTED', 'Complex cameras, image covering, shading and inherited effects require the layers backend.');
  if (!output || fs.existsSync(output)) throw new StudioError('MOTION_CANVAS_OUTPUT', 'Use a new output directory; existing projects are preserved.');
  const assets = path.join(output, 'public/assets');fs.mkdirSync(assets, { recursive: true });
  const exportedAssets = {};
  for (const [i, [name, source]] of Object.entries(scene.assets).entries()) { const target = `${i}${path.extname(source)}`;fs.copyFileSync(source, path.join(assets, target));exportedAssets[name] = `/assets/${target}`; }
  const measure = createCanvas(4, 4).getContext('2d');
  const fps = scene.fps, frames = Array.from({ length: scene.frames }, (_, i) => {
    const time = i / fps;
    return scene.layers.map(l => {
      const state = { id: l.id, visible: time >= l.from && time < l.to, opacity: evalTrack(l.opacity, time, 1), x: evalTrack(l.x, time, 0), y: evalTrack(l.y, time, 0), scale: evalTrack(l.scale, time, 1), rotation: evalTrack(l.rotation, time, 0) };
      if (l.type === 'character') {
        state.acting = actingAt(l.cues, time);for (const cue of l.faceCues ?? []) { if (cue.at > time) break;state.acting.expression = cue.expression; }
        state.bob = Math.sin(time * 2.8) * 1.5;state.stride = (l.walk ?? []).some(r => time >= r.from && time < r.to) ? Math.sin(time * 10) * 18 : 0;
        state.blink = time % 3.8 > 3.64 || state.acting.expression === 'laughing';
        state.mouth = (l.words ?? []).some(w => time >= w.start && time < w.end) ? 3 + 5 * Math.abs(Math.sin(time * 17)) : state.acting.expression === 'surprised' ? 8 : 0;
      }
      if (l.type === 'captions') {
        const pages = l._pages, p = pages.find((p, index) => time >= Math.max(0, p.start - 0.045) && time < Math.min(pages[index + 1] ? pages[index + 1].start - 0.045 : Infinity, p.end + 0.12));
        state.caption = p?.words.map(w => w.text).join(' ') ?? '';
        if (p) { state.captionLayout = captionLayout(measure, p.words, { width: scene.W, height: scene.H, ...(l.captionStyle ?? {}) });state.activeWord = p.words.findIndex((w, index) => time >= w.start - 0.045 && time < (p.words[index + 1] ? p.words[index + 1].start - 0.045 : w.end + 0.12)); }
      }
      return state;
    });
  });
  const src = path.join(output, 'src');fs.mkdirSync(src, { recursive: true });
  let audio;
  if (spec.audio) { const source = path.resolve(ROOT, spec.audio);if (!source.startsWith(ROOT + path.sep) || !fs.existsSync(source)) throw new StudioError('MOTION_CANVAS_AUDIO', 'The existing audio must be a local repository file.');audio = '/assets/narration' + path.extname(source);fs.copyFileSync(source, path.join(assets, path.basename(audio))); }
  const data = { width: scene.W, height: scene.H, duration: scene.duration, fps, layers: scene.layers.map(l => spec.layers.find(raw => raw.id === l.id)), assets: exportedAssets, frames };
  writeJson(path.join(src, 'data.json'), data);
  fs.writeFileSync(path.join(src, 'data.ts'), 'export default JSON.parse(' + JSON.stringify(JSON.stringify(data)) + ') as any;\n');
  fs.writeFileSync(path.join(output, 'headless.html'), '<!doctype html><html><meta charset="utf-8"><title>Local native render</title><body></body></html>');
  fs.writeFileSync(path.join(output, 'headless-entry.ts'), "export {Renderer,Vector2} from '@motion-canvas/core';\nexport {default as project} from './src/project.ts?project';\n");
  fs.copyFileSync(path.join(ROOT, 'tools/motion-canvas-backend/package.json'), path.join(output, 'package.json'));
  fs.copyFileSync(path.join(ROOT, 'tools/motion-canvas-backend/vite.config.ts'), path.join(output, 'vite.config.ts'));
  fs.copyFileSync(path.join(ROOT, 'tools/motion-canvas-backend/src/scene.tsx'), path.join(src, 'scene.tsx'));
  fs.writeFileSync(path.join(src, 'project.ts'), "import {makeProject} from '@motion-canvas/core';\nimport scene from './scene?scene';\nexport default makeProject({scenes:[scene]" + (audio ? ',audio:' + JSON.stringify(audio) : '') + "});\n");
  writeJson(path.join(src, 'project.meta'), { version: 1, shared: { background: '#F6F7FB', range: [0, scene.duration], size: { x: scene.W, y: scene.H }, audioOffset: 0 }, preview: { fps, resolutionScale: 1 }, rendering: { fps, resolutionScale: 1, colorSpace: 'srgb', exporter: { name: '@motion-canvas/core/image-sequence', options: { fileType: 'image/png', quality: 100, groupByScene: false } } } });
  fs.copyFileSync(path.join(ROOT, 'tools/motion-canvas-backend/tsconfig.json'), path.join(output, 'tsconfig.json'));
  fs.writeFileSync(path.join(src, 'motion-canvas.d.ts'), '/// <reference types="@motion-canvas/core/project" />\n');
  fs.copyFileSync(path.join(ROOT, 'studio/integrations/vendor/motion-canvas/LICENSE'), path.join(output, 'MOTION-CANVAS-LICENSE'));
  writeJson(path.join(output, 'backend.json'), { backend: 'motion-canvas', status: 'prepared-not-installed-or-rendered', scope: 'native-vector-preview', sourceId: spec.id, dimensions: { width: scene.W, height: scene.H }, apiCostEur: 0 });
  return { output, backend: 'motion-canvas', exported: true, rendered: false, dependenciesInstalled: false };
}
module.exports = { exportProject };
