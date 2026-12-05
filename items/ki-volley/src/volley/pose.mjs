// The volley pose on top of pose-lib: each hand thrusts and returns on its own clock, the body follows the
// difference of the two, the finisher takes over at the end. Pure apart from pose-lib's key resolution (it caches
// per rig). See docs/design.md §3. The pose-lib functions are passed in (src/volley/sample.mjs binds the item's copy;
// scripts/review-pose.mjs binds the lab's for its checker).

export const EXT_S=.085,HOLD_S=.04,IN_S=.18,OUT_S=.4
/**
 * Blend-in when the arms already wait in the ready key (the orb is held): only the legs still have to come in, so the
 * first thrust is not cut short (at IN_S it peaked at ~78% weight and the hand stayed flat, palm down).
 */
export const HELD_IN_S=.1
export const FIN_IN_S=.13,FIN_HOLD_S=.38,FIN_OUT_S=.5

const clamp=(x,a,b)=>Math.min(b,Math.max(a,x))
const outCubic=u=>1-(1-u)**3
const inOutSine=u=>-(Math.cos(Math.PI*u)-1)/2

/** How far one thrust is out (0..1), s seconds after its shot; it returns in time for the hand's next beat. */
export function thrustEnvelope(s,interval){
 if(!(s>=0))return 0
 // smoothstep: snappy at 75 ms but starting and stopping softly (a cubic-out start turned the upper arm at
 // 7700°/s in the 240 Hz check).
 if(s<EXT_S){const u=s/EXT_S;return u*u*(3-2*u)}
 if(s<EXT_S+HOLD_S)return 1
 const ret=Math.max(.12,1.2*interval)
 return Math.max(0,1-inOutSine(clamp((s-EXT_S-HOLD_S)/ret,0,1)))
}
/** A hand fired again before its last thrust came back: the new thrust starts from where the arm is. */
function handExtension(h,now){
 if(!h)return {e:0,r:0}
 // Each thrust keeps the pace it was fired at (a tier change mid-return made the arm jump back).
 const s=now-h.t,e=thrustEnvelope(s,h.interval),pe=h.prevT==null?0:thrustEnvelope(now-h.prevT,h.prevInterval)
 // Recoil: a short push back that builds in ~20 ms and fades in ~90 ms.
 const r=s>=0?h.power*(1-Math.exp(-s/.02))*Math.exp(-s/.09):0
 return {e:Math.max(e,pe),r}
}
/** The finisher's weight over its own time. */
export function finishEnvelope(s){
 if(!(s>=0))return 0
 if(s<FIN_IN_S){const u=s/FIN_IN_S;return u*u*(3-2*u)}
 if(s<FIN_IN_S+FIN_HOLD_S)return 1
 return Math.max(0,1-inOutSine(clamp((s-FIN_IN_S-FIN_HOLD_S)/FIN_OUT_S,0,1)))
}

/**
 * The solver frame of a volley at `now` (null when it has no weight).
 * @param {import('../pose-lib/authoring/types.d.mts').ActionClip} clip
 * @param {object} info authoringRig(rig)
 * @param {import('./book.mjs').Volley} v
 */
export function createVolleySampler({lerpFrame,resolvedKeys}){return function sampleVolley(clip,info,v,now,{inS=IN_S}={}){
 const keys=resolvedKeys(clip,info)
 const L=handExtension(v.hands.left,now),R=handExtension(v.hands.right,now)
 const x=R.e-L.e
 // Body: the chest swings toward the hand that is out.
 // Both hands out at once (mashing) leaves no twist to drive either shoulder: that part moves toward the
 // two-handed key, whose hands reach without the twist.
 // The hands' rest between shots: the aim key (out in front) when the clip has one, else the ready stance.
 const rest=keys.aim??keys.ready
 const both=Math.min(L.e,R.e)
 let body=x<0?lerpFrame(rest,keys.thrustL,-x):lerpFrame(rest,keys.thrustR,x)
 // Arms: each hand between its chamber and its own thrust, independently.
 let left=lerpFrame(rest,keys.thrustL,L.e),right=lerpFrame(rest,keys.thrustR,R.e)
 if(both>.001){body=lerpFrame(body,keys.finish,both);left=lerpFrame(left,keys.finish,both);right=lerpFrame(right,keys.finish,both)}
 let frame={...body,hands:{...body.hands,left:left.hands.left,right:right.hands.right},fingers:{left:left.fingers.left,right:right.fingers.right},elbows:{...body.elbows,left:left.elbows.left,right:right.elbows.right}}
 if(body.armPlan||left.armPlan||right.armPlan)frame.armPlan={left:left.armPlan?.left,right:right.armPlan?.right}
 if(frame.armPlan&&(!frame.armPlan.left||!frame.armPlan.right))frame.armPlan=undefined
 let phase='volley'
 if(v.finishAt!=null){
  const f=finishEnvelope(now-v.finishAt)
  if(f>0){frame=lerpFrame(frame,keys.finish,f);phase='finish'}
 }else frame=lerpFrame(frame,frame,0) // a private copy (the recoil below writes into it)
 // Recoil of the latest shots (and the finisher, much stronger).
 const fs=v.finishAt!=null?now-v.finishAt:-1
 const fr=fs>=0?v.finishPower*(1-Math.exp(-fs/.03))*Math.exp(-fs/.18):0
 const rec=Math.min(1.6,L.r+R.r)+fr*1.4
 if(rec>0){frame.pelvis.offset[2]-=.018*rec;for(const s of ['left','right'])if(frame.hands[s])frame.hands[s].position[2]-=.018*rec;frame.torso.rot[1]-=2.4*rec;frame.pelvis.offset[1]-=.006*rec}
 // Full power: a fine tremor in the hands.
 if(v.tier>=4&&phase==='volley'){const w=.003*Math.sin(now*2*Math.PI*11);for(const s of ['left','right'])if(frame.hands[s])frame.hands[s].position[1]+=w}
 // In from the host pose, out after the last shot.
 const wIn=inOutSine(clamp((now-v.startedAt)/inS,0,1)),wOut=now>v.endAt?1-inOutSine(clamp((now-v.endAt)/OUT_S,0,1)):1
 const weight=Math.min(wIn,wOut)
 if(weight<=0)return null
 return {...frame,weight,phase,extension:{left:L.e,right:R.e}}
}}
