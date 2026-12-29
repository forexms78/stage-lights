// node --test (22.15 이상) — 박자표: 언제 무엇이 켜지는지, 깜빡임이 초당 2.1회를 넘지 않는지, 움직임 줄이기에서 꺼지는지
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const three = new URL('./vendor/three.module.js', import.meta.url).href;
registerHooks({ resolve: (name, context, next) => next(name === 'three' ? three : name, context) });
const { cues, createStageLights, MAX_FLASH_HZ } = await import('./stage-lights.js');
const { Scene } = await import('three');

const fixtures = [
  { type: 'beam', position: [-5, 8, 0], direction: [0, 0.5, 1] },
  { type: 'laser', position: [-4, 1, 1] }, { type: 'laser', position: [4, 1, 1] }, { type: 'laser', position: [-2, 1, 1] }, { type: 'laser', position: [2, 1, 1] },
  { type: 'flame', position: [-3, 1, 1] }, { type: 'co2', position: [3, 1, 1] }, { type: 'strobe', position: [0, 8, 0] },
  ...[0, 1, 2, 3, 4].map((i) => ({ type: 'firework', position: [i, 40, -30] })),
];
const lit = (fx) => new Set(fx.group.children.filter((o) => o.visible && o.userData.effect).map((o) => o.userData.effect));
const part = (fx, name) => fx.group.getObjectByName(name);

// 화면에 나가는 값을 매 프레임 읽어, 밝아지기 시작한 때와 짝이 바뀐 때의 가장 짧은 간격(초)을 잰다
function watch(fx) {
  const last = {}, was = {}, up = {}, shortest = {}, count = {};
  let time = 0;
  const w = {
    shortest, count,
    step(dt, beat) {
      fx.update(dt, beat);
      time += dt;
      const started = (k, yes) => {
        if (!yes) return;
        if (k in last) shortest[k] = Math.min(shortest[k] ?? Infinity, time - last[k]);
        last[k] = time;
        count[k] = (count[k] ?? 0) + 1;
      };
      const now = {
        번쩍임: part(fx, 'strobe').material.uniforms.strobeE.value, 불기둥: part(fx, 'flame').material.uniforms.eE.value,
        장면빛: fx.flash.r, 킥: part(fx, 'beams').instanceColor.array[0], 레이저: part(fx, 'laser-lines').material.uniforms.laserOn.value,
        CO2: part(fx, 'co2').material.uniforms.eE.value, 불꽃: -Math.min(...part(fx, 'firework-shells').material.uniforms.shot.value.toArray()), // 새로 터지면 0 으로 뛴다
      };
      for (const k in now) {
        const d = now[k] - (was[k] ?? now[k]);
        started(k, d > 1e-6 && !up[k]);
        if (d) up[k] = d > 0; // 차오르다 멈춘 것은 다시 켜진 것이 아니다. 어두워져야 다음 번을 센다
        was[k] = now[k];
      }
      const dots = part(fx, 'laser-dots'), pair = dots.visible ? dots.geometry.attributes.lit.array.join('') : undefined; // 꺼져 있는 동안은 세지 않는다
      started('짝', was.pair && pair && pair !== was.pair);
      was.pair = pair;
    },
  };
  w.step(0); // 처음 값을 읽어 둔다
  return w;
}
const within = (w, label) => { for (const [k, s] of Object.entries(w.shortest)) assert.ok(s >= 1 / MAX_FLASH_HZ - 1e-9, `${label} ${k}: ${s.toFixed(3)}초 간격`); };

test('박자표: 32박 한 바퀴에서 정해진 박에 시작한다', () => {
  const on = (key, yes = Boolean) => [...Array(32).keys()].filter((b) => yes(cues(b)[key]));
  assert.deepEqual(on('flame'), [0, 8, 16, 24]);
  assert.deepEqual(on('co2'), [0, 16]);
  assert.deepEqual(on('strobe'), [0, 28, 29, 30, 31]);
  assert.deepEqual(on('laser'), [...Array(16).keys(), 28, 29, 30, 31]);
  assert.deepEqual(on('firework', (i) => i >= 0), [0, 2, 4, 6, 16, 18, 20, 22]);
  assert.deepEqual(cues(40), cues(8));
});

