'use strict';
/**
 * Authorised YouTube Data API v3 calls for the studio's own channel (OAuth). The trends researcher keeps using the
 * read-only API-key client in providers/youtube.js; this module never touches it.
 */
const path = require('path');
const fs = require('fs');
const { ROOT, readJson, writeJson } = require('../core/fsx');
const { StudioError } = require('../core/errors');
const { loadConfig } = require('../config');

const API = 'https://youtube.googleapis.com/youtube/v3';

const stateDir = () => path.resolve(process.env.STUDIO_YOUTUBE_DIR || path.join(ROOT, '.studio', 'youtube'));
const stateFile = () => path.join(stateDir(), 'state.json');
const readState = () => (fs.existsSync(stateFile()) ? readJson(stateFile()) : {});
const writeState = patch => writeJson(stateFile(), { ...readState(), ...patch });

function expectedChannelId() {
  const id = loadConfig().youtube?.channelId;
  if (typeof id !== 'string' || !/^UC[\w-]{22}$/.test(id)) throw new StudioError('YOUTUBE_CONFIG', 'studio.config.json has no valid youtube.channelId.', { hint: 'Set youtube.channelId to the channel that is allowed to publish (UC…).' });
  return id;
}

/** Maps an API error response to a StudioError without including the request (it carries the access token). */
async function apiError(res, what) {
  let reason = '', message = '';
  try { const body = await res.json(); reason = body?.error?.errors?.[0]?.reason || body?.error?.status || ''; message = body?.error?.message || ''; } catch { /* non-JSON body */ }
  const detail = `${what} failed (${res.status}${reason ? ` ${reason}` : ''})${message ? `: ${message}` : ''}`;
  const details = { status: res.status, reason };
  if (res.status === 401) return new StudioError('YOUTUBE_AUTH_REJECTED', detail, { hint: 'Run: node studio/cli.js youtube auth', details });
  if (res.status === 403 && /quota|rateLimit|uploadLimitExceeded/i.test(reason)) return new StudioError('YOUTUBE_QUOTA', detail, { hint: 'The daily YouTube quota or upload limit was reached; try again tomorrow.', retryable: true, details });
  if (res.status === 403) return new StudioError('YOUTUBE_FORBIDDEN', detail, { hint: 'Check the granted scopes with "youtube status" and the channel permissions.', details });
  if (res.status === 400) return new StudioError('YOUTUBE_REJECTED', detail, { details });
  return new StudioError('YOUTUBE_API_ERROR', detail, { retryable: res.status >= 500 || res.status === 429, details });
}

/** fetch with the Bearer token; on 401 the token is refreshed once and the call repeated. */
async function authorisedFetch(auth, url, init = {}, { fetchImpl = fetch } = {}) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetchImpl(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${await auth.token()}` } });
    if (res.status === 401 && attempt === 0) { auth.invalidate(); continue; }
    return res;
  }
}

async function getJson(auth, endpoint, params, opts) {
  const url = `${API}/${endpoint}?${new URLSearchParams(params)}`;
  const res = await authorisedFetch(auth, url, { headers: { Accept: 'application/json' } }, opts);
  if (!res.ok) throw await apiError(res, `${endpoint}.list`);
  return res.json();
}

const num = v => (v === undefined || v === null ? null : Number(v));

/** The channel of the authorised account. */
async function getChannel(auth, opts) {
  const body = await getJson(auth, 'channels', { part: 'snippet,statistics,contentDetails', mine: 'true' }, opts);
  const ch = body.items?.[0];
  if (!ch) throw new StudioError('YOUTUBE_NO_CHANNEL', 'The authorised Google account has no YouTube channel.', { hint: 'Run "youtube auth" again and choose the PlotRush channel account.' });
  const s = ch.statistics || {};
  return {
    id: ch.id,
    title: ch.snippet?.title ?? '',
    customUrl: ch.snippet?.customUrl ?? null,
    subscribers: s.hiddenSubscriberCount ? null : num(s.subscriberCount),
    subscribersHidden: Boolean(s.hiddenSubscriberCount),
    views: num(s.viewCount),
    videos: num(s.videoCount),
    uploadsPlaylistId: ch.contentDetails?.relatedPlaylists?.uploads ?? null,
  };
}

/**
 * Checks live that the authorised channel is the configured one. The result is recorded (non-sensitive) and any
 * mismatch throws YOUTUBE_CHANNEL_MISMATCH, which blocks publishing.
 */
async function verifyChannel(auth, opts) {
  const expected = expectedChannelId();
  const channel = await getChannel(auth, opts);
  const matches = channel.id === expected;
  writeState({ channel: { id: channel.id, title: channel.title, expectedId: expected, matches, verifiedAt: new Date().toISOString() } });
  if (!matches) {
    throw new StudioError('YOUTUBE_CHANNEL_MISMATCH', `The authorised channel ${channel.id} ("${channel.title}") is not the configured channel ${expected}. Publishing is blocked.`, { hint: 'Run "youtube auth" again with the account that owns the configured channel.', details: { channel, expected } });
  }
  return channel;
}

/** Latest uploads of the verified channel (playlistItems of the uploads playlist + videos.list). */
async function listVideos(auth, { limit = 10, ...opts } = {}) {
  const channel = await verifyChannel(auth, opts);
  if (!channel.uploadsPlaylistId) return { channel, videos: [] };
  const ids = [];
  let pageToken;
  do {
    let body;
    try {
      body = await getJson(auth, 'playlistItems', { part: 'contentDetails', playlistId: channel.uploadsPlaylistId, maxResults: String(Math.min(50, limit - ids.length)), ...(pageToken ? { pageToken } : {}) }, opts);
    } catch (e) {
      if (e.details?.status === 404) break; // a channel without uploads may have no playlist yet
      throw e;
    }
    for (const it of body.items || []) ids.push(it.contentDetails.videoId);
    pageToken = body.nextPageToken;
  } while (pageToken && ids.length < limit);
  const videos = [];
  for (let i = 0; i < ids.length; i += 50) {
    const body = await getJson(auth, 'videos', { part: 'snippet,status,statistics,contentDetails', id: ids.slice(i, i + 50).join(','), maxResults: '50' }, opts);
    for (const v of body.items || []) {
      videos.push({
        id: v.id,
        title: v.snippet?.title ?? '',
        publishedAt: v.snippet?.publishedAt ?? null,
        privacy: v.status?.privacyStatus ?? null,
        uploadStatus: v.status?.uploadStatus ?? null,
        madeForKids: v.status?.madeForKids ?? null,
        syntheticMedia: v.status?.containsSyntheticMedia ?? null,
        duration: v.contentDetails?.duration ?? null,
        views: num(v.statistics?.viewCount),
        likes: num(v.statistics?.likeCount),
        comments: num(v.statistics?.commentCount),
      });
    }
  }
  return { channel, videos };
}

module.exports = { API, expectedChannelId, apiError, authorisedFetch, getChannel, verifyChannel, listVideos, readState, stateDir };
