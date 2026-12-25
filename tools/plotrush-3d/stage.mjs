import * as T from './three.module.js';
const {sin,cos,PI}=Math, V=(...a)=>new T.Vector3(...a), clamp=x=>Math.min(1,Math.max(0,x)),smooth=x=>clamp(x)**2*(3-2*clamp(x));
const materials=new Map(),sphere=new T.SphereGeometry(1,24,16),cube=new T.BoxGeometry();
function place(parent,o,x=0,y=0,z=0){parent.add(o);o.position.set(x,y,z);return o}
const group=(...args)=>place(args[0],new T.Group(),...args.slice(1));
function mesh(g,geo,c,x,y,z){
  if(typeof c==='string'&&!materials.has(c))materials.set(c,c.startsWith('!')?new T.MeshBasicMaterial({color:c.slice(1)}):new T.MeshStandardMaterial({color:c,roughness:.59}));
  const o=place(g,new T.Mesh(geo,materials.get(c)||c),x,y,z);
  o.castShadow=o.receiveShadow=true;return o;
}
function form(g,geo,c,x,y,z,w,h,d){let o=mesh(g,geo,c,x,y,z);o.scale.set(w,h,d);return o}
const ball=(g,...a)=>form(g,sphere,...a),box=(g,...a)=>form(g,cube,...a);
function line(g,points,c,r){return mesh(g,new T.TubeGeometry(new T.CatmullRomCurve3(points.map(a=>V(...a))),Math.max(12,points.length*2),r,7),c,0,0,0)}
function text(g,msg,x,y,z,w,h,color='#ffcb73'){
  const canvas=document.createElement('canvas');canvas.width=768;canvas.height=192;
  const ctx=canvas.getContext('2d');ctx.fillStyle='#102639';ctx.fillRect(0,0,768,192);ctx.fillStyle=color;ctx.font='bold 108px Arial';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(msg,384,100,712);
  const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;
  return mesh(g,new T.PlaneGeometry(w,h),new T.MeshBasicMaterial({map}),x,y,z)
}
function human(g,m,a){
  const root=group(g),body=group(root,0,.83,0),head=group(body,0,.64,0),skin=m.skin,hair=m.hair,coat=m.coat,ink='#232036',legs=[],arms=[],eyes=[];
  root.scale.setScalar(m.size||1);
  ball(body,coat,0,.247,0,.247,.356,.169);
  ball(body,skin,0,.57,0,.095,.154,.096);
  for(let i=0;i<3;i++)ball(body,'#edd19e',0,.19+i*.103,.169,.015,.015,.009);
  if(m.scarf){
    ball(body,m.scarf,0,.515,0,.231,.093,.203);
    ball(body,m.scarf,-.101,.372,.16,.075,.187,.041).rotation.z=-.16;
  }
  if(m.bag){
    box(body,'#502f34',0,.24,-.184,.38,.48,.17);
    for(const s of [-1,1])line(body,[[.15*s,.33,-.18],[.16*s,.51,-.04],[.176*s,.42,.089],[.19*s,.25,.115],[.18*s,.13,0]],'#644347', .023)
  }
  ball(head,skin,0,.178,.006,.272,.314,.252);
  ball(head,skin,0,.069,.043,.236,.204,.223);
  ball(head,skin,0,.076,.267,.042,.044,.049);
  ball(head,hair,0,.303,-.047,.286,.245,.268);
  if(m.cut==='bob')ball(head,hair,0,.11,-.137,.32,.31,.215);
  for(let i=0;i<8;i++){
    const x=(i-3.5)*.064;
    ball(head,hair,x,.392-.065*Math.abs(x)*4+.017*sin(i*3),.132+.051*cos(x*9),.103,m.cut==='curls'?.138:.088,.108).rotation.z=.39
  }
  const mouth=group(head,0,-.015,.247);
  const lip=line(mouth,[[-.062,0,0],[0,-.018,.008],[.062,0,0]],'#763e42',.007);
  const open=ball(mouth,'#552337',0,-.008,.007,.035,.01,.007);
  for(const s of [-1,1]){
    ball(head,skin,.257*s,.115,0,.05,.077,.041);
    ball(head,hair,s*.247,.233,.025,.039,.121,.092);
    if(m.cut==='bob')ball(head,hair,s*.262,.109,-.005,.071,.235,.127);
    const eye=group(head,.106*s,.136,.237);eye.rotation.y=.33*s;
    ball(eye,'#fff7e8',0,0,0,.062,.074,.029);
    const iris=group(eye,0,0,.021);
    ball(iris,m.iris||'#604435',0,0,0,.038,.053,.017);ball(iris,'#191725',0,0,.011,.026,.038,.012);
    ball(iris,'!#fffdf9',-.011,.021,.022,.011,.012,.006);
    const brow=ball(head,hair,.109*s,.239,.226,.069,.015,.019);
    if(m.glasses)mesh(head,new T.TorusGeometry(.081,.008,8,36),ink,.105*s,.133,.259).rotation.y=.29*s;
    eyes.push({eye,iris,brow,s});
    const hip=group(root,.108*s,.84,0),knee=group(hip,0,-.36,0),foot=group(knee,0,-.35,0);
    ball(hip,ink,0,-.17,0,.102,.259,.102);ball(knee,ink,0,-.163,0,.08,.23,.087);
    ball(foot,'#513639',0,-.04,.046,.094,.084,.162);ball(foot,'#eddcc8',0,-.098,.049,.097,.03,.165);
    const shoulder=group(body,.225*s,.437,0),elbow=group(shoulder,0,-.266,0);
    ball(shoulder,coat,0,-.119,0,.08,.191,.083);
    ball(elbow,coat,0,-.125,0,.072,.178,.079);
    ball(elbow,skin,0,-.32,0,.063,.099,.063);ball(elbow,skin,-s*.05,-.3,.03,.03,.053,.033);
    if(m.case&&s===1){const bag=group(elbow,0,-.57,0);box(bag,'#713e31',0,0,0,.18,.32,.396);box(bag,ink,0,.183,0,.036,.08,.12)}
    legs.push({hip,knee,foot,s});arms.push({shoulder,elbow,s})
  }
  if(m.glasses)box(head,ink,0,.137,.285,.051,.009,.012);
  if(m.hat){ball(head,m.hat,0,.432,-.015,.323,.199,.292);ball(head,m.hat,0,.347,.018,.345,.062,.304)}
  return (u,t)=>{
    const phase=t*6.4+(a.phase||0),walk=a.end?smooth((1-u)*7):0, surprise=smooth((u-(a.react??.3))*4),gesture=a.gesture?sin(PI*smooth((u-.12)*1.24)):0;
    root.position.fromArray(a.position);if(a.end)root.position.lerp(V(...a.end),u);
    root.rotation.y=(a.yaw||0)+(a.turn||0)*smooth(u*1.6);
    body.position.y=.83+.024*walk*sin(2*phase)+.006*sin(t*3);
    body.rotation.y=.095*sin(phase)*walk;body.rotation.z=.026*sin(phase)*walk;
    head.rotation.set(.025*cos(phase)-.06*surprise,(a.look||0)*smooth(u*2.35)-body.rotation.y*.65,.044*sin(t*2)+.052*gesture);
    for(const {hip,knee,foot,s} of legs){
      hip.rotation.x=s*.47*sin(phase)*walk-.06;knee.rotation.x=.095+Math.max(0,-s*cos(phase))*.62*walk;
      foot.rotation.x=-hip.rotation.x-knee.rotation.x;
    }
    for(const {shoulder,elbow,s} of arms){
      shoulder.rotation.x=-s*.39*sin(phase)*walk-(s===1?gesture*.91:0);
      shoulder.rotation.z=s*(.12+(s===1?gesture*.43:0));
      elbow.rotation.x=-.13-(s===1?gesture*1.31:0)-.16*walk;
    }
    const worry=a.expression==='surprise'?surprise:a.expression==='concern'?.68:0;
    for(const {eye,brow,iris,s} of eyes){
      eye.scale.y=(1+worry*.16)*(1-.98*Math.exp(-Math.pow(((t+(a.phase||0))%2.61-1.22)/.073,2)));
      iris.position.x=.015*Math.sin(t*2)+.012*Math.sign(a.look||0);
      brow.position.y=.237+.037*worry;brow.rotation.z=-s*(.04+worry*.38);
    }
    lip.scale.y=a.expression==='smile'?1.3:.65-worry;open.scale.y=.002+worry*.029;open.visible=worry>.15;lip.visible=!open.visible;
  }
}

