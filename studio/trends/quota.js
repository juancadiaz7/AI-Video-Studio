'use strict';
const { StudioError } = require('../core/errors');

// Quota profile checked against Google's official calculator, 2026-12-14.
const DEFAULT_LIMITS = { searchQueries: 100, general: 10000 };
function quotaDay(date) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const get = type => parts.find(p => p.type === type).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}
function createQuota({ local, provider, now, maxRequests, dailyLimits = DEFAULT_LIMITS }) {
  const usage = { requests: 0, searchQueries: 0, general: 0 };
  const key = () => `${provider.id}_${quotaDay(now())}`;
  const daily = () => {
    const state = local.get('trends_quota', key()) ?? { id: key(), day: quotaDay(now()), provider: provider.id, requests: 0, searchQueries: 0, general: 0, blocked: [] };
    if (['requests', 'searchQueries', 'general'].some(k => !Number.isSafeInteger(state[k]) || state[k] < 0) || !Array.isArray(state.blocked) || state.blocked.some(k => !Object.hasOwn(DEFAULT_LIMITS, k))) throw new StudioError('TRENDS_QUOTA_STATE', 'Local quota reservations are invalid; research is blocked.');
    return state;
  };
  return {
    usage,
    daily,
    reserve(method) {
      const cost = provider.quota[method];
      if (!cost) throw new StudioError('TRENDS_QUOTA_PROFILE', 'No quota cost is configured for this provider method.');
      const state = daily(), { bucket, units } = cost;
      if (usage.requests >= maxRequests) throw new StudioError('TRENDS_REQUEST_LIMIT', 'Research request limit reached.');
      if (state.blocked.includes(bucket) || state[bucket] + units > dailyLimits[bucket]) throw new StudioError('TRENDS_DAILY_QUOTA', `Local daily quota limit reached for ${bucket}.`);
      state.requests++; state[bucket] += units;
      // Durable pessimistic reservation: a crash or network timeout never refunds quota.
      local.put('trends_quota', state.id, state);
      usage.requests++; usage[bucket] += units;
    },
    block(method) {
      const state = daily(), bucket = provider.quota[method]?.bucket;
      if (bucket && !state.blocked.includes(bucket)) { state.blocked.push(bucket); local.put('trends_quota', state.id, state); }
    },
  };
}
module.exports = { DEFAULT_LIMITS, quotaDay, createQuota };
