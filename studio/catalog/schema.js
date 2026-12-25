'use strict';
const Ajv = require('ajv');
const { StudioError } = require('../core/errors');
const { loadCatalog } = require('./index');
const text = max => ({ type: 'string', minLength: 1, maxLength: max });
const id = { type: 'string', pattern: '^[a-z][a-z0-9-]{0,47}$' };
const num = (min, max) => ({ type: 'number', minimum: min, maximum: max });
const pick = values => ({ type: 'string', enum: values });
const object = (properties, required = Object.keys(properties)) => ({ type: 'object', additionalProperties: false, properties, required });
const array = (items, maxItems, minItems = 0) => ({ type: 'array', items, minItems, maxItems });
const optional = schema => ({ ...schema, type: Array.isArray(schema.type) ? [...schema.type, 'null'] : [schema.type, 'null'], ...(schema.enum ? { enum: [...schema.enum, null] } : {}) });
const anchor = object({ word: { type: 'integer', minimum: 0, maximum: 2000 }, edge: pick(['start', 'end']), offset: num(-1, 1) });
const parameters = expressions => object({ x: optional(num(0.06, 0.94)), y: optional(num(0.2, 0.72)), expression: optional(pick(expressions)), angle: optional(num(-720, 720)), scale: optional(num(0.5, 1.8)), height: optional(num(0.01, 0.12)) }, []);
const ajv = new Ajv({ allErrors: true, strict: false });
const compiledByHash = new Map();

