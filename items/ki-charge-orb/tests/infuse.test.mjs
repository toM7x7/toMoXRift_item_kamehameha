import test from 'node:test'
import assert from 'node:assert/strict'
import {INFUSE_EXTRA_MAX_S,INFUSE_EXTRA_S,INFUSE_MAX,PULSE_SLOTS,PULSE_SPEED,THRUST_S,beamDuration,beamPower,canInfuse,infuse,infuseLook,poseClock} from '../src/orb/timeline.mjs'
import {holdUntil} from '../src/orb/clash.mjs'

const fired=(charge=1,at=0)=>({userId:'a',startedAt:at-2.4,releasedAt:at,charge,outcome:'fire',origin:[0,0,0],dir:[0,0,1]})

test('beams last about 1.6 times longer than before (stage 3 ≈ 3.5 s)', ()=>{
 assert.ok(Math.abs(beamDuration(1)-3.55)<.1,`${beamDuration(1)}`)
 assert.ok(beamDuration(.86)>3.2)
 assert.ok(beamDuration(.5)>1.7&&beamDuration(.5)<2.3)
 assert.ok(beamDuration(.16)>.85&&beamDuration(.16)<1.1)
})

test('presses infuse from the thrust until the tail starts, alone or not', ()=>{
 const a=fired(1),pw=beamPower(1)
 assert.equal(canInfuse(a,poseClock(a,.05)),true) // thrust
 assert.equal(canInfuse(a,poseClock(a,1)),true)
 const tailAt=THRUST_S+pw.extend+pw.hold
 assert.equal(canInfuse(a,poseClock(a,tailAt-.01)),true)
 assert.equal(canInfuse(a,poseClock(a,tailAt+.01)),false)
 const charging={userId:'a',startedAt:0,releasedAt:null,charge:null}
 assert.equal(canInfuse(charging,poseClock(charging,1)),false)
})

test('each press keeps the beam up longer, up to the cap', ()=>{
 const a=fired(1)
 const before=poseClock(a,0)
 infuse(a,1)
 assert.ok(Math.abs(a.extra-INFUSE_EXTRA_S)<1e-9)
 infuse(a,1.1,3)
 assert.ok(Math.abs(a.extra-4*INFUSE_EXTRA_S)<1e-9)
 for(let i=0;i<100;i++)infuse(a,1.2+i*.1)
 assert.ok(Math.abs(a.infused-INFUSE_EXTRA_MAX_S)<1e-9)
 assert.ok(Math.abs(a.extra-INFUSE_EXTRA_MAX_S)<1e-9)
 assert.equal(before.done,false)
 // The tail starts later: still infusable past the plain tail.
 const pw=beamPower(1)
 assert.equal(canInfuse(a,poseClock(a,THRUST_S+pw.extend+pw.hold+1)),true)
})

test('a beam cut by a lost clash takes no more presses', ()=>{
 const a=fired(1)
 infuse(a,1,5)
 holdUntil(a,1.5,true)
 assert.equal(a.cut,true)
 assert.equal(canInfuse(a,poseClock(a,1.4)),false)
})

test('infuseLook: swellings run out from the palms, the fill fades, the head swells on arrival', ()=>{
 const a=fired(1)
 const empty=infuseLook(a,1,20)
 assert.equal(empty.count,0);assert.equal(empty.fill,0);assert.ok(empty.ages.every(x=>x===-1))
 infuse(a,1)
 const l=infuseLook(a,1.5,20)
 assert.equal(l.ages[PULSE_SLOTS-1],.5)
 assert.ok(l.fill>0&&l.fill<.11)
 assert.equal(l.flare,0) // 9 m out of 20: not arrived
 const later=infuseLook(a,1+20/PULSE_SPEED+.05,20)
 assert.ok(later.flare>.1)
 // Mashing six times a second for two seconds tops out the fill.
 const b=fired(1)
 for(let i=0;i<12;i++)infuse(b,1+i/6)
 const m=infuseLook(b,1+11/6+.01,20)
 assert.ok(Math.abs(m.fill-INFUSE_MAX)<1e-9,`${m.fill}`)
 assert.equal(m.ages.filter(x=>x>=0).length,PULSE_SLOTS)
 assert.ok(m.ages[0]>m.ages[PULSE_SLOTS-1]) // oldest first
 // Stop pressing: back to the plain thickness in about a second or two.
 assert.ok(infuseLook(b,5.5,20).fill<.05)
})
