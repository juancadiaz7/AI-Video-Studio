/* Illustrated direction, kept separate from the original cinematic render. */
const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const { once } = require('events');
const { createCanvas } = require('@napi-rs/canvas');
const ffmpeg = require('ffmpeg-static');
const ffprobe = require('ffprobe-static').path;
const W = 1920, H = 1080, FPS = 24;
const useSource = process.argv.includes('--source-audio');
const DIR = useSource ? 'output/demo-grafica-narracion' : 'output/demo-grafica';
fs.mkdirSync(DIR, { recursive: true });
const timing = useSource ? JSON.parse(fs.readFileSync(`${DIR}/sincronizacion.json`,'utf8')) : null;
const duration = timing?.videoDuration ?? 60;
const chapters = timing?.scenes ?? Array.from({length:6},(_,i)=>({start:i*10,end:i*10+10}));
const C = { paper:'#EDE7DB', ink:'#20211F', muted:'#6F7069', red:'#D63B32', white:'#FFFEFA', blue:'#B8CFCE', land:'#537F70', line:'#D9D5CA' };
const canvas = createCanvas(W,H), ctx = canvas.getContext('2d');
const clamp = (v,a=0,b=1) => Math.max(a,Math.min(b,v));
const ease = t => { t=clamp(t); return t*t*(3-2*t); };
const number = value => String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g,'.');
function text(s,x,y,size=32,color=C.ink,weight=400,align='left') { ctx.font=`${weight} ${size}px Arial`;ctx.fillStyle=color;ctx.textAlign=align;ctx.textBaseline='alphabetic';ctx.fillText(s,x,y); }
function line(x1,y1,x2,y2,color=C.line,width=2) {ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke();}
function round(x,y,w,h,r=22,fill=C.white) {ctx.beginPath();ctx.roundRect(x,y,w,h,r);ctx.fillStyle=fill;ctx.fill();}
function card(x,y,w,h,r=28) {ctx.save();ctx.shadowColor='#423C2917';ctx.shadowBlur=38;ctx.shadowOffsetY=14;round(x,y,w,h,r);ctx.restore();}
function arrow(x1,y1,x2,y2,color=C.red,width=5,head=15) {
 const a=Math.atan2(y2-y1,x2-x1);line(x1,y1,x2,y2,color,width);
 ctx.beginPath();ctx.moveTo(x2,y2);ctx.lineTo(x2-head*Math.cos(a-.5),y2-head*Math.sin(a-.5));ctx.lineTo(x2-head*Math.cos(a+.5),y2-head*Math.sin(a+.5));ctx.closePath();ctx.fillStyle=color;ctx.fill();
}
function dot(x,y,r,color=C.red){ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();}
function pill(s,x,y,w,color=C.ink){round(x,y,w,42,21,color===C.red?'#FBE8E2':'#F0EEE8');text(s,x+w/2,y+28,21,color,700,'center');}
function orbit(x,y,r,angle=0,color=C.red,span=1.6) {
 ctx.strokeStyle=color;ctx.lineWidth=5;ctx.beginPath();ctx.arc(x,y,r,angle,angle+span);ctx.stroke();
 const a=angle+span;arrow(x+r*Math.cos(a-.045),y+r*Math.sin(a-.045),x+r*Math.cos(a),y+r*Math.sin(a),color,5,17);
}
// Stationary paper grain: no temporal noise or flicker.
const paper=createCanvas(W,H), pctx=paper.getContext('2d');
pctx.fillStyle=C.paper;pctx.fillRect(0,0,W,H);
const pixels=pctx.getImageData(0,0,W,H);let seed=7;
for(let i=0;i<pixels.data.length;i+=4){seed=(Math.imul(seed,1664525)+1013904223)|0;const n=((seed>>>24)/255-.5)*7;for(let j=0;j<3;j++)pixels.data[i+j]+=n;}
pctx.putImageData(pixels,0,0);

