import {
  AdditiveBlending,
  BackSide,
  DoubleSide,
  DynamicDrawUsage,
  Float32BufferAttribute,
  FrontSide,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
  SphereGeometry,
  Uint16BufferAttribute,
  type Camera,
  type Object3D,
  type Side,
  type Vector3,
} from 'three'

export interface BallLook {
  /** 0..3。白さ、流れの速さ、明るさ */
  heat: number
  /** 0..1。大きさは変更せず、明るさだけ増やす */
  pulse: number
  /** 0..1。吸い込む筋の強さ */
  intake: number
  /** 0..1。めり込みと白熱の強さ */
  sink: number
  /** 0..1。玉ごとの模様のずらし */
  seed: number
  /** 地面の高さ */
  groundY: number
  /** 0..1。撃った本人の視線が玉を通るとき、玉を薄くして向こうを見せる */
  clear?: number
}

export interface GiantVfx {
  root: Group
  /** フレームを開始。time は秒 */
  begin(time: number, camera: Camera): void
  /** 同時に最大4個 */
  ball(center: Vector3, radius: number, look: BallLook): void
  /** age は0〜0.6秒、stage は2または3 */
  burst(center: Vector3, radius: number, stage: number, age: number): void
  /** 同時に最大4個 */
  aura(feet: Vector3, radius: number, strength: number): void
  /** age は0〜6秒。同時に最大4個 */
  boom(pos: Vector3, radius: number, age: number, seed: number): void
  /** 描画数を確定し、属性をアップロード */
  end(): void
  dispose(): void
  warmables: Object3D[]
}

const MAX_BALLS = 4
const MAX_BURSTS = 16
const MAX_AURAS = 4
const MAX_BOOMS = 4
const INTAKE_COUNT = 24
const AURA_PARTICLES = 30
const BOOM_SPARKS = 60

const noRaycast = (): void => {}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value))
}

function attribute(
  geometry: InstancedBufferGeometry,
  name: string,
  size: number,
  count: number,
): InstancedBufferAttribute {
  const result = new InstancedBufferAttribute(new Float32Array(size * count), size)
  result.setUsage(DynamicDrawUsage)
  geometry.setAttribute(name, result)
  return result
}

function upload(attributes: readonly InstancedBufferAttribute[]): void {
  for (let i = 0; i < attributes.length; i++) {
    attributes[i].needsUpdate = true
  }
}

function sphereGeometry(dome: boolean): InstancedBufferGeometry {
  const source = new SphereGeometry(
    1,
    64,
    dome ? 32 : 48,
    0,
    Math.PI * 2,
    0,
    dome ? Math.PI * 0.5 : Math.PI,
  )
  const geometry = new InstancedBufferGeometry()
  geometry.setIndex(source.getIndex())
  geometry.setAttribute('position', source.getAttribute('position'))
  geometry.setAttribute('normal', source.getAttribute('normal'))
  geometry.instanceCount = 0

  // 頂点バッファの所有を移す。元の球自体は描画しない。
  source.dispose()
  return geometry
}

/** 板をまとめる。指定した番号だけ縦の筒に置き換える */
function panelsGeometry(
  count: number,
  cylinderPart = -1,
): InstancedBufferGeometry {
  const positions: number[] = []
  const uvs: number[] = []
  const parts: number[] = []
  const indices: number[] = []

  for (let part = 0; part < count; part++) {
    if (part === cylinderPart) continue

    const base = positions.length / 3
    positions.push(-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0)
    uvs.push(-1, -1, 1, -1, 1, 1, -1, 1)
    parts.push(part, part, part, part)
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }

  if (cylinderPart >= 0) {
    const base = positions.length / 3
    const sides = 32
    const rows = 8

    for (let row = 0; row <= rows; row++) {
      const y = row / rows
      for (let side = 0; side <= sides; side++) {
        const u = side / sides
        const angle = u * Math.PI * 2
        positions.push(Math.cos(angle), y, Math.sin(angle))
        uvs.push(u, y)
        parts.push(cylinderPart)
      }
    }

    for (let row = 0; row < rows; row++) {
      for (let side = 0; side < sides; side++) {
        const a = base + row * (sides + 1) + side
        const b = a + sides + 1
        indices.push(a, b, a + 1, a + 1, b, b + 1)
      }
    }
  }

  const geometry = new InstancedBufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2))
  geometry.setAttribute('aPart', new Float32BufferAttribute(parts, 1))
  geometry.setIndex(new Uint16BufferAttribute(indices, 1))
  geometry.instanceCount = 0
  return geometry
}

const MATH = /* glsl */ `
const float TAU = 6.28318530718;
float h1(float p) {
  return fract(sin(p * 127.1 + 17.17) * 43758.5453);
}
mat2 rotation(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, s, -s, c);
}
`

