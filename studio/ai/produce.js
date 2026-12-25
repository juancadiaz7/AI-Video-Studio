'use strict';
/**
 * Automatic production of a complete narrated "curiosidades" video from a topic (one command).
 *
 * Scene-driven and narration-aligned: the script is split into 15-20 short beats (one phrase each, 2-3 s on screen).
 * Every beat owns ONE illustration that shows exactly what its phrase says, so the story can be followed without sound.
 * There is no mascot or presenter: a recurring subject only exists when the narration needs it (e.g. a historical figure).
 *
 *   topic -> storyboard plan (1 OpenAI text call: beats = narration + what must be seen + elements + emotion + camera)
 *         -> one illustration per beat (OpenAI images; quality adapted to the budget)
 *         -> projects/<id>/project.json (+ storyboard.json): one project scene per beat, so each phrase is narrated
 *            separately and its illustration appears exactly while it is spoken
 *         -> the normal workflow (TTS, timeline, captions, music, mix, animation.render, mux, quality.verify)
 *         -> final MP4 verification + produccion.json.
 *
 * Budget: the whole production is one project budget (budget.maxEur). Before anything is billed, a worst-case estimate
 * must fit; the number of beats and the quality of each illustration are then chosen to fit what is left (the choice is
 * stored, so a resumed run asks for the same images and pays nothing twice). Every call is checked again by the
 * per-call guard. Nothing is ever re-run automatically after a failure.
 */
const fs = require('fs');
const path = require('path');
const { StudioError } = require('../core/errors');
const { ROOT, ensureDir, hashValue, readJson, writeJson, writeFileAtomic, rel } = require('../core/fsx');
const { probe } = require('../core/ffmpeg');
const { getProvider } = require('../providers');
const { getStore } = require('../store');
const cost = require('../cost');
const { validateProject, loadProject, PROJECTS_DIR } = require('../project/load');
const creative = require('./creative');
const { EMOTIONS, INTONATIONS, PAUSES, MAX_EMPHASIS, normalizeDelivery } = require('../core/performance');
const { MODELS: ELEVEN_MODELS, modelCapabilities, resolveModel, looksLikeVoiceId } = require('../providers/elevenlabs');
const { animated, animationProblems, clipsRemaining, assertCanAnimate, generateClips, sourceFile, settingsOf } = require('./animated-beats');

const STATE_VERSION = 2;
const WORDS_PER_SECOND = 2.5, SCENE_PAD_SECONDS = 0.3, END_PAD_SECONDS = 0.8, CHARS_PER_WORD = 7, NOMINAL_BEATS = 18;
const MIN_SECONDS = 45, MAX_SECONDS = 60, MAX_HOOK_WORDS = 8, MIN_BEAT_WORDS = 3, MAX_BEAT_WORDS = 11, MAX_ENTITIES = 4;
const MIN_BEATS = 15, MAX_BEATS = 20, IMAGE_CONCURRENCY = 3, MIN_SHOT_TYPES = 5, MIN_CAMERAS = 3, MIN_VISUAL_WORDS = 8;
// A storyboard written by a person (--storyboard) skips the planning call; it may be longer and have more beats.
const LIMITS = {
  topic: { minSeconds: MIN_SECONDS, maxSeconds: MAX_SECONDS, minBeats: MIN_BEATS, maxBeats: MAX_BEATS },
  storyboard: { minSeconds: 30, maxSeconds: 120, minBeats: 10, maxBeats: 40 },
};
const CAMERAS = ['push-in', 'pull-out', 'pan-left', 'pan-right', 'hold'], TRANSITIONS = ['cut', 'flash', 'fade'], EFFECTS = ['none', 'glow', 'sparkles', 'dust'];
const SHOT_TYPES = ['wide', 'medium', 'close-up', 'detail', 'aerial', 'low-angle', 'top-down', 'diagram', 'over-the-shoulder', 'silhouette'];
const MOODS = {
  calm: { beat: 0.75, drums: 0.3, energyEnd: 0.55, chords: [[130.81, 164.81, 196], [110, 138.59, 164.81], [123.47, 155.56, 185], [98, 123.47, 146.83]] },
  mystery: { beat: 0.625, drums: 0.6, energyEnd: 0.7, chords: [[146.832, 174.614, 220], [116.541, 146.832, 174.614], [130.813, 174.614, 220], [130.813, 164.814, 195.998]] },
  epic: { beat: 0.5, drums: 1, energyEnd: 0.85, chords: [[146.83, 174.61, 220], [116.54, 146.83, 174.61], [130.81, 174.61, 220], [110, 138.59, 164.81]] },
  playful: { beat: 0.5, drums: 0.6, energyEnd: 0.65, chords: [[130.81, 164.81, 196], [146.83, 185, 220], [174.61, 220, 261.63], [130.81, 164.81, 196]] },
};
const EDGE_VOICES = { es: 'es-ES-AlvaroNeural', en: 'en-US-GuyNeural' };
const EDGE_VOICE = /^[a-z]{2,3}-[A-Za-z]{2,4}-[A-Za-z]+Neural$/, TAG_CHARS = 45;

const slug = (s, fallback = 'x') => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || fallback;
const words = s => String(s ?? '').trim().split(/\s+/).filter(Boolean).length;
const fwd = p => p.split(path.sep).join('/');
const eur = n => `€${n.toFixed(4)}`;
const clamp01 = v => Math.min(1, Math.max(0, Number.isFinite(+v) ? +v : 0.5));
const beatId = i => `escena-${String(i + 1).padStart(2, '0')}`;

/* ------------------------------------------------------------ plan schema */

