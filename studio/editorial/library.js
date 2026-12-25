'use strict';
const fs = require('fs');
const path = require('path');
const { ROOT, hashValue, sha256File, readJson } = require('../core/fsx');
const { StudioError } = require('../core/errors');
const LIBRARY_ROOT = path.join(ROOT, 'editorial');
const ID = /^[a-z0-9][a-z0-9-]{1,63}$/;

function loadLibrary({ root = LIBRARY_ROOT, referenceIds, excludeId } = {}) {
  const provenance = readJson(path.join(root, 'vendor', 'provenance.json'));
  for (const pkg of provenance.packages) for (const file of pkg.files) {
    const base = path.resolve(root, 'vendor', pkg.name), target = path.resolve(base, file.path);
    if (!target.startsWith(base + path.sep) || sha256File(target) !== file.sha256) throw new StudioError('EDITORIAL_PROVENANCE_CHANGED', 'An upstream editorial document differs from its pinned provenance.');
  }
  const entries = fs.readdirSync(path.join(root, 'library')).filter(f => f.endsWith('.json')).sort().map(f => {
    const value = readJson(path.join(root, 'library', f));
    if (!ID.test(value.id) || !['example', 'source', 'audiovisual'].includes(value.kind) || !['approved', 'rejected', 'reference'].includes(value.quality) || !Number.isSafeInteger(value.version) || value.version < 1 || !value.review?.authority) throw new StudioError('EDITORIAL_REFERENCE_INVALID', `Invalid editorial reference ${f}.`);
    if (value.kind === 'example' && !value.document?.narration) throw new StudioError('EDITORIAL_REFERENCE_INVALID', `${f} needs its original narration.`);
    if (value.kind === 'source' && (!/^https:\/\//.test(value.url ?? '') || !value.evidence?.trim())) throw new StudioError('EDITORIAL_REFERENCE_INVALID', `${f} needs a source URL and curator-supplied evidence.`);
    return { ...value, hash: hashValue(value) };
  });
  if (new Set(entries.map(e => e.id)).size !== entries.length) throw new StudioError('EDITORIAL_REFERENCE_INVALID', 'Duplicate reference identifiers.');
  const ids = referenceIds ?? entries.filter(e => ['example', 'audiovisual'].includes(e.kind)).map(e => e.id);
  if (!Array.isArray(ids) || ids.length > 6 || new Set(ids).size !== ids.length || ids.some(id => !entries.some(e => e.id === id))) throw new StudioError('EDITORIAL_REFERENCE_INVALID', 'Select up to six existing, distinct reference identifiers.');
  const selected = entries.filter(e => ids.includes(e.id) && e.id !== excludeId);
  const skills = {};
  for (const name of ['narrative', 'art-direction', 'editorial-review', 'youtube-intelligence']) skills[name] = fs.readFileSync(path.join(root, 'skills', name, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
  const youtubeSkills = Object.fromEntries(['yt-audit', 'yt-chapters', 'yt-comment', 'yt-edit', 'yt-package', 'yt-plan', 'yt-retention', 'yt-script', 'yt-seo', 'yt-shorts', 'yt-viral'].map(name => [
    name, fs.readFileSync(path.join(root, 'vendor', 'youtube-agent-skill', 'skills', name, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n'),
  ]));
  const version = hashValue({ provenance, skills, youtubeSkills });
  return { entries, selected, skills, youtubeSkills, provenance, version, fingerprint: hashValue({ version, references: selected.map(e => ({ id: e.id, hash: e.hash })) }) };
}
function referenceContext(library, { blind = false, document } = {}) {
  return library.selected.filter(e => !blind || e.document?.narration !== document?.narration).map(e => e.kind === 'audiovisual'
    ? { id: e.id, kind: e.kind, quality: e.quality, scope: e.review.scope, lessons: e.lessons }
    : e.kind === 'source'
    ? { id: e.id, kind: e.kind, title: e.title, evidence: e.evidence.slice(0, 900), url: e.url }
    : { id: e.id, kind: e.kind, quality: e.quality, scope: e.review.scope, lessons: e.lessons, excerpt: e.document.narration.slice(0, 350) + ' […] ' + e.document.narration.slice(-180) });
}
module.exports = { loadLibrary, referenceContext, LIBRARY_ROOT };
