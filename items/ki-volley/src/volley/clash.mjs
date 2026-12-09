// Volley clash (撃ちあい, v6): two players volleying at each other meet at a clash point. From then on their bullets
// fly to that point, burst there and push it toward the other side: a tug of war won by stronger bullets at a faster
// beat (just timing → higher tier). Pure and clock-agnostic (tests/clash.test.mjs). See docs/design.md §5.9.
//
// One hub per screen (clashHubOf(scene.userData)): every placed volley item registers its book, so players holding
// different placed items still meet. Every screen simulates the push itself; the referee (the participant with the
// smaller user id) sends where the point is (10/s) and the result, the other screens ease toward it and take its
// result (the same scheme as the charge orb's beam clash, items/ki-charge-orb/src/orb/clash.mjs).
import {flightTime,speedOf} from './flight.mjs'

/** Streams this far from head-on (deg between their directions) do not clash. */
export const CLASH_FACING_DEG=140
/** How far apart (m) the two stream lines may pass and still meet: this, plus CLASH_TOL_PER_M × the span. */
export const CLASH_TOL_M=.8
export const CLASH_TOL_PER_M=.04
/** A player's stream is the shots of the last this many seconds. */
export const STREAM_FRESH_S=.7
/** Point share pushed per unit of bullet power (a just at the top tier is 1.4). */
export const PUSH_PER_POWER=.05
/** A finisher pushes this many times its power. */
export const FINISH_PUSH=2.5
/** The point eases toward where the hits put it over this time (s): a visible shove, not a jump. */
export const EASE_S=.12
/** A side that has not fired for this long gives way... */
export const SILENT_S=.9
/** ...at this share per second (while the other side still fires). */
export const GIVE_RATE=.45
/** The point within this share of a player's hands = that player lost. */
export const CLASH_EDGE=.06
/** Longest clash (s); then a draw. */
export const CLASH_MAX_S=12
/** The clash stays (the result plays, the winner's bullets rush through) this long after its result. */
export const CLASH_LINGER_S=1.5
/** How much the starting point leans toward where the heads met (0 = always the middle). */
export const START_LEAN=.4
/** The referee sends the point this often (s). */
export const CLASH_SEND_S=.1
/** A referee message older than this (s) no longer steers the point; a silent referee leaves the result to us. */
export const REFEREE_FRESH_S=.5
// --- Against a kamehameha beam (v7, 2026-12-09) ----------------------------------------------------------------
// The beam is another item (ki-charge-orb). It shows up in the scene's ki-link ledger (src/link/ki-link.mjs) as a
// 'beam' record. The volley's owner decides the clash, like the finger giant orb does: its screen moves the clash
// point along the beam by the force difference and ends it. Every screen writes that point back to the ledger as a
// 'ball' record held by the beam (by / at / res), which the kamehameha already reads: its head stops at `at`, it
// stays up while held, and it lets go ('ball' / 'draw') or chases ('beam') at the result.

/**
 * Volley force on ki-link's shared scale = this × the bullet power fired in the last FORCE_WINDOW_S (fired, not landed:
 * counting landings left the volley at 0 for its first second while the beam pushed at full force).
 */
export const VOLLEY_FORCE_K=.5
export const FORCE_WINDOW_S=1
/**
 * Share of the distance between the two players per second, per unit of force difference. Players stand 5-10 m apart,
 * so the giant orb's 1.6 m/s (made for its 10 m tug) decided a clash in under a second.
 */
export const BEAM_TUG_RATE=.08
const BEAM_TUG_SMOOTH_S=.25,BEAM_SWAY=.035
/** The point never gets closer than this to the beam's palms (m)... */
export const BEAM_NEAR_M=1.5
/** ...nor to the volley's hands; reaching either ends it. And at most this far either way from where it met. */
export const VOLLEY_NEAR_M=1.2,BEAM_SPAN_M=10
/** A beam clash with neither side through by then is a draw (s; the same as the kamehameha's own clashes). */
export const BEAM_MAX_S=6
/** The beam may vanish for this long (a missed frame) before the volley counts it as gone (s). */
const BEAM_GRACE_S=.25
/** Screens other than the volley owner's end a clash as a draw when its messages stop this long (s). */
const OWNER_SILENT_S=1.5
/** The clash point's size in the ledger (m). The beam's head stops this far before the point's centre. */
export const BALL_R=.5
/** The beam won: the point is blown on along the beam this fast, this long (the beam chases it). */
export const BLOWN_SPEED=16,BLOWN_S=.6
/** A won / drawn point stays in the ledger this long so the beam reads the result and lets go (s). */
const RES_KEEP_S=.5

