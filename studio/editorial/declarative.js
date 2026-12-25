'use strict';
const {StudioError}=require('../core/errors');
const {tokens}=require('../catalog/compiler');
const {preflight}=require('../catalog/preflight');
const {hashValue}=require('../core/fsx');
const {elementsFor}=require('./declarative-resources');

const id={type:'string',pattern:'^[a-z][a-z0-9-]{0,47}$'};
const string={type:'string',minLength:1,maxLength:240};
const item=(properties,required=Object.keys(properties))=>({type:'object',additionalProperties:false,properties,required});
const list=(items,maxItems)=>({type:'array',items,maxItems});
const SCHEMA=item({
  scenes:list(item({
    id,startQuote:string,environment:id,
    characters:list(id,4),objects:list(id,12),
    beats:list(item({quote:string,target:id,action:{type:'string',enum:['raise','twist','stand','wave','point','think','shrug','express','talk','walk','move','rotate','pulse','reveal','hide','take','place','give']},emotion:{type:['string','null']},
      object:{type:['string','null']},recipient:{type:['string','null']},
      intent:string,camera:{type:'string',enum:['wide','medium','pair','closeup','detail','eyes','portrait']}},['quote','target','action','emotion','intent','camera']),8),
  }),20),
  resources:list(item({id,kind:{type:'string',enum:['characters','objects','environments']},description:string,
    shape:{type:'string',enum:['book','bottle','box','clock','door','device','furniture','landscape','plant','room','symbol']},
    color:{type:'string',pattern:'^#[0-9A-Fa-f]{6}$'},format:{type:'string',enum:['svg','png']}}),16),
});

