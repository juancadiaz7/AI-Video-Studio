'use strict';
const fs = require('fs');
const { readJson, writeFileAtomic } = require('../core/fsx');
const { createCompositor } = require('../visual/compositor');
const render = require('./video-render');

module.exports = {
  id: 'video.preview', version: 1, title: 'Preview compositions',
  description: 'Exports one still per scene and a contact sheet, for fast review before rendering the full video.',
  permissions: ['fs:read-work', 'fs:write-output'], cost: 'local',
  deps: ['narration.sync', 'assets.generate'],
  enabled: () => true,
  key: ctx => render.key(ctx),
  outputs: ({ out }) => [out('composiciones.png')],
  async run({ project, work, out, result, has }) {
    const timeline = readJson(work('timeline.json'));
    const comp = await createCompositor(project, timeline, { assets: has('assets.generate') ? result('assets.generate').assets : {}, workDir: work('.') });
    try {
      const { sheet, stills } = comp.contactSheet();
      for (const f of fs.readdirSync(out('.')).filter(f => /^escena-\d+\.png$/.test(f))) fs.rmSync(out(f));
      stills.forEach((png, i) => writeFileAtomic(out(`escena-${i + 1}.png`), png));
      writeFileAtomic(out('composiciones.png'), sheet);
      return { stills: stills.length };
    } finally { comp.close(); }
  },
};
