// Steering a beam while it plays. The shooter's camera (head → hands in VR) turns its own beam; everyone else
// follows the shooter's 'aim' messages with the same smoothing, so the beam sweeps the same way for all.
// Pure and unit-tested (tests/steer.test.mjs).
import {beamPower,extraOf} from './timeline.mjs'

/** The shooter sends its aim at most this often (s)... */
export const AIM_SEND_GAP_S=.1
/** ...and only once it moved this much (deg) since the last message. */
export const AIM_SEND_MIN_DEG=1
/** Smoothing time constant (s): a heavy beam, not a laser pointer. Also hides the message rate on other screens. */
export const AIM_TAU_S=.09
/** Fastest sweep (deg/s). */
export const AIM_MAX_DEG_PER_S=220

const DEG=Math.PI/180
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v))
const finite=x=>typeof x==='number'&&Number.isFinite(x)
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const PW={}

/** True while the beam of a released action can still be steered: from the release until its tail lets go. */
export function canSteer(clock){
 if(!clock||!clock.fired||clock.done)return false
 if(clock.phase==='thrust')return true
 if(clock.phase!=='beam')return false
 const pw=beamPower(clock.charge,PW)
 return clock.beamT<=pw.extend+pw.hold+extraOf(clock)
}

/** Angle between two unit vectors (deg). */
export function angleDeg(a,b){return Math.acos(clamp(dot(a,b),-1,1))/DEG}

/**
 * Turn `dir` (unit [x,y,z], changed in place) toward `target` (unit) for a frame of `dt` seconds: an exponential
 * approach with time constant `tau`, never faster than `maxDegPerS`. Returns dir.
 */
export function stepAim(dir,target,dt,tau=AIM_TAU_S,maxDegPerS=AIM_MAX_DEG_PER_S){
 if(!finite(dt)||dt<=0)return dir
 const angle=Math.acos(clamp(dot(dir,target),-1,1))
 if(angle<1e-6){dir[0]=target[0];dir[1]=target[1];dir[2]=target[2];return dir}
 const step=Math.min(angle*(1-Math.exp(-dt/Math.max(tau,1e-4))),maxDegPerS*DEG*dt)
 const t=step/angle,s=Math.sin(angle)
 let x,y,z
 if(s<1e-4){
  // Nearly opposite: turn about any axis perpendicular to dir (here: around +Y when possible).
  const ax=Math.abs(dir[1])<.9?[0,1,0]:[1,0,0],perp=[dir[1]*ax[2]-dir[2]*ax[1],dir[2]*ax[0]-dir[0]*ax[2],dir[0]*ax[1]-dir[1]*ax[0]]
  const pl=Math.hypot(...perp),c=Math.cos(step),sn=Math.sin(step)
  x=dir[0]*c+perp[0]/pl*sn;y=dir[1]*c+perp[1]/pl*sn;z=dir[2]*c+perp[2]/pl*sn
 }else{
  const a=Math.sin((1-t)*angle)/s,b=Math.sin(t*angle)/s
  x=a*dir[0]+b*target[0];y=a*dir[1]+b*target[1];z=a*dir[2]+b*target[2]
 }
 const l=Math.hypot(x,y,z)||1
 dir[0]=x/l;dir[1]=y/l;dir[2]=z/l
 return dir
}

/** When the shooter sends its aim: rate-limited, and only when it actually moved. */
export function createAimSender(gap=AIM_SEND_GAP_S,minDeg=AIM_SEND_MIN_DEG){
 let lastAt=-Infinity,last=null
 return {
  /** @returns {boolean} true = send `dir` now */
  shouldSend(dir,now){
   if(!finite(now)||now-lastAt<gap)return false
   if(last&&angleDeg(last,dir)<minDeg)return false
   lastAt=now;last=[dir[0],dir[1],dir[2]]
   return true
  },
  /** A new beam: its fired direction counts as already sent (an aim that never moves sends nothing). */
  start(dir,now){lastAt=finite(now)?now:-Infinity;last=dir?[dir[0],dir[1],dir[2]]:null},
  reset(){lastAt=-Infinity;last=null},
 }
}

/** Yaw (rad) facing `dir` horizontally, in the avatar convention (yaw 0 faces -Z). */
export function yawOf(dir){return Math.atan2(-dir[0],-dir[2])}

/**
 * How much the body turns with its beam: in over the thrust, fully while the beam plays, back over the follow-through.
 * (Its rotation is otherwise the player's own.)
 */
export function followWeight(clock){
 if(!clock||!clock.fired||clock.done)return 0
 if(clock.phase==='thrust')return clamp(clock.phaseT,0,1)
 if(clock.phase==='beam')return 1
 if(clock.phase==='follow')return 1-clamp(clock.phaseT,0,1)
 return 0
}

/** The body's yaw: the player's own, turned toward the beam's horizontal direction by `weight` (shortest way). */
export function followYaw(actorYaw,dir,weight){
 if(!(weight>0)||Math.hypot(dir[0],dir[2])<.05)return actorYaw
 const d=Math.atan2(Math.sin(yawOf(dir)-actorYaw),Math.cos(yawOf(dir)-actorYaw))
 return actorYaw+d*clamp(weight,0,1)
}
