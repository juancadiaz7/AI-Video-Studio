'use strict';
// Static checks of supabase/migrations (no database needed). Real privileges: supabase/tests/privileges.sql.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const DIR = path.join(__dirname, '..', 'supabase', 'migrations');
const files = fs.readdirSync(DIR).filter(f => f.endsWith('.sql')).sort();
const sql = files.map(f => fs.readFileSync(path.join(DIR, f), 'utf8')).join('\n').replace(/--.*$/gm, '');
const TABLES = ['projects', 'runs', 'cost_entries', 'trend_videos', 'trend_research_runs'];

test('migration files are versioned and ordered', () => {
  assert.ok(files.length >= 1);
  for (const f of files) assert.match(f, /^\d{14}_[a-z0-9_]+\.sql$/);
});

test('only the approved tables exist, all with RLS and no client-role access', () => {
  const created = [...sql.matchAll(/create table (?:if not exists )?(?:public\.)?(\w+)/gi)].map(m => m[1]).sort();
  assert.deepEqual(created, [...TABLES].sort());
  for (const t of TABLES) {
    assert.match(sql, new RegExp(`alter table (?:public\\.)?${t}\\s+enable row level security`, 'i'), `RLS on ${t}`);
    assert.match(sql, new RegExp(`revoke all on table[^;]*\\bpublic\\.${t}\\b[^;]*\\banon\\b[^;]*\\bauthenticated\\b`, 'i'), `revoke on ${t}`);
  }
  for (const g of sql.match(/grant [^;]+;/gi) ?? []) assert.doesNotMatch(g.split(/\sto\s/i)[1] ?? '', /\b(anon|authenticated|public)\b/i, g);
  assert.doesNotMatch(sql, /create policy[^;]*using\s*\(\s*true\s*\)/i);
});

test('the cost ledger is append-only for the application role', () => {
  const grants = (sql.match(/grant [^;]+ on [^;]*cost_entries[^;]*;/gi) ?? []).join(' ');
  assert.match(grants, /select/i); assert.match(grants, /insert/i);
  assert.doesNotMatch(grants, /update|delete|truncate|all/i);
  assert.match(sql, /reject_cost_entries_change/);
});

test('delete is scoped to expiring research data; functions pin search_path; no vector/extensions', () => {
  for (const g of sql.match(/grant [^;]+;/gi) ?? []) {
    assert.doesNotMatch(g, /truncate/i, g);
    if (/delete/i.test(g)) assert.match(g, /on table public\.trend_videos to service_role/i, g);
  }
  const fns = sql.match(/create (?:or replace )?function[\s\S]*?\$\$[\s\S]*?\$\$/gi) ?? [];
  assert.ok(fns.length >= 3);
  for (const f of fns) assert.match(f, /set search_path/i);
  assert.doesNotMatch(sql, /\bvector\b|create extension/i);
});

test('mapping columns exist in the SQL (no drift)', () => {
  const { tableFor } = require('../studio/store/mapping');
  const body = t => (sql.match(new RegExp(`create table (?:if not exists )?(?:public\\.)?${t}\\s*\\(([\\s\\S]*?)\\n\\);`, 'i')) ?? [])[1] ?? '';
  const cols = t => new Set([...body(t).split('\n').map(l => l.trim().match(/^([a-z_]+)\s+\w/i)?.[1]).filter(Boolean), ...[...sql.matchAll(new RegExp(`alter table (?:public\\.)?${t}\\s+add column ([a-z_]+)`, 'gi'))].map(m => m[1])]);
  const samples = {
    projects: ['projects', { id: 'p', title: 't', schemaVersion: 1, specHash: 'h', spec: {}, sourceUpdatedAt: new Date().toISOString() }],
    runs: ['runs', { runId: '11111111-1111-4111-8111-111111111111', projectId: 'p', title: 't', status: 'running', startedAt: new Date().toISOString(), targets: [], steps: {} }],
    trend_videos: ['trend_videos', { id: 'youtube_abcdefghijk', provider: 'youtube', videoId: 'abcdefghijk', title: 't', channelId: 'c', channelTitle: 'c', publishedAt: '2026-12-14T00:00:00Z', queriedAt: '2026-12-14T00:00:00Z', expiresAt: '2027-01-12T00:00:00Z', durationIso: 'PT1M', durationSeconds: 60, viewCount: '10000', likeCount: '0', commentCount: null, shortsStatus: 'unverified', orientation: null, matches: [] }],
    trend_research_runs: ['trend_research_runs', { id: 'research1', provider: 'youtube', status: 'succeeded', startedAt: '2026-12-14T00:00:00Z', updatedAt: '2026-12-14T00:00:00Z', options: {}, usage: { requests: 2, searchQueries: 1, general: 1 }, accepted: 1 }],
  };
  const tableOf = { projects: 'projects', runs: 'runs', trend_videos: 'trend_videos', trend_research_runs: 'trend_research_runs' };
  for (const [coll, [c, doc]] of Object.entries(samples)) {
    let row; try { row = tableFor(c).toRow(doc); } catch (e) { assert.fail(`${coll}: ${e.message}`); }
    const known = cols(tableOf[coll]);
    for (const k of Object.keys(row)) assert.ok(known.has(k), `${tableOf[coll]}.${k} missing in migration`);
  }
});

test('research schema enforces expiry, exact counters and stale-write protection without scheduling jobs', () => {
  assert.match(sql, /expires_at <= queried_at \+ interval '29 days'/i);
  assert.match(sql, /create index trend_videos_expiry_idx[^;]*expires_at/i);
  assert.match(sql, /new\.expires_at <= now\(\)/i);
  assert.match(sql, /new\.queried_at < old\.queried_at/i);
  for (const column of ['view_count', 'like_count', 'comment_count']) assert.match(sql, new RegExp(`${column}\\s+text`, 'i'));
  assert.doesNotMatch(sql, /cron\.schedule|create extension/i);
});
