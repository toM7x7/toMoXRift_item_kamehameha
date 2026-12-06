import {Quaternion,Vector3,type Camera,type Object3D,type Scene,type Skeleton,type SkinnedMesh} from 'three'
import {captureBones,prepareRig,restoreBones,type PreparedRig} from './pose-lib/vendor/render-pose.mjs'
import {selectActorRig,type ActorRigSelection} from './pose-lib/adapters/xrift.mjs'
import {authoringRig} from './pose-lib/authoring/rig.mjs'
import {sampleKey} from './pose-lib/authoring/clip.mjs'
import {applyAuthoredPose} from './pose-lib/authoring/solve.mjs'
import {setWorldRotation} from './pose-lib/authoring/math.mjs'
import {worldQuaternionOf} from './pose-lib/world.mjs'
import {THROW_S,WIND_S} from './giant/rules.mjs'
import type {ActionClip,AuthoredPoseMetrics} from './pose-lib/authoring/types.d.mts'
import {sampleGiant} from './giant/sample.mjs'
import clipJson from './pose/giant.v1.json'
/** 帳簿の 1 人分の技（src/giant/book.mjs）。 */
export interface GiantAct{userId:string;startedAt:number;releasedAt:number|null;held:number;cancelledAt:number|null;pressOn:boolean;pressAt:number;ball:{boomAt:number|null}|null}

// The giant-orb pose on the avatars (pose-lib vendored from lab/xrift-avatar-pose-control). For every firing PC/mobile
// user whose skeleton can be found, src/giant/pose.mjs samples the keys and the full-body solver applies them at
// render time (scene.onBeforeRender); the host pose is restored after the outermost render. VR users are not posed:
// their tracked hands do the move. Adapted from the charge orb's pose-bridge (same skeleton search, facing, culling
// and solve rate).
//
// Call contract (src/Item.tsx): update() every frame for each firing user, then the getters; release() once the
// volley is over; dispose() on unmount.

export interface PoseActor { userId: string; isLocal: boolean; isInVR: boolean; feet: Vector3; yaw: number; pitch: number; eyeHeight: number }
export type Side='left'|'right'
export interface GiantBridge {
  /** bodyYaw: the yaw the pose faces (default the actor's own). */
  update(actor: PoseActor, act: GiantAct, nowSec: number, bodyYaw?: number): void
  /** 右手の人差し指の先（world）。姿勢を当てていなければ false。 */
  getTip(userId: string, out: Vector3): boolean
  /**
   * Holding the orb (every frame, for each user: true while they hold it). The ready key goes on the upper body only
   * (the host's legs keep walking), so the arm never shows the host's own grab pose. A volley lays its full-body pose
   * over it and blends in and out from it.
   */
  hold(actor: PoseActor, holding: boolean, bodyYaw?: number): void
  /** The way this user's body faces (from the hips the host animated, smoothed); null before the skeleton is found. */
  bodyYaw(userId: string): number | null
  /** The palm point of a posed hand this frame (world); false when not posed. */
  getPalm(userId: string, side: Side, out: Vector3): boolean
  /** How far each hand is thrust out (0..1) in the last solved pose; null when not posed. */
  extension(userId: string): {left:number;right:number}|null
  /** In front of this user's hand bone (world), posed or not; false if unreadable or in VR. */
  getHandPoint(actor: PoseActor, side: Side, out: Vector3): boolean
  release(userId: string): void
  dispose(): void
}
const clip=clipJson as unknown as ActionClip
const RESCAN_S=.5,HAND_AHEAD=.1
/** Holding: the ready pose blends in / out over these (s). */
const HOLD_IN_S=.25,HOLD_OUT_S=.3
const inOutSine=(u:number)=>-(Math.cos(Math.PI*Math.min(1,Math.max(0,u)))-1)/2
/** The head stays within this yaw of the chest (a third-person host head can look behind the body). */
const HEAD_YAW_LIMIT_DEG=75
/** How far the palm orb floats off the palm along its normal (m, for a 0.95 m hip height). */
const ORB_LIFT_M=.05
/** 手のひらの中心から人差し指の先まで（m、腰 0.95 m の体）。 */
const TIP_M=.15
const tipA=new Vector3(),UP=new Vector3(0,1,0),headingQ=new Quaternion(),handQ=new Quaternion()
const sA=new Vector3(),sB=new Vector3(),sD=new Vector3(),sQ=new Quaternion(),sW=new Quaternion(),sI=new Quaternion(),sR=new Quaternion()
/**
 * 人差し指をまっすぐ立てる。指の曲げは「そのアバターの基本の手の形」からの差で当たるので、基本の手がゆるく曲がった
 * アバターでは「曲げ 0」でも曲がったまま残る。そこで、手首→人差し指の付け根の線にそって、付け根から先まで向きをそろえる。
 */
