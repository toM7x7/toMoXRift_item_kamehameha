import {AdditiveBlending,BufferAttribute,BufferGeometry,Color,DoubleSide,FrontSide,Group,LineSegments,Mesh,Points,ShaderMaterial,type Object3D,type Side} from 'three'
import type {OrbLook} from '../orb/timeline.mjs'
import {DEFAULT_PALETTE,PALETTE,createPaletteSlots,type Palette} from './palette'
import {createOrbMeshes,disposeAll,type OrbMeshes} from './geometry'
import type {OrbGltfLayers} from './gltf-layers'
import {ARC_FRAG,ARC_VERT,BILLBOARD_VERT,CORE_FRAG,FLOW_FRAG,HALO_FRAG,INFLOW_VERT,LINE_FRAG,OBJ_VERT,POINT_FRAG,SHELL_FRAG,SHOCK_BB_FRAG,SPARK_VERT,SPRAY_VERT,SURFACE_VERT,WIND_FRAG} from './shaders'

/** Palette from the concept sheet (white / pale cyan / cyan / azure / deep blue). */
export {PALETTE} from './palette'
const SPARKS=14,STREAKS=22,SPRAY=28,ARCS=7,ARC_SEGS=10
// Core tint: cool cyan-white (calm) … pure white (full). Shared constants, never mutated.

export interface OrbFrame {
 /** Seconds (the item clock): drives every animated pattern. */
 time:number
 /** Pixels per metre at distance 1 (point sizes). */
 pixelScale:number
}
export interface OrbVisual {
 root:Group
 update(look:OrbLook,frame:OrbFrame):void
 /** Add the Blender-made ribbons / filaments / wind blades (replaces the procedural wind ring). */
 attach(layers:OrbGltfLayers):void
 /** Glow colours (the shooter's avatar hue); copies only when it changes. */
 setPalette(p:Palette):void
 dispose():void
}

const noRaycast=(o:Object3D)=>{o.raycast=()=>{}}
const col=(hex:string)=>({value:new Color(hex)})
function additive(vertexShader:string,fragmentShader:string,uniforms:Record<string,{value:unknown}>,side:Side=FrontSide){
 return new ShaderMaterial({vertexShader,fragmentShader,uniforms,transparent:true,depthWrite:false,blending:AdditiveBlending,side,toneMapped:false})
}

/** A small "breathing" so a resting orb looks alive (pure in time; writes into `out`). */
export function breathe(look:OrbLook,time:number,out:OrbLook):OrbLook{
 const b=Math.sin(time*1.7)
 Object.assign(out,look)
 out.radius=look.radius*(1+.02*b);out.intensity=look.intensity*(.95+.1*b)
 return out
}

/** Fibonacci-sphere unit directions. */
function fibDir(i:number,n:number,out:number[]){
 const y=1-2*(i+.5)/n,r=Math.sqrt(1-y*y),phi=i*2.39996323
 out[0]=Math.cos(phi)*r;out[1]=y;out[2]=Math.sin(phi)*r
 return out
}

/**
 * Nested orb: white core, cyan inner shell, swirling flow shell, camera-facing halo, orbiting
 * sparks, the equatorial wind ring (stage 2+), in-falling streaks while charging, crackling arcs
 * (stage 3) and the stage-crossing burst (billboard shockwave ring + spark spray).
 * Root is unscaled: update() sizes the parts from look.radius.
 */

/**
 * Geometry is the same for every orb visual (each placed orb draws up to three: the world orb, the resting one and the
 * held one), so it is built once and shared; materials stay per visual (their uniforms differ, the programs are shared
 * by three.js anyway). Reference counted: the last visual to go disposes it.
 */
