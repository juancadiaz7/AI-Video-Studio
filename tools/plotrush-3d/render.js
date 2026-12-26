'use strict';
const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process'),{once}=require('node:events');
const {ffmpegPath,probe}=require('../../studio/core/ffmpeg');
const {ROOT,rel}=require('../../studio/core/fsx');
const puppeteer=require('puppeteer-core');

function validate(spec) {
  const vec=a=>Array.isArray(a)&&a.length===3&&a.every(Number.isFinite);
  if(spec.version!==1||!spec.shots?.length||!spec.models||!spec.worlds) throw Error('Invalid 3D storyboard');
  for(const [id,m] of Object.entries(spec.models))
    if(!['human','brain','memory','dog','silhouette'].includes(m.type))throw Error('Unknown procedural model '+id);
  for(const s of spec.shots){
    if(!spec.worlds[s.world]||!['station','mind','lounge'].includes(spec.worlds[s.world].type)||!s.camera?.length||!Array.isArray(s.cast))throw Error('Invalid shot '+s.id);
    for(const a of s.cast)if(!Object.hasOwn(spec.models,a.model)||!vec(a.position)||a.end&&!vec(a.end))throw Error('Invalid cast '+s.id);
    for(const k of s.camera)if(!vec(k.eye)||!vec(k.look)||!Number.isFinite(k.at))throw Error('Invalid camera '+s.id);
    if(s.camera[0].at!==0||s.camera.some((k,i)=>i&&(k.at<=s.camera[i-1].at||k.at>1)))throw Error('Unordered camera '+s.id);
  }
  return spec;
}
async function render(spec,{output,width,height,fps,filters=[],crf=17,preset='fast',log=console.log}){
  validate(spec);
  const duration=spec.shots.reduce((a,b)=>a+b.seconds,0),frames=Math.round(duration*fps);
  if(!Number.isFinite(duration)||spec.shots.some(s=>!(s.seconds>0))||frames<1)throw Error('Invalid duration');
  const start=Date.now(),temp=output+'.partial.mp4';
  fs.mkdirSync(path.dirname(output),{recursive:true});
  const browser=await puppeteer.launch({channel:'chrome',headless:true,args:['--enable-gpu','--use-angle=d3d11','--disable-background-timer-throttling','--disable-renderer-backgrounding']});
  let child,stderr='',peak=0;
  try {
    const page=await browser.newPage();
    const files={'/stage.mjs':path.join(__dirname,'stage.mjs'),'/three.module.js':path.join(__dirname,'node_modules/three/build/three.module.js'),'/three.core.js':path.join(__dirname,'node_modules/three/build/three.core.js')};
    await page.setRequestInterception(true);
    page.on('request',req=>{
      const url=new URL(req.url());
      if(url.origin!=='https://plotrush.invalid')return req.abort();
      if(url.pathname==='/')return req.respond({contentType:'text/html',body:'<!doctype html><meta charset=utf-8>'});
      if(!Object.hasOwn(files,url.pathname))return req.abort();
      return req.respond({contentType:'text/javascript',body:fs.readFileSync(files[url.pathname])});
    });
    await page.goto('https://plotrush.invalid/');
    const renderer=await page.evaluate(async (...a)=>{const mod=await import('/stage.mjs');return mod.init(...a)},spec,width,height);
    log(renderer);
    child=spawn(ffmpegPath,['-hide_banner','-loglevel','error','-y','-f','image2pipe','-framerate',String(fps),'-vcodec','mjpeg','-i','pipe:0',...(filters.length?['-vf',filters.join(',')]:[]),'-c:v','libx264','-preset',preset,'-crf',String(crf),'-pix_fmt','yuv420p','-movflags','+faststart',temp],{cwd:ROOT,windowsHide:true});
    const done=once(child,'close');child.stderr.on('data',d=>stderr+=d);
    child.stdin.on('error',e=>stderr+=e.message);
    for(let i=0;i<frames;i++){
      const data=await page.evaluate(t=>window.draw(t),i/fps);
      if(child.exitCode!==null||child.stdin.destroyed)throw Error(stderr||'Encoder closed');
      await new Promise((ok,fail)=>child.stdin.write(Buffer.from(data.split(',')[1],'base64'),e=>e?fail(e):ok()));
      if(i%fps===0){
        const metrics=await page.metrics();peak=Math.max(peak,metrics.JSHeapUsedSize);
        if(i%(fps*3)===0)log('3D '+i+'/'+frames);
      }
    }
    child.stdin.end();const [code]=await done;if(code)throw Error(stderr);
    const v=probe(temp).streams[0];if(+v.nb_frames!==frames||v.width!==width||v.height!==height)throw Error('Invalid 3D stream');
    fs.renameSync(temp,output);
    const report={renderer,frames,width,height,fps,duration:frames/fps,wallSeconds:(Date.now()-start)/1000,peakPageHeapMiB:Math.round(peak/1048576),output:rel(output)};
    fs.writeFileSync(output+'.stats.json',JSON.stringify(report,null,2));log(JSON.stringify(report));return report;
  } finally {if(child&&child.exitCode===null)child.kill();await browser.close()}
}
module.exports={render,validate};
if(require.main===module){
  const [file,output]=process.argv.slice(2),spec=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
  render(spec,{output,...spec.format}).catch(e=>{console.error(e);process.exitCode=1});
}
