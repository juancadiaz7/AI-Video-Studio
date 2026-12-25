'use strict';
// A single-file inspection copy. It uses the same scene builder as the production renderer.
const fs=require('node:fs'),path=require('node:path');
const read=f=>fs.readFileSync(path.resolve(__dirname,f),'utf8').replace(/^\uFEFF/,'');
const enc=s=>Buffer.from(s).toString('base64');
const board=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
const three='node_modules/three/';
const page=`<!doctype html><html lang="es"><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>PlotRush · Estudio 3D</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#0b1524;color:#fff4df;font:16px system-ui;display:grid;min-height:100vh;place-items:center}
main{width:min(980px,94vw);display:flex;align-items:center;justify-content:center;gap:6vw;padding:2vh 0}article{width:min(370px,46vw)}
canvas{height:min(91vh,91vw);border-radius:18px;touch-action:none;cursor:grab}h1{font-size:clamp(28px,4vw,47px);line-height:1.04;letter-spacing:-.04em}
p{color:#b4c6d9;line-height:1.55}small{color:#ffd184;letter-spacing:.16em;font-weight:700}
select,button{padding:12px;border:0;border-radius:10px;font:inherit;background:#20354b;color:white;cursor:pointer}select,input{width:100%;accent-color:#ffc66e}
button:first-of-type{background:#ffca76;color:#17233b;font-weight:bold}label{display:block;margin:20px 0 8px}#err{color:salmon}
@media(max-width:670px){main{flex-direction:column;gap:0}article{width:90vw}canvas{height:53vh}h1{font-size:22px;margin:.3em 0}p{font-size:13px;margin:6px 0}label{margin-top:8px}}
</style><main><div id="view"></div><article><small>PLOTRUSH / 3D</small><h1>Dentro de la escena</h1>
<p>Arrastra la imagen para girar la cámara. Puedes detener el movimiento y ver cada personaje desde otra perspectiva.</p>
<div id="err"></div><label for="shot">Plano</label><select id="shot"></select>
<label for="time">Movimiento</label><input id="time" type="range" min="0" max="1000" value="240">
<label for="angle">Órbita</label><input id="angle" type="range" min="-180" max="180" value="0">
<p><button id="play">Reproducir</button> <button id="reset">Restablecer</button></p>
<p>Vista de trabajo sin sonido ni posproducción. La estación inicial es una dramatización.</p></article></main>
<script type="module">
const el=id=>document.getElementById(id);
const decode=x=>new TextDecoder().decode(Uint8Array.from(atob(x),c=>c.charCodeAt(0)));
const url=s=>URL.createObjectURL(new Blob([s],{type:'text/javascript'}));
const core=url(decode('${enc(read(three+'build/three.core.js'))}'));
const lib=url(decode('${enc(read(three+'build/three.module.js'))}').replaceAll('./three.core.js',core));
const stage=url(decode('${enc(read('stage.mjs')+'\nexport {setup};')}').replaceAll('./three.module.js',lib));
const spec=JSON.parse(decode('${enc(JSON.stringify(board))}'));
try{
const T=await import(lib),{setup}=await import(stage);
const renderer=new T.WebGLRenderer({antialias:true});renderer.setSize(540,960,false);renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFShadowMap;
el('view').append(renderer.domElement);
const cam=new T.PerspectiveCamera(42,9/16,.05,55),pick=el('shot'),time=el('time'),angle=el('angle');
spec.shots.forEach((s,i)=>pick.add(new Option(String(i+1).padStart(2,'0')+' · '+s.id,i)));
let shot,active,running=false,then;
function draw(){
 const u=Number(time.value)/1000,keys=shot.camera;
 let j=keys.findIndex(k=>k.at>u);if(j<0)j=keys.length;
 const a=keys[j-1],b=keys[j]||a,v=a===b?0:(u-a.at)/(b.at-a.at),vec=x=>new T.Vector3(...x);
 const center=vec(a.look).lerp(vec(b.look),v);
 cam.position.copy(vec(a.eye).lerp(vec(b.eye),v).sub(center).applyAxisAngle(new T.Vector3(0,1,0),Number(angle.value)*Math.PI/180).add(center));cam.lookAt(center);
 active.updates.forEach(fn=>fn(u,u*shot.seconds));renderer.render(active.scene,cam)
}
pick.onchange=()=>{if(active)active.scene.traverse(o=>{if(o.geometry)o.geometry.dispose();if(o.material?.map){o.material.map.dispose();o.material.dispose()}});shot=spec.shots[+pick.value];active=setup(spec,shot);angle.value=0;draw()};
time.oninput=angle.oninput=draw;el('reset').onclick=()=>{angle.value=0;time.value=240;draw()};
const canvas=renderer.domElement;let prev;
canvas.onpointerdown=e=>{prev=e.clientX;canvas.setPointerCapture(e.pointerId)};
canvas.onpointermove=e=>{if(canvas.hasPointerCapture(e.pointerId)){angle.value=Number(angle.value)+e.clientX-prev;prev=e.clientX;draw()}};
function loop(now){if(!running)return;time.value=(Number(time.value)+(now-then)/shot.seconds)%1000;then=now;draw();requestAnimationFrame(loop)}
el('play').onclick=()=>{running=!running;el('play').textContent=running?'Pausar':'Reproducir';if(running){then=performance.now();requestAnimationFrame(loop)}};
pick.onchange()
}catch(e){el('err').textContent=e.message}
</script><!-- ${read(three+'LICENSE')} --></html>`;
fs.writeFileSync(process.argv[3],page);

