import {type Vector3,Mesh,MeshBasicMaterial,NoBlending,OrthographicCamera,PlaneGeometry,Scene,WebGLRenderTarget,type BufferGeometry,type Material,type Object3D,type Texture,type WebGLRenderer} from 'three'
import {selectActorRig} from './pose-lib/adapters/xrift.mjs'
import {TONE} from './vfx/palette'

// The ki takes the colour of the shooter's avatar (docs/spec-color.md): the most characteristic hue of the avatar.
// Every triangle's colour (texture × material colour) weighted by area × saturation², doubled on the head (hair, head
// ornaments), grey / black / white and skin-like colours left out, summed per hue (15° bins); the heaviest bin wins.
// Only the hue is used: the glow tones are rebuilt from it (vfx/palette.ts). The shooter's own device measures it
// once on grab (triangles sampled down to a budget) and sends the hue with its messages.
// Textures are read through a small 2D canvas; a texture the canvas cannot draw (GPU-compressed, KTX2) is drawn by
// the renderer into a small render target and read back instead.

const SIDE=64

const SKIP=/face|skin|body|eye|mouth|brow|lash|teeth|tongue/i

interface Pixels{w:number;h:number;d:Uint8Array|Uint8ClampedArray;via:'canvas'|'gpu';linear:boolean}

const hsv=(r:number,g:number,b:number)=>{
 const mx=Math.max(r,g,b),mn=Math.min(r,g,b),d=mx-mn
 let h=0
 if(d>0){h=mx===r?((g-b)/d)%6:mx===g?(b-r)/d+2:(r-g)/d+4;h*=60;if(h<0)h+=360}
 return [h,mx?d/mx:0,mx] as const
}
const toSrgb=(x:number)=>x<=.0031308?12.92*x:1.055*Math.pow(x,1/2.4)-.055

function viaCanvas(t:Texture):Pixels|null{
 const img=t.image as CanvasImageSource&{width?:number;height?:number}|undefined
 if(!img||!(img as {width?:number}).width)return null
 const ok=typeof ImageBitmap!=='undefined'&&img instanceof ImageBitmap||typeof HTMLImageElement!=='undefined'&&img instanceof HTMLImageElement||typeof HTMLCanvasElement!=='undefined'&&img instanceof HTMLCanvasElement||typeof OffscreenCanvas!=='undefined'&&img instanceof OffscreenCanvas
 if(!ok)return null
 const cv=typeof OffscreenCanvas!=='undefined'?new OffscreenCanvas(SIDE,SIDE):Object.assign(document.createElement('canvas'),{width:SIDE,height:SIDE})
 const g=cv.getContext('2d',{willReadFrequently:true}) as OffscreenCanvasRenderingContext2D|CanvasRenderingContext2D|null
 if(!g)return null
 g.drawImage(img,0,0,SIDE,SIDE)
 return {w:SIDE,h:SIDE,d:g.getImageData(0,0,SIDE,SIDE).data,via:'canvas',linear:false}
}

/** Draw the texture as the GPU samples it (any format the renderer can use) and read it back (values come back linear). */
function viaGpu(t:Texture,gl:WebGLRenderer):Pixels|null{
 const rt=new WebGLRenderTarget(SIDE,SIDE),scene=new Scene(),cam=new OrthographicCamera(-.5,.5,.5,-.5,0,1)
 const geo=new PlaneGeometry(1,1),mat=new MeshBasicMaterial({map:t,blending:NoBlending,toneMapped:false})
 scene.add(new Mesh(geo,mat));cam.position.z=.5
 const prev=gl.getRenderTarget(),xr=gl.xr.enabled
 try{
  gl.xr.enabled=false
  gl.setRenderTarget(rt);gl.clear();gl.render(scene,cam)
  const d=new Uint8Array(SIDE*SIDE*4);gl.readRenderTargetPixels(rt,0,0,SIDE,SIDE,d)
  // Render targets read bottom row first, the plane shows the texture upright: same orientation as UV space (v up).
  return {w:SIDE,h:SIDE,d,via:'gpu',linear:true}
 }finally{gl.setRenderTarget(prev);gl.xr.enabled=xr;rt.dispose();geo.dispose();mat.dispose()}
}

