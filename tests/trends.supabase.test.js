'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { localStore } = require('../studio/store');
const { replicatedStore, createClient } = require('../studio/store/supabase');
const { tableFor } = require('../studio/store/mapping');
const { createTrendsService } = require('../studio/trends');
const { normalizeVideo, DAY_MS } = require('../studio/trends/model');
const { youtube } = require('../studio/providers/youtube');
const { createMockPostgrest } = require('./helpers/mock-postgrest');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-trends-sb-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
// Current timestamps keep mock server expiry checks independent of calendar date.
const AT = new Date().toISOString(), now = () => new Date(AT);
function video(n = 1, at = AT) {
  const v = normalizeVideo({
    id: `v${String(n).padStart(10, '0')}`,
    snippet: { title: `Science ${n}`, channelId: 'channel', channelTitle: 'Channel', publishedAt: new Date(Date.parse(at) - DAY_MS).toISOString() },
    contentDetails: { duration: 'PT1M' }, statistics: { viewCount: '9007199254740993', likeCount: '0' },
  }, at);
  v.matches = [{ topic: 'science', language: 'es' }]; return v;
}
function run(id = 'research1', status = 'succeeded') {
  return { id, provider: 'youtube', status, startedAt: AT, updatedAt: AT, options: { topics: ['science'], languages: ['es'], days: 7, minViews: '10000', maxPages: 1, maxRequests: 30 }, usage: { requests: 2, searchQueries: 1, general: 1 }, accepted: 1, errorCode: null };
}
async function setup(fn, { maxRows = 1 } = {}) {
  const mock = createMockPostgrest({ maxRows }), url = await mock.start();
  const make = ({ dir = fs.mkdtempSync(path.join(TMP, 'store-')), ...opts } = {}) => replicatedStore({ local: localStore(dir), client: createClient({ url, key: mock.key }), executorId: 'test', retryDelayMs: 0, now, ...opts });
  try { await fn({ mock, make, store: make() }); } finally { await mock.stop(); }
}
const queued = store => fs.readdirSync(path.join(store.dir, '_outbox')).filter(n => n.endsWith('.json'));

test('research replica delivers idempotently without projects and downloads capped pages on another machine', () => setup(async ({ mock, make, store }) => {
  for (const n of [1, 2, 3]) { const v = video(n); store.put('trend_videos', v.id, v); }
  store.put('trend_research_runs', 'research1', run());
  // Research commands must leave unrelated production writes queued.
  store.put('projects', 'p', { id: 'p', title: 'Production', schemaVersion: 1, specHash: 'h', spec: {}, sourceUpdatedAt: AT });
  const synced = await store.syncTrends(); assert.equal(synced.ok, true, JSON.stringify(synced));
  assert.equal(mock.tables.trend_videos.size, 3); assert.equal(mock.tables.trend_research_runs.size, 1);
  assert.equal(mock.tables.projects.size, 0); assert.equal(queued(store).length, 1);
  assert.ok(mock.log.every(r => !['projects', 'runs', 'cost_entries'].includes(r.table)));
  assert.equal(mock.tables.trend_videos.get(video().id).view_count, '9007199254740993');
  assert.equal(mock.tables.trend_videos.get(video().id).like_count, '0');
  assert.equal(mock.tables.trend_videos.get(video().id).comment_count, null);
  const second = make(); assert.equal((await second.syncTrends()).ok, true);
  assert.equal(second.all('trend_videos').length, 3); assert.equal(second.all('trend_research_runs').length, 1);
  assert.equal(second.get('trend_videos', video().id).publishedAt, video().publishedAt);
  assert.equal(second.get('trend_videos', video().id).queriedAt, AT);
  assert.ok(mock.log.filter(r => r.method === 'GET' && r.table === 'trend_videos').length >= 4);
  assert.equal((await store.syncTrends()).ok, true); assert.equal(mock.tables.trend_videos.size, 3);
}));

