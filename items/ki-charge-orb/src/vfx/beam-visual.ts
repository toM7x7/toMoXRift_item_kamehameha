import {type BufferGeometry,AdditiveBlending,Color,DoubleSide,Euler,FrontSide,Group,Mesh,Quaternion,ShaderMaterial,Vector3,type Object3D,type Side} from 'three'
import {PULSE_SLOTS,type BeamLook,type FizzleLook,type InfuseLook} from '../orb/timeline.mjs'
import type {ClashStanding} from '../orb/clash.mjs'
import {createBeamMeshes,disposeAll,type BeamMeshes} from './geometry'
import {createPaletteSlots,type Palette} from './palette'
import {createStarMaterial} from './gltf-layers'
import {BEAM_FRAG,BEAM_VERT,BILLBOARD_VERT,CORE_FRAG,FLARE_FRAG,HALO_FRAG,OBJ_VERT,SHOCK_FRAG,SURFACE_VERT} from './shaders'

const RINGS=3
export interface BeamView {
 beam:BeamLook|null
 fizzle:FizzleLook|null
 /** World origin of the beam / the fizzle puff. */
 origin:Vector3
 /** Unit world direction (ignored for a fizzle). */
 dir:Vector3
 time:number
 /** Pushing in a beam clash: the head bulb and its halo give way to the clash star. */
 clashing?:boolean
 /** Ki poured in by presses (swellings, the fill, the swollen head). */
 infuse?:InfuseLook|null
 /** How this beam stands in its clash (thicker / thinner, frayed, pushed back, pressing in, swallowing). */
 duel?:ClashStanding|null
 /** The other beam's colour creeping in from the head, and how far (m); 0 = none. */
 invade?:number
 foe?:Color|null
}
export interface BeamVisual {root:Group;update(view:BeamView):void;hide():void;dispose():void;
 setPalette(p:Palette):void;
 /** Blender head bulb + muzzle star (public/ki-orb.glb). */
 attach(parts:{head:BufferGeometry|null;star:BufferGeometry|null}):void}

function additive(vertexShader:string,fragmentShader:string,uniforms:Record<string,{value:unknown}>,side:Side=FrontSide){
 return new ShaderMaterial({vertexShader,fragmentShader,uniforms,transparent:true,depthWrite:false,blending:AdditiveBlending,side,toneMapped:false})
}
const noRaycast=(o:Object3D)=>{o.raycast=()=>{}}
const Z=new Vector3(0,0,1)

/**
 * One beam slot: muzzle bloom → head bulb running out → full beam (white core, cyan sheath with
 * spiral streaks, deep-blue glow; at stage 3 an outer spiral sheath) → shockwave rings at the
 * origin → terminus flare at the head → tail release. The power of each part comes from the
 * fired stage (BeamLook). Also hosts the fizzle puff. Everything is placed from BeamView each
 * frame (no allocations).
 */
/** Beam geometry is the same for every slot of every placed orb: built once, reference counted. */
let sharedMeshes:BeamMeshes|null=null,sharedUsers=0
function acquireBeamMeshes(){sharedUsers++;return sharedMeshes??=createBeamMeshes()}
function releaseBeamMeshes(){if(--sharedUsers>0||!sharedMeshes)return;sharedUsers=0;disposeAll(sharedMeshes);sharedMeshes=null}
/** Live beam-geometry users (dev checks). */
export const beamGeometryUsers=()=>sharedUsers