// 指定色のRGB値を直接出す。色変換チャンクは加えない。
const PALETTE = /* glsl */ `
const vec3 CORE = vec3(246., 230., 255.) / 255.;
const vec3 SURFACE = vec3(140., 52., 255.) / 255.;
const vec3 RIM = vec3(92., 22., 210.) / 255.;
const vec3 SPOT = vec3(38., 6., 74.) / 255.;
const vec3 GLOW = vec3(156., 70., 255.) / 255.;
const vec3 SPARK = vec3(236., 214., 255.) / 255.;
`

const NOISE = /* glsl */ `
float hash3(vec3 p) {
  p = fract(p * .1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
float noise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3. - 2. * f);
  float a = mix(hash3(i), hash3(i + vec3(1., 0., 0.)), f.x);
  float b = mix(hash3(i + vec3(0., 1., 0.)),
                hash3(i + vec3(1., 1., 0.)), f.x);
  float c = mix(hash3(i + vec3(0., 0., 1.)),
                hash3(i + vec3(1., 0., 1.)), f.x);
  float d = mix(hash3(i + vec3(0., 1., 1.)),
                hash3(i + vec3(1., 1., 1.)), f.x);
  return mix(mix(a, b, f.y), mix(c, d, f.y), f.z);
}
float fbm(vec3 p) {
  float sum = 0., amplitude = .57142857;
  for (int i = 0; i < 3; i++) {
    sum += noise3(p) * amplitude;
    p = p * 2.03 + vec3(7.1, 3.7, 5.9);
    amplitude *= .5;
  }
  return sum;
}
`

const BILLBOARD = /* glsl */ `
vec3 cameraRight() {
  return vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
}
vec3 cameraUp() {
  return vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
}
vec3 billboard(vec3 center, vec2 p, float size) {
  return center + (cameraRight() * p.x + cameraUp() * p.y) * size;
}
float modelScale() {
  return max(length(modelMatrix[0].xyz), .0001);
}
`

const DOME_TIME = /* glsl */ `
float domeScale(float age) {
  float grow = clamp(age, 0., 1.);
  float first = .2 + .8 * (1. - pow(1. - grow, 3.));
  float late = clamp((age - 1.) / 2.5, 0., 1.);
  return first + .15 * late;
}
float domeFade(float age) {
  return 1. - smoothstep(.65, 3.5, age);
}
`

const SHELL_VARYINGS = /* glsl */ `
varying vec3 vLocal, vNormal, vView, vCenter;
varying vec4 vLook;
varying float vSeed, vRadius, vHeight, vClear;
`

const shellVert = /* glsl */ `
uniform float uTime;
uniform float uDome;
attribute vec4 aHead;
attribute vec4 aLook;
attribute vec3 aExtra;
${SHELL_VARYINGS}
${DOME_TIME}
void main() {
  float scale = 1.;
  float wobble = 0.;

  if (uDome > .5) {
    float age = aLook.x;
    scale = domeScale(age);
    wobble = .025
      * sin(dot(position, vec3(19., 13., 17.)) + age * 17. + aExtra.x * 13.)
      * sin(dot(position, vec3(-11., 23., 9.)) - age * 13.)
      * clamp(age * 5., 0., 1.);
  } else {
    wobble = .045 * aLook.w
      * sin(dot(position, vec3(17., 13., 21.)) + uTime * 21. + aExtra.x * 19.)
      * sin(dot(position, vec3(-23., 19., 11.)) - uTime * 27.);
  }

  vec3 p = aHead.xyz + position * aHead.w * scale * (1. + wobble);
  vec4 world = modelMatrix * vec4(p, 1.);
  vec4 view = viewMatrix * world;

  vLocal = position;
  vNormal = normalMatrix * normal;
  vView = -view.xyz;
  vCenter = (modelMatrix * vec4(aHead.xyz, 1.)).xyz;
  vRadius = aHead.w * scale * max(length(modelMatrix[0].xyz), .0001);
  vHeight = (p.y - aExtra.y) / max(aHead.w, .0001);
  vLook = aLook;
  vSeed = aExtra.x;
  vClear = aExtra.z;
  gl_Position = projectionMatrix * view;
}
`

