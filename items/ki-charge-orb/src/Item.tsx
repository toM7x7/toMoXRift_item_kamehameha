import {Suspense,createContext,useCallback,useContext,useEffect,useMemo,useRef,useState,useSyncExternalStore,type ReactNode,type RefObject} from 'react'
import {useFrame,useThree} from '@react-three/fiber'
import {Grabbable,GrabbableContext,InstanceEventContext,Interactable,ViewpointContext,createDefaultGrabbableImplementation,useItem,usePlacementState,useUsers,useXRift,type GrabUseEvent,type GrabbableContextValue,type InstanceEventContextValue,type PlayerMovement,type ViewpointContextValue} from '@xrift/world-components'
import {Group,Vector3,type Camera,type Object3D,type PerspectiveCamera,type Scene} from 'three'
import {createActionBook} from './orb/actions.mjs'
import {anchorKind,anchorWeight,avatarPoint,lerpVec,pcBeamOrigin,phaseAnchor,rotateYaw,validVec,vrAimDir,vrHandsMidpoint,type AnchorKind} from './orb/anchors.mjs'
import {channelFor,createRateGate,grabIdFor,interactIdFor,makeAim,makeClash,makeHold,makePush,readEvent} from './orb/channel.mjs'
import {CLASH_SEND_S,clashHubOf,clashStanding,clashedHead,type Clash,type ClashStanding,MASH_WINDOW_S,RUSH_HOLD_S,RUSH_SPEED,holdUntil,powerOf} from './orb/clash.mjs'
import {createThrustDetector} from './orb/thrust.mjs'
import {createClashVisual,type ClashVisual} from './vfx/clash-visual'
import {canSteer,createAimSender,followWeight,followYaw,stepAim} from './orb/steer.mjs'
import {createVrStance,vrHandsWorld,vrIntentDir,type VrStance,type VrStanceResult} from './orb/vr-stance.mjs'
import {createAimGuide,type AimGuide} from './vfx/aim-guide'
import {HOLD_REFRESH_S,createHolderBook,nearestPlayer} from './orb/holder.mjs'
import {createOrbClock,type OrbClock} from './orb/clock.mjs'
import {createLocalController} from './orb/controller.mjs'
import {dropKi,kiLinkOf,readKi,wallNow,writeKi} from './link/ki-link.mjs'
import {dropRec,entersNullify,isNullified,linkOf,writeRec} from './link/tomo-link.mjs'
import {INFUSE_MAX,beamLook,canInfuse,fizzleLook,heldForCharge,infuse,infuseLook,orbLook,poseClock,stageOf,type BeamLook,type InfuseLook,type FizzleLook,type OrbAction,type OrbLook,type PoseClock} from './orb/timeline.mjs'
import {createPoseBridge,type PoseActor,type PoseBridge} from './pose-bridge'
import {KiAudio} from './audio/ki-audio'
import {findAvatarParts,measureAvatarHue,type AvatarHue} from './avatar-color'
import {DEFAULT_PALETTE,paletteForHue,type Palette} from './vfx/palette'
import type {CueId} from './audio/cues.mjs'
import {createAuraVisual,type AuraVisual} from './vfx/aura-visual'
import {createBeamVisual,type BeamVisual} from './vfx/beam-visual'
import {breathe,createOrbVisual,PALETTE,type OrbFrame,type OrbVisual} from './vfx/orb-visual'
import {beamPartsFromGltf,createOrbGltfLayers,loadOrbGltf} from './vfx/gltf-layers'
import type {GLTF} from 'three/addons/loaders/GLTFLoader.js'

export interface ItemProps{
 position?:[number,number,number]
 rotation?:[number,number,number]
 scale?:number
}

/** The orb floats at chest height above the item origin, so it is easy to aim at and grab. */
const ORB_HEIGHT=1.1
const REST_TRANSFORM={position:{x:0,y:ORB_HEIGHT,z:0},rotation:{x:0,y:0,z:0}}
/** Grab / interact hit sphere (the visual is 0.12 m; a little larger, not enough to eat neighbours). */
const HIT_RADIUS=.2
const AUTO_TEXT='気を練って放つ（おまかせ）'
/** The platform ghost counts as "where it is held" while it reported within this time (item clock: real time in production, stepped in captures). */
const GHOST_FRESH_S=.25
/** Avatar-relative estimate of a held orb at the right hand when the skeleton cannot be read (1.5 m eye units). */
const HAND_FALLBACK={right:.24,up:.86,forward:.22}
const BEAM_SLOTS=3
/** Aura level while charging below stage 3 (× charge): stands in for the light the orb no longer casts. */
const CHARGE_GLOW=.35
const IDLE_LOOK:OrbLook=orbLook(null)

// Older hosts may lack some contexts; fall back to inert ones instead of crashing.
const GrabCtx=GrabbableContext??createContext<GrabbableContextValue>(createDefaultGrabbableImplementation())
const EventCtx=InstanceEventContext??createContext<InstanceEventContextValue|null>(null)
const ViewCtx=ViewpointContext??createContext<ViewpointContextValue|null>(null)
const GrabbableSafe=Grabbable??(({children}:{children:ReactNode})=><group position={[0,ORB_HEIGHT,0]}>{children}</group>)
const noopSubscribe=()=>()=>{}
/**
 * The ki takes the shooter's avatar colour (docs/spec-color.md). Mine is measured on my device (on grab; again when the
 * avatar changes, looked at every RECHECK_S while held) and sent with charge / hold / fire; everyone else's comes from
 * those messages. Once per page, shared by every placed orb (an item may not use browser storage).
 */
const myColor={key:'',hue:null as number|null,checkedAt:-Infinity,last:null as AvatarHue|null}
const hueBook=new Map<string,number|null>()
/** Colours this far apart (deg of hue) can show the winner's colour creeping into the loser's beam; closer ones (and white / silver / black) rely on the shape alone. */
const INVADE_MIN_HUE_DEG=40
const hueGap=(a:number|null|undefined,b:number|null|undefined)=>{
 if(a==null||b==null||a>=360||b>=360)return 0
 const d=Math.abs(a-b)%360;return Math.min(d,360-d)
}
/** VR: a short buzz on the controllers (the holding hand, or both). Haptics are decoration: failures are ignored. */
function buzz(session:XRSession|null|undefined,hand:string|null,intensity:number,ms:number){
 if(!session)return
 for(const src of session.inputSources??[]){
  if(hand&&src.handedness!==hand)continue
  const h=(src.gamepad as {hapticActuators?:{pulse?:(v:number,ms:number)=>unknown}[]}|undefined)?.hapticActuators?.[0]
  try{h?.pulse?.(intensity,ms)}catch{/* not supported */}
 }
}
const RECHECK_S=5
/** Console line only when the value for this tag changed (diagnosing production colour sync without spam). */
const logged=new Map<string,string>()
function logChange(tag:string,msg:string,data:unknown){const j=JSON.stringify(data);if(logged.get(tag)===j)return;logged.set(tag,j);console.info('[ki-charge-orb] '+msg,j)}

/** Shared between the item, the resting orb (Grabbable children) and the platform's ghost. */
interface OrbLink{
 clock:OrbClock
 /** Blender layers (public/ki-orb.glb), once loaded; every orb visual attaches its own clone. */
 gltf:GLTF|null
 frame:OrbFrame
 restPos:Vector3
 restHidden:boolean
 /** Glow colours of whoever has the orb now (owner, else holder); light blue when nobody. */
 palette:Palette
 /**
  * The platform is moving the Grabbable's own body to a holder's hand (world-components ≥0.64: no copy is
  * drawn while held). The resting orb then stands in for the old held copy (renderGhost) and reports where it is.
  */
 bodyHeld:boolean
 /** ...by me. For someone else's grab the body only counts once it has left the resting spot (a platform that
  * does not move it for other people keeps the hold-message fallback at their hand). */
 bodyMine:boolean
 bodyMoved:boolean
 /** World position of the Grabbable's origin while it rests (without the float), to tell when it has been moved. */
 restBase:Vector3
 ghostPos:Vector3
 /** item clock time of the ghost's last report */
 ghostAt:number
 ghostShow:boolean
 /** the ghost hosts a charging action (VR holder): draw this look instead of idle */
 ghostLook:OrbLook|null
 /** world scale of the item (the world-space orb matches the placed size) */
 scale:number
}

