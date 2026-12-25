'use strict';
const { hashValue } = require('../core/fsx');
const { NARRATIVE_SCHEMA, REVIEW_SCHEMA, EVIDENCE_REPAIR_SCHEMA, CRITERIA, validate } = require('./schemas');
const VERSION = 'studio-editorial-rubric-v2';
const canonical = s => String(s ?? '').normalize('NFC').replace(/\s+/gu, ' ').trim();
const normalizeEvidenceText = s => String(s ?? '').normalize('NFKC').toLocaleLowerCase('es')
  .replace(/[\p{P}\p{S}]+/gu, ' ').replace(/\s+/gu, ' ').trim();
const containsEvidence = (text, quote) => {
  const source = normalizeEvidenceText(text), evidence = normalizeEvidenceText(quote);
  return Boolean(evidence) && (` ${source} `).includes(` ${evidence} `);
};
const words = s => canonical(s).split(' ').filter(Boolean).length;

function reviewLocal(document, { library, seconds = 75, blind = false } = {}) {
  validate(NARRATIVE_SCHEMA, document);
  const errors = [], warnings = [], text = canonical(document.narration), normalizedText = normalizeEvidenceText(text);
  const hook = normalizeEvidenceText(document.hook), payoff = normalizeEvidenceText(document.payoff);
  const add = (code, message, quote) => errors.push({ code, message, quote });
  if (!(normalizedText === hook || normalizedText.startsWith(`${hook} `)) || words(document.hook) > 8) add('hook', 'El gancho debe abrir la narración y tener como máximo ocho palabras.', document.hook);
  // Structural: a payoff must exist. Whether it conveys the ending's meaning is a narrative judgement for the semantic critic.
  if (!payoff) add('payoff', 'El cierre no puede estar vacío.', document.payoff);
  else if (!(normalizedText === payoff || normalizedText.endsWith(` ${payoff}`))) warnings.push({ code: 'payoff_mismatch', message: 'El cierre declarado no es literalmente el final de la narración: el crítico semántico debe valorar si transmite el mismo desenlace.', quote: document.payoff });
  if (words(text) < Math.max(50, Math.floor(seconds * 1.5)) || words(text) > seconds * 3.2) add('duration', 'La narración no encaja en el tiempo solicitado sin deformar la locución.', text.slice(0, 100));
  if (/\[[^\]]+\]/u.test(text)) add('stage_directions', 'Las acotaciones no pertenecen a la voz narrada.', text.match(/\[[^\]]+\]/u)[0]);
  if (document.genre === 'explainer' && !document.claims.length) add('claims', 'La divulgación necesita un inventario de afirmaciones y evidencias.', document.question);
  const sources = new Map((library?.selected ?? []).filter(e => e.kind === 'source').map(e => [e.id, e]));
  if (!blind) for (const reference of library?.entries ?? []) {
    if (reference.quality === 'rejected' && reference.review.authority === 'user' && canonical(reference.document?.narration) === text) add('known_rejection', 'El usuario ya rechazó esta narración. Cambiar solo el id o el montaje no resuelve el rechazo creativo.', text.slice(0, 100));
  }
  const ids = new Set();
  for (const claim of document.claims) {
    if (ids.has(claim.id)) add('claims', 'Hay identificadores de afirmación repetidos.', claim.text); ids.add(claim.id);
    if (!containsEvidence(text, claim.text)) add('claims', 'La afirmación debe citar literalmente un fragmento de la narración.', claim.text);
    if (claim.needsVerification || !claim.sourceIds.length || claim.sourceIds.some(id => !sources.has(id))) add('factualCare', 'Afirmación pendiente de verificar o sin evidencia factual del catálogo.', claim.text);
  }
  for (const ref of library?.selected ?? []) {
    if (ref.kind !== 'example' || blind && ref.document.narration === document.narration) continue;
    const sample = ` ${normalizeEvidenceText(ref.document.narration)} `, tokens = normalizedText.split(' ');
    for (let i = 0; i + 12 <= tokens.length; i++) {
      const passage = tokens.slice(i, i + 12).join(' ');
      if (sample.includes(` ${passage} `)) { add('originality', 'El texto copia un pasaje de un ejemplo de referencia.', passage); break; }
    }
  }
  if (/\?\s*$/u.test(document.payoff)) warnings.push({ code: 'payoff', message: 'Comprobar que la pregunta final no sustituya la resolución de la promesa.' });
  return { version: VERSION, narrationHash: hashValue(document), passed: errors.length === 0, errors, warnings, wordCount: words(text), estimatedSpeechSeconds: words(text) / 2.5, limitation: 'Comprobación local de contrato, citas y restricciones; no sustituye la evaluación semántica ni verifica hechos en Internet.' };
}
function invalidReviewEvidence(document, semantic) {
  return semantic.issues.flatMap((issue, issueIndex) => containsEvidence(document.narration, issue.quote) ? [] : [{
    issueIndex, criterion: issue.criterion, severity: issue.severity, quote: issue.quote, reason: issue.reason,
  }]);
}
function excerptAtWordRange(text, startWord, endWord) {
  if (!Number.isSafeInteger(startWord) || !Number.isSafeInteger(endWord) || startWord < 0 || endWord <= startWord) return null;
  const ranges = [...String(text).matchAll(/\S+/gu)];
  if (endWord > ranges.length) return null;
  const first = ranges[startWord], last = ranges[endWord - 1];
  return text.slice(first.index, last.index + last[0].length);
}
function repairReviewEvidence(document, semantic, repair) {
  validate(EVIDENCE_REPAIR_SCHEMA, repair);
  const invalid = invalidReviewEvidence(document, semantic), required = new Set(invalid.map(item => item.issueIndex));
  const indices = repair.repairs.map(item => item.issueIndex);
  if (repair.unresolved.length || indices.length !== required.size || new Set(indices).size !== indices.length || indices.some(index => !required.has(index))) {
    const { StudioError } = require('../core/errors');
    throw new StudioError('EDITORIAL_REVIEW_EVIDENCE', 'The evidence repair did not resolve exactly the invalid narration citations.', { details: { invalidEvidence: invalid, unresolved: repair.unresolved } });
  }
  const result = structuredClone(semantic), resolutions = [];
  for (const reference of repair.repairs) {
    const excerpt = excerptAtWordRange(document.narration, reference.startWord, reference.endWord);
    if (!excerpt || !containsEvidence(excerpt, reference.excerpt) || normalizeEvidenceText(excerpt) !== normalizeEvidenceText(reference.excerpt)) {
      const { StudioError } = require('../core/errors');
      throw new StudioError('EDITORIAL_REVIEW_EVIDENCE', 'The repaired citation does not resolve to the referenced narration words.', {
        details: { issueIndex: reference.issueIndex, startWord: reference.startWord, endWord: reference.endWord, excerpt: reference.excerpt },
      });
    }
    const issue = result.issues[reference.issueIndex];
    resolutions.push({ issueIndex: reference.issueIndex, originalQuote: issue.quote, quote: excerpt, startWord: reference.startWord, endWord: reference.endWord });
    issue.quote = excerpt;
  }
  return { semantic: result, resolutions };
}
function combineReview(document, local, semantic, { referenceHash, reviewedAt, evidenceResolutions = [] }) {
  if (semantic) {
    validate(REVIEW_SCHEMA, semantic);
    const invalidEvidence = invalidReviewEvidence(document, semantic);
    if (invalidEvidence.length) {
      const { StudioError } = require('../core/errors');
      throw new StudioError('EDITORIAL_REVIEW_EVIDENCE', 'The reviewer cited text that does not occur in the narration.', { details: { invalidEvidence } });
    }
  }
  const critical = new Set(['entertainment', 'originality', 'curiosity', 'endingQuality']);
  const passed = local.passed && Boolean(semantic) && semantic.verdict === 'pass' && CRITERIA.every(c => semantic.scores[c] >= (critical.has(c) ? 4 : 3)) && !semantic.issues.some(i => i.severity === 'blocking');
  return { version: VERSION, narrationHash: hashValue(document), referenceHash, reviewedAt, local, semantic: semantic ?? null, ...(evidenceResolutions.length ? { evidenceResolutions } : {}), passed, requiresSemanticReview: !semantic };
}
function assessEditorialWarningAcceptance(evaluation) {
  const blockers = [], warnings = [];
  if (!evaluation?.local?.passed) blockers.push({ code: 'local_validation_failed', errors: evaluation?.local?.errors ?? [] });
  const semantic = evaluation?.semantic;
  if (!semantic) blockers.push({ code: 'semantic_review_missing' });
  else {
    for (const issue of semantic.issues ?? []) {
      if (issue.criterion === 'factualCare') blockers.push({ code: 'factual_objection', issue });
      else warnings.push({ source: 'semantic_issue', ...issue });
    }
    const critical = new Set(['entertainment', 'originality', 'curiosity', 'endingQuality']);
    for (const criterion of CRITERIA) {
      const score = semantic.scores?.[criterion], threshold = critical.has(criterion) ? 4 : 3;
      if (Number.isInteger(score) && score < threshold) {
        const warning = { source: 'semantic_score', criterion, score, threshold };
        if (criterion === 'factualCare') blockers.push({ code: 'factual_score_below_threshold', ...warning });
        else warnings.push(warning);
      }
    }
    if (semantic.verdict === 'revise' && !warnings.some(w => w.source === 'semantic_issue' || w.source === 'semantic_score')) blockers.push({ code: 'unclassified_revision' });
  }
  for (const warning of evaluation?.local?.warnings ?? []) warnings.push({ source: 'local_warning', ...warning });
  if (blockers.length) return { eligible: false, blockers, warnings };
  return { eligible: warnings.length > 0, blockers: [], warnings };
}
const OVERRIDABLE_LOCAL_CODES = new Set(['claims', 'factualCare']);
/**
 * Explicit private-review exception for approved narration. Creative, narrative and
 * pending-factual objections become recorded warnings; any other local failure
 * (contract, duration, stage directions, known rejection, copied examples) still blocks.
 */
