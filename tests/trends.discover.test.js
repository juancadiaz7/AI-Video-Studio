'use strict';
// Every YouTube response is injected. No external API or paid provider is called.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { localStore } = require('../studio/store');
const { youtube } = require('../studio/providers/youtube');
const { discoverTrends, CACHE_TTL_MS } = require('../studio/trends/discover');
const { runTrendsCommand } = require('../studio/trends/cli');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-discover-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
const AT = Date.parse('2026-12-21T12:00:00Z');
const id = n => `v${String(n).padStart(10, '0')}`;
const item = (n, title, views, { snippet = {}, duration = 'PT40S' } = {}) => ({
  id: id(n), contentDetails: { duration }, statistics: { viewCount: String(views) },
  snippet: { title, channelId: `channel-${n}`, channelTitle: `Channel ${n}`, publishedAt: '2026-12-20T12:00:00Z', categoryId: '28', ...snippet },
});
const ITEMS = [
  item(1, 'The science of black holes', 900),
  item(2, 'La historia del imperio romano', 100),
  item(3, 'The science of black holes #shorts', 800),
  item(4, 'Ancient history official song', 700),
  item(5, 'Science experiment in Minecraft', 600, { snippet: { categoryId: '20' } }),
  item(6, 'विज्ञान science', 500),
  item(7, 'A ciencia que voce não conhece', 400, { snippet: { defaultAudioLanguage: 'pt-BR' } }),
  item(8, '😭 #science #college', 300),
  item(9, 'My new kitchen is here', 250, { snippet: { categoryId: '22' } }),
  item(10, 'Old science news from space', 200, { snippet: { publishedAt: '2026-12-18T12:00:00Z' } }),
  item(11, 'A very long science documentary', 190, { duration: 'PT10M' }),
  item(12, 'Space facts part one', 180, { snippet: { channelId: 'same' } }),
  item(13, 'Space facts part two', 170, { snippet: { channelId: 'same' } }),
  item(14, 'Space facts part three', 160, { snippet: { channelId: 'same' } }),
];

function setup({ failAfterSearches = Infinity } = {}) {
  const calls = [];
  const fetchImpl = async input => {
    const url = new URL(input), method = url.pathname.split('/').pop();
    calls.push(method);
    if (method === 'search' && calls.filter(c => c === 'search').length > failAfterSearches) return new Response('{"error":{"errors":[{"reason":"quotaExceeded"}]}}', { status: 403 });
    const items = method === 'search' ? ITEMS.map(v => ({ id: { videoId: v.id } })) : ITEMS.filter(v => url.searchParams.get('id').split(',').includes(v.id));
    return new Response(JSON.stringify({ items }));
  };
  const store = localStore(fs.mkdtempSync(path.join(TMP, 'store-')));
  const clock = { at: AT };
  const dependencies = { store, config: {}, now: () => new Date(clock.at), fetchImpl, provider: { ...youtube, create: opts => youtube.create({ ...opts, apiKey: 'fake-youtube-key' }) } };
  return { calls, store, clock, dependencies };
}

test('discover keeps only recent, relevant, es/en, non-duplicated videos', async () => {
  const { dependencies, store } = setup();
  const result = await discoverTrends({}, dependencies);
  assert.deepEqual(result.videos.map(v => v.url.slice(-11)), [id(1), id(12), id(13), id(2)]);
  assert.deepEqual(result.videos[0], { rank: 1, title: 'The science of black holes', url: `https://www.youtube.com/watch?v=${id(1)}`, views: 900, publishedAt: '2026-12-20T12:00:00Z', channel: 'Channel 1', language: 'en', topic: 'ciencia', durationSeconds: 40, likes: null, comments: null, description: null });
  assert.deepEqual(result.quotaUsed, { requests: 11, searchQueries: 10, general: 1 });
  assert.equal(store.all('trend_videos').length, 0);
  assert.equal(store.all('trend_research_runs').length, 0);
  // Spanish keeps a seat even when English videos have more views.
  assert.deepEqual((await discoverTrends({ limit: '2' }, dependencies)).videos.map(v => v.language), ['en', 'es']);
});

test('discover reuses the temporary cache until it expires or --refresh is used', async () => {
  const { dependencies, calls, clock } = setup();
  await discoverTrends({}, dependencies);
  const spent = calls.length;
  const again = await discoverTrends({ limit: '1' }, dependencies);
  assert.equal(again.cached, true); assert.equal(calls.length, spent);
  assert.equal((await discoverTrends({ refresh: true }, dependencies)).cached, false);
  clock.at += CACHE_TTL_MS;
  assert.equal((await discoverTrends({}, dependencies)).cached, false);
  assert.equal(calls.length, spent * 3);
});

test('discover shows partial results on quota failure without caching them', async () => {
  const { dependencies } = setup({ failAfterSearches: 1 });
  const result = await discoverTrends({}, dependencies);
  assert.equal(result.error.code, 'YOUTUBE_QUOTA_EXCEEDED'); assert.ok(result.videos.length);
  await assert.rejects(() => discoverTrends({}, dependencies), e => e.code === 'TRENDS_DAILY_QUOTA');
});

test('discover CLI prints the required fields, exports JSON and rejects other flags', async () => {
  const { dependencies } = setup();
  const service = { discover: input => discoverTrends(input, dependencies) };
  const run = async flags => { let output = ''; await runTrendsCommand({ positional: ['trends', 'discover'], flags, service, log: s => { output += s; } }); return output; };
  const text = await run({ days: '2', limit: '20' });
  for (const part of ['The science of black holes', `https://www.youtube.com/watch?v=${id(1)}`, '900 visualizaciones', '2026-12-20T12:00:00Z', 'Channel 1']) assert.ok(text.includes(part), part);
  assert.equal(JSON.parse(await run({ json: true })).videos.length, 4);
  for (const flags of [{ topics: 'history' }, { json: 'yes' }]) await assert.rejects(() => run(flags), e => e.code === 'CLI_USAGE');
});
