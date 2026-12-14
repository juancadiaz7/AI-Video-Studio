import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from '@huggingface/transformers';
const dir='output/demo-grafica';
const bytes=fs.readFileSync(`${dir}/narracion-16k.f32`);
const audio=new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
const asr=await pipeline('automatic-speech-recognition','onnx-community/whisper-base',{
 dtype:'q8',device:'cpu',cache_dir:path.resolve('tmp/models'),
 progress_callback:p=>{if(p.status==='done')console.log('Downloaded',p.file);},
});
console.log('Transcribing',audio.length/16000,'seconds');
if(process.argv.includes('--phrases')) {
 const log=fs.readFileSync(`${dir}/silencios.txt`,'utf8');
 const starts=[...log.matchAll(/silence_start: ([\d.]+)/g)].map(m=>+m[1]);
 const ends=[...log.matchAll(/silence_end: ([\d.]+)/g)].map(m=>+m[1]);
 const phrases=[];
 for(let i=0;i<=starts.length;i++){
  const start=i===0?0:ends[i-1],end=i===starts.length?audio.length/16000:starts[i];
  const sample=audio.slice(Math.floor(Math.max(0,start-.07)*16000),Math.ceil(Math.min(audio.length/16000,end+.1)*16000));
  const result=await asr(sample,{language:'spanish',task:'transcribe',return_timestamps:false});
  phrases.push({start,end,text:result.text.trim()});console.log(i+1, start.toFixed(2),end.toFixed(2),result.text.trim());
  fs.writeFileSync(`${dir}/frases-asr.json`,JSON.stringify({timing:'Measured speech intervals separated by >= 0.30s below -32dB; no word alignment',phrases},null,2));
 }
} else {
 const result=await asr(audio,{language:'spanish',task:'transcribe',return_timestamps:true,chunk_length_s:25,stride_length_s:4});
 fs.writeFileSync(`${dir}/transcripcion-asr.json`,JSON.stringify({model:'onnx-community/whisper-base',timing:'ASR phrase timestamps; not word alignment',decodedDuration:audio.length/16000,...result},null,2));
 console.log(JSON.stringify(result,null,2));
}
await asr.dispose();
