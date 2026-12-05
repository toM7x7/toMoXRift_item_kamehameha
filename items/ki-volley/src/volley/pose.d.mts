import type {Volley} from './book.mjs'
export const EXT_S:number,HOLD_S:number,IN_S:number,HELD_IN_S:number,OUT_S:number,FIN_IN_S:number,FIN_HOLD_S:number,FIN_OUT_S:number
export function thrustEnvelope(s:number,interval:number):number
export function finishEnvelope(s:number):number
import type {PoseFrame} from '../pose-lib/authoring/types.d.mts'
export type VolleyFrame=PoseFrame&{weight:number;phase:string;extension:{left:number;right:number}}
export type VolleySampler=(clip:unknown,info:unknown,v:Volley,now:number,opts?:{inS?:number})=>VolleyFrame|null
export function createVolleySampler(lib:{lerpFrame:Function;resolvedKeys:Function}):VolleySampler
