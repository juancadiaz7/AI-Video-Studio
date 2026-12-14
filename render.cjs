const fs=require('fs');
const path=require('path');
const {execFileSync}=require('child_process');
const ffmpeg=require('ffmpeg-static');
const ffprobe=require('ffprobe-static').path;
const scenes=require('./script.json');
fs.mkdirSync('output',{recursive:true});fs.mkdirSync('tmp',{recursive:true});
function run(args){try{execFileSync(ffmpeg,['-hide_banner','-loglevel','error','-y',...args],{maxBuffer:16*1024*1024});}catch(e){throw new Error(e.stderr?.toString()||e.message);}}
function probe(file){return JSON.parse(execFileSync(ffprobe,['-v','quiet','-show_format','-show_streams','-of','json',file]));}
function stamp(t){let n=Math.round(t*100);return `${Math.floor(n/360000)}:${String(Math.floor(n/6000)%60).padStart(2,'0')}:${String(Math.floor(n/100)%60).padStart(2,'0')}.${String(n%100).padStart(2,'0')}`;}
let ass=`[Script Info]\nScriptType: v4.00+\nPlayResX: 1920\nPlayResY: 1080\nWrapStyle: 2\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Caption,Segoe UI,54,&H00FFFFFF,&H0000CFFF,&H00101010,&H80000000,-1,0,0,0,100,100,0,0,1,2.5,1,2,100,100,115,1\nStyle: Title,Segoe UI,55,&H00FFFFFF,&H00FFFFFF,&H00101010,&H80000000,-1,0,0,0,100,100,3,0,1,1,0,7,90,90,110,1\nStyle: Label,Segoe UI,24,&H00D5D5D5,&H00FFFFFF,&H00101010,&H80000000,0,0,0,0,100,100,3,0,1,1,0,7,90,90,65,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n`;
function event(start,end,style,text,layer=0){ass+=`Dialogue: ${layer},${stamp(start)},${stamp(end)},${style},,0,0,0,,${text}\n`;}
let srt='',captionIndex=1;
function srtTime(t){return stamp(t).replace(/^(\d):/,'0$1:').replace('.',',')+'0';}
const factors=[];
for(let i=0;i<6;i++){
 const input=`tmp/voice-${i}/audio.mp3`;
 const duration=+probe(input).format.duration;
 const factor=duration/9.1;factors.push(factor);
 run(['-i',input,'-af',`atempo=${factor},adelay=350,apad,atrim=0:10`,'-ar','48000','-ac','2',`tmp/narration-${i}.wav`]);
 const words=JSON.parse(fs.readFileSync(`tmp/voice-${i}/metadata.json`)).Metadata.filter(w=>w.Type==='WordBoundary').map(w=>({text:w.Data.text.Text,start:i*10+.35+w.Data.Offset/1e7/factor,end:i*10+.35+(w.Data.Offset+w.Data.Duration)/1e7/factor}));
 for(let g=0;g<words.length;g+=6){
  const group=words.slice(g,g+6);
  const end=Math.min(i*10+9.7,words[g+6]?.start??group.at(-1).end+.18);
  for(let j=0;j<group.length;j++){
   const line=group.map((w,k)=>`{\\c${k===j?'&H0000CFFF&':'&H00FFFFFF&'}}${w.text}`).join(' ');
   event(group[j].start,j===group.length-1?end:group[j+1].start,'Caption',line,2);
  }
  srt+=`${captionIndex++}\n${srtTime(group[0].start)} --> ${srtTime(end)}\n${group.map(w=>w.text).join(' ')}\n\n`;
 }
 event(i*10+.25,i*10+9.7,'Label',`{\\fad(300,300)}EXPERIMENTO MENTAL   /   ${String(i+1).padStart(2,'0')}`);
 event(i*10+.45,i*10+4,'Title',`{\\fad(400,450)}${scenes[i].title}`);
}
fs.writeFileSync('output/subtitulos.ass',ass);fs.writeFileSync('output/subtitulos.srt',srt);
fs.writeFileSync('tmp/voice-list.txt',scenes.map((_,i)=>`file 'narration-${i}.wav'`).join('\n'));
run(['-f','concat','-safe','0','-i','tmp/voice-list.txt','-c','copy','tmp/narration.wav']);
console.log('Narration and timed subtitles ready',factors.map(n=>n.toFixed(2)).join(', '));

