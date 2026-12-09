import test from 'node:test'
import assert from 'node:assert/strict'
import {createClashHub,meetStreams,pushOf,CLASH_MAX_S,SILENT_S} from '../src/volley/clash.mjs'
import {createVolleyBook} from '../src/volley/book.mjs'
import {bulletAt,radiusOf} from '../src/volley/flight.mjs'
import {makeClash,readEvent} from '../src/volley/channel.mjs'

// u1 stands at z=0 and fires toward -z; u2 stands 6 m away and fires back. u1 < u2, so u1 is the referee (side a).
const A={id:'u1',origin:[0,1.3,0],target:[0,1.3,-16]}
const B={id:'u2',origin:[0,1.3,-6],target:[0,1.3,10]}

/**
 * Two players volleying; each fires `every` seconds at `power` until `until`. Returns the hub and the clash timeline.
 * Two books (two placed items) to check the hub joins them.
 */
function duel({a,b,dt=1/60,T=8,localId='u1',onStep}){
 const hub=createClashHub(),ba=createVolleyBook(),bb=createVolleyBook()
 hub.register(ba);hub.register(bb)
 const next={a:0,b:.05},seq={a:0,b:1000}
 let opened=null,result=null,resultAt=null
 for(let now=0;now<T;now+=dt){
  for(const [k,P,book,cfg] of [['a',A,ba,a],['b',B,bb,b]]){
   if(now>=next[k]&&now<(cfg.until??Infinity)){
    const s=++seq[k]
    book.add(P.id,now,{hand:s%2?'left':'right',grade:'good',combo:5,power:cfg.power,origin:P.origin,target:P.target,seq:s})
    next[k]=now+cfg.every
   }
  }
  hub.step(now,localId)
  onStep?.(hub,now)
  const c=hub.clashes()[0]
  if(c&&opened==null)opened=now
  if(c?.result&&result==null){result=c.result;resultAt=now}
  ba.prune(now);bb.prune(now)
 }
 return {hub,opened,result,resultAt}
}

test('head-on streams meet; crossing ones do not', () => {
 const a={origin:A.origin,dir:[0,0,-1],head:3.5},b={origin:B.origin,dir:[0,0,1],head:3}
 const m=meetStreams(a,b)
 assert.ok(m);assert.equal(m.span,6);assert.ok(m.start>.5&&m.start<.7)
 assert.equal(meetStreams({...a,head:2},{...b,head:2}),null,'heads have not met yet')
 assert.equal(meetStreams(a,{...b,dir:[1,0,0]}),null,'crossing at a right angle')
 assert.equal(meetStreams(a,{...b,origin:[3,1.3,-6]}),null,'3 m off the line')
})

test('the faster, stronger volley pushes through', () => {
 // a: top tier just (1.4 every 0.16 s) vs b: first tier good (0.75 every 0.34 s).
 const r=duel({a:{power:1.4,every:.16},b:{power:.75,every:.34}})
 assert.ok(r.opened!=null&&r.opened<.6,`opened at ${r.opened}`)
 assert.equal(r.result,'a')
 assert.ok(r.resultAt-r.opened<6,`took ${r.resultAt-r.opened} s`)
})

test('the weaker side loses when it is the one on the other end', () => {
 const r=duel({a:{power:.75,every:.34},b:{power:1.4,every:.16}})
 assert.equal(r.result,'b')
})

test('even volleys hold, and stopping together is a draw', () => {
 const r=duel({a:{power:1,every:.25,until:4},b:{power:1,every:.25,until:4},T:7})
 assert.equal(r.result,'draw')
 assert.ok(r.resultAt>4&&r.resultAt<4+SILENT_S+.6,`ended at ${r.resultAt}`)
})

test('stopping gives way to the one still firing', () => {
 const r=duel({a:{power:1,every:.25},b:{power:1,every:.25,until:2},T:8})
 assert.equal(r.result,'a')
})

