export type Hand='left'|'right'
export type Grade='start'|'just'|'good'|'late'|'early'
export interface VolleyState{left:number|null;right:number|null;combo:number;lastShot:number|null}
export interface Judged{grade:Grade;combo:number;power:number;tier:number;offset:number;fill:number}
export const HANDS:readonly Hand[]
export function other(h:Hand):Hand
export const TIER_AT:number[],INTERVAL:number[],TIER_SCALE:number[]
export const JUST_S:number,EARLY_S:number,LATE_S:number,BREAK_S:number,MIN_GAP_S:number,BOTH_S:number,FINISH_MIN_COMBO:number,LONG_PRESS_S:number,END_AFTER_S:number,END_AFTER_FINISH_S:number
export function tierOf(combo:number):number
export function intervalOf(combo:number):number
export function tierScale(combo:number):number
export function readyAt(s:VolleyState,hand:Hand):number
export function fillAt(s:VolleyState,hand:Hand,t:number):number
export function judge(s:VolleyState,hand:Hand,t:number):Judged
export function finishPower(combo:number):number
export function canFinish(combo:number):boolean
export function freshState():VolleyState
export function applyShot(s:VolleyState,hand:Hand,t:number,r:Judged):VolleyState
