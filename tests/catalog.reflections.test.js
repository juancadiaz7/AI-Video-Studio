'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {compileStory,bindStory,validateStory}=require('../studio/catalog/compiler');
const {preflight,modelTimeline}=require('../studio/catalog/preflight');
const {actingAt}=require('../studio/integrations/schu/acting');
const story=require('../projects/reflejo-parte-2-autonomo-v3/catalog-storyboard.json');
const original=require('./fixtures/reflejo-v3-repair.json');
const {checkReflections}=require('../studio/catalog/reflections');
const catalog=require('../studio/catalog').loadCatalog();

test('five mirrored performances retain every word, Alex and the coral outfit',()=>{
  const {report}=preflight(story,{normalize:false});
  assert.equal(story.narration,original.narration);
  assert.deepEqual(report.errors,[]);
  assert.deepEqual(report.warnings,[]);
  assert.equal(report.reflections.length,5);
  assert.ok(report.simulations.every(s=>s.shots===10 && s.captionEvents===95));
  const spec=compileStory(story,modelTimeline(story,.52));
  for (const scene of story.scenes) {
    const [a,b]=['alex','echo'].map(id=>spec.layers.find(l=>l.id===scene.id+'-'+id));
    assert.equal(scene.actors[0].resource,'alex');
    assert.equal(scene.actors[0].outfit,'night');
    assert.equal(a.shirt,'#C75C52');
    assert.ok(b.mask);
    assert.notEqual(a.flipX,b.flipX);
    for(const field of ['shirt','pants','skin','trim'])assert.equal(a[field],b[field]);
  }
});

test('mirrors require visible, reversed, active copies and a meaningful start pose',()=>{
  for(const edit of [
    c=>c.staging.inserts=[],
    c=>c.staging.inserts[0].flip=false,
    c=>c.staging.inserts[0].y=.1,
    c=>c.staging.inserts[0].replay=[],
    c=>c.actors[0].pose='raised',
  ]){
    const changed=structuredClone(story);
    edit(changed.scenes[1]);
    assert.ok(checkReflections(changed,catalog).errors.some(e=>e.path==='s2.mirror'));
  }
  const bad=structuredClone(story);
  bad.scenes[3].staging.inserts[0].replay[0].leadWord=74;
  assert.throws(()=>validateStory(bad),e=>e.code==='CATALOG_REPLAY');
});

test('real pose tracks follow decreasing delays, independent smile and a word-locked lead',()=>{
  for(const pace of [.25,.4,.52,.55]){
    const time=modelTimeline(story,pace),spec=compileStory(story,time);
    const bound=bindStory(story,time);
    const layer=(i,target)=>spec.layers.find(l=>l.id==='s'+i+'-'+target);
    const face=(i,target,t)=>layer(i,target).faceCues.filter(c=>c.at<=t).at(-1).expression;
    const pose=(i,target,t)=>actingAt(layer(i,target).cues,t).angles;
    for(const [i,id,seconds] of [[2,'a4',1.5],[2,'a6',1],[3,'measure',1],[3,'react',.5],[3,'reset',.5],[3,'a8',.4],[3,'a9',.3],[3,'a10',.2],[3,'freeze',.2]]){
      const actions=bound.scenes[i-1].actions;
      const a=actions.find(x=>x.id===id),b=actions.find(x=>x.id==='echo:'+id);
      assert.ok(Math.abs((b.at-a.at)-seconds)<1e-8);
      if(a.action==='express'){
        assert.equal(face(i,'echo',b.at+.01),a.params.expression);
        assert.notEqual(face(i,'echo',b.at-.01),a.params.expression);
      }else{
        const x=pose(i,'alex',a.to+.001),y=pose(i,'echo',b.to+.001);
        assert.deepEqual(y,x);
        assert.notDeepEqual(pose(i,'echo',b.at-.01),y);
      }
    }
    const start=time.words[57].end,stop=time.words[58].start;
    assert.ok(stop-start>=.4999);
    for(let t=start;t<stop;t+=1/30){
      assert.equal(face(4,'alex',t),'neutral');
      assert.equal(face(4,'echo',t),'happy');
      assert.deepEqual(pose(4,'alex',t),pose(4,'alex',start));
    }
    const early=time.words[63].start,late=time.words[74].start;
    assert.equal(layer(4,'echo').cues[1].at,early);
    assert.equal(layer(4,'alex').cues[1].at,late);
    assert.ok(pose(4,'echo',early+.8).arm_left>80);
    assert.equal(pose(4,'alex',late-.01).arm_left,0);
    assert.deepEqual(pose(4,'echo',early+.8),pose(4,'alex',late+.8));
    assert.equal(face(5,'echo',time.words[92].start),'happy');
  }
});
