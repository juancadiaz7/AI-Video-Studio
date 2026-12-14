'use strict';
/**
 * Declarative, theme-free visual components. A scene is a list of these specs;
 * numeric fields accept numbers or safe expressions (see core/expr.js) over the
 * scene scope: t (seconds into scene), d (scene duration), p (t/d), T (absolute
 * seconds), n (frame in scene) plus scene `vars`.
 */
const { evaluate, clamp } = require('../core/expr');
const { StudioError } = require('../core/errors');

function formatValue(value, format, env) {
  switch (format) {
    case undefined: case null: return String(value);
    case 'integer': return String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, env.thousands ?? '.');
    case 'pad2': return String(Math.round(value)).padStart(2, '0');
    case 'fixed1': return Number(value).toFixed(1);
    case 'fixed2': return Number(value).toFixed(2);
    case 'percent': return `${Math.round(value)}%`;
    default: throw new StudioError('COMPONENT_FORMAT', `Unknown number format "${format}"`);
  }
}

function makeEval(scope, env) {
  const num = (v, fallback) => (v === undefined ? fallback : evaluate(v, scope));
  const str = v => (v && typeof v === 'object' && 'expr' in v ? formatValue(evaluate(v.expr, scope), v.format, env) : v);
  return { num, str };
}

const COMPONENTS = {
  text(p, c, { num, str }) {
    const ctx = p.ctx;
    if (c.stroke) {
      ctx.font = `${c.weight ?? 400} ${num(c.size, 32)}px ${c.font ?? p.font}`; ctx.textAlign = c.align ?? 'left'; ctx.textBaseline = 'alphabetic';
      ctx.lineJoin = 'round'; ctx.strokeStyle = p.color(c.stroke.color); ctx.lineWidth = c.stroke.width ?? 4; ctx.strokeText(str(c.text), num(c.x), num(c.y));
    }
    p.text(str(c.text), num(c.x), num(c.y), num(c.size, 32), c.color ?? 'ink', c.weight ?? 400, c.align ?? 'left', c.font ?? p.font);
  },
  paragraph(p, c, { num, str }) {
    const ctx = p.ctx, size = num(c.size, 40), lh = num(c.lineHeight, size * 1.25);
    ctx.font = `${c.weight ?? 400} ${size}px ${c.font ?? p.font}`;
    const lines = [];
    for (const raw of String(str(c.text)).split('\n')) {
      let line = '';
      for (const word of raw.split(/\s+/)) { const trial = line ? `${line} ${word}` : word; if (ctx.measureText(trial).width > num(c.width) && line) { lines.push(line); line = word; } else line = trial; }
      lines.push(line);
    }
    lines.forEach((s, i) => p.text(s, num(c.x), num(c.y) + i * lh, size, c.color ?? 'ink', c.weight ?? 400, c.align ?? 'left', c.font ?? p.font));
  },
  title(p, c, _e, env) {
    const L = env.layout.title, ctx = p.ctx;
    ctx.font = `700 ${L.size}px ${p.font}`;
    const size = Math.min(L.size, ...c.lines.map(s => L.size * L.maxWidth / ctx.measureText(s.replace(/^\*/, '')).width));
    c.lines.forEach((s, i) => p.text(s.replace(/^\*/, ''), L.x, L.y + i * L.lineHeight, size, s.startsWith('*') ? L.accent : L.color, 700));
    (c.sub ?? []).forEach((s, i) => p.text(s, L.subX, L.subY + i * L.subLineHeight, L.subSize, L.subColor));
  },
  stat(p, c, { num, str }, env) {
    const L = env.layout.stat, value = str(c.value), progress = num(c.progress, 0);
    p.card(L.x, L.y, L.w, L.h);
    p.text(value, L.value.x, L.value.y, L.value.size, L.value.color, 700);
    const width = p.ctx.measureText(value).width;
    p.text(str(c.unit ?? ''), L.value.x + L.unit.gap + width, L.unit.y, L.unit.size, L.unit.color, 700);
    p.text(str(c.label ?? ''), L.label.x, L.label.y, L.label.size, L.label.color);
    if (progress > 0) { p.round(L.bar.x, L.bar.y, L.bar.w, L.bar.h, 2, L.bar.track); p.round(L.bar.x, L.bar.y, L.bar.w * clamp(progress), L.bar.h, 2, L.bar.fill); }
  },
  panel(p, c, { num }, env) { const L = { ...env.layout.panel, ...c }; p.card(num(L.x), num(L.y), num(L.w), num(L.h), num(L.r, 28), L.fill ?? 'white'); },
  card(p, c, { num }) { p.card(num(c.x), num(c.y), num(c.w), num(c.h), num(c.r, 28), c.fill ?? 'white'); },
  rect(p, c, { num }) { p.round(num(c.x), num(c.y), num(c.w), num(c.h), num(c.r, 0), c.fill ?? 'white'); },
  pill(p, c, { num, str }) { p.pill(str(c.text), num(c.x), num(c.y), num(c.w), c.color ?? 'ink', c.background ?? 'pill', num(c.h, 42), num(c.size, 21)); },
  line(p, c, { num }) { p.line(num(c.x1), num(c.y1), num(c.x2), num(c.y2), c.color ?? 'line', num(c.width, 2)); },
  dot(p, c, { num }) { p.dot(num(c.x), num(c.y), num(c.r), c.color ?? 'red'); },
  arrow(p, c, { num }) { p.arrow(num(c.x1), num(c.y1), num(c.x2), num(c.y2), c.color ?? 'red', num(c.width, 5), num(c.head, 15)); },
  flowArrows(p, c, { num }) {
    const shift = num(c.shift, 0);
    for (let n = 0; n < num(c.count, 3); n++) {
      const x = num(c.x) + ((shift + n * num(c.spacing)) % num(c.range));
      p.arrow(x, num(c.y), x + num(c.length, 65), num(c.y), c.color ?? 'red', num(c.width, 5), num(c.head, 15));
    }
  },
  orbit(p, c, { num }) { p.orbit(num(c.x), num(c.y), num(c.r), num(c.angle, 0), c.color ?? 'red', num(c.span, 1.6)); },
  globe(p, c, { num }, env) { env.globe()(p.ctx, num(c.x), num(c.y), num(c.r), num(c.angle, 0), c.equator ?? true); },
  gauge(p, c, { num }, env) {
    const ctx = p.ctx, x = num(c.x), y = num(c.y), value = num(c.value), max = num(c.max, 1800), r = 120, start = Math.PI * .8, span = Math.PI * 1.4;
    ctx.lineCap = 'round'; ctx.lineWidth = 17; ctx.strokeStyle = p.color(c.track ?? '#E5E3DC'); ctx.beginPath(); ctx.arc(x, y, r, start, start + span); ctx.stroke();
    ctx.strokeStyle = p.color(c.color ?? 'red'); ctx.beginPath(); ctx.arc(x, y, r, start, start + span * clamp(value / max)); ctx.stroke();
    for (let i = 0; i <= 6; i++) { const a = start + span * i / 6; p.line(x + (r - 24) * Math.cos(a), y + (r - 24) * Math.sin(a), x + (r - 33) * Math.cos(a), y + (r - 33) * Math.sin(a), '#777B74', 2); }
    const a = start + span * clamp(value / max); p.arrow(x, y, x + 83 * Math.cos(a), y + 83 * Math.sin(a), 'ink', 4, 10); p.dot(x, y, 9, 'ink');
    p.text(formatValue(value, 'integer', env), x, y + 69, 42, 'ink', 700, 'center'); p.text(c.unit ?? '', x, y + 100, 23, 'muted', 400, 'center'); ctx.lineCap = 'butt';
  },
  waves(p, c, { num }) {
    const ctx = p.ctx, x = num(c.x), y = num(c.y), width = num(c.width, 850), phase = num(c.phase, 0), colors = c.colors ?? ['#638E89', '#83A8A1', '#A2BFBA', '#CBDAD3'];
    ctx.save(); ctx.beginPath(); ctx.rect(x, y - 200, width, 350); ctx.clip();
    for (let j = 3; j >= 0; j--) {
      ctx.beginPath(); ctx.moveTo(x, y + 155);
      for (let z = 0; z <= width; z += 5) { const height = 22 + 24 * j; ctx.lineTo(x + z, y + j * 31 + Math.sin(z / 78 - phase + j * .4) * height); }
      ctx.lineTo(x + width, y + 180); ctx.closePath(); ctx.fillStyle = p.color(colors[j]); ctx.fill();
    }
    ctx.restore();
  },
  polygon(p, c, { num }) {
    const ctx = p.ctx; ctx.fillStyle = p.color(c.fill ?? 'ink'); ctx.beginPath();
    c.points.forEach(([x, y], i) => (i ? ctx.lineTo(num(x), num(y)) : ctx.moveTo(num(x), num(y))));
    ctx.fill();
  },
  bars(p, c, { num, str }) {
    const ctx = p.ctx, x = num(c.x), y = num(c.y), w = num(c.w), h = num(c.h), grow = clamp(num(c.progress, 1)), gap = num(c.gap, 24);
    const max = Math.max(...c.items.map(i => num(i.value))), bw = (w - gap * (c.items.length - 1)) / c.items.length;
    c.items.forEach((item, i) => {
      const v = num(item.value), bh = h * v / max * grow, bx = x + i * (bw + gap);
      p.round(bx, y + h - bh, bw, bh, Math.min(18, bw / 4), item.color ?? 'red');
      if (item.label) p.text(str(item.label), bx + bw / 2, y + h + num(c.labelSize, 34) * 1.3, num(c.labelSize, 34), c.labelColor ?? 'ink', 700, 'center');
      if (grow > .05) p.text(formatValue(v * grow, item.format ?? c.format ?? 'integer', {}) + (item.suffix ?? c.suffix ?? ''), bx + bw / 2, y + h - bh - 18, num(c.valueSize, 40), item.color ?? 'red', 700, 'center');
    });
  },
  donut(p, c, { num, str }) {
    const ctx = p.ctx, x = num(c.x), y = num(c.y), r = num(c.r), width = num(c.width, r * .32), progress = clamp(num(c.progress, 1));
    const total = c.segments.reduce((s, g) => s + num(g.value), 0);
    let a = -Math.PI / 2, budget = progress * Math.PI * 2;
    ctx.lineCap = 'butt'; ctx.lineWidth = width;
    ctx.strokeStyle = p.color(c.track ?? '#00000014'); ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
    for (const g of c.segments) {
      const span = Math.min(budget, num(g.value) / total * Math.PI * 2); if (span <= 0) break;
      ctx.strokeStyle = p.color(g.color); ctx.beginPath(); ctx.arc(x, y, r, a, a + span - .02); ctx.stroke();
      a += span; budget -= span;
    }
    if (c.label) p.text(str(c.label), x, y + num(c.labelSize, 64) * .35, num(c.labelSize, 64), c.labelColor ?? 'ink', 700, 'center');
  },
  icon(p, c, { num }) { drawIcon(p, c.shape, num(c.x), num(c.y), num(c.size, 80), c.color ?? 'red', num(c.rotation, 0)); },
  bubble(p, c, { num, str }) {
    const ctx = p.ctx, x = num(c.x), y = num(c.y), w = num(c.w), size = num(c.size, 40), pad = size * .6, text = str(c.text);
    ctx.font = `${c.weight ?? 600} ${size}px ${p.font}`;
    const lines = []; let line = '';
    for (const word of text.split(/\s+/)) { const trial = line ? `${line} ${word}` : word; if (ctx.measureText(trial).width > w - pad * 2 && line) { lines.push(line); line = word; } else line = trial; }
    lines.push(line);
    const h = pad * 2 + lines.length * size * 1.25 - size * .25, tx = num(c.tailX, x + w * .25);
    p.card(x, y, w, h, size * .7, c.fill ?? 'white');
    ctx.beginPath(); ctx.moveTo(tx - 22, y + h - 2); ctx.lineTo(tx + num(c.tailDx, -10), y + h + 42); ctx.lineTo(tx + 22, y + h - 2); ctx.closePath(); ctx.fillStyle = p.color(c.fill ?? 'white'); ctx.fill();
    lines.forEach((s, i) => p.text(s, x + w / 2, y + pad + size * .85 + i * size * 1.25, size, c.color ?? 'ink', c.weight ?? 600, 'center'));
  },
  character(p, c, { num }, env) {
    const def = env.characters[c.ref];
    if (!def) throw new StudioError('COMPONENT_CHARACTER', `Unknown character "${c.ref}"`);
    drawCharacter(p, def.appearance ?? {}, { x: num(c.x), y: num(c.y), s: num(c.scale, 1) * 100, mood: c.mood ?? 'happy', facing: num(c.facing, 1), wave: num(c.wave, 0), blink: num(c.blink, 0) });
  },
  image(p, c, { num }, env) {
    const img = env.image(c.src);
    p.ctx.drawImage(img, num(c.x), num(c.y), num(c.w, img.width), num(c.h, img.height));
  },
  group(p, c, { num }, env, scope) {
    const ctx = p.ctx; ctx.save();
    ctx.translate(num(c.x, 0), num(c.y, 0));
    if (c.rotate !== undefined) ctx.rotate(num(c.rotate));
    if (c.scale !== undefined) { const s = num(c.scale); ctx.scale(s, s); }
    drawComponents(p, c.components, scope, env);
    ctx.restore();
  },
  // Frame chrome helpers.
  sceneCounter(p, c, { num }, env, scope) { p.text(`${String(scope.sceneIndex + 1).padStart(2, '0')} / ${String(env.scenes.length).padStart(2, '0')}`, num(c.x), num(c.y), num(c.size, 24), c.color ?? 'muted', c.weight ?? 700); },
  sceneName(p, c, { num }, env, scope) { const s = env.scenes[scope.sceneIndex].name ?? ''; p.text(c.upper ? s.toUpperCase() : s, num(c.x), num(c.y), num(c.size, 23), c.color ?? 'muted', c.weight ?? 400); },
  sceneProgress(p, c, { num }, env, scope) {
    env.scenes.forEach((s, j) => {
      const x = num(c.x) + j * num(c.step); p.round(x, num(c.y), num(c.w), num(c.h, 5), num(c.r, 2), c.track ?? '#D3CDC2');
      const amount = clamp((scope.T - s.start) / (s.end - s.start)); if (amount) p.round(x, num(c.y), num(c.w) * amount, num(c.h, 5), num(c.r, 2), c.fill ?? 'red');
    });
  },
};

