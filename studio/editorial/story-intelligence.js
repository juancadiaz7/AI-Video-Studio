'use strict';
const { StudioError } = require('../core/errors');
const { hashValue } = require('../core/fsx');
const { expired, compareViews } = require('../trends/model');
const { normalizeEvidenceText, words } = require('./review');
const { critique } = require('./story-critic');

const profiles = {
  horror: ['mysteries', '¿Quién dejó', 'Amenaza íntima y coste de reconocerla'],
  mystery: ['mysteries', '¿Quién escondió', 'Pista visible antes de la deducción'],
  survival: ['nature', '¿Usarías', 'Decisión irreversible con recursos limitados'],
  emotional: ['curiosities', '¿Guardarías', 'Un vínculo cambia mediante una acción'],
  hypothetical: ['technology', '¿Y si desapareciera', 'Una regla alterada y su consecuencia'],
  science: ['science', null, 'Observación, mecanismo y límite de la evidencia'],
  documented: ['history', null, 'Cronología y consecuencia documentadas'],
};
function ensure(ok, message) {
  if (!ok) throw new StudioError('STORY_BRIEF_INVALID', message);
}
function research(rows, topic, now) {
  const valid = rows.filter(r => r.provider === 'youtube' && !expired(r, now) &&
    /^\d+$/.test(r.viewCount) && Number.isFinite(r.durationSeconds) && r.durationSeconds > 0 &&
    r.matches?.some(m => m.topic === topic && m.language === 'es'));
  const top = valid.sort(compareViews).slice(0, 10);
  return { topic, sample: top.length, questionTitles: top.filter(r => /[¿?]/.test(r.title)).length,
    durations: top.map(r => r.durationSeconds).sort((a,b) => a-b), basis: 'YouTube local, español, por vistas. Sin datos de retención.' };
}
function explore(b, { library, rows = [], now = Date.now(), limit }) {
  ensure(b && Object.hasOwn(profiles, b.profile), 'Perfil desconocido.');
  const [topic, lead, direction] = profiles[b.profile];
  const factual = !lead;
  const line = x => typeof x === 'string' && x.trim() === x && x.length && x.length <= 300 && normalizeEvidenceText(x);
  if (b.seed !== undefined) {
    ensure(b.seed === 'station' && b.profile === 'mystery' && line(b.destination) && line(b.character) &&
      Object.keys(b).every(k => ['seed','profile','destination','character','seconds','budget'].includes(k)), 'Semilla de estación inválida.');
    b = require('./station-seed')(b);
  }
  ensure([b.title,b.character,b.motif,b.setup,b.stakes,b.conflict].every(line) && b.title.length <= 130 &&
    Number.isInteger(b.seconds) && b.seconds >= 20 && b.seconds <= 120 && Number.isFinite(b.budget) && b.budget > 0 &&
    Number.isFinite(limit) && limit >= 0, 'Revisa texto, segundos y presupuesto.');
  ensure(Array.isArray(b.paths) && b.paths.length >= 2 && b.paths.length <= 6 &&
    new Set(b.paths.map(p => p?.reveal)).size === b.paths.length, 'Se necesitan de dos a seis revelaciones distintas.');
  const trends = research(rows, topic, now);
  const scope = { ...library, selected: library.entries.filter(e => e.kind === 'example' ||
    (e.kind === 'source' && e.quality !== 'rejected' && e.review.authority === 'user')) };
  const sources = scope.selected.filter(e => e.kind === 'source');
  const examples = scope.selected.filter(e => e.kind === 'example' && e.quality === 'approved');
  const structures = examples.map(({ id, document }) => ({
    id, words: words(document.narration), hookWords: words(document.hook),
    questionOpening: /[¿?]/.test(document.hook), questionEnding: /\?$/.test(document.payoff || '')
  }));
  function assemble(path, hook, details) {
    const { setup, conflict, stakes } = b;
    const { clue, choice, reveal, payoff } = path;
    const lines = [hook, setup, stakes, conflict, clue, ...details, choice, reveal, payoff];
    const claims = factual ? lines.map((text,i) => {
      const source = sources.find(s => s.evidence.split(/\r?\n/).some(x => x.trim() === text));
      ensure(source, 'Falta una línea literal verificada por el usuario en la biblioteca: ' + text);
      return { id: 'line-' + i, text, sourceIds: [source.id], needsVerification: false };
    }) : [];
    return { title: factual ? b.title : 'Ficción · ' + b.title, language: 'es', genre: factual ? 'explainer' : 'fiction',
      audience: 'PlotRush en español', question: hook, hook, promise: conflict, narration: lines.join(' '),
      payoff, arc: { setup, complication: conflict, causalTurn: choice, resolution: reveal }, claims };
  }
  const ceiling = Math.min(limit,b.budget);
  const candidates = b.paths.flatMap((p,index) => {
    ensure(p && [p.clue,p.choice,p.reveal,p.payoff,...(Array.isArray(p.details) ? p.details : [])].every(line) &&
      Array.isArray(p.details) && p.details.length <= 5 && Array.isArray(p.assets) &&
      p.assets.some(a => ['lounge','station','mind'].includes(a)) && p.assets.every(line), 'Trayectoria incompleta.');
    const opening = b.seed ? '¿De dónde viene' : lead;
    const hooks = [...new Set([...(opening ? [opening + ' ' + b.motif + '?', '¿Qué significa ' + b.motif + '?'] : []),
      ...(Array.isArray(p.hooks) ? p.hooks : [])])];
    ensure(hooks.length >= 2 && hooks.length <= 6 && hooks.every(h => line(h) && h.length <= 200), 'Revisa los ganchos.');
    return hooks.map(hook => {
      const revisions = [];
      let details = [...p.details], document, review;
      while (true) {
        document = assemble(p,hook,details);
        review = critique(document, { ...b, library: scope, assets: p.assets, limit: ceiling });
        revisions.push({ hash: review.local.narrationHash, errors: review.errors, seconds: review.local.estimatedSpeechSeconds, details: details.length });
        if (!details.length || review.local.estimatedSpeechSeconds <= b.seconds ||
          (Math.abs(review.local.estimatedSpeechSeconds - words(details.at(-1))/2.5 - b.seconds) >= review.distance && !review.errors.includes('budget'))) break;
        details.pop();
      }
      const references = sources.filter(s => document.claims.some(c => c.sourceIds.includes(s.id))).map(s => ({ id:s.id, url:s.url, hash:hashValue(s) }));
      return { path:index, premise:[b.character,b.conflict,p.choice,p.reveal].join(' · '), document, references, revisions, review,
        assets:p.assets, resemblesSample: trends.sample >= 5 && /[¿?]/.test(hook) === (trends.questionTitles > trends.sample/2) };
    });
  });
  candidates.sort((a,b) => a.review.errors.length-b.review.errors.length || b.review.score-a.review.score ||
    a.review.distance-b.review.distance || Number(b.resemblesSample)-Number(a.resemblesSample));
  return { version:1, status:'draft', profile:b.profile, direction, briefHash:hashValue(b), trends, structures, ceiling,
    libraryHash:hashValue(scope.selected.map(e => [e.id,hashValue(e)])),
    recommended: candidates[0].review.errors.length ? null : candidates[0].review.local.narrationHash,
    candidates, limitation:'Crítica estructural local. Requiere revisión humana de veracidad, originalidad, causalidad, recursos y coste total. Solo se estima la voz.' };
}
function runLocal(brief) {
  const store = require('../store').getStore();
  const costs = require('../cost').summary(store);
  const budget = require('../config').loadConfig().budget;
  const limit = Math.max(0,Math.min(budget.perRunMaxEur, Math.min(100,costs.monthlyCapEur)-costs.monthEur));
  return explore(brief, { library:require('./library').loadLibrary(), rows:store.all('trend_videos'), limit });
}
module.exports = { profiles, explore, runLocal };