test('박 맞춤: 실제로도 그 박에 켜지고, 120bpm 을 넘으면 두 박에 한 번 뛴다', () => {
  for (const [bpm, strobe] of [[60, [0, 28, 29, 30, 31]], [120, [0, 28, 29, 30, 31]], [174, [0, 28, 30]]]) {
    const fx = createStageLights(new Scene(), { fixtures, bpm, reducedMotion: false }), hits = { strobeE: [], eE: [] }, was = {};
    while (fx.beat < 32) {
      fx.update(1 / 60);
      for (const [k, name] of [['strobeE', 'strobe'], ['eE', 'flame']]) {
        const now = part(fx, name).material.uniforms[k].value;
        if (now > 0 && (k === 'strobeE' ? now > (was[k] ?? 0) : !was[k])) hits[k].push(Math.floor(fx.beat));
        was[k] = now;
      }
    }
    assert.deepEqual(hits.strobeE.filter((b) => b < 32), strobe, `${bpm}bpm`);
    assert.deepEqual(hits.eE.filter((b) => b < 32), [0, 8, 16, 24], `${bpm}bpm`);
  }
});

test('깜빡임: 고정된 빠르기에서 초당 2.1회를 넘지 않는다', () => {
  for (const bpm of [30, 90, 120, 121, 126, 174, 240, 999]) { // 999 는 240 으로 묶인다
    const w = watch(createStageLights(new Scene(), { fixtures, bpm, reducedMotion: false }));
    for (let i = 0; i < 70 * 60; i++) w.step(1 / 60);
    within(w, `${bpm}bpm`);
    assert.ok(w.count.번쩍임 > 3 && w.count.킥 > 30 && w.count.짝 > 15);
  }
});

test('깜빡임: 빠르기를 흔들고 박을 덮어쓰고 프레임이 들쭉날쭉해도 넘지 않는다', () => {
  let a = 7; // 씨앗을 고정한 난수
  const rnd = () => (a = (a * 48271) % 2147483647) / 2147483647;
  const wild = {
    '빠르기 흔들기': (fx) => { fx.bpm = 60 + rnd() * 180; },
    '126 경계 오가기': (fx) => { fx.bpm = rnd() < 0.5 ? 119 : 127; },
    '박 되돌리기': (fx) => fx.beat + (rnd() < 0.3 ? -rnd() * 2 : rnd() * 0.3),
    '아무 박': () => rnd() * 64,
    '번쩍이는 박 근처': () => 27.8 + rnd() * 1.5,
    '한꺼번에': (fx) => { fx.bpm = 60 + rnd() * 180; return rnd() < 0.5 ? rnd() * 64 : undefined; },
  };
  for (const [name, shake] of Object.entries(wild)) {
    const fx = createStageLights(new Scene(), { fixtures, reducedMotion: false }), w = watch(fx);
    for (let i = 0; i < 20000; i++) { const dt = rnd() < 0.1 ? 0 : rnd() * 0.1; w.step(dt, shake(fx)); }
    within(w, name);
    assert.ok(w.count.킥 > 10, name);
  }
});

test('멈춤: dt 가 0 이면 박을 옮겨도 새로 켜지지 않는다', () => {
  const fx = createStageLights(new Scene(), { fixtures, reducedMotion: false }), w = watch(fx);
  for (let i = 0; i < 60; i++) w.step(1 / 60, 10 + i / 60);
  const before = { ...w.count };
  for (let i = 0; i < 640; i++) { fx.bpm = i % 2 ? 119 : 127; w.step(0, i / 10); }
  assert.deepEqual(w.count, before);
});

test('움직임 줄이기: 터지는 효과는 한 번도 켜지지 않고 느린 흐름만 남는다', () => {
  const fx = createStageLights(new Scene(), { fixtures, reducedMotion: true }), seen = new Set();
  for (let i = 0; i < 600; i++) { fx.update(1 / 30); lit(fx).forEach((k) => seen.add(k)); }
  assert.deepEqual([...seen].sort(), ['beam', 'haze', 'laser']);
  assert.equal(fx.flash.r, 0);
});

test('끄고 치우기: 끈 효과는 그리지 않고, dispose 뒤 장면이 빈다', () => {
  const scene = new Scene(), fx = createStageLights(scene, { fixtures, on: { flame: false }, reducedMotion: false });
  fx.update(0.1);
  fx.update(0.1);
  assert.ok(!lit(fx).has('flame') && lit(fx).has('laser') && lit(fx).has('firework'));
  fx.on.laser = false;
  fx.haze = 0;
  fx.update(0.1);
  assert.ok(!lit(fx).has('laser') && !lit(fx).has('haze'));
  fx.dispose();
  assert.equal(scene.children.length, 0);
  assert.throws(() => createStageLights(new Scene(), { fixtures: [{ type: 'lazer', position: [0, 0, 0] }] }), /모르는 기구/);
});
