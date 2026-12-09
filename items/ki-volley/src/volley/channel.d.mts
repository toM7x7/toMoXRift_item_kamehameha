import type {Hand} from './rules.mjs'
export function grabIdFor(placementId:string):string
export function interactIdFor(placementId:string,part:string):string
export function channelFor(placementId:string):string
export const MAX_COORD:number
export interface ShotPayload{v:1;t:'shot'|'finish';hand?:Hand;grade?:string;combo:number;power:number;origin:number[];target:number[];seq:number}
export function makeShot(o:{hand?:Hand|null;grade?:string;combo:number;power:number;origin:ArrayLike<number>;target:ArrayLike<number>;seq:number;finish?:boolean}):ShotPayload|null
export function makeHold(on:boolean):{v:1;t:'hold';on:boolean}
export type ClashResult='on'|'win'|'lose'|'draw'
export function makeClash(foe:string,p:number,r:ClashResult):{v:1;t:'clash';foe:string;p:number;r:ClashResult}|null
export function makeBeamClash(by:string,shot:string,d:number,r:ClashResult):{v:1;t:'beam';by:string;shot:string;d:number;r:ClashResult}|null
export type ReadEvent={senderId:string;t:'hold';on:boolean}|{senderId:string;t:'beam';by:string;shot:string;d:number;r:ClashResult}|{senderId:string;t:'clash';foe:string;p:number;r:ClashResult}|{senderId:string;t:'shot'|'finish';hand:Hand|null;grade:string;combo:number;power:number;origin:number[];target:number[];seq:number}
export function readEvent(event:unknown):ReadEvent|null
export function createRateGate(minGapMs?:number):{allow(senderId:string,nowMs:number):boolean}
