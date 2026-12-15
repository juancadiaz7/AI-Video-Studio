'use strict';
/**
 * Maps application collections to PostgreSQL tables. Explicit whitelists: only
 * the columns listed here ever leave the machine, and a collection without a
 * mapping is an error (never a generic catch-all table). Independent of
 * Supabase so that any PostgreSQL driver can reuse it.
 */
const { StudioError } = require('../core/errors');
const { count, RETENTION_DAYS, DAY_MS } = require('../trends/model');

const IDENT = /^[A-Za-z0-9._-]{1,128}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RUN_STATUS = new Set(['running', 'succeeded', 'failed']);

const bad = (collection, msg) => { throw new StudioError('STORE_INVALID_RECORD', `${collection}: ${msg}`); };
const ident = (c, v, what) => { if (typeof v !== 'string' || !IDENT.test(v)) bad(c, `invalid ${what}`); return v; };
const iso = (c, v, what) => { if (typeof v !== 'string' || Number.isNaN(Date.parse(v))) bad(c, `invalid ${what}`); return v; };
const nonNeg = (c, v, what, { nullable = false } = {}) => {
  if (v == null) { if (nullable) return null; bad(c, `${what} is required`); }
  const n = Number(v); if (!Number.isFinite(n) || n < 0) bad(c, `invalid ${what}`); return n;
};

const RUN_RANK = { running: 0, succeeded: 1, failed: 1 };