function station(g){
  box(g,'#728790',0,-.116,0,20,.23,50);
  for(let i=-9;i<10;i++)box(g,'#526776',0,.001,i*2,16,.003,.014);
  for(const s of [-1,1]){
    box(g,'#ffb53c',s*3.09,.002,0,.108,.004,50);
    box(g,'#15324a',s*5.5,1.3,0,1.7,2.7,45);
    for(let i=-8;i<9;i++){
      const z=2.3*i;
      box(g,'!#fbc985',s*4.64,1.59,z,.05,1.16,1.8);
      box(g,'#de7043',s*4.63,.69,z,.06,.24,2.33);
      box(g,'#245065',s*3.8,2.1,z,.23,4.2,.26);
      box(g,'!#fff0c1',s*3.55,2.62,z,.34,.12,.43);
      box(g,'#234055',s*1.94,4.9,z,5.2,.24,.21).rotation.z=-s*.39;
    }
  }
  box(g,'!#efcca2',0,6.12,0,14,.12,44);
  box(g,'#233c53',0,2.5,-17,13,6,.22);
  for(let i=-4;i<=4;i++)box(g,'!#f9dbaf',i*1.36,2.35,-16.8,1.15,4.25,.04);
  for(let z of [-11,-4,4]){
    text(g,'SALIDAS    ↗   3',0,3.34,z,3.27,.74);
    for(let x of [-1,1])box(g,'#183748',x,4.38,z,.035,1.42,.03);
  }
  for(let z of [-5,1,6]){
    box(g,'#955035',-2.67,.43,z,.59,.11,2.17);
    box(g,'#8e4a35',-2.93,.7,z,.08,.51,2.16);
    for(let k of [-.8,.8])box(g,'#23333c',-2.66,.22,z+k,.34,.4,.1);
  }
}

