'use strict';
// Every YouTube response is injected. No external API or paid provider is called.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { localStore } = require('../studio/store');
const { createTrendsService, optionsFor, acquireLock } = require('../studio/trends');
const { createYouTubeClient } = require('../studio/providers/youtube');
const { normalizeVideo, eligible, compareViews, DAY_MS } = require('../studio/trends/model');
const { createQuota, quotaDay } = require('../studio/trends/quota');
const { runTrendsCommand } = require('../studio/trends/cli');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-trends-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
const AT = '2026-12-14T21:02:41.501Z', now = () => new Date(AT);
const id = n => `v${String(n).padStart(10, '0')}`;
const raw = (n = 1, extra = {}) => ({ id: id(n), snippet: { title: `Science ${n}`, channelId: 'channel-1', channelTitle: 'Science channel', publishedAt: '2026-12-13T23:59:59.123Z' }, contentDetails: { duration: 'PT1M' }, statistics: { viewCount: '10000', likeCount: '0' }, ...extra });
const storeFor = () => localStore(fs.mkdtempSync(path.join(TMP, 'store-')));
const response = (data, status = 200, headers) => new Response(JSON.stringify(data), { status, headers });
function youtubeMock(handler) {
  const calls = [];
  const fetchImpl = async (input, options) => {
    const url = new URL(input); assert.equal(url.host, 'www.googleapis.com');
    const method = url.pathname.split('/').pop(), params = Object.fromEntries(url.searchParams);
    calls.push({ method, params, options });
    if (handler) { const result = await handler({ method, params, call: calls.length }); if (result !== undefined) return result; }
    return method === 'search' ? response({ items: [{ id: { videoId: id(1) } }] }) : response({ items: params.id.split(',').map(v => raw(Number(v.slice(1)))) });
  };
  return { calls, fetchImpl };
}
function serviceFor({ store = storeFor(), mock = youtubeMock(), ...extra } = {}) {
  const { youtube } = require('../studio/providers/youtube');
  return { store, mock, service: createTrendsService({ store, config: {}, providerFor: () => ({ ...youtube, create: opts => youtube.create({ ...opts, apiKey: 'fake-youtube-key' }) }), now, fetchImpl: mock.fetchImpl, sleepImpl: async () => {}, ...extra }) };
}
const oneQuery = { topics: ['history'], languages: ['es'] };

test('default research covers six topics in both languages and deduplicates all queries', async () => {
  const { service, mock, store } = serviceFor();
  const result = await service.research();
  assert.equal(result.run.status, 'succeeded'); assert.equal(result.videos.length, 1);
  assert.equal(mock.calls.filter(c => c.method === 'search').length, 12);
  assert.equal(mock.calls.filter(c => c.method === 'videos').length, 1);
  assert.deepEqual(result.run.usage, { requests: 13, searchQueries: 12, general: 1 });
  for (const c of mock.calls.filter(c => c.method === 'search')) {
    assert.equal(c.params.order, 'viewCount'); assert.equal(c.params.videoDuration, 'short');
    assert.equal(c.params.publishedAfter, '2026-12-07T21:02:41.501Z');
    assert.equal(c.params.publishedBefore, AT); assert.equal(c.params.maxResults, '50');
    assert.ok(['es', 'en'].includes(c.params.relevanceLanguage));
  }
  const v = store.all('trend_videos')[0];
  assert.equal(v.matches.length, 12); assert.equal(v.publishedAt, '2026-12-13T23:59:59.123Z'); assert.equal(v.queriedAt, AT);
  assert.equal(v.expiresAt, '2027-01-12T21:02:41.501Z'); assert.equal(v.likeCount, '0'); assert.equal(v.commentCount, null);
  assert.equal(v.shortsStatus, 'unverified'); assert.equal(v.orientation, null);
  const top = await service.top(); assert.equal(top.videos.length, 1); assert.equal(top.snapshot, true);
  await service.status(); assert.equal(mock.calls.length, 13, 'top/status never contact YouTube');
});

