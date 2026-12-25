'use strict';
/**
 * Publishes an MP4 to the configured YouTube channel with the resumable upload protocol of videos.insert.
 *
 * Guarantees:
 *  - The authorised channel is re-verified live before every upload; a mismatch blocks it.
 *  - Visibility is always sent explicitly (YouTube makes a video PUBLIC when privacyStatus is omitted); default private.
 *  - "Made for kids" and the altered/synthetic content declaration must be decided (flag or studio.config.json).
 *  - An interrupted upload resumes from the last byte YouTube confirmed; the session URI is kept in .secrets/.
 *  - The same MP4 is not published twice on the same channel unless forced; the video id is persisted.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ROOT, readJson, writeJson, hashValue, rel } = require('../core/fsx');
const { StudioError } = require('../core/errors');
const { loadConfig } = require('../config');
const { getAuth, secretsDir } = require('./auth');
const { verifyChannel, expectedChannelId, authorisedFetch, apiError, stateDir } = require('./api');

const UPLOAD_URL = 'https://www.googleapis.com/upload/youtube/v3/videos';
const PRIVACY = ['private', 'unlisted', 'public'];
const MIB = 1024 * 1024;
const DEFAULT_CHUNK = 8 * MIB; // must be a multiple of 256 KiB

const usage = msg => new StudioError('YOUTUBE_METADATA', msg, { hint: 'node studio/cli.js youtube publish <project|file.mp4> --title="..." --made-for-kids=yes|no --synthetic=yes|no [--privacy=private|unlisted|public] [--apply]' });

function parseYesNo(value, name) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value;
  const v = String(value).trim().toLowerCase();
  if (['yes', 'si', 'sí', 'true', '1'].includes(v)) return true;
  if (['no', 'false', '0'].includes(v)) return false;
  throw usage(`--${name} must be yes or no.`);
}

const tagsLength = tags => tags.reduce((n, t) => n + t.length + (/\s/.test(t) ? 2 : 0), 0) + Math.max(0, tags.length - 1);

/** Builds and validates the snippet/status sent to videos.insert. Never guesses a missing decision. */
function buildMetadata(input = {}, { project } = {}) {
  const yt = loadConfig().youtube || {};
  const title = String(input.title ?? project?.title ?? '').trim();
  if (!title) throw usage('A title is required (--title).');
  if (title.length > 100) throw usage(`The title has ${title.length} characters; YouTube allows 100.`);
  const description = String(input.description ?? '').trim();
  if (Buffer.byteLength(description) > 5000) throw usage('The description exceeds 5000 bytes.');
  for (const [k, v] of [['title', title], ['description', description]]) if (/[<>]/.test(v)) throw usage(`The ${k} cannot contain < or >.`);
  const tags = (Array.isArray(input.tags) ? input.tags : String(input.tags ?? '').split(',')).map(t => String(t).trim()).filter(Boolean);
  if (tags.some(t => /[<>,]/.test(t))) throw usage('Tags cannot contain <, > or commas.');
  if (tagsLength(tags) > 500) throw usage(`The tags add up to ${tagsLength(tags)} characters; YouTube allows 500.`);
  const categoryId = String(input.category ?? yt.categoryId ?? '').trim();
  if (!/^\d+$/.test(categoryId)) throw usage('A numeric category is required (--category, e.g. 27 Education, 24 Entertainment) or youtube.categoryId in studio.config.json.');
  const privacyStatus = String(input.privacy ?? yt.defaultPrivacy ?? 'private').trim();
  if (!PRIVACY.includes(privacyStatus)) throw usage(`--privacy must be one of ${PRIVACY.join(', ')}.`);
  const language = input.language ?? project?.language ?? yt.defaultLanguage;
  if (language !== undefined && !/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(String(language))) throw usage(`Invalid language "${language}" (BCP-47, e.g. es or es-ES).`);
  const madeForKids = parseYesNo(input.madeForKids ?? yt.madeForKids, 'made-for-kids');
  if (madeForKids === null) throw usage('Declare the audience: --made-for-kids=yes|no (YouTube requires it; it is never assumed).');
  const synthetic = parseYesNo(input.synthetic ?? yt.containsSyntheticMedia, 'synthetic');
  if (synthetic === null) throw usage('Declare altered or synthetic content: --synthetic=yes|no (yes when it looks realistic: real people, places or events).');
  return {
    snippet: { title, description, tags, categoryId, ...(language ? { defaultLanguage: language, defaultAudioLanguage: language } : {}) },
    status: { privacyStatus, selfDeclaredMadeForKids: madeForKids, containsSyntheticMedia: synthetic },
  };
}

function hashFile(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('error', reject).on('data', d => h.update(d)).on('end', () => resolve(h.digest('hex')));
  });
}

