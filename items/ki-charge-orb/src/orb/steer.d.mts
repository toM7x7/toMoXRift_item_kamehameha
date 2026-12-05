import type {PoseClock} from './timeline.mjs'
export declare const AIM_SEND_GAP_S:number
export declare const AIM_SEND_MIN_DEG:number
export declare const AIM_TAU_S:number
export declare const AIM_MAX_DEG_PER_S:number
export declare function canSteer(clock:PoseClock|null|undefined):boolean
export declare function angleDeg(a:ArrayLike<number>,b:ArrayLike<number>):number
export declare function stepAim(dir:number[],target:ArrayLike<number>,dt:number,tau?:number,maxDegPerS?:number):number[]
export declare function createAimSender(gap?:number,minDeg?:number):{shouldSend(dir:ArrayLike<number>,now:number):boolean;start(dir:ArrayLike<number>|null,now:number):void;reset():void}
export declare function yawOf(dir:ArrayLike<number>):number
export declare function followWeight(clock:PoseClock|null|undefined):number
export declare function followYaw(actorYaw:number,dir:ArrayLike<number>,weight:number):number
