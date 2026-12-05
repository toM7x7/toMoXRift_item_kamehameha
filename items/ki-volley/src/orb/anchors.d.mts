export interface V3{x:number;y:number;z:number}
export const REF_EYE:number
export function validVec(v:unknown):v is V3
export function eyeScale(eyeHeight:number):number
export function avatarPoint<T extends V3>(feet:V3,yaw:number,eyeHeight:number,local:{right:number;up:number;forward:number},out:T):T
export function rotateYaw<T extends V3>(p:V3,yaw:number,out:T):T
export function vrHandsWorld(feet:V3,yaw:number,vrTracking:unknown,outLeft:V3,outRight:V3):boolean
