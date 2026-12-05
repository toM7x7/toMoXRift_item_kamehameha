import test from 'node:test'
import assert from 'node:assert/strict'
import {CLASH_MAX_S,PUSH_RATE,clashedHead,createClashHub,clashHubOf,meetBeams,powerOf} from '../src/orb/clash.mjs'
import {THRUST_S,beamPower,poseClock} from '../src/orb/timeline.mjs'

const beam=(origin,dir,head)=>({origin,dir,head})

test('head-on beams meet where their heads are; side-by-side or crossing ones do not', () => {
 const m=meetBeams(beam([0,1.2,0],[1,0,0],6),beam([10,1.2,0],[-1,0,0],5))
 assert.ok(m)
 assert.ok(Math.abs(m.span-10)<1e-6)
 assert.ok(Math.abs(m.start-(.5+.4*(6/11-.5)))<1e-6)
 // Heads have not met yet.
 assert.equal(meetBeams(beam([0,1.2,0],[1,0,0],3),beam([10,1.2,0],[-1,0,0],3)),null)
 // Same way (both +x).
 assert.equal(meetBeams(beam([0,1.2,0],[1,0,0],20),beam([10,1.2,0],[1,0,0],20)),null)
 // Crossing at 90°.
 assert.equal(meetBeams(beam([0,1.2,0],[1,0,0],20),beam([5,1.2,5],[0,0,-1],20)),null)
 // Pointing away from each other.
 assert.equal(meetBeams(beam([0,1.2,0],[-1,0,0],20),beam([10,1.2,0],[1,0,0],20)),null)
})

test('a beam a little off still meets (tolerance grows with the distance)', () => {
 // 0.9 m apart over 10 m: allowed (0.8 + 0.4).
 assert.ok(meetBeams(beam([0,1.2,0],[1,0,0],8),beam([10,1.2,.9],[-1,0,0],8)))
 // 1.5 m apart: not.
 assert.equal(meetBeams(beam([0,1.2,0],[1,0,0],8),beam([10,1.2,1.5],[-1,0,0],8)),null)
 // Slightly angled (170°) and nearly crossing.
 const a=10*Math.PI/180
 assert.ok(meetBeams(beam([0,1.2,0],[1,0,0],8),beam([10,1.2,.3],[-Math.cos(a),0,-Math.sin(a)],8)))
})

test('a beam aimed right at the other shooter still meets (closest points would sit on the origin)', () => {
 const oa=[0,1.2,-.55],ob=[1.65,1.2,-3.2],toA=oa.map((x,i)=>x-ob[i]),l=Math.hypot(...toA)
 const m=meetBeams(beam(oa,[.5078,0,-.8615],30),beam(ob,toA.map(x=>x/l),2.7))
 assert.ok(m)
 assert.ok(m.gap<.1)
})

test('power: the stage plus presses, capped', () => {
 assert.equal(powerOf(3,0),3)
 assert.ok(powerOf(1,10)>powerOf(3,0))
 assert.equal(powerOf(2,50),powerOf(2,10))
})

function fired(userId,charge,origin,dir,releasedAt=0){
 return {userId,startedAt:releasedAt-2,releasedAt,charge,outcome:'fire',origin,dir,isLocal:false}
}
function run(hub,actions,{from=0,to=6,dt=1/60,localId='a',onFrame}={}){
 for(let t=from;t<=to;t+=dt){
  onFrame?.(t)
  for(const a of actions){
   const c=poseClock(a,t)
   if(c.done||!c.fired||c.phase!=='beam')continue
   const pw=beamPower(a.charge,{})
   const extend=Math.min(1,c.beamT/pw.extend)
   hub.publish(a,{userId:a.userId,origin:a.origin,dir:a.dir,head:pw.length*extend,live:c.beamT<=pw.extend+pw.hold+(a.extra??0)},t)
  }
  hub.step(t,localId,t)
 }
}

test('two equal beams clash, hold past their normal length and end in a draw after the limit', () => {
 const hub=createClashHub()
 const A=fired('a',1,[0,1.2,0],[1,0,0]),B=fired('b',1,[12,1.2,0],[-1,0,0])
 let seen=null
 run(hub,[A,B],{to:CLASH_MAX_S+2,onFrame:t=>{const c=hub.clashes()[0];if(c&&!seen)seen={t,p:c.p}}})
 assert.ok(seen,'clashed')
 assert.ok(Math.abs(seen.p-.5)<.05)
 assert.equal(A.clashed,true);assert.equal(B.clashed,true)
 // Their stage-3 hold is ~1.3 s; the clash kept them up to the limit.
 const pw=beamPower(1,{})
 assert.ok(A.extra>CLASH_MAX_S-pw.extend-pw.hold-THRUST_S-.5,`extra ${A.extra}`)
})

