'use strict';
/**
 * Persistence port. Engine code depends only on this interface:
 *   append(collection, record)   append-only events (runs, costs, feedback...)
 *   list(collection, predicate?) read events
 *   put(collection, id, doc) / get(collection, id) / all(collection)   documents
 * The local driver stores JSONL/JSON under .studio/store and is the default. The
 * "supabase" driver (store/supabase.js) wraps it with a durable outbox and a REST
 * client; see ARCHITECTURE.md, "Persistencia". sync()/flush() are no-ops locally.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ROOT, ensureDir, writeJson, readJson } = require('../core/fsx');
const { StudioError } = require('../core/errors');
const { loadConfig } = require('../config');

const COLLECTION = /^[a-z][a-z0-9_]*$/;
const ID = /^[A-Za-z0-9._-]+$/;
const check = (re, v, what) => { if (!re.test(v)) throw new StudioError('STORE_INVALID_KEY', `Invalid ${what} "${v}"`); };

function localStore(dir = path.join(ROOT, '.studio', 'store')) {
  return {
    driver: 'local',
    dir,
    // The local driver has nothing to replicate; these keep the interface uniform.
    async sync() { return { ok: true, offline: false, error: null }; },
    async flush() { return { pending: 0, rejected: 0, error: null }; },
    append(collection, record) {
      check(COLLECTION, collection, 'collection');
      const row = { id: record.id ?? crypto.randomUUID(), at: new Date().toISOString(), ...record };
      ensureDir(dir);
      const file = path.join(dir, `${collection}.jsonl`);
      // A crash can leave a torn last line without newline; never glue the next record onto it.
      const torn = fs.existsSync(file) && fs.statSync(file).size > 0 && (() => { const fd = fs.openSync(file, 'r'); try { const b = Buffer.alloc(1); fs.readSync(fd, b, 0, 1, fs.fstatSync(fd).size - 1); return b[0] !== 10; } finally { fs.closeSync(fd); } })();
      fs.appendFileSync(file, `${torn ? '\n' : ''}${JSON.stringify(row)}\n`); // one O_APPEND write per record: safe across processes
      return row;
    },
    list(collection, predicate = () => true) {
      check(COLLECTION, collection, 'collection');
      const file = path.join(dir, `${collection}.jsonl`);
      if (!fs.existsSync(file)) return [];
      const rows = [];
      for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
        if (!line) continue;
        try { rows.push(JSON.parse(line)); } catch { /* torn line left by a crash: skip it */ }
      }
      return rows.filter(predicate);
    },
    put(collection, id, doc) { check(COLLECTION, collection, 'collection'); check(ID, id, 'id'); writeJson(path.join(dir, collection, `${id}.json`), doc); return doc; },
    get(collection, id) { check(COLLECTION, collection, 'collection'); check(ID, id, 'id'); const f = path.join(dir, collection, `${id}.json`); return fs.existsSync(f) ? readJson(f) : null; },
    all(collection) { check(COLLECTION, collection, 'collection'); const d = path.join(dir, collection); return fs.existsSync(d) ? fs.readdirSync(d).filter(f => f.endsWith('.json')).map(f => readJson(path.join(d, f))) : []; },
    // Deletion is deliberately limited to expiring research snapshots; ledgers stay immutable.
    remove(collection, id) {
      if (collection !== 'trend_videos') throw new StudioError('STORE_DELETE_UNSUPPORTED', 'Only trend video snapshots can be removed.');
      check(ID, id, 'id'); fs.rmSync(path.join(dir, collection, `${id}.json`), { force: true });
    },
    pruneTrends(options) { return require('./retention').pruneTrendData(this, options); },
  };
}

function supabaseStore(cfg) {
  const { replicatedStore, createClient } = require('./supabase');
  const { executorId } = require('../config');
  const local = localStore(process.env.STUDIO_STORE_DIR || undefined);
  const client = createClient({ url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SECRET_KEY, timeoutMs: cfg.store.timeoutMs });
  return replicatedStore({ local, client, executorId: executorId(), paidExecutor: process.env.STUDIO_PAID_EXECUTOR === 'true', retries: cfg.store.retries, retryDelayMs: cfg.store.retryDelayMs });
}

let instance;
function getStore() {
  if (instance) return instance;
  const cfg = loadConfig(), driver = cfg.store.driver;
  if (driver === 'local') instance = localStore(process.env.STUDIO_STORE_DIR || undefined);
  else if (driver === 'supabase') instance = supabaseStore(cfg);
  else throw new StudioError('STORE_UNKNOWN', `Unknown store driver "${driver}"`, { hint: 'Use "local" or "supabase".' });
  return instance;
}

module.exports = { getStore, localStore };
