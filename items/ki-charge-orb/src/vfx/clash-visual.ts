import {AdditiveBlending,Color,Group,Mesh,PlaneGeometry,ShaderMaterial,type Object3D} from 'three'
import {createPaletteSlots,type Palette} from './palette'
import {BILLBOARD_VERT,FLARE_FRAG,HALO_FRAG,SHOCK_BB_FRAG} from './shaders'

/** One clash point as the item draws it this frame. */
export interface ClashView{
 /** world position of the clash point */
 x:number;y:number;z:number
 /** combined power of the two beams (stages 2..6): bigger sparks for bigger beams */
 power:number
 /** seconds since the clash started */
 since:number
 /** seconds since the result (−1 while they push) */
 ended:number
 /** item clock (s) */
 time:number
}
export interface ClashVisual{root:Group;update(v:ClashView):void;hide():void;dispose():void
 /** The two shooters' colours: the star and halo take a's, the cross and shockwave b's (white-hot in the middle either way). */
 setPalettes(a:Palette,b:Palette):void}

const add=(fragmentShader:string,uniforms:Record<string,{value:unknown}>)=>new ShaderMaterial({vertexShader:BILLBOARD_VERT,fragmentShader,uniforms,transparent:true,depthWrite:false,depthTest:true,blending:AdditiveBlending,toneMapped:false})
const noRaycast=(o:Object3D)=>{o.raycast=()=>{}}
const quad=new PlaneGeometry(1,1)

/**
 * Where two beams push against each other: a white-hot star that flickers and swells, a halo, and a shockwave ring
 * that pulses while they push and bursts when one wins (or both give way). Four billboards, placed each frame.
 */
export function createClashVisual():ClashVisual{
 const root=new Group();root.name='ki-orb-clash';root.visible=false
 const t={value:0},pa=createPaletteSlots(),pb=createPaletteSlots()
 const starA={value:0},starSize={value:1}
 const star=new Mesh(quad,add(FLARE_FRAG,{uColor:pa.col('cyan'),uHot:pa.col('white'),uAlpha:starA,uTime:t,uMode:{value:0},uSize:starSize}))
 const crossA={value:0},crossSize={value:1}
 const cross=new Mesh(quad,add(FLARE_FRAG,{uColor:pb.col('pale'),uHot:pb.col('white'),uAlpha:crossA,uTime:t,uMode:{value:0},uSize:crossSize}))
 const haloI={value:0},haloSize={value:1}
 const halo=new Mesh(quad,add(HALO_FRAG,{uColor:pa.col('azure'),uHot:pa.col('pale'),uIntensity:haloI,uSize:haloSize}))
 const shockA={value:0},shockSize={value:1}
 const shock=new Mesh(quad,add(SHOCK_BB_FRAG,{uColor:pb.col('cyan'),uHot:pb.col('white'),uAlpha:shockA,uTime:t,uSize:shockSize}))
 halo.renderOrder=6;star.renderOrder=8;cross.renderOrder=9;shock.renderOrder=7
 for(const m of [halo,star,cross,shock]){noRaycast(m);m.frustumCulled=false;root.add(m)}
 return {
  root,
  setPalettes(a,b){pa.set(a);pb.set(b)},
  update({x,y,z,power,since,ended,time}){
   root.visible=true
   root.position.set(x,y,z)
   t.value=time
   const k=Math.max(.5,power/4)
   const flick=.8+.2*Math.sin(time*53)+.12*Math.sin(time*31+1.7)
   if(ended<0){
    // Pushing: swells in over 0.25 s, then flickers.
    const inK=Math.min(1,since/.25)
    starA.value=inK*flick;starSize.value=(.68+.12*Math.sin(time*19))*k*inK
    crossA.value=.7*inK*flick;crossSize.value=.9*k*inK
    haloI.value=.75*inK;haloSize.value=1.3*k
    const ph=(since*2.2)%1
    shockA.value=inK*(1-ph)**2*.7;shockSize.value=(.3+1.2*ph)*k
   }else{
    // The result: one big burst, fading over a second.
    const p=Math.min(1,ended/1)
    const fade=(1-p)**2
    starA.value=fade;starSize.value=(.6+1.2*Math.sqrt(p))*k
    crossA.value=fade*.6;crossSize.value=(1+2*p)*k
    haloI.value=fade;haloSize.value=(1.3+1.2*p)*k
    // Ring radius stays under ~1.6 m so it does not cut into the floor below a chest-high clash.
    shockA.value=fade;shockSize.value=(.4+1.7*Math.sqrt(p))*k
    if(p>=1)root.visible=false
   }
  },
  hide(){root.visible=false},
  dispose(){for(const m of [halo,star,cross,shock])(m.material as ShaderMaterial).dispose()},
 }
}