function drawIcon(p, shape, x, y, size, color, rotation) {
  const ctx = p.ctx, s = size / 2; ctx.save(); ctx.translate(x, y); if (rotation) ctx.rotate(rotation);
  ctx.fillStyle = p.color(color); ctx.strokeStyle = p.color(color); ctx.lineWidth = Math.max(3, size * .06); ctx.lineCap = 'round';
  ctx.beginPath();
  switch (shape) {
    case 'heart': ctx.moveTo(0, s * .9); ctx.bezierCurveTo(-s * 1.4, -s * .1, -s * .6, -s * 1.1, 0, -s * .4); ctx.bezierCurveTo(s * .6, -s * 1.1, s * 1.4, -s * .1, 0, s * .9); ctx.fill(); break;
    case 'star': for (let i = 0; i < 10; i++) { const r = i % 2 ? s * .45 : s, a = -Math.PI / 2 + i * Math.PI / 5; i ? ctx.lineTo(r * Math.cos(a), r * Math.sin(a)) : ctx.moveTo(r * Math.cos(a), r * Math.sin(a)); } ctx.closePath(); ctx.fill(); break;
    case 'coin': ctx.arc(0, 0, s, 0, Math.PI * 2); ctx.fill(); ctx.beginPath(); ctx.arc(0, 0, s * .72, 0, Math.PI * 2); ctx.strokeStyle = '#FFFFFF88'; ctx.stroke(); p.text('€', 0, s * .36, s, '#FFFFFFDD', 700, 'center'); break;
    case 'sun': ctx.arc(0, 0, s * .55, 0, Math.PI * 2); ctx.fill(); for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; ctx.beginPath(); ctx.moveTo(s * .75 * Math.cos(a), s * .75 * Math.sin(a)); ctx.lineTo(s * Math.cos(a), s * Math.sin(a)); ctx.stroke(); } break;
    case 'cloud': ctx.arc(-s * .4, s * .1, s * .4, 0, Math.PI * 2); ctx.arc(s * .1, -s * .15, s * .5, 0, Math.PI * 2); ctx.arc(s * .55, s * .15, s * .35, 0, Math.PI * 2); ctx.fill(); ctx.fillRect(-s * .4, s * .1, s * .95, s * .4); break;
    case 'check': ctx.lineWidth = size * .14; ctx.moveTo(-s * .6, 0); ctx.lineTo(-s * .15, s * .45); ctx.lineTo(s * .65, -s * .45); ctx.stroke(); break;
    case 'cross': ctx.lineWidth = size * .14; ctx.moveTo(-s * .5, -s * .5); ctx.lineTo(s * .5, s * .5); ctx.moveTo(s * .5, -s * .5); ctx.lineTo(-s * .5, s * .5); ctx.stroke(); break;
    case 'house': ctx.moveTo(-s, -s * .05); ctx.lineTo(0, -s * .9); ctx.lineTo(s, -s * .05); ctx.closePath(); ctx.fill(); ctx.fillRect(-s * .7, -s * .1, s * 1.4, s); break;
    case 'cart': ctx.fillRect(-s * .7, -s * .5, s * 1.4, s * .75); ctx.beginPath(); ctx.arc(-s * .4, s * .55, s * .17, 0, Math.PI * 2); ctx.arc(s * .4, s * .55, s * .17, 0, Math.PI * 2); ctx.fill(); ctx.beginPath(); ctx.moveTo(-s, -s * .8); ctx.lineTo(-s * .7, -s * .5); ctx.stroke(); break;
    case 'piggy': ctx.ellipse(0, 0, s, s * .72, 0, 0, Math.PI * 2); ctx.fill(); ctx.fillRect(-s * .6, s * .5, s * .25, s * .4); ctx.fillRect(s * .35, s * .5, s * .25, s * .4); ctx.beginPath(); ctx.moveTo(-s * .2, -s * .65); ctx.lineTo(0, -s * 1.0); ctx.lineTo(s * .2, -s * .65); ctx.fill(); p.round(-s * .3, -s * .45, s * .6, s * .1, 4, '#00000040'); p.dot(s * .55, -s * .15, s * .08, '#00000080'); break;
    default: throw new StudioError('COMPONENT_ICON', `Unknown icon "${shape}"`);
  }
  ctx.restore();
}

