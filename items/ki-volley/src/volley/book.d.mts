import type {Hand,VolleyState} from './rules.mjs'
export const MAX_SHOTS:number
export interface Shot{userId:string;t:number;hand:Hand|null;grade:string;combo:number;power:number;tier:number;origin:number[];target:number[];seq:number;finish:boolean;isLocal:boolean;/** Set by the clash hub when this shot flies into a clash (v6). */clash?:{c:import('./clash.mjs').Clash;side:'a'|'b';arrived:boolean}}
export interface HandShot{t:number;power:number;interval:number;prevT:number|null;prevInterval:number;prevPower:number}
export interface Volley{userId:string;isLocal:boolean;auto:boolean;startedAt:number;lastAt:number;endAt:number;state:VolleyState;hands:{left:HandShot|null;right:HandShot|null};finishAt:number|null;finishPower:number;combo:number;tier:number;count:number}
export interface ShotInput{hand?:Hand|null;grade?:string;combo:number;power:number;origin:ArrayLike<number>;target:ArrayLike<number>;seq:number;finish?:boolean}
export interface VolleyBook{
 open(userId:string,now:number,o?:{isLocal?:boolean;auto?:boolean}):Volley
 add(userId:string,now:number,shot:ShotInput,o?:{isLocal?:boolean;auto?:boolean}):Shot|null
 get(userId:string):Volley|undefined
 volleys():Volley[]
 shots():Shot[]
 prune(now:number,isPresent?:(userId:string)=>boolean):string[]
 clear():void
}
export function createVolleyBook():VolleyBook
