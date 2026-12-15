'use strict';
/** Opt-in, expiring namespace for LLM work based on YouTube metadata. */
const fs = require('fs');
const path = require('path');
const { StudioError } = require('../core/errors');
const { readJson, writeJson } = require('../core/fsx');
const { DAY_MS, RETENTION_DAYS } = require('../trends/model');

function cachePolicy(req) {
  if (!req.cachePolicy) return null;
  const p = req.cachePolicy;
  if (p.scope !== 'trends-editorial' || typeof p.storeDir !== 'string' || !path.isAbsolute(p.storeDir) || !Number.isFinite(Date.parse(p.expiresAt))) throw new StudioError('OPENAI_CACHE_POLICY', 'Invalid editorial cache policy.');
  return { ...p, root: path.join(p.storeDir, 'trend_editorial_cache') };
}
function removeCache(dir, root) {
  const relative = path.relative(path.resolve(root), path.resolve(dir));
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new StudioError('OPENAI_CACHE_POLICY', 'Cache path escapes its namespace.');
  fs.rmSync(dir, { recursive: true, force: true });
}
function readTextCache(req, dir, now = new Date()) {
  const policy = cachePolicy(req), file = path.join(dir, 'response.json');
  if (!fs.existsSync(file)) return null;
  if (!policy) return readJson(file);
  let c;
  try { c = readJson(file); } catch { removeCache(dir, policy.root); return null; }
  const expiry = Math.min(Date.parse(c.expiresAt), Date.parse(policy.expiresAt));
  if (!Number.isFinite(expiry) || expiry <= now.getTime()) { removeCache(dir, policy.root); return null; }
  if (expiry < Date.parse(c.expiresAt)) { c.expiresAt = new Date(expiry).toISOString(); writeJson(file, c); }
  return c;
}
function checkCacheExpiry(req, now = new Date()) {
  const p = cachePolicy(req);
  if (p && (Date.parse(p.expiresAt) <= now.getTime() || Date.parse(p.expiresAt) > now.getTime() + RETENTION_DAYS * DAY_MS)) throw new StudioError('OPENAI_CACHE_EXPIRED', 'Editorial source data expired or exceeds the retention limit.');
}
module.exports = { cachePolicy, readTextCache, checkCacheExpiry, removeCache };
