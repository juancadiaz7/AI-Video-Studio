'use strict';
/**
 * Persistence port. Engine code depends only on this interface:
 *   append(collection, record)   append-only events (runs, costs, feedback...)
 *   list(collection, predicate?) read events
 *   put(collection, id, doc) / get(collection, id) / all(collection)   documents
 * The local driver stores JSONL/JSON under .studio/store and is meant for
 * prototyping. A Supabase/PostgreSQL driver implementing the same contract will
 * be added in phase C (see ARCHITECTURE.md, "Persistencia").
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
    append(collection, record) {
      check(COLLECTION, collection, 'collection');
      const row = { id: record.id ?? crypto.randomUUID(), at: new Date().toISOString(), ...record };
      ensureDir(dir); fs.appendFileSync(path.join(dir, `${collection}.jsonl`), `${JSON.stringify(row)}\n`);
      return row;
    },
    list(collection, predicate = () => true) {
      check(COLLECTION, collection, 'collection');
      const file = path.join(dir, `${collection}.jsonl`);
      if (!fs.existsSync(file)) return [];
      return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(predicate);
    },
    put(collection, id, doc) { check(COLLECTION, collection, 'collection'); check(ID, id, 'id'); writeJson(path.join(dir, collection, `${id}.json`), doc); return doc; },
    get(collection, id) { check(COLLECTION, collection, 'collection'); check(ID, id, 'id'); const f = path.join(dir, collection, `${id}.json`); return fs.existsSync(f) ? readJson(f) : null; },
    all(collection) { check(COLLECTION, collection, 'collection'); const d = path.join(dir, collection); return fs.existsSync(d) ? fs.readdirSync(d).filter(f => f.endsWith('.json')).map(f => readJson(path.join(d, f))) : []; },
  };
}

function supabaseStore() {
  throw new StudioError('STORE_NOT_CONFIGURED', 'The Supabase driver is planned for phase C and is not enabled yet.', { hint: 'Use "store": {"driver": "local"} in studio.config.json.' });
}

let instance;
function getStore() {
  if (instance) return instance;
  const driver = loadConfig().store.driver;
  instance = driver === 'local' ? localStore(process.env.STUDIO_STORE_DIR) : driver === 'supabase' ? supabaseStore() : (() => { throw new StudioError('STORE_UNKNOWN', `Unknown store driver "${driver}"`); })();
  return instance;
}

module.exports = { getStore, localStore };
