import type {Shot} from './book.mjs'
/** Impacts at the landing point (flash, ring, smoke, sound); off since v3. */
export const IMPACTS:boolean
export const FADE_U:number
type S=Pick<Shot,'t'|'hand'|'grade'|'power'|'origin'|'target'|'seq'|'finish'>&{tier?:number}
export interface BulletState{phase:'flight'|'impact'|'done';pos:number[];dir:number[];u:number;age:number;impactAge:number;radius:number;tail:number;alpha:number;end:number[];ctrl:number[]}
export interface PuffState{alive:boolean;pos:number[];size:number;alpha:number;heat:number;seed:number}
export const AIM_RANGE:number,MIN_RANGE:number,SPREAD_M:number,MUZZLE_S:number,FLASH_S:number,RING_S:number,PUFF_LIFE_S:number,FINISH_PUFFS:number
export function hash01(n:number,salt?:number):number
export function speedOf(shot:S):number
export function landing(shot:S,out?:number[]):number[]
export function flightTime(shot:S):number
export function controlPoint(shot:S,end:number[],out?:number[]):number[]
export const GROW_FROM:number,GROW_M:number
export function radiusOf(shot:S):number
export function bulletAt(shot:S,now:number,out?:BulletState,end?:ArrayLike<number>|null):BulletState
export function shotDoneAt(shot:S):number
export function puffCount(shot:S):number
export function puffAt(shot:S,k:number,now:number,out?:PuffState):PuffState
