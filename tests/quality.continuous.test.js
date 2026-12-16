'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { continuousChecks, correlate } = require('../studio/steps/quality-verify');

function fixture() {
  const rate = 16000, voice = new Float32Array(rate*5);
  const words = [
    { scene:0, start:.1, end:.19 }, { scene:0, start:1.55, end:2.1 },
    { scene:1, start:3, end:3.12 }, { scene:1, start:3.22, end:3.55 }
  ];
  const timeline = { words, scenes:[{name:'video'},{name:'negro'}],
    phrases:[{start:.1,end:2.1},{start:3,end:3.55}] };
  let seed = 12;
  for (const [j,w] of words.entries()) for (let i=w.start*rate;i<w.end*rate;i++) {
    seed = Math.imul(1664525,seed)+1013904223|0;
    voice[i] = (seed / 2147483648) * (j===3 ? .025 : .4);
  }
  const score = voice.map((_,i)=>.11*Math.sin(2*Math.PI*100*i/rate));
  const mix = voice.map((x,i)=>x+score[i]);
  return { timeline, voice, mix, score };
}

test('Continuous QA covers aligned words, excluding a dramatic gap and a music-only tail',()=>{
  const {timeline,voice,mix,score}=fixture();
  for (const p of timeline.phrases) assert.ok(correlate(voice,mix,p.start+.15).correlation<.5);
  const checks=continuousChecks(timeline,voice,mix,score);
  assert.deepEqual(checks.slice(0,3).map(c=>[c.name,c.start,c.end]),[
    ['video',.1,2.1],['negro',3,3.55],['last phrase',3,3.55]
  ]);
  assert.equal(checks.length,7);
  assert.ok(checks.every(c=>c.correlation>=.5 && c.offsetSeconds===0));
});

test('A missing quiet final word fails even when the louder scene still passes',()=>{
  const {timeline,voice,mix,score}=fixture();
  mix.set(score.subarray(51520,56800),51520);
  const checks=continuousChecks(timeline,voice,mix,score);
  assert.ok(checks[1].correlation>=.5);
  assert.ok(checks.find(c=>c.name==='word 4').correlation<.5);
});

test('Continuous QA removes the score at the local master gain',()=>{
  const {timeline,voice,score}=fixture(), gain=2.4;
  const mastered=voice.map((sample,i)=>gain*(sample+score[i]));
  const checks=continuousChecks(timeline,voice,mastered,score);
  assert.ok(checks.every(c=>c.correlation>=.5));

  const missing=mastered.slice();
  const last=timeline.words[3];
  for(let i=Math.round(last.start*16000);i<Math.round(last.end*16000);i++) missing[i]=gain*score[i];
  const rejected=continuousChecks(timeline,voice,missing,score);
  assert.ok(rejected.find(c=>c.name==='word 4').correlation<.5);
});

test('Continuous QA rejects absent, masked, truncated and out-of-sync narration',()=>{
  const {timeline,voice,mix,score}=fixture();
  const late=score.map((v,i)=>v+(voice[i-640]??0));
  const masked=voice.map((v,i)=>v+score[i]*10);
  for(const signal of [score,late,masked,mix.subarray(0,51000)]) {
    assert.ok(continuousChecks(timeline,voice,signal,score).slice(0,3).some(c=>c.correlation<.5));
  }
  assert.throws(()=>continuousChecks({...timeline,words:[]},voice,mix),{code:'QUALITY_ALIGNMENT'});
  assert.ok(continuousChecks(timeline,voice,mix).every(c=>c.correlation>=.5));
});
