'use strict';
/**
 * Supabase driver: local-first store + durable outbox + REST client (native fetch).
 *
 *  - Reads/writes hit the local store first, so the engine keeps working offline.
 *  - Every mapped write is first queued as one file in <store>/_outbox (atomic
 *    rename, unique name => safe with concurrent processes and crashes).
 *  - flush() delivers the queue in dependency order (projects -> runs -> costs).
 *    Delivery is idempotent (upsert / insert-ignore-duplicates on stable ids), so
 *    re-sending after a crash is harmless. Files are deleted only after the server
 *    acknowledged them. Rows the database rejects are quarantined in _outbox/rejected.
 *  - sync() = flush() + paginated download of the cost ledger (current month and
 *    the project). If it fails, paid operations are refused (see paidGuard()).
 *
 * LIMITATION: the budget check reads a snapshot of the ledger. Two executors that
 * spend at the same time can each pass the check and jointly exceed the cap.
 * Until atomic reservations exist, paid operations are restricted to ONE executor
 * (STUDIO_PAID_EXECUTOR=true on exactly one machine).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ensureDir, readJson, writeJson, writeFileAtomic } = require('../core/fsx');
const { StudioError } = require('../core/errors');
const { sleep } = require('../core/retry');
const { tableFor, TABLES, COST_COLUMNS } = require('./mapping');
const { monthStart } = require('../cost');
const { pruneTrendData } = require('./retention');
const { DAY_MS, RETENTION_DAYS, expired } = require('../trends/model');

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Removes anything that looks like a credential from text that may be logged or thrown. */
function makeRedactor(secret) {
  return text => {
    let s = String(text ?? '');
    if (secret) s = s.split(secret).join('[redacted]');
    return s.replace(/sb_(?:secret|publishable)_[\w-]+/g, '[redacted]').replace(/eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g, '[redacted]');
  };
}

function assertPrivilegedKey(key) {
  if (!key) throw new StudioError('STORE_NOT_CONFIGURED', 'SUPABASE_SECRET_KEY is not set.', { hint: 'Copy .env.example to .env and fill SUPABASE_URL and SUPABASE_SECRET_KEY.' });
  if (key.startsWith('sb_publishable_')) throw new StudioError('STORE_BAD_KEY', 'SUPABASE_SECRET_KEY contains a publishable key; the engine needs the secret key.');
  if (key.startsWith('eyJ')) {
    try {
      const role = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString('utf8')).role;
      if (role === 'anon') throw new StudioError('STORE_BAD_KEY', 'SUPABASE_SECRET_KEY contains the anon key; the engine needs the secret key.');
    } catch (e) { if (e instanceof StudioError) throw e; }
  }
}

