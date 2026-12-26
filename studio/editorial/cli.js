'use strict';
const { StudioError } = require('../core/errors');
async function runScriptCommand({ positional, flags, service = require('../ai/script'), log = console.log, table = rows => console.table(rows) }) {
  const [, sub, arg] = positional;
  if (sub === 'explore') {
    if (positional.length !== 3 || Object.entries(flags).some(([k,v]) => k !== 'json' || v !== true))
      throw new StudioError('CLI_USAGE', 'Usage: script explore <brief.json> [--json]');
    const result = require('./story-intelligence').runLocal(require('../core/fsx').readJson(arg));
    if (flags.json) log(JSON.stringify(result, null, 2));
    else {
      log(result.limitation);
      table(result.candidates.map(({ path, document, review }) => ({
        path, hook: document.hook, score: review.score, seconds: review.local.estimatedSpeechSeconds,
        voiceEur: review.voice.eur, issues: review.errors.join(', ')
      })));
      if (result.recommended) log(result.candidates[0].document.title + '\n' + result.candidates[0].document.narration);
      else log('Sin propuesta viable. Revisa las incidencias.');
    }
    return result;
  }
  if (!['draft', 'show', 'approve', 'produce', 'evaluate', 'storyboard', 'references'].includes(sub) || positional.length !== (sub === 'references' ? 2 : 3)) throw new StudioError('CLI_USAGE', 'Usage: script draft "<idea>" | show/evaluate/storyboard/approve/produce <id> | references');
  const common = ['json'], planning = ['budget', 'allow-spend', 'dry-run', 'offline', 'model'];
  const allowed = new Set([...common, ...(sub === 'draft' ? [...planning, 'id', 'seconds', 'language', 'force', 'references', 'genre'] : ['evaluate', 'storyboard'].includes(sub) ? planning : sub === 'show' ? ['budget', 'tts', 'voice', 'voice-model', 'language'] : sub === 'produce' ? ['budget', 'tts', 'voice', 'voice-model', 'language', 'only', 'allow-spend', 'dry-run', 'plan-only', 'offline'] : [])]);
  const boolean = new Set(['json', 'allow-spend', 'dry-run', 'offline', 'force', 'plan-only']);
  for (const [key, value] of Object.entries(flags)) if (!allowed.has(key) || boolean.has(key) && value !== true || !boolean.has(key) && (typeof value !== 'string' || !value.trim())) throw new StudioError('CLI_USAGE', `Invalid --${key} for script ${sub}.`);
  const num = key => flags[key] === undefined ? undefined : Number(flags[key]);
  const options = { budget: num('budget'), model: flags.model, allowSpend: Boolean(flags['allow-spend']), dryRun: Boolean(flags['dry-run']), offline: Boolean(flags.offline), log: flags.json ? () => {} : log };
  let result;
  if (sub === 'references') { result = service.references(); if (!flags.json) table(result); }
  else if (sub === 'draft') result = await service.draft({ ...options, idea: arg, id: flags.id, seconds: num('seconds'), language: flags.language, genre: flags.genre, force: Boolean(flags.force), referenceIds: flags.references === undefined ? undefined : flags.references.split(',').map(s => s.trim()) });
  else if (sub === 'show') result = await service.show(arg, { budget: options.budget, tts: flags.tts, voice: flags.voice, voiceModel: flags['voice-model'], language: flags.language, log: flags.json ? () => {} : log });
  else if (sub === 'approve') result = service.approve(arg);
  else if (sub === 'evaluate' || sub === 'storyboard') result = await service[sub](arg, options);
  else result = await service.produceApproved(arg, { ...options, tts: flags.tts, voice: flags.voice, voiceModel: flags['voice-model'], language: flags.language, only: flags.only?.split(',').map(Number), planOnly: Boolean(flags['plan-only']) });
  if (flags.json) log(JSON.stringify(result, null, 2));
  else if (result?.dryRun && sub === 'produce') log(`Simulación de producción: estimación €${result.estimateEur?.toFixed(4) ?? 'desconocida'}. Sin llamadas ni generación audiovisual.`);
  else if (result?.dryRun) log(`Plan sin llamadas: narración completa → evaluación → storyboard. Hasta ${result.maximumTextCalls ?? 0} llamadas de texto; estimación €${result.estimateEur?.toFixed(4) ?? 'desconocida'}. Para ejecutar en el futuro: --allow-spend.`);
  else if (!['references', 'show'].includes(sub)) log(`${sub}: ${result?.status ?? (sub === 'approve' ? 'approved' : 'completed')} [${result?.id ?? arg}] · coste €${result?.costEur?.toFixed(4) ?? '0.0000'}${result?.file ? ` · ${result.file}` : ''}`);
  if (result?.status === 'needs_revision') process.exitCode = 2;
  return result;
}
module.exports = { runScriptCommand };
