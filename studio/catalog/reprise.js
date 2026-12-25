'use strict';
const fs = require('fs');
const path = require('path');
const { ROOT, sha256File } = require('../core/fsx');
const { StudioError } = require('../core/errors');
const rate = 48000;
const clips = {
  'ya-casi': {
    file: path.join(ROOT,'editorial/series/reflejo/ya-casi.pcm'),
    sha256:'9a6bb79444c3c4817a610af9850b13fde35da1c1ba86228bea6afe52fe36048f',
    text:'"ya casi".', spans:[[.04,.2],[.28,.52]]
  }
};
const quoteKey = text => String(text).normalize('NFC').toLowerCase().trim().replace(/^["«“¿¡]+|["»”.,!?…:;]+$/gu,'');
function clipFor(cue,text) {
  const clip=clips[cue.clip];
  if (!Object.hasOwn(clips,cue.clip) || quoteKey(text.split(/\s+/).slice(cue.word,cue.word+clip.spans.length).join(' '))!==quoteKey(clip.text) ||
      !fs.existsSync(clip.file) || sha256File(clip.file)!==clip.sha256)
    throw new StudioError('REPRISE_INVALID','The archived clip or its target text does not match.');
  return clip;
}
// Stereo s16 at 48 kHz. Replace the quoted words once before adding pauses.
// Keep the original samples at unity and add a short low-pass echo.
function replaceQuote(cue,text,take,pcm) {
  const clip=clipFor(cue,text), i=cue.word, j=i+clip.spans.length;
  const words=take.words.map(w=>({...w}));
  const start=words[i].offset, end=words[j-1].offset+words[j-1].duration;
  const a=Math.round(start*rate), b=Math.round(end*rate);
  if (!(a>=0 && b>a && b*4<=pcm.length)) throw new Error('Invalid quote bounds');
  const raw=fs.readFileSync(clip.file), delay=Math.round(.135*rate)*4;
  const echo=Buffer.alloc(raw.length+delay);
  raw.copy(echo);
  for (let ch=0;ch<4;ch+=2) {
    let low=0;
    for (let k=ch;k<raw.length;k+=4) {
      low+=.15*(raw.readInt16LE(k)-low);
      const n=echo.readInt16LE(k+delay)+.26*low;
      echo.writeInt16LE(Math.max(-32768,Math.min(32767,Math.round(n))),k+delay);
    }
  }
  const shift=(echo.length/4-(b-a))/rate;
  clip.spans.forEach(([offset,duration],n)=>Object.assign(words[i+n],{offset:start+offset,duration}));
  for(let n=j;n<words.length;n++) words[n].offset+=shift;
  return {pcm:Buffer.concat([pcm.subarray(0,a*4),echo,pcm.subarray(b*4)]),
    take:{...take,words,duration:take.duration+shift}};
}
module.exports={clipFor,replaceQuote,quoteKey,clipTexts:Object.fromEntries(Object.entries(clips).map(([id,c])=>[id,c.text]))};