test('pagination batches <=50 statistics ids and skips ids seen on earlier pages', async () => {
  const mock = youtubeMock(({ method, params }) => {
    if (method === 'search') return response(params.pageToken ? { items: [1, 50, 51].map(n => ({ id: { videoId: id(n) } })) } : { nextPageToken: 'page2', items: Array.from({ length: 50 }, (_, n) => ({ id: { videoId: id(n + 1) } })) });
  });
  const { service } = serviceFor({ mock });
  const res = await service.research({ ...oneQuery, maxPages: 2 });
  assert.equal(res.videos.length, 51); assert.equal(res.run.status, 'succeeded');
  assert.deepEqual(mock.calls.filter(c => c.method === 'videos').map(c => c.params.id.split(',').length), [50, 1]);
  assert.equal(mock.calls[2].params.pageToken, 'page2');
});

test('filter duration <=180, configured views, dates and unavailable fields', async () => {
  const items = [
    raw(1, { contentDetails: { duration: 'PT3M' } }),
    raw(2, { contentDetails: { duration: 'PT3M1S' } }),
    raw(3, { statistics: { viewCount: '9999' } }), raw(4, { statistics: { likeCount: '5' } }),
    raw(5, { contentDetails: {} }), raw(6, { statistics: { viewCount: '0' } }),
    raw(7, { snippet: { ...raw().snippet, publishedAt: '2020-01-01T00:00:00Z' } }),
    raw(8, { snippet: { ...raw().snippet, publishedAt: '2027-01-01T00:00:00Z' } }),
  ];
  const mock = youtubeMock(({ method }) => response(method === 'search' ? { items: items.map(v => ({ id: { videoId: v.id } })) } : { items }));
  const { service, store } = serviceFor({ mock });
  const res = await service.research(oneQuery);
  assert.deepEqual(res.videos.map(v => v.videoId), [id(1)]); assert.equal(store.all('trend_videos').length, 1);
  const v = normalizeVideo(raw(6, { statistics: { viewCount: '0', likeCount: '0', commentCount: '0' } }), AT);
  assert.equal(v.viewCount, '0'); assert.equal(v.commentCount, '0'); assert.ok(eligible(v, { minViews: 0 }));
  assert.ok(!eligible(v)); assert.equal((await service.top({ minViews: '10001' })).videos.length, 0);
});

test('counter precision and raw-view sorting survive values above Number.MAX_SAFE_INTEGER', () => {
  const a = normalizeVideo(raw(1, { statistics: { viewCount: '9007199254740993' } }), AT);
  const b = normalizeVideo(raw(2, { statistics: { viewCount: '9007199254740992' } }), AT);
  assert.deepEqual([b, a].sort(compareViews).map(v => v.viewCount), ['9007199254740993', '9007199254740992']);
  assert.throws(() => normalizeVideo(raw(1, { statistics: { viewCount: '-1' } }), AT), e => e.code === 'YOUTUBE_INVALID_RESPONSE');
});

test('bounded retries count failed requests and persist reservations across service instances', async () => {
  const mock = youtubeMock(({ call }) => call === 1 ? response({ error: {} }, 503) : undefined);
  const { service, store } = serviceFor({ mock });
  const res = await service.research(oneQuery);
  assert.equal(res.run.status, 'succeeded'); assert.deepEqual(res.run.usage, { requests: 3, searchQueries: 2, general: 1 });
  const next = serviceFor({ store });
  const status = await next.service.status(); assert.equal(status.quota.localReservations.searchQueries, 2);
  assert.equal(status.quota.projectBalanceKnown, false);
});

test('network timeouts are retried and credential-bearing errors never escape', async () => {
  let attempts = 0;
  const secret = 'fake-secret-must-not-leak';
  const client = createYouTubeClient({ apiKey: secret, sleepImpl: async () => {}, beforeRequest: () => attempts++, fetchImpl: async () => { throw new Error(`https://host?key=${secret}`); } });
  await assert.rejects(() => client.search({ query: 'science' }), e => { assert.equal(e.code, 'YOUTUBE_NETWORK'); assert.equal(e.cause, undefined); assert.ok(!JSON.stringify(e).includes(secret)); assert.ok(!e.stack.includes(secret)); return true; });
  assert.equal(attempts, 3);
});