test('missing migration preserves local research and queue; recovery delivers it later', () => setup(async ({ mock, store }) => {
  mock.opts.schemaMissing = true;
  const service = createTrendsService({ store, config: {}, now,
    providerFor: () => ({ ...youtube, create: opts => youtube.create({ ...opts, apiKey: 'fake-key' }) }),
    fetchImpl: async input => {
      const method = new URL(input).pathname.split('/').pop();
      const v = video();
      return new Response(JSON.stringify(method === 'search' ? { items: [{ id: { videoId: v.videoId } }] } : { items: [{ id: v.videoId, snippet: { title: v.title, channelId: v.channelId, channelTitle: v.channelTitle, publishedAt: v.publishedAt }, contentDetails: { duration: v.durationIso }, statistics: { viewCount: v.viewCount, likeCount: v.likeCount } }] }));
    },
  });
  const res = await service.research({ topics: ['science'], languages: ['es'] });
  assert.equal(res.run.status, 'succeeded'); assert.equal(res.videos.length, 1);
  assert.equal(res.replication.ok, false); assert.equal(res.replication.error.code, 'STORE_SCHEMA_MISSING');
  assert.equal(store.all('trend_videos').length, 1); assert.ok(queued(store).length >= 2);
  mock.opts.schemaMissing = false;
  assert.equal((await store.syncTrends()).ok, true); assert.equal(queued(store).length, 0);
  assert.equal(mock.tables.trend_research_runs.size, 1); assert.equal(mock.tables.trend_videos.size, 1);
  assert.equal(mock.tables.trend_research_runs.values().next().value.status, 'succeeded');
}));

test('expired snapshots disappear physically from local data, outbox, quarantine and remote', () => setup(async ({ mock, store }) => {
  const old = video(1, new Date(Date.parse(AT) - 30 * DAY_MS).toISOString());
  store.put('trend_videos', old.id, old);
  mock.tables.trend_videos.set(old.id, tableFor('trend_videos').toRow(old));
  const rejected = path.join(store.dir, '_outbox', 'rejected'); fs.mkdirSync(rejected);
  const file = path.join(rejected, 'expired.json');
  fs.writeFileSync(file, JSON.stringify({ collection: 'trend_videos', row: tableFor('trend_videos').toRow(old) }));
  fs.writeFileSync(`${file}.reason`, 'test rejection');
  const sync = await store.syncTrends(); assert.equal(sync.ok, true, JSON.stringify(sync));
  assert.equal(store.all('trend_videos').length, 0); assert.equal(queued(store).length, 0);
  assert.equal(fs.readdirSync(rejected).length, 0); assert.equal(mock.tables.trend_videos.size, 0);
  assert.ok(!mock.log.some(r => r.method === 'POST' && r.table === 'trend_videos'), 'never upload expired snapshots');
}));

test('default store flush also discards expired research copies without touching existing ledgers', () => setup(async ({ mock, store }) => {
  const old = video(1, new Date(Date.parse(AT) - 30 * DAY_MS).toISOString());
  store.put('trend_videos', old.id, old);
  assert.equal((await store.flush()).pending, 0); assert.equal(store.all('trend_videos').length, 0);
  assert.equal(mock.log.length, 0);
}));

test('older queued snapshots cannot overwrite fresh remote data', () => setup(async ({ mock, store }) => {
  const fresh = video(), older = { ...fresh, title: 'Old title', queriedAt: new Date(Date.parse(AT) - DAY_MS).toISOString(), expiresAt: new Date(Date.parse(fresh.expiresAt) - DAY_MS).toISOString() };
  store.put('trend_videos', fresh.id, fresh); await store.flush();
  store.put('trend_videos', older.id, older); await store.flush();
  assert.equal(mock.tables.trend_videos.get(fresh.id).title, fresh.title);
  assert.equal((await store.syncTrends()).ok, true); assert.equal(store.get('trend_videos', fresh.id).title, fresh.title);
}));

test('durable tombstones remove invalidated videos and respect a newer remote snapshot', () => setup(async ({ mock, store }) => {
  const v = video(); store.put('trend_videos', v.id, v); await store.flush();
  store.remove('trend_videos', v.id); assert.equal(store.get('trend_videos', v.id), null);
  assert.equal((await store.flush()).pending, 0); assert.equal(mock.tables.trend_videos.size, 0);
  store.put('trend_videos', v.id, v); store.remove('trend_videos', v.id);
  await store.flush(); assert.equal(mock.tables.trend_videos.size, 0, 'queued upsert must lose to its later tombstone');
  mock.tables.trend_videos.set(v.id, { ...tableFor('trend_videos').toRow(v), queried_at: new Date(Date.parse(AT) + 1000).toISOString() });
  store.remove('trend_videos', v.id); await store.flush(); assert.equal(mock.tables.trend_videos.size, 1, 'old deletion must not erase a newer refresh');
}));

test('offline inspection cleans local API data and performs no remote requests', () => setup(async ({ mock, store }) => {
  const old = video(1, new Date(Date.parse(AT) - 30 * DAY_MS).toISOString()); store.put('trend_videos', old.id, old);
  const r = await store.syncTrends({ offline: true }); assert.equal(r.offline, true); assert.equal(mock.log.length, 0);
  assert.equal(store.all('trend_videos').length, 0); assert.equal(queued(store).length, 0);
}));

