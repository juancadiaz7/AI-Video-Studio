'use strict';
const fs = require('fs');
const path = require('path');
const { ROOT, readJson, rel, sha256File, hashValue } = require('../core/fsx');
const { StudioError } = require('../core/errors');
const { probe } = require('../core/ffmpeg');
const { buildScene } = require('../animation/director');
const { renderAnimation } = require('../animation/render');

const DEFAULT_STALL_MS = 120000;

/** Hash of the animation engine code, so frames are re-rendered when the engine changes. */
let codeHash;
function animationCodeHash() {
  if (codeHash) return codeHash;
  const roots = ['animation', 'integrations/schu', 'integrations/givemotion'];
  codeHash = hashValue(roots.flatMap(root => { const dir = path.join(ROOT, 'studio', root); return fs.readdirSync(dir).filter(f => f.endsWith('.js')).sort().map(f => [root + '/' + f, sha256File(path.join(dir, f))]); }));
  return codeHash;
}

/** Production with every illustration path resolved to a repository-relative path (the engine loads assets inside the repo only). */
function resolveProduction(project) {
  const p = project.production, fix = f => rel(path.resolve(project.meta.dir, f));
  return {
    ...p,
    shots: p.shots.map(s => (s.clip ? { ...s, clip: fix(s.clip) } : s)),
    backgrounds: Object.fromEntries(Object.entries(p.backgrounds).map(([k, f]) => [k, fix(f)])),
    characters: Object.fromEntries(Object.entries(p.characters).map(([k, c]) => [k, { ...c, expressions: Object.fromEntries(Object.entries(c.expressions).map(([n, f]) => [n, fix(f)])) }])),
  };
}
function imageHashes(prod) {
  const stills = prod.shots.filter(s => !s.clip).map(s => prod.backgrounds[s.background]);
  const files = new Set([...stills, ...prod.shots.filter(s => s.clip).map(s => s.clip), ...Object.values(prod.characters).flatMap(c => Object.values(c.expressions))]);
  return [...files].sort().map(f => [f, fs.existsSync(path.join(ROOT, f)) ? sha256File(path.join(ROOT, f)) : 'missing']);
}

module.exports = {
  id: 'animation.render', version: 2, title: 'Render 2D animation',
  description: 'Directs the shots (camera, transitions, effects) from the narration timeline, draws every frame with the layered animation engine, burns subtitles and encodes a video-only file.',
  permissions: ['fs:read-work', 'fs:write-work', 'cpu:heavy'], cost: 'local',
  deps: ['narration.sync', 'captions.build'],
  enabled: project => project.production?.engine === 'layers',
  key: ({ project }) => { const prod = resolveProduction(project); return { production: prod, images: imageHashes(prod), format: project.format, code: animationCodeHash(), encode: { crf: project.export.crf, preset: project.export.preset }, captions: project.captions.mode !== 'none' }; },
  outputs: ({ work }) => [work('video.mp4')],
  async run({ project, work, has, log }) {
    const timeline = readJson(work('timeline.json')), prod = resolveProduction(project);
    for (const f of imageHashes(prod)) if (f[1] === 'missing') throw new StudioError('PRODUCTION_ASSET', `Illustration not found: ${f[0]}`, { hint: 'Run the produce command again: generated illustrations are cached, so nothing is billed twice.' });
    const { width, height, fps } = project.format;
    const spec = buildScene(prod, timeline, { id: project.id, width, height, fps });
    const filters = has('captions.build') ? [`ass=${rel(work('captions.ass'))}`] : [];
    const res = await renderAnimation(spec, {
      output: work('video.mp4'), log, crf: project.export.crf, preset: project.export.preset, filters,
      stallMs: Number(process.env.STUDIO_RENDER_STALL_SECONDS) * 1000 || DEFAULT_STALL_MS,
    });
    const v = probe(work('video.mp4')).streams.find(s => s.codec_type === 'video');
    if (+v.nb_frames && +v.nb_frames !== res.frames) throw new StudioError('RENDER_FRAMES', `Encoded ${v.nb_frames} frames, expected ${res.frames}`);
    return { frames: res.frames, duration: res.duration, shots: prod.shots.length };
  },
  resolveProduction,
  animationCodeHash,
};
