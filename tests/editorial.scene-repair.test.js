'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {preflight}=require('../studio/catalog/preflight');
const {groupSceneIssues,repairPrompt,applyScene}=require('../studio/editorial/scene-repair');
const {loadCatalog}=require('../studio/catalog');
const root=path.resolve(__dirname,'..');
const directed=()=>JSON.parse(fs.readFileSync(path.join(root,'projects/reflejo-parte-2-autonomo-v3/catalog-storyboard.json')));

test('one-scene repair preserves the other scenes and approved narration',()=>{
  const original=directed(),damaged=structuredClone(original);
  damaged.scenes[0].objects[0].support='none';
  const report=preflight(damaged,{normalize:false}).report;
  assert.ok(report.errors.length);
  const groups=groupSceneIssues(damaged,report.errors);
  assert.deepEqual([...groups.keys()], [damaged.scenes[0].id]);
  const prompt=JSON.parse(repairPrompt(damaged,damaged.scenes[0],groups.values().next().value,loadCatalog(),{resources:[]},'Cartoon 2D minimalista',1));
  assert.equal(prompt.scene.id,damaged.scenes[0].id);
  assert.equal(prompt.narration,damaged.narration.split(/\s+/).slice(damaged.scenes[0].fromWord,damaged.scenes[0].toWord).join(' '));
  assert.equal(prompt.scene.actions.length,damaged.scenes[0].actions.length);
  assert.equal(Object.hasOwn(prompt,'storyboard'),false);
  const fixed=applyScene(damaged,damaged.scenes[0].id,original.scenes[0],report,{});
  assert.equal(fixed.report.valid,true);
  assert.equal(fixed.story.narration,original.narration);
  assert.deepEqual(fixed.story.scenes.slice(1),original.scenes.slice(1));
  assert.throws(()=>applyScene(damaged,damaged.scenes[0].id,damaged.scenes[0],report,{}),e=>e.code==='EDITORIAL_SCENE_UNRESOLVED');
  const wrong=structuredClone(original.scenes[0]);wrong.toWord++;
  assert.throws(()=>applyScene(damaged,damaged.scenes[0].id,wrong,report,{}),e=>e.code==='EDITORIAL_SCENE_BOUNDARY');
});

test('Madrid pending errors group by scene without changing any source artifact',()=>{
  const story=require('../projects/madrid-semaforos-definitivo/catalog-storyboard-offline.json');
  const report=require('../projects/madrid-semaforos-definitivo/preflight-offline.json');
  const grouped=groupSceneIssues(story,report.errors);
  assert.equal([...grouped.values()].reduce((n,items)=>n+items.length,0),16);
  assert.deepEqual([...grouped.keys()],['s1','s2','s4','s5','s6','s7','s8','s10']);
  const catalog=loadCatalog();
  for(const [id,issues] of grouped) {
    const scene=story.scenes.find(s=>s.id===id);
    const prompt=JSON.parse(repairPrompt(story,scene,issues,catalog,{resources:[]},'',1));
    assert.equal(prompt.scene.id,id);
    assert.equal(prompt.errors.length,issues.length);
    assert.equal(prompt.narration,story.narration.split(/\s+/).slice(scene.fromWord,scene.toWord).join(' '));
    assert.equal(Object.hasOwn(prompt,'scenes'),false);
  }
});