/** An editorial override with pending factual objections blocks publication, even with --force. */
function assertNoPublicationBlock(file, project) {
  const stem = path.basename(file, path.extname(file));
  const dirs = [project?.meta?.dir, path.dirname(file), path.join(ROOT, 'projects', stem), path.join(ROOT, 'projects', path.basename(path.dirname(file)))].filter(Boolean);
  for (const dir of dirs) {
    const marker = path.join(dir, 'publication-block.json');
    if (!fs.existsSync(marker) || readJson(marker).blocked !== true) continue;
    throw new StudioError('YOUTUBE_PUBLICATION_BLOCKED', `${path.basename(file)} was produced with --editorial-override and has pending factual objections; it is not published.`, { hint: `Verify the factual claims and re-run the editorial review without the override (see ${rel(marker)}). --force does not lift this block.` });
  }
}

/** A project id (its final MP4) or a path to an MP4 file. */
function resolveInput(ref, { force = false } = {}) {
  if (!ref) throw usage('Indicate a project id or an MP4 file.');
  const asFile = path.resolve(ROOT, ref);
  if (/\.mp4$/i.test(ref)) {
    if (!fs.existsSync(asFile)) throw new StudioError('YOUTUBE_FILE_MISSING', `File not found: ${ref}`);
    assertNoPublicationBlock(asFile, null);
    return { file: asFile, project: null };
  }
  const { loadProject } = require('../project/load');
  const project = loadProject(ref);
  const file = path.join(project.export.dir, project.export.filename);
  assertNoPublicationBlock(file, project);
  if (!fs.existsSync(file)) throw new StudioError('YOUTUBE_FILE_MISSING', `Project ${project.id} has no final video (${rel(file)}).`, { hint: `Render it first: node studio/cli.js run ${project.id}` });
  const check = path.join(project.export.dir, 'verificacion.json');
  if (!force && fs.existsSync(check) && readJson(check).passed === false) throw new StudioError('YOUTUBE_VIDEO_UNVERIFIED', `The final verification of ${project.id} failed; it is not published.`, { hint: `See ${rel(check)} (or use --force to publish anyway).` });
  return { file, project };
}

const publicationsDir = () => path.join(stateDir(), 'publications');
const uploadsDir = () => path.join(secretsDir(), 'youtube-uploads');

/** Everything that would be sent, without network access. */
async function planPublication({ ref, metadata = {}, force = false } = {}) {
  const { file, project } = resolveInput(ref, { force });
  const { size } = fs.statSync(file);
  if (!size) throw new StudioError('YOUTUBE_FILE_EMPTY', `${rel(file)} is empty.`);
  const sha256 = await hashFile(file);
  const meta = buildMetadata(metadata, { project });
  const channelId = expectedChannelId();
  const fileKey = hashValue({ sha256, channelId }).slice(0, 24);
  const sessionKey = hashValue({ sha256, size, channelId, meta }).slice(0, 24);
  const recordFile = path.join(publicationsDir(), `${fileKey}.json`);
  const existing = fs.existsSync(recordFile) ? readJson(recordFile) : null;
  return { file, size, sha256, project, metadata: meta, channelId, fileKey, sessionKey, recordFile, existing };
}

const parseRange = res => { const m = /bytes=\d+-(\d+)/.exec(res.headers.get('range') || ''); return m ? Number(m[1]) + 1 : 0; };
const isTransient = e => (e instanceof StudioError ? e.retryable && e.code !== 'YOUTUBE_QUOTA' && e.code !== 'YOUTUBE_AUTH_REFRESH' : e?.name === 'TypeError' || /ECONNRESET|ETIMEDOUT|EPIPE|socket/i.test(String(e?.code || e?.cause?.code || e?.message)));

