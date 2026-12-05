import type {VolleyBook,Shot} from './book.mjs'
import type {Hand,Judged} from './rules.mjs'
export const DEMO_SHOTS:number
export interface VolleyController{
 press(hand:Hand|'auto',source?:string):Shot|null
 release(hand:Hand|'auto'):void
 setHeld(held:boolean):void
 auto():boolean
 tick():void
 cancel():void
 readonly state:{held:boolean;pressAt:number|null;demo:{shots:number;next:number}|null;last:object|null}
}
export function createVolleyController(deps:{book:VolleyBook;now:()=>number;getLocalId:()=>string|null;emit:(payload:object)=>void;aim:(hand:Hand|'both',finish:boolean)=>({origin:number[];target:number[]}|null);isEnabled?:()=>boolean;onShot?:(shot:Shot,result:Judged|null)=>void}):VolleyController
