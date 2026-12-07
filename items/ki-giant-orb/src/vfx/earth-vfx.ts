import {
  BufferAttribute,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  NormalBlending,
  ShaderMaterial,
  type Camera,
  type Object3D,
  type Vector3,
} from 'three'

export interface EarthVfx {
  root: Group
  warmables: Object3D[]
  begin(time: number, camera: Camera): void
  /** 爆発の煙と破片。age は 0〜8 秒。同時 4。 */
  blast(pos: Vector3, radius: number, groundY: number, age: number, seed: number): void
  /** 足元から浮く小石。strength は 0〜1。同時 4。 */
  pebbles(feet: Vector3, radius: number, strength: number, seed: number): void
  /** 地面の焦げ跡。age は 0〜30 秒。同時 6。 */
  scorch(pos: Vector3, radius: number, age: number, seed: number): void
  /** 2 は PC 高、1 は PC 標準、0 は VR・スマホ。 */
  setQuality(level: 0 | 1 | 2): void
  end(): void
  dispose(): void
}

const MAX_BLASTS = 4
const MAX_PEBBLE_SETS = 4
const MAX_SCORCHES = 6

const BLAST_PARTS = 14 + 18 + 20 + 24
const PEBBLE_PARTS = 12

interface PartBatch {
  geometry: InstancedBufferGeometry
  head: InstancedBufferAttribute
  look: InstancedBufferAttribute
}

/** 板は固定配置し、技ごとの属性だけをインスタンス化する。 */
function createPartBatch(capacity: number, parts: number): PartBatch {
  const vertexCount = parts * 4
  const positions = new Float32Array(vertexCount * 3)
  const uvs = new Float32Array(vertexCount * 2)
  const partIds = new Float32Array(vertexCount)
  const indices = new Uint16Array(parts * 6)

  for (let part = 0; part < parts; part++) {
    const vertexBase = part * 4

    for (let corner = 0; corner < 4; corner++) {
      const vertex = vertexBase + corner
      const x = corner === 0 || corner === 3 ? -1 : 1
      const y = corner < 2 ? -1 : 1

      positions[vertex * 3] = x
      positions[vertex * 3 + 1] = y
      positions[vertex * 3 + 2] = 0
      uvs[vertex * 2] = x * 0.5 + 0.5
      uvs[vertex * 2 + 1] = y * 0.5 + 0.5
      partIds[vertex] = part
    }

    const offset = part * 6
    indices[offset] = vertexBase
    indices[offset + 1] = vertexBase + 1
    indices[offset + 2] = vertexBase + 2
    indices[offset + 3] = vertexBase
    indices[offset + 4] = vertexBase + 2
    indices[offset + 5] = vertexBase + 3
  }

  const geometry = new InstancedBufferGeometry()
  geometry.setIndex(new BufferAttribute(indices, 1))
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new BufferAttribute(uvs, 2))
  geometry.setAttribute('part', new BufferAttribute(partIds, 1))

  const head = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4)
  const look = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4)
  head.setUsage(DynamicDrawUsage)
  look.setUsage(DynamicDrawUsage)
  geometry.setAttribute('aHead', head)
  geometry.setAttribute('aLook', look)
  geometry.instanceCount = 0

  return { geometry, head, look }
}

