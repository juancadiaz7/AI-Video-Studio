'use strict';
const {StudioError}=require('../core/errors');

const norm=value=>String(value).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const ALIASES={
  environments:{bano:'bathroom',banio:'bathroom',pasillo:'hall',rellano:'landing',laboratorio:'laboratory',
    biblioteca:'library',parque:'park',taller:'workshop',museo:'museum',escritorio:'desk',negro:'blackout'},
  objects:{espejo:'mirror',telefono:'mobile',movil:'mobile',reloj:'clock',libro:'book',cuaderno:'notebook',
    martillo:'hammer',sabana:'sheet',fotografia:'photo',ventana:'window',mesa:'table',puerta:'door'},
  characters:{},
};
const colorFor=name=>/ambulanc|bus|autobus|coche|carro|tren|metro/.test(name)?'#5B7086':
  /mapa|plano|cruce|calle/.test(name)?'#6B8DAA':/semafor|signal/.test(name)?'#35434A':'#647B91';
const shapeFor=(name,kind)=>kind==='environments'?/interior|control|sala|habitacion/.test(name)?'room':'landscape':
  /mapa|interrogante|pregunta|punto|escudo/.test(name)?'symbol':
  /reloj|cronometro/.test(name)?'clock':/libro|cuaderno/.test(name)?'book':
  /caja|regulador/.test(name)?'box':/puerta/.test(name)?'door':'device';

const element=(type,x,y,width,height,fill,stroke='#17263D',strokeWidth=.012,opacity=1)=>
  ({type,x,y,width,height,fill,stroke,strokeWidth,opacity});
function elementsFor(resource){
  const name=norm(resource.id+' '+resource.description),ink='#17263D',a=resource.color.toUpperCase();
  const rect=(x,y,w,h,fill=a)=>element('rect',x,y,w,h,fill,ink);
  const line=(x,y,w,h)=>element('line',x,y,w,h,'none',ink,.015);
  const circle=(x,y,r,fill=a)=>element('circle',x,y,r*2,r*2,fill,ink);
  if(resource.kind==='environments'){
    if(/mapa|map|plano/.test(name))return [rect(0,0,1,1,'#DDE9E9'),
      line(.1,.18,.8,.54),line(.12,.7,.76,-.48),line(.36,.1,.25,.77),
      circle(.29,.33,.017,'#D99768'),circle(.55,.53,.017,'#D99768'),circle(.74,.37,.017,'#D99768')]
      .filter(e=>e.width>=0&&e.height>=0);
    if(/metro|tunel|subterr/.test(name))return [rect(0,0,1,1,'#BECED3'),rect(0,.52,1,.48,'#34445A'),
      rect(.08,.15,.84,.12,'#63798D'),rect(.12,.68,.76,.16,'#748B9A'),
      circle(.25,.87,.045,'#273954'),circle(.75,.87,.045,'#273954')];
    if(/cruce|calle|street|intersection/.test(name))return [rect(0,0,1,1,'#B8C9CD'),
      rect(.22,.1,.56,.8,'#5A6978'),rect(.05,.4,.9,.2,'#5A6978'),
      rect(.23,.44,.12,.025,'#F1EBD7'),rect(.51,.44,.12,.025,'#F1EBD7')];
    return [];
  }
  if(/ambulanc|autobus|\bbus\b|coche|carro|tren|metro/.test(name))return [
    rect(.06,.38,.88,.34),rect(.2,.25,.55,.18,'#DCE9EE'),
    circle(.24,.76,.075,'#273954'),circle(.76,.76,.075,'#273954'),
    ...(/ambulanc/.test(name)?[rect(.43,.43,.14,.05,'#C75C52'),rect(.48,.38,.05,.15,'#C75C52')]:[])];
  if(/semafor|traffic-light|signal/.test(name))return [rect(.4,.1,.2,.77,'#35434A'),
    circle(.5,.27,.055,'#C75C52'),circle(.5,.47,.055,'#D9B382'),circle(.5,.67,.055,'#66D9CC')];
  if(/mapa|map|plano/.test(name))return [rect(.08,.12,.84,.76,'#E1E9E4'),
    line(.2,.25,.55,.45),line(.22,.64,.56,-.3),circle(.4,.39,.025,'#D99768')].filter(e=>e.height>=0);
  if(/puntos|dots|nodes|intersecciones|cruces/.test(name))return [
    line(.2,.3,.56,.14),line(.22,.62,.48,.06),
    circle(.2,.3,.04,a),circle(.48,.37,.04,a),circle(.76,.44,.04,a),
    circle(.22,.62,.04,a),circle(.7,.68,.04,a)];
  if(/escudo|shield|proteccion/.test(name))return [rect(.26,.17,.48,.63,a),
    rect(.43,.29,.14,.38,'#DCE9EE'),rect(.33,.41,.34,.12,'#DCE9EE')];
  if(/interrogante|question|pregunta/.test(name))return [circle(.5,.3,.13,a),
    line(.61,.3,-.08,.14),line(.53,.44,0,.2),circle(.53,.74,.025,ink)].filter(e=>e.width>=0&&e.height>=0);
  if(/calculadora|calculator/.test(name))return [rect(.2,.08,.6,.84,a),rect(.29,.18,.42,.13,'#DCE9EE'),
    ...[.38,.52,.66].flatMap(y=>[.33,.5,.67].map(x=>circle(x,y,.035,'#E9E4D7')))];
  if(/silbato|whistle/.test(name))return [rect(.17,.37,.65,.25,a),circle(.37,.5,.09,'#DCE9EE'),
    rect(.68,.4,.18,.16,'#DCE9EE')];
  return [];
}

