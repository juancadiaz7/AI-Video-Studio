'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { align } = require('../studio/steps/three-render');
const { STEP_MAP } = require('../studio/steps');
const {validateProject} = require('../studio/project/load');
const project = require('../projects/fregoli-3d/project.json');
const story = require('../projects/fregoli-3d/escenas.json');
test('3D is opt-in and does not enable classic or 2D steps', () => {
  assert.deepEqual(validateProject(project), []);
  for (const engine of ['catalog', 'layers', undefined]) {
    assert.equal(STEP_MAP['three.render'].enabled({production:{engine}}), false);
  }
  assert.equal(STEP_MAP['three.render'].enabled(project), true);
  for(const name of ['animation.render','catalog.render','video.render'])assert.ok(!STEP_MAP[name].enabled(project,{}));
});
test('3D shots follow actual voice timings and include lead and tail', () => {
  const timeline={duration:5,scenes:[{id:'a',start:.08},{id:'b',start:2.6}]};
  const source={shots:[{id:'a'},{id:'b'}]};
  assert.deepEqual(align(source,timeline).shots.map(s=>s.seconds),[2.6,2.4]);
  assert.throws(()=>align({shots:[]},timeline));
  assert.throws(()=>align({shots:source.shots.slice().reverse()},timeline));
  assert.equal(source.shots[0].seconds,undefined);
});
test('3D board maps every scene and references existing models', () => {
  assert.deepEqual(story.shots.map(s=>s.id),project.scenes.map(s=>s.id));
  for (const s of story.shots) {
    assert.ok(story.worlds[s.world]);
    for(const a of s.cast)assert.ok(story.models[a.model]);
  }
  const prod={...project.production,storyboard:'../bad.json'};
  assert.ok(validateProject({...project,production:prod}).length);
});