const str = (description, extra = {}) => ({ type: 'string', description, ...extra });
const arr = (items, extra = {}) => ({ type: 'array', items, ...extra });
const obj = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const PLAN_SCHEMA = obj({
  title: str('Catchy video title'),
  musicMood: str('Background music mood', { enum: Object.keys(MOODS) }),
  style: obj({
    look: str('One shared art direction for ALL illustrations: line, shading, texture, level of detail, lighting, historical or scientific setting'),
    palette: arr(str('Hex colour'), { description: '4-6 hex colours shared by all illustrations' }),
  }),
  entities: arr(obj({ id: str('Slug id'), description: str('Exact look, so it is drawn identically every time') }), { description: `Subjects that must look the same in several beats (a historical figure, an object...). At most ${MAX_ENTITIES}. NEVER a mascot or presenter.` }),
  beats: arr(obj({
    narration: str(`Exactly what the narrator says during this beat: one short phrase of ${MIN_BEAT_WORDS + 1}-8 words`),
    seconds: { type: 'number', description: 'Estimated seconds on screen (2-3.5)' },
    shotType: str('Composition / perspective of the illustration', { enum: SHOT_TYPES }),
    visual: str('What the viewer must SEE at this moment: concrete subject, action, setting and context that illustrate the phrase literally'),
    elements: arr(str('Concrete object, person, place or action that must appear'), { description: '2-5 elements named or implied by the narration' }),
    emotion: str('Emotion or mood the image conveys'),
    entities: arr(str('Id of a recurring entity drawn in this beat')),
    camera: str('Camera movement over the illustration', { enum: CAMERAS }),
    focusX: { type: 'number', description: 'Horizontal position of the key element, 0 (left) to 1 (right)' },
    focusY: { type: 'number', description: 'Vertical position of the key element, 0 (top) to 1 (bottom); keep it above 0.7' },
    transition: str('Transition INTO this beat (ignored for the first): cut by default; flash for a shock, fade for a time jump', { enum: TRANSITIONS }),
    effect: str('Overlay effect', { enum: EFFECTS }),
    delivery: obj({
      emotion: str('How the narrator feels while saying this phrase', { enum: Object.keys(EMOTIONS) }),
      intonation: str('Melody of the phrase: rising for a question, falling for a firm statement, suspended to keep suspense', { enum: Object.keys(INTONATIONS) }),
      pause: str('Pause AFTER the phrase: long only before a reveal or a twist', { enum: Object.keys(PAUSES) }),
      emphasis: arr(str('One word copied exactly from "narration"'), { description: `0-${MAX_EMPHASIS} key words of the phrase to stress` }),
    }),
  })),
});
const PLAN_MAX_OUTPUT_TOKENS = 9000;
const PLAN_SYSTEM_HINT = 'Facts must be accurate; separate established facts from hypotheses with wording such as "se cree" or "podría". Never invent statistics, dates or names.';

/* ------------------------------------------------------------------- plan */

const wordRange = (seconds, beats = NOMINAL_BEATS) => {
  const target = Math.round((seconds - END_PAD_SECONDS - SCENE_PAD_SECONDS * beats) * WORDS_PER_SECOND);
  return { target, min: Math.round(target * 0.88), max: Math.round(target * 1.12) };
};
const estimateSeconds = plan => words(plan.beats.map(b => b.narration).join(' ')) / WORDS_PER_SECOND + SCENE_PAD_SECONDS * plan.beats.length + END_PAD_SECONDS;
const beatSeconds = b => words(b.narration) / WORDS_PER_SECOND + SCENE_PAD_SECONDS;

/** Normalises ids/enums coming from the model so small formatting differences are not errors. */
function normalizePlan(raw) {
  const pick = (v, allowed, fb) => (allowed.includes(v) ? v : fb);
  const plan = structuredClone(raw);
  plan.entities = (plan.entities ?? []).slice(0, MAX_ENTITIES).map(e => ({ ...e, id: slug(e.id, 'sujeto') }));
  const declared = new Set(plan.entities.map(e => e.id));
  const loud = Math.max(1, Math.floor(plan.beats.length / 4));
  let nonCut = 0;
  plan.beats = plan.beats.map((b, i) => {
    let transition = i === 0 ? 'cut' : pick(b.transition, TRANSITIONS, 'cut');
    if (transition !== 'cut' && ++nonCut > loud) transition = 'cut'; // mostly hard cuts: a new image every 2-3 s is the rhythm
    // Directions belong in "delivery": anything in brackets inside the narration would be read aloud and subtitled.
    const { delivery, ...rest } = b, narration = b.narration.replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
    return {
      ...rest, narration, ...(delivery ? { delivery: normalizeDelivery(delivery, narration) } : {}), visual: b.visual.trim(), elements: b.elements.map(e => e.trim()).filter(Boolean),
      entities: [...new Set((b.entities ?? []).map(e => slug(e)).filter(e => declared.has(e)))],
      shotType: pick(b.shotType, SHOT_TYPES, 'medium'), camera: pick(b.camera, CAMERAS, 'hold'), transition, effect: pick(b.effect, EFFECTS, 'none'),
      focusX: clamp01(b.focusX), focusY: Math.min(0.7, clamp01(b.focusY)),
    };
  });
  plan.entities = plan.entities.filter(e => plan.beats.some(b => b.entities.includes(e.id)));
  return plan;
}

/** Returns a list of problems; an empty list means the plan can be produced. */
function checkPlan(plan, { seconds, beatRange = { min: MIN_BEATS, max: MAX_BEATS }, limits = LIMITS.topic, written = false }) {
  const problems = [], n = plan.beats.length;
  if (n < beatRange.min || n > beatRange.max) problems.push(`it has ${n} beats; it must have between ${beatRange.min} and ${beatRange.max}`);
  // A written script sets its own length: only the duration window applies, not the word target of a requested --seconds.
  const { min, max } = wordRange(seconds, n), total = words(plan.beats.map(b => b.narration).join(' '));
  if (!written && (total < min || total > max)) problems.push(`the narration has ${total} words; it must have between ${min} and ${max}`);
  const dur = estimateSeconds(plan);
  if (dur < limits.minSeconds - 1 || dur > limits.maxSeconds - 1) problems.push(`the estimated duration is ${dur.toFixed(0)} s; it must be ${limits.minSeconds}-${limits.maxSeconds - 1} s`);
  const hook = words(plan.beats[0]?.narration);
  if (hook > MAX_HOOK_WORDS) problems.push(`the hook (first beat) has ${hook} words; at most ${MAX_HOOK_WORDS} so it fits in 3 seconds`);
  const seen = new Set();
  plan.beats.forEach((b, i) => {
    const at = `beat ${i + 1}`, w = words(b.narration);
    if (w < MIN_BEAT_WORDS || w > MAX_BEAT_WORDS) problems.push(`${at} narrates ${w} words; each beat needs ${MIN_BEAT_WORDS}-${MAX_BEAT_WORDS} so the image changes every 2-3 s`);
    if (words(b.visual) < MIN_VISUAL_WORDS) problems.push(`${at} does not describe what must be seen (at least ${MIN_VISUAL_WORDS} words)`);
    if (b.elements.length < 2) problems.push(`${at} must list at least 2 concrete elements that appear in the image`);
    const key = slug(b.visual, '');
    if (seen.has(key)) problems.push(`${at} repeats the visual of another beat`); seen.add(key);
    if (i >= 2 && b.shotType === plan.beats[i - 1].shotType && b.shotType === plan.beats[i - 2].shotType) problems.push(`beats ${i - 1}-${i + 1} use the same shot type "${b.shotType}" in a row`);
  });
  if (new Set(plan.beats.map(b => b.shotType)).size < MIN_SHOT_TYPES) problems.push(`use at least ${MIN_SHOT_TYPES} different shot types (compositions and perspectives)`);
  if (new Set(plan.beats.map(b => b.camera)).size < MIN_CAMERAS) problems.push(`use at least ${MIN_CAMERAS} different camera movements`);
  // A written (narration-first) story may be carried by a protagonist; the scene-driven rule only constrains generated curiosity plans.
  if (!written) for (const e of plan.entities) if (plan.beats.filter(b => b.entities.includes(e.id)).length > n * 0.5) problems.push(`entity "${e.id}" appears in most beats; the video must be scene-driven, not character-driven`);
  return problems;
}

