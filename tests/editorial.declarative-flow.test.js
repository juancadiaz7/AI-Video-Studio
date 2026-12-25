'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {produceDocument}=require('../studio/editorial/markdown-produce');
const {localStore}=require('../studio/store');
const {CRITERIA}=require('../studio/editorial/schemas');

test('approved Markdown uses one direction call and stops before media',async t=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'declarative-flow-'));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const sentences=[
    'Anoche Clara vio una luz encendida detrás de la puerta cerrada.',
    'Acercó la mano al pomo y escuchó un golpe muy suave.',
    'Al abrirla, encontró una habitación vacía y un reloj detenido.',
    'Miró el reloj mientras una sombra cruzaba lentamente la pared.',
    'Clara levantó la mano y la sombra imitó cada gesto suyo.',
    'Después cambió de expresión para comprobar si también podía seguirla.',
    'La sombra sonrió primero y Clara comprendió que no estaba sola.',
    'Retrocedió hacia el pasillo mientras el reloj volvió a moverse.',
    'Una voz detrás de la puerta pronunció su nombre con claridad.',
    'Clara apagó la luz y vio la sombra quedarse allí.',
  ];
  const narration=sentences.join(' ');
  const document=path.join(tmp,'approved.md');
  fs.writeFileSync(document,'# La sombra en la puerta\n\n### Narración aprobada\n'+narration+'\n');
  const direction={resources:[{id:'clara-decl',kind:'characters',description:'Clara with a coral shirt',
    shape:'symbol',color:'#C75C52',format:'svg'}],scenes:sentences.map((line,i)=>({
    id:'scene-'+i,startQuote:line.split(' ').slice(0,3).join(' '),
    environment:i===7?'hall':'landing',characters:['clara-decl'],objects:[],
    beats:[{quote:line.split(' ').slice(0,3).join(' '),target:'clara-decl',
      action:['point','think','twist','raise','wave','shrug','stand','walk','point','stand'][i],
      emotion:null,intent:'Clara responde al cambio narrado en este momento.',
      camera:['wide','medium','closeup'][i%3]}],
  }))};
  const calls=[],store=localStore(path.join(tmp,'store'));
  const provider={id:'mock-text',model:()=> 'declarative-test-model',estimate:()=>({eur:.001,tokensIn:100,tokensOut:100}),
    isCached:()=>false,async complete(req){
      calls.push(req.schemaName);
      let data;
      if(req.schemaName==='markdown_interpret')data={
        title:'La sombra en la puerta',language:'es-ES',genre:'fiction',audience:'Público general',
        question:'¿Qué hay tras la puerta?',hook:narration.split(' ').slice(0,8).join(' '),
        promise:'Descubrir la sombra.',narration,payoff:narration.split(' ').slice(-8).join(' '),
        arc:{setup:'Alex observa.',complication:'Aparece una sombra.',causalTurn:'Alex se gira.',resolution:'Alex comprende.'},claims:[],
      };
      else if(req.schemaName==='markdown_evaluate')data={
        verdict:'pass',summary:'Relato coherente.',scores:Object.fromEntries(CRITERIA.map(k=>[k,5])),
        strengths:[],issues:[],
      };
      else if(req.schemaName==='markdown_direction')data=direction;
      else assert.fail('Unexpected LLM stage '+req.schemaName);
      return {data,usage:{tokensIn:100,tokensOut:100},model:'declarative-test-model',costEur:.001,cached:false};
    }};
  const result=await produceDocument({document,id:'shadow-declarative-test',declarative:true,
    budget:1,allowSpend:true,planOnly:true,projectsDir:path.join(tmp,'projects'),generatedRoot:path.join(tmp,'assets'),store},
  {provider,store,produceCatalog:()=>assert.fail('plan-only cannot produce media'),
    registerResources:()=>assert.fail('plan-only cannot generate resources')});
  assert.equal(result.status,'ready');
  assert.deepEqual(calls,['markdown_interpret','markdown_evaluate','markdown_direction']);
  const story=JSON.parse(fs.readFileSync(result.storyboard));
  assert.equal(story.narration,narration);
  assert.equal(story.version,2);
  assert.equal(store.list('costs').length,3);
  const resumed=await produceDocument({document,id:'shadow-declarative-test',declarative:true,
    budget:1,allowSpend:true,planOnly:true,projectsDir:path.join(tmp,'projects'),store},
  {provider,store,produceCatalog:()=>assert.fail('resuming a plan cannot produce media'),
    registerResources:()=>assert.fail('resuming a plan cannot generate resources')});
  assert.equal(resumed.status,'ready');
  assert.deepEqual(calls,['markdown_interpret','markdown_evaluate','markdown_direction']);
  assert.equal(store.list('costs').length,3);
});
