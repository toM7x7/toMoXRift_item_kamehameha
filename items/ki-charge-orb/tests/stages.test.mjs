import test from 'node:test'
import assert from 'node:assert/strict'
import {
 BEAM_STAGES,BEAT_S,CHARGE_FULL_S,GATHER_S,MIN_FIRE_CHARGE,ORB_RADIUS_FULL,ORB_RADIUS_IDLE,ORB_STAGES,STAGE_2_AT,STAGE_2_HELD_S,STAGE_3_AT,STAGE_3_HELD_S,STAGE_BURST_S,THRUST_S,
 beamDuration,beamLook,beamPower,beatCount,chargeAt,fullFor,heartbeat,heldForCharge,orbLook,orbRadiusFor,poseClock,stageBurst,stageOf,stageProgress,
} from '../src/orb/timeline.mjs'

const near=(a,b,eps=1e-9)=>assert.ok(Math.abs(a-b)<=eps,`${a} ≈ ${b}`)
const holding=(t0=0)=>({userId:'u',startedAt:t0,releasedAt:null,charge:null,dir:null,origin:null})
const fired=(charge,t0=10,held=heldForCharge(charge))=>({userId:'u',startedAt:t0,releasedAt:t0+held,charge,dir:[0,0,-1],origin:[0,1,0],outcome:'fire'})
const lookAt=t=>orbLook(poseClock(holding(),t))
const beamAt=(charge,s)=>{const a=fired(charge);return beamLook(poseClock(a,a.releasedAt+THRUST_S+s))}

test('stage hold times match the thresholds and sit inside the charge', ()=>{
 near(STAGE_2_HELD_S,heldForCharge(STAGE_2_AT));near(STAGE_3_HELD_S,heldForCharge(STAGE_3_AT))
 assert.ok(GATHER_S<STAGE_2_HELD_S&&STAGE_2_HELD_S<STAGE_3_HELD_S&&STAGE_3_HELD_S<CHARGE_FULL_S)
 // bursts never overlap: one crossing's burst is over before the next crossing
 assert.ok(STAGE_3_HELD_S-STAGE_2_HELD_S>STAGE_BURST_S)
 assert.equal(stageOf(chargeAt(STAGE_2_HELD_S+1e-6)),2);assert.equal(stageOf(chargeAt(STAGE_3_HELD_S+1e-6)),3)
})

test('stageProgress runs 0→1 inside each stage', ()=>{
 near(stageProgress(0),0);near(stageProgress(STAGE_2_AT-1e-9),1,1e-6)
 near(stageProgress(STAGE_2_AT),0);near(stageProgress(STAGE_3_AT),0);near(stageProgress(1),1)
 near(stageProgress((STAGE_2_AT+STAGE_3_AT)/2),.5)
 assert.equal(stageProgress(NaN),0)
})

test('orb stage table steps up: bigger, brighter, faster, more filaments and sparks', ()=>{
 for(let s=2;s<=3;s++){
  const a=ORB_STAGES[s-1],b=ORB_STAGES[s]
  assert.ok(b.radius[0]>a.radius[1],`radius steps up into stage ${s}`)
  assert.ok(b.intensity[0]>a.intensity[1],`brightness steps up into stage ${s}`)
  assert.ok(b.swirl>a.swirl&&b.filaments>a.filaments&&b.sparks>a.sparks&&b.white>a.white)
 }
 near(orbRadiusFor(0),ORB_RADIUS_IDLE);near(orbRadiusFor(1),ORB_RADIUS_FULL)
 let prev=0
 for(let c=0;c<=1.0001;c+=.01){const r=orbRadiusFor(c);assert.ok(r>=prev-1e-12);prev=r}
})

