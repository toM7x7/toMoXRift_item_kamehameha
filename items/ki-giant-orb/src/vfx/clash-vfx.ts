import {
  AdditiveBlending, DoubleSide, DynamicDrawUsage, Group,
  InstancedBufferAttribute, InstancedBufferGeometry, Mesh,
  PlaneGeometry, ShaderMaterial, Vector3,
  type Camera, type Color, type Object3D,
} from 'three'

export interface ClashLook {
  /** 光線が玉に入る点（ワールド座標）。 */
  contact: Vector3
  /** 撃った人から玉への単位ベクトル。 */
  dir: Vector3
  /** 玉の中心と半径（m）。 */
  center: Vector3
  radius: number
  /** 光線の半径（m）。 */
  beamRadius: number
  /** 加算に使う光線と玉の色。 */
  beamColor: Color
  ballColor: Color
  /** 両方の力の合計（2〜12）。 */
  force: number
  /** 正は玉、負は光線が押している（-1〜1）。 */
  adv: number
  /** 止まってからの秒（0〜8）。 */
  since: number
  /** 0〜1の種。 */
  seed: number
}

export type ClashEnd = 'ball' | 'beam' | 'draw'

export interface ClashVfx {
  root: Group
  warmables: Object3D[]
  /** 2はPC高、1はPC標準、0はVR・スマホ。 */
  setQuality(level: 0 | 1 | 2): void
  begin(time: number, camera: Camera): void
  /** 押し合いの最中。同時に最大2か所。 */
  contact(look: ClashLook): void
  /** 決着時のlookを固定して渡す。ageは0〜1.2秒。 */
  breakup(look: ClashLook, kind: ClashEnd, age: number): void
  end(): void
  dispose(): void
}

const TAU = Math.PI * 2
const MAX_LIGHTS = 12
const MAX_RINGS = 16
const MAX_STREAKS = 320
const RING_LIFE = .45
const BREAK_LIFE = 1.2
const SPARK_LIFE = .6

const clamp = (x: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, x))

const mix = (a: number, b: number, p: number): number =>
  a + (b - a) * p

const fract = (x: number): number => x - Math.floor(x)

const hash = (x: number): number =>
  fract(Math.sin(x * 127.1 + 311.7) * 43758.5453)

/** 当たった瞬間の閃光と輪の長さ（s）。 */
const HIT_S = .3

function smooth(lo: number, hi: number, x: number): number {
  const p = clamp((x - lo) / (hi - lo), 0, 1)
  return p * p * (3 - 2 * p)
}

const lightVert = /* glsl */ `
attribute vec4 aHead;
attribute vec3 aDir;
attribute vec3 aBeam;
attribute vec3 aBall;
attribute vec4 aLook;
uniform float uQuality;
varying vec2 vUv;
varying vec2 vAxis;
varying vec3 vBeam;
varying vec3 vBall;
varying vec4 vLook;

void main() {
  vUv = uv * 2. - 1.;
  vBeam = aBeam;
  vBall = aBall;
  vLook = aLook;

  vec2 projected = (viewMatrix * vec4(aDir, 0.)).xy;
  float projectedLength = length(projected);
  vAxis = projectedLength > .0001
    ? projected / projectedLength : vec2(1., 0.);

  // 各眼の距離で芯と決着の閃光を抑える。
  float nearK = 1.;
  if (uQuality < .5 && abs(aLook.x - 1.) > .5) {
    nearK = mix(.3, 1., smoothstep(
      1., 2., distance(cameraPosition, aHead.xyz)
    ));
  }
  vLook.y *= nearK;

  vec3 right = vec3(
    viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]
  );
  vec3 up = vec3(
    viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]
  );
  // 玉の表面の点に置くと半分が玉に隠れるので、カメラのほうへ板の半径ぶん（カメラまでの半分まで）寄せる。
  vec3 toCam = cameraPosition - aHead.xyz;
  float camDist = length(toCam);
  vec3 pulled = aHead.xyz + toCam / max(camDist, .001) * min(aHead.w * nearK * .5, camDist * .5);
  vec3 world = pulled
    + (right * position.x + up * position.y) * aHead.w * nearK;

  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
}
`