function straightenIndex(hand:Object3D|undefined,bones:Object3D[],weight:number){
 if(!hand||bones.length<2||weight<=0)return
 hand.updateWorldMatrix(true,false);bones[0].updateWorldMatrix(true,true)
 hand.getWorldPosition(sA);bones[0].getWorldPosition(sB)
 sD.subVectors(sB,sA);if(sD.lengthSq()<1e-8)return
 sD.normalize()
 for(let i=0;i<bones.length;i++){
  const b=bones[i],next=bones[i+1]??b.children.find(c=>(c as {isBone?:boolean}).isBone)
  if(!next)break
  b.getWorldPosition(sA);next.getWorldPosition(sB);sB.sub(sA)
  if(sB.lengthSq()<1e-10)continue
  sQ.setFromUnitVectors(sB.normalize(),sD)
  if(weight<1)sQ.slerpQuaternions(sI.identity(),sQ,weight)
  setWorldRotation(b,sW.copy(sQ).multiply(worldQuaternionOf(b,sR)))
  b.updateWorldMatrix(false,true)
 }
}
const realNow=()=>performance.now()/1000
const within=(o:Object3D,a:Object3D)=>{for(let n:Object3D|null=o;n;n=n.parent)if(n===a)return true;return false}

type Found={rig:PreparedRig;related:Skeleton[]}
/**
 * The avatar skeleton of this user (lab selectActorRig): a remote player inside its `remote-player-<id>` scope (host
 * convention, not an SDK promise), the local user outside every remote scope; hips near the feet. Bone names first,
 * then role inference from naming dialects (Blender/Rigify, Unreal, VRChat/Cats, MMD...) and the skeleton's shape.
 * A skeleton that cannot be read safely is not posed (the avatar keeps the host pose) and the reason is logged.
 */
function findRig(scene:Scene,actor:PoseActor):{found:Found|null;selection:ActorRigSelection}{
 const selection=selectActorRig({scene,userId:actor.userId,isLocal:actor.isLocal,feet:actor.feet})
 if(selection.status!=='ready'||!selection.rig)return {found:null,selection}
 try{return {found:{rig:prepareRig(selection.rig),related:selection.relatedSkeletons},selection}}
 catch(error){return {found:null,selection:{...selection,status:'unsupported',rig:null,diagnosis:{reason:String(error)}}}}
}
/** One console line per change of what we know about a user's avatar, so a player can copy why they were not posed. */
function report(actor:PoseActor,selection:ActorRigSelection){
 const who=actor.isLocal?'your avatar':`avatar of ${actor.userId}`
 if(selection.status==='ready'){
  const how=selection.roles?.method==='names'?'bone names':`${selection.roles?.method}${selection.roles?.dialect?` (${selection.roles.dialect})`:''}`
  console.info(`[ki-giant] ${who}: posing (skeleton read by ${how})`)
 }else if(selection.status==='unsupported')console.warn(`[ki-giant] ${who}: not posed, the skeleton could not be read safely: ${selection.diagnosis?.reason}`,selection.diagnosis)
 else console.debug(`[ki-giant] ${who}: not posed yet (${selection.status})`,selection.diagnosis??'')
}

