/// <reference types="vite/client" />
// Development page (not part of the item build).
//   /            official DevEnvironment: the orb 1.5 m in front of the spawn (G で持つ・クリックで使う)
//   /?lab        lab harness: simulated platform grab (PC / VR hand / someone else), remote events,
//                fixed third-person-ish camera. Used by scripts/capture.mjs.
//   ?cam=x,y,z,tx,ty,tz   fixed camera (both pages)
//   /?pv&vrm=<path>  the PV, rendered frame by frame by scripts/render-pv.mjs (src/pv/)
import {StrictMode,Suspense,useEffect,useMemo,useRef} from 'react'
import {createRoot} from 'react-dom/client'
import {Canvas,useFrame,useThree} from '@react-three/fiber'
import {CuboidCollider,RigidBody} from '@react-three/rapier'
import {DevEnvironment,Item as SDKItem,ItemProvider,PlacementStateProvider,XRiftProvider,type InstanceEventContextValue,type PlayerMovement,type UsersContextValue,type ViewpointContextValue,type VRTrackingData} from '@xrift/world-components'
import {Group,Object3D,Vector3} from 'three'
import {Item} from './Item'
import {channelFor,grabIdFor} from './orb/channel.mjs'
import {createMannequin} from './dev/mannequin'
import {createLabGrab,LabHeldDriver,type LabGrab} from './dev/lab-grab'
import {CameraPin,Scenery,parseCam} from './dev/scenery'
import {DevVrmAvatar} from './dev/vrm-avatar'
import {LabWard,labWard} from './dev/lab-ward'
import {PvApp} from './pv/PvApp'
import './style.css'

/** dev: ?hue=NN gives the neighbour (remote-a) a ki colour, as their messages would carry it. */
const REMOTE_C=(()=>{const h=new URLSearchParams(location.search).get('hue');const n=Number(h);return h!==null&&Number.isInteger(n)?{c:n>=360&&n<=362?n:((n%360)+360)%360}:{}})()
const params=new URLSearchParams(location.search)
const VRM=params.get('vrm'),VRM2=params.get('vrm2')
const LAB=params.has('lab'),PV=params.has('pv'),PREVIEW=params.has('preview'),CAM=parseCam(params.get('cam'))
// ?second: a second placed orb (the neighbour's), for beam clashes between two orbs.
const SECOND=params.has('second'),PLACEMENT2='ki-orb-two'
const PLACEMENT='ki-orb-one',SDK_ITEM_ID='00000000-0000-4000-8000-0000000000b7'
const ITEM_POS:[number,number,number]=[0,0,-1.5]

interface LabUser{id:string;displayName:string;position:{x:number;y:number;z:number};yaw:number;pitch:number;isInVR:boolean;vrTracking?:VRTrackingData;eye:number;color:string}
/** Mutable lab people (scenarios move them through window.__kiOrb.lab). */
// ?eye=<m>: the local avatar's eye height as the host reports it (small mascot avatars: about 0.5).
const DEV_EYE=(e=>Number.isFinite(e)&&e>.2&&e<3?e:1.5)(Number(new URLSearchParams(location.search).get('eye')))
const lab={
 local:{id:'local-dev',displayName:'わたし',position:{x:0,y:0,z:0},yaw:0,pitch:0,isInVR:false,vrTracking:undefined,eye:DEV_EYE,color:'#e3d7c4'} as LabUser,
 remotes:[{id:'remote-a',displayName:'となりの人',position:{x:2.2,y:0,z:-3.2},yaw:Math.PI/2,pitch:0,isInVR:false,vrTracking:undefined,eye:1.5,color:'#7fa7c9'}] as LabUser[],
}
/** A two-handed VR reach in front of the chest (avatar-relative, -Z forward). */
const VR_REACH:VRTrackingData={
 head:{yaw:0,pitch:0},
 leftHand:{position:{x:-.14,y:1.12,z:-.42},rotation:{x:0,y:0,z:0}},
 rightHand:{position:{x:.16,y:1.08,z:-.44},rotation:{x:0,y:0,z:0}},
 hipsPositionDelta:{x:0,y:0,z:0},movementDirection:'idle',
}
const toMovement=(u:LabUser):PlayerMovement=>({position:{...u.position},direction:{x:0,z:0},horizontalSpeed:0,verticalSpeed:0,rotation:{yaw:u.yaw,pitch:u.pitch},isGrounded:true,isJumping:false,isInVR:u.isInVR,vrTracking:u.isInVR?u.vrTracking:undefined})

