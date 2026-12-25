'use strict';
const fs=require('node:fs'),path=require('node:path');
const {createCanvas,loadImage}=require('@napi-rs/canvas');
const root=path.resolve(__dirname,'../../..');
const {registerInventoryResources}=require(path.join(root,'studio/catalog/generated-assets'));
const {loadCatalog}=require(path.join(root,'studio/catalog'));
const {preflight,requireValid,modelTimeline}=require(path.join(root,'studio/catalog/preflight'));
const {compileStory}=require(path.join(root,'studio/catalog/compiler'));
const {compileScene}=require(path.join(root,'studio/animation/render'));
const {renderStill}=require(path.join(root,'studio/animation/render'));
const {ffmpeg,probe}=require(path.join(root,'studio/core/ffmpeg'));
const {sha256File}=require(path.join(root,'studio/core/fsx'));
const project=path.dirname(__dirname),story=JSON.parse(fs.readFileSync(path.join(project,'catalog-storyboard.json')));
const inventory=JSON.parse(fs.readFileSync(path.join(project,'inventory.json')));

async function main(){
  const generatedRoot=path.join(__dirname,'catalog');
  const local=inventory.resources.map(resource=>({...resource,assetFormat:'svg',imagePrompt:''}));
  const registered=await registerInventoryResources(local,{root:generatedRoot});
  const catalog=loadCatalog({generatedRoot});
  const report=preflight(story,{catalog,normalize:false}).report;
  requireValid(report);
  const timeline=modelTimeline(story,.4),spec=compileStory(story,timeline,{catalog});
  compileScene(spec);
  const stills=[];
  for(let i=0;i<story.scenes.length;i++){
    const scene=story.scenes[i],start=timeline.words[scene.fromWord].start;
    const end=timeline.words[scene.toWord-1].end;
    const file=path.join(__dirname,`shot-${String(i).padStart(2,'0')}.png`);
    await renderStill(spec,(start+end)/2,file);
    stills.push({scene:scene.id,file,sha256:sha256File(file)});
  }
  const sheet=createCanvas(1080,960),ctx=sheet.getContext('2d');
  ctx.fillStyle='#17263D';ctx.fillRect(0,0,1080,960);
  for(let i=0;i<stills.length;i++){
    const x=(i%4)*270,y=Math.floor(i/4)*480;
    const image=await loadImage(stills[i].file);
    ctx.drawImage(image,x,y,270,480);
    ctx.fillStyle='#17263D';ctx.fillRect(x,y+452,270,28);
    ctx.fillStyle='#FFFFFF';ctx.font='16px Arial';ctx.fillText(stills[i].scene,x+8,y+472);
  }
  const sheetFile=path.join(__dirname,'contact-sheet.png');
  fs.writeFileSync(sheetFile,sheet.toBuffer('image/png'));
  const video=path.join(__dirname,'madrid-composition-offline.mp4');
  await ffmpeg(['-framerate','1/2','-i',path.join(__dirname,'shot-%02d.png'),'-vf','scale=540:960,format=yuv420p',
    '-r','30','-t','14','-c:v','libx264','-preset','veryfast','-crf','20','-movflags','+faststart','-an',video]);
  const media=probe(video),stream=media.streams.find(s=>s.codec_type==='video');
  const manifest={kind:'offline-composition-proof',source:'cached markdown.direction',apiCostEur:0,
    voice:false,animation:false,scenes:stills,narrationSha256:sha256File(path.join(project,'narration.json')),
    resourceCount:inventory.resources.length,created:registered.created,preflightErrors:report.errors.length,
    captionEvents:report.simulations.map(s=>s.captionEvents),contactSheet:sheetFile,
    video:{file:video,sha256:sha256File(video),duration:Number(media.format.duration),width:stream.width,height:stream.height,fps:stream.r_frame_rate}};
  fs.writeFileSync(path.join(__dirname,'manifest.json'),JSON.stringify(manifest,null,2));
  process.stdout.write(JSON.stringify({video:manifest.video,contactSheet:sheetFile,resources:manifest.resourceCount,
    preflightErrors:manifest.preflightErrors,captions:manifest.captionEvents})+'\n');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
