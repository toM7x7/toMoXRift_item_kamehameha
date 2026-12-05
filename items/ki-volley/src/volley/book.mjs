// Who is firing (local and remote) and every shot still on screen. Pure and clock-agnostic (tests/book.test.mjs).
import {END_AFTER_FINISH_S,END_AFTER_S,freshState,intervalOf,tierOf} from './rules.mjs'
import {shotDoneAt} from './flight.mjs'

/** Shots kept for drawing at most (oldest dropped first). */
export const MAX_SHOTS=96

/**
 * @typedef {{userId:string,t:number,hand:'left'|'right'|null,grade:string,combo:number,power:number,tier:number,origin:number[],target:number[],seq:number,finish:boolean,isLocal:boolean}} Shot
 * @typedef {{t:number,power:number,interval:number,prevT:number|null,prevInterval:number,prevPower:number}} HandShot
 * @typedef {{userId:string,isLocal:boolean,auto:boolean,startedAt:number,lastAt:number,endAt:number,state:{left:number|null,right:number|null,combo:number,lastShot:number|null},hands:{left:HandShot|null,right:HandShot|null},finishAt:number|null,finishPower:number,combo:number,tier:number,count:number}} Volley
 */
export function createVolleyBook(){
 /** @type {Map<string,Volley>} */
 const volleys=new Map()
 /** @type {Shot[]} */
 let shots=[]
 const fresh=(userId,now,isLocal,auto)=>({userId,isLocal,auto,startedAt:now,lastAt:now,endAt:now+END_AFTER_S,state:freshState(),hands:{left:null,right:null},finishAt:null,finishPower:0,combo:0,tier:1,count:0})
 const api={
  /**
   * The volley of this user that a new shot belongs to: the running one, or a new one (also when the last one is
   * over or closed by a finisher).
   */
  open(userId,now,{isLocal=false,auto=false}={}){
   let v=volleys.get(userId)
   if(!v||now>=v.endAt||v.finishAt!=null){v=fresh(userId,now,isLocal,auto);volleys.set(userId,v)}
   if(auto)v.auto=true
   return v
  },
  /** Record a shot (local after judging, remote on arrival). Returns the stored shot, or null when unusable. */
  add(userId,now,{hand=null,grade,combo,power,origin,target,seq,finish=false},{isLocal=false,auto=false}={}){
   if(typeof userId!=='string'||!userId||!Number.isFinite(now))return null
   const v=api.open(userId,now,{isLocal,auto})
   const shot={userId,t:now,hand:finish?null:hand,grade:finish?'finish':grade,combo,power,tier:tierOf(Math.max(1,combo)),origin:[...origin],target:[...target],seq,finish:!!finish,isLocal}
   shots.push(shot)
   if(shots.length>MAX_SHOTS)shots.splice(0,shots.length-MAX_SHOTS)
   v.lastAt=now;v.count++
   if(finish){v.finishAt=now;v.finishPower=power;v.endAt=now+END_AFTER_FINISH_S}
   else{
    const prev=v.hands[hand]
    // The beat this thrust was fired at: its return keeps that pace even when the next shot raises the tier.
    v.hands[hand]={t:now,power,interval:intervalOf(combo),prevT:prev?prev.t:null,prevInterval:prev?prev.interval:intervalOf(combo),prevPower:prev?prev.power:0}
    v.state[hand]=now;v.state.lastShot=now;v.state.combo=combo
    v.endAt=now+END_AFTER_S
   }
   v.combo=combo;v.tier=tierOf(Math.max(1,combo))
   return shot
  },
  get:userId=>volleys.get(userId),
  volleys:()=>[...volleys.values()],
  shots:()=>shots,
  /** End the volleys of users who left; drop finished volleys and shots. Returns user ids whose volley ended. */
  prune(now,isPresent=()=>true){
   const removed=[]
   for(const [id,v] of volleys){
    if(!v.isLocal&&!isPresent(id)&&v.endAt>now)v.endAt=now
    // Keep it for the pose to fade out (0.4 s) after the end.
    if(now>v.endAt+.4){volleys.delete(id);removed.push(id)}
   }
   if(shots.length&&shotDoneAt(shots[0])<now)shots=shots.filter(s=>shotDoneAt(s)>=now)
   return removed
  },
  clear(){volleys.clear();shots=[]},
 }
 return api
}