/** Resumable upload; returns the Video resource. */
async function resumableUpload({ auth, plan, fetchImpl = fetch, log = () => {}, sleep = ms => new Promise(r => setTimeout(r, ms)), chunkSize = DEFAULT_CHUNK, maxRetries = 6 }) {
  if (chunkSize % (256 * 1024)) throw new StudioError('YOUTUBE_CHUNK', 'The chunk size must be a multiple of 256 KiB.');
  const { file, size } = plan;
  const sessionFile = path.join(uploadsDir(), `${plan.sessionKey}.json`);
  let session = fs.existsSync(sessionFile) ? readJson(sessionFile) : null;
  let offset = 0, needStatus = Boolean(session), failures = 0, restarted = false, lastPct = -1;
  if (session) log('Reanudando una subida anterior…');
  const put = (headers, body) => authorisedFetch(auth, session.uri, { method: 'PUT', headers, body, redirect: 'manual' }, { fetchImpl });
  const progress = () => {
    const pct = Math.floor((offset / size) * 100);
    if (pct !== lastPct) { lastPct = pct; log(`Subiendo… ${pct}% (${(offset / MIB).toFixed(1)} de ${(size / MIB).toFixed(1)} MB)`); }
  };
  const fd = fs.openSync(file, 'r');
  try {
    for (;;) {
      try {
        if (!session) {
          const query = new URLSearchParams({ uploadType: 'resumable', part: 'snippet,status' });
          const res = await authorisedFetch(auth, `${UPLOAD_URL}?${query}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Length': String(size), 'X-Upload-Content-Type': 'video/mp4' },
            body: JSON.stringify(plan.metadata),
          }, { fetchImpl });
          if (!res.ok) throw await apiError(res, 'videos.insert');
          const uri = res.headers.get('location');
          if (!uri) throw new StudioError('YOUTUBE_API_ERROR', 'videos.insert did not return an upload session.', { retryable: true });
          session = { uri, createdAt: new Date().toISOString(), size, sha256: plan.sha256 };
          writeJson(sessionFile, session);
          offset = 0;
          progress();
        }
        let res;
        if (needStatus) {
          res = await put({ 'Content-Range': `bytes */${size}` }, '');
        } else {
          const end = Math.min(offset + chunkSize, size) - 1;
          const buf = Buffer.alloc(end - offset + 1);
          fs.readSync(fd, buf, 0, buf.length, offset);
          res = await put({ 'Content-Type': 'video/mp4', 'Content-Range': `bytes ${offset}-${end}/${size}` }, buf);
        }
        needStatus = false;
        if (res.status === 200 || res.status === 201) {
          offset = size; progress();
          fs.rmSync(sessionFile, { force: true });
          return await res.json();
        }
        if (res.status === 308) { offset = parseRange(res); failures = 0; progress(); continue; }
        if (res.status === 404 || res.status === 410) {
          fs.rmSync(sessionFile, { force: true });
          session = null;
          if (restarted) throw new StudioError('YOUTUBE_UPLOAD_EXPIRED', 'The upload session expired twice.', { retryable: true });
          restarted = true;
          log('La sesión de subida ha caducado: se empieza de nuevo.');
          continue;
        }
        throw await apiError(res, 'videos.insert');
      } catch (e) {
        if (!isTransient(e)) throw e;
        if (++failures > maxRetries) throw new StudioError('YOUTUBE_UPLOAD_INTERRUPTED', `The upload was interrupted after ${maxRetries} retries (${e.code || e.message}).`, { hint: 'Run the same command again: the upload resumes where it stopped.', retryable: true });
        log(`Fallo transitorio (${e.code || e.name}); reintento ${failures}/${maxRetries}…`);
        await sleep(Math.min(32000, 1000 * 2 ** (failures - 1)) + Math.floor(Math.random() * 250));
        needStatus = Boolean(session);
      }
    }
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Plans (default) or performs (apply) a publication.
 * @returns {Promise<object>} the plan (dryRun), the existing record (alreadyPublished) or the new publication record.
 */
async function publish({ ref, metadata = {}, apply = false, force = false, auth, fetchImpl = fetch, log = () => {}, sleep, chunkSize } = {}) {
  const plan = await planPublication({ ref, metadata, force });
  const summary = { file: rel(plan.file), size: plan.size, channelId: plan.channelId, metadata: plan.metadata, project: plan.project?.id ?? null };
  if (plan.existing?.videoId && !force) return { alreadyPublished: true, ...plan.existing };
  if (!apply) return { dryRun: true, ...summary };
  auth = auth || getAuth({ fetchImpl });
  const channel = await verifyChannel(auth, { fetchImpl });
  log(`Canal verificado: ${channel.title} (${channel.id}). Visibilidad: ${plan.metadata.status.privacyStatus}.`);
  const video = await resumableUpload({ auth, plan, fetchImpl, log, sleep, chunkSize });
  if (!video?.id) throw new StudioError('YOUTUBE_API_ERROR', 'The upload finished without a video id.');
  const record = {
    videoId: video.id,
    url: `https://www.youtube.com/watch?v=${video.id}`,
    studioUrl: `https://studio.youtube.com/video/${video.id}/edit`,
    channelId: video.snippet?.channelId ?? channel.id,
    privacy: video.status?.privacyStatus ?? plan.metadata.status.privacyStatus,
    uploadStatus: video.status?.uploadStatus ?? null,
    publishedAt: new Date().toISOString(),
    ...summary,
    sha256: plan.sha256,
  };
  if (record.channelId !== plan.channelId) log(`Aviso: YouTube atribuye el vídeo al canal ${record.channelId}.`);
  writeJson(plan.recordFile, record);
  if (plan.project) writeJson(path.join(plan.project.export.dir, 'publicacion.json'), record);
  return record;
}

module.exports = { buildMetadata, planPublication, resumableUpload, publish, tagsLength, DEFAULT_CHUNK };
