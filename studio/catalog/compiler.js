'use strict';
const { StudioError } = require('../core/errors');
const { rel, hashValue } = require('../core/fsx');
const { loadCatalog } = require('./index');
const { validateStructure } = require('./schema');
const { normalizeTrack, evalTrack } = require('../animation/timeline');
const canonical = text => String(text).normalize('NFC').replace(/\s+/gu, ' ').trim();
const tokens = text => canonical(text).split(' ');
const fail = (code, message) => { throw new StudioError(code, message); };
function validateStory(story, { catalog = loadCatalog(), document, issues } = {}) {
  validateStructure(story, { catalog });
  const fail = (code,message) => {
    if (!issues) throw new StudioError(code,message);
    issues.push({code,message});
  };
  if (story.format.width % 2 || story.format.height % 2) fail('CATALOG_FORMAT', 'Video dimensions must be even.');
  if (document && canonical(document.narration) !== canonical(story.narration)) fail('SCRIPT_NARRATION_CHANGED', 'Catalog scenes must preserve the complete evaluated narration.');
  const count = tokens(story.narration).length, sceneIds = new Set();let cursor = 0;
  for (const [i,p] of (story.performance?.pauses ?? []).entries()) {
    if (!p.beforeWord || p.beforeWord >= count || i && p.beforeWord <= story.performance.pauses[i-1].beforeWord || !/[.!?…]["»]?$/u.test(tokens(story.narration)[p.beforeWord-1]))
      fail('CATALOG_PAUSE','Dramatic pauses must be ordered and follow punctuation inside the narration.');
  }
  for (const key of ['ticks','hits','silence','swell']) {
    for (const [i,cue] of (story.score?.[key] ?? []).entries()) {
      const field=key==='silence'?'beforeWord':key==='swell'?'fromWord':'word';
      const bad=key==='silence' ? cue.beforeWord>count : key==='swell'
        ? cue.toWord>count || cue.toWord<=cue.fromWord : cue.word>=count;
      if (bad) fail('CATALOG_SCORE', `score.${key}[${i}].${field}=${cue[field]}${key==='swell'?'..'+cue.toWord:''} (${cue.kind??key}) outside ${count} narrated words.`);
    }
  }
  for (const cue of story.performance?.reprise ?? []) {
    try { require('./reprise').clipFor(cue, canonical(story.narration)); }
    catch(e) { fail(e.code, `Clip ${cue.clip} at word ${cue.word}: ${e.message}`); }
  }
  for (const scene of story.scenes) {
    if (sceneIds.has(scene.id)) fail('CATALOG_DUPLICATE', `Duplicate scene ${scene.id}.`);sceneIds.add(scene.id);
    if (scene.fromWord !== cursor || scene.toWord <= cursor || scene.toWord > count) fail('CATALOG_WORD_RANGE', `Scene ${scene.id} must partition narration without gaps or overlaps.`);
    cursor = scene.toWord;
    const targets = new Map(), actionIds = new Set();
    for (const [kind, entries] of Object.entries({ character: scene.actors, object: scene.objects, label: scene.labels, diagram: scene.diagrams ?? [] })) for (const resource of entries) {
      if (targets.has(resource.id)) fail('CATALOG_DUPLICATE', `Duplicate target ${resource.id}.`);targets.set(resource.id, kind);
    }
    if (scene.staging) {
      const { inserts, rear, hidden, titles, flicker } = scene.staging;
      const actor = id => scene.actors.find(a => a.id === id);
      const inside = w => w >= scene.fromWord && w < scene.toWord;
      if (![...rear,...hidden].every(actor) || !flicker.every(inside) || titles.some(t => !inside(t.fromWord) || t.toWord < t.fromWord || t.toWord > scene.toWord || t.toWord === t.fromWord && !(t.toEdge || t.toOffset || t.fromEdge || t.fromOffset))) fail('CATALOG_STAGE', scene.id + ': invalid staging reference or word range.');
      for (const copy of inserts) {
        const frame = scene.objects.find(o => o.id === copy.frame);
        if (!actor(copy.source) || targets.has(copy.id) || !frame || !catalog.data.objects[frame.resource].window || frame.rotation || frame.layer !== 'mid' || frame.support !== 'wall' || scene.actions.some(a => a.target === frame.id || a.params.object === frame.id))
          fail('CATALOG_STAGE', copy.id + ': expected a unique copy, original actor and fixed window.');
        targets.set(copy.id,'character');
        for (const r of copy.replay) {
          const a = scene.actions.find(a => a.id === r.action && a.target === copy.source);
          if (!a || !['face','pose','mouth'].includes(catalog.data.actions[a.action].channels[0])) fail('CATALOG_REPLAY', copy.id + ': replay requires a source gesture, expression or speech.');
          if (r.leadWord!=null && (!inside(r.leadWord) || !a || r.leadWord>=a.when.word))
            fail('CATALOG_REPLAY',copy.id+': anticipation must precede the source within this scene.');
        }
        if (scene.actions.some(a => (a.target === copy.id || a.params.to === copy.id) && catalog.data.actions[a.action].interaction)) fail('CATALOG_STAGE','A masked copy cannot transfer external props.');
      }
    }
    for (const cue of scene.staging?.gaze ?? []) {
      if (targets.get(cue.target) !== 'character' || cue.word < scene.fromWord || cue.word >= scene.toWord)
        fail('CATALOG_GAZE',scene.id + ': gaze must name a character and a word in the scene.');
    }
    for (const action of scene.actions) {
      if (actionIds.has(action.id)) fail('CATALOG_DUPLICATE', `Duplicate action ${action.id}.`);actionIds.add(action.id);
      const capability = catalog.data.actions[action.action], kind = targets.get(action.target);
      if (!kind || capability.target !== 'any' && kind !== capability.target) fail('CATALOG_ACTION_TARGET', `${action.action} cannot target ${action.target}.`);
      if (action.when.word < scene.fromWord || action.when.word >= scene.toWord) fail('CATALOG_ACTION_ANCHOR', `${action.id}: word anchor is outside its scene.`);
      const params = action.params;
      if (['move', 'walk'].includes(action.action) && (!Number.isFinite(params.x) || !Number.isFinite(params.y))) fail('CATALOG_ACTION_PARAMS', `${action.id} requires destination x/y.`);
      if (action.action === 'express' && !catalog.data.expressions.includes(params.expression)) fail('CATALOG_ACTION_PARAMS', `${action.id} needs an available expression.`);
      if (action.action === 'rotate' && !Number.isFinite(params.angle)) fail('CATALOG_ACTION_PARAMS', `${action.id} requires angle.`);
      if (action.action === 'pulse' && !Number.isFinite(params.scale)) fail('CATALOG_ACTION_PARAMS', `${action.id} requires scale.`);
      if (action.action === 'jump' && !Number.isFinite(params.height)) fail('CATALOG_ACTION_PARAMS', `${action.id} requires jump height.`);
    }
  }
  if (cursor !== count) fail('CATALOG_WORD_RANGE', 'The scenes omit the end of the narration.');
  const direction = story.version === 2 ? require('./director').validateDirection(story, catalog, { tokens, issues }) : { warnings: [] };
  return { valid: !issues?.length, catalogHash: catalog.fingerprint, storyHash: hashValue(story), words: count, warnings: direction.warnings };
}
function bindStory(story, narration, { catalog = loadCatalog(), timingIssues } = {}) {
  validateStory(story, { catalog });
  const timingFailure = (code,message,scene,action) => {
    if (!timingIssues) fail(code,message);
    timingIssues.push({code,message,scene,action});
  };
  const words = narration.words, plain = tokens(story.narration);
  if (!Array.isArray(words) || words.length !== plain.length || canonical(words.map(w => w.text).join(' ')) !== canonical(story.narration)) fail('CATALOG_ALIGNMENT', 'Recorded word timings do not match the storyboard narration.');
  let end = 0;
  for (const word of words) { if (!Number.isFinite(word.start) || !Number.isFinite(word.end) || word.end <= word.start || word.start < end - 0.002 || word.end > narration.duration + 0.05) fail('CATALOG_ALIGNMENT', 'Invalid or out-of-range recorded word timing.');end = word.end; }
  if (!Number.isFinite(narration.duration) || narration.duration <= 0 || narration.duration > 120) fail('CATALOG_DURATION', 'Catalog productions support 0-120 seconds.');
  for (const key of ['ticks','hits']) for (const [i,cue] of (story.score?.[key]??[]).entries()) {
    const at=words[cue.word][cue.edge]+(cue.offset??0);
    if (at<0 || at>=narration.duration) timingFailure('CATALOG_SCORE',`score.${key}[${i}] at ${at}s is outside the narration.`);
  }
  const cuts = story.scenes.map((scene,i) => i ? words[scene.fromWord].start : 0);
  cuts.push(narration.duration);
  // Let a delayed performance finish across a nominal edit when the next
  // shot has room. Never move a word, or skip the following gesture.
  if (story.performance) for (const [i,scene] of story.scenes.entries()) {
    const next = story.scenes[i+1];
    if (!next) break;
    const onset = a => words[a.when.word][a.when.edge]+a.when.offset;
    const first = next.shots[0];
    const limit = Math.min(cuts[i+1]+1.25, ...next.actions.map(onset),
      (words[first.toWord]?.start ?? narration.duration)-.9);
    for (const insert of scene.staging?.inserts ?? []) for (const r of insert.replay) {
      if (!(r.delay>0)) continue;
      const a = scene.actions.find(a=>a.id===r.action);
      const needed = onset(a)+r.delay+a.duration+.12;
      cuts[i+1]=Math.max(cuts[i+1],Math.min(limit,needed));
    }
  }
  const scenes = story.scenes.map((scene, index) => {
    const start = cuts[index], finish = cuts[index+1];
    const actions = scene.actions.map(action => {
      const when = words[action.when.word], at = when[action.when.edge] + action.when.offset, to = at + action.duration;
      if (at < start - 0.001 || to > finish + 0.001) timingFailure('CATALOG_ACTION_WINDOW', `${scene.id}/${action.id} crosses a scene boundary; choose a measured word or shorter action.`,scene.id,action.id);
      return { ...action, at, to };
    }).sort((a, b) => a.at - b.at);
    for (const copy of scene.staging?.inserts ?? []) for (const r of copy.replay) {
      const a = actions.find(item => item.id === r.action && item.target === copy.source);
      const at = r.leadWord==null ? a.at+r.delay : words[r.leadWord].start;
      const delay=at-a.at, to = at+a.duration;
      if (r.leadWord!=null && delay>=0) timingFailure('CATALOG_REPLAY',copy.id+': anticipation must start before the original.',scene.id);
      if (at < start - .000001 || to > finish + .000001) timingFailure('CATALOG_ACTION_WINDOW', copy.id + ': replay crosses a cut between scenes.',scene.id);
      actions.push({...a, id:copy.id + ':' + a.id, target:copy.id, at, to, delay});
    }
    actions.sort((a,b) => a.at-b.at);
    const claims = a => [{ target: a.target, channels: catalog.data.actions[a.action].channels }, ...(catalog.data.actions[a.action].interaction && a.params.object ? [{ target: a.params.object, channels: ['x', 'y'] }] : [])];
    for (let i = 0; i < actions.length; i++) for (let j = i + 1; j < actions.length; j++) {
      const a = actions[i], b = actions[j];
      if (a.to > b.at + 0.001 && claims(a).some(x => claims(b).some(y => x.target === y.target && x.channels.some(c => y.channels.includes(c))))) timingFailure('CATALOG_ACTION_CONFLICT', `${a.id} conflicts with ${b.id} on ${a.target}.`,scene.id,a.id);
    }
    const startOf = w => w === scene.fromWord ? start : words[w].start, endOf = w => w >= scene.toWord ? finish : words[w].start;
    const shots = (scene.shots ?? []).map(s => ({ ...s, at: startOf(s.fromWord), to: endOf(s.toWord) }));
    const minShot = story.performance ? .6 : .9;
    for (const s of shots) if (s.to - s.at < minShot-1e-6) timingFailure('CATALOG_SHOT_TIMING', `${scene.id}/${s.id} lasts ${(s.to - s.at).toFixed(2)} s; a shot needs at least ${minShot} s of narration (merge it with a neighbour).`,scene.id);
    const labels = (scene.labels ?? []).map(l => ({ ...l, at: l.fromWord === undefined ? start : startOf(l.fromWord), to: endOf(l.toWord ?? scene.toWord) }));
    const diagrams = (scene.diagrams ?? []).map(d => ({ ...d, nodes: d.nodes.map(n => ({ ...n, at: words[n.word].start })), at: words[Math.min(...d.nodes.map(n => n.word))].start, to: endOf(d.toWord ?? scene.toWord) }));
    return { ...scene, start, end: finish, narration: plain.slice(scene.fromWord, scene.toWord).join(' '), actions, shots, labels, diagrams };
  });
  return { story, scenes, narration, catalogHash: catalog.fingerprint };
}
function compileStory(story, narration, options = {}) {
  const catalog = options.catalog ?? loadCatalog(), bound = bindStory(story, narration, { catalog }), { width: W, height: H, fps } = story.format, directed = story.version === 2;
  const duration = Math.ceil(narration.duration * fps - 1e-6) / fps, assets = {}, layers = [], resolvedActions = [], scale = W / 540, shotLog = [], cam = { x: [], y: [], zoom: [], rotation: [] };
  const { geometry } = require('./director');
  let lastCam = null;
  for (const scene of bound.scenes) {
    const bg = `environment:${scene.environment}`;assets[bg] = rel(catalog.assets[`environments:${scene.environment}`].file);
    layers.push({ id: `${scene.id}-background`, type: 'image', src: bg, height: H, x: W / 2, y: H / 2, from: scene.start, to: scene.end, z: 0 });
    if (story.performance?.shade) layers.push({id:scene.id+'-shade',type:'fill',color:'#08102A',opacity:story.performance.shade,from:scene.start,to:scene.end,z:1});
    const targets = new Map(), propInfo = new Map();
    for (const actor of scene.actors) {
      const resource = catalog.data.characters[actor.resource], outfit = directed ? catalog.data.outfits[actor.outfit] : {};
      const layer = { id: `${scene.id}-${actor.id}`, type: 'character', x: actor.x * W, y: actor.y * H, scale: actor.scale * resource.height / 230 * scale, flipX: actor.facing === 'left', shirt: outfit.shirt ?? resource.shirt, skin: resource.skin, ...(resource.hair ? { hair: resource.hair } : {}), ...(directed ? { pants: outfit.pants, accessories: [...(resource.accessories ?? []), ...(outfit.accessories ?? [])], trim: outfit.trim } : {}), cues: [{ at: scene.start, pose: actor.pose, expression: actor.expression, transition: 0 }], faceCues: [{ at: scene.start, expression: actor.expression }], walk: [], words: [], from: scene.start, to: scene.end, z: 4 };
      if (actor.pallor) {
        const tint = [228,240,244];
        layer.skin = '#' + tint.map((target,i) => {
          const base = parseInt(resource.skin.slice(1+i*2,3+i*2),16);
          return Math.round(base+(target-base)*actor.pallor).toString(16).padStart(2,'0');
        }).join('');
      }
      targets.set(actor.id, layer);layers.push(layer);
    }
    const supports = new Map(scene.objects.map(o => [o.id, geometry(catalog, o, story.format)]));
    for (const prop of scene.objects) {
      const key = `object:${prop.resource}`, resource = catalog.data.objects[prop.resource];assets[key] = rel(catalog.assets[`objects:${prop.resource}`].file);
      let y = prop.y * H;
      if (directed && supports.has(prop.support) && supports.get(prop.support).top != null) y = supports.get(prop.support).top - (supports.get(prop.id).foot - supports.get(prop.id).y);
      const z = directed ? { back: 2, mid: resource.set ? 3 : 5, front: 8 }[prop.layer] : 5, depth = directed ? { back: 0.94, mid: 1, front: 1.08 }[prop.layer] : undefined;
      const layer = { id: `${scene.id}-${prop.id}`, type: 'image', src: key, x: prop.x * W, y, height: resource.height * scale, scale: prop.scale, rotation: prop.rotation, from: scene.start, to: scene.end, z, ...(resource.anchor ? { anchor: resource.anchor } : {}), ...(depth && depth !== 1 ? { depth } : {}) };
      targets.set(prop.id, layer);propInfo.set(prop.id, { prop, resource });layers.push(layer);
    }
    if (scene.staging) {
      const { rear, hidden, inserts, titles, flicker } = scene.staging;
      for (const a of scene.actors) Object.assign(targets.get(a.id), { staged:true, rear:rear.includes(a.id) });
      for (const c of inserts) {
        const frame = targets.get(c.frame), info = propInfo.get(c.frame);
        const [,dy,w,h,r] = info.resource.window, k = frame.scale * scale;
        const left = frame.x-w*k/2, top = frame.y+(dy-info.resource.height/2)*k;
        const source = targets.get(c.source);
        const layer = {...structuredClone(source), id:scene.id+'-'+c.id, mask:[left,top,w*k,h*k,r*k],
          rear:c.rear, flipX:c.flip !== source.flipX, scale:source.scale*c.scale,
          x:left+w*k*c.x, y:top+h*k*c.y, z:3.5};
        layers.push(layer);targets.set(c.id,layer);
      }
      for (const id of hidden) targets.get(id).opacity = 0;
      for (const g of [...(scene.staging.gaze ?? [])].sort((a,b)=>a.word-b.word)) {
        const layer = targets.get(g.target);
        (layer.gaze ??= []).push({...g, at:narration.words[g.word].start});
      }
      titles.forEach((title,i) => {
        const w = narration.words, from = w[title.fromWord][title.fromEdge ?? 'start'] + (title.fromOffset ?? 0);
        const to = title.toWord === scene.toWord ? scene.end : w[title.toWord][title.toEdge ?? 'start'] + (title.toOffset ?? 0);
        if (!(to > from)) fail('CATALOG_STAGE', `${scene.id}: title "${title.text}" would last ${(to - from).toFixed(2)} s.`);
        layers.push({id:scene.id+'-title:'+i,type:'label',text:title.text,color:title.color,timer:title.timer,x:title.x*W,y:title.y*H,fontSize:title.size*W,maxWidth:W*.88,screen:true,z:9,from,to:Math.min(to,scene.end)});
      });
      flicker.forEach((word,i) => {
        const t = narration.words[word].start;
        layers.push({id:scene.id+'-dim:'+i,type:'fill',screen:true,color:'#060C1B',z:8,from:t,to:Math.min(t+.24,scene.end),opacity:[[t,.52],[t+.09,0],[t+.16,.32],[t+.24,0]]});
      });
    }
    for (const label of scene.labels) {
      const layer = { id: `${scene.id}-${label.id}`, type: 'label', text: label.text, x: label.x * W, y: label.y * H, fontSize: label.size * W, maxWidth: W * 0.82, from: directed ? label.at : scene.start, to: directed ? label.to : scene.end, z: 7, ...(directed ? { screen: true } : {}) };
      targets.set(label.id, layer);layers.push(layer);
    }
    for (const d of scene.diagrams ?? []) {
      const layer = { id: `${scene.id}-${d.id}`, type: 'diagram', kind: d.kind, nodes: d.nodes.map(n => ({ text: n.text, at: n.at, ...(n.level != null ? { level: n.level } : {}), ...(n.side ? { side: n.side } : {}) })), polarity: d.polarity ?? undefined, x: d.x * W, y: d.y * H, width: d.width * W, height: d.height * H, fontSize: d.size * W, screen: true, from: d.at, to: d.to, z: 6 };
      targets.set(d.id, layer);layers.push(layer);
    }
    const valueAt = (layer, channel, at, fallback) => evalTrack(normalizeTrack(layer[channel], channel), at, fallback);
    const add = (layer, channel, action, values, fallback) => {
      const existing = layer[channel], current = valueAt(layer, channel, action.at, fallback);
      const keys = Array.isArray(existing) ? existing.slice() : [[scene.start, existing ?? fallback]];
      keys.push([action.at, current, 'outCubic'], ...values);layer[channel] = keys;
    };
    for (const action of scene.actions) {
      const layer = targets.get(action.target), capability = catalog.data.actions[action.action], params = action.params;
      resolvedActions.push({ scene: scene.id, target: action.target, action: action.action, word: action.when.word, at: action.at, end: action.to });
      if (capability.pose) layer.cues.push({ at: action.at, pose: capability.pose, expression: 'neutral', transition: action.duration });
      else if (action.action === 'express') layer.faceCues.push({ at: action.at, expression: params.expression });
      else if (action.action === 'talk') {
        const shift = action.delay ?? 0;
        const spoken = narration.words.filter(w => w.start+shift >= action.at && w.start+shift < action.to);
        layer.words.push(...spoken.map(w => ({...w,start:w.start+shift,end:Math.min(action.to,w.end+shift)})));
      }
      else if (['walk', 'move'].includes(action.action)) { add(layer, 'x', action, [[action.to, params.x * W]], 0);add(layer, 'y', action, [[action.to, params.y * H]], 0);if (action.action === 'walk') layer.walk.push({ from: action.at, to: action.to }); }
      else if (action.action === 'rotate') add(layer, 'rotation', action, [[action.to, params.angle]], 0);
      else if (action.action === 'jump') { const y = valueAt(layer, 'y', action.at, 0);add(layer, 'y', action, [[action.at + action.duration / 2, y - params.height * H, 'inQuad'], [action.to, y]], 0); }
      else if (action.action === 'pulse') { const s = valueAt(layer, 'scale', action.at, 1);add(layer, 'scale', action, [[action.at + action.duration / 2, s * params.scale], [action.to, s]], 1); }
      else if (action.action === 'reveal') { if (layer.opacity == null) layer.opacity = [[scene.start, 0]];add(layer, 'opacity', action, [[action.to, 1]], 0); }
      else if (action.action === 'hide') add(layer, 'opacity', action, [[action.to, 0]], 1);
    }
    if (directed) {
      const ease = x => 1 - (1 - Math.max(0, Math.min(1, x))) ** 3, pose = (layer, t) => ({ x: valueAt(layer, 'x', t, 0), y: valueAt(layer, 'y', t, 0) });
      const side = new Map(scene.actions.filter(a => a.params.hand && catalog.data.actions[a.action].interaction).map(a => [a.params.object, a.params.hand]));
      const hand = (actorId, objectId) => t => {
        const layer = targets.get(actorId), p = pose(layer, t), dir = layer.flipX ? -1 : 1, h = catalog.data.objects[propInfo.get(objectId).prop.resource].height * propInfo.get(objectId).prop.scale * scale, back = side.get(objectId) === 'back';
        return [p.x + dir * (back ? -30 : 34) * layer.scale, p.y - (back ? 58 : 70) * layer.scale - h * 0.3];
      };
      const events = new Map();
      for (const action of scene.actions) if (catalog.data.actions[action.action].interaction) { const id = action.params.object;(events.get(id) ?? events.set(id, []).get(id)).push(action); }
      for (const [objectId, list] of events) {
        const layer = targets.get(objectId), original = { x: normalizeTrack(layer.x, 'x'), y: normalizeTrack(layer.y, 'y') };
        const free = t => [evalTrack(original.x, t, 0), evalTrack(original.y, t, 0)], pieces = [];
        let mode = free, cursor = scene.start;
        for (const a of list.sort((p, q) => p.at - q.at)) {
          const kind = catalog.data.actions[a.action].interaction, before = mode, dest = kind === 'place' ? (() => [a.params.x * W, a.params.y * H - 0]) : hand(kind === 'give' ? a.params.to : a.target, objectId);
          const from = kind === 'take' ? (p => () => p)(before(a.at)) : hand(a.target, objectId);
          pieces.push({ from: cursor, to: a.at, f: before });
          pieces.push({ from: a.at, to: a.to, f: t => { const s = from(t), d = dest(t), k = ease((t - a.at) / Math.max(0.05, a.to - a.at)); return [s[0] + (d[0] - s[0]) * k, s[1] + (d[1] - s[1]) * k]; } });
          mode = kind === 'place' ? (p => () => p)(dest()) : dest;cursor = a.to;
          if (kind === 'place') { const info = propInfo.get(objectId); const g = geometry(catalog, { ...info.prop, x: a.params.x, y: a.params.y }, story.format), surface = scene.objects.map(o => ({ o, g: geometry(catalog, o, story.format) })).find(s => s.o.id !== objectId && s.g.top != null && Math.abs(g.x - s.g.x) <= s.g.w * 0.45 && Math.abs(g.foot - s.g.top) <= 0.03 * H);
            const resting = surface ? [a.params.x * W, surface.g.top - (g.foot - g.y)] : [a.params.x * W, a.params.y * H];mode = () => resting; pieces.at(-1).f = t => { const s = from(t), k = ease((t - a.at) / Math.max(0.05, a.to - a.at)); return [s[0] + (resting[0] - s[0]) * k, s[1] + (resting[1] - s[1]) * k]; }; }
        }
        pieces.push({ from: cursor, to: scene.end + 1, f: mode });
        const xs = [], ys = [];
        for (let t = scene.start; t < scene.end + 1 / 30; t += 1 / 15) { const piece = pieces.find(p => t >= p.from - 1e-9 && t < p.to) ?? pieces.at(-1), [x, y] = piece.f(Math.min(t, scene.end - 0.001));xs.push([t, x, 'linear']);ys.push([t, y, 'linear']); }
        layer.x = xs;layer.y = ys;
      }
      const at0 = (t, id) => targets.get(id);
      for (const shot of scene.shots) {
        const type = catalog.data.shots[shot.type], angle = catalog.data.angles[shot.angle], t0 = Math.min(shot.to - 0.05, shot.at + 0.15);
        const point = () => {
          if (!shot.focus.length) return [W / 2, H / 2];
          const pts = shot.focus.map(id => { const layer = at0(t0, id), p = pose(layer, t0);return layer.type === 'character' ? [p.x, p.y - type.focusY * 215 * layer.scale] : [p.x, p.y]; });
          return [pts.reduce((s, q) => s + q[0], 0) / pts.length, pts.reduce((s, q) => s + q[1], 0) / pts.length];
        };
        const [fx, fy] = point(), base = Math.max(type.zoom, angle.minZoom), clampTo = (z, x, y) => ({ zoom: z, x: Math.min(W - W / (2 * z), Math.max(W / (2 * z), x)), y: Math.min(H - H / (2 * z), Math.max(H / (2 * z), y)), rotation: angle.rotation });
        const move = catalog.data.moves[shot.move];let from = clampTo(move.zoomRatio && move.zoomRatio < 1 ? base / move.zoomRatio : base, fx, fy + angle.dy * H), to = clampTo(move.zoomRatio && move.zoomRatio > 1 ? base * move.zoomRatio : base, fx + (move.pan ?? 0) * W, fy + angle.dy * H);
        if (move.zoomRatio && move.zoomRatio < 1) to = clampTo(base, fx, fy + angle.dy * H);
        for (const channel of Object.keys(cam)) {
          const glide = shot.transition === 'glide' && lastCam, put = (t, v, e) => cam[channel].push([t, v, e ?? 'inOutSine']);
          if (lastCam) put(shot.at, lastCam[channel]);
          if (glide) { put(shot.at + 0.5, from[channel], 'inOutCubic'); } else put(shot.at, from[channel]);
          if (move.shake && (channel === 'x' || channel === 'y')) {
            const phase = channel === 'x' ? 0 : 1.7, amp = move.shake * (channel === 'x' ? W : H), begin = shot.at + (glide ? 0.6 : 0.05);
            for (let t = begin; t < shot.to - 0.05; t += 1 / 24) put(t, from[channel] + (to[channel] - from[channel]) * (t - shot.at) / (shot.to - shot.at) + amp * (Math.sin(t * 41 + phase) * 0.6 + Math.sin(t * 23.7 + phase * 2) * 0.4), 'linear');
          }
          put(shot.to, to[channel]);
        }
        lastCam = to;shotLog.push({ scene: scene.id, shot: shot.id, type: shot.type, angle: shot.angle, move: shot.move, focus: shot.focus, from: shot.at, to: shot.to, zoom: +base.toFixed(2) });
      }
    }
  }
  layers.push({ id: 'measured-captions', type: 'captions', words: narration.words, maxWords: 3, z: 20, captionStyle: { size: W * (story.performance?.captionSize ?? 0.067), y: H * 0.76, accent: '#66D9CC' } });
  const camera = directed ? cam : { x: W / 2, y: H / 2, zoom: 1 };
  return { version: 1, id: story.id, size: { width: W, height: H }, fps, duration, assets, audio: narration.audio, camera, cuts: bound.scenes.slice(1).map(s => s.start), layers, catalog: { version: catalog.data.version, hash: catalog.fingerprint }, resolvedActions, ...(directed ? { resolvedShots: shotLog } : {}) };
}
module.exports = { validateStory, bindStory, compileStory, canonical, tokens };