function concept(scene,m,a){
  const root=group(scene,...a.position),sparks=[];
  if(m.type==='brain'){
    for(const s of [-1,1]){
      const hemi=group(root,s*.382,0,0);
      const shell=new T.SphereGeometry(1,96,60);
      const pos=shell.attributes.position;
      for(let i=0;i<pos.count;i++){
        const x=pos.getX(i),y=pos.getY(i),z=pos.getZ(i);
        const fold=sin(12*x+3*sin(6*z+2*y)+sin(11*y))+cos(14*y+3*sin(8*z+3*x));
        const amp=1-.123*Math.exp(-fold*fold*5);
        pos.setXYZ(i,x*.415*amp,y*.675*amp+.13*z,z*.89*amp);
      }
      shell.computeVertexNormals();mesh(hemi,shell,'#c46778',0,0,0);
      ball(root,'#8e4a68',s*.25,-.438,-.43,.327,.31,.362);
    }
    line(root,[[0,-.96,-.24],[0,-.68,-.32],[0,-.44,-.21]],'#ab5560',.124);
  }
  for(let i=0;i<6;i++){
    const ring=group(root);ring.rotation.set(.36+i*1.03,i*.78,.23*i);
    const color=i%2?'!#f6b960':'!#50dcca',r=.99+i*.05;
    mesh(ring,new T.TorusGeometry(r,.004,6,96),color,0,0,0);
    const spark=ball(ring,color,0,0,0,.033,.033,.033);sparks.push({spark,r});
  }
  let seed=127;
  for(let i=0;i<155;i++){
    const rand=()=>((seed=seed*16807%2147483647)/2147483647-.5)*9;
    ball(scene,i%2?'!#416688':'!#b47754',rand(),rand(),rand()-2,.009,.009,.009)
  }
  return (u,t)=>{
    root.rotation.y=(a.yaw||0)+u*(a.turn||1);
    root.position.y=a.position[1]+.05*sin(t*2);
    sparks.forEach(({spark,r},i)=>spark.position.set(r*cos(t*1.5+i),r*sin(t*1.5+i),0));
  }
}
function overlay(shot){
  const label=shot.label;if(!label)return;
  const canvas=document.createElement('canvas');canvas.width=960;canvas.height=120;
  const c=canvas.getContext('2d');c.font='bold 46px Arial';c.textAlign='center';c.textBaseline='middle';
  const w=Math.min(945,c.measureText(label).width+84);
  c.fillStyle='rgba(10,25,48,.85)';c.beginPath();c.roundRect(480-w/2,16,w,88,44);c.fill();
  c.fillStyle='#ffde9e';c.fillText(label,480,60,875);
  const texture=new T.CanvasTexture(canvas);texture.colorSpace=T.SRGBColorSpace;
  const o=mesh(new T.Group(),new T.PlaneGeometry(1.86,.131),new T.MeshBasicMaterial({map:texture,transparent:true,depthTest:false}),0,.738,-.1);o.renderOrder=2;
  return o;
}