const ballFrag = /* glsl */ `
uniform float uTime;
${SHELL_VARYINGS}
${PALETTE}
${NOISE}
void main() {
  float heat = clamp(vLook.x / 3., 0., 1.);
  float pulse = clamp(vLook.y, 0., 1.);
  float sink = clamp(vLook.w, 0., 1.);
  float speed = mix(.3, 2., heat) * (1. + 2. * sink);
  float t = uTime * .18 * speed;

  vec3 direction = normalize(vLocal);
  float angle = t * .31;
  float ca = cos(angle), sa = sin(angle);
  direction.xz = mat2(ca, sa, -sa, ca) * direction.xz;

  vec3 p = direction * 4.4
    + vec3(vSeed * 37., t, t * .37);
  float field = fbm(p);
  float detail = noise3(p * 2.1 + vec3(t, -t * .6, 0.));
  field = clamp(field + (detail - .5) * .16 * sink, 0., 1.);

  vec3 c = mix(RIM, SURFACE, smoothstep(.22, .58, field));
  c = mix(c, CORE, smoothstep(.62, .9, field) * (.3 + .25 * heat));

  // Sunspots: one octave of value noise cut by a threshold shows its square cells, so the lookup is
  // turned off the grid axes and warped by the surface field, and the edge is softened.
  vec3 sd = vec3(direction.x * .8 + direction.z * .6, direction.y, direction.z * .8 - direction.x * .6);
  float spotField = .65 * noise3(sd * 3.1 + (field - .5) * 1.6 + vec3(vSeed * 23., t * .17, 9.))
    + .35 * noise3(sd * 6.7 + vec3(4., vSeed * 11., -t * .23));
  float spots = smoothstep(.62, .80, spotField);
  c = mix(c, SPOT, spots * .7);

  float facing = clamp(dot(normalize(vNormal), normalize(vView)), 0., 1.);
  float middle = pow(facing, 2.5);
  c = mix(c, CORE, middle * (.05 + .08 * heat));

  float fresnel = pow(1. - facing, 2.4);
  c = mix(c, RIM, fresnel * .88);
  c += RIM * fresnel * .28;
  c = mix(c, CORE, heat * .05 * (1. - fresnel));

  float contact = exp(-abs(vHeight) * 20.) * sink;
  c = mix(c, CORE, contact * .96);

  // ばちばち：表面を走る細い稲妻。14 回/秒で形を変え、出る場所はまだら。押しこむ（pulse）と増える
  float tick = floor(uTime * 14. + vSeed * 7.);
  float blink = step(.45 - .3 * pulse, fract(sin(tick * 91.7 + vSeed * 13.) * 437.5));
  float vein = abs(noise3(direction * 4.6 + vec3(tick * 1.7, vSeed * 13., 3.)) - .5);
  float vein2 = abs(noise3(direction * 9.3 + vec3(-tick * 2.3, 5., vSeed * 7.)) - .5);
  float bolt = (1. - smoothstep(0., .012 + .01 * pulse, vein)) + .5 * (1. - smoothstep(0., .008, vein2));
  float spotsOn = smoothstep(.5 - .15 * pulse, .7, noise3(direction * 2.2 + vec3(0., floor(uTime * 6.) * 3.1, vSeed * 5.)));
  float crackle = clamp(bolt * spotsOn * blink, 0., 1.) * (.35 + .4 * heat + .9 * pulse);
  c = mix(c, SPARK, clamp(crackle, 0., 1.) * .9);

  // 満タンでも表面の橙が読めるように（2 倍まで上げると芯が白く飛んだ）
  float a = mix(.42, .8, heat) * (1. + .3 * pulse);
  a *= .88 + .12 * field;
  a += contact * .45;
  a += crackle * 1.6;
  a *= 1. - .72 * vClear;
  gl_FragColor = vec4(c * a, 1.);
}
`

const domeFrag = /* glsl */ `
${SHELL_VARYINGS}
${PALETTE}
${NOISE}
${DOME_TIME}
void main() {
  float age = vLook.x;
  float fade = domeFade(age);
  if (fade < .002) discard;

  vec3 direction = normalize(vLocal);
  vec3 p = direction * 5.2
    + vec3(vSeed * 41., -age * 2.7, age * .8);
  float field = fbm(p);
  float folds = noise3(p * 2.15 + vec3(0., -age * 4., 0.));

  float facing = clamp(dot(normalize(vNormal), normalize(vView)), 0., 1.);
  float hot = smoothstep(.35, .78, field + folds * .16);
  hot *= .35 + .65 * pow(facing, .8);
  hot *= 1. - .32 * direction.y;

  vec3 c = mix(RIM, SURFACE, smoothstep(.19, .6, field));
  c = mix(c, CORE, hot * .95);

  float edge = pow(1. - facing, 2.);
  c = mix(c, RIM, edge * .78);

  float cool = smoothstep(.25, 3.25, age);
  c = mix(c, mix(SPOT, RIM, field), cool * .87);
  float a = fade * mix(1.28, .38, cool) * (.75 + .25 * field);

  gl_FragColor = vec4(c * a, 1.);
}
`

const fogFrag = /* glsl */ `
uniform float uDome;
${SHELL_VARYINGS}
${PALETTE}
${DOME_TIME}
void main() {
  float d = length(cameraPosition - vCenter) / max(vRadius, .0001);
  float inside = 1. - step(1.04, d);
  float density = 1. - clamp(d, 0., 1.);

  // 内側は薄い赤い霧だけ（最大約0.12）。明るいワールド（雪・昼の空）に加算しても白く飛ばない。
  float a = mix(.018, .07 + .05 * density, inside);
  float wisps = .92 + .08 * sin(
    dot(normalize(vLocal), vec3(9., 7., 11.)) + vSeed * 17.);
  a *= wisps;

  vec3 c = mix(RIM, SURFACE, .18 + .12 * density);
  if (uDome > .5) {
    a *= domeFade(vLook.x);
    c = mix(c, RIM, smoothstep(.5, 3., vLook.x) * .5);
  }

  a *= 1. - .8 * vClear;
  if (a < .002) discard;
  gl_FragColor = vec4(c * a, 1.);
}
`

