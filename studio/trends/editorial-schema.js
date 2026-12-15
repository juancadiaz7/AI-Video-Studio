'use strict';
const Ajv = require('ajv');
const { StudioError } = require('../core/errors');
const { TOPICS } = require('./model');
const ajv = new Ajv({ allErrors: true, strict: false });
const text = maxLength => ({ type: 'string', minLength: 1, maxLength });
const array = (items, extra = {}) => ({ type: 'array', items, ...extra });
const object = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const ref = text(128);
const niches = array({ type: 'string', enum: Object.keys(TOPICS) }, { maxItems: 6, uniqueItems: true });
const classificationSchema = size => object({ decisions: array(object({
  ref, decision: { type: 'string', enum: ['relevant', 'irrelevant', 'uncertain'] }, niches,
  reason: text(180), concept: text(100), cartoon2dSuitable: { type: 'boolean' },
  narrativeOpportunity: text(200), duplicateOf: { type: ['string', 'null'] },
}), { minItems: size, maxItems: size }) });
const mergeSchema = max => object({
  groups: array(object({ label: text(100), summary: text(200), groupIds: array(ref, { minItems: 1, uniqueItems: true }) }), { minItems: 1, maxItems: max }),
  duplicatePairs: array(object({ left: ref, right: ref }), { maxItems: 60 }),
});
const ideasSchema = object({ language: { type: 'string', enum: ['es'] }, ideas: array(object({
  title: text(160), niche: { type: 'string', enum: Object.keys(TOPICS) }, premise: text(350),
  editorialInterest: text(350), originalAngle: text(350), cartoon2dTreatment: text(350),
  sourceRefs: array(ref, { minItems: 1, maxItems: 4, uniqueItems: true }),
  verificationNeeded: array(text(180), { minItems: 1, maxItems: 5 }),
}), { minItems: 10, maxItems: 10 }) });
// Structured Outputs (strict) rejects these keywords. Local schemas keep them; uniqueness is enforced by validate() after the response.
const WIRE_UNSUPPORTED = new Set(['uniqueItems']);
/** Schema as sent to OpenAI: the local schema without the keywords strict mode does not permit. */
function wire(schema) {
  if (Array.isArray(schema)) return schema.map(wire);
  if (schema === null || typeof schema !== 'object') return schema;
  return Object.fromEntries(Object.entries(schema).filter(([k]) => !WIRE_UNSUPPORTED.has(k)).map(([k, v]) => [k, k === 'properties' ? Object.fromEntries(Object.entries(v).map(([p, s]) => [p, wire(s)])) : wire(v)]));
}
function validate(schema, data) {
  if (!ajv.validate(schema, data)) throw new StudioError('TRENDS_EDITORIAL_RESPONSE', 'The editorial response does not match the required schema. No automatic paid repair was attempted.');
  return data;
}
module.exports = { classificationSchema, mergeSchema, ideasSchema, validate, wire };
