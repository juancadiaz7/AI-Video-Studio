'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluate } = require('../studio/core/expr');
const { escapeAss, assTime, srtTime, assColor, wrapLines } = require('../studio/core/subtitles');
const { retry } = require('../studio/core/retry');
const { StudioError } = require('../studio/core/errors');
const { hashValue, stableStringify } = require('../studio/core/fsx');
const { speechIntervals } = require('../studio/steps/audio-inspect');
const { fileTimeline, ttsTimeline, sentencePhrases } = require('../studio/steps/narration-sync');
const { envelopeExpression } = require('../studio/steps/audio-mix');
const { similarity } = require('../studio/steps/asr-transcribe');
const { correlate } = require('../studio/steps/quality-verify');

test('expressions: arithmetic, functions, scope and precedence', () => {
  assert.equal(evaluate('1+2*3', {}), 7);
  assert.equal(evaluate('-2*2+10', {}), 6);
  assert.equal(evaluate('clamp(t/2)', { t: 5 }), 1);
  assert.equal(evaluate('min(t, 3)', { t: 5 }), 3);
  assert.equal(evaluate(4, {}), 4);
});

test('expressions: reject code injection and unknown names', () => {
  for (const src of ['process.exit()', 'constructor', 'constructor(1)', 'toString()', 'require("fs")', 'this', 'a;b', '`x`', 'Math.PI', 'x=1', '2^2']) {
    assert.throws(() => evaluate(src, {}), StudioError, src);
  }
  assert.throws(() => evaluate('unknownVar + 1', {}), StudioError);
});

test('ASS escaping blocks override tags and line breaks', () => {
  const escaped = escapeAss('a {\\pos(0,0)} b\nc');
  assert.ok(!/[{}\\](?!N)/.test(escaped), escaped);
  assert.equal(escaped.split('\\N').length, 2);
  assert.equal(escapeAss('¿Qué tal? 1.670 km/h'), '¿Qué tal? 1.670 km/h');
});

test('subtitle timestamps and colours', () => {
  assert.equal(assTime(3661.237), '1:01:01.23');
  assert.equal(srtTime(3661.237), '01:01:01,237');
  assert.equal(assColor('#D63B32'), '&H00323BD6');
  assert.equal(assColor('#000000', 0.5), '&H80000000');
});

test('wrapLines keeps words whole', () => {
  const lines = wrapLines('uno dos tres cuatro', 9, s => s.length);
  assert.deepEqual(lines, ['uno dos', 'tres', 'cuatro']);
});

test('stable hashing ignores key order', () => {
  assert.equal(stableStringify({ b: 1, a: [1, { d: 2, c: 3 }] }), stableStringify({ a: [1, { c: 3, d: 2 }], b: 1 }));
  assert.equal(hashValue({ x: 1, y: 2 }), hashValue({ y: 2, x: 1 }));
  assert.notEqual(hashValue({ x: 1 }), hashValue({ x: 2 }));
});

test('retry: retries only retryable errors, with bounded attempts', async () => {
  let calls = 0;
  assert.equal(await retry(async () => { if (++calls < 3) throw new StudioError('X', 'transient', { retryable: true }); return 'ok'; }, { attempts: 3, delayMs: 1 }), 'ok');
  assert.equal(calls, 3);
  calls = 0;
  await assert.rejects(retry(async () => { calls++; throw new StudioError('X', 'fatal'); }, { attempts: 5, delayMs: 1 }), /fatal/);
  assert.equal(calls, 1);
  calls = 0;
  await assert.rejects(retry(async () => { calls++; throw new StudioError('X', 'always', { retryable: true }); }, { attempts: 2, delayMs: 1 }), /always/);
  assert.equal(calls, 2);
});

test('speechIntervals: pauses split speech, trailing silence and blips are dropped', () => {
  const log = 'silence_start: 1.5\nsilence_end: 2.0\nsilence_start: 3.0\nsilence_end: 3.5\nsilence_start: 3.51\nsilence_end: 4.0\nsilence_start: 4.5\n';
  const { speech } = speechIntervals(log, 5);
  assert.deepEqual(speech, [{ start: 0, end: 1.5 }, { start: 2.0, end: 3.0 }, { start: 4.0, end: 4.5 }]);
});