test('bullets in a clash fly to the point and burst there; the winner rushes through', () => {
 let sawPoint=false,sawRush=false,hits=0,results=0
 duel({a:{power:1.4,every:.16},b:{power:.75,every:.34},onStep(hub){
  for(const p of hub.drainPops())p.kind==='hit'?hits++:results++
 }})
 // After the linger a fresh clash may open (u1 keeps firing): at least one result.
 assert.ok(hits>10,`${hits} hits`);assert.ok(results>=1)
 // Route check on a fresh duel stopped mid-clash.
 const hub=createClashHub(),book=createVolleyBook();hub.register(book)
 for(let now=0,k=0;now<2;now+=1/60){
  if(now>=k*.2){book.add(A.id,now,{hand:'left',grade:'good',combo:5,power:1,origin:A.origin,target:A.target,seq:++k});book.add(B.id,now,{hand:'left',grade:'good',combo:5,power:1,origin:B.origin,target:B.target,seq:500+k})}
  hub.step(now,'u1')
  for(const s of book.shots()){const r=hub.routeOf(s);if(Array.isArray(r)&&r===hub.clashes()[0]?.point)sawPoint=true}
 }
 assert.ok(sawPoint,'a bullet routed to the clash point')
 // Force a result: the winner's flying bullets head for the loser's hands.
 const c=hub.clashes()[0];c.target=1;c.p=.99
 const now=2.01;book.add(A.id,now,{hand:'right',grade:'good',combo:5,power:1,origin:A.origin,target:A.target,seq:999})
 hub.step(now,'u1');hub.step(now+.02,'u1')
 assert.equal(c.result,'a')
 for(const s of book.shots()){const r=hub.routeOf(s);if(Array.isArray(r)&&r===c.originB)sawRush=true;if(s.userId===B.id&&s.clash)assert.equal(r,'gone')}
 assert.ok(sawRush,'the winner rushes through')
})

test('another screen follows the referee and takes its result', () => {
 let c2
 const r=duel({a:{power:1,every:.25},b:{power:1,every:.25},T:3,localId:'u2',onStep(hub,now){
  const c=hub.clashes()[0]
  if(c&&!c.result)hub.referee('u1','u2',now<2?.3:.02,now<2?'on':'lose',now)
  if(c&&now<1.95)c2=c.p
 }})
 assert.equal(r.result,'b','the referee said u1 lost')
 assert.ok(Math.abs(c2-.3)<.05,`eased toward the referee's point: ${c2}`)
})

test('a referee message from the bigger id is ignored', () => {
 const hub=createClashHub()
 assert.equal(hub.referee('u2','u1',.5,'on',0),null)
})

test('clash messages: made and read back, junk rejected', () => {
 const m=makeClash('u2',.4567891,'on')
 assert.deepEqual(m,{v:1,t:'clash',foe:'u2',p:.4568,r:'on'})
 assert.deepEqual(readEvent({senderId:'u1',payload:m}),{senderId:'u1',t:'clash',foe:'u2',p:.4568,r:'on'})
 assert.equal(readEvent({senderId:'u1',payload:{...m,p:2}}),null)
 assert.equal(readEvent({senderId:'u1',payload:{...m,r:'boom'}}),null)
 assert.equal(readEvent({senderId:'u2',payload:m}),null,'clash with yourself')
 assert.equal(makeClash('',.5,'on'),null)
})

test('pushes: finisher strongest, early shots barely push', () => {
 assert.ok(pushOf({power:2.3,finish:true})>4*pushOf({power:1.4,finish:false}))
 assert.ok(pushOf({power:.1,finish:false})<pushOf({power:.75,finish:false})/5)
})

