'use strict';
const { StudioError } = require('../core/errors');
const { rel,hashValue } = require('../core/fsx');
const { loadCatalog } = require('./index');
const { schemasFor } = require('./schema');
const { normalizeReferences } = require('./references');
const { validateStory, bindStory, compileStory, tokens, canonical } = require('./compiler');
const { compileScene } = require('../animation/render');
const { buildCaptions } = require('../steps/captions-build');
const { continuousTimeline } = require('../core/continuous-narration');

function modelTimeline(story,pace) {
  const text=tokens(story.narration);
  const project={format:story.format,timing:{dramaticPauses:story.performance?.pauses,endPadding:0},
    narration:{tts:{leadIn:.08,tail:story.performance?.tail??.12}},
    scenes:story.scenes.map(s=>({id:s.id,narration:{text:text.slice(s.fromWord,s.toWord).join(' ')}}))};
  return continuousTimeline(project,{duration:text.length*pace,
    words:text.map((text,i)=>({text,offset:i*pace,duration:pace*.9}))});
}

// Only shorten transitions which would cross an edit or a subsequent cue on
// the same channel at the fast rehearsal rate. Never remove or move an action.
function fitTransitions(story,catalog,changes,conflicts) {
  const pace=.2;
  for(const scene of story.scenes) for(const a of scene.actions) {
    if(!conflicts.some(e=>e.scene===scene.id && e.action===a.id)) continue;
    if(!['pose','face','scale','x','rotation','opacity'].includes(catalog.data.actions[a.action].channels[0]) ||
      catalog.data.actions[a.action].interaction || scene.staging?.inserts.some(i=>i.replay.some(r=>r.action===a.id))) continue;
    const onset=x=>x.when.word*pace+x.when.offset+(x.when.edge==='end'?.9*pace:0);
    const channels=catalog.data.actions[a.action].channels;
    const next=scene.actions.filter(b=>b.target===a.target && b.when.word>a.when.word &&
      catalog.data.actions[b.action].channels.some(c=>channels.includes(c)));
    const stop=Math.min(scene.toWord*pace,...next.map(onset));
    const max=+(stop-onset(a)).toFixed(4);
    if(max>=.05 && max<a.duration){
      changes.push({path:scene.id+'.'+a.id+'.duration',from:a.duration,to:max,reason:'scene or channel boundary at 0.20 s/word'});
      a.duration=max;
    }
  }
}

function inspect(story,catalog,issues,document) {
  const check=schemasFor(catalog)[story?.version===2?'compiledV2':'compiled'];
  if(!check(story)) {
    for(const e of check.errors) issues.push({code:'CATALOG_CONTRACT',path:e.instancePath,message:e.message,params:e.params});
    return;
  }
  validateStory(story,{catalog,document,issues});
}

function preflight(input,{catalog=loadCatalog(),document,pauses,normalize=true,timeline,requireV2=false,allowReprise=true}={}) {
  const report={inputHash:hashValue(input),catalogHash:catalog.fingerprint,initialIssues:[],timingIssuesBeforeFit:[],errors:[],warnings:[],changes:[],simulations:[]};
  const {errors}=report;
  let story=structuredClone(input);
  const record=e=>errors.push({code:e.code??'CATALOG_PREFLIGHT',message:e.message});
  try {
    if(requireV2 && input?.version!==2) throw new StudioError('CATALOG_CONTRACT','The director must provide contract v2.');
    if(document && canonical(input.narration)!==canonical(document.narration))
      throw new StudioError('SCRIPT_NARRATION_CHANGED','Storyboard narration differs from the evaluated script.');
    if(normalize && story.version===2) {
      // Only word anchors can take textual values at this boundary. All other
      // schema errors remain fatal, including unknown catalog IDs.
      const schema=schemasFor(catalog).compiledV2;
      if(!schema(story) && schema.errors.some(e=>!/(\/word|\/beforeWord|\/flicker\/\d+)$/.test(e.instancePath))) {
        inspect(story,catalog,errors,document);
      } else {
        inspect(story,catalog,report.initialIssues,document);
        const normalized=normalizeReferences(story,{catalog,pauses,allowReprise});
        story=normalized.story;
        report.changes=normalized.changes;
        report.warnings=normalized.warnings;
        errors.push(...normalized.errors);
      }
    }
    if(!errors.some(e=>e.code==='CATALOG_CONTRACT')) inspect(story,catalog,errors,document);
    if(!errors.length && story.version===2) {
      const reflectionCheck=require('./reflections').checkReflections(story,catalog);
      report.reflections=reflectionCheck.reflections;
      errors.push(...reflectionCheck.errors);
      const emptyFrames=story.scenes.filter(c=>c.objects.some(o=>catalog.data.objects[o.resource].window &&
        !c.staging?.inserts.some(i=>i.frame===o.id))).map(c=>c.id);
      if(emptyFrames.length) report.warnings.push({code:'CATALOG_EMPTY_FRAME',path:emptyFrames.join(', '),
        reason:'Window resources have no masked character. Technical validity does not establish a reflected performance.'});
      const n=tokens(story.narration).length;
      const paces=timeline?[null]:[...new Set([.4,.25,.55].map(p=>Math.min(p,110/n)))];
      if(normalize && !timeline) {
        for(const pace of paces) {
          const timingIssues=[];
          bindStory(story,modelTimeline(story,pace),{catalog,timingIssues});
          report.timingIssuesBeforeFit.push(...timingIssues.map(e=>({...e,pace})));
        }
        fitTransitions(story,catalog,report.changes,report.timingIssuesBeforeFit);
      }
      for(const pace of paces) {
        try {
          const time=timeline??modelTimeline(story,pace);
          const timingIssues=[];
          bindStory(story,time,{catalog,timingIssues});
          if(timingIssues.length) {
            errors.push(...timingIssues.map(e=>({...e,pace})));
            continue;
          }
          const spec=compileStory(story,time,{catalog});
          const pending=new Set(Object.values(catalog.assets).filter(a=>a.pending).map(a=>rel(a.file)));
          compileScene(spec,{pending});
          const width=story.format.width;
          const captions=buildCaptions({language:story.language,format:story.format,style:{font:'Arial'},
            captions:{mode:'dynamic',groupSize:3,style:{font:'Arial',size:width*(story.performance?.captionSize??.067),
              marginL:Math.round(width*.085),marginR:Math.round(width*.085),marginV:Math.round(story.format.height*.24)}}},time);
          const events=(captions.ass.match(/^Dialogue:/gm)??[]).length;
          if(events!==n) throw new StudioError('CAPTION_TIMING','Expected one event per narrated word.');
          report.simulations.push({pace,seconds:time.duration,actions:spec.resolvedActions.length,shots:spec.resolvedShots.length,
            layers:spec.layers.length,captionEvents:events,files:pending.size?'pending inventory':'verified'});
        } catch(e) {errors.push({pace,code:e.code??'CATALOG_PREFLIGHT',message:e.message});}
      }
    }
  } catch(e) {record(e);}
  report.valid=!errors.length;
  report.storyboardHash=hashValue(story);
  return {story,report};
}
function requireValid(report) {
  if(!report.valid) throw new StudioError('CATALOG_PREFLIGHT',report.errors.map(e=>[e.code,e.path,e.message??e.reason].filter(Boolean).join(' ')).join('\n'),{details:report});
}
module.exports={preflight,requireValid,modelTimeline};