// コロナ、接地の輪、24本の筋を一つの描画にまとめる。
const ballFxVert = /* glsl */ `
uniform float uTime;
attribute float aPart;
attribute vec4 aHead;
attribute vec4 aLook;
attribute vec3 aExtra;
varying vec2 vUv;
varying vec4 vLook;
varying float vPart, vSeed, vParam, vGate;
${MATH}
${BILLBOARD}
void main() {
  vec3 center = (modelMatrix * vec4(aHead.xyz, 1.)).xyz;
  float radius = aHead.w * modelScale();
  float outside = smoothstep(radius * 1.01, radius * 1.08,
    length(cameraPosition - center));

  vUv = uv;
  vLook = aLook;
  vPart = aPart;
  vSeed = aExtra.x;
  vParam = 0.;
  vGate = 1.;

  vec3 world = center;

  if (aPart < .5) {
    world = billboard(center, position.xy, radius * 1.8);
    vGate = outside * (1. - .75 * aExtra.z);
  } else if (aPart < 1.5) {
    float height = (aExtra.y - aHead.y) / max(aHead.w, .0001);
    float intersection = sqrt(max(0., 1. - height * height));
    float contactRadius = max(.12, intersection) * aHead.w;
    vec3 p = vec3(aHead.x, aExtra.y + .035, aHead.z);
    p += vec3(position.x, 0., position.y) * contactRadius * 1.2;
    world = (modelMatrix * vec4(p, 1.)).xyz;
    vGate = aLook.w * (1. - step(1.025, abs(height)));
  } else {
    float id = aPart - 2.;
    float seed = aExtra.x * 97.;
    float azimuth = h1(id * 3.17 + seed) * TAU;
    float y = h1(id * 7.31 + seed + 4.) * 2. - 1.;
    float horizontal = sqrt(max(0., 1. - y * y));
    vec3 direction = vec3(cos(azimuth) * horizontal, y,
      sin(azimuth) * horizontal);

    float speed = .38 + .27 * h1(id + seed + 11.);
    float phase = fract(uTime * speed + h1(id + seed + 29.));
    float head = mix(3.5, 1., phase);
    float tail = min(3.5, head + .45 + .65 * h1(id + seed + 13.));
    float along = mix(head, tail, position.x * .5 + .5);

    vec3 side = cross(direction, cameraPosition - center);
    float sideLength = length(side);
    side = sideLength > .0001 ? side / sideLength : cameraRight();

    float width = radius * (.009 + .007 * h1(id + seed + 17.));
    world = center + direction * along * radius + side * position.y * width;
    vParam = phase;
    vGate = outside * aLook.z * (1. - .75 * aExtra.z);
  }

  if (vGate <= .0001) {
    gl_Position = vec4(2., 2., 2., 1.);
    return;
  }
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
}
`

