// Sound cue sheet + schedule (pure; no Web Audio here, unit-tested in tests/audio-cues.test.mjs).
// Every cue is derived from the same shared timeline as the visuals (poseClock / the action's
// timestamps), so the charger and everyone watching hear the same sequence at the same moments.
// The user drops real files into public/ (directly in the root: Windows uploads 404 on public
// subfolders); a missing file falls back to the procedural stand-in in synth.mjs.
import {BEAT_S,MIN_FIRE_CHARGE,STAGE_2_HELD_S,STAGE_3_HELD_S,THRUST_S,beamPower,canFire,chargeAt,clamp01,extraOf,stageOf} from '../orb/timeline.mjs'

const finite=x=>typeof x==='number'&&Number.isFinite(x)
/** Scratch for beamPower (the schedule runs per frame; no allocations). */
const PW={}

/** Item-wide output level (each placed orb has its own master gain). */
export const MASTER_GAIN=.55

/**
 * The cue sheet. file: name in public/ root (null = always procedural). bus: 'orb' plays at the
 * orb, 'beam' at the beam (nearest point to the listener). gain: mix level before MASTER_GAIN.
 * seconds: target length [min, max] for a file (loops: one seamless cycle).
 */
export const CUES=Object.freeze({
 'hum':         Object.freeze({file:'se-orb-hum.ogg',     loop:true, bus:'orb', gain:.12,seconds:[2,6]}),
 'grab':        Object.freeze({file:'se-grab.ogg',        loop:false,bus:'orb', gain:.35,seconds:[.15,.5]}),
 'charge-start':Object.freeze({file:'se-charge-start.ogg',loop:false,bus:'orb', gain:.4, seconds:[.4,.8]}),
 'charge-loop': Object.freeze({file:'se-charge-loop.ogg', loop:true, bus:'orb', gain:.45,seconds:[1,4]}),
 'stage-2':     Object.freeze({file:'se-stage2.ogg',      loop:false,bus:'orb', gain:.55,seconds:[.5,1]}),
 'stage-3':     Object.freeze({file:'se-stage3.ogg',      loop:false,bus:'orb', gain:.75,seconds:[.8,1.5]}),
 'full-loop':   Object.freeze({file:'se-full-loop.ogg',   loop:true, bus:'orb', gain:.4, seconds:[1,4]}),
 'beat':        Object.freeze({file:'se-heartbeat.ogg',   loop:false,bus:'orb', gain:.5, seconds:[.3,.6]}),
 'fire':        Object.freeze({file:'se-fire.ogg',        loop:false,bus:'beam',gain:.7, seconds:[.6,1.2]}),
 'fire-boom':   Object.freeze({file:'se-fire-boom.ogg',   loop:false,bus:'beam',gain:.8, seconds:[1.2,2.5]}),
 'beam-loop':   Object.freeze({file:'se-beam-loop.ogg',   loop:true, bus:'beam',gain:.45,seconds:[1,3]}),
 'beam-tail':   Object.freeze({file:'se-beam-tail.ogg',   loop:false,bus:'beam',gain:.4, seconds:[.5,1]}),
 'fizzle':      Object.freeze({file:'se-fizzle.ogg',      loop:false,bus:'orb', gain:.4, seconds:[.3,.6]}),
 'cancel':      Object.freeze({file:'se-cancel.ogg',      loop:false,bus:'orb', gain:.45,seconds:[.4,.8]}),
})
export const CUE_IDS=Object.freeze(Object.keys(CUES))

/** Stage colour of the beam sound: thin and quick at 1, fat and long at 3. */
export const BEAM_SOUND=Object.freeze([
 null,
 Object.freeze({fire:.55,fireRate:1.3, loop:.5, loopRate:1.35,cutoff:3200, tail:.55}),
 Object.freeze({fire:.8, fireRate:1,   loop:.75,loopRate:1,   cutoff:5500, tail:.8}),
 Object.freeze({fire:1,  fireRate:.85, loop:1,  loopRate:.82, cutoff:12000,tail:1}),
])

/** Accepted formats for a slot, most compatible first (iPhone Safari may not decode OGG). */
export const CUE_EXTENSIONS=Object.freeze(['.mp3','.m4a','.ogg','.wav'])
/**
 * The file used for a cue: the slot's name with any accepted extension that is present in public/ root
 * (`present`, listed at build time so a missing file is never requested), or null for the stand-in.
 * Without `present` the slot name itself is returned.
 */
export function cueFile(id,present){
 const f=CUES[id]?.file;if(!f)return null
 if(!present)return f
 const stem=f.replace(/\.[a-z0-9]+$/i,'')
 for(const ext of CUE_EXTENSIONS)if(present.includes(stem+ext))return stem+ext
 return null
}
/** URL of a cue's file (null = no file: the procedural stand-in plays). Files live in public/ root. */
export function cueUrl(baseUrl,id,present){
 const f=cueFile(id,present)
 return f?`${baseUrl??''}${f}`:null
}

/** What a release sounds like: a beam, a weak fizzle (under MIN_FIRE_CHARGE) or a cancel (charged, then aborted). */
export function releaseCueOf(action){
 if(!action||action.releasedAt==null)return null
 const charge=finite(action.charge)?clamp01(action.charge):chargeAt(action.releasedAt-action.startedAt)
 const fired=action.outcome==='fire'||(action.outcome!=='fizzle'&&canFire(charge))
 return fired?'fire':charge<MIN_FIRE_CHARGE?'fizzle':'cancel'
}