function planPrompt({ topic, language, seconds, beatRange, problems }) {
  const { min, max } = wordRange(seconds, Math.round((beatRange.min + beatRange.max) / 2));
  return [
    `Write and storyboard a vertical short-form video (TikTok / YouTube Shorts) of curiosities, professional cartoon 2D style, about this topic: "${topic}".`,
    `Narration language: ${language}. About ${seconds} seconds, ${min}-${max} words in total, split into ${beatRange.min}-${beatRange.max} BEATS. A beat is one short phrase (${MIN_BEAT_WORDS + 1}-8 words, 2-3 seconds) and each beat gets its own illustration, so the picture changes every 2-3 seconds.`,
    `Beat 1 is the hook: a shocking question or claim of at most ${MAX_HOOK_WORDS} words, no greeting. Then escalate with one surprising fact at a time. The last beat is a surprising twist that ends with a question that invites comments. Together the beats must read as one fluent narration.`,
    PLAN_SYSTEM_HINT,
    'ILLUSTRATIONS ARE SCENE-DRIVEN: for each beat, "visual" must literally show what the phrase says: the action, object, process, historical figure or place it names, in a concrete setting. A viewer watching without sound must be able to follow the story. Never use a generic, decorative or unrelated image, and never a presenter or mascot.',
    'Give each beat 2-5 concrete "elements" that must appear. Vary composition and perspective (wide, close-up, detail, aerial, low-angle, top-down, diagram, silhouette...), subjects, objects and settings; never repeat a picture. Use at most 2 consecutive beats with the same camera movement. Put the key element where focusX/focusY say so (the camera moves towards it) and keep important things away from the bottom 25% of the picture, where subtitles go.',
    'Use "entities" only for a subject that must look identical in several beats because the narration needs it (e.g. a named historical person). Most beats should have none.',
    'Use "cut" for almost every transition; "flash" only for a real shock and "fade" only for a jump in time.',
    `PERFORMANCE: for each beat, "delivery" directs how the narrator says it. One continuous narrator: emotions change gradually between neighbouring beats, never at random. Build suspense before reveals (suspenseful/mysterious, intonation suspended, a long pause right before the reveal), mark surprises (amazed/surprised), questions rise, firm facts fall. Pauses are short or none in most beats so the narration stays fluent. "emphasis" lists 0-${MAX_EMPHASIS} words copied exactly from that beat's narration. Never write directions, brackets, tags or stage notes inside "narration": it is also the subtitle.`,
    ...(problems?.length ? [`Your previous plan was rejected because: ${problems.join('; ')}. Fix all of this.`] : []),
  ].join('\n');
}

/**
 * Reads a storyboard written by a person: the same shape as the planning call's answer (PLAN_SCHEMA). Every field the
 * model must return is required here too, so the rest of the pipeline cannot tell both apart.
 */
function isCatalogStoryboard(file) {
  try { return JSON.parse(fs.readFileSync(path.resolve(file), 'utf8')).kind === 'plotrush-catalog'; } catch { return false; }
}

function loadStoryboard(file) {
  const abs = path.resolve(file);
  if (!fs.existsSync(abs)) throw new StudioError('PRODUCE_STORYBOARD_INVALID', `Storyboard ${file} does not exist.`);
  let raw;
  try { raw = JSON.parse(fs.readFileSync(abs, 'utf8')); } catch (e) { throw new StudioError('PRODUCE_STORYBOARD_INVALID', `Storyboard ${file} is not valid JSON: ${e.message}`); }
  const problems = [];
  const need = (value, schema, at) => {
    if (schema.type === 'object') {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return problems.push(`${at} must be an object`);
      for (const k of schema.required ?? []) if (value[k] === undefined) problems.push(`${at}.${k} is missing`); else need(value[k], schema.properties[k], `${at}.${k}`);
    } else if (schema.type === 'array') {
      if (!Array.isArray(value)) return problems.push(`${at} must be an array`);
      value.forEach((v, i) => need(v, schema.items, `${at}[${i}]`));
    } else if (schema.type === 'number') { if (!Number.isFinite(value)) problems.push(`${at} must be a number`); }
    else if (typeof value !== 'string' || !value.trim()) problems.push(`${at} must be a non-empty string`);
    else if (schema.enum && !schema.enum.includes(value)) problems.push(`${at} must be one of: ${schema.enum.join(', ')}`);
  };
  need(raw, PLAN_SCHEMA, 'storyboard');
  if (problems.length) throw new StudioError('PRODUCE_STORYBOARD_INVALID', `Storyboard ${file} is invalid:\n  - ${problems.slice(0, 30).join('\n  - ')}`);
  return raw;
}

async function planVideo(session, opts) {
  let problems;
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await session.text('produce.plan', 'video_plan', planPrompt({ ...opts, problems }), PLAN_SCHEMA, { maxOutputTokens: PLAN_MAX_OUTPUT_TOKENS });
    const plan = normalizePlan(raw);
    problems = checkPlan(plan, opts);
    if (!problems.length) return plan;
  }
  throw new StudioError('PRODUCE_PLAN_INVALID', `The plan was rejected twice: ${problems.join('; ')}.`, { hint: 'Nothing else was billed. Try a more specific topic or run the command again to ask for a new plan.' });
}

/* ----------------------------------------------------------- illustrations */

/** One self-contained prompt per beat: shared art direction + literal content of the beat + subtitle-safe composition. */
function illustrationPrompt(plan, beat) {
  const entities = beat.entities.map(id => plan.entities.find(e => e.id === id)).filter(Boolean).map(e => `${e.id}: ${e.description}`);
  return [
    `${plan.style.illustration ?? creative.STYLE}.`, `Art direction (identical for every image of the video): ${plan.style.look}. Palette: ${plan.style.palette.join(', ')}.`,
    `Full-frame vertical 9:16 illustration of ONE moment of a narrated story. Shot: ${beat.shotType}.`,
    `It must show: ${beat.visual}.`, `Must clearly appear: ${beat.elements.join('; ')}.`,
    ...(entities.length ? [`Recurring subjects, draw them exactly like this: ${entities.join(' | ')}.`] : []),
    `Mood: ${beat.emotion}. Key element near ${Math.round(beat.focusX * 100)}% from the left and ${Math.round(beat.focusY * 100)}% from the top.`,
    'Keep the subject inside the central 70% of the width and keep the bottom 25% simple (subtitles). Readable at a glance on a phone. No text, letters, numbers, logos or watermarks.',
  ].join(' ');
}

