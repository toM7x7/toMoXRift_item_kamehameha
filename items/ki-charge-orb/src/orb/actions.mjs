// Per-placement record of who is charging / firing (local and remote), pure and clock-agnostic.
import {REMOTE_STALE_S,chargeAt,heldForCharge,clamp01,canFire,poseClock} from './timeline.mjs'

const finite=x=>typeof x==='number'&&Number.isFinite(x)

export function createActionBook(){
 /** userId → current action */
 const current=new Map()
 /** replaced actions that still play their beam / fizzle (no orb, no pose) */
 let trail=[]

 const retire=action=>{if(action&&action.releasedAt!=null)trail.push(action)}

 return {
  /**
   * Start charging. Idempotent: a user who is already charging keeps the same action.
   * A previous, still playing (released) action moves to the trail so its beam finishes.
   */
  begin(userId,now,{isLocal=false,auto=false}={}){
   if(typeof userId!=='string'||!userId||!finite(now))return null
   const prev=current.get(userId)
   if(prev&&prev.releasedAt==null)return null
   if(prev&&!poseClock(prev,now).done)retire(prev)
   const action={userId,startedAt:now,releasedAt:null,charge:null,dir:null,origin:null,isLocal,auto}
   current.set(userId,action)
   return action
  },
  /**
   * Release: a beam when charge ≥ MIN_FIRE_CHARGE (and dir/origin are given), else a fizzle.
   * A fire without a known charge start (lost 'charge' event) gets a synthetic start.
   */
  release(userId,now,{charge,origin=null,dir=null}={}){
   if(typeof userId!=='string'||!userId||!finite(now))return null
   let action=current.get(userId)
   if(!action||action.releasedAt!=null){
    const c=finite(charge)?clamp01(charge):0
    if(action)retire(action)
    action={userId,startedAt:now-heldForCharge(c),releasedAt:null,charge:null,dir:null,origin:null,isLocal:false,auto:false}
    current.set(userId,action)
   }
   const c=finite(charge)?clamp01(charge):chargeAt(now-action.startedAt)
   const fire=canFire(c)&&!!origin&&!!dir
   action.releasedAt=Math.max(now,action.startedAt)
   action.charge=c
   action.outcome=fire?'fire':'fizzle'
   action.origin=fire?origin:null
   // A copy: a steered beam turns its direction in place.
   action.dir=fire?[dir[0],dir[1],dir[2]]:null
   return action
  },
  /**
   * The shooter steers its beam: where it aims now (unit). Only for a fired action; the beam turns toward it
   * smoothly (steer.mjs). Returns the action, or null when there is no beam to steer.
   */
  aim(userId,dir){
   const action=current.get(userId)
   if(!action||action.releasedAt==null||action.outcome!=='fire'||!action.dir||!Array.isArray(dir)||dir.length!==3)return null
   action.aim=[dir[0],dir[1],dir[2]]
   return action
  },
  /** A remote charger is still there (a 'hold' message): its charge is not dropped as stale. */
  seen(userId,now){
   const action=current.get(userId)
   if(action&&action.releasedAt==null&&finite(now))action.seenAt=now
   return action??null
  },
  /** Cancel a charge (shown as a fizzle). No-op when not charging. */
  cancel(userId,now){
   const action=current.get(userId)
   if(!action||action.releasedAt!=null||!finite(now))return null
   action.releasedAt=Math.max(now,action.startedAt)
   action.charge=chargeAt(action.releasedAt-action.startedAt)
   action.outcome='fizzle'
   return action
  },
  get:userId=>current.get(userId),
  actions:()=>[...current.values()],
  trail:()=>trail,
  /**
   * Drop finished actions, cancel stale remote charges, cancel actions of users who left
   * (`isPresent(userId)` false). Returns the user ids whose current action was removed.
   */
  prune(now,isPresent=()=>true){
   const removed=[]
   for(const [userId,action] of current){
    if(!action.isLocal&&action.releasedAt==null&&(now-Math.max(action.startedAt,action.seenAt??-Infinity)>REMOTE_STALE_S||!isPresent(userId))){
     action.releasedAt=now;action.charge=chargeAt(now-action.startedAt);action.outcome='fizzle'
    }
    // A fizzle of a user who left still plays out (it is short); a beam too.
    if(poseClock(action,now).done){current.delete(userId);removed.push(userId)}
   }
   trail=trail.filter(a=>!poseClock(a,now).done)
   return removed
  },
  /** The action the orb follows: the most recently started one that is still playing. */
  orbOwner(now){
   let best=null
   for(const action of current.values()){
    if(poseClock(action,now).done)continue
    if(!best||action.startedAt>best.startedAt)best=action
   }
   return best
  },
  clear(){current.clear();trail=[]},
 }
}