interface Entry{
 userId:string;found:Found|null;scannedAt:number
 act:GiantAct|null;actor:PoseActor
 /** Holding the orb since / let go at (s); holdState is the upper-body solver's own memory. */
 holding:boolean;holdSince:number;holdOffAt:number;holdState:object
 /** Heading of the holding pose (its own: a volley's heading must not swing the holding pose it blends from). */
 holdHeading:number|null
 /** Yaw the pose faces (set by update(); null = the actor's own). */
 heading:number|null
 released:boolean
 state:object;last:AuthoredPoseMetrics|null;palms:{left:Vector3;right:Vector3};tip:Vector3;ext:{left:number;right:number};valid:boolean;note:string;selection:ActorRigSelection|null
 /** Frames skipped because nobody could see this avatar (diagnostics). */
 culled:number
 snapshot:ReturnType<typeof captureBones>|null;buffer:ReturnType<typeof captureBones>|null;error:string|null
 /** The body's yaw from the host's hip joints (smoothed), and when it was read. */
 hipYaw:number|null;hipAt:number
 /** The last solved pose (bone locals) and when it was solved; reapplied between solves. */
 posed:ReturnType<typeof captureBones>|null;solvedAt:number;solves:number;reused:number
}

// One render transaction per scene for all bridges (nested renders such as mirrors keep one pose).
type Mgr={entries:Set<{apply(camera?:Camera):void;restore():void}>;dispose():void}
const managers=new WeakMap<Scene,Mgr>()
function managerFor(scene:Scene):Mgr{
 let m=managers.get(scene)
 if(m)return m
 const entries=new Set<{apply(camera?:Camera):void;restore():void}>(),before=scene.onBeforeRender,after=scene.onAfterRender
 let depth=0
 const restore=()=>[...entries].reverse().forEach(e=>e.restore())
 const onBefore:typeof scene.onBeforeRender=function(this:Scene,...args){if(!depth)restore();depth++;try{before.call(this,...args);if(depth===1)for(const e of entries)e.apply(args[2] as Camera|undefined)}catch(error){depth--;if(!depth)restore();throw error}}
 const onAfter:typeof scene.onAfterRender=function(this:Scene,...args){try{after.call(this,...args)}finally{depth=Math.max(0,depth-1);if(!depth)restore()}}
 scene.onBeforeRender=onBefore;scene.onAfterRender=onAfter
 m={entries,dispose(){restore();if(scene.onBeforeRender===onBefore)scene.onBeforeRender=before;if(scene.onAfterRender===onAfter)scene.onAfterRender=after;managers.delete(scene)}}
 managers.set(scene,m);return m
}

/** now: the item's clock (real time in production; frozen and stepped for deterministic captures and the PV). */
/** Other people's poses are skipped beyond this distance (m)... */
const CULL_FAR_M=60
/** ...and, further than CULL_NEAR_M, when they are more than ~78° off the view direction (behind / far to the side). */
const CULL_NEAR_M=6,CULL_COS=Math.cos(78*Math.PI/180)
/**
 * How often a pose is solved (s between solves); between solves the last solved pose is put back on the bones
 * (cheap). Your own avatar is solved every frame while it moves fast (gather, thrust, follow-through) and at about
 * 30 Hz while it holds a charge or a beam; other people at 30 Hz nearby and 15 Hz further away. Several renders in
 * one frame (a mirror, a second camera) share one solve.
 */
const SAME_FRAME_S=.004,HOLD_S=1/30,REMOTE_S=1/30,REMOTE_FAR_S=1/15
/** Hip yaw smoothing (s): a walk sways the hips a little every step. */
const HIP_TAU_S=.12
const yawDelta=(from:number,to:number)=>{const d=(to-from)%(Math.PI*2);return d>Math.PI?d-Math.PI*2:d<=-Math.PI?d+Math.PI*2:d}

