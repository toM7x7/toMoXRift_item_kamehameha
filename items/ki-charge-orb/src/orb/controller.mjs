// The local user's side: every input path → one idempotent gate → the action book + one event.
// No React / three here (unit-tested in tests/controller.test.mjs).
import {createUseGate,createTriggerWatcher} from './input.mjs'
import {AUTO_CHARGE_S,MAX_HOLD_S,canFire,canStartAfter,chargeAt} from './timeline.mjs'
import {makeCancel,makeCharge,makeFire} from './channel.mjs'

/**
 * @param {{
 *  book: import('./actions.mjs').ActionBook,
 *  now: () => number,
 *  getLocalId: () => string | null,
 *  emit: (payload: object) => void,
 *  computeFire: (action: object, charge: number) => ({origin:number[], dir:number[]} | null),
 *  isEnabled?: () => boolean,
 *  intercept?: (source: string) => boolean,
 *  getHue?: () => number | null,
 * }} deps
 */
export function createLocalController({book,now,getLocalId,emit,computeFire,isEnabled=()=>true,intercept=()=>false,getHue=()=>null}){
 let platformUseSeen=false,held=false,hand=null,lastOutcome=null
 const canStart=t=>{
  const id=getLocalId()
  if(!id||!isEnabled())return false
  return canStartAfter(book.get(id),t)
 }
 const gate=createUseGate({canStart})
 const trigger=createTriggerWatcher()

 function begin(auto){
  const id=getLocalId()
  if(!id)return null
  const action=book.begin(id,now(),{isLocal:true,auto})
  if(action)emit(makeCharge(getHue()))
  return action
 }
 /** Release the local charging action: a beam when charged enough, else a fizzle (cancel). */
 function finish(){
  const id=getLocalId(),action=id?book.get(id):null
  if(!action||action.releasedAt!=null)return null
  const t=now(),charge=chargeAt(t-action.startedAt)
  if(canFire(charge)){
   const aim=computeFire(action,charge),payload=aim&&makeFire(charge,aim.origin,aim.dir,getHue())
   if(payload){
    book.release(id,t,{charge:payload.charge,origin:payload.origin,dir:payload.dir})
    emit(payload)
    return lastOutcome='fire'
   }
  }
  book.cancel(id,t)
  emit(makeCancel())
  return lastOutcome='fizzle'
 }

 const api={
  /** Grabbable onUseStart ('grab'), the mouse / XR fallbacks, dev. */
  useStart(source,useHand){
   if(source==='grab')platformUseSeen=true
   if(useHand==='left'||useHand==='right')hand=useHand
   // A press that means something else right now (a push in a beam clash) does not start a charge.
   if(!gate.pressed&&intercept(source))return false
   if(gate.press(source,now())!=='start')return false
   if(!begin(false)){gate.reset();return false}
   return true
  },
  /** Grabbable onUseEnd ('grab'), fallbacks, dev. @returns {'fire'|'fizzle'|null} */
  useEnd(source){
   if(source==='grab')platformUseSeen=true
   if(gate.release(source,now())!=='end')return null
   return finish()
  },
  /** Grab state changed (subscribeGrabbedId). Losing the grab while pressed releases. */
  setHeld(next,xrSources){
   if(next===held)return null
   held=next
   if(next){trigger.arm(xrSources);return null}
   trigger.disarm();hand=null
   return gate.drop(now())==='end'?finish():null
  },
  /** Fallback for hosts without onUseStart: click while holding with pointer lock. */
  mouseDown(button,locked){
   if(!held||button!==0||!locked||platformUseSeen)return false
   return api.useStart('mouse')
  },
  mouseUp(button){
   if(button!==0)return null
   return api.useEnd('mouse')
  },
  /** Fallback for hosts without onUseStart: WebXR trigger edges while holding. */
  xrPoll(sources){
   if(!held)return null
   const {edge}=trigger.poll(sources,hand)
   if(!edge||platformUseSeen)return null
   return edge==='press'?(api.useStart('xr')?'start':null):api.useEnd('xr')
  },
  /** おまかせ: automatic charge, released by tick() after AUTO_CHARGE_S. */
  auto(){
   if(gate.pressed||!canStart(now()))return false
   return !!begin(true)
  },
  /** Per frame: auto release (おまかせ) and the MAX_HOLD_S safety release. */
  tick(){
   const id=getLocalId(),action=id?book.get(id):null
   if(!action||action.releasedAt!=null)return null
   const heldFor=now()-action.startedAt
   if(action.auto&&heldFor>=AUTO_CHARGE_S)return finish()
   if(heldFor>=MAX_HOLD_S){gate.reset();return finish()}
   return null
  },
  /** Abort (unmount, leaving): a charging action becomes a fizzle for everyone. */
  cancel(){
   gate.reset()
   const id=getLocalId(),action=id?book.get(id):null
   if(!action||action.releasedAt!=null)return false
   book.cancel(id,now());emit(makeCancel())
   return true
  },
  get state(){return {pressed:gate.pressed,source:gate.source,held,hand,platformUseSeen,lastOutcome}},
 }
 return api
}