const fileProject = phrases => ({ format: { fps: 24 }, narration: { analysis: { tail: 1.25 } }, scenes: phrases.map((p, i) => ({ id: `s${i}`, narration: { phrases: p } })) });

test('file narration: phrase/interval mismatch is reported, never guessed', () => {
  const inspect = { decodedDuration: 4, speech: [{ start: 0.1, end: 1 }, { start: 1.5, end: 2 }], sourceSha256: 'x' };
  assert.throws(() => fileTimeline(fileProject([['a'], ['b', 'c']]), inspect), e => e.code === 'NARRATION_SEGMENTATION');
  const t = fileTimeline(fileProject([['a'], ['b']]), inspect);
  assert.equal(t.scenes[1].start, 1.25);
  assert.equal(t.duration, Math.ceil(5.25 * 24) / 24);
});

const ttsProject = (fit, durations, tempo = { min: 0.9, max: 1.15 }) => ({
  format: { fps: 24 }, timing: { mode: fit === 'natural' ? 'narration' : 'fixed', minSceneDuration: 2, endPadding: 0 },
  narration: { tts: { fit, slot: { length: 9 }, tempo, leadIn: 0.35, tail: 0.6 } },
  scenes: durations.map((d, i) => ({ id: `s${i}`, ...(fit === 'natural' ? {} : { duration: 10 }), narration: { text: 'Hola mundo.' } })),
});
const ttsResult = durations => ({ scenes: durations.map((d, i) => ({ id: `s${i}`, duration: d, audio: 'a.mp3', words: [{ text: 'Hola', offset: 0, duration: 0.4 }, { text: 'mundo.', offset: 0.5, duration: 0.4 }] })) });

test('TTS natural fit: scenes follow the speech, frame aligned, no tempo change', () => {
  const t = ttsTimeline(ttsProject('natural', [3.1, 1]), ttsResult([3.1, 1]));
  assert.equal(t.scenes[0].tempo, 1);
  assert.equal(t.scenes[0].end, Math.ceil((0.35 + 3.1 + 0.6) * 24) / 24);
  assert.equal(t.scenes[1].end - t.scenes[1].start, 2);
  assert.equal(t.words[2].start, t.scenes[1].start + 0.35);
});

test('TTS slot fit: tempo outside the allowed range fails with a clear error', () => {
  assert.throws(() => ttsTimeline(ttsProject('slot', [12]), ttsResult([12])), e => e.code === 'TEMPO_OUT_OF_RANGE');
  const t = ttsTimeline(ttsProject('slot', [9.9]), ttsResult([9.9]));
  assert.equal(t.scenes[0].tempo, 1.1);
});

test('sentencePhrases splits on punctuation when word counts match', () => {
  const words = ['Uno', 'dos.', 'Tres', 'cuatro?'].map((text, i) => ({ text, start: i, end: i + 0.5 }));
  assert.deepEqual(sentencePhrases('Uno dos. Tres cuatro?', words, 0).map(p => [p.text, p.start, p.end]), [['Uno dos.', 0, 1.5], ['Tres cuatro?', 2, 3.5]]);
});

test('envelope expression ducks music under phrases', () => {
  const e = envelopeExpression([{ start: 1, end: 2 }], { musicBase: 0.55, duckDepth: 0.35, attack: 0.15, release: 0.35 });
  assert.equal(e, '0.55-0.35*(min(clip((t-(0.85))/0.15,0,1),clip(((2.35)-t)/0.35,0,1)))');
  assert.equal(envelopeExpression([], { musicBase: 0.4 }), '0.4');
});

test('ASR similarity is word based and accent/case insensitive', () => {
  assert.equal(similarity('La Tierra gira.', 'la tierra gira'), 1);
  assert.ok(similarity('la tierra gira', 'el sol brilla') < 0.3);
});

test('voice correlation finds the delayed copy of a signal', () => {
  const n = 40000, ref = new Float32Array(n), sig = new Float32Array(n);
  let seed = 1; for (let i = 0; i < n; i++) { seed = (seed * 16807) % 2147483647; ref[i] = seed / 2147483647 - 0.5; }
  for (let i = 0; i < n; i++) sig[i] = 0.5 * (ref[i - 40] ?? 0);
  const r = correlate(ref, sig, 0.5);
  assert.ok(r.correlation > 0.99);
  assert.equal(r.offsetSeconds, 40 / 16000);
});
