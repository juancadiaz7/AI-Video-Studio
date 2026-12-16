'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { sha256File } = require('../studio/core/fsx');
const { validateStory, compileStory } = require('../studio/catalog/compiler');
const { produceCatalog } = require('../studio/catalog/produce');
const { provisional } = require('../studio/catalog/preview');
const { createAnimator, compileScene } = require('../studio/animation/render');
const { renderScore } = require('../studio/catalog/score');
const { actingAt } = require('../studio/integrations/schu/acting');
const root = path.join(__dirname,'../editorial/series/reflejo');
const read = name => fs.readFileSync(path.join(root,name),'utf8');
const story = id => JSON.parse(read('reflejo-'+id+'.json'));
const timing = JSON.parse(read('gancho.timing.json'));
const timed = s => compileStory(s,provisional(s,timing));

test('Source archive and both continuous requests preserve every approved word',async()=>{
  assert.equal(sha256File(path.join(root,'original.md')).toLowerCase(),'0db97f6cab286ba845675d8a76b266ac618d342241272451809e55ac357e74ff');
  for(const [i,id] of ['uno','dos'].entries()){
    const s=story(id), text=read('original.md').split('## Parte ')[i+1];
    const blocks=[...text.matchAll(/Narración:\*\* «(.+?)»/g)].map(m=>m[1]);
    assert.equal(blocks.length,6);
    assert.equal(s.narration,blocks.join(' '));
    if(!i) assert.equal(story('gancho').narration,blocks[0]);
    const project={narration:{tts:{engine:'elevenlabs',mode:'continuous',rate:1}},scenes:s.scenes.map(c=>({id:c.id,narration:{text:s.narration.split(' ').slice(c.fromWord,c.toWord).join(' ')}}))};
    const requests=require('../studio/steps/tts-synthesize').key({project}).requests;
    assert.deepEqual(requests.map(r=>r.text),[s.narration]);
    const dry=await produceCatalog({story:s,dryRun:true,budget:0,offline:true});
    assert.equal(dry.images,0);
    const starts=[];let from=0;
    const ends=[...text.matchAll(/-(\d+) s/g)].map(m=>Number(m[1]));
    for (const [j,block] of blocks.entries()){
      const n=block.split(' ').length;
      for(let k=0;k<n;k++) starts.push(from+(ends[j]-from)*k/n);
      from=ends[j];
    }
    const spec=compileStory(s,provisional(s,{starts,duration:from}));
    compileScene(spec);
    if(i===0){
      const phone=spec.layers.filter(l=>['video-real','video-film'].includes(l.id));
      assert.equal(phone.length,2);
      assert.deepEqual(phone[0].cues,phone[1].cues);
      assert.ok(phone.every(l=>l.mask));
    }else{
      const last=spec.resolvedActions.filter(a=>a.scene==='antes'&&a.action==='raise');
      assert.equal(last[0].target,'echo');
      assert.ok(last[1].at>last[0].at);
    }
  }
});

test('Two second replay: motionless mirror, matched articulated poses and reaction cut',async()=>{
  const spec=timed(story('gancho')), an=await createAnimator(spec);
  const a=spec.layers.find(l=>l.id==='espera-alex'),b=spec.layers.find(l=>l.id==='espera-echo');
  assert.equal(b.cues[1].at-a.cues[1].at,2);
  assert.equal(spec.resolvedShots[1].from,5.6);
  assert.equal(spec.resolvedShots[1].type,'portrait');
  const inside = t => {an.frame(t);return Buffer.from(an.ctx.getImageData(314,300,196,300).data)};
  const still=inside(.5);
  for(let n=36;n<=96;n++)assert.ok(still.equals(inside(n/30)));
  assert.ok(!still.equals(inside(4.1)));
  for(let n=36;n<=65;n++){
    const pose=(l,t)=>actingAt(l.cues,t).angles;
    for(const [k,v] of Object.entries(pose(a,n/30)))assert.ok(Math.abs(v-pose(b,(n+60)/30)[k])<1e-8);
  }
});
test('Copies validate masks, channels, bounds, independent acting and signed shifts',()=>{
  for(const [code,edit] of [
    ['CATALOG_STAGE',c=>c.frame='missing'],
    ['CATALOG_STAGE',c=>c.source='echo'],
    ['CATALOG_REPLAY',c=>c.replay[0].action='missing'],
    ['CATALOG_ACTION_WINDOW',c=>c.replay[0].delay=-2],
    ['CATALOG_ACTION_CONFLICT',c=>c.replay.push({...c.replay[0]})]
  ]){
    const s=story('gancho'); edit(s.scenes[0].staging.inserts[0]);
    assert.throws(()=>timed(s),e=>e.code===code);
  }
  const s=story('gancho'), scene=s.scenes[0];
  scene.actions.push({...scene.actions[0],target:'echo',action:'express',params:{expression:'happy'},id:'smile'});
  const spec=timed(s);
  assert.equal(spec.layers.find(l=>l.id==='espera-echo').faceCues.at(-1).expression,'happy');
  assert.equal(spec.layers.find(l=>l.id==='espera-alex').faceCues.length,1);
});
test('Procedural soundtrack has zero samples in the specified dramatic gap',()=>{
  const s=story('gancho'),wav=renderScore(s.score,provisional(s,timing));
  assert.ok(wav.subarray(44+192000*5.1,44+192000*5.59).every(x=>x===0));
  assert.ok(wav.subarray(44,44+192000*4).some(x=>x!==0));
  s.score.ticks[0].word=999;
  assert.throws(()=>validateStory(s),e=>e.code==='CATALOG_SCORE');
});