const textClip = beat => beat.animate?.provider === 'higgsfield' && getProvider('video', 'higgsfield').model(settingsOf(beat.animate).model).mode === 'text';
const localAsset = beat => beat.animate?.provider === 'graphics' ? beat.animate.source : beat.animate?.image;
const needsImage = beat => !textClip(beat) && !localAsset(beat) && !beat.animate?.clip;
const imageProviderOf = beat => beat.animate?.imageProvider ?? 'openai-image';

/** A moving clip is directed from the beat's visual prompt, not an OpenAI still-image prompt. */
function videoPrompt(plan, beat) {
  const entities = beat.entities.map(id => plan.entities.find(e => e.id === id)).filter(Boolean).map(e => `${e.id}: ${e.description}`);
  return [
    `${plan.style.look}.`, `Palette: ${plan.style.palette.join(', ')}.`,
    `Vertical 9:16 cinematic video, ${beat.shotType} shot. ${beat.visual}.`,
    `Visible elements: ${beat.elements.join('; ')}.`,
    ...(entities.length ? [`Recurring characters: ${entities.join(' | ')}.`] : []),
    ...(beat.animate.motion?.trim() ? [beat.animate.motion.trim()] : []),
    'Continuous physical motion and camera movement. Keep the lower quarter clear for subtitles. No text, logos or watermarks.',
  ].join(' ');
}

/**
 * Chooses a quality per illustration so the total fits `available` (upper-bound prices): everything at the cheapest
 * quality, then the best quality for the hook, the final twist and the rest in order while money is left.
 */
function allocateQuality(n, available, price) {
  if (n * price.low > available) return null;
  const spare = price.medium > price.low ? Math.floor((available - n * price.low) / (price.medium - price.low)) : n;
  const order = [0, n - 1, ...Array.from({ length: Math.max(0, n - 2) }, (_, i) => i + 1)].filter((v, i, a) => a.indexOf(v) === i);
  const best = new Set(order.slice(0, Math.min(n, spare)));
  return Array.from({ length: n }, (_, i) => (best.has(i) ? 'medium' : 'low'));
}

async function pool(items, size, fn) {
  let next = 0, failure = null;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (!failure && next < items.length) { const i = next++; try { await fn(items[i], i); } catch (e) { failure ??= e; } }
  }));
  if (failure) throw failure;
}

/* --------------------------------------------------------------- estimates */

const imagePrice = (providerId = 'openai-image') => {
  if (providerId === 'placeholder') return { low: 0, medium: 0 };
  const p = getProvider('image', providerId), at = quality => p.estimate(1, { quality, size: '1024x1536', promptChars: 1500 }).eur;
  if (typeof p.requestOf !== 'function' || typeof p.image !== 'function' || typeof p.isCached !== 'function' && typeof p.cacheDir !== 'function') throw new StudioError('PROVIDER_NOT_CONFIGURED', `Image provider ${providerId} is not integrated for beat illustrations.`);
  const price = { low: at('low'), medium: at('medium') };
  if (price.low == null || price.medium == null) throw new StudioError('BUDGET_UNKNOWN_COST', `The image price for ${providerId} is not configured.`);
  return price;
};
const beatImagePrices = plan => plan.beats.map(beat => needsImage(beat) ? imagePrice(imageProviderOf(beat)) : { low: 0, medium: 0 });
function allocateBeatQuality(plan, available, prices) {
  const low = prices.reduce((sum, p) => sum + p.low, 0);
  if (low > available + 1e-9) return null;
  const order = [0, plan.beats.length - 1, ...plan.beats.map((_, i) => i)].filter((v, i, a) => a.indexOf(v) === i);
  const qualities = plan.beats.map((beat, i) => needsImage(beat) ? 'low' : null);
  let spare = available - low;
  for (const i of order) {
    if (!qualities[i]) continue;
    const difference = prices[i].medium - prices[i].low;
    if (difference <= spare + 1e-9) { qualities[i] = 'medium'; spare -= difference; }
  }
  return qualities;
}
const textCost = () => {
  const e = getProvider('llm', 'openai-text').estimate({ system: '', prompt: 'x'.repeat(4500), schema: PLAN_SCHEMA, maxOutputTokens: PLAN_MAX_OUTPUT_TOKENS }).eur;
  if (e == null) throw new StudioError('BUDGET_UNKNOWN_COST', 'The text price is not configured.', { hint: 'Add "openai-text" prices to studio.config.json "pricing".' });
  return e;
};
const ttsCost = (engine, chars) => {
  if (engine !== 'elevenlabs') return 0;
  const e = getProvider('tts', 'elevenlabs').estimate(chars).eur;
  if (e == null) throw new StudioError('BUDGET_UNKNOWN_COST', 'The ElevenLabs price is not configured.', { hint: 'Add "elevenlabs" to studio.config.json "pricing".' });
  return e;
};

function assertFits(parts, available, budget, projectId, shorten = 'shorten --seconds') {
  const total = Object.values(parts).reduce((s, v) => s + v, 0);
  if (total > available) throw new StudioError('BUDGET_PRODUCTION_EXCEEDED', `Producing ${projectId} needs about ${eur(total)} (${Object.entries(parts).map(([k, v]) => `${k} ${eur(v)}`).join(', ')}) but only ${eur(Math.max(0, available))} of the €${budget} budget remain.`, { hint: `Raise --budget or ${shorten}. Nothing was billed.` });
  return total;
}

/* ----------------------------------------------------------------- project */

const imageFile = (projectId, i) => path.join(ROOT, '.studio', 'ai', projectId, `${beatId(i)}.scene.png`);
const clipFile = (projectId, i) => path.join(ROOT, '.studio', 'ai', projectId, `${beatId(i)}.clip.mp4`);
const clipOptions = (plan, id) => ({ promptForBeat: beat => videoPrompt(plan, beat), illustration: i => localAsset(plan.beats[i]) ? sourceFile(localAsset(plan.beats[i])) : imageFile(id, i) });

