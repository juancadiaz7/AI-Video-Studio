'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {produceDocument}=require('../studio/editorial/markdown-produce');
const {localStore}=require('../studio/store');
const {loadCatalog}=require('../studio/catalog');
const {compileStory}=require('../studio/catalog/compiler');
const {modelTimeline}=require('../studio/catalog/preflight');
const {compileScene}=require('../studio/animation/render');
const {resolve,elementsFor}=require('../studio/editorial/declarative-resources');

test('known environment alias, cross-kind map and diagrammatic fallback resolve deterministically',()=>{
  const direction={resources:[{id:'mapa-ciudad',kind:'objects',description:'Mapa esquemático de cruces.',
    shape:'symbol',color:'#527A96',format:'png'}],scenes:[{id:'sample',startQuote:'Una calle',
    environment:'mapa-ciudad',characters:[],objects:['puntos-cruces'],beats:[
      {quote:'Una calle',target:'puntos-cruces',action:'pulse',emotion:null,intent:'Show intersections.',camera:'detail'},
    ]},{id:'interior',startQuote:'El baño',environment:'bano',characters:[],objects:[],beats:[]}]};
  const result=resolve(direction,loadCatalog());
  assert.equal(result.direction.scenes[0].environment,'mapa-ciudad-scene');
  assert.equal(result.direction.scenes[1].environment,'bathroom');
  assert.ok(result.direction.resources.some(r=>r.id==='puntos-cruces'&&elementsFor(r).length>=5));
  assert.ok(result.decisions.some(d=>d.code==='RESOURCE_ALIAS'&&d.to==='bathroom'));
});

test('real cached Madrid direction resolves, materializes offline SVG fallbacks and composes every scene',async t=>{
  const root=path.resolve(__dirname,'..');
  const source=path.join(root,'projects/madrid-semaforos-definitivo-declarative');
  if(!fs.existsSync(source))return t.skip('Real cached Madrid direction absent');
  const tmp=fs.mkdtempSync(path.join(root,'.studio','madrid-resource-e2e-'));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const projectsDir=path.join(tmp,'projects'),generatedRoot=path.join(tmp,'catalog');
  fs.cpSync(source,path.join(projectsDir,'madrid-semaforos-definitivo-declarative'),{recursive:true});
  const store=localStore(path.join(tmp,'store'));
  const provider={id:'mock-text',model:()=> 'gpt-6-luna',estimate:req=>({eur:.01,tokensIn:100,tokensOut:req.maxOutputTokens}),
    validateOutputTokens:()=>{},isCached:()=>true,complete:()=>assert.fail('Cached direction must not call LLM')};
  let composed=false;
  const result=await produceDocument({document:path.join(root,'editorial/historias/madrid-semaforos-definitivo.md'),
    id:'madrid-semaforos-definitivo-declarative',model:'gpt-6-luna',offline:true,
    editorialOverride:true,budget:1,projectsDir,store},
  {provider,store,generatedRoot,produceCatalog:async({story})=>{
    const catalog=loadCatalog({generatedRoot});
    const spec=compileStory(story,modelTimeline(story,.4),{catalog});
    compileScene(spec);
    assert.equal(story.scenes.length,7);
    assert.equal(spec.layers.filter(layer=>layer.id.endsWith('-background')).length,7);
    composed=true;
    return {id:story.id,output:'offline-composition',costEur:0};
  }});
  assert.equal(composed,true);
  assert.equal(result.costEur,0);
  const dir=path.join(projectsDir,'madrid-semaforos-definitivo-declarative');
  const resolution=JSON.parse(fs.readFileSync(path.join(dir,'resource-resolution.json')));
  assert.equal(resolution.planned.length,24);
  assert.equal(resolution.created.length,24);
  assert.equal(resolution.fallbacks.length,16);
  assert.equal(fs.readdirSync(path.join(generatedRoot,'assets')).length,24);
  assert.equal(store.list('costs').length,0);
});