/** Development event bus: like production, a sender never receives its own event. */
function createDevEvents(){
 const subs=new Map<string,Set<(data:unknown)=>void>>(),sent:{name:string;data:unknown}[]=[]
 const impl:InstanceEventContextValue={
  subscribe(name,cb){let set=subs.get(name);if(!set)subs.set(name,set=new Set());set.add(cb);return()=>{set!.delete(cb)}},
  emit(name,data){sent.push({name,data})},
 }
 return {impl,sent,deliver(name:string,senderId:string,payload:unknown){for(const cb of subs.get(name)??[])cb({payload,senderId,timestamp:Date.now()})}}
}

function LabAvatars(){
 // ?vrm / ?vrm2: a local VRM stands in for the host avatar (the real pose bridge then finds and poses it).
 const vrmOf=(u:LabUser)=>u===lab.local?VRM:u===lab.remotes[0]?VRM2:null
 const people=useMemo(()=>[lab.local,...lab.remotes].filter(u=>!vrmOf(u)).map(u=>({u,m:createMannequin(u.color,u.id.length)})),[])
 const refs=useRef<(Group|null)[]>([])
 useEffect(()=>()=>people.forEach(p=>p.m.dispose()),[people])
 useFrame(({clock})=>people.forEach((p,i)=>{
  const g=refs.current[i];if(!g)return
  g.position.set(p.u.position.x,p.u.position.y,p.u.position.z);g.rotation.set(0,p.u.yaw+Math.PI,0)
  p.m.step(clock.elapsedTime)
 }))
 return <>{people.map((p,i)=><group key={p.u.id} ref={g=>{refs.current[i]=g}}><primitive object={p.m.root}/></group>)}
  {VRM&&<DevVrmAvatar person={lab.local} path={VRM} remote={false}/>}
  {VRM2&&<DevVrmAvatar person={lab.remotes[0]} path={VRM2} remote/>}</>
}

type Pin={position:Vector3;target:Vector3;active:boolean}

function Readback({bus,grab,pin}:{bus:ReturnType<typeof createDevEvents>|null;grab:LabGrab|null;pin:Pin}){
 const {scene,camera,gl}=useThree()
 useEffect(()=>{
  const find=(id=PLACEMENT)=>{let f:any=null;scene.traverse(o=>{if(!f&&o.userData.kiOrbDev?.placementId===id)f=o.userData.kiOrbDev});return f}
  const toScreen=(p:Vector3)=>{const v=p.clone().project(camera),r=gl.domElement.getBoundingClientRect();return {x:r.left+(v.x+1)*r.width/2,y:r.top+(1-v.y)*r.height/2,inFront:v.z<1}}
  ;(window as any).__kiOrb={
   find,report:(id?:string)=>find(id)?.report()??null,
   start:(id?:string)=>find(id)?.start(),stop:(id?:string)=>find(id)?.stop(),fire:(charge?:number,id?:string)=>find(id)?.fire(charge),
   auto:(id?:string)=>find(id)?.auto(),cancel:(id?:string)=>find(id)?.cancel(),setAim:(dir:number[]|null,id?:string)=>find(id)?.setAim(dir),
   setTimeScale:(s:number,id?:string)=>find(id)?.clock.setScale(s),freeze:(id?:string)=>find(id)?.clock.freeze(),
   advance:(dt:number,id?:string)=>find(id)?.clock.advance(dt),run:(id?:string)=>find(id)?.clock.run(),now:(id?:string)=>find(id)?.clock.now(),
   grab:grab&&{
    grab:()=>grab.grab(grabIdFor(PLACEMENT)),release:()=>grab.release(),useStart:()=>grab.useStart(),useEnd:()=>grab.useEnd(),
    remoteHold:(userId:string|null)=>grab.remoteHold(grabIdFor(PLACEMENT),userId),setMode:(m:'pc'|'vr')=>grab.setMode(m),setUseEvents:(on:boolean)=>grab.setUseEvents(on),setRemoteBody:(on:boolean)=>grab.setRemoteBody(on),state:()=>grab.state(),
   },
   deliver:(senderId:string,payload:unknown,id=PLACEMENT)=>bus?.deliver(channelFor(id),senderId,payload),
   sent:()=>bus?.sent.map(s=>({...s}))??[],
   lab,VR_REACH,
   /** キャンセラーの代役（tomo-link の不活性の場）：ward({on,x,z,radius}) */
   ward:(o:Partial<typeof labWard>={})=>Object.assign(labWard,o),
   view(position:number[],target:number[]){pin.position.fromArray(position);pin.target.fromArray(target);pin.active=true},
   unpin(){pin.active=false},
   project(id:string){let r:any=null;scene.traverse(o=>{if(r||o.userData.id!==id)return;for(let n:Object3D|null=o;n;n=n.parent)if(!n.visible)return;r={...toScreen(o.getWorldPosition(new Vector3())),text:o.userData.interactionText,enabled:o.userData.enabled}});return r},
   point:(world:number[])=>toScreen(new Vector3().fromArray(world)),
   /** A real Interactable click (the lab has no CenterRaycaster): the same userData the host reads. */
   interact(id:string){let done=false;scene.traverse(o=>{const d=o.userData;if(!done&&d.id===id&&d.enabled&&typeof d.onInteract==='function'){d.onInteract(id);done=true}});return done},
   scene,camera,gl,
  }
  return()=>{delete (window as any).__kiOrb}
 },[scene,camera,gl,bus,grab,pin])
 return null
}

