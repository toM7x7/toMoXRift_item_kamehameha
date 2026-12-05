import {
  AdditiveBlending,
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

export interface PushVfx {
  root: Group
  begin(time: number, camera: Camera): void
  /** 気の波。移動0.14秒、到着後0.12秒。同時に最大12個 */
  wave(
    from: Vector3,
    to: Vector3,
    width: number,
    age: number,
    power: number,
  ): void
  /** 手元の閃光。sizeは半径。寿命0.2秒。同時に最大8個 */
  palm(pos: Vector3, size: number, age: number, power: number): void
  /** 球面の波紋。ageは到着からの秒。寿命0.45秒。同時に最大8個 */
  dent(
    center: Vector3,
    radius: number,
    hit: Vector3,
    age: number,
    power: number,
  ): void
  end(): void
  dispose(): void
  warmables: Object3D[]
}

const MAX_WAVES = 12
const MAX_PALMS = 8
const MAX_DENTS = 8
const WAVE_TRAVEL = .14
const WAVE_RELEASE = .12
const PALM_LIFE = .2
const DENT_LIFE = .45

const noRaycast = (): void => {}

function clamp01(value: number): number {
  return Number.isFinite(value)
    ? Math.max(0, Math.min(1, value))
    : 0
}

function finiteVector(value: Vector3): boolean {
  return Number.isFinite(value.x)
    && Number.isFinite(value.y)
    && Number.isFinite(value.z)
}

function attribute(
  geometry: InstancedBufferGeometry,
  name: string,
  size: number,
  count: number,
): InstancedBufferAttribute {
  const result = new InstancedBufferAttribute(
    new Float32Array(size * count),
    size,
  )
  result.setUsage(DynamicDrawUsage)
  geometry.setAttribute(name, result)
  return result
}

function upload(attributes: readonly InstancedBufferAttribute[]): void {
  for (let i = 0; i < attributes.length; i++) {
    attributes[i]!.needsUpdate = true
  }
}

/** 複数の板も一つの描画にまとめる */
function panelsGeometry(count: number): InstancedBufferGeometry {
  const positions: number[] = []
  const uvs: number[] = []
  const parts: number[] = []
  const indices: number[] = []

  for (let part = 0; part < count; part++) {
    const base = positions.length / 3
    positions.push(-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0)
    uvs.push(-1, -1, 1, -1, 1, 1, -1, 1)
    parts.push(part, part, part, part)
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }

  const geometry = new InstancedBufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2))
  geometry.setAttribute('aPart', new Float32BufferAttribute(parts, 1))
  geometry.setIndex(new Uint16BufferAttribute(indices, 1))
  geometry.instanceCount = 0
  return geometry
}

function sphereGeometry(): InstancedBufferGeometry {
  const source = new SphereGeometry(1, 32, 24)
  const geometry = new InstancedBufferGeometry()
  geometry.setIndex(source.getIndex())
  geometry.setAttribute('position', source.getAttribute('position'))
  geometry.instanceCount = 0

  // 頂点バッファを引き継ぎ、元の球は描画しない。
  source.dispose()
  return geometry
}

// 既存モジュールと同じRGB値を直接出す。
const PALETTE = /* glsl */ `
const vec3 CORE = vec3(255., 243., 192.) / 255.;
const vec3 SURFACE = vec3(255., 122., 26.) / 255.;
const vec3 RIM = vec3(255., 45., 16.) / 255.;
const vec3 GLOW = vec3(255., 74., 18.) / 255.;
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
float flame(vec3 p) {
  return noise3(p) * .6666667
    + noise3(p * 2.03 + vec3(7.1, 3.7, 5.9)) * .3333333;
}
`

const SCALE = /* glsl */ `
float modelScale() {
  return max(length(modelMatrix[0].xyz), .0001);
}
`

