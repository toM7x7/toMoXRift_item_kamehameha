// VR: where the charging orb is and where it will fly, from the player's two tracked hands.
// Hands together → the orb sits between them and flies from the chest through that point (pull both hands to the
// hip to charge, push them out to fire). Hands apart → it stays at the holding hand and flies from that shoulder
// through the hand. The same rule on every screen (inputs are the shared vrTracking and the avatar's place).
// Pure and unit-tested (tests/vr-stance.test.mjs).
import {normalize,rotateYaw,validVec} from './anchors.mjs'

const finite=x=>typeof x==='number'&&Number.isFinite(x)

/** Hands closer than this (m) count as "together"... */
export const TWO_HAND_ON_M=.45
/** ...until they are further apart than this (hysteresis, so the orb does not flicker between places). */
export const TWO_HAND_OFF_M=.6
/** The orb glides between the hand and the midpoint over about this long (s). */
export const BLEND_S=.15
/**
 * Chest (where the aim starts) below the eyes, and the shoulder to the side of it, for a 1.5 m eye height (m).
 * 0.3 m = the breastbone: hands pushed out at chest height (about 1.2 m) fire level, not into the ground.
 */
export const CHEST_BELOW_EYE_M=.3
export const SHOULDER_SIDE_M=.17
/** A hand point closer to the chest than this (m) gives no direction (the last one is kept). */
export const MIN_REACH_M=.18

/**
 * Both hands of a VR user in world space from vrTracking (avatar-relative). The axis convention of vrTracking is
 * not documented: if the hands come out behind the body the frame is taken as +Z-forward and turned by π
 * (the same rule as vrHandsMidpoint). @returns {boolean} false when tracking is missing or invalid
 */
export function vrHandsWorld(feet,yaw,vrTracking,outLeft,outRight){
 const l=vrTracking?.leftHand?.position,r=vrTracking?.rightHand?.position
 if(!validVec(l)||!validVec(r)||!validVec(feet)||!finite(yaw))return false
 const mx=(l.x+r.x)/2,my=(l.y+r.y)/2,mz=(l.z+r.z)/2
 if(Math.abs(mx)>3||Math.abs(my)>4||Math.abs(mz)>3)return false
 const y=-mz<-.08?yaw+Math.PI:yaw
 rotateYaw(l,y,outLeft);outLeft.x+=feet.x;outLeft.y+=feet.y;outLeft.z+=feet.z
 rotateYaw(r,y,outRight);outRight.x+=feet.x;outRight.y+=feet.y;outRight.z+=feet.z
 return true
}

const dist=(a,b)=>Math.sqrt((a.x-b.x)**2+(a.y-b.y)**2+(a.z-b.z)**2)

/** One per player. update() once a frame; the result object is reused. */
export function createVrStance(){
 let two=false,w=0,started=false
 const out={valid:false,two:false,w:0,hand:'right',point:{x:0,y:0,z:0},dir:{x:0,y:0,z:-1},chest:{x:0,y:0,z:0}}
 const d={x:0,y:0,z:0}
 return {
  /**
   * left / right: hands (world). feet, yaw, eyeHeight: the avatar. holdPoint: where the held orb is drawn, if known
   * (the hand nearest to it holds it; else the right hand). dt: seconds since the last update.
   */
  update({left,right,feet,yaw,eyeHeight,holdPoint=null},dt){
   if(!validVec(left)||!validVec(right)||!validVec(feet)||!finite(yaw)){out.valid=false;return out}
   const eye=finite(eyeHeight)&&eyeHeight>.25&&eyeHeight<3?eyeHeight:1.5,k=eye/1.5
   const apart=dist(left,right)
   two=two?apart<TWO_HAND_OFF_M*k:apart<TWO_HAND_ON_M*k
   // The first frame starts where it is; afterwards the orb glides.
   const target=two?1:0
   if(!started){w=target;started=true}else{const step=finite(dt)&&dt>0?dt/BLEND_S:0;w=target>w?Math.min(target,w+step):Math.max(target,w-step)}
   const hand=validVec(holdPoint)?(dist(left,holdPoint)<dist(right,holdPoint)?'left':'right'):'right'
   const h=hand==='left'?left:right,s=w*w*(3-2*w)
   out.point.x=h.x+((left.x+right.x)/2-h.x)*s;out.point.y=h.y+((left.y+right.y)/2-h.y)*s;out.point.z=h.z+((left.z+right.z)/2-h.z)*s
   // Chest, sliding toward the holding shoulder when one-handed. Avatar right at yaw 0 is +X (yaw 0 faces -Z).
   const side=(hand==='left'?-1:1)*SHOULDER_SIDE_M*k*(1-s),c=Math.cos(yaw),sn=Math.sin(yaw)
   out.chest.x=feet.x+c*side;out.chest.y=feet.y+eye-CHEST_BELOW_EYE_M*k;out.chest.z=feet.z-sn*side
   d.x=out.point.x-out.chest.x;d.y=out.point.y-out.chest.y;d.z=out.point.z-out.chest.z
   // Hands at the chest give no direction: keep the last one (at first: straight ahead).
   if(Math.sqrt(d.x*d.x+d.y*d.y+d.z*d.z)>=MIN_REACH_M*k)normalize(d,out.dir)
   else if(!out.valid){out.dir.x=-sn;out.dir.y=0;out.dir.z=-c}
   out.valid=true;out.two=two;out.w=s;out.hand=hand
   return out
  },
  reset(){two=false;w=0;started=false;out.valid=false},
  get result(){return out},
 }
}

/** Share of the left / right aim taken from the hands (the rest from the gaze). */
export const HAND_YAW_SHARE=.5
/** Hands turned further than this from the gaze (degrees, left / right) are not taken as aiming. */
export const HAND_YAW_MAX_DEG=70
/** Steepest aim up / down (degrees). */
export const AIM_PITCH_MAX_DEG=60

/**
 * Where a VR player means to fire. People hold and push the orb below their eyes, so the line from the chest through
 * the hands points into the ground; they look at what they shoot. So: up / down from the gaze, left / right half from
 * the hands and half from the gaze (hands turned far from the gaze, or no hand direction: the gaze alone).
 * handDir: the stance direction (chest → hands) or null. gaze: the head's forward. @returns {boolean}
 */
export function vrIntentDir(handDir,gaze,out){
 const gh=Math.hypot(gaze?.x??NaN,gaze?.z??NaN)
 if(!validVec(gaze)||!(gh>1e-4)){if(validVec(handDir))return normalize(handDir,out);return false}
 let hx=gaze.x/gh,hz=gaze.z/gh
 if(validVec(handDir)){
  const l=Math.hypot(handDir.x,handDir.z)
  if(l>1e-4){
   const ax=handDir.x/l,az=handDir.z/l
   if(ax*hx+az*hz>=Math.cos(HAND_YAW_MAX_DEG*Math.PI/180)){
    const bx=hx*(1-HAND_YAW_SHARE)+ax*HAND_YAW_SHARE,bz=hz*(1-HAND_YAW_SHARE)+az*HAND_YAW_SHARE,bl=Math.hypot(bx,bz)
    if(bl>1e-4){hx=bx/bl;hz=bz/bl}
   }
  }
 }
 const lim=AIM_PITCH_MAX_DEG*Math.PI/180
 const pitch=Math.max(-lim,Math.min(lim,Math.atan2(gaze.y,gh))),cp=Math.cos(pitch)
 out.x=hx*cp;out.y=Math.sin(pitch);out.z=hz*cp
 return true
}