// Original vector map, projected onto an illustrated orthographic sphere.
const continents=[
 [[-168,70],[-147,71],[-132,61],[-126,50],[-124,40],[-112,30],[-102,24],[-96,18],[-88,17],[-83,9],[-78,9],[-84,21],[-81,25],[-82,31],[-76,36],[-66,44],[-60,51],[-69,58],[-82,61],[-97,72],[-116,74],[-144,72]],
 [[-81,12],[-70,10],[-61,7],[-50,0],[-35,-7],[-39,-19],[-48,-29],[-55,-35],[-65,-55],[-73,-48],[-74,-35],[-80,-14]],
 [[-52,59],[-43,62],[-25,74],[-29,83],[-48,84],[-63,77]],
 [[-17,36],[-5,36],[11,37],[25,32],[33,31],[34,21],[43,12],[51,11],[43,-2],[40,-13],[33,-26],[20,-35],[12,-28],[10,-15],[3,4],[-8,5],[-16,15]],
 [[-11,36],[-9,43],[-1,46],[-5,51],[8,55],[5,62],[19,71],[31,70],[42,60],[55,55],[61,60],[85,72],[115,73],[147,70],[175,65],[180,54],[157,51],[143,44],[138,35],[127,39],[122,25],[109,20],[106,10],[101,1],[96,7],[91,22],[80,9],[73,21],[62,25],[56,18],[44,12],[39,28],[29,40],[22,40],[16,45],[8,44],[1,40]],
 [[112,-11],[131,-12],[141,-10],[153,-24],[151,-38],[137,-38],[128,-32],[115,-34]],
 [[47,-13],[50,-16],[48,-25],[44,-25]], [[130,31],[141,45],[146,43],[140,34]], [[-10,50],[-3,51],[0,59],[-6,58]],
 [[96,5],[106,-6],[118,-9],[129,-7],[122,0],[109,3]], [[166,-35],[177,-39],[172,-47],[166,-45]]
];
const tex=createCanvas(1024,512), tc=tex.getContext('2d');tc.fillStyle=C.blue;tc.fillRect(0,0,1024,512);
for(const poly of continents){tc.beginPath();poly.forEach(([lon,lat],i)=>{const x=(lon+180)/360*1024,y=(90-lat)/180*512;i?tc.lineTo(x,y):tc.moveTo(x,y);});tc.closePath();tc.fillStyle=C.land;tc.fill();tc.strokeStyle='#E8F0E7';tc.lineWidth=1.4;tc.stroke();}
tc.strokeStyle='#FFFFFF28';tc.lineWidth=.8;
for(let a=30;a<360;a+=30){tc.beginPath();tc.moveTo(a/360*1024,0);tc.lineTo(a/360*1024,512);tc.stroke();}
for(let a=30;a<180;a+=30){tc.beginPath();tc.moveTo(0,a/180*512);tc.lineTo(1024,a/180*512);tc.stroke();}
const map=tc.getImageData(0,0,1024,512).data, S=420, sphereCache=new Map();
const geometry=[];
for(let y=0;y<S;y++)for(let x=0;x<S;x++){const nx=(x-S/2+.5)/(S/2-2),ny=(y-S/2+.5)/(S/2-2),d=nx*nx+ny*ny;if(d<=1){const nz=Math.sqrt(1-d);geometry.push([4*(y*S+x),Math.atan2(nx,nz)/(Math.PI*2),Math.floor((.5+Math.asin(ny)/Math.PI)*512),.87+.13*nz]);}}
function sphere(angle) {
 const key=((Math.round(-angle/Math.PI*1800)%3600)+3600)%3600;
 if(sphereCache.has(key))return sphereCache.get(key);
 const c=createCanvas(S,S),cx=c.getContext('2d'),im=cx.createImageData(S,S);
 for(const [idx,lon,yy,shade] of geometry){const xx=Math.floor(((lon+key/3600+.5)%1+1)%1*1024),src=4*(yy*1024+xx);for(let j=0;j<3;j++)im.data[idx+j]=map[src+j]*shade;im.data[idx+3]=255;}
 cx.putImageData(im,0,0);sphereCache.set(key,c);if(sphereCache.size>48)sphereCache.delete(sphereCache.keys().next().value);return c;
}
function globe(x,y,r,angle,equator=true) {
 ctx.save();ctx.shadowColor='#2446381A';ctx.shadowBlur=28;ctx.shadowOffsetY=14;ctx.drawImage(sphere(angle),x-r,y-r,r*2,r*2);ctx.restore();
 if(equator){ctx.save();ctx.setLineDash([8,7]);ctx.strokeStyle='#FFFEFAAA';ctx.lineWidth=2;ctx.beginPath();ctx.ellipse(x,y,r-5,r*.17,0,0,Math.PI);ctx.stroke();ctx.restore();}
}
function gauge(x,y,value) {
 const r=120,start=Math.PI*.8,span=Math.PI*1.4;
 ctx.lineCap='round';ctx.lineWidth=17;ctx.strokeStyle='#E5E3DC';ctx.beginPath();ctx.arc(x,y,r,start,start+span);ctx.stroke();
 ctx.strokeStyle=C.red;ctx.beginPath();ctx.arc(x,y,r,start,start+span*clamp(value/1800));ctx.stroke();
 for(let i=0;i<=6;i++){const a=start+span*i/6;line(x+(r-24)*Math.cos(a),y+(r-24)*Math.sin(a),x+(r-33)*Math.cos(a),y+(r-33)*Math.sin(a),'#777B74',2);}
 const a=start+span*clamp(value/1800);arrow(x,y,x+83*Math.cos(a),y+83*Math.sin(a),C.ink,4,10);dot(x,y,9,C.ink);
 text(number(value),x,y+69,42,C.ink,700,'center');text('km/h',x,y+100,23,C.muted,400,'center');ctx.lineCap='butt';
}
function stat(number,unit,label,progress=0) {
 card(108,591,624,234);text(number,144,735,116,C.red,700);const width=ctx.measureText(number).width;text(unit,158+width,729,36,C.ink,700);
 text(label,148,787,24,C.muted);if(progress>0){round(148,807,542,4,2,'#E7E1D8');round(148,807,542*clamp(progress),4,2,C.red);}
}
function title(lines,sub) {
 ctx.font='700 76px Arial';const size=Math.min(76,...lines.map(s=>76*624/ctx.measureText(s.replace(/^\*/, '')).width));
 lines.forEach((s,i)=>text(s.replace(/^\*/,''),108,302+i*94,size,s.startsWith('*')?C.red:C.ink,700));
 sub.forEach((s,i)=>text(s,112,478+i*43,31,C.muted));
}
function waves(t,x,y,width=850){
 ctx.save();ctx.beginPath();ctx.rect(x,y-200,width,350);ctx.clip();
 for(let j=3;j>=0;j--){ctx.beginPath();ctx.moveTo(x,y+155);for(let z=0;z<=width;z+=5){const height=22+24*j;ctx.lineTo(x+z,y+j*31+Math.sin(z/78-t*1.6+j*.4)*height);}ctx.lineTo(x+width,y+180);ctx.closePath();ctx.fillStyle=['#638E89','#83A8A1','#A2BFBA','#CBDAD3'][j];ctx.fill();}ctx.restore();
}
function scene(i,t,absolute,elapsed=t) {
 const enter=ease(t/1.1);
 card(802,202,1010,653);
 switch(i){
 case 0:
  title(['La Tierra,','*en pausa.'],['¿Qué pasaría si dejara de girar','durante solo cinco segundos?']);
  stat('05','s','UNA PAUSA. UN CAMBIO ENORME.',t/10);
  pill('ROTACIÓN',842,236,164);globe(1305,529,218,-.55+t*.12);orbit(1305,529,264,-1.7+t*.18);orbit(1305,529,264,1.4+t*.18);
  text('Todo se mueve con ella.',1305,815,30,C.ink,400,'center');break;
 case 1:{
  title(['*Giramos.','Sin sentirlo.'],['El suelo, el aire y los océanos','viajan juntos alrededor del eje.']);
  const speed=1670*ease(t/2.5);stat(number(speed),'km/h','VELOCIDAD APROXIMADA EN EL ECUADOR',speed/1800);
  pill('UN GIRO CADA ≈ 24 H',842,236,287);globe(1080,524,190,.65+t*.14);orbit(1080,524,220,-1.1+t*.3);gauge(1550,499,speed);
  text('TIERRA',1080,780,23,C.muted,700,'center');text('EN EL ECUADOR',1550,780,23,C.muted,700,'center');break;}
 case 2:{
  title(['El suelo para.','*La inercia, no.'],['El movimiento no desaparece','cuando el suelo se detiene.']);
  const remaining=Math.max(0,5-Math.floor(Math.max(0,elapsed-1.6)));stat(String(remaining).padStart(2,'0'),'s','PAUSA HIPOTÉTICA DEL SUELO',1-remaining/5);
  pill('PARADA INSTANTÁNEA',842,236,308,C.red);globe(1034,527,155,2.1);
  text('SUELO',1288,373,25,C.muted,700);line(1288,436,1737,436,'#DCDCD3',5);dot(1310,436,11,C.ink);text('0 km/h',1733,394,30,C.ink,700,'right');
  text('AIRE + OBJETOS',1288,559,25,C.red,700);line(1288,622,1737,622,'#F1D4CA',4);
  for(let n=0;n<3;n++){const x=1288+((t*105+n*150)%370);arrow(x,622,x+65,622,C.red,5,12);}
  text('Conservan su velocidad → ESTE',1288,686,24,C.ink);text('Inercia = conservar el movimiento.',1305,812,28,C.ink,400,'center');break;}
 case 3:
  title(['El agua','*también avanza.'],['La inercia moviliza el océano.','Sus efectos duran más que la pausa.']);
  stat('→','ESTE','EL AGUA CONSERVA SU MOVIMIENTO');
  pill('OCÉANO EN MOVIMIENTO',842,236,357);waves(t,850,570,910);
  for(let j=0;j<4;j++){let x=860+((t*82+j*215)%770);arrow(x,408,x+98,408,C.red,5,15);}
  // Coastline section with a simple city illustration.
  ctx.fillStyle='#D7C8AD';ctx.beginPath();ctx.moveTo(1607,716);ctx.lineTo(1700,527);ctx.lineTo(1765,527);ctx.lineTo(1765,756);ctx.lineTo(1607,756);ctx.fill();
  for(let j=0;j<3;j++){round(1659+j*31,474-j*24,24,61+j*24,3,C.white);line(1671+j*31,486-j*24,1671+j*31,518,C.ink,2);}
  text('Las consecuencias continúan después.',1305,815,28,C.ink,400,'center');break;
 case 4:{
  title(['Volver a girar.','*Otra sacudida.'],['Recuperar la velocidad de golpe','implica una nueva aceleración.']);
  const speed=1670*ease((t-1)/3);stat(number(speed),'km/h','REINICIO BRUSCO DE LA ROTACIÓN',speed/1800);
  pill('ACELERACIÓN',842,236,214,C.red);globe(1305,527,194,2.1+Math.max(0,t-1)*ease((t-1)/3)*.25);
  orbit(1305,527,244,-1.4+t*.2,C.red,2.3);orbit(1305,527,244,1.7+t*.2,C.red,2.3);
  for(const a of [-.25,2.8])arrow(1305+300*Math.cos(a),527+300*Math.sin(a),1305+216*Math.cos(a),527+216*Math.sin(a),C.ink,3,12);
  text('La gravedad sigue actuando.',1305,815,30,C.ink,400,'center');break;}
 case 5:
  title(['Cinco segundos.','*Efectos duraderos.'],['Una pausa breve no borra','el movimiento acumulado.']);
  stat('05','s','UN EXPERIMENTO MENTAL');
  pill('LA TIERRA SIGUE GIRANDO',842,236,377);globe(1305,532,220,3.8+t*.1);orbit(1305,532,260,-1+t*.13);orbit(1305,532,260,2.1+t*.13);
  text('Hipótesis, no predicción.',1305,815,28,C.muted,400,'center');break;
 }
}
function frame(t) {
 ctx.globalAlpha=1;ctx.drawImage(paper,0,0);
 text('QUÉ PASARÍA SI',108,93,26,C.ink,700);dot(368,83,5,C.red);text('LA TIERRA SE DETUVIERA',394,93,24,C.muted);
 text(useSource?'ROTACIÓN E INERCIA':'EXPLICADO EN 60 SEGUNDOS',1812,93,22,C.muted,400,'right');line(108,125,1812,125,'#CFC9BE',1);
 const i=Math.max(0,chapters.findLastIndex(c=>t>=c.start)),elapsed=t-chapters[i].start,local=elapsed/(chapters[i].end-chapters[i].start)*10,transition=ease(elapsed/.65);
 if(i>0&&elapsed<.65){ctx.save();ctx.globalAlpha=1-transition;ctx.translate(-24*transition,0);scene(i-1,10,t);ctx.restore();}
 ctx.save();ctx.globalAlpha=i===0?ease(elapsed/.65):transition;ctx.translate(30*(1-(i===0?ease(elapsed/.65):transition)),0);scene(i,local,t,elapsed);ctx.restore();
 // Quiet footer and a dedicated subtitle card keep all animated diagrams clear.
 text(`${String(i+1).padStart(2,'0')} / 06`,108,909,24,C.muted,700);
 const names=['LA PREGUNTA','ROTACIÓN','INERCIA','OCÉANOS','REINICIO','CONCLUSIÓN'];
 text(names[i],232,909,23,C.muted);
 for(let j=0;j<6;j++){round(1160+j*110,893,94,5,2,'#D3CDC2');const amount=clamp((t-chapters[j].start)/(chapters[j].end-chapters[j].start));if(amount)round(1160+j*110,893,94*amount,5,2,C.red);}
 round(108,useSource?932:946,1704,useSource?112:84,18,'#FFFEFAC9');
}

