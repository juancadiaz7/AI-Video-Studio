'use strict';
/** Illustrated orthographic globe built from an original low-detail vector world map. */
const { createCanvas } = require('@napi-rs/canvas');

const CONTINENTS = [
  [[-168,70],[-147,71],[-132,61],[-126,50],[-124,40],[-112,30],[-102,24],[-96,18],[-88,17],[-83,9],[-78,9],[-84,21],[-81,25],[-82,31],[-76,36],[-66,44],[-60,51],[-69,58],[-82,61],[-97,72],[-116,74],[-144,72]],
  [[-81,12],[-70,10],[-61,7],[-50,0],[-35,-7],[-39,-19],[-48,-29],[-55,-35],[-65,-55],[-73,-48],[-74,-35],[-80,-14]],
  [[-52,59],[-43,62],[-25,74],[-29,83],[-48,84],[-63,77]],
  [[-17,36],[-5,36],[11,37],[25,32],[33,31],[34,21],[43,12],[51,11],[43,-2],[40,-13],[33,-26],[20,-35],[12,-28],[10,-15],[3,4],[-8,5],[-16,15]],
  [[-11,36],[-9,43],[-1,46],[-5,51],[8,55],[5,62],[19,71],[31,70],[42,60],[55,55],[61,60],[85,72],[115,73],[147,70],[175,65],[180,54],[157,51],[143,44],[138,35],[127,39],[122,25],[109,20],[106,10],[101,1],[96,7],[91,22],[80,9],[73,21],[62,25],[56,18],[44,12],[39,28],[29,40],[22,40],[16,45],[8,44],[1,40]],
  [[112,-11],[131,-12],[141,-10],[153,-24],[151,-38],[137,-38],[128,-32],[115,-34]],
  [[47,-13],[50,-16],[48,-25],[44,-25]], [[130,31],[141,45],[146,43],[140,34]], [[-10,50],[-3,51],[0,59],[-6,58]],
  [[96,5],[106,-6],[118,-9],[129,-7],[122,0],[109,3]], [[166,-35],[177,-39],[172,-47],[166,-45]],
];
const S = 420;

function createGlobe({ ocean = '#B8CFCE', land = '#537F70' } = {}) {
  const tex = createCanvas(1024, 512), tc = tex.getContext('2d');
  tc.fillStyle = ocean; tc.fillRect(0, 0, 1024, 512);
  for (const poly of CONTINENTS) {
    tc.beginPath();
    poly.forEach(([lon, lat], i) => { const x = (lon + 180) / 360 * 1024, y = (90 - lat) / 180 * 512; i ? tc.lineTo(x, y) : tc.moveTo(x, y); });
    tc.closePath(); tc.fillStyle = land; tc.fill(); tc.strokeStyle = '#E8F0E7'; tc.lineWidth = 1.4; tc.stroke();
  }
  tc.strokeStyle = '#FFFFFF28'; tc.lineWidth = .8;
  for (let a = 30; a < 360; a += 30) { tc.beginPath(); tc.moveTo(a / 360 * 1024, 0); tc.lineTo(a / 360 * 1024, 512); tc.stroke(); }
  for (let a = 30; a < 180; a += 30) { tc.beginPath(); tc.moveTo(0, a / 180 * 512); tc.lineTo(1024, a / 180 * 512); tc.stroke(); }
  const map = tc.getImageData(0, 0, 1024, 512).data, cache = new Map(), geometry = [];
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const nx = (x - S / 2 + .5) / (S / 2 - 2), ny = (y - S / 2 + .5) / (S / 2 - 2), d = nx * nx + ny * ny;
    if (d <= 1) { const nz = Math.sqrt(1 - d); geometry.push([4 * (y * S + x), Math.atan2(nx, nz) / (Math.PI * 2), Math.floor((.5 + Math.asin(ny) / Math.PI) * 512), .87 + .13 * nz]); }
  }
  function sphere(angle) {
    const key = ((Math.round(-angle / Math.PI * 1800) % 3600) + 3600) % 3600;
    if (cache.has(key)) return cache.get(key);
    const c = createCanvas(S, S), cx = c.getContext('2d'), im = cx.createImageData(S, S);
    for (const [idx, lon, yy, shade] of geometry) {
      const xx = Math.floor(((lon + key / 3600 + .5) % 1 + 1) % 1 * 1024), src = 4 * (yy * 1024 + xx);
      for (let j = 0; j < 3; j++) im.data[idx + j] = map[src + j] * shade;
      im.data[idx + 3] = 255;
    }
    cx.putImageData(im, 0, 0); cache.set(key, c);
    if (cache.size > 48) cache.delete(cache.keys().next().value);
    return c;
  }
  return function drawGlobe(ctx, x, y, r, angle, equator = true) {
    ctx.save(); ctx.shadowColor = '#2446381A'; ctx.shadowBlur = 28; ctx.shadowOffsetY = 14; ctx.drawImage(sphere(angle), x - r, y - r, r * 2, r * 2); ctx.restore();
    if (equator) { ctx.save(); ctx.setLineDash([8, 7]); ctx.strokeStyle = '#FFFEFAAA'; ctx.lineWidth = 2; ctx.beginPath(); ctx.ellipse(x, y, r - 5, r * .17, 0, 0, Math.PI); ctx.stroke(); ctx.restore(); }
  };
}

module.exports = { createGlobe };