const lightFrag = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying vec2 vAxis;
varying vec3 vBeam;
varying vec3 vBall;
varying vec4 vLook;

void main() {
  float r = length(vUv);
  if (r > 1.) discard;

  float edge = 1. - smoothstep(.35, 1., r);
  edge *= edge;
  vec3 c;

  if (vLook.x < .5) {
    // 白は小さな芯に集め、光条には中間色を使う。
    vec3 middle = (vBeam + vBall) * .5;
    float hot = exp(-r * r * 70.);
    float body = exp(-r * r * 10.) * .5;
    float crossX = pow(max(0., 1. - abs(vUv.y) * 17.), 3.)
      * exp(-abs(vUv.x) * 4.);
    float crossY = pow(max(0., 1. - abs(vUv.x) * 17.), 3.)
      * exp(-abs(vUv.y) * 4.);
    float flicker = .8 + .2 * sin(53. * uTime)
      + .12 * sin(31. * uTime + 1.7);
    c = (middle * (body + .65 * (crossX + crossY))
      + vec3(1.) * hot * 1.5) * flicker;
  } else if (vLook.x < 1.5) {
    float wobble = .025 * (
      sin(7. * uTime + vLook.w * 6.2831853)
      + sin(11. * uTime + vLook.w)
    );
    float boundary = -.35 * vLook.z + wobble;
    float q = dot(vUv, vAxis);
    float side = smoothstep(boundary - .045, boundary + .045, q);
    vec3 sideColor = mix(vBeam, vBall, side);
    float bandDistance = (q - boundary) / .019;
    float band = exp(-bandDistance * bandDistance);
    c = sideColor * .5 + vec3(.7) * band;
  } else {
    // 決着の閃光は輪郭を柔らかくする。
    float flash = exp(-r * r * 5.5);
    float hot = exp(-r * r * 80.);
    c = vec3(.48 * flash + .72 * hot);
  }

  float a = edge * vLook.y;
  if (a < .002) discard;
  gl_FragColor = vec4(c, a);
}
`

const ringVert = /* glsl */ `
attribute vec4 aHead;
attribute vec3 aU;
attribute vec3 aV;
attribute vec3 aColor;
attribute vec3 aLook;
varying vec2 vUv;
varying vec3 vColor;
varying vec3 vLook;

void main() {
  // にじみを含む分だけ板を広げる。
  vUv = (uv * 2. - 1.) * 1.25;
  vColor = aColor;
  vLook = aLook;
  vec3 world = aHead.xyz
    + (aU * position.x + aV * position.y) * aHead.w * 1.25;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
}
`

const ringFrag = /* glsl */ `
varying vec2 vUv;
varying vec3 vColor;
varying vec3 vLook;

void main() {
  float r = length(vUv);
  float d = abs(r - 1.);
  float w = max(.002, vLook.x * .5);
  float aa = max(.001, fwidth(r));
  float line = 1. - smoothstep(w * .3, w + aa, d);
  float glow = .2 * exp(-d * d / (w * w * 5.));
  float a = (line + glow) * vLook.y;
  if (a < .002) discard;

  vec3 c = mix(vColor, vec3(1.), vLook.z);
  gl_FragColor = vec4(c, a);
}
`

const streakVert = /* glsl */ `
attribute vec4 aHead;
attribute vec3 aTail;
attribute vec3 aStart;
attribute vec3 aEnd;
attribute float aGain;
varying vec2 vUv;
varying vec3 vStart;
varying vec3 vEnd;
varying float vGain;

