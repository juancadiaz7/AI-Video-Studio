'use strict';
/** Direction rules for contract v2. Pure and offline: they judge the structure of the direction, not its taste.
 * Every rule is generic (no subject-matter patterns); each failure names the scene and how to fix it. */
const { StudioError } = require('../core/errors');
const norm = text => String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
const NON_CONTENT = new Set(['talk']);
const INTERACTIONS = new Set(['take', 'place', 'give']);

/** Size of an object in story pixels (the 540-wide reference scaled to the video). */
function geometry(catalog, object, format) {
  const resource = catalog.data.objects[object.resource], k = format.width / 540, h = resource.height * object.scale * k;
  const width = h * (resource.surface?.widthRatio ?? resource.widthRatio ?? 1);
  const y = object.y * format.height;
  const foot = resource.anchor ? y + (1 - resource.anchor.y) * h : y + ((resource.base ?? 1) - 0.5) * h;
  return { x: object.x * format.width, y, h, w: width, resource, foot, top: resource.surface ? y + (resource.surface.top - 0.5) * h : null };
}
const surfaceTop = (g) => g.top;

function validateDirection(story, catalog, { tokens, issues }) {
  const fail = (code,message) => {
    if (!issues) throw new StudioError(code,message);
    issues.push({code,message});
  };
  const warnings = [], words = tokens(story.narration), F = story.format, shotsFlat = [];
  const covered = new Array(words.length).fill(false);
  let labelCount = 0, previousScene = null;
  for (const scene of story.scenes) {
    const at = text => `Scene ${scene.id}: ${text}`, inScene = w => w >= scene.fromWord && w < scene.toWord;
    const ids = new Map([...scene.actors.map(a => [a.id, 'actor']), ...scene.objects.map(o => [o.id, 'object']), ...scene.diagrams.map(d => [d.id, 'diagram']), ...scene.labels.map(l => [l.id, 'label'])]);
    if (ids.size !== scene.actors.length + scene.objects.length + scene.diagrams.length + scene.labels.length) fail('CATALOG_DUPLICATE', at('target ids must be unique across actors, objects, diagrams and labels.'));
    for (const copy of scene.staging?.inserts ?? []) ids.set(copy.id, 'actor');
    const objects = new Map(scene.objects.map(o => [o.id, { ...o, g: geometry(catalog, o, F) }])), floorOk = g => g.foot >= 0.55 * F.height && g.foot <= 0.76 * F.height;
    const interacted = new Set(scene.actions.filter(a => INTERACTIONS.has(a.action) && a.params.object).map(a => a.params.object));

    for (const o of objects.values()) {
      if (o.layer !== 'mid' && (interacted.has(o.id) || scene.objects.some(s => s.support === o.id))) fail('CATALOG_DEPTH', at(`${o.id} is on the ${o.layer} layer, so it cannot be held or support other objects; keep it on "mid".`));
      if (o.support === 'wall') { if (!o.g.resource.set) fail('CATALOG_COMPOSITION', at(`${o.id}: only set pieces can hang on the wall.`)); continue; }
      if (o.support === 'floor') { if (!floorOk(o.g)) fail('CATALOG_COMPOSITION', at(`${o.id} is declared on the floor but is not standing on it (bottom at ${(100 * o.g.foot / F.height).toFixed(0)}% of the height; use 55-76%).`)); continue; }
      if (o.support === 'air') {
        if (!interacted.has(o.id) && !o.metaphor) fail('CATALOG_COMPOSITION', at(`${o.id} floats without a reason. Put it on the floor or a surface, have a character take it, or explain the metaphor in "metaphor".`));
        continue;
      }
      const base = objects.get(o.support);
      if (!base || base.id === o.id) { fail('CATALOG_COMPOSITION', at(`${o.id}: support "${o.support}" is not an object of this scene.`)); continue; }
      if (!base.g.resource.surface) { fail('CATALOG_COMPOSITION', at(`${o.id}: ${base.id} (${base.resource}) has no flat surface to rest on.`)); continue; }
      if (!['floor'].includes(base.support)) fail('CATALOG_COMPOSITION', at(`${base.id} must stand on the floor to support ${o.id}.`));
      if (Math.abs(o.g.x - base.g.x) > base.g.w * 0.45) fail('CATALOG_COMPOSITION', at(`${o.id} is not above the surface of ${base.id}.`));
    }
    for (const a of scene.actors) if (a.y * F.height < 0.55 * F.height || a.y * F.height > 0.76 * F.height) fail('CATALOG_COMPOSITION', at(`${a.id} must stand on the floor (y between 0.55 and 0.76).`));

    const holder = new Map(), held = new Map(), active = new Set(), movers = new Set(), hands = new Map();
    for (const action of [...scene.actions].sort((a, b) => a.when.word - b.when.word)) {
      const { illustrates: span, params: p } = action;
      if (!ids.has(action.target)) fail('CATALOG_ACTION_TARGET', at(`${action.id} targets unknown ${action.target}.`));
      if (span.toWord <= span.fromWord || span.fromWord < scene.fromWord || span.toWord > scene.toWord || span.toWord - span.fromWord > 14 || action.when.word < span.fromWord || action.when.word >= span.toWord) fail('CATALOG_MEANING', at(`${action.id}: "illustrates" must be a range of at most 14 words inside the scene that contains the action's word anchor.`));
      if (!NON_CONTENT.has(action.action)) for (let w = span.fromWord; w < Math.min(span.toWord, words.length); w++) covered[w] = true;
      if (!['talk', 'express'].includes(action.action) && ids.get(action.target) === 'actor') active.add(action.target);
      if (['walk', 'move'].includes(action.action)) movers.add(action.target);
      const interaction = catalog.data.actions[action.action].interaction;
      if (!interaction) continue;
      movers.add(action.target); active.add(action.target);
      const object = objects.get(p.object);
      if (!object) { fail('CATALOG_ACTION_PARAMS', at(`${action.id}: ${action.action} needs params.object naming an object of the scene.`)); continue; }
      if (interaction === 'take') {
        const hand = p.hand ?? 'front';
        if (held.has(object.id)) fail('CATALOG_INTERACTION', at(`${action.id}: ${object.id} is already held by ${held.get(object.id)}.`));
        if (hands.has(action.target + ':' + hand)) fail('CATALOG_INTERACTION', at(`${action.id}: ${action.target} already holds an object in the ${hand} hand; place or give it first, or use the other hand (params.hand).`));
        held.set(object.id, action.target);hands.set(action.target + ':' + hand, object.id);
      } else {
        if (held.get(object.id) !== action.target) fail('CATALOG_INTERACTION', at(`${action.id}: ${action.action} needs ${action.target} to be holding ${object.id} (use take first).`));
        for (const [key, id] of hands) if (id === object.id) hands.delete(key);
        if (interaction === 'place') {
          if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) fail('CATALOG_ACTION_PARAMS', at(`${action.id}: place needs x/y.`));
          const g = geometry(catalog, { ...object, x: p.x, y: p.y }, F), onSurface = [...objects.values()].some(s => s.id !== object.id && s.g.resource.surface && Math.abs(g.x - s.g.x) <= s.g.w * 0.45 && Math.abs(g.foot - surfaceTop(s.g)) <= 0.03 * F.height);
          if (!floorOk(g) && !onSurface) fail('CATALOG_COMPOSITION', at(`${action.id}: the object would be left floating; place it on the floor or on a surface.`));
          held.delete(object.id);
        } else {
          if (ids.get(p.to) !== 'actor' || p.to === action.target) fail('CATALOG_ACTION_PARAMS', at(`${action.id}: give needs params.to naming another character.`));
          if ([...hands.keys()].includes(p.to + ':front')) fail('CATALOG_INTERACTION', at(`${action.id}: ${p.to} already holds an object.`));
          held.set(object.id, p.to);hands.set(p.to + ':front', object.id);active.add(p.to);movers.add(p.to);
        }
      }
    }
    if (scene.toWord - scene.fromWord >= 8) for (const a of scene.actors) if (!active.has(a.id)) fail('CATALOG_STATIC', at(`${a.id} never acts (only talking or standing). Give it a purposeful action tied to the narration, or remove it from the scene.`));

    const ordered = [...scene.actors].sort((a, b) => a.x - b.x);
    if (ordered.length >= 2 && ordered[0].x < 0.4 && ordered.at(-1).x > 0.6 && scene.objects.some(o => o.layer === 'mid' && o.x >= 0.4 && o.x <= 0.6 && !catalog.data.objects[o.resource].set) && !scene.actors.some(a => movers.has(a.id))) fail('CATALOG_COMPOSITION', at('two characters stand at opposite sides of objects in the middle and nobody moves or handles anything. Change the layout, add movement or an interaction.'));

    const shots = [...scene.shots].sort((a, b) => a.fromWord - b.fromWord), shotIds = new Set();
    if (shots[0].fromWord !== scene.fromWord || shots.at(-1).toWord !== scene.toWord || shots.some((s, i) => s.toWord <= s.fromWord || i && s.fromWord !== shots[i - 1].toWord)) fail('CATALOG_SHOTS', at('shots must partition the scene words without gaps or overlaps.'));
    for (const [i, shot] of shots.entries()) {
      if (shotIds.has(shot.id)) fail('CATALOG_DUPLICATE', at(`duplicate shot ${shot.id}.`));shotIds.add(shot.id);
      if (shot.focus.some(id => !['actor', 'object', 'diagram'].includes(ids.get(id)))) fail('CATALOG_SHOTS', at(`${shot.id}: focus must name actors, objects or diagrams of the scene.`));
      if (['closeup', 'detail'].includes(shot.type) && !shot.focus.length) fail('CATALOG_SHOTS', at(`${shot.id}: a ${shot.type} needs a focus.`));
      if (shot.type === 'detail' && shot.focus.some(id => ids.get(id) === 'actor')) fail('CATALOG_SHOTS', at(`${shot.id}: a detail frames an object or diagram; use closeup for a character.`));
      if (shot.transition === 'glide' && !i) fail('CATALOG_SHOTS', at(`${shot.id}: the first shot of a scene is always a cut.`));
      if (shot.toWord - shot.fromWord > 24 && shot.move === 'hold') fail('CATALOG_SHOTS', at(`${shot.id}: a ${shot.toWord - shot.fromWord}-word shot must change (move) or be split.`));
      const previous = shots[i - 1];
      if (previous && previous.type === shot.type && previous.angle === shot.angle && previous.focus.join() === shot.focus.join()) fail('CATALOG_REPETITION', at(`${previous.id} and ${shot.id} are the same framing; a cut must change the composition.`));
    }
    for (const diagram of scene.diagrams) {
      const range = catalog.data.diagrams[diagram.kind].nodes, to = diagram.toWord ?? scene.toWord, from = Math.min(...diagram.nodes.map(n => n.word));
      if (diagram.nodes.length < range[0] || diagram.nodes.length > range[1]) fail('CATALOG_DIAGRAM', at(`${diagram.id}: a ${diagram.kind} diagram needs ${range[0]}-${range[1]} nodes.`));
      if (diagram.nodes.some((n, i) => !inScene(n.word) || n.word >= to || i && n.word < diagram.nodes[i - 1].word)) fail('CATALOG_DIAGRAM', at(`${diagram.id}: node words must be ordered and inside the diagram's visible range.`));
      if (diagram.kind === 'meter' && diagram.nodes.some(n => !Number.isFinite(n.level))) fail('CATALOG_DIAGRAM', at(`${diagram.id}: meter nodes need a level between 0 and 1.`));
      if (diagram.kind === 'compare' && diagram.nodes.some(n => !n.side)) fail('CATALOG_DIAGRAM', at(`${diagram.id}: compare nodes need side left|right.`));
      if (to > scene.toWord || to <= from) fail('CATALOG_DIAGRAM', at(`${diagram.id}: invalid visible range.`));
      for (const node of diagram.nodes) for (let w = node.word; w < Math.min(to, node.word + 3); w++) covered[w] = true;
      if (shots.some(s => s.fromWord < to && s.toWord > from && ['closeup', 'detail'].includes(s.type) && !s.focus.includes(diagram.id))) fail('CATALOG_COMPOSITION', at(`${diagram.id}: while a diagram is on screen use wide or medium shots (a zoom would cover it).`));
    }
    for (const label of scene.labels) {
      const to = label.toWord ?? scene.toWord, own = new Set(norm(words.slice(scene.fromWord, scene.toWord).join(' '))), parts = norm(label.text);
      if (!inScene(label.fromWord) || to > scene.toWord || to <= label.fromWord) fail('CATALOG_LABEL', at(`${label.id}: its word range must be inside the scene.`));
      if (parts.length > 4 || parts.some(w => !own.has(w))) fail('CATALOG_LABEL', at(`${label.id}: on-screen text is only for a term, number or quote the narration actually says (at most 4 words, all of them narrated here). Titles and decoration are not allowed.`));
      labelCount++;
    }
    const base = ordered.map(a => Math.round(a.x * 10)).join(','), signature = `${base}|${shots[0].type}|${shots.map(s => s.type).join('>')}`;
    if (previousScene && previousScene.signature === signature) fail('CATALOG_REPETITION', at(`same actor layout and shot sequence as ${previousScene.id}; vary the composition.`));
    previousScene = { id: scene.id, signature };
    shotsFlat.push(...shots);
  }
  if (labelCount > Math.max(1, Math.floor(words.length / 20))) fail('CATALOG_LABEL', `Too much on-screen text (${labelCount} labels for ${words.length} words); keep only what the viewer needs to read.`);
  if (shotsFlat.length >= 3 && new Set(shotsFlat.map(s => s.type)).size < 3) fail('CATALOG_SHOTS', 'Use at least three different shot types (wide, medium, closeup, detail) across the story.');
  let run = 0;
  for (let w = 0; w <= words.length; w++) {
    if (w < words.length && !covered[w]) { run++;continue; }
    if (run >= 12) fail('CATALOG_MEANING', `Words ${w - run}-${w - 1} (${words.slice(w - run, w).join(' ')}) have no action or diagram depicting them; direct what the narration says.`);
    run = 0;
  }
  return { warnings };
}
module.exports = { validateDirection, geometry, surfaceTop, INTERACTIONS };
