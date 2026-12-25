'use strict';
const fs = require('fs');
const path = require('path');
const { ROOT, ensureDir, readJson, writeJson, writeFileAtomic } = require('../core/fsx');
const { loadImage, createCanvas } = require('@napi-rs/canvas');
const { StudioError } = require('../core/errors');
const GENERATED_ROOT = path.join(ROOT, '.studio', 'catalog', 'generated');
const KINDS = new Set(['characters', 'outfits', 'objects', 'environments']);
const SHAPES = new Set(['book', 'bottle', 'box', 'clock', 'door', 'device', 'furniture', 'landscape', 'plant', 'room', 'symbol']);
const color = value => /^#[0-9a-f]{6}$/i.test(value);
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function svgFor(kind, shape, palette, elements = []) {
  const [a, b, c = a] = palette;
  const width = kind === 'environments' ? 1080 : 240, height = kind === 'environments' ? 1920 : 240;
  if (elements.length) {
    const markup = elements.map(e => {
      const x = (e.x * width).toFixed(2), y = (e.y * height).toFixed(2);
      const w = (e.width * width).toFixed(2), h = (e.height * height).toFixed(2);
      const strokeWidth = (e.strokeWidth * Math.min(width, height)).toFixed(2);
      const paint = `fill="${e.fill}" stroke="${e.stroke}" stroke-width="${strokeWidth}" opacity="${e.opacity}"`;
      if (e.type === 'rect') return `<rect x="${x}" y="${y}" width="${w}" height="${h}" ${paint}/>`;
      if (e.type === 'circle') return `<circle cx="${x}" cy="${y}" r="${Number(w) / 2}" ${paint}/>`;
      if (e.type === 'ellipse') return `<ellipse cx="${x}" cy="${y}" rx="${Number(w) / 2}" ry="${Number(h) / 2}" ${paint}/>`;
      return `<line x1="${x}" y1="${y}" x2="${(Number(x) + Number(w)).toFixed(2)}" y2="${(Number(y) + Number(h)).toFixed(2)}" ${paint}/>`;
    }).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${markup}</svg>`;
  }
  if (kind === 'environments') return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1920"><rect width="1080" height="1920" fill="${a}"/><rect y="1200" width="1080" height="720" fill="${b}"/><circle cx="850" cy="340" r="180" fill="${c}" opacity=".72"/><rect x="95" y="420" width="360" height="650" rx="18" fill="${b}" opacity=".56"/><rect x="0" y="1160" width="1080" height="40" fill="${c}" opacity=".42"/></svg>`;
  const silhouettes = {
    book: `<rect x="46" y="34" width="148" height="172" rx="12" fill="${a}"/><rect x="65" y="48" width="112" height="144" rx="5" fill="${b}"/><path d="M121 48v144" stroke="${c}" stroke-width="8"/>`,
    bottle: `<rect x="96" y="20" width="48" height="32" rx="6" fill="${b}"/><path d="M91 52h58l20 36v108q0 12-12 12H83q-12 0-12-12V88z" fill="${a}"/><rect x="82" y="118" width="116" height="48" rx="8" fill="${c}"/>`,
    box: `<path d="M28 66 120 22l92 44-92 48z" fill="${c}"/><path d="M28 66v112l92 42V110z" fill="${a}"/><path d="M212 66v112l-92 42V110z" fill="${b}"/>`,
    clock: `<circle cx="120" cy="126" r="88" fill="${a}"/><circle cx="120" cy="126" r="70" fill="${b}"/><path d="M120 72v58l38 23" fill="none" stroke="${c}" stroke-width="10" stroke-linecap="round"/>`,
    door: `<rect x="48" y="18" width="144" height="204" rx="10" fill="${a}"/><rect x="63" y="32" width="114" height="190" rx="5" fill="${b}"/><circle cx="158" cy="128" r="8" fill="${c}"/>`,
    device: `<rect x="54" y="18" width="132" height="204" rx="20" fill="${a}"/><rect x="65" y="34" width="110" height="168" rx="10" fill="${b}"/><circle cx="120" cy="212" r="5" fill="${c}"/>`,
    furniture: `<rect x="28" y="52" width="184" height="84" rx="12" fill="${a}"/><rect x="40" y="136" width="18" height="82" fill="${b}"/><rect x="182" y="136" width="18" height="82" fill="${b}"/><rect x="45" y="68" width="150" height="48" rx="6" fill="${c}"/>`,
    landscape: `<path d="M14 180 72 102l43 54 46-76 65 100v42H14z" fill="${a}"/><circle cx="174" cy="62" r="28" fill="${c}"/><rect x="14" y="176" width="212" height="46" fill="${b}"/>`,
    plant: `<path d="M120 114V32m0 62C70 90 60 58 64 42c38 0 58 18 56 52m0 20c48-6 68-34 64-54-36 2-60 20-64 54" fill="none" stroke="${a}" stroke-width="14" stroke-linecap="round"/><path d="M70 128h100l-12 84H82z" fill="${b}"/>`,
    room: `<rect x="22" y="24" width="196" height="178" rx="8" fill="${a}"/><rect x="42" y="44" width="74" height="74" fill="${b}"/><rect x="132" y="44" width="66" height="158" fill="${c}"/><circle cx="182" cy="128" r="5" fill="${a}"/>`,
    symbol: `<circle cx="120" cy="120" r="88" fill="${a}"/><path d="M72 120h96M120 72v96" stroke="${b}" stroke-width="18" stroke-linecap="round"/><circle cx="120" cy="120" r="18" fill="${c}"/>`,
  };
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect width="240" height="240" rx="26" fill="none"/>${silhouettes[shape] ?? silhouettes.symbol}</svg>`;
}

function validElements(elements) {
  return Array.isArray(elements) && elements.length <= 64 && elements.every(e =>
    e && ['rect', 'circle', 'ellipse', 'line'].includes(e.type) &&
    ['x', 'y', 'width', 'height', 'strokeWidth', 'opacity'].every(k => Number.isFinite(e[k]) && e[k] >= 0 && e[k] <= (k === 'strokeWidth' ? 0.2 : 1)) &&
    ['fill', 'stroke'].every(k => e[k] === 'none' || color(e[k])));
}

async function inspectPng(source, { transparent = false } = {}) {
  const bytes = Buffer.isBuffer(source) ? source : fs.readFileSync(source);
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE) || bytes.toString('ascii', 12, 16) !== 'IHDR') {
    throw new StudioError('CATALOG_PNG_INVALID', 'Generated asset is not a valid PNG.');
  }
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  if (width < 16 || height < 16 || width > 4096 || height > 4096 || width * height > 16_000_000) throw new StudioError('CATALOG_PNG_DIMENSIONS', 'Generated PNG dimensions are outside the 16-4096 pixel safety limits.');
  let image;
  try { image = await loadImage(bytes); } catch (error) { throw new StudioError('CATALOG_PNG_INVALID', 'Generated PNG could not be decoded.', { cause: error }); }
  if (image.width !== width || image.height !== height) throw new StudioError('CATALOG_PNG_INVALID', 'PNG header dimensions do not match its decoded image.');
  let hasTransparent = false, hasVisible = false;
  if (transparent) {
    const canvas = createCanvas(width, height), ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, width, height).data;
    for (let i = 3; i < pixels.length; i += 4) {
      if (pixels[i] === 0) hasTransparent = true;
      if (pixels[i] > 16) hasVisible = true;
      if (hasTransparent && hasVisible) break;
    }
    if (!hasTransparent || !hasVisible) throw new StudioError('CATALOG_PNG_ALPHA_REQUIRED', 'A composited character or object PNG must contain both transparent and visible pixels.');
  }
  return { width, height, bytes, hasAlpha: hasTransparent };
}

function registerGeneratedResources(resources, { root = GENERATED_ROOT, images = new Map(), planning = false, baseCatalog } = {}) {
  if (!Array.isArray(resources)) throw new StudioError('CATALOG_RESOURCE_INVALID', 'Resource inventory must be an array.');
  const registryFile = path.join(root, 'catalog.json');
  const registry = fs.existsSync(registryFile) ? readJson(registryFile) : { version: 1 };
  if (registry.version !== 1) throw new StudioError('CATALOG_GENERATED_INVALID', 'Generated catalog registry must use version 1.');
  const catalog = baseCatalog ?? require('./index').loadCatalog({ generatedRoot: root }), created = [];
  const planned = planning ? structuredClone(catalog) : null;
  const ids = new Set();
  for (const resource of resources) {
    const { kind, id, description, shape, palette, height, set } = resource ?? {};
    const format = resource?.assetFormat ?? 'svg', elements = resource?.elements ?? [], anchor = resource?.anchor ?? { x: 0.5, y: 1 };
    if (!KINDS.has(kind) || !/^[a-z][a-z0-9-]{0,47}$/.test(id ?? '') || typeof description !== 'string' || description.length > 240 || !SHAPES.has(shape) || !Array.isArray(palette) || palette.length < 2 || palette.length > 4 || palette.some(c => !color(c)) || !Number.isInteger(height) || height < 40 || height > 800 || typeof set !== 'boolean' || !['svg', 'png'].includes(format) || !validElements(elements)) {
      throw new StudioError('CATALOG_RESOURCE_INVALID', 'A requested resource does not match the safe declarative resource schema.');
    }
    if (format === 'png' && !['objects', 'environments'].includes(kind)) throw new StudioError('CATALOG_RESOURCE_INVALID', 'PNG assets may only define objects or environments; characters use the articulated catalog rig.');
    if (ids.has(id)) throw new StudioError('CATALOG_RESOURCE_INVALID', 'Duplicate inventory id: '+id);
    ids.add(id);
    const bucket = kind, base = catalog.data[bucket] ?? {};
    if (Object.hasOwn(base, id)) continue;
    registry[bucket] ??= {};
    if (Object.hasOwn(registry[bucket], id)) continue;
    if (format==='png' && planning) {
      if (typeof resource.imagePrompt!=='string' || resource.imagePrompt.trim().length<20 || resource.imagePrompt.length>8000 ||
          resource.transparent!==(kind==='objects') || kind==='objects' && !resource.anchor)
        throw new StudioError('CATALOG_RESOURCE_INVALID','Invalid planned PNG: '+id);
    }
    if (format === 'png' && (kind === 'objects' || kind === 'environments') && ((!planning && !images.has(id)) || !anchor || !Number.isFinite(anchor.x) || !Number.isFinite(anchor.y) || anchor.x < 0 || anchor.x > 1 || anchor.y < 0 || anchor.y > 1)) {
      throw new StudioError('CATALOG_PNG_GENERATION_REQUIRED', `Generated PNG ${kind}/${id} needs validated image bytes and a normalized pivot.`);
    }
    const entry = kind === 'characters'
      ? { rig: 'schu-minimal-v1', shirt: palette[0], skin: palette[1], height }
      : kind === 'outfits'
      ? { shirt: palette[0], pants: palette[1], accessories: [], trim: palette[2] ?? palette[0] }
      : {
        file: `assets/${id}.${format}`,
        ...(kind === 'objects' ? { height, base: format === 'png' ? 1 : 0.9, set } : {}),
        ...(format === 'png' ? {
          widthRatio: planning ? (kind==='objects'?1:2/3) : images.get(id).width / images.get(id).height,
          ...(kind === 'objects' ? { anchor: { x: anchor.x, y: anchor.y } } : {}),
        } : {}),
      };
    registry[bucket][id] = entry;
    if (planning) {
      planned.data[bucket][id]=entry;
      if (entry.file) planned.assets[kind+':'+id]={file:path.join(root,entry.file),pending:true};
      continue;
    }
    if (kind === 'objects' || kind === 'environments') {
      const file = path.join(root, 'assets', `${id}.${format}`);
      if (format === 'png') writeFileAtomic(file, images.get(id).bytes);
      else writeFileAtomic(file, svgFor(kind, shape, palette, elements));
    }
    created.push({ kind, id, description });
  }
  if (planning) {
    planned.fingerprint=require('../core/fsx').hashValue({base:catalog.fingerprint,resources});
    return {catalog:planned,created:[]};
  }
  if (created.length) {
    ensureDir(root);
    writeJson(registryFile, registry);
  }
  return { created, catalog: require('./index').loadCatalog({ generatedRoot: root }) };
}

async function registerInventoryResources(resources, { root = GENERATED_ROOT, generateImage } = {}) {
  if (!Array.isArray(resources)) throw new StudioError('CATALOG_RESOURCE_INVALID', 'Resource inventory must be an array.');
  const catalog = require('./index').loadCatalog({ generatedRoot: root });
  const images = new Map();
  for (const resource of resources) {
    if (resource?.assetFormat !== 'png' || !['objects', 'environments'].includes(resource.kind)) continue;
    if (Object.hasOwn(catalog.data[resource.kind] ?? {}, resource.id)) continue;
    if (typeof resource.imagePrompt !== 'string' || resource.imagePrompt.trim().length < 20 || resource.imagePrompt.length > 8000) throw new StudioError('CATALOG_RESOURCE_INVALID', `PNG asset ${resource.id} needs a descriptive image prompt of 20-8000 characters.`);
    if (resource.kind === 'objects' && (resource.transparent !== true || !resource.anchor || !Number.isFinite(resource.anchor.x) || !Number.isFinite(resource.anchor.y))) throw new StudioError('CATALOG_RESOURCE_INVALID', `Composited object ${resource.id} needs transparency and a normalized pivot.`);
    if (resource.kind === 'environments' && resource.transparent !== false) throw new StudioError('CATALOG_RESOURCE_INVALID', `Environment ${resource.id} must be an opaque PNG layer.`);
    if (typeof generateImage !== 'function') throw new StudioError('CATALOG_PNG_GENERATION_REQUIRED', `No image provider was supplied for ${resource.kind}/${resource.id}.`);
    const result = await generateImage(resource);
    if (!result || (!Buffer.isBuffer(result.bytes) && typeof result.file !== 'string')) throw new StudioError('CATALOG_PNG_INVALID', `Image provider returned no file or bytes for ${resource.id}.`);
    const inspected = await inspectPng(result.bytes ?? result.file, { transparent: resource.kind === 'objects' });
    if (resource.kind === 'objects' && result.transparent !== true) throw new StudioError('CATALOG_PNG_ALPHA_REQUIRED', `Image provider did not preserve transparency for ${resource.id}.`);
    images.set(resource.id, { ...inspected, transparent: result.transparent === true });
  }
  return registerGeneratedResources(resources, { root, images });
}

module.exports = { registerGeneratedResources, registerInventoryResources, inspectPng, svgFor, GENERATED_ROOT };
