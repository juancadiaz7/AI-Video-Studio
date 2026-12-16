'use strict';
const fs = require('fs'), path = require('path');
const { ROOT } = require('../core/fsx');
const backends = {
  layers: { id: 'layers', available: true, render: (scene, options) => require('./render').renderAnimation(scene, options) },
  'motion-canvas': { id: 'motion-canvas', available: require('../integrations/motion-canvas/render').available(), render: (scene, options) => require('../integrations/motion-canvas/render').renderMotionCanvas(scene, options), exportProject: (scene, options) => require('../integrations/motion-canvas/export').exportProject(scene, options) },
};
function getBackend(id = 'layers') {
  if (!backends[id]) throw new (require('../core/errors').StudioError)('ANIMATION_BACKEND', `Unknown animation backend: ${id}`);
  return backends[id];
}
module.exports = { getBackend, listBackends: () => Object.values(backends).map(b => ({ id: b.id, installed: b.available, capabilities: [...(b.render ? ['render'] : []), ...(b.exportProject ? ['export-project'] : [])] })) };
