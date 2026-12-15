'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { StudioError } = require('../core/errors');
const { ensureDir } = require('../core/fsx');
const { loadConfig } = require('../config');
const { getStore, localStore } = require('../store');
const { getProvider } = require('../providers');
const { TOPICS, DAY_MS, RETENTION_DAYS, integer, eligible, expired, compareViews } = require('./model');
const { createQuota, DEFAULT_LIMITS, quotaDay } = require('./quota');

const DEFAULTS = { provider: 'youtube', days: 7, minViews: 10000, maxPages: 1, maxRequests: 30, attempts: 3, timeoutMs: 15000, retryDelayMs: 500, limit: 10 };
function optionsFor(input = {}, config = {}) {
  const o = { ...DEFAULTS, ...config, ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) };
  if (typeof o.provider !== 'string' || !/^[a-z][a-z0-9-]*$/.test(o.provider)) throw new StudioError('TRENDS_INVALID_OPTIONS', 'Invalid research provider.');
  for (const [name, min, max] of [['days', 1, 29], ['maxPages', 1, 10], ['maxRequests', 1, 200], ['attempts', 1, 3], ['timeoutMs', 1, 30000], ['retryDelayMs', 0, 5000], ['limit', 1, 1000]]) o[name] = integer(o[name], name, min, max);
  if (!['string', 'number'].includes(typeof o.minViews) || !/^\d{1,20}$/.test(String(o.minViews)) || BigInt(o.minViews) > 18446744073709551615n || typeof o.minViews === 'number' && !Number.isSafeInteger(o.minViews)) throw new StudioError('TRENDS_INVALID_OPTIONS', 'minViews must be an unsigned integer (use a string for large values).');
  o.minViews = String(o.minViews);
  for (const [key, allowed] of [['topics', Object.keys(TOPICS)], ['languages', ['es', 'en']]]) {
    o[key] = o[key] ?? allowed;
    if (!Array.isArray(o[key]) || !o[key].length || o[key].some(v => !allowed.includes(v))) throw new StudioError('TRENDS_INVALID_OPTIONS', `${key} must contain values from: ${allowed.join(', ')}.`);
    o[key] = [...new Set(o[key])];
  }
  o.dailyLimits = { ...DEFAULT_LIMITS, ...o.dailyLimits };
  for (const key of Object.keys(DEFAULT_LIMITS)) o.dailyLimits[key] = integer(o.dailyLimits[key], `dailyLimits.${key}`, 1, DEFAULT_LIMITS[key]);
  o.dailyLimits = Object.fromEntries(Object.keys(DEFAULT_LIMITS).map(key => [key, o.dailyLimits[key]]));
  // Only documented operational options enter local/remote run logs or status output.
  return Object.fromEntries([...Object.keys(DEFAULTS), 'topics', 'languages', 'dailyLimits'].map(key => [key, o[key]]));
}

/** Serializes research, cleanup and quota reservations across local CLI processes. */
function acquireLock(dir) {
  const file = path.join(ensureDir(dir), 'trends.lock'), token = crypto.randomUUID();
  for (let attempt = 0; attempt < 2; attempt++) {
    let fd;
    try { fd = fs.openSync(file, 'wx'); }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let holder;
      try { holder = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* an active writer may still be writing */ }
      let alive = false;
      if (Number.isInteger(holder?.pid) && holder.pid > 0) {
        try { process.kill(holder.pid, 0); alive = true; } catch (e) { alive = e.code === 'EPERM'; }
      } else alive = Date.now() - fs.statSync(file).mtimeMs < 300000;
      if (alive) throw new StudioError('TRENDS_LOCKED', 'Another trends command is using this local store.');
      fs.rmSync(file, { force: true }); continue;
    }
    try { fs.writeSync(fd, JSON.stringify({ pid: process.pid, token })); } finally { fs.closeSync(fd); }
    return () => { if (JSON.parse(fs.readFileSync(file, 'utf8')).token === token) fs.rmSync(file, { force: true }); };
  }
  throw new StudioError('TRENDS_LOCKED', 'Could not acquire the trends lock.');
}