export function createGiantBridge(scene:Scene,now:()=>number=realNow):GiantBridge{
 const users=new Map<string,Entry>(),mgr=managerFor(scene)
 const tmp=new Vector3(),camPos=new Vector3(),camDir=new Vector3(),hipL=new Vector3(),hipR=new Vector3()
 /** Read the body's facing from the hips the host animated (before any pose of ours is applied this frame). */
 const readHips=(e:Entry,t:number)=>{
  const b=e.found?.rig.bones;if(!b?.leftUpperLeg||!b.rightUpperLeg)return
  b.leftUpperLeg.getWorldPosition(hipL);b.rightUpperLeg.getWorldPosition(hipR)
  const x=hipR.x-hipL.x,z=hipR.z-hipL.z;if(x*x+z*z<1e-6)return
  // forward = up × (left hip → right hip); yaw 0 looks at -Z.
  const yaw=Math.atan2(-z,x)
  if(e.hipYaw==null||!(t-e.hipAt<.5))e.hipYaw=yaw
  else{const dt=Math.max(0,t-e.hipAt);e.hipYaw+=yawDelta(e.hipYaw,yaw)*(1-Math.exp(-dt/HIP_TAU_S))}
  e.hipAt=t
 }
 const outOfSight=(feet:Vector3,eye:number)=>{
  tmp.set(feet.x-camPos.x,feet.y+eye*.6-camPos.y,feet.z-camPos.z)
  const d=tmp.length()
  if(d>CULL_FAR_M)return true
  // Near avatars always count (mirrors, wide VR views, their arms reaching into view).
  return d>CULL_NEAR_M&&tmp.dot(camDir)<d*CULL_COS
 }
 const solver={
  apply(camera?:Camera){
   const t=now()
   if(camera){camera.getWorldPosition(camPos);camera.getWorldDirection(camDir)}
   for(const e of users.values()){
    if(e.found&&!e.actor.isInVR&&t!==e.hipAt)readHips(e,t)
    const hw=e.holding?inOutSine((t-e.holdSince)/HOLD_IN_S):1-inOutSine((t-e.holdOffAt)/HOLD_OUT_S)
    if(!e.found||(!e.act&&hw<=0)||e.actor.isInVR){e.valid=false;continue}
    // Nobody sees it: other people far outside the view (or very far away) are not solved this frame.
    if(camera&&!e.actor.isLocal&&outOfSight(e.actor.feet,e.actor.eyeHeight)){e.culled++;e.valid=false;continue}
    // Between solves, put the last solved pose back on the bones (the host restored its own pose after the last render).
    const far=!e.actor.isLocal&&camera?tmp.set(e.actor.feet.x-camPos.x,e.actor.feet.y-camPos.y,e.actor.feet.z-camPos.z).length()>CULL_NEAR_M:false
    // Your own thrusts are fast: solved every frame. Other people at 30 / 15 Hz.
    const every=e.actor.isLocal?0:far?REMOTE_FAR_S:REMOTE_S
    if(e.posed&&t-e.solvedAt>=0&&t-e.solvedAt<Math.max(SAME_FRAME_S,every)){
     e.snapshot=e.buffer=captureBones(e.found.rig.skeleton,e.buffer)
     restoreBones(e.posed);for(const s of e.found.related)s.update()
     e.reused++;continue
    }
    e.valid=false
    const info=authoringRig(e.found.rig)
    const volleyFrame=e.act?sampleGiant(clip,info,e.act,t):null
    if(!volleyFrame&&hw<=0)continue
    // The snapshot buffer is reused frame to frame (no garbage).
    e.snapshot=e.buffer=captureBones(e.found.rig.skeleton,e.buffer)
    try{
     const yaw=e.heading??e.actor.yaw
     const common={heading:yaw+Math.PI,origin:e.actor.feet,groundY:e.actor.feet.y,headMode:'host' as const,headYawLimitDeg:HEAD_YAW_LIMIT_DEG,metrics:false}
     // Holding: the ready key on the upper body first; a volley below then blends from it, not from the host's arm.
     let frame:{weight?:number;extension?:{left:number;right:number};hands?:any}|null=null,frameHeading=0
     if(hw>0&&(!volleyFrame||volleyFrame.weight<1)){
      const ready={...sampleKey(clip,info,'hold'),weight:hw,extension:{left:0,right:0}}
      e.last=applyAuthoredPose(e.found.rig,ready,{...common,heading:(e.holdHeading??e.actor.yaw)+Math.PI,lowerBody:'host',state:e.holdState})
      frame=ready;frameHeading=(e.holdHeading??e.actor.yaw)+Math.PI
     }
     if(volleyFrame){e.last=applyAuthoredPose(e.found.rig,volleyFrame,{...common,state:e.state});frame=volleyFrame;frameHeading=yaw+Math.PI}
     if(!frame||!e.last)throw new Error('no frame')
     // 指を立てている間（持つ・溜める・振り下ろし）は、人差し指をまっすぐに。押す構え（手のひら）に入ったら外す
     {const idx=(info as {hands?:{right?:{fingers?:{name:string;bones:Object3D[]}[]}}}).hands?.right?.fingers?.find(f=>f.name==='index')
      const a=e.act,tr=a?.releasedAt!=null?t-a.releasedAt:-1,pointing=!a||a.cancelledAt!=null?hw:tr<0?1:tr<WIND_S+THROW_S?1:Math.max(0,1-(tr-WIND_S-THROW_S)/.2)
      if(idx)straightenIndex((e.found.rig as {bones?:Record<string,Object3D>}).bones?.rightHand,idx.bones,pointing)}
     for(const s of e.found.related)s.update()
     e.posed=captureBones(e.found.rig.skeleton,e.posed);e.solvedAt=t;e.solves++
     const l=e.last.handTargets.left?.point,r=e.last.handTargets.right?.point
     const w=Math.max(frame.weight??0,hw)
     if(l&&r&&w>.5){
      e.palms.left.fromArray(l);e.palms.right.fromArray(r);e.ext.left=frame.extension?.left??0;e.ext.right=frame.extension?.right??0;e.valid=true
      // The orb floats in front of the palm (along its normal), not in the palm's surface where the hand hid it.
      const lift=ORB_LIFT_M*Math.min(1.2,Math.max(.6,info.hipHeight/.95))
      headingQ.setFromAxisAngle(UP,frameHeading)
      // 人差し指の先：右の手のひらの中心から、指の向き（手の座標の +Y）へ TIP_M。玉はここに乗る（持ち上げる前の手のひらから測る）。
      const qr=frame.hands?.right?.q
      // 指の骨があれば、解いた後の人差し指の先の骨から測る（腕が届かない体格でも本物の指先に乗る）。
      const idx=(info as {hands?:{right?:{fingers?:{name:string;bones:Object3D[]}[]}}}).hands?.right?.fingers?.find(f=>f.name==='index')
      if(idx&&idx.bones.length>=2){
       const pa=idx.bones[idx.bones.length-2],pb=idx.bones[idx.bones.length-1]
       pb.updateWorldMatrix(true,false);pa.getWorldPosition(tipA);pb.getWorldPosition(e.tip);e.tip.addScaledVector(tipA.sub(e.tip),-.9)
      }else if(Array.isArray(qr)){e.tip.fromArray(r).addScaledVector(tmp.set(0,1,0).applyQuaternion(handQ.fromArray(qr)).applyQuaternion(headingQ),TIP_M*Math.min(1.2,Math.max(.6,info.hipHeight/.95)))}
      else e.tip.fromArray(r)
      for(const side of ['left','right'] as const){const q=frame.hands?.[side]?.q;if(Array.isArray(q))e.palms[side].addScaledVector(tmp.set(0,0,1).applyQuaternion(handQ.fromArray(q)).applyQuaternion(headingQ),lift)}
     }
    }catch(error){e.error=String(error);e.posed=null;restoreBones(e.snapshot);e.snapshot=null;for(const s of e.found.related)s.update()}
   }
  },
  restore(){for(const e of users.values())if(e.snapshot){restoreBones(e.snapshot);e.snapshot=null;if(e.found)for(const s of e.found.related)s.update()}},
 }
 mgr.entries.add(solver)
 /** Keep the actor current and (re)find its skeleton when missing or gone. */
 const track=(e:Entry,actor:PoseActor,t:number)=>{
  e.actor.isLocal=actor.isLocal;e.actor.isInVR=actor.isInVR;e.actor.feet.copy(actor.feet);e.actor.yaw=actor.yaw;e.actor.pitch=actor.pitch;e.actor.eyeHeight=actor.eyeHeight
  const lost=e.found&&!within(e.found.rig.bones.hips,scene)
  if((!e.found||lost)&&t-e.scannedAt>RESCAN_S&&!actor.isInVR){
   e.scannedAt=t;const {found,selection}=findRig(scene,actor);e.found=found;e.selection=selection;e.state={};e.posed=null;e.hipYaw=null
   const note=selection.status+':'+(selection.roles?.method??selection.diagnosis?.reason??'')
   if(note!==e.note){e.note=note;report(actor,selection)}
  }
 }
 const entryFor=(actor:PoseActor)=>{
  let e=users.get(actor.userId)
  if(!e){e={userId:actor.userId,found:null,scannedAt:-Infinity,act:null,actor:{...actor,feet:actor.feet.clone()},heading:null,released:false,state:{},holding:false,holdSince:-Infinity,holdOffAt:-Infinity,holdState:{},holdHeading:null,last:null,palms:{left:new Vector3(),right:new Vector3()},tip:new Vector3(),ext:{left:0,right:0},valid:false,culled:0,snapshot:null,buffer:null,error:null,note:'',selection:null,hipYaw:null,hipAt:-Infinity,posed:null,solvedAt:-Infinity,solves:0,reused:0};users.set(actor.userId,e)}
  return e
 }
 const api:GiantBridge&{debug():unknown}={
  debug:()=>[...users.values()].map(e=>({userId:e.userId,rig:e.found?e.found.rig.mesh.name||e.found.rig.bones.hips.name:null,status:e.selection?.status??null,read:e.selection?.roles?.method??null,reason:e.selection?.diagnosis?.reason??null,valid:e.valid,culled:e.culled,solves:e.solves,reused:e.reused,hipYaw:e.hipYaw,error:e.error,ext:{...e.ext},palms:{left:e.palms.left.toArray(),right:e.palms.right.toArray()},weight:e.last?.weight??null,holding:e.holding,holdSince:e.holdSince,reach:e.last?Object.fromEntries(Object.entries(e.last.arms).map(([k,a])=>[k,a?.reachErrorMm??null])):null})),
  update(actor,act,_nowSec,bodyYaw){
   const e=entryFor(actor),t=now()
   e.heading=typeof bodyYaw==='number'&&Number.isFinite(bodyYaw)?bodyYaw:null
   // A new volley starts from the host pose again (fresh solver state).
   if(e.act!==act){e.state={};e.posed=null}
   e.act=act;e.released=false
   track(e,actor,t)
  },
  hold(actor,holding,bodyYaw){
   if(!holding&&!users.has(actor.userId))return
   const e=entryFor(actor),t=now()
   if(holding!==e.holding){e.holding=holding;if(holding){e.holdSince=t;e.holdState={}}else e.holdOffAt=t}
   e.holdHeading=typeof bodyYaw==='number'&&Number.isFinite(bodyYaw)?bodyYaw:null
   if(holding)track(e,actor,t)
  },
  getHandPoint(actor,side,out){
   if(actor.isInVR)return false
   const e=entryFor(actor);track(e,actor,now())
   const hand=e.found?.rig.bones[side==='left'?'leftHand':'rightHand']
   if(!hand||!within(hand,scene))return false
   hand.getWorldPosition(out)
   out.x-=Math.sin(actor.yaw)*HAND_AHEAD;out.z-=Math.cos(actor.yaw)*HAND_AHEAD;out.y+=.03
   return true
  },
  bodyYaw(userId){return users.get(userId)?.hipYaw??null},
  getTip(userId,out){const e=users.get(userId);if(!e?.valid)return false;out.copy(e.tip);return true},
  getPalm(userId,side,out){const e=users.get(userId);if(!e?.valid)return false;out.copy(e.palms[side]);return true},
  extension(userId){const e=users.get(userId);return e?.valid?e.ext:null},
  // A volley ended: a holder keeps the entry (the ready pose stays); everyone else is forgotten.
  release(userId){const e=users.get(userId);if(!e)return;e.act=null;e.state={};if(e.holding||now()-e.holdOffAt<HOLD_OUT_S)return;e.valid=false;e.posed=null;users.delete(userId)},
  dispose(){mgr.entries.delete(solver);solver.restore();users.clear();if(!mgr.entries.size)mgr.dispose()},
 }
 if(import.meta.env.DEV)(globalThis as {__giantBridge?:unknown}).__giantBridge=api
 return api
}

