'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {produceDocument}=require('../studio/editorial/markdown-produce');
const {localStore}=require('../studio/store');
const {sha256File}=require('../studio/core/fsx');

test('Madrid declarative migration forks the project and reuses only compatible review cache',async t=>{
  const root=path.resolve(__dirname,'..');
  const source=path.join(root,'projects/madrid-semaforos-definitivo');
  if(!fs.existsSync(source))return t.skip('Madrid local project absent');
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'madrid-declarative-migration-'));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const projectsDir=path.join(tmp,'projects'),original=path.join(projectsDir,'madrid-semaforos-definitivo');
  fs.cpSync(source,original,{recursive:true});
  const files=(dir,prefix='')=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>{
    const name=path.join(prefix,e.name),full=path.join(dir,e.name);
    return e.isDirectory()?files(full,name):[[name,sha256File(full)]];
  });
  const before=files(original),calls=[],store=localStore(path.join(tmp,'store'));
  const provider={id:'mock-text',model:()=> 'gpt-6-luna',estimate:req=>({eur:.01,tokensIn:100,tokensOut:req.maxOutputTokens}),
    validateOutputTokens:()=>{},isCached:()=>true,
    async complete(req){calls.push(req.schemaName);throw Object.assign(Error('offline stop'),{code:'OPENAI_CACHE_MISS',billed:false});}};
  const document=path.join(root,'editorial/historias/madrid-semaforos-definitivo.md');
  await assert.rejects(produceDocument({document,id:'madrid-semaforos-definitivo',declarative:true,
    offline:true,planOnly:true,editorialOverride:true,budget:1,projectsDir,store},
  {provider,store}),e=>e.code==='OPENAI_CACHE_MISS');
  assert.deepEqual(files(original),before);
  assert.deepEqual(calls,['markdown_direction']);
  const migrated=path.join(projectsDir,'madrid-semaforos-definitivo-declarative');
  const trace=JSON.parse(fs.readFileSync(path.join(migrated,'editorial.json')));
  assert.deepEqual(trace.stages.filter(s=>s.status==='succeeded').map(s=>[s.stage,s.reusedFrom]),
    [['interpret','madrid-semaforos-definitivo'],['evaluate','madrid-semaforos-definitivo']]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(migrated,'publication-block.json'))).reason,'editorial-override');
  assert.equal(store.list('costs').length,0);
});

test('migration refuses to reuse a review response with a different prompt hash',async t=>{
  const root=path.resolve(__dirname,'..'),source=path.join(root,'projects/madrid-semaforos-definitivo');
  if(!fs.existsSync(source))return t.skip('Madrid local project absent');
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'madrid-incompatible-cache-'));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const projectsDir=path.join(tmp,'projects'),original=path.join(projectsDir,'madrid-semaforos-definitivo');
  fs.cpSync(source,original,{recursive:true});
  const traceFile=path.join(original,'editorial.json'),trace=JSON.parse(fs.readFileSync(traceFile));
  trace.stages.find(s=>s.stage==='interpret').promptHash='0'.repeat(64);
  fs.writeFileSync(traceFile,JSON.stringify(trace));
  const calls=[],store=localStore(path.join(tmp,'store'));
  const provider={id:'mock-text',model:()=> 'gpt-6-luna',estimate:req=>({eur:.01,tokensIn:100,tokensOut:req.maxOutputTokens}),
    validateOutputTokens:()=>{},isCached:()=>true,
    async complete(req){calls.push(req.schemaName);throw Object.assign(Error('offline stop'),{code:'OPENAI_CACHE_MISS',billed:false});}};
  await assert.rejects(produceDocument({document:path.join(root,'editorial/historias/madrid-semaforos-definitivo.md'),
    id:'madrid-semaforos-definitivo',declarative:true,offline:true,planOnly:true,editorialOverride:true,
    budget:1,projectsDir,store},{provider,store}),e=>e.code==='OPENAI_CACHE_MISS');
  assert.deepEqual(calls,['markdown_interpret']);
  assert.equal(store.list('costs').length,0);
});
