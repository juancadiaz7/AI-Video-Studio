'use strict';
const { StudioError } = require('../core/errors');

const DAY_MS = 86400000;
// One day of margin below YouTube's 30-day limit for non-authorized API data.
const RETENTION_DAYS = 29;
const TOPICS = {
  history: { es: 'historia', en: 'history' },
  science: { es: 'ciencia', en: 'science' },
  curiosities: { es: 'curiosidades', en: 'interesting facts' },
  mysteries: { es: 'misterios', en: 'mysteries' },
  nature: { es: 'naturaleza', en: 'nature' },
  technology: { es: 'tecnología', en: 'technology' },
};
const invalid = message => { throw new StudioError('TRENDS_INVALID_OPTIONS', message); };
const timestamp = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));
function integer(value, name, min, max) {
  if (typeof value === 'boolean' || value === '' || !Number.isSafeInteger(Number(value)) || Number(value) < min || Number(value) > max) invalid(`${name} must be an integer between ${min} and ${max}.`);
  return Number(value);
}
function count(value) {
  // Keep the API's unsigned integer strings: Number would lose precision.
  if (value == null) return null;
  if (typeof value !== 'string' || !/^\d{1,20}$/.test(value) || BigInt(value) > 18446744073709551615n) throw new StudioError('YOUTUBE_INVALID_RESPONSE', 'Invalid public statistic in the YouTube response.');
  return value;
}
function durationSeconds(iso) {
  const m = typeof iso === 'string' && /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(iso);
  if (!m || !m.slice(1).some(v => v !== undefined)) return null;
  const n = Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0);
  return Number.isFinite(n) ? n : null;
}
function normalizeVideo(v, queriedAt) {
  const s = v?.snippet, duration = v?.contentDetails?.duration;
  if (!/^[\w-]{11}$/.test(v?.id ?? '') || !s || typeof s.title !== 'string' || typeof s.channelTitle !== 'string' || typeof s.channelId !== 'string' || !timestamp(s.publishedAt) || !timestamp(queriedAt)) throw new StudioError('YOUTUBE_INVALID_RESPONSE', 'Incomplete video metadata in the YouTube response.');
  return {
    id: `youtube_${v.id}`, provider: 'youtube', videoId: v.id, title: s.title,
    description: typeof s.description === 'string' ? s.description : null,
    channelId: s.channelId, channelTitle: s.channelTitle,
    publishedAt: s.publishedAt, queriedAt,
    expiresAt: new Date(Date.parse(queriedAt) + RETENTION_DAYS * DAY_MS).toISOString(),
    durationIso: duration ?? null, durationSeconds: durationSeconds(duration),
    viewCount: count(v.statistics?.viewCount), likeCount: count(v.statistics?.likeCount), commentCount: count(v.statistics?.commentCount),
    url: `https://www.youtube.com/watch?v=${v.id}`,
    shortsStatus: 'unverified', orientation: null,
    // Language/topic describe the query, not verified video properties.
    matches: [],
  };
}
function eligible(v, { minViews = 10000, publishedAfter, publishedBefore } = {}) {
  return v.durationSeconds != null && v.durationSeconds > 0 && v.durationSeconds <= 180 && v.viewCount != null && BigInt(v.viewCount) >= BigInt(minViews)
    && (!publishedAfter || Date.parse(v.publishedAt) > Date.parse(publishedAfter))
    && (!publishedBefore || Date.parse(v.publishedAt) <= Date.parse(publishedBefore));
}
const expired = (doc, now) => !Number.isFinite(Date.parse(doc?.expiresAt ?? doc?.expires_at)) || Date.parse(doc.expiresAt ?? doc.expires_at) <= new Date(now).getTime();
const compareViews = (a, b) => {
  const x = BigInt(a.viewCount ?? 0), y = BigInt(b.viewCount ?? 0);
  return x === y ? a.id.localeCompare(b.id) : x > y ? -1 : 1;
};

module.exports = { TOPICS, DAY_MS, RETENTION_DAYS, integer, count, durationSeconds, normalizeVideo, eligible, expired, compareViews };