const shaderMath = /* glsl */ `
const float PI = 3.141592653589793;
const float TAU = 6.283185307179586;

float hash1(float p) {
  return fract(sin(p * 127.1 + 311.7) * 43758.5453);
}

float hash3(vec3 p) {
  return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453);
}

float ease01(float p) {
  p = clamp(p, 0., 1.);
  return p * p * (3. - 2. * p);
}

float noise1(float p) {
  float cell = floor(p);
  float blend = ease01(fract(p));
  return mix(hash1(cell), hash1(cell + 1.), blend);
}

float valueNoise3(vec3 p) {
  vec3 cell = floor(p);
  vec3 blend = fract(p);
  blend = blend * blend * (3. - 2. * blend);

  float low = mix(
    mix(hash3(cell), hash3(cell + vec3(1., 0., 0.)), blend.x),
    mix(hash3(cell + vec3(0., 1., 0.)),
        hash3(cell + vec3(1., 1., 0.)), blend.x),
    blend.y
  );

  float high = mix(
    mix(hash3(cell + vec3(0., 0., 1.)),
        hash3(cell + vec3(1., 0., 1.)), blend.x),
    mix(hash3(cell + vec3(0., 1., 1.)),
        hash3(cell + vec3(1., 1., 1.)), blend.x),
    blend.y
  );

  return mix(low, high, blend.z);
}

vec2 rotate2(vec2 p, float angle) {
  float cosine = cos(angle);
  float sine = sin(angle);
  return vec2(cosine * p.x - sine * p.y,
              sine * p.x + cosine * p.y);
}
`

const rockShading = /* glsl */ `
vec4 shadeRock(
  vec2 p,
  float shadeY,
  float seed,
  float opacity,
  float heat,
  float lowerLight
) {
  float sides = 5. + floor(hash1(seed + 3.1) * 3.);
  float wedge = TAU / sides;
  float angle = atan(p.y, p.x) + PI;
  float sector = floor(angle / wedge);
  float within = fract(angle / wedge);

  // 隣り合う頂点を直線で結び、角ばった輪郭にする。
  float vertexA = .72 + .25 * hash1(seed + mod(sector, sides) * 9.7);
  float vertexB = .72 + .25 * hash1(seed + mod(sector + 1., sides) * 9.7);
  float boundary = vertexA * vertexB * sin(wedge) / max(
    vertexB * sin((1. - within) * wedge)
      + vertexA * sin(within * wedge),
    .0001
  );

  float signedEdge = length(p) - boundary;
  float feather = max(fwidth(signedEdge), .006);
  float coverage = 1. - smoothstep(-feather, feather, signedEdge);
  float edgeGlow = 1. - smoothstep(.015, .14, abs(signedEdge));

  float top = smoothstep(-.8, .85, shadeY);
  float grey = hash1(seed + 17.);
  vec3 lowColor = mix(vec3(.15, .105, .085), vec3(.19, .20, .22), grey);
  vec3 highColor = mix(vec3(.36, .29, .23), vec3(.43, .45, .49), grey);
  vec3 color = mix(lowColor, highColor, top);

  float facet = .86 + .14 * hash1(seed + sector * 13.7);
  float grain = hash3(vec3(floor(p * 15.), seed));
  color *= facet * (.93 + .07 * grain);

  float bottom = 1. - smoothstep(-.8, .25, shadeY);
  float glowWeight = mix(1., .15 + .85 * bottom, lowerLight);
  float glow = heat * edgeGlow * glowWeight;
  color = mix(color, vec3(.68, .30, 1.), clamp(glow * .9, 0., .9));
  // 上の玉に照らされる面：上側ほど紫に明るい（小石は玉の下、破片は爆発の光の中）
  float litTop = heat * smoothstep(-.3, .9, shadeY) * (1. - lowerLight * .35);
  color = mix(color, vec3(.66, .5, .92), clamp(litTop * .55, 0., .6));

  return vec4(color, coverage * opacity);
}
`

