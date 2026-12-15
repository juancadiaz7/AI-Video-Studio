'use strict';
// Opt-in: only runs against a real project AFTER the migration was applied by an authorised person.
// SUPABASE_IT_URL, SUPABASE_IT_SECRET_KEY (and optionally SUPABASE_IT_PUBLISHABLE_KEY). Leaves rows behind: the ledger is immutable.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createClient } = require('../studio/store/supabase');

const url = process.env.SUPABASE_IT_URL, key = process.env.SUPABASE_IT_SECRET_KEY, pub = process.env.SUPABASE_IT_PUBLISHABLE_KEY;
const skip = !(url && key) && 'set SUPABASE_IT_URL and SUPABASE_IT_SECRET_KEY to run';

const raw = (k, method, table, body, query = '') => fetch(`${url}/rest/v1/${table}${query}`, {
  method, headers: { apikey: k, ...(k.split('.').length === 3 ? { Authorization: `Bearer ${k}` } : {}), 'Content-Type': 'application/json', Prefer: 'return=representation' },
  body: body ? JSON.stringify(body) : undefined,
});

test('live: privileges and ledger immutability', { skip }, async (t) => {
  const pid = `it-${crypto.randomUUID().slice(0, 8)}`, rid = crypto.randomUUID(), cid = crypto.randomUUID();
  assert.ok(createClient({ url, key }));

  await t.test('project, run and cost insert with the secret key', async () => {
    assert.ok((await raw(key, 'POST', 'projects', { id: pid, title: 'it', schema_version: 1, spec_hash: 'h', spec: {}, source_updated_at: new Date().toISOString() })).ok);
    assert.ok((await raw(key, 'POST', 'runs', { id: rid, project_id: pid, status: 'running', started_at: new Date().toISOString() })).ok);
    const r = await raw(key, 'POST', 'cost_entries', { id: cid, run_id: rid, project_id: pid, provider: 'local', estimated_eur: 0, actual_eur: 0, cost_status: 'actual', outcome: 'succeeded', attempt: 1, at: new Date().toISOString() });
    assert.ok(r.ok, await r.text());
  });
  await t.test('ledger rejects update and delete', async () => {
    for (const m of ['PATCH', 'DELETE']) {
      const r = await raw(key, m, 'cost_entries', m === 'PATCH' ? { actual_eur: 99 } : undefined, `?id=eq.${cid}`);
      assert.ok(!r.ok, `${m} must fail`);
    }
  });
  await t.test('coherence: a cost with a mismatching project is rejected', async () => {
    const r = await raw(key, 'POST', 'cost_entries', { id: crypto.randomUUID(), run_id: rid, project_id: 'other', provider: 'local', estimated_eur: 0, actual_eur: 0, cost_status: 'actual', outcome: 'succeeded', attempt: 1, at: new Date().toISOString() });
    assert.ok(!r.ok);
  });
  await t.test('a final run state is immutable', async () => {
    await raw(key, 'PATCH', 'runs', { status: 'succeeded' }, `?id=eq.${rid}`);
    await raw(key, 'PATCH', 'runs', { status: 'running' }, `?id=eq.${rid}`);
    const rows = await (await raw(key, 'GET', 'runs', null, `?id=eq.${rid}&select=status`)).json();
    assert.equal(rows[0].status, 'succeeded');
  });
  await t.test('the publishable key reads nothing and writes nothing', { skip: !pub && 'no publishable key' }, async () => {
    const w = await raw(pub, 'POST', 'projects', { id: `x-${pid}`, title: 'x' });
    assert.ok(!w.ok);
    const r = await raw(pub, 'GET', 'cost_entries', null, '?select=id&limit=1');
    if (r.ok) assert.deepEqual(await r.json(), []);
  });
});
