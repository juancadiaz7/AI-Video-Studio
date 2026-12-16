// Native Motion Canvas vectors; MIT starter © 2022 motion-canvas.
// Acting/captions are sampled from the shared validated studio contract, never story-specific code.
import {Circle, Img, Line, Node, Path, Rect, Txt, makeScene2D} from '@motion-canvas/2d';
import {createSignal, tween} from '@motion-canvas/core';
import data from './data';
export default makeScene2D(function* (view) {
  const clock = createSignal(0), ink = '#17263D';
  const state = (i: number): any => data.frames[Math.min(data.frames.length - 1, Math.floor(clock() * data.fps + 0.00001))][i];
  const center = (x: number, y: number): [number, number] => [x - data.width / 2, y - data.height / 2];
  view.add(<Rect width={'100%'} height={'100%'} fill={'#F6F7FB'}/>);
  data.layers.forEach((layer: any, i: number) => {
    const opacity = () => state(i).visible ? state(i).opacity : 0;
    const position = (): [number, number] => center(state(i).x, state(i).y);
    if (layer.type === 'fill') view.add(<Rect width={'100%'} height={'100%'} fill={layer.color} opacity={opacity}/>);
    if (layer.type === 'image') view.add(<Img src={data.assets[layer.src]} height={layer.height} position={position} scale={() => state(i).scale} rotation={() => state(i).rotation} opacity={opacity}/>);
    if (layer.type === 'label') view.add(<Txt text={layer.text} fontFamily={'Arial'} fontWeight={700} fontSize={layer.fontSize} width={layer.maxWidth} fill={layer.color ?? ink} position={position} scale={() => state(i).scale} opacity={opacity}/>);
    if (layer.type === 'captions') {
      const box = () => state(i).captionLayout, active = () => state(i).activeWord ?? -1;
      view.add(<Rect position={() => box() && active() >= 0 ? center(box().words[active()].x + box().words[active()].width / 2, box().y) : [0,0]} width={() => box() && active() >= 0 ? box().words[active()].width + box().size * 0.32 : 0} height={() => box()?.size * 1.32 || 0} radius={() => box()?.size * 0.18 || 0} fill={layer.captionStyle?.accent ?? '#66D9CC'} opacity={() => box() && active() >= 0 ? 1 : 0}/>);
      for (let word = 0; word < (layer.maxWords ?? 3); word++) view.add(<Txt text={() => box()?.words[word]?.text ?? ''} position={() => box()?.words[word] ? center(box().words[word].x + box().words[word].width / 2, box().y) : [0,0]} fontFamily={'Arial'} fontWeight={700} fontSize={() => box()?.size ?? 36} fill={() => active() === word ? ink : '#FFFFFF'} stroke={() => active() === word ? null : ink} lineWidth={() => active() === word ? 0 : (box()?.size ?? 36) * 0.13} strokeFirst opacity={() => box()?.words[word] ? 1 : 0}/>);
    }
    if (layer.type === 'character') {
      const angle = (part: string) => state(i).acting.angles[part] ?? 0;
      const arm = (side: number): [number, number][] => {
        const key = side > 0 ? 'arm_left' : 'arm_right', a = (90 - angle(key)) * Math.PI / 180, b = (90 - angle(key) - angle(key + '_lower')) * Math.PI / 180;
        const x = side * 29, y = -131, ex = x + Math.cos(a) * 38, ey = y + Math.sin(a) * 38;
        return [[x,y],[ex,ey],[ex + Math.cos(b) * 35, ey + Math.sin(b) * 35]];
      };
      const leg = (side: number): [number, number][] => { const x = side * 21, stride = state(i).stride * (side < 0 ? 1 : -1);return [[x,-61],[x + stride * 0.4,-25],[x + 3 + stride,0]]; };
      view.add(<Node position={() => center(state(i).x, state(i).y + state(i).bob)} scale={() => [state(i).scale * (layer.flipX ? -1 : 1), state(i).scale]} rotation={() => state(i).rotation} opacity={opacity}>
        {[-1,1].map(side => <Node><Line points={() => leg(side)} stroke={ink} lineWidth={19} lineCap={'round'} lineJoin={'round'}/><Line points={() => leg(side)} stroke={'#404C77'} lineWidth={12} lineCap={'round'} lineJoin={'round'}/><Line points={() => arm(side)} stroke={ink} lineWidth={22} lineCap={'round'} lineJoin={'round'}/><Line points={() => arm(side)} stroke={layer.skin ?? '#FFE0C4'} lineWidth={16} lineCap={'round'} lineJoin={'round'}/><Circle position={() => arm(side)[2]} size={20} fill={layer.skin ?? '#FFE0C4'} stroke={ink} lineWidth={3}/></Node>)}
        <Rect position={[0,-99.5]} size={[68,87]} radius={12} fill={layer.shirt ?? '#F07472'} stroke={ink} lineWidth={4}/>
        <Node position={[0,-180]} rotation={() => angle('head')}>
          <Circle size={[84,96]} fill={layer.skin ?? '#FFE0C4'} stroke={ink} lineWidth={4}/>
          <Path data={'M-41 -11 C-55 -69 55 -68 40 -8 L30 -30 Q0 -12 -32 -28 Z'} fill={ink}/>
          {[-15,15].map(x => <Node><Circle position={[x,-1]} size={() => [9,state(i).blink ? 2.4 : state(i).acting.expression === 'surprised' ? 14.4 : 12]} fill={ink}/><Line points={() => { const e = state(i).acting.expression, tilt = e === 'angry' ? (x < 0 ? 4 : -4) : ['sad','worried'].includes(e) ? (x < 0 ? -4 : 4) : e === 'thinking' ? -3 : 0;return [[x - 6,-15 - tilt],[x + 6,-15 + tilt]]; }} stroke={ink} lineWidth={3} lineCap={'round'}/></Node>)}
          <Circle position={[0,23]} size={() => [state(i).acting.expression === 'surprised' ? 12 : 18,Math.max(1,state(i).mouth * 2)]} fill={ink} opacity={() => state(i).mouth ? 1 : 0}/>
          <Path data={() => ['sad','worried','angry'].includes(state(i).acting.expression) ? 'M-10 22 Q0 13 10 22' : 'M-10 22 Q0 33 10 22'} stroke={ink} lineWidth={3} lineCap={'round'} opacity={() => state(i).mouth ? 0 : 1}/>
        </Node>
      </Node>);
    }
  });
  yield* tween(data.duration, p => clock(p * data.duration));
});