export function Item(props:ItemProps){
 return <Suspense fallback={null}><KiOrb {...props}/></Suspense>
}

function KiOrb({position=[0,0,0],rotation=[0,0,0],scale=1}:ItemProps){
 const {id:placementId}=useItem()
 const preview=usePlacementState().mode==='preview'
 const users=useUsers()
 const grab=useContext(GrabCtx)
 const events=useContext(EventCtx)
 const viewpoint=useContext(ViewCtx)
 const scene=useThree(s=>s.scene),get=useThree(s=>s.get)
 const ids=useMemo(()=>({grab:grabIdFor(placementId),channel:channelFor(placementId),auto:interactIdFor(placementId,'auto')}),[placementId])
 const clock=useMemo(()=>createOrbClock(),[])
 const book=useMemo(()=>createActionBook(),[])
 const rate=useMemo(()=>createRateGate(),[])
 // Aim messages come at ≤10/s from one shooter; anything faster is dropped.
 const aimRate=useMemo(()=>createRateGate(40),[]),aimSender=useMemo(()=>createAimSender(),[])
 // Clash pushes come in batches at ≤10/s.
 const pushRate=useMemo(()=>createRateGate(60),[])
 const lastFrameAt=useRef<number|null>(null),steering=useRef<OrbAction|null>(null)
 const link=useMemo<OrbLink>(()=>({clock,frame:{time:0,pixelScale:600},restPos:new Vector3(0,ORB_HEIGHT,0),restHidden:false,palette:DEFAULT_PALETTE,bodyHeld:false,bodyMine:false,bodyMoved:false,restBase:new Vector3(0,ORB_HEIGHT,0),ghostPos:new Vector3(),ghostAt:-Infinity,ghostShow:false,ghostLook:null,scale:1,gltf:null}),[clock])
 const {baseUrl}=useXRift()
 useEffect(()=>{
  let live=true
  loadOrbGltf(`${baseUrl}ki-orb.glb`).then(g=>{if(live)link.gltf=g}).catch(e=>console.warn('[ki-orb] model',e))
  return()=>{live=false}
 },[baseUrl,link])
 const localId=users.localUser?.id??null
 const latest=useRef({users,events,localId,preview,viewpoint,channel:ids.channel})
 latest.current={users,events,localId,preview,viewpoint,channel:ids.channel}
 const root=useRef<Group>(null),placed=useRef<Group>(null),world=useRef<Group>(null)
 const bridgeRef=useRef<PoseBridge|null>(null)
 const visuals=useRef<{orb:OrbVisual;beams:BeamVisual[];aura:AuraVisual;guide:AimGuide;clash:ClashVisual;dressed:boolean}|null>(null)
 // Beam clashes: one hub per screen, shared by every placed orb (found on the scene, so separate orbs meet).
 const hub=useMemo(()=>clashHubOf(scene.userData),[scene])
 const pushes=useRef({pending:0,sentAt:-Infinity})
 const audioRef=useRef<KiAudio|null>(null)
 const stats=useRef({sent:0,received:0,rejected:0})
 const aimOverride=useRef<Vector3|null>(null)
 const [busy,setBusy]=useState(false),busyRef=useRef(false)

 // Per-frame scratch (no allocations in useFrame).
 const scratch=useMemo(()=>({
  actors:new Map<string,PoseActor>(),vr:new Map<string,PlayerMovement['vrTracking']>(),
  cam:new Vector3(),camDir:new Vector3(),anchor:new Vector3(),bridge:new Vector3(),vrMid:new Vector3(),origin:new Vector3(),
  orbPos:new Vector3(),beamOrigin:new Vector3(),gaze:new Vector3(),guideDir:new Vector3(),beamDir:new Vector3(0,0,-1),tmp:new Vector3(),worldScale:new Vector3(),hand:new Vector3(),
  players:[] as {id:string;x:number;z:number}[],
  // VR: two-hand stance per player (where the charging orb is and where it will fly).
  stances:new Map<string,{stance:VrStance;at:number}>(),handL:new Vector3(),handR:new Vector3(),
  stanceIn:{left:null as unknown as Vector3,right:null as unknown as Vector3,feet:null as unknown as Vector3,yaw:0,eyeHeight:1.5,holdPoint:null as Vector3|null},
  ownerId:null as string|null,kind:null as AnchorKind|null,host:'rest' as 'rest'|'ghost'|'world'|'hidden',
  // Reused look objects (orbLook / beamLook / fizzleLook write into them).
  look:orbLook(null),scaledLook:orbLook(null),beamLooks:Array.from({length:BEAM_SLOTS},()=>beamLook(null)),fizzle:fizzleLook(null),
  pub:{userId:'',origin:[0,0,0],dir:[0,0,1],head:0,live:false,stage:1},
  infuseLooks:Array.from({length:BEAM_SLOTS},()=>infuseLook(null,0,0)),standings:Array.from({length:BEAM_SLOTS},()=>({}) as ClashStanding),
  // VR: pushing the hands forward is a press; rings that reach my palms (pushed back) buzz.
  thrust:createThrustDetector(),thrustPt:[0,0,0],thrustDir:[0,0,1],backPh:[0,0],
  fxShown:[] as unknown[],
  /** ki-link に書く 1 件（使い回す）。 */
  kiBalls:[] as any[],
  /** ki-link（C3）：玉に止められた光線の先端（d：撃ち出す点から m、t：時刻、res：決着）。玉が消えたら、そこから伸び直す。 */
  kiCuts:new WeakMap<object,{d:number;t:number;res:string;d0:number;p:number;vel:number}>(),
  kiRec:{id:'',item:'ki-charge-orb',kind:'beam',owner:'',placement:'',shot:'',phase:'beam',pos:[0,0,0],dir:[0,0,-1],len:0,radius:0,speed:0,power:0,push:0,live:true,hue:null} as Record<string,any>,
  /** tomo-link（不活性の場）：判定に使う点と、結界の境界で切れた光線の先端（撃ち出す点から m）。 */
  tlPos:[0,0,0],tlA:[0,0,0],tlB:[0,0,0],tlHit:[0,0,0],nullCuts:new WeakMap<object,number>(),
  tlRec:{id:'',type:'presence',item:'ki-charge-orb',placement:'',pos:[0,0,0],holder:'',abides:['nullify'],state:'idle'} as Record<string,any>,
 }),[])
 // ki-link：外したら自分の記録を消す
 useEffect(()=>()=>{dropKi(kiLinkOf(scene.userData),`ki-charge-orb:${placementId}:`,true)},[scene,placementId])

 /** feet / yaw / VR state of a user this frame (camera fallback when the host gives no movement). */
 const resolveActor=useCallback((userId:string,isLocal:boolean):PoseActor|null=>{
  const u=latest.current.users,{camera,gl}=get()
  let m:PlayerMovement|undefined,eye:number|undefined
  if(isLocal){m=u.getLocalMovement?.();eye=u.getLocalAvatarHeight?.()?.eyeHeight}
  else{m=u.getMovement?.(userId);if(!m)return null;eye=u.getAvatarHeight?.(userId)?.eyeHeight}
  let a=scratch.actors.get(userId)
  if(!a){a={userId,isLocal,isInVR:false,feet:new Vector3(),yaw:0,pitch:0,eyeHeight:1.5};scratch.actors.set(userId,a)}
  a.isLocal=isLocal
  a.eyeHeight=typeof eye==='number'&&eye>.25&&eye<3?eye:1.5 // small mascot avatars see from about 0.5 m
  // Trust the host's movement whenever it gives one (a player may well stand at the spawn origin
  // facing yaw 0). Only without a usable movement, derive feet / yaw from the camera.
  if(isLocal&&(!m||!validVec(m.position))){
   camera.getWorldPosition(scratch.cam);camera.getWorldDirection(scratch.camDir)
   a.feet.set(scratch.cam.x,scratch.cam.y-a.eyeHeight,scratch.cam.z)
   a.yaw=Math.atan2(-scratch.camDir.x,-scratch.camDir.z);a.pitch=Math.asin(Math.max(-1,Math.min(1,scratch.camDir.y)))
  }else if(m&&validVec(m.position)){
   a.feet.set(m.position.x,m.position.y,m.position.z);a.yaw=m.rotation?.yaw??0;a.pitch=m.rotation?.pitch??0
  }
  a.isInVR=isLocal?gl.xr.isPresenting||m?.isInVR===true:m?.isInVR===true
  scratch.vr.set(userId,m?.vrTracking)
  return a
 },[get,scratch])

 /** Measure my avatar's ki colour (throttled; only when the avatar changed). force: ignore the throttle. */
 const refreshMyHue=useCallback((force=false)=>{
  const st=latest.current,real=performance.now()/1000
  if(!st.localId||st.preview||(!force&&real-myColor.checkedAt<RECHECK_S))return myColor.hue
  myColor.checkedAt=real
  const actor=resolveActor(st.localId,true)
  if(!actor){logChange('measure','ki colour not measured:',{why:'no avatar pose (actor) yet'});return myColor.hue}
  const {scene:sc,gl}=get()
  const parts=findAvatarParts(sc,st.localId,true,actor.feet)
  if(!parts){logChange('measure','ki colour not measured:',{why:'avatar meshes not found'});return myColor.hue}
  if(parts.key===myColor.key)return myColor.hue
  const r=measureAvatarHue(parts,gl)
  myColor.key=parts.key;myColor.hue=r.hue;myColor.last=r
  logged.delete('measure')
  console.info('[ki-charge-orb] ki colour from avatar:',JSON.stringify(r))
  return myColor.hue
 },[get,resolveActor])
 /** Glow colours of a user's ki. */
 const paletteOf=useCallback((userId:string|null|undefined)=>!userId?DEFAULT_PALETTE:paletteForHue(userId===latest.current.localId?myColor.hue:hueBook.get(userId)),[])

 /** Where a held orb floats for another player: their tracked right hand (VR), their skeleton's hand, else an estimate. */
 const holderHand=useCallback((a:PoseActor,out:Vector3)=>{
  const r=scratch.vr.get(a.userId)?.rightHand?.position
  if(a.isInVR&&validVec(r)){rotateYaw(r,a.yaw,out);out.x+=a.feet.x;out.y+=a.feet.y;out.z+=a.feet.z;return true}
  if(bridgeRef.current?.getHandPoint(a,out))return true
  avatarPoint(a.feet,a.yaw,a.eyeHeight,HAND_FALLBACK,out)
  return true
 },[scratch])

 /**
  * VR: this player's stance now (hands together → between the hands, aimed from the chest; apart → the holding
  * hand, aimed from its shoulder). Computed once per frame per player; null when not in VR or not tracked.
  */
 const stanceOf=useCallback((a:PoseActor,now:number,holdPoint:Vector3|null):VrStanceResult|null=>{
  if(!a.isInVR||!vrHandsWorld(a.feet,a.yaw,scratch.vr.get(a.userId),scratch.handL,scratch.handR))return null
  let e=scratch.stances.get(a.userId)
  if(!e){e={stance:createVrStance(),at:NaN};scratch.stances.set(a.userId,e)}
  if(e.at!==now){
   // A new charge after a pause starts where the hands are (no glide from an old state).
   if(!(now-e.at<.5))e.stance.reset()
   const i=scratch.stanceIn;i.left=scratch.handL;i.right=scratch.handR;i.feet=a.feet;i.yaw=a.yaw;i.eyeHeight=a.eyeHeight;i.holdPoint=holdPoint
   e.stance.update(i,Number.isFinite(e.at)?Math.min(.1,Math.max(0,now-e.at)):0);e.at=now
  }
  return e.stance.result.valid?e.stance.result:null
 },[scratch])

 /** Origin + direction of the local user's beam at release. */
 const computeFire=(_action:OrbAction,_charge:number)=>{
  const id=latest.current.localId
  const actor=id?resolveActor(id,true):null
  if(!id||!actor)return null
  const {camera}=get(),o=scratch.origin,d=scratch.tmp
  camera.getWorldPosition(scratch.cam);camera.getWorldDirection(scratch.camDir)
  if(actor.isInVR){
   // VR: from the chest through the point between the hands (hands apart: from the shoulder through the holding
   // hand). Without hand tracking data: from the head through the orb, as before.
   const t=clock.now(),vs=stanceOf(actor,t,isMine()&&t-link.ghostAt<GHOST_FRESH_S?link.ghostPos:null)
   // Aim: up / down from the gaze, left / right half hands, half gaze (orb/vr-stance.mjs vrIntentDir).
   if(vs){o.set(vs.point.x,vs.point.y,vs.point.z);if(!vrIntentDir(vs.dir,scratch.camDir,d))d.set(vs.dir.x,vs.dir.y,vs.dir.z)}
   else{
    if(scratch.ownerId===id)o.copy(scratch.orbPos);else pcBeamOrigin(actor.feet,actor.yaw,actor.eyeHeight,o)
    if(!vrAimDir(scratch.cam,o,d)&&!bridgeRef.current?.getPalmForward(id,d))d.copy(scratch.camDir)
   }
  }else{
   // PC / mobile: the chest point in front (where the palms thrust), along the camera.
   pcBeamOrigin(actor.feet,actor.yaw,actor.eyeHeight,o)
   d.copy(scratch.camDir)
  }
  if(import.meta.env.DEV&&aimOverride.current)d.copy(aimOverride.current)
  d.normalize()
  return {origin:[o.x,o.y,o.z],dir:[d.x,d.y,d.z]}
 }
 const fireRef=useRef(computeFire);fireRef.current=computeFire

 /** A press (click / use button / trigger / VR push) while my beam plays: more ki, sent to everyone in batches. */
 function infusePress(id:string,now:number){
  const a=book.get(id)
  if(!a||!canInfuse(a,poseClock(a,now)))return false
  infuse(a,now)
  if(hub.liveClashOf(id))hub.press(id,now)
  pushes.current.pending++
  audioRef.current?.thump(1)
  buzz(get().gl.xr.getSession?.(),null,.25,18)
  return true
 }
 const infuseRef=useRef(infusePress);infuseRef.current=infusePress

 const controller=useMemo(()=>createLocalController({
  book,now:clock.now,
  getLocalId:()=>latest.current.localId,
  emit:payload=>{const s=latest.current;if(s.events){s.events.emit(s.channel,payload);stats.current.sent++}},
  computeFire:(a,c)=>fireRef.current(a,c),
  // Normally measured on grab already; a charge without a grab (おまかせ) measures once here.
  getHue:()=>myColor.key?myColor.hue:refreshMyHue(true),
  isEnabled:()=>!latest.current.preview,
  // In a beam clash every press pushes (sent in batches from the frame loop) instead of starting a charge.
  intercept:()=>{
   const id=latest.current.localId,now=clock.now()
   if(!id)return false
   // While my beam plays, every press pours more ki into it (alone or in a clash, where it also pushes).
   if(infusePress(id,now))return true
   const c=hub.anyClashOf(id)
   if(!c)return false
   // Live: a push. Just over (the burst still playing): swallowed, so mashing on does not start a charge.
   if(!c.result){hub.press(id,now);pushes.current.pending++}
   return true
  },
 }),[book,clock,hub,refreshMyHue])

 // Who holds it, for everyone else (the platform shares that it is held, not by whom, and draws no held
 // copy for other people): the holder announces itself on pick-up, every HOLD_REFRESH_S and on release.
 const holders=useMemo(createHolderBook,[])

 // Holding (mine) and held by anyone (platform ≥0.61 shares it).
 // Platforms with world-components ≥0.64 move the held body itself (and say who holds it per hand with isHeldByMe);
 // older ones hide the body and draw renderGhost instead.
 const bodyFollows=typeof (grab as {isHeldByMe?:unknown}).isHeldByMe==='function'
 const isMine=useCallback(()=>bodyFollows?grab.isHeldByMe(ids.grab):grab.getGrabbedId?.()===ids.grab,[grab,bodyFollows,ids.grab])
 const heldByMe=useSyncExternalStore(grab.subscribeGrabbedId??noopSubscribe,isMine,()=>false)
 const heldAny=useSyncExternalStore(grab.subscribeGrabbedId??noopSubscribe,()=>grab.isHeld?grab.isHeld(ids.grab):grab.getGrabbedId?.()===ids.grab,()=>false)

 // Fallback for hosts without onUseStart: click with pointer lock while holding.
 useEffect(()=>{
  controller.setHeld(heldByMe,get().gl.xr.getSession?.()?.inputSources)
  if(!heldByMe)return
  const down=(e:MouseEvent)=>{controller.mouseDown(e.button,!!document.pointerLockElement)}
  const up=(e:MouseEvent)=>{controller.mouseUp(e.button)}
  window.addEventListener('mousedown',down)
  window.addEventListener('mouseup',up)
  return()=>{window.removeEventListener('mousedown',down);window.removeEventListener('mouseup',up)}
 },[heldByMe,controller,get])

 useEffect(()=>{
  if(!heldByMe||preview)return
  const send=(on:boolean)=>{const s=latest.current;if(s.events){if(on)logChange('tx','ki colour sent (hold):',{c:myColor.hue});s.events.emit(s.channel,makeHold(on,myColor.hue));stats.current.sent++}}
  // Picked up: measure my colour now, so the hold message already carries it.
  refreshMyHue(true)
  send(true)
  const timer=setInterval(()=>send(true),HOLD_REFRESH_S*1000)
  return()=>{clearInterval(timer);send(false)}
 },[heldByMe,preview,refreshMyHue])

 // The platform's use / おまかせ are user gestures: a good moment to start the sound.
 const onUseStart=useCallback((e:GrabUseEvent)=>{audioRef.current?.unlock();controller.useStart('grab',e?.hand)},[controller])
 const onUseEnd=useCallback(()=>{controller.useEnd('grab')},[controller])
 const onAuto=useCallback(()=>{audioRef.current?.unlock();controller.auto()},[controller])
 const renderGhost=useCallback(()=><GhostProbe link={link}/>,[link])

 // Everyone else's charge / fire / cancel, timed by arrival. The sender renders its own.
 useEffect(()=>{
  if(!events||preview)return
  return events.subscribe(ids.channel,data=>{
   const e=readEvent(data)
   if(!e){stats.current.rejected++;return}
   if(e.senderId===latest.current.localId)return
   stats.current.received++
   if(e.t==='charge'||e.t==='hold'||e.t==='fire'){
    logChange('rx:'+e.senderId,'ki colour received:',{from:e.senderId.slice(0,8),c:e.c,raw:(data as {payload?:{c?:unknown}})?.payload?.c??null})
    if(e.c!==null||!hueBook.has(e.senderId))hueBook.set(e.senderId,e.c)
   }
   const now=clock.now()
   if(e.t==='hold'){holders.event(e.senderId,e.on);if(e.on)book.seen(e.senderId,now);return}
   if(e.t==='charge'){holders.charge(e.senderId);if(rate.allow(e.senderId,performance.now()))book.begin(e.senderId,now)}
   else if(e.t==='fire')book.release(e.senderId,now,{charge:e.charge,origin:e.origin,dir:e.dir})
   else if(e.t==='aim'){if(aimRate.allow(e.senderId,performance.now()))book.aim(e.senderId,e.dir)}
   else if(e.t==='push'){
    if(pushRate.allow(e.senderId,performance.now())){
     if(hub.liveClashOf(e.senderId))hub.press(e.senderId,now,e.n)
     // Their beam swells and lasts longer here too.
     const a=book.get(e.senderId)
     if(a&&canInfuse(a,poseClock(a,now))){infuse(a,now,e.n);audioRef.current?.thump(.6)}
    }
   }
   else if(e.t==='clash')hub.referee(e.senderId,e.foe,e.p,e.r,now)
   else book.cancel(e.senderId,now)
  })
 },[events,preview,ids.channel,book,clock,rate,aimRate,pushRate,holders,hub])

 useEffect(()=>{
  const bridge=createPoseBridge(scene,clock.now)
  bridgeRef.current=bridge
  return()=>{for(const a of book.actions())bridge.release(a.userId);bridge.dispose();bridgeRef.current=null}
 },[scene,book,clock])

 // World-space visuals (the held / charging orb, beams, the aura at the feet), created in an effect for StrictMode.
 // No light: adding one per placed orb made three.js recompile every lit material in the world (seconds of freeze
 // whenever an orb was placed, removed or loaded) and lit every surface once more per orb. The glow is drawn instead.
 useEffect(()=>{
  const g=world.current
  if(!g)return
  const orb=createOrbVisual();orb.root.visible=false;g.add(orb.root)
  const beams=Array.from({length:BEAM_SLOTS},()=>{const b=createBeamVisual();g.add(b.root);return b})
  const aura=createAuraVisual();g.add(aura.root)
  const guide=createAimGuide(PALETTE.pale);g.add(guide.root)
  const clash=createClashVisual();g.add(clash.root)
  visuals.current={orb,beams,aura,guide,clash,dressed:false}
  // Compile every program now (the burst / arcs / aura parts are hidden until a stage crossing,
  // and a first-use compile would stall right at that moment). Programs are shared by source,
  // so the resting orb and the ghost reuse them.
  prewarm(get,g)
  return()=>{g.remove(orb.root,aura.root,guide.root,clash.root,...beams.map(b=>b.root));orb.dispose();beams.forEach(b=>b.dispose());aura.dispose();guide.dispose();clash.dispose();visuals.current=null}
 },[])

 // Sound (positional, per placed orb). Created in an effect for StrictMode; silent until a user
 // gesture, and never for the copy being placed (preview).
 useEffect(()=>{
  if(preview)return
  const audio=new KiAudio(baseUrl)
  audioRef.current=audio
  return()=>{audio.dispose();if(audioRef.current===audio)audioRef.current=null}
 },[baseUrl,preview])

 // Leaving mid-charge: everyone sees a fizzle.
 useEffect(()=>()=>{controller.cancel()},[controller])
 useEffect(()=>()=>dropRec(linkOf(scene.userData),`ki-charge-orb:${placementId}:presence`),[scene,placementId])
 // This orb's beams leave the clash hub with it.
 useEffect(()=>()=>{hub.forget([...book.actions(),...book.trail()])},[hub,book])

 const isPresent=useCallback((userId:string)=>userId===latest.current.localId||!!latest.current.users.getMovement?.(userId),[])
 const report=useRef<Record<string,unknown>>({}),lastReport=useRef(0)
 /** This placed orb plays the action (its own book: current or still finishing). */
 const owns=useCallback((a:OrbAction)=>book.get(a.userId)===a||book.trail().includes(a),[book])
 /** Clash messages of the local player: batched pushes, and (as the referee) the clash point and result. */
 const sendClash=(now:number,real:number)=>{
  const st=latest.current,id=st.localId,p=pushes.current
  if(!id||!st.events||st.preview){p.pending=0;return}
  const myA=book.get(id)
  if(p.pending>0&&!hub.liveClashOf(id)&&!(myA&&canInfuse(myA,poseClock(myA,now))))p.pending=0
  if(p.pending>0&&real-p.sentAt>=.1){const n=Math.min(3,p.pending);p.pending-=n;p.sentAt=real;st.events.emit(st.channel,makePush(n));stats.current.sent++}
  for(const c of hub.clashes() as (Clash&{finalSent?:boolean})[]){
   if(c.a!==id||c.finalSent||!owns(c.actionA))continue
   const r=c.result==='a'?'win':c.result==='b'?'lose':c.result==='draw'?'draw':'on'
   if(r==='on'&&now-c.sentAt<CLASH_SEND_S)continue
   c.sentAt=now;if(r!=='on')c.finalSent=true
   const msg=makeClash(c.b,c.p,r)
   if(msg){st.events.emit(st.channel,msg);stats.current.sent++}
  }
 }

 useFrame(state=>{
  const now=clock.now(),real=performance.now()/1000
  const st=latest.current,bridge=bridgeRef.current,vis=visuals.current,s=scratch
  if(vis&&!vis.dressed&&link.gltf){vis.dressed=true;const l=createOrbGltfLayers(link.gltf);if(l)vis.orb.attach(l);const parts=beamPartsFromGltf(link.gltf);vis.beams.forEach(b=>b.attach(parts));if(world.current)prewarm(get,world.current)}
  // World space: cancel whatever transform the host puts around the item.
  const w=world.current
  if(w?.parent){w.parent.updateWorldMatrix(true,false);w.matrix.copy(w.parent.matrixWorld).invert();w.matrixWorldNeedsUpdate=true}
  if(placed.current){placed.current.getWorldScale(s.worldScale);link.scale=s.worldScale.x}
  const cam=state.camera as PerspectiveCamera
  link.frame.time=now
  link.frame.pixelScale=state.size.height*state.gl.getPixelRatio()/(2*Math.tan(((cam.fov??60)*Math.PI/180)/2))

  // Input fallbacks and timers.
  const session=state.gl.xr.getSession?.()
  const mine=isMine()
  controller.setHeld(mine,session?.inputSources)
  if(session)controller.xrPoll(session.inputSources)
  controller.tick()

  // My ki colour: re-measured while I hold it, when my avatar has changed.
  if(mine)refreshMyHue()
  // Beam clashes (once per frame for all placed orbs; the frame's clock stamp is the same for every orb).
  hub.step(now,st.localId,state.clock.elapsedTime)
  sendClash(now,real)
  for(const uid of book.prune(now,isPresent)){bridge?.release(uid);s.actors.delete(uid);s.vr.delete(uid);s.stances.delete(uid)}
  // Steering: while my beam plays it follows my view (VR: head → hands); others follow my 'aim' messages.
  const dt=lastFrameAt.current==null?0:Math.min(.1,Math.max(0,now-lastFrameAt.current));lastFrameAt.current=now
  const myAction=st.localId?book.get(st.localId):undefined
  if(myAction&&myAction.outcome==='fire'&&canSteer(poseClock(myAction,now))){
   if(steering.current!==myAction){steering.current=myAction;aimSender.start(myAction.dir,now)}
   const f=fireRef.current(myAction,myAction.charge??1)
   if(f){
    myAction.aim=f.dir
    const payload=aimSender.shouldSend(f.dir,now)?makeAim(f.dir):null
    if(payload&&st.events){st.events.emit(st.channel,payload);stats.current.sent++}
   }
  }
  for(const a of book.actions()){
   const c=poseClock(a,now)
   if(c.done)continue
   if(a.aim&&a.dir&&canSteer(c))stepAim(a.dir,a.aim,dt)
   const actor=resolveActor(a.userId,a.userId===st.localId)
   // The pose faces the way the body faces: through your own eyes that is where you look; in third person (and for
   // other people, whose view we do not know) the avatar's own hips, since the body does not turn with the camera.
   // The body turns with its beam and the head looks along it (in over the thrust, back over the follow-through).
   if(actor&&bridge){
    const ownEyes=actor.isLocal&&(st.viewpoint?.getViewpoint?.()??'first-person')==='first-person'
    const base=ownEyes?actor.yaw:bridge.bodyYaw(actor.userId)??actor.yaw
    const w=a.dir?followWeight(c):0
    bridge.update(actor,c,now,w>0?{bodyYaw:followYaw(base,a.dir!,w),look:{dir:a.dir!,weight:w}}:{bodyYaw:base})
   }
  }

  // Where the orb is.
  const owner=book.orbOwner(now)
  const held=grab.isHeld?grab.isHeld(ids.grab):mine
  link.bodyHeld=bodyFollows&&held;link.bodyMine=mine
  if(!link.bodyHeld)link.bodyMoved=false
  const ghostFresh=now-link.ghostAt<GHOST_FRESH_S
  // Someone else holds it: at their hand (the platform draws nothing for other people's grabs).
  const holderId=holders.update(held&&!mine,()=>{
   s.players.length=0
   for(const u of st.users.remoteUsers??[]){const m=st.users.getMovement?.(u.id);if(m&&validVec(m.position))s.players.push({id:u.id,x:m.position.x,z:m.position.z})}
   return nearestPlayer(s.players,link.restPos.x,link.restPos.z)
  })
  const holderActor=holderId&&!ghostFresh?resolveActor(holderId,false):null
  const atHolder=!!holderActor&&holderHand(holderActor,s.hand)
  let look=IDLE_LOOK,host:typeof s.host=held?(ghostFresh?'ghost':atHolder?'world':'hidden'):'rest',kind:AnchorKind|null=null
  let oc:PoseClock|null=null,ownerActor:PoseActor|null=null,ownerStance:VrStanceResult|null=null
  if(host==='ghost')s.orbPos.copy(link.ghostPos);else if(atHolder)s.orbPos.copy(s.hand);else s.orbPos.copy(link.restPos)
  s.ownerId=owner?.userId??null
  if(owner){
   oc=poseClock(owner,now)
   const isLocal=owner.userId===st.localId,actor=resolveActor(owner.userId,isLocal)
   ownerActor=actor
   look=orbLook(oc,s.look)
   if(actor){
    const bridgeOk=!!bridge?.getHandsCenter(owner.userId,s.bridge)
    // VR: the stance decides. Held one-handed and still charging, the orb stays in the held body (no lag behind
    // the hand); with the hands together it moves between them, and it follows the hands through the beam.
    const vs=stanceOf(actor,now,ghostFresh&&(isLocal?mine:held&&!mine)?link.ghostPos:null)
    if(vs)s.vrMid.set(vs.point.x,vs.point.y,vs.point.z)
    kind=anchorKind({bridge:bridgeOk,isLocal,holding:isLocal&&mine,isInVR:actor.isInVR,ghostFresh,hasVrHands:!!vs})
    if(vs&&!bridgeOk)kind=isLocal&&mine&&ghostFresh&&vs.w<.02&&!oc.fired&&owner.releasedAt==null?'ghost':'vr-hands'
    ownerStance=isLocal&&vs&&owner.releasedAt==null?vs:null
    if(kind==='ghost'){host='ghost';s.orbPos.copy(link.ghostPos)}
    else{
     if(kind==='bridge')s.anchor.copy(s.bridge)
     else if(kind==='vr-hands')s.anchor.copy(s.vrMid)
     else{
      const firstPerson=(st.viewpoint?.getViewpoint?.()??'first-person')==='first-person'
      phaseAnchor(oc,actor.feet,actor.yaw,actor.eyeHeight,owner.origin?s.origin.fromArray(owner.origin):null,s.anchor,{viewAssist:isLocal&&!actor.isInVR&&firstPerson})
     }
     // Home = where the orb comes from / returns to: the holder's ghost, else (someone else holding
     // it) their hand, else the resting spot.
     const fromGhost=ghostFresh&&(isLocal?mine:held&&!mine)
     const fromHand=!fromGhost&&!isLocal&&held&&!mine&&holderHand(actor,s.hand)
     lerpVec(fromGhost?link.ghostPos:fromHand?s.hand:link.restPos,s.anchor,anchorWeight(oc),s.orbPos)
     host='world'
    }
   }
  }
  s.host=host;s.kind=kind
  // tomo-link（不活性の場、link-kit/docs/spec-v0.1.md §5）：結界の中では気が練れない。
  // 溜めはじめも溜めの途中も、溜めている本人の端末が取り消す（取り消しは全員に届き、全員の画面で不発になる）。
  const tl=linkOf(scene.userData)
  const nulled=isNullified(tl,s.orbPos.toArray(s.tlPos))
  if(nulled&&owner&&owner.userId===st.localId&&owner.releasedAt==null)controller.cancel()
  {const P=s.tlRec;P.id=`ki-charge-orb:${placementId}:presence`;P.placement=placementId;s.orbPos.toArray(P.pos)
   P.holder=mine?st.localId??'':holderId??'';P.state=nulled?'nullified':owner?'active':'idle'
   writeRec(tl,P)}
  link.palette=owner?paletteOf(owner.userId):mine?paletteOf(st.localId):held?paletteOf(holderId):DEFAULT_PALETTE
  link.ghostShow=host==='ghost'
  link.ghostLook=owner&&kind==='ghost'?look:null
  link.restHidden=host!=='rest'
  // Sound follows the same clocks (positional: the orb, and each beam).
  const audio=audioRef.current,hearing=!!audio&&audio.beginFrame(state.camera,now)
  if(hearing)audio!.orb(owner,oc,s.orbPos,host!=='hidden',held)
  if(vis){
   vis.orb.root.visible=host==='world'
   vis.orb.setPalette(link.palette);vis.aura.setPalette(link.palette)
   if(host==='world'){
    vis.orb.root.position.copy(s.orbPos)
    let shown=look
    // Small avatars (mascots, eye height under 1.5 m) get a smaller orb, at most down to half, so it does not hide the pose.
    const sizer=ownerActor??holderActor,bodyK=sizer?Math.max(.5,Math.min(1,sizer.eyeHeight/1.5)):1,k=link.scale*bodyK
    if(k!==1){shown=Object.assign(s.scaledLook,look);shown.radius=look.radius*k}
    vis.orb.update(shown,link.frame)
   }
   // The aura at the charger's feet: faint while charging (where the light used to fall), full at stage 3.
   const auraLevel=oc&&(oc.phase==='gather'||oc.phase==='charge')?Math.max(look.aura,CHARGE_GLOW*look.charge):look.aura
   if(ownerActor&&host!=='hidden'&&auraLevel>.002){
    vis.aura.root.position.set(ownerActor.feet.x,ownerActor.feet.y+.015,ownerActor.feet.z)
    vis.aura.update(auraLevel,look.beat,now,ownerActor.eyeHeight/1.5,link.frame.pixelScale)
   }else vis.aura.hide()

   // Beams (and the fizzle puff of the orb's owner).
   let slot=0
   // ki-link: the other items' balls on this screen (C1: one held by a beam stops its head).
   const kiBalls=readKi(kiLinkOf(scene.userData),wallNow(),{kind:'ball',notItem:'ki-charge-orb'},s.kiBalls)
   const show=(a:OrbAction,isOwner:boolean)=>{
    if(slot>=BEAM_SLOTS)return
    const c=poseClock(a,now)
    if(c.done)return
    if(c.fired&&a.origin&&a.dir){
     const b:BeamLook=beamLook(c,s.beamLooks[slot])
     if(!b.active&&b.muzzle.alpha<=.002)return
     // A posed rig keeps the beam on the palms; otherwise the sent origin.
     if(!(bridge?.getHandsCenter(a.userId,s.beamOrigin)&&(c.phase==='thrust'||c.phase==='beam'))){
      // VR: the beam stays on the hands while it plays (they steer it); otherwise the sent origin.
      const act=s.actors.get(a.userId),vs=act?.isInVR&&(c.phase==='thrust'||c.phase==='beam')?stanceOf(act,now,null):null
      if(vs)s.beamOrigin.set(vs.point.x,vs.point.y,vs.point.z);else s.beamOrigin.fromArray(a.origin)
     }
     s.beamDir.fromArray(a.dir).normalize()
     // Tell the clash hub where this beam is; in a clash it aims at the clash point and its head stops there.
     const pub=s.pub;pub.userId=a.userId;s.beamOrigin.toArray(pub.origin);s.beamDir.toArray(pub.dir);pub.head=b.head;pub.live=b.active&&canSteer(c);pub.stage=b.stage
     hub.publish(a,pub,now)
     const k=hub.clashOf(a),pushing=!!k&&!k.clash.result
     let duel:ClashStanding|null=null,invade=0,foe=null
     if(k&&b.active){
      s.tmp.fromArray(k.clash.point).sub(s.beamOrigin)
      if(s.tmp.lengthSq()>1e-6)s.beamDir.copy(s.tmp.normalize())
      const reach=b.head,toPoint=clashedHead(k.clash,k.side,pub.origin,now)
      b.head=Math.min(reach,toPoint)
      if(pushing){
       // The gauge is the beams themselves (spec-beam-v3 H1–H3): thicker / thinner, frayed, rings pushed back,
       // the winner's head pressing in and, near the end, opening to swallow the other beam.
       duel=clashStanding(k.clash,k.side,s.standings[slot])
       const span=Math.hypot(k.clash.originB[0]-k.clash.originA[0],k.clash.originB[1]-k.clash.originA[1],k.clash.originB[2]-k.clash.originA[2])
       // Swallowing reaches past the point, never closer than 1.5 m to the other's palms, at most 2.5 m.
       if(duel.mouth>0)b.head=Math.min(reach,toPoint+duel.mouth*Math.min(2.5,Math.max(0,(1-duel.share)*span-1.5)))
       const foeId=k.side==='a'?k.clash.b:k.clash.a
       const mineHue=a.userId===st.localId?myColor.hue:hueBook.get(a.userId),foeHue=foeId===st.localId?myColor.hue:hueBook.get(foeId)
       if(duel.adv<0&&hueGap(mineHue,foeHue)>=INVADE_MIN_HUE_DEG){invade=-duel.adv*.6*toPoint;foe=paletteOf(foeId).cyan}
       // My palms, pushed back: each ring that arrives buzzes (VR).
       if(a.userId===st.localId&&duel.back>.05)for(let r=0;r<2;r++){
        const ph=(now*duel.backHz+r*.5)%1
        if(ph<s.backPh[r])buzz(state.gl.xr.getSession?.(),null,.3+.5*duel.back,40)
        s.backPh[r]=ph
       }
       // The clash point draws its own star; the heads' impact flares would stack into a white blob there.
       b.impact.alpha*=.25;b.impact.size*=.6
      }
      if(b.tail>=b.head)b.active=false
     }
     // ki-link (C1): a finger giant orb (another item) held by this beam: the head stops where the beam enters it.
     let ballDuel:ClashStanding|null=null
     if(b.active){
      let r=null as any
      for(const x of kiBalls)if(x.by===a.userId){r=x;break}
      const kc=s.kiCuts.get(a)
      if(r){
       let cut=(r.at[0]-s.beamOrigin.x)*s.beamDir.x+(r.at[1]-s.beamOrigin.y)*s.beamDir.y+(r.at[2]-s.beamOrigin.z)*s.beamDir.z
       // C4: the record may be a frame old (the other item draws after this one): carry it on by the ball's speed.
       const late=Math.min(.1,Math.max(0,wallNow()-r.seen))
       if(late>0&&r.speed>0)cut+=r.speed*late*(r.dir[0]*s.beamDir.x+r.dir[1]*s.beamDir.y+r.dir[2]*s.beamDir.z)
       // C3: the ball won, or a draw: this beam lets go now. The beam won: it chases the blown-away ball a little longer.
       // C2: otherwise, while the ball holds it, the beam stays up (the ball's owner ends it after 6 s at most).
       if(r.res==='ball'||r.res==='draw'){if(!a.cut)holdUntil(a,now+.02,true)}
       else holdUntil(a,now+(r.res==='beam'?RUSH_HOLD_S:.4))
       const d=Math.max(0,cut),d0=kc?.d0??d
       // C4: who is winning, shown by the beam itself (as in a beam clash): 0.5 where the ball was caught,
       // 0 at the ball's winning edge, 1 at the beam's: 10 m either way from there, or the palms (ki-giant-orb tugEdges).
       const near=Math.max(1.2,d0-10),far=d0+10
       const p=d<=d0?.5*Math.min(1,Math.max(0,(d-near)/Math.max(.5,d0-near))):.5+.5*Math.min(1,(d-d0)/Math.max(.5,far-d0))
       const dt=kc?now-kc.t:0,vel=kc&&dt>1e-4?kc.vel+((p-kc.p)/dt-kc.vel)*Math.min(1,dt/.25):0
       s.kiCuts.set(a,{d,t:now,res:kc?.res&&kc.res!==''?kc.res:r.res,d0,p,vel})
       if(!r.res&&!k){
        ballDuel=clashStanding({p,vel,result:null} as unknown as Clash,'a',s.standings[slot])
        // My palms, pushed back: each ring that arrives buzzes (VR), as in a beam clash.
        if(a.userId===st.localId&&ballDuel.back>.05)for(let q=0;q<2;q++){
         const ph=(now*ballDuel.backHz+q*.5)%1
         if(ph<s.backPh[q])buzz(state.gl.xr.getSession?.(),null,.3+.5*ballDuel.back,40)
         s.backPh[q]=ph
        }
       }
       if(cut<b.head)b.head=Math.max(0,cut)
      }else if(kc){
       // The ball is gone (blown up, or moved on): the head rushes on from where it stopped instead of jumping.
       // A beam that lost (or drew) stays where it was cut while it lets go.
       const d=kc.res==='ball'||kc.res==='draw'?kc.d:kc.d+RUSH_SPEED*Math.max(0,now-kc.t)
       if(d<b.head)b.head=d;else s.kiCuts.delete(a)
      }
      if(b.tail>=b.head)b.active=false
     }
     // tomo-link（不活性の場、spec-v0.1 §5-2）：光線は結界の境界で止まり、そこで切れる。
     // 見ている端末もそれぞれ同じ帳簿で判定する。いったん切れた光線は、結界が消えても伸び直さない。
     if(b.active||s.nullCuts.has(a)){
      s.beamOrigin.toArray(s.tlA)
      s.tlB[0]=s.tlA[0]+s.beamDir.x*b.head;s.tlB[1]=s.tlA[1]+s.beamDir.y*b.head;s.tlB[2]=s.tlA[2]+s.beamDir.z*b.head
      const hit=isNullified(tl,s.tlA)?s.tlA:entersNullify(tl,s.tlA,s.tlB,undefined,s.tlHit)
      const prev=s.nullCuts.get(a)
      if(hit||prev!==undefined){
       const d=hit?Math.max(0,(hit[0]-s.tlA[0])*s.beamDir.x+(hit[1]-s.tlA[1])*s.beamDir.y+(hit[2]-s.tlA[2])*s.beamDir.z):Infinity
       const at=Math.min(prev??Infinity,d)
       s.nullCuts.set(a,at)
       if(!a.cut)holdUntil(a,now+.02,true)
       if(at<b.head)b.head=at
       if(b.tail>=b.head)b.active=false
      }
     }
     // VR: pushing my hands forward along the beam is a press.
     if(a.userId===st.localId&&(c.phase==='thrust'||c.phase==='beam')){
      const act=s.actors.get(a.userId),vs=act?.isInVR?stanceOf(act,now,null):null
      if(vs){
       s.thrustPt[0]=vs.point.x;s.thrustPt[1]=vs.point.y;s.thrustPt[2]=vs.point.z;s.beamDir.toArray(s.thrustDir)
       if(s.thrust.step(s.thrustPt,s.thrustDir,now))infuseRef.current(a.userId,now)
      }else s.thrust.reset()
     }
     const il=infuseLook(a,now,b.head,s.infuseLooks[slot])
     // ki-link（C0）：この光線をシーンの目印に書く（指先の大玉など別アイテムが読む）。押し合い中なら先端はぶつかった点まで。
     {const R=s.kiRec;R.id=`ki-charge-orb:${placementId}:${slot}`;R.placement=placementId;R.owner=a.userId;R.shot=String(a.startedAt);R.phase='beam'
      s.beamOrigin.toArray(R.pos);s.beamDir.toArray(R.dir);R.len=b.head;R.radius=b.radius;R.speed=0;R.power=a.charge??1;R.push=il.fill/INFUSE_MAX;R.live=pub.live
      // Push force on the shared scale (stage + 0.5 per press a second, the same as a beam clash).
      let mash=0;for(const t of a.presses??[])if(now-t>=0&&now-t<=MASH_WINDOW_S)mash++
      R.force=powerOf(stageOf(a.charge??1),mash/MASH_WINDOW_S)
      const hue=a.userId===st.localId?myColor.hue:hueBook.get(a.userId);R.hue=Number.isFinite(hue)?hue:null
      writeKi(kiLinkOf(scene.userData),R,wallNow())}
     if(import.meta.env.DEV)s.fxShown[slot]={userId:a.userId,head:b.head,radius:b.radius,fill:il.fill,flare:il.flare,presses:il.count,extra:a.extra??0,infused:a.infused??0,cut:!!a.cut,invade,
      duel:duel?{share:duel.share,adv:duel.adv,thick:duel.thick,fray:duel.fray,back:duel.back,dome:duel.dome,mouth:duel.mouth}:null,
      ball:ballDuel?{share:ballDuel.share,adv:ballDuel.adv,thick:ballDuel.thick,fray:ballDuel.fray,back:ballDuel.back,dome:ballDuel.dome}:null}
     vis.beams[slot].setPalette(paletteOf(a.userId))
     // A ball holding the beam: the ball's item draws the meeting point; the beam shows the standing (C4).
     vis.beams[slot++].update({beam:b,fizzle:null,origin:s.beamOrigin,dir:s.beamDir,time:now,clashing:pushing||!!ballDuel,infuse:il,duel:duel??ballDuel,invade,foe})
     if(hearing)audio!.beam(a,c,b,s.beamOrigin,s.beamDir)
    }else if(isOwner&&!c.fired){
     const f:FizzleLook=fizzleLook(c,s.fizzle)
     if(f.active){vis.beams[slot].setPalette(paletteOf(a.userId));vis.beams[slot++].update({beam:null,fizzle:f,origin:s.orbPos,dir:s.beamDir,time:now})}
    }
   }
   for(const a of book.actions())show(a,a===owner)
   for(const a of book.trail())show(a,false)
   for(let i=slot;i<BEAM_SLOTS;i++){vis.beams[i].hide();if(import.meta.env.DEV)s.fxShown[i]=null}
   {const link=kiLinkOf(scene.userData);for(let i=slot;i<BEAM_SLOTS;i++)link.recs.delete(`ki-charge-orb:${placementId}:${i}`)}
   // The clash point is drawn by the orb whose beam is the referee's side (once per screen).
   let drawn:Clash|null=null
   for(const c of hub.clashes())if(owns(c.actionA)){drawn=c;break}
   if(drawn){
    const p=drawn.point,pw=stageOf(drawn.actionA.charge??1)+stageOf(drawn.actionB.charge??1)
    vis.clash.setPalettes(paletteOf(drawn.a),paletteOf(drawn.b))
    vis.clash.update({x:p[0],y:p[1],z:p[2],power:pw,since:now-drawn.startedAt,ended:drawn.result?now-(drawn.endedAt??now):-1,time:now})
   }else vis.clash.hide()
   // VR, while I charge: where it will fly.
   if(ownerStance&&oc){
    // The guide shows where the beam will go (the same aim as computeFire).
    state.camera.getWorldDirection(s.gaze)
    if(!vrIntentDir(ownerStance.dir,s.gaze,s.guideDir))s.guideDir.set(ownerStance.dir.x,ownerStance.dir.y,ownerStance.dir.z)
    vis.guide.setColor(link.palette.pale);vis.guide.update(ownerStance.point,s.guideDir,.3+.7*oc.charge,now)
   }else vis.guide.hide()
  }
  if(hearing)audio!.endFrame()

  const isBusy=!!owner
  if(isBusy!==busyRef.current){busyRef.current=isBusy;setBusy(isBusy)}

  if(import.meta.env.DEV&&real-lastReport.current>.05){
   lastReport.current=real
   report.current={
    placementId,grabId:ids.grab,channel:ids.channel,heldByMe:mine,heldAny:held,busy:isBusy,host,kind,
    orbPos:s.orbPos.toArray(),restPos:link.restPos.toArray(),ghost:{fresh:ghostFresh,pos:link.ghostPos.toArray(),show:link.ghostShow},
    owner:owner&&oc?{userId:owner.userId,auto:!!owner.auto,phase:oc.phase,charge:oc.charge,stage:oc.stage,fired:oc.fired,heldFor:oc.heldFor}:null,
    actions:book.actions().map(a=>({userId:a.userId,startedAt:a.startedAt,releasedAt:a.releasedAt,charge:a.charge,outcome:a.outcome??null,origin:a.origin,dir:a.dir?[...a.dir]:null,aim:a.aim?[...a.aim]:null,phase:poseClock(a,now).phase})),
    stance:(()=>{const r=owner?s.stances.get(owner.userId)?.stance.result:null;return r&&r.valid?{two:r.two,w:r.w,hand:r.hand,point:[r.point.x,r.point.y,r.point.z],dir:[r.dir.x,r.dir.y,r.dir.z]}:null})(),guide:vis?vis.guide.root.visible:false,
    beams:vis?vis.beams.map(b=>b.root.visible):[],look:{...look},aura:vis?vis.aura.root.visible:false,
    beamLook:s.beamLooks[0].active?{stage:s.beamLooks[0].stage,radius:s.beamLooks[0].radius,length:s.beamLooks[0].length,core:s.beamLooks[0].core,sheath:s.beamLooks[0].sheath,impact:{...s.beamLooks[0].impact},muzzle:{...s.beamLooks[0].muzzle},rings:s.beamLooks[0].rings.length}:null,
    kiColor:{mine:myColor.hue,key:myColor.key,last:myColor.last,others:Object.fromEntries(hueBook),orb:link.palette.key},
    clashes:hub.clashes().map(c=>({a:c.a,b:c.b,p:c.p,result:c.result,startedAt:c.startedAt,endedAt:c.endedAt,point:[...c.point],remoteSeen:c.remoteSeen,mine:owns(c.actionA)||owns(c.actionB)})),hubBeams:hub.beamCount(),pending:pushes.current.pending,
    fx:s.fxShown.slice(0,BEAM_SLOTS),
    controller:controller.state,events:st.events?'instance-event':'unavailable',stats:{...stats.current},now,
   }
  }
 })

 // Development hooks (dev.tsx turns them into window.__kiOrb). Not in the item build.
 useEffect(()=>{
  if(!import.meta.env.DEV)return
  const node=root.current
  if(!node)return
  node.userData.kiOrbDev={
   placementId,grabId:ids.grab,channel:ids.channel,clock,
   start:()=>controller.useStart('dev'),
   stop:()=>controller.useEnd('dev'),
   cancel:()=>controller.cancel(),
   auto:()=>controller.auto(),
   /** Charge instantly to `charge` and release. */
   fire:(charge=1)=>{
    if(!controller.useStart('dev'))return null
    const id=latest.current.localId,a=id?book.get(id):undefined
    if(a)a.startedAt=clock.now()-heldForCharge(charge)
    return controller.useEnd('dev')
   },
   setAim:(dir:number[]|null)=>{aimOverride.current=dir?new Vector3().fromArray(dir).normalize():null},
   report:()=>report.current,
   /** ki-link (C0): every record on the scene beacon now (my beams and the other item's balls). */
   kiLink:()=>readKi(kiLinkOf(scene.userData),wallNow(),{}).map((r:any)=>({...r,pos:[...r.pos],dir:[...r.dir],at:[...r.at]})),
   /** Sound: __kiOrb.find().audio.play('fire', 3) / .report() / .unlock() */
   audio:{
    play:(id:CueId,stage?:number)=>audioRef.current?.play(id,stage)??false,
    report:()=>audioRef.current?.report()??null,
    unlock:()=>audioRef.current?.unlock(),
   },
  }
  return()=>{delete node.userData.kiOrbDev}
 },[placementId,ids,clock,controller,book,scene])

 return <group ref={root}>
  <group ref={placed} position={position} rotation={rotation} scale={scale}>
   <GrabbableSafe id={ids.grab} transform={REST_TRANSFORM} enabled={!preview} onUseStart={onUseStart} onUseEnd={onUseEnd} renderGhost={renderGhost}>
    <RestOrb link={link} autoId={ids.auto} enabled={!preview&&!busy&&!heldAny&&!!localId} onAuto={onAuto}/>
   </GrabbableSafe>
  </group>
  <group ref={world} matrixAutoUpdate={false}/>
 </group>
}

