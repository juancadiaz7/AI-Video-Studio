'use strict';
/**
 * Minimal in-memory PostgREST stand-in for the Supabase adapter tests. It mimics
 * only what the driver relies on: upsert / insert-ignore-duplicates with
 * on_conflict=id, the FK and trigger rules of the migration (stale project,
 * final run state, run/project coherence) and keyset-paginated reads.
 */
const http = require('http');

function createMockPostgrest({ key = 'sb_secret_test_key_123456', maxRows = 1000 } = {}) {
  const tables = { projects: new Map(), runs: new Map(), cost_entries: new Map(), trend_videos: new Map(), trend_research_runs: new Map() };
  const log = [];
  const opts = { down: false, failNext: 0, failStatus: 503, schemaMissing: false, missingTables: [], echoKey: false, maxRows };
  let server;

  const send = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(body === undefined ? '' : JSON.stringify(body)); };
  const pgError = (res, status, code, message) => send(res, status, { code, message, details: null, hint: null });

  function applyRow(table, row) {
    const t = tables[table];
    if (table === 'trend_videos') {
      const old = t.get(row.id);
      if (Date.parse(row.expires_at) <= Date.now()) return { check: true };
      if (!old || Date.parse(row.queried_at) >= Date.parse(old.queried_at)) t.set(row.id, { ...row });
    } else if (table === 'trend_research_runs') {
      const old = t.get(row.id);
      if (!old || old.status === 'running' && Date.parse(row.updated_at) >= Date.parse(old.updated_at)) t.set(row.id, { ...row });
    } else if (table === 'projects') {
      const old = t.get(row.id);
      if (old && Date.parse(row.source_updated_at) < Date.parse(old.source_updated_at)) return null;
      t.set(row.id, { ...row });
    } else if (table === 'runs') {
      if (!tables.projects.has(row.project_id)) return { fk: true };
      const old = t.get(row.id);
      if (old && old.status !== 'running') return null;
      t.set(row.id, { ...row });
    } else {
      if (row.step === 'POISON') return { check: true };
      if (!tables.projects.has(row.project_id)) return { fk: true };
      if (row.run_id) { const run = tables.runs.get(row.run_id); if (!run || run.project_id !== row.project_id) return { fk: true }; }
      if (row.cost_status !== (row.actual_eur != null ? 'actual' : row.estimated_eur != null ? 'estimated' : 'unknown')) return { check: true };
      if (!t.has(row.id)) t.set(row.id, { ...row });
    }
    return null;
  }

  async function handler(req, res) {
    const url = new URL(req.url, 'http://x');
    const chunks = []; for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null;
    const table = url.pathname.replace('/rest/v1/', '');
    log.push({ method: req.method, table, query: Object.fromEntries(url.searchParams), headers: req.headers, count: Array.isArray(body) ? body.length : 0 });
    if (opts.down) { req.socket.destroy(); return; }
    if (req.headers.apikey !== key) return pgError(res, 401, 'PGRST301', opts.echoKey ? `bad key ${req.headers.apikey}` : 'Invalid API key');
    if (opts.failNext > 0) { opts.failNext--; return pgError(res, opts.failStatus, 'XX000', opts.echoKey ? `internal error for key ${key}` : 'internal error'); }
    if (opts.schemaMissing || opts.missingTables.includes(table) || !tables[table]) return pgError(res, 404, 'PGRST205', `Could not find the table 'public.${table}' in the schema cache`);

    if (req.method === 'POST') {
      const rows = Array.isArray(body) ? body : [body];
      const results = rows.map(r => applyRow(table, r));
      if (results.some(r => r?.fk)) return pgError(res, 409, '23503', 'violates foreign key constraint');
      if (results.some(r => r?.check)) return pgError(res, 400, '23514', 'violates check constraint');
      return send(res, 201);
    }
    if (req.method === 'GET' || req.method === 'DELETE') {
      let rows = [...tables[table].values()];
      for (const [k, v] of url.searchParams) {
        const m = v.match(/^(eq|gt|gte|lte)\.(.*)$/); if (!m) continue;
        const [, op, val] = m;
        rows = rows.filter(r => { const x = r[k]; if (x == null) return false; const cmp = ['at', 'expires_at', 'queried_at'].includes(k) ? Date.parse(x) - Date.parse(val) : (x > val) - (x < val); return op === 'eq' ? cmp === 0 : op === 'gt' ? cmp > 0 : op === 'lte' ? cmp <= 0 : cmp >= 0; });
      }
      if (req.method === 'DELETE') {
        if (table !== 'trend_videos') return pgError(res, 403, '42501', 'delete not allowed');
        rows.forEach(r => tables[table].delete(r.id)); return send(res, 204);
      }
      rows.sort((a, b) => (a.id > b.id) - (a.id < b.id));
      return send(res, 200, rows.slice(0, Math.min(Number(url.searchParams.get('limit') ?? 1000), opts.maxRows)));
    }
    return pgError(res, 405, 'PGRST000', 'method not allowed');
  }

  return {
    key, tables, log, opts,
    start: () => new Promise(resolve => { server = http.createServer((q, s) => handler(q, s).catch(e => { s.writeHead(500); s.end(e.message); })); server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)); }),
    stop: () => new Promise(resolve => { server.closeAllConnections?.(); server.close(resolve); }),
  };
}

module.exports = { createMockPostgrest };