const blastVert = /* glsl */ `
uniform float uQuality;
attribute float part;
attribute vec4 aHead;
attribute vec4 aLook;

varying vec2 vUv;
varying float vAge;
varying float vSeed;
varying float vOpacity;
varying float vHeat;
varying float vKind;
varying float vShadeY;

${shaderMath}

float qualityCount(float lowCount, float middleCount, float highCount) {
  return uQuality < .5 ? lowCount
    : (uQuality < 1.5 ? middleCount : highCount);
}

void main() {
  vUv = uv * 2. - 1.;
  vAge = aLook.x;
  vSeed = 0.;
  vOpacity = 0.;
  vHeat = 0.;
  vKind = 0.;
  vShadeY = position.y;

  float age = max(aLook.x, 0.);
  float radius = aHead.w;
  float groundY = aLook.y;
  float seed = aLook.z * 1.731;
  float localId = part;
  float kind = 0.;
  float countLimit = qualityCount(7., 10., 14.);

  if (part >= 52.) {
    kind = 3.;
    localId = part - 52.;
    countLimit = qualityCount(10., 16., 24.);
  } else if (part >= 32.) {
    kind = 2.;
    localId = part - 32.;
    countLimit = qualityCount(10., 14., 20.);
  } else if (part >= 14.) {
    kind = 1.;
    localId = part - 14.;
    countLimit = qualityCount(9., 13., 18.);
  }

  // きのこ雲（柱とかさ）は大きな爆発だけ。小さな気弾は土煙と破片だけにする
  float mushroom = smoothstep(4., 9., radius);

  // 不要な板は全頂点を同じ点へつぶす。
  if (localId >= countLimit || age >= 8. || (kind < 1.5 && mushroom < .01)) {
    gl_Position = vec4(2., 2., 2., 1.);
    return;
  }

  float key = seed + part * 19.19;
  float randomA = hash1(key + 1.);
  float randomB = hash1(key + 2.);
  float randomC = hash1(key + 3.);
  float fade = 1. - smoothstep(3.5, 8., age);
  float entry = smoothstep(0., .16, age);
  float rise = ease01(age / 4.);
  float angle = TAU * (localId / countLimit + .09 * (randomA - .5));
  vec2 direction = vec2(cos(angle), sin(angle));
  vec3 center = aHead.xyz;
  vec2 extent = vec2(1.);
  vec2 board = position.xy;

  vSeed = hash1(key + 11.) * 97.;
  vHeat = 1. - smoothstep(.3, 4.5, age);

  if (kind < .5) {
    // 柱は高さ方向にも均等に間引く。
    float columnFraction = (localId + .5) / countLimit;
    float sway = age * (.35 + .25 * randomB) + randomC * TAU;
    float drift = radius * (.04 + .16 * columnFraction) * rise;

    center.x += cos(sway) * drift;
    center.z += sin(sway) * drift;
    center.y += radius * 2.5 * rise * columnFraction;

    float size = radius * (
      (.19 + .15 * columnFraction) * (.32 + .68 * sqrt(rise))
      + .045 * age
    );
    extent = vec2(size * (1. + .14 * randomB), size);
    vOpacity = .58 * entry * fade * (.85 + .15 * randomC);
    vOpacity *= mushroom;
    vHeat *= 1. - .55 * columnFraction;
  } else if (kind < 1.5) {
    // かさはドーナツの断面に沿って外へ巻く。
    float curl = randomB * TAU - age * (1.05 + .35 * randomC);
    float majorRadius = radius * (.08 + .91 * rise + .065 * age);
    float minorRadius = radius * (.08 + .23 * rise);
    float outward = majorRadius + minorRadius * cos(curl);

    center.xz += direction * outward;
    center.y += radius * 2.5 * rise + minorRadius * sin(curl);

    float size = radius * (.18 + .27 * rise + .035 * age);
    extent = vec2(size * (1.05 + .15 * randomA), size);
    vOpacity = .55 * entry * fade * mushroom;
    vHeat *= .38;
  } else if (kind < 2.5) {
    // 土の輪は地面へ置き、横に長く広げる。
    float spread = 1. - exp(-age * 1.05);
    float outward = radius * 2.4 * spread;
    center.xz += direction * outward;
    center.y = groundY + radius * (.035 + .065 * spread)
      + radius * .025 * sin(age * 1.8 + randomB * TAU);

    extent = radius * vec2(
      .12 + .35 * spread + .02 * age,
      .035 + .075 * spread + .008 * age
    );
    vKind = 1.;
    vOpacity = .65 * entry * fade;
    vHeat *= .8;
  } else {
    // 着地時刻を解き、それ以降は位置と回転を固定する。
    float launchDelay = randomA * .1;
    float flightAge = max(0., age - launchDelay);
    float radiusRoot = sqrt(radius);
    float gravity = 12. * radiusRoot;
    float upwardSpeed = radiusRoot * (6.5 + 6. * randomB);
    float outwardSpeed = radiusRoot * (4.5 + 7.5 * randomC);
    float size = (.045 + radius * .016) * (.65 + .7 * randomA);
    float landingY = groundY + size * .35;
    float launchY = max(aHead.y, landingY);
    float drop = launchY - landingY;
    float landingTime = (
      upwardSpeed + sqrt(upwardSpeed * upwardSpeed + 2. * gravity * drop)
    ) / gravity;
    float travelTime = min(flightAge, landingTime);

    center.xz += direction * outwardSpeed * travelTime;
    center.y = max(
      landingY,
      launchY + upwardSpeed * travelTime
        - .5 * gravity * travelTime * travelTime
    );

    float spin = randomC * TAU
      + travelTime * (2.5 + 5. * randomA)
      * (randomB < .5 ? -1. : 1.);
    board = rotate2(board, spin);
    vShadeY = board.y;

    float tumble = .28 + .72 * abs(cos(randomB * TAU + travelTime * 4.));
    extent = vec2(size * tumble, size);
    vKind = 2.;
    vOpacity = .98 * step(launchDelay, age)
      * (1. - smoothstep(4., 8., age));
    vHeat = 1. - smoothstep(0., 1., flightAge);
  }

  // viewMatrix から取り、左右の目で正しい向きにする。
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 world = (modelMatrix * vec4(center, 1.)).xyz;
  world += right * board.x * extent.x + up * board.y * extent.y;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
}
`