test('API quota errors block the affected bucket until Pacific midnight, without retries', async () => {
  const mock = youtubeMock(() => response({ error: { errors: [{ reason: 'quotaExceeded' }], message: 'do not log this' } }, 403));
  const { service } = serviceFor({ mock });
  const first = await service.research(oneQuery); assert.equal(first.error.code, 'YOUTUBE_QUOTA_EXCEEDED');
  assert.equal(first.dailyQuota.searchQueries, 1); assert.deepEqual(first.dailyQuota.blocked, ['searchQueries']);
  const second = await service.research(oneQuery); assert.equal(second.error.code, 'TRENDS_DAILY_QUOTA'); assert.equal(mock.calls.length, 1);
  assert.equal(quotaDay(new Date('2026-12-15T07:59:59Z')), '2026-12-14');
  assert.equal(quotaDay(new Date('2026-12-15T08:00:00Z')), '2026-12-15');
});

test('request/daily limits preserve partial results and prevent additional API requests', async () => {
  const { service, mock } = serviceFor();
  const res = await service.research({ topics: ['history'], maxRequests: 2 });
  assert.equal(res.run.status, 'partial'); assert.equal(res.error.code, 'TRENDS_REQUEST_LIMIT'); assert.equal(mock.calls.length, 2);
  const limited = serviceFor({ config: { dailyLimits: { searchQueries: 1, general: 1 } } });
  const r = await limited.service.research({ topics: ['history'] });
  assert.equal(r.run.status, 'partial'); assert.equal(r.error.code, 'TRENDS_DAILY_QUOTA'); assert.equal(limited.mock.calls.length, 2);
});

test('retries cannot bypass the per-run request cap', async () => {
  const mock = youtubeMock(() => response({ error: {} }, 429));
  const { service } = serviceFor({ mock });
  const r = await service.research({ ...oneQuery, maxRequests: 2 });
  assert.equal(r.error.code, 'TRENDS_REQUEST_LIMIT'); assert.equal(mock.calls.length, 2);
});

test('access denied and long Retry-After stop safely; malformed responses fail explicitly', async () => {
  for (const [responseImpl, code] of [
    [() => response({ error: { message: 'secret fake-youtube-key' } }, 403), 'YOUTUBE_ACCESS_DENIED'],
    [() => response({ error: {} }, 429, { 'Retry-After': '60' }), 'YOUTUBE_RETRY_LATER'],
    [() => response({ nope: [] }), 'YOUTUBE_INVALID_RESPONSE'],
  ]) {
    const mock = youtubeMock(responseImpl), { service } = serviceFor({ mock });
    const result = await service.research(oneQuery); assert.equal(result.error.code, code); assert.equal(mock.calls.length, 1);
    assert.ok(!JSON.stringify(result).includes('fake-youtube-key'));
  }
});

test('repeated page tokens are detected and page limits stop pagination', async () => {
  const mock = youtubeMock(({ method }) => method === 'search' ? response({ items: [{ id: { videoId: id(1) } }], nextPageToken: 'same' }) : undefined);
  const { service } = serviceFor({ mock });
  const r = await service.research({ ...oneQuery, maxPages: 3 });
  assert.equal(r.error.code, 'TRENDS_PAGINATION_LOOP'); assert.equal(r.run.status, 'partial'); assert.equal(mock.calls.length, 3);
  const capped = serviceFor({ mock: youtubeMock(({ method }) => method === 'search' ? response({ items: [], nextPageToken: 'next' }) : undefined) });
  const done = await capped.service.research({ ...oneQuery, maxPages: 1 }); assert.equal(done.run.status, 'succeeded'); assert.equal(capped.mock.calls.length, 1);
});

test('missing/inaccessible or newly disqualified videos invalidate the previous snapshot', async () => {
  const { service, store } = serviceFor(); await service.research(oneQuery);
  const omitted = serviceFor({ store, mock: youtubeMock(({ method }) => method === 'videos' ? response({ items: [] }) : undefined) });
  await omitted.service.research(oneQuery); assert.equal(store.all('trend_videos').length, 0);
  await service.research(oneQuery);
  const belowThreshold = serviceFor({ store, mock: youtubeMock(({ method }) => method === 'videos' ? response({ items: [raw(1, { statistics: { viewCount: '0' } })] }) : undefined) });
  await belowThreshold.service.research(oneQuery); assert.equal(store.all('trend_videos').length, 0);
});