type OrbGeometry={meshes:OrbMeshes;sparkGeo:BufferGeometry;streakGeo:BufferGeometry;sprayGeo:BufferGeometry;arcGeo:BufferGeometry}
let sharedGeo:OrbGeometry|null=null,sharedUsers=0
function acquireOrbGeometry():OrbGeometry{
 sharedUsers++
 if(sharedGeo)return sharedGeo
 const meshes=createOrbMeshes()
 const sparkGeo=new BufferGeometry()
 const seeds=new Float32Array(SPARKS*4)
 for(let i=0;i<seeds.length;i++)seeds[i]=fract(Math.sin((i+1)*91.345)*43758.5453)
 sparkGeo.setAttribute('position',new BufferAttribute(new Float32Array(SPARKS*3),3))
 sparkGeo.setAttribute('aSeed',new BufferAttribute(seeds,4))

 const d=[0,0,0]
 const streakGeo=new BufferGeometry()
 const dirs=new Float32Array(STREAKS*2*3),sSeeds=new Float32Array(STREAKS*2*2),ends=new Float32Array(STREAKS*2)
 for(let i=0;i<STREAKS;i++){
  fibDir(i,STREAKS,d)
  const s1=fract(Math.sin(i*12.9898)*43758.5453),s2=fract(Math.sin(i*78.233)*12543.17)
  for(let e=0;e<2;e++){
   const k=i*2+e
   dirs.set(d,k*3);sSeeds.set([s1,s2],k*2);ends[k]=e
  }
 }
 streakGeo.setAttribute('position',new BufferAttribute(new Float32Array(STREAKS*2*3),3))
 streakGeo.setAttribute('aDir',new BufferAttribute(dirs,3))
 streakGeo.setAttribute('aSeed',new BufferAttribute(sSeeds,2))
 streakGeo.setAttribute('aEnd',new BufferAttribute(ends,1))

 const sprayGeo=new BufferGeometry()
 const sprayDir=new Float32Array(SPRAY*3),spraySeed=new Float32Array(SPRAY*2),sprayIdx=new Float32Array(SPRAY)
 for(let i=0;i<SPRAY;i++){
  // Shuffle the order so a partial spray (stage 2) is still spread all round.
  const j=(i*11)%SPRAY
  fibDir(j,SPRAY,d);sprayDir.set(d,i*3)
  spraySeed[i*2]=fract(Math.sin(i*45.164)*24634.6345);spraySeed[i*2+1]=fract(Math.sin(i*93.989)*67679.2347)
  sprayIdx[i]=(i+.5)/SPRAY
 }
 sprayGeo.setAttribute('position',new BufferAttribute(new Float32Array(SPRAY*3),3))
 sprayGeo.setAttribute('aDir',new BufferAttribute(sprayDir,3))
 sprayGeo.setAttribute('aSeed',new BufferAttribute(spraySeed,2))
 sprayGeo.setAttribute('aIdx',new BufferAttribute(sprayIdx,1))

 // Arcs: per arc a strip of (ARC_SEGS+1) vertex pairs.
 const arcGeo=new BufferGeometry()
 const nv=ARCS*(ARC_SEGS+1)*2,aArc=new Float32Array(nv),aIdx=new Float32Array(nv),aSide=new Float32Array(nv),index:number[]=[]
 for(let a=0,v=0;a<ARCS;a++){
  const base=v
  for(let i=0;i<=ARC_SEGS;i++)for(const side of [-1,1]){aArc[v]=a;aIdx[v]=i;aSide[v]=side;v++}
  for(let i=0;i<ARC_SEGS;i++){const p=base+i*2;index.push(p,p+1,p+2,p+1,p+3,p+2)}
 }
 arcGeo.setAttribute('position',new BufferAttribute(new Float32Array(nv*3),3))
 arcGeo.setAttribute('aArc',new BufferAttribute(aArc,1))
 arcGeo.setAttribute('aIdx',new BufferAttribute(aIdx,1))
 arcGeo.setAttribute('aSide',new BufferAttribute(aSide,1))
 arcGeo.setIndex(index)
 sharedGeo={meshes,sparkGeo,streakGeo,sprayGeo,arcGeo}
 return sharedGeo
}
function releaseOrbGeometry(){
 if(--sharedUsers>0||!sharedGeo)return
 sharedUsers=0
 const g=sharedGeo;sharedGeo=null
 g.sparkGeo.dispose();g.streakGeo.dispose();g.sprayGeo.dispose();g.arcGeo.dispose();disposeAll(g.meshes)
}
/** Live orb-geometry users (dev checks). */
export const orbGeometryUsers=()=>sharedUsers