export function createBeamVisual():BeamVisual{
 const meshes=acquireBeamMeshes()
 const pal=createPaletteSlots()
 const root=new Group();root.name='ki-orb-beam';root.visible=false
 const aim=new Group();root.add(aim)          // at the origin, +Z along dir
 const body=new Group();aim.add(body)          // starts at the tail
 const t={value:0},alpha={value:1},len={value:1},tail={value:0},coreK={value:1},sheathK={value:0}
 // Shared by the four layers: the poured-in ki and the clash gauge.
 const pulses={value:new Array(PULSE_SLOTS).fill(-1)},flareU={value:0},headM={value:1},backU={value:0},backHz={value:2},mouthU={value:0},
  frayU={value:0},invadeU={value:0},foeU={value:new Color()},radiusU={value:.1}
 const layer=(n:number)=>additive(BEAM_VERT,BEAM_FRAG,{uColor:pal.col('cyan'),uHot:pal.col('white'),uDeep:pal.col('deep'),uTime:t,uAlpha:alpha,uLength:len,uTail:tail,uLayer:{value:n},uCore:coreK,uSheath:sheathK,
  uPulse:pulses,uFlare:flareU,uHeadM:headM,uBack:backU,uBackHz:backHz,uMouth:mouthU,uFray:frayU,uInvade:invadeU,uFoe:foeU,uRadius:radiusU})
 // 0 white core (width from the stage), 1 cyan sheath, 2 deep glow, 3 outer spiral sheath (stage 3)
 // Black ki: the core and sheath darken; the wide glow and spiral stay light in dim violet (the dark band's edge).
 const layers=[pal.dark(layer(0)),pal.dark(layer(1)),layer(2),layer(3)]
 const widths=[.36,1,2.3,2.7]
 const bodies=layers.map((m,i)=>{const mesh=new Mesh(meshes.beamBody,m);mesh.renderOrder=4-i;body.add(mesh);return mesh})
 const sheathBody=bodies[3]

 const headI={value:2}
 const headMat=pal.dark(additive(SURFACE_VERT,CORE_FRAG,{uColor:pal.col('white'),uRim:pal.col('cyan'),uIntensity:headI}))
 const head=new Mesh(meshes.head,headMat);aim.add(head)
 const headHaloSize={value:1},headHaloI={value:1}
 const headHaloMat=additive(BILLBOARD_VERT,HALO_FRAG,{uColor:pal.col('azure'),uHot:pal.col('pale'),uIntensity:headHaloI,uSize:headHaloSize})
 const headHalo=new Mesh(meshes.quad,headHaloMat);aim.add(headHalo)

 const flare=(mode:number)=>{
  const size={value:1},a={value:0}
  const mat=additive(BILLBOARD_VERT,FLARE_FRAG,{uColor:pal.col('cyan'),uHot:pal.col('white'),uAlpha:a,uTime:t,uMode:{value:mode},uSize:size})
  const mesh=new Mesh(meshes.quad,mat);mesh.renderOrder=6;aim.add(mesh)
  return {mesh,mat,size,a}
 }
 const muzzle=flare(0),puff=flare(1),impact=flare(0)

 const rings=Array.from({length:RINGS},()=>{
  const a={value:0}
  const mat=additive(OBJ_VERT,SHOCK_FRAG,{uColor:pal.col('cyan'),uHot:pal.col('white'),uAlpha:a},DoubleSide)
  const mesh=new Mesh(meshes.shockRing,mat);mesh.renderOrder=5;aim.add(mesh)
  return {mesh,mat,a}
 })
 const star=createStarMaterial(),starMesh=new Mesh(meshes.quad,star.material);starMesh.visible=false;starMesh.renderOrder=7;aim.add(starMesh)
 let hasStar=false
 root.traverse(o=>{noRaycast(o);o.frustumCulled=false})

 const q=new Quaternion(),wq=new Quaternion(),we=new Euler()
 const hide=()=>{root.visible=false}
 return {
  root,
  hide,
  setPalette(p){if(pal.set(p))star.setPalette(p)},
  update({beam,fizzle,origin,dir,time,clashing,infuse,duel,invade,foe}){
   const beamOn=!!beam&&(beam.active||beam.muzzle.alpha>.002)
   const puffOn=!!fizzle&&fizzle.active
   if(!beamOn&&!puffOn){hide();return}
   root.visible=true
   t.value=time
   aim.position.copy(origin)
   const live=beamOn&&beam!.active
   if(beamOn&&dir.lengthSq()>.5){
    aim.quaternion.copy(q.setFromUnitVectors(Z,dir))
    // Recoil: the whole beam sways a fraction of a degree about the palms, so the head whips.
    if(live&&beam&&(beam.wobX!==0||beam.wobY!==0))aim.quaternion.multiply(wq.setFromEuler(we.set(beam.wobX,beam.wobY,0)))
   }
   body.visible=live
   const dome=clashing&&duel?duel.dome:0,flare=infuse?infuse.flare:0
   // In a clash the heads give way to the clash star, except the winner's, which presses in like a dome.
   head.visible=live&&(!clashing||dome>.02)
   headHalo.visible=live&&!clashing
   if(live&&beam){
    const segment=Math.max(.001,beam.head-beam.tail)
    const r=beam.radius*(duel?duel.thick:1)
    body.position.set(0,0,beam.tail)
    for(let i=0;i<bodies.length;i++){const w=r*(i===0?beam.coreWidth:widths[i]);bodies[i].scale.set(w,w,segment)}
    const mouth=duel?duel.mouth:0
    sheathBody.visible=beam.sheath>.002||mouth>.002
    alpha.value=beam.alpha;len.value=segment;tail.value=beam.tail;coreK.value=beam.core;sheathK.value=beam.sheath
    headM.value=beam.head;radiusU.value=r;flareU.value=flare;mouthU.value=mouth
    backU.value=duel?duel.back:0;backHz.value=duel?duel.backHz:2;frayU.value=duel?duel.fray:0
    invadeU.value=invade??0;if(foe&&invadeU.value>0)foeU.value.copy(foe)
    const ages=pulses.value;for(let i=0;i<PULSE_SLOTS;i++)ages[i]=infuse?infuse.ages[i]:-1
    const hr=r*1.7*(1+.4*flare)
    if(dome>.02){
     // Pressing in: a flattened bulb whose cap bulges toward the other beam (about the beam's own width).
     const dr=r*1.25*(1+.25*dome)
     head.position.set(0,0,beam.head-dr*.15)
     head.scale.set(dr,dr,dr*.45)
     headI.value=.55*beam.alpha*(.4+.6*dome)
    }else{
     head.position.set(0,0,beam.head)
     head.scale.set(hr,hr,hr*(beam.tail>0?1:1.5))
     headI.value=1.6*beam.alpha*(1+.4*flare)
    }
    headHalo.position.copy(head.position)
    headHaloSize.value=r*9*(1+.3*flare);headHaloI.value=beam.alpha
   }
   // In a clash the star at the point does the impact (a head flare there would white out a face close to it).
   impact.mesh.visible=live&&!clashing&&!!beam&&beam.impact.alpha*beam.impact.size>.001
   if(impact.mesh.visible&&beam){impact.mesh.position.set(0,0,beam.head);impact.size.value=beam.impact.size*(1+.8*flare);impact.a.value=beam.impact.alpha}
   muzzle.mesh.visible=beamOn
   if(beamOn&&beam){
    // Pushed back: each ring that reaches the palms flashes there.
    let hit=0
    if(live&&duel&&duel.back>.001)for(let k=0;k<2;k++){const ph=(time*duel.backHz+k*.5)%1;hit=Math.max(hit,Math.exp(-(ph/duel.backHz)/.08))}
    // Pouring ki in / a ring arriving lights the palms, but small: the palms are right in front of the shooter's eyes
    // (the release bloom is big only while it lasts).
    const inK=infuse?Math.min(1,infuse.fill*2):0,extra=live?Math.min(1,.35*inK+.5*hit*(duel?.back??0)):0
    const small=beam.radius*(3+2*inK),k=Math.min(1,beam.muzzle.alpha*3)
    muzzle.size.value=extra>0?small+(beam.muzzle.size-small)*k:beam.muzzle.size
    muzzle.a.value=Math.min(1,beam.muzzle.alpha+extra)
   }
   starMesh.visible=hasStar&&beamOn&&!!beam&&beam.muzzle.alpha>.01
   if(starMesh.visible&&beam){starMesh.scale.setScalar(beam.muzzle.size*.9);starMesh.rotation.z=time*1.7;star.alpha.value=beam.muzzle.alpha}
   for(let i=0;i<rings.length;i++){
    const ring=rings[i],r=live&&beam?beam.rings[i]:undefined
    ring.mesh.visible=!!r
    if(r){ring.mesh.position.set(0,0,r.along);ring.mesh.scale.setScalar(r.radius);ring.a.value=r.alpha}
   }
   puff.mesh.visible=puffOn
   if(puffOn&&fizzle){puff.size.value=fizzle.radius*2.2;puff.a.value=fizzle.alpha}
  },
  // The GLB's own geometry, shared by every beam (the GLTF is cached for the page and never disposed).
  attach(parts){if(parts.head){head.geometry=parts.head}if(parts.star){starMesh.geometry=parts.star;hasStar=true}},
  dispose(){
   star.material.dispose()
   for(const m of [...layers,headMat,headHaloMat,muzzle.mat,puff.mat,impact.mat,...rings.map(r=>r.mat)])m.dispose()
   releaseBeamMeshes()
  },
 }
}