test('TTL physically removes expired snapshots on offline top/status', async () => {
  const { service, store } = serviceFor(); await service.research(oneQuery);
  const later = serviceFor({ store, now: () => new Date(Date.parse(AT) + 29 * DAY_MS) });
  const top = await later.service.top({ offline: true }); assert.deepEqual(top.videos, []);
  assert.equal(store.all('trend_videos').length, 0);
  assert.equal(fs.readdirSync(path.join(store.dir, 'trend_videos')).length, 0);
  assert.throws(() => store.remove('costs', 'x'), e => e.code === 'STORE_DELETE_UNSUPPORTED');
});

test('corrupt quota state blocks spending and daily rollover starts a fresh reservation', () => {
  const { youtube } = require('../studio/providers/youtube'), local = storeFor();
  const q = createQuota({ local, provider: youtube, now, maxRequests: 2 }); q.reserve('search');
  local.put('trends_quota', `youtube_${quotaDay(now())}`, { requests: -1 });
  assert.throws(() => q.reserve('search'), e => e.code === 'TRENDS_QUOTA_STATE');
  const tomorrow = createQuota({ local, provider: youtube, now: () => new Date('2026-12-15T08:00:00Z'), maxRequests: 1 });
  tomorrow.reserve('search'); assert.equal(tomorrow.daily().searchQueries, 1);
});

test('options reject unsafe values and a missing key never performs a request', async () => {
  for (const opts of [{ minViews: -1 }, { minViews: true }, { minViews: 9007199254740992 }, { maxPages: true }, { days: 30 }, { topics: ['unknown'] }, { languages: ['fr'] }, { maxRequests: 201 }]) assert.throws(() => optionsFor(opts), e => e.code === 'TRENDS_INVALID_OPTIONS');
  assert.throws(() => createYouTubeClient({ apiKey: '' }), e => e.code === 'YOUTUBE_NOT_CONFIGURED');
  assert.ok(!JSON.stringify(optionsFor({}, { apiKey: 'secret', dailyLimits: { apiKey: 'secret' } })).includes('secret'));
  const { service } = serviceFor({ providerFor: () => ({ paid: true }) });
  await assert.rejects(() => service.research(oneQuery), e => e.code === 'TRENDS_PAID_PROVIDER');
});

test('local lock prevents concurrent reservations and recovers a dead process lock', () => {
  const local = storeFor(), release = acquireLock(local.dir);
  assert.throws(() => acquireLock(local.dir), e => e.code === 'TRENDS_LOCKED'); release();
  fs.writeFileSync(path.join(local.dir, 'trends.lock'), JSON.stringify({ pid: 2147483647 }));
  acquireLock(local.dir)();
});

test('CLI validates subcommands/options and JSON keeps missing fields distinct from zero', async () => {
  const { service } = serviceFor(), lines = [];
  const r = await runTrendsCommand({ positional: ['trends', 'research'], flags: { topics: 'history', languages: 'es', json: true }, service, log: s => lines.push(s) });
  assert.equal(r.run.status, 'succeeded'); const json = JSON.parse(lines[0]);
  assert.equal(json.videos[0].likeCount, '0'); assert.equal(json.videos[0].commentCount, null);
  for (const [positional, flags] of [[['trends', 'x'], {}], [['trends', 'top', 'extra'], {}], [['trends', 'research'], { offline: true }], [['trends', 'status'], { days: '7' }], [['trends', 'top'], { limit: true }]]) await assert.rejects(() => runTrendsCommand({ positional, flags, service }), e => e.code === 'CLI_USAGE');
});

test('real CLI top/status execute offline in an isolated store without contacting YouTube', () => {
  const store = storeFor();
  for (const sub of ['top', 'status']) {
    const child = spawnSync(process.execPath, ['studio/cli.js', 'trends', sub, '--json', '--offline'], { cwd: path.join(__dirname, '..'), encoding: 'utf8', env: { ...process.env, STUDIO_STORE_DRIVER: 'local', STUDIO_STORE_DIR: store.dir, YOUTUBE_API_KEY: '' } });
    assert.equal(child.status, 0, child.stderr); const json = JSON.parse(child.stdout);
    if (sub === 'top') assert.deepEqual(json.videos, []);
    else { assert.equal(json.cachedVideos, 0); assert.equal(json.quota.projectBalanceKnown, false); }
  }
});