test('orbLook per stage: calm 1, wind ring from 2, arcs / aura / heartbeat only at 3', ()=>{
 const s1=lookAt(heldForCharge(.3)),s2=lookAt(heldForCharge(.7)),s3=lookAt(heldForCharge(.95))
 assert.deepEqual([s1.stage,s2.stage,s3.stage],[1,2,3])
 assert.equal(s1.ring,0);assert.equal(s1.arcs,0);assert.equal(s1.aura,0);assert.equal(s1.beat,0)
 assert.ok(s2.ring>.99);assert.equal(s2.arcs,0);assert.equal(s2.aura,0)
 assert.ok(s3.ring>.99&&s3.arcs>.99&&s3.aura>.5)
 assert.ok(s1.radius<s2.radius&&s2.radius<s3.radius)
 assert.ok(s1.intensity<s2.intensity&&s2.intensity<s3.intensity)
 assert.ok(s1.filaments<s2.filaments&&s2.filaments<s3.filaments)
 assert.ok(s1.swirl<s2.swirl&&s2.swirl<s3.swirl)
 assert.ok(s1.white<s3.white)
 // the arcs and aura fade in over a fraction of a second after the crossing
 const just=lookAt(STAGE_3_HELD_S+.05)
 assert.ok(just.arcs>0&&just.arcs<1&&just.aura<just.arcs)
})

test('stageBurst: a short burst right after each crossing, none in stage 1 or between', ()=>{
 const at=t=>stageBurst(poseClock(holding(),t))
 assert.equal(at(.3).active,false)
 const b2=at(STAGE_2_HELD_S+.1)
 assert.ok(b2.active&&b2.stage===2);near(b2.p,.1/STAGE_BURST_S,1e-9)
 assert.equal(at(STAGE_2_HELD_S+STAGE_BURST_S+.01).active,false)
 const b3=at(STAGE_3_HELD_S+.01)
 assert.ok(b3.active&&b3.stage===3)
 assert.equal(at(STAGE_3_HELD_S+STAGE_BURST_S+.01).active,false)
 // the burst keeps playing into a release right after the crossing
 const a={...holding(),releasedAt:STAGE_3_HELD_S+.05,charge:chargeAt(STAGE_3_HELD_S+.05),dir:[0,0,-1],origin:[0,1,0],outcome:'fire'}
 const r=stageBurst(poseClock(a,STAGE_3_HELD_S+.2))
 assert.ok(r.active&&r.stage===3)
 // reusing an object gives the same answer
 const out={active:false,stage:0,p:0}
 assert.equal(stageBurst(poseClock(holding(),STAGE_2_HELD_S+.1),out),out);assert.deepEqual(out,b2)
})

test('orbLook carries the burst: flash, shockwave and spray; stronger at stage 3', ()=>{
 const l2=lookAt(STAGE_2_HELD_S+.02),l3=lookAt(STAGE_3_HELD_S+.02)
 assert.equal(l2.burstStage,2);assert.equal(l3.burstStage,3)
 assert.ok(l2.flash>.5&&l3.flash>l2.flash)
 assert.ok(l2.shockA>0&&l2.sprayA>0&&l3.shockA>l2.shockA)
 const calm=lookAt(STAGE_2_HELD_S+STAGE_BURST_S+.05)
 assert.equal(calm.flash,0);assert.equal(calm.shockA,0);assert.equal(calm.sprayA,0);assert.equal(calm.burstStage,0)
})

test('heartbeat at full charge: one period after the crossing, lub-dub, stops at release', ()=>{
 assert.equal(heartbeat(0),0);assert.equal(heartbeat(BEAT_S-.01),0);assert.equal(heartbeat(NaN),0)
 near(heartbeat(BEAT_S),1)
 assert.ok(heartbeat(BEAT_S+.1)<.4)                      // lub decays
 assert.ok(heartbeat(BEAT_S+.2)>heartbeat(BEAT_S+.18))   // dub
 near(heartbeat(2*BEAT_S),1)
 assert.equal(beatCount(BEAT_S-.01),0);assert.equal(beatCount(BEAT_S),1);assert.equal(beatCount(3.5*BEAT_S),3)
 const t=STAGE_3_HELD_S+BEAT_S
 assert.ok(lookAt(t).beat>.99)
 near(fullFor(poseClock(holding(),t)),BEAT_S,1e-9)
 const a=fired(1)
 assert.equal(fullFor(poseClock(a,a.releasedAt+.05)),-1)
 assert.equal(orbLook(poseClock(a,a.releasedAt+.05)).beat,0)
})