/** Pointer lock on click (the lab has no PointerLockControls) so the mouse fallback can be tested. */
function LockOnClick(){
 const gl=useThree(s=>s.gl)
 useEffect(()=>{const el=gl.domElement,f=()=>{if(!document.pointerLockElement)el.requestPointerLock?.()};el.addEventListener('click',f);return()=>el.removeEventListener('click',f)},[gl])
 return null
}

function LabApp(){
 const bus=useMemo(createDevEvents,[]),grab=useMemo(createLabGrab,[])
 const pin=useMemo<Pin>(()=>({position:CAM?.position??new Vector3(1.55,2.05,2.4),target:CAM?.target??new Vector3(-.1,1.1,-1.3),active:true}),[])
 const users=useMemo<UsersContextValue>(()=>({
  localUser:{id:lab.local.id,displayName:lab.local.displayName,avatarUrl:null,isGuest:false},
  remoteUsers:lab.remotes.map(r=>({id:r.id,displayName:r.displayName,avatarUrl:null,isGuest:false})),
  getLocalMovement:()=>toMovement(lab.local),
  getMovement:id=>{const r=lab.remotes.find(r=>r.id===id);return r?toMovement(r):undefined},
  getLocalAvatarHeight:()=>({height:lab.local.eye+.13,eyeHeight:lab.local.eye}),
  getAvatarHeight:id=>{const r=lab.remotes.find(r=>r.id===id);return r?{height:r.eye+.13,eyeHeight:r.eye}:undefined},
 }),[])
 const viewpoint=useMemo<ViewpointContextValue>(()=>({viewpoint:'third-person',getViewpoint:()=>'third-person'}),[])
 const movementOf=(userId:string|null)=>{const u=userId?lab.remotes.find(r=>r.id===userId):lab.local;return u?{movement:toMovement(u),eyeHeight:u.eye}:null}
 return <main className="stage">
  <XRiftProvider baseUrl="/" usersImplementation={users} instanceEventImplementation={bus.impl} grabbableImplementation={grab.contextValue} viewpointImplementation={viewpoint}>
   <Canvas camera={{position:[1.55,2.05,2.4],fov:50,near:.05,far:400}} dpr={[1,2]}>
    <Scenery/>
    <LabAvatars/>
    <Suspense fallback={null}>
     <ItemProvider id={PLACEMENT} placedBy={null}><Item position={ITEM_POS}/></ItemProvider>
     {SECOND&&<ItemProvider id={PLACEMENT2} placedBy={null}><Item position={[2.2,0,-2.4]}/></ItemProvider>}
     {PREVIEW&&<PlacementStateProvider mode="preview"><ItemProvider id="ki-orb-preview" placedBy={null}><Item position={[1.2,0,-1.2]}/></ItemProvider></PlacementStateProvider>}
    </Suspense>
    <LabWard/>
    <LabHeldDriver grab={grab} movementOf={movementOf}/>
    <CameraPin pin={pin}/>
    <LockOnClick/>
    <Readback bus={bus} grab={grab} pin={pin}/>
   </Canvas>
  </XRiftProvider>
  {!CAM&&<aside className="panel" onPointerDown={e=>e.stopPropagation()}>
   <strong>チャージ気功波・検証ラボ</strong>
   <p>疑似プラットフォームで「持つ・使う・離す」を再現します。</p>
   <div className="row"><button onClick={()=>grab.grab(grabIdFor(PLACEMENT))}>持つ</button><button onClick={()=>grab.release()}>置く</button></div>
   <div className="row"><button onMouseDown={()=>grab.useStart()} onMouseUp={()=>grab.useEnd()}>使う（押し続ける）</button></div>
   <div className="row"><button onClick={()=>Object.assign(labWard,{on:!labWard.on,x:0,z:-1})}>結界：自分のまわり</button>
    <button onClick={()=>Object.assign(labWard,{on:!labWard.on,x:0,z:-9})}>結界：前方 9 m</button></div>
   <div className="row"><button onClick={()=>bus.deliver(channelFor(PLACEMENT),'remote-a',{v:1,t:'charge',...REMOTE_C})}>となりの人：練る</button>
    <button onClick={()=>{const r=lab.remotes[0],d=[-1,0,0];bus.deliver(channelFor(PLACEMENT),'remote-a',{v:1,t:'fire',...REMOTE_C,charge:.9,origin:[r.position.x-.55,1.2,r.position.z],dir:d})}}>放つ</button></div>
   {SECOND&&<div className="row"><button onClick={()=>{const r=lab.remotes[0],o=[r.position.x-.55,1.2,r.position.z],t=[0,1.2,-.4],d=t.map((x,i)=>x-o[i]),l=Math.hypot(...d);bus.deliver(channelFor(PLACEMENT2),'remote-a',{v:1,t:'fire',...REMOTE_C,charge:1,origin:o,dir:d.map(x=>x/l)})}}>となりの人：こちらへ撃つ（2個目）</button>
    <button onClick={()=>bus.deliver(channelFor(PLACEMENT2),'remote-a',{v:1,t:'push',n:1})}>となりの人：押す</button></div>}
  </aside>}
 </main>
}

