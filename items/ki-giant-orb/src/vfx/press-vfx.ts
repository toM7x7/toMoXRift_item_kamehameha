// 押しこみの見た目（気を足す演出はしない）：玉の下の地面から上がる土煙と、押す人の足元の地割れ。
// どちらも粒の状態を持たず、時刻と種から毎フレーム決める（他人の画面でも同じに見える）。
import {
  DoubleSide, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, NormalBlending,
  PlaneGeometry, ShaderMaterial, DynamicDrawUsage, type Camera, type Vector3,
} from 'three'

export interface PressVfx {
  root: Group
  warmables: Mesh[]
  begin(time: number, camera: Camera): void
  /** 玉の下の地面の土煙。ground：玉の真下の地面の点、radius：玉の半径、strength 0..1（押しこみと地面への近さ）。 */
  dust(ground: Vector3, radius: number, strength: number, seed: number): void
  /** 押す人の足元の地割れ。age：押しはじめてからの秒、strength 0..1。 */
  cracks(feet: Vector3, yaw: number, size: number, age: number, strength: number, seed: number): void
  end(): void
  dispose(): void
}

const MAX_PUFFS = 96, PUFFS_PER_SET = 14, MAX_CRACKS = 4

const dustVert = /* glsl */ `
attribute vec4 aHead;
attribute vec2 aLook;
varying vec2 vUv;
varying vec2 vLook;
void main() {
  vUv = uv * 2. - 1.;
  vLook = aLook;
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 world = (modelMatrix * vec4(aHead.xyz, 1.)).xyz + (right * position.x + up * position.y) * aHead.w;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
}
`
const dustFrag = /* glsl */ `
varying vec2 vUv;
varying vec2 vLook;
float h(vec2 p){return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
void main() {
  float r = length(vUv);
  float lumpy = .75 + .5 * n(vUv * 3. + vLook.y * 31.);
  float a = smoothstep(1., .25, r * lumpy) * vLook.x;
  if (a < .004) discard;
  // 乾いた土の色（明るい所は少し黄、影は茶）
  vec3 c = mix(vec3(.36, .30, .25), vec3(.62, .56, .47), smoothstep(.9, -.3, vUv.y + r * .3));
  gl_FragColor = vec4(c, a);
}
`
const crackVert = /* glsl */ `
attribute vec4 aHead;
attribute vec4 aLook;
varying vec2 vUv;
varying vec4 vLook;
void main() {
  vUv = uv * 2. - 1.;
  vLook = aLook;
  float c = cos(aLook.y), s = sin(aLook.y);
  vec2 p = mat2(c, -s, s, c) * position.xy * aHead.w;
  vec3 world = (modelMatrix * vec4(aHead.xyz + vec3(p.x, 0., p.y), 1.)).xyz;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
}
`
const crackFrag = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying vec4 vLook;
float h(float x){return fract(sin(x * 127.1) * 43758.5);}
float n1(float x){float i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(h(i),h(i+1.),f);}
void main() {
  float r = length(vUv);
  if (r > 1.) discard;
  float grow = vLook.z;              // 0..1：割れが伸びた長さ
  float seed = vLook.w * 17.;
  float ang = atan(vUv.y, vUv.x) / 6.2831853 + .5;
  // 放射状の割れ：本数 9、根元から先へ向きがぶれる
  float k = ang * 9. + (n1(r * 5. + seed) - .5) * .9 + (n1(r * 13. + seed * 3.) - .5) * .25;
  float line = abs(fract(k) - .5);
  float w = mix(.06, .012, r);       // 根元ほど太い
  float crack = 1. - smoothstep(w * .5, w, line);
  float len = .35 + .65 * h(floor(k) + seed);
  crack *= 1. - smoothstep(grow * len - .06, grow * len, r);
  // 足元のくぼみ（うすい影）
  float dent = (1. - smoothstep(.0, .35, r)) * .35 * grow;
  float a = max(crack * .9, dent) * vLook.x;
  if (a < .004) discard;
  // 割れの奥は暗く、細いところは土の色
  vec3 c = mix(vec3(.07, .05, .05), vec3(.22, .18, .15), smoothstep(0., .4, r));
  gl_FragColor = vec4(c, a);
}
`

function instanced(count: number, plane: PlaneGeometry, names: [string, number][]) {
  const g = new InstancedBufferGeometry()
  g.index = plane.index
  g.setAttribute('position', plane.getAttribute('position'))
  g.setAttribute('uv', plane.getAttribute('uv'))
  const attrs: Record<string, InstancedBufferAttribute> = {}
  for (const [name, size] of names) {
    const a = new InstancedBufferAttribute(new Float32Array(size * count), size)
    a.setUsage(DynamicDrawUsage)
    g.setAttribute(name, a)
    attrs[name] = a
  }
  g.instanceCount = 0
  return {g, attrs}
}
const hash = (x: number) => { const s = Math.sin(x * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s) }

export function createPressVfx(): PressVfx {
  const root = new Group()
  root.name = 'giant-press-vfx'
  const plane = new PlaneGeometry(2, 2)
  const time = {value: 0}
  const dust = instanced(MAX_PUFFS, plane, [['aHead', 4], ['aLook', 2]])
  const crack = instanced(MAX_CRACKS, plane, [['aHead', 4], ['aLook', 4]])
  // 地割れは xz 平面に置く（頂点シェーダーが position.xy を xz へ）

  const dustMat = new ShaderMaterial({vertexShader: dustVert, fragmentShader: dustFrag, transparent: true, depthWrite: false, blending: NormalBlending, side: DoubleSide})
  const crackMat = new ShaderMaterial({vertexShader: crackVert, fragmentShader: crackFrag, uniforms: {uTime: time}, transparent: true, depthWrite: false, blending: NormalBlending, side: DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4})
  const dustMesh = new Mesh(dust.g, dustMat), crackMesh = new Mesh(crack.g, crackMat)
  for (const m of [dustMesh, crackMesh]) { m.frustumCulled = false; m.renderOrder = 3; root.add(m) }
  crackMesh.renderOrder = 1
  let t = 0, nDust = 0, nCrack = 0, disposed = false

  return {
    root,
    warmables: [dustMesh, crackMesh],
    begin(now) { if (disposed) return; t = now; time.value = now; nDust = 0; nCrack = 0 },
    dust(ground, radius, strength, seed) {
      if (disposed || strength <= .01) return
      const R = Math.max(.6, radius * .85)
      for (let i = 0; i < PUFFS_PER_SET && nDust < MAX_PUFFS; i++) {
        const k = seed * 13.1 + i * 7.3
        const rate = .5 + .4 * hash(k + 1)
        const phase = (t * rate + hash(k + 2)) % 1
        const ang = hash(k + 3) * Math.PI * 2 + phase * .4
        const dist = R * (.75 + .55 * phase)
        const j = nDust++
        dust.attrs.aHead.setXYZW(j,
          ground.x + Math.cos(ang) * dist,
          ground.y + R * (.05 + .35 * phase) * (.6 + .4 * hash(k + 4)),
          ground.z + Math.sin(ang) * dist,
          R * (.18 + .3 * phase) * (.7 + .6 * hash(k + 5)))
        dust.attrs.aLook.setXY(j, strength * .55 * Math.sin(Math.PI * phase), hash(k + 6))
      }
    },
    cracks(feet, yaw, size, age, strength, seed) {
      if (disposed || strength <= .01 || nCrack >= MAX_CRACKS) return
      const j = nCrack++
      crack.attrs.aHead.setXYZW(j, feet.x, feet.y + .02, feet.z, size)
      crack.attrs.aLook.setXYZW(j, strength, yaw, Math.min(1, 1 - Math.exp(-age * 2.2)), seed)
    },
    end() {
      if (disposed) return
      dust.g.instanceCount = nDust; crack.g.instanceCount = nCrack
      for (const a of Object.values(dust.attrs)) a.needsUpdate = true
      for (const a of Object.values(crack.attrs)) a.needsUpdate = true
      dustMesh.visible = nDust > 0; crackMesh.visible = nCrack > 0
    },
    dispose() {
      disposed = true
      root.removeFromParent()
      dust.g.dispose(); crack.g.dispose(); plane.dispose(); dustMat.dispose(); crackMat.dispose()
    },
  }
}
