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
  /** 0..3。芯の熱さと流れの速さ */
  heat: number
  /** 0..1。明るさの脈動 */
  pulse: number
  /** 0..1。吸いこむ筋の強さ */
  intake: number
  /** 0..1。接地とめり込みの強さ */
  sink: number
  /** 0..1。模様のずらし */
  seed: number
  /** 地面の高さ */
  groundY: number
  /** 0..1。押しこみの強さ */
  press: number
  /** 速度。m/s、ワールド座標 */
  vx: number
  vy: number
  vz: number
}

export interface GiantVfx {
  root: Group
  /** 2：高、1：標準、0：VR・スマホ */
  setQuality(level: 0 | 1 | 2): void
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
const BALL_BOLTS = 8
const BALL_SPARKS = 16
const AURA_PARTICLES = 30
const BOOM_BOLTS = 6
const BOOM_SPARKS = 60

// 玉：光、接地、尾、圧の輪2枚、地面、稲妻、火の粉、吸いこみ。
const BALL_BOLT_FIRST = 6
const BALL_SPARK_FIRST = BALL_BOLT_FIRST + BALL_BOLTS
const BALL_INTAKE_FIRST = BALL_SPARK_FIRST + BALL_SPARKS
const BALL_PARTS = BALL_INTAKE_FIRST + INTAKE_COUNT

// 爆発：閃光、速い輪、焼け跡、柱、遅い輪、稲妻、火の粉。
const BOOM_BOLT_FIRST = 5
const BOOM_SPARK_FIRST = BOOM_BOLT_FIRST + BOOM_BOLTS
const BOOM_PARTS = BOOM_SPARK_FIRST + BOOM_SPARKS

const noRaycast = (): void => {}

function clamp01(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0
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

  // バッファの所有を移す。元の球は描画しない。
  source.dispose()
  return geometry
}

/** 板をまとめる。曲がる帯だけ長手方向を細分化する。 */
function panelsGeometry(
  count: number,
  cylinderPart = -1,
  isRibbon?: (part: number) => boolean,
): InstancedBufferGeometry {
  const positions: number[] = []
  const uvs: number[] = []
  const parts: number[] = []
  const indices: number[] = []

  for (let part = 0; part < count; part++) {
    if (part === cylinderPart) continue

    const base = positions.length / 3
    const segments = isRibbon?.(part) ? 24 : 1

    for (let column = 0; column <= segments; column++) {
      const x = column / segments * 2 - 1
      positions.push(x, -1, 0, x, 1, 0)
      uvs.push(x, -1, x, 1)
      parts.push(part, part)
    }

    for (let column = 0; column < segments; column++) {
      const a = base + column * 2
      indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3)
    }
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
const float PI = 3.14159265359;
const float TAU = 6.28318530718;

float h1(float p) {
  return fract(sin(p * 127.1 + 17.17) * 43758.5453);
}

mat2 rotation(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, s, -s, c);
}

vec3 unitOr(vec3 v, vec3 fallbackDirection) {
  float d = dot(v, v);
  return d > .00000001 ? v * inversesqrt(d) : fallbackDirection;
}

vec3 perpendicular(vec3 axis) {
  vec3 referenceAxis = abs(axis.y) < .9
    ? vec3(0., 1., 0.)
    : vec3(1., 0., 0.);
  return normalize(cross(axis, referenceAxis));
}

vec3 sphereDirection(float seed) {
  float azimuth = h1(seed + 1.7) * TAU;
  float y = h1(seed + 9.3) * 2. - 1.;
  float horizontal = sqrt(max(0., 1. - y * y));
  return vec3(cos(azimuth) * horizontal, y, sin(azimuth) * horizontal);
}

float qualityCount(float lowCount, float middleCount, float highCount, float q) {
  return mix(lowCount, middleCount, step(.5, q))
    + (highCount - middleCount) * step(1.5, q);
}
`

// 指定したRGB値を直接出す。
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

const RIBBON = /* glsl */ `
vec3 ribbonSide(vec3 tangent, vec3 eye) {
  vec3 axis = unitOr(tangent, vec3(0., 1., 0.));
  return unitOr(cross(axis, eye), perpendicular(axis));
}

vec3 stretchedPoint(
  vec3 center,
  vec3 travel,
  vec2 p,
  float halfLength,
  float halfWidth
) {
  vec3 along = unitOr(travel, cameraUp());
  vec3 side = ribbonSide(along, cameraPosition - center);
  return center + along * p.x * halfLength + side * p.y * halfWidth;
}
`

const BALL_SHAPE = /* glsl */ `
vec3 squeeze(vec3 offset, vec3 axis, float press) {
  return offset * (1. + .05 * press)
    - axis * dot(offset, axis) * (.15 * press);
}
`

const ELECTRIC_FRAG = /* glsl */ `
vec4 electricBand(vec2 p) {
  float along = p.x * .5 + .5;
  float across = abs(p.y);
  float edge = pow(max(0., 1. - across), 2.);
  float core = exp(-across * across * 145.);
  float ends = smoothstep(0., .025, along)
    * (1. - smoothstep(.975, 1., along));
  float a = (.23 * edge + .95 * core) * ends;
  vec3 c = mix(GLOW * .72, SPARK, core);
  return vec4(c, a);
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
varying float vSeed, vRadius, vHeight, vPress;
`

const shellVert = /* glsl */ `
uniform float uTime;
uniform float uDome;
attribute vec4 aHead;
attribute vec4 aLook;
attribute vec2 aExtra;

#ifndef GIANT_DOME
attribute vec4 aMotion;
#endif

${SHELL_VARYINGS}
${DOME_TIME}
${BALL_SHAPE}

void main() {
  float scale = 1.;
  float wobble = 0.;
  float press = 0.;
  vec3 velocity = vec3(0.);

#ifndef GIANT_DOME
  press = clamp(aMotion.w, 0., 1.);
  velocity = aMotion.xyz;
#endif

  if (uDome > .5) {
    float age = aLook.x;
    scale = domeScale(age);
    wobble = .025
      * sin(dot(position, vec3(19., 13., 17.)) + age * 17. + aExtra.x * 13.)
      * sin(dot(position, vec3(-11., 23., 9.)) - age * 13.)
      * clamp(age * 5., 0., 1.);
  } else {
    wobble = (.045 * aLook.w + .03 * press)
      * sin(dot(position, vec3(17., 13., 21.)) + uTime * 21. + aExtra.x * 19.)
      * sin(dot(position, vec3(-23., 19., 11.)) - uTime * 27.);
  }

  vec3 center = (modelMatrix * vec4(aHead.xyz, 1.)).xyz;
  vec3 offset = mat3(modelMatrix)
    * (position * aHead.w * scale * (1. + wobble));
  vec3 viewNormal = normalMatrix * normal;

  float velocityLength = length(velocity);
  if (uDome < .5 && velocityLength > .0001) {
    vec3 axis = velocity / velocityLength;
    offset = squeeze(offset, axis, press);

    // つぶした楕円体の法線を補正する。
    vec3 viewAxis = mat3(viewMatrix) * axis;
    float transverse = 1. + .05 * press;
    float longitudinal = 1. - .1 * press;
    viewNormal = viewNormal / transverse
      + viewAxis * dot(viewNormal, viewAxis)
      * (1. / longitudinal - 1. / transverse);
  }

  vec4 world = vec4(center + offset, 1.);
  vec4 view = viewMatrix * world;
  float radius = aHead.w * scale
    * max(length(modelMatrix[0].xyz), .0001);
  float ground = (modelMatrix
    * vec4(aHead.x, aExtra.y, aHead.z, 1.)).y;

  vLocal = position;
  vNormal = viewNormal;
  vView = -view.xyz;
  vCenter = center;
  vRadius = radius;
  vHeight = (world.y - ground) / max(radius, .0001);
  vLook = aLook;
  vSeed = aExtra.x;
  vPress = press;

  gl_Position = projectionMatrix * view;
}
`

const ballFrag = /* glsl */ `
uniform float uTime;
uniform float uQuality;
${SHELL_VARYINGS}
${PALETTE}
${NOISE}

void main() {
  float heat = clamp(vLook.x / 3., 0., 1.);
  float pulse = clamp(vLook.y, 0., 1.);
  float sink = clamp(vLook.w, 0., 1.);
  float press = clamp(vPress, 0., 1.);
  float t = uTime * mix(.11, .3, heat) * (1. + .7 * sink);

  vec3 direction = normalize(vLocal);
  float angle = t * .31 + direction.y * .45;
  float ca = cos(angle), sa = sin(angle);
  direction.xz = mat2(ca, sa, -sa, ca) * direction.xz;

  vec3 p = direction * 4.4
    + vec3(vSeed * 37., t, t * .37);

  // 3 + 1 + 1 + 1 = 6回。
  float field = fbm(p);
  // VR・スマホ（uQuality 0）は細かい層と黒点の 2 回を省く（画面を覆う玉の画素がいちばん重い）
  bool lite = uQuality < .5;
  float detail = lite ? field : noise3(p * 2.1 + vec3(t, -t * .6, 0.));

  vec3 sd = vec3(
    direction.x * .8 + direction.z * .6,
    direction.y,
    direction.z * .8 - direction.x * .6);
  float spotField = lite ? 1. - field : noise3(
    sd * 3.3 + (field - .5) * 1.5
    + vec3(vSeed * 23., t * .17, 9.));

  float tick = floor(uTime * 14. + vSeed * 7.);
  float electricField = noise3(
    direction * 8.8 + vec3(tick * 1.71, vSeed * 13., 3.));

  float facing = clamp(dot(normalize(vNormal), normalize(vView)), 0., 1.);
  float middle = pow(facing, 1.65);
  float fresnel = pow(1. - facing, 2.4);

  // 渦の奥に芯、その手前に暗い層を重ねる。
  float swirlAngle = atan(direction.y, direction.x);
  float swirl = .5 + .5 * sin(
    swirlAngle * 3. + direction.z * 8.
    - t * .7 + (field - .5) * 8.);
  float innerVeil = smoothstep(.3, .79, field + swirl * .18);
  // 芯は正面のまん中だけ。渦の筋に沿って、ピンクがかった熱い紫 → 白へ
  float coreMask = pow(facing, 3.2) * (.35 + .65 * innerVeil);
  vec3 HOT = vec3(.86, .46, 1.);
  vec3 c = mix(RIM, SURFACE, smoothstep(.2, .62, field));
  c = mix(c, HOT, coreMask * (.35 + .3 * heat));
  c = mix(c, CORE, coreMask * coreMask * (.25 + .45 * heat));
  c = mix(c, RIM * .6, fresnel * .8);

  float layered = smoothstep(.48, .78, detail)
    * smoothstep(.25, .85, field);
  c = mix(c, SURFACE, layered * (1. - middle * .5) * .28);

  float spots = smoothstep(.62, .8,
    spotField * .82 + detail * .18);
  c = mix(c, SPOT, spots * .55 * (1. - coreMask));

  // 輪郭だけを細く光らせる。
  float rimWidth = max(.018, min(.055, fwidth(facing) * 1.3));
  float fineRim = 1. - smoothstep(rimWidth, rimWidth + .035, facing);
  c = mix(c, mix(GLOW, SPARK, .43), fineRim * .92);

  float vein = abs(electricField - .5);
  float veinWidth = .009 + .007 * press + .004 * pulse;
  float bolt = 1. - smoothstep(veinWidth * .3, veinWidth, vein);
  float splitBolt = 1. - smoothstep(.004, .012,
    abs(detail - .51));
  float blink = step(.48 - .23 * press - .12 * pulse,
    fract(sin(tick * 91.7 + vSeed * 13.) * 437.5));
  float islands = smoothstep(.43, .7, field + spotField * .16);
  float crackle = clamp(
    (bolt + splitBolt * .32) * islands * blink
    * (.4 + .5 * heat + .65 * press + .35 * pulse),
    0., 1.);
  c = mix(c, SPARK, crackle * .93);

  float contact = exp(-abs(vHeight) * 20.) * sink;
  c = mix(c, CORE, contact * .9);

  float a = mix(.5, .82, heat) * (.85 + .15 * field);
  a *= 1. + .12 * pulse + .08 * press;
  a += fineRim * .16 + crackle * 1.3 + contact * .35;
  a = min(a, 1.6);

  if (a < .003) discard;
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
  if (fade < .003) discard;

  vec3 direction = normalize(vLocal);
  vec3 p = direction * 5.2
    + vec3(vSeed * 41., -age * 2.7, age * .8);

  // 表面と同じく最大6回。
  float field = fbm(p);
  float folds = noise3(p * 2.15 + vec3(0., -age * 4., 0.));
  float spotField = noise3(
    direction * 3.7 + vec3(vSeed * 17., -age * .4, 7.));
  float tick = floor(age * 14. + vSeed * 9.);
  float electricField = noise3(
    direction * 9.1 + vec3(tick * 1.9, 5., vSeed * 23.));

  float facing = clamp(dot(normalize(vNormal), normalize(vView)), 0., 1.);
  float hot = smoothstep(.35, .78, field + folds * .16);
  hot *= .35 + .65 * pow(facing, .8);
  hot *= 1. - .32 * direction.y;

  vec3 c = mix(RIM, SURFACE, smoothstep(.19, .6, field));
  c = mix(c, CORE, hot * .88);

  float edge = pow(1. - facing, 2.);
  c = mix(c, RIM, edge * .78);

  float spots = smoothstep(.64, .81, spotField);
  c = mix(c, SPOT, spots * .6);

  float vein = abs(electricField - .5);
  float crackle = (1. - smoothstep(.005, .016, vein))
    * smoothstep(.42, .7, field + folds * .12);
  crackle *= 1. - smoothstep(.4, 2., age);
  c = mix(c, SPARK, crackle * .92);

  float cool = smoothstep(.25, 3.25, age);
  c = mix(c, mix(SPOT, RIM, field), cool * .87);

  // 地面との境目を白紫に縁取る。
  float contact = exp(-abs(vHeight) * 75.);
  contact *= 1. - smoothstep(.45, 2.5, age);
  c = mix(c, SPARK, contact * .92);

  float a = fade * mix(1.08, .34, cool) * (.75 + .25 * field);
  a += fade * (crackle * .28 + contact * .32);

  if (a < .003) discard;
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

  float a = mix(.018, .07 + .05 * density, inside);
  float wisps = .92 + .08 * sin(
    dot(normalize(vLocal), vec3(9., 7., 11.)) + vSeed * 17.);
  a *= wisps;

  vec3 c = mix(RIM, SURFACE, .18 + .12 * density);
  if (uDome > .5) {
    a *= domeFade(vLook.x);
    c = mix(c, RIM, smoothstep(.5, 3., vLook.x) * .5);
  }

  if (a < .003) discard;
  gl_FragColor = vec4(c * a, 1.);
}
`

const ballFxVert = /* glsl */ `
uniform float uTime;
uniform float uQuality;
attribute float aPart;
attribute vec4 aHead;
attribute vec4 aLook;
attribute vec2 aExtra;
attribute vec4 aMotion;

varying vec2 vUv;
varying vec4 vLook;
varying float vPart, vSeed, vParam, vGate, vPress;

${MATH}
${BILLBOARD}
${RIBBON}
${BALL_SHAPE}
${NOISE}

void main() {
  vUv = uv;
  vLook = aLook;
  vPart = aPart;
  vSeed = aExtra.x;
  vParam = 0.;
  vGate = 1.;
  vPress = clamp(aMotion.w, 0., 1.);

  float heat = clamp(aLook.x / 3., 0., 1.);
  float boltCap = qualityCount(3., 5., 8., uQuality);
  float sparkCap = qualityCount(6., 10., 16., uQuality);
  float intakeCap = qualityCount(12., 18., 24., uQuality);
  float boltCount = min(boltCap,
    ceil(boltCap * clamp(.35 + .45 * heat + .35 * vPress, 0., 1.)));

  bool hiddenPart = false;
  if (aPart >= 6. && aPart < 14.) {
    hiddenPart = aPart - 6. >= boltCount;
  } else if (aPart >= 14. && aPart < 30.) {
    hiddenPart = aPart - 14. >= sparkCap;
  } else if (aPart >= 30.) {
    hiddenPart = aPart - 30. >= intakeCap;
  }

  // 全頂点を同一点にして画素を発生させない。
  if (hiddenPart) {
    vGate = 0.;
    gl_Position = vec4(2., 2., 2., 1.);
    return;
  }

  vec3 center = (modelMatrix * vec4(aHead.xyz, 1.)).xyz;
  float radius = aHead.w * modelScale();
  float ground = (modelMatrix
    * vec4(aHead.x, aExtra.y, aHead.z, 1.)).y;
  float speed = length(aMotion.xyz);
  vec3 axis = unitOr(aMotion.xyz, vec3(0., 0., 1.));
  float shapePress = vPress * step(.0001, speed);
  float outside = smoothstep(radius * 1.01, radius * 1.1,
    length(cameraPosition - center));
  float seed = aExtra.x * 97.;
  vec3 world = center;

  if (aPart < .5) {
    world = billboard(center, position.xy, radius * 2.2);
    vGate = outside;
  } else if (aPart < 1.5) {
    float height = (ground - center.y) / max(radius, .0001);
    float intersection = sqrt(max(0., 1. - height * height));
    float contactRadius = max(.12, intersection) * radius;
    world = vec3(center.x, ground + .035, center.z)
      + vec3(position.x, 0., position.y) * contactRadius * 1.2;
    vGate = aLook.w * (1. - step(1.025, abs(height)));
  } else if (aPart < 2.5) {
    vGate = step(.50001, speed) * outside;
    if (vGate < .003) {
      gl_Position = vec4(2., 2., 2., 1.);
      return;
    }

    float along = position.x * .5 + .5;
    float smallShot = 1. - step(.8, radius);
    float largeLength = clamp(speed * .35, .5 * radius, 8. * radius);
    float smallLength = speed * .12 + 6. * radius;
    float tailLength = mix(largeLength, smallLength, smallShot);
    vec3 side = ribbonSide(axis, cameraPosition - center);

    float wave = noise3(vec3(
      along * 5. - uTime * 3.7, seed + 2., 4.)) - .5;
    float bend = wave * radius * .13 * sin(PI * along);
    vec3 tailCenter = center - axis * (.55 * radius + along * tailLength)
      + side * bend;
    float halfWidth = .8 * radius * pow(1. - along, .75)
      * (1. + .16 * vPress);
    world = tailCenter + side * position.y * halfWidth;
    vParam = smallShot;
  } else if (aPart < 4.5) {
    vGate = vPress * step(.50001, speed);
    if (vGate < .003) {
      gl_Position = vec4(2., 2., 2., 1.);
      return;
    }

    float id = aPart - 3.;
    float phase = fract(uTime / .35 + id * .5 + aExtra.x * .19);
    float ringRadius = mix(.6, 1.6, phase) * radius;
    vec3 basisA = perpendicular(axis);
    vec3 basisB = cross(axis, basisA);
    vec3 ringCenter = center
      - axis * (.9 * radius) + axis * phase * 1.4 * radius;
    world = ringCenter
      + (basisA * position.x + basisB * position.y) * ringRadius * 1.1;
    vParam = phase;
    vGate *= smoothstep(0., .045, phase)
      * (1. - smoothstep(.45, 1., phase));
  } else if (aPart < 5.5) {
    float altitude = max(0., center.y - ground);
    float h = max(0., altitude - radius);
    float falloff = radius * radius
      / max(radius * radius + h * h, .0001);
    float poolRadius = radius * 2.5 + altitude * .6;
    vGate = heat * falloff;
    world = vec3(center.x, ground + .05, center.z)
      + vec3(position.x, 0., position.y) * poolRadius;
  } else if (aPart < 13.5) {
    float id = aPart - 6.;
    float rate = mix(8., 14., clamp(heat * .75 + vPress * .55, 0., 1.));
    float clock = uTime * rate + h1(id * 11.1 + seed);
    float tick = floor(clock);
    float boltAge = fract(clock) / rate;
    float boltSeed = seed + id * 37.7 + tick * 17.13;

    vGate = outside * (.55 + .35 * heat + .25 * vPress);
    vGate *= 1. - smoothstep(.065, .12, boltAge);
    if (vGate < .003) {
      gl_Position = vec4(2., 2., 2., 1.);
      return;
    }

    vec3 fromDir = sphereDirection(boltSeed);
    vec3 basisA = perpendicular(fromDir);
    vec3 basisB = cross(fromDir, basisA);
    float around = h1(boltSeed + 4.1) * TAU;
    vec3 departure = basisA * cos(around) + basisB * sin(around);
    float separation = mix(PI / 6., PI * 7. / 18., h1(boltSeed + 7.));
    vec3 toDir = fromDir * cos(separation) + departure * sin(separation);

    float along = position.x * .5 + .5;
    vec3 chord = mix(fromDir, toDir, along);
    float chordLength = max(length(chord), .0001);
    vec3 radial = chord / chordLength;
    vec3 delta = toDir - fromDir;
    vec3 radialDerivative = (delta - radial * dot(radial, delta)) / chordLength;
    float bulge = mix(.15, .5, h1(boltSeed + 13.));
    float arch = sin(PI * along);
    float jag = noise3(vec3(along * 51., boltSeed * .37, 7.)) - .5;
    vec3 jagAxis = unitOr(cross(fromDir, toDir), basisB);
    vec3 offset = radial * (1.012 + bulge * arch)
      + jagAxis * jag * .11 * arch;
    vec3 tangent = radialDerivative * (1.012 + bulge * arch)
      + radial * bulge * PI * cos(PI * along);

    offset = squeeze(offset * radius, axis, shapePress);
    tangent = squeeze(tangent, axis, shapePress);
    vec3 boltCenter = center + offset;
    vec3 side = ribbonSide(tangent, cameraPosition - boltCenter);
    float halfWidth = max(.012, radius * .012) * (1. + .2 * vPress);
    world = boltCenter + side * position.y * halfWidth;
    vParam = boltAge;
  } else if (aPart < 29.5) {
    float id = aPart - 14.;
    float clock = uTime / .6 + h1(id * 5.3 + seed);
    float phase = fract(clock);
    float cycle = floor(clock);
    float particleSeed = seed + id * 19.7 + cycle * 31.3;
    float particleAge = phase * .6;
    float width = max(.012, radius * mix(.007, .015, h1(particleSeed + 2.)));
    vec3 particle;
    vec3 travel;

    if (speed > .5) {
      vec3 basisA = perpendicular(axis);
      vec3 basisB = cross(axis, basisA);
      float angle = h1(particleSeed + 7.) * TAU;
      vec3 spread = basisA * cos(angle) + basisB * sin(angle);
      vec3 birthDir = normalize(-axis + spread
        * mix(.15, .65, h1(particleSeed + 11.)));
      float backSpeed = speed * .18 + radius * 2.5;
      travel = -axis * backSpeed + spread * radius * .85;
      particle = center + squeeze(birthDir * radius, axis, shapePress)
        + travel * particleAge;
    } else {
      vec3 radial = sphereDirection(particleSeed);
      float angle = phase * 2.4 + h1(particleSeed + 17.) * TAU;
      vec3 basisA = perpendicular(radial);
      vec3 basisB = cross(radial, basisA);
      vec3 orbit = basisA * cos(angle) + basisB * sin(angle);
      vec3 orbitDerivative = -basisA * sin(angle) + basisB * cos(angle);
      float distance = mix(2.6, 1.02, phase) * radius;
      vec3 direction = normalize(radial + orbit * .48);
      particle = center + direction * distance;
      travel = -direction * radius * 2.6
        + orbitDerivative * radius * (1. - phase) * 1.8;
    }

    float halfLength = width * (2. + min(5., speed * .13));
    world = stretchedPoint(particle, travel, position.xy, halfLength, width);
    vParam = phase;
    vGate = sin(PI * phase) * (.35 + .65 * heat);
    vGate *= outside;
  } else {
    float id = aPart - 30.;
    vGate = outside * aLook.z;
    if (vGate < .003) {
      gl_Position = vec4(2., 2., 2., 1.);
      return;
    }

    float phase = fract(uTime * (.38 + .27 * h1(id + seed + 11.))
      + h1(id + seed + 29.));
    float along = position.x * .5 + .5;
    float headDistance = mix(3.5, 1.01, phase);
    float distance = headDistance
      + along * (.45 + .65 * h1(id + seed + 13.));

    vec3 radial = sphereDirection(id * 7.31 + seed);
    vec3 basisA = perpendicular(radial);
    vec3 basisB = cross(radial, basisA);
    float twist = phase * 2.4 + distance * .8
      + h1(id + seed + 41.) * TAU;
    vec3 orbit = basisA * cos(twist) + basisB * sin(twist);
    vec3 direction = normalize(radial + orbit * .36);
    vec3 curve = center + direction * distance * radius;
    vec3 tangent = direction + (-basisA * sin(twist)
      + basisB * cos(twist)) * distance * .28;
    vec3 side = ribbonSide(tangent, cameraPosition - curve);
    float width = radius * (.01 + .007 * h1(id + seed + 17.));
    width *= mix(1., .45, along);
    world = curve + side * position.y * width;
    vParam = phase;
    vGate *= pow(max(0., sin(PI * phase)), .7);
  }

  if (vGate < .003) {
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
varying float vPart, vSeed, vParam, vGate, vPress;

${MATH}
${PALETTE}
${NOISE}
${ELECTRIC_FRAG}

void main() {
  if (vGate < .003) discard;

  float a = 0.;
  vec3 c = GLOW;
  float heat = clamp(vLook.x / 3., 0., 1.);

  if (vPart < .5) {
    float r = length(vUv);
    if (r > 1.) discard;

    // 玉の輪郭の外だけを光らせる（内側に重ねると表面が白く洗われた）
    float distance = r * 2.2;
    float outside = max(0., distance - 1.);
    float halo = exp(-outside * 2.6) * smoothstep(.9, 1.02, distance);
    float edgeFade = 1. - smoothstep(.7, 1., r);
    float field = noise3(vec3(vUv * 3.1 + vSeed * 17., uTime * .23));
    float strength = (.16 + .14 * heat + .06 * vPress + .03 * vLook.y);
    a = halo * edgeFade * (.8 + .2 * field) * strength;
    a = min(a, .3);
    c = GLOW * .82;
  } else if (vPart < 1.5) {
    float r = length(vUv);
    if (r > 1.) discard;

    float d = abs(r - .8333333);
    float core = 1. - smoothstep(.012, .035, d);
    float halo = exp(-d * d * 160.);
    float flicker = .78 + .22 * noise3(
      vec3(vUv * 6. + vSeed * 17., uTime * 5.));
    a = (core * .8 + halo * .15) * flicker;
    c = mix(GLOW * .75, SPARK, core * .95);
  } else if (vPart < 2.5) {
    float along = vUv.x * .5 + .5;
    float across = abs(vUv.y);
    float envelope = pow(max(0., 1. - along), .6)
      * pow(max(0., 1. - across), 1.7);
    if (envelope * vGate < .003) discard;

    float field = noise3(vec3(
      along * 9. - uTime * 7., vUv.y * 2.6, vSeed * 31.));
    float flow = .5 + .5 * sin(
      along * 30. - uTime * 19. + field * 6.);
    // 気弾（vParam）の彗星は太い芯、大玉の尾は細い芯
    float narrow = exp(-vUv.y * vUv.y * mix(45., 6., vParam));
    float headFade = smoothstep(0., .06, along);

    a = envelope * headFade * (.22 + .18 * field + .09 * flow);
    a *= 1. + .22 * vPress;
    c = mix(RIM * .7, SURFACE * .7, field);
    c = mix(c, GLOW, narrow * .24);

    float comet = narrow * (.55 + .45 * field);
    c = mix(c, mix(GLOW, CORE, narrow * .88), vParam * comet);
    a = mix(a, envelope * headFade * (.5 + .7 * comet)
      * (1. + .15 * vPress), vParam);
  } else if (vPart < 4.5) {
    float r = length(vUv);
    if (r > 1.) discard;

    // 圧の輪：くっきりした白線でなく、外へ厚みのある空気の帯（内側は細く明るい）
    float d = r - .9090909;
    float width = max(.006, fwidth(r) * 1.25);
    float core = 1. - smoothstep(width, width + .01, abs(d));
    float band = exp(-d * d * 160.) * (d < 0. ? .55 : 1.);
    float ripple = .75 + .25 * noise3(vec3(vUv * 7. + vSeed * 13., uTime * 3.));
    a = (core * .32 + band * .3) * ripple * (1. - vParam * .6);
    c = mix(SURFACE * .8, mix(GLOW, SPARK, .5), core);
  } else if (vPart < 5.5) {
    float r = length(vUv);
    float envelope = pow(max(0., 1. - r * r), 2.);
    if (envelope * vGate * .35 < .003) discard;

    vec2 p = rotation(uTime * .08) * vUv;
    float field = noise3(vec3(p * 5. + vSeed * 23., uTime * .17));
    float folds = .75 + .25 * sin(r * 24. - uTime * .8 + field * 4.);
    a = .35 * envelope * (.68 + .32 * field) * folds;
    c = GLOW * .8;
  } else if (vPart < 13.5) {
    vec4 band = electricBand(vUv);
    a = band.a;
    c = band.rgb;
  } else if (vPart < 29.5) {
    float r2 = dot(vUv, vUv);
    float core = exp(-r2 * 14.);
    a = exp(-r2 * 5.5) * (1. - smoothstep(.8, 1., r2));
    c = mix(GLOW * .8, SPARK, core * .92);
  } else {
    float along = vUv.x * .5 + .5;
    float across = pow(max(0., 1. - abs(vUv.y)), 2.);
    float head = exp(-along * along * 170.);
    float body = pow(1. - along, 1.7) * .34;
    a = across * (body + head * .65);
    c = mix(SURFACE * .72, SPARK, head * .8);
  }

  a *= vGate;
  if (a < .003) discard;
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
    size = radius * mix(1., 1.12, t) * 1.16;
  } else {
    size = radius * 1.25;
    vGate *= 1. - step(.15, age);
  }

  if (vGate < .003) {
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
  if (vGate < .003) discard;

  float r = length(vUv);
  if (r > 1.) discard;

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
  if (a < .003) discard;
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
    vGate *= sin(phase * PI) * .8;
  }

  if (vGate < .003) {
    gl_Position = vec4(2., 2., 2., 1.);
    return;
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
  if (vGate < .003) discard;

  float r = length(vUv);
  if (r > 1.) discard;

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
  if (a < .003) discard;
  gl_FragColor = vec4(c * a, 1.);
}
`

const boomFxVert = /* glsl */ `
uniform float uQuality;
attribute float aPart;
attribute vec4 aHead;
attribute vec4 aLook;
varying vec2 vUv;
varying vec4 vLook;
varying float vPart, vParam, vGate;

${MATH}
${BILLBOARD}
${RIBBON}
${NOISE}
${DOME_TIME}

void main() {
  vUv = uv;
  vLook = aLook;
  vPart = aPart;
  vParam = 0.;
  vGate = 1.;

  float boltCap = qualityCount(3., 4., 6., uQuality);
  float sparkCap = qualityCount(24., 40., 60., uQuality);
  bool hiddenPart = false;

  if (aPart >= 5. && aPart < 11.) {
    hiddenPart = aPart - 5. >= boltCap;
  } else if (aPart >= 11.) {
    hiddenPart = aPart - 11. >= sparkCap;
  }

  if (hiddenPart) {
    vGate = 0.;
    gl_Position = vec4(2., 2., 2., 1.);
    return;
  }

  vec3 center = (modelMatrix * vec4(aHead.xyz, 1.)).xyz;
  float radius = aHead.w * modelScale();
  float age = aLook.x;
  float seed = aLook.y * 101.;
  vec3 eye = cameraPosition - center;

  float inside = (1. - step(radius * domeScale(age) * 1.04, length(eye)))
    * step(-radius * .02, eye.y);
  vec3 world = center;

  if (aPart < .5) {
    vGate = (1. - step(.58, age)) * mix(1., .22, inside);
    world = billboard(center, position.xy, radius * 3.);
  } else if (aPart < 1.5 || (aPart > 3.5 && aPart < 4.5)) {
    float second = step(3.5, aPart);
    float delay = second * .18;
    float duration = mix(.8, 1.15, second);
    float t = clamp((age - delay) / duration, 0., 1.);
    float travel = 1. - pow(1. - t, 1.5);
    float extent = mix(2.2, 1.95, second);
    float ringRadius = radius * mix(.12, extent, travel);

    world = center + vec3(position.x * ringRadius * 1.12,
      mix(.06, .075, second), position.y * ringRadius * 1.12);
    vParam = t;
    vGate = step(delay, age) * (1. - step(delay + duration, age));
    vGate *= mix(1., .2, inside) * mix(1., .7, second);
  } else if (aPart < 2.5) {
    world = center + vec3(
      position.x * radius * .88, .018, position.y * radius * .88);
    vParam = clamp(age / 6., 0., 1.);
    vGate = mix(1., .12, inside);
  } else if (aPart < 3.5) {
    vGate = step(.035, age) * (1. - step(2., age));
    if (vGate < .003) {
      gl_Position = vec4(2., 2., 2., 1.);
      return;
    }

    float rise = clamp((age - .035) / .25, 0., 1.);
    rise = 1. - pow(1. - rise, 3.);
    float height = radius * 2.7 * rise;
    float taper = 1. - .8 * position.y;
    float ripple = 1. + .07 * sin(uv.x * TAU * 7.
      + position.y * 19. - age * 21. + seed);

    world = center + vec3(
      position.x * radius * .35 * taper * ripple,
      position.y * height,
      position.z * radius * .35 * taper * ripple);

    float eyeHeight = clamp(eye.y / max(height, .0001), 0., 1.);
    float eyeRadius = radius * .35 * (1. - .8 * eyeHeight);
    float inPillar = step(0., eye.y) * (1. - step(height, eye.y))
      * (1. - step(eyeRadius * 1.12, length(eye.xz)));

    vParam = clamp((age - .035) / 1.965, 0., 1.);
    vGate *= 1. - max(inside, inPillar);
  } else if (aPart < 10.5) {
    vGate = 1. - smoothstep(.65, 1.2, age);
    if (vGate < .003) {
      gl_Position = vec4(2., 2., 2., 1.);
      return;
    }

    float id = aPart - 5.;
    float clock = age * 11. + h1(id * 9.7 + seed);
    float tick = floor(clock);
    float boltSeed = seed + id * 41.3 + tick * 23.7;
    float boltAge = fract(clock) / 11.;
    vGate *= 1. - smoothstep(.055, .12, boltAge);
    vGate *= mix(1., .45, inside);

    float azimuth = h1(boltSeed + 1.) * TAU;
    float elevation = mix(.15, .9, h1(boltSeed + 3.));
    float horizontal = sqrt(max(0., 1. - elevation * elevation));
    vec3 fromDir = vec3(
      cos(azimuth) * horizontal,
      elevation,
      sin(azimuth) * horizontal);
    vec3 fromPoint = center + fromDir * radius * domeScale(age);
    float destinationAngle = azimuth
      + mix(-.9, .9, h1(boltSeed + 5.));
    float sky = step(.6, h1(id + seed + 17.));
    float destinationRadius = mix(1.1, 1.9, h1(boltSeed + 7.)) * radius;
    vec3 toPoint = center + vec3(
      cos(destinationAngle) * destinationRadius,
      mix(.065, radius * mix(1.4, 2.5, h1(boltSeed + 11.)), sky),
      sin(destinationAngle) * destinationRadius);

    float along = position.x * .5 + .5;
    vec3 chord = toPoint - fromPoint;
    vec3 chordAxis = unitOr(chord, vec3(0., 1., 0.));
    vec3 jagAxis = perpendicular(chordAxis);
    vec3 archAxis = unitOr(
      vec3(0., 1., 0.) - chordAxis * chordAxis.y,
      cross(chordAxis, jagAxis));
    float arch = sin(PI * along);
    float bulge = radius * mix(.2, .55, h1(boltSeed + 13.));
    float jag = noise3(vec3(along * 49., boltSeed * .31, 5.)) - .5;
    vec3 curve = mix(fromPoint, toPoint, along)
      + archAxis * bulge * arch
      + jagAxis * jag * radius * .12 * arch;
    vec3 tangent = chord + archAxis * bulge * PI * cos(PI * along);
    vec3 side = ribbonSide(tangent, cameraPosition - curve);

    world = curve + side * position.y * max(.014, radius * .011);
    vParam = boltAge;
  } else {
    float id = aPart - 11.;
    float delay = h1(id + seed + 3.) * .12;
    float t = max(0., age - delay);
    float angle = h1(id * 5.3 + seed + 11.) * TAU;
    float gravity = 9.81;
    float velocityScale = sqrt(gravity * radius);
    float horizontal = velocityScale
      * mix(.55, 1.5, h1(id * 7.7 + seed + 17.));
    float vertical = velocityScale
      * mix(.75, 1.65, h1(id * 11.3 + seed + 23.));
    float birthHeight = radius * .04;
    float life = (vertical
      + sqrt(vertical * vertical + 2. * gravity * birthHeight)) / gravity;

    vGate = step(delay, age) * (1. - smoothstep(life * .7, life, t));
    vGate *= mix(1., .35, inside);
    if (vGate < .003) {
      gl_Position = vec4(2., 2., 2., 1.);
      return;
    }

    vec3 velocity = vec3(
      cos(angle) * horizontal,
      vertical,
      sin(angle) * horizontal);
    vec3 particle = center + vec3(0., birthHeight, 0.)
      + velocity * t + vec3(0., -.5 * gravity * t * t, 0.);
    vec3 travel = velocity + vec3(0., -gravity * t, 0.);

    float width = max(.012, radius
      * mix(.005, .012, h1(id + seed + 31.)));
    width *= 1. - .45 * clamp(t / life, 0., 1.);
    float halfLength = max(width * 2.,
      min(radius * .14, length(travel) * .025));

    world = stretchedPoint(particle, travel, position.xy, halfLength, width);
    vParam = clamp(t / life, 0., 1.);
  }

  if (vGate < .003) {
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
${ELECTRIC_FRAG}

void main() {
  if (vGate < .003) discard;

  float age = vLook.x;
  float seed = vLook.y;
  float a = 0.;
  vec3 c = GLOW;

  if (vPart < .5) {
    float r = length(vUv);
    if (r > 1.) discard;

    float flash = 1. - smoothstep(0., .08, age);
    float afterglow = 1. - smoothstep(.08, .58, age);
    a = exp(-r * r * 5.) * flash * flash * 1.8
      + exp(-r * r * 3.5) * afterglow * .16;
    a *= 1. - smoothstep(.8, 1., r);
    c = mix(GLOW * .8, CORE, flash);
  } else if (vPart < 1.5 || (vPart > 3.5 && vPart < 4.5)) {
    float r = length(vUv);
    if (r > 1.) discard;

    float ringEdge = .89285714;
    float d = abs(r - ringEdge);
    float aa = max(.002, fwidth(r));
    float width = mix(.022, .009, vParam);
    float core = 1. - smoothstep(width, width + aa, d);
    float halo = exp(-d * d * 1100.);
    float behind = ringEdge - r;
    float trail = smoothstep(0., .022, behind)
      * (1. - smoothstep(.055, .19, behind));
    float fade = 1. - smoothstep(.65, 1., vParam);
    float envelope = (core + halo * .2 + trail * .2) * fade;
    if (envelope * vGate < .003) discard;

    float field = noise3(vec3(
      vUv * 19. + seed * 31., age * .8));
    float dust = trail * (.45 + .55 * field);
    vec3 dustColor = mix(vec3(.32, .22, .2), RIM, .35);
    vec3 rimColor = mix(GLOW * .8, SPARK, core * .95);
    c = mix(rimColor, dustColor, clamp(dust * 3., 0., .85));
    a = (core * .95 + halo * .18 + dust * .2) * fade;
  } else if (vPart < 2.5) {
    float r = length(vUv);
    if (r > 1.) discard;

    float lifetime = 1. - smoothstep(2.8, 6., age);
    if (lifetime * vGate < .003) discard;

    float field = fbm(vec3(vUv * 5. + seed * 31., age * .12));
    float edge = 1. - smoothstep(.76, .9090909, r + (field - .5) * .1);
    float cracks = pow(1. - abs(field * 2. - 1.), 12.);
    float hot = exp(-age * 1.6);
    c = mix(SPOT, RIM, .2 + .8 * (1. - vParam));
    c = mix(c, SURFACE, hot * .55);
    c = mix(c, CORE, hot * cracks * .6);
    a = edge * (.12 + cracks * .18 + hot * .22) * lifetime;
  } else if (vPart < 3.5) {
    float y = vUv.y;
    float fade = 1. - smoothstep(.15, 2., age);
    float envelope = pow(max(0., 1. - y), 1.8)
      * smoothstep(0., .08, y) * fade;
    if (envelope * vGate * .32 < .003) discard;

    vec3 p = vec3(cos(vUv.x * TAU), y * 5. - age * 4.,
      sin(vUv.x * TAU));
    float field = noise3(p * 3. + seed * 19.);
    float threads = pow(.5 + .5 * sin(vUv.x * TAU * 13.
      + field * 7. - age * 16.), 4.);
    a = envelope * (.08 + .2 * threads);
    c = mix(GLOW * .75, CORE, (1. - y) * .66);
  } else if (vPart < 10.5) {
    vec4 band = electricBand(vUv);
    a = band.a;
    c = band.rgb;
  } else {
    float r2 = dot(vUv, vUv);
    float core = exp(-r2 * 16.);
    a = exp(-r2 * 6.) * (1. - smoothstep(.8, 1., r2)) * .95;
    c = mix(GLOW * .8, CORE, core * (1. - vParam * .65));
  }

  a *= vGate;
  if (a < .003) discard;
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
  const quality = { value: 2 }

  function material(
    vertexShader: string,
    fragmentShader: string,
    side: Side,
    dome = 0,
  ): ShaderMaterial {
    const result = new ShaderMaterial({
      vertexShader,
      fragmentShader,
      defines: dome > 0.5 ? { GIANT_DOME: 1 } : {},
      uniforms: {
        uTime: time,
        uDome: { value: dome },
        uQuality: quality,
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
  const ballFxGeometry = panelsGeometry(
    BALL_PARTS,
    -1,
    part => part === 2
      || (part >= BALL_BOLT_FIRST && part < BALL_SPARK_FIRST)
      || part >= BALL_INTAKE_FIRST,
  )
  const burstGeometry = panelsGeometry(2)
  const auraGeometry = panelsGeometry(1 + AURA_PARTICLES)
  const domeGeometry = sphereGeometry(true)
  const boomFxGeometry = panelsGeometry(
    BOOM_PARTS,
    3,
    part => part >= BOOM_BOLT_FIRST && part < BOOM_SPARK_FIRST,
  )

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
  const ballExtra = attribute(ballGeometry, 'aExtra', 2, MAX_BALLS)
  const ballMotion = attribute(ballGeometry, 'aMotion', 4, MAX_BALLS)
  const ballAttributes = [ballHead, ballLook, ballExtra, ballMotion]

  // 球と補助描画で同じインスタンス属性を共有する。
  ballFxGeometry.setAttribute('aHead', ballHead)
  ballFxGeometry.setAttribute('aLook', ballLook)
  ballFxGeometry.setAttribute('aExtra', ballExtra)
  ballFxGeometry.setAttribute('aMotion', ballMotion)

  const burstHead = attribute(burstGeometry, 'aHead', 4, MAX_BURSTS)
  const burstLook = attribute(burstGeometry, 'aLook', 4, MAX_BURSTS)
  const burstAttributes = [burstHead, burstLook]

  const auraHead = attribute(auraGeometry, 'aHead', 4, MAX_AURAS)
  const auraLook = attribute(auraGeometry, 'aLook', 4, MAX_AURAS)
  const auraAttributes = [auraHead, auraLook]

  const domeHead = attribute(domeGeometry, 'aHead', 4, MAX_BOOMS)
  const domeLook = attribute(domeGeometry, 'aLook', 4, MAX_BOOMS)
  const domeExtra = attribute(domeGeometry, 'aExtra', 2, MAX_BOOMS)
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
    'giant-ball-glow-trail-bolts-sparks-ground',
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
    'giant-boom-flash-rings-pillar-bolts-sparks',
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

    setQuality(level: 0 | 1 | 2): void {
      if (disposed) return
      quality.value = level
    },

    begin(t: number, _camera: Camera): void {
      if (disposed) return
      time.value = Number.isFinite(t) ? t : 0
      ballCount = 0
      burstCount = 0
      auraCount = 0
      boomCount = 0
      domeCount = 0
    },

    ball(center: Vector3, radius: number, look: BallLook): void {
      if (
        disposed
        || ballCount >= MAX_BALLS
        || !(radius > 0)
        || !Number.isFinite(radius)
      ) return

      const index = ballCount++
      ballHead.setXYZW(index, center.x, center.y, center.z, radius)
      ballLook.setXYZW(
        index,
        Number.isFinite(look.heat) ? Math.max(0, Math.min(3, look.heat)) : 0,
        clamp01(look.pulse),
        clamp01(look.intake),
        clamp01(look.sink),
      )
      ballExtra.setXY(index, look.seed, look.groundY)
      ballMotion.setXYZW(
        index,
        Number.isFinite(look.vx) ? look.vx : 0,
        Number.isFinite(look.vy) ? look.vy : 0,
        Number.isFinite(look.vz) ? look.vz : 0,
        clamp01(look.press),
      )
    },

    burst(
      center: Vector3,
      radius: number,
      stage: number,
      age: number,
    ): void {
      if (
        disposed
        || burstCount >= MAX_BURSTS
        || !(radius > 0)
        || !Number.isFinite(radius)
        || !(age >= 0 && age < .6)
      ) return

      const index = burstCount++
      burstHead.setXYZW(index, center.x, center.y, center.z, radius)
      burstLook.setXYZW(index, age, stage >= 2.5 ? 3 : 2, 0, 0)
    },

    aura(feet: Vector3, radius: number, strength: number): void {
      if (
        disposed
        || auraCount >= MAX_AURAS
        || !(radius > 0)
        || !Number.isFinite(radius)
        || !(strength > 0)
      ) return

      const index = auraCount++
      auraHead.setXYZW(index, feet.x, feet.y, feet.z, radius)
      auraLook.setXYZW(index, clamp01(strength), 0, 0, 0)
    },

    boom(pos: Vector3, radius: number, age: number, seed: number): void {
      if (
        disposed
        || boomCount >= MAX_BOOMS
        || !(radius > 0)
        || !Number.isFinite(radius)
        || !(age >= 0 && age < 6)
      ) return

      const index = boomCount++
      boomHead.setXYZW(index, pos.x, pos.y, pos.z, radius)
      boomLook.setXYZW(index, age, seed, 0, 0)

      if (age < 3.5) {
        const domeIndex = domeCount++
        domeHead.setXYZW(domeIndex, pos.x, pos.y, pos.z, radius)
        domeLook.setXYZW(domeIndex, age, seed, 0, 0)
        domeExtra.setXY(domeIndex, seed, pos.y)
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
