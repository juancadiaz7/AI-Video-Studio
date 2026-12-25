'use strict';
const {hashValue}=require('../core/fsx');
const {tokens}=require('../catalog/compiler');
const {preflight}=require('../catalog/preflight');
const {StudioError}=require('../core/errors');

function groupSceneIssues(story,issues) {
  const grouped=new Map();
  for(const issue of issues) {
    const message=issue.message??issue.reason??'';
    const id=message.match(/\bScene ([a-z][a-z0-9-]*):/u)?.[1] ??
      message.match(/\b([a-z][a-z0-9-]*)\//u)?.[1] ??
      issue.path?.match(/(?:scenes\.)([a-z][a-z0-9-]*)\b/u)?.[1];
    const words=message.match(/^Words (\d+)-(\d+)/u);
    const actionId=message.match(/^([a-z][a-z0-9-]*)\b/u)?.[1];
    const scene=id ? story.scenes.find(s=>s.id===id) :
      words ? story.scenes.find(s=>s.fromWord<=Number(words[1])&&s.toWord>Number(words[2])) :
      actionId ? story.scenes.find(s=>s.actions.some(a=>a.id===actionId) ||
        s.objects.some(o=>o.id===actionId) || s.staging?.inserts.some(i=>i.id===actionId)) : null;
    if(!scene) throw new StudioError('EDITORIAL_REPAIR_GLOBAL','A storyboard error cannot be assigned to exactly one scene: '+message);
    (grouped.get(scene.id)??grouped.set(scene.id,[]).get(scene.id)).push(issue);
  }
  return grouped;
}

function repairPrompt(story,scene,issues,catalog,inventory,creativeInstructions,attempt) {
  return JSON.stringify({
    task:'repair_one_catalog_scene',version:1,attempt,
    rule:'Return one complete scene object with the same id and exact fromWord/toWord. Fix only listed errors. Preserve all supported story beats, original narration, character continuity and visual style. Do not invent resources or archived audio.',
    scene,narration:tokens(story.narration).slice(scene.fromWord,scene.toWord).join(' '),
    errors:issues.map(e=>({code:e.code,message:e.message??e.reason,path:e.path})),
    resources:{
      characters:Object.keys(catalog.data.characters),outfits:Object.keys(catalog.data.outfits),
      expressions:catalog.data.expressions,poses:catalog.data.poses,
      actions:Object.keys(catalog.data.actions),objects:Object.keys(catalog.data.objects),
      environments:Object.keys(catalog.data.environments),shots:Object.keys(catalog.data.shots),
      angles:Object.keys(catalog.data.angles),moves:Object.keys(catalog.data.moves),
      inventory:inventory.resources.map(r=>({id:r.id,kind:r.kind,description:r.description})),
    },
    artDirection:String(creativeInstructions??'').slice(0,1800),
  });
}

function applyScene(story,sceneId,replacement,report,options) {
  const index=story.scenes.findIndex(s=>s.id===sceneId),original=story.scenes[index];
  if(!replacement||replacement.id!==sceneId||replacement.fromWord!==original.fromWord||replacement.toWord!==original.toWord)
    throw new StudioError('EDITORIAL_SCENE_BOUNDARY','A localized repair changed its identity or narration range.');
  const candidate=structuredClone(story);
  candidate.scenes[index]=replacement;
  const checked=preflight(candidate,{...options,normalize:false,requireV2:true});
  const old=groupSceneIssues(story,report.errors),next=groupSceneIssues(candidate,checked.report.errors);
  const before=old.get(sceneId)??[],after=next.get(sceneId)??[];
  for(const [id,errors] of next) if(id!==sceneId && errors.length>(old.get(id)?.length??0))
    throw new StudioError('EDITORIAL_SCENE_REGRESSION','Repair introduced errors in '+id);
  if(after.length>=before.length)
    throw new StudioError('EDITORIAL_SCENE_UNRESOLVED',sceneId+' still has '+after.length+' issue(s).');
  if(hashValue(candidate.scenes.filter(s=>s.id!==sceneId))!==hashValue(story.scenes.filter(s=>s.id!==sceneId)))
    throw new StudioError('EDITORIAL_SCENE_SCOPE','Repair changed another scene.');
  return checked;
}
module.exports={groupSceneIssues,repairPrompt,applyScene};
