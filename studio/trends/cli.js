'use strict';
const { StudioError } = require('../core/errors');
const { createTrendsService } = require('./index');
const VALUE_OPTIONS = { provider: 'provider', days: 'days', 'min-views': 'minViews', 'max-pages': 'maxPages', 'max-requests': 'maxRequests', topics: 'topics', languages: 'languages', limit: 'limit', budget: 'budget', model: 'model', 'batch-size': 'batchSize', 'max-candidates': 'maxCandidates', 'max-calls': 'maxCalls', 'description-chars': 'descriptionChars' };

async function runTrendsCommand({ positional, flags, table = rows => console.table(rows), service, log = console.log }) {
  const sub = positional[1];
  if (sub === 'discover' && positional.length === 2) {
    for (const [key, value] of Object.entries(flags)) {
      if (!['days', 'limit', 'json', 'refresh'].includes(key) || ['json', 'refresh'].includes(key) && value !== true) throw new StudioError('CLI_USAGE', `Invalid option --${key} for trends discover.`);
    }
    const { discoverTrends, formatDiscovery } = require('./discover');
    const result = await (service?.discover ?? discoverTrends)({ days: flags.days, limit: flags.limit, refresh: Boolean(flags.refresh) });
    log(flags.json ? JSON.stringify(result, null, 2) : formatDiscovery(result));
    if (result.error) process.exitCode = 1;
    return result;
  }
  if (!['research', 'top', 'status', 'analyze'].includes(sub) || positional.length !== 2) throw new StudioError('CLI_USAGE', 'Usage: trends discover [--days=2] [--limit=20] [--json] [--refresh] | research | top | status | analyze');
  const allowed = new Set(sub === 'analyze' ? ['json', 'offline', 'dry-run', 'allow-spend', 'budget', 'model', 'batch-size', 'max-candidates', 'max-calls', 'description-chars'] : ['provider', 'json', 'offline', ...(sub === 'research' ? ['days', 'min-views', 'max-pages', 'max-requests', 'topics', 'languages'] : sub === 'top' ? ['days', 'min-views', 'topics', 'languages', 'limit'] : [])]);
  const input = {};
  for (const [key, value] of Object.entries(flags)) {
    if (!allowed.has(key) || key in VALUE_OPTIONS && (typeof value !== 'string' || !value.trim()) || ['json', 'offline', 'dry-run', 'allow-spend'].includes(key) && value !== true) throw new StudioError('CLI_USAGE', `Invalid option --${key} for trends ${sub}.`);
    if (key in VALUE_OPTIONS) input[VALUE_OPTIONS[key]] = ['topics', 'languages'].includes(key) ? value.split(',').map(s => s.trim()) : value;
  }
  input.offline = Boolean(flags.offline);
  if (sub === 'analyze') {
    input.allowSpend = Boolean(flags['allow-spend']); input.dryRun = Boolean(flags['dry-run']);
    const progress = flags.json ? m => console.error(m) : log;
    const result = service?.analyze ? await service.analyze(input) : await require('./editorial').analyzeTrends(input, { progress });
    if (flags.json) log(JSON.stringify(result, null, 2));
    else {
      log(result.disclosure);
      if (result.dryRun) {
        log(`Plan sin llamadas LLM: ${result.candidates} candidatos, ${result.classificationBatches} lotes (${result.cachedClassificationBatches} en caché). Estimación conservadora: ${result.estimateEur == null ? 'precio sin configurar' : `€${result.estimateEur.toFixed(4)}`}; presupuesto €${result.budgetEur.toFixed(2)}.`);
        log(`Descripciones disponibles: ${result.descriptions.available}; ausentes: ${result.descriptions.missing}. Para autorizar una ejecución futura: --allow-spend --budget=${result.budgetEur}.`);
      } else {
        const byRef = new Map(result.sources.map(s => [s.ref, s]));
        table(result.ideas.map((idea, i) => ({ idea: i + 1, title: idea.title, niche: idea.niche, editorialInterest: idea.editorialInterest, cartoon2d: idea.cartoon2dTreatment, sources: idea.sourceRefs.map(ref => byRef.get(ref).url).join(' ') })));
        log(`${result.decisions.filter(d => d.decision === 'irrelevant').length} descartados; ${result.decisions.filter(d => d.decision === 'uncertain').length} inciertos; ${result.possibleDuplicateGroups.length} grupos de posibles duplicados. ${result.cached ? 'Informe en caché' : `Coste €${result.costEur.toFixed(4)}`}.`);
      }
    }
    if (result.accounting?.error) process.exitCode = 1;
    return result;
  }
  if (sub === 'research' && input.offline) throw new StudioError('CLI_USAGE', 'trends research requires YouTube network access; use top/status --offline to inspect cached data.');
  const result = await (service ?? createTrendsService())[sub](input);
  if (flags.json || sub === 'status') log(JSON.stringify(result, null, 2));
  else {
    log('Fuente: YouTube Data API v3. Contadores públicos en la fecha de consulta; formato Short sin verificar.');
    table(result.videos.map(v => ({ title: v.title, channel: v.channelTitle, publishedAt: v.publishedAt, queriedAt: v.queriedAt, durationSeconds: v.durationSeconds, views: v.viewCount ?? 'N/D', likes: v.likeCount ?? 'N/D', comments: v.commentCount ?? 'N/D', url: v.url })));
    if (result.run) log(`Research ${result.run.id}: ${result.run.status}; ${result.run.usage.requests} requests; Search Queries ${result.run.usage.searchQueries}, general ${result.run.usage.general}.`);
    if (result.error) log(`[${result.error.code}] ${result.error.message}`);
    if (result.replication?.error) log(`Local data saved; remote replica: [${result.replication.error.code}].`);
  }
  if (result.run && result.run.status !== 'succeeded' || result.replication?.error || result.persistence?.replication?.error) process.exitCode = 1;
  return result;
}
module.exports = { runTrendsCommand };
