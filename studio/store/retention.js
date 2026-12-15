'use strict';
/** Physical cleanup of API snapshots, including undelivered/quarantined copies. */
const fs = require('fs');
const path = require('path');
const { expired, DAY_MS, RETENTION_DAYS } = require('../trends/model');
const { removeCache } = require('../providers/text-cache');

function pruneTrendData(local, { outbox, now = new Date() } = {}) {
  let documents = 0, queued = 0;
  const oldTemporary = file => new Date(now).getTime() - fs.statSync(file).mtimeMs >= RETENTION_DAYS * DAY_MS;
  const videosDir = path.join(local.dir, 'trend_videos');
  for (const name of fs.existsSync(videosDir) ? fs.readdirSync(videosDir) : []) {
    const temporary = /\.json\.\d+\.tmp$/.test(name);
    if (!name.endsWith('.json') && !temporary) continue;
    const file = path.join(videosDir, name);
    let doc;
    try { doc = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {
      // An active atomic writer may still be writing its .tmp. Never race it.
      if (temporary && !oldTemporary(file)) continue;
    }
    if (!doc || expired(doc, now)) { fs.rmSync(file, { force: true }); documents++; }
  }
  for (const dir of outbox ? [outbox, path.join(outbox, 'rejected')] : []) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir).filter(f => f.endsWith('.json') || f.endsWith('.tmp'))) {
      const file = path.join(dir, name);
      let entry, raw;
      try { raw = fs.readFileSync(file, 'utf8'); entry = JSON.parse(raw); } catch {
        // The queue puts collection first. Only identifiable research fragments
        // may be removed; unknown/cost-ledger fragments retain the old recovery path.
        if (!/^\s*\{\s*"collection"\s*:\s*"trend_videos"\s*,/.test(raw ?? '') || name.endsWith('.tmp') && !oldTemporary(file)) continue;
      }
      if (entry && (entry.collection !== 'trend_videos' || !expired(entry.row, now))) continue;
      fs.rmSync(file, { force: true }); fs.rmSync(`${file}.reason`, { force: true }); queued++;
    }
  }
  const editorialDir = path.join(local.dir, 'trend_editorial');
  for (const name of fs.existsSync(editorialDir) ? fs.readdirSync(editorialDir) : []) {
    if (!name.endsWith('.json') && !/\.json\.\d+\.tmp$/.test(name)) continue;
    const file = path.join(editorialDir, name); let doc;
    try { doc = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {
      const partial = fs.readFileSync(file, 'utf8').match(/"expiresAt"\s*:\s*"([^"]+)"/);
      if (partial) doc = { expiresAt: partial[1] };
      else if (name.endsWith('.tmp') && !oldTemporary(file)) continue;
    }
    if (!doc || expired(doc, now)) { fs.rmSync(file, { force: true }); documents++; }
  }
  const cacheRoot = path.join(local.dir, 'trend_editorial_cache');
  for (const entry of fs.existsSync(cacheRoot) ? fs.readdirSync(cacheRoot, { withFileTypes: true }) : []) {
    if (!entry.isDirectory() || !/^[a-f0-9]{64}(?:\.partial)?$/.test(entry.name)) continue;
    const dir = path.join(cacheRoot, entry.name); let doc;
    try { doc = JSON.parse(fs.readFileSync(path.join(dir, 'response.json'), 'utf8')); } catch {
      try { doc = JSON.parse(fs.readFileSync(path.join(dir, 'expiry.json'), 'utf8')); } catch {
        if (entry.name.endsWith('.partial') && !oldTemporary(dir)) continue;
      }
    }
    if (!doc || expired(doc, now)) { removeCache(dir, cacheRoot); documents++; }
  }
  return { documents, queued };
}
module.exports = { pruneTrendData };