export function createOrbVisual():OrbVisual{
 const root=new Group();root.name='ki-orb-visual'
 const t={value:0},intensity={value:1},coreIntensity={value:1},charge={value:0},radius={value:.12},scale={value:600}
 // Phases integrated per visual so a stage step speeds the motion up without a jump.
 const flowT={value:0},spin={value:0},inflowT={value:0}
 const pal=createPaletteSlots()
 let palette:Palette=DEFAULT_PALETTE
 const coreColor=new Color(PALETTE.white),shellColor=new Color(PALETTE.cyan)
 // The core stays white-hot but does not swallow the shells at full charge.
 // Black ki: the core, shells and flow darken (a black ball); the halo, sparks, arcs and rings stay light in dim violet grey.
 const coreMat=pal.dark(additive(SURFACE_VERT,CORE_FRAG,{uColor:{value:coreColor},uRim:pal.col('pale'),uIntensity:coreIntensity}))
 const innerMat=pal.dark(additive(SURFACE_VERT,SHELL_FRAG,{uColor:{value:shellColor},uIntensity:intensity,uTime:t}))
 const flowMat=pal.dark(additive(SURFACE_VERT,FLOW_FRAG,{uColor:pal.col('azure'),uHot:pal.col('pale'),uIntensity:intensity,uFlow:flowT},DoubleSide))
 const haloSize={value:.3},haloI={value:1}
 const haloMat=additive(BILLBOARD_VERT,HALO_FRAG,{uColor:pal.col('azure'),uHot:pal.col('pale'),uIntensity:haloI,uSize:haloSize})
 const ring={value:0}
 const windMat=additive(OBJ_VERT,WIND_FRAG,{uColor:pal.col('cyan'),uHot:pal.col('white'),uTime:t,uRing:ring,uIntensity:intensity},DoubleSide)
 const sparkShare={value:1}
 const sparkMat=additive(SPARK_VERT,POINT_FRAG,{uColor:pal.col('cyan'),uHot:pal.col('white'),uTime:t,uSpin:spin,uRadius:radius,uScale:scale,uIntensity:intensity,uCharge:charge,uSparks:sparkShare})
 const inflow={value:0}
 const inflowUniforms={uColor:pal.col('pale'),uHot:pal.col('white'),uInflowT:inflowT,uRadius:radius,uInflow:inflow,uIntensity:intensity,uScale:scale}
 const lineMat=additive(INFLOW_VERT,LINE_FRAG,{...inflowUniforms,uHeads:{value:0}})
 const headMat=additive(INFLOW_VERT,POINT_FRAG,{...inflowUniforms,uHeads:{value:1}})
 // Stage-crossing burst: a shockwave ring and a spray of sparks.
 const shockA={value:0},shockSize={value:1}
 const shockMat=additive(BILLBOARD_VERT,SHOCK_BB_FRAG,{uColor:pal.col('cyan'),uHot:pal.col('white'),uAlpha:shockA,uTime:t,uSize:shockSize})
 const sprayP={value:0},sprayA={value:0},sprayReach={value:3},sprayCount={value:1}
 const sprayMat=additive(SPRAY_VERT,POINT_FRAG,{uColor:pal.col('pale'),uHot:pal.col('white'),uP:sprayP,uA:sprayA,uRadius:radius,uReach:sprayReach,uScale:scale,uCount:sprayCount})
 // Stage 3: crackling arcs.
 const arcsOn={value:0},arcW={value:.01}
 const arcMat=additive(ARC_VERT,ARC_FRAG,{uColor:pal.col('pale'),uHot:pal.col('white'),uTime:t,uRadius:radius,uArcs:arcsOn,uWidth:arcW,uSegs:{value:ARC_SEGS}},DoubleSide)

 const {meshes,sparkGeo,streakGeo,sprayGeo,arcGeo}=acquireOrbGeometry()
 const core=new Mesh(meshes.core??meshes.sphere,coreMat)
 const inner=new Mesh(meshes.inner??meshes.sphere,innerMat)
 const flow=new Mesh(meshes.flow??meshes.sphere,flowMat)
 const halo=new Mesh(meshes.quad,haloMat)
 const wind=new Mesh(meshes.windRing,windMat)
 const shock=new Mesh(meshes.quad,shockMat)
 core.renderOrder=3;inner.renderOrder=2;flow.renderOrder=1;halo.renderOrder=4;wind.renderOrder=5;shock.renderOrder=7

 const sparks=new Points(sparkGeo,sparkMat)
 const streaks=new LineSegments(streakGeo,lineMat)
 const heads=new Points(streakGeo,headMat)
 const spray=new Points(sprayGeo,sprayMat);spray.renderOrder=8
 const arcs=new Mesh(arcGeo,arcMat);arcs.renderOrder=6

 for(const o of [core,inner,flow,halo,wind,sparks,streaks,heads,shock,spray,arcs]){noRaycast(o);o.frustumCulled=false;root.add(o)}
 shock.visible=spray.visible=arcs.visible=false
 let extra:OrbGltfLayers|null=null
 let last=NaN

 return {
  root,
  update(look,frame){
   const dt=Number.isFinite(last)?Math.min(.1,Math.max(0,frame.time-last)):0;last=frame.time
   t.value=frame.time
   scale.value=frame.pixelScale
   intensity.value=look.intensity
   coreIntensity.value=Math.min(look.intensity,1.5)
   charge.value=look.charge
   radius.value=look.radius
   flowT.value+=dt*(.6+1.6*look.charge)*look.swirl
   spin.value+=dt*(1+look.charge)*look.swirl
   inflowT.value+=dt*(.7+.5*look.swirl)
   const r=look.radius
   coreColor.lerpColors(palette.core,palette.white,look.white)
   shellColor.lerpColors(palette.cyan,palette.pale,.45*Math.max(0,look.white-.5)*2)
   core.scale.setScalar(r*(.4+.08*look.charge+.06*look.white)*(1+.12*look.beat))
   inner.scale.setScalar(r*.72)
   flow.scale.setScalar(r)
   flow.rotation.set(.3,flowT.value*.6,.15)
   haloSize.value=r*(4+1.5*look.charge+2*look.burst+3.5*look.flash+1.5*look.beat)
   haloI.value=look.intensity*(1+.4*look.flash)
   ring.value=look.ring
   wind.visible=look.ring>.001&&!extra
   extra?.update(look,frame.time)
   wind.scale.setScalar(r)
   wind.rotation.set(-Math.PI/2+.22+.06*Math.sin(frame.time*1.3),frame.time*.5,.1)
   inflow.value=look.inflow
   sparkShare.value=look.sparks
   streaks.visible=heads.visible=look.inflow>.001
   // Stage-crossing burst.
   shock.visible=look.shockA>.002
   if(shock.visible){
    const reach=look.burstStage===3?7:4.5,k=1-(1-look.shockP)**3
    shockSize.value=2.2*r*(1.3+reach*k);shockA.value=look.shockA
   }
   spray.visible=look.sprayA>.002
   if(spray.visible){sprayP.value=look.sprayP;sprayA.value=look.sprayA;sprayReach.value=look.burstStage===3?5.5:3.2;sprayCount.value=look.burstStage===3?1:.6}
   // Stage 3: crackling arcs.
   arcs.visible=look.arcs>.002
   if(arcs.visible){arcsOn.value=look.arcs;arcW.value=r*.09}
  },
  attach(layers){if(extra){root.remove(extra.root);extra.dispose()}extra=layers;layers.setPalette(palette);root.add(layers.root)},
  setPalette(p){if(p===palette)return;palette=p;pal.set(p);extra?.setPalette(p)},
  dispose(){
   extra?.dispose()
   for(const m of [coreMat,innerMat,flowMat,haloMat,windMat,sparkMat,lineMat,headMat,shockMat,sprayMat,arcMat])m.dispose()
   releaseOrbGeometry()
  },
 }
}

function fract(x:number){return x-Math.floor(x)}
