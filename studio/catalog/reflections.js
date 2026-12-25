'use strict';

// Physical mirrors with a performer are distinct from screens and empty sets.
// Evaluate in scene coordinates, before spending on any media.
function checkReflections(story,catalog) {
  const errors=[], reflections=[];
  for(const scene of story.scenes) for(const object of scene.objects) {
    const resource=catalog.data.objects[object.resource];
    if(!resource.window || !(object.resource==='mirror'||resource.reflective) || !scene.actors.length) continue;
    const copies=scene.staging?.inserts.filter(i=>i.frame===object.id)??[];
    const path=scene.id+'.'+object.id;
    const error=message=>errors.push({code:'CATALOG_REFLECTION',path,message});
    if(!copies.length) error('A mirror with performers needs a masked reflection.');
    for(const copy of copies) {
      const actor=scene.actors.find(a=>a.id===copy.source);
      if(!actor || !copy.flip || copies.filter(c=>c.source===copy.source).length!==1) {
        error('Expected one horizontally reversed copy per reflected actor.');
        continue;
      }
      const [, ,width,height]=resource.window;
      const scale=actor.scale*catalog.data.characters[actor.resource].height/230*copy.scale/object.scale;
      const head=copy.y*height-180*scale;
      if(Math.min(copy.x,1-copy.x)*width<35*scale || head<35*scale || head>height-35*scale)
        error('The reflected face is clipped by the mask.');
      const own=scene.actions.filter(a=>a.target===copy.id);
      if(!copy.replay.length && !own.some(a=>['pose','face','mouth'].includes(catalog.data.actions[a.action].channels[0])))
        error('The reflection has no replay or independent acting.');
      if(own.some(a=>['hide','move','walk'].includes(a.action))) error('A reflection must remain visible inside its surface.');
      for(const r of copy.replay) {
        const a=scene.actions.find(a=>a.id===r.action && a.target===actor.id);
        if(!a) {error('Replay needs an action of its source.');continue;}
        const pose=catalog.data.actions[a.action].pose;
        if(pose && pose===actor.pose && !scene.actions.some(b=>b.target===actor.id &&
          b.when.word<a.when.word && catalog.data.actions[b.action].pose && catalog.data.actions[b.action].pose!==pose))
          error(a.id+' starts in its destination pose.');
      }
      reflections.push({scene:scene.id,frame:object.id,source:actor.id,copy:copy.id,replay:copy.replay,independent:own.map(a=>a.id)});
    }
  }
  return {errors,reflections};
}
module.exports={checkReflections};
