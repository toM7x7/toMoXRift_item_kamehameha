import test from 'node:test'
import assert from 'node:assert/strict'
import {
 CHARGE_FULL_S,MIN_FIRE_CHARGE,GATHER_S,THRUST_S,FOLLOW_S,RECOVER_S,COOLDOWN_S,STAGE_2_AT,STAGE_3_AT,
 ORB_RADIUS_IDLE,ORB_RADIUS_FULL,BEAM_LENGTH_MIN,BEAM_LENGTH_MAX,
 chargeAt,heldForCharge,stageOf,canFire,beamTiming,beamDuration,beamLength,beamRadius,
 poseClock,actionEndsAt,canStartAfter,orbLook,beamLook,fizzleLook,firedOf,
} from '../src/orb/timeline.mjs'
import {createOrbClock} from '../src/orb/clock.mjs'

const near=(a,b,eps=1e-9)=>assert.ok(Math.abs(a-b)<=eps,`${a} ≈ ${b}`)
const fired=(charge,t0=10,held=heldForCharge(charge))=>({userId:'u',startedAt:t0,releasedAt:t0+held,charge,dir:[0,0,-1],origin:[0,1,0]})

test('charge curve: 0 at press, full at CHARGE_FULL_S, monotonic, inverse matches', ()=>{
 assert.equal(chargeAt(0),0)
 assert.equal(chargeAt(-1),0)
 assert.equal(chargeAt(NaN),0)
 near(chargeAt(CHARGE_FULL_S),1)
 near(chargeAt(CHARGE_FULL_S*3),1)
 let prev=-1
 for(let t=0;t<=CHARGE_FULL_S;t+=.05){const c=chargeAt(t);assert.ok(c>=prev);prev=c}
 for(const c of [.1,.15,.4,.85,.99])near(chargeAt(heldForCharge(c)),c,1e-9)
 // ≈2.4 s to full; a short tap (~0.2 s) is under the fire threshold, ~0.3 s fires
 assert.ok(CHARGE_FULL_S>2.2&&CHARGE_FULL_S<2.6)
 assert.ok(!canFire(chargeAt(.2)))
 assert.ok(canFire(chargeAt(.3)))
 assert.ok(MIN_FIRE_CHARGE>.1&&MIN_FIRE_CHARGE<.2)
})

test('three stages', ()=>{
 assert.equal(stageOf(0),1)
 assert.equal(stageOf(STAGE_2_AT-.01),1)
 assert.equal(stageOf(STAGE_2_AT),2)
 assert.equal(stageOf(STAGE_3_AT-.01),2)
 assert.equal(stageOf(STAGE_3_AT),3)
 assert.equal(stageOf(1),3)
 // stage times are spread across the charge
 const t2=heldForCharge(STAGE_2_AT),t3=heldForCharge(STAGE_3_AT)
 assert.ok(t2>GATHER_S&&t2<t3&&t3<CHARGE_FULL_S,`${t2} ${t3}`)
})

test('beam grows with charge: duration, length 11–30 m (by stage), radius', ()=>{
 assert.equal(beamLength(0),BEAM_LENGTH_MIN)
 assert.equal(beamLength(MIN_FIRE_CHARGE),BEAM_LENGTH_MIN)
 assert.equal(beamLength(1),BEAM_LENGTH_MAX)
 assert.ok(BEAM_LENGTH_MIN>=10&&BEAM_LENGTH_MIN<15&&BEAM_LENGTH_MAX<=30)
 assert.ok(beamDuration(1)>beamDuration(.5)&&beamDuration(.5)>beamDuration(.15))
 assert.ok(beamRadius(1)>beamRadius(.15))
 const t=beamTiming(.7);near(t.total,t.extend+t.hold+t.tail)
})

test('poseClock: idle without an action', ()=>{
 const c=poseClock(null,5)
 assert.equal(c.phase,'idle');assert.equal(c.done,true);assert.equal(c.charge,0)
})

test('poseClock: gather → charge while held', ()=>{
 const a={userId:'u',startedAt:10,releasedAt:null,charge:null,dir:null,origin:null}
 let c=poseClock(a,10)
 assert.equal(c.phase,'gather');assert.equal(c.heldFor,0);assert.equal(c.phaseT,0)
 c=poseClock(a,10+GATHER_S/2)
 assert.equal(c.phase,'gather');near(c.phaseT,.5)
 c=poseClock(a,10+GATHER_S+.01)
 assert.equal(c.phase,'charge');assert.equal(c.releasedFor,0)
 c=poseClock(a,10+CHARGE_FULL_S)
 assert.equal(c.phase,'charge');near(c.phaseT,1);near(c.charge,1);assert.equal(c.stage,3)
 c=poseClock(a,10+20) // still holding: stays full
 assert.equal(c.phase,'charge');near(c.charge,1);assert.equal(c.done,false)
 // a viewer clock slightly behind the start (event skew) never goes negative
 c=poseClock(a,9.9);assert.equal(c.heldFor,0);assert.equal(c.phase,'gather')
})

