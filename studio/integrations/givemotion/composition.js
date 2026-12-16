'use strict';
// Selective adaptation of GiveMotion vertical safe-zone / review recipes (MIT; vendor/NOTICE.md).
function safeBox(width, height) {
  const scale = width / 1080;
  return height > width ? { x: 60 * scale, y: 220 * scale, width: width - 120 * scale, height: height - 600 * scale } : { x: width * 0.05, y: height * 0.08, width: width * 0.9, height: height * 0.84 };
}
function checkComposition(items, width, height) {
  const safe = safeBox(width, height), problems = [];
  for (const item of items) {
    if (item.decorative) continue;
    if (item.x < safe.x || item.y < safe.y || item.x + item.width > safe.x + safe.width || item.y + item.height > safe.y + safe.height) problems.push({ code: 'SAFE_ZONE', id: item.id });
  }
  const subjects = items.filter(i => i.role === 'subject'), captions = items.filter(i => i.role === 'captions');
  for (const a of subjects) for (const b of captions) if (a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y) problems.push({ code: 'CAPTION_OCCLUSION', id: a.id });
  return { safe, passed: problems.length === 0, problems };
}
module.exports = { safeBox, checkComposition };
