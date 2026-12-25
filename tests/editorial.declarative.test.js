'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {SCHEMA,inventoryFor,compile,exact}=require('../studio/editorial/declarative');
const {loadCatalog}=require('../studio/catalog');
const {registerGeneratedResources}=require('../studio/catalog/generated-assets');
const {hashValue}=require('../studio/core/fsx');
const Ajv=require('ajv');

test('a Madrid passage compiles from quotes and planned resources without geometry from the director',()=>{
  const narrative=require('../projects/madrid-semaforos-definitivo/narration.json');
  const words=narrative.narration.split(/\s+/);
  const excerpt={...narrative,narration:words.slice(0,20).join(' ')};
  const direction={resources:[
    {id:'intersection-decl-test',kind:'environments',description:'Madrid intersection in flat cartoon style',shape:'landscape',color:'#26364B',format:'svg'},
    {id:'traffic-light-decl-test',kind:'objects',description:'Traffic signal on a pole',shape:'device',color:'#40556A',format:'svg'},
  ],scenes:[{id:'madrid-opening',startQuote:words.slice(0,2).join(' '),environment:'intersection-decl-test',
    characters:['alex'],objects:['traffic-light-decl-test'],beats:[
      {quote:words.slice(0,3).join(' '),target:'alex',action:'point',emotion:null,intent:'Alex pregunta si alguien puede intervenir el tráfico.',camera:'pair'},
      {quote:words.slice(10,13).join(' '),target:'traffic-light-decl-test',action:'pulse',emotion:null,intent:'Los semáforos de Madrid dejan de funcionar.',camera:'detail'},
    ]}]};
  assert.equal(new Ajv({strict:false}).validate(SCHEMA,direction),true);
  const base=loadCatalog(),inventory=inventoryFor(direction,base);
  assert.equal(inventory.resources.length,2);
  const planned=registerGeneratedResources(inventory.resources,{baseCatalog:base,planning:true}).catalog;
  const result=compile(direction,{narrative:excerpt,catalog:planned,id:'madrid-decl-test'});
  assert.equal(result.story.narration,excerpt.narration);
  assert.equal(result.story.scenes[0].fromWord,0);
  assert.equal(result.story.scenes[0].toWord,20);
  assert.equal(result.story.scenes[0].objects[0].support,'floor');
  assert.deepEqual(result.report.errors,[]);
  assert.ok(result.report.simulations.every(s=>s.captionEvents===20));
});

test('all 171 approved Madrid words compile to local v2 scene ranges and captions',()=>{
  const project='../projects/madrid-semaforos-definitivo/';
  const narrative=require(project+'narration.json');
  const old=require(project+'catalog-storyboard-offline.json');
  const {tokens}=require('../studio/catalog/compiler');
  const words=tokens(narrative.narration),stages=fs.readdirSync('projects/madrid-semaforos-definitivo/editorial-records/stages');
  const inventory=JSON.parse(fs.readFileSync('projects/madrid-semaforos-definitivo/editorial-records/stages/'+stages.find(x=>x.startsWith('inventory-')))).data;
  const resources=inventory.resources.map(r=>({id:r.id,kind:r.kind,description:r.description.slice(0,240),
    shape:r.shape,color:r.palette[0],format:r.assetFormat??'svg'}));
  const quote=(at,to)=>words.slice(at,Math.min(to,at+7)).join(' ');
  const direction={resources,scenes:old.scenes.map(s=>{
    const characters=[...new Set(s.actors.map(a=>a.resource))],objects=[...new Set(s.objects.map(o=>o.resource))];
    const beats=[];
    for(let at=s.fromWord;at<s.toWord;at+=8){
      const target=characters.length?characters[beats.length%characters.length]:objects[0];
      const action=characters.length?(characters.length>1&&beats.length===0?'walk':'point'):'pulse';
      beats.push({quote:quote(at,s.toWord),target,action,
        emotion:null,intent:'Show the narrated event: '+quote(at,s.toWord),
        camera:['wide','medium','detail'][beats.length%3]});
    }
    return {id:s.id,startQuote:quote(s.fromWord,s.toWord),environment:s.environment,characters,objects,beats};
  })};
  const base=loadCatalog(),planned=registerGeneratedResources(inventoryFor(direction,base).resources,
    {baseCatalog:base,planning:true}).catalog;
  const result=compile(direction,{narrative,catalog:planned,id:'madrid-declarative-all'});
  assert.deepEqual(result.report.errors,[]);
  assert.equal(result.story.narration,narrative.narration);
  assert.equal(result.story.scenes.at(-1).toWord,171);
  assert.ok(result.report.simulations.every(s=>s.captionEvents===171));
});

