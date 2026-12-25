'use strict';
const path = require('node:path');
const { ROOT, readJson, sha256File, rel } = require('../core/fsx');
const dir = path.join(ROOT, 'tools/plotrush-3d');
const file = project => path.join(project.meta.dir, project.production.storyboard);

function align(story, timeline) {
  if (timeline.scenes.length !== story.shots.length) throw Error('Each 3D shot needs a narration scene');
  const shots = story.shots.map((shot, i) => {
    const start = i ? timeline.scenes[i].start : 0;
    const end = timeline.scenes[i+1]?.start ?? timeline.duration;
    if (shot.id !== timeline.scenes[i].id || !(end > start)) throw Error('Invalid 3D timing for '+shot.id);
    return { ...shot, seconds: end-start };
  });
  return { ...story, shots };
}
module.exports = {
  id: 'three.render', version: 1, title: 'Render Three.js animation', description: 'Render a local procedural 3D storyboard with Chrome WebGL2.',
  permissions: ['fs:read-work','fs:write-work','cpu:heavy'], cost: 'local',
  deps: ['narration.sync','captions.build'], enabled: project => project.production?.engine === 'three',
  key: ({project}) => ({story:sha256File(file(project)), format:project.format, encode:project.export,
    renderer:['stage.mjs','render.js','package-lock.json'].map(f=>sha256File(path.join(dir,f)))}),
  outputs: ({work}) => [work('video.mp4'),work('three-timeline.json')],
  async run({project,work,has,log}) {
    const spec = align(readJson(file(project)),readJson(work('timeline.json')));
    require('../core/fsx').writeJson(work('three-timeline.json'),spec);
    const filters = has('captions.build') ? ['ass='+rel(work('captions.ass'))] : [];
    return require(path.join(dir,'render')).render(spec,{...project.format,output:work('video.mp4'),log,
      crf:project.export.crf,preset:project.export.preset,filters});
  },
  align,
};