/** Triangles looked at per avatar (the rest are skipped evenly; their area is counted through the stride). */
const TRI_BUDGET=6000
/** Below this share of coloured surface the avatar counts as colourless (the original light blue). */
const MIN_COLORED=.03
const HEAD_WEIGHT=2
/** Tone of a colourless avatar from the mean brightness of its grey surface. */
const WHITE_FROM=.72,SILVER_FROM=.38

export interface AvatarParts{meshes:Object3D[];head:Set<Object3D>;key:string}

/**
 * The meshes of this user's avatar and the head bone with everything under it. Found by the lab's rig selection
 * (same as the pose bridge), so it also works in VR; null before the avatar is there.
 */
export function findAvatarParts(scene:Object3D,userId:string,isLocal:boolean,feet:Vector3):AvatarParts|null{
 const sel=selectActorRig({scene,userId,isLocal,feet})
 const rig=sel.status==='ready'?sel.rig as unknown as {mesh?:Object3D;bones:Record<string,Object3D|undefined>}|null:null
 const hips=rig?.bones.hips
 if(!rig?.mesh||!hips)return null
 let scope:Object3D=rig.mesh
 const holds=(o:Object3D)=>{let found=false;o.traverse(x=>{if(x===hips)found=true});return found}
 while(scope.parent&&!holds(scope))scope=scope.parent
 const meshes:Object3D[]=[];scope.traverse(o=>{if((o as {isMesh?:boolean}).isMesh&&o.visible)meshes.push(o)})
 const head=new Set<Object3D>()
 rig.bones.head?.traverse(o=>head.add(o))
 return {meshes,head,key:scope.uuid+':'+meshes.length}
}

export interface AvatarHue{
 /** degrees 0..359; for a colourless avatar its tone TONE.white / silver / black (360..362); null = nothing read */
 hue:number|null
 /** colourless avatars: area-weighted brightness (HSV value, sRGB) of the grey surface, head counted twice */
 grey?:number
 /** share of the counted surface that was coloured */
 colored:number
 top:{hue:number;hex:string;share:number}[]
 /** share of the coloured surface found on the head (hair, ornaments) */
 head:number
 ms:number;meshes:number;triangles:number;stride:number;via:string
 error?:string
}

type Rgb={r:number;g:number;b:number}
type AnyMat=Material&{map?:Texture|null;color?:Rgb;uniforms?:Record<string,{value:unknown}|undefined>;isMToonAtlasMaterial?:boolean;parameterTexture?:{texture?:Texture;texelsPerSlot?:number};slotAttribute?:{name?:string}}
/**
 * Where a material keeps its base colour texture and colour factor. Three kinds are met:
 * - three.js standard / three-vrm MToon: .map and .color
 * - other shader materials: uniforms.map / uniforms.litFactor
 * - XRift's upload optimizer (XRIFT_mtoon_atlas): one atlas map for all the avatar's materials, and the colour factor
 *   of each original material in a row of a small float parameter texture (texel 0 = litFactor), picked per vertex by
 *   the slot attribute.
 */
function sourceOf(m:AnyMat,geo:BufferGeometry){
 const u=m.uniforms
 const map=(m.map??(u?.map?.value as Texture|null|undefined)??null) as Texture|null
 const color=(m.color??(u?.litFactor?.value as Rgb|undefined)??{r:1,g:1,b:1}) as Rgb
 let slots:{attr:{getX(i:number):number};data:ArrayLike<number>;w:number;h:number}|null=null
 if(m.isMToonAtlasMaterial){
  const t=m.parameterTexture?.texture??(u?.uParameterTexture?.value as Texture|undefined)
  const img=t?.image as {data?:ArrayLike<number>;width?:number;height?:number}|undefined
  const name=m.slotAttribute?.name
  const attr=(name&&geo.attributes[name])||geo.attributes._mtoon_material_slot||geo.attributes.mtoonmaterialslot||geo.attributes._mtoonmaterialslot
  if(img?.data&&img.width&&img.height&&attr)slots={attr,data:img.data,w:img.width,h:img.height}
 }
 return {map,color,slots}
}

const isUnderHead=(o:Object3D,head:Set<Object3D>)=>{for(let n:Object3D|null=o;n;n=n.parent)if(head.has(n))return true;return false}