function createTrendsService({ store = getStore(), config = loadConfig().trends, providerFor = id => getProvider('research', id), now = () => new Date(), fetchImpl = globalThis.fetch, sleepImpl } = {}) {
  // Operational quota data is intentionally local, even when API snapshots replicate.
  const local = localStore(store.dir);
  async function locked(action) {
    const release = acquireLock(store.dir);
    try { store.pruneTrends({ now: now() }); return await action(); } finally { release(); }
  }
  const replicate = async offline => store.syncTrends ? store.syncTrends({ offline }) : { ok: true, offline: Boolean(offline), error: null };
  const matching = (v, o) => v.provider === o.provider && !expired(v, now()) && eligible(v, { minViews: o.minViews, publishedAfter: new Date(now().getTime() - o.days * DAY_MS).toISOString(), publishedBefore: now().toISOString() }) && v.matches.some(m => o.topics.includes(m.topic) && o.languages.includes(m.language));

  return {
    async research(input = {}) {
      const o = optionsFor(input, config), provider = providerFor(o.provider);
      if (provider.paid || provider.estimate().eur !== 0) throw new StudioError('TRENDS_PAID_PROVIDER', 'Research only allows free data providers.');
      return locked(async () => {
        const quota = createQuota({ local, provider, now, maxRequests: o.maxRequests, dailyLimits: o.dailyLimits });
        const client = provider.create({ apiKey: process.env.YOUTUBE_API_KEY, fetchImpl, now, beforeRequest: method => quota.reserve(method), attempts: o.attempts, timeoutMs: o.timeoutMs, retryDelayMs: o.retryDelayMs, sleepImpl });
        const startedAt = now().toISOString(), publishedAfter = new Date(Date.parse(startedAt) - o.days * DAY_MS).toISOString();
        const run = { id: crypto.randomUUID(), provider: o.provider, startedAt, updatedAt: startedAt, options: o, status: 'running', usage: quota.usage, accepted: 0, errorCode: null };
        const seen = new Set(), matches = new Map(), accepted = new Map();
        let failure = null;
        store.put('trend_research_runs', run.id, run);
        try {
          for (const topic of o.topics) for (const language of o.languages) {
            let pageToken;
            const tokens = new Set();
            for (let page = 0; page < o.maxPages; page++) {
              // A new search needs at least one subsequent statistics request.
              if (quota.usage.requests + 2 > o.maxRequests) throw new StudioError('TRENDS_REQUEST_LIMIT', 'Not enough requests remain for a search and its video details.');
              const result = await client.search({ query: TOPICS[topic][language], language, publishedAfter, publishedBefore: startedAt, pageToken });
              for (const id of result.ids) {
                const list = matches.get(id) ?? [];
                if (!list.some(m => m.topic === topic && m.language === language)) list.push({ topic, language });
                matches.set(id, list);
                const previous = accepted.get(id);
                if (previous) { previous.matches = list; store.put('trend_videos', previous.id, previous); }
              }
              const fresh = result.ids.filter(id => !seen.has(id));
              for (let i = 0; i < fresh.length; i += 50) {
                const batch = fresh.slice(i, i + 50), rows = await client.videos(batch);
                const returned = new Set(rows.map(v => v.videoId));
                for (const id of batch) {
                  seen.add(id);
                  // Deleted/inaccessible videos are omitted by videos.list.
                  if (!returned.has(id) && store.get('trend_videos', `${provider.id}_${id}`)) store.remove('trend_videos', `${provider.id}_${id}`);
                }
                for (const v of rows) {
                  v.matches = matches.get(v.videoId);
                  if (eligible(v, { minViews: o.minViews, publishedAfter, publishedBefore: startedAt })) {
                    accepted.set(v.videoId, v); store.put('trend_videos', v.id, v);
                  } else if (store.get('trend_videos', v.id)) store.remove('trend_videos', v.id);
                }
              }
              if (!result.nextPageToken) break;
              if (tokens.has(result.nextPageToken)) throw new StudioError('TRENDS_PAGINATION_LOOP', 'YouTube repeated a page token; research stopped.');
              tokens.add(result.nextPageToken); pageToken = result.nextPageToken;
            }
          }
        } catch (e) {
          if (e.code === 'YOUTUBE_QUOTA_EXCEEDED') quota.block(e.details.method);
          // Persist only stable codes; external messages/responses never enter run logs.
          failure = e instanceof StudioError ? e : new StudioError('TRENDS_RESEARCH_FAILED', 'Research failed while processing data.');
        }
        run.status = failure ? accepted.size ? 'partial' : 'failed' : 'succeeded';
        run.updatedAt = now().toISOString(); run.accepted = accepted.size; run.errorCode = failure?.code ?? null;
        store.put('trend_research_runs', run.id, run);
        const replication = await replicate(Boolean(input.offline));
        return { source: provider.id, run, error: failure?.toJSON() ?? null, videos: [...accepted.values()].sort(compareViews), dailyQuota: quota.daily(), replication };
      });
    },
    async top(input = {}) {
      const o = optionsFor(input, config); providerFor(o.provider);
      return locked(async () => {
        const replication = await replicate(Boolean(input.offline));
        const videos = store.all('trend_videos').filter(v => matching(v, o)).sort(compareViews).slice(0, o.limit);
        return { source: o.provider, asOf: now().toISOString(), sortBy: 'viewCount', snapshot: true, videos, replication };
      });
    },
    async status(input = {}) {
      const o = optionsFor(input, config), provider = providerFor(o.provider);
      return locked(async () => {
        const replication = await replicate(Boolean(input.offline));
        const daily = createQuota({ local, provider, now, maxRequests: o.maxRequests, dailyLimits: o.dailyLimits }).daily();
        return {
          provider: o.provider, configured: Boolean(process.env.YOUTUBE_API_KEY?.trim()), asOf: now().toISOString(),
          retentionDays: RETENTION_DAYS, cachedVideos: store.all('trend_videos').filter(v => v.provider === o.provider && !expired(v, now())).length,
          lastRun: store.all('trend_research_runs').filter(r => r.provider === o.provider).sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0] ?? null,
          quota: { day: quotaDay(now()), timezone: 'America/Los_Angeles', localReservations: daily, limits: o.dailyLimits, projectBalanceKnown: false },
          defaults: o, persistence: { driver: store.driver, replication },
        };
      });
    },
  };
}
module.exports = { createTrendsService, optionsFor, DEFAULTS, acquireLock };