test('bullets are big, and swell out of the palm', () => {
 const shot={t:0,hand:'left',grade:'just',power:1.4,origin:[0,1.3,0],target:[0,1.3,-16],seq:3,finish:false,tier:4}
 assert.ok(radiusOf(shot)>.45)
 assert.ok(radiusOf({...shot,finish:true,power:2.3})>1.2)
 const early=bulletAt(shot,.005),later=bulletAt(shot,.3)
 assert.ok(early.radius<.5*later.radius,`${early.radius} → ${later.radius}`)
 assert.ok(Math.abs(later.radius-radiusOf(shot))<1e-9)
 // An explicit end point (a clash point) replaces the landing point.
 const b=bulletAt(shot,.05,undefined,[0,1.3,-3])
 assert.deepEqual(b.end,[0,1.3,-3])
})

// --- v7: against a kamehameha beam (ki-link) ---------------------------------------------------------------------
import {BEAM_MAX_S,BLOWN_S,volleyForceOf} from '../src/volley/clash.mjs'
import {makeBeamClash} from '../src/volley/channel.mjs'
import {kiLinkOf,readKi,writeKi} from '../src/link/ki-link.mjs'
import {readFileSync,existsSync} from 'node:fs'

/** u1 volleys toward -z from z=0; u2's beam comes from z=-9 toward +z (force = the shared scale, stage + presses). */
function beamDuel({power,every,until=Infinity,force,beamUntil=Infinity,T=9,localId='u1',onStep}){
 const hub=createClashHub(),book=createVolleyBook();hub.register(book)
 let next=0,seq=0,res=null,resAt=null,opened=null
 const beam={kind:'beam',item:'ki-charge-orb',owner:'u2',shot:'7.5',pos:[0,1.3,-9],dir:[0,0,1],len:0,radius:.4,live:true,force}
 for(let now=0;now<T;now+=1/60){
  if(now>=next&&now<until){book.add('u1',now,{hand:++seq%2?'left':'right',grade:'just',combo:12,power,origin:A.origin,target:A.target,seq});next=now+every}
  const c0=hub.clashes()[0]
  beam.len=Math.min(30,45*Math.max(0,now-.05));if(c0&&!c0.result)beam.len=c0.d
  const beams=now<beamUntil?[beam]:[]
  hub.step(now,localId,now,beams)
  onStep?.(hub,now,beams)
  const c=hub.clashes()[0]
  if(c&&opened==null)opened=now
  if(c?.result&&res==null){res=c.result;resAt=now}
  book.prune(now)
 }
 return {hub,res,resAt,opened}
}

test('beam: a full volley pushes a weak beam back to its palms', () => {
 const r=beamDuel({power:1.4,every:.16,force:1})
 assert.ok(r.opened!=null&&r.opened<.5,`opened ${r.opened}`)
 assert.equal(r.res,'a')
})

test('beam: a strong, mashed beam drives through a first-tier volley', () => {
 const r=beamDuel({power:.75,every:.34,force:5})
 assert.equal(r.res,'b')
})

test('beam: even forces end in a draw after BEAM_MAX_S', () => {
 // tier 2 just: 1.12 every 0.27 s ≈ 4.1 power/s → force ≈ 1.9
 const r=beamDuel({power:1.12,every:.27,force:volleyForceOf([{t:0,push:1.12/.27}],0)})
 assert.equal(r.res,'draw')
 assert.ok(Math.abs(r.resAt-r.opened-BEAM_MAX_S)<.1,`${r.resAt-r.opened}`)
})

test('beam: the beam going away hands the volley the win', () => {
 const r=beamDuel({power:1,every:.25,force:1.6,beamUntil:2})
 assert.equal(r.res,'a')
 assert.ok(r.resAt>2&&r.resAt<2.4)
})

