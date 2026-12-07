import {Quaternion,Vector3,type Camera,type Object3D,type Scene,type Skeleton,type SkinnedMesh} from 'three'
import type {PoseClock} from './orb/timeline.mjs'
import {CHARGE_FULL_S,GATHER_S,RECOVER_S,beamDuration} from './orb/timeline.mjs'
import {captureBones,prepareRig,restoreBones,type PreparedRig} from './pose-lib/vendor/render-pose.mjs'
import {rigScope,selectActorRig,type ActorRigSelection} from './pose-lib/adapters/xrift.mjs'
import {authoringRig} from './pose-lib/authoring/rig.mjs'
import {applyAuthoredPose} from './pose-lib/authoring/solve.mjs'
import {sampleAction} from './pose-lib/authoring/clip.mjs'
import type {ActionClip,ActionClock,AuthoredPoseMetrics} from './pose-lib/authoring/types.d.mts'
import clipJson from './pose-lib/specs/charge-wave.v1.json'

// Real bridge to the avatar pose solver (vendored from lab/xrift-avatar-pose-control by
// scripts/sync-pose-lib.mjs). For every charging PC/mobile user whose avatar skeleton can be
// found, the charge-wave clip is solved at render time (scene.onBeforeRender) and the host pose
// is restored after the outermost render, exactly like the lab's attachPoseDriver. VR users are
// not posed: their tracked hands already do the move.
//
// Call contract (src/Item.tsx): update() every frame for each active charger, then the getters;
// release() once when the item's sequence ends; dispose() on unmount.

export type {PoseClock}
export interface PoseActor { userId: string; isLocal: boolean; isInVR: boolean; feet: Vector3; yaw: number; pitch: number; eyeHeight: number }
export interface PoseBridge {
  /**
   * steer (a beam being steered): bodyYaw = the yaw the pose faces (default the actor's own), look = the head turns
   * toward dir (world) by weight.
   */
  update(actor: PoseActor, clock: PoseClock, nowSec: number, steer?: {bodyYaw?: number; look?: {dir: ArrayLike<number>; weight: number}}): void
  /**
   * The way this user's body faces (yaw, platform convention: 0 looks at -Z), read from their avatar's hip joints
   * as the host left them, smoothed; null before the skeleton is found. In third person the body does not turn
   * with the camera, so a pose that faces the look direction would twist the body away from the head.
   */
  bodyYaw(userId: string): number | null
  getHandsCenter(userId: string, out: Vector3): boolean
  getPalmForward(userId: string, out: Vector3): boolean
  /** The point in front of this user's right hand where a held orb floats (their avatar's skeleton; false if unreadable or in VR). */
  getHandPoint(actor: PoseActor, out: Vector3): boolean
  /** The meshes of this user's avatar (everything under the model that holds its skeleton); null before it is found. */
  avatarMeshes(userId: string): Object3D[] | null
  release(userId: string): void
  dispose(): void
}

const clip=clipJson as unknown as ActionClip
const CLIP_ENTER=clip.action.enter.duration,CLIP_HOLD=clip.action.hold.duration
const RESCAN_S=.5,HAND_AHEAD=.12,FADE_S=Math.max(.3,RECOVER_S)
/** The head stays within this yaw of the chest (a third-person host head can look behind the body). */
const HEAD_YAW_LIMIT_DEG=75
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
  console.info(`[ki-charge-orb] ${who}: posing (skeleton read by ${how})`)
 }else if(selection.status==='unsupported'){
  // JSON so a pasted console line carries the details (a logged object shows only as "Object" when copied).
  const d=selection.diagnosis as Record<string,unknown>|null|undefined
  console.warn(`[ki-charge-orb] ${who}: not posed, the skeleton could not be read safely: ${d?.reason} ${JSON.stringify({conflicts:d?.conflicts,mesh:d?.mesh,bones:d?.bones,missingByName:d?.missingByName,inferred:d?.inferred,boneNames:d?.boneNames})}`)
 }
 else console.debug(`[ki-charge-orb] ${who}: not posed yet (${selection.status})`,selection.diagnosis??'')
}

