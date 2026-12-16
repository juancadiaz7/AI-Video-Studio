'use strict';
const { hashValue } = require('../core/fsx');
const { NARRATIVE_SCHEMA, REVIEW_SCHEMA, CRITERIA, validate } = require('./schemas');
const VERSION = 'studio-editorial-rubric-v2';
const canonical = s => String(s ?? '').normalize('NFC').replace(/\s+/gu, ' ').trim();
const words = s => canonical(s).split(' ').filter(Boolean).length;

function reviewLocal(document, { library, seconds = 75, blind = false } = {}) {
  validate(NARRATIVE_SCHEMA, document);
  const errors = [], warnings = [], text = canonical(document.narration), hook = canonical(document.hook), payoff = canonical(document.payoff);
  const add = (code, message, quote) => errors.push({ code, message, quote });
  if (!text.startsWith(hook) || words(hook) > 8) add('hook', 'El gancho debe abrir la narración y tener como máximo ocho palabras.', hook);
  // Structural: a payoff must exist. Whether it conveys the ending's meaning is a narrative judgement for the semantic critic.
  if (!payoff) add('payoff', 'El cierre no puede estar vacío.', payoff);
  else if (!text.endsWith(payoff)) warnings.push({ code: 'payoff_mismatch', message: 'El cierre declarado no es literalmente el final de la narración: el crítico semántico debe valorar si transmite el mismo desenlace.', quote: payoff });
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
    if (!text.includes(canonical(claim.text))) add('claims', 'La afirmación debe citar literalmente un fragmento de la narración.', claim.text);
    if (claim.needsVerification || !claim.sourceIds.length || claim.sourceIds.some(id => !sources.has(id))) add('factualCare', 'Afirmación pendiente de verificar o sin evidencia factual del catálogo.', claim.text);
  }
  for (const ref of library?.selected ?? []) {
    if (ref.kind !== 'example' || blind && ref.document.narration === document.narration) continue;
    const sample = canonical(ref.document.narration).toLowerCase(), tokens = text.toLowerCase().split(' ');
    for (let i = 0; i + 12 <= tokens.length; i++) if (sample.includes(tokens.slice(i, i + 12).join(' '))) { add('originality', 'El texto copia un pasaje de un ejemplo de referencia.', tokens.slice(i, i + 12).join(' ')); break; }
  }
  if (/\?\s*$/u.test(payoff)) warnings.push({ code: 'payoff', message: 'Comprobar que la pregunta final no sustituya la resolución de la promesa.' });
  return { version: VERSION, narrationHash: hashValue(document), passed: errors.length === 0, errors, warnings, wordCount: words(text), estimatedSpeechSeconds: words(text) / 2.5, limitation: 'Comprobación local de contrato, citas y restricciones; no sustituye la evaluación semántica ni verifica hechos en Internet.' };
}
function combineReview(document, local, semantic, { referenceHash, reviewedAt }) {
  if (semantic) {
    validate(REVIEW_SCHEMA, semantic);
    for (const issue of semantic.issues) if (!canonical(document.narration).includes(canonical(issue.quote))) {
      const { StudioError } = require('../core/errors'); throw new StudioError('EDITORIAL_REVIEW_EVIDENCE', 'The reviewer cited text that does not occur in the narration.');
    }
  }
  const critical = new Set(['entertainment', 'originality', 'curiosity', 'endingQuality']);
  const passed = local.passed && Boolean(semantic) && semantic.verdict === 'pass' && CRITERIA.every(c => semantic.scores[c] >= (critical.has(c) ? 4 : 3)) && !semantic.issues.some(i => i.severity === 'blocking');
  return { version: VERSION, narrationHash: hashValue(document), referenceHash, reviewedAt, local, semantic: semantic ?? null, passed, requiresSemanticReview: !semantic };
}
module.exports = { reviewLocal, combineReview, VERSION, canonical, words };