function buildProjectSpec({ id, topic, plan, budget, seconds, language, tts, voice, voiceModel }) {
  const projectDir = path.join(PROJECTS_DIR, id), lang = language.slice(0, 2), mood = MOODS[plan.musicMood] ?? MOODS.mystery;
  const relTo = f => fwd(path.relative(projectDir, f));
  // Plans written before performance direction existed have no delivery: their spec (and cached narration) stays identical.
  const directed = plan.beats.some(b => b.delivery);
  const narrationTts = tts === 'edge'
    ? { engine: 'edge', voice: voice ?? EDGE_VOICES[lang] ?? EDGE_VOICES.es, rate: 1, fit: 'natural', leadIn: 0.1, tail: 0.2 }
    : { engine: 'elevenlabs', ...(voice ? { voiceId: voice } : {}), ...(voiceModel ? { modelId: voiceModel } : {}), rate: 1, fit: 'natural', leadIn: 0.1, tail: 0.2, ...(directed ? { performance: { continuity: true } } : {}) };
  // New directed scripts use a single take. Existing projects/cache records are never migrated.
  if (directed) Object.assign(narrationTts, { mode: 'continuous', leadIn: 0.08, tail: 0.12 });
  return {
    schemaVersion: 1, id, title: plan.title, topic, audience: 'Público general en TikTok y YouTube Shorts', language,
    targetDuration: seconds, platforms: ['tiktok', 'youtube-shorts'], format: { width: 1080, height: 1920, fps: 30 },
    style: { name: 'cartoon-2d-vectorial', font: 'Arial', palette: { ink: '#2B2D42', white: '#FFFFFF' }, background: { type: 'gradient', stops: ['#A2D2FF', '#FFF1E6'] } },
    budget: { maxEur: budget },
    narration: { provider: 'tts', tts: narrationTts },
    timing: { mode: 'narration', minSceneDuration: 1.5, endPadding: END_PAD_SECONDS },
    scenes: plan.beats.map((b, i) => ({ id: beatId(i), name: `Escena ${i + 1}`, narration: { text: b.narration, ...(b.delivery ? { delivery: b.delivery } : {}) } })),
    production: {
      engine: 'layers', characters: {}, ...(directed ? { visualProfile: 'minimal-cartoon-v1' } : {}),
      backgrounds: Object.fromEntries(plan.beats.map((b, i) => [beatId(i), relTo(localAsset(b) ? sourceFile(localAsset(b)) : imageFile(id, i))])),
      shots: plan.beats.map((b, i) => ({ scene: beatId(i), background: beatId(i), ...(b.animate ? { clip: relTo(clipFile(id, i)) } : {}), focus: { x: b.focusX, y: b.focusY }, camera: b.camera, transition: b.transition, effect: b.effect })),
    },
    captions: { mode: directed ? 'dynamic' : 'karaoke', maxLines: 2, groupSize: 3, uppercase: false, style: { font: 'Arial', size: 66, color: '#FFFFFF', highlight: '#66D9CC', outlineColor: '#2B2D42', bold: true, outline: 5, shadow: 0, alignment: 2, marginL: 90, marginR: 90, marginV: 430 } },
    music: { generator: 'procedural', seed: parseInt(hashValue(id).slice(0, 6), 16) % 1000, beat: mood.beat, chords: mood.chords, energyEnd: mood.energyEnd, drums: mood.drums, fadeIn: 0.5, fadeOut: 3 },
    mix: { mode: 'sidechain', musicVolume: 0.4, loudnorm: true, fadeOut: 1.5 },
    export: { filename: `${id}.mp4`, crf: 20, preset: 'fast', audioBitrate: '160k', reviewFrames: [{ time: 1, label: 'gancho' }, { time: Math.round(seconds / 2), label: 'medio' }] },
    verify: { voice: true, minCorrelation: 0.5, minMeanDb: -40 },
  };
}

/** Editable storyboard: per beat what is said, what is seen, which elements, the emotion and the time on screen. */
function buildStoryboard({ id, plan, qualities, timeline }) {
  const real = Object.fromEntries((timeline?.scenes ?? []).map(s => [s.id, s]));
  return {
    id, title: plan.title, style: plan.style, entities: plan.entities, estimatedSeconds: +estimateSeconds(plan).toFixed(1), ...(timeline ? { seconds: +timeline.duration.toFixed(2) } : {}),
    beats: plan.beats.map((b, i) => {
      const t = real[beatId(i)];
      return {
        scene: beatId(i), says: b.narration, ...(b.delivery ? { delivery: b.delivery } : {}), shows: b.visual, elements: b.elements, emotion: b.emotion, shotType: b.shotType, entities: b.entities,
        camera: b.camera, transition: b.transition, effect: b.effect, quality: qualities?.[i] ?? null, illustration: textClip(b) ? null : rel(localAsset(b) ? sourceFile(localAsset(b)) : imageFile(id, i)),
        ...(b.animate ? { animate: b.animate, clip: rel(clipFile(id, i)) } : {}),
        estimatedSeconds: +beatSeconds(b).toFixed(2), ...(t ? { start: +t.start.toFixed(2), end: +t.end.toFixed(2), seconds: +(t.end - t.start).toFixed(2) } : {}),
      };
    }),
  };
}

/* ------------------------------------------------------------ verification */

function verifyOutput(project, file, limits = LIMITS.topic) {
  const info = probe(file), v = info.streams.find(s => s.codec_type === 'video'), a = info.streams.find(s => s.codec_type === 'audio'), problems = [];
  const duration = +info.format.duration;
  if (!v || !a) problems.push('the MP4 must contain one video and one audio stream');
  if (v && (+v.width !== project.format.width || +v.height !== project.format.height)) problems.push(`resolution ${v.width}x${v.height}`);
  if (!(duration >= limits.minSeconds && duration < limits.maxSeconds)) problems.push(`duration ${duration.toFixed(2)} s is outside ${limits.minSeconds}-${limits.maxSeconds} s`);
  const qa = path.join(project.export.dir, 'comprobacion.json');
  if (!fs.existsSync(qa) || readJson(qa).passed !== true) problems.push('comprobacion.json is missing or did not pass');
  return { passed: problems.length === 0, problems, duration, width: v && +v.width, height: v && +v.height, fps: v?.r_frame_rate, size: +info.format.size };
}

/* -------------------------------------------------------------------- main */