const ballFxFrag = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying vec4 vLook;
varying float vPart, vSeed, vParam, vGate;
${PALETTE}
${NOISE}
void main() {
  float a = 0.;
  vec3 c = GLOW;
  float r = length(vUv);

  if (vPart < .5) {
    float d = r * 1.8;
    float outside = smoothstep(.88, 1.10, d);
    float falloff = exp(-max(d - 1., 0.) * 5.8);
    float angle = atan(vUv.y, vUv.x);
    float rays = .88 + .12 * sin(angle * 11. + uTime * .8 + vSeed * 23.);
    a = outside * falloff * rays * (1. - smoothstep(1.58, 1.8, d));
    a *= mix(.12, .48, clamp(vLook.x / 3., 0., 1.));
    a *= 1. + .4 * vLook.y;
  } else if (vPart < 1.5) {
    float distanceToRing = abs(r - .8333333);
    float core = 1. - smoothstep(.012, .035, distanceToRing);
    float halo = exp(-distanceToRing * distanceToRing * 160.);
    float flicker = .78 + .22 * noise3(
      vec3(vUv * 6. + vSeed * 17., uTime * 5.));
    a = (core * .85 + halo * .18) * flicker;
    c = mix(GLOW, CORE, core * .95);
  } else {
    float along = vUv.x * .5 + .5;
    float across = pow(max(0., 1. - abs(vUv.y)), 2.);
    float lifetime = pow(max(0., sin(vParam * 3.14159265)), .7);
    a = pow(1. - along, 1.5) * across * lifetime * .85;
    c = mix(GLOW, CORE, (1. - along) * .65);
  }

  a *= vGate;
  if (a < .002) discard;
  gl_FragColor = vec4(c * a, 1.);
}
`

const burstVert = /* glsl */ `
attribute float aPart;
attribute vec4 aHead;
attribute vec4 aLook;
varying vec2 vUv;
varying float vPart, vAge, vStage, vGate;
${BILLBOARD}
void main() {
  vec3 center = (modelMatrix * vec4(aHead.xyz, 1.)).xyz;
  float radius = aHead.w * modelScale();
  float age = aLook.x;

  vUv = uv;
  vPart = aPart;
  vAge = age;
  vStage = aLook.y;
  vGate = smoothstep(radius * 1.01, radius * 1.08,
    length(cameraPosition - center));

  float size;
  if (aPart < .5) {
    float t = clamp(age / .55, 0., 1.);
    // 段が上がる輪は玉の 1.3 倍まで（撃つ人のカメラを通り過ぎない）
    size = radius * mix(1., 1.12, t) * 1.16;
  } else {
    size = radius * 1.25;
    vGate *= 1. - step(.15, age);
  }

  if (vGate <= .0001) {
    gl_Position = vec4(2., 2., 2., 1.);
    return;
  }
  vec3 world = billboard(center, position.xy, size);
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
}
`

const burstFrag = /* glsl */ `
varying vec2 vUv;
varying float vPart, vAge, vStage, vGate;
${PALETTE}
void main() {
  float r = length(vUv);
  float a;
  vec3 c;
  float strong = step(2.5, vStage);

  if (vPart < .5) {
    float t = clamp(vAge / .55, 0., 1.);
    float width = mix(.035, .065, strong);
    float d = abs(r - .86206897);
    float core = 1. - smoothstep(width * .4, width, d);
    float halo = exp(-d * d / (width * width * 5.));
    a = (core + halo * .22) * pow(1. - t, 1.25);
    a *= mix(.85, 1.4, strong);
    c = mix(GLOW, CORE, core * .82);
  } else {
    float fade = 1. - clamp(vAge / .15, 0., 1.);
    a = exp(-r * r * 4.8) * fade * fade;
    a *= mix(1.1, 1.65, strong);
    c = CORE;
  }

  a *= vGate * (1. - smoothstep(.94, 1., r));
  if (a < .002) discard;
  gl_FragColor = vec4(c * a, 1.);
}
`

const auraVert = /* glsl */ `
uniform float uTime;
attribute float aPart;
attribute vec4 aHead;
attribute vec4 aLook;
varying vec2 vUv;
varying float vPart, vGate, vSeed;
${MATH}
${BILLBOARD}
void main() {
  vec3 center = (modelMatrix * vec4(aHead.xyz, 1.)).xyz;
  float radius = aHead.w * modelScale();

  vUv = uv;
  vPart = aPart;
  vGate = aLook.x;
  vSeed = h1(dot(aHead.xyz, vec3(.17, .31, .13)));

  vec3 world;
  if (aPart < .5) {
    vec3 p = aHead.xyz + vec3(position.x * aHead.w * 1.2,
      .025, position.y * aHead.w * 1.2);
    world = (modelMatrix * vec4(p, 1.)).xyz;
  } else {
    float id = aPart - 1.;
    float seed = vSeed * 53.;
    float phase = fract(uTime * (.35 + .25 * h1(id + seed))
      + h1(id * 3.7 + seed + 5.));
    float angle = h1(id * 7.1 + seed) * TAU + uTime * .3 + phase * .7;
    float spread = radius * (.55 + .5 * h1(id + seed + 13.));
    spread *= 1. - phase * .22;
    vec3 particle = center + vec3(
      cos(angle) * spread,
      phase * 2.,
      sin(angle) * spread);
    float size = .025 + .035 * h1(id + seed + 19.);
    world = billboard(particle, position.xy, size);
    vGate *= sin(phase * 3.14159265) * .8;
  }

  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
}
`

const auraFrag = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying float vPart, vGate, vSeed;
${MATH}
${PALETTE}
${NOISE}
void main() {
  float r = length(vUv);
  float a;
  vec3 c;

  if (vPart < .5) {
    float d = abs(r - .8333333);
    float ring = 1. - smoothstep(.045, .0625, d);
    float halo = exp(-d * d * 100.);
    vec2 p = rotation(uTime * .16) * vUv;
    float field = noise3(vec3(p * 6. + vSeed * 19., uTime * .15));
    a = (ring * .42 + halo * .13) * (.5 + .5 * field);
    c = mix(GLOW, SURFACE, field);
  } else {
    float core = exp(-r * r * 13.);
    a = exp(-r * r * 5.5);
    c = mix(GLOW, CORE, core * .8);
  }

  a *= vGate * (1. - smoothstep(.94, 1., r));
  if (a < .002) discard;
  gl_FragColor = vec4(c * a, 1.);
}
`

