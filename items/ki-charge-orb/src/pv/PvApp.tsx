// PV page (/?pv&vrm=<absolute path>), development only. The real item on a local VRM stand-in, rendered
// deterministically: frameloop "never", and window.__pv.render(t) (1) steps the item's clock to t,
// (2) performs the scripted presses due by t, (3) places the camera and (4) draws one frame.
// scripts/render-pv.mjs screenshots every frame; the per-frame info it returns drives scripts/pv-audio.mjs.
import {Suspense,useEffect,useMemo,useRef,useState,type CSSProperties} from 'react'
import {flushSync as flushDom} from 'react-dom'
import {advance,Canvas,flushSync as flushScene,useFrame,useThree} from '@react-three/fiber'
import {ItemProvider,XRiftProvider,type InstanceEventContextValue,type PlayerMovement,type UsersContextValue,type ViewpointContextValue} from '@xrift/world-components'
import {Object3D,PerspectiveCamera,Quaternion,Vector3} from 'three'
import {Item} from '../Item'
import {grabIdFor} from '../orb/channel.mjs'
import {createLabGrab,LabHeldDriver,type LabGrab} from '../dev/lab-grab'
import {DevVrmAvatar,type DevPerson} from '../dev/vrm-avatar'
import {ACTIONS,AIM,ITEM_AT,PV_DURATION,PV_FPS,cameraAt,captionsAt} from './script'
import {PvStage} from './PvStage'

const PLACEMENT='ki-orb-pv'
const params=new URLSearchParams(location.search)
const VRM=params.get('vrm'),FORMAT=params.get('format')==='vertical'?'vertical':'wide'
/** The avatar (feet at the origin, facing -Z). eye: measured from the VRM once it loads. */
const me:DevPerson&{eye:number}={id:'pv-me',position:{x:0,y:0,z:0},yaw:0,eye:1.0}
const toMovement=():PlayerMovement=>({position:{...me.position},direction:{x:0,z:0},horizontalSpeed:0,verticalSpeed:0,rotation:{yaw:me.yaw,pitch:0},isGrounded:true,isJumping:false,isInVR:false})

interface PvInfo{t:number;clock:number;shot:number;camera:{position:number[];quaternion:number[]};report:unknown;actionsDone:string[]}
declare global{interface Window{__pv?:{ready:boolean;duration:number;fps:number;render:(t:number)=>Promise<PvInfo>}}}

/** The orb held at the avatar's right hand (where the PV wants it), instead of 1.2 m before the eyes. */
function PvHeld({grab}:{grab:LabGrab}){
 const scene=useThree(s=>s.scene)
 const hand=useRef<Object3D|null>(null)
 const poseOf=useMemo(()=>(_userId:string|null,out:Vector3)=>{
  if(!hand.current)scene.traverse(o=>{if(!hand.current&&(o as {isBone?:boolean}).isBone&&/^(handR|RightHand|J_Bip_R_Hand|Character1_RightHand|hand_r)$/i.test(o.name))hand.current=o})
  if(hand.current){hand.current.getWorldPosition(out);out.x+=.05;out.y+=.1;out.z-=.12}else out.set(.3,.55,-.25)
  return true
 },[scene])
 return <LabHeldDriver grab={grab} movementOf={()=>null} poseOf={poseOf}/>
}

function PvDriver({grab,time,setCaptions}:{grab:LabGrab;time:{t:number};setCaptions:(t:number)=>void}){
 const {scene,camera,gl}=useThree()
 useEffect(()=>{
  const find=()=>{let f:any=null;scene.traverse(o=>{if(!f&&o.userData.kiOrbDev?.placementId===PLACEMENT)f=o.userData.kiOrbDev});return f}
  const done=new Set<number>()
  let base:number|null=null
  const cam=camera as PerspectiveCamera,q=new Quaternion()
  const render=async(t:number)=>{
   const dev=find()
   if(dev){
    // 1. The item's clock follows the PV time exactly (frozen, stepped).
    if(base===null){dev.clock.freeze();base=dev.clock.now();dev.setAim(AIM)}
    const target=(base??0)+t,dt=target-dev.clock.now()
    if(dt>0)dev.clock.advance(dt)
    // 2. Presses due by t (at the frame they fall in).
    ACTIONS.forEach((a,i)=>{
     if(done.has(i)||a.at>t)return
     done.add(i)
     // The 3D tree has its own reconciler: flush its updates (the held ghost, the item's state) now.
     flushScene(()=>{if(a.do==='grab')grab.grab(grabIdFor(PLACEMENT));else if(a.do==='useStart')grab.useStart();else grab.useEnd()})
    })
   }
   // Captions are DOM (react-dom); let both trees settle before drawing.
   flushDom(()=>setCaptions(t))
   await new Promise(r=>setTimeout(r,0))
   time.t=t
   // 3-4. Camera and one frame (the R3F clock is the PV time too).
   const c=cameraAt(t,FORMAT)
   cam.position.fromArray(c.position);cam.fov=c.fov;cam.updateProjectionMatrix();cam.lookAt(new Vector3().fromArray(c.target));cam.updateMatrixWorld()
   advance(t)
   return {t,clock:dev?.clock.now()-(base??0),shot:c.shot,camera:{position:cam.position.toArray(),quaternion:cam.getWorldQuaternion(q).toArray()},report:dev?.report()??null,actionsDone:[...done].map(i=>ACTIONS[i].do+'@'+ACTIONS[i].at)}
  }
  window.__pv={ready:false,duration:PV_DURATION,fps:PV_FPS,render}
  // Ready once the item and the avatar are in the scene.
  let alive=true
  const poll=()=>{if(!alive)return;let avatar=false;scene.traverse(o=>{if(o.name.startsWith('dev-vrm-'))avatar=true});if(find()&&(avatar||!VRM)){window.__pv!.ready=true;return}advance(0);setTimeout(poll,200)}
  poll()
  return()=>{alive=false;delete window.__pv}
 },[scene,camera,gl,grab,time,setCaptions])
 // The camera is placed by render(); this callback only draws (priority 1 = this renders).
 useFrame(({gl,scene,camera})=>{gl.render(scene,camera)},1)
 return null
}