test('poseClock: release → thrust → beam → follow → recover → idle', ()=>{
 const a=fired(.8),r=a.releasedAt,beam=beamDuration(.8)
 const at=t=>poseClock(a,r+t)
 assert.equal(at(0).phase,'thrust')
 near(at(THRUST_S/2).phaseT,.5)
 assert.equal(at(THRUST_S+.01).phase,'beam')
 near(at(THRUST_S+.01).beamT,.01,1e-9)
 assert.equal(at(THRUST_S+beam-.01).phase,'beam')
 assert.equal(at(THRUST_S+beam+.01).phase,'follow')
 assert.equal(at(THRUST_S+beam+FOLLOW_S+.01).phase,'recover')
 const end=at(THRUST_S+beam+FOLLOW_S+RECOVER_S+.01)
 assert.equal(end.phase,'idle');assert.equal(end.done,true)
 near(actionEndsAt(a),r+THRUST_S+beam+FOLLOW_S+RECOVER_S)
 // charge stays the fired value after release
 near(at(.5).charge,.8);assert.ok(at(0).fired)
})

test('poseClock: an under-charged release fizzles (recover only)', ()=>{
 const a={userId:'u',startedAt:0,releasedAt:.1,charge:chargeAt(.1),dir:null,origin:null}
 assert.ok(!firedOf(a))
 const c=poseClock(a,.15)
 assert.equal(c.phase,'recover');assert.equal(c.fired,false);assert.equal(c.beamT,-1)
 assert.equal(poseClock(a,.1+RECOVER_S+.01).done,true)
 // a forced fizzle (cancel) even with a high charge
 const cancelled={...fired(.9),outcome:'fizzle'}
 assert.equal(poseClock(cancelled,cancelled.releasedAt+.01).phase,'recover')
})

test('poseClock is a pure function of timestamps (same answer for any viewer)', ()=>{
 const a=fired(.6)
 for(const t of [10.2,11,12.5,13.7])assert.deepEqual(poseClock(a,t),poseClock({...a},t))
})

test('cooldown: no new start until the sequence ends + COOLDOWN_S', ()=>{
 const a=fired(.5),end=actionEndsAt(a)
 assert.equal(canStartAfter(null,0),true)
 assert.equal(canStartAfter({...a,releasedAt:null},100),false) // still charging
 assert.equal(canStartAfter(a,end),false)
 assert.equal(canStartAfter(a,end+COOLDOWN_S),true)
})

test('orbLook: idle ≈0.12 m, full charge ≈0.22 m, ring only from stage 2, inflow while charging', ()=>{
 const idle=orbLook(poseClock(null,0))
 near(idle.radius,ORB_RADIUS_IDLE);assert.equal(idle.ring,0);assert.equal(idle.inflow,0)
 const charging=t=>orbLook(poseClock({userId:'u',startedAt:0,releasedAt:null,charge:null,dir:null,origin:null},t))
 const early=charging(heldForCharge(.3)),full=charging(CHARGE_FULL_S)
 assert.equal(early.ring,0);assert.ok(early.inflow>0)
 assert.ok(full.ring>.99);near(full.radius,ORB_RADIUS_FULL,ORB_RADIUS_FULL*.04)
 assert.ok(full.intensity>early.intensity)
 // after the beam the orb is spent, then recovers to idle
 const a=fired(1),r=a.releasedAt
 assert.ok(orbLook(poseClock(a,r+THRUST_S+beamDuration(1)-.01)).radius<ORB_RADIUS_IDLE)
 near(orbLook(poseClock(a,actionEndsAt(a)-1e-6)).radius,ORB_RADIUS_IDLE,1e-3)
})

test('beamLook: extend → hold → tail release, rings by stage, muzzle during thrust', ()=>{
 const a=fired(1),r=a.releasedAt,t=beamTiming(1)
 const at=s=>beamLook(poseClock(a,r+THRUST_S+s))
 const thrust=beamLook(poseClock(a,r+THRUST_S/2))
 assert.equal(thrust.active,false);assert.ok(thrust.muzzle.alpha>0)
 const ext=at(t.extend/2)
 assert.ok(ext.active&&ext.head>0&&ext.head<beamLength(1)&&ext.tail===0)
 const hold=at(t.extend+t.hold/2)
 near(hold.head,beamLength(1));assert.equal(hold.tail,0);assert.equal(hold.alpha,1)
 const tail=at(t.extend+t.hold+t.tail/2)
 assert.ok(tail.tail>0&&tail.tail<tail.head&&tail.alpha<1)
 assert.equal(at(t.total+.01).active,false)
 assert.equal(at(.05).rings.length,1)
 assert.equal(at(.3).rings.length,3) // stage 3 → 3 rings
 const low=fired(.2),lowAt=beamLook(poseClock(low,low.releasedAt+THRUST_S+.3))
 assert.equal(lowAt.rings.length,1)
 assert.ok(lowAt.radius<hold.radius)
})

test('fizzleLook: only for under-charged releases', ()=>{
 const f={userId:'u',startedAt:0,releasedAt:.1,charge:.05,dir:null,origin:null}
 assert.equal(fizzleLook(poseClock(f,.2)).active,true)
 assert.equal(fizzleLook(poseClock(f,1)).active,false)
 assert.equal(fizzleLook(poseClock(fired(.5),12)).active,false)
 assert.equal(fizzleLook(poseClock({...f,releasedAt:null},.05)).active,false)
})

test('clock: scale, freeze, advance, run', ()=>{
 let real=100
 const c=createOrbClock(()=>real)
 near(c.now(),100)
 real=101;near(c.now(),101)
 c.setScale(.5);real=103;near(c.now(),102)
 c.freeze();real=200;near(c.now(),102)
 near(c.advance(1/60),102+1/60)
 c.advance(-5);near(c.now(),102+1/60) // ignores bad steps
 c.run();real=202;near(c.now(),102+1/60+1)
 c.setScale(NaN);assert.equal(c.scale,.5)
})
