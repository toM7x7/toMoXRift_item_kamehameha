import {useFrame} from '@react-three/fiber'
import type {GrabbableContextValue,GrabbableEntry,GrabHand,GrabResultTransform,PlayerMovement} from '@xrift/world-components'
import {Quaternion,Vector3} from 'three'
import {avatarPoint,rotateYaw} from '../orb/anchors.mjs'

/**
 * Development stand-in for the platform's GrabSystem (the lab page, ?lab). Same contract as
 * the production / DevEnvironment one (world-components 0.64: while held, the platform moves the
 * Grabbable's own body to the holder's hand every frame with setHeldPose; no copy is drawn), plus
 * the parts the official dev store cannot show: a VR hand holding it, and somebody else holding it
 * (isHeld for another user's grab).
 */
export type HoldMode='pc'|'vr'
export interface LabGrab{
 contextValue:GrabbableContextValue
 grab(id?:string):boolean
 release():void
 useStart(hand?:GrabHand):void
 useEnd():void
 remoteHold(id:string|null,userId:string|null):void
 setMode(mode:HoldMode):void
 setUseEvents(on:boolean):void
 /**
  * Move the body to other people's hands too (0.64 docs: it moves on everyone's screen). false = a platform
  * that shows nothing for other people's grabs (seen in production 2026-11-05, before 0.64).
  */
 setRemoteBody(on:boolean):void
 remoteBody():boolean
 state():{grabbedId:string|null;using:boolean;mode:HoldMode;remote:[string,string][];heldPosition:number[];useEvents:boolean;registered:string[]}
 subscribe(listener:()=>void):()=>void
 entries():Map<string,GrabbableEntry>
 remote():Map<string,string>
 getMode():HoldMode
 updateHeld(p:Vector3):void
}

export function createLabGrab():LabGrab{
 const registry=new Map<string,GrabbableEntry>(),listeners=new Set<()=>void>(),synced=new Map<string,GrabResultTransform>(),syncedListeners=new Set<()=>void>()
 const remote=new Map<string,string>()
 let grabbedId:string|null=null,using=false,mode:HoldMode='pc',useEvents=true,remoteBody=true
 const held={x:0,y:0,z:0},heldRot={x:0,y:0,z:0}
 const notify=()=>{for(const l of [...listeners])l()}
 const event=()=>({hand:(mode==='vr'?'right':'right') as GrabHand,transform:{position:{...held},rotation:{...heldRot}}})
 const endUse=()=>{if(!using||!grabbedId)return;using=false;if(useEvents)registry.get(grabbedId)?.onUseEnd?.(event())}
 const api:LabGrab={
  contextValue:{
   registerGrabbable:(id,entry)=>{registry.set(id,entry)},
   unregisterGrabbable:id=>{registry.delete(id);if(grabbedId===id){grabbedId=null;using=false;notify()}},
   getGrabbedId:()=>grabbedId,
   subscribeGrabbedId:l=>{listeners.add(l);return()=>{listeners.delete(l)}},
   isHeld:id=>grabbedId===id||remote.has(id),
   isHeldByMe:id=>grabbedId===id,
   getSyncedTransform:id=>synced.get(id)??null,
   subscribeSyncedTransform:l=>{syncedListeners.add(l);return()=>{syncedListeners.delete(l)}},
  },
  grab(id){
   const target=id??[...registry.keys()][0]
   if(grabbedId||!target||!registry.has(target)||remote.has(target))return false
   const t=registry.get(target)!.getTransform()
   Object.assign(held,t.position);Object.assign(heldRot,t.rotation)
   grabbedId=target;using=false;notify();return true
  },
  release(){
   if(!grabbedId)return
   endUse()
   const entry=registry.get(grabbedId),pose={position:{...held},rotation:{...heldRot}}
   if(entry&&entry.sync!==false){synced.set(grabbedId,pose);for(const l of [...syncedListeners])l()}
   entry?.onMove(pose)
   grabbedId=null;notify()
  },
  useStart(){
   if(!grabbedId||using)return
   using=true
   if(useEvents)registry.get(grabbedId)?.onUseStart?.(event())
  },
  useEnd:endUse,
  remoteHold(id,userId){if(!id)return;if(userId)remote.set(id,userId);else remote.delete(id);notify()},
  setMode(m){mode=m},
  /** false = behave like a host older than 0.62 (no onUseStart / onUseEnd). */
  setUseEvents(on){useEvents=on},
  setRemoteBody(on){remoteBody=on;notify()},
  remoteBody:()=>remoteBody,
  state:()=>({grabbedId,using,mode,remote:[...remote],heldPosition:[held.x,held.y,held.z],useEvents,registered:[...registry.keys()]}),
  subscribe:l=>{listeners.add(l);return()=>{listeners.delete(l)}},
  entries:()=>registry,
  remote:()=>remote,
  getMode:()=>mode,
  updateHeld(p){held.x=p.x;held.y=p.y;held.z=p.z},
 }
 return api
}

type MovementOf=(userId:string|null)=>{movement:PlayerMovement;eyeHeight:number}|null
/** Where a held body goes for a holder (null = me). true when `out` was set. */
export type HeldPoseOf=(userId:string|null,out:Vector3)=>boolean

const tmp=new Vector3(),fwd=new Vector3(),identity=new Quaternion()
/**
 * Moves each held body where the platform would (setHeldPose every frame): PC = 1.2 m in front of the
 * (simulated) head, VR = in the right hand (vrTracking); somebody else's grab = at their right hand.
 * `poseOf` overrides the place (the PV holds it at the avatar's hand bone).
 */
export function LabHeldDriver({grab,movementOf,poseOf}:{grab:LabGrab;movementOf:MovementOf;poseOf?:HeldPoseOf}){
 const place=(userId:string|null,out:Vector3)=>{
  if(poseOf)return poseOf(userId,out)
  const info=movementOf(userId)
  if(!info)return false
  const m=info.movement,feet=m.position,yaw=m.rotation.yaw
  if(!userId&&grab.getMode()==='vr'&&m.vrTracking){rotateYaw(m.vrTracking.rightHand.position,yaw,out);out.x+=feet.x;out.y+=feet.y;out.z+=feet.z}
  else if(!userId){
   // Head + forward (yaw, pitch) × hold distance.
   const p=m.rotation.pitch
   fwd.set(-Math.sin(yaw)*Math.cos(p),Math.sin(p),-Math.cos(yaw)*Math.cos(p))
   out.set(feet.x,feet.y+info.eyeHeight,feet.z).addScaledVector(fwd,1.2)
  }else avatarPoint(feet,yaw,info.eyeHeight,{right:.3,up:1.0,forward:.35},out)
  return true
 }
 useFrame(()=>{
  const st=grab.state()
  if(st.grabbedId){const e=grab.entries().get(st.grabbedId);if(e&&place(null,tmp)){e.setHeldPose(tmp,identity,1);grab.updateHeld(tmp)}}
  if(grab.remoteBody())for(const [id,userId] of st.remote){if(id===st.grabbedId)continue;const e=grab.entries().get(id);if(e&&place(userId,tmp))e.setHeldPose(tmp,identity,1)}
 })
 return null
}
