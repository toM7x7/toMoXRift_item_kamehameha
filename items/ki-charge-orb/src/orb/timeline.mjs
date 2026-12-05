// Pure timeline of one charge → release → beam sequence.
// Every screen (the charger and everyone watching) derives the orb, the beam and the pose
// from the same function of timestamps, so they all play the same sequence.
// Times are seconds on the viewer's own clock (a receiver uses the event's arrival time).

/** Holding "use" this long reaches a full charge. */
export const CHARGE_FULL_S=2.4
/** Below this the release is a small fizzle instead of a beam. */
export const MIN_FIRE_CHARGE=.15
/** Pose phases (seconds). */
export const GATHER_S=.6
export const THRUST_S=.16
export const FOLLOW_S=.45
export const RECOVER_S=.6
/** After a sequence ends, wait this long before the next charge can start. */
export const COOLDOWN_S=.25
/** A remote charge not heard from (charge / hold messages, every 4 s while held) for this long is dropped.
 * There is no limit on the charge itself: it is released only when the charger lets go (spec-beam-v3 K1). */
export const REMOTE_STALE_S=12
/** おまかせ (Interactable): automatic charge time before the release. */
export const AUTO_CHARGE_S=1.6
/** Charge stages: 1 below STAGE_2_AT, 2 below STAGE_3_AT, 3 above. */
export const STAGE_2_AT=.4
export const STAGE_3_AT=.85
/** Orb radius (m). */
export const ORB_RADIUS_IDLE=.12
export const ORB_RADIUS_FULL=.16
export const ORB_RADIUS_SPENT=.07
/** Beam length (m) of the weakest shot (stage 1 at MIN_FIRE_CHARGE) and the full one. */
export const BEAM_LENGTH_MIN=11
export const BEAM_LENGTH_MAX=30
/** A stage crossing while charging plays a short burst (flash, shockwave ring, spark spray). */
export const STAGE_BURST_S=.55
/** Heartbeat period (s) once the charge reaches stage 3 (first beat one period after the crossing). */
export const BEAT_S=.72
/** Fizzle puff duration (s); fits inside the recover phase that follows a fizzle. */
export const FIZZLE_S=.45

export const clamp01=x=>x<0?0:x>1?1:x
const finite=x=>typeof x==='number'&&Number.isFinite(x)
const lerp=(a,b,t)=>a+(b-a)*t
export const easeOutCubic=t=>1-(1-clamp01(t))**3
export const easeInOut=t=>{t=clamp01(t);return t*t*(3-2*t)}

/** Charge level (0..1) after holding for `heldFor` seconds: fast start, slows towards full. */
export function chargeAt(heldFor){
 if(!finite(heldFor)||heldFor<=0)return 0
 return 1-(1-clamp01(heldFor/CHARGE_FULL_S))**1.5
}
/** Inverse of chargeAt: how long one holds to reach `charge`. */
export function heldForCharge(charge){
 if(!finite(charge))return 0
 return (1-(1-clamp01(charge))**(1/1.5))*CHARGE_FULL_S
}
/** 1, 2 or 3. */
export function stageOf(charge){
 const c=finite(charge)?charge:0
 return c<STAGE_2_AT?1:c<STAGE_3_AT?2:3
}
export const canFire=charge=>finite(charge)&&charge>=MIN_FIRE_CHARGE
/** Hold time (s) at which stage 2 / stage 3 begin (≈0.69 s / ≈1.72 s). */
export const STAGE_2_HELD_S=heldForCharge(STAGE_2_AT)
export const STAGE_3_HELD_S=heldForCharge(STAGE_3_AT)
/** 0..1 progress inside the stage of `charge` (stage 1 counts from 0). */
export function stageProgress(charge){
 const c=clamp01(finite(charge)?charge:0),s=stageOf(c)
 return s===1?c/STAGE_2_AT:s===2?(c-STAGE_2_AT)/(STAGE_3_AT-STAGE_2_AT):clamp01((c-STAGE_3_AT)/(1-STAGE_3_AT))
}