/**
 * Compile the programs of `root` ahead of their first use. Synchronous on purpose: compileAsync
 * polls the materials afterwards and throws if they are disposed meanwhile (StrictMode remounts).
 */
function prewarm(get:()=>{gl:{compile?:(o:Object3D,c:Camera,s?:Scene|null)=>unknown};camera:Camera;scene:Scene},root:Object3D){
 try{const {gl,camera,scene}=get();gl.compile?.(root,camera,scene)}catch{/* warming is optional */}
}

function useOrbVisual(holder:RefObject<Group|null>,link:OrbLink){
 const ref=useRef<OrbVisual|null>(null),dressed=useRef(false)
 useEffect(()=>{
  const g=holder.current
  if(!g)return
  const v=createOrbVisual();g.add(v.root);ref.current=v;dressed.current=false
  return()=>{g.remove(v.root);v.dispose();ref.current=null}
 },[holder])
 // Attach the Blender layers once the model has arrived.
 useFrame(()=>{const v=ref.current;if(v&&!dressed.current&&link.gltf){dressed.current=true;const l=createOrbGltfLayers(link.gltf);if(l)v.attach(l)}})
 return ref
}

/**
 * The resting orb: floats and gently bobs (ふよふよ) at the placed / synced spot. The bob group
 * carries both the visual and the grab / interact hit sphere, so they never drift apart.
 */
