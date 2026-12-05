export declare const THRUST_SPEED:number,THRUST_REARM:number
export interface ThrustDetector{step(point:ArrayLike<number>|null,dir:ArrayLike<number>|null,t:number):boolean;reset():void}
export declare function createThrustDetector(o?:{speed?:number;rearm?:number}):ThrustDetector
