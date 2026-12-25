'use strict';
const {tokens} = require('./compiler');
const {clipTexts, quoteKey} = require('./reprise');

// A full partition proves the convention. An isolated outlier never changes it.
function inclusivePartition(rows, first, last) {
  return rows?.length && rows[0].fromWord===first && rows.at(-1).toWord===last &&
    rows.every((r,i)=>Number.isInteger(r.fromWord) && Number.isInteger(r.toWord) &&
      r.fromWord<=r.toWord && (!i || r.fromWord===rows[i-1].toWord+1));
}
function resolveWord(ref,words,lo=0,hi=words.length) {
  if (Number.isInteger(ref)) return ref>=lo && ref<hi ? ref : null;
  if (typeof ref!=='string' || !quoteKey(ref)) return null;
  const needle=tokens(ref).map(quoteKey), matches=[];
  for(let i=lo;i+needle.length<=hi;i++)
    if(needle.every((part,k)=>part===quoteKey(words[i+k]))) matches.push(i);
  return matches.length===1 ? matches[0] : null;
}

function normalizeReferences(input,{catalog,pauses,allowReprise=true}={}) {
  const story=structuredClone(input), changes=[],warnings=[],errors=[];
  const words=tokens(story.narration), count=words.length;
  const change=(path,from,to,reason)=>changes.push({path,from,to,reason});
  const one=Boolean(inclusivePartition(story.scenes,1,count) &&
    story.scenes.every(c=>inclusivePartition(c.shots,c.fromWord,c.toWord)));
  const index=v=>one && Number.isInteger(v) ? v-1 : v;
  if(one) change('wordConvention','1..N inclusive','[0,N)','complete scene and shot partitions');
  if(!allowReprise && story.performance?.reprise?.length) {
    for(const cue of story.performance.reprise) warnings.push({code:'REPRISE_UNAUTHORIZED',path:'performance.reprise',
      omitted:cue,reason:'The source document has no authorized archival audio for this independent production.'});
    story.performance.reprise=[];
  }
  function anchor(o,key,path,c,optional=false) {
    const raw=o[key], value=resolveWord(index(raw),words,c?.fromWord,c?.toWord);
    if(value===null) {
      const problem={code:'CATALOG_WORD_REFERENCE',path,reference:raw,scene:c?.id,reason:'Missing, ambiguous or outside the permitted range'};
      if(optional) warnings.push({...problem,omitted:structuredClone(o)});
      else errors.push(problem);
      return false;
    }
    if(raw!==value) change(path,raw,value,words[value]);
    o[key]=value;
    return true;
  }
  for(const key of ['ticks','hits']) if(Array.isArray(story.score?.[key])) {
    story.score[key]=story.score[key].filter((cue,i)=>anchor(cue,'word','score.'+key+'['+i+'].word',null,true));
  }
  for(const [i,s] of (story.score?.swell??[]).entries()) anchor(s,'fromWord','score.swell['+i+'].fromWord');
  for(const [i,s] of (story.score?.silence??[]).entries()) {
    if(!one && s.beforeWord===count) continue;
    anchor(s,'beforeWord','score.silence['+i+'].beforeWord');
  }
  if(pauses?.length) {
    story.performance ??= {captionSize:.067,shade:0,tail:.12,pauses:[]};
    if(JSON.stringify(story.performance.pauses)!==JSON.stringify(pauses))
      change('performance.pauses',story.performance.pauses,pauses,'authoritative Markdown offsets are already zero-based');
    story.performance.pauses=structuredClone(pauses);
  } else for(const [i,p] of (story.performance?.pauses??[]).entries()) anchor(p,'beforeWord','performance.pauses['+i+'].beforeWord');

  for(const c of story.scenes) {
    const path='scenes.'+c.id; let st=c.staging;
    if(c.shots[0]?.transition==='glide') {
      change(path+'.'+c.shots[0].id+'.transition','glide','cut','a scene has no preceding shot to glide from');
      c.shots[0].transition='cut';
    }
    for(const range of [c,...c.shots,...c.labels,...c.actions.map(a=>a.illustrates),...(st?.titles??[])])
      range.fromWord=index(range.fromWord);
    const inside=x=>x>=c.fromWord && x<c.toWord;
    for(const d of c.diagrams) for(const [i,node] of d.nodes.entries()) anchor(node,'word',path+'.'+d.id+'.nodes['+i+'].word',c);
    for(const [i,g] of (st?.gaze??[]).entries()) anchor(g,'word',path+'.gaze['+i+'].word',c);
    for(const copy of st?.inserts??[]) for(const r of copy.replay)
      if(r.leadWord!=null) anchor(r,'leadWord',path+'.'+copy.id+'.'+r.action+'.leadWord',c);
    for(const i of (st?.flicker??[]).keys()) anchor(st.flicker,i,path+'.flicker['+i+']',c);
    const targets=[...c.actors,...c.objects];
    for(const a of c.actions) {
      anchor(a.when,'word',path+'.'+a.id+'.when.word',c);
      if(a.illustrates.toWord-a.illustrates.fromWord>14 &&
        a.when.word>=a.illustrates.fromWord && a.when.word<a.illustrates.fromWord+14) {
        const from=a.illustrates.toWord;
        a.illustrates.toWord=a.illustrates.fromWord+14;
        change(path+'.'+a.id+'.illustrates.toWord',from,a.illustrates.toWord,'the anchored action depicts the first valid span');
      }
      const target=targets.find(x=>x.id===a.target);
      if(target && ['move','walk'].includes(a.action)) for(const axis of ['x','y']) {
        const other=axis==='x'?'y':'x';
        if(a.params[axis]!=null || !Number.isFinite(a.params[other])) continue;
        const earlier=c.actions.some(b=>b.target===a.target && b!==a && ['move','walk','take','place','give'].includes(b.action));
        if(!earlier) {
          change(path+'.'+a.id+'.params.'+axis,null,target[axis],'unchanged axis');
          a.params[axis]=target[axis];
        }
      }
    }
    if(st) st.rear=st.rear.filter(id=>{
      if(!c.objects.some(o=>o.id===id && o.layer==='back')) return true;
      change(path+'.rear',id,'layer:back','object already in back layer; rear is actor-only');
      return false;
    });
    for(const o of c.objects) {
      const resource=catalog.data.objects[o.resource];
      if(o.support==='none' && o.metaphor && !resource?.set) {
        change(path+'.'+o.id+'.support','none','air','the supplied metaphor explicitly depicts an unsupported visual symbol');
        o.support='air';
      }
      if(['road','ground'].includes(o.support)) {
        const {geometry}=require('./director'),g=geometry(catalog,o,story.format),ratio=g.foot/story.format.height;
        if(ratio>=.55 && ratio<=.76) {
          change(path+'.'+o.id+'.support',o.support,'floor','measured foot falls within the floor interval');
          o.support='floor';
        }
      }
      if(o.support==='none' && resource?.set) {
        const elsewhere=story.scenes.flatMap(x=>x.objects).filter(x=>x.id===o.id && x.resource===o.resource && x.support!=='none');
        if(elsewhere.length && elsewhere.every(x=>x.support==='wall')) {
          change(path+'.'+o.id+'.support','none','wall','consistent set piece throughout story');
          o.support='wall';
        }
      }
      if(o.support==='hand' && c.objects.filter(x=>x.support==='hand').length===1 && c.actors.length===1 && !c.actions.some(a=>a.params.object || a.target===o.id && ['move','walk'].includes(a.action))) {
        const actor=c.actors[0], k=actor.scale*catalog.data.characters[actor.resource].height/230;
        const take='hold-'+o.id;
        change(path+'.'+o.id+'.support','hand',{layer:'mid',take,actor:actor.id},'sole holder, standard front grip');
        o.layer='mid';o.support='air';
        o.x=actor.x+(actor.facing==='left'?-1:1)*34*k/540;
        o.y=actor.y-(70*k+resource.height*o.scale*.3)*story.format.width/540/story.format.height;
        c.actions.unshift({id:take,target:actor.id,action:'take',when:{word:c.fromWord,edge:'start',offset:0},duration:.05,
          params:{object:o.id,hand:'front'},purpose:'illustrate',intent:'Sostener el objeto indicado en la mano.',illustrates:{fromWord:c.fromWord,toWord:c.fromWord+1}});
      }
    }
    for(const sh of c.shots) {
      const physical=sh.focus.filter(id=>!c.labels.some(l=>l.id===id));
      if(physical.length===sh.focus.length) continue;
      const diagrams=c.diagrams.filter(d=>Math.min(...d.nodes.map(n=>n.word))<sh.toWord && (d.toWord??c.toWord)>sh.fromWord);
      if(diagrams.length===1 && !physical.includes(diagrams[0].id)) physical.push(diagrams[0].id);
      if(physical.length) {
        change(path+'.'+sh.id+'.focus',sh.focus,physical,'screen captions cannot be camera targets');
        sh.focus=physical;
      }
    }
    // Preserve the supplied numeric typography as timed titles only when
    // corroborated by the spoken measurement inside that exact interval.
    c.labels=c.labels.filter(l=>{
      if(l.text.includes(' · ') && !c.actions.some(a=>a.target===l.id)) {
        const parts=l.text.split(' · '), resolved=parts.map(part=>{
          const phrase=part.replace(/\b4\b/gu,'cuatro');
          const word=resolveWord(phrase,words,c.fromWord,c.toWord);
          return word==null ? null : {text:part,word,toWord:word+tokens(phrase).length};
        });
        if(resolved.every(Boolean) && new Set(resolved.map(x=>x.word)).size===resolved.length) {
          st ??= c.staging={rear:[],hidden:[],inserts:[],flicker:[],titles:[]};
          for(const part of resolved) st.titles.push({x:l.x,y:l.y,text:part.text,size:l.size,
            fromWord:part.word,toWord:part.toWord,color:'#FFFFFF'});
          change(path+'.'+l.id,l.text,'staging.titles','each component occurs uniquely in this scene');
          return false;
        }
      }
      const span=words.slice(l.fromWord,l.toWord??c.toWord).map(quoteKey).join(' ');
      const months={enero:'01',febrero:'02',marzo:'03',abril:'04',mayo:'05',junio:'06',julio:'07',
        agosto:'08',septiembre:'09',octubre:'10',noviembre:'11',diciembre:'12'};
      const date=span.match(/^(\d{1,2}) de ([a-záéíóú]+) de (\d{4})$/u);
      const dateText=date&&months[date[2]] ? date[1].padStart(2,'0')+'·'+months[date[2]]+'·'+date[3] : null;
      const thousands=span.match(/^(?:casi|aproximadamente) (dos|tres|cuatro|cinco) mil (.+)$/u);
      const approximate=thousands ? '≈'+({dos:2,tres:3,cuatro:4,cinco:5})[thousands[1]]+'.000 '+thousands[2].split(' ')[0] : null;
      if((dateText===l.text || approximate===l.text) && !c.actions.some(a=>a.target===l.id)) {
        st ??= c.staging={rear:[],hidden:[],inserts:[],flicker:[],titles:[]};
        st.titles.push({x:l.x,y:l.y,text:l.text,size:l.size,fromWord:l.fromWord,
          toWord:l.toWord??c.toWord,color:'#FFFFFF'});
        change(path+'.'+l.id,l.text,'staging.titles','exact date or approximate count spoken in this scene');
        return false;
      }
      if(!st || l.purpose!=='number' || !inside(l.fromWord) || c.actions.some(a=>a.target===l.id)) return true;
      const spoken=quoteKey(words.slice(l.fromWord,l.toWord??c.toWord).join(' '));
      const seconds=new Map([['segundo y medio','1,5 s'],['un segundo y medio','1,5 s'],['un segundo','1 s'],['medio segundo','0,5 s']]);
      if(seconds.get(spoken)!==l.text) return true;
      const {x,y,text,size,fromWord}=l;
      st.titles.push({x,y,text,size,fromWord,toWord:l.toWord??c.toWord,color:'#FFFFFF'});
      change(path+'.'+l.id,l.text,'staging.titles',spoken);
      return false;
    });
  }
  for(const [i,cue] of (story.performance?.reprise??[]).entries()) {
    const original={...cue}, at=index(cue.word);
    const source=story.scenes.find(c=>c.id===cue.clip);
    const dest=story.scenes.find(c=>at>=c.fromWord && at<c.toWord);
    if(source && dest && source.toWord<=dest.fromWord) {
      const matches=[];
      for(const [id,text] of Object.entries(clipTexts)) {
        const target=resolveWord(text,words,dest.fromWord,dest.toWord);
        if(resolveWord(text,words,source.fromWord,source.toWord)!=null && target!=null &&
          [at,cue.word].includes(target)) matches.push({clip:id,word:target});
      }
      if(matches.length===1) Object.assign(cue,matches[0]);
    } else cue.word=at;
    if(cue.word!==original.word || cue.clip!==original.clip) change('performance.reprise['+i+']',original,{...cue},'unique archived quote in both ranges');
  }
  return {story,changes,warnings,errors};
}
module.exports={normalizeReferences,resolveWord};