const blastFrag = /* glsl */ `
varying vec2 vUv;
varying float vAge;
varying float vSeed;
varying float vOpacity;
varying float vHeat;
varying float vKind;
varying float vShadeY;

${shaderMath}
${rockShading}

void main() {
  if (vKind > 1.5) {
    vec4 rock = shadeRock(vUv, vShadeY, vSeed, vOpacity, vHeat, 0.);
    if (rock.a < .004) discard;
    gl_FragColor = rock;
    return;
  }

  // 3 次元ノイズは煙の画素あたり 2 回まで。
  float broadNoise = valueNoise3(vec3(
    vUv * 2.8 + vec2(vSeed, vSeed * .37),
    vAge * .22 + vSeed
  ));
  float fineNoise = valueNoise3(vec3(
    vUv * 6.3 + vec2(vSeed * .61, -vSeed),
    vAge * .32 + vSeed * .23
  ));

  float radial = length(vUv);
  float tornRadius = radial
    + (broadNoise - .5) * .30
    + (fineNoise - .5) * .13;
  float density = 1. - smoothstep(.35, 1., tornRadius);
  float opacity = density * vOpacity * (.76 + .24 * broadNoise);
  if (opacity < .004) discard;

  float top = smoothstep(-.85, .85, vUv.y + .12 * (broadNoise - .5));
  vec3 lowColor = vec3(.165, .141, .188);
  vec3 highColor = vec3(.541, .565, .659);
  vec3 color = mix(lowColor, highColor, top);

  if (vKind > .5) {
    color = mix(color, mix(
      vec3(.17, .135, .15),
      vec3(.47, .43, .43),
      top
    ), .52);
  }

  float bottom = 1. - smoothstep(-.8, .4, vUv.y);
  float core = 1. - smoothstep(.05, .95, radial);
  // 下からの紫の照り返し：下側ほど強く、中心は内から光る（爆発の火の玉がまだ中にある間）
  float reflected = vHeat * (.25 + .75 * bottom) * (.35 + .65 * core);
  color = mix(color, vec3(.612, .275, 1.), clamp(reflected * .85, 0., .85));
  color += vec3(.32, .1, .55) * vHeat * core * bottom * .45;
  color *= .91 + .09 * fineNoise;

  gl_FragColor = vec4(color, opacity);
}
`