/** Prices a written storyboard without writing anything: the project is built in a temporary folder only to price its narration. */
function dryRunStoryboard({ o, id, topic, plan, budget, seconds, language, tts, voice, voiceModel, price, available, clips = 0, log }) {
  const spec = buildProjectSpec({ id, topic, plan, budget, seconds, language, tts, voice, voiceModel });
  const problems = validateProject(spec);
  if (problems.length) throw new StudioError('PRODUCE_PROJECT_INVALID', `The generated project is invalid:\n  - ${problems.join('\n  - ')}`);
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'produce-dry-'));
  let narration;
  try {
    fs.writeFileSync(path.join(tmp, 'project.json'), JSON.stringify(spec));
    narration = require('../steps').STEP_MAP['tts.synthesize'].estimate({ project: loadProject(path.join(tmp, 'project.json')) }).eur ?? 0;
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  const prices = beatImagePrices(plan), qualities = allocateBeatQuality(plan, available - narration - clips, prices);
  if (!qualities) throw new StudioError('BUDGET_PRODUCTION_EXCEEDED', `The required illustrations, narration (${eur(narration)}) and animated clips (${eur(clips)}) do not fit in the remaining ${eur(Math.max(0, available))}.`, { hint: 'Raise --budget. Nothing was billed.' });
  if (o.only?.some(n => n > plan.beats.length)) throw new StudioError('PRODUCE_USAGE', `--only refers to beats beyond ${plan.beats.length}.`);
  const todo = plan.beats.map((b, i) => i).filter(i => needsImage(plan.beats[i]) && (!o.only || o.only.includes(i + 1)));
  const parts = { images: todo.reduce((s, i) => s + prices[i][qualities[i]], 0), narration: o.only ? 0 : narration, ...(clips ? { clips: o.only || o.planOnly ? 0 : clips } : {}) };
  const total = parts.images + parts.narration + (parts.clips ?? 0), medium = qualities.filter(q => q === 'medium').length;
  log(`Plan: "${plan.title}" · ${plan.beats.length} illustrated beats · ~${estimateSeconds(plan).toFixed(0)} s · mood ${plan.musicMood}`);
  log(`Would pay: ${eur(total)} (${todo.length} illustration(s); qualities ${medium} medium + ${qualities.filter(q => q === 'low').length} low${o.only ? `, beats ${o.only.join(', ')}: ${o.only.map(n => qualities[n - 1] ?? 'clip/asset').join(', ')}` : ''}; narration ${eur(parts.narration)}${clips ? `; ${animated(plan).length} Higgsfield clip(s) ${eur(parts.clips)}` : ''}).`);
  return { dryRun: true, id, plan, qualities, estimateEur: total, parts, budget };
}

/**
 * @param {{topic?:string, storyboard?:string, only?:number[], id?:string, budget?:number, seconds?:number, language?:string, tts?:'elevenlabs'|'edge',
 *   voice?:string, voiceModel?:string, allowSpend?:boolean, dryRun?:boolean, planOnly?:boolean, offline?:boolean, log?:Function, store?:object}} o
 *   storyboard: a plan written by a person (same shape as PLAN_SCHEMA); no planning call, longer videos allowed.
 *   only: 1-based beats whose illustrations are rendered now (a style test); nothing else runs.
 */