// ---------------------------------------------------------------------------------------------
// Stage tables. Every value is [at the start of the stage, at its end] or a constant, so a stage
// crossing is a visible step (masked by the crossing burst) and the inside of a stage still grows.

/** How the orb looks per stage while charging. */
export const ORB_STAGES=Object.freeze([
 null,
 // 1: small and calm
 Object.freeze({radius:[ORB_RADIUS_IDLE,.13],intensity:[1.05,1.4],swirl:.75,filaments:4,sparks:.6,inflow:.6,white:.5}),
 // 2: the wind ring opens, more filaments, brighter, faster swirl
 Object.freeze({radius:[.137,.15],intensity:[1.7,2.1],swirl:1.3,filaments:7,sparks:.85,inflow:.85,white:.75}),
 // 3: full — white-hot core, crackling arcs, aura at the feet, heartbeat
 Object.freeze({radius:[.156,ORB_RADIUS_FULL],intensity:[2.5,2.8],swirl:2,filaments:9,sparks:1,inflow:1,white:1}),
])
/** The resting orb (no charge). */
export const IDLE_ORB=Object.freeze({swirl:1,filaments:4,sparks:.6,white:.45})

/**
 * Beam power per fired stage. radius = cyan sheath (m), length (m), extend/hold/tail (s),
 * core = white core strength, coreWidth = core radius / sheath radius, muzzle = flash size (m),
 * rings = shockwave rings at the origin, sheath = outer spiral sheath (stage 3 only),
 * shake = head recoil sway (rad), impact = terminus flare size (m), flutter = radius flutter.
 */
export const BEAM_STAGES=Object.freeze([
 null,
 Object.freeze({radius:[.04,.055],length:[BEAM_LENGTH_MIN,14],extend:.13,hold:[.53,.72],tail:.22,core:.6,coreWidth:.34,muzzle:.34,rings:1,sheath:0,shake:0,impact:0,flutter:0}),
 Object.freeze({radius:[.09,.12],length:[18,23],extend:.2,hold:[1.2,1.7],tail:.35,core:.9,coreWidth:.36,muzzle:.7,rings:2,sheath:0,shake:.0015,impact:.75,flutter:.02}),
 Object.freeze({radius:[.17,.2],length:[27,BEAM_LENGTH_MAX],extend:.3,hold:[2.45,2.7],tail:.55,core:1.3,coreWidth:.46,muzzle:1.25,rings:3,sheath:1,shake:.006,impact:1.7,flutter:.06}),
])

/**
 * The beam a release with `charge` fires (pure). Stage 1 counts from MIN_FIRE_CHARGE.
 * Pass `out` to reuse an object (per-frame callers).
 */
export function beamPower(charge,out){
 const c=clamp01(finite(charge)?charge:0),stage=stageOf(c),st=BEAM_STAGES[stage]
 const lo=stage===1?MIN_FIRE_CHARGE:stage===2?STAGE_2_AT:STAGE_3_AT,hi=stage===1?STAGE_2_AT:stage===2?STAGE_3_AT:1
 const p=clamp01((c-lo)/(hi-lo)),o=out??{}
 o.stage=stage;o.p=p
 o.radius=lerp(st.radius[0],st.radius[1],p);o.length=lerp(st.length[0],st.length[1],p)
 o.extend=st.extend;o.hold=lerp(st.hold[0],st.hold[1],p);o.tail=st.tail;o.total=o.extend+o.hold+o.tail
 o.core=st.core;o.coreWidth=st.coreWidth;o.muzzle=st.muzzle;o.rings=st.rings
 o.sheath=st.sheath;o.shake=st.shake;o.impact=st.impact;o.flutter=st.flutter
 return o
}
const POWER_T={},POWER_B={}
/** Beam segments (s): the head runs out, the beam holds, the tail lets go (per stage). */
export function beamTiming(charge){
 const p=beamPower(charge,POWER_T)
 return {extend:p.extend,hold:p.hold,tail:p.tail,total:p.total}
}
export const beamDuration=charge=>beamPower(charge,POWER_T).total
export const beamLength=charge=>beamPower(charge,POWER_T).length
/** Radius (m) of the cyan sheath. */
export const beamRadius=charge=>beamPower(charge,POWER_T).radius
/** Orb radius (m) for a charge (stepped by stage). */
export function orbRadiusFor(charge){
 const c=clamp01(finite(charge)?charge:0),st=ORB_STAGES[stageOf(c)]
 return lerp(st.radius[0],st.radius[1],stageProgress(c))
}