function SdkApp(){
 const pin=useMemo<Pin>(()=>({position:CAM?.position??new Vector3(),target:CAM?.target??new Vector3(),active:!!CAM}),[])
 return <main className="stage">
  <XRiftProvider baseUrl="/">
   <DevEnvironment items={{[SDK_ITEM_ID]:Item}} spawnPosition={[0,0,0]} camera={{fov:60}} shadows={false}>
    <Scenery floor={false}/>
    <RigidBody type="fixed" colliders={false}>
     <mesh position={[0,-.1,0]}><boxGeometry args={[60,.2,60]}/><meshStandardMaterial color="#2a3240" roughness={.85}/></mesh>
     <CuboidCollider args={[30,.1,30]} position={[0,-.1,0]}/>
    </RigidBody>
    <gridHelper args={[60,60,'#3b4a63','#323d50']} position={[0,.002,0]}/>
    <SDKItem placementId={PLACEMENT} itemId={SDK_ITEM_ID} position={ITEM_POS}/>
    {CAM&&<CameraPin pin={pin}/>}
    <Readback bus={null} grab={null} pin={pin}/>
   </DevEnvironment>
  </XRiftProvider>
  {!CAM&&<div className="hint">クリックで視点ロック → オーブを狙ってクリックでおまかせ。公式DevEnvironment 0.62 は G キーが移動処理に吸われて持てないため、持つ・使うは <a href="?lab">?lab</a> で確認</div>}
 </main>
}

// StrictMode on purpose: every disposable resource of the item is created in an effect.
createRoot(document.getElementById('root')!).render(<StrictMode>{PV?<PvApp/>:LAB?<LabApp/>:<SdkApp/>}</StrictMode>)