void main() {
  vUv = vec2(uv.x * 2. - 1., uv.y);
  vStart = aStart;
  vEnd = aEnd;
  vGain = aGain;

  vec3 head = (viewMatrix * vec4(aHead.xyz, 1.)).xyz;
  vec3 tail = (viewMatrix * vec4(aTail, 1.)).xyz;
  vec2 delta = head.xy - tail.xy;
  float projectedLength = length(delta);
  vec2 axis = projectedLength > .00001
    ? delta / projectedLength : vec2(0., 1.);
  vec2 side = vec2(-axis.y, axis.x);
  vec3 view = mix(tail, head, uv.y);

  // 正面向きの筋も小さな点として残す。
  float extra = max(0., aHead.w * 2. - projectedLength);
  view.xy += axis * (uv.y - .5) * extra
    + side * position.x * aHead.w;

  gl_Position = projectionMatrix * vec4(view, 1.);
}
`

const streakFrag = /* glsl */ `
varying vec2 vUv;
varying vec3 vStart;
varying vec3 vEnd;
varying float vGain;

void main() {
  float side = 1. - smoothstep(.08, 1., abs(vUv.x));
  side *= side;
  float ends = smoothstep(0., .13, vUv.y)
    * (1. - smoothstep(.78, 1., vUv.y));
  float a = side * ends * vGain;
  if (a < .002) discard;

  // 根元の白を短く留める。
  vec3 c = mix(vStart, vEnd, smoothstep(0., .32, vUv.y));
  gl_FragColor = vec4(c, a);
}
`

interface Batch {
  geometry: InstancedBufferGeometry
  attrs: Record<string, InstancedBufferAttribute>
  list: InstancedBufferAttribute[]
}

function instanced(
  capacity: number,
  plane: PlaneGeometry,
  names: readonly (readonly [string, number])[],
): Batch {
  const geometry = new InstancedBufferGeometry()
  geometry.index = plane.index
  geometry.setAttribute('position', plane.getAttribute('position'))
  geometry.setAttribute('uv', plane.getAttribute('uv'))

  const attrs: Record<string, InstancedBufferAttribute> = {}
  const list: InstancedBufferAttribute[] = []

  for (const [name, size] of names) {
    const a = new InstancedBufferAttribute(
      new Float32Array(capacity * size), size,
    )
    a.setUsage(DynamicDrawUsage)
    geometry.setAttribute(name, a)
    attrs[name] = a
    list.push(a)
  }

  geometry.instanceCount = 0
  return {geometry, attrs, list}
}

function material(
  vertexShader: string,
  fragmentShader: string,
  uniforms: Record<string, {value: number}> = {},
): ShaderMaterial {
  const m = new ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    toneMapped: false,
    side: DoubleSide,
  })
  // 透明な両面板を裏表の2回に分けない。
  m.forceSinglePass = true
  return m
}

function basis(axis: Vector3, u: Vector3, v: Vector3): void {
  if (Math.abs(axis.y) < .9) {
    u.set(axis.z, 0, -axis.x).normalize()
  } else {
    u.set(0, -axis.z, axis.y).normalize()
  }
  v.crossVectors(axis, u).normalize()
}

function upload(batch: Batch, mesh: Mesh, count: number): void {
  batch.geometry.instanceCount = count
  mesh.visible = count > 0
  if (count === 0) return

  for (let i = 0; i < batch.list.length; i++) {
    const a = batch.list[i]
    a.clearUpdateRanges()
    a.addUpdateRange(0, count * a.itemSize)
    a.needsUpdate = true
  }
}

function emptyRaycast(): void {}

export function createClashVfx(): ClashVfx {
  const root = new Group()
  root.name = 'giant-clash-vfx'

  const plane = new PlaneGeometry(2, 2)
  const timeUniform = {value: 0}
  const qualityUniform = {value: 2}

  const lights = instanced(MAX_LIGHTS, plane, [
    ['aHead', 4], ['aDir', 3], ['aBeam', 3], ['aBall', 3], ['aLook', 4],
  ])
  const rings = instanced(MAX_RINGS, plane, [
    ['aHead', 4], ['aU', 3], ['aV', 3], ['aColor', 3], ['aLook', 3],
  ])
  const streaks = instanced(MAX_STREAKS, plane, [
    ['aHead', 4], ['aTail', 3], ['aStart', 3], ['aEnd', 3], ['aGain', 1],
  ])

  const lightMat = material(lightVert, lightFrag, {
    uTime: timeUniform, uQuality: qualityUniform,
  })
  const ringMat = material(ringVert, ringFrag)
  const streakMat = material(streakVert, streakFrag)

  const lightMesh = new Mesh(lights.geometry, lightMat)
  const ringMesh = new Mesh(rings.geometry, ringMat)
  const streakMesh = new Mesh(streaks.geometry, streakMat)
  const meshes = [lightMesh, ringMesh, streakMesh]

  for (const mesh of meshes) {
    mesh.frustumCulled = false
    mesh.raycast = emptyRaycast
    mesh.renderOrder = 4
    root.add(mesh)
  }

  const lh = lights.attrs.aHead
  const ld = lights.attrs.aDir
  const lb = lights.attrs.aBeam
  const lc = lights.attrs.aBall
  const ll = lights.attrs.aLook

  const rh = rings.attrs.aHead
  const ru = rings.attrs.aU
  const rv = rings.attrs.aV
  const rc = rings.attrs.aColor
  const rl = rings.attrs.aLook

  const sh = streaks.attrs.aHead
  const st = streaks.attrs.aTail
  const ss = streaks.attrs.aStart
  const se = streaks.attrs.aEnd
  const sg = streaks.attrs.aGain

  const dir = new Vector3()
  const ringU = new Vector3()
  const ringV = new Vector3()
  const n0 = new Vector3()
  const surfaceU = new Vector3()
  const surfaceV = new Vector3()
  const flow = new Vector3()
  const tangent = new Vector3()
  const head = new Vector3()
  const tail = new Vector3()
  const velocity = new Vector3()

  let t = 0
  let quality: 0 | 1 | 2 = 2
  let nLight = 0
  let nRing = 0
  let nStreak = 0
  let nContact = 0
  let nBreakup = 0
  let disposed = false

  function prepare(look: ClashLook): void {
    dir.copy(look.dir)
    if (dir.lengthSq() < 1e-12) dir.set(0, 0, 1)
    else dir.normalize()
    basis(dir, ringU, ringV)
  }

  function light(
    look: ClashLook,
    diameter: number,
    mode: number,
    gain: number,
  ): void {
    if (nLight >= MAX_LIGHTS || gain <= 0) return
    const j = nLight++
    lh.setXYZW(
      j, look.contact.x, look.contact.y, look.contact.z, diameter * .5,
    )
    ld.setXYZ(j, dir.x, dir.y, dir.z)
    lb.setXYZ(j, look.beamColor.r, look.beamColor.g, look.beamColor.b)
    lc.setXYZ(j, look.ballColor.r, look.ballColor.g, look.ballColor.b)
    ll.setXYZW(j, mode, gain, clamp(look.adv, -1, 1), look.seed)
  }

  function ring(
    x: number, y: number, z: number,
    radius: number, width: number, gain: number, white: number,
    r: number, g: number, b: number,
  ): void {
    if (nRing >= MAX_RINGS || gain <= 0) return
    const j = nRing++
    rh.setXYZW(j, x, y, z, radius)
    ru.setXYZ(j, ringU.x, ringU.y, ringU.z)
    rv.setXYZ(j, ringV.x, ringV.y, ringV.z)
    rc.setXYZ(j, r, g, b)
    rl.setXYZ(j, width, gain, white)
  }

  function streak(
    width: number, gain: number,
    startR: number, startG: number, startB: number,
    endR: number, endG: number, endB: number,
  ): void {
    if (nStreak >= MAX_STREAKS || gain <= 0) return
    const j = nStreak++
    sh.setXYZW(j, head.x, head.y, head.z, width * .5)
    st.setXYZ(j, tail.x, tail.y, tail.z)
    ss.setXYZ(j, startR, startG, startB)
    se.setXYZ(j, endR, endG, endB)
    sg.setX(j, gain)
  }

  return {
    root,
    warmables: meshes,

    setQuality(level) {
      if (disposed) return
      quality = level
      qualityUniform.value = level
    },

    begin(now: number, _camera: Camera) {
      if (disposed) return
      // 向きと距離はシェーダー内で描画中のカメラから求める。
      t = now
      timeUniform.value = now
      nLight = 0
      nRing = 0
      nStreak = 0
      nContact = 0
      nBreakup = 0
    },

    contact(look) {
      if (disposed || nContact >= 2) return
      const since = Math.max(0, look.since)
      const inK = smooth(0, .2, since)
      nContact++
      prepare(look)
      // 当たった瞬間（0.3 秒）：白い閃光と、光線に垂直な輪が 1 本はじける。入りかけの間も手応えが出るように。
      if (since < HIT_S) {
        const hp = since / HIT_S, hf = (1 - hp) * (1 - hp)
        const hR = clamp(look.radius, .1, 10)
        light(look, (hR * 1.1 + 2) * (.6 + .4 * smooth(0, .06, since)), 2, hf)
        const rr = mix(clamp(look.beamRadius, .1, .8) * 2, hR * 1.5 + 1.5, Math.sqrt(hp))
        ring(look.contact.x, look.contact.y, look.contact.z, rr, .1, hf, 1 - hp,
          (look.beamColor.r + look.ballColor.r) * .5, (look.beamColor.g + look.ballColor.g) * .5, (look.beamColor.b + look.ballColor.b) * .5)
      }
      if (inK <= 0) return

      const R = clamp(look.radius, .1, 10)
      const s = clamp(look.beamRadius, .1, .8)
      const k = clamp(look.force / 6, .6, 1.8)
      const forceK = clamp((look.force - 2) / 8, 0, 1)
      const adv = clamp(look.adv, -1, 1)
      const beam = look.beamColor
      const ball = look.ballColor
      const middleR = (beam.r + ball.r) * .5
      const middleG = (beam.g + ball.g) * .5
      const middleB = (beam.b + ball.b) * .5

      light(
        look,
        (4 * s + .5) * k * (1 + .12 * Math.sin(19 * t)),
        0,
        inK * (.8 + .25 * forceK),
      )
      light(
        look,
        clamp(R * 1.1 + 6 * s, 1.5, 9),
        1,
        inK * (.65 + .35 * forceK),
      )

      const period = mix(.5, .18, forceK)
      const latest = Math.floor(since / period)
      const ringStart = 1.2 * s
      // 小さな玉でも輪を逆向きに縮ませない。
      const ringEnd = Math.max(R * .95, ringStart * 1.1)
      const dominant = adv >= 0 ? ball : beam
      const neutral = .65 * (1 - smooth(0, .25, Math.abs(adv)))
      const ringR = mix(dominant.r, mix(middleR, 1, .7), neutral)
      const ringG = mix(dominant.g, mix(middleG, 1, .7), neutral)
      const ringB = mix(dominant.b, mix(middleB, 1, .7), neutral)

      for (let i = 0; i < 3; i++) {
        const event = latest - i
        if (event < 0) continue
        const age = since - event * period
        if (age < 0 || age >= RING_LIFE) continue

        const p = age / RING_LIFE
        const radius = mix(ringStart, ringEnd, 1 - (1 - p) * (1 - p))
        const angle = Math.asin(clamp(radius / R, 0, .999))
        const shift = -.3 * s + (1 - Math.cos(angle)) * R * .3
        const gain = inK * (1 - p) * (1 - p)
          * (.45 + .55 * smooth(0, .06, p))

        ring(
          look.contact.x + dir.x * shift,
          look.contact.y + dir.y * shift,
          look.contact.z + dir.z * shift,
          radius, .06, gain, 1 - smooth(0, .18, p),
          ringR, ringG, ringB,
        )
      }

      n0.subVectors(look.contact, look.center)
      if (n0.lengthSq() < 1e-12) n0.copy(dir).negate()
      else n0.normalize()

      surfaceU.copy(ringU).addScaledVector(n0, -ringU.dot(n0))
      if (surfaceU.lengthSq() < 1e-10) {
        basis(n0, surfaceU, surfaceV)
      } else {
        surfaceU.normalize()
        surfaceV.crossVectors(n0, surfaceU).normalize()
      }

      const splashBase = quality === 2 ? 48 : quality === 1 ? 32 : 16
      const splashCount = Math.round(splashBase * (.6 + .4 * forceK))
      const rate = mix(2.5, 5, forceK)
      const surfaceRadius = R * 1.04

      for (let i = 0; i < splashCount; i++) {
        const q = look.seed * 977 + i * 13.37
        const life = mix(.3, .45, hash(q + 1))
        const p = fract(t * rate + hash(q + 2))
        const particleAge = p * life
        if (particleAge > since) continue

        const a = TAU * hash(q + 3)
        flow.copy(surfaceU).multiplyScalar(Math.cos(a))
          .addScaledVector(surfaceV, Math.sin(a))

        const maxAngle = mix(.9, 1.3, hash(q + 4))
        const theta = p * maxAngle
        const detach = i % 3 === 0 && theta > .5
        const surfaceAngle = detach ? .5 : theta
        const c = Math.cos(surfaceAngle)
        const sn = Math.sin(surfaceAngle)

        head.copy(look.center)
          .addScaledVector(n0, surfaceRadius * c)
          .addScaledVector(flow, surfaceRadius * sn)
        tangent.copy(n0).multiplyScalar(-sn).addScaledVector(flow, c)

        if (detach) {
          const detachAge = .5 / maxAngle * life
          const flightAge = particleAge - detachAge
          const speed = surfaceRadius * maxAngle / life
          head.addScaledVector(tangent, speed * flightAge)
        }

        const length = Math.min(
          (.5 + 1.2 * k) * (1 - p * .5),
          R * .6,
          surfaceRadius * theta,
        )
        tail.copy(head).addScaledVector(tangent, -length)

        const fade = 1 - smooth(.7, 1, p)
        const blend = smooth(.65, 1, p)
        const gain = inK * fade * (.55 + .55 * forceK)
          * smooth(0, .06, p)

        streak(
          mix(.06, .14, hash(q + 5)) * k,
          gain,
          1, 1, 1,
          mix(beam.r, middleR, blend),
          mix(beam.g, middleG, blend),
          mix(beam.b, middleB, blend),
        )
      }

      const sparkCount = quality === 2 ? 24 : quality === 1 ? 16 : 8
      const cosCone = Math.cos(Math.PI / 6)

      for (let i = 0; i < sparkCount; i++) {
        const q = look.seed * 1237 + i * 19.73 + 53
        const p = fract(t * 4 + hash(q + 1))
        const age = p * .25
        if (age > since) continue

        const a = TAU * hash(q + 2)
        const axial = mix(1, cosCone, hash(q + 3))
        const radial = Math.sqrt(Math.max(0, 1 - axial * axial))
        const speed = mix(6, 12, hash(q + 4))

        velocity.copy(dir).multiplyScalar(-axial)
          .addScaledVector(ringU, Math.cos(a) * radial)
          .addScaledVector(ringV, Math.sin(a) * radial)
          .multiplyScalar(speed)

        head.copy(look.contact).addScaledVector(velocity, age)
        head.y -= 1.5 * age * age
        const tailAge = Math.max(0, age - mix(.008, .016, hash(q + 5)))
        tail.copy(look.contact).addScaledVector(velocity, tailAge)
        tail.y -= 1.5 * tailAge * tailAge

        streak(
          mix(.025, .045, hash(q + 6)) * k,
          inK * (1 - smooth(.55, 1, p)) * smooth(0, .04, p) * .8,
          1, 1, 1,
          1, 1, 1,
        )
      }
    },

    breakup(look, kind, age) {
      if (disposed || nBreakup >= 2 || age < 0 || age >= BREAK_LIFE) return
      nBreakup++
      prepare(look)

      const R = clamp(look.radius, .1, 10)
      const s = clamp(look.beamRadius, .1, .8)
      const k = clamp(look.force / 6, .6, 1.8)
      const p = age / BREAK_LIFE
      const fade = (1 - p) * (1 - p)
      const draw = kind === 'draw'
      const winner = kind === 'ball' ? look.ballColor : look.beamColor
      const flashMax = (R * 1.6 + 3) * (draw ? 1.4 : 1)
      const flashStart = Math.min(flashMax * .25, (4 * s + .5) * k)

      light(
        look,
        mix(flashStart, flashMax, smooth(0, .08, age)),
        2,
        fade * (.9 + .2 * k),
      )

      ring(
        look.contact.x, look.contact.y, look.contact.z,
        mix(R * .5, R * 2.2 + 4, Math.sqrt(p)),
        .12, fade, draw ? 1 : 1 - smooth(0, .1, age),
        winner.r, winner.g, winner.b,
      )

      if (draw && age >= .12) {
        const secondP = (age - .12) / (BREAK_LIFE - .12)
        const secondFade = (1 - secondP) * (1 - secondP)
        ring(
          look.contact.x, look.contact.y, look.contact.z,
          mix(R * .5, R * 2.2 + 4, Math.sqrt(secondP)),
          .1, secondFade * .85, 1 - smooth(0, .08, age - .12),
          look.ballColor.r, look.ballColor.g, look.ballColor.b,
        )
      }

      if (age >= SPARK_LIFE) return
      const sparkP = age / SPARK_LIFE
      const sparkFade = (1 - sparkP) * (1 - sparkP)
      const count = quality === 2 ? 64 : quality === 1 ? 40 : 20
      const cosCone = Math.cos((kind === 'ball' ? 40 : 50) * Math.PI / 180)

      for (let i = 0; i < count; i++) {
        const q = look.seed * 1597 + i * 23.71 + 113
        const a = TAU * hash(q + 1)
        let axial: number
        let speed: number

        if (draw) {
          axial = hash(q + 2) * 2 - 1
          // 大半を軸に垂直な帯へ寄せる。
          if (i % 3 !== 0) axial *= .3
          speed = mix(15, 30, hash(q + 3))
        } else {
          axial = mix(1, cosCone, hash(q + 2))
          if (kind === 'ball') axial = -axial
          speed = kind === 'ball'
            ? mix(18, 30, hash(q + 3))
            : mix(20, 35, hash(q + 3))
        }

        const radial = Math.sqrt(Math.max(0, 1 - axial * axial))
        velocity.copy(dir).multiplyScalar(axial)
          .addScaledVector(ringU, Math.cos(a) * radial)
          .addScaledVector(ringV, Math.sin(a) * radial)
          .multiplyScalar(speed)

        head.copy(look.contact).addScaledVector(velocity, age)
        head.y -= 3 * age * age
        const tailAge = Math.max(0, age - mix(.012, .028, hash(q + 4)))
        tail.copy(look.contact).addScaledVector(velocity, tailAge)
        tail.y -= 3 * tailAge * tailAge

        const color = draw
          ? (i % 2 === 0 ? look.beamColor : look.ballColor)
          : winner
        const startWhite = sparkP * .75
        const endWhite = .2 + .8 * sparkP

        streak(
          mix(.045, .1, hash(q + 5)) * k,
          sparkFade * (.8 + .25 * k),
          mix(color.r, 1, startWhite),
          mix(color.g, 1, startWhite),
          mix(color.b, 1, startWhite),
          mix(color.r, 1, endWhite),
          mix(color.g, 1, endWhite),
          mix(color.b, 1, endWhite),
        )
      }
    },

    end() {
      if (disposed) return
      upload(lights, lightMesh, nLight)
      upload(rings, ringMesh, nRing)
      upload(streaks, streakMesh, nStreak)
    },

    dispose() {
      if (disposed) return
      disposed = true
      root.removeFromParent()
      root.clear()
      lights.geometry.dispose()
      rings.geometry.dispose()
      streaks.geometry.dispose()
      plane.dispose()
      lightMat.dispose()
      ringMat.dispose()
      streakMat.dispose()
    },
  }
}
