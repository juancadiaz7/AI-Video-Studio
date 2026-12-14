const fs=require('fs');
const crypto=require('crypto');
const input='public/audio/narracion.mp3';
const base='output/demo-grafica',dest='output/demo-grafica-narracion';
fs.mkdirSync(dest,{recursive:true});
const recognized=JSON.parse(fs.readFileSync(`${base}/frases-asr.json`));
// Text checked against both full-recording ASR and the existing script. Only
// recognition errors, spelling, capitals and punctuation are corrected here.
// Timing comes from the recording's measured pauses, never text length.
const texts=[
 '¿Y si la Tierra dejara de girar durante cinco segundos?',
 'Imagina una parada instantánea del suelo,',
 'mientras todo lo demás sigue moviéndose.',
 'En el ecuador viajamos a unos 1.670 kilómetros por hora.',
 'No lo sentimos, porque el aire y los océanos giran con nosotros.',
 'Al detenerse el suelo,',
 'la inercia nos impulsaría hacia el este.',
 'La atmósfera seguiría avanzando,',
 'provocando vientos devastadores, especialmente cerca del ecuador.',
 'El agua también conservaría su movimiento.',
 'Se desencadenarían desplazamientos violentos del océano y grandes olas,',
 'con consecuencias que continuarían mucho después de esos cinco segundos.',
 'Si la Tierra recuperara su velocidad de golpe,',
 'llegaría otra sacudida.',
 'La gravedad seguiría actuando:',
 'el peligro sería la aceleración brutal, no salir flotando.',
 'No es una predicción, sino un experimento mental imposible en condiciones naturales.',
 'Cinco segundos de pausa bastarían para iniciar una catástrofe.',
 'Por suerte,',
 'la Tierra sigue girando.'
];
if(recognized.phrases.length!==texts.length)throw Error('The measured phrase segmentation changed; review transcript before rendering.');
const phrases=recognized.phrases.map((p,i)=>({...p,rawAsr:p.text,text:texts[i]}));
const decodedDuration=JSON.parse(fs.readFileSync(`${base}/transcripcion-asr.json`)).decodedDuration;
const videoDuration=Math.ceil((decodedDuration+1.25)*24)/24;
const groups=[0,3,5,9,12,16];
const starts=groups.map((first,i)=>i===0?0:(phrases[first-1].end+phrases[first].start)/2);
const names=['La pregunta','Rotación','Inercia','Océanos','Reinicio','Conclusión'];
const scenes=starts.map((start,i)=>({name:names[i],start,end:starts[i+1]??videoDuration,firstPhrase:groups[i],lastPhrase:(groups[i+1]??phrases.length)-1}));
for(let i=0;i<phrases.length;i++)if(!(phrases[i].end>phrases[i].start)||phrases[i].start<(phrases[i-1]?.end??0))throw Error('Invalid acoustic phrase intervals');
const timeline={
 source:input,sourceSha256:crypto.createHash('sha256').update(fs.readFileSync(input)).digest('hex'),
 decodedDuration,videoDuration,tailSeconds:videoDuration-decodedDuration,
 method:'Whisper-base ASR for full recording and each measured speech interval. Phrase edges: >=0.30s pauses below -32dB. Scene boundaries: middle of paragraph pauses. Text recognition errors corrected against existing script. No word alignment or karaoke timing.',
 scenes,phrases
};
fs.writeFileSync(`${dest}/sincronizacion.json`,JSON.stringify(timeline,null,2));
fs.writeFileSync(`${dest}/transcripcion.txt`,texts.join('\n'));
console.log(JSON.stringify({decodedDuration,videoDuration,tailSeconds:timeline.tailSeconds,scenes},null,2));
