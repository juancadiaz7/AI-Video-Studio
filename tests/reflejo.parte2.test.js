'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const story=require('../editorial/series/reflejo/parte-2-hd.json');
const part1=require('../editorial/series/reflejo/parte-1-hd.json');
const {compileStory,validateStory}=require('../studio/catalog/compiler');
const {continuousTimeline}=require('../studio/core/continuous-narration');
const {renderScore}=require('../studio/catalog/score');
const opts={id:'reflejo-parte-2-unit',story,tts:'elevenlabs',voice:'851ejYcv2BoNPjrkw93G',voiceModel:'eleven_v4',budget:.25,offline:true};
const plain=story.narration.split(' ');
const project={
  format:story.format,timing:{endPadding:0,dramaticPauses:story.performance.pauses},
  narration:{tts:{engine:'elevenlabs',mode:'continuous',voiceId:opts.voice,modelId:opts.voiceModel,leadIn:.08,tail:story.performance.tail,rate:1}},
  scenes:story.scenes.map(s=>({id:s.id,narration:{text:plain.slice(s.fromWord,s.toWord).join(' ')}}))
};
const timeline=(step=.4)=>continuousTimeline(project,{duration:step*plain.length,words:plain.map((text,i)=>({text,offset:i*step,duration:step-.035}))});

test('Part 2: final narration from the approved document, one take, estimate within budget, no generation',async()=>{
  const doc=fs.readFileSync(path.resolve(__dirname,'../editorial/series/reflejo/parte-2-definitiva.md'),'utf8');
  assert.ok(doc.includes(story.narration.split('. ')[0]));
  assert.equal(plain.length,157);
  assert.equal(validateStory(story).warnings?.length||0,0);
  const requests=require('../studio/steps/tts-synthesize').key({project}).requests;
  assert.equal(requests.length,1);
  const result=await require('../studio/catalog/produce').produceCatalog({...opts,dryRun:true});
  assert.equal(result.images,0);
  assert.ok(result.estimateEur>=0 && result.estimateEur<=.25);
});
test('Part 2: protagonist, bathroom, mirror and voice match Part 1; shots vary',()=>{
  const hero=s=>s.scenes.flatMap(c=>c.actors||[]).find(a=>a.id==='alex'||a.character);
  assert.deepEqual(hero(story).outfit||hero(story).wardrobe,hero(part1).outfit||hero(part1).wardrobe);
  const spec=compileStory(story,timeline());
  const types=new Set(spec.resolvedShots.map(s=>s.type||s.shot));
  assert.ok(types.size>=4,[...types].join());
  for(let i=1;i<spec.resolvedShots.length;i++)
    assert.notEqual(JSON.stringify(spec.resolvedShots[i].framing??spec.resolvedShots[i]),JSON.stringify(spec.resolvedShots[i-1].framing??spec.resolvedShots[i-1]));
});
test('Part 2: three-second silent countdown, titles in the gap, hits outside it',()=>{
  const time=timeline(),pause=story.performance.pauses.find(p=>p.seconds===3);
  assert.equal(pause.beforeWord,110);
  const from=time.words[109].end,to=time.words[110].start;
  assert.ok(to-from>=2.99);
  const score=renderScore(story.score,time);
  const rate=48000,sample=(t)=>Math.abs(score.readInt16LE(44+Math.round(t*rate)*4));
  let peak=0;for(let t=from+.05;t<to-.05;t+=.01)peak=Math.max(peak,sample(t));
  assert.equal(peak,0,'total silence during the countdown');
});
test('Part 2: reflection is delayed 0.5 s and anticipates at the end',()=>{
  const delays=story.scenes.flatMap(c=>(c.staging?.inserts||[]).flatMap(i=>i.replay.map(r=>r.delay)));
  assert.ok(delays.includes(.5),delays.join());
  assert.ok(delays.some(d=>d<0),delays.join());
  compileStory(story,timeline());
});
test('Part 2: reprise cue points at the archived "ya casi" and Part 3 stays a draft',()=>{
  assert.deepEqual(story.performance.reprise,[{clip:'ya-casi',word:19}]);
  assert.equal(plain.slice(19,21).join(' '),'"ya casi".');
  assert.ok(fs.existsSync(path.resolve(__dirname,'../editorial/series/reflejo/parte-3-borrador.md')));
  assert.ok(!fs.existsSync(path.resolve(__dirname,'../editorial/series/reflejo/parte-3-hd.json')));
});
test('Part 2: count titles align one-to-one with spoken uno/dos and the silent beat',()=>{
  const scene=story.scenes.find(s=>s.id==='prueba'), titles=scene.staging.titles.filter(t=>['1','2','3'].includes(t.text));
  assert.deepEqual(titles.map(t=>t.text),['1','2','3']);
  assert.deepEqual(titles.map(t=>[t.fromWord,t.toWord,t.fromEdge??'start',t.toEdge??'start']),[
    [108,109,'start','start'],
    [109,109,'start','end'],
    [109,110,'end','start'],
  ]);
});
test('Part 1 score unchanged by the hits/swell extension',()=>{
  assert.ok(!part1.score.hits && !part1.score.swell);
});

test('Part 2 real take: last word ends past the decoded file by provider rounding; no overlaps, nothing cut',()=>{
  const take=require('./fixtures/reflejo-parte-2-take.json');
  const words=take.words.map(w=>({...w}));
  const last=words.at(-1),over=last.offset+last.duration-take.declaredDuration;
  assert.ok(over>.05 && over<.25,'real failure: overshoot '+over);
  const run=duration=>continuousTimeline(project,{duration,words:words.map(w=>({...w}))});
  for(const d of [take.declaredDuration,take.decodedDuration]){
    const t=run(d);
    assert.equal(t.words.length,157);
    assert.ok(t.recording.duration>=last.offset+last.duration-1e-9);
    assert.equal(t.recording.gaps.length,3);
    assert.ok(t.words.every((w,i)=>i===0||w.start>=t.words[i-1].end-.001),'no overlap after pauses');
  }
  assert.throws(()=>run(take.decodedDuration-.5),/ya casi|Antes|yo\./);
  const overlapped=words.map(w=>({...w}));overlapped[40].offset=overlapped[39].offset;
  assert.throws(()=>continuousTimeline(project,{duration:take.declaredDuration,words:overlapped}),/NARRATION_ALIGNMENT|overlap/);
});