test('cleanup handles expired temporary files and corrupt research copies without deleting ledger fragments', () => setup(async ({ store }) => {
  const old = video(1, new Date(Date.parse(AT) - 30 * DAY_MS).toISOString());
  const dir = path.join(store.dir, 'trend_videos'); fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, `${old.id}.json.123.tmp`), JSON.stringify(old));
  fs.writeFileSync(path.join(dir, 'corrupt.json'), '{broken research snapshot');
  const recent = path.join(dir, 'fresh.json.123.tmp'); fs.writeFileSync(recent, '{active write');
  const abandoned = path.join(dir, 'old.json.123.tmp'); fs.writeFileSync(abandoned, '{abandoned');
  const oldMtime = new Date(Date.parse(AT) - 30 * DAY_MS); fs.utimesSync(abandoned, oldMtime, oldMtime);
  const outbox = path.join(store.dir, '_outbox');
  fs.writeFileSync(path.join(outbox, 'expired.json.123.tmp'), JSON.stringify({ collection: 'trend_videos', row: tableFor('trend_videos').toRow(old) }));
  fs.writeFileSync(path.join(outbox, 'corrupt-research.json'), '{"collection":"trend_videos","row":');
  const fragment = path.join(outbox, 'research-fragment.json.123.tmp'); fs.writeFileSync(fragment, '{"collection":"trend_videos","row":'); fs.utimesSync(fragment, oldMtime, oldMtime);
  const ledger = path.join(outbox, 'cost-fragment.json.123.tmp'); fs.writeFileSync(ledger, '{"collection":"costs","row":'); fs.utimesSync(ledger, oldMtime, oldMtime);
  store.pruneTrends({ now: now() });
  assert.deepEqual(fs.readdirSync(dir), ['fresh.json.123.tmp']);
  assert.deepEqual(queued(store), []);
  assert.deepEqual(fs.readdirSync(outbox), ['cost-fragment.json.123.tmp']);
  assert.ok(fs.existsSync(recent));
}));

test('a complete remote scan invalidates local snapshots deleted on another machine', () => setup(async ({ make, store }) => {
  const v = video(); store.put('trend_videos', v.id, v); await store.syncTrends();
  const other = make(); await other.syncTrends(); assert.equal(other.all('trend_videos').length, 1);
  store.remove('trend_videos', v.id); await store.syncTrends();
  await other.syncTrends(); assert.equal(other.all('trend_videos').length, 0);
}));

test('pending research on an unapplied schema never blocks existing production ledger sync', () => setup(async ({ mock, store }) => {
  mock.opts.missingTables = ['trend_videos', 'trend_research_runs'];
  const v = video(); store.put('trend_videos', v.id, v); store.put('trend_research_runs', 'research1', run());
  store.put('projects', 'p', { id: 'p', title: 'Production', schemaVersion: 1, specHash: 'h', spec: {}, sourceUpdatedAt: AT });
  const r = await store.sync(); assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(mock.tables.projects.size, 1); assert.equal(queued(store).length, 2);
  assert.ok(mock.log.every(r => !r.table.startsWith('trend_')));
}));

test('strict mapping whitelists metadata, caps retention, and does not transmit credentials in run options', () => {
  const v = video(), row = tableFor('trend_videos').toRow({ ...v, apiKey: 'never-transmit', score: 100 });
  assert.ok(!JSON.stringify(row).includes('never-transmit')); assert.ok(!('score' in row));
  assert.throws(() => tableFor('trend_videos').toRow({ ...v, expiresAt: new Date(Date.parse(AT) + 30 * DAY_MS).toISOString() }), e => e.code === 'STORE_INVALID_RECORD');
  assert.throws(() => tableFor('trend_videos').toRow({ ...v, shortsStatus: 'confirmed' }), e => e.code === 'STORE_INVALID_RECORD');
  const operational = run(); operational.options.apiKey = 'never-transmit';
  assert.ok(!JSON.stringify(tableFor('trend_research_runs').toRow(operational)).includes('never-transmit'));
});

test('descriptions retain unavailable versus empty values through local and remote snapshots', () => setup(async ({ make, store }) => {
  for (const [n, description] of [[1, 'Texto público disponible.'], [2, ''], [3, null]]) {
    const v = { ...video(n), description }; store.put('trend_videos', v.id, v);
  }
  assert.equal((await store.syncTrends()).ok, true);
  const second = make(); assert.equal((await second.syncTrends()).ok, true);
  assert.equal(second.get('trend_videos', video(1).id).description, 'Texto público disponible.');
  assert.equal(second.get('trend_videos', video(2).id).description, '');
  assert.equal(second.get('trend_videos', video(3).id).description, null);
}));
