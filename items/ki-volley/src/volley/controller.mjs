// The local player's side: every input → the rules → the book + one event. No React / three here
// (tests/controller.test.mjs).
import {BOTH_S,LONG_PRESS_S,MIN_GAP_S,applyShot,canFinish,finishPower,judge,other,readyAt} from './rules.mjs'
import {makeShot} from './channel.mjs'

/** おまかせ: this many shots on the beat, then the finisher. */
export const DEMO_SHOTS=12

/**
 * @param {{
 *  book: ReturnType<import('./book.mjs').createVolleyBook>,
 *  now: () => number,
 *  getLocalId: () => string | null,
 *  emit: (payload: object) => void,
 *  aim: (hand: 'left'|'right'|'both', finish: boolean) => ({origin:number[], target:number[]} | null),
 *  isEnabled?: () => boolean,
 *  onShot?: (shot: object, result: object|null) => void,
 * }} deps
 */
export function createVolleyController({book,now,getLocalId,emit,aim,isEnabled=()=>true,onShot=()=>{}}){
 let held=false,seq=Math.floor(Math.random()*1e6)
 /** Last key-down time per hand (finisher detection). */
 const downAt={left:-Infinity,right:-Infinity}
 /** The one-button press (click / use button) being held, for the long-press finisher. */
 let pressAt=null,longDone=false
 let demo=null
 let last=null

 const ready=()=>!!getLocalId()&&isEnabled()
 function fire(hand,t,auto=false){
  const id=getLocalId();if(!id)return null
  const v=book.open(id,t,{isLocal:true,auto})
  const s=v.state
  if(s.lastShot!=null&&t-s.lastShot<MIN_GAP_S)return null
  const r=judge(s,hand,t),a=aim(hand,false)
  if(!a)return null
  const payload=makeShot({hand,grade:r.grade,combo:r.combo,power:r.power,origin:a.origin,target:a.target,seq:++seq})
  if(!payload)return null
  const shot=book.add(id,t,{hand,grade:r.grade,combo:r.combo,power:r.power,origin:payload.origin,target:payload.target,seq:payload.seq},{isLocal:true,auto})
  emit(payload);onShot(shot,r)
  last={kind:'shot',hand,...r}
  return shot
 }
 function finish(t,auto=false){
  const id=getLocalId();if(!id)return null
  const v=book.get(id)
  if(!v||v.finishAt!=null||!canFinish(v.combo)||t>=v.endAt)return null
  const a=aim('both',true);if(!a)return null
  const power=finishPower(v.combo)
  const payload=makeShot({finish:true,combo:v.combo,power,origin:a.origin,target:a.target,seq:++seq})
  if(!payload)return null
  const shot=book.add(id,t,{finish:true,combo:v.combo,power,origin:payload.origin,target:payload.target,seq:payload.seq},{isLocal:true,auto})
  emit(payload);onShot(shot,null)
  last={kind:'finish',combo:v.combo,power}
  return shot
 }
 const nextHand=()=>{const v=book.get(getLocalId()??'');const s=v&&now()<v.endAt?v.state:null;if(!s||s.lastShot==null)return 'right';return s.left!=null&&(s.right==null||s.left>s.right)?'right':'left'}

 const api={
  /**
   * A hand's button went down. hand 'left' / 'right' (Z / X, a VR trigger) or 'auto' (click, the use button:
   * the other hand from the last shot).
   */
  press(hand,source='dev'){
   if(!ready()||(!held&&source!=='dev'))return null
   const t=now()
   if(hand==='auto'){
    pressAt=t;longDone=false
    return fire(nextHand(),t)
   }
   if(hand!=='left'&&hand!=='right')return null
   downAt[hand]=t
   // Both hands together closes the volley (when the combo allows it); otherwise it is a normal shot.
   if(t-downAt[other(hand)]<=BOTH_S){const f=finish(t);if(f)return f}
   return fire(hand,t)
  },
  /** A hand's button went up (only the one-button press matters: it ends the long press). */
  release(hand){if(hand==='auto'){pressAt=null;longDone=false}},
  setHeld(next){if(next===held)return;held=next;if(!next){pressAt=null;downAt.left=downAt.right=-Infinity}},
  /** おまかせ: a short volley on the beat that ends with the finisher (works without holding the orb). */
  auto(){
   if(!ready()||demo)return false
   const v=book.get(getLocalId());if(v&&now()<v.endAt)return false
   demo={shots:0,next:now()}
   return true
  },
  /** Per frame: the long-press finisher and the おまかせ volley. */
  tick(){
   const t=now()
   if(pressAt!=null&&!longDone&&t-pressAt>=LONG_PRESS_S){longDone=true;finish(t)}
   if(demo&&t>=demo.next){
    if(demo.shots<DEMO_SHOTS){
     const hand=nextHand()
     if(fire(hand,t,true))demo.shots++
     const v=book.get(getLocalId()??'')
     demo.next=v?readyAt(v.state,other(hand)):t+.3
    }else{finish(t,true);demo=null}
   }
   if(!ready())demo=null
  },
  cancel(){demo=null;pressAt=null},
  get state(){return {held,pressAt,demo:demo?{...demo}:null,last}},
 }
 return api
}
