'use strict';
const fs = require('fs');
const path = require('path');
const { compileStory, tokens } = require('./compiler');
const { renderScore } = require('./score');
const { renderAnimation } = require('../animation/render');
const { ffmpeg, probe } = require('../core/ffmpeg');

function provisional(story, { starts, duration }) {
  const text = tokens(story.narration);
  if (starts.length !== text.length) throw Error('A preview needs one start per word.');
  return { duration, words: text.map((word,i) => ({
    text:word, start:starts[i], end:(starts[i+1] ?? duration)-.05
  })) };
}

// Deliberately separate from production. No provider, voice cache or production ledger.
async function preview(story, timing, dir) {
  if (!timing.provisional || timing.duration > 12) throw Error('Only provisional previews up to 12 seconds.');
  const timeline = provisional(story,timing);
  const spec = compileStory(story,timeline);
  const file = name => path.join(dir,name);
  fs.mkdirSync(dir);
  const output = file('preview.mp4');
  const video = await renderAnimation(spec,{output:story.score ? file('layers.mp4') : output,crf:15});
  if (story.score) {
    fs.writeFileSync(file('score.wav'),renderScore(story.score,timeline));
    await ffmpeg(['-i',video.output,'-i',file('score.wav'),'-c:v','copy','-c:a','aac','-b:a','192k','-movflags','+faststart',output]);
  }
  const stream=probe(output).streams.find(s=>s.codec_type==='video');
  if (+stream.nb_frames !== video.frames) throw Error('Frame count mismatch.');
  fs.writeFileSync(file('preview.json'),JSON.stringify({
    provisional:true, voice:false, apiCalls:0, costEur:0, frames:video.frames, fps:spec.fps, duration:spec.duration,
    catalog:spec.catalog, actions:spec.resolvedActions, shots:spec.resolvedShots, timeline
  },null,2));
  return output;
}
if (require.main === module) {
  const [story,timing,dir] = process.argv.slice(2);
  const read = name => JSON.parse(fs.readFileSync(name,'utf8'));
  preview(read(story),read(timing),path.resolve(dir)).then(console.log).catch(e=>{console.error(e);process.exitCode=1;});
}
module.exports={preview,provisional};
