'use strict';
/**
 * Tiny, safe arithmetic expression language for animated project values,
 * e.g. "1670*ease(t/2.5)". No property access, no assignment, no eval:
 * only numbers, whitelisted variables and whitelisted pure functions.
 */
const { StudioError } = require('./errors');

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const FUNCTIONS = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, atan2: Math.atan2, abs: Math.abs, sqrt: Math.sqrt, pow: Math.pow, exp: Math.exp,
  min: Math.min, max: Math.max, floor: Math.floor, ceil: Math.ceil, round: Math.round, sign: Math.sign,
  clamp,
  ease: t => { t = clamp(t); return t * t * (3 - 2 * t); },
  lerp: (a, b, k) => a + (b - a) * k,
  pulse: (t, period = 1) => 0.5 - 0.5 * Math.cos(2 * Math.PI * t / period),
};
const CONSTANTS = { PI: Math.PI };

function tokenize(src) {
  const tokens = [], re = /\s*(?:(\d+\.?\d*(?:e[-+]?\d+)?|\.\d+(?:e[-+]?\d+)?)|([A-Za-z_][A-Za-z_0-9]*)|(\S))/gy;
  let m;
  while (re.lastIndex < src.length && (m = re.exec(src))) {
    if (m[1] !== undefined) tokens.push({ type: 'num', value: Number(m[1]) });
    else if (m[2] !== undefined) tokens.push({ type: 'id', value: m[2] });
    else if (m[3] !== undefined) {
      if (!'+-*/%(),'.includes(m[3])) throw new StudioError('EXPR_SYNTAX', `Unexpected character "${m[3]}" in expression "${src}"`);
      tokens.push({ type: 'op', value: m[3] });
    }
  }
  return tokens;
}

function parse(src) {
  const tokens = tokenize(src);
  let i = 0;
  const peek = () => tokens[i], take = () => tokens[i++];
  const expect = v => { const t = take(); if (!t || t.value !== v) throw new StudioError('EXPR_SYNTAX', `Expected "${v}" in expression "${src}"`); };
  function additive() {
    let left = multiplicative();
    while (peek()?.type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = take().value, a = left, b = multiplicative();
      left = op === '+' ? s => a(s) + b(s) : s => a(s) - b(s);
    }
    return left;
  }
  function multiplicative() {
    let left = unary();
    while (peek()?.type === 'op' && '*/%'.includes(peek().value)) {
      const op = take().value, a = left, b = unary();
      left = op === '*' ? s => a(s) * b(s) : op === '/' ? s => a(s) / b(s) : s => a(s) % b(s);
    }
    return left;
  }
  function unary() {
    if (peek()?.type === 'op' && (peek().value === '-' || peek().value === '+')) {
      const op = take().value, a = unary();
      return op === '-' ? s => -a(s) : a;
    }
    return primary();
  }
  function primary() {
    const t = take();
    if (!t) throw new StudioError('EXPR_SYNTAX', `Unexpected end of expression "${src}"`);
    if (t.type === 'num') { const v = t.value; return () => v; }
    if (t.type === 'op' && t.value === '(') { const e = additive(); expect(')'); return e; }
    if (t.type === 'id') {
      if (peek()?.value === '(') {
        take();
        const fn = Object.hasOwn(FUNCTIONS, t.value) ? FUNCTIONS[t.value] : null;
        if (!fn) throw new StudioError('EXPR_UNKNOWN_FUNCTION', `Unknown function "${t.value}" in expression "${src}"`);
        const args = [];
        if (peek()?.value !== ')') { do { args.push(additive()); } while (peek()?.value === ',' && take()); }
        expect(')');
        return s => fn(...args.map(a => a(s)));
      }
      const name = t.value;
      if (Object.hasOwn(CONSTANTS, name)) { const v = CONSTANTS[name]; return () => v; }
      return s => {
        const v = s && Object.hasOwn(s, name) ? s[name] : undefined;
        if (typeof v !== 'number') throw new StudioError('EXPR_UNKNOWN_VARIABLE', `Unknown variable "${name}" in expression "${src}"`);
        return v;
      };
    }
    throw new StudioError('EXPR_SYNTAX', `Unexpected "${t.value}" in expression "${src}"`);
  }
  const fn = additive();
  if (i < tokens.length) throw new StudioError('EXPR_SYNTAX', `Unexpected "${tokens[i].value}" in expression "${src}"`);
  return fn;
}

const cache = new Map();
function compile(src) {
  let fn = cache.get(src);
  if (!fn) { fn = parse(String(src)); cache.set(src, fn); }
  return fn;
}

/** Numbers pass through; strings are expressions; {expr} objects too. */
function evaluate(value, scope) {
  if (typeof value === 'number') return value;
  if (typeof value === 'string') return compile(value)(scope);
  if (value && typeof value === 'object' && 'expr' in value) return compile(value.expr)(scope);
  throw new StudioError('EXPR_TYPE', `Expected a number or expression, got ${JSON.stringify(value)}`);
}

module.exports = { compile, evaluate, FUNCTIONS, clamp };