const WAVE_TIME = /* glsl */ `
const float TRAVEL = ${WAVE_TRAVEL};
const float RELEASE = ${WAVE_RELEASE};
`

const WAVE_VARYINGS = /* glsl */ `
varying vec2 vUv;
varying vec2 vLook;
varying float vPart, vSeed;
`

// 尾と正面向きの頭をまとめ、進行方向を見込んでも芯を残す。
const waveVert = /* glsl */ `
attribute float aPart;
attribute vec4 aFrom;
attribute vec3 aTo;
attribute vec2 aLook;
${WAVE_VARYINGS}
${SCALE}
${WAVE_TIME}
void main() {
  vec3 start = (viewMatrix * modelMatrix * vec4(aFrom.xyz, 1.)).xyz;
  vec3 target = (viewMatrix * modelMatrix * vec4(aTo, 1.)).xyz;
  vec3 delta = target - start;
  float pathLength = length(delta);
  vec3 axis = pathLength > .00001
    ? delta / pathLength
    : vec3(0., 0., -1.);

  float t = clamp(aLook.x / TRAVEL, 0., 1.);
  float travel = 1. - pow(1. - t, 3.);
  float arrival = clamp((aLook.x - TRAVEL) / RELEASE, 0., 1.);
  float halfWidth = aFrom.w * .5 * modelScale()
    * mix(1., 1.55, aLook.y);
  vec3 head = mix(start, target, travel);

  vUv = uv;
  vLook = aLook;
  vPart = aPart;
  vSeed = fract(sin(dot(aFrom.xyz + aTo,
    vec3(17.17, 31.73, 11.91))) * 43758.5453);

  vec3 p;
  if (aPart < .5) {
    vec3 eye = -head;
    vec3 side = cross(axis, eye);
    float sideSquared = dot(side, side);

    // 視線と平行でも不定値にしない。
    if (sideSquared < .00000001 * max(dot(eye, eye), 1.)) {
      side = vec3(1., 0., 0.) - axis * axis.x;
      if (dot(side, side) < .00001) {
        side = vec3(0., 1., 0.) - axis * axis.y;
      }
    }
    side = normalize(side);

    float tailLength = min(
      pathLength * travel,
      max(halfWidth * 5.2, pathLength * .18)
    );
    tailLength *= 1. - .75 * arrival;
    float along = position.x * .5 + .5;
    p = head - axis * tailLength * (1. - along)
      + side * position.y * halfWidth;
  } else {
    float size = halfWidth * (1.35 + 2. * sqrt(arrival));
    p = head + vec3(position.xy * size, 0.);
  }

  // 各目のviewMatrixで板の向きを決める。
  gl_Position = projectionMatrix * vec4(p, 1.);
}
`

