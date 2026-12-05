// Dev only: stand a local VRM in for a host avatar so the real pose bridge can find and pose it.
// ?vrm=<absolute path>   the local user's avatar     ?vrm2=<absolute path>   the remote user's avatar
// ?bodyTurn=<deg>        the local avatar's body faces this far round from where the player looks (third person:
//                        the body does not turn with the camera).
// Files are read through Vite's /@fs/ in the dev server only (never copied into public/ or dist).
import {useEffect,useMemo,useRef} from 'react'
import {useFrame,useThree} from '@react-three/fiber'
import {CanvasTexture,Group,Object3D,Quaternion,Vector3,type Bone,type SkinnedMesh} from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {KTX2Loader} from 'three/addons/loaders/KTX2Loader.js'
import {MToonAtlasLoaderPlugin} from '@webxr-jp/mtoon-atlas'
import type {WebGLRenderer} from 'three'

// XRift's upload optimizer writes XRIFT_mtoon_atlas (one atlas material, KTX2 textures when compressed): read it as the host does.
let ktx2:KTX2Loader|null=null
export const setDevRenderer=(gl:WebGLRenderer)=>{if(!ktx2)ktx2=new KTX2Loader().setTranscoderPath('/node_modules/three/examples/jsm/libs/basis/').detectSupport(gl)}

export interface DevPerson{id:string;position:{x:number;y:number;z:number};yaw:number}
const BODY_TURN=Number(new URLSearchParams(location.search).get('bodyTurn')??0)*Math.PI/180||0
const fsUrl=(p:string)=>'/@fs/'+p.replace(/\\/g,'/').replace(/^\/+/,'')

/** Arms hang from the T-pose (the host's idle), head follows a slow look-around. */
function idle(bones:Record<string,Bone|undefined>,t:number){
 const rotate=(bone:Bone|undefined,axis:Vector3,angle:number)=>{if(!bone?.parent)return;const target=new Quaternion().setFromAxisAngle(axis,angle).multiply(bone.getWorldQuaternion(new Quaternion())),parent=bone.parent.getWorldQuaternion(new Quaternion());bone.quaternion.copy(parent.invert().multiply(target));bone.updateWorldMatrix(false,true)}
 for(const arm of [bones.leftUpperArm,bones.rightUpperArm]){
  const child=arm?.children.find(c=>(c as Bone).isBone);if(!arm||!child)continue
  const dir=child.getWorldPosition(new Vector3()).sub(arm.getWorldPosition(new Vector3())).normalize()
  const axis=new Vector3().crossVectors(dir,new Vector3(0,-1,0));if(axis.lengthSq()<1e-6)continue
  rotate(arm,axis.normalize(),1.2)
 }
 rotate(bones.head,new Vector3(0,1,0),Math.sin(t*.6)*.08)
}

function greyAvatar(root:Object3D,k:number){
 const done=new Map<unknown,unknown>()
 const grey=(t:any)=>{
  if(!t?.image?.width)return t
  if(done.has(t))return done.get(t)
  const cv=document.createElement('canvas');cv.width=128;cv.height=128
  const g=cv.getContext('2d',{willReadFrequently:true})!;g.drawImage(t.image,0,0,128,128)
  const d=g.getImageData(0,0,128,128);for(let i=0;i<d.data.length;i+=4){const y=(.299*d.data[i]+.587*d.data[i+1]+.114*d.data[i+2])*k;d.data[i]=d.data[i+1]=d.data[i+2]=y}
  g.putImageData(d,0,0)
  const c=new CanvasTexture(cv);c.flipY=t.flipY;c.colorSpace=t.colorSpace;c.wrapS=t.wrapS;c.wrapT=t.wrapT;done.set(t,c);done.set(c,c);return c
 }
 root.traverse(o=>{const m=o as SkinnedMesh;if(!m.isMesh)return;for(const mat of (Array.isArray(m.material)?m.material:[m.material]) as any[]){
  if(mat.map)mat.map=grey(mat.map)
  if(mat.uniforms?.map?.value)mat.uniforms.map.value=grey(mat.uniforms.map.value)
  if(mat.color)mat.color.setScalar(1)
  const pt=mat.uniforms?.uParameterTexture?.value?.image?.data
  if(pt&&mat.isMToonAtlasMaterial&&!done.has(pt)){done.set(pt,pt);const w=mat.uniforms.uParameterTexture.value.image.width;for(let r=0;r<pt.length/(w*4);r++){const q=r*w*4;pt[q]=pt[q+1]=pt[q+2]=1}}
  mat.needsUpdate=true
 }})
}

