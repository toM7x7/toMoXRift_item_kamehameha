// Avatar-relative points: pure math on {x,y,z} objects (three's Vector3 works as `out`).
// Avatar frame: feet = PlayerMovement.position (world), yaw = rotation.yaw (0 = facing -Z, same as the three
// camera). forward = (-sin yaw, 0, -cos yaw), right = (cos yaw, 0, -sin yaw).

/** Reference eye height (m) the offsets are written for; scaled by eyeHeight / REF_EYE. */
export const REF_EYE=1.5
const finite=x=>typeof x==='number'&&Number.isFinite(x)
export const validVec=v=>!!v&&finite(v.x)&&finite(v.y)&&finite(v.z)
export function eyeScale(eyeHeight){
 const e=finite(eyeHeight)&&eyeHeight>.5&&eyeHeight<3?eyeHeight:REF_EYE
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
 const sy=Math.sin(yaw),cy=Math.cos(yaw),x=p.x,z=p.z
 out.x=x*cy+z*sy
 out.y=p.y
 out.z=-x*sy+z*cy
 return out
}

/**
 * Both hands of a VR user from vrTracking (avatar-relative → world). The axis convention of vrTracking is not
 * documented: if the hands come out behind the body the frame is taken as +Z-forward and turned by π (same rule as
 * the charge orb's vr-stance).
 * @returns {boolean} false when tracking is missing or invalid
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