/**
 * The short burst after a stage crossing (pure in the clock): stage 2 or 3, p 0..1 through
 * STAGE_BURST_S. Crossings are fixed hold times, so it keeps playing into a release that
 * follows right after it. Pass `out` to reuse an object.
 */
export function stageBurst(clock,out){
 const o=out??{active:false,stage:0,p:0}
 o.active=false;o.stage=0;o.p=0
 if(!clock||clock.done||clock.phase==='idle')return o
 const elapsed=clock.heldFor+clock.releasedFor
 for(let s=3;s>=2;s--){
  const at=s===3?STAGE_3_HELD_S:STAGE_2_HELD_S
  if(clock.heldFor<at)continue
  const p=(elapsed-at)/STAGE_BURST_S
  if(p>=0&&p<1){o.active=true;o.stage=s;o.p=p}
  break
 }
 return o
}

/** Seconds since the charge reached stage 3 while still held (≤0 before / -1 after a release). */
export function fullFor(clock){
 if(!clock||(clock.phase!=='gather'&&clock.phase!=='charge'))return -1
 return clock.heldFor-STAGE_3_HELD_S
}
/** Heartbeat pulse 0..1 ("lub-dub") at full charge; beats at k·BEAT_S (k ≥ 1) after the crossing. */
export function heartbeat(full){
 if(!finite(full)||full<BEAT_S)return 0
 const ph=full%BEAT_S
 const lub=Math.exp(-ph/.085),dub=ph>=.19?.6*Math.exp(-(ph-.19)/.075):0
 return Math.min(1,lub+dub)
}
/** How many heartbeats have played after `full` seconds at stage 3. */
export const beatCount=full=>finite(full)&&full>=BEAT_S?Math.floor(full/BEAT_S):0

/**
 * Extra seconds a beam holds beyond its stage's hold (a beam clash keeps both beams up while they push; clash.mjs).
 * Read from the action (`action.extra`) or a clock made from it.
 */
export const extraOf=x=>x&&finite(x.extra)&&x.extra>0?x.extra:0

/** Did this released action fire a beam (as opposed to a fizzle / cancel)? */
export function firedOf(action){
 if(!action||action.releasedAt==null)return false
 if(action.outcome==='fire')return true
 if(action.outcome==='fizzle')return false
 return canFire(action.charge)
}

function segmentsOf(action){
 if(firedOf(action))return [['thrust',THRUST_S],['beam',beamDuration(action.charge)+extraOf(action)],['follow',FOLLOW_S],['recover',RECOVER_S]]
 return [['recover',RECOVER_S]]
}

/** When the whole sequence (including recover) is over; null while still charging. */
export function actionEndsAt(action){
 if(!action||action.releasedAt==null)return null
 let t=action.releasedAt
 for(const [,d] of segmentsOf(action))t+=d
 return t
}

/** May a new charge start now after `prev` (the same user's last action)? */
export function canStartAfter(prev,now){
 if(!prev)return true
 const end=actionEndsAt(prev)
 return end!==null&&now>=end+COOLDOWN_S
}