export function DevVrmAvatar({person,path,remote}:{person:DevPerson;path:string;remote:boolean}){
 const holder=useRef<Group>(null)
 const gl=useThree(s=>s.gl)
 const state=useMemo(()=>({flip:0,root:null as Object3D|null,bones:{} as Record<string,Bone|undefined>,neutral:[] as {b:Bone;q:Quaternion;p:Vector3}[]}),[])
 useEffect(()=>{
  let live=true
  setDevRenderer(gl)
  const loader=new GLTFLoader();if(ktx2)loader.setKTX2Loader(ktx2)
  loader.register(parser=>new MToonAtlasLoaderPlugin(parser,ktx2?{ktx2Loader:ktx2}:{}) as never)
  loader.loadAsync(fsUrl(path)).then(gltf=>{
   if(!live||!holder.current)return
   const root=gltf.scene;root.name='dev-vrm-'+person.id
   // VRM 1.0 faces +Z, VRM 0.x faces -Z (= XRift yaw 0).
   state.flip=(gltf.parser.json as {extensions?:Record<string,unknown>}).extensions?.VRMC_vrm?Math.PI:0
   root.traverse(o=>{o.frustumCulled=false;if((o as SkinnedMesh).isSkinnedMesh)o.castShadow=true})
   // ?grey=0.9: a colourless test avatar (every texture drawn grey × value, colours white) for the white / silver / black ki.
   const grey=new URLSearchParams(location.search).get('grey')
   if(grey!==null&&!remote)greyAvatar(root,Math.max(0,Math.min(1,Number(grey))))
   // Raw VRM0 bone names (Character1_*, J_Bip_*) are what the pose bridge reads, as in XRift.
   const find=(re:RegExp)=>{let f:Bone|undefined;root.traverse(o=>{if(!f&&(o as Bone).isBone&&re.test(o.name))f=o as Bone});return f}
   // Also Blender (upper_armL after GLTFLoader drops the dot) and Unreal (upperarm_l) names.
   state.bones={hips:find(/hips$/i),leftUpperArm:find(/(left_?arm|leftupperarm|L_UpperArm|upper_?armL|upperarm_l)$/i),rightUpperArm:find(/(right_?arm|rightupperarm|R_UpperArm|upper_?armR|upperarm_r)$/i),head:find(/head$/i)}
   root.traverse(o=>{if((o as Bone).isBone)state.neutral.push({b:o as Bone,q:o.quaternion.clone(),p:o.position.clone()})})
   holder.current.add(root);state.root=root
   if(remote){
    // Host convention the bridge reads for remote players: Interactable userData id remote-player-<id>.
    const marker=new Object3D();marker.userData={id:'remote-player-'+person.id,onInteract(){}};root.add(marker)
   }
  }).catch(e=>console.warn('[dev-vrm]',path,e))
  return()=>{live=false;if(state.root)holder.current?.remove(state.root);state.root=null;state.neutral=[]}
 },[path,person.id,remote,state,gl])
 useFrame(({clock})=>{
  const g=holder.current;if(!g)return
  // VRM0 faces -Z, which is XRift yaw 0.
  g.position.set(person.position.x,person.position.y,person.position.z);g.rotation.set(0,person.yaw+state.flip+(remote?0:BODY_TURN),0);g.updateWorldMatrix(true,false)
  if(!state.root||!state.bones.hips)return
  for(const n of state.neutral){n.b.quaternion.copy(n.q);n.b.position.copy(n.p)}
  state.root.updateWorldMatrix(true,true)
  idle(state.bones,clock.elapsedTime)
  state.root.traverse(o=>{const m=o as SkinnedMesh;if(m.isSkinnedMesh)m.skeleton.update()})
 })
 return <group ref={holder}/>
}