/** Friendly flat character, consistent across scenes through its appearance definition. */
function drawCharacter(p, a, { x, y, s, mood, facing, wave, blink }) {
  const ctx = p.ctx, body = p.color(a.body ?? '#E07A5F'), skin = p.color(a.skin ?? '#F2CC8F'), ink = p.color(a.ink ?? '#2B2D42'), accent = p.color(a.accent ?? '#3D405B');
  const f = facing < 0 ? -1 : 1, height = a.height ?? 1;
  ctx.save(); ctx.translate(x, y); ctx.scale(s / 100, s / 100 * height);
  ctx.fillStyle = '#00000022'; ctx.beginPath(); ctx.ellipse(0, 6, 70, 14, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = ink; ctx.beginPath(); ctx.roundRect(-34, -40, 24, 44, 10); ctx.roundRect(10, -40, 24, 44, 10); ctx.fill();
  ctx.strokeStyle = body; ctx.lineCap = 'round'; ctx.lineWidth = 18;
  ctx.beginPath(); ctx.moveTo(-50, -120); ctx.lineTo(-74, -66); ctx.stroke();
  const wa = -0.6 - wave * 1.5; ctx.beginPath(); ctx.moveTo(50, -120); ctx.lineTo(50 + 50 * Math.cos(wa + Math.PI / 2 - .3), -120 + 54 * Math.sin(wa + Math.PI / 2 - .3) * (wave ? -1 : 1)); ctx.stroke();
  ctx.fillStyle = body; ctx.beginPath(); ctx.roundRect(-55, -150, 110, 120, 48); ctx.fill();
  if (a.accessory === 'scarf') { ctx.fillStyle = accent; ctx.beginPath(); ctx.roundRect(-48, -158, 96, 24, 12); ctx.fill(); ctx.beginPath(); ctx.roundRect(18 * f - 8, -146, 22, 52, 9); ctx.fill(); }
  ctx.fillStyle = skin; ctx.beginPath(); ctx.arc(0, -205, 58, 0, Math.PI * 2); ctx.fill();
  if (a.hair) { ctx.fillStyle = p.color(a.hair); ctx.beginPath(); ctx.arc(0, -212, 60, Math.PI * 1.02, Math.PI * 1.98); ctx.closePath(); ctx.fill(); }
  if (a.accessory === 'cap') { ctx.fillStyle = accent; ctx.beginPath(); ctx.arc(0, -222, 60, Math.PI, 0); ctx.closePath(); ctx.fill(); ctx.beginPath(); ctx.roundRect(f > 0 ? 10 : -80, -228, 70, 14, 7); ctx.fill(); }
  if (a.accessory === 'bow') { ctx.fillStyle = accent; ctx.beginPath(); ctx.moveTo(30, -258); ctx.lineTo(8, -276); ctx.lineTo(8, -240); ctx.closePath(); ctx.moveTo(30, -258); ctx.lineTo(52, -276); ctx.lineTo(52, -240); ctx.closePath(); ctx.fill(); }
  const ex = 12 * f, eyeH = blink > .5 ? 2 : 9;
  ctx.fillStyle = ink; ctx.beginPath(); ctx.ellipse(-20 + ex, -210, 7, eyeH, 0, 0, Math.PI * 2); ctx.ellipse(20 + ex, -210, 7, eyeH, 0, 0, Math.PI * 2); ctx.fill();
  if (a.accessory === 'glasses') { ctx.strokeStyle = accent; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(-20 + ex, -210, 16, 0, Math.PI * 2); ctx.moveTo(36 + ex, -210); ctx.arc(20 + ex, -210, 16, 0, Math.PI * 2); ctx.moveTo(-4 + ex, -210); ctx.lineTo(4 + ex, -210); ctx.stroke(); }
  ctx.fillStyle = '#FF6B6B44'; ctx.beginPath(); ctx.arc(-34 + ex, -188, 9, 0, Math.PI * 2); ctx.arc(34 + ex, -188, 9, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = ink; ctx.lineWidth = 5; ctx.lineCap = 'round'; ctx.beginPath();
  if (mood === 'happy') ctx.arc(ex, -192, 16, .15 * Math.PI, .85 * Math.PI);
  else if (mood === 'sad') ctx.arc(ex, -172, 14, 1.2 * Math.PI, 1.8 * Math.PI);
  else if (mood === 'surprised') { ctx.ellipse(ex, -184, 8, 11, 0, 0, Math.PI * 2); }
  else { ctx.moveTo(-12 + ex, -184); ctx.lineTo(12 + ex, -184); }
  ctx.stroke();
  ctx.restore();
}

function drawComponents(p, list, scope, env) {
  for (const c of list ?? []) {
    const draw = COMPONENTS[c.type];
    if (!draw) throw new StudioError('COMPONENT_UNKNOWN', `Unknown component type "${c.type}"`, { hint: `Available: ${Object.keys(COMPONENTS).join(', ')}` });
    const e = makeEval(scope, env);
    if (c.opacity !== undefined) {
      const o = clamp(e.num(c.opacity));
      if (o <= 0) continue;
      p.ctx.save(); p.ctx.globalAlpha *= o; draw(p, c, e, env, scope); p.ctx.restore();
    } else draw(p, c, e, env, scope);
  }
}

/** Evaluates scene vars in declaration order so later vars can use earlier ones. */
function sceneScope(base, vars = {}) {
  const scope = { ...base };
  for (const [name, expr] of Object.entries(vars)) scope[name] = evaluate(expr, scope);
  return scope;
}

module.exports = { COMPONENTS, drawComponents, sceneScope, formatValue };