async function produce(o) {
  if (o.document) return require('../editorial/markdown-produce').produceDocument(o);
  if (o.storyboard && isCatalogStoryboard(o.storyboard)) return require('../catalog/produce').produceCatalog(o);
  const log = o.log ?? (() => {});
  const written = o.storyboard ? loadStoryboard(o.storyboard) : null, limits = written ? LIMITS.storyboard : LIMITS.topic;
  const topic = String(o.topic ?? written?.title ?? '').trim();
  if (topic.length < 8) throw new StudioError('PRODUCE_USAGE', 'A topic of at least 8 characters is required.', { hint: 'node studio/cli.js produce "Por qué el cielo es azul" --budget 1 --allow-spend' });
  if (written && o.seconds != null) throw new StudioError('PRODUCE_USAGE', '--seconds does not apply with --storyboard: the written narration sets the length.');
  const id = o.id ?? slug(topic, 'video'), budget = o.budget ?? 1, language = o.language ?? 'es-ES', tts = o.tts ?? 'elevenlabs';
  let seconds = o.seconds ?? 52, writtenPlan = null;
  if (written) {
    writtenPlan = normalizePlan(written);
    seconds = Math.round(estimateSeconds(writtenPlan));
    const problems = [...checkPlan(writtenPlan, { seconds, beatRange: { min: limits.minBeats, max: limits.maxBeats }, limits, written: true }), ...animationProblems(writtenPlan)];
    if (problems.length) throw new StudioError('PRODUCE_STORYBOARD_INVALID', `Storyboard ${o.storyboard} cannot be produced:\n  - ${problems.join('\n  - ')}`, { hint: 'Fix the storyboard file. Nothing was billed.' });
  }
  if (!/^[a-z0-9][a-z0-9-]{1,63}$/.test(id)) throw new StudioError('PRODUCE_USAGE', `Invalid project id "${id}".`, { hint: 'Use lowercase letters, digits and hyphens (2-64 characters).' });
  if (!(budget > 0)) throw new StudioError('PRODUCE_USAGE', '--budget must be a positive number of euros.');
  if (!written && !(seconds >= MIN_SECONDS + 1 && seconds <= MAX_SECONDS - 2)) throw new StudioError('PRODUCE_USAGE', `--seconds must be between ${MIN_SECONDS + 1} and ${MAX_SECONDS - 2}.`);
  if (o.only != null && (!Array.isArray(o.only) || !o.only.length || !o.only.every(n => Number.isInteger(n) && n >= 1 && n <= limits.maxBeats))) throw new StudioError('PRODUCE_USAGE', `--only must list beat numbers (1-${limits.maxBeats}) separated by commas.`, { hint: 'For example --only=2,9,17' });
  if (!['elevenlabs', 'edge'].includes(tts)) throw new StudioError('PRODUCE_USAGE', '--tts must be elevenlabs or edge.');
  if (!/^[a-z]{2}(-[A-Z]{2})?$/.test(language)) throw new StudioError('PRODUCE_USAGE', '--language must look like es-ES.');
  if (o.voice != null) {
    if (tts === 'elevenlabs' && !looksLikeVoiceId(o.voice)) throw new StudioError('PRODUCE_USAGE', `--voice "${o.voice}" is not an ElevenLabs voice id.`, { hint: 'Use the id shown in ElevenLabs (e.g. --voice=851ejYcv2BoNPjrkw93G).' });
    if (tts === 'edge' && !EDGE_VOICE.test(o.voice)) throw new StudioError('PRODUCE_USAGE', `--voice "${o.voice}" is not an Edge voice name.`, { hint: 'For example --voice=es-ES-ElviraNeural.' });
  }
  if (o.voiceModel != null) {
    if (tts !== 'elevenlabs') throw new StudioError('PRODUCE_USAGE', '--voice-model only applies to --tts=elevenlabs.');
    if (!ELEVEN_MODELS[o.voiceModel]) throw new StudioError('PRODUCE_USAGE', `Unknown --voice-model "${o.voiceModel}".`, { hint: `Use one of: ${Object.keys(ELEVEN_MODELS).join(', ')}.` });
  }

  const store = o.store ?? getStore();
  // An id belongs to one production: never reuse (and overwrite) a hand-made project or the production of another topic.
  const projectFile = path.join(PROJECTS_DIR, id, 'project.json');
  if (fs.existsSync(projectFile)) {
    let raw = null;
    try { raw = readJson(projectFile); } catch { /* unreadable: treated as taken */ }
    if (!raw?.production || raw.topic !== topic) throw new StudioError('PRODUCE_ID_TAKEN', `projects/${id} already holds ${raw?.production ? `the production of "${raw.topic}"` : 'a project that was not created by produce'}; it was not modified.`, { hint: 'Choose another identifier with --id=<new-id>.' });
  }
  const stub = { id, title: topic.slice(0, 80), schemaVersion: 1, budget: { maxEur: budget } };
  const stateFile = path.join(ROOT, '.studio', 'production', id, 'state.json');
  // Motion prompts are left out of the key: changing one only regenerates its clip, never the plan or illustrations.
  const keyPlan = writtenPlan && { ...writtenPlan, beats: writtenPlan.beats.map(({ animate, ...beat }) => beat) };
  const key = hashValue(written ? { v: STATE_VERSION, topic, language, storyboard: keyPlan } : { v: STATE_VERSION, topic, language, seconds });
  const saved = fs.existsSync(stateFile) ? readJson(stateFile) : null, resumed = saved?.key === key;
  if (saved && !resumed && saved.topic && saved.topic !== topic) throw new StudioError('PRODUCE_ID_TAKEN', `.studio/production/${id} belongs to the production of "${saved.topic}"; it was not modified.`, { hint: 'Choose another identifier with --id=<new-id>.' });
  // The voice is part of the production: a resumed run without flags keeps the one it started with (same cached audio).
  const sameEngine = resumed && (saved.tts ?? 'elevenlabs') === tts;
  const voice = o.voice ?? (sameEngine ? saved.voice : undefined), voiceModel = o.voiceModel ?? (sameEngine ? saved.voiceModel : undefined);
  const voiceState = { tts, voice, voiceModel };
  if (resumed && (saved.tts !== tts || saved.voice !== voice || saved.voiceModel !== voiceModel)) writeJson(stateFile, { ...saved, ...voiceState });
  const available = () => budget - cost.spent(store, { projectId: id });
  // Audio tags (v3/v4) are billed characters too: reserve room for them before the plan exists.
  const tagChars = tts === 'elevenlabs' && modelCapabilities(voiceModel ?? resolveModel()).tags ? TAG_CHARS * (writtenPlan?.beats.length ?? MAX_BEATS) : 0;
  const narrationChars = writtenPlan ? Math.ceil(writtenPlan.beats.reduce((s, b) => s + b.narration.length + 1, 0) * 1.05) : Math.round(wordRange(seconds, MIN_BEATS).max * CHARS_PER_WORD * 1.1);
  const prices = writtenPlan ? beatImagePrices(writtenPlan) : null;
  const price = writtenPlan ? null : imagePrice(), ttsMax = ttsCost(tts, narrationChars + tagChars);
  const clips = writtenPlan ? clipsRemaining(writtenPlan, store, id, clipOptions(writtenPlan, id)) : 0;

  // Pre-flight 1: how many illustrations fit (at the cheapest quality) after the plan and the narration, before the first billed call.
  const beatRange = { min: MIN_BEATS, max: MAX_BEATS };
  if (!resumed) {
    const fixed = { plan: writtenPlan ? 0 : textCost(), narration: ttsMax, ...(clips ? { clips } : {}) };
    if (!writtenPlan) beatRange.max = Math.min(MAX_BEATS, Math.floor((available() - fixed.plan - fixed.narration) / price.low));
    const worst = { ...fixed, images: writtenPlan ? prices.reduce((sum, p) => sum + p.low, 0) : price.low * Math.max(beatRange.min, 0) };
    const total = assertFits(worst, available(), budget, id, writtenPlan ? 'shorten the storyboard' : undefined);
    if (!writtenPlan && beatRange.max < MIN_BEATS) throw new StudioError('BUDGET_PRODUCTION_EXCEEDED', `The budget only allows ${Math.max(0, beatRange.max)} illustrations; at least ${MIN_BEATS} are needed.`, { hint: 'Raise --budget. Nothing was billed.' });
    log(`Pre-flight: plan + narration${clips ? ' + clips' : ''} ${eur(total - worst.images)}; ${writtenPlan ? `${writtenPlan.beats.filter(needsImage).length} required illustration(s), ${animated(writtenPlan).length} clip beat(s)` : `up to ${beatRange.max} illustrations of €${price.low.toFixed(4)} (low) to €${price.medium.toFixed(4)} (medium) each`}.`);
    if (o.dryRun && !writtenPlan) return { dryRun: true, id, estimateEur: total, parts: worst, beats: beatRange, budget };
    if (o.dryRun) return dryRunStoryboard({ o, id, topic, plan: writtenPlan, budget, seconds, language, tts, voice, voiceModel, price, available: available(), clips, log });
  }
  if (writtenPlan && !o.dryRun && !o.only && !o.planOnly && o.allowSpend) assertCanAnimate(writtenPlan, { store, projectId: id, offline: o.offline, ...clipOptions(writtenPlan, id) });
  await store.sync?.({ projectId: id, offline: Boolean(o.offline) });
  const session = creative.createSession({ project: stub, store, allowSpend: Boolean(o.allowSpend), log, label: 'produce' });
  let plan, qualities;
  try {
    if (resumed) {
      plan = writtenPlan ?? saved.plan; qualities = writtenPlan ? null : saved.qualities;
      if (writtenPlan && !o.dryRun) for (const [i, beat] of writtenPlan.beats.entries()) {
        const previous = saved.plan?.beats?.[i];
        if (needsImage(beat) && previous && (imageProviderOf(previous) !== imageProviderOf(beat) || !needsImage(previous))) fs.rmSync(imageFile(id, i), { force: true });
      }
      log('Plan loaded from the previous run (no new text call).');
    }
    else {
      if (writtenPlan) { plan = writtenPlan; log(`Storyboard loaded from ${o.storyboard} (no planning call).`); }
      else {
        log('Planning the video...');
        plan = await planVideo(session, { topic, language, seconds, beatRange });
      }
      // A new plan must not reuse the illustrations of an older one (the provider cache makes identical prompts free).
      for (let i = 0; i < limits.maxBeats; i++) fs.rmSync(imageFile(id, i), { force: true });
      // Saved at once: if anything below fails (budget, images), the next run resumes this paid plan instead of asking again.
      writeJson(stateFile, { key, version: STATE_VERSION, topic, plan, ...voiceState });
    }
    log(`Plan: "${plan.title}" · ${plan.beats.length} illustrated beats · ~${estimateSeconds(plan).toFixed(0)} s · mood ${plan.musicMood}`);

    const spec = buildProjectSpec({ id, topic, plan, budget, seconds, language, tts, voice, voiceModel });
    const problems = validateProject(spec);
    if (problems.length) throw new StudioError('PRODUCE_PROJECT_INVALID', `The generated project is invalid:\n  - ${problems.join('\n  - ')}`);
    ensureDir(path.join(PROJECTS_DIR, id));
    writeFileAtomic(path.join(PROJECTS_DIR, id, 'project.json'), `${JSON.stringify(spec, null, 2)}\n`);
    const project = loadProject(id);
    const { STEP_MAP } = require('../steps');
    const narration = STEP_MAP['tts.synthesize'].estimate({ project }).eur ?? 0;
    const animation = clipsRemaining(plan, store, id, clipOptions(plan, id));

    // The quality of every illustration is decided once and stored: a resumed run requests the same images (cache hits).
    if (!qualities) {
      qualities = writtenPlan ? allocateBeatQuality(plan, available() - narration - animation, prices) : allocateQuality(plan.beats.length, available() - narration - animation, price);
      if (!qualities) throw new StudioError('BUDGET_PRODUCTION_EXCEEDED', `The required illustrations, narration (${eur(narration)}) and animated clips (${eur(animation)}) do not fit in the remaining ${eur(Math.max(0, available()))}.`, { hint: 'Raise --budget and run the same command again: the plan is saved and will not be billed again.' });
            writeJson(stateFile, { key, version: STATE_VERSION, topic, plan, qualities, ...voiceState });
    }
    writeJson(path.join(PROJECTS_DIR, id, 'storyboard.json'), buildStoryboard({ id, plan, qualities }));

    // Pre-flight 2: exact remainder (cached illustrations and narration are free) against what is left of the budget.
    const todo = plan.beats.map((_, i) => i).filter(i => needsImage(plan.beats[i]) && !fs.existsSync(imageFile(id, i)) && (!o.only || o.only.includes(i + 1)));
    if (o.only?.some(n => n > plan.beats.length)) throw new StudioError('PRODUCE_USAGE', `--only refers to beats beyond ${plan.beats.length}.`);
    const currentPrices = writtenPlan ? prices : plan.beats.map(() => price);
    const remaining = { images: todo.reduce((s, i) => s + currentPrices[i][qualities[i]], 0), narration, ...(animation ? { clips: animation } : {}) };
    const total = assertFits(remaining, available(), budget, id);
    const medium = qualities.filter(q => q === 'medium').length;
    log(`Still to pay: ${eur(total)} (${todo.length} illustration(s), ${medium} medium + ${qualities.filter(q => q === 'low').length} low quality; narration ${eur(narration)}${animation ? `; Higgsfield clips ${eur(animation)}` : ''}); spent so far ${eur(cost.spent(store, { projectId: id }))}.`);
    if (o.dryRun) { session.finish(); return { dryRun: true, id, plan, qualities, estimateEur: total, parts: remaining, budget }; }

    await pool(todo, IMAGE_CONCURRENCY, i => creative.renderIllustration(session, { project: stub, id: beatId(i), prompt: illustrationPrompt(plan, plan.beats[i]), quality: qualities[i], seed: i, providerId: imageProviderOf(plan.beats[i]) }));
    session.finish();
  } catch (e) { session.finish('failed', { code: e.code ?? 'ERROR', message: e.message }); await store.flush?.(); throw e; }
  await store.flush?.();
  const project = loadProject(id);
  if (o.planOnly || o.only) return { planOnly: true, id, plan, qualities, ...(o.only ? { only: o.only } : {}), ...(animated(plan).length ? { animated: animated(plan).length } : {}), projectFile: rel(project.meta.file), costEur: cost.spent(store, { projectId: id }) };

  // Narration first: its duration decides whether the video fits before the (long) render starts.
  const { runWorkflow } = require('../orchestrator');
  const flow = { allowSpend: Boolean(o.allowSpend), offline: Boolean(o.offline), log };
  await runWorkflow(project, { ...flow, targets: ['narration.sync'] });
  const timeline = readJson(path.join(project.meta.workDir, 'timeline.json'));
  writeJson(path.join(PROJECTS_DIR, id, 'storyboard.json'), buildStoryboard({ id, plan, qualities, timeline }));
  if (!(timeline.duration >= limits.minSeconds && timeline.duration < limits.maxSeconds)) {
    throw new StudioError('PRODUCE_DURATION', `The narration lasts ${timeline.duration.toFixed(1)} s; the video must last ${limits.minSeconds}-${limits.maxSeconds} s.`, { hint: `Narration audio is cached. Edit the text of projects/${id}/project.json and run "node studio/cli.js run ${id} --allow-spend": only the changed scenes are billed.` });
  }
  // Clips are paid only once the narration is known to be usable.
  if (animated(plan).length) {
    await generateClips(plan, { projectId: id, budget, allowSpend: Boolean(o.allowSpend), store, ...clipOptions(plan, id), clip: i => clipFile(id, i), log, dependencies: o.videoDependencies });
    await store.flush?.();
  }
  const res = await runWorkflow(project, flow);
  const verification = verifyOutput(project, res.output, limits);
  const summary = cost.summary(store, { projectId: id });
  const doc = { id, title: plan.title, topic, output: rel(res.output), verification, beats: plan.beats.length, illustrations: { medium: qualities.filter(q => q === 'medium').length, low: qualities.filter(q => q === 'low').length }, costEur: summary.totalEur, costByProvider: summary.byProvider, generatedAt: new Date().toISOString() };
  writeJson(path.join(project.export.dir, 'produccion.json'), doc);
  await store.flush?.();
  if (!verification.passed) throw new StudioError('PRODUCE_VERIFY', `Final verification failed: ${verification.problems.join('; ')}.`, { hint: `See ${rel(path.join(project.export.dir, 'produccion.json'))}. Nothing was re-run.` });
  return { id, output: res.output, ...doc };
}

module.exports = { produce, planVideo, textCost, buildProjectSpec, buildStoryboard, checkPlan, normalizePlan, planPrompt, illustrationPrompt, allocateQuality, estimateSeconds, wordRange, verifyOutput, loadStoryboard, PLAN_SCHEMA, MOODS, SHOT_TYPES, LIMITS, slug };
