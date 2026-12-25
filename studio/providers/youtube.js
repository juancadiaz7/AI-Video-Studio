'use strict';
/** Official public-data API only. No scraping, downloads, OAuth or paid services. */
const { StudioError } = require('../core/errors');
const { normalizeVideo } = require('../trends/model');
const { sleep } = require('../core/retry');

function createYouTubeClient({ apiKey = process.env.YOUTUBE_API_KEY, fetchImpl = globalThis.fetch, now = () => new Date(), beforeRequest = () => {}, attempts = 3, timeoutMs = 15000, retryDelayMs = 500, sleepImpl = sleep } = {}) {
  if (typeof apiKey !== 'string' || !apiKey.trim()) throw new StudioError('YOUTUBE_NOT_CONFIGURED', 'YOUTUBE_API_KEY is missing.', { hint: 'Configure YOUTUBE_API_KEY in .env or in the process environment.' });
  apiKey = apiKey.trim();
  async function request(method, params) {
    for (let attempt = 1; attempt <= attempts; attempt++) {
      // Reserve before every attempt, including retries, failures and timeouts.
      beforeRequest(method);
      const url = new URL(`https://www.googleapis.com/youtube/v3/${method}`);
      for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, String(v));
      url.searchParams.set('key', apiKey);
      let res, body, failure, retryAfter = 0;
      try {
        res = await fetchImpl(url, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
        const header = res.headers?.get?.('retry-after');
        retryAfter = /^\d+$/.test(header ?? '') ? Number(header) * 1000 : Math.max(0, Date.parse(header) - now().getTime()) || 0;
        try { body = await res.json(); } catch { failure = new StudioError('YOUTUBE_INVALID_RESPONSE', 'YouTube returned an unreadable response.', { retryable: res.status >= 500 }); }
      } catch {
        // Never attach a raw error/cause: it can include a URL containing the key.
        failure = new StudioError('YOUTUBE_NETWORK', 'YouTube request failed or timed out.', { retryable: true });
      }
      if (res && !res.ok) {
        const reasons = (Array.isArray(body?.error?.errors) ? body.error.errors : []).map(e => e?.reason);
        if (reasons.some(r => ['quotaExceeded', 'dailyLimitExceeded', 'dailyLimitExceededUnreg'].includes(r))) failure = new StudioError('YOUTUBE_QUOTA_EXCEEDED', 'YouTube rejected the request because the project quota is exhausted.', { details: { method } });
        else if (res.status === 429 || res.status >= 500 || reasons.some(r => ['rateLimitExceeded', 'userRateLimitExceeded'].includes(r))) failure = new StudioError('YOUTUBE_UNAVAILABLE', `YouTube temporarily unavailable (HTTP ${res.status}).`, { retryable: true });
        else if ([401, 403].includes(res.status) || reasons.some(r => ['keyInvalid', 'ipRefererBlocked', 'accessNotConfigured'].includes(r))) failure = new StudioError('YOUTUBE_ACCESS_DENIED', 'YouTube rejected the API credentials, restrictions or API configuration.');
        else failure = new StudioError('YOUTUBE_REQUEST_REJECTED', `YouTube rejected the request (HTTP ${res.status}).`);
      }
      if (!failure && (!body || !Array.isArray(body.items))) failure = new StudioError('YOUTUBE_INVALID_RESPONSE', 'YouTube response has no items array.');
      if (!failure) return { body, queriedAt: now().toISOString() };
      if (!failure.retryable || attempt === attempts) throw failure;
      // Long Retry-After requests are respected by stopping, not retrying early.
      if (retryAfter > 5000) throw new StudioError('YOUTUBE_RETRY_LATER', 'YouTube requested a retry after more than five seconds; retry this research later.');
      await sleepImpl(Math.min(5000, Math.max(retryAfter, retryDelayMs * 2 ** (attempt - 1))));
    }
  }
  return {
    async search({ query, language, publishedAfter, publishedBefore, pageToken }) {
      const { body, queriedAt } = await request('search', {
        part: 'snippet', type: 'video', q: query, relevanceLanguage: language,
        publishedAfter, publishedBefore, order: 'viewCount', videoDuration: 'short',
        maxResults: 50, safeSearch: 'moderate', pageToken,
        fields: 'nextPageToken,items(id/videoId)',
      });
      const ids = body.items.map(v => v?.id?.videoId);
      if (ids.some(id => typeof id !== 'string' || !/^[\w-]{11}$/.test(id)) || (body.nextPageToken !== undefined && typeof body.nextPageToken !== 'string')) throw new StudioError('YOUTUBE_INVALID_RESPONSE', 'Invalid search identifiers or page token.');
      return { ids: [...new Set(ids)], nextPageToken: body.nextPageToken || null, queriedAt };
    },
    async videos(ids, { details = false } = {}) {
      const unique = [...new Set(ids)];
      if (!unique.length || unique.length > 50 || unique.some(id => !/^[\w-]{11}$/.test(id))) throw new StudioError('YOUTUBE_INVALID_IDS', 'videos.list requires between 1 and 50 valid unique video ids.');
      const { body, queriedAt } = await request('videos', {
        part: 'snippet,contentDetails,statistics', id: unique.join(','),
        fields: `items(id,snippet(title,description,channelId,channelTitle,publishedAt${details ? ',categoryId,tags,defaultLanguage,defaultAudioLanguage' : ''}),contentDetails/duration,statistics(viewCount,likeCount,commentCount))`,
      });
      if (body.items.some(v => !unique.includes(v?.id))) throw new StudioError('YOUTUBE_INVALID_RESPONSE', 'YouTube returned an unrequested video.');
      return body.items.map(v => ({
        ...normalizeVideo(v, queriedAt),
        ...(details ? { categoryId: v.snippet.categoryId ?? null, tags: v.snippet.tags ?? [], audioLanguage: v.snippet.defaultAudioLanguage ?? v.snippet.defaultLanguage ?? null } : {}),
      }));
    },
  };
}

const youtube = {
  id: 'youtube', kind: 'research', local: false, network: true, paid: false,
  description: 'YouTube Data API v3 public metadata (quota limited; Shorts status unverified).',
  estimate: () => ({ eur: 0, unit: 'requests' }),
  create: createYouTubeClient,
  quota: { search: { bucket: 'searchQueries', units: 1 }, videos: { bucket: 'general', units: 1 } },
};
module.exports = { youtube, createYouTubeClient };