function exact(words,quote,from=0,to=words.length) {
  const normalize=x=>String(x).normalize('NFC').toLowerCase().replace(/^[«“"'¿¡.,!?]+|[»”"'.,!?]+$/gu,'');
  const phrase=tokens(quote).map(normalize),at=[];
  for(let i=from;i+phrase.length<=to;i++)if(phrase.every((w,j)=>w===normalize(words[i+j])))at.push(i);
  if(at.length!==1)throw new StudioError('DECLARATIVE_QUOTE','Narration quote is absent or ambiguous: '+quote);
  return at[0];
}
function inventoryFor(direction,catalog) {
  const seen=new Set(),out=[];
  const known=kind=>kind==='characters'?'characters':kind==='environments'?'environments':'objects';
  for(const r of direction.resources) {
    if(seen.has(r.id))throw new StudioError('DECLARATIVE_RESOURCE','Duplicate resource '+r.id);
    seen.add(r.id);
    if(catalog.data[known(r.kind)][r.id])continue;
    if(r.format==='png'&&r.kind==='characters')throw new StudioError('DECLARATIVE_RESOURCE','Characters require the articulated rig.');
    const color=r.color.toUpperCase();
    out.push({kind:r.kind,id:r.id,description:r.description,shape:r.shape,palette:[color,'#273954','#F6B18C'],
      height:r.kind==='environments'?400:r.kind==='characters'?248:110,set:r.kind==='environments',
      assetFormat:r.format,imagePrompt:r.format==='png'?'Minimal 2D cartoon, flat colors, defined contours. '+r.description:'',
      transparent:r.kind==='objects',
      anchor:{x:.5,y:1},elements:elementsFor(r)});
  }
  return {resources:out};
}
function compile(direction,{narrative,catalog,pauses=[],id:projectId,continuity=null}) {
  const words=tokens(narrative.narration), starts=direction.scenes.map(s=>exact(words,s.startQuote));
  if(starts[0]!==0||starts.some((s,i)=>i&&s<=starts[i-1]))
    throw new StudioError('DECLARATIVE_SCENES','Scene quotes must partition the narration in order.');
  const sceneRanges=starts.map((start,i)=>[start,starts[i+1]??words.length]);
  const scenes=direction.scenes.map((src,i)=>{
    const [fromWord,toWord]=sceneRanges[i],end=toWord-fromWord;
    if(!catalog.data.environments[src.environment])throw new StudioError('DECLARATIVE_RESOURCE','Unknown environment '+src.environment);
    const actors=src.characters.map((name,j)=>{
      if(!catalog.data.characters[name])throw new StudioError('DECLARATIVE_RESOURCE','Unknown character '+name);
      const previous=continuity?.previous;
      const outfit=previous?.characters?.includes(name)&&previous.outfits?.length===1&&
        catalog.data.outfits[previous.outfits[0]]?previous.outfits[0]:'casual';
      const count=src.characters.length;
      const x=count===1?.36:.18+j*(.64/(count-1));
      return {id:name,resource:name,x,y:.65,scale:1.05,
        facing:j?'left':'right',pose:'stand',expression:'neutral',outfit,pallor:null};
    });
    const objects=src.objects.map((name,j)=>{
      const resource=catalog.data.objects[name];
      if(!resource)throw new StudioError('DECLARATIVE_RESOURCE','Unknown object '+name);
      const wall=Boolean(resource.window)||Boolean(resource.set&&resource.base==null&&!resource.surface);
      const scale=wall?1.04:.75;
      const x=wall?.68:.44+j*(src.objects.length===1?0:.4/(src.objects.length-1));
      const base=resource.base??1;
      const y=wall?.43:.65-(base-.5)*resource.height*scale*2/1920;
      return {id:name,resource:name,x,y,scale,rotation:0,layer:'mid',support:wall?'wall':'floor',metaphor:null};
    });
    if(!src.beats.length)throw new StudioError('DECLARATIVE_COVERAGE','Every scene needs observable beats.');
    const anchors=src.beats.map(b=>exact(words,b.quote,fromWord,toWord));
    if(anchors.some((a,j)=>j&&a<=anchors[j-1]))throw new StudioError('DECLARATIVE_BEATS','Beats must follow narration order.');
    const actions=[],shots=[];
    for(let j=0;j<src.beats.length;j++){
      const beat=src.beats[j],at=anchors[j],next=anchors[j+1]??toWord;
      const actor=actors.find(a=>a.id===beat.target),object=objects.find(o=>o.id===beat.target);
      if(!actor&&!object)throw new StudioError('DECLARATIVE_TARGET','Unknown target '+beat.target);
      const cap=catalog.data.actions[beat.action];
      if(!cap||cap.target!=='any'&&cap.target!==(actor?'character':'object'))
        throw new StudioError('DECLARATIVE_ACTION','Action cannot target '+beat.target);
      const prop=beat.object&&objects.find(o=>o.id===beat.object);
      if(['take','place','give'].includes(beat.action)&&(!actor||!prop||beat.action==='give'&&
        (!beat.recipient||beat.recipient===beat.target||!actors.some(a=>a.id===beat.recipient))))
        throw new StudioError('DECLARATIVE_INTERACTION','Interaction needs a present actor, object and valid recipient.');
      const params=beat.action==='express'?{expression:beat.emotion??'neutral'}:
        beat.action==='take'?{object:prop.id,hand:'front'}:
        beat.action==='place'?{object:prop.id,hand:'front',x:prop.x,y:prop.y}:
        beat.action==='give'?{object:prop.id,hand:'front',to:beat.recipient}:
        ['walk','move'].includes(beat.action)?{x:Math.min(.88,(actor??object).x+.08),y:(actor??object).y}:
        beat.action==='rotate'?{angle:12}:beat.action==='pulse'?{scale:1.08}:{};
      if(params.expression&&!catalog.data.expressions.includes(params.expression))throw new StudioError('DECLARATIVE_EXPRESSION','Unknown expression');
      actions.push({id:'a'+j,target:beat.target,action:beat.action,when:{word:at,edge:'start',offset:0},
        duration:.22,params,purpose:'illustrate',intent:beat.intent.slice(0,160),illustrates:{fromWord:at,toWord:Math.min(next,at+14)}});
      const shotFrom=j?at:fromWord,shotTo=next;
      const type=actor
        ? beat.camera==='detail'?'closeup':beat.camera==='pair'&&actors.length<2&&!objects.length?'medium':beat.camera
        : ['portrait','eyes','closeup'].includes(beat.camera)?'detail':beat.camera==='pair'&&actors.length<2?'medium':beat.camera;
      if(shotTo>shotFrom)shots.push({id:'sh'+j,fromWord:shotFrom,toWord:shotTo,type,angle:'level',
        move:shotTo-shotFrom>24?'push':'hold',transition:'cut',focus:[beat.target],purpose:beat.intent.slice(0,140)});
    }
    for(let j=shots.length-1;j>=0;j--)if(shots.length>1&&shots[j].toWord-shots[j].fromWord<3){
      if(j){shots[j-1].toWord=shots[j].toWord;shots.splice(j,1);}
      else{shots[1].fromWord=shots[0].fromWord;shots.splice(0,1);}
    }
    for(const actor of actors)if(!actions.some(a=>a.target===actor.id)){
      const move=actors.length>1&&objects.length>0;
      actions.push({id:`support-${actor.id}`,target:actor.id,action:move?'walk':'point',
        when:{word:fromWord,edge:'start',offset:0},duration:.22,
        params:move?{x:Math.max(.12,Math.min(.88,actor.x+(actor.x>.5?-.08:.08))),y:actor.y}:{},
        purpose:'illustrate',intent:src.beats[0].intent.slice(0,160),
        illustrates:{fromWord,toWord:Math.min(toWord,fromWord+8)}});
    }
    if(!shots.length||shots.at(-1).toWord!==toWord)throw new StudioError('DECLARATIVE_SHOTS','No complete shot partition.');
    // A visible performer in a reflective surface always has a masked copy.
    // Replays use the same word anchors; the renderer applies real word timings.
    const inserts=[];
    for(const frame of objects.filter(o=>catalog.data.objects[o.resource].reflective||o.resource==='mirror')){
      for(const actor of actors){
        const replay=actions.filter(a=>a.target===actor.id&&catalog.data.actions[a.action].channels[0]!=='opacity')
          .map(a=>({action:a.id,delay:0}));
        const copyId=`reflection-${actor.id}-${frame.id}`;
        inserts.push({id:copyId,source:actor.id,frame:frame.id,x:.55,y:1.24,scale:.92,flip:true,rear:false,replay});
        if(!replay.length)actions.push({id:`reflection-pose-${actor.id}-${frame.id}`,target:copyId,
          action:'express',when:{word:fromWord,edge:'start',offset:0},duration:.15,
          params:{expression:'neutral'},purpose:'react',intent:'The reflected character remains visible.',
          illustrates:{fromWord,toWord:Math.min(toWord,fromWord+1)}});
      }
    }
    return {id:src.id,environment:src.environment,fromWord,toWord,actors,objects,labels:[],diagrams:[],shots,actions,
      ...(inserts.length?{staging:{rear:[],hidden:[],inserts,flicker:[],titles:[]}}:{})};
  });
  const story={kind:'plotrush-catalog',version:2,id:projectId,title:narrative.title,language:narrative.language,
    narration:narrative.narration,format:{width:1080,height:1920,fps:30},scenes,
    performance:{captionSize:.067,shade:.18,tail:.2,pauses,reprise:[]}};
  const report=preflight(story,{catalog,document:narrative,normalize:false,requireV2:true}).report;
  return {story,report,hash:hashValue(story)};
}
module.exports={SCHEMA,inventoryFor,compile,exact};