const pebbleVert = /* glsl */ `
uniform float uTime;
uniform float uQuality;
attribute float part;
attribute vec4 aHead;
attribute vec4 aLook;

varying vec2 vUv;
varying float vSeed;
varying float vOpacity;
varying float vHeat;
varying float vShadeY;

${shaderMath}

void main() {
  vUv = uv * 2. - 1.;
  vSeed = 0.;
  vOpacity = 0.;
  vHeat = 0.;
  vShadeY = position.y;

  float countLimit = uQuality < .5 ? 6. : (uQuality < 1.5 ? 9. : 12.);
  if (part >= countLimit || aLook.x <= 0.) {
    gl_Position = vec4(2., 2., 2., 1.);
    return;
  }

  float strength = clamp(aLook.x, 0., 1.);
  float key = aLook.y * 1.731 + part * 23.17;
  float randomA = hash1(key + 1.);
  float randomB = hash1(key + 2.);
  float randomC = hash1(key + 3.);
  float phase = randomB * TAU;
  float angle = TAU * (part / countLimit + .07 * (randomA - .5))
    + uTime * (.07 + .05 * randomC);
  float distanceFromFeet = aHead.w * (.4 + .6 * randomC);

  // 半径 4〜14 cm（ときどき大きな岩 25 cm）、浮く高さは最大 1.8 m。遠くからでも浮いていると読める大きさ
  float size = (.04 + .1 * randomA) * (randomC > .82 ? 1.8 : 1.);
  float lift = 1.8 * strength * (
    .18 + .78 * randomB
    + .04 * sin(uTime * (.9 + .35 * randomC) + phase)
  );

  vec3 center = aHead.xyz + vec3(
    cos(angle) * distanceFromFeet,
    size * .45 + lift,
    sin(angle) * distanceFromFeet
  );

  float spin = phase + uTime * (.18 + .28 * randomA);
  vec2 board = rotate2(position.xy, spin);
  vShadeY = board.y;
  vSeed = hash1(key + 11.) * 97.;
  vOpacity = .98;
  vHeat = strength * (.78 + .22 * sin(uTime * .8 + phase));

  float tumble = .45 + .55 * abs(cos(uTime * .45 + phase));
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 world = (modelMatrix * vec4(center, 1.)).xyz;
  world += right * board.x * size * tumble + up * board.y * size;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
}
`

const pebbleFrag = /* glsl */ `
varying vec2 vUv;
varying float vSeed;
varying float vOpacity;
varying float vHeat;
varying float vShadeY;

${shaderMath}
${rockShading}

void main() {
  vec4 rock = shadeRock(vUv, vShadeY, vSeed, vOpacity, vHeat, 1.);
  if (rock.a < .004) discard;
  gl_FragColor = rock;
}
`

const scorchVert = /* glsl */ `
attribute float part;
attribute vec4 aHead;
attribute vec4 aLook;

varying vec2 vUv;
varying float vAge;
varying float vSeed;

${shaderMath}

void main() {
  vUv = uv * 2. - 1.;
  vAge = aLook.x;
  vSeed = aLook.y;

  float angle = hash1(vSeed + 7.) * TAU;
  vec2 groundOffset = rotate2(position.xy, angle) * aHead.w * 1.1;
  vec3 center = aHead.xyz + vec3(0., .02, 0.);
  vec3 local = center + vec3(groundOffset.x, 0., groundOffset.y);
  vec3 world = (modelMatrix * vec4(local, 1.)).xyz;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
}
`

