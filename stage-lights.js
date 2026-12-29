// 공연 무대 조명 — 빛줄기 · 연무 · 레이저 · 불기둥 · CO2 · 번쩍임 등 · 불꽃놀이와 그 박자표. three.js(WebGLRenderer) 장면에 붙인다.
// https://github.com/forexms78/stage-lights · MIT License · Copyright (c) 2026 forexms78
//
// 빛의 원칙: 빛은 보이는 기구에서 나오고, 공기 중 밝기 ∝ 그 자리 연무 × 빛의 밀도(단면이 넓어질수록 옅다) × 시선이 지나는 두께.
//   그래서 근원에서 밝고 끝으로 옅어지며, 연무가 짙은 사람 키 높이에서 밝고, 하늘 높이에서는 흐려진다.
// 깜빡임: 번쩍임 · 킥 · 레이저 짝 바뀜 · 불기둥 · 불꽃은 모두 update 의 '맥'에서만 시작하고, 맥은 실제 시간으로 1/2.1초 안에 다시 뛰지 않는다.
//   그래서 빠르기를 흔들거나 박을 아무 값으로 덮어써도 초당 2.1회를 넘지 않는다. 움직임 줄이기면 맥이 뛰지 않고 느린 흐름만 남는다.
// 단위는 m, 위는 +y, 바닥은 y = 0.
import * as THREE from 'three';

export const EFFECTS = ['beam', 'haze', 'laser', 'flame', 'co2', 'strobe', 'firework'];
export const MAX_FLASH_HZ = 2.1;

const UP = new THREE.Vector3(0, 1, 0), WHITE = new THREE.Color(1, 0.96, 0.9);
const { clamp, euclideanModulo: mod } = THREE.MathUtils;
const smooth = (x) => THREE.MathUtils.smoothstep(x, 0, 1);

// 박자표 — 32박 한 바퀴. 그 박에 시작되는 것을 돌려준다. 순서를 바꾸려면 이 함수만 고친다(120bpm 을 넘으면 짝수 박만 본다)
export function cues(beat) {
  const b = mod(beat, 32);
  return {
    flame: b % 16 === 0 ? 1 : b % 8 === 0 ? 0.75 : 0, // 켜 두는 길이(박). 0 이면 시작하지 않는다
    co2: b % 16 === 0 ? 3 : 0,
    strobe: b === 0 || b >= 28,
    laser: b < 16 || b >= 28,
    firework: [0, 2, 4, 6].indexOf(b % 16), // 터지는 묶음(0~3). -1 이면 없음
  };
}

// 결정적 난수(mulberry32) — 새로 고쳐도 같은 그림
function random(a) {
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 이어 붙여도 이음매가 없는 값 잡음 — R · G 두 채널이 서로 다른 무늬
function noiseTexture(rnd) {
  const N = 128, data = new Uint8Array(N * N * 4).fill(255);
  const layer = (cells) => {
    const g = Array.from({ length: cells * cells }, rnd), at = (i, j) => g[(j % cells) * cells + (i % cells)];
    return (px, py) => {
      const x = (px / N) * cells, y = (py / N) * cells, i = Math.floor(x), j = Math.floor(y), u = smooth(x - i), v = smooth(y - j);
      return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
    };
  };
  const mixes = [[[0.55, layer(4)], [0.3, layer(8)], [0.15, layer(16)]], [[0.5, layer(4)], [0.3, layer(8)], [0.2, layer(32)]]];
  for (let k = 0; k < N * N; k++) mixes.forEach((m, ch) => { data[k * 4 + ch] = 255 * m.reduce((sum, [w, f]) => sum + w * f(k % N, Math.floor(k / N)), 0); });
  const t = new THREE.DataTexture(data, N, N);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = t.needsUpdate = true;
  return t;
}

// ---- 셰이더 조각 ----
// 공기 중 연무 짙기 — 사람 키 높이가 짙고 위로 갈수록 옅다. 결은 바람에 천천히 흐른다
const HAZE = `
  uniform sampler2D noiseTex; uniform float time, hazeAmt;
  float hazeAt(vec3 p) {
    float a = texture2D(noiseTex, p.xz * 0.021 + vec2(time * 0.011, time * 0.004)).r;
    float b = texture2D(noiseTex, vec2(p.x * 0.017 + p.z * 0.009 - time * 0.008, p.y * 0.045 + time * 0.006)).g;
    return hazeAmt * (0.25 + exp(-max(p.y - 2.0, 0.0) / 9.0)) * (0.12 + 2.2 * a * b);
  }`;
// 카메라를 향해 펴는 띠의 반폭(m): 멀어 px 화소보다 가늘어지면 그 굵기를 지킨다(밝기는 부르는 쪽이 반폭에 반비례로 줄인다)
const RIBBON = `
  uniform float vh;
  float ribbonW(vec3 p, float minW, float px) { return max(minW, px * max(distance(cameraPosition, p), 0.5) * 2.0 / (projectionMatrix[1][1] * vh)); }
  vec3 ribbonSide(vec3 along, vec3 p) { vec3 s = cross(along, p - cameraPosition); return s / max(length(s), 1e-5); }`;
// 점: 크기는 m. 멀어 기준 화소보다 작아지면 크기 대신 밝기를 줄인다
const POINT = `
  uniform float vh;
  float pointPx(vec4 mv, float size) {
    float px = size * projectionMatrix[1][1] * vh * 0.5 / max(0.1, -mv.z), mn = 1.6 * vh / 900.0;
    gl_PointSize = clamp(px, mn, vh * 0.3);
    return min(1.0, (px * px) / (mn * mn));
  }`;
// 세로축만 돌아 카메라를 보는 판의 옆 방향
const UPRIGHT = 'vec3 upright(vec3 at) { return normalize(vec3(cameraPosition.z - at.z, 0.0, at.x - cameraPosition.x) + 1e-5); }';
const END = `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>`;
const ADD = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true }; // 양면 투명은 three.js 가 두 번 그린다 — 한 번으로
// 불 · 김은 뒤를 가린다(더하기만 하면 밝은 화면 앞에서 하얗게 날아간다) — 미리 곱한 색 + 가리는 정도
const OVER = { ...ADD, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor };

// fixtures: [{ type, position, direction?, color?, size?, length? }] — type 은 beam · laser · flame · co2 · strobe · firework(position 이 터지는 자리)
// facing: 무대가 바라보는 쪽(관객 쪽) · on: 효과별 켜고 끄기 · haze: 연무 짙기 · low: 약한 기기용으로 수를 줄인다
export function createStageLights(scene, {
  fixtures = [], facing = [0, 0, 1], on = {}, bpm = 120, haze = 0.85, low = false,
  reducedMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
} = {}) {
  const group = new THREE.Group();
  group.name = 'stage-lights';
  const rnd = random(7), noise = noiseTexture(rnd);
  const u = Object.fromEntries(Object.entries({ time: 0, hazeAmt: 0, vh: 900, laserOn: 0, sheet: 0, flameT: 0, flameE: 0, co2T: 0, co2E: 0, strobeE: 0, shot: new THREE.Vector4(99, 99, 99, 99), next: new THREE.Vector4() }).map(([k, value]) => [k, { value }]));
  u.noiseTex = { value: noise };

  // 무대 축: f 앞(관객 쪽), s 옆. 기구 자리에서 무대의 폭 · 높이 · 가운데를 잰다
  const f = new THREE.Vector3(...facing).setY(0).normalize(), s = new THREE.Vector3().crossVectors(UP, f);
  const of = Object.fromEntries(EFFECTS.map((k) => [k, []]));
  for (const x of fixtures) {
    if (!of[x.type] || x.type === 'haze') throw new Error(`stage-lights: 모르는 기구 종류 "${x.type}" (beam, laser, flame, co2, strobe, firework)`);
    const d = x.direction ? new THREE.Vector3(...x.direction).normalize() : x.type === 'beam' ? UP : f;
    of[x.type].push({ o: new THREE.Vector3(...x.position), yaw: Math.atan2(d.dot(s), d.dot(f)), el: Math.asin(clamp(d.y, -1, 1)), c: new THREE.Color(x.color ?? WHITE), size: x.size ?? 1, length: x.length ?? 60 });
  }
  const { beam: beams, laser: lasers, flame: flames, co2, strobe: strobes, firework: shells } = of;
  const rig = [...beams, ...lasers, ...flames, ...co2, ...strobes];
  const range = (list) => (list.length ? [Math.min(...list), Math.max(...list)] : [0, 0]);
  const [s0, s1] = range(rig.map((x) => x.o.dot(s))), [f0, f1] = range(rig.map((x) => x.o.dot(f)));
  const mid = (s0 + s1) / 2, W = Math.max(8, s1 - s0), H = Math.max(4, range(rig.map((x) => x.o.y))[1]);
  for (const x of rig) x.u = ((x.o.dot(s) - mid) / W) * 2; // 무대 안 가로 자리(-1 ~ 1)
  const aim = (yaw, el, out) => out.copy(s).multiplyScalar(Math.sin(yaw) * Math.cos(el)).addScaledVector(f, Math.cos(yaw) * Math.cos(el)).addScaledVector(UP, Math.sin(el));

  const v = new THREE.Vector3(), dir = new THREE.Vector3(), side = new THREE.Vector3(), nrm = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
  const m4 = new THREE.Matrix4(), q4 = new THREE.Quaternion(), cc = new THREE.Color(), Z = new THREE.Vector3(0, 0, 1);
  // 그리는 자리(뷰포트)의 높이는 그리기 직전에 읽는다 — 부르는 쪽이 크기를 알려 주지 않아도 되고, 화면을 나눠 그려도 맞는다
  const view = new THREE.Vector4(), readHeight = (r) => { u.vh.value = r.getCurrentViewport(view).w; };
  const add = (effect, name, o) => { o.name = name; o.frustumCulled = false; o.userData.effect = effect; o.onBeforeRender = readHeight; group.add(o); return o; };
  const material = (vertexShader, fragmentShader, extra = ADD, uniforms = {}) => new THREE.ShaderMaterial({ uniforms: { ...u, ...uniforms }, vertexShader, fragmentShader: fragmentShader.replace(/}\s*$/, `${END}\n}`), ...extra });
  const attributes = (geo, attrs, Type) => { for (const [k, [a, size]] of Object.entries(attrs)) geo.setAttribute(k, new Type(a instanceof Float32Array ? a : new Float32Array(a), size)); return geo; };
  const instanced = (base, n, attrs) => { const g = new THREE.InstancedBufferGeometry().copy(base); g.instanceCount = n; return attributes(g, attrs, THREE.InstancedBufferAttribute); };
  const points = (effect, name, attrs, vertex) => add(effect, name, new THREE.Points(attributes(new THREE.BufferGeometry(), attrs, THREE.BufferAttribute), material(
    `${POINT}\nvarying vec3 vC;\n${vertex}`,
    'varying vec3 vC;\nvoid main() { gl_FragColor = vec4(vC * pow(max(1.0 - length(gl_PointCoord - 0.5) * 2.0, 0.0), 3.0), 1.0); }')));
  const xyz = (list) => list.flatMap((x) => x.o.toArray()), rgb = (list) => list.flatMap((x) => x.c.toArray());

  // ---- 기구 몸통: 빛이 나오는 자리에 검은 상자 하나씩. 장면에 기구 모형이 이미 있으면 이 메시만 숨긴다 ----
  const housing = add(null, 'housing', new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0x15171c, roughness: 0.6 }), Math.max(1, rig.length)));
  housing.count = rig.length;
  const seat = (i, x, d, w, h, len) => housing.setMatrixAt(i, m4.compose(v.copy(x.o).addScaledVector(d, -len / 2 - 0.08), q4.setFromUnitVectors(Z, d), nrm.set(w, h, len)));
  rig.forEach((x, i) => {
    if (flames.includes(x) || co2.includes(x)) seat(i, x, UP, 0.5, 0.5, 0.3);
    else if (strobes.includes(x)) seat(i, x, f, 1.7 * x.size, 0.45, 0.12);
    else seat(i, x, aim(x.yaw, x.el, dir), 0.55, 0.3, 0.45);
  });

  // ---- 1. 빛줄기 ----
  // 꼭짓점이 렌즈인 원뿔(길이 1, 반지름 1 — 인스턴스 행렬이 길이 · 폭을 준다). 뒷면만 그려 한 화소에 한 번 칠한다(카메라가 원뿔 안이어도 보인다)
  let beamMesh, lens;
  if (beams.length) {
    beamMesh = add('beam', 'beams', new THREE.InstancedMesh(new THREE.ConeGeometry(1, 1, low ? 10 : 16, 1, true).rotateX(Math.PI).translate(0, 0.5, 0), material(`
      varying vec3 vW, vO, vA, vCol; varying float vLen, vWide, vFar;
      void main() {
        mat4 im = modelMatrix * instanceMatrix;
        // 멀리서 보면 가는 빛줄기가 한 화소 아래로 사라진다 — 거리만큼 굵히고 밝힌다. 굵히는 몫은 1.5배 안(더 굵으면 회색 연기 기둥이 된다)
        float far = smoothstep(60.0, 260.0, distance(cameraPosition, im[3].xyz)), wk = 1.0 + 0.5 * far;
        vec4 wp = im * vec4(position.x * wk, position.y, position.z * wk, 1.0);
        vW = wp.xyz; vO = im[3].xyz; vFar = far;
        vLen = length(im[1].xyz); vA = im[1].xyz / vLen; vWide = min(length(im[0].xyz) / vLen * wk, mix(1.0, 0.12, far));
        vCol = instanceColor * (1.0 + 0.6 * far);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`, `
      varying vec3 vW, vO, vA, vCol; varying float vLen, vWide, vFar;
      ${HAZE}
      void main() {
        // 시선과 빛줄기 축이 가장 가까운 점 → 그 점에서 축까지 거리 / 원뿔 반지름 = 단면 안 위치
        vec3 rd = normalize(vW - cameraPosition), w0 = cameraPosition - vO;
        float b = dot(rd, vA), d = dot(rd, w0), e = dot(vA, w0), den = max(1.0 - b * b, 1e-4);
        float s = clamp((e - b * d) / den, 0.0, vLen);
        vec3 q = vO + vA * s, pc = cameraPosition + rd * max((b * e - d) / den, 0.0);
        float r = max(s * vWide, 0.05), x = length(pc - q) / r;
        float prof = 1.3 * pow(max(0.0, 1.0 - x * x), 1.5);       // 가운데가 짙은 빛 속을 시선이 지나는 두께 — 가장자리에서 스르르 사라진다
        float thick = min(1.0 / max(sqrt(den), 0.3), 2.5);        // 축을 따라 보면 두께가 길다(카메라를 덮지 않게 묶는다)
        float k = prof * thick * 0.6 / (0.6 + r) * (1.0 - smoothstep(vLen * mix(0.55, 0.2, vFar), vLen, s)) * hazeAt(q) * smoothstep(2.0, 16.0, distance(q, cameraPosition));
        gl_FragColor = vec4(vCol * k, 1.0);
      }`, { ...ADD, side: THREE.BackSide }), beams.length));
    beamMesh.setColorAt(0, WHITE); // 셰이더를 미리 지을 때 instanceColor 가 있어야 한다
    // 렌즈 번짐: 겨눈 쪽이 카메라에 가까울수록 크고 밝다(정면이면 눈부시게 블룸에 걸린다)
    lens = points('beam', 'lenses', { position: [xyz(beams), 3], dir: [new Float32Array(beams.length * 3), 3], color: [new Float32Array(beams.length * 3), 3] }, `
      attribute vec3 dir, color;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        float face = pow(max(dot(dir, normalize(cameraPosition - position)), 0.0), 6.0);
        vC = color * (0.4 + 4.0 * face) * pointPx(mv, 0.4 + 2.5 * face);
      }`);
  }

  // ---- 2. 연무: 무대 앞 공기층. 카메라 쪽으로 세로축만 돌아 서는 판 몇 장 ----
  const hues = (beams.length ? beams : lasers.length ? lasers : [{ c: WHITE }]).map((x) => x.c).filter((c, i, a) => a.findIndex((o) => o.equals(c)) === i);
  const sheetsOfAir = (low ? [3, 24] : [3, 12, 24, 40]).map((k) => {
    const d = (W / 52) * k + 1, fall = Math.exp(-d / (W * 1.1)), p = s.clone().multiplyScalar(mid + (rnd() - 0.5) * W * 0.15).addScaledVector(f, f1 + d);
    return { p: [p.x, 0, p.z, rnd() * 50], size: [W * (1.15 + d / 40), H * 0.55 + d * 0.12], c: [hues[0], hues[1 % hues.length]].map((c) => c.clone().lerp(WHITE, 0.2).multiplyScalar(fall).toArray()) };
  });
  add('haze', 'haze', new THREE.Mesh(instanced(new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), sheetsOfAir.length, {
    iPos: [sheetsOfAir.flatMap((h) => h.p), 4], iSize: [sheetsOfAir.flatMap((h) => h.size), 2], iC1: [sheetsOfAir.flatMap((h) => h.c[0]), 3], iC2: [sheetsOfAir.flatMap((h) => h.c[1]), 3],
  }), material(`
    attribute vec4 iPos; attribute vec2 iSize; attribute vec3 iC1, iC2;
    varying vec2 vUv; varying vec3 vW, vC1, vC2; varying float vSeed;
    ${UPRIGHT}
    void main() {
      vW = iPos.xyz + upright(iPos.xyz) * position.x * iSize.x + vec3(0.0, position.y * iSize.y, 0.0);
      vUv = uv; vC1 = iC1; vC2 = iC2; vSeed = iPos.w;
      // 카메라가 판 바로 곁이면(그 판이 화면을 다 덮는데 거의 투명하다) 그리지 않는다
      gl_Position = distance(cameraPosition.xz, iPos.xz) < 5.0 ? vec4(0.0) : projectionMatrix * viewMatrix * vec4(vW, 1.0);
    }`, `
    uniform sampler2D noiseTex; uniform float time, hazeAmt;
    varying vec2 vUv; varying vec3 vW, vC1, vC2; varying float vSeed;
    void main() {
      float edge = smoothstep(0.0, 0.35, vUv.x) * (1.0 - smoothstep(0.65, 1.0, vUv.x)) * smoothstep(0.0, 0.1, vUv.y) * pow(max(1.0 - vUv.y, 0.0), 1.3);
      float n = texture2D(noiseTex, vec2(vUv.x * 1.3 + vSeed + time * 0.013, vUv.y * 0.7 - time * 0.009)).r;
      n *= texture2D(noiseTex, vec2(vUv.x * 2.1 - time * 0.008, vUv.y * 1.4 + vSeed)).g;
      vec3 c = mix(vC1, vC2, smoothstep(0.2, 0.8, vUv.x)) * 0.13;
      gl_FragColor = vec4(c * edge * smoothstep(5.0, 18.0, distance(cameraPosition, vW)) * hazeAmt * (0.2 + 2.4 * n), 1.0);
    }`)));

  // ---- 3. 레이저: 선 다발과 얇은 부채 시트. 좌우로 마주 보는 두 대가 짝이고, 한 박에 한 짝만 쏜다 ----
  const NL = low ? 4 : 8, pairs = Math.ceil(lasers.length / 2); // NL: 레이저 하나에 선 수
  [...lasers].sort((a, b) => a.u - b.u).forEach((L, i, a) => { L.pair = Math.min(i, a.length - 1 - i); L.side = Math.sign(L.u) || 1; });
  let laserDots, lines, sheets;
  if (lasers.length) {
    laserDots = points('laser', 'laser-dots', { position: [xyz(lasers), 3], color: [rgb(lasers), 3], lit: [new Float32Array(lasers.length), 1] }, `
      attribute vec3 color; attribute float lit; uniform float laserOn;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        vC = color * laserOn * lit * 2.5 * pointPx(mv, 0.35);
      }`);
    // 선: 카메라를 향해 펴는 띠 — 1~2 화소의 심과 옅은 번짐. 가늘어지는 만큼 밝기를 줄여 멀리서도 반짝이지 않는다
    const each = (fn) => lasers.flatMap((L) => Array(NL).fill(fn(L)).flat());
    lines = add('laser', 'laser-lines', new THREE.Mesh(instanced(new THREE.PlaneGeometry(1, 2).translate(0.5, 0, 0), lasers.length * NL, {
      iO: [each((L) => L.o.toArray()), 3], iD: [new Float32Array(lasers.length * NL * 3), 3], iC: [each((L) => L.c.toArray()), 3],
    }), material(`
      attribute vec3 iO, iD, iC; varying vec3 vW, vC; varying float vAcross, vS, vEnd, vK;
      ${RIBBON}
      void main() {
        vec3 p = iO + iD * position.x;
        float w = ribbonW(p, 0.012, 1.0) * 4.0;                  // 심의 네 배 폭(번짐 자리)
        vW = p + ribbonSide(iD, p) * position.y * w; vC = iC;
        vAcross = position.y * 4.0; vS = length(iD) * position.x; vEnd = position.x; vK = 0.048 / w;
        gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
      }`, `
      uniform float laserOn; varying vec3 vW, vC; varying float vAcross, vS, vEnd, vK;
      ${HAZE}
      void main() {
        float a = abs(vAcross), prof = exp(-a * a * 2.5) + 0.08 * exp(-a * 1.2);   // 심 + 옅은 번짐
        // 근원에서 밝고 40~60m 에서 사라진다(빛이 연무에 흩어져 줄어든다), 끝은 부드럽게 끊긴다
        float k = prof * vK * exp(-vS / 30.0) * (1.0 - smoothstep(0.7, 1.0, vEnd)) * hazeAt(vW) * laserOn * smoothstep(3.0, 18.0, distance(cameraPosition, vW));
        gl_FragColor = vec4(vC * min(k * 3.0, 1.6), 1.0);
      }`)));
    // 시트: 레이저마다 삼각형 하나(꼭짓점이 레이저, 끝이 부채). 안쪽에 훑는 줄무늬
    const tri = attributes(new THREE.BufferGeometry(), { position: [[0, 0, 0, -1, 0, 1, 1, 0, 1], 3], fan: [[0, 0, -1, 1, 1, 1], 2] }, THREE.BufferAttribute);
    sheets = add('laser', 'laser-sheets', new THREE.InstancedMesh(tri, material(`
      attribute vec2 fan; varying vec2 vF; varying vec3 vW, vC;
      void main() { vF = fan; vC = instanceColor; vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0); vW = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`, `
      uniform float laserOn, sheet; varying vec2 vF; varying vec3 vW, vC;
      ${HAZE}
      void main() {
        float a = vF.x / max(vF.y, 1e-3), scan = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(a * 23.0 + time * ${reducedMotion ? '0.72' : '9.0'}), 6.0);
        float k = scan * (1.0 - smoothstep(0.55, 1.0, vF.y)) / (0.4 + vF.y * 6.0) * hazeAt(vW) * laserOn * sheet * smoothstep(4.0, 25.0, distance(cameraPosition, vW));
        gl_FragColor = vec4(vC * k * 0.3, 1.0);
      }`), lasers.length));
    lasers.forEach((L, i) => sheets.setColorAt(i, L.c));
  }

  // ---- 4. 불기둥 · CO2: 바닥 노즐에서 솟는 기둥(카메라 쪽으로 세로축만 돌아 선다) ----
  const column = (effect, list, size, frag, uniforms) => list.length && add(effect, effect, new THREE.Mesh(instanced(new THREE.PlaneGeometry(1, 1, 1, 8).translate(0, 0.5, 0), list.length, {
    iPos: [list.flatMap((x, i) => [...x.o, i * 7.31]), 4], iSize: [list.map((x) => x.size), 1],
  }), material(`
    attribute vec4 iPos; attribute float iSize; uniform float eT; varying vec2 vUv; varying float vSeed;
    ${UPRIGHT}
    void main() {
      ${size}
      vec3 wp = iPos.xyz + upright(iPos.xyz) * position.x * wd * iSize * mix(1.0, top, uv.y) + vec3(0.0, uv.y * h * iSize, 0.0);
      vUv = uv; vSeed = iPos.w;
      gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
    }`, `
    uniform float eE, time; uniform vec3 tint; uniform sampler2D noiseTex; varying vec2 vUv; varying float vSeed;
    void main() {
      ${frag}
    }`, OVER, uniforms)));
  // 불기둥: 좁은 노즐의 희고 노란 심에서 솟아 위로 넓어지며 주황 → 검붉게 식고, 꼭대기는 혀 몇 덩이로 끊겨 떠오르며 그 위에 그을음이 남는다.
  // 가장자리는 크기가 다른 잡음 셋(fbm)으로 높이 따라 흔들어 세로 결이 보이지 않게 한다. 크기 1 의 높이는 9m 안팎
  column('flame', flames, `
      float s = fract(iPos.w * 0.37), e = max(eT - 0.12 * fract(iPos.w * 0.53), 0.0);   // 기둥마다 높이 ±15%, 시작이 0.1초 안팎 엇갈린다
      float h = (0.85 + 0.3 * s) * (9.0 * smoothstep(0.0, 0.12, e) + max(e - 0.3, 0.0) * 6.0), wd = 3.6, top = 1.3;`, `
      float y = vUv.y, x = vUv.x - 0.5, s = fract(vSeed * 0.37);
      vec2 q = vec2(vUv.x * 1.3 + vSeed, y * (0.75 + 0.3 * s) - time * (2.2 + 0.8 * s));
      float n = 0.5 * texture2D(noiseTex, q).r + 0.3 * texture2D(noiseTex, q * 2.1 + 0.37).g + 0.2 * texture2D(noiseTex, q * 4.3 - 0.11).r;
      float wdt = mix(0.06, 0.42, smoothstep(0.0, 0.55, y)) * (0.55 + 0.9 * n);
      float d = abs(x + (n - 0.5) * 0.3 * y + (s - 0.5) * 0.25 * y * y);   // 기둥마다 위가 한쪽으로 휜다
      float body = (1.0 - smoothstep(wdt * 0.7, wdt, d)) * smoothstep(0.0, 0.03, y);
      body *= clamp(1.0 - smoothstep(0.35 + 0.2 * s, 0.95, y) * (1.6 - 2.0 * n), 0.0, 1.0) * (1.0 - smoothstep(0.35 + 0.6 * n, 1.0, y)) * (1.0 - smoothstep(0.4, 0.5, abs(x)));   // 꼭대기에서 잡음이 몸통을 끊는다. 판 가장자리에서는 0
      float core = (1.0 - smoothstep(0.0, 0.45, y)) * (1.0 - smoothstep(0.0, wdt * 0.5, d));
      vec3 c = mix(mix(vec3(1.0, 0.42, 0.07), vec3(0.4, 0.05, 0.02), smoothstep(0.35, 0.9, y)), vec3(1.0, 0.85, 0.5) * 1.6, core);
      float smoke = smoothstep(0.6, 0.8, y) * (1.0 - smoothstep(0.8, 1.0, y)) * (1.0 - smoothstep(0.2, 0.5, d)) * n * (1.0 - body) * 0.5;   // 그을음: 빛 없이 뒤를 조금 가린다
      gl_FragColor = (vec4(c * body, body * mix(1.0, 0.85, smoothstep(0.3, 0.5, y))) + vec4(0.0, 0.0, 0.0, smoke)) * eE;   // 아래 3분의 1은 불투명 — 뒤 화면이 비치지 않는다`,
  { eT: u.flameT, eE: u.flameE });
  // CO2: 노즐에서 짧고 굵게 터져 곧바로 뭉게 김으로 퍼진다. 빛을 내지 않고 무대 빛을 받아 물든 반쯤 불투명한 김
  column('co2', co2, `
      float h = 3.5 * smoothstep(0.0, 0.15, eT) + eT * 2.5, wd = 1.2 + 4.0 * smoothstep(0.0, 1.5, eT), top = 1.8;`, `
      float y = vUv.y, x = abs(vUv.x - 0.5) * 2.0 / mix(0.2, 1.0, smoothstep(0.0, 0.45, y));   // 노즐에서 좁게 나와 벌어진다
      vec2 q = vec2(vUv.x * 1.1 + vSeed, y * 0.8 - time * 0.9);
      float n = 0.55 * texture2D(noiseTex, q).r + 0.45 * texture2D(noiseTex, q * 2.3 + 0.5).g;
      float a = (1.0 - smoothstep(0.1 + 0.6 * n, 1.0, x)) * smoothstep(0.0, 0.06, y) * (1.0 - smoothstep(0.5, 1.0, y + (n - 0.5) * 0.4));
      a = clamp(a * (0.6 + 0.8 * n), 0.0, 1.0) * 0.6;
      gl_FragColor = vec4(mix(vec3(0.75, 0.8, 0.88), tint, 0.4) * 0.35 * a, a) * eE;`,
  { eT: u.co2T, eE: u.co2E, tint: { value: hues[0].clone().lerp(WHITE, 0.5) } });

  // ---- 5. 번쩍임 등: 관객 쪽을 보는 흰 띠 ----
  if (strobes.length) {
    const bars = add('strobe', 'strobe', new THREE.InstancedMesh(new THREE.PlaneGeometry(1.6, 0.35), material(`
      varying vec2 vUv; varying vec3 vC;
      void main() { vUv = uv; vC = instanceColor; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`, `
      uniform float strobeE; varying vec2 vUv; varying vec3 vC;
      void main() { gl_FragColor = vec4(vC * 0.9 * (1.0 - smoothstep(0.7, 1.0, abs(vUv.x - 0.5) * 2.0)) * strobeE, 1.0); }`), strobes.length));
    strobes.forEach((x, i) => { bars.setMatrixAt(i, m4.compose(x.o, q4.setFromUnitVectors(Z, f), v.set(x.size, 1, 1))); bars.setColorAt(i, x.c); });
  }

  // ---- 6. 불꽃놀이: 솟는 불씨 → 가운데 번쩍임 → 속도만큼 꼬리를 끄는 불티. 크기 1 의 반지름은 20m ----
  if (shells.length) {
    const NS = low ? 110 : 280, part = shells.map((_, i) => i % 4); // 네 묶음으로 나눠 차례로 터진다
    const each = (fn) => shells.flatMap((x, i) => Array(NS).fill(fn(x, i)).flat());
    const dirs = shells.flatMap((x) => Array.from({ length: NS }, () => { const z = rnd() * 2 - 1, a = rnd() * 6.283, r = Math.sqrt(1 - z * z), R = 20 * x.size * (0.8 + 0.2 * rnd()); return [Math.cos(a) * r * R, z * R, Math.sin(a) * r * R, rnd()]; }).flat());
    add('firework', 'firework-sparks', new THREE.Mesh(instanced(new THREE.PlaneGeometry(1, 2).translate(0.5, 0, 0), dirs.length / 4, {
      iC: [each((x) => x.o.toArray()), 3], iPh: [each((_, i) => part[i]), 1], iCol: [each((x) => x.c.toArray()), 3], iD: [dirs, 4],
    }), material(`
      attribute vec3 iC, iCol; attribute vec4 iD; attribute float iPh; varying vec3 vC; varying float vAcross, vAlong, vTau; uniform vec4 shot;   // shot: 묶음마다 터진 뒤 흐른 시간(초)
      ${RIBBON}
      vec3 at(float t) { return iC + iD.xyz * (1.0 - exp(-2.4 * t)) - vec3(0.0, 2.0 * t * t, 0.0); }
      void main() {
        float tau = shot[int(iPh)], life = 2.6 + 1.2 * iD.w;
        vec3 head = at(tau), tail = at(max(tau - 0.11, 0.0));   // 꼬리 = 0.11초 전 자리(빠를수록 길다)
        vec3 p = mix(tail, head, position.x);
        float w = ribbonW(p, 0.1, 1.3);
        p += ribbonSide(head - tail + vec3(0.0, 1e-4, 0.0), p) * position.y * w;
        vAcross = position.y; vAlong = position.x; vTau = tau;
        float twinkle = tau > 1.2 ? step(0.45, fract(iD.w * 17.0 + tau * 3.1)) : 1.0;   // 사그라질 때 반짝반짝 꺼진다(불티마다 어긋나 화면은 깜빡이지 않는다)
        vC = iCol * 1.8 * min(1.0, 0.3 + tau * 4.0) * pow(max(1.0 - tau / life, 0.0), 1.4) * twinkle * min(1.0, 0.1 / w);   // 터진 첫 0.2초는 덜 밝게 — 한데 겹친 불티가 블룸으로 하늘을 덮지 않게
        gl_Position = tau <= life ? projectionMatrix * viewMatrix * vec4(p, 1.0) : vec4(0.0);
      }`, `
      varying vec3 vC; varying float vAcross, vAlong, vTau;
      void main() {
        // 터진 첫 0.3초는 꼬리 끝을 0 으로 — 가운데에 모이는 꼬리 끝이 덩어리로 빛나 블룸으로 번지지 않게
        gl_FragColor = vec4(vC * (1.0 - vAcross * vAcross) * mix(vAlong * vAlong, 0.25 + 0.75 * vAlong, smoothstep(0.1, 0.3, vTau)), 1.0);
      }`)));
    // 발마다 점 하나: 터지기 1초 전부터 땅에서 솟는 불씨, 터지는 순간 가운데의 큰 번쩍임(그 발의 색으로, 둘레 좁게)
    points('firework', 'firework-shells', { position: [xyz(shells), 3], ph: [part, 1], color: [rgb(shells), 3] }, `
      attribute float ph; attribute vec3 color; uniform vec4 shot, next;   // next: 다음 터짐까지 남은 시간(초)
      void main() {
        float tau = shot[int(ph)], up = next[int(ph)];
        bool rise = up < 1.0;
        if (!rise && tau > 0.6) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; vC = vec3(0.0); return; }
        vec4 mv = viewMatrix * vec4(position.x, rise ? position.y * (1.0 - up * up) : position.y, position.z, 1.0);
        gl_Position = projectionMatrix * mv;
        vC = rise ? vec3(1.0, 0.7, 0.35) * 1.2 * pointPx(mv, 0.6) : mix(color, vec3(1.0), 0.2) * 2.0 * exp(-tau * 14.0) * pointPx(mv, 2.0 * (0.4 + tau * 2.0));
      }`);
  }

  // ---- 동작 ----
  // 맥: 박 머리에서 한 번 뛴다. n 몇 번째 · beat 그 박 · phase 다음 맥까지 흐른 몫(0~1) · wait 뛴 뒤 실제로 흐른 초
  const pulse = { n: 0, beat: -1, phase: 1, wait: Infinity, cue: { laser: true } }, flame = { t: 99, len: 0 }, gas = { t: 99, len: 0 }; // t 시작한 뒤 초 · len 켜 두는 초
  const swell = ({ t, len }) => Math.min(1, 0.1 + t / 0.12) * clamp((len - t) / 0.25, 0, 1); // 맥과 같은 프레임에 켜지기 시작한다(0.1)
  // 빛줄기 동작: 16박마다 바뀌고 마지막 한 박 동안 넘어간다 — 0 제자리(처음 겨눈 쪽) · 1 교차 · 2 물결 · 3 두 맥에 한 번 오감 · 4 나란히
  const MOVES = [0, 2, 3, 1, 4, 0, 1, 3];
  const pose = (x, i, move, b) => {
    const odd = i % 2 ? 1 : -1;
    switch (move) {
      case 1: return [x.yaw - x.u * 0.9 + odd * 0.1, x.el - 0.17];
      case 2: return [x.yaw + 0.22 * Math.sin((b * Math.PI) / 4 + x.u * 3), x.el + 0.12 * Math.sin((b * Math.PI) / 2 + x.u * 2)];
      case 3: {
        // 두 맥에 한 번, 느리게 휩쓴다 — 맥마다 빠르게 휩쓸면 빛줄기가 지나는 자리가 초당 세 번 넘게 깜빡인다
        const k = pulse.n % 2 ? 1 : smooth(pulse.phase / 0.7), open = (pulse.n >> 1) % 2 ? k : 1 - k; // 0 모임 ↔ 1 벌어짐
        return [x.yaw + THREE.MathUtils.lerp(odd * 0.25 - x.u * 0.3, x.u * 0.1, open), x.el + THREE.MathUtils.lerp(-0.12, 0.1, open)];
      }
      case 4: return [x.yaw * 0.15, x.el > 0 ? 1.5 : x.el + 0.1];
      default: return [x.yaw, x.el + 0.05 * Math.sin(b * 0.2 + x.u)];
    }
  };
  const aimBeams = (beat) => {
    const part = Math.floor(pulse.beat / 16), still = reducedMotion, w = still ? 0 : smooth(beat - part * 16 - 15);
    const move = still ? 0 : MOVES[mod(part, MOVES.length)], next = MOVES[mod(part + 1, MOVES.length)], palette = still ? 0 : mod(part, 4); // 색도 16박마다: 그대로 · 첫 색 · 둘째 색 · 흰색 섞기
    beams.forEach((x, i) => {
      const [y0, e0] = pose(x, i, move, still ? beat * 0.02 : beat), [y1, e1] = pose(x, i, next, beat);
      aim(y0 + (y1 - y0) * w, e0 + (e1 - e0) * w, dir);
      const L = dir.y < -0.02 ? Math.min(x.length, x.o.y / -dir.y) : x.length, wide = L * 0.045 * x.size; // 아래로 겨누면 바닥에서 끝난다
      seat(i, x, dir, 0.45, 0.45, 0.6);
      beamMesh.setMatrixAt(i, m4.compose(x.o, q4.setFromUnitVectors(UP, dir), v.set(wide, L, wide)));
      cc.copy(palette === 1 ? hues[0] : palette === 2 ? hues[1 % hues.length] : palette === 3 && i % 2 ? WHITE : x.c).lerp(WHITE, 0.15).multiplyScalar(still ? 1 : 0.85 + 0.25 * (1 - pulse.phase) ** 3); // 킥마다 숨 쉰다(부드럽게)
      cc.toArray(lens.geometry.attributes.color.array, i * 3);
      dir.toArray(lens.geometry.attributes.dir.array, i * 3);
      beamMesh.setColorAt(i, cc);
    });
    beamMesh.instanceMatrix.needsUpdate = beamMesh.instanceColor.needsUpdate = housing.instanceMatrix.needsUpdate = true;
    lens.geometry.attributes.dir.needsUpdate = lens.geometry.attributes.color.needsUpdate = true;
  };

  // 짝 · 각 · 부채 폭이 박마다 바뀌고 박 머리에 옮겨 간다(짝수 박은 선 다발, 홀수 박은 시트가 짙다). 사람 위 2.6m 아래로는 쏘지 않는다.
  // 움직임 줄이기면 한 짝의 옅은 시트가 천천히 훑는다
  const aimLasers = (time) => {
    const { n } = pulse, k = smooth(pulse.phase / 0.25), ends = lines.geometry.attributes.iD;
    u.sheet.value = reducedMotion || n % 2 ? 1 : 0.3;
    lasers.forEach((L, li) => {
      const lit = L.pair === (reducedMotion ? pairs - 1 : mod(n, pairs));
      laserDots.geometry.attributes.lit.array[li] = lit ? 1 : 0;
      if (!lit) { // 쉬는 기구: 선 길이 0, 시트 크기 0
        sheets.setMatrixAt(li, m4.makeScale(0, 0, 0));
        ends.array.fill(0, li * NL * 3, (li + 1) * NL * 3);
        return;
      }
      // 짝이 같은 각을 좌우로 뒤집어 쓴다 — 바깥으로 벌어지거나 가운데서 X 로 엇갈린다. [좌우, 위아래, 부채 반각]
      const fan = (b) => (reducedMotion ? [0.15 + Math.sin(time * 0.18) * 0.3, 0.08 + 0.03 * Math.sin(time * 0.13), 0.5]
        : [(mod(Math.sin(b * 12.9898) * 43758.5453, 1) - 0.35) * 0.9, 0.03 + 0.08 * mod(b, 3), 0.16 + 0.4 * (mod(b * 7, 4) / 3)]);
      const was = fan(n - 1), [yaw, el, half] = fan(n).map((x, i) => was[i] + (x - was[i]) * k);
      const a = L.yaw + L.side * yaw;
      aim(a, Math.max(L.el + el, Math.asin(clamp((2.6 - L.o.y) / L.length, -0.9, 0.9)) + 0.01), dir).multiplyScalar(L.length);
      side.copy(s).applyAxisAngle(UP, a).multiplyScalar(Math.tan(half) * L.length);
      sheets.setMatrixAt(li, m4.makeBasis(side, nrm.crossVectors(dir, side).normalize(), dir).setPosition(L.o));
      for (let j = 0; j < NL; j++) v.copy(dir).addScaledVector(side, (j / (NL - 1)) * 2 - 1).setLength(L.length).toArray(ends.array, (li * NL + j) * 3);
    });
    sheets.instanceMatrix.needsUpdate = ends.needsUpdate = laserDots.geometry.attributes.lit.needsUpdate = true;
  };

  const fx = {
    group, reducedMotion, bpm, haze,
    on: { ...Object.fromEntries(EFFECTS.map((k) => [k, true])), ...on },
    beat: 0, // 지금 박
    flash: new THREE.Color(0, 0, 0), // 지금 효과가 내는 빛 — 장면의 점광에 옮기면 바닥이 함께 밝아진다
    update(dt, beat) { // dt: 지난 시간(초) · beat: 음악에 맞출 때 지금 박. 넘기지 않으면 bpm 대로 흐른다
      dt = Math.max(0, dt); // 되감으면 꺼지던 빛이 다시 밝아진다
      const tempo = clamp(fx.bpm, 30, 240), spb = 60 / tempo, every = tempo > 120 ? 2 : 1; // spb 한 박의 초. 120bpm 을 넘으면 두 박에 한 번 뛴다
      fx.beat = beat ?? fx.beat + dt / spb;
      u.time.value += dt;
      pulse.wait += dt; flame.t += dt; gas.t += dt;
      pulse.phase = Math.min(1, pulse.phase + dt / (spb * every));
      u.shot.value.addScalar(dt);
      const head = Math.floor(fx.beat / every) * every;
      if (dt > 0 && !reducedMotion && head !== pulse.beat && fx.beat - head < every / 4 && pulse.wait >= 1 / MAX_FLASH_HZ) {
        const cue = cues(head);
        Object.assign(pulse, { n: pulse.n + 1, beat: head, phase: 0, wait: 0, cue });
        for (const [jet, beats, shown] of [[flame, cue.flame, u.flameE], [gas, cue.co2, u.co2E]]) if (beats && !shown.value) Object.assign(jet, { t: 0, len: beats * spb }); // 이미 솟는 중이면 그대로 둔다
        if (cue.firework >= 0) u.shot.value.setComponent(cue.firework, 0);
      }
      u.next.value.setScalar(99);
      for (let b = Math.ceil(fx.beat); (b - fx.beat) * spb < 1; b++) if (cues(b).firework >= 0) u.next.value.setComponent(cues(b).firework, (b - fx.beat) * spb);
      u.laserOn.value = reducedMotion ? 0.35 : clamp(pulse.cue.laser ? u.laserOn.value + dt / 2 : u.laserOn.value - dt * 4, 0, 1); // 2초에 걸쳐 차오르고 빠르게 꺼진다
      u.strobeE.value = pulse.cue.strobe ? (1 - pulse.phase) ** 2 : 0;
      u.flameE.value = swell(flame); u.flameT.value = flame.t;
      u.co2E.value = swell(gas); u.co2T.value = gas.t;
      u.hazeAmt.value = Math.max(0, fx.haze);
      const level = { beam: 1, haze: fx.haze, laser: u.laserOn.value, flame: u.flameE.value, co2: u.co2E.value, strobe: u.strobeE.value, firework: reducedMotion ? 0 : 1 };
      for (const o of group.children) if (o.userData.effect) o.visible = !!fx.on[o.userData.effect] && level[o.userData.effect] > 0.001;
      if (beamMesh?.visible) aimBeams(fx.beat);
      if (sheets?.visible) aimLasers(u.time.value);
      fx.flash.setRGB(1, 0.45, 0.14).multiplyScalar(fx.on.flame && flames.length ? level.flame * 1.4 : 0).addScalar(fx.on.strobe && strobes.length ? level.strobe * 0.2 : 0);
    },
    dispose() {
      group.removeFromParent();
      group.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); if (o.isInstancedMesh) o.dispose(); });
      noise.dispose();
    },
  };
  fx.update(0);
  scene.add(group);
  return fx;
}