test('reflejo v3 stays byte-identical and ambiguity in narration quotes blocks direction',()=>{
  const file='projects/reflejo-parte-2-autonomo-v3/catalog-storyboard.json';
  const before=fs.readFileSync(file),story=JSON.parse(before);
  const {preflight}=require('../studio/catalog/preflight');
  assert.equal(preflight(story,{normalize:false}).report.valid,true);
  assert.equal(story.narration.split(/\s+/).length,95);
  assert.equal(hashValue(JSON.parse(fs.readFileSync(file))),hashValue(story));
  assert.throws(()=>exact(story.narration.split(/\s+/),'la'),e=>e.code==='DECLARATIVE_QUOTE');
});

test('local compiler retains Alex wardrobe and stages a masked reflection',()=>{
  const source=require('../projects/reflejo-parte-2-autonomo-v3/catalog-storyboard.json');
  const {tokens}=require('../studio/catalog/compiler');
  const words=tokens(source.narration);
  const narrative={title:source.title,language:source.language,narration:words.slice(0,14).join(' ')};
  const direction={resources:[],scenes:[{id:'mirror-beat',startQuote:words.slice(0,3).join(' '),
    environment:'bathroom',characters:['alex'],objects:['mirror','table'],beats:[
      {quote:words.slice(0,3).join(' '),target:'alex',action:'raise',emotion:null,
        intent:'Alex tests his reflection.',camera:'pair'},
    ]}]};
  const result=compile(direction,{narrative,catalog:loadCatalog(),id:'mirror-beat-test',
    continuity:{previous:{characters:['alex'],outfits:['night']}}});
  assert.deepEqual(result.report.errors,[]);
  assert.equal(result.story.scenes[0].actors[0].outfit,'night');
  assert.equal(result.story.scenes[0].staging.inserts[0].source,'alex');
  assert.equal(result.story.scenes[0].staging.inserts[0].replay[0].delay,0);
  assert.equal(result.story.scenes[0].objects.find(o=>o.id==='table').support,'floor');
  assert.equal(result.story.scenes[0].objects.find(o=>o.id==='mirror').support,'wall');
});

test('literal beats compile a physical take and place without director coordinates',()=>{
  const narration='Alex tomó el libro de la mesa y lo abrió con cuidado. Después lo dejó junto a la puerta mientras escuchaba pasos en el pasillo.';
  const direction={resources:[],scenes:[{id:'book-scene',startQuote:'Alex tomó el libro',environment:'desk',
    characters:['alex'],objects:['book'],beats:[
      {quote:'Alex tomó el libro',target:'alex',action:'take',object:'book',recipient:null,
        emotion:null,intent:'Alex picks up the book.',camera:'medium'},
      {quote:'Después lo dejó',target:'alex',action:'place',object:'book',recipient:null,
        emotion:null,intent:'Alex puts the book down.',camera:'detail'},
    ]}]};
  const result=compile(direction,{narrative:{title:'El libro',language:'es-ES',narration},
    catalog:loadCatalog(),id:'book-interaction-test'});
  assert.deepEqual(result.report.errors,[]);
  assert.equal(result.story.scenes[0].actions[0].params.object,'book');
  assert.equal(result.story.scenes[0].actions[1].params.object,'book');
});