/** Force of a beam record (an older writer without force: estimated from charge and presses, as the giant orb does). */
export const beamForceOf=r=>r.force>0?r.force:1+2*(r.power||0)+3*(r.push||0)
/** Force of a volley from its shots (each {t, push}) in the last FORCE_WINDOW_S. */
export function volleyForceOf(hits,now){let s=0;for(const h of hits)if(now-h.t>=0&&now-h.t<=FORCE_WINDOW_S)s+=h.push;return VOLLEY_FORCE_K*s}

// --- Against the finger giant orb (v10, 2026-12-09, user: "make the volley work with 指天の大玉") -------------------
// The giant orb (ki-giant-orb) already stops, tugs and settles against any 'beam' record in the ki-link ledger, deciding
// on its owner's screen. So every screen writes each fresh volley stream as a beam (kiStreams): origin, direction, how
// far the bullets got, and the volley's force. When the orb holds a stream (its ball record names the shooter in `by`,
// the contact point in `at`), that shooter's bullets fly into the contact point and burst there; the result is the
// orb's ('beam' = the volley pushed it away, 'ball' = the orb reached the shooter, 'draw').
/** The stream's thickness in the ledger (m, about a bullet). */
export const STREAM_R=.45
/** The volley's colour for the other item's look (hue, degrees). */
export const STREAM_HUE=46

/** Shots fired this long before a clash opened are drawn into it too (they are already on their way). */
const PULL_IN_S=1

const finite=x=>typeof x==='number'&&Number.isFinite(x)
const clamp=(v,lo,hi)=>v<lo?lo:v>hi?hi:v
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const dist=(a,b)=>Math.hypot(b[0]-a[0],b[1]-a[1],b[2]-a[2])
const COS_FACING=Math.cos(CLASH_FACING_DEG*Math.PI/180)

/**
 * Where two streams meet, or null. a / b: {origin, dir (unit), head: m their bullets reached}.
 * Head-on streams are nearly parallel lines, so the test is: each points toward the other origin, they face each
 * other, each origin is close to the other's line on average, and the heads together cover the span.
 * @returns {{gap:number,span:number,start:number}|null} start: where along the span (0 at a, 1 at b)
 */
export function meetStreams(a,b){
 const da=a.dir,db=b.dir,oa=a.origin,ob=b.origin
 if(!(dot(da,db)<=COS_FACING))return null
 const ab=[ob[0]-oa[0],ob[1]-oa[1],ob[2]-oa[2]],span=Math.hypot(ab[0],ab[1],ab[2])
 if(!(span>.5))return null
 const alongA=dot(ab,da),alongB=-dot(ab,db)
 if(!(alongA>0&&alongB>0))return null
 const offA=Math.sqrt(Math.max(0,span*span-alongA*alongA)),offB=Math.sqrt(Math.max(0,span*span-alongB*alongB))
 const gap=(offA+offB)/2
 if(gap>CLASH_TOL_M+CLASH_TOL_PER_M*span)return null
 const ha=finite(a.head)?a.head:0,hb=finite(b.head)?b.head:0
 if(ha+hb<span)return null
 // Lean toward where the heads met, but near the middle: firing a moment earlier should not decide the clash.
 const start=clamp(.5+START_LEAN*(ha/(ha+hb)-.5),.3,.7)
 return {gap,span,start}
}

/** How hard one bullet pushes (share of the span). */
export const pushOf=shot=>PUSH_PER_POWER*(finite(shot.power)?shot.power:0)*(shot.finish?FINISH_PUSH:1)

/**
 * @typedef {{key:string,a:string,b:string,startedAt:number,start:number,p:number,target:number,result:null|'a'|'b'|'draw',
 *  endedAt:number|null,originA:number[],originB:number[],point:number[],lastA:number,lastB:number,hitsA:number,hitsB:number,
 *  remoteP:number,remoteAt:number,remoteSeen:boolean,sentAt:number,finalSent:boolean}} Clash
 * @typedef {{kind:'hit'|'result',key:string,pos:number[],side:'a'|'b'|null,power:number,finish:boolean,t:number,result?:string}} Pop
 */