export function measureAvatarHue(parts:AvatarParts,gl:WebGLRenderer):AvatarHue{
 const t0=performance.now()
 const {meshes,head}=parts
 const cache=new Map<Texture,Pixels|null>(),via=new Set<string>(),kinds=new Set<string>()
 const bins=Array.from({length:24},()=>({w:0,r:0,g:0,b:0}))
 let total=0,colored=0,tris=0,onHeadArea=0,greyW=0,greyV=0
 const read=(t:Texture)=>{
  if(cache.has(t))return cache.get(t)!
  let px:Pixels|null=null
  const forceGpu=import.meta.env.DEV&&typeof location!=='undefined'&&location.search.includes('probeGpu')
  const compressed=!!(t as {isCompressedTexture?:boolean}).isCompressedTexture
  try{px=compressed||forceGpu?null:viaCanvas(t)}catch{px=null}
  // Also in VR: the render target is drawn with xr turned off and restored, the same way three.js's Reflector does.
  if(!px){try{px=viaGpu(t,gl)}catch{px=null}}
  via.add(px?.via??'none')
  cache.set(t,px)
  return px
 }
 // Count the triangles first, for an even stride under the budget.
 for(const o of meshes){const g=(o as Mesh).geometry;if(g?.attributes.position)tris+=(g.index?g.index.count:g.attributes.position.count)/3}
 const stride=Math.max(1,Math.ceil(tris/TRI_BUDGET))
 const fail=(e:unknown):AvatarHue=>({hue:null,colored:0,head:0,top:[],ms:+(performance.now()-t0).toFixed(1),meshes:meshes.length,triangles:Math.round(tris),stride,via:[...via].join('/'),error:String(e)})
 try{
  let k0=0 // running triangle counter so the stride spreads evenly across meshes
  for(const o of meshes){
   const m=o as Mesh<BufferGeometry,Material|Material[]>&{skeleton?:{bones:Object3D[]}}
   const geo=m.geometry,pos=geo?.attributes.position,uv=geo?.attributes.uv
   if(!pos)continue
   const skinI=geo.attributes.skinIndex,skinW=geo.attributes.skinWeight,bones=m.skeleton?.bones
   const meshOnHead=isUnderHead(o,head)
   // A skinned vertex is on the head when its heaviest bone is the head or under it.
   const onHead=(v:number)=>{
    if(meshOnHead)return true
    if(!skinI||!skinW||!bones)return false
    let best=0,bw=-1
    for(let j=0;j<4;j++){const w=skinW.getComponent(v,j);if(w>bw){bw=w;best=skinI.getComponent(v,j)}}
    const b=bones[best];return !!b&&head.has(b)
   }
   const mats=Array.isArray(m.material)?m.material:[m.material]
   const groups=geo.groups.length?geo.groups:[{start:0,count:geo.index?geo.index.count:pos.count,materialIndex:0}]
   for(const gr of groups){
    const mat=mats[gr.materialIndex??0] as AnyMat
    const n=Math.floor(gr.count/3)
    if(!mat||SKIP.test(mat.name??'')){k0+=n;continue}
    const src=sourceOf(mat,geo)
    if(src.slots)kinds.add('atlas')
    const px=src.map&&uv?read(src.map):null
    const col=src.color
    const cr=toSrgb(col.r),cg=toSrgb(col.g),cb=toSrgb(col.b)
    const idx=geo.index,get=(k:number)=>idx?idx.getX(k):k
    // first sampled triangle of this group, continuing the global stride
    let i=(stride-(k0%stride))%stride
    for(;i<n;i+=stride){
     const k=gr.start+i*3
     const a=get(k),b=get(k+1),c=get(k+2)
     const ax=pos.getX(a),ay=pos.getY(a),az=pos.getZ(a)
     const ux=pos.getX(b)-ax,uy=pos.getY(b)-ay,uz=pos.getZ(b)-az,vx=pos.getX(c)-ax,vy=pos.getY(c)-ay,vz=pos.getZ(c)-az
     const area=.5*Math.hypot(uy*vz-uz*vy,uz*vx-ux*vz,ux*vy-uy*vx)
     if(!(area>0))continue
     total+=area
     let R=cr,G=cg,B=cb
     if(src.slots){
      // The original material's colour factor, from the parameter texture row of this vertex's slot (linear).
      const sl=src.slots,row=Math.min(sl.h-1,Math.max(0,Math.round(sl.attr.getX(a)))),q=row*sl.w*4
      R=toSrgb(sl.data[q]);G=toSrgb(sl.data[q+1]);B=toSrgb(sl.data[q+2])
     }
     if(px&&uv){
      let u=(uv.getX(a)+uv.getX(b)+uv.getX(c))/3,v=(uv.getY(a)+uv.getY(b)+uv.getY(c))/3
      u=((u%1)+1)%1;v=((v%1)+1)%1
      const row=px.via==='gpu'?v:(src.map!.flipY?1-v:v)
      const x=Math.min(px.w-1,Math.floor(u*px.w)),y=Math.min(px.h-1,Math.floor(row*px.h)),q=(y*px.w+x)*4
      let r=px.d[q]/255,g=px.d[q+1]/255,bb=px.d[q+2]/255
      if(px.linear){r=toSrgb(r);g=toSrgb(g);bb=toSrgb(bb)}
      R*=r;G*=g;B*=bb
     }
     const [h,s,val]=hsv(R,G,B)
     if(s<.25||val<.18){
      // Grey / white / black surface, for colourless avatars. Pale warm tints (light skin) are left out.
      if(!(h>=5&&h<=45&&s>.06&&val>.55)){const w=area*(onHead(a)?HEAD_WEIGHT:1);greyW+=w;greyV+=val*w}
      continue
     }
     if(h>=5&&h<=45&&s<.55&&val>.55)continue // skin-like
     colored+=area
     const h2=onHead(a);if(h2)onHeadArea+=area
     const w=area*s*s*(h2?HEAD_WEIGHT:1),bin=bins[Math.floor(h/15)%24]
     bin.w+=w;bin.r+=R*w;bin.g+=G*w;bin.b+=B*w
    }
    k0+=n
   }
  }
 }catch(e){return fail(e)}
 const sum=bins.reduce((x,b)=>x+b.w,0)
 // A colour can fall either side of a bin edge: each bin is judged together with its two neighbours (45°), and the
 // hue is that of the three bins' average colour. The next pick skips the bins already taken.
 const N=bins.length,at=(i:number)=>bins[(i+N)%N]
 const taken=new Set<number>(),top:{hue:number;hex:string;share:number}[]=[]
 const hex=(c:number[])=>'#'+c.map(x=>Math.round(Math.min(1,x)*255).toString(16).padStart(2,'0')).join('')
 for(let pick=0;pick<3&&sum>0;pick++){
  let best=-1,bw=0
  for(let i=0;i<N;i++){if(taken.has(i))continue;const w=[-1,0,1].reduce((x,d)=>x+(taken.has((i+d+N)%N)?0:at(i+d).w),0);if(w>bw){bw=w;best=i}}
  if(best<0)break
  let w=0,r=0,g=0,bb=0
  for(const d of [-1,0,1]){const k=(best+d+N)%N;if(taken.has(k))continue;const x=bins[k];w+=x.w;r+=x.r;g+=x.g;bb+=x.b;taken.add(k)}
  const c=[r/w,g/w,bb/w]
  top.push({hue:Math.round(hsv(c[0],c[1],c[2])[0])%360,hex:hex(c),share:+(w/sum).toFixed(2)})
 }
 const share=total>0?colored/total:0
 // Too little colour: the avatar's own tone instead. Bright → white, middle → silver, dark → black.
 const grey=greyW>0?greyV/greyW:null
 const tone=grey===null?null:grey>=WHITE_FROM?TONE.white:grey>=SILVER_FROM?TONE.silver:TONE.black
 return {hue:share>=MIN_COLORED&&top.length?top[0].hue:tone,grey:grey===null?undefined:+grey.toFixed(3),colored:+share.toFixed(3),head:colored>0?+(onHeadArea/colored).toFixed(3):0,top,ms:+(performance.now()-t0).toFixed(1),meshes:meshes.length,triangles:Math.round(tris),stride,via:[...via,...kinds].join('/')||'none'}
}