const scorchFrag = /* glsl */ `
varying vec2 vUv;
varying float vAge;
varying float vSeed;

${shaderMath}

void main() {
  float radius = length(vUv);
  if (radius > 1.) discard;

  float seed = vSeed * 1.731;
  float broadNoise = valueNoise3(vec3(vUv * 4.1, seed));
  float fineNoise = valueNoise3(vec3(vUv * 12.3, seed + 19.));
  float angle = (atan(vUv.y, vUv.x) + PI) / TAU;

  float edgeRadius = .85 + .10 * broadNoise + .045 * fineNoise;
  edgeRadius += .015 * sin(angle * TAU * 19. + seed);
  float normalizedRadius = radius / max(edgeRadius, .01);
  float outerMask = 1. - smoothstep(.80, 1., normalizedRadius);

  // 放射状の煤と、その中を通る細いひび。
  float spokePosition = angle * 23.
    + .6 * noise1(radius * 5. + seed)
    + .18 * sin(radius * 17. + seed);
  float spoke = pow(.5 + .5 * cos(spokePosition * TAU), 5.);
  float centerChar = 1. - smoothstep(.14, .97, normalizedRadius);
  float soot = max(centerChar, spoke * .46 * outerMask);
  float entry = smoothstep(0., .12, vAge);
  float fade = 1. - smoothstep(20., 30., vAge);
  float opacity = .75 * soot * entry * fade;

  float crackPosition = angle * 13.
    + (noise1(radius * 7. + seed + 37.) - .5) * 1.15
    + .12 * sin(radius * 23. + seed);
  float crackDistance = abs(fract(crackPosition) - .5);
  float crackWidth = mix(.035, .012, clamp(radius, 0., 1.));
  float feather = max(fwidth(crackPosition), .003);
  float crack = 1. - smoothstep(
    crackWidth,
    crackWidth + feather,
    crackDistance
  );
  crack *= smoothstep(.035, .14, radius) * outerMask;

  float heat = 1. - smoothstep(0., 4., vAge);
  float hotCrack = crack * heat;
  opacity = max(opacity, hotCrack * .90 * entry * fade);
  if (opacity < .004) discard;

  vec3 charColor = mix(
    vec3(.025, .018, .032),
    vec3(.105, .075, .105),
    clamp(radius * .7 + fineNoise * .2, 0., 1.)
  );
  vec3 color = mix(charColor, vec3(.76, .34, 1.18), hotCrack);
  gl_FragColor = vec4(color, opacity);
}
`

function finitePoint(point: Vector3): boolean {
  return Number.isFinite(point.x)
    && Number.isFinite(point.y)
    && Number.isFinite(point.z)
}

function boundedSeed(seed: number): number {
  return Number.isFinite(seed) ? seed % 4096 : 0
}

function noRaycast(): void {
  // 装飾用なので当たり判定を持たない。
}

function finishBatch(batch: PartBatch, mesh: Mesh, count: number): void {
  batch.geometry.instanceCount = count
  mesh.visible = count > 0
  if (count > 0) {
    batch.head.needsUpdate = true
    batch.look.needsUpdate = true
  }
}