const TABLES = {
  trend_videos: {
    table: 'trend_videos', mode: 'upsert', order: 3,
    key: d => d.id,
    toRow(d) {
      const c = 'trend_videos';
      ident(c, d.provider, 'provider'); ident(c, d.videoId, 'videoId');
      if (d.id !== `${d.provider}_${d.videoId}` || typeof d.title !== 'string' || typeof d.channelTitle !== 'string' || typeof d.channelId !== 'string') bad(c, 'incomplete metadata');
      const queried = iso(c, d.queriedAt, 'queriedAt'), expiry = iso(c, d.expiresAt, 'expiresAt');
      if (Date.parse(expiry) <= Date.parse(queried) || Date.parse(expiry) > Date.parse(queried) + RETENTION_DAYS * DAY_MS) bad(c, 'expiry exceeds retention policy');
      if (d.shortsStatus !== 'unverified' || d.orientation !== null) bad(c, 'Shorts/vertical status must remain unverified');
      const matches = d.matches;
      if (!Array.isArray(matches) || matches.some(m => typeof m.topic !== 'string' || !['es', 'en'].includes(m.language))) bad(c, 'invalid query provenance');
      return {
        id: ident(c, d.id, 'id'), provider: d.provider, video_id: d.videoId, title: d.title,
        description: typeof d.description === 'string' ? d.description : null,
        channel_id: d.channelId, channel_title: d.channelTitle,
        published_at: iso(c, d.publishedAt, 'publishedAt'), queried_at: queried, expires_at: expiry,
        duration_iso: d.durationIso ?? null, duration_seconds: nonNeg(c, d.durationSeconds, 'durationSeconds', { nullable: true }),
        // Text columns preserve uint64 exactly through JSON/PostgREST, including zero vs NULL.
        view_count: count(d.viewCount), like_count: count(d.likeCount), comment_count: count(d.commentCount),
        shorts_status: 'unverified', matches: matches.map(m => ({ topic: m.topic, language: m.language })),
      };
    },
    fromRow: r => ({
      id: r.id, provider: r.provider, videoId: r.video_id, title: r.title, description: r.description ?? null,
      channelId: r.channel_id, channelTitle: r.channel_title, publishedAt: r.published_at,
      queriedAt: r.queried_at, expiresAt: r.expires_at, durationIso: r.duration_iso,
      durationSeconds: r.duration_seconds, viewCount: r.view_count, likeCount: r.like_count, commentCount: r.comment_count,
      url: r.provider === 'youtube' ? `https://www.youtube.com/watch?v=${r.video_id}` : null,
      shortsStatus: r.shorts_status, orientation: null, matches: r.matches,
    }),
    supersedes: (a, b) => Date.parse(a.queried_at) >= Date.parse(b.queried_at),
  },
  trend_research_runs: {
    table: 'trend_research_runs', mode: 'upsert', order: 4,
    key: d => d.id,
    toRow(d) {
      const c = 'trend_research_runs';
      if (!['running', 'succeeded', 'partial', 'failed'].includes(d.status)) bad(c, 'invalid status');
      return {
        id: ident(c, d.id, 'id'), provider: ident(c, d.provider, 'provider'), status: d.status,
        started_at: iso(c, d.startedAt, 'startedAt'), updated_at: iso(c, d.updatedAt, 'updatedAt'),
        // Operational counters/options only: never copy API responses into a run log.
        options: { topics: d.options.topics, languages: d.options.languages, days: d.options.days, minViews: d.options.minViews, maxPages: d.options.maxPages, maxRequests: d.options.maxRequests },
        requests: nonNeg(c, d.usage.requests, 'requests'), search_units: nonNeg(c, d.usage.searchQueries, 'searchQueries'), general_units: nonNeg(c, d.usage.general, 'general'),
        accepted: nonNeg(c, d.accepted, 'accepted'), error_code: d.errorCode ?? null,
      };
    },
    fromRow: r => ({ id: r.id, provider: r.provider, status: r.status, startedAt: r.started_at, updatedAt: r.updated_at, options: r.options, usage: { requests: r.requests, searchQueries: r.search_units, general: r.general_units }, accepted: r.accepted, errorCode: r.error_code }),
    supersedes: (a, b) => a.status !== 'running' && b.status === 'running' || a.status === b.status && Date.parse(a.updated_at) >= Date.parse(b.updated_at),
  },
  projects: {
    table: 'projects', mode: 'upsert', order: 0,
    key: d => d.id,
    toRow(d) {
      if (typeof d.title !== 'string' || !d.title) bad('projects', 'title is required');
      if (!d.spec || typeof d.spec !== 'object') bad('projects', 'spec is required');
      return { id: ident('projects', d.id, 'id'), title: d.title, schema_version: nonNeg('projects', d.schemaVersion, 'schemaVersion'), spec_hash: String(d.specHash ?? bad('projects', 'specHash is required')), spec: d.spec, source_updated_at: iso('projects', d.sourceUpdatedAt, 'sourceUpdatedAt') };
    },
    // A queued older version must never replace a newer one.
    supersedes: (a, b) => Date.parse(a.source_updated_at) >= Date.parse(b.source_updated_at),
  },
  runs: {
    table: 'runs', mode: 'upsert', order: 1,
    key: d => d.runId,
    toRow(d) {
      if (!RUN_STATUS.has(d.status)) bad('runs', 'invalid status');
      return {
        id: ident('runs', d.runId, 'runId'), project_id: ident('runs', d.projectId, 'projectId'), title: d.title ?? null, status: d.status,
        started_at: iso('runs', d.startedAt, 'startedAt'), duration_ms: d.durationMs == null ? null : Math.round(nonNeg('runs', d.durationMs, 'durationMs')),
        targets: Array.isArray(d.targets) ? d.targets.map(String) : null, steps: Array.isArray(d.steps) ? d.steps : [],
        cost_eur: nonNeg('runs', d.costEur ?? 0, 'costEur'), error: d.error ?? null,
      };
    },
    // A final state is never replaced by "running"; later wins among equals.
    supersedes: (a, b) => RUN_RANK[a.status] >= RUN_RANK[b.status],
  },
  costs: {
    table: 'cost_entries', mode: 'insert', order: 2,
    key: d => d.id,
    toRow(d) {
      if (typeof d.id !== 'string' || !UUID.test(d.id)) bad('costs', 'id must be a UUID');
      if (typeof d.step !== 'string' || !d.step) bad('costs', 'step is required');
      const actual = nonNeg('costs', d.actualEur, 'actualEur', { nullable: true }), estimated = nonNeg('costs', d.estimatedEur, 'estimatedEur', { nullable: true });
      const outcome = d.outcome ?? 'succeeded';
      if (outcome !== 'succeeded' && outcome !== 'failed') bad('costs', 'invalid outcome');
      return {
        id: d.id, at: iso('costs', d.at, 'at'), run_id: d.runId == null ? null : ident('costs', d.runId, 'runId'), project_id: ident('costs', d.projectId, 'projectId'),
        step: d.step, provider: d.provider ?? 'local', model: d.model ?? null,
        tokens_in: Math.round(nonNeg('costs', d.tokensIn ?? 0, 'tokensIn')), tokens_out: Math.round(nonNeg('costs', d.tokensOut ?? 0, 'tokensOut')),
        estimated_eur: estimated, actual_eur: actual, media_seconds: nonNeg('costs', d.mediaSeconds ?? 0, 'mediaSeconds'), units: d.units ?? null,
        retries: Math.round(nonNeg('costs', d.retries ?? 0, 'retries')), duration_ms: Math.round(nonNeg('costs', d.durationMs ?? 0, 'durationMs')), cached: Boolean(d.cached),
        outcome, attempt: d.attempt == null ? null : Math.round(nonNeg('costs', d.attempt, 'attempt')),
        cost_status: actual != null ? 'actual' : estimated != null ? 'estimated' : 'unknown',
        executor_id: String(d.executorId ?? 'unknown'), resolves_id: d.resolvesId == null ? null : (UUID.test(String(d.resolvesId)) ? String(d.resolvesId) : bad('costs', 'resolvesId must be a UUID')),
      };
    },
    fromRow: r => ({
      id: r.id, at: new Date(r.at).toISOString(), runId: r.run_id, projectId: r.project_id, step: r.step, provider: r.provider, model: r.model,
      tokensIn: r.tokens_in, tokensOut: r.tokens_out, estimatedEur: r.estimated_eur == null ? null : Number(r.estimated_eur), actualEur: r.actual_eur == null ? null : Number(r.actual_eur),
      mediaSeconds: Number(r.media_seconds), units: r.units, retries: r.retries, durationMs: r.duration_ms, cached: r.cached,
      outcome: r.outcome, attempt: r.attempt, costStatus: r.cost_status, executorId: r.executor_id, resolvesId: r.resolves_id,
    }),
    supersedes: () => false,
  },
};

const COST_COLUMNS = ['id', 'at', 'run_id', 'project_id', 'step', 'provider', 'model', 'tokens_in', 'tokens_out', 'estimated_eur', 'actual_eur', 'media_seconds', 'units', 'retries', 'duration_ms', 'cached', 'outcome', 'attempt', 'cost_status', 'executor_id', 'resolves_id'];

function tableFor(collection) {
  const t = TABLES[collection];
  if (!t) throw new StudioError('STORE_UNMAPPED_COLLECTION', `Collection "${collection}" has no table in the Supabase driver.`, { hint: 'Add it to studio/store/mapping.js and to a new migration before persisting it remotely.' });
  return t;
}

module.exports = { TABLES, COST_COLUMNS, tableFor };
