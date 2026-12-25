'use strict';
/**
 * `trends discover`: what is working on YouTube right now. Live YouTube data with a short local cache;
 * it never uses getStore(), so nothing is replicated, and it never calls an LLM.
 */
const fs = require('fs');
const path = require('path');
const { StudioError } = require('../core/errors');
const { readJson, writeJson, hashValue } = require('../core/fsx');
const { loadConfig } = require('../config');
const { localStore } = require('../store');
const { getProvider } = require('../providers');
const { DAY_MS, integer, compareViews } = require('./model');
const { createQuota, DEFAULT_LIMITS } = require('./quota');
const { acquireLock } = require('./index');

const CACHE_TTL_MS = 3600000;
const MAX_DURATION_SECONDS = 180;
const PER_CHANNEL = 2;
// "|" is YouTube's OR operator: one request (one quota unit of search) per topic and language.
const QUERIES = {
  science: { es: 'ciencia|universo|científicos', en: 'science|universe|scientists' },
  history: { es: 'historia|civilización antigua', en: 'history|ancient civilization' },
  mysteries: { es: 'misterio|misterios sin resolver', en: 'mystery|unsolved mysteries' },
  curiosities: { es: 'curiosidades|sabías que', en: 'amazing facts|did you know' },
  technology: { es: 'tecnología|inteligencia artificial', en: 'technology|artificial intelligence' },
};
const TOPIC_LABELS = { science: 'ciencia', history: 'historia', mysteries: 'misterio', curiosities: 'curiosidades', technology: 'tecnología' };
// Matched against accent-free lower-case text.
const KEYWORDS = {
  mysteries: /\b(myster\w*|misteri\w*|unsolved|sin resolver|sin explicacion|unexplained|disappeared|disappearances?|desapareci\w*|paranormal|enigma\w*|inexplicable)\b/,
  history: /\b(histor\w*|ancient|antigu\w*|empire|imperio|civili[sz]a\w*|arqueolog\w*|archaeolog\w*|medieval|romans?|roman[oa]s?|egypt\w*|egipt\w*|pharaoh\w*|faraon\w*|world war|guerra mundial|ww[12]|siglo)\b/,
  science: /\b(scien\w*|cienci\w*|cientific\w*|physics|fisica|chemistry|quimica|biolog\w*|space|espacio|universe|universo|nasa|planet\w*|astronom\w*|quantum|cuantic\w*|brain|cerebro|experiment\w*)\b/,
  technology: /\b(tech|technology|tecnolog\w*|robot\w*|ai|ia|inteligencia artificial|artificial intelligence|gadgets?|invention\w*|inventos?|computer\w*|engineering|ingenieria)\b/,
  curiosities: /\b(facts?|did you know|sabias|curiosidad\w*|datos? curiosos?)\b/,
};
const JUNK = /\b(minecraft|roblox|fortnite|free ?fire|gameplay|gta|pokemon|songs?|cancion\w*|lyrics|music video|official video|trailer|prank\w*|asmr|status|edit|memes?|funny|dance|giveaway)\b/;
// Music, sports, gaming, comedy, movies and trailers.
const BLOCKED_CATEGORIES = new Set(['10', '17', '20', '23', '30', '43', '44']);
const KNOWLEDGE_CATEGORIES = new Set(['27', '28']);
const STOPWORDS = {
  es: /\b(el|la|los|las|del|que|por|una|con|para|como|esta|este|sabias|mas|pero|sobre)\b/g,
  en: /\b(the|of|and|is|this|that|you|why|how|what|with|was|are|from)\b/g,
  other: /\b(nao|voce|uma|isso|yang|dan|ini|itu|und|ist|les|est|une|che|sono|della|gli)\b/g,
};

