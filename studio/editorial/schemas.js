'use strict';
const Ajv = require('ajv');
const { StudioError } = require('../core/errors');
const { PLAN_SCHEMA } = require('../ai/produce');
const ajv = new Ajv({ allErrors: true, strict: false });
const str = max => ({ type: 'string', minLength: 1, maxLength: max });
const arr = (items, extra = {}) => ({ type: 'array', items, ...extra });
const obj = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const CRITERIA = ['hook', 'causality', 'fluency', 'payoff', 'factualCare', 'visualPotential', 'originality', 'entertainment', 'curiosity', 'pacing', 'clarity', 'endingQuality'];
const REVIEW_ISSUE_PROPERTIES = {
  criterion: { type: 'string', enum: CRITERIA }, severity: { type: 'string', enum: ['blocking', 'warning'] },
  quote: { type: 'string', minLength: 1, maxLength: 350, description: 'Exact contiguous evidence excerpt from narration only. Never cite a title or creative instruction.' },
  reason: str(350), suggestion: str(350),
};
const NARRATIVE_SCHEMA = obj({
  title: str(150), language: str(12), genre: { type: 'string', enum: ['explainer', 'fiction'] }, audience: str(300),
  question: str(300), hook: str(200), promise: str(300), narration: str(5000), payoff: str(500),
  arc: obj({ setup: str(300), complication: str(300), causalTurn: str(300), resolution: str(300) }),
  claims: arr(obj({ id: str(64), text: str(350), sourceIds: arr(str(64), { maxItems: 6, uniqueItems: true }), needsVerification: { type: 'boolean' } }), { maxItems: 15 }),
});
const REVIEW_SCHEMA = obj({
  verdict: { type: 'string', enum: ['pass', 'revise'] }, summary: str(600),
  scores: obj(Object.fromEntries(CRITERIA.map(c => [c, { type: 'integer', minimum: 1, maximum: 5 }]))),
  strengths: arr(str(250), { maxItems: 5 }),
  issues: arr(obj(REVIEW_ISSUE_PROPERTIES), { maxItems: 12 }),
});
const EVIDENCE_REPAIR_SCHEMA = obj({
  repairs: arr(obj({
    issueIndex: { type: 'integer', minimum: 0, maximum: 11 },
    startWord: { type: 'integer', minimum: 0 },
    endWord: { type: 'integer', minimum: 1 },
    excerpt: str(350),
  }), { maxItems: 12 }),
  unresolved: arr({ type: 'integer', minimum: 0, maximum: 11 }, { maxItems: 12, uniqueItems: true }),
});
const DIRECTION_SCHEMA = obj({ medium: str(300), visualDevice: str(350), continuityMotif: str(300), openingFrame: str(350), closingFrame: str(350), motionRules: str(350) });
const STORYBOARD_SCHEMA = obj({ direction: DIRECTION_SCHEMA, storyboard: PLAN_SCHEMA });
const SCHEMAS = { narration: NARRATIVE_SCHEMA, evaluation: REVIEW_SCHEMA, evaluationEvidenceRepair: EVIDENCE_REPAIR_SCHEMA, storyboard: STORYBOARD_SCHEMA };
function validate(schema, data) {
  if (!ajv.validate(schema, data)) throw new StudioError('EDITORIAL_INVALID_RESPONSE', 'Editorial JSON does not match its schema.', { details: ajv.errors?.map(e => ({ at: e.instancePath, rule: e.keyword })) });
  return data;
}
module.exports = { NARRATIVE_SCHEMA, REVIEW_SCHEMA, EVIDENCE_REPAIR_SCHEMA, STORYBOARD_SCHEMA, SCHEMAS, CRITERIA, validate };
