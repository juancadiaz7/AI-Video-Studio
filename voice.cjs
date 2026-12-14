const fs = require('fs');
const path = require('path');
const {MsEdgeTTS, OUTPUT_FORMAT} = require('msedge-tts');
const scenes = require('./script.json');
(async () => {
  const tts = new MsEdgeTTS({connectionTimeoutMs:20000,synthesisTimeoutMs:45000});
  try {
    await tts.setMetadata('es-ES-AlvaroNeural', OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3, {wordBoundaryEnabled:true});
    for(let i=0;i<scenes.length;i++) {
      const dir=path.resolve('tmp',`voice-${i}`);fs.mkdirSync(dir,{recursive:true});
      if(fs.existsSync(path.join(dir,'metadata.json'))) continue;
      const r=await tts.toFile(dir,scenes[i].text,{rate:1.04,pitch:'-5Hz'});
      console.log(i, r.audioFilePath);
    }
  } finally {tts.close();}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