const plain = text => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** es / en, or null when the video is evidently in another language. */
function languageOf(video, queried) {
  const letters = video.title.match(/\p{L}/gu) ?? [];
  if (letters.filter(c => !/\p{Script=Latin}/u.test(c)).length > letters.length * 0.2) return null;
  const declared = String(video.audioLanguage ?? '').slice(0, 2).toLowerCase();
  if (declared === 'es' || declared === 'en') return declared;
  if (declared && declared !== 'zx' && declared !== 'un') return null;
  if (/[¿¡ñ]/i.test(video.title)) return 'es';
  const text = plain(`${video.title} ${(video.description ?? '').replace(/https?:\/\/\S+/g, '')}`);
  const score = Object.fromEntries(Object.entries(STOPWORDS).map(([key, re]) => [key, text.match(re)?.length ?? 0]));
  if (score.other > Math.max(score.es, score.en)) return null;
  return score.es === score.en ? queried : score.es > score.en ? 'es' : 'en';
}

function topicOf(video) {
  if (BLOCKED_CATEGORIES.has(video.categoryId)) return null;
  const title = plain(video.title), tags = plain((video.tags ?? []).join(' '));
  if (JUNK.test(title)) return null;
  const match = text => Object.keys(KEYWORDS).find(topic => KEYWORDS[topic].test(text));
  // Tags are often spam: they only count for videos filed under Education or Science & Technology.
  return match(title) ?? (KNOWLEDGE_CATEGORIES.has(video.categoryId) ? match(tags) ?? video.queryTopic : null);
}

