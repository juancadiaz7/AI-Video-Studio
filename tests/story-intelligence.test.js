'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { explore, profiles } = require('../studio/editorial/story-intelligence');
const { runScriptCommand } = require('../studio/editorial/cli');
const brief = require('../editorial/llave.brief.json');
const station = require('../editorial/anden.brief.json');
const ctx = { library:{ entries:[] }, limit:1, now:'2026-12-26' };

test('short seed builds two arcs and revises without drifting from the editorial contract', () => {
  const result = explore(station, ctx);
  assert.deepEqual(result, explore(station, ctx));
  assert.equal(result.status, 'draft');
  assert.equal(result.candidates.length, 6);
  assert.equal(new Set(result.candidates.map(c => c.premise)).size,2);
  assert.equal(result.recommended,result.candidates[0].review.local.narrationHash);
  for (const { document:d, revisions, review } of result.candidates) {
    assert.match(d.title,/^Ficción/);
    assert.ok(d.narration.startsWith(d.hook) && d.narration.endsWith(d.payoff));
    assert.deepEqual(d.claims,[]);
    assert.equal(Object.keys(review.rubric).length,8);
    assert.ok(revisions.length > 1);
    assert.equal(revisions.at(-1).hash,review.local.narrationHash);
    assert.ok(review.voice.eur > 0);
  }
});
test('only aggregate authorized fresh matching signals, never interpolate titles', () => {
  const row = { provider:'youtube', expiresAt:'2026-12-27', matches:[{topic:'mysteries',language:'es'}],
    title:'¿TEXTO PRIVADO?',durationSeconds:35,viewCount:'103' };
  const out = explore(brief,{ ...ctx,rows:[row,{...row,expiresAt:ctx.now},{...row,provider:'other'},{...row,matches:[]}] });
  assert.equal(out.trends.sample,1);
  assert.equal(out.trends.questionTitles,1);
  assert.ok(!JSON.stringify(out).includes('PRIVADO'));
});
test('unverified assets, duration and ledger ceiling block recommendation', () => {
  assert.equal(explore(brief,ctx).candidates[0].path,1);
  assert.ok(explore(brief,ctx).candidates.find(c => !c.path).review.missing.includes('piano'));
  assert.equal(explore(brief,{...ctx,limit:0}).recommended,null);
  assert.equal(explore({...brief,seconds:100},ctx).recommended,null);
});
test('factual paths require literal curated evidence, reindex claims and drop unused sources', () => {
  const paths = brief.paths.map(p => ({ ...p, hooks:['¿Dónde está la llave?', '¿Quién tiene la llave?'] }));
  const lines = [brief.setup,brief.stakes,brief.conflict,...paths.flatMap(p => [...p.hooks,p.clue,p.choice,p.reveal,p.payoff,...p.details.slice(0,-1)])];
  const source = { kind:'source',id:'fixture',quality:'reference',review:{authority:'user'},url:'https://example.invalid',evidence:lines.join('\n') };
  const extra = {...source,id:'extra',evidence:paths.map(p => p.details.at(-1)).join('\n')};
  for (const profile of ['science','documented']) {
    const input = {...brief,paths,profile};
    assert.throws(() => explore(input,ctx),/literal/);
    const out = explore(input,{...ctx,library:{entries:[source,extra]}});
    for (const c of out.candidates) {
      assert.equal(c.document.claims.map(x => x.text).join(' '),c.document.narration);
      assert.deepEqual(c.references.map(s => s.id),['fixture']);
    }
  }
});
test('profiles and originality filters use the complete local example set', () => {
  assert.equal(Object.keys(profiles).length,7);
  const example = { id:'test',kind:'example',quality:'approved',document:explore(brief,ctx).candidates[0].document };
  for (const profile of ['horror','mystery','survival','emotional','hypothetical']) {
    const out = explore({...brief,profile},{...ctx,library:{entries:[example]}});
    assert.equal(out.recommended,null);
    assert.ok(out.candidates.every(c => c.review.errors.includes('originality')));
  }
});
test('malformed brief and paid options fail closed', async () => {
  assert.throws(() => explore({...brief,budget:-1},ctx),{code:'STORY_BRIEF_INVALID'});
  assert.throws(() => explore({...station,profile:'science'},ctx),{code:'STORY_BRIEF_INVALID'});
  await assert.rejects(runScriptCommand({positional:['script','explore','missing'],flags:{'allow-spend':true}}),{code:'CLI_USAGE'});
});