export function createEarthVfx(): EarthVfx {
  const root = new Group()
  root.name = 'giant-earth-vfx'

  const timeUniform = { value: 0 }
  const qualityUniform = { value: 2 }

  const blastBatch = createPartBatch(MAX_BLASTS, BLAST_PARTS)
  const pebbleBatch = createPartBatch(MAX_PEBBLE_SETS, PEBBLE_PARTS)
  const scorchBatch = createPartBatch(MAX_SCORCHES, 1)

  function createMaterial(vertexShader: string, fragmentShader: string): ShaderMaterial {
    return new ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: {
        uTime: timeUniform,
        uQuality: qualityUniform,
      },
      transparent: true,
      depthTest: true,
      depthWrite: false,
      blending: NormalBlending,
      toneMapped: false,
      forceSinglePass: true,
      side: DoubleSide,
    })
  }

  const blastMaterial = createMaterial(blastVert, blastFrag)
  const pebbleMaterial = createMaterial(pebbleVert, pebbleFrag)
  const scorchMaterial = createMaterial(scorchVert, scorchFrag)

  scorchMaterial.polygonOffset = true
  scorchMaterial.polygonOffsetFactor = -2
  scorchMaterial.polygonOffsetUnits = -2

  const blastMesh = new Mesh(blastBatch.geometry, blastMaterial)
  const pebbleMesh = new Mesh(pebbleBatch.geometry, pebbleMaterial)
  const scorchMesh = new Mesh(scorchBatch.geometry, scorchMaterial)

  blastMesh.name = 'giant-earth-blast'
  pebbleMesh.name = 'giant-earth-pebbles'
  scorchMesh.name = 'giant-earth-scorch'

  blastMesh.renderOrder = 6
  pebbleMesh.renderOrder = 3
  scorchMesh.renderOrder = 0

  const warmables: Object3D[] = [blastMesh, pebbleMesh, scorchMesh]
  for (const mesh of [blastMesh, pebbleMesh, scorchMesh]) {
    mesh.visible = false
    mesh.frustumCulled = false
    mesh.raycast = noRaycast
    root.add(mesh)
  }

  let blastCount = 0
  let pebbleCount = 0
  let scorchCount = 0
  let disposed = false

  return {
    root,
    warmables,

    begin(now: number, _camera: Camera): void {
      if (disposed) return
      timeUniform.value = Number.isFinite(now) ? now : 0
      blastCount = 0
      pebbleCount = 0
      scorchCount = 0
    },

    blast(pos, radius, groundY, age, seed): void {
      if (
        disposed
        || blastCount >= MAX_BLASTS
        || !finitePoint(pos)
        || !Number.isFinite(radius)
        || radius <= 0
        || !Number.isFinite(groundY)
        || !Number.isFinite(age)
        || age < 0
        || age >= 8
      ) return

      const index = blastCount++
      const clampedRadius = Math.max(2, Math.min(19, radius))
      blastBatch.head.setXYZW(index, pos.x, pos.y, pos.z, clampedRadius)
      blastBatch.look.setXYZW(index, age, groundY, boundedSeed(seed), 0)
    },

    pebbles(feet, radius, strength, seed): void {
      if (
        disposed
        || pebbleCount >= MAX_PEBBLE_SETS
        || !finitePoint(feet)
        || !Number.isFinite(radius)
        || radius <= 0
        || !Number.isFinite(strength)
        || strength <= 0
      ) return

      const index = pebbleCount++
      const clampedRadius = Math.max(1, Math.min(3, radius))
      pebbleBatch.head.setXYZW(index, feet.x, feet.y, feet.z, clampedRadius)
      pebbleBatch.look.setXYZW(
        index,
        Math.min(1, strength),
        boundedSeed(seed),
        0,
        0,
      )
    },

    scorch(pos, radius, age, seed): void {
      if (
        disposed
        || scorchCount >= MAX_SCORCHES
        || !finitePoint(pos)
        || !Number.isFinite(radius)
        || radius <= 0
        || !Number.isFinite(age)
        || age < 0
        || age >= 30
      ) return

      const index = scorchCount++
      const clampedRadius = Math.max(2, Math.min(19, radius))
      scorchBatch.head.setXYZW(index, pos.x, pos.y, pos.z, clampedRadius)
      scorchBatch.look.setXYZW(index, age, boundedSeed(seed), 0, 0)
    },

    setQuality(level): void {
      if (disposed) return
      qualityUniform.value = level === 0 ? 0 : level === 1 ? 1 : 2
    },

    end(): void {
      if (disposed) return
      finishBatch(blastBatch, blastMesh, blastCount)
      finishBatch(pebbleBatch, pebbleMesh, pebbleCount)
      finishBatch(scorchBatch, scorchMesh, scorchCount)
    },

    dispose(): void {
      if (disposed) return
      disposed = true

      blastMesh.visible = false
      pebbleMesh.visible = false
      scorchMesh.visible = false
      root.removeFromParent()

      blastBatch.geometry.dispose()
      pebbleBatch.geometry.dispose()
      scorchBatch.geometry.dispose()
      blastMaterial.dispose()
      pebbleMaterial.dispose()
      scorchMaterial.dispose()
    },
  }
}
