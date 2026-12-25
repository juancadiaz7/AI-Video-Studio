'use strict';
const fs = require('fs');
const path = require('path');
const Ajv = require('ajv');
const { ROOT, readJson } = require('../core/fsx');
const { StudioError } = require('../core/errors');
const { checkDelivery } = require('../core/performance');
const schema = require('./project.schema.json');

const SCHEMA_VERSION = 1;
const PROJECTS_DIR = path.join(ROOT, 'projects');
const ajv = new Ajv({ allErrors: true, strict: false });
const validateSchema = ajv.compile(schema);

const DEFAULTS = {
  timing: { mode: 'narration', minSceneDuration: 2, endPadding: 0 },
  transitions: { type: 'cut' },
  music: { generator: 'none' },
  mix: { mode: 'envelope', musicBase: 0.55, duckDepth: 0.35, attack: 0.15, release: 0.35, fadeOut: 2 },
  budget: { maxEur: 0 },
  verify: { minCorrelation: 0.5, minMeanDb: -45, voice: true },
};
const NARRATION_DEFAULTS = {
  analysis: { silenceDb: -32, minSilence: 0.30, asrModel: 'onnx-community/whisper-base', padBefore: 0.07, padAfter: 0.1, tail: 1.25 },
  tts: { engine: 'edge', voice: 'es-ES-AlvaroNeural', rate: 1, pitch: '+0Hz', fit: 'natural', tempo: { min: 0.9, max: 1.15 }, leadIn: 0.35, tail: 0.6 },
};
const CAPTION_DEFAULTS = { maxLines: 2, leadIn: 0.06, tail: 0.16, groupSize: 6, sceneEndMargin: 0.3 };

function resolveProjectFile(ref) {
  const candidates = [ref, path.join(PROJECTS_DIR, ref, 'project.json'), path.join(ref, 'project.json')];
  for (const c of candidates) { const abs = path.resolve(ROOT, c); if (fs.existsSync(abs) && fs.statSync(abs).isFile()) return abs; }
  throw new StudioError('PROJECT_NOT_FOUND', `Project "${ref}" not found`, { hint: `Available: ${listProjects().join(', ') || 'none'}` });
}
const listProjects = () => (fs.existsSync(PROJECTS_DIR) ? fs.readdirSync(PROJECTS_DIR).filter(d => fs.existsSync(path.join(PROJECTS_DIR, d, 'project.json'))) : []);

/** Schema + semantic validation. Returns a list of human readable problems. */
function validateProject(raw) {
  const problems = [];
  if (!validateSchema(raw)) for (const e of validateSchema.errors) problems.push(`${e.instancePath || '/'} ${e.message}${e.params?.allowedValues ? ` (${e.params.allowedValues.join(', ')})` : ''}${e.params?.additionalProperty ? ` "${e.params.additionalProperty}"` : ''}`);
  if (problems.length) return problems;
  const ids = new Set(), chars = new Set((raw.characters ?? []).map(c => c.id));
  const timing = raw.timing?.mode ?? 'narration', provider = raw.narration.provider;
  raw.scenes.forEach((s, i) => {
    if (ids.has(s.id)) problems.push(`/scenes/${i} duplicate scene id "${s.id}"`); ids.add(s.id);
    const engine = s.engine ?? 'graphics';
    if (engine === 'still' && !s.image?.src) problems.push(`/scenes/${i} engine "still" requires image.src`);
    if (engine === 'clip' && !s.clip?.src) problems.push(`/scenes/${i} engine "clip" requires clip.src`);
    if (engine.startsWith('ai-') && !s.ai) problems.push(`/scenes/${i} engine "${engine}" requires an "ai" block with a prompt`);
    if (timing === 'fixed' && !s.duration) problems.push(`/scenes/${i} timing "fixed" requires a duration`);
    if (provider === 'tts' && !s.narration?.text) problems.push(`/scenes/${i} TTS narration requires narration.text`);
    if (provider === 'file' && !raw.narration.alignment && !s.narration?.phrases?.length) problems.push(`/scenes/${i} file narration requires narration.phrases (reviewed transcript per scene)`);
    if (provider === 'file' && raw.narration.alignment && !s.narration?.text) problems.push(`/scenes/${i} aligned narration requires the exact narration.text`);
    if (s.narration?.character && !chars.has(s.narration.character)) problems.push(`/scenes/${i} narration references unknown character "${s.narration.character}"`);
    for (const p of checkDelivery(s.narration?.delivery, s.narration?.text)) problems.push(`/scenes/${i}/narration/delivery ${p}`);
    for (const ref of findCharacterRefs(s.components)) if (!chars.has(ref)) problems.push(`/scenes/${i} references unknown character "${ref}"`);
  });
  if (provider === 'file' && !raw.narration.file) problems.push('/narration file provider requires narration.file');
  if (provider === 'none' && timing !== 'fixed') problems.push('/timing narration provider "none" requires timing.mode "fixed"');
  if (provider === 'tts' && raw.narration.tts?.fit === 'slot' && !(timing === 'fixed')) problems.push('/narration/tts fit "slot" requires timing.mode "fixed"');
  if (provider === 'tts' && raw.narration.tts?.fit === 'slot' && !raw.narration.tts.slot?.length) problems.push('/narration/tts fit "slot" requires slot.length (seconds of speech per scene)');
  if (['karaoke', 'dynamic'].includes(raw.captions.mode) && provider !== 'tts' && !raw.narration.alignment) problems.push('/captions word captions need TTS or a reviewed alignment sidecar');
  if (provider === 'tts' && raw.narration.tts?.mode === 'continuous' && (timing === 'fixed' || raw.narration.tts.fit === 'slot')) problems.push('/narration/tts continuous narration follows the recording; fixed/slot timing requires scenes mode');
  if (raw.music?.generator === 'file' && !raw.music.file) problems.push('/music generator "file" requires music.file');
  if (raw.production) problems.push(...validateProduction(raw.production, raw.scenes));
  return problems;
}
/** Every scene needs exactly one shot, and every shot may only reference declared backgrounds, characters and expressions. */
function validateProduction(prod, scenes) {
  const problems = [], sceneIds = scenes.map(s => s.id), seen = new Set();
  if (prod.engine === 'three') {
    if (!prod.storyboard || !/^[a-zA-Z0-9_-]+\.json$/.test(prod.storyboard)) problems.push('/production requires a local 3D storyboard filename');
    return problems;
  }
  if (prod.engine === 'catalog') {
    if (!prod.storyboard || !prod.catalogHash || !prod.backend) problems.push('/production catalog needs storyboard, catalogHash and backend');
    return problems;
  }
  prod.shots.forEach((s, i) => {
    const at = `/production/shots/${i}`;
    if (!sceneIds.includes(s.scene)) problems.push(`${at} references unknown scene "${s.scene}"`);
    if (seen.has(s.scene)) problems.push(`${at} duplicate shot for scene "${s.scene}"`); seen.add(s.scene);
    if (!(s.background in prod.backgrounds)) problems.push(`${at} references unknown background "${s.background}"`);
    if (s.character != null) {
      const ch = prod.characters[s.character];
      if (!ch) problems.push(`${at} references unknown character "${s.character}"`);
      else if (!((s.expression ?? Object.keys(ch.expressions)[0]) in ch.expressions)) problems.push(`${at} character "${s.character}" has no expression "${s.expression}"`);
    }
  });
  for (const id of sceneIds) if (!seen.has(id)) problems.push(`/production/shots missing a shot for scene "${id}"`);
  const order = prod.shots.map(s => s.scene);
  if (!problems.length && order.some((id, i) => id !== sceneIds[i])) problems.push('/production/shots must follow the order of /scenes');
  return problems;
}
function findCharacterRefs(list = []) {
  const out = [];
  for (const c of list) { if (c.type === 'character') out.push(c.ref); if (c.components) out.push(...findCharacterRefs(c.components)); }
  return out;
}