const waveFrag = /* glsl */ `
uniform float uTime;
${WAVE_VARYINGS}
${PALETTE}
${NOISE}
${WAVE_TIME}
void main() {
  float age = vLook.x;
  float power = vLook.y;
  float arrival = clamp((age - TRAVEL) / RELEASE, 0., 1.);
  float impact = step(TRAVEL, age);
  float fade = pow(1. - arrival, 1.4);
  float brightness = mix(1.15, 2.3, power);
  vec3 light;

  if (vPart < .5) {
    float along = vUv.x * .5 + .5;
    float field = flame(vec3(
      along * 6. - age * 25.,
      vUv.y * 3.,
      vSeed * 23. + uTime * 2.
    ));
    float bend = (field - .5) * .22 * (1. - along);
    float taper = mix(.24, .95, sqrt(along));
    float across = abs(vUv.y + bend) / taper;
    float edge = 1. - smoothstep(.65, 1., across);
    float body = exp(-across * across * 3.2)
      * pow(along, 1.25) * edge;
    float core = exp(-across * across * 19.) * pow(along, 4.);

    vec3 c = mix(GLOW, SURFACE, along * .75);
    c = mix(c, CORE, clamp(core * .8 + power * .28, 0., 1.));
    light = c * body * (.65 + .35 * field);
    light *= brightness * fade * (1. - .45 * arrival);
  } else {
    vec2 q = vUv;
    float r = length(q);
    float field = flame(vec3(
      q * 4.5 + vec2(age * 5., -age * 23.),
      vSeed * 29. + uTime * 2.
    ));
    float edge = 1. - smoothstep(
      .58, .98, r + (field - .5) * .18
    );
    float body = exp(-r * r * 5.) * edge * (.72 + .28 * field);
    float core = exp(-r * r * 24.);
    float ringRadius = mix(.18, .72, sqrt(arrival));
    float ringDistance = (r - ringRadius) / .085;
    float ring = exp(-ringDistance * ringDistance) * impact;

    vec3 c = mix(RIM, SURFACE, .55 + .45 * field);
    c = mix(c, CORE, clamp(core * .85 + power * .32, 0., 1.));
    light = c * body + CORE * core * .72;
    light += mix(SURFACE, CORE, .35 + power * .55) * ring * .6;
    light *= edge * brightness * fade;
    light *= 1. + .55 * impact * (1. - arrival);
  }

  if (max(light.r, max(light.g, light.b)) < .002) discard;
  gl_FragColor = vec4(light, 1.);
}
`

const PALM_VARYINGS = /* glsl */ `
varying vec2 vUv;
varying vec2 vLook;
varying float vSeed;
`

const palmVert = /* glsl */ `
attribute vec4 aHead;
attribute vec2 aLook;
${PALM_VARYINGS}
${SCALE}
void main() {
  float t = clamp(aLook.x / ${PALM_LIFE}, 0., 1.);
  float spread = 1. - pow(1. - t, 3.);
  float size = aHead.w * modelScale()
    * mix(1., 1.5, aLook.y) * mix(.85, 1.3, spread);

  vec3 center = (viewMatrix * modelMatrix * vec4(aHead.xyz, 1.)).xyz;
  vec3 p = center + vec3(position.xy * size, 0.);

  vUv = uv;
  vLook = aLook;
  vSeed = fract(sin(dot(aHead.xyz,
    vec3(13.13, 37.71, 19.19))) * 43758.5453);

  gl_Position = projectionMatrix * vec4(p, 1.);
}
`

const palmFrag = /* glsl */ `
${PALM_VARYINGS}
${PALETTE}
void main() {
  float t = clamp(vLook.x / ${PALM_LIFE}, 0., 1.);
  float power = vLook.y;
  float fade = pow(1. - t, 2.);
  float r = length(vUv);
  float angle = atan(vUv.y, vUv.x + .000001)
    + vSeed * 1.0471975512;

  // 三本の軸で六方向の光条を作る。
  float rays = pow(abs(cos(angle * 3.)), 26.);
  rays *= exp(-r * 2.7) * smoothstep(.02, .1, r);
  float core = exp(-r * r * 65.);
  float glow = exp(-r * r * 9.);
  float edge = 1. - smoothstep(.82, 1., r);

  vec3 light = CORE * core * 1.65;
  light += mix(SURFACE, CORE, .55 + power * .4) * rays * 1.25;
  light += GLOW * glow * .24;
  light *= edge * fade * mix(1.1, 2., power);

  if (max(light.r, max(light.g, light.b)) < .002) discard;
  gl_FragColor = vec4(light, 1.);
}
`

const DENT_VARYINGS = /* glsl */ `
varying vec3 vLocal, vHit;
varying vec2 vLook;
`

const dentVert = /* glsl */ `
attribute vec4 aHead;
attribute vec3 aHit;
attribute vec2 aLook;
${DENT_VARYINGS}
void main() {
  vLocal = position;
  vHit = aHit;
  vLook = aLook;

  vec3 p = aHead.xyz + position * aHead.w * 1.01;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(p, 1.);
}
`