function makeCaptions() {
 if(useSource){
  const style=`[Script Info]\nScriptType: v4.00+\nPlayResX: 1920\nPlayResY: 1080\nWrapStyle: 2\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Caption,Arial,38,&H001F2120,&H00323BD6,&H001F2120,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,2,160,160,60,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n`;
  const ts=(t,ass=false)=>{const ms=Math.round(t*1000),h=Math.floor(ms/3600000),m=Math.floor(ms/60000)%60,s=Math.floor(ms/1000)%60;return ass?`${h}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}.${String(Math.floor(ms%1000/10)).padStart(2,'0')}`:`${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')},${String(ms%1000).padStart(3,'0')}`;};
  let ass=style,srt='';
  timing.phrases.forEach((p,i)=>{
   ctx.font='700 38px Arial';const lines=[''];for(const word of p.text.split(/\s+/)){const last=lines.length-1,trial=lines[last]?`${lines[last]} ${word}`:word;if(ctx.measureText(trial).width>1490&&lines[last])lines.push(word);else lines[last]=trial;}
   if(lines.length>2)throw new Error(`Caption ${i+1} exceeds two lines`);
   const start=Math.max(0,p.start-.06),end=Math.min((timing.phrases[i+1]?.start??duration)-.06,p.end+.16);
   if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)throw Error(`Invalid subtitle times for phrase ${i+1}`);
   const marked=lines.join('\\N').replace(/\b(inercia|suelo|movimiento|segundos|velocidad|aceleración|catástrofe)\b/gi,'{\\c&H00323BD6&}$1{\\c&H001F2120&}');
   ass+=`Dialogue: 0,${ts(start,true)},${ts(end,true)},Caption,,0,0,0,,${marked}\n`;
   srt+=`${i+1}\n${ts(start)} --> ${ts(end)}\n${lines.join('\n')}\n\n`;
  });
  fs.writeFileSync(`${DIR}/subtitulos.ass`,ass);fs.writeFileSync(`${DIR}/subtitulos.srt`,srt);return;
 }
 let ass=fs.readFileSync('output/subtitulos.ass','utf8');
 ass=ass.split('\n').filter(l=>!l.startsWith('Style: Title')&&!l.startsWith('Style: Label')&&(!l.startsWith('Dialogue:')||l.includes(',Caption,'))).join('\n');
 ass=ass.replace(/Style: Caption[^\n]*/, 'Style: Caption,Arial,40,&H001F2120,&H00323BD6,&H001F2120,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,2,130,130,78,1');
 ass=ass.replaceAll('&H00FFFFFF&','&H001F2120&').replaceAll('&H0000CFFF&','&H00323BD6&');
 fs.writeFileSync(`${DIR}/subtitulos.ass`,ass);fs.copyFileSync('output/subtitulos.srt',`${DIR}/subtitulos.srt`);
}
function probe(file){return JSON.parse(execFileSync(ffprobe,['-v','quiet','-show_format','-show_streams','-of','json',file]));}
function prepareAudio() {
 const root=path.resolve('tmp/graphics-audio');fs.mkdirSync(root,{recursive:true});
 const voice=path.join(root,'voice.wav'),music=path.join(root,'music.wav'),mixed=path.join(root,'mixed.wav');
 const run=args=>execFileSync(ffmpeg,['-hide_banner','-loglevel','error','-y',...args],{maxBuffer:8*1024*1024});
 // Preserve the supplied voice. Reset timestamps and pad by sample count,
 // rather than trimming against decoder/filter presentation timestamps.
 const samples=Math.round(duration*48000);
 run(['-i',useSource?timing.source:'tmp/narration.wav','-af',`aresample=48000,asetpts=N/SR/TB,apad=whole_len=${samples},atrim=end_sample=${samples},asetpts=N/SR/TB`,'-ar','48000','-ac','2','-c:a','pcm_s16le',voice]);
 let volume='0.25';
 if(useSource){
  const envelopes=timing.phrases.map(p=>`min(clip((t-(${p.start-.15}))/.15,0,1),clip(((${p.end+.35})-t)/.35,0,1))`);
  const envelope=envelopes.reduce((a,b)=>a?`max(${a},${b})`:b,'');volume=`0.55-0.35*(${envelope})`;
 }
 run(['-stream_loop','-1','-i','output/musica-original.wav','-af',`volume='${volume}':eval=frame,afade=t=out:st=${duration-2}:d=2,atrim=duration=${duration}`,'-t',String(duration),'-ar','48000','-ac','2','-c:a','pcm_s16le',music]);
 run(['-i',voice,'-i',music,'-filter_complex','[0:a][1:a]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95:latency=1[a]','-map','[a]','-t',String(duration),'-ar','48000','-ac','2','-c:a','pcm_s16le',mixed]);
 if(+probe(mixed).format.duration<duration-.01)throw Error('Prepared audio does not cover the complete timeline.');
 console.log('Complete stereo mix prepared:',probe(mixed).format.duration);return mixed;
}
function verifySource(output,result) {
 const hash=require('crypto').createHash('sha256').update(fs.readFileSync(timing.source)).digest('hex');
 if(hash!==timing.sourceSha256)throw Error('Source MP3 changed after synchronization.');
 const mixBytes=execFileSync(ffmpeg,['-hide_banner','-loglevel','error','-i',output,'-map','0:a:0','-ar','16000','-ac','1','-c:a','pcm_f32le','-f','f32le','pipe:1'],{maxBuffer:20*1024*1024});
 const sourceBytes=fs.readFileSync('output/demo-grafica/narracion-16k.f32');
 const mix=new Float32Array(mixBytes.buffer.slice(mixBytes.byteOffset,mixBytes.byteOffset+mixBytes.byteLength));
 const source=new Float32Array(sourceBytes.buffer.slice(sourceBytes.byteOffset,sourceBytes.byteOffset+sourceBytes.byteLength));
 const checks=chapters.map((c,i)=>{
  const phrase=timing.phrases.slice(c.firstPhrase,c.lastPhrase+1).reduce((a,b)=>a.end-a.start>b.end-b.start?a:b);
  return {name:c.name,start:phrase.start+.15};
 });
 checks.push({name:'Última frase completa',start:timing.phrases.at(-1).start+.12});
 for(const check of checks){
  const start=Math.round(check.start*16000),length=Math.min(16000,source.length-start-200);let best=-1,lag=0;
  for(let offset=-160;offset<=160;offset+=4){let xy=0,xx=0,yy=0;for(let j=0;j<length;j++){const a=source[start+j],b=mix[start+j+offset]??0;xy+=a*b;xx+=a*a;yy+=b*b;}const r=xy/Math.sqrt(xx*yy);if(r>best){best=r;lag=offset/16000;}}
  check.waveformCorrelation=+best.toFixed(4);check.offsetSeconds=lag;
  if(best<.5)throw Error(`Voice verification failed for ${check.name}: ${best}`);
 }
 const stats=require('child_process').spawnSync(ffmpeg,['-hide_banner','-i',output,'-map','0:a:0','-af','volumedetect','-f','null','-'],{maxBuffer:4*1024*1024});
 const log=stats.stderr.toString();fs.writeFileSync(`${DIR}/niveles-audio.txt`,log);
 const mean=Number(log.match(/mean_volume: ([-\d.]+)/)?.[1]),peak=Number(log.match(/max_volume: ([-\d.]+)/)?.[1]);
 if(!Number.isFinite(mean)||mean< -45)throw Error('Final audio is missing or too quiet.');
 const video=result.streams.find(s=>s.codec_type==='video'),audio=result.streams.find(s=>s.codec_type==='audio');
 if(+video.duration<timing.decodedDuration+1||+audio.duration<timing.decodedDuration)throw Error('The output ends too soon.');
 const audit={source:timing.source,sourceUnchanged:true,sourceDuration:timing.decodedDuration,videoDuration:+video.duration,audioDuration:+audio.duration,tailSeconds:+video.duration-timing.decodedDuration,meanVolumeDb:mean,peakVolumeDb:peak,voiceChecks:checks,subtitleTiming:'Measured phrases; no word alignment',speedAltered:false,pausesPreserved:true};
 fs.writeFileSync(`${DIR}/comprobacion-audio.json`,JSON.stringify(audit,null,2));
 console.log('Audio verified',JSON.stringify(audit));
}
async function main(){
 if(process.argv.includes('--inspect-audio')) {
  const file='public/audio/narracion.mp3';
  const info=probe(file);fs.writeFileSync(`${DIR}/audio-original.json`,JSON.stringify(info,null,2));
  console.log('AUDIO',JSON.stringify(info));
  const result=require('child_process').spawnSync(ffmpeg,['-hide_banner','-i',file,'-af','silencedetect=noise=-32dB:d=0.30,volumedetect','-f','null','-'],{maxBuffer:8*1024*1024});
  fs.writeFileSync(`${DIR}/silencios.txt`,result.stderr);console.log(result.stderr.toString());
  execFileSync(ffmpeg,['-hide_banner','-loglevel','error','-y','-i',file,'-ar','16000','-ac','1','-c:a','pcm_f32le','-f','f32le',`${DIR}/narracion-16k.f32`]);
  return;
 }
 if(process.argv.includes('--repair-audio')) {
  const output=`${DIR}/tierra-demo-narracion.mp4`,fixed=`${DIR}/tierra-demo-narracion-final.mp4`;
  const mixed=prepareAudio();
  execFileSync(ffmpeg,['-hide_banner','-loglevel','error','-y','-i',output,'-i',mixed,'-map','0:v:0','-map','1:a:0','-c:v','copy','-c:a','aac','-b:a','192k','-ar','48000','-ac','2','-t',String(duration),'-movflags','+faststart',fixed],{maxBuffer:8*1024*1024});
  const result=probe(fixed);verifySource(fixed,result);
  fs.renameSync(fixed,output);result.format.filename=output;fs.writeFileSync(`${DIR}/verificacion.json`,JSON.stringify(result,null,2));
  for(const [time,label]of [[15,'rotacion'],[25,'inercia'],[35,'oceano'],[65,'ultima-frase']])execFileSync(ffmpeg,['-hide_banner','-loglevel','error','-y','-ss',String(time),'-i',output,'-frames:v','1',`${DIR}/revision-${label}.jpg`]);
  console.log('DONE',result.format.duration,'seconds; source narration verified');return;
 }
 if(process.argv.includes('--repair-captions')) {
  makeCaptions();
  const ass=fs.readFileSync(`${DIR}/subtitulos.ass`,'utf8'),rows=ass.split('\n'),last=rows.filter(l=>l.startsWith('Dialogue:')).at(-1);
  const patch=rows.filter(l=>!l.startsWith('Dialogue:')).join('\n')+'\n'+last+'\n';
  fs.writeFileSync('tmp/final-caption.ass',patch);
  const output=`${DIR}/tierra-demo-narracion.mp4`,fixed=`${DIR}/tierra-demo-narracion-final.mp4`;
  execFileSync(ffmpeg,['-hide_banner','-loglevel','error','-y','-i',output,'-vf','ass=tmp/final-caption.ass','-c:v','libx264','-preset','fast','-crf','18','-pix_fmt','yuv420p','-c:a','copy','-movflags','+faststart',fixed],{maxBuffer:8*1024*1024});
  const result=probe(fixed);verifySource(fixed,result);fs.renameSync(fixed,output);result.format.filename=output;fs.writeFileSync(`${DIR}/verificacion.json`,JSON.stringify(result,null,2));
  execFileSync(ffmpeg,['-hide_banner','-loglevel','error','-y','-ss','65','-i',output,'-frames:v','1',`${DIR}/revision-ultima-frase.jpg`]);
  console.log('DONE: all 20 captions have valid times, complete audio verified.');return;
 }
 makeCaptions();
 const isPreview=process.argv.includes('--preview');
 const contact=createCanvas(1440,810),cc=contact.getContext('2d');
 for(let i=0;i<6;i++){frame((chapters[i].start+chapters[i].end)/2);fs.writeFileSync(`${DIR}/escena-${i+1}.png`,canvas.toBuffer('image/png'));cc.drawImage(canvas,(i%3)*480,Math.floor(i/3)*405,480,270);cc.fillStyle=C.paper;cc.fillRect((i%3)*480,Math.floor(i/3)*405+270,480,135);cc.fillStyle=C.ink;cc.font='bold 22px Arial';cc.fillText(`${i+1}. ${['La pregunta','Rotación','Inercia','Océanos','Reinicio','Conclusión'][i]}`,(i%3)*480+24,Math.floor(i/3)*405+313);}
 fs.writeFileSync(`${DIR}/composiciones.png`,contact.toBuffer('image/png'));
 if(isPreview){console.log('Six preview compositions exported.');return;}
 const output=`${DIR}/${useSource?'tierra-demo-narracion':'tierra-demo-grafica'}.mp4`;
 const mixed=prepareAudio();
 const args=['-hide_banner','-loglevel','error','-y','-f','rawvideo','-pixel_format','rgba','-video_size',`${W}x${H}`,'-framerate',String(FPS),'-i','pipe:0','-i',mixed,'-filter_complex',`[0:v]ass=${DIR}/subtitulos.ass[v]`,'-map','[v]','-map','1:a:0','-t',String(duration),'-c:v','libx264','-preset','fast','-crf','18','-pix_fmt','yuv420p','-c:a','aac','-b:a','192k','-ar','48000','-ac','2','-movflags','+faststart',output];
 const child=spawn(ffmpeg,args,{stdio:['pipe','ignore','pipe']});let errors='';child.stderr.on('data',d=>errors+=d.toString());
 const done=new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',code=>code===0?resolve():reject(new Error(errors||`FFmpeg exited ${code}`)));});
 // Observe errors while streaming, rather than allowing an unhandled rejection.
 done.catch(()=>{});child.stdin.on('error',()=>{});
 for(let n=0;n<duration*FPS;n++){
  if(child.exitCode!==null)throw new Error(errors||'FFmpeg stopped');
  frame(n/FPS);const raw=Buffer.from(ctx.getImageData(0,0,W,H).data.buffer);
  if(!child.stdin.write(raw))await once(child.stdin,'drain');
  if(n%(10*FPS)===0)console.log(`Rendered ${n/FPS}/${duration} seconds`);
 }
 child.stdin.end();await done;
 const result=probe(output);fs.writeFileSync(`${DIR}/verificacion.json`,JSON.stringify(result,null,2));
 if(useSource)verifySource(output,result);
 for(const [time,label]of [[15,'rotacion'],[25,'inercia'],[35,'oceano']])execFileSync(ffmpeg,['-hide_banner','-loglevel','error','-y','-ss',String(time),'-i',output,'-frames:v','1',`${DIR}/revision-${label}.jpg`]);
 console.log('DONE',result.format.duration,result.streams.map(s=>`${s.codec_name} ${s.width||''}x${s.height||''}`).join(', '));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