// 閃光、地面の輪、焼け跡、筒、60個の火の粉を一つにまとめる。
const boomFxVert = /* glsl */ `
attribute float aPart;
attribute vec4 aHead;
attribute vec4 aLook;
varying vec2 vUv;
varying vec4 vLook;
varying float vPart, vParam, vGate;
${MATH}
${BILLBOARD}
${DOME_TIME}
void main() {
  vec3 center = (modelMatrix * vec4(aHead.xyz, 1.)).xyz;
  float radius = aHead.w * modelScale();
  float age = aLook.x;
  float seed = aLook.y * 101.;

  vec3 eye = cameraPosition - center;
  float inside = (1. - step(radius * domeScale(age) * 1.04, length(eye)))
    * step(-radius * .02, eye.y);

  vUv = uv;
  vLook = aLook;
  vPart = aPart;
  vParam = 0.;
  vGate = 1.;

  vec3 world = center;

  if (aPart < .5) {
    world = billboard(center, position.xy, radius * 1.5);
    vGate = (1. - inside) * (1. - step(.15, age));
  } else if (aPart < 1.5) {
    float t = clamp(age / 1.6, 0., 1.);
    float travel = 1. - pow(1. - t, 2.);
    float size = aHead.w * 2.2 * travel * 1.12;
    vec3 p = aHead.xyz + vec3(position.x * size, .05, position.y * size);
    world = (modelMatrix * vec4(p, 1.)).xyz;
    vParam = t;
    vGate = (1. - step(1.6, age)) * mix(1., .12, inside);
  } else if (aPart < 2.5) {
    float size = aHead.w * .8 * 1.1;
    vec3 p = aHead.xyz + vec3(position.x * size, .018, position.y * size);
    world = (modelMatrix * vec4(p, 1.)).xyz;
    vParam = clamp(age / 6., 0., 1.);
    vGate = mix(1., .12, inside);
  } else if (aPart < 3.5) {
    float rise = clamp((age - .05) / .25, 0., 1.);
    rise = 1. - pow(1. - rise, 3.);
    float height = aHead.w * 3. * rise;
    float taper = 1. - .8 * position.y;
    float ripple = 1. + .07 * sin(uv.x * TAU * 7.
      + position.y * 19. - age * 21. + seed);
    vec3 p = aHead.xyz + vec3(
      position.x * aHead.w * .35 * taper * ripple,
      position.y * height,
      position.z * aHead.w * .35 * taper * ripple);
    world = (modelMatrix * vec4(p, 1.)).xyz;

    float heightWorld = height * modelScale();
    float eyeHeight = clamp(eye.y / max(heightWorld, .0001), 0., 1.);
    float eyeRadius = radius * .35 * (1. - .8 * eyeHeight);
    float inPillar = step(0., eye.y) * (1. - step(heightWorld, eye.y))
      * (1. - step(eyeRadius * 1.12, length(eye.xz)));

    vParam = clamp((age - .05) / 1.75, 0., 1.);
    vGate = step(.05, age) * (1. - step(1.8, age));
    vGate *= 1. - max(inside, inPillar);
  } else {
    float id = aPart - 4.;
    float delay = h1(id + seed + 3.) * .12;
    float life = 1.05 + h1(id * 3.7 + seed + 7.) * 1.3;
    float t = max(0., age - delay);
    float angle = h1(id * 5.3 + seed + 11.) * TAU;
    float horizontal = .35 + h1(id * 7.7 + seed + 17.) * 1.15;
    float vertical = .75 + h1(id * 11.3 + seed + 23.) * 1.35;
    float height = max(0., vertical * t * (1. - t / life));

    vec3 particle = center + vec3(
      cos(angle) * horizontal * t,
      height,
      sin(angle) * horizontal * t) * radius;
    float size = max(.018, radius * (.007 + .009 * h1(id + seed + 31.)));
    size *= 1. - .5 * clamp(t / life, 0., 1.);
    world = billboard(particle, position.xy, size);

    vParam = clamp(t / life, 0., 1.);
    vGate = step(delay, age) * (1. - smoothstep(life * .65, life, t));
    vGate *= mix(1., .3, inside);
  }

  if (vGate <= .0001) {
    gl_Position = vec4(2., 2., 2., 1.);
    return;
  }
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
}
`

const boomFxFrag = /* glsl */ `
varying vec2 vUv;
varying vec4 vLook;
varying float vPart, vParam, vGate;
${MATH}
${PALETTE}
${NOISE}
void main() {
  float age = vLook.x;
  float seed = vLook.y;
  float a = 0.;
  vec3 c = GLOW;

  if (vPart < .5) {
    float r = length(vUv);
    float fade = 1. - clamp(age / .15, 0., 1.);
    a = exp(-r * r * 4.8) * fade * fade * 2.1;
    a *= 1. - smoothstep(.9, 1., r);
    c = CORE;
  } else if (vPart < 1.5) {
    float r = length(vUv);
    float d = abs(r - .89285714);
    float width = mix(.09, .016, vParam);
    float core = 1. - smoothstep(width * .3, width, d);
    float halo = exp(-d * d / (width * width * 5.));
    a = (core * .85 + halo * .2) * pow(1. - vParam, 1.3);
    a *= 1. - smoothstep(.98, 1., r);
    c = mix(GLOW, CORE, core * .85);
  } else if (vPart < 2.5) {
    float r = length(vUv);
    float field = fbm(vec3(vUv * 5. + seed * 31., age * .12));
    float edge = 1. - smoothstep(.76, .9090909, r + (field - .5) * .1);
    float cracks = pow(1. - abs(field * 2. - 1.), 12.);
    float hot = exp(-age * 1.6);
    c = mix(SPOT, RIM, .2 + .8 * (1. - vParam));
    c = mix(c, SURFACE, hot * .55);
    c = mix(c, CORE, hot * cracks * .6);
    a = edge * (.14 + cracks * .2 + hot * .22);
    a *= 1. - smoothstep(2.8, 6., age);
  } else if (vPart < 3.5) {
    float y = vUv.y;
    vec3 p = vec3(cos(vUv.x * TAU), y * 5. - age * 4.,
      sin(vUv.x * TAU));
    float field = noise3(p * 3. + seed * 19.);
    float threads = pow(.5 + .5 * sin(vUv.x * TAU * 13.
      + field * 7. - age * 16.), 4.);
    float fade = 1. - smoothstep(.15, 1.8, age);
    a = pow(1. - y, 1.8) * (.10 + .20 * threads) * fade;
    a *= smoothstep(0., .08, y);
    c = mix(GLOW, CORE, (1. - y) * .72);
  } else {
    float r = length(vUv);
    float core = exp(-r * r * 15.);
    a = exp(-r * r * 6.) * (1. - smoothstep(.9, 1., r));
    a *= .95;
    c = mix(GLOW, CORE, core * (1. - vParam * .6));
  }

  a *= vGate;
  if (a < .002) discard;
  gl_FragColor = vec4(c * a, 1.);
}
`