const IDLE=Object.freeze({phase:'idle',heldFor:0,releasedFor:0,charge:0,phaseT:0,stage:1,fired:false,done:true,beamT:-1})

/**
 * Where an action is at `nowSec`.
 * action = {startedAt, releasedAt|null, charge (fired charge once released), dir, origin, userId, outcome?}
 * @returns {{phase:'idle'|'gather'|'charge'|'thrust'|'beam'|'follow'|'recover',heldFor:number,releasedFor:number,charge:number,phaseT:number,stage:number,fired:boolean,done:boolean,beamT:number}}
 */
export function poseClock(action,nowSec){
 if(!action||!finite(action.startedAt)||!finite(nowSec))return IDLE
 const released=action.releasedAt!=null&&finite(action.releasedAt)
 const end=released?Math.max(action.releasedAt,action.startedAt):nowSec
 const heldFor=Math.max(0,end-action.startedAt)
 if(!released){
  const charge=chargeAt(heldFor)
  if(heldFor<GATHER_S)return {phase:'gather',heldFor,releasedFor:0,charge,phaseT:heldFor/GATHER_S,stage:stageOf(charge),fired:false,done:false,beamT:-1}
  return {phase:'charge',heldFor,releasedFor:0,charge,phaseT:clamp01((heldFor-GATHER_S)/(CHARGE_FULL_S-GATHER_S)),stage:stageOf(charge),fired:false,done:false,beamT:-1}
 }
 const releasedFor=Math.max(0,nowSec-action.releasedAt)
 const charge=finite(action.charge)?clamp01(action.charge):chargeAt(heldFor)
 const fired=firedOf({...action,charge})
 const beamT=fired?releasedFor-THRUST_S:-1,extra=extraOf(action)
 let t=releasedFor
 for(const [phase,d] of segmentsOf({...action,charge})){
  if(t<d)return {phase,heldFor,releasedFor,charge,phaseT:d>0?t/d:1,stage:stageOf(charge),fired,done:false,beamT,extra}
  t-=d
 }
 return {phase:'idle',heldFor,releasedFor,charge,phaseT:1,stage:stageOf(charge),fired,done:true,beamT,extra}
}

function resetLook(o){
 o.radius=ORB_RADIUS_IDLE;o.intensity=1;o.ring=0;o.inflow=0;o.burst=0;o.charge=0;o.stage=1
 o.swirl=IDLE_ORB.swirl;o.filaments=IDLE_ORB.filaments;o.sparks=IDLE_ORB.sparks;o.white=IDLE_ORB.white
 o.arcs=0;o.aura=0;o.beat=0;o.flash=0;o.shockP=0;o.shockA=0;o.sprayP=0;o.sprayA=0;o.burstStage=0
 return o
}
const BURST={active:false,stage:0,p:0}

/**
 * How the orb looks for a clock (pure; the VFX only maps this to uniforms). Pass `out` to reuse
 * an object per frame.
 * radius (m), intensity (≈1 idle), ring (equatorial wind ring 0..1, from stage 2),
 * inflow (in-falling streaks 0..1), burst (thrust flash 0..1), swirl (flow speed ×),
 * filaments (Blender filaments shown), sparks (share of orbiting sparks), white (core tint 0..1),
 * arcs (stage-3 crackle 0..1), aura (stage-3 aura at the feet 0..1), beat (heartbeat pulse 0..1),
 * flash / shockP / shockA / sprayP / sprayA / burstStage (the stage-crossing burst).
 */
