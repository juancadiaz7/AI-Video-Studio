'use strict';
/** MIT port of selected poses/expressions and solve_two_bone from schu-video-generator.
 * Copyright (c) 2026 joaopauloschuler. Sources, pins and full licence: ../vendor/NOTICE.md.
 * Canvas is a local adapter; Python, Manim and their dependencies are not loaded.
 */
const POSES = {
  raised: { arm_left: { angle: 91 }, arm_left_lower: { angle: 91 } },
  twisted: { arm_left: { angle: 58 }, arm_left_lower: { angle: 105 }, arm_right: { angle: -86 }, arm_right_lower: { angle: 75 }, head: { angle: -24 } },
  stand: {},
  pointing: { arm_left: { angle: 82 }, arm_left_lower: { angle: 12 }, head: { angle: -3 } },
  waving: { arm_left: { angle: 115 }, arm_left_lower: { angle: 70 }, head: { angle: 4 } },
  thinking: { arm_left: { angle: 110 }, arm_left_lower: { angle: 100 }, head: { angle: 7 } },
  shrug: { arm_left: { angle: 15 }, arm_left_lower: { angle: 60 }, arm_right: { angle: -15 }, arm_right_lower: { angle: -60 }, head: { angle: 6 } },
  arms_crossed: { arm_left: { angle: -15 }, arm_left_lower: { angle: -80 }, arm_right: { angle: 15 }, arm_right_lower: { angle: 80 } },
};
const EXPRESSIONS = {
  neutral: { mouth: { scale: [0.9, 0.35] } },
  happy: { mouth: { scale: [1.15, 1.25] }, brows: { shift: [0, 0.01] } },
  sad: { mouth: { scale: [0.9, -0.8] }, brows: { shape: 'sad' }, eyes: { scale: [1, 0.85] } },
  angry: { mouth: { scale: [0.8, -0.5] }, brows: { shape: 'angry' }, eyes: { scale: [1, 0.8] } },
  surprised: { mouth: { shape: 'open' }, eyes: { scale: [1.2, 1.2] } },
  worried: { mouth: { scale: [0.7, -0.45] }, brows: { shape: 'sad' }, eyes: { scale: [1, 1.1] } },
  thinking: { mouth: { scale: [0.6, 0.3] }, brows: { angle: -8 }, eyes: { shift: [0.008, 0.012] } },
  laughing: { eyes: { shape: 'closed' }, mouth: { shape: 'open' } },
};
const radians = d => d * Math.PI / 180, degrees = r => r * 180 / Math.PI, clamp = (x, a, b) => Math.min(b, Math.max(a, x));
function solveTwoBone(root, target, upper, lower, bend = 1) {
  if (!(upper > 0 && lower > 0)) throw new RangeError('Segment lengths must be positive');
  const dx = target[0] - root[0], dy = target[1] - root[1], distance = Math.hypot(dx, dy), base = distance > 1e-12 ? degrees(Math.atan2(dy, dx)) : 0;
  const longest = upper + lower, shortest = Math.abs(upper - lower), d = Math.min(Math.max(distance, shortest, 1e-12), longest);
  const atRoot = degrees(Math.acos(clamp((upper ** 2 + d ** 2 - lower ** 2) / (2 * upper * d), -1, 1)));
  const atJoint = degrees(Math.acos(clamp((upper ** 2 + lower ** 2 - d ** 2) / (2 * upper * lower), -1, 1))), sign = bend >= 0 ? 1 : -1;
  return { direction: base - sign * atRoot, bend: sign * (180 - atJoint), reached: distance >= shortest - 1e-9 && distance <= longest + 1e-9 };
}
function actingAt(cues = [], t) {
  let previous = { pose: 'stand', expression: 'neutral' }, cue = previous;
  for (const c of cues) { if (c.at > t) break; previous = cue; cue = c; }
  if (!POSES[cue.pose ?? 'stand'] || !EXPRESSIONS[cue.expression ?? 'neutral']) throw new RangeError('Unknown Schu pose or expression');
  const progress = cue.at == null || cue.transition === 0 ? 1 : clamp((t - cue.at) / (cue.transition ?? 0.3), 0, 1);
  const mix = cue.pose === 'raised' || previous.pose === 'raised' ? progress*progress*(3-2*progress) : 1 - (1 - progress) ** 3;
  const angles = {};
  for (const part of ['arm_left', 'arm_left_lower', 'arm_right', 'arm_right_lower', 'head']) {
    const a = POSES[previous.pose ?? 'stand'][part]?.angle ?? 0, b = POSES[cue.pose ?? 'stand'][part]?.angle ?? 0; angles[part] = a + (b - a) * mix;
  }
  if (cue.pose === 'waving') angles.arm_left_lower += Math.sin(t * 9) * 14;
  return { ...cue, pose: cue.pose ?? 'stand', expression: cue.expression ?? 'neutral', angles };
}
/** Minimal articulated cartoon. Mouth follows measured words; it is not phoneme-accurate lip sync. */
const ACCESSORIES = new Set(['lab-coat', 'apron', 'scarf', 'glasses', 'hard-hat', 'explorer-hat', 'cap', 'tie', 'long-hair', 'curly-hair', 'freckles', 'hoodie']);
/** Hair drawn behind the head (and over the shoulders). */
function drawLongHair(ctx, hair, ink) {
  ctx.fillStyle = hair;ctx.strokeStyle = ink;ctx.lineWidth = 4;ctx.beginPath();
  ctx.moveTo(-40, -26);ctx.bezierCurveTo(-66, 4, -58, 50, -70, 74);ctx.quadraticCurveTo(-44, 82, -30, 58);ctx.quadraticCurveTo(0, 70, 30, 58);
  ctx.quadraticCurveTo(44, 82, 70, 74);ctx.bezierCurveTo(58, 50, 66, 4, 40, -26);ctx.bezierCurveTo(30, -64, -30, -64, -40, -26);ctx.closePath();ctx.fill();ctx.stroke();
}
/** Clothing drawn over the torso (before the head) or over the head. Colours come from the catalog outfit. */
function drawAccessory(ctx, name, ink, trim, hair = ink) {
  ctx.lineWidth = 4;ctx.strokeStyle = ink;
  if (name === 'hoodie') {
    ctx.strokeStyle = ink;ctx.fillStyle = trim;ctx.beginPath();ctx.moveTo(-30, -142);ctx.quadraticCurveTo(0, -112, 30, -142);ctx.quadraticCurveTo(0, -128, -30, -142);ctx.closePath();ctx.fill();ctx.stroke();
    ctx.lineWidth = 3;ctx.beginPath();ctx.moveTo(-8, -128);ctx.lineTo(-10, -102);ctx.moveTo(8, -128);ctx.lineTo(10, -106);ctx.stroke();
    ctx.beginPath();ctx.moveTo(-20, -66);ctx.lineTo(-14, -88);ctx.lineTo(14, -88);ctx.lineTo(20, -66);ctx.stroke();
  }
  else if (name === 'freckles') {
    ctx.fillStyle = 'rgba(232,110,100,0.35)';for (const x of [-25, 25]) { ctx.beginPath();ctx.ellipse(x, 14, 8, 5, 0, 0, Math.PI * 2);ctx.fill(); }
    ctx.fillStyle = '#A8603F';for (const [x, y] of [[-23, 9], [-18, 13], [-27, 14], [23, 9], [18, 13], [27, 14]]) { ctx.beginPath();ctx.arc(x, y, 1.7, 0, Math.PI * 2);ctx.fill(); }
    ctx.lineWidth = 2;for (const x of [-15, 15]) { const s = Math.sign(x);ctx.beginPath();ctx.moveTo(x + s * 4, -5);ctx.lineTo(x + s * 9, -8);ctx.stroke(); }
  }
  else if (name === 'long-hair') {
    ctx.fillStyle = hair;ctx.beginPath();ctx.moveTo(-42, -10);ctx.bezierCurveTo(-52, -62, 14, -66, 20, -40);ctx.quadraticCurveTo(-6, -20, -32, -22);ctx.quadraticCurveTo(-38, -4, -42, 12);ctx.closePath();ctx.fill();ctx.stroke();
    ctx.fillStyle = trim;ctx.beginPath();ctx.roundRect(18, -40, 18, 8, 4);ctx.fill();ctx.stroke();
  }
  else if (name === 'curly-hair') {
    ctx.fillStyle = hair;for (const [x, y, r] of [[-34, -26, 14], [-20, -42, 16], [0, -48, 17], [20, -42, 16], [34, -26, 14]]) { ctx.beginPath();ctx.arc(x, y, r, 0, Math.PI * 2);ctx.fill();ctx.stroke(); }
  }
  else if (name === 'lab-coat') { ctx.fillStyle = '#F4F7FA';ctx.beginPath();ctx.roundRect(-37, -146, 74, 96, [20, 20, 6, 6]);ctx.fill();ctx.stroke();ctx.fillStyle = trim;ctx.beginPath();ctx.moveTo(-3, -143);ctx.lineTo(3, -143);ctx.lineTo(3, -52);ctx.lineTo(-3, -52);ctx.fill(); }
  else if (name === 'apron') { ctx.fillStyle = trim;ctx.beginPath();ctx.roundRect(-24, -122, 48, 66, [8, 8, 6, 6]);ctx.fill();ctx.stroke(); }
  else if (name === 'scarf') { ctx.fillStyle = trim;ctx.beginPath();ctx.roundRect(-30, -150, 60, 16, 7);ctx.fill();ctx.stroke();ctx.beginPath();ctx.roundRect(8, -138, 14, 40, 5);ctx.fill();ctx.stroke(); }
  else if (name === 'tie') { ctx.fillStyle = trim;ctx.beginPath();ctx.moveTo(-6, -142);ctx.lineTo(6, -142);ctx.lineTo(9, -100);ctx.lineTo(0, -90);ctx.lineTo(-9, -100);ctx.closePath();ctx.fill();ctx.stroke(); }
  else if (name === 'glasses') { ctx.lineWidth = 3;for (const x of [-15, 15]) { ctx.beginPath();ctx.arc(x, -1, 10, 0, Math.PI * 2);ctx.stroke(); }ctx.beginPath();ctx.moveTo(-5, -1);ctx.lineTo(5, -1);ctx.stroke(); }
  else if (name === 'hard-hat') { ctx.fillStyle = trim;ctx.beginPath();ctx.moveTo(-46, -16);ctx.bezierCurveTo(-46, -78, 46, -78, 46, -16);ctx.closePath();ctx.fill();ctx.stroke();ctx.beginPath();ctx.roundRect(-52, -20, 104, 10, 5);ctx.fill();ctx.stroke(); }
  else if (name === 'explorer-hat') { ctx.fillStyle = trim;ctx.beginPath();ctx.ellipse(0, -22, 62, 12, 0, 0, Math.PI * 2);ctx.fill();ctx.stroke();ctx.beginPath();ctx.moveTo(-34, -26);ctx.bezierCurveTo(-34, -72, 34, -72, 34, -26);ctx.closePath();ctx.fill();ctx.stroke(); }
  else if (name === 'cap') { ctx.fillStyle = trim;ctx.beginPath();ctx.moveTo(-42, -16);ctx.bezierCurveTo(-42, -74, 42, -74, 42, -16);ctx.closePath();ctx.fill();ctx.stroke();ctx.beginPath();ctx.roundRect(10, -24, 48, 9, 4);ctx.fill();ctx.stroke(); }
}
const BODY_ACCESSORIES = new Set(['lab-coat', 'apron', 'scarf', 'tie', 'hoodie']);
function drawCharacter(ctx, { time, gaze = [], staged, rear, cues = [], faceCues = [], walk = [], words = [], shirt = '#F07472', skin = '#FFE0C4', pants = '#404C77', accessories = [], trim = '#66D9CC', hair }) {
  const acting = actingAt(cues, time);
  for (const cue of faceCues) { if (cue.at > time) break; acting.expression = cue.expression; }
  const face = EXPRESSIONS[acting.expression], ink = '#17263D';
  const stroke = (points, color, width) => { ctx.strokeStyle = color;ctx.lineWidth = width;ctx.beginPath();points.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](...p));ctx.stroke(); };
  const limb = (root, a, b, l1, l2, color, width) => { const r = radians(90 - a), s = radians(90 - a - b); const elbow = [root[0] + Math.cos(r) * l1, root[1] + Math.sin(r) * l1], tip = [elbow[0] + Math.cos(s) * l2, elbow[1] + Math.sin(s) * l2];stroke([root, elbow, tip], ink, width + 6);stroke([root, elbow, tip], color, width);return tip; };
  ctx.save();ctx.lineJoin = 'round';ctx.lineCap = 'round';ctx.translate(0, staged ? 0 : Math.sin(time * 2.8) * 1.5);
  const walking = walk.some(range => time >= range.from && time < range.to);
  for (const x of [-21, 21]) {
    const stride = walking ? Math.sin(time * 10 + (x < 0 ? 0 : Math.PI)) * 18 : 0;
    stroke([[x, -61], [x + stride * 0.4, -25], [x + 3 + stride, walking ? -Math.max(0, stride * 0.2) : 0]], ink, 19);
    stroke([[x, -61], [x + stride * 0.4, -25], [x + 3 + stride, walking ? -Math.max(0, stride * 0.2) : 0]], pants, 12);
    stroke([[x - 3 + stride, 0], [x + 15 + stride, 0]], ink, 17);
  }
  const left = limb([29, -131], acting.angles.arm_left, acting.angles.arm_left_lower, 38, 35, skin, 16);
  const right = limb([-29, -131], acting.angles.arm_right, acting.angles.arm_right_lower, 38, 35, skin, 16);
  for (const hand of [left, right]) { ctx.fillStyle = skin;ctx.strokeStyle = ink;ctx.lineWidth = 3;ctx.beginPath();ctx.arc(...hand, 10, 0, Math.PI * 2);ctx.fill();ctx.stroke(); }
  if (staged && acting.angles.arm_left > 10) {
    ctx.save();ctx.translate(...left);ctx.rotate(radians(180 - acting.angles.arm_left - acting.angles.arm_left_lower));
    ctx.scale(1,clamp((acting.angles.arm_left-10)/60,0,1));
    for (const [color, width] of [[ink, 8], [skin, 4.5]]) {
      for (const x of [-7,-2,3,8]) stroke([[x*.75,-4],[x,-19+Math.abs(x)*.55]], color,width);
      stroke([[-6,2],[-14,-6]],color,width);
    }
    ctx.fillStyle=skin;ctx.beginPath();ctx.arc(0,0,9,0,Math.PI*2);ctx.fill();ctx.restore();
  }
  ctx.fillStyle = shirt;ctx.strokeStyle = ink;ctx.lineWidth = 4;ctx.beginPath();ctx.roundRect(-34, -143, 68, 87, [20, 20, 10, 10]);ctx.fill();ctx.stroke();
  for (const name of accessories) if (BODY_ACCESSORIES.has(name)) drawAccessory(ctx, name, ink, trim);
  ctx.save();ctx.translate(0, -180);ctx.rotate(radians(acting.angles.head));
  const hairColor = hair ?? ink;
  if (accessories.includes('long-hair')) drawLongHair(ctx, hairColor, ink);
  ctx.fillStyle = skin;ctx.strokeStyle = ink;ctx.lineWidth = 4;ctx.beginPath();ctx.ellipse(0, 0, 42, 48, 0, 0, Math.PI * 2);ctx.fill();ctx.stroke();
  ctx.fillStyle = hairColor;ctx.beginPath();ctx.moveTo(-41, -11);ctx.bezierCurveTo(-55, -69, 55, -68, 40, -8);ctx.lineTo(30, -30);ctx.quadraticCurveTo(0, -12, -32, -28);ctx.closePath();ctx.fill();
  if (rear) {
    ctx.beginPath();ctx.ellipse(0,-5,43,46,0,0,Math.PI*2);ctx.fill();
    stroke([[-26,-23],[-15,-31],[2,-34]],'#344961',5);
    if (accessories.includes('long-hair')) drawLongHair(ctx, hairColor, ink);
    ctx.restore();ctx.restore();return acting;
  }
  let dx=0,dy=0,closing=false;
  for (const cue of gaze) {
    if (time < cue.at) break;
    const dt=time-cue.at, k=Math.min(1,dt/.14);
    dx+=(cue.x*4.6-dx)*k;dy+=(cue.y*3-dy)*k;
    closing=cue.blink && dt<.1;
  }
  const blink = closing || !staged && time % 3.8 > 3.64 || face.eyes?.shape === 'closed', eyeScale = face.eyes?.scale?.[1] ?? 1;
  if (staged && !blink) for (const x of [-15,15]) {
    ctx.fillStyle='#FFFFFF';ctx.beginPath();ctx.ellipse(x,-1,10,10*eyeScale,0,0,Math.PI*2);ctx.fill();
  }
  for (const x of [-15, 15]) {
    ctx.fillStyle=ink;ctx.beginPath();
    ctx.ellipse(x+(blink?0:dx),-1+(blink?0:dy),closing?9:4.5,blink?1.2:6*eyeScale,0,0,Math.PI*2);ctx.fill();
    const tilt=face.brows?.shape==='angry'?(x<0?4:-4):face.brows?.shape==='sad'?(x<0?-4:4):face.brows?.angle?-3:0;
    const brow=gaze.length && acting.expression==='surprised'?-19:-15;
    stroke([[x-6,brow-tilt],[x+6,brow+tilt]],ink,3);
  }
  const spoken = words.find(w => time >= w.start && time < w.end), openness = spoken ? 3 + 5 * Math.abs(Math.sin((staged ? time-spoken.start : time) * 17)) : face.mouth?.shape === 'open' ? 8 : 0;
  if (openness) { ctx.fillStyle = '#27324B';ctx.beginPath();ctx.ellipse(0, 23, acting.expression === 'surprised' ? 6 : 9, openness, 0, 0, Math.PI * 2);ctx.fill(); }
  else {
    const curve = gaze.length && acting.expression==='thinking' ? 18 :
      staged && acting.expression === 'neutral' ? 22 : (face.mouth?.scale?.[1] ?? 0.7) < 0 ? 13 : 33;
    ctx.strokeStyle=ink;ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(-10,22);ctx.quadraticCurveTo(0,curve,10,22);ctx.stroke();
  }
  for (const name of accessories) if (!BODY_ACCESSORIES.has(name)) drawAccessory(ctx, name, ink, trim, hairColor);
  ctx.restore();ctx.restore();return acting;
}
module.exports = { ACCESSORIES, POSES, EXPRESSIONS, solveTwoBone, actingAt, drawCharacter };
