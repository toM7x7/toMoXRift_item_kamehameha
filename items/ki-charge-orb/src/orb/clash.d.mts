import type {OrbAction} from './timeline.mjs'
type V3=[number,number,number]|number[]
export declare const CLASH_FACING_DEG:number,CLASH_TOL_M:number,CLASH_TOL_PER_M:number,CLASH_MAX_S:number,CLASH_EDGE:number,PUSH_RATE:number
export declare const EDGE_ZONE:number,EDGE_BOOST:number,SWAY_RATE:number
export declare const START_LEAN:number,MASH_WINDOW_S:number,MASH_MAX_PER_S:number,MASH_WEIGHT:number,CLASH_SEND_S:number,REFEREE_FRESH_S:number,RUSH_SPEED:number,RUSH_HOLD_S:number,CLASH_LINGER_S:number
export interface BeamLine{origin:V3;dir:V3;head:number}
export declare function meetBeams(a:BeamLine,b:BeamLine):{ta:number;tb:number;gap:number;span:number;start:number}|null
export declare function powerOf(stage:number,pressesPerS:number,share?:number):number
export interface ClashStanding{share:number;adv:number;thick:number;fray:number;back:number;backHz:number;dome:number;mouth:number}
export declare function clashStanding(clash:Clash|null|undefined,side:'a'|'b',out?:Partial<ClashStanding>):ClashStanding
export declare function holdUntil(action:OrbAction,until:number,exact?:boolean):void
export declare function clashPoint(oa:V3,ob:V3,p:number,out?:number[]):number[]
export interface Clash{
 key:string;a:string;b:string;actionA:OrbAction;actionB:OrbAction;startedAt:number;p:number;start:number;vel:number
 result:null|'a'|'b'|'draw';endedAt:number|null;remoteP:number;remoteAt:number;remoteSeen:boolean;sentAt:number
 point:number[];originA:number[];originB:number[]
}
export interface PublishedBeam{userId:string;origin:V3;dir:V3;head:number;live:boolean;stage?:number}
export interface ClashHub{
 publish(action:OrbAction,rec:PublishedBeam,now:number):void
 press(userId:string,now:number,n?:number):void
 referee(senderId:string,foe:string,p:number,r:'on'|'win'|'lose'|'draw',now:number):Clash|null
 step(now:number,localId:string|null,frame?:number):boolean
 clashOf(action:OrbAction):{clash:Clash;side:'a'|'b'}|null
 liveClashOf(userId:string):Clash|null
 anyClashOf(userId:string):Clash|null
 clashes():Clash[]
 beamCount():number
 debugBeams():{userId:string;live:boolean;head:number;at:number;clashed:boolean;origin:number[];dir:number[]}[]
 pressRate(userId:string,now:number):number
 forget(actions:Iterable<OrbAction>):void
}
export declare function createClashHub():ClashHub
export declare function clashHubOf(holder:object|null|undefined):ClashHub
export declare function clashedHead(clash:Clash,side:'a'|'b',origin:V3,now:number):number
