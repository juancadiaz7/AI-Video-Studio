'use strict';
const fs = require('fs'), path = require('path');
const { ROOT, readJson, sha256File, hashValue } = require('../core/fsx');
const { StudioError } = require('../core/errors');
const CATALOG_ROOT = __dirname;
const GENERATED_ROOT = path.join(ROOT, '.studio', 'catalog', 'generated');
const RESOURCE_KINDS = ['characters', 'outfits', 'objects', 'environments'];
const HEX = /^#[0-9a-f]{6}$/i;
function validateGenerated(kind, id, item) {
  const invalid = () => { throw new StudioError('CATALOG_GENERATED_INVALID', `Generated catalog entry ${kind}/${id} is invalid.`); };
  if (!item || typeof item !== 'object' || Array.isArray(item)) invalid();
  if (kind === 'characters' && (item.rig !== 'schu-minimal-v1' || !HEX.test(item.shirt ?? '') || !HEX.test(item.skin ?? '') || !Number.isInteger(item.height) || item.height < 40 || item.height > 800)) invalid();
  if (kind === 'outfits' && (Object.keys(item).some(k => !['shirt', 'pants', 'accessories', 'trim'].includes(k)) || ['shirt', 'pants', 'trim'].some(k => item[k] !== undefined && !HEX.test(item[k])) || !Array.isArray(item.accessories))) invalid();
  const fileValid = ['svg', 'png'].some(ext => item.file === `assets/${id}.${ext}`);
  if (kind === 'objects' && (!fileValid || !Number.isInteger(item.height) || item.height < 40 || item.height > 800 || typeof item.base !== 'number' || item.base < 0 || item.base > 1 || typeof item.set !== 'boolean')) invalid();
  if (kind === 'environments' && !fileValid) invalid();
  if (item.file?.endsWith('.png')) {
    if (!Number.isFinite(item.widthRatio) || item.widthRatio < 0.1 || item.widthRatio > 10) invalid();
    if (kind === 'objects' && (!item.anchor || !Number.isFinite(item.anchor.x) || item.anchor.x < 0 || item.anchor.x > 1 || !Number.isFinite(item.anchor.y) || item.anchor.y < 0 || item.anchor.y > 1)) invalid();
  }
}
function mergeGenerated(data, generated) {
  if (!generated || typeof generated !== 'object' || Array.isArray(generated) || Object.keys(generated).some(k => !['version', ...RESOURCE_KINDS].includes(k))) throw new StudioError('CATALOG_GENERATED_INVALID', 'Generated catalog registry has unsupported properties.');
  for (const kind of RESOURCE_KINDS) for (const [id, item] of Object.entries(generated[kind] ?? {})) {
    if (!/^[a-z][a-z0-9-]{0,47}$/.test(id) || Object.hasOwn(data[kind] ?? {}, id)) throw new StudioError('CATALOG_GENERATED_COLLISION', `Generated resource ${kind}/${id} is invalid or already exists.`);
    validateGenerated(kind, id, item);
    data[kind] ??= {};
    data[kind][id] = item;
  }
}
function loadCatalog({ root = CATALOG_ROOT, generatedRoot = root === CATALOG_ROOT ? GENERATED_ROOT : null } = {}) {
  const data = readJson(path.join(root, 'catalog.json')), assets = {}, generatedAssets = new Set();
  const generatedFile = generatedRoot && path.join(generatedRoot, 'catalog.json');
  if (generatedFile && fs.existsSync(generatedFile)) {
    const generated = readJson(generatedFile);
    if (generated.version !== 1) throw new StudioError('CATALOG_GENERATED_INVALID', 'Generated catalog registry must use version 1.');
    mergeGenerated(data, generated);
    for (const kind of ['objects', 'environments']) for (const id of Object.keys(generated[kind] ?? {})) generatedAssets.add(`${kind}:${id}`);
  }
  for (const [kind, entries] of Object.entries({ objects: data.objects, environments: data.environments })) for (const [id, resource] of Object.entries(entries)) {
    const assetRoot = generatedAssets.has(`${kind}:${id}`) ? generatedRoot : root, file = path.resolve(assetRoot, resource.file);
    if (!file.startsWith(path.resolve(assetRoot) + path.sep) || !fs.existsSync(file)) throw new StudioError('CATALOG_ASSET_MISSING', `Missing local resource ${kind}/${id}.`);
    if (generatedAssets.has(`${kind}:${id}`) && resource.file.endsWith('.svg') && /<script\b|<foreignObject\b|\bon[a-z]+\s*=|\bhref\s*=|url\s*\(/iu.test(fs.readFileSync(file, 'utf8'))) throw new StudioError('CATALOG_GENERATED_INVALID', `Generated SVG ${kind}/${id} contains unsupported markup.`);
    if (generatedAssets.has(`${kind}:${id}`) && resource.file.endsWith('.png')) {
      const bytes = fs.readFileSync(file);
      if (bytes.length < 24 || !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) || bytes.toString('ascii', 12, 16) !== 'IHDR') throw new StudioError('CATALOG_GENERATED_INVALID', `Generated PNG ${kind}/${id} has an invalid header.`);
      const ratio = bytes.readUInt32BE(16) / bytes.readUInt32BE(20);
      if (Math.abs(ratio - resource.widthRatio) > 0.001) throw new StudioError('CATALOG_GENERATED_INVALID', `Generated PNG ${kind}/${id} dimensions do not match its catalog metadata.`);
    }
    assets[`${kind}:${id}`] = { file, hash: sha256File(file) };
  }
  const fingerprint = hashValue({ data, files: Object.fromEntries(Object.entries(assets).map(([id, asset]) => [id, asset.hash])) });
  return { data, assets, fingerprint, root };
}
function catalogContext(catalog = loadCatalog()) {
  const d = catalog.data;
  return {
    version: d.version, hash: catalog.fingerprint, characters: Object.keys(d.characters), environments: Object.keys(d.environments), poses: d.poses, expressions: d.expressions,
    objects: Object.fromEntries(Object.entries(d.objects).map(([id, o]) => [id, o.set ? (o.surface ? 'set piece with a flat surface: things can rest on it' : 'set piece (furniture/scenery)') : 'prop'])),
    actions: Object.fromEntries(Object.entries(d.actions).map(([id, a]) => [id, { target: a.target, use: d.uses?.[id] }])),
    outfits: Object.keys(d.outfits ?? {}), shots: Object.keys(d.shots ?? {}), angles: Object.keys(d.angles ?? {}), moves: Object.keys(d.moves ?? {}), diagrams: d.diagrams, labelPurposes: d.labelPurposes, purposes: d.purposes,
    direction: [
      'Optional layers staging: rear/hidden actor ids, inserts in fixed mid wall mirror/mobile frames. Each insert inherits its source appearance. Set relative x/y (feet), scale, flip, rear, and replay source action ids with signed delays in seconds. Target the insert directly for independent gestures.',
      'Contract version 2. Direct what the narration MEANS: every action carries purpose, intent and the exact word range it illustrates.',
      'Change the composition with shots (wide, medium, closeup, detail; level/high/low/tilt angles; hold/push/pull/pan moves). Cut when the idea changes; use glide only to follow continuous action.',
      'Objects must rest on the floor, on a set piece with a surface (support = its id), hang on the wall, or be held through take/place/give. Floating needs an explicit metaphor.',
      'Use diagrams (flow, compare, cycle, meter, barrier) to explain processes and quantities; use on-screen text only for a term, number or quote the narration says.',
      'Dress each scene with an outfit that fits the place. Never leave a character idle: give each purposeful actions, or leave them out of the scene.',
      'Vary layouts between scenes. The renderer rejects direction that is static, floating, repetitive or unrelated to the words.',
    ],
  };
}
module.exports = { loadCatalog, catalogContext, CATALOG_ROOT };
