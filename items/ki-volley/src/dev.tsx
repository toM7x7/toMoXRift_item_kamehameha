/// <reference types="vite/client" />
// Development page (not part of the item build).
//   /            official DevEnvironment: the twin orbs 1.5 m in front of the spawn
//   /?lab        lab harness: simulated platform grab, remote events, fixed camera. Used by scripts/capture.mjs.
//   ?cam=x,y,z,tx,ty,tz   fixed camera      ?fp   lab: the local view is first person
//   ?vrm=<path> / ?vrm2=<path>   a local VRM stands in for the local / remote avatar
import * as React from 'react'
import * as ReactDOM from 'react-dom'
import * as ReactDOMClient from 'react-dom/client'
import * as JsxRuntime from 'react/jsx-runtime'
import * as THREE from 'three'
import * as Fiber from '@react-three/fiber'
import * as Rapier from '@react-three/rapier'
import * as WorldComponents from '@xrift/world-components'
import {StrictMode,Suspense,useEffect,useMemo,useRef,useState,type ComponentType} from 'react'
import {createRoot} from 'react-dom/client'
import {Canvas,useFrame,useThree} from '@react-three/fiber'
import {CuboidCollider,Physics,RigidBody} from '@react-three/rapier'
import {DevEnvironment,Item as SDKItem,ItemProvider,XRiftProvider,type InstanceEventContextValue,type PlayerMovement,type UsersContextValue,type ViewpointContextValue,type VRTrackingData} from '@xrift/world-components'
import {Group,Vector3} from 'three'
import {Item} from './Item'
import {channelFor,grabIdFor} from './volley/channel.mjs'
import {createMannequin} from './dev/mannequin'
import {createLabGrab,LabHeldDriver,type LabGrab} from './dev/lab-grab'
import {CameraPin,Scenery,parseCam} from './dev/scenery'
import {DevVrmAvatar} from './dev/vrm-avatar'
import './style.css'

const params=new URLSearchParams(location.search)
const VRM=params.get('vrm'),VRM2=params.get('vrm2')
// ?lab&kame: also load the kamehameha (ki-charge-orb `vite build --mode lab`, output/lab-remote) for the beam clash (v7).
const KAME=params.has('kame')
const KAME_PLACEMENT='kame-one',KAME_POS:[number,number,number]=[-1.6,0,-1.2]
declare const __KAME_REMOTE__:string
// ?lab&giant: also load the finger giant orb (ki-giant-orb `vite build --mode lab`) for the volley vs giant orb clash (v10).
const GIANT=params.has('giant')
const GIANT_PLACEMENT='giant-one',GIANT_POS:[number,number,number]=[1.6,0,-1.2]
declare const __GIANT_REMOTE__:string
const LAB=params.has('lab'),FP=params.has('fp'),CAM=parseCam(params.get('cam'))
const PLACEMENT='ki-volley-one',SDK_ITEM_ID='00000000-0000-4000-8000-0000000000c9'
const ITEM_POS:[number,number,number]=[1.2,0,-1.2]

interface LabUser{id:string;displayName:string;position:{x:number;y:number;z:number};yaw:number;pitch:number;isInVR:boolean;vrTracking?:VRTrackingData;eye:number;color:string}
const lab={
 local:{id:'local-dev',displayName:'わたし',position:{x:0,y:0,z:0},yaw:0,pitch:0,isInVR:false,vrTracking:undefined,eye:1.5,color:'#e3d7c4'} as LabUser,
 remotes:[{id:'remote-a',displayName:'となりの人',position:{x:2.6,y:0,z:-2.2},yaw:Math.PI/2,pitch:0,isInVR:false,vrTracking:undefined,eye:1.5,color:'#7fa7c9'}] as LabUser[],
}
const toMovement=(u:LabUser):PlayerMovement=>({position:{...u.position},direction:{x:0,z:0},horizontalSpeed:0,verticalSpeed:0,rotation:{yaw:u.yaw,pitch:u.pitch},isGrounded:true,isJumping:false,isInVR:u.isInVR,vrTracking:u.isInVR?u.vrTracking:undefined})

function createDevEvents(){
 const subs=new Map<string,Set<(data:unknown)=>void>>(),sent:{name:string;data:unknown}[]=[]
 const impl:InstanceEventContextValue={
  subscribe(name,cb){let set=subs.get(name);if(!set)subs.set(name,set=new Set());set.add(cb);return()=>{set!.delete(cb)}},
  emit(name,data){sent.push({name,data})},
 }
 return {impl,sent,deliver(name:string,senderId:string,payload:unknown){for(const cb of subs.get(name)??[])cb({payload,senderId,timestamp:Date.now()})}}
}