export function orbLook(clock,out){
 const look=resetLook(out??{})
 const c=clock??IDLE
 if(c.phase==='idle')return look
 const charge=clamp01(c.charge),stage=c.stage>=1&&c.stage<=3?c.stage:stageOf(charge),st=ORB_STAGES[stage]
 const sp=stageProgress(charge),rc=orbRadiusFor(charge),bright=lerp(st.intensity[0],st.intensity[1],sp)
 // Crossing ramps. A remote viewer's hold can be a little shorter than the fired charge says:
 // then the stage is shown fully (no ramp) rather than not at all.
 const since2=c.heldFor-STAGE_2_HELD_S,since3=c.heldFor-STAGE_3_HELD_S
 const ring=stage>=2?(since2>=0?easeInOut(since2/.25):1):0
 const arcs=stage>=3?(since3>=0?easeInOut(since3/.2):1):0
 const aura=stage>=3?(since3>=0?easeInOut(since3/.45):1):0
 look.charge=charge;look.stage=stage
 look.swirl=st.swirl;look.filaments=st.filaments;look.sparks=st.sparks;look.white=st.white
 switch(c.phase){
  case 'gather':
   look.radius=rc;look.intensity=lerp(1,bright,c.phaseT);look.inflow=c.phaseT*st.inflow;look.ring=ring;break
  case 'charge':{
   const beat=stage>=3?heartbeat(fullFor(c)):0
   look.radius=rc*(1+.03*Math.sin(c.heldFor*9*(1+charge)))*(1+.06*beat)
   look.intensity=bright+.6*beat;look.inflow=st.inflow;look.ring=ring;look.arcs=arcs;look.aura=aura*(.75+.25*beat);look.beat=beat;break
  }
  case 'thrust':
   look.radius=rc*(1+.2*Math.sin(Math.PI*c.phaseT));look.intensity=Math.max(bright,1.6)+.8
   look.ring=ring*(1-c.phaseT);look.arcs=arcs*(1-c.phaseT);look.aura=aura*.75;look.burst=c.phaseT;break
  case 'beam':{
   const k=easeOutCubic(c.phaseT)
   look.radius=lerp(rc,ORB_RADIUS_SPENT,k);look.intensity=lerp(1.6+.5*stage,.7,k);look.burst=1-k;look.charge=charge*(1-k);look.aura=aura*.75*(1-k);break
  }
  case 'follow':
   look.radius=ORB_RADIUS_SPENT;look.intensity=.7;look.stage=1
   look.swirl=IDLE_ORB.swirl;look.filaments=IDLE_ORB.filaments;look.sparks=IDLE_ORB.sparks;look.white=IDLE_ORB.white;break
  case 'recover':{
   const from=c.fired?ORB_RADIUS_SPENT:rc,k=easeInOut(c.phaseT)
   look.radius=lerp(from,ORB_RADIUS_IDLE,k);look.intensity=lerp(c.fired?.7:1.2,1,k);look.charge=0;look.stage=1
   look.swirl=IDLE_ORB.swirl;look.filaments=IDLE_ORB.filaments;look.sparks=IDLE_ORB.sparks;look.white=IDLE_ORB.white;break
  }
 }
 const b=stageBurst(c,BURST)
 if(b.active){
  const k=b.stage===3?1:.7
  look.burstStage=b.stage
  look.flash=k*(1-b.p)**2
  look.shockP=b.p;look.shockA=k*(1-b.p)**1.5
  look.sprayP=b.p;look.sprayA=(1-b.p)**1.2
  look.intensity+=1.2*look.flash
 }
 return look
}

const RING_POOL_SIZE=3
function blankBeam(){
 return {active:false,head:0,tail:0,radius:0,alpha:0,length:0,t:0,stage:1,core:0,coreWidth:.36,sheath:0,wobX:0,wobY:0,
  muzzle:{size:0,alpha:0},impact:{size:0,alpha:0},rings:[],ringPool:Array.from({length:RING_POOL_SIZE},()=>({along:0,radius:0,alpha:0}))}
}
function resetBeam(o){
 o.active=false;o.head=0;o.tail=0;o.radius=0;o.alpha=0;o.length=0;o.t=0;o.stage=1;o.core=0;o.coreWidth=.36;o.sheath=0;o.wobX=0;o.wobY=0
 o.muzzle.size=0;o.muzzle.alpha=0;o.impact.size=0;o.impact.alpha=0;o.rings.length=0
 return o
}

