'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {hashValue}=require('../studio/core/fsx');
const {validateStory,tokens}=require('../studio/catalog/compiler');
const {preflight}=require('../studio/catalog/preflight');
const {resolveWord}=require('../studio/catalog/references');
const raw=require('./fixtures/reflejo-v3-repair.json');
const pauses=[{beforeWord:58,seconds:.5}];
const options={pauses,document:{narration:raw.narration}};
// The archived repair is syntactically recoverable but visually incomplete.
function onlyMissingReflections(report) {
  assert.equal(report.valid,false);
  assert.deepEqual(report.errors.map(e=>[e.code,e.path]),
    raw.scenes.map(c=>['CATALOG_REFLECTION',c.id+'.mirror']));
}

test('planning can bind a pending background without creating it or bypassing the final file check',()=>{
  const {registerGeneratedResources}=require('../studio/catalog/generated-assets');
  const {catalog}=registerGeneratedResources([{
    kind:'environments',id:'pending-bathroom-test',description:'Test inventory',shape:'room',palette:['#112233','#445566'],
    height:100,set:true,assetFormat:'png',imagePrompt:'A vertical empty bathroom for testing.',transparent:false,
    anchor:{x:.5,y:1},elements:[],
  }],{planning:true});
  const s=structuredClone(raw);
  s.scenes[0].environment='pending-bathroom-test';
  const result=preflight(s,{catalog,...options});
  onlyMissingReflections(result.report);
  assert.equal(result.report.simulations[0].files,'pending inventory');
  const asset=catalog.assets['environments:pending-bathroom-test'];
  assert.equal(require('node:fs').existsSync(asset.file),false);
  delete asset.pending;
  assert.ok(preflight(s,{catalog,...options}).report.errors.some(e=>e.code==='ANIM_BAD_ASSET'));
});

test('v3 traced repair reproduces both invalid score references before normalization',()=>{
  assert.equal(hashValue(raw),'f689b604708271eb002dd27b9ccbe77e6d48023d5f452b883dede73bd7e01ebd');
  const input=structuredClone(raw);
  input.performance.pauses=pauses;
  assert.throws(()=>validateStory(input),e=>e.code==='CATALOG_SCORE' && e.message.includes('ticks[5].word=95'));
  const issues=[];
  validateStory(input,{issues});
  assert.ok(issues.some(e=>e.message.includes('hits[4].word=95 (door)')));
});

test('v3 preserves narration, all gestures, real clip, labels, score and 95 captions at three rates',()=>{
  const {story,report}=preflight(raw,options);
  onlyMissingReflections(report);
  assert.equal(story.narration,raw.narration);
  assert.deepEqual(story.performance.pauses,pauses);
  assert.deepEqual(story.performance.reprise,[{clip:'ya-casi',word:82}]);
  assert.equal(tokens(story.narration)[94],'lugar.');
  for(const k of ['ticks','hits']) assert.deepEqual(story.score[k],raw.score[k].map(c=>({...c,word:c.word-1})));
  for(const [i,s] of raw.scenes.entries()) {
    const out=story.scenes[i];
    for(const a of s.actions) assert.ok(out.actions.some(b=>a.id===b.id && a.action===b.action && a.target===b.target && b.when.word===a.when.word-1));
    for(const l of s.labels) assert.ok([...out.labels,...out.staging.titles].some(t=>t.text===l.text));
  }
  assert.equal(report.simulations.length,3);
  assert.ok(report.simulations.every(r=>r.captionEvents===95 && r.shots===10 && r.actions===18 && r.files==='verified'));
  assert.ok(report.warnings.some(w=>w.code==='CATALOG_EMPTY_FRAME'));
  assert.deepEqual(preflight(story,options).story,story);
  assert.equal(hashValue(raw),report.inputHash);
});

test('only unresolved optional sound cues can disappear, with exact audit evidence',()=>{
  const s=structuredClone(raw);
  s.score.ticks[0].word='ya casi';
  s.score.hits[1].word=1000;
  s.score.hits[4].word='mi lugar';
  const {story,report}=preflight(s,options);
  onlyMissingReflections(report);
  assert.deepEqual(report.warnings.filter(w=>w.omitted).map(w=>w.omitted),[s.score.ticks[0],s.score.hits[1]]);
  assert.equal(story.score.hits.at(-1).word,93);
  assert.equal(story.score.ticks.length,5);
  assert.equal(story.score.hits.length,4);
  s.scenes[0].actions[0].when.word='ya casi';
  assert.equal(preflight(s,options).story.scenes[0].actions[0].when.word,13);
  s.scenes[0].actions[0].when.word='missing';
  const failed=preflight(s,options);
  assert.equal(failed.report.valid,false);
  assert.ok(failed.report.errors.some(e=>e.path==='scenes.s1.a1.when.word'));
  assert.equal(failed.story.scenes[0].actions.length,s.scenes[0].actions.length);
  assert.equal(resolveWord('1.5',['15']),null);
  assert.equal(resolveWord('él',['él','él']),null);
});

test('mixed ranges, ambiguous holders, unsafe or unknown resources and directions fail closed',()=>{
  const s=structuredClone(raw);
  s.scenes[1].fromWord=15;
  assert.equal(preflight(s,options).report.valid,false);
  const a=structuredClone(raw);
  const scene=a.scenes[0];
  scene.actions[0].action='teleport';
  scene.environment='absent';
  scene.objects[0].resource='absent';
  Object.assign(scene.actors[0],{pose:'absent',expression:'absent',resource:'absent'});
  scene.shots[0].type='absent';
  const {report}=preflight(a,options);
  for(const field of ['actions/0/action','environment','objects/0/resource','actors/0/pose','actors/0/expression','actors/0/resource','shots/0/type'])
    assert.ok(report.errors.some(e=>e.path.endsWith(field)),field);
  const b=structuredClone(raw);
  b.scenes[1].actors.push({...b.scenes[1].actors[0],id:'other'});
  b.scenes[0].shots[0].focus=['absent'];
  b.scenes[0].actions[0].target='absent';
  const failed=preflight(b,options);
  for(const code of ['CATALOG_COMPOSITION','CATALOG_SHOTS','CATALOG_ACTION_TARGET'])
    assert.ok(failed.report.errors.some(e=>e.code===code),code);
});