test('beam: the clash point is written to ki-link as a ball the beam holds, and keeps the result a moment', () => {
 const link=kiLinkOf({}),seen=[]
 beamDuel({power:.75,every:.34,force:5,T:9,onStep(hub,now){
  for(const r of hub.kiBalls(now))writeKi(link,r,now)
  const b=readKi(link,now,{kind:'ball'})[0]
  if(b)seen.push({now,res:b.res,by:b.by,speed:b.speed,z:b.pos[2],atz:b.at[2],live:b.live})
 }})
 assert.ok(seen.length>10)
 const held=seen.find(x=>x.res==='')
 assert.equal(held.by,'u2');assert.ok(held.live);assert.ok(Math.abs(held.z-held.atz-.5)<1e-6,'the head stops BALL_R before the point')
 const won=seen.filter(x=>x.res==='beam')
 assert.ok(won.length>0,'the beam won');assert.ok(won.every(x=>x.speed>0&&!x.live),JSON.stringify(won.slice(0,2)))
 // Written for BLOWN_S, then read as fresh for KI_FRESH_S (0.3 s) more.
 assert.ok(won.at(-1).now-won[0].now<=BLOWN_S+.35)
})

test('beam: other screens follow the owner and take its result', () => {
 let d=null
 const r=beamDuel({power:1,every:.25,force:2,T:4,localId:'u3',onStep(hub,now,beams){
  hub.beamReferee('u1','u2','7.5',now<2?4:5,now<2?'on':'win',now,beams)
  const c=hub.clashes()[0];if(c&&now<1.9)d=c.d
 }})
 assert.equal(r.res,'a')
 assert.ok(Math.abs(d-4)<.05,`eased to the owner's point: ${d}`)
})

test('beam: one beam is caught once', () => {
 let opens=0,last=null
 beamDuel({power:1,every:.25,force:20,T:9,onStep(hub){const c=hub.clashes()[0];if(c&&c!==last){opens++;last=c}}})
 assert.equal(opens,1)
})

test('beam clash messages', () => {
 const m=makeBeamClash('u2','7.5',4.56789,'on')
 assert.deepEqual(m,{v:1,t:'beam',by:'u2',shot:'7.5',d:4.568,r:'on'})
 assert.deepEqual(readEvent({senderId:'u1',payload:m}),{senderId:'u1',t:'beam',by:'u2',shot:'7.5',d:4.568,r:'on'})
 assert.equal(readEvent({senderId:'u2',payload:m}),null)
 assert.equal(readEvent({senderId:'u1',payload:{...m,d:-1}}),null)
})

test('ki-link is the same file as the giant orb and the kamehameha carry', () => {
 const here=readFileSync(new URL('../src/link/ki-link.mjs',import.meta.url),'utf8')
 for(const other of ['../../ki-giant-orb/src/link/ki-link.mjs','../../ki-charge-orb/src/link/ki-link.mjs']){
  const u=new URL(other,import.meta.url)
  if(existsSync(u))assert.equal(readFileSync(u,'utf8'),here,other)
 }
})

// --- v10: against the finger giant orb (its own rules, read from the sibling item when it is there) ----------------
import {existsSync as _exists} from 'node:fs'
const GIANT=new URL('../../ki-giant-orb/src/giant/clash.mjs',import.meta.url)
const giant=_exists(GIANT)?await import(GIANT.href):null

/**
 * u1 volleys toward -z from z=0. u2's giant orb (radius r, force from size and press) flies toward +z from z=-18 at
 * 6 m/s. The orb's owner side runs the giant orb's judgeHold / tugStep / judgeEnd against the volley's ledger streams.
 */
