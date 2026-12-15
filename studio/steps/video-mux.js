'use strict';
const fs = require('fs');
const { ffmpeg, probe } = require('../core/ffmpeg');
const { readJson, replaceFile } = require('../core/fsx');

module.exports = {
  id: 'video.mux', version: 1, title: 'Mux final video',
  description: 'Combines the rendered video (copied, never re-encoded) with the mixed audio. Audio-only changes only repeat this step.',
  permissions: ['fs:read-work', 'fs:write-output'], cost: 'local',
  deps: ['video.render', 'audio.mix'],
  enabled: () => true,
  key: ({ project }) => ({ audioBitrate: project.export.audioBitrate, filename: project.export.filename }),
  outputs: ({ project, out }) => [out(project.export.filename)],
  async run({ project, work, out }) {
    const duration = readJson(work('timeline.json')).duration, final = out(project.export.filename), tmp = `${final}.partial.mp4`;
    fs.rmSync(tmp, { force: true });
    try {
      await ffmpeg(['-i', work('video.mp4'), '-i', work('mix.wav'), '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', project.export.audioBitrate, '-ar', '48000', '-ac', '2', '-t', String(duration), '-movflags', '+faststart', tmp]);
    } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
    await replaceFile(tmp, final);
    const info = probe(final);
    return { file: final, duration: +info.format.duration, size: +info.format.size };
  },
};
