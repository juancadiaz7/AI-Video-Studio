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
  if(a.phone){
    const mobile=group(body,.299,.318,.378);
    mobile.rotation.x=-.17;
    box(mobile,'#121622',0,0,0,.135,.243,.023);
    box(mobile,'!#86bcbe',0,0,-.013,.126,.224,.005);
    ball(mobile,'#506676',.035,.089,.015,.017,.017,.006);
    place(mobile,new T.PointLight('#80eaff',.38,1.3),0,.072,-.07);
  }
  if(m.hat){ball(head,m.hat,0,.432,-.015,.323,.199,.292);ball(head,m.hat,0,.347,.018,.345,.062,.304)}
  return (u,t)=>{
    const phase=t*6.4+(a.phase||0),walk=a.end?smooth((1-u)*7):0, surprise=smooth((u-(a.react??.3))*4),gesture=a.gesture?sin(PI*smooth((u-.12)*1.24)):0;
    root.position.fromArray(a.position);if(a.end)root.position.lerp(V(...a.end),u);
    root.rotation.y=(a.yaw||0)+(a.turn||0)*smooth(u*1.6);
    if(a.sleep)root.rotation.x=-PI/2;
    body.position.y=.83+.024*walk*sin(2*phase)+.006*sin(t*3);
    body.rotation.y=.095*sin(phase)*walk;body.rotation.z=.026*sin(phase)*walk;
    head.rotation.set((a.phone ? .24 : 0)+.025*cos(phase)-.06*surprise,(a.look||0)*smooth(u*2.35)-body.rotation.y*.65,.044*sin(t*2)+.052*gesture);
    for(const {hip,knee,foot,s} of legs){
      hip.rotation.x=s*.47*sin(phase)*walk-.06;knee.rotation.x=.095+Math.max(0,-s*cos(phase))*.62*walk;
      foot.rotation.x=-hip.rotation.x-knee.rotation.x;
    }
    for(const {shoulder,elbow,s} of arms){
      shoulder.rotation.x=-s*.39*sin(phase)*walk-(s===1?gesture*.91:0);
      shoulder.rotation.z=s*(.12+(s===1?gesture*.43:0));
      if(s===1&&a.pet){shoulder.rotation.set(-.946+.065*sin(t*7),0,.217);elbow.rotation.x=-.59+.116*sin(t*7);continue}
      if(s===1&&a.phone){shoulder.rotation.set(-.35,0,.145);elbow.rotation.x=-1.64;continue}
      elbow.rotation.x=-.13-(s===1?gesture*1.31:0)-.16*walk;
    }
    const worry=a.expression==='surprise'?surprise:a.expression==='concern'?.68:0;
    for(const {eye,brow,iris,s} of eyes){
      eye.scale.y=(1+worry*.16)*(1-.98*Math.exp(-Math.pow(((t+(a.phase||0))%2.61-1.22)/.073,2)));
      if(a.sleep)eye.scale.y=.035;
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

// Jointed quadruped. Positive local Z points towards the muzzle.
function dog(scene,m,a){
  const root=group(scene),chest=group(root,0,.47,0),neck=group(chest,0,.145,.303);
  const fur=m.fur,mask=m.mask,cream=m.chest,black='#16131b',legs=[],eyes=[],ears=[];
  root.scale.setScalar(m.size||1);
  ball(chest,fur,0,.012,0,.204,.223,.43);
  ball(chest,mask,0,.12,-.055,.186,.131,.34);
  ball(chest,cream,0,-.013,.248,.18,.229,.197);
  ball(chest,fur,0,.139,.25,.185,.242,.184);
  ball(neck,'#bd2934',0,.013,.025,.201,.068,.188);
  ball(neck,'#edac3a',0,-.05,.216,.038,.049,.014);
  const skull=group(neck,0,.18,.048);
  ball(skull,fur,0,.02,0,.226,.215,.209);
  ball(skull,mask,0,.076,-.023,.21,.176,.184);
  const jaw=group(skull,0,-.074,.133);
  ball(jaw,black,0,-.026,.091,.11,.041,.134);
  ball(jaw,cream,0,-.055,.096,.107,.041,.124);
  ball(skull,cream,0,-.017,.204,.138,.093,.15);
  ball(skull,black,0,.004,.334,.084,.052,.04);
  ball(skull,'#6d6573',-.025,.031,.363,.029,.006,.007);
  for(const s of [-1,1]){
    const ear=group(skull,.135*s,.156,-.02);ears.push({ear,s});
    const shell=mesh(ear,new T.ConeGeometry(.114,.27,16),mask,0,.097,0);shell.scale.z=.63;
    const inside=mesh(ear,new T.ConeGeometry(.074,.21,16),'#9d564f',0,.09,.03);inside.scale.z=.62;
    ball(skull,fur,.114*s,.03,.127,.096,.117,.072);
    const eye=group(skull,.112*s,.05,.191);eyes.push(eye);
    ball(eye,'#f1ac44',0,0,0,.041,.048,.025);ball(eye,black,0,0,.016,.03,.04,.019);
    ball(eye,'!#fff1c8',-.009,.013,.033,.009,.01,.006);
    ball(skull,cream,.115*s,.122,.163,.043,.015,.022).rotation.z=s*.28;
    const fang=mesh(skull,new T.ConeGeometry(.014,.047,8),'#fff4cd',s*.074,-.105,.272);fang.rotation.z=PI;
    for(const f of [-1,1]){
      const thigh=group(root,s*.13,.47,.262*f),shin=group(thigh,0,-.201,.012*f);
      ball(thigh,fur,0,-.069,0,.086,.205,f===1?.085:.12);
      ball(shin,fur,0,-.086,0,.055,.147,.058);
      ball(shin,cream,0,-.178,0,.056,.074,.056);
      const paw=group(shin,0,-.217,0);ball(paw,cream,0,0,.027,.063,.05,.096);
      legs.push({thigh,shin,paw,s,f});
    }
  }
  const tail=group(chest,0,.081,-.324);
  line(tail,[[0,0,0],[0,.055,-.125],[0,.176,-.29],[0,.17,-.37]],fur,.048);
  ball(tail,cream,0,.165,-.384,.049,.046,.078);
  return (u,t)=>{
    const moving=a.end?1:0,back=a.motion==='back',growl=a.motion==='bark'?Math.max(0,sin(u*PI*4)):a.motion==='growl'?(.5+.5*smooth(u*7)):0;
    const stride=(back?-1:1)*PI*2*u*(a.steps||3),shiver=growl*sin(t*66);
    root.position.fromArray(a.position);if(a.end)root.position.lerp(V(...a.end),u);
    root.rotation.y=(a.yaw||0)+(a.turn||0)*smooth(u);
    chest.position.y=.47+.009*sin(t*4)+.016*moving*sin(2*stride)-.03*growl;
    neck.rotation.set((a.pitch??-.14)+.008*shiver+.039*sin(t*3),(a.look||0)*smooth(u*2.15),.13*sin(PI*u));
    jaw.rotation.x=.06+growl*.35+shiver*.075;
    tail.rotation.set(-.36-.61*growl,.46*sin(t*4)*(1-growl),0);
    for(const {ear,s} of ears)ear.rotation.set(-.12-.56*growl+.074*sin(t*7+s),0,-s*.29);
    for(const eye of eyes)eye.scale.y=1-.92*Math.exp(-Math.pow((t%3.1-2.22)/.055,2))-.14*growl;
    for(const {thigh,shin,paw,s,f} of legs){
      if(a.motion==='scratch'&&f===1&&s===1){thigh.rotation.x=-1.05-.48*sin(22*t);shin.rotation.x=.42;continue}
      const p=stride+(s*f<0?PI:0)+(f<0?.46:0);
      thigh.rotation.x=moving*.44*sin(p)-.08*f;
      shin.rotation.x=.12*f+moving*Math.max(0,cos(p))*.49;
      paw.rotation.x=-thigh.rotation.x-shin.rotation.x;
      thigh.position.y=.47-.043*moving*Math.pow(sin(p),2);
    }
  };
}

function silhouette(scene,m,a){
  const r=group(scene),coat='#080b17',head=group(r,0,2.035,0);
  ball(r,coat,0,1.3,0,.299,.725,.173);
  ball(head,coat,0,.105,0,.16,.265,.17);
  for(const s of [-1,1]){
    ball(r,coat,s*.132,.47,0,.097,.526,.104);
    ball(r,coat,s*.304,1.264,0,.077,.665,.089).rotation.z=.064*s;
    ball(head,'!#a2babf',.061*s,.128,.16,.013,.005,.006);
  }
  return (u,t)=>{
    r.position.fromArray(a.position);if(a.end)r.position.lerp(V(...a.end),smooth(u));
    r.rotation.y=a.yaw||0;head.rotation.z=(a.tilt||0)*smooth(u*1.7)+.012*sin(t);
    r.visible=u>=(a.appear??0)&&u<(a.vanish??1.01);
  };
}

function lounge(scene,world,shot){
  const timber='#694436',wall='#314154';
  box(scene,'#6b4a3e',0,-.08,0,11,.16,12);
  for(let i=-12;i<=12;i++)box(scene,'#2d2530',i*.43,.001,0,.009,.003,12);
  box(scene,'#25344a',0,.016,.38,4.4,.03,3.54);
  for(let i of [-1,1])box(scene,'#886855',i*2.08,.034,.38,.032,.006,3.38);
  box(scene,wall,-2.43,1.9,-3.75,5.9,3.8,.15);
  box(scene,wall,3.74,1.9,-3.75,3.4,3.8,.15);
  box(scene,wall,1.28,3.22,-3.75,1.55,1.2,.15);
  box(scene,'#060915',1.22,1.42,-5.22,5,3,.14);
  for(const x of [.5,2.04])box(scene,timber,x,1.34,-3.62,.12,2.68,.22);
  box(scene,timber,1.27,2.64,-3.62,1.65,.14,.22);
  const door=group(scene,2.02,0,-3.61);
  box(door,'#533843',-.718,1.3,0,1.44,2.6,.096);
  for(let y of [.65,1.88])box(door,'#462c39',-.727,y,.054,1.212,1.06,.04);
  ball(door,'#edab54',-1.26,1.11,.129,.072,.072,.079);
  for(let s of [-1,1]){
    box(scene,wall,4.4*s,1.84,0,.14,3.7,10);
    box(scene,'#17192a',-2.94*s,1.88,-3.59,1.6,1.88,.08);
    for(let i of [-1,1])for(let j of [-1,1])box(scene,'!#46779a',-2.94*s+i*.39,1.88+j*.455,-3.53,.73,.85,.032);
  }
  if(shot.bedroom){
    box(scene,'#302638',0,.31,-.62,2.13,.6,3.04);
    box(scene,'#d7c4c0',0,.632,-.62,2.1,.18,2.94);
    box(scene,'#4d353d',0,.89,-2.14,2.25,1.64,.18);
    ball(scene,'#e7d4be',.05,.82,-1.47,.72,.153,.422);
    ball(scene,'#274658',0,1.019,.044,1.14,.38,1.154);
    for(const x of [-1.4,1.4])box(scene,timber,x,.37,-1.67,.57,.74,.72);
  }
  const sofa=group(scene,-1.84,0,-1.44);sofa.rotation.y=.33;sofa.visible=!shot.bedroom;
  box(sofa,'#1b2434',0,.244,0,2.54,.35,.947);
  for(let s of [-1,1]){
    ball(sofa,'#376069',.587*s,.423,0,.69,.172,.58);
    ball(sofa,'#254952',.58*s,.77,-.39,.721,.572,.207);
    ball(sofa,'#274958',1.224*s,.56,.05,.17,.341,.539);
    ball(sofa,s>0?'#be6745':'#e0ad76',s*.854,.788,-.093,.296,.296,.112).rotation.z=s*.38;
  }
  for(const x of (shot.bedroom?[-1.42,1.42]:[-.57,3.3])){
    box(scene,timber,x,.78,-2.13,.052,1.56,.052);
    ball(scene,timber,x,.057,-2.13,.26,.05,.26);
    mesh(scene,new T.CylinderGeometry(.21,.341,.409,28),'!#ffa45e',x,1.655,-2.13);
  }
  const lamp=place(scene,new T.PointLight('#ff8844',6.9,5),shot.bedroom?-1.42:-.57,1.47,-1.83);
  const tv=group(scene,2.69,0,-1.16);tv.rotation.y=-.95;tv.visible=!shot.bedroom;
  box(tv,timber,0,.29,0,2,.56,.68);
  box(tv,'#080e19',0,1.21,0,1.91,1.14,.135);
  box(tv,'!#597fa2',0,1.21,.074,1.8,1.035,.015);
  const glow=place(scene,new T.PointLight('#5aafff',9,5),1.68,1.6,-.09);
  return (u,t)=>{
    door.rotation.y=(shot.door??.21)+(shot.open||0)*smooth(u*1.6);
    lamp.intensity=shot.flicker&&u>.34&&u<.68?Math.max(.1,6*sin(t*47)):6.9;
    glow.intensity=6+1.84*sin(t*9);
  };
}

// Map the current security camera feed onto a physical handset.
function monitor(feed,notification){
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(38,9/16,.01,8);
  scene.background=new T.Color('#070f1c');
  const root=group(scene);camera.position.z=2;
  scene.add(new T.HemisphereLight('#cfebff','#70463d',2.2));
  place(scene,new T.DirectionalLight('#73bfff',2),-1,2,2);
  box(root,'#435467',0,0,0,.68,1.27,.064);
  box(root,'#050813',0,0,.03,.663,1.249,.048);
  mesh(root,new T.PlaneGeometry(.61,1.084),new T.MeshBasicMaterial({map:feed,color:'#a2e3dc'}),0,0,.059);
  box(root,'#757883',.345,.24,0,.019,.168,.03);
  ball(root,'#875145',-.338,-.28,-.05,.096,.31,.123).rotation.z=.095;
  for(let i=0;i<3;i++)ball(root,'#a4674e',.334,-.15-.105*i,-.041,.051,.056,.079);
  const c=document.createElement('canvas');c.width=540;c.height=960;
  const ctx=c.getContext('2d');ctx.fillStyle='rgba(0,12,24,.75)';ctx.fillRect(0,0,540,95);ctx.fillRect(0,886,540,74);
  ctx.font='bold 30px Arial';ctx.fillStyle='#ff4752';ctx.fillText('● REC',26,60);ctx.fillStyle='white';ctx.fillText('SALÓN   /   01',296,60);ctx.font='bold 27px monospace';ctx.fillText('EN DIRECTO',25,935);
  ctx.fillStyle='#8de5cc';ctx.fillText('03:17',413,935);
  for(let y=97;y<886;y+=5){ctx.fillStyle='rgba(0,4,12,.12)';ctx.fillRect(0,y,540,2)}
  if(notification){
    ctx.fillStyle='#192837';ctx.fillRect(12,172,516,196);ctx.fillStyle='#ff7467';ctx.font='bold 30px Arial';ctx.fillText('⚠  ALERTA   /   03:17',36,219);
    ctx.fillStyle='white';ctx.font='bold 37px Arial';ctx.fillText('Movimiento detectado',36,280,452);ctx.fillText('en el dormitorio',36,325);
  }
  const ui=new T.CanvasTexture(c);ui.colorSpace=T.SRGBColorSpace;
  mesh(root,new T.PlaneGeometry(.61,1.084),new T.MeshBasicMaterial({map:ui,transparent:true}),0,0,.061);
  box(root,'#666977',0,.579,.06,.12,.012,.008);
  return {scene,camera,move(t){root.rotation.set(.03*sin(5*t),.081*cos(3*t),.028*sin(3*t));root.position.y=.008*sin(6*t)}};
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
    if(m.type==='dog')return dog(scene,m,a);
    if(m.type==='silhouette')return silhouette(scene,m,a);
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
  if(world.type==='lounge')updates.push(lounge(scene,world,shot));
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
  let current,active,badge,phone,alertPhone;
  const feed=new T.WebGLRenderTarget(w,h);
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
    if(shot.monitor){
      const device=shot.alert?(alertPhone??=monitor(feed.texture,true)):(phone??=monitor(feed.texture,false));device.move(t);
      renderer.setRenderTarget(feed);renderer.render(pass,ortho);
      renderer.setRenderTarget(null);renderer.render(device.scene,device.camera);
    }else{renderer.setRenderTarget(null);renderer.render(pass,ortho)}
    return renderer.domElement.toDataURL('image/jpeg',.965);
  };
  const gl=renderer.getContext(),info=gl.getExtension('WEBGL_debug_renderer_info');
  return info?gl.getParameter(info.UNMASKED_RENDERER_WEBGL):'WebGL2';
}