function assessEditorialOverride(evaluation) {
  const blockers = [], warnings = [], pendingFactual = [];
  const semantic = evaluation?.semantic;
  if (!semantic) blockers.push({ code: 'semantic_review_missing' });
  for (const error of evaluation?.local?.errors ?? []) {
    if (!OVERRIDABLE_LOCAL_CODES.has(error.code)) { blockers.push({ code: 'local_validation_failed', error }); continue; }
    warnings.push({ source: 'local_error', ...error });
    if (error.code === 'factualCare') pendingFactual.push({ source: 'local_error', code: error.code, message: error.message, quote: error.quote });
  }
  for (const issue of semantic?.issues ?? []) {
    warnings.push({ source: 'semantic_issue', ...issue });
    if (issue.criterion === 'factualCare') pendingFactual.push({ source: 'semantic_issue', criterion: issue.criterion, severity: issue.severity, quote: issue.quote, reason: issue.reason });
  }
  const critical = new Set(['entertainment', 'originality', 'curiosity', 'endingQuality']);
  for (const criterion of CRITERIA) {
    const score = semantic?.scores?.[criterion], threshold = critical.has(criterion) ? 4 : 3;
    if (!Number.isInteger(score) || score >= threshold) continue;
    const warning = { source: 'semantic_score', criterion, score, threshold };
    warnings.push(warning);
    if (criterion === 'factualCare') pendingFactual.push(warning);
  }
  for (const warning of evaluation?.local?.warnings ?? []) warnings.push({ source: 'local_warning', ...warning });
  return { eligible: blockers.length === 0, blockers, warnings, pendingFactual };
}
module.exports = { reviewLocal, combineReview, assessEditorialWarningAcceptance, assessEditorialOverride, invalidReviewEvidence, repairReviewEvidence, normalizeEvidenceText, containsEvidence, excerptAtWordRange, VERSION, canonical, words };