function resolve(direction,catalog){
  const copy=structuredClone(direction),decisions=[],resources=[...copy.resources],byId=new Map(resources.map(r=>[r.id,r]));
  const buckets=catalog.data;
  const infer=(raw,kind,source)=>{
    const id=source?`${raw}-${kind==='environments'?'scene':'visual'}`:raw;
    const key=norm(raw),resource={id,kind,
      description:source?`${source.description} Visual ${kind==='environments'?'de escenario':'de objeto'} del mismo concepto.`:
        `Representación gráfica local y esquemática de ${raw.replace(/-/g,' ')}.`,
      shape:shapeFor(key,kind),color:source?.color??colorFor(key),format:'svg'};
    resource.description=resource.description.slice(0,240);
    resources.push(resource);byId.set(id,resource);
    decisions.push({code:source?'RESOURCE_KIND_ADAPTED':'RESOURCE_GENERATED',from:raw,to:id,kind,format:'svg'});
    return id;
  };
  const choose=(raw,kind)=>{
    if(buckets[kind]?.[raw]||byId.get(raw)?.kind===kind)return raw;
    const key=norm(raw),alias=ALIASES[kind]?.[key];
    if(alias&&buckets[kind]?.[alias]){decisions.push({code:'RESOURCE_ALIAS',from:raw,to:alias,kind});return alias;}
    const normalized=[...Object.keys(buckets[kind]??{}),...resources.filter(r=>r.kind===kind).map(r=>r.id)]
      .filter(candidate=>norm(candidate)===key);
    if(normalized.length===1){decisions.push({code:'RESOURCE_ALIAS',from:raw,to:normalized[0],kind});return normalized[0];}
    if(normalized.length>1)throw new StudioError('DECLARATIVE_RESOURCE','Ambiguous resource alias '+raw);
    const other=byId.get(raw);
    return infer(raw,kind,other&&other.kind!==kind?other:null);
  };
  for(const scene of copy.scenes){
    const characterMap=new Map(scene.characters.map(raw=>[raw,choose(raw,'characters')]));
    const objectMap=new Map(scene.objects.map(raw=>[raw,choose(raw,'objects')]));
    scene.environment=choose(scene.environment,'environments');
    scene.characters=scene.characters.map(raw=>characterMap.get(raw));
    scene.objects=scene.objects.map(raw=>objectMap.get(raw));
    for(const beat of scene.beats){
      beat.target=characterMap.get(beat.target)??objectMap.get(beat.target)??beat.target;
      if(beat.object)beat.object=objectMap.get(beat.object)??beat.object;
      if(beat.recipient)beat.recipient=characterMap.get(beat.recipient)??beat.recipient;
      if(scene.objects.includes(beat.target)&&['stand','think','point','wave','shrug','talk','express'].includes(beat.action)){
        const from=beat.action;beat.action='pulse';
        decisions.push({code:'OBJECT_ACTION_FALLBACK',scene:scene.id,target:beat.target,from,to:'pulse'});
      }
    }
  }
  copy.resources=resources;
  return {direction:copy,decisions};
}
module.exports={resolve,elementsFor};