function createSchemas(catalogData) {
  const action = object({ id, target: id, action: pick(Object.keys(catalogData.actions)), when: anchor, duration: num(0.05, 8), params: parameters(catalogData.expressions) });
  const actor = object({ id, resource: pick(Object.keys(catalogData.characters)), x: num(0.12, 0.88), y: num(0.45, 0.68), scale: num(0.55, 1.2), facing: pick(['left', 'right']), pose: pick(catalogData.poses), expression: pick(catalogData.expressions) });
  const prop = object({ id, resource: pick(Object.keys(catalogData.objects)), x: num(0.06, 0.94), y: num(0.2, 0.72), scale: num(0.3, 1.6), rotation: num(-360, 360) });
  const label = object({ id, text: text(64), x: num(0.08, 0.92), y: num(0.12, 0.7), size: num(0.035, 0.085) });
  const scene = object({ id, environment: pick(Object.keys(catalogData.environments)), fromWord: { type: 'integer', minimum: 0 }, toWord: { type: 'integer', minimum: 1 }, actors: array(actor, 4), objects: array(prop, 8), labels: array(label, 3), actions: array(action, 24) });
  const story = object({ kind: pick(['plotrush-catalog']), version: { type: 'integer', enum: [1] }, id, title: text(150), language: text(12), narration: text(10000), format: object({ width: { type: 'integer', minimum: 270, maximum: 1920 }, height: { type: 'integer', minimum: 480, maximum: 1920 }, fps: { type: 'integer', enum: [24, 25, 30, 60] } }), scenes: array(scene, 20, 1) });

  const word = { type: 'integer', minimum: 0, maximum: 2000 };
  const parametersV2 = object({ ...parameters(catalogData.expressions).properties, object: optional(id), to: optional(id), hand: optional(pick(['front', 'back'])) }, []);
  const actionV2 = object({ id, target: id, action: pick(Object.keys(catalogData.actions)), when: anchor, duration: num(0.05, 8), params: parametersV2, purpose: pick(catalogData.purposes), intent: text(160), illustrates: object({ fromWord: word, toWord: { type: 'integer', minimum: 1, maximum: 2001 } }) });
  const actorV2 = object({ ...actor.properties, outfit: pick(Object.keys(catalogData.outfits ?? {})) });
  actorV2.properties.pallor = optional(num(0, .65));
  const propV2 = object({ ...prop.properties, layer: pick(['back', 'mid', 'front']), support: { type: 'string', pattern: '^(floor|air|wall|[a-z][a-z0-9-]{0,47})$' }, metaphor: optional(text(120)) });
  const labelV2 = object({ id, text: text(40), x: num(0.08, 0.92), y: num(0.12, 0.7), size: num(0.035, 0.085), purpose: pick(catalogData.labelPurposes), fromWord: word, toWord: optional({ type: 'integer', minimum: 1, maximum: 2001 }) });
  const node = object({ text: text(28), word, level: optional(num(0, 1)), side: optional(pick(['left', 'right'])) });
  const diagram = object({ id, kind: pick(Object.keys(catalogData.diagrams)), x: num(0.2, 0.8), y: num(0.12, 0.6), width: num(0.3, 0.9), height: num(0.1, 0.45), size: num(0.03, 0.06), polarity: optional(pick(['good', 'bad'])), nodes: array(node, 6, 1), toWord: optional({ type: 'integer', minimum: 1, maximum: 2001 }) });
  const shot = object({ id, fromWord: word, toWord: { type: 'integer', minimum: 1, maximum: 2001 }, type: pick(Object.keys(catalogData.shots)), angle: pick(Object.keys(catalogData.angles)), move: pick(Object.keys(catalogData.moves)), transition: pick(['cut', 'glide']), focus: array(id, 2), purpose: text(140) });
  const sceneV2 = object({ id, environment: pick(Object.keys(catalogData.environments)), fromWord: { type: 'integer', minimum: 0 }, toWord: { type: 'integer', minimum: 1 }, actors: array(actorV2, 4), objects: array(propV2, 12), labels: array(labelV2, 2), diagrams: array(diagram, 2), shots: array(shot, 8, 1), actions: array(actionV2, 30) });
  const storyV2 = object({ kind: pick(['plotrush-catalog']), version: { type: 'integer', enum: [2] }, id, title: text(150), language: text(12), narration: text(10000), format: story.properties.format, scenes: array(sceneV2, 20, 1) });
  const insert = object({
    id, source: id, frame: id, x: num(0, 1), y: num(0, 1.6), scale: num(.2, 2), flip: { type: 'boolean' }, rear: { type: 'boolean' },
    replay: array(object({ action: id, delay: num(-5, 5) }), 30),
  });
  sceneV2.properties.staging = optional(object({
    rear: array(id, 4), hidden: array(id, 4), inserts: array(insert, 4), flicker: array(word, 6),
    titles: array(object({ text: text(40), fromWord: word, toWord: word, x: num(.1, .9), y: num(.1, .8), size: num(.025, .35), color: pick(['#FFFFFF', '#17263D', '#9BF5E4', '#D9C36A']), timer: optional({ type: 'boolean' }), fromEdge: pick(['start', 'end']), fromOffset: num(-1, 4), toEdge: pick(['start', 'end']), toOffset: num(-1, 4) }, ['text', 'fromWord', 'toWord', 'x', 'y', 'size', 'color']), 12),
  }));
  sceneV2.properties.staging.properties.gaze = optional(array(object({ target: id, word, x: num(-1, 1), y: num(-1, 1), blink: { type: 'boolean' } }), 20));
  storyV2.properties.score = optional(object({
    humHz: num(40, 65), ticks: array(anchor, 24), silence: array(object({ beforeWord: word, seconds: num(.1, 3) }), 8),
    hits: array(object({ word, edge: pick(['start', 'end']), offset: num(-1, 1), kind: pick(['thud', 'page', 'door', 'sharp']), gain: num(.2, 1.5) }, ['word', 'edge', 'kind']), 24),
    swell: array(object({ fromWord: word, toWord: word, gain: num(1, 6) }), 4),
  }, ['humHz', 'ticks', 'silence']));
  storyV2.properties.performance = optional(object({
    captionSize: num(.055, .085), shade: num(0, .55), tail: num(.12, 3),
    pauses: array(object({ beforeWord: word, seconds: num(.1, 3) }), 12), reprise: array(object({ clip: id, word }), 2),
  }, ['captionSize', 'shade', 'tail', 'pauses']));
  // Local direction may lock an anticipation to an earlier spoken word.
  // Keep the provider's strict schema and existing request hashes unchanged.
  const localV2=structuredClone(storyV2);
  const replay=localV2.properties.scenes.items.properties.staging.properties.inserts.items.properties.replay;
  replay.items={oneOf:[replay.items,object({action:id,leadWord:word})]};
  return { STORY_SCHEMA: story, STORY_SCHEMA_V2: storyV2, compiled: ajv.compile(story), compiledV2: ajv.compile(localV2) };
}

function schemasFor(catalog = loadCatalog()) {
  let value = compiledByHash.get(catalog.fingerprint);
  if (!value) {
    value = createSchemas(catalog.data);
    if (compiledByHash.size >= 16) compiledByHash.delete(compiledByHash.keys().next().value);
    compiledByHash.set(catalog.fingerprint, value);
  }
  return value;
}
const defaultSchemas = schemasFor();
function validateStructure(story, { catalog = loadCatalog() } = {}) {
  const schemas = schemasFor(catalog), check = story?.version === 2 ? schemas.compiledV2 : schemas.compiled;
  if (!check(story)) throw new StudioError('CATALOG_CONTRACT', 'Invalid declarative storyboard: ' + ajv.errorsText(check.errors, { separator: '; ' }));
  return story;
}
/** Strict JSON output requires every property. Optional parameters become explicit nulls. */
function structured(schema) {
  if (Array.isArray(schema)) return schema.map(structured);
  if (!schema || typeof schema !== 'object') return schema;
  const result = Object.fromEntries(Object.entries(schema).map(([k, v]) => [k, structured(v)]));
  if (schema.properties) result.required = Object.keys(schema.properties);
  return result;
}
module.exports = {
  ...defaultSchemas, validateStructure, structured, schemasFor,
};