/**
 * The beam at a clock (pure): segment [tail, head] along dir (m from the origin), radius, alpha,
 * the muzzle bloom, the shockwave rings (positions along the beam, radius, alpha) and the
 * per-stage power (core, coreWidth, sheath, head sway wobX/wobY in rad, terminus impact flare).
 * Inactive outside the beam phase (and its muzzle flash during the thrust). Pass `out` (from a
 * previous call) to reuse it per frame.
 */
export function beamLook(clock,out){
 const o=resetBeam(out??blankBeam())
 if(!clock||!clock.fired)return o
 const pw=beamPower(clock.charge,POWER_B),L=pw.length,r=pw.radius,t=clock.beamT,extra=extraOf(clock)
 pw.hold+=extra;pw.total+=extra
 o.stage=pw.stage
 // The muzzle blooms from the release (through the thrust) and decays during the beam.
 const rf=clock.releasedFor
 const muzzleAlpha=rf<THRUST_S?rf/THRUST_S:Math.exp(-(rf-THRUST_S)*(3.2-.3*pw.stage))
 const muzzleSize=pw.muzzle*(.5+.5*clamp01(rf/(THRUST_S+.2))),inBeam=t>=0&&t<=pw.total
 if(t<0||inBeam){o.muzzle.size=muzzleSize;o.muzzle.alpha=clamp01(muzzleAlpha)}
 if(!inBeam)return o
 let head=L,tail=0,radius=r,alpha=1,grow=1
 if(t<pw.extend){const k=t/pw.extend;head=L*easeOutCubic(k);radius=r*(.55+.45*k);grow=.4+.6*k}
 else if(t>pw.extend+pw.hold){
  const k=clamp01((t-pw.extend-pw.hold)/pw.tail)
  tail=L*k*k;radius=r*(1-.45*k);alpha=1-k*k
 }
 radius*=1+pw.flutter*Math.sin(t*47)
 o.active=true;o.head=head;o.tail=tail;o.radius=radius;o.alpha=alpha;o.length=L;o.t=t
 o.core=pw.core*(1+(pw.stage===3?.12*Math.sin(t*23):0));o.coreWidth=pw.coreWidth;o.sheath=pw.sheath*alpha
 if(pw.shake>0){
  // Recoil: strongest while the head runs out, settling into a steady tremble.
  const env=t<pw.extend?1:.5+.5*Math.exp(-(t-pw.extend)*2.5)
  o.wobX=pw.shake*env*(Math.sin(t*31)+.6*Math.sin(t*57+1.3)+.3*Math.sin(t*97+.4))/1.9
  o.wobY=pw.shake*env*(Math.sin(t*37+2.1)+.6*Math.sin(t*61+.7)+.3*Math.sin(t*89+2.9))/1.9
 }
 if(pw.impact>0){o.impact.size=pw.impact*grow*(1+.15*Math.sin(t*29));o.impact.alpha=alpha*(pw.stage===3?.95:.6)}
 const pool=o.ringPool??(o.ringPool=blankBeam().ringPool),spread=pw.stage===3?7:5
 for(let i=0;i<pw.rings&&i<pool.length;i++){
  const p=(t-i*.13)/.6
  if(p<0||p>1)continue
  const ring=pool[i]
  ring.along=.12+.5*i+1.4*p;ring.radius=r*(1.5+spread*p);ring.alpha=(1-p)**1.5
  o.rings.push(ring)
 }
 return o
}

// ---------------------------------------------------------------------------------------------
// Infusing (spec-beam-v3 P1, shape A+D): every "use" press while the beam plays pours more ki in at the palms.
// A swelling runs from the palms to the head, the beam stays a little thicker behind it, the head swells when it
// arrives, and the beam lasts longer. The same in a clash and alone.