function migrate(raw) {
  if (raw.schemaVersion === SCHEMA_VERSION) return raw;
  throw new StudioError('PROJECT_VERSION', `Unsupported schemaVersion ${raw.schemaVersion}; this engine supports ${SCHEMA_VERSION}.`);
}

function resolvePaths(project, dir) {
  const abs = p => (p ? path.resolve(dir, p) : p);
  const fixComponents = list => (list ?? []).map(c => ({ ...c, ...(c.type === 'image' ? { src: abs(c.src) } : {}), ...(c.components ? { components: fixComponents(c.components) } : {}) }));
  project.narration.file = abs(project.narration.file);
  if (project.narration.alignment) project.narration.alignment = abs(project.narration.alignment);
  if (project.music.file) project.music.file = abs(project.music.file);
  project.scenes = project.scenes.map(s => ({
    ...s,
    ...(s.image?.src ? { image: { ...s.image, src: abs(s.image.src) } } : {}),
    ...(s.clip?.src ? { clip: { ...s.clip, src: abs(s.clip.src) } } : {}),
    components: fixComponents(s.components),
  }));
  if (project.style.chrome) project.style.chrome = { under: fixComponents(project.style.chrome.under), over: fixComponents(project.style.chrome.over) };
  return project;
}

/** Loads, validates, applies defaults and resolves file paths. Throws PROJECT_INVALID with every problem found. */
function loadProject(ref) {
  const file = resolveProjectFile(ref), dir = path.dirname(file);
  let raw;
  try { raw = readJson(file); } catch (e) { throw new StudioError('PROJECT_INVALID', `${file} is not valid JSON: ${e.message}`); }
  raw = migrate(raw);
  const problems = validateProject(raw);
  if (problems.length) throw new StudioError('PROJECT_INVALID', `Project ${raw.id ?? file} is invalid:\n  - ${problems.join('\n  - ')}`, { details: problems });
  const project = structuredClone(raw);
  for (const [k, v] of Object.entries(DEFAULTS)) project[k] = { ...v, ...(project[k] ?? {}) };
  project.narration = { ...project.narration, analysis: { ...NARRATION_DEFAULTS.analysis, ...project.narration.analysis }, tts: { ...NARRATION_DEFAULTS.tts, ...project.narration.tts, tempo: { ...NARRATION_DEFAULTS.tts.tempo, ...project.narration.tts?.tempo } } };
  project.captions = { ...CAPTION_DEFAULTS, ...project.captions };
  project.characters ??= [];
  project.effects ??= [];
  project.export = { crf: 18, preset: 'fast', audioBitrate: '192k', reviewFrames: [], ...project.export, dir: path.resolve(ROOT, project.export.dir ?? `output/${project.id}`), filename: project.export.filename ?? `${project.id}.mp4` };
  resolvePaths(project, dir);
  Object.defineProperty(project, 'meta', { enumerable: false, value: { file, dir, workDir: path.join(ROOT, '.studio', 'work', project.id), raw } });
  return project;
}

module.exports = { loadProject, validateProject, listProjects, resolveProjectFile, SCHEMA_VERSION, PROJECTS_DIR };
