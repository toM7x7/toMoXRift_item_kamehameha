// Idempotent "use" input. Several paths can report the same press:
//  - Grabbable onUseStart / onUseEnd (@xrift/world-components 0.62+)
//  - window mousedown / mouseup while holding with pointer lock (fallback for older hosts)
//  - the WebXR trigger (buttons[0]) edges while holding (fallback for older hosts)
//  - the grab ending (drop / place / camera mode)
// They all go through one gate: a press while pressed does nothing, and the release ends once.

/** A press from another path within this time of the previous start is the same click. */
export const ECHO_S=.2

/**
 * @param {{canStart?:(now:number)=>boolean}} [options]
 */
export function createUseGate({canStart}={}){
 let pressed=false,startedAt=-Infinity,startSource=null
 return {
  /** @returns {'start'|null} */
  press(source,now){
   if(pressed)return null
   // A late duplicate of the press that just started and ended (another path reporting it).
   if(startSource&&source!==startSource&&now-startedAt>=0&&now-startedAt<ECHO_S)return null
   if(canStart&&!canStart(now))return null
   pressed=true;startedAt=now;startSource=source
   return 'start'
  },
  /** @returns {'end'|null} */
  release(_source,_now){
   if(!pressed)return null
   pressed=false
   return 'end'
  },
  /** The grab ended while pressed: same as releasing. */
  drop(now){return this.release('drop',now)},
  get pressed(){return pressed},
  get source(){return pressed?startSource:null},
  reset(){pressed=false},
 }
}

/**
 * Edge detector for the WebXR trigger (gamepad buttons[0]) of the controllers.
 * arm() takes a snapshot when the grab starts so an already-held trigger does not count.
 * poll() returns {edge:'press'|'release'|null, hand}.
 * When `hand` is given (known holding hand) only that controller counts.
 */
export function createTriggerWatcher(){
 const prev=new Map()
 let armed=false,pressHand=null
 const read=sources=>{
  const now=new Map()
  for(const s of sources??[]){
   const b=s?.gamepad?.buttons?.[0]
   if(!s||typeof s.handedness!=='string'||!b)continue
   now.set(s.handedness,!!b.pressed)
  }
  return now
 }
 return {
  arm(sources){prev.clear();for(const [h,p] of read(sources))prev.set(h,p);armed=true;pressHand=null},
  disarm(){prev.clear();armed=false;pressHand=null},
  get armed(){return armed},
  poll(sources,hand=null){
   if(!armed)return {edge:null,hand:null}
   const now=read(sources)
   let edge=null,edgeHand=null
   if(pressHand){
    // Released, or the controller went away.
    if(!now.get(pressHand)){edge='release';edgeHand=pressHand;pressHand=null}
   }else{
    for(const [h,p] of now){
     if(hand&&h!==hand)continue
     if(p&&!prev.get(h)){edge='press';edgeHand=h;pressHand=h;break}
    }
   }
   prev.clear();for(const [h,p] of now)prev.set(h,p)
   return {edge,hand:edgeHand}
  },
 }
}