test('the stronger beam pushes the point to the other shooter and wins; the loser lets go', () => {
 const hub=createClashHub()
 const A=fired('a',1,[0,1.2,0],[1,0,0]),B=fired('b',.3,[12,1.2,0],[-1,0,0])
 let result=null,endedAt=null
 run(hub,[A,B],{to:6,onFrame:t=>{const c=hub.clashes()[0];if(c?.result&&!result){result=c.result;endedAt=t}}})
 assert.equal(result,'a')
 // B's beam let go right at the end (tail starts then), A rushes on a little longer.
 const cb=poseClock(B,endedAt+.1),ca=poseClock(A,endedAt+.1)
 assert.equal(ca.phase,'beam')
 const pwB=beamPower(B.charge,{})
 assert.ok(cb.beamT>pwB.extend+pwB.hold+B.extra-1e-6,'loser in its tail')
})

test('mashing turns a weaker beam around', () => {
 const hub=createClashHub()
 const A=fired('a',1,[0,1.2,0],[1,0,0]),B=fired('b',.5,[12,1.2,0],[-1,0,0])
 let result=null,last=-1
 run(hub,[A,B],{to:6,localId:'a',onFrame:t=>{
  if(hub.liveClashOf('b')&&t-last>=.1){hub.press('b',t);last=t}
  const c=hub.clashes()[0];if(c?.result&&!result)result=c.result
 }})
 assert.equal(result,'b')
})

test('a screen that is not the referee follows the referee point and its result', () => {
 const hub=createClashHub()
 const A=fired('a',1,[0,1.2,0],[1,0,0]),B=fired('b',1,[12,1.2,0],[-1,0,0])
 let result=null
 run(hub,[A,B],{to:3,localId:'b',onFrame:t=>{
  const c=hub.clashes()[0]
  if(c&&!c.result){
   hub.referee('a','b',.2,t>1.5?'lose':'on',t)
   if(t>1.2&&t<1.5)assert.ok(Math.abs(c.p-.2)<.05,`p ${c.p}`)
  }
  if(c?.result&&!result)result=c.result
 }})
 assert.equal(result,'b')
 // Only the smaller id may referee.
 assert.equal(hub.referee('b','a',.5,'win',3),null)
})

test('a clash this screen missed starts from the referee message', () => {
 const hub=createClashHub()
 const A=fired('a',1,[0,1.2,0],[1,0,0]),B=fired('b',1,[12,1.2,5],[-1,0,0])  // 5 m apart: no local clash
 let joined=false
 run(hub,[A,B],{to:1.2,localId:'c',onFrame:t=>{if(t>.8&&!joined)joined=!!hub.referee('a','b',.4,'on',t)}})
 assert.ok(joined)
 assert.equal(hub.clashes().length,1)
})

test('a beam clashes once, and its drawn head stops at the clash point', () => {
 const hub=createClashHub()
 const A=fired('a',1,[0,1.2,0],[1,0,0]),B=fired('b',1,[12,1.2,0],[-1,0,0]),C=fired('c',1,[6,1.2,0],[-1,0,0],3)
 run(hub,[A,B,C],{to:7})
 assert.equal(hub.clashes().filter(c=>c.key.includes('c')).length,0)
 const hub2=createClashHub()
 const A2=fired('a',1,[0,1.2,0],[1,0,0]),B2=fired('b',1,[12,1.2,0],[-1,0,0])
 run(hub2,[A2,B2],{to:1})
 const k=hub2.clashOf(A2)
 assert.ok(k)
 assert.ok(Math.abs(clashedHead(k.clash,k.side,A2.origin,1)-12*k.clash.p)<1e-6)
})

test('every placed orb on a screen shares one hub', () => {
 const ud={}
 assert.equal(clashHubOf(ud),clashHubOf(ud))
 assert.ok(PUSH_RATE>0)
})

test('M1: presses count up to six a second, the same for every device', async()=>{
 const {MASH_MAX_PER_S}=await import('../src/orb/clash.mjs')
 assert.equal(MASH_MAX_PER_S,6)
 assert.equal(powerOf(2,6),powerOf(2,12))
})

test('M3: at the edge, a press weighs more', async()=>{
 const {EDGE_BOOST,EDGE_ZONE,MASH_WEIGHT}=await import('../src/orb/clash.mjs')
 assert.ok(Math.abs(powerOf(1,4,EDGE_ZONE-.01)-(1+4*MASH_WEIGHT*EDGE_BOOST))<1e-9)
 assert.equal(powerOf(1,4,.5),1+4*MASH_WEIGHT)
})

test('standing: the winner thickens and presses in, the loser thins, frays and is pushed back', async()=>{
 const {clashStanding}=await import('../src/orb/clash.mjs')
 const c={p:.8,vel:.1,result:null}
 const a=clashStanding(c,'a'),b=clashStanding(c,'b')
 assert.ok(a.thick>1.3&&b.thick<.7)
 assert.equal(a.fray,0);assert.ok(b.fray>.6)
 assert.ok(a.dome>.9&&b.dome===0)
 assert.ok(a.mouth>.4&&b.mouth===0)
 assert.ok(b.back>.6&&a.back===0)
 // Even, but the point is moving toward b right now: b already sees rings coming back.
 const m=clashStanding({p:.5,vel:.1,result:null},'b')
 assert.ok(m.back>.3&&m.thick===1)
 // Over: no gauge.
 const o=clashStanding({p:.95,vel:0,result:'a'},'a')
 assert.equal(o.dome,0);assert.equal(o.mouth,0)
})