interface Entry{
 userId:string;found:Found|null;scannedAt:number
 clock:PoseClock|null;clockAt:number;actor:PoseActor
 /** Yaw the pose faces (set by update(); null = the actor's own). */
 heading:number|null
 /** Where the head looks while a beam is steered (world direction + weight), or null. */
 look:{dir:Vector3;weight:number}|null
 releasedAt:number|null;fadeFrom:number
 state:object;last:AuthoredPoseMetrics|null;center:Vector3;palm:Vector3;valid:boolean;note:string;selection:ActorRigSelection|null
 /** Frames skipped because nobody could see this avatar (diagnostics). */
 culled:number
 snapshot:ReturnType<typeof captureBones>|null;buffer:ReturnType<typeof captureBones>|null;error:string|null
 /** The body's yaw from the host's hip joints (smoothed), and when it was read. */
 hipYaw:number|null;hipAt:number
 /** The last solved pose (bone locals) and when it was solved; reapplied between solves. */
 posed:ReturnType<typeof captureBones>|null;solvedAt:number;solves:number;reused:number
 /** The pose check line was written for this charge (one per charge). */
 checked:boolean
}

/** The item's clock → the clip's clock (the clip's enter/hold are stretched to the item's gather/charge). */
function clipClock(c:PoseClock,extra:number):{clock:ActionClock;fade:number}{
 const held=c.heldFor+(c.phase==='gather'||c.phase==='charge'?extra:0)
 const toClip=(t:number)=>t<GATHER_S?t/GATHER_S*CLIP_ENTER:CLIP_ENTER+Math.min(1,(t-GATHER_S)/Math.max(.1,CHARGE_FULL_S-GATHER_S))*CLIP_HOLD+Math.max(0,t-CHARGE_FULL_S)
 if(c.phase==='gather'||c.phase==='charge')return {clock:{heldFor:toClip(held),releasedFor:null,charge:c.charge},fade:1}
 if(!c.fired)return {clock:{heldFor:toClip(c.heldFor),releasedFor:null,charge:c.charge},fade:Math.max(0,1-(c.releasedFor+extra)/FADE_S)}
 return {clock:{heldFor:toClip(c.heldFor),releasedFor:c.releasedFor+extra,charge:c.charge,beamFor:beamDuration(c.charge)+(c.extra??0)},fade:1}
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
const HOLD_PHASES=new Set(['charge','beam'])
/** Hip yaw smoothing (s): a walk sways the hips a little every step. */
const HIP_TAU_S=.12
const yawDelta=(from:number,to:number)=>{const d=(to-from)%(Math.PI*2);return d>Math.PI?d-Math.PI*2:d<=-Math.PI?d+Math.PI*2:d}

export function createPoseBridge(scene:Scene,now:()=>number=realNow):PoseBridge{
 const users=new Map<string,Entry>(),mgr=managerFor(scene)
 const q=new Quaternion(),tmp=new Vector3(),tmp2=new Vector3(),camPos=new Vector3(),camDir=new Vector3(),hipL=new Vector3(),hipR=new Vector3()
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
 /**
  * One console line per charge and avatar (first full-weight solve): did the bones move, and do the meshes
  * that are drawn use those bones? For avatars that are found (their ki colour works) but show no pose.
  */
 const handBefore=new Vector3(),handAfter=new Vector3()
 const b0=(e:Entry)=>{e.found?.rig.bones.rightHand?.getWorldPosition(handBefore)}
 const poseCheck=(e:Entry,frameWeight:number,error:string|null)=>{
  if(!e.found)return
  const rig=e.found.rig,b=rig.bones,scopeRoot=rigScope(rig as never) as Object3D
  const shown=(o:Object3D)=>{for(let n:Object3D|null=o;n;n=n.parent)if(!n.visible)return false;return true}
  const meshes:object[]=[]
  scopeRoot.traverse(o=>{const m=o as SkinnedMesh;if(!m.isSkinnedMesh)return
   const bones=m.skeleton?.bones??[]
   meshes.push({name:m.name,shown:shown(m),layers:m.layers.mask,same:m.skeleton===rig.skeleton,hipsBone:bones.includes(b.hips as never),bones:bones.length,bindMode:m.bindMode})})
  // Other skinned copies of a skeleton with the same hips name near these feet (a host clone would be one).
  let copies=0;const hipsName=b.hips.name
  scene.traverse(o=>{const m=o as SkinnedMesh;if(!m.isSkinnedMesh||!m.skeleton)return;const h=m.skeleton.bones.find(x=>x.name===hipsName);if(!h||h===b.hips)return;h.getWorldPosition(tmp);if(Math.hypot(tmp.x-e.actor.feet.x,tmp.z-e.actor.feet.z)<1.5)copies++})
  b.hips.getWorldPosition(tmp)
  const l=e.last
  const line={who:e.actor.isLocal?'you':e.userId,rig:rig.mesh?.name||b.hips.name,read:e.selection?.roles?.method??null,bones:rig.skeleton.bones.length,scope:scopeRoot.name||scopeRoot.type,
   hipsUp:+(tmp.y-e.actor.feet.y).toFixed(3),eye:+e.actor.eyeHeight.toFixed(2),weight:+frameWeight.toFixed(2),handMoveMm:Math.round(handAfter.distanceTo(handBefore)*1000),
   skinPushMm:l?Math.round((l as {skinPushMm?:number}).skinPushMm??0):null,pairShiftMm:l?Math.round(l.pairShiftMm):null,
   reachMm:l?Object.fromEntries(Object.entries(l.arms).map(([k,a])=>[k,a?Math.round(a.reachErrorMm):null])):null,error,meshes,copies}
  console.info('[ki-charge-orb] pose check',JSON.stringify(line))
 }
 const solver={
  apply(camera?:Camera){
   const t=now()
   if(camera){camera.getWorldPosition(camPos);camera.getWorldDirection(camDir)}
   for(const e of users.values()){
    if(e.found&&!e.actor.isInVR&&t!==e.hipAt)readHips(e,t)
    if(!e.found||!e.clock||e.actor.isInVR){e.valid=false;continue}
    // Nobody sees it: other people far outside the view (or very far away) are not solved this frame.
    if(camera&&!e.actor.isLocal&&outOfSight(e.actor.feet,e.actor.eyeHeight)){e.culled++;e.valid=false;continue}
    // Between solves, put the last solved pose back on the bones (the host restored its own pose after the last render).
    const far=!e.actor.isLocal&&camera?tmp.set(e.actor.feet.x-camPos.x,e.actor.feet.y-camPos.y,e.actor.feet.z-camPos.z).length()>CULL_NEAR_M:false
    const every=e.actor.isLocal?(HOLD_PHASES.has(e.clock.phase)&&e.releasedAt==null?HOLD_S:0):far?REMOTE_FAR_S:REMOTE_S
    if(e.posed&&t-e.solvedAt>=0&&t-e.solvedAt<Math.max(SAME_FRAME_S,every)){
     e.snapshot=e.buffer=captureBones(e.found.rig.skeleton,e.buffer)
     restoreBones(e.posed);for(const s of e.found.related)s.update()
     e.reused++;continue
    }
    e.valid=false
    const extra=Math.min(.25,Math.max(0,t-e.clockAt))
    let {clock,fade}=clipClock(e.clock,extra)
    if(e.releasedAt!=null){fade=Math.min(fade,Math.max(0,1-(t-e.releasedAt)/FADE_S)*e.fadeFrom)}
    if(fade<=0)continue
    const frame=sampleAction(clip,authoringRig(e.found.rig),clock)
    frame.weight=frame.weight*fade
    // The snapshot buffer is reused frame to frame (no garbage).
    e.snapshot=e.buffer=captureBones(e.found.rig.skeleton,e.buffer)
    const checking=!e.checked&&frame.weight>.5
    if(checking)b0(e)
    try{
     const yaw=e.heading??e.actor.yaw
     e.last=applyAuthoredPose(e.found.rig,frame,{heading:yaw+Math.PI,origin:e.actor.feet,groundY:e.actor.feet.y,headMode:'host',headLook:e.look??undefined,headYawLimitDeg:HEAD_YAW_LIMIT_DEG,state:e.state,metrics:false})
     for(const s of e.found.related)s.update()
     e.posed=captureBones(e.found.rig.skeleton,e.posed);e.solvedAt=t;e.solves++
     const l=e.last.handTargets.left?.point,r=e.last.handTargets.right?.point
     if(l&&r&&frame.weight>.5){
      e.center.set((l[0]+r[0])/2,(l[1]+r[1])/2,(l[2]+r[2])/2)
      // Palm normals (hand frame z) of both hands: the thrust direction, and the orb sits a little in front of pushing palms.
      e.palm.set(0,0,0)
      for(const side of ['left','right'] as const){const t=frame.hands[side];if(t){q.fromArray(t.q);tmp.set(0,0,1).applyQuaternion(q);e.palm.add(tmp)}}
      tmp2.set(0,1,0);q.setFromAxisAngle(tmp2,yaw+Math.PI);e.palm.applyQuaternion(q).normalize()
      if(frame.phase!=='gather'&&frame.phase!=='charge'&&frame.phase!=='charged')e.center.addScaledVector(e.palm,.07)
      e.valid=true
     }
     if(checking){e.found.rig.bones.rightHand?.getWorldPosition(handAfter);e.checked=true;poseCheck(e,frame.weight,null)}
    }catch(error){e.error=String(error);e.posed=null;restoreBones(e.snapshot);e.snapshot=null;for(const s of e.found.related)s.update()
     if(!e.checked){e.checked=true;handAfter.copy(handBefore);poseCheck(e,frame.weight,e.error)}}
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
  if(!e){e={userId:actor.userId,found:null,scannedAt:-Infinity,clock:null,clockAt:0,actor:{...actor,feet:actor.feet.clone()},heading:null,look:null,releasedAt:null,fadeFrom:1,state:{},last:null,center:new Vector3(),palm:new Vector3(),valid:false,culled:0,snapshot:null,buffer:null,error:null,note:'',selection:null,hipYaw:null,hipAt:-Infinity,posed:null,solvedAt:-Infinity,solves:0,reused:0,checked:false};users.set(actor.userId,e)}
  return e
 }
 const api:PoseBridge&{debug():unknown}={
  debug:()=>[...users.values()].map(e=>({userId:e.userId,rig:e.found?e.found.rig.mesh.name||e.found.rig.bones.hips.name:null,status:e.selection?.status??null,read:e.selection?.roles?.method??null,reason:e.selection?.diagnosis?.reason??null,related:e.found?.related.length??0,valid:e.valid,culled:e.culled,solves:e.solves,reused:e.reused,hipYaw:e.hipYaw,error:e.error,center:e.center.toArray(),palm:e.palm.toArray(),weight:e.last?.weight??null,pairShiftMm:e.last?.pairShiftMm??null,reach:e.last?Object.fromEntries(Object.entries(e.last.arms).map(([k,a])=>[k,a?.reachErrorMm??null])):null})),
  update(actor,clock,_nowSec,steer){
   const e=entryFor(actor),t=now()
   const bodyYaw=steer?.bodyYaw,look=steer?.look
   e.heading=typeof bodyYaw==='number'&&Number.isFinite(bodyYaw)?bodyYaw:null
   if(look&&look.weight>0&&look.dir.length===3&&[0,1,2].every(i=>Number.isFinite(look.dir[i]))){e.look??={dir:new Vector3(),weight:0};e.look.dir.set(look.dir[0],look.dir[1],look.dir[2]);e.look.weight=look.weight}
   else e.look=null
   if(e.releasedAt!=null&&clock.phase==='gather'){e.releasedAt=null;e.state={};e.posed=null;e.checked=false} // a new charge
   e.clock={...clock};e.clockAt=t
   track(e,actor,t)
  },
  getHandPoint(actor,out){
   if(actor.isInVR)return false
   const e=entryFor(actor);track(e,actor,now())
   const hand=e.found?.rig.bones.rightHand
   if(!hand||!within(hand,scene))return false
   // The orb floats just in front of the hand (it is about 0.24 m across).
   hand.getWorldPosition(out)
   out.x-=Math.sin(actor.yaw)*HAND_AHEAD;out.z-=Math.cos(actor.yaw)*HAND_AHEAD;out.y+=.03
   return true
  },
  bodyYaw(userId){return users.get(userId)?.hipYaw??null},
  avatarMeshes(userId){
   const rig=users.get(userId)?.found?.rig as unknown as {mesh?:Object3D;bones:{hips?:Object3D}}|undefined
   const hips=rig?.bones.hips
   if(!rig?.mesh||!hips)return null
   // The model: climb from the skinned mesh until the hips are inside (the same scope the hand measurement uses).
   let scope:Object3D=rig.mesh
   const holds=(o:Object3D)=>{let found=false;o.traverse(x=>{if(x===hips)found=true});return found}
   while(scope.parent&&!holds(scope))scope=scope.parent
   const out:Object3D[]=[];scope.traverse(o=>{if((o as {isMesh?:boolean}).isMesh)out.push(o)})
   return out
  },
  getHandsCenter(userId,out){const e=users.get(userId);if(!e?.valid)return false;out.copy(e.center);return true},
  getPalmForward(userId,out){const e=users.get(userId);if(!e?.valid||e.palm.lengthSq()<.5)return false;out.copy(e.palm);return true},
  release(userId){const e=users.get(userId);if(!e)return;if(e.releasedAt==null){e.releasedAt=now();e.fadeFrom=1}
   // Drop the entry once its fade has finished.
   setTimeout(()=>{const x=users.get(userId);if(x&&x.releasedAt!=null&&now()-x.releasedAt>=FADE_S)users.delete(userId)},FADE_S*1000+50)},
  dispose(){mgr.entries.delete(solver);solver.restore();users.clear();if(!mgr.entries.size)mgr.dispose()},
 }
 if(import.meta.env.DEV)(globalThis as {__kiPoseBridge?:unknown}).__kiPoseBridge=api
 return api
}