function orbDuel({power,every,until=Infinity,size,press=0,r=2,T=10}){
 const hub=createClashHub(),book=createVolleyBook();hub.register(book)
 const ball={userId:'u2',t0:0,pos:[0,1.3,-18],radius:r,held:false,heldBy:null,heldAt:null,result:null,boomAt:null,contact:null}
 const mem={},link=kiLinkOf({}),log=[]
 let next=0,seq=0,shotHits=0,res=null,last=null
 for(let now=0;now<T;now+=1/60){
  if(now>=next&&now<until){book.add('u1',now,{hand:++seq%2?'left':'right',grade:'just',combo:12,power,origin:A.origin,target:A.target,seq});next=now+every}
  // The orb's screen: the volley's streams as beams.
  const streams=hub.kiStreams(now)
  if(!ball.held&&!ball.result)ball.pos[2]+=6/60
  const d=giant.judgeHold(ball,streams,now,mem)
  if(d?.t==='stop'){ball.held=true;ball.heldBy=d.by;ball.heldAt=now;ball.contact=d.at;log.push(['stop',+now.toFixed(2)])}
  else if(d?.t==='go'){ball.held=false;ball.heldBy=null;log.push(['go',+now.toFixed(2)])}
  if(ball.held&&!ball.result){
   const s=streams.find(x=>x.owner===ball.heldBy)
   const tug=s?giant.tugStep(ball,s,giant.ballForce(size,press),1/60,now,mem.tug??(mem.tug={})):null
   if(s)giant.beamEntry(s.pos,s.dir,Infinity,s.radius,ball.pos,ball.radius,ball.contact)
   const e=giant.judgeEnd(ball,s??null,tug?.edge??null,now)
   if(e){ball.result=e.r;log.push(['end',e.r,+now.toFixed(2)])}
  }
  writeKi(link,{id:'ki-giant-orb:p:u2:0',item:'ki-giant-orb',kind:'ball',owner:'u2',placement:'p',shot:'0',phase:'fly',pos:[...ball.pos],dir:[0,0,1],len:0,radius:ball.radius,speed:6,power:size,push:press,live:!ball.result,hue:null,by:ball.held||ball.result?ball.heldBy:'',at:ball.contact??[0,0,0],res:ball.result??'',force:giant.ballForce(size,press)},now)
  hub.step(now,'u1',now,[],readKi(link,now,{kind:'ball',notItem:'ki-volley'}))
  for(const p of hub.drainPops())if(p.kind==='hit')shotHits++
  const c=hub.clashes()[0];if(c?.result&&!res)res=c.result;if(c)last=c
  book.prune(now)
 }
 return {log,hits:shotHits,ball,res,clash:last}
}

test('giant orb: the volley is a beam on the ledger (force from the shots fired)', () => {
 const hub=createClashHub(),book=createVolleyBook();hub.register(book)
 for(let i=0;i<7;i++)book.add('u1',i*.16,{hand:i%2?'left':'right',grade:'just',combo:12,power:1.4,origin:A.origin,target:A.target,seq:i+1})
 hub.step(1,'u1',1)
 const [s]=hub.kiStreams(1)
 assert.equal(s.kind,'beam');assert.equal(s.item,'ki-volley');assert.equal(s.owner,'u1');assert.ok(s.live)
 assert.ok(s.force>3&&s.force<5,`force ${s.force}`);assert.ok(s.len>5,`len ${s.len}`)
 assert.deepEqual(s.dir.map(v=>+v.toFixed(3)),[0,0,-1])
})

test('giant orb: a full-tier volley stops a small orb and blows it away', {skip:!giant}, () => {
 const r=orbDuel({power:1.4,every:.16,size:0,r:1.2})
 assert.equal(r.log[0][0],'stop')
 assert.deepEqual(r.log.find(x=>x[0]==='end')?.[1],'beam')
 assert.ok(r.hits>5,`bursts at the orb: ${r.hits}`)
 assert.equal(r.res,'a')
})

test('giant orb: a full orb pressed home rolls over a first-tier volley', {skip:!giant}, () => {
 const r=orbDuel({power:.75,every:.34,size:1,press:1,r:4})
 assert.equal(r.log.find(x=>x[0]==='end')?.[1],'ball')
 assert.equal(r.res,'b')
})

test('giant orb: stop firing and the orb goes on', {skip:!giant}, () => {
 const r=orbDuel({power:1,every:.25,size:.5,r:2.5,until:2.2,T:5})
 assert.deepEqual(r.log.map(x=>x[0]).slice(0,2),['stop','go'])
 assert.ok(r.clash==null||r.clash.released,'the volley lets go too')
})