const dentFrag = /* glsl */ `
uniform float uTime;
${DENT_VARYINGS}
${PALETTE}
${NOISE}
void main() {
  float t = clamp(vLook.x / ${DENT_LIFE}, 0., 1.);
  float power = vLook.y;
  vec3 direction = normalize(vLocal);
  float angle = acos(clamp(dot(direction, normalize(vHit)), -1., 1.));

  float spread = 1. - pow(1. - t, 2.);
  float front = spread * 1.0471975512;
  float band = mix(.052, .028, t) * mix(1., 1.3, power);
  float distanceToRing = abs(angle - front);

  // 球面上の角度だけで輪を切り出す。
  if (angle > front + band * 3.5) discard;

  float core = 1. - smoothstep(band * .28, band, distanceToRing);
  float haloDistance = distanceToRing / (band * 1.7);
  float halo = exp(-haloDistance * haloDistance);

  float inner = 1. - smoothstep(
    max(0., front * .55), front + band, angle
  );
  float hotRadius = max(.055, front * .48);
  float hotDistance = angle / hotRadius;
  float hot = exp(-hotDistance * hotDistance);
  float heatFade = pow(1. - t, 2.2);

  float field = noise3(
    direction * 27. + vec3(uTime * .7, -vLook.x * 9., 4.)
  );
  float flicker = .82 + .18 * field;
  float fade = 1. - smoothstep(.12, 1., t);

  vec3 ringColor = mix(GLOW, CORE, core * (.8 + power * .2));
  vec3 light = ringColor * (core * 1.15 + halo * .28) * flicker;
  light += mix(SURFACE, CORE, .75 + power * .25)
    * (inner * .12 + hot * .36) * heatFade;
  light *= fade * mix(1.15, 2.1, power);

  if (max(light.r, max(light.g, light.b)) < .002) discard;
  gl_FragColor = vec4(light, 1.);
}
`

