import type {Shot} from './book.mjs'
export const CLASH_FACING_DEG:number,CLASH_TOL_M:number,CLASH_TOL_PER_M:number,STREAM_FRESH_S:number,PUSH_PER_POWER:number,FINISH_PUSH:number
export const EASE_S:number,SILENT_S:number,GIVE_RATE:number,CLASH_EDGE:number,CLASH_MAX_S:number,CLASH_LINGER_S:number,START_LEAN:number,CLASH_SEND_S:number,REFEREE_FRESH_S:number
export const VOLLEY_FORCE_K:number,FORCE_WINDOW_S:number,BEAM_TUG_RATE:number,BEAM_NEAR_M:number,VOLLEY_NEAR_M:number,BEAM_SPAN_M:number,BEAM_MAX_S:number,BALL_R:number,BLOWN_SPEED:number,BLOWN_S:number
export const STREAM_R:number,STREAM_HUE:number
export function beamForceOf(r:{force?:number;power?:number;push?:number}):number
export function volleyForceOf(hits:{t:number;push:number}[],now:number):number
export interface Stream{origin:number[];dir:number[];head:number}
export function meetStreams(a:Stream,b:Stream):{gap:number;span:number;start:number}|null
export function pushOf(shot:Pick<Shot,'power'|'finish'>):number
export interface Clash{key:string;a:string;b:string;startedAt:number;start:number;p:number;target:number;result:null|'a'|'b'|'draw';endedAt:number|null
 originA:number[];originB:number[];point:number[];lastA:number;lastB:number;hitsA:number;hitsB:number;remoteP:number;remoteAt:number;remoteSeen:boolean;sentAt:number;finalSent:boolean
 /** v7: a clash against a kamehameha beam (b = the beam's owner). */
 kind?:'beam'|'orb';shot?:string;ballId?:string;released?:boolean;dir?:number[];d?:number;d0?:number;vel?:number;forceA?:number;forceB?:number;remoteD?:number}
export interface Pop{kind:'hit'|'result';key:string;pos:number[];side:'a'|'b'|null;power:number;finish:boolean;t:number;result?:string;beam?:boolean}
/** ki-link records (see src/link/ki-link.mjs). */
export interface KiBeamLike{kind:string;owner:string;shot:string;pos:number[];dir:number[];len:number;radius:number;live:boolean;force?:number;power?:number;push?:number}
export interface ClashBook{shots():Shot[]}
export interface ClashHub{
 register(book:ClashBook):()=>void
 step(now:number,localId:string|null,frame?:number,beams?:KiBeamLike[],balls?:Record<string,any>[]):boolean
 kiStreams(now:number):Record<string,unknown>[]
 beamReferee(senderId:string,by:string,shot:string,d:number,r:string,now:number,beams?:KiBeamLike[]):Clash|null
 kiBalls(now:number):Record<string,unknown>[]
 routeOf(shot:Shot):number[]|'gone'|null
 referee(senderId:string,foe:string,p:number,r:string,now:number):Clash|null
 drainPops():Pop[]
 clashes():Clash[]
 liveOf(userId:string):Clash|null
 tierOf(userId:string):number
 bookCount():number
}
export function createClashHub():ClashHub
export function clashHubOf(holder:unknown):ClashHub
