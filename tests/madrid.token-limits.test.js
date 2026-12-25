'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {produceDocument}=require('../studio/editorial/markdown-produce');
const {openaiText}=require('../studio/providers/openai');
const {localStore}=require('../studio/store');
const root=path.resolve(__dirname,'..');
const id='madrid-semaforos-definitivo';
const document=path.join(root,'editorial/historias/madrid-semaforos-definitivo.md');
const source=path.join(root,'projects',id);

test('Madrid stage limits pass the local provider budget and context preflight',async()=>{
  const provider={...openaiText,model:()=> 'gpt-6-luna',complete:()=>assert.fail('dry-run must not call a provider')};
  const result=await produceDocument({document,id,model:'gpt-6-luna',budget:1,dryRun:true},{provider});
  assert.equal(result.status,'planned');
  for(const [stage,limit] of Object.entries({
    interpret:5000,evaluate:5000,'youtube-package':4000,inventory:16000,
    storyboard:32000,'storyboard-repair':32000,
  }))assert.equal(result.textStages.find(s=>s.stage===stage).maxOutputTokens,limit);
  assert.ok(result.estimateEur<1);
});

test('Madrid recovery reuses cached inventory and storyboard and requests only the first affected scene',async t=>{
  if(!fs.existsSync(source))return t.skip('Local project absent');
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'madrid-offline-'));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const copy=path.join(tmp,id);fs.cpSync(source,copy,{recursive:true});
  const before=JSON.parse(fs.readFileSync(path.join(copy,'editorial.json')));
  const store=localStore(path.join(tmp,'store')),calls=[];
  const provider={
    id:'mock-text',model:()=> 'gpt-6-luna',estimate:req=>({eur:.01,tokensIn:100,tokensOut:req.maxOutputTokens}),
    validateOutputTokens:(_model,tokens)=>assert.ok(tokens<=32000),
    isCached:()=>true,
    async complete(req){calls.push(req);throw Object.assign(Error('offline stop'),{code:'OPENAI_CACHE_MISS',billed:false})},
  };
  await assert.rejects(produceDocument({
    document,id,model:'gpt-6-luna',budget:1,offline:true,planOnly:true,editorialOverride:true,
    projectsDir:tmp,store,
  },{provider,store}),e=>e.code==='OPENAI_CACHE_MISS');
  assert.deepEqual(calls.map(x=>[x.schemaName,x.maxOutputTokens,x.cacheOnly]),
    [['markdown_scene-repair-s1-1',8000,true]]);
  const after=JSON.parse(fs.readFileSync(path.join(copy,'editorial.json')));
  assert.deepEqual(after.stages.slice(0,before.stages.length),before.stages);
  assert.equal(store.list('costs').length,0);
});

test('real Madrid cache normalizes safe references and reports unresolved direction',()=>{
  if(!fs.existsSync(source))return;
  const stages=path.join(source,'editorial-records/stages'),files=fs.readdirSync(stages);
  const read=name=>JSON.parse(fs.readFileSync(path.join(stages,files.find(f=>f.startsWith(name+'-')))));
  const {hashValue}=require('../studio/core/fsx');
  const inventory=read('inventory'),direction=read('storyboard');
  assert.equal(hashValue(inventory.data),inventory.outputHash);
  assert.equal(hashValue(direction.data),direction.outputHash);
  const catalog=require('../studio/catalog/generated-assets').registerGeneratedResources(inventory.data.resources,{planning:true}).catalog;
  const narrative=JSON.parse(fs.readFileSync(path.join(source,'narration.json')));
  const input=require('../studio/editorial/markdown').parseMarkdownDocument(fs.readFileSync(document,'utf8'));
  const candidate={...direction.data,id,title:narrative.title,narration:narrative.narration,language:narrative.language,format:{width:1080,height:1920,fps:30}};
  const {story,report}=require('../studio/catalog/preflight').preflight(candidate,{catalog,document:narrative,pauses:input.pauses,allowReprise:false,requireV2:true});
  assert.equal(report.errors.length,16);
  assert.equal(story.narration,narrative.narration);
  assert.deepEqual(story.performance.reprise,[]);
  assert.ok(report.warnings.some(w=>w.code==='REPRISE_UNAUTHORIZED'));
  assert.equal(story.scenes[9].shots[0].transition,'cut');
  assert.ok(story.scenes[1].staging.titles.some(t=>t.text==='28·04·2025'));
  assert.ok(story.scenes[3].staging.titles.some(t=>t.text==='≈3.000 cruces'));
  assert.ok(story.scenes[5].staging.titles.some(t=>t.text==='4 intersecciones'));
  assert.equal(story.scenes.reduce((n,c)=>n+c.actors.length,0),direction.data.scenes.reduce((n,c)=>n+c.actors.length,0));
});

test('two ineffective scene replies stop before resources or voice',async t=>{
  if(!fs.existsSync(source))return t.skip('Local project absent');
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'madrid-scene-repair-'));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  fs.cpSync(source,path.join(tmp,id),{recursive:true});
  const store=localStore(path.join(tmp,'store')),calls=[];
  const unchanged=require('../projects/madrid-semaforos-definitivo/catalog-storyboard-offline.json').scenes[0];
  const provider={
    id:'mock-text',model:()=> 'gpt-6-luna',
    estimate:req=>({eur:.01,tokensIn:100,tokensOut:req.maxOutputTokens}),
    validateOutputTokens:()=>{},isCached:()=>true,
    async complete(req){
      calls.push(req.schemaName);
      assert.match(req.schemaName,/^markdown_scene-repair-s1-[12]$/u);
      assert.ok(!JSON.parse(req.prompt).storyboard);
      return {data:structuredClone(unchanged),usage:{tokensIn:100,tokensOut:100},
        model:'gpt-6-luna',costEur:0,cached:true};
    },
  };
  await assert.rejects(produceDocument({
    document,id,model:'gpt-6-luna',budget:1,offline:true,planOnly:true,editorialOverride:true,
    projectsDir:tmp,store,
  },{provider,store,registerResources:()=>assert.fail('preflight gate must precede assets'),
    produceCatalog:()=>assert.fail('preflight gate must precede voice and video')}),
  e=>e.code==='EDITORIAL_SCENE_UNRESOLVED');
  assert.deepEqual(calls,['markdown_scene-repair-s1-1','markdown_scene-repair-s1-2']);
  assert.equal(store.list('costs').length,0);
});
