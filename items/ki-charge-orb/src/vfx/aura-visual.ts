import {AdditiveBlending,BufferAttribute,BufferGeometry,Color,DoubleSide,Group,Mesh,PlaneGeometry,Points,ShaderMaterial,type Object3D} from 'three'
import {createPaletteSlots,type Palette} from './palette'
import {AURA_FRAG,DUST_VERT,OBJ_VERT,POINT_FRAG} from './shaders'

const DUST=40
/** Aura radius (m) for an eye height of 1.5 m. */
const AURA_RADIUS=.95

export interface AuraVisual {
 root:Group
 /**
  * aura 0..1 (OrbLook.aura), beat 0..1 (heartbeat), time (item clock), size (eyeHeight / 1.5),
  * pixelScale (pixels per metre at distance 1).
  */
 update(aura:number,beat:number,time:number,size:number,pixelScale:number):void
 hide():void
 setPalette(p:Palette):void
 dispose():void
}

const noRaycast=(o:Object3D)=>{o.raycast=()=>{}}

/**
 * Full-charge aura at the charger's feet: a glowing ring with flame tongues on the ground and
 * motes of dust rising in a slow swirl. Two draw calls, additive, placed by the item each frame.
 */
export function createAuraVisual():AuraVisual{
 const root=new Group();root.name='ki-orb-aura';root.visible=false
 const pal=createPaletteSlots()
 const time={value:0},aura={value:0},beat={value:0},scale={value:600},size={value:1}
 const groundMat=pal.dark(new ShaderMaterial({vertexShader:OBJ_VERT,fragmentShader:AURA_FRAG,uniforms:{uColor:pal.col('azure'),uHot:pal.col('pale'),uTime:time,uAura:aura,uBeat:beat},transparent:true,depthWrite:false,blending:AdditiveBlending,side:DoubleSide,toneMapped:false}))
 const groundGeo=new PlaneGeometry(2,2)
 const ground=new Mesh(groundGeo,groundMat);ground.rotation.x=-Math.PI/2;ground.renderOrder=2
 const dustGeo=new BufferGeometry()
 const seeds=new Float32Array(DUST*4)
 for(let i=0;i<seeds.length;i++)seeds[i]=fract(Math.sin((i+3)*57.713)*31718.927)
 dustGeo.setAttribute('position',new BufferAttribute(new Float32Array(DUST*3),3))
 dustGeo.setAttribute('aSeed',new BufferAttribute(seeds,4))
 const dustMat=new ShaderMaterial({vertexShader:DUST_VERT,fragmentShader:POINT_FRAG,uniforms:{uColor:pal.col('cyan'),uHot:pal.col('white'),uTime:time,uAura:aura,uScale:scale,uSize:size},transparent:true,depthWrite:false,blending:AdditiveBlending,toneMapped:false})
 const dust=new Points(dustGeo,dustMat);dust.renderOrder=3
 for(const o of [ground,dust]){noRaycast(o);o.frustumCulled=false;root.add(o)}
 return {
  root,
  setPalette(p){pal.set(p)},
  update(a,b,t,s,px){
   root.visible=a>.002
   if(!root.visible)return
   aura.value=a;beat.value=b;time.value=t;scale.value=px;size.value=s
   ground.scale.setScalar(AURA_RADIUS*s*(1+.04*b))
  },
  hide(){root.visible=false},
  dispose(){groundMat.dispose();groundGeo.dispose();dustMat.dispose();dustGeo.dispose()},
 }
}

function fract(x:number){return x-Math.floor(x)}
