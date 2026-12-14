'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..');

const ensureDir = dir => { fs.mkdirSync(dir, { recursive: true }); return dir; };
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));

/** Writes through a temporary file so readers never observe partial content. */
function writeFileAtomic(file, data) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}
const writeJson = (file, value) => writeFileAtomic(file, JSON.stringify(value, null, 2));

const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');
const sha256File = file => sha256(fs.readFileSync(file));

/** JSON with sorted keys, so semantically equal objects hash identically. */
function stableStringify(value) {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  return `{${Object.keys(value).sort().filter(k => value[k] !== undefined).map(k => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}
const hashValue = value => sha256(stableStringify(value));

const rel = file => path.relative(ROOT, file).split(path.sep).join('/');

module.exports = { ROOT, ensureDir, readJson, writeJson, writeFileAtomic, sha256, sha256File, stableStringify, hashValue, rel };