export function createPushVfx(): PushVfx {
  const root = new Group()
  root.name = 'ki-giant-orb-push-vfx'

  const warmables: Object3D[] = []
  const materials: ShaderMaterial[] = []
  const time = { value: 0 }

  function material(
    vertexShader: string,
    fragmentShader: string,
    side: Side,
  ): ShaderMaterial {
    const result = new ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: {
        uTime: time,
      },
      side,
      lights: false,
      transparent: true,
      blending: AdditiveBlending,
      depthTest: true,
      depthWrite: false,
      toneMapped: false,
    })
    result.forceSinglePass = true
    materials.push(result)
    return result
  }

  function mesh(
    geometry: InstancedBufferGeometry,
    shader: ShaderMaterial,
    name: string,
  ): Mesh<InstancedBufferGeometry, ShaderMaterial> {
    const result = new Mesh(geometry, shader)
    result.name = name
    result.visible = false
    result.frustumCulled = false
    result.raycast = noRaycast
    result.renderOrder = 5
    root.add(result)
    warmables.push(result)
    return result
  }

  const waveGeometry = panelsGeometry(2)
  const palmGeometry = panelsGeometry(1)
  const dentGeometry = sphereGeometry()
  const geometries = [waveGeometry, palmGeometry, dentGeometry]

  const waveFrom = attribute(waveGeometry, 'aFrom', 4, MAX_WAVES)
  const waveTo = attribute(waveGeometry, 'aTo', 3, MAX_WAVES)
  const waveLook = attribute(waveGeometry, 'aLook', 2, MAX_WAVES)
  const waveAttributes = [waveFrom, waveTo, waveLook]

  const palmHead = attribute(palmGeometry, 'aHead', 4, MAX_PALMS)
  const palmLook = attribute(palmGeometry, 'aLook', 2, MAX_PALMS)
  const palmAttributes = [palmHead, palmLook]

  const dentHead = attribute(dentGeometry, 'aHead', 4, MAX_DENTS)
  const dentHit = attribute(dentGeometry, 'aHit', 3, MAX_DENTS)
  const dentLook = attribute(dentGeometry, 'aLook', 2, MAX_DENTS)
  const dentAttributes = [dentHead, dentHit, dentLook]

  const waves = mesh(
    waveGeometry,
    material(waveVert, waveFrag, DoubleSide),
    'giant-push-waves',
  )
  const palms = mesh(
    palmGeometry,
    material(palmVert, palmFrag, DoubleSide),
    'giant-push-palms',
  )
  const dents = mesh(
    dentGeometry,
    material(dentVert, dentFrag, FrontSide),
    'giant-push-dents',
  )

  let waveCount = 0
  let palmCount = 0
  let dentCount = 0
  let disposed = false

  return {
    root,
    warmables,

    begin(t: number, _camera: Camera): void {
      if (disposed) return
      time.value = Number.isFinite(t) ? t : 0
      waveCount = 0
      palmCount = 0
      dentCount = 0
    },

    wave(
      from: Vector3,
      to: Vector3,
      width: number,
      age: number,
      power: number,
    ): void {
      if (
        disposed
        || waveCount >= MAX_WAVES
        || !(age >= 0 && age < WAVE_TRAVEL + WAVE_RELEASE)
        || !Number.isFinite(width)
        || !(width > 0)
        || !finiteVector(from)
        || !finiteVector(to)
      ) return

      const index = waveCount++
      waveFrom.setXYZW(
        index,
        from.x,
        from.y,
        from.z,
        Math.max(.25, Math.min(1.2, width)),
      )
      waveTo.setXYZ(index, to.x, to.y, to.z)
      waveLook.setXY(index, age, clamp01(power))
    },

    palm(
      pos: Vector3,
      size: number,
      age: number,
      power: number,
    ): void {
      if (
        disposed
        || palmCount >= MAX_PALMS
        || !(age >= 0 && age < PALM_LIFE)
        || !Number.isFinite(size)
        || !(size > 0)
        || !finiteVector(pos)
      ) return

      const index = palmCount++
      palmHead.setXYZW(index, pos.x, pos.y, pos.z, size)
      palmLook.setXY(index, age, clamp01(power))
    },

    dent(
      center: Vector3,
      radius: number,
      hit: Vector3,
      age: number,
      power: number,
    ): void {
      if (
        disposed
        || dentCount >= MAX_DENTS
        || !(age >= 0 && age < DENT_LIFE)
        || !Number.isFinite(radius)
        || !(radius > 0)
        || !finiteVector(center)
        || !finiteVector(hit)
      ) return

      const dx = hit.x - center.x
      const dy = hit.y - center.y
      const dz = hit.z - center.z
      const length = Math.hypot(dx, dy, dz)
      if (!(length > .000001) || !Number.isFinite(length)) return

      const index = dentCount++
      dentHead.setXYZW(index, center.x, center.y, center.z, radius)
      dentHit.setXYZ(index, dx / length, dy / length, dz / length)
      dentLook.setXY(index, age, clamp01(power))
    },

    end(): void {
      if (disposed) return

      waveGeometry.instanceCount = waveCount
      palmGeometry.instanceCount = palmCount
      dentGeometry.instanceCount = dentCount

      waves.visible = waveCount > 0
      palms.visible = palmCount > 0
      dents.visible = dentCount > 0

      if (waveCount > 0) upload(waveAttributes)
      if (palmCount > 0) upload(palmAttributes)
      if (dentCount > 0) upload(dentAttributes)
    },

    dispose(): void {
      if (disposed) return
      disposed = true

      for (let i = 0; i < warmables.length; i++) {
        warmables[i]!.visible = false
      }
      root.clear()

      for (let i = 0; i < geometries.length; i++) {
        geometries[i]!.dispose()
      }
      for (let i = 0; i < materials.length; i++) {
        materials[i]!.dispose()
      }
    },
  }
}
