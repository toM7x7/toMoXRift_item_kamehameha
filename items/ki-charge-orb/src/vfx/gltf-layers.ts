import {AdditiveBlending,AnimationMixer,Color,DoubleSide,Group,LoopRepeat,Mesh,ShaderMaterial,type AnimationAction,type AnimationClip,type Object3D} from 'three'
import {GLTFLoader,type GLTF} from 'three/addons/loaders/GLTFLoader.js'
import type {OrbLook} from '../orb/timeline.mjs'
import {createPaletteSlots,type Palette} from './palette'

// Layers modelled and animated in Blender (blender/build_ki_orb.py → public/ki-orb.glb):
// five flow ribbons lying on the shell, nine plasma filaments, three wind blades and the beam's
// head bulb / muzzle star. The procedural core, shells, halo and particles stay; these add the
// hand-made structure. Animations from Blender: orb_idle (5 s loop: ribbons, filaments, wind turn)
// and orb_charge (1 s scrubbed by charge: ribbons lift off, filaments reach out, wind blooms).

const cache=new Map<string,Promise<GLTF>>()
/** One download per URL for every placed orb. */
export function loadOrbGltf(url:string):Promise<GLTF>{
 let p=cache.get(url)
 if(!p){p=new GLTFLoader().loadAsync(url);cache.set(url,p);p.catch(()=>cache.delete(url))}
 return p
}

const VERT=/* glsl */`
varying vec2 vUv;varying vec3 vN;varying vec3 vV;
void main(){vUv=uv;vec4 mv=modelViewMatrix*vec4(position,1.);vN=normalize(normalMatrix*normal);vV=normalize(-mv.xyz);gl_Position=projectionMatrix*mv;}`
/** Ribbon: pulses run along u, soft across v, tapered ends; hotter and faster with charge. */
const RIBBON=/* glsl */`
uniform vec3 uColor;uniform vec3 uHot;uniform float uTime;uniform float uCharge;uniform float uIntensity;uniform float uSeed;
varying vec2 vUv;varying vec3 vN;varying vec3 vV;
void main(){
 float across=1.-pow(abs(vUv.y*2.-1.),2.);
 float ends=pow(sin(3.14159*clamp(vUv.x,0.,1.)),.7);
 float speed=.35+1.4*uCharge;
 float p=fract(vUv.x*3.-uTime*speed+uSeed);
 float pulse=smoothstep(.0,.08,p)*smoothstep(.45,.08,p);
 float base=.35+.25*uCharge;
 float a=(base+pulse*(.9+.6*uCharge))*across*ends*uIntensity;
 vec3 c=mix(uColor,uHot,clamp(pulse*.8+uCharge*.3,0.,1.));
 gl_FragColor=vec4(c,clamp(a,0.,1.));
 #include <colorspace_fragment>
}`
/** Filament: thin plasma arc that flickers and crawls; ends fade into the shell. */
const FILAMENT=/* glsl */`
uniform vec3 uColor;uniform vec3 uHot;uniform float uTime;uniform float uCharge;uniform float uIntensity;uniform float uSeed;
varying vec2 vUv;varying vec3 vN;varying vec3 vV;
float h(float x){return fract(sin(x*127.1+uSeed*311.7)*43758.5453);}
void main(){
 float ends=smoothstep(0.,.18,vUv.x)*smoothstep(1.,.82,vUv.x);
 float t=floor(uTime*(9.+14.*uCharge));
 float flick=.55+.45*h(t+floor(vUv.x*6.));
 float crawl=.5+.5*sin(vUv.x*18.-uTime*(6.+10.*uCharge)+uSeed*6.);
 float a=ends*flick*(.35+.65*crawl)*(.45+.9*uCharge)*uIntensity;
 gl_FragColor=vec4(mix(uColor,uHot,crawl*.7),clamp(a,0.,1.));
 #include <colorspace_fragment>
}`
/** Wind blade: streaks along u at a few radii (v), shown from charge stage 2. */
const BLADE=/* glsl */`
uniform vec3 uColor;uniform vec3 uHot;uniform float uTime;uniform float uRing;uniform float uIntensity;
varying vec2 vUv;varying vec3 vN;varying vec3 vV;
void main(){
 float ends=smoothstep(0.,.25,vUv.x)*smoothstep(1.,.55,vUv.x);
 float lanes=pow(.5+.5*sin(vUv.y*18.+sin(vUv.x*7.+uTime*3.)*1.5),6.);
 float head=smoothstep(.55,1.,vUv.x)*.6;
 float a=(lanes*.8+head)*ends*uRing*uIntensity;
 gl_FragColor=vec4(mix(uColor,uHot,lanes*.6),clamp(a,0.,1.));
 #include <colorspace_fragment>
}`
/** Muzzle star: radial spikes from the release point. */
const STAR=/* glsl */`
uniform vec3 uColor;uniform vec3 uHot;uniform float uAlpha;
varying vec2 vUv;varying vec3 vN;varying vec3 vV;
void main(){float r=vUv.y;float a=(1.-r)*(1.-r)*uAlpha;gl_FragColor=vec4(mix(uHot,uColor,r),clamp(a,0.,1.));
 #include <colorspace_fragment>
}`
const mat=(fragmentShader:string,uniforms:Record<string,{value:unknown}>)=>new ShaderMaterial({vertexShader:VERT,fragmentShader,uniforms,transparent:true,depthWrite:false,blending:AdditiveBlending,side:DoubleSide,toneMapped:false})