function LabAvatars(){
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
/** First person: the camera sits in the local user's eyes, looking along yaw/pitch. */
function FirstPersonCam(){
 const camera=useThree(s=>s.camera)
 useFrame(()=>{const u=lab.local;camera.position.set(u.position.x,u.position.y+u.eye,u.position.z);camera.rotation.set(u.pitch,u.yaw,0,'YXZ')})
 return null
}

function Readback({bus,grab,pin}:{bus:ReturnType<typeof createDevEvents>|null;grab:LabGrab|null;pin:Pin}){
 const {scene,camera,gl}=useThree(),advanceLoop=useThree(s=>s.advance)
 useEffect(()=>{
  const find=(id=PLACEMENT)=>{let f:any=null;scene.traverse(o=>{if(!f&&o.userData.volleyDev?.placementId===id)f=o.userData.volleyDev});return f}
  ;(window as any).__volley={
   find,report:()=>find()?.report()??null,press:(h:string)=>find()?.press(h),release:(h:string)=>find()?.release(h),auto:()=>find()?.auto(),setAim:(d:number[]|null)=>find()?.setAim(d),
   setTimeScale:(x:number)=>find()?.clock.setScale(x),freeze:()=>find()?.clock.freeze(),advance:(dt:number)=>find()?.clock.advance(dt),run:()=>find()?.clock.run(),now:()=>find()?.clock.now(),
   grab:grab&&{grab:()=>grab.grab(grabIdFor(PLACEMENT)),release:()=>grab.release(),useStart:()=>grab.useStart(),useEnd:()=>grab.useEnd(),setMode:(m:'pc'|'vr')=>grab.setMode(m),remoteHold:(u:string|null)=>grab.remoteHold(grabIdFor(PLACEMENT),u),state:()=>grab.state()},
   deliver:(senderId:string,payload:unknown)=>bus?.deliver(channelFor(PLACEMENT),senderId,payload),
   /** Deliver to any channel (the kamehameha's 'ki-orb:v1:kame-one' with ?kame). */
   deliverTo:(channel:string,senderId:string,payload:unknown)=>bus?.deliver(channel,senderId,payload),
   /** The kamehameha loaded with ?kame (its development hooks), and the scene's ki-link ledger. */
   kame:()=>{let f:any=null;scene.traverse(o=>{if(!f&&o.userData.kiOrbDev?.placementId===KAME_PLACEMENT)f=o.userData.kiOrbDev});return f},
   /** The giant orb loaded with ?giant (its development hooks), and the lab's grab for any item's grab id. */
   giant:()=>{let f:any=null;scene.traverse(o=>{if(!f&&o.userData.giantDev?.placementId===GIANT_PLACEMENT)f=o.userData.giantDev});return f},
   labGrab:grab,
   kiLink:()=>{const l=(scene.userData as any)['xriftKiLink:v1'];return l?[...l.recs.values()].map((r:any)=>({...r,pos:[...r.pos],dir:[...r.dir],at:[...r.at]})):[]},
   sent:()=>bus?.sent.map(x=>({...x}))??[],
   lab,view(p:number[],t:number[]){pin.position.fromArray(p);pin.target.fromArray(t);pin.active=true},unpin(){pin.active=false},
   scene,camera,gl,
   /** Step the item clock by dt and render one frame without requestAnimationFrame (works in a hidden tab). */
   step(dt:number,n=1){for(let i=0;i<n;i++){find()?.clock.advance(dt);advanceLoop(performance.now())}return find()?.report()},
  }
  return()=>{delete (window as any).__volley}
 },[scene,camera,gl,bus,grab,pin,advanceLoop])
 return null
}

/**
 * Load another item's remoteEntry.js the way the XRift host does (the giant orb's lab does the same): the shared
 * modules are this page's own, so both items share one scene and one set of contexts.
 */
const provide=(version:string,module:unknown)=>({[version]:{get:()=>Promise.resolve(()=>module),loaded:true,from:'volley-lab'}})
async function loadRemote(url:string):Promise<ComponentType<{position?:[number,number,number]}>>{
 const scope={react:provide(React.version,React),'react/jsx-runtime':provide(React.version,JsxRuntime),'react-dom':provide(React.version,ReactDOM),'react-dom/client':provide(React.version,ReactDOMClient),
  three:provide(`0.${THREE.REVISION}.0`,THREE),'@react-three/fiber':provide('9.5.0',Fiber),'@react-three/rapier':provide('2.2.0',Rapier),'@xrift/world-components':provide('0.64.0',WorldComponents)}
 const c=await import(/* @vite-ignore */ url)
 await c.init(scope)
 const m=(await c.get('./Item'))()
 return m.Item??m.default
}
function RemoteItem({url,placement,pos,tag}:{url:string;placement:string;pos:[number,number,number];tag:string}){
 const [C,setC]=useState<ComponentType<{position?:[number,number,number]}>|null>(null)
 useEffect(()=>{let live=true;loadRemote(url).then(X=>{if(live)setC(()=>X)},e=>{console.error(`[${tag}] load failed`,e);(window as any)[`__${tag}Error`]=String(e)});return()=>{live=false}},[url,tag])
 if(!C)return null
 return <Suspense fallback={null}><ItemProvider id={placement} placedBy={null}><C position={pos}/></ItemProvider></Suspense>
}

function LabApp(){
 const bus=useMemo(createDevEvents,[]),grab=useMemo(createLabGrab,[])
 const pin=useMemo<Pin>(()=>({position:CAM?.position??new Vector3(2.1,1.9,2.6),target:CAM?.target??new Vector3(-.4,1.1,-4),active:!FP}),[])
 const users=useMemo<UsersContextValue>(()=>({
  localUser:{id:lab.local.id,displayName:lab.local.displayName,avatarUrl:null,isGuest:false},
  remoteUsers:lab.remotes.map(r=>({id:r.id,displayName:r.displayName,avatarUrl:null,isGuest:false})),
  getLocalMovement:()=>toMovement(lab.local),
  getMovement:id=>{const r=lab.remotes.find(r=>r.id===id);return r?toMovement(r):undefined},
  getLocalAvatarHeight:()=>({height:lab.local.eye+.13,eyeHeight:lab.local.eye}),
  getAvatarHeight:id=>{const r=lab.remotes.find(r=>r.id===id);return r?{height:r.eye+.13,eyeHeight:r.eye}:undefined},
 }),[])
 const viewpoint=useMemo<ViewpointContextValue>(()=>({viewpoint:FP?'first-person':'third-person',getViewpoint:()=>FP?'first-person':'third-person'}),[])
 const movementOf=(userId:string|null)=>{const u=userId?lab.remotes.find(r=>r.id===userId):lab.local;return u?{movement:toMovement(u),eyeHeight:u.eye}:null}
 return <main className="stage">
  <XRiftProvider baseUrl="/" usersImplementation={users} instanceEventImplementation={bus.impl} grabbableImplementation={grab.contextValue} viewpointImplementation={viewpoint}>
   <Canvas camera={{position:[2.1,1.9,2.6],fov:50,near:.05,far:400}} dpr={[1,2]}>
    <Scenery/>
    <LabAvatars/>
    <Suspense fallback={null}><ItemProvider id={PLACEMENT} placedBy={null}><Item position={ITEM_POS}/></ItemProvider></Suspense>
    <LabHeldDriver grab={grab} movementOf={movementOf}/>
    {KAME&&<RemoteItem url={__KAME_REMOTE__} placement={KAME_PLACEMENT} pos={KAME_POS} tag='kame'/>}
    {/* The giant orb probes the ground through the host's physics world (the host always has one). */}
    {GIANT&&<Suspense fallback={null}><Physics><RigidBody type='fixed'><CuboidCollider args={[60,.05,60]} position={[0,-.05,0]}/></RigidBody><RemoteItem url={__GIANT_REMOTE__} placement={GIANT_PLACEMENT} pos={GIANT_POS} tag='giant'/></Physics></Suspense>}
    {FP?<FirstPersonCam/>:<CameraPin pin={pin}/>}
    <Readback bus={bus} grab={grab} pin={pin}/>
   </Canvas>
  </XRiftProvider>
  {!CAM&&<aside className="panel" onPointerDown={e=>e.stopPropagation()}>
   <strong>連弾気弾・検証ラボ</strong>
   <p>持ってから Z＝左手・X＝右手。同時で締め。</p>
   <div className="row"><button onClick={()=>grab.grab(grabIdFor(PLACEMENT))}>持つ</button><button onClick={()=>grab.release()}>置く</button></div>
   <div className="row"><button onMouseDown={()=>{(window as any).__volley.find()?.unlockAudio();grab.useStart()}} onMouseUp={()=>grab.useEnd()}>使う（自動で左右）</button></div>
   <div className="row"><button onClick={()=>{(window as any).__volley.find()?.unlockAudio();(window as any).__volley.auto()}}>おまかせ</button></div>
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
    <SDKItem placementId={PLACEMENT} itemId={SDK_ITEM_ID} position={[0,0,-1.5]}/>
    {CAM&&<CameraPin pin={pin}/>}
    <Readback bus={null} grab={null} pin={pin}/>
   </DevEnvironment>
  </XRiftProvider>
  {!CAM&&<div className="hint">持つ・使うは <a href="?lab">?lab</a> で確認（公式 DevEnvironment）。</div>}
 </main>
}

createRoot(document.getElementById('root')!).render(<StrictMode>{LAB?<LabApp/>:<SdkApp/>}</StrictMode>)