// Original instrumental score: minor strings, brass-like harmonics, bass pulses and cinematic drums.
const sr=48000,seconds=60,N=sr*seconds;
const left=new Float32Array(N),right=new Float32Array(N);
const chords=[[146.832,174.614,220],[116.541,146.832,174.614],[130.813,174.614,220],[130.813,164.814,195.998]];
let seed=173;
function noise(){seed=(Math.imul(seed,1664525)+1013904223)|0;return (seed>>>0)/2147483648-1;}
for(let k=0;k<N;k++){
 const t=k/sr,beat=t/.625,bar=Math.floor(beat/4),phase=beat%1;
 const chord=chords[bar%4],swell=.45+.55*Math.sin(Math.PI*((beat/4)%1));
 const energy=t<10?.45:t<20?.6:t<40?1:t<50?.8:.55;
 let l=0,r=0;
 for(let j=0;j<3;j++){
  const f=chord[j];
  for(let h=1;h<=4;h++){
   const a=.023*energy*swell/h;
   l+=a*Math.sin(2*Math.PI*f*h*t+.008*Math.sin(t*4));
   r+=a*Math.sin(2*Math.PI*f*1.0015*h*t);
  }
 }
 const bass=chord[0]/2;
 const pulse=Math.exp(-phase*6)*(.09*Math.sin(2*Math.PI*bass*t)+.03*Math.sin(2*Math.PI*bass*2*t));
 const drumAge=(beat%2)*.625;
 const drum=.21*energy*Math.exp(-drumAge*13)*Math.sin(2*Math.PI*(43*drumAge+3*(1-Math.exp(-drumAge*20))));
 const hiss=noise()*.045*energy*Math.exp(-phase*22);
 let rise=0;
 for(const hit of [20,30,40,50]){
  const age=t-hit;
  if(age>=-1.6&&age<0) rise+=noise()*.035*(1+age/1.6);
  if(age>=0&&age<2) rise+=noise()*.11*Math.exp(-age*3)+.12*Math.sin(2*Math.PI*38*age)*Math.exp(-age*4);
 }
 const fade=Math.min(1,t/2,(60-t)/3);
 left[k]=(l+pulse+drum+hiss+rise)*fade;right[k]=(r+pulse+drum-hiss*.45+rise)*fade;
}
// Stereo ambience tails.
for(let k=18000;k<N;k++){left[k]+=right[k-18000]*.17;right[k]+=left[k-23000<0?0:k-23000]*.14;}
const wav=Buffer.alloc(44+N*4);
wav.write('RIFF',0);wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(2,22);wav.writeUInt32LE(sr,24);wav.writeUInt32LE(sr*4,28);wav.writeUInt16LE(4,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(N*4,40);
for(let k=0;k<N;k++){wav.writeInt16LE(Math.round(Math.tanh(left[k])*28000),44+k*4);wav.writeInt16LE(Math.round(Math.tanh(right[k])*28000),46+k*4);}
fs.writeFileSync('output/musica-original.wav',wav);console.log('Original score ready');

const image=probe('assets/storyboard.png').streams[0];
const cw=Math.floor(image.width/2/2)*2,ch=Math.floor(image.height/3/2)*2;
for(let i=0;i<6;i++){
 const target=`tmp/scene-${i}.mp4`;
 if(fs.existsSync(target))continue;
 const x=(i%2)*image.width/2,y=Math.floor(i/2)*image.height/3;
 const z=i%2===0?'1.015+0.00055*on':'1.15-0.0005*on';
 const filter=`crop=${cw}:${ch}:${Math.floor(x)}:${Math.floor(y)},scale=2400:-1,zoompan=z='${z}':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=240:s=1920x1080:fps=24,eq=contrast=1.04:saturation=0.93,drawbox=x=0:y=0:w=iw:h=205:color=black@0.22:t=fill,drawbox=x=0:y=875:w=iw:h=205:color=black@0.36:t=fill,fade=t=in:st=0:d=0.28${i===5?',fade=t=out:st=9.4:d=0.6':''}`;
 run(['-i','assets/storyboard.png','-vf',filter,'-frames:v','240','-c:v','libx264','-preset','fast','-crf','19','-pix_fmt','yuv420p','-an',target]);
 console.log(`Scene ${i+1}/6 rendered`);
}
fs.writeFileSync('tmp/scenes.txt',scenes.map((_,i)=>`file 'scene-${i}.mp4'`).join('\n'));
run(['-f','concat','-safe','0','-i','tmp/scenes.txt','-i','tmp/narration.wav','-i','output/musica-original.wav','-filter_complex',"[0:v]ass=output/subtitulos.ass[v];[1:a]loudnorm=I=-16:TP=-2:LRA=8,asplit=2[voice][side];[2:a]volume=0.75[score];[score][side]sidechaincompress=threshold=0.025:ratio=5:attack=20:release=450[duck];[voice][duck]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95[a]",'-map','[v]','-map','[a]','-t','60','-c:v','libx264','-preset','fast','-crf','19','-pix_fmt','yuv420p','-c:a','aac','-b:a','192k','-movflags','+faststart','output/tierra-cinco-segundos.mp4']);
const result=probe('output/tierra-cinco-segundos.mp4');
fs.writeFileSync('output/verificacion.json',JSON.stringify(result,null,2));
run(['-ss','25','-i','output/tierra-cinco-segundos.mp4','-frames:v','1','output/preview.jpg']);
console.log('DONE',result.format.duration,result.streams.map(s=>`${s.codec_name} ${s.width||''}x${s.height||''}`).join(', '));
