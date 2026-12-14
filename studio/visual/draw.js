'use strict';
/** Canvas primitives shared by all engines. Behaviour mirrors the original graphics.cjs helpers exactly. */
const { clamp } = require('../core/expr');

function createPainter(ctx, { font = 'Arial', palette = {} } = {}) {
  const color = c => (c && Object.prototype.hasOwnProperty.call(palette, c) ? palette[c] : c);
  const p = {
    ctx, color, palette, font,
    text(s, x, y, size = 32, c = 'ink', weight = 400, align = 'left', family = font) {
      ctx.font = `${weight} ${size}px ${family}`; ctx.fillStyle = color(c); ctx.textAlign = align; ctx.textBaseline = 'alphabetic'; ctx.fillText(s, x, y);
    },
    line(x1, y1, x2, y2, c = 'line', width = 2) {
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.strokeStyle = color(c); ctx.lineWidth = width; ctx.stroke();
    },
    round(x, y, w, h, r = 22, fill = 'white') {
      ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fillStyle = color(fill); ctx.fill();
    },
    card(x, y, w, h, r = 28, fill = 'white', shadow = '#423C2917') {
      ctx.save(); ctx.shadowColor = shadow; ctx.shadowBlur = 38; ctx.shadowOffsetY = 14; p.round(x, y, w, h, r, fill); ctx.restore();
    },
    arrow(x1, y1, x2, y2, c = 'red', width = 5, head = 15) {
      const a = Math.atan2(y2 - y1, x2 - x1); p.line(x1, y1, x2, y2, c, width);
      ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(x2 - head * Math.cos(a - .5), y2 - head * Math.sin(a - .5)); ctx.lineTo(x2 - head * Math.cos(a + .5), y2 - head * Math.sin(a + .5)); ctx.closePath(); ctx.fillStyle = color(c); ctx.fill();
    },
    dot(x, y, r, c = 'red') { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = color(c); ctx.fill(); },
    pill(s, x, y, w, c = 'ink', background = 'pill', h = 42, size = 21) {
      p.round(x, y, w, h, h / 2, background); p.text(s, x + w / 2, y + h * 2 / 3, size, c, 700, 'center');
    },
    orbit(x, y, r, angle = 0, c = 'red', span = 1.6) {
      ctx.strokeStyle = color(c); ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(x, y, r, angle, angle + span); ctx.stroke();
      const a = angle + span; p.arrow(x + r * Math.cos(a - .045), y + r * Math.sin(a - .045), x + r * Math.cos(a), y + r * Math.sin(a), c, 5, 17);
    },
    clamp,
  };
  return p;
}

module.exports = { createPainter };
