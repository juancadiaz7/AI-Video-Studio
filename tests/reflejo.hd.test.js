'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const story=require('../editorial/series/reflejo/parte-1-hd.json');
const {compileStory,validateStory}=require('../studio/catalog/compiler');
const {continuousTimeline}=require('../studio/core/continuous-narration');
const {insertSilence}=require('../studio/steps/narration-sync');
const opts={story,tts:'elevenlabs',voice:'851ejYcv2BoNPjrkw93G',voiceModel:'eleven_v4',budget:.25,offline:true};
const plain=story.narration.split(' ');
const project={
  format:story.format,timing:{endPadding:0,dramaticPauses:story.performance.pauses},
  narration:{tts:{engine:opts.tts,mode:'continuous',voiceId:opts.voice,modelId:opts.voiceModel,leadIn:.08,tail:story.performance.tail,rate:1}},
  scenes:story.scenes.map(s=>({id:s.id,narration:{text:plain.slice(s.fromWord,s.toWord).join(' ')}}))
};
test('HD: exact approved source, one take, no generation during dry run',async()=>{
  const text=fs.readFileSync(path.resolve(__dirname,'../editorial/series/reflejo/original.md'),'utf8').split('## Parte 2')[0];
  const approved=[...text.matchAll(/Narración:\*\* «(.+?)»/g)].map(m=>m[1]).join(' ');
  const requests=require('../studio/steps/tts-synthesize').key({project}).requests;
  assert.equal(requests.length,1);
  assert.equal(requests[0].text,approved);
  assert.equal(requests[0].voice,opts.voice);
  assert.equal(requests[0].model,opts.voiceModel);
  const result=await require('../studio/catalog/produce').produceCatalog({...opts,dryRun:true});
  assert.equal(result.images,0);
  assert.ok(result.estimateEur!=null && result.estimateEur<=opts.budget);
});
test('HD: cuts follow measured words and leave time for all replays',()=>{
  for(const step of [.18,.21,.23,.27,.32,.4,.52]){
    const voice={duration:step*plain.length,words:plain.map((text,i)=>({text,offset:i*step,duration:step-.035}))};
    const t=continuousTimeline(project,voice),spec=compileStory(story,t);
    assert.deepEqual(spec.size,{width:1080,height:1920});
    assert.equal(spec.fps,30);
    assert.equal(t.addedScenePadding,0);
    assert.equal(spec.resolvedShots.length,13);
    assert.ok(spec.resolvedShots.every(s=>s.move==='hold'));
    assert.ok(!spec.layers.some(l=>['light','vignette','particles'].includes(l.type)));
    assert.ok(spec.layers.some(l=>l.gaze?.length));
    assert.ok(spec.layers.at(-1).captionStyle.size>1080*.067);
    for(const {beforeWord:i,seconds} of project.timing.dramaticPauses)
      assert.ok(t.words[i].start-t.words[i-1].end>=seconds-.00003);
    for(const name of ['gancho','prueba','pasillo','saludo']){
      const a=spec.resolvedActions.filter(a=>a.scene===name && ['raise','talk'].includes(a.action));
      assert.ok(Math.abs(a[1].at-a[0].at-2)<1e-8);
    }
    require('../studio/animation/render').compileScene(spec);
  }
});
test('Only missing silence is inserted, retaining the stereo samples and natural gaps',()=>{
  const src=Buffer.from([1,2,3,4,5,6,7,8]);
  assert.deepEqual([...insertSilence(src,[{sourceSample:1,samples:1}])],[1,2,3,4,0,0,0,0,5,6,7,8]);
  const t=continuousTimeline(project,{duration:125,words:plain.map((text,i)=>({text,offset:i*1.25,duration:.1}))});
  assert.equal(t.recording.gaps,undefined);
  const bad=structuredClone(story);
  bad.performance.pauses[0].beforeWord=1;
  assert.throws(()=>validateStory(bad),e=>e.code==='CATALOG_PAUSE');
});
test('Cache-only ElevenLabs fails closed on a miss',async()=>{
  await assert.rejects(require('../studio/providers/elevenlabs').elevenlabs.synthesize({text:'offline hd check',voice:'test',model:'test'},{cacheOnly:true}),e=>e.code==='ELEVENLABS_CACHE_MISS' && e.billed===false);
});