test('beam power table: every part grows by stage, extras only at stage 3', ()=>{
 for(let s=2;s<=3;s++){
  const a=BEAM_STAGES[s-1],b=BEAM_STAGES[s]
  assert.ok(b.radius[0]>a.radius[1]&&b.length[0]>a.length[1]&&b.hold[0]>a.hold[1],`stage ${s} steps up`)
  assert.ok(b.core>a.core&&b.muzzle>a.muzzle&&b.rings>a.rings&&b.impact>a.impact&&b.shake>a.shake)
 }
 assert.equal(BEAM_STAGES[1].sheath,0);assert.equal(BEAM_STAGES[2].sheath,0);assert.equal(BEAM_STAGES[3].sheath,1)
 assert.equal(BEAM_STAGES[1].shake,0);assert.equal(BEAM_STAGES[1].impact,0)
 const weak=beamPower(MIN_FIRE_CHARGE),full=beamPower(1)
 assert.equal(weak.stage,1);assert.equal(full.stage,3)
 // a weak shot is clearly smaller: ≥3× thinner, ≥2× shorter, ≥3× briefer
 assert.ok(full.radius/weak.radius>=3&&full.length/weak.length>=2&&full.total/weak.total>=3,JSON.stringify({weak,full}))
 // continuous inside a stage, a step at each crossing
 assert.ok(beamPower(STAGE_2_AT).radius>beamPower(STAGE_2_AT-1e-6).radius*1.4)
 assert.ok(beamPower(STAGE_3_AT).radius>beamPower(STAGE_3_AT-1e-6).radius*1.3)
 near(beamPower(.6).total,beamDuration(.6))
 const out={};assert.equal(beamPower(.9,out),out);assert.deepEqual(out,beamPower(.9))
})

test('beamLook by stage: stage 1 thin, no sway, no flare; stage 3 sheath, recoil sway, impact', ()=>{
 const w=beamAt(.3,.1),f=beamAt(1,.35)
 assert.ok(w.active&&f.active)
 assert.equal(w.stage,1);assert.equal(f.stage,3)
 assert.equal(w.sheath,0);assert.equal(w.wobX,0);assert.equal(w.wobY,0);assert.equal(w.impact.size,0)
 assert.ok(f.sheath>.9&&(Math.abs(f.wobX)+Math.abs(f.wobY))>0&&f.impact.size>1)
 assert.ok(Math.abs(f.wobX)<.01&&Math.abs(f.wobY)<.01)  // a fraction of a degree
 assert.ok(f.radius>3*w.radius&&f.core>w.core&&f.coreWidth>w.coreWidth)
 assert.equal(w.rings.length,1)
 // the muzzle flash is bigger for a full shot
 const m1=beamAt(.3,-THRUST_S/2).muzzle.size,m3=beamAt(1,-THRUST_S/2).muzzle.size
 assert.ok(m3>3*m1)
})

test('beamLook(out) reuses the object and its rings, same values as a fresh call', ()=>{
 const out=beamLook(null)
 const a=fired(1),c=poseClock(a,a.releasedAt+THRUST_S+.3)
 const r1=beamLook(c,out),fresh=beamLook(c)
 assert.equal(r1,out)
 const strip=o=>JSON.parse(JSON.stringify({...o,ringPool:undefined}))
 assert.deepEqual(strip(r1),strip(fresh))
 const ring0=out.rings[0]
 beamLook(c,out);assert.equal(out.rings[0],ring0)
 // and back to inactive cleanly
 beamLook(poseClock(a,a.releasedAt+20),out)
 assert.equal(out.active,false);assert.equal(out.rings.length,0)
})
