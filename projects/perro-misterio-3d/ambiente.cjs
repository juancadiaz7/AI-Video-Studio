'use strict';
// Rebuild the local stereo bed against the measured narration. No external samples.
const fs=require('node:fs'),path=require('node:path');
const {renderProcedural}=require('../../studio/steps/music-generate');
const t=require('../../.studio/work/perro-misterio-3d/timeline.json');
const sr=48000,pi=Math.PI, sin=Math.sin;
const scene=id=>t.scenes.find(s=>s.id===id);
const at=(id,u=0)=>{const s=scene(id);return s.start+u*(s.end-s.start)};
const audio=renderProcedural({duration:t.duration,drums:0,energyEnd:.44,fadeIn:.25,fadeOut:.72,beat:.87,seed:317,chords:[[110,164.81,233.08],[103.83,155.56,220],[98,146.83,207.65],[92.5,138.59,196]],hits:['cocina','directo','detector','doble','intruso'].map(id=>at(id))});
const events=[];
let seed=8631;
function sound(name,start,seconds,volume,pan=0){
  events.push({name,start:+start.toFixed(3),seconds});
  let slow=0,fast=0,phase=0;
  for(let n=0;n<sr*seconds;n++){
    const offset=44+4*(Math.round(sr*start)+n);if(offset+4>audio.length)break;
    const u=n/(seconds*sr),z=n/sr;
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    const noise=seed/2147483648-1;
    slow+=.048*(noise-slow);fast+=.23*(noise-fast);
    const tone=f=>sin(2*pi*z*f);
    let sample=0,env=sin(pi*u)**.65;
    switch(name){
      case 'growl':case 'bark':{
        const bark=name==='bark';
        phase+=2*pi*(bark?116+153*Math.exp(-u*4):67+7*tone(3.2)+5*tone(8))* (1+.29*slow)/sr;
        sample=Math.tanh(1.7*(sin(phase)+.61*sin(phase*2)+.55*sin(phase*4)+.48*sin(phase*6)+slow*4))*(.62+.23*tone(29))+.28*fast;
        env*=bark?Math.exp(-2.2*u)*2:1;break;
      }
      case 'scratch':sample=(fast-slow)*2.1*(.7+.3*tone(42))+.21*tone(530-140*u)+.2*tone(202);break;
      case 'hinge':sample=.44*tone(152+20*u)+.24*tone(310+35*u)+.19*fast;env*=.59+.4*tone(7);break;
      case 'step':sample=(.54*tone(153-40*u)+fast)*Math.exp(-7*u);env=1;break;
      case 'pulse':sample=(tone(63-11*u)+.25*tone(129))*Math.exp(-4.3*u);break;
      case 'notification':sample=(.72*tone(988)+.24*tone(1480)+.16*tone(1976))*Math.exp(-4*u);env=Math.min(1,z*100);break;
      case 'camera':sample=fast*1.72+.35*tone(920);break;
      case 'breath':sample=slow*3+.07*tone(162);break;
    }
    for(let k=0;k<2;k++){
      const i=offset+2*k,v=audio.readInt16LE(i)+volume*sample*env*26000*(1+(k?pan:-pan));
      audio.writeInt16LE(Math.round(Math.min(32767,Math.max(-32768,v))),i);
    }
  }
}
sound('growl',.03,1.33,.51);
for(let i=0;i<8;i++)sound('scratch',at('puerta')+.03+i*2*pi/22,.137,.44,-.21);
sound('hinge',at('carrera'),1.08,.31,.25);
for(let i=0;i<9;i++)sound('step',at('carrera',.09+i*.098),.13,.53);
sound('breath',at('voz'),1,.27,.25);
for(const id of ['directo','intruso'])sound('camera',at(id),.11,.42);
for(let j of [.1,.45,.79])sound('step',at('retroceso',j),.17,.54,-.22);
sound('notification',at('alerta',.67),.4,.34);sound('notification',at('alerta',.81),.42,.37);
sound('breath',at('dormido'),1.36,.37);
for(const id of ['doble','duda','intruso'])sound('pulse',at(id),.74,.65);
for(const u of [.035,.535])sound('bark',at('ladridos',u),.39,.69);
sound('growl',at('final',.61),1.26,.42);
fs.writeFileSync(path.join(__dirname,'ambiente.wav'),audio);
fs.writeFileSync(path.join(__dirname,'efectos.json'),JSON.stringify(events,null,2)+'\n');
console.log(events.length+' cues');