const MAX_BEATS_PER_CALL=64
/** Append a cue when `at` falls in (t0, t1] (an object only when a cue actually plays). */
function pushIn(out,t0,t1,id,at,stage){if(at>t0&&at<=t1)out.push({id,at,stage})}
/**
 * One-shot cues of `action` scheduled in (t0, t1] on the item clock, appended to `out` as
 * {id, at, stage}. Calling it for consecutive windows yields every cue exactly once.
 *  charge-start  startedAt
 *  stage-2/-3    startedAt + STAGE_2_HELD_S / STAGE_3_HELD_S (only if the hold got there)
 *  beat          stage-3 crossing + k·BEAT_S, k ≥ 1, while still held
 *  fire          releasedAt + THRUST_S (the beam leaves the palms), plus fire-boom at stage 3
 *  beam-tail     releasedAt + THRUST_S + extend + hold (the tail lets go)
 *  fizzle/cancel releasedAt (under-charged / aborted)
 */
export function cueEvents(action,t0,t1,out=[]){
 if(!action||!finite(action.startedAt)||!finite(t0)||!finite(t1)||!(t1>t0))return out
 const s=action.startedAt
 const rel=action.releasedAt!=null&&finite(action.releasedAt)?Math.max(action.releasedAt,s):null
 const holdEnd=rel??Infinity
 pushIn(out,t0,t1,'charge-start',s,1)
 const at2=s+STAGE_2_HELD_S,at3=s+STAGE_3_HELD_S
 if(at2<=holdEnd)pushIn(out,t0,t1,'stage-2',at2,2)
 if(at3<=holdEnd){
  pushIn(out,t0,t1,'stage-3',at3,3)
  const end=Math.min(t1,holdEnd)
  let k=Math.max(1,Math.floor((t0-at3)/BEAT_S))
  for(let n=0;n<MAX_BEATS_PER_CALL;n++,k++){
   const at=at3+k*BEAT_S
   if(at>end)break
   pushIn(out,t0,t1,'beat',at,3)
  }
 }
 if(rel!=null){
  const charge=finite(action.charge)?clamp01(action.charge):chargeAt(rel-s)
  const cue=releaseCueOf(action),stage=stageOf(charge)
  if(cue==='fire'){
   const pw=beamPower(charge,PW)
   pushIn(out,t0,t1,'fire',rel+THRUST_S,stage)
   if(stage===3)pushIn(out,t0,t1,'fire-boom',rel+THRUST_S,3)
   pushIn(out,t0,t1,'beam-tail',rel+THRUST_S+pw.extend+pw.hold+extraOf(action),stage)
  }else pushIn(out,t0,t1,cue,rel,stage)
 }
 return out
}

const level=out=>{const o=out??{gain:0,rate:1,cutoff:20000};o.gain=0;o.rate=1;o.cutoff=20000;return o}
/** Fade out right after the release (s). */
export const RELEASE_FADE_S=.12

/** Charge loop: rises with the charge (gain, pitch, brightness) and ducks out after the release. */
export function chargeLoopLevel(clock,out){
 const o=level(out)
 if(!clock||clock.done||clock.phase==='idle')return o
 const c=clamp01(clock.charge),stage=stageOf(c)
 const env=Math.min(1,clock.heldFor/.12)*Math.max(0,1-clock.releasedFor/RELEASE_FADE_S)
 o.gain=env*(.35+.65*c)
 o.rate=.8+.55*c+.08*(stage-1)
 o.cutoff=700*2**(3*c)
 return o
}
/** Full-charge sustain: from the stage-3 crossing while held (swells in over 0.3 s). */
export function fullLoopLevel(clock,out){
 const o=level(out)
 if(!clock||clock.done||clock.phase==='idle')return o
 const since=clock.heldFor-STAGE_3_HELD_S
 if(since<=0)return o
 o.gain=Math.min(1,since/.3)*Math.max(0,1-clock.releasedFor/(RELEASE_FADE_S*.8))
 return o
}
/** Beam sustain: in with the head, holds, lets go with the tail (lengths from beamPower). */
export function beamLoopLevel(clock,out){
 const o=level(out)
 if(!clock||!clock.fired||clock.done)return o
 const pw=beamPower(clock.charge,PW),t=clock.beamT,snd=BEAM_SOUND[pw.stage],hold=pw.hold+extraOf(clock)
 if(!(t>=0&&t<=pw.total+extraOf(clock)))return o
 let env=1
 if(t<pw.extend)env=t/pw.extend
 else if(t>pw.extend+hold){const k=clamp01((t-pw.extend-hold)/pw.tail);env=(1-k)**2}
 o.gain=env*snd.loop;o.rate=snd.loopRate;o.cutoff=snd.cutoff
 return o
}
/** Distance (m) inside which the idle hum is fully audible / beyond which it is silent. */
export const HUM_NEAR=1.2,HUM_FAR=4
/** Idle hum: only near the orb, and quiet while it is charging or spent. */
export function humLevel(clock,distance,out){
 const o=level(out)
 const d=finite(distance)?distance:Infinity
 const near=d<=HUM_NEAR?1:d>=HUM_FAR?0:1-(d-HUM_NEAR)/(HUM_FAR-HUM_NEAR)
 let duck=1
 if(clock&&!clock.done&&clock.phase!=='idle'){
  if(clock.phase==='gather'||clock.phase==='charge')duck=Math.max(0,1-clock.heldFor/.3)
  else if(clock.phase==='recover')duck=clamp01(clock.phaseT)
  else duck=0
 }
 o.gain=near*near*duck
 return o
}
/** Gain / pitch of a one-shot (before CUES[id].gain). */
export function oneShotLevel(id,stage,out){
 const o=level(out)
 const snd=BEAM_SOUND[stage>=1&&stage<=3?stage:1]
 o.gain=1
 if(id==='fire'){o.gain=snd.fire;o.rate=snd.fireRate}
 else if(id==='beam-tail'){o.gain=snd.tail;o.rate=snd.fireRate}
 return o
}