function setup(spec,shot){
  const scene=new T.Scene(),world=spec.worlds[shot.world],light=world.light;
  scene.background=new T.Color(world.sky);scene.fog=new T.FogExp2(world.sky,world.fog);
  scene.add(new T.HemisphereLight(light.sky,light.ground,light.ambient));
  const key=place(scene,new T.DirectionalLight(light.key,light.power),...light.direction);
  key.castShadow=true;key.shadow.mapSize.set(1024,1024);key.shadow.normalBias=.012;
  Object.assign(key.shadow.camera,{left:-5,right:5,bottom:-5,top:5,near:.1,far:30});key.shadow.camera.updateProjectionMatrix();
  place(scene,new T.DirectionalLight(light.rim,3.8),-2,2,-4);
  if(world.type==='station')station(scene);
  const updates=shot.cast.map(a=>{
    const m=spec.models[a.model];
    if(m.type!=='human')return concept(scene,m,a);
    const update=human(scene,m,a);
    if(!a.echo)return update;
    const ring=mesh(scene,new T.TorusGeometry(.411,.012,6,68),'!#ffbe53',0,0,0);
    return (u,t)=>{
      update(u,t);
      ring.position.fromArray(a.position);
      if(a.end)ring.position.lerp(V(...a.end),u);
      ring.position.y+=1.64*(m.size||1);ring.position.z-=.19;
      ring.scale.setScalar(.91+.074*sin(t*4));ring.rotation.y=.27*sin(t*4)
    };
  });
  return {scene,updates};
}
export function init(spec,w,h){
  const renderer=new T.WebGLRenderer({antialias:false,preserveDrawingBuffer:true,powerPreference:'high-performance'});
  renderer.setSize(w,h);renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFShadowMap;
  const target=new T.WebGLRenderTarget(w,h,{depthTexture:new T.DepthTexture(w,h),samples:2});
  const camera=new T.PerspectiveCamera(42,w/h,.05,55),pass=new T.Scene(),ortho=new T.OrthographicCamera(-1,1,1,-1,0,1);
  const params={color:{value:target.texture},depth:{value:target.depthTexture},focus:{value:3},blur:{value:.005},effect:{value:0}};
  pass.add(new T.Mesh(new T.PlaneGeometry(2,2),new T.ShaderMaterial({uniforms:params,
  vertexShader:'varying vec2 p;void main(){p=uv;gl_Position=vec4(position.xy,0.,1.);}',
  fragmentShader:`varying vec2 p;uniform sampler2D color,depth;uniform float focus,blur,effect;
  void main(){
    float z=texture2D(depth,p).x;float dist=2.75/(55.-z*54.95);
    float r=blur*min(1.,abs(1.-focus/dist)*1.45);
    vec3 col=texture2D(color,p).rgb;
    for(int i=1;i<=12;i++){float a=float(i)*2.39996;col+=texture2D(color,p+r*sqrt(float(i)/12.)*vec2(cos(a),sin(a)*.5625)).rgb;}
    col/=13.;col*=1.-.68*dot(p-.5,p-.5);
    col=mix(col,vec3(.99,.74,.38),effect*.82);
    gl_FragColor=vec4(col,1.);
    #include <colorspace_fragment>
  }` })));
  let current,active,badge;
  window.draw=t=>{
    let local=t,shot=spec.shots[0];
    for(const s of spec.shots){shot=s;if(local<s.seconds-1e-6)break;local-=s.seconds}
    if(shot!==current){
      if(active)active.scene.traverse(o=>{if(o.geometry&&o.geometry!==cube&&o.geometry!==sphere)o.geometry.dispose();if(o.material?.map){o.material.map.dispose();o.material.dispose()}});
      if(badge){pass.remove(badge);badge.geometry.dispose();badge.material.map.dispose();badge.material.dispose()}
      badge=overlay(shot);if(badge)pass.add(badge);
      active=setup(spec,shot);current=shot;
    }
    const u=clamp(local/shot.seconds),keys=shot.camera;
    let j=keys.findIndex(k=>k.at>u);if(j<0)j=keys.length;
    const a=keys[j-1],b=keys[j]||a,v=a===b?0:(u-a.at)/(b.at-a.at);
    camera.position.fromArray(a.eye).lerp(V(...b.eye),v);
    const look=V(...a.look).lerp(V(...b.look),v);
    camera.fov=shot.fov||42;camera.updateProjectionMatrix();camera.lookAt(look);
    const d=camera.position.distanceTo(look);params.focus.value=T.MathUtils.lerp(a.focus??d,b.focus??d,v);
    params.blur.value=shot.blur??.005;
    params.effect.value=Math.max(shot.flashIn?1-smooth(local/.24):0,shot.flashOut?smooth(1-(shot.seconds-local)/.25):0);
    for(const update of active.updates)update(u,t);
    renderer.setRenderTarget(target);renderer.render(active.scene,camera);
    renderer.setRenderTarget(null);renderer.render(pass,ortho);
    return renderer.domElement.toDataURL('image/jpeg',.965);
  };
  const gl=renderer.getContext(),info=gl.getExtension('WEBGL_debug_renderer_info');
  return info?gl.getParameter(info.UNMASKED_RENDERER_WEBGL):'WebGL2';
}

