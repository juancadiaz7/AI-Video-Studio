'use strict';
/** MIT adaptation of givemotion blocks/captions.html: punctuation-aware balanced paging.
 * Copyright (c) 2026 Leonardo Grigorio and givemotion contributors. See ../vendor/NOTICE.md.
 * DOM/GSAP replaced by the existing Canvas/ASS engines; no browser or network dependency.
 */
const { StudioError } = require('../../core/errors');
function captionPages(words, { maxWords = 3, pause = 0.6 } = {}) {
  if (!Number.isInteger(maxWords) || maxWords < 1 || maxWords > 8) throw new StudioError('CAPTION_OPTIONS', 'Use 1-8 words per caption.');
  const phrases = []; let current = [];
  words.forEach((word, i) => {
    if (!word.text || !Number.isFinite(word.start) || !(word.end > word.start) || i && word.start < words[i - 1].start) throw new StudioError('CAPTION_TIMING', 'Captions require ordered, positive word intervals.');
    const previous = words[i - 1];
    if (current.length && (word.start - previous.end > pause || /[.!?…]$/u.test(previous.text))) { phrases.push(current); current = []; }
    current.push(word);
  });
  if (current.length) phrases.push(current);
  const pages = [], soft = w => /[,;:–—]$/u.test(w.text);
  for (const phrase of phrases) {
    const best = [0], from = [0], n = phrase.length;
    for (let i = 1; i <= n; i++) {
      best[i] = Infinity;
      for (let j = Math.max(0, i - maxWords); j < i; j++) {
        const length = i - j; let cost = best[j] + 1 + 0.5 * (maxWords - length) ** 2;
        if (length === 1 && n > 1) cost += 50;
        if (i < n && !soft(phrase[i - 1])) cost += 3;
        for (let k = j; k < i - 1; k++) if (soft(phrase[k])) cost += 4;
        if (cost < best[i]) { best[i] = cost; from[i] = j; }
      }
    }
    const cuts = []; for (let i = n; i > 0; i = from[i]) cuts.unshift([from[i], i]);
    for (const [a, b] of cuts) { const group = phrase.slice(a, b); pages.push({ start: group[0].start, end: group.at(-1).end, words: group }); }
  }
  return pages;
}
function captionLayout(ctx, words, { width, height, size = width * 0.067, font = 'Arial', margin = width * 0.085, y = height * 0.745 } = {}) {
  const text = words.map(w => w.text), available = width - margin * 2;
  ctx.font = `bold ${size}px ${font}`;
  const raw = ctx.measureText(text.join(' ')).width;
  size *= Math.min(1, available / Math.max(raw + size * 0.6, 1));
  if (size < Math.min(width, height) * 0.035) throw new StudioError('CAPTION_TOO_LONG', 'Caption would be too small to read: shorten the page.');
  ctx.font = `bold ${size}px ${font}`;
  const gap = ctx.measureText(' ').width, sizes = text.map(t => ctx.measureText(t).width), total = sizes.reduce((n, w) => n + w, 0) + gap * (text.length - 1);
  let x = (width - total) / 2;
  return { size, font, y, height: size * 1.5, words: words.map((w, i) => { const item = { ...w, x, width: sizes[i] }; x += sizes[i] + gap; return item; }) };
}
function drawCaptions(ctx, pages, t, options) {
  const page = pages.find((p, i) => t >= Math.max(0, p.start - 0.045) && t < Math.min(pages[i + 1] ? pages[i + 1].start - 0.045 : Infinity, p.end + 0.12));
  if (!page) return;
  ctx.save();
  const layout = captionLayout(ctx, page.words, options), active = page.words.findIndex((w, i) => t >= w.start - 0.045 && t < (page.words[i + 1] ? page.words[i + 1].start - 0.045 : w.end + 0.12));
  const enter = Math.min(1, Math.max(0, (t - page.start + 0.045) / 0.12));
  ctx.translate(0, (1 - enter) * layout.size * 0.24); ctx.globalAlpha *= enter;
  ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
  for (const [i, w] of layout.words.entries()) {
    if (i === active) {
      const progress = Math.min(1, Math.max(0, (t - w.start + 0.045) / 0.12)), scale = 1 + 0.06 * Math.sin(progress * Math.PI);
      ctx.save();ctx.translate(w.x + w.width / 2, layout.y);ctx.scale(scale, scale);
      ctx.fillStyle = options.accent ?? '#66D9CC';ctx.beginPath();ctx.roundRect(-w.width / 2 - layout.size * 0.16, -layout.size * 0.68, w.width + layout.size * 0.32, layout.size * 1.32, layout.size * 0.18);ctx.fill();
      ctx.fillStyle = '#14263D';ctx.fillText(w.text, -w.width / 2, 0);ctx.restore();
    } else { ctx.lineWidth = layout.size * 0.13;ctx.strokeStyle = '#14263D';ctx.strokeText(w.text, w.x, layout.y);ctx.fillStyle = '#FFFFFF';ctx.fillText(w.text, w.x, layout.y); }
  }
  ctx.restore(); return layout;
}
module.exports = { captionPages, captionLayout, drawCaptions };