function RestOrb({link,autoId,enabled,onAuto}:{link:OrbLink;autoId:string;enabled:boolean;onAuto:()=>void}){
 const bob=useRef<Group>(null),holder=useRef<Group>(null)
 const visual=useOrbVisual(holder,link),look=useMemo(()=>({...IDLE_LOOK}),[])
 useFrame(()=>{
  const g=bob.current
  if(!g)return
  const t=link.clock.now()
  // In a hand it rides still; at rest it floats.
  if(link.bodyHeld)g.position.set(0,0,0);else g.position.set(.008*Math.sin(t*.7),.03*Math.sin(t*1.25),.008*Math.cos(t*.55))
  g.rotation.set(0,t*.25,0)
  g.updateWorldMatrix(true,false)
  // Held on a platform that moves the body: this is where it is held (the old ghost's place). The resting
  // spot keeps its last value, so a pick-up can still be matched to the nearest player.
  if(link.bodyHeld){
   g.getWorldPosition(link.ghostPos)
   if(!link.bodyMoved&&link.ghostPos.distanceTo(link.restBase)>.05)link.bodyMoved=true
   if(link.bodyMine||link.bodyMoved)link.ghostAt=t
  }else{g.getWorldPosition(link.restPos);g.parent?.getWorldPosition(link.restBase)}
  const v=visual.current
  if(!v)return
  const asGhost=link.bodyHeld&&(link.bodyMine||link.bodyMoved)
  const show=asGhost?link.ghostShow:!link.restHidden
  v.root.visible=show
  v.setPalette(link.palette)
  if(show)v.update(asGhost&&link.ghostLook?link.ghostLook:breathe(IDLE_LOOK,t,look),link.frame)
 })
 return <group ref={bob}>
  <Interactable id={autoId} interactionText={AUTO_TEXT} enabled={enabled} onInteract={onAuto}>
   <mesh name="ki-orb-hit"><sphereGeometry args={[HIT_RADIUS,24,16]}/><meshBasicMaterial colorWrite={false} depthWrite={false} transparent opacity={0}/></mesh>
  </Interactable>
  <group ref={holder}/>
 </group>
}

/**
 * What the platform draws while the orb is held (renderGhost). It reports its world position
 * (in front of the camera on PC, in the hand in VR) and draws the orb only when the item says
 * the ghost is the best place (held idle, or a VR holder charging).
 */
function GhostProbe({link}:{link:OrbLink}){
 const g=useRef<Group>(null),holder=useRef<Group>(null)
 const visual=useOrbVisual(holder,link),look=useMemo(()=>({...IDLE_LOOK}),[])
 useEffect(()=>()=>{link.ghostAt=-Infinity},[link])
 useFrame(()=>{
  const n=g.current
  if(!n)return
  n.updateWorldMatrix(true,false)
  n.getWorldPosition(link.ghostPos)
  link.ghostAt=link.clock.now()
  const v=visual.current
  if(!v)return
  v.root.visible=link.ghostShow
  v.setPalette(link.palette)
  if(link.ghostShow)v.update(link.ghostLook??breathe(IDLE_LOOK,link.clock.now(),look),link.frame)
 })
 return <group ref={g}><group ref={holder}/></group>
}