export function createGiantVfx(): GiantVfx {
  const root = new Group()
  root.name = 'ki-giant-orb-vfx'

  const warmables: Object3D[] = []
  const materials: ShaderMaterial[] = []
  const geometries: InstancedBufferGeometry[] = []
  const time = { value: 0 }

  function material(
    vertexShader: string,
    fragmentShader: string,
    side: Side,
    dome = 0,
  ): ShaderMaterial {
    const result = new ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: {
        uTime: time,
        uDome: { value: dome },
      },
      side,
      transparent: true,
      blending: AdditiveBlending,
      depthTest: true,
      depthWrite: false,
      toneMapped: false,
    })

    // 両面の透明材質も一回で描く。
    result.forceSinglePass = true
    materials.push(result)
    return result
  }

  function mesh(
    geometry: InstancedBufferGeometry,
    shader: ShaderMaterial,
    name: string,
    order: number,
  ): Mesh<InstancedBufferGeometry, ShaderMaterial> {
    const result = new Mesh(geometry, shader)
    result.name = name
    result.visible = false
    result.frustumCulled = false
    result.raycast = noRaycast
    result.renderOrder = order
    root.add(result)
    warmables.push(result)
    return result
  }

  const ballGeometry = sphereGeometry(false)
  const ballFxGeometry = panelsGeometry(2 + INTAKE_COUNT)
  const burstGeometry = panelsGeometry(2)
  const auraGeometry = panelsGeometry(1 + AURA_PARTICLES)
  const domeGeometry = sphereGeometry(true)
  const boomFxGeometry = panelsGeometry(4 + BOOM_SPARKS, 3)

  geometries.push(
    ballGeometry,
    ballFxGeometry,
    burstGeometry,
    auraGeometry,
    domeGeometry,
    boomFxGeometry,
  )

  const ballHead = attribute(ballGeometry, 'aHead', 4, MAX_BALLS)
  const ballLook = attribute(ballGeometry, 'aLook', 4, MAX_BALLS)
  const ballExtra = attribute(ballGeometry, 'aExtra', 3, MAX_BALLS)
  const ballAttributes = [ballHead, ballLook, ballExtra]

  // 球と補助描画は同じインスタンス属性を共有する。
  ballFxGeometry.setAttribute('aHead', ballHead)
  ballFxGeometry.setAttribute('aLook', ballLook)
  ballFxGeometry.setAttribute('aExtra', ballExtra)

  const burstHead = attribute(burstGeometry, 'aHead', 4, MAX_BURSTS)
  const burstLook = attribute(burstGeometry, 'aLook', 4, MAX_BURSTS)
  const burstAttributes = [burstHead, burstLook]

  const auraHead = attribute(auraGeometry, 'aHead', 4, MAX_AURAS)
  const auraLook = attribute(auraGeometry, 'aLook', 4, MAX_AURAS)
  const auraAttributes = [auraHead, auraLook]

  const domeHead = attribute(domeGeometry, 'aHead', 4, MAX_BOOMS)
  const domeLook = attribute(domeGeometry, 'aLook', 4, MAX_BOOMS)
  const domeExtra = attribute(domeGeometry, 'aExtra', 3, MAX_BOOMS)
  const domeAttributes = [domeHead, domeLook, domeExtra]

  const boomHead = attribute(boomFxGeometry, 'aHead', 4, MAX_BOOMS)
  const boomLook = attribute(boomFxGeometry, 'aLook', 4, MAX_BOOMS)
  const boomAttributes = [boomHead, boomLook]

  const ballFog = mesh(
    ballGeometry,
    material(shellVert, fogFrag, BackSide),
    'giant-ball-fog',
    1,
  )
  const ballSurface = mesh(
    ballGeometry,
    material(shellVert, ballFrag, FrontSide),
    'giant-ball-surface',
    2,
  )
  const ballFx = mesh(
    ballFxGeometry,
    material(ballFxVert, ballFxFrag, DoubleSide),
    'giant-ball-corona-intake-contact',
    3,
  )
  const bursts = mesh(
    burstGeometry,
    material(burstVert, burstFrag, DoubleSide),
    'giant-stage-bursts',
    4,
  )
  const auras = mesh(
    auraGeometry,
    material(auraVert, auraFrag, DoubleSide),
    'giant-feet-auras',
    3,
  )
  const domeFog = mesh(
    domeGeometry,
    material(shellVert, fogFrag, BackSide, 1),
    'giant-boom-fog',
    1,
  )
  const domeSurface = mesh(
    domeGeometry,
    material(shellVert, domeFrag, FrontSide, 1),
    'giant-boom-dome',
    2,
  )
  const boomFx = mesh(
    boomFxGeometry,
    material(boomFxVert, boomFxFrag, DoubleSide),
    'giant-boom-flash-ground-pillar-sparks',
    4,
  )

  let ballCount = 0
  let burstCount = 0
  let auraCount = 0
  let boomCount = 0
  let domeCount = 0
  let disposed = false

  return {
    root,
    warmables,

    begin(t: number, _camera: Camera): void {
      if (disposed) return
      time.value = t
      ballCount = 0
      burstCount = 0
      auraCount = 0
      boomCount = 0
      domeCount = 0
    },

    ball(center: Vector3, radius: number, look: BallLook): void {
      if (disposed || ballCount >= MAX_BALLS || !(radius > 0)) return

      const index = ballCount++
      ballHead.setXYZW(index, center.x, center.y, center.z, radius)
      ballLook.setXYZW(
        index,
        Math.max(0, Math.min(3, look.heat)),
        clamp01(look.pulse),
        clamp01(look.intake),
        clamp01(look.sink),
      )
      ballExtra.setXYZ(index, look.seed, look.groundY, clamp01(look.clear ?? 0))
    },

    burst(
      center: Vector3,
      radius: number,
      stage: number,
      age: number,
    ): void {
      if (
        disposed ||
        burstCount >= MAX_BURSTS ||
        !(radius > 0) ||
        !(age >= 0 && age < .6)
      ) return

      const index = burstCount++
      burstHead.setXYZW(index, center.x, center.y, center.z, radius)
      burstLook.setXYZW(index, age, stage >= 2.5 ? 3 : 2, 0, 0)
    },

    aura(feet: Vector3, radius: number, strength: number): void {
      if (
        disposed ||
        auraCount >= MAX_AURAS ||
        !(radius > 0) ||
        !(strength > 0)
      ) return

      const index = auraCount++
      auraHead.setXYZW(index, feet.x, feet.y, feet.z, radius)
      auraLook.setXYZW(index, clamp01(strength), 0, 0, 0)
    },

    boom(pos: Vector3, radius: number, age: number, seed: number): void {
      if (
        disposed ||
        boomCount >= MAX_BOOMS ||
        !(radius > 0) ||
        !(age >= 0 && age < 6)
      ) return

      const index = boomCount++
      boomHead.setXYZW(index, pos.x, pos.y, pos.z, radius)
      boomLook.setXYZW(index, age, seed, 0, 0)

      if (age < 3.5) {
        const domeIndex = domeCount++
        domeHead.setXYZW(domeIndex, pos.x, pos.y, pos.z, radius)
        domeLook.setXYZW(domeIndex, age, seed, 0, 0)
        domeExtra.setXYZ(domeIndex, seed, pos.y, 0)
      }
    },

    end(): void {
      if (disposed) return

      ballGeometry.instanceCount = ballCount
      ballFxGeometry.instanceCount = ballCount
      burstGeometry.instanceCount = burstCount
      auraGeometry.instanceCount = auraCount
      domeGeometry.instanceCount = domeCount
      boomFxGeometry.instanceCount = boomCount

      ballFog.visible = ballCount > 0
      ballSurface.visible = ballCount > 0
      ballFx.visible = ballCount > 0
      bursts.visible = burstCount > 0
      auras.visible = auraCount > 0
      domeFog.visible = domeCount > 0
      domeSurface.visible = domeCount > 0
      boomFx.visible = boomCount > 0

      if (ballCount > 0) upload(ballAttributes)
      if (burstCount > 0) upload(burstAttributes)
      if (auraCount > 0) upload(auraAttributes)
      if (domeCount > 0) upload(domeAttributes)
      if (boomCount > 0) upload(boomAttributes)
    },

    dispose(): void {
      if (disposed) return
      disposed = true

      for (let i = 0; i < warmables.length; i++) {
        warmables[i].visible = false
      }
      root.clear()

      for (let i = 0; i < geometries.length; i++) {
        geometries[i].dispose()
      }
      for (let i = 0; i < materials.length; i++) {
        materials[i].dispose()
      }
    },
  }
}