const V=FORMAT==='vertical'
// Sizes follow the shorter side, so the 9:16 video keeps the same proportions as the 16:9 one.
const u=(n:number)=>`${n}vmin`
const captionStyle=(opacity:number,title:boolean):CSSProperties=>title
 ?{position:'absolute',left:0,right:0,top:V?'11%':'13%',textAlign:'center',opacity,color:'#fff',fontFamily:'"Yu Gothic UI","Yu Gothic","Meiryo",sans-serif',pointerEvents:'none'}
 :{position:'absolute',left:V?0:'6%',right:V?0:undefined,textAlign:V?'center':undefined,bottom:V?'14%':'9%',opacity,color:'#fff',fontFamily:'"Yu Gothic UI","Yu Gothic","Meiryo",sans-serif',fontSize:u(V?5.2:3.1),fontWeight:600,letterSpacing:'.08em',textShadow:`0 0 ${u(1.2)} rgba(60,170,255,.85),0 ${u(.2)} ${u(.6)} rgba(0,0,0,.8)`,pointerEvents:'none'}

export function PvApp(){
 const grab=useMemo(createLabGrab,[]),time=useMemo(()=>({t:0}),[])
 const [t,setT]=useState(0)
 const events=useMemo<InstanceEventContextValue>(()=>({subscribe:()=>()=>{},emit:()=>{}}),[])
 const users=useMemo<UsersContextValue>(()=>({
  localUser:{id:me.id,displayName:'toMo',avatarUrl:null,isGuest:false},remoteUsers:[],
  getLocalMovement:toMovement,getMovement:()=>undefined,
  getLocalAvatarHeight:()=>({height:me.eye+.13,eyeHeight:me.eye}),getAvatarHeight:()=>undefined,
 }),[])
 const viewpoint=useMemo<ViewpointContextValue>(()=>({viewpoint:'third-person',getViewpoint:()=>'third-person'}),[])
 const captions=captionsAt(t)
 return <main className="stage" style={{background:'#000'}}>
  <XRiftProvider baseUrl="/" usersImplementation={users} instanceEventImplementation={events} grabbableImplementation={grab.contextValue} viewpointImplementation={viewpoint}>
   <Canvas frameloop="never" dpr={1} gl={{preserveDrawingBuffer:true,antialias:true}} camera={{position:[2,1,2],fov:40,near:.03,far:900}}>
    <PvStage time={time}/>
    {VRM&&<DevVrmAvatar person={me} path={VRM} remote={false}/>}
    <Suspense fallback={null}><ItemProvider id={PLACEMENT} placedBy={null}><Item position={ITEM_AT}/></ItemProvider></Suspense>
    <PvHeld grab={grab}/>
    <PvDriver grab={grab} time={time} setCaptions={setT}/>
   </Canvas>
  </XRiftProvider>
  {captions.map(c=>c.opacity>0&&(c.kind==='title'
   ?<div key={c.text} style={captionStyle(c.opacity,true)}>
     <div style={{fontSize:u(V?11.5:9.5),fontWeight:800,letterSpacing:'.12em',textShadow:`0 0 ${u(2.5)} rgba(70,180,255,.95),0 0 ${u(6)} rgba(40,120,255,.6),0 ${u(.3)} ${u(.8)} rgba(0,0,0,.7)`}}>{c.text}</div>
     <div style={{marginTop:u(1.6),fontSize:u(V?4.4:2.9),fontWeight:600,letterSpacing:'.3em',opacity:.92,textShadow:`0 ${u(.2)} ${u(.6)} rgba(0,0,0,.8)`}}>持って、溜めて、放つ。</div>
     <div style={{marginTop:u(V?4:5),fontSize:u(V?3.4:2.2),letterSpacing:'.25em',opacity:.8,textShadow:`0 ${u(.2)} ${u(.6)} rgba(0,0,0,.8)`}}>XRift マーケットプレイス</div>
    </div>
   :<div key={c.text} style={captionStyle(c.opacity,false)}>{c.text}</div>))}
 </main>
}