function createClient({ url, key, fetchImpl = globalThis.fetch, timeoutMs = 15000 }) {
  if (!url) throw new StudioError('STORE_NOT_CONFIGURED', 'SUPABASE_URL is not set.', { hint: 'Copy .env.example to .env and fill SUPABASE_URL.' });
  assertPrivilegedKey(key);
  let base;
  try { base = new URL(url); } catch { throw new StudioError('STORE_NOT_CONFIGURED', 'SUPABASE_URL is not a valid URL.'); }
  if (base.protocol !== 'https:' && !(base.protocol === 'http:' && LOCAL_HOSTS.has(base.hostname))) throw new StudioError('STORE_NOT_CONFIGURED', 'SUPABASE_URL must use https (http is only accepted for localhost).');
  const redact = makeRedactor(key);
  const headers = { apikey: key, 'Content-Profile': 'public', 'Accept-Profile': 'public' };
  if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`; // sb_secret_ keys are not JWTs and must not be sent as Bearer

  async function request(method, pathAndQuery, { body, prefer } = {}) {
    let res;
    try {
      res = await fetchImpl(new URL(`/rest/v1/${pathAndQuery}`, base), {
        method, signal: AbortSignal.timeout(timeoutMs),
        headers: { ...headers, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(prefer ? { Prefer: prefer } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      return { kind: 'transient', status: 0, code: 'STORE_NETWORK', message: redact(e?.name === 'TimeoutError' ? 'request timed out' : (e?.cause?.code ?? e?.message ?? 'network error')) };
    }
    let text = ''; try { text = await res.text(); } catch { /* ignore */ }
    let json = null; try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    if (res.ok) return { kind: 'ok', status: res.status, json };
    const pg = json && typeof json === 'object' && !Array.isArray(json) ? json : {};
    return { ...classify(res.status, pg.code), status: res.status, pgCode: pg.code ?? null, message: redact(`${pg.message ?? text.slice(0, 200) ?? ''}`).slice(0, 300) };
  }
  return { request, redact, host: base.host };
}

function classify(status, pgCode) {
  if (status === 401 || status === 403 || pgCode === '42501') return { kind: 'auth', code: 'STORE_AUTH' };
  if (status === 404 || ['PGRST205', 'PGRST204', '42P01', '42703'].includes(pgCode)) return { kind: 'schema', code: 'STORE_SCHEMA_MISSING' };
  if (status === 408 || status === 425 || status === 429 || status >= 500) return { kind: 'transient', code: 'STORE_REMOTE_UNAVAILABLE' };
  if (status === 409 && pgCode === '23503') return { kind: 'blocked', code: 'STORE_DEPENDENCY_MISSING' };
  return { kind: 'rejected', code: 'STORE_REJECTED' };
}

const isAlive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

function replicatedStore({ local, client, executorId, paidExecutor = false, retries = 3, retryDelayMs = 500, batchSize = 100, pageSize = 1000, now = () => new Date() }) {
  const outbox = ensureDir(path.join(local.dir, '_outbox')), rejectedDir = path.join(outbox, 'rejected');
  const lockFile = path.join(outbox, 'flush.lock');
  let seq = 0, state = { ok: false, offline: false, error: { code: 'STORE_NOT_SYNCED', message: 'Remote sync has not run in this process.' }, at: null };
  const remoteCosts = new Map();

  // ---- outbox ----
  function enqueue(collection, doc, { mode } = {}) {
    const t = tableFor(collection);
    const row = mode === 'delete' ? { id: doc.id, queried_at: now().toISOString(), expires_at: new Date(now().getTime() + RETENTION_DAYS * DAY_MS).toISOString() } : t.toRow(doc);
    const name = `${String(Date.now()).padStart(15, '0')}-${String(seq++).padStart(6, '0')}-${process.pid}-${crypto.randomBytes(3).toString('hex')}.json`;
    writeFileAtomic(path.join(outbox, name), JSON.stringify({ collection, table: t.table, mode: mode ?? t.mode, key: String(t.key(doc)), row, queuedAt: now().toISOString() }));
    return row;
  }
  function readQueue() {
    const items = [];
    for (const f of fs.existsSync(outbox) ? fs.readdirSync(outbox).sort() : []) {
      const file = path.join(outbox, f);
      if (f.endsWith('.tmp')) { try { if (Date.now() - fs.statSync(file).mtimeMs > 3600e3) fs.rmSync(file, { force: true }); } catch { /* raced */ } continue; }
      if (!f.endsWith('.json')) continue;
      try { items.push({ file, entry: readJson(file) }); } catch { quarantine([file], { code: 'STORE_CORRUPT_ENTRY', message: 'Unreadable queue entry' }); }
    }
    return items;
  }
  function quarantine(files, reason) {
    ensureDir(rejectedDir);
    for (const file of files) {
      const dest = path.join(rejectedDir, path.basename(file));
      try { fs.renameSync(file, dest); writeJson(`${dest}.reason`, { ...reason, at: now().toISOString() }); } catch { /* already moved */ }
    }
  }
  const count = dir => (fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.json')).length : 0);

  function acquireFlushLock() {
    for (let i = 0; i < 2; i++) {
      try { const fd = fs.openSync(lockFile, 'wx'); fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now() })); fs.closeSync(fd); return () => fs.rmSync(lockFile, { force: true }); } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        let holder = null; try { holder = readJson(lockFile); } catch { /* being written */ }
        if (holder && isAlive(holder.pid) && holder.pid !== process.pid && Date.now() - holder.at < 600e3) return null;
        fs.rmSync(lockFile, { force: true }); // stale lock from a crashed process
      }
    }
    return null;
  }

  // ---- delivery ----
  async function send(t, rows, mode = t.mode) {
    const prefer = t.mode === 'insert' ? 'resolution=ignore-duplicates,return=minimal' : 'resolution=merge-duplicates,return=minimal';
    let res;
    for (let attempt = 1; attempt <= retries; attempt++) {
      res = mode === 'delete'
        ? await client.request('DELETE', `${t.table}?${new URLSearchParams({ id: `eq.${rows[0].id}`, queried_at: `lte.${rows[0].queried_at}` })}`, { prefer: 'return=minimal' })
        : await client.request('POST', `${t.table}?on_conflict=id`, { body: rows, prefer });
      if (res.kind !== 'transient') break;
      if (attempt < retries) await sleep(retryDelayMs * 2 ** (attempt - 1));
    }
    return res;
  }

  async function deliverGroups(t, groups) {
    // Tombstones have no API metadata; never send them as an upsert.
    if (groups.some(g => g.winner.mode === 'delete')) {
      let delivered = 0;
      for (const g of groups) {
        if (g.winner.mode !== 'delete') {
          const r = await deliverGroups(t, [g]);
          delivered += r.delivered ?? 0; if (r.stop) return { ...r, delivered };
        } else {
          const r = await send(t, [g.winner.row], 'delete');
          if (r.kind !== 'ok') return { stop: r, delivered };
          g.files.forEach(f => fs.rmSync(f, { force: true })); delivered++;
        }
      }
      return { delivered };
    }
    const res = await send(t, groups.map(g => g.winner.row));
    if (res.kind === 'ok') { groups.forEach(g => g.files.forEach(f => fs.rmSync(f, { force: true }))); return { delivered: groups.length }; }
    if (res.kind === 'rejected') {
      if (groups.length > 1) { // isolate the offending row(s)
        let delivered = 0;
        for (const g of groups) { const r = await deliverGroups(t, [g]); if (r.stop) return { ...r, delivered: delivered + (r.delivered ?? 0) }; delivered += r.delivered; }
        return { delivered };
      }
      quarantine(groups[0].files, { code: res.pgCode ?? res.code, message: res.message });
      return { delivered: 0, rejected: 1 };
    }
    return { stop: res };
  }

  function groupByKey(t, items) {
    const groups = new Map();
    for (const it of items) {
      const g = groups.get(it.entry.key);
      if (!g) groups.set(it.entry.key, { winner: it.entry, files: [it.file] });
      else { g.files.push(it.file); if (t.supersedes(it.entry.row, g.winner.row)) g.winner = it.entry; }
    }
    return [...groups.values()];
  }

  /** Delivers the queue. Never throws: failures are reported and the entries stay queued. */
  async function flush({ collections } = {}) {
    const release = acquireFlushLock();
    if (!release) return { skipped: 'locked', pending: count(outbox), rejected: count(rejectedDir), error: null };
    let error = null;
    try {
      pruneTrendData(local, { outbox, now: now() });
      const items = readQueue();
      for (const [collection, t] of Object.entries(TABLES).sort((a, b) => a[1].order - b[1].order)) {
        if (collections && !collections.includes(collection)) continue;
        const groups = groupByKey(t, items.filter(i => i.entry.table === t.table));
        for (let i = 0; i < groups.length && !error; i += batchSize) {
          const r = await deliverGroups(t, groups.slice(i, i + batchSize));
          if (r.stop) error = { code: r.stop.code, message: r.stop.message, status: r.stop.status };
        }
        if (error) break;
      }
    } catch (e) { error = { code: e.code ?? 'STORE_FLUSH_FAILED', message: client.redact(e.message) }; } finally { release(); }
    const scopedCount = dir => {
      if (!collections) return count(dir);
      return (fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter(f => {
        if (!f.endsWith('.json')) return false;
        try { return collections.includes(readJson(path.join(dir, f)).collection); } catch { return true; }
      }).length;
    };
    return { pending: scopedCount(outbox), rejected: scopedCount(rejectedDir), error };
  }

  /** Research-only replication: does not flush production runs/costs or call YouTube. */
  async function syncTrends({ offline = false } = {}) {
    pruneTrendData(local, { outbox, now: now() });
    if (offline) return { ok: false, offline: true, error: null };
    try {
      const cleanup = await client.request('DELETE', `trend_videos?${new URLSearchParams({ expires_at: `lte.${now().toISOString()}` })}`);
      if (cleanup.kind !== 'ok') throw new StudioError(cleanup.code, cleanup.message || 'Remote research cleanup failed.');
      const f = await flush({ collections: ['trend_videos', 'trend_research_runs'] });
      if (f.error || f.pending || f.rejected || f.skipped) throw new StudioError(f.error?.code ?? 'STORE_TRENDS_PENDING', f.error?.message ?? 'Research replica has undelivered or rejected operations.');
      for (const collection of ['trend_videos', 'trend_research_runs']) {
        const t = TABLES[collection];
        const remoteIds = new Set();
        let after = null, complete = false;
        for (let page = 0; page < 1000; page++) {
          const q = new URLSearchParams({ select: '*', order: 'id.asc', limit: String(pageSize) });
          if (collection === 'trend_videos') q.set('expires_at', `gt.${now().toISOString()}`);
          if (after) q.set('id', `gt.${after}`);
          const r = await client.request('GET', `${t.table}?${q}`);
          if (r.kind !== 'ok') throw new StudioError(r.code, r.message || 'Could not download research records.');
          if (!Array.isArray(r.json)) throw new StudioError('STORE_TRENDS_RESPONSE', 'Invalid research replica response.');
          if (!r.json.length) { complete = true; break; }
          for (const row of r.json) {
            const doc = t.fromRow(row);
            t.toRow(doc); // validate untrusted remote rows before writing locally
            if (collection === 'trend_videos' && expired(doc, now())) continue;
            remoteIds.add(doc.id);
            const previous = local.get(collection, doc.id);
            if (!previous || t.supersedes(row, t.toRow(previous))) local.put(collection, doc.id, doc);
          }
          const next = r.json[r.json.length - 1].id;
          if (after && next <= after) throw new StudioError('STORE_TRENDS_PAGINATION', 'Research replica pagination did not advance.');
          after = next;
        }
        if (!complete) throw new StudioError('STORE_TRENDS_PAGINATION', 'Research replica pagination limit reached.');
        // A complete, successful scan also reflects deletions made on another executor.
        if (collection === 'trend_videos') for (const doc of local.all(collection)) {
          if (!remoteIds.has(doc.id)) local.remove(collection, doc.id);
        }
      }
      return { ok: true, offline: false, error: null };
    } catch (e) {
      return { ok: false, offline: false, error: { code: e.code ?? 'STORE_TRENDS_SYNC', message: client.redact(e.message) } };
    }
  }

  async function pullCosts(projectId) {
    const jobs = [{ at: `gte.${monthStart(now())}` }, ...(projectId ? [{ project_id: `eq.${projectId}` }] : [])];
    const t = TABLES.costs;
    for (const job of jobs) {
      let after = null;
      for (let page = 0; page < 10000; page++) {
        const q = new URLSearchParams({ select: COST_COLUMNS.join(','), order: 'id.asc', limit: String(pageSize), ...job });
        if (after) q.set('id', `gt.${after}`);
        const res = await client.request('GET', `cost_entries?${q}`);
        if (res.kind !== 'ok') throw new StudioError(res.code, `Could not download the cost ledger (${res.message || `HTTP ${res.status}`}).`, { hint: res.kind === 'schema' ? 'Apply supabase/migrations to the project first.' : undefined });
        const rows = Array.isArray(res.json) ? res.json : [];
        if (!rows.length) break; // the server may cap page size below ours, so only an empty page ends the scan
        for (const r of rows) remoteCosts.set(r.id, t.fromRow(r));
        after = rows[rows.length - 1].id;
      }
    }
  }

  async function sync({ projectId, offline = false } = {}) {
    if (offline) { state = { ok: false, offline: true, error: null, at: now().toISOString() }; return state; }
    try {
      // Research has its own schema lifecycle and must not block production budgets.
      const f = await flush({ collections: ['projects', 'runs', 'costs'] });
      if (f.error) throw new StudioError(f.error.code, f.error.message);
      await pullCosts(projectId);
      if (f.skipped) throw new StudioError('STORE_FLUSH_BUSY', 'Another process is delivering the queue.');
      if (f.rejected) throw new StudioError('STORE_QUEUE_REJECTED', `${f.rejected} entr${f.rejected === 1 ? 'y was' : 'ies were'} rejected by the database (see ${path.relative(process.cwd(), rejectedDir)}).`);
      if (f.pending) throw new StudioError('STORE_QUEUE_PENDING', `${f.pending} entries are still queued.`);
      state = { ok: true, offline: false, error: null, at: now().toISOString() };
    } catch (e) {
      state = { ok: false, offline: false, error: { code: e.code ?? 'STORE_SYNC_FAILED', message: client.redact(e.message), hint: e.hint }, at: now().toISOString() };
    }
    return state;
  }

  /** Blocks paid operations unless this machine is the single authorised executor with a fresh, complete sync. */
  function paidGuard() {
    if (!paidExecutor) return { code: 'BUDGET_EXECUTOR_NOT_AUTHORISED', message: 'Paid operations are restricted to a single executor while the Supabase ledger has no atomic reservations.', hint: 'Set STUDIO_PAID_EXECUTOR=true on exactly one machine.' };
    if (state.offline) return { code: 'BUDGET_REMOTE_UNAVAILABLE', message: '--offline only allows free operations.', hint: 'Re-run without --offline.' };
    if (!state.ok) return { code: 'BUDGET_REMOTE_UNAVAILABLE', message: `Remote sync failed (${state.error?.code ?? 'unknown'}: ${state.error?.message ?? ''}); paid operations are blocked.`, hint: state.error?.hint ?? 'Fix the connection or run only free operations.' };
    return null;
  }

  return {
    driver: 'supabase',
    dir: local.dir,
    sync, flush, paidGuard, syncTrends,
    append(collection, record) {
      tableFor(collection);
      const full = { id: record.id ?? crypto.randomUUID(), at: now().toISOString(), ...record };
      enqueue(collection, full); // queue first: a charge is never lost if we crash before the local write
      return local.append(collection, full);
    },
    put(collection, id, doc) { tableFor(collection); enqueue(collection, doc); return local.put(collection, id, doc); },
    remove(collection, id) {
      if (collection !== 'trend_videos' || !/^[A-Za-z0-9._-]+$/.test(id)) throw new StudioError('STORE_DELETE_UNSUPPORTED', 'Only valid trend video snapshots can be removed.');
      enqueue(collection, { id }, { mode: 'delete' }); local.remove(collection, id);
    },
    pruneTrends: options => pruneTrendData(local, { ...options, outbox, now: options?.now ?? now() }),
    /** Queues an already stored record for delivery without touching the local data (used by backfill). */
    queue(collection, doc) { enqueue(collection, doc); },
    list(collection, predicate = () => true) {
      const rows = local.list(collection);
      if (collection === 'costs') { const ids = new Set(rows.map(r => r.id)); for (const r of remoteCosts.values()) if (!ids.has(r.id)) rows.push(r); }
      return rows.filter(predicate);
    },
    get: (c, id) => local.get(c, id),
    all: c => local.all(c),
    status: () => ({ driver: 'supabase', host: client.host, executorId, paidExecutor, pending: count(outbox), rejected: count(rejectedDir), remoteCostsCached: remoteCosts.size, lastSync: state }),
  };
}

module.exports = { replicatedStore, createClient, makeRedactor, classify };