/** Each press keeps the beam up this much longer... */
export const INFUSE_EXTRA_S=.2
/** ...up to this much in all. */
export const INFUSE_EXTRA_MAX_S=4
/** Thickness a press adds behind its swelling (share of the radius), fading with INFUSE_DECAY_S... */
export const INFUSE_FILL=.11
export const INFUSE_DECAY_S=.8
/** ...at most this much in all. */
export const INFUSE_MAX=.5
/** The swelling runs this fast (m/s) from the palms toward the head. */
export const PULSE_SPEED=18
/** The newest presses drawn as swellings. */
export const PULSE_SLOTS=8
/** The head swells for each swelling that arrives, fading over this long (s). */
export const FLARE_DECAY_S=1.2
export const FLARE_PER_PULSE=.18
/** Presses kept on an action (the older ones no longer show). */
const PRESS_KEEP=16

/** May a press infuse the beam of this clock (from the thrust until its tail starts)? */
export function canInfuse(action,clock){
 if(!action||!clock||!clock.fired||action.cut)return false
 if(clock.phase==='thrust')return true
 if(clock.phase!=='beam')return false
 const pw=beamPower(clock.charge,POWER_T)
 return clock.beamT<pw.extend+pw.hold+extraOf(clock)
}

/** A press pours ki into a fired action's beam at `now` (does not check canInfuse). n presses spaced 0.05 s apart. */
export function infuse(action,now,n=1){
 if(!action||!finite(now))return
 const list=action.presses??(action.presses=[])
 for(let i=0;i<n;i++){
  list.push(now+.05*i)
  const added=action.infused??0
  if(added<INFUSE_EXTRA_MAX_S-1e-9){const d=Math.min(INFUSE_EXTRA_S,INFUSE_EXTRA_MAX_S-added);action.infused=added+d;action.extra=extraOf(action)+d}
 }
 if(list.length>PRESS_KEEP)list.splice(0,list.length-PRESS_KEEP)
}

/**
 * How the infused ki looks at `now` (pure): ages (s) of the newest PULSE_SLOTS presses (-1 = none, oldest first),
 * fill = the thickness added at the palms (0..INFUSE_MAX), flare = how much the head has swollen (0..1).
 * headM: the head's distance (m) from the palms now.
 */
export function infuseLook(action,now,headM,out){
 const o=out??{ages:new Array(PULSE_SLOTS).fill(-1),fill:0,flare:0,count:0}
 o.ages.fill(-1);o.fill=0;o.flare=0;o.count=0
 const list=action?.presses
 if(!list||!list.length||!finite(now))return o
 const from=Math.max(0,list.length-PULSE_SLOTS),reach=Math.max(0,finite(headM)?headM:0)
 let fill=0,flare=0
 for(let i=0;i<list.length;i++){
  const age=now-list[i]
  if(!(age>=0))continue
  o.count++
  fill+=INFUSE_FILL*Math.exp(-age/INFUSE_DECAY_S)
  const since=age-reach/PULSE_SPEED
  if(since>=0)flare+=FLARE_PER_PULSE*Math.exp(-since/FLARE_DECAY_S)
  if(i>=from)o.ages[i-from+(PULSE_SLOTS-Math.min(PULSE_SLOTS,list.length))]=age
 }
 o.fill=Math.min(INFUSE_MAX,fill);o.flare=Math.min(1,flare)
 return o
}

/** The small puff when a release is under-charged (or cancelled). */
export function fizzleLook(clock,out){
 const o=out??{active:false,p:0,radius:0,alpha:0}
 o.active=false;o.p=0;o.radius=0;o.alpha=0
 if(!clock||clock.fired||clock.phase!=='recover')return o
 const p=clamp01(clock.releasedFor/FIZZLE_S)
 if(p>=1)return o
 const r=orbRadiusFor(clock.charge)
 o.active=true;o.p=p;o.radius=r*(1.2+2.2*easeOutCubic(p));o.alpha=(1-p)**2
 return o
}