export interface OrbGltfLayers{root:Group;update(look:OrbLook,time:number):void;setPalette(p:Palette):void;dispose():void}

/** A private clone of the Blender orb layers with its own mixer (one per orb visual). */
export function createOrbGltfLayers(gltf:GLTF):OrbGltfLayers|null{
 const pal=createPaletteSlots()
 const source=gltf.scene.getObjectByName('ki_orb');if(!source)return null
 const root=new Group();root.name='ki-orb-blender'
 const clone=source.clone(true);clone.position.set(0,0,0);root.add(clone)
 const time={value:0},charge={value:0},intensity={value:1},ring={value:0}
 const materials:ShaderMaterial[]=[]
 // Filaments by their number (orb_filament_0..8), so a stage shows the first N of them.
 const filaments:{index:number;mesh:Mesh}[]=[]
 let seed=0
 clone.traverse((o:Object3D)=>{
  const m=o as Mesh
  o.raycast=()=>{};o.frustumCulled=false
  if(!m.isMesh)return
  if(o.name==='orb_core'||o.name==='orb_shell'){o.visible=false;return} // the procedural core / shell draw these
  let material:ShaderMaterial
  if(o.name.startsWith('orb_flow'))material=pal.dark(mat(RIBBON,{uColor:pal.col('cyan'),uHot:pal.col('white'),uTime:time,uCharge:charge,uIntensity:intensity,uSeed:{value:(seed++)*.37}})),m.renderOrder=2
  else if(o.name.startsWith('orb_filament')){
   material=mat(FILAMENT,{uColor:pal.col('pale'),uHot:pal.col('white'),uTime:time,uCharge:charge,uIntensity:intensity,uSeed:{value:(seed++)*.61}});m.renderOrder=3
   const n=Number(o.name.slice(o.name.lastIndexOf('_')+1));filaments.push({index:Number.isFinite(n)?n:filaments.length,mesh:m})
  }
  else if(o.name==='orb_wind')material=mat(BLADE,{uColor:pal.col('azure'),uHot:pal.col('pale'),uTime:time,uRing:ring,uIntensity:intensity}),m.renderOrder=5
  else{o.visible=false;return}
  m.material=material;materials.push(material)
 })
 // Every other one first (0, 2, 4, 6, 8, then 1, 3, 5, 7), so a few are still spread round the shell.
 filaments.sort((a,b)=>a.index-b.index)
 const order=[...filaments.filter((_,i)=>i%2===0),...filaments.filter((_,i)=>i%2===1)].map(f=>f.mesh)
 const mixer=new AnimationMixer(clone)
 const clip=(name:string)=>gltf.animations.find((a:AnimationClip)=>a.name===name)
 const start=(c:AnimationClip|undefined,paused:boolean):AnimationAction|null=>{if(!c)return null;const a=mixer.clipAction(c);a.setLoop(LoopRepeat,Infinity);a.play();a.paused=paused;return a}
 const idle=start(clip('orb_idle'),true),chargeAct=start(clip('orb_charge'),true)
 if(chargeAct)chargeAct.clampWhenFinished=true
 let phase=0,last=NaN
 return {
  root,
  update(look,t){
   const dt=Number.isFinite(last)?Math.min(.1,Math.max(0,t-last)):0;last=t
   time.value=t;charge.value=look.charge;intensity.value=Math.min(2.4,look.intensity);ring.value=look.ring
   // Turn faster as the orb fills (and with the stage); the Blender loop is seamless, so phase just wraps.
   phase+=dt*(.6+2.4*look.charge+1.5*look.burst)*look.swirl
   for(let i=0;i<order.length;i++)order[i].visible=i<look.filaments
   if(idle){const d=idle.getClip().duration;idle.time=((phase%d)+d)%d}
   if(chargeAct){const d=chargeAct.getClip().duration;chargeAct.time=Math.min(d-1e-4,Math.max(0,look.charge*d))}
   mixer.update(0)
   root.scale.setScalar(look.radius)
  },
  setPalette(p){pal.set(p)},
  dispose(){mixer.stopAllAction();mixer.uncacheRoot(clone);for(const m of materials)m.dispose()},
 }
}

/** Beam extras from the GLB: the head bulb geometry and the muzzle star (unit size). */
export function beamPartsFromGltf(gltf:GLTF){
 const head=gltf.scene.getObjectByName('beam_head') as Mesh|undefined,flare=gltf.scene.getObjectByName('beam_flare') as Mesh|undefined
 return {head:head?.isMesh?head.geometry:null,star:flare?.isMesh?flare.geometry:null}
}
export function createStarMaterial(){
 const alpha={value:0},pal=createPaletteSlots()
 return {material:mat(STAR,{uColor:pal.col('cyan'),uHot:pal.col('white'),uAlpha:alpha}),alpha,setPalette:(p:Palette)=>{pal.set(p)}}
}
