'use strict';
// Local oscillators only. A gap silences the entire bed, never a syllable of the master take.
function renderScore(score, { words, duration }) {
  const at = c => words[c.word][c.edge]+(c.offset ?? 0);
  const ticks = score.ticks.map(at);
  const hits = (score.hits ?? []).map(h => ({ at:at(h), kind:h.kind, gain:h.gain ?? 1 }));
  const swells = (score.swell ?? []).map(s => ({ a:words[s.fromWord].start, b:words[s.toWord]?.start ?? duration, gain:s.gain }));
  const gaps = score.silence.map(s => {
    const end = words[s.beforeWord]?.start ?? duration;
    return [end - s.seconds, end];
  });
  const wav = require('../steps/music-generate').renderProcedural({
    duration, beat:1.75, drums:0, chords:[[110,164.81,220],[110,155.56,220]],
    energyEnd:.62, fadeIn:.65, fadeOut:.7, seed:24
  });
  const wave = (hz,t) => Math.sin(2*Math.PI*hz*t);
  // Deterministic noise: the same story always renders the same bytes.
  const noise = n => { const x = Math.sin(n*12.9898)*43758.5453; return (x-Math.floor(x))*2-1; };
  const impact = (kind,dt) => {
    if (kind === 'thud') return dt < .6 ? 15000*Math.exp(-dt*13)*wave(54,dt) : 0;
    if (kind === 'sharp') return dt < .45 ? 14000*Math.exp(-dt*20)*(wave(2650,dt)+.5*wave(3980,dt)) : 0;
    if (kind === 'page') return dt < .3 ? 4200*Math.min(1,dt*60)*Math.exp(-dt*13)*noise(Math.round(dt*48000)) : 0;
    return (dt < .7 ? 12000*Math.exp(-dt*9)*wave(66,dt) : 0) + (dt > .22 && dt < .3 ? 2600*Math.exp(-(dt-.22)*70)*wave(1700,dt) : 0);
  };
  for (let k=44; k<wav.length; k+=4) {
    const t=(k-44)/192000;
    let gain=Math.min(1,t*8,(duration-t)*8);
    for (const [a,b] of gaps) gain=Math.min(gain,Math.max(0,(a-t)*30,(t-b)*30));
    let hum = 1;
    for (const s of swells) hum = Math.max(hum, t < s.a ? 1 : t >= s.b ? s.gain : 1+(s.gain-1)*(t-s.a)/(s.b-s.a));
    let fx = hum*(450*wave(score.humHz*2,t)+150*wave(score.humHz*4,t));
    for (let i=0;i<ticks.length;i++) { const at=ticks[i];
      const dt=t-at;
      if (dt>=0 && dt<.15) fx+=7000*Math.exp(-dt*65)*(wave(i%2?1080:1380,dt)+.4*wave(3010,dt));
    }
    let hit = 0;
    for (const h of hits) if (t >= h.at && t < h.at+.8) hit += h.gain*impact(h.kind,t-h.at);
    for (const p of [k,k+2]) wav.writeInt16LE(Math.max(-32768,Math.min(32767,Math.round(gain*(wav.readInt16LE(p)*.68+fx)+hit))),p);
  }
  return wav;
}
module.exports={renderScore};