export function createClashHub(){
 /** Registered shot books (one per placed item). */
 const books=new Set()
 /** @type {Clash[]} */
 let clashes=[]
 /** @type {Pop[]} */
 let pops=[]
 let steppedAt=NaN,lastNow=NaN

 const pairKey=(u,v)=>u<v?`${u}\n${v}`:`${v}\n${u}`
 const find=(u,v)=>{const k=pairKey(u,v);return clashes.find(c=>c.key===k)??null}
 const beamKey=(volley,beamOwner)=>`beam\n${volley}\n${beamOwner}`
 const findBeam=(volley,beamOwner)=>{const k=beamKey(volley,beamOwner);return clashes.find(c=>c.key===k)??null}
 /** Beams (owner|shot) that already had their clash: one beam is caught once (as with the giant orb). */
 const spent=new Set()
 /** Every player's shots fired lately ({t, push}), for the force on the ledger (the book drops a shot once it landed). */
 const fired=new Map(),firedSeen=new WeakSet()
 /** Each player's current stream: when it began (its id in the ledger) and its latest shot. */
 const runs=new Map()
 const forceOf=(userId,now)=>volleyForceOf(fired.get(userId)??[],now)
 const liveOf=userId=>clashes.find(c=>!c.result&&(c.a===userId||c.b===userId))??null
 const allShots=function*(){for(const b of books)yield* b.shots()}

 /** Each firing player's stream: the latest fresh shot not in a clash, and how far their bullets got. */
 function streams(now,withOrb=false){
  const map=new Map()
  for(const s of allShots()){
   if(s.clash&&!(withOrb&&s.clash.c.kind==='orb')||!(now-s.t<=STREAM_FRESH_S)||now<s.t)continue
   let r=map.get(s.userId)
   if(!r){r={userId:s.userId,shot:s,origin:s.origin,dir:[0,0,-1],head:0};map.set(s.userId,r)}
   if(s.t>=r.shot.t)r.shot=s
   r.head=Math.max(r.head,Math.min((now-s.t)*speedOf(s),dist(s.origin,s.target)))
  }
  for(const r of map.values()){
   const o=r.shot.origin,t=r.shot.target,d=dist(o,t)||1
   r.origin=o;r.dir=[(t[0]-o[0])/d,(t[1]-o[1])/d,(t[2]-o[2])/d]
  }
  return map
 }
 function open(ua,ub,start,now){
  // Side a is the smaller user id (the referee).
  if(ub<ua){const t=ua;ua=ub;ub=t;start=1-start}
  /** @type {Clash} */
  const c={key:pairKey(ua,ub),a:ua,b:ub,startedAt:now,start,p:start,target:start,result:null,endedAt:null,
   originA:[0,0,0],originB:[0,0,0],point:[0,0,0],lastA:now,lastB:now,hitsA:0,hitsB:0,
   remoteP:NaN,remoteAt:-Infinity,remoteSeen:false,sentAt:-Infinity,finalSent:false}
  clashes.push(c)
  pull(c,now)
  return c
 }
 /** Draw this clash's players' bullets (fired since it opened, or still flying) into it. */
 function pull(c,now){
  for(const s of allShots()){
   if(s.clash||s.userId!==c.a&&(c.kind==='beam'||c.kind==='orb'||s.userId!==c.b))continue
   if(s.t<c.startedAt-PULL_IN_S||s.t<c.startedAt&&now-s.t>=flightTime(s))continue
   s.clash={c,side:s.userId===c.a?'a':'b',arrived:false}
   // Against a beam: the volley's force counts the shots fired (the book drops a shot once its own flight is over).
   if(c.kind==='beam')c.hits.push({t:s.t,push:(finite(s.power)?s.power:0)*(s.finish?FINISH_PUSH:1)})
   if(s.userId===c.a)c.lastA=Math.max(c.lastA,s.t);else c.lastB=Math.max(c.lastB,s.t)
  }
 }
 function end(c,result,now){
  if(c.result)return
  c.result=result;c.endedAt=now
  // Against a beam that won, the burst is at the volley's hands (the beam goes through). The giant orb shows its own end.
  const at=c.kind==='beam'&&result==='b'?c.originA:c.point
  if(c.kind!=='orb')pops.push({kind:'result',key:c.key,pos:[...at],side:result==='draw'?null:result,power:0,finish:false,t:now,result,beam:c.kind==='beam'})
  // The loser's bullets (both on a draw) burst now; the winner's rush on through the loser.
  for(const s of allShots())if(s.clash?.c===c&&!s.clash.arrived&&s.clash.side!==result)s.clash.arrived=true
 }
 function originsOf(c){
  let la=null,lb=null
  for(const s of allShots()){if(s.userId===c.a&&(!la||s.t>=la.t))la=s;else if(s.userId===c.b&&(!lb||s.t>=lb.t))lb=s}
  if(la)c.originA=[...la.origin];if(lb)c.originB=[...lb.origin]
 }
 const pointAt=(c,out)=>{for(let i=0;i<3;i++)out[i]=c.originA[i]+(c.originB[i]-c.originA[i])*c.p;return out}
 const beamOf=(c,beams)=>beams.find(r=>r.owner===c.b&&r.shot===c.shot&&r.live)??beams.find(r=>r.owner===c.b&&r.live)??null
 /** Where the volley's hands are along the beam (m from the beam's palms). */
 const handsAlong=c=>(c.originA[0]-c.originB[0])*c.dir[0]+(c.originA[1]-c.originB[1])*c.dir[1]+(c.originA[2]-c.originB[2])*c.dir[2]
 function openBeam(volley,rec,d,now){
  const c={kind:'beam',key:beamKey(volley,rec.owner),a:volley,b:rec.owner,shot:rec.shot,startedAt:now,start:0,p:.5,target:.5,result:null,endedAt:null,
   originA:[0,0,0],originB:[...rec.pos],dir:[...rec.dir],point:[0,0,0],lastA:now,lastB:now,hitsA:0,hitsB:0,
   d,d0:d,vel:0,hits:[],forceA:0,forceB:beamForceOf(rec),beamAt:now,remoteD:NaN,remoteAt:-Infinity,remoteSeen:false,sentAt:-Infinity,finalSent:false}
  spent.add(rec.owner+'|'+rec.shot)
  if(spent.size>64)spent.delete(spent.values().next().value)
  clashes.push(c)
  originsOf(c);pull(c,now);placeBeam(c,now)
  return c
 }
 /** The point on the beam (and p, the share from the volley's hands, for the look). */
 function placeBeam(c,now){
  let d=c.d
  if(c.result==='b')d+=BLOWN_SPEED*Math.min(BLOWN_S,now-c.endedAt)
  for(let i=0;i<3;i++)c.point[i]=c.originB[i]+c.dir[i]*d
  const L=Math.max(.5,handsAlong(c));c.p=clamp(1-d/L,0,1)
 }
 /** Open, follow and close the clashes against giant orbs from their ball records (see the section comment). */
 function stepOrbs(now,balls){
  const seen=new Set()
  for(const r of balls){
   if(r.kind!=='ball'||r.item==='ki-volley'||!r.by||r.by===r.owner||!r.at)continue
   const key=`orb\n${r.by}\n${r.id}`
   let c=clashes.find(x=>x.key===key)
   if(!c){
    if(r.res||!r.live||liveOf(r.by)||!streams(now).has(r.by))continue
    c={kind:'orb',key,a:r.by,b:r.owner,ballId:r.id,startedAt:now,start:0,p:0,target:0,result:null,endedAt:null,
     originA:[0,0,0],originB:[...r.pos],point:[...r.at],lastA:now,lastB:now,hitsA:0,hitsB:0,released:false,
     remoteP:NaN,remoteAt:-Infinity,remoteSeen:false,sentAt:-Infinity,finalSent:true}
    clashes.push(c);originsOf(c);pull(c,now)
   }
   seen.add(key)
   if(c.result||c.released)continue
   c.point=[...r.at];c.originB=[...r.pos]
   if(r.res==='beam')end(c,'a',now);else if(r.res==='ball')end(c,'b',now);else if(r.res==='draw')end(c,'draw',now)
  }
  // The orb let go (the volley stopped) or its record is gone: the bullets fly on as usual.
  for(const c of clashes)if(c.kind==='orb'&&!c.result&&!c.released&&!seen.has(c.key)){c.released=true;c.endedAt=now}
 }
 function stepOrb(c,now){
  originsOf(c)
  if(c.result||c.released)return
  pull(c,now)
  for(const s of allShots()){
   const k=s.clash
   if(!k||k.c!==c||k.arrived||now<s.t)continue
   if((now-s.t)*speedOf(s)>=dist(s.origin,c.point)){
    k.arrived=true;c.hitsA++;c.lastA=now
    pops.push({kind:'hit',key:c.key,pos:[...c.point],side:'a',power:s.power,finish:!!s.finish,t:now})
   }
  }
 }
 /** Step one beam clash (see the section comment). */
 function stepBeam(c,now,dt,localId,beams){
  const rec=beamOf(c,beams)
  if(rec){c.originB=[...rec.pos];c.dir=[...rec.dir];c.forceB=beamForceOf(rec);c.beamAt=now;c.lastB=now}
  originsOf(c)
  if(!c.result){
   pull(c,now)
   placeBeam(c,now)
   for(const s of allShots()){
    const k=s.clash
    if(!k||k.c!==c||k.arrived||now<s.t)continue
    if((now-s.t)*speedOf(s)>=dist(s.origin,c.point)){
     k.arrived=true;c.hitsA++
     pops.push({kind:'hit',key:c.key,pos:[...c.point],side:'a',power:s.power,finish:!!s.finish,t:now})
    }
   }
   while(c.hits.length&&now-c.hits[0].t>FORCE_WINDOW_S)c.hits.shift()
   c.forceA=volleyForceOf(c.hits,now)
   const L=handsAlong(c),near=Math.max(BEAM_NEAR_M,c.d0-BEAM_SPAN_M),far=Math.max(near+.5,Math.min(c.d0+BEAM_SPAN_M,L-VOLLEY_NEAR_M))
   if(localId===c.a){
    // The volley's owner pushes: the beam's force drives the point toward the volley, the volley's back.
    const span=Math.max(4,L)
    const want=span*(BEAM_TUG_RATE*(c.forceB-c.forceA)+BEAM_SWAY*Math.sin((now-c.startedAt)*1.7))
    c.vel+=(want-c.vel)*Math.min(1,dt/BEAM_TUG_SMOOTH_S)
    c.d=clamp(c.d+c.vel*dt,near,far)
    if(now-c.beamAt>BEAM_GRACE_S)end(c,'a',now)
    else if(c.d<=near)end(c,'a',now)
    else if(c.d>=far)end(c,'b',now)
    else if(now-c.startedAt>=BEAM_MAX_S)end(c,'draw',now)
   }else{
    if(now-c.remoteAt<=REFEREE_FRESH_S&&finite(c.remoteD))c.d+=(c.remoteD-c.d)*Math.min(1,dt/.12)
    if(now-Math.max(c.remoteAt,c.startedAt)>OWNER_SILENT_S)end(c,'draw',now)
   }
  }
  placeBeam(c,now)
 }

 return {
  /** A placed item's book joins the screen's clashes. Returns the leave function. */
  register(book){books.add(book);return()=>{books.delete(book)}},
  /**
   * Once per frame (idempotent within a frame: pass the same `frame` stamp from every item).
   * Opens clashes, pulls new bullets in, lands them on the point, pushes it and ends clashes. Returns true for the
   * first caller of a frame (that item draws the clash points).
   */
  step(now,localId,frame=now,beams=[],balls=[]){
   if(frame===steppedAt)return false
   const dt=finite(lastNow)&&finite(now)?clamp(now-lastNow,0,.1):0
   steppedAt=frame;lastNow=now
   // Every shot fired, once, for the ledger's force.
   for(const s of allShots()){
    if(firedSeen.has(s))continue
    firedSeen.add(s)
    let l=fired.get(s.userId);if(!l)fired.set(s.userId,l=[])
    l.push({t:s.t,push:(finite(s.power)?s.power:0)*(s.finish?FINISH_PUSH:1)})
   }
   for(const [u,l] of fired){while(l.length&&now-l[0].t>FORCE_WINDOW_S)l.shift();if(!l.length)fired.delete(u)}
   stepOrbs(now,balls)
   const st=[...streams(now).values()]
   // My volley meets a kamehameha beam (only the volley's owner opens it; the others follow its messages).
   const mine=localId?st.find(r=>r.userId===localId):null
   if(mine&&!liveOf(localId))for(const r of beams){
    if(r.kind!=='beam'||!r.live||!r.owner||r.owner===localId||spent.has(r.owner+'|'+r.shot)||findBeam(localId,r.owner))continue
    const m=meetStreams(mine,{origin:r.pos,dir:r.dir,head:r.len})
    // Near the middle: the beam's head is far faster than the bullets, so where they met favours the beam.
    if(m){openBeam(localId,r,m.span*(1-(.5+.5*(m.start-.5))),now);break}
   }
   // New clashes: two fresh streams of different players, neither in a clash (nor just out of one with each other).
   for(let i=0;i<st.length;i++)for(let j=i+1;j<st.length;j++){
    const ra=st[i],rb=st[j]
    if(liveOf(ra.userId)||liveOf(rb.userId)||find(ra.userId,rb.userId))continue
    const m=meetStreams(ra,rb)
    if(m){const c=open(ra.userId,rb.userId,m.start,now);originsOf(c);pointAt(c,c.point)}
   }
   for(const c of clashes){
    if(c.kind==='beam'){stepBeam(c,now,dt,localId,beams);continue}
    if(c.kind==='orb'){stepOrb(c,now);continue}
    originsOf(c)
    if(!c.result){
     pull(c,now)
     // Bullets that reached the point burst there and push it.
     pointAt(c,c.point)
     for(const s of allShots()){
      const k=s.clash
      if(!k||k.c!==c||k.arrived||now<s.t)continue
      if((now-s.t)*speedOf(s)>=dist(s.origin,c.point)){
       k.arrived=true
       const push=pushOf(s)
       c.target=clamp(c.target+(k.side==='a'?push:-push),0,1)
       if(k.side==='a')c.hitsA++;else c.hitsB++
       pops.push({kind:'hit',key:c.key,pos:[...c.point],side:k.side,power:s.power,finish:!!s.finish,t:now})
      }
     }
     // A side that stopped firing gives way.
     const silentA=now-c.lastA>SILENT_S,silentB=now-c.lastB>SILENT_S
     if(silentA&&!silentB)c.target=clamp(c.target-GIVE_RATE*dt,0,1)
     else if(silentB&&!silentA)c.target=clamp(c.target+GIVE_RATE*dt,0,1)
     // Follow the referee (others than the referee itself).
     const fresh=now-c.remoteAt<=REFEREE_FRESH_S
     if(fresh&&localId!==c.a)c.target+=(c.remoteP-c.target)*Math.min(1,dt/.12)
     if(dt>0)c.p+=(c.target-c.p)*Math.min(1,dt/EASE_S)
     const mayEnd=localId===c.a||!fresh
     if(mayEnd){
      if(c.p>=1-CLASH_EDGE)end(c,'a',now)
      else if(c.p<=CLASH_EDGE)end(c,'b',now)
      else if(silentA&&silentB||now-c.startedAt>=CLASH_MAX_S)end(c,'draw',now)
     }
    }
    pointAt(c,c.point)
   }
   // Gone: lingered out. Their bullets fall back to flying normally (winner's ones are gone by then).
   clashes=clashes.filter(c=>{
    if(!(c.result||c.released)||now-c.endedAt<CLASH_LINGER_S)return true
    for(const s of allShots())if(s.clash?.c===c)s.clash.arrived=true
    return false
   })
   return true
  },
  /** Where a shot in a clash flies to now: the clash point, the loser's hands (winner rushing through), or 'gone'. */
  routeOf(shot){
   const k=shot.clash
   if(!k)return null
   if(k.arrived)return 'gone'
   const c=k.c
   // Against a giant orb: on to its contact point while it holds; when it lets go or the volley won, fly on as usual.
   if(c.kind==='orb')return c.released||c.result==='a'?null:c.point
   if(c.result&&c.result===k.side)return k.side==='a'?c.originB:c.originA
   return c.point
  },
  /** The referee (senderId) says where the clash with `foe` is and how it stands. */
  referee(senderId,foe,p,r,now){
   if(typeof foe!=='string'||!foe||foe===senderId||!finite(p))return null
   if(!(senderId<foe))return null
   let c=find(senderId,foe)
   if(!c&&r==='on'&&!liveOf(senderId)&&!liveOf(foe)){
    // The referee saw a clash this screen missed: join it if both are firing here.
    const st=streams(now)
    if(st.has(senderId)&&st.has(foe)){c=open(senderId,foe,clamp(p,0,1),now);originsOf(c);pointAt(c,c.point)}
   }
   if(!c)return null
   c.remoteP=clamp(p,0,1);c.remoteAt=now;c.remoteSeen=true
   if(r==='win')end(c,'a',now);else if(r==='lose')end(c,'b',now);else if(r==='draw')end(c,'draw',now)
   return c
  },
  /**
   * The volley owner (senderId) says where its clash with `by`'s beam is: d m along the beam, and how it stands
   * ('on' | 'win' = the volley won | 'lose' | 'draw').
   */
  beamReferee(senderId,by,shot,d,r,now,beams=[]){
   if(typeof by!=='string'||!by||by===senderId||!finite(d))return null
   let c=findBeam(senderId,by)
   if(!c&&r==='on'&&!liveOf(senderId)){
    const live=beams.filter(x=>x.kind==='beam'&&x.owner===by&&x.live),rec=live.find(x=>x.shot===shot)??live[0]
    if(rec)c=openBeam(senderId,rec,Math.max(0,d),now)
   }
   if(!c)return null
   c.remoteD=Math.max(0,d);c.remoteAt=now;c.remoteSeen=true
   if(r==='win')end(c,'a',now);else if(r==='lose')end(c,'b',now);else if(r==='draw')end(c,'draw',now)
   return c
  },
  /**
   * The ledger records of this screen's beam clashes: the clash point as a ball held by the beam. Write them every
   * frame (ki-link writeKi); a clash that is over stays a moment so the beam reads the result.
   */
  kiBalls(now){
   const out=[]
   for(const c of clashes){
    if(c.kind!=='beam')continue
    const age=c.result?now-c.endedAt:0
    if(c.result&&age>(c.result==='b'?BLOWN_S:RES_KEEP_S))continue
    const blown=c.result==='b'
    out.push({id:`ki-volley:${c.key.replace(/\n/g,':')}`,item:'ki-volley',kind:'ball',owner:c.a,placement:'',shot:String(c.startedAt),phase:'fly',
     pos:[...c.point],dir:blown?[...c.dir]:[0,0,0],len:0,radius:BALL_R,speed:blown?BLOWN_SPEED:0,power:clamp(c.forceA/4,0,1),push:0,force:c.forceA,
     live:!c.result,hue:null,by:c.b,at:[c.point[0]-c.dir[0]*BALL_R,c.point[1]-c.dir[1]*BALL_R,c.point[2]-c.dir[2]*BALL_R],
     res:c.result==='a'?'ball':c.result==='b'?'beam':c.result==='draw'?'draw':''})
   }
   return out
  },
  /**
   * Every fresh volley stream on this screen as a ki-link 'beam' (the giant orb stops and tugs against these). Write
   * them every frame; one that is not written goes stale on its own.
   */
  kiStreams(now){
   const out=[]
   for(const r of streams(now,true).values()){
    let run=runs.get(r.userId)
    if(!run||r.shot.t-run.last>STREAM_FRESH_S){run={start:r.shot.t,last:r.shot.t};runs.set(r.userId,run)}
    run.last=Math.max(run.last,r.shot.t)
    const f=forceOf(r.userId,now)
    out.push({id:`ki-volley:stream:${r.userId}`,item:'ki-volley',kind:'beam',owner:r.userId,placement:'',shot:String(run.start),phase:'fire',
     pos:[...r.origin],dir:[...r.dir],len:r.head,radius:STREAM_R,speed:speedOf(r.shot),power:clamp(f/4,0,1),push:0,force:f,
     live:true,hue:STREAM_HUE,by:'',at:[...r.origin],res:''})
   }
   return out
  },
  /** Pops (hits and results) since the last call. */
  drainPops(){const p=pops;pops=[];return p},
  clashes:()=>clashes,
  liveOf,
  /** A player's tier (1..4) from their latest shot in any registered book. */
  tierOf(userId){let best=null;for(const s of allShots())if(s.userId===userId&&(!best||s.t>=best.t))best=s;return clamp(best?.finish?4:best?.tier??1,1,4)},
  bookCount:()=>books.size,
 }
}

const HUB_KEY='kiVolleyClashHub:v1'
/** The hub of a screen, kept on a shared object (the scene's userData) so every placed item finds the same one. */
export function clashHubOf(holder){
 if(!holder||typeof holder!=='object')return createClashHub()
 return holder[HUB_KEY]??=createClashHub()
}