function select(candidates, { now, days, limit }) {
  const after = now.getTime() - days * DAY_MS, ids = new Set(), titles = new Set(), channels = new Map();
  const byLanguage = { es: [], en: [] };
  for (const video of [...candidates].sort(compareViews)) {
    const published = Date.parse(video.publishedAt);
    if (ids.has(video.videoId) || video.viewCount == null || !(published > after && published <= now.getTime())) continue;
    if (!(video.durationSeconds > 0 && video.durationSeconds <= MAX_DURATION_SECONDS)) continue;
    const topic = topicOf(video), language = topic && languageOf(video, video.queryLanguage);
    if (!language) continue;
    // Compared without hashtags, emoji and punctuation; a title that is only those says nothing.
    const title = plain(video.title).replace(/#\S+/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    if (title.split(' ').length < 3 || titles.has(title) || (channels.get(video.channelId) ?? 0) >= PER_CHANNEL) continue;
    ids.add(video.videoId); titles.add(title); channels.set(video.channelId, (channels.get(video.channelId) ?? 0) + 1);
    byLanguage[language].push({ video, topic, language });
  }
  // Alternate languages so English volume does not push Spanish out, then order by views.
  const picked = [];
  for (let i = 0; picked.length < limit && (i < byLanguage.es.length || i < byLanguage.en.length); i++) {
    for (const item of [byLanguage.es[i], byLanguage.en[i]]) if (item && picked.length < limit) picked.push(item);
  }
  const count = value => value == null ? null : Number(value);
  return {
    relevant: byLanguage.es.length + byLanguage.en.length,
    videos: picked.sort((a, b) => compareViews(a.video, b.video)).map(({ video, topic, language }, i) => ({
      rank: i + 1, title: video.title, url: video.url, views: count(video.viewCount), publishedAt: video.publishedAt,
      channel: video.channelTitle, language, topic: TOPIC_LABELS[topic], durationSeconds: video.durationSeconds,
      likes: count(video.likeCount), comments: count(video.commentCount), description: video.description,
    })),
  };
}

async function fetchCandidates({ store, provider, config, days, now, fetchImpl, sleepImpl }) {
  const quota = createQuota({ local: store, provider, now, maxRequests: 30, dailyLimits: { ...DEFAULT_LIMITS, ...config.dailyLimits } });
  const client = provider.create({ apiKey: process.env.YOUTUBE_API_KEY, fetchImpl, now, beforeRequest: method => quota.reserve(method), sleepImpl });
  const publishedBefore = now().toISOString(), publishedAfter = new Date(Date.parse(publishedBefore) - days * DAY_MS).toISOString();
  const candidates = new Map();
  let failure = null;
  try {
    for (const [topic, queries] of Object.entries(QUERIES)) for (const [language, query] of Object.entries(queries)) {
      const { ids } = await client.search({ query, language, publishedAfter, publishedBefore });
      const fresh = ids.filter(id => !candidates.has(id));
      if (!fresh.length) continue;
      for (const video of await client.videos(fresh, { details: true })) {
        candidates.set(video.videoId, { ...video, description: video.description?.slice(0, 300) ?? null, queryTopic: topic, queryLanguage: language });
      }
    }
  } catch (error) {
    if (error.code === 'YOUTUBE_QUOTA_EXCEEDED') quota.block(error.details.method);
    if (!candidates.size) throw error;
    failure = error instanceof StudioError ? error : new StudioError('TRENDS_RESEARCH_FAILED', 'Research failed while processing data.');
  }
  return { queriedAt: publishedBefore, candidates: [...candidates.values()], usage: quota.usage, failure };
}

async function discoverTrends(input = {}, { store = localStore(process.env.STUDIO_STORE_DIR || undefined), provider = getProvider('research', 'youtube'), config, now = () => new Date(), fetchImpl = globalThis.fetch, sleepImpl } = {}) {
  config ??= loadConfig().trends ?? {};
  const days = integer(input.days ?? 2, 'days', 1, 29), limit = integer(input.limit ?? 20, 'limit', 1, 50);
  const file = path.join(store.dir, 'trends-discover-cache.json'), key = hashValue({ days, QUERIES });
  const release = acquireLock(store.dir);
  try {
    let snapshot = null;
    if (!input.refresh && fs.existsSync(file)) {
      try {
        const saved = readJson(file), age = now().getTime() - Date.parse(saved.queriedAt);
        if (saved.key === key && age >= 0 && age < CACHE_TTL_MS) snapshot = saved;
      } catch { /* an unreadable cache is simply rebuilt */ }
    }
    const cached = Boolean(snapshot);
    if (!snapshot) {
      snapshot = await fetchCandidates({ store, provider, config, days, now, fetchImpl, sleepImpl });
      // A partial run is shown but never cached, so the next call retries it.
      if (!snapshot.failure) writeJson(file, { key, queriedAt: snapshot.queriedAt, candidates: snapshot.candidates });
    }
    const { relevant, videos } = select(snapshot.candidates, { now: now(), days, limit });
    return {
      source: 'YouTube Data API v3', queriedAt: snapshot.queriedAt, cached, days, limit,
      candidates: snapshot.candidates.length, relevant,
      quotaUsed: cached ? { requests: 0, searchQueries: 0, general: 0 } : snapshot.usage,
      error: snapshot.failure?.toJSON() ?? null, videos,
    };
  } finally { release(); }
}

function formatDiscovery(result) {
  const number = n => n.toLocaleString('es-ES', { useGrouping: 'always' });
  const lines = [
    `YouTube Data API v3 · consultado ${result.queriedAt}${result.cached ? ' (caché local, --refresh para consultar de nuevo)' : ''}`,
    `${result.videos.length} resultados de ${result.relevant} relevantes (${result.candidates} candidatos) · últimos ${result.days} día(s) · vídeos de hasta ${MAX_DURATION_SECONDS} s`,
  ];
  for (const v of result.videos) lines.push('', `${v.rank}. ${v.title}`, `   ${number(v.views)} visualizaciones · ${v.publishedAt} · ${v.channel} · ${v.language} · ${v.topic}`, `   ${v.url}`);
  if (result.error) lines.push('', `[${result.error.code}] Resultados parciales: ${result.error.message}`);
  return lines.join('\n');
}

module.exports = { discoverTrends, formatDiscovery, CACHE_TTL_MS };
