'use strict';
const path = require('path');
const { ROOT, readJson } = require('../core/fsx');
const { StudioError } = require('../core/errors');
async function runLocalEditorial({ positional, flags, log = console.log }) {
  const [, sub, arg] = positional;
  if (Object.keys(flags).some(f => f !== 'json') || flags.json !== undefined && flags.json !== true) throw new StudioError('CLI_USAGE', 'Local editorial commands accept only --json and never authorize API spending.');
  let result;
  if (sub === 'demo' && positional.length === 2) result = await require('./demo').createLocalDemo({ log: flags.json ? () => {} : log });
  else if (sub === 'backends' && positional.length === 2) result = require('../animation/backends').listBackends();
  else if (sub === 'diagnose' && positional.length === 3) result = await require('./diagnostics').diagnoseProduction(arg);
  else if (sub === 'review' && positional.length === 3) result = await require('../integrations/givemotion/review').reviewVideo(path.resolve(ROOT, arg), { output: path.join(ROOT, 'output', `local-review-${Date.now()}`) });
  else if (sub === 'export-motion-canvas' && positional.length === 3) result = require('../animation/backends').getBackend('motion-canvas').exportProject(readJson(path.resolve(ROOT, arg)), { output: path.join(ROOT, 'output', `motion-canvas-${Date.now()}`) });
  else throw new StudioError('CLI_USAGE', 'Usage: editorial demo | backends | diagnose <project> | review <video.mp4> | export-motion-canvas <scene.json>');
  log(JSON.stringify(result, null, 2));return result;
}
module.exports = { runLocalEditorial };
