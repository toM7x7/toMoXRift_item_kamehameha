import type {V3} from './anchors.mjs'
export declare const TWO_HAND_ON_M:number
export declare const TWO_HAND_OFF_M:number
export declare const BLEND_S:number
export declare const CHEST_BELOW_EYE_M:number
export declare const SHOULDER_SIDE_M:number
export declare const MIN_REACH_M:number
export declare function vrHandsWorld(feet:V3,yaw:number,vrTracking:{leftHand?:{position?:V3};rightHand?:{position?:V3}}|undefined|null,outLeft:V3,outRight:V3):boolean
export interface VrStanceResult{valid:boolean;two:boolean;w:number;hand:'left'|'right';point:V3;dir:V3;chest:V3}
export interface VrStance{
 update(input:{left:V3;right:V3;feet:V3;yaw:number;eyeHeight:number;holdPoint?:V3|null},dt:number):VrStanceResult
 reset():void
 readonly result:VrStanceResult
}
export declare function createVrStance():VrStance
export declare const HAND_YAW_SHARE:number
export declare const HAND_YAW_MAX_DEG:number
export declare const AIM_PITCH_MAX_DEG:number
export declare function vrIntentDir(handDir:V3|null,gaze:V3|null,out:V3):boolean
