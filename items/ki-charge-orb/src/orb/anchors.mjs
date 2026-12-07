// Where the orb is drawn while someone charges / fires: pure math on {x,y,z} objects (three's
// Vector3 works as `out`). The pose bridge (src/pose-bridge.ts) wins when it has a posed rig;
// these are the fallbacks.
//
// Avatar frame: feet = PlayerMovement.position (world), yaw = rotation.yaw (0 = facing -Z, same
// as the three camera). forward = (-sin yaw, 0, -cos yaw), right = (cos yaw, 0, -sin yaw).
import {clamp01,easeInOut} from './timeline.mjs'

/** Reference eye height (m) the offsets below are written for; scaled by eyeHeight / REF_EYE. */
export const REF_EYE=1.5
/** gather / charge: beside the right hip. */
export const HIP={right:.28,up:.95,forward:.08}
/** thrust / beam: chest height, in front. */
export const CHEST={right:0,up:1.2,forward:.55}
/**
 * Local first-person PC only, when no posed rig exists: the hip point is below a first-person
 * view, so the charging orb is drawn lower-right in front instead (others still see HIP).
 */
export const VIEW_ASSIST_HIP={right:.24,up:1.1,forward:.5}

const finite=x=>typeof x==='number'&&Number.isFinite(x)
export const validVec=v=>!!v&&finite(v.x)&&finite(v.y)&&finite(v.z)

export function eyeScale(eyeHeight){
 const e=finite(eyeHeight)&&eyeHeight>.25&&eyeHeight<3?eyeHeight:REF_EYE
 return e/REF_EYE
}

/** World point at avatar-relative {right, up, forward} (m at REF_EYE), scaled by the eye height. */
export function avatarPoint(feet,yaw,eyeHeight,local,out){
 const s=eyeScale(eyeHeight),sy=Math.sin(yaw),cy=Math.cos(yaw)
 const r=local.right*s,u=local.up*s,f=local.forward*s
 out.x=feet.x+r*cy-f*sy
 out.y=feet.y+u
 out.z=feet.z-r*sy-f*cy
 return out
}

/** Rotate an avatar-relative vector by yaw (three's rotation about +Y). */
export function rotateYaw(p,yaw,out){
 const s=Math.sin(yaw),c=Math.cos(yaw),x=p.x,z=p.z
 out.x=x*c+z*s
 out.y=p.y
 out.z=-x*s+z*c
 return out
}

/**
 * Midpoint of a VR user's two hands from vrTracking (avatar-relative → world).
 * The axis convention of vrTracking is not documented: if the hands come out behind the body
 * (forward component < -0.08 m) the frame is taken as +Z-forward (VRM) and turned by π.
 * @returns {boolean} false when tracking is missing or invalid
 */
export function vrHandsMidpoint(feet,yaw,vrTracking,out){
 const l=vrTracking?.leftHand?.position,r=vrTracking?.rightHand?.position
 if(!validVec(l)||!validVec(r)||!validVec(feet)||!finite(yaw))return false
 const mid={x:(l.x+r.x)/2,y:(l.y+r.y)/2,z:(l.z+r.z)/2}
 if(Math.abs(mid.x)>3||Math.abs(mid.y)>4||Math.abs(mid.z)>3)return false
 // -Z forward: forward component = -mid.z
 const flip=-mid.z<-.08
 rotateYaw(mid,flip?yaw+Math.PI:yaw,out)
 out.x+=feet.x;out.y+=feet.y;out.z+=feet.z
 return true
}

export function normalize(v,out){
 const l=Math.hypot(v.x,v.y,v.z)
 if(!(l>1e-6))return false
 out.x=v.x/l;out.y=v.y/l;out.z=v.z/l
 return true
}

/** VR fire direction: from the head through the orb. false when they (nearly) coincide. */
export function vrAimDir(head,orb,out){
 const d={x:orb.x-head.x,y:orb.y-head.y,z:orb.z-head.z}
 if(Math.hypot(d.x,d.y,d.z)<.05)return false
 return normalize(d,out)
}

export const lerpVec=(a,b,t,out)=>{out.x=a.x+(b.x-a.x)*t;out.y=a.y+(b.y-a.y)*t;out.z=a.z+(b.z-a.z)*t;return out}

/**
 * How far the orb is from its "home" (rest spot / platform ghost) towards the action anchor:
 * eases in during gather, 1 while charging and firing, eases back during recover.
 */
export function anchorWeight(clock){
 switch(clock?.phase){
  case 'gather':return easeInOut(clock.phaseT*1.15)
  case 'charge':case 'thrust':case 'beam':case 'follow':return 1
  case 'recover':return 1-easeInOut(clock.phaseT)
  default:return 0
 }
}

/**
 * Which anchor wins for the charger.
 * bridge → posed rig; ghost → the platform's held ghost (local VR holder: the holding hand);
 * vr-hands → vrTracking two-hand midpoint; avatar → feet + yaw offsets.
 */
export function anchorKind({bridge=false,isLocal=false,holding=false,isInVR=false,ghostFresh=false,hasVrHands=false}={}){
 if(bridge)return 'bridge'
 if(isLocal&&holding&&isInVR&&ghostFresh)return 'ghost'
 if(isInVR&&hasVrHands)return 'vr-hands'
 return 'avatar'
}

const HIP_SCRATCH={x:0,y:0,z:0},FRONT_SCRATCH={x:0,y:0,z:0}
/**
 * Avatar-relative fallback anchor for a phase: hip while gathering / charging, moving to the
 * beam origin (or the chest point) on the thrust, staying there through follow; a fizzle
 * recovers from the hip.
 * @param origin {x,y,z}|null the fired beam origin, if any
 */
export function phaseAnchor(clock,feet,yaw,eyeHeight,origin,out,{viewAssist=false}={}){
 const hip=avatarPoint(feet,yaw,eyeHeight,viewAssist?VIEW_ASSIST_HIP:HIP,HIP_SCRATCH)
 const front=validVec(origin)?origin:avatarPoint(feet,yaw,eyeHeight,CHEST,FRONT_SCRATCH)
 switch(clock?.phase){
  case 'thrust':return lerpVec(hip,front,easeInOut(clamp01(clock.phaseT*1.3)),out)
  case 'beam':case 'follow':return lerpVec(front,front,0,out)
  case 'recover':return clock.fired?lerpVec(front,front,0,out):lerpVec(hip,hip,0,out)
  default:return lerpVec(hip,hip,0,out)
 }
}

/** Beam origin a PC charger sends at release: the chest point in front (where the palms go). */
export function pcBeamOrigin(feet,yaw,eyeHeight,out){return avatarPoint(feet,yaw,eyeHeight,CHEST,out)}
