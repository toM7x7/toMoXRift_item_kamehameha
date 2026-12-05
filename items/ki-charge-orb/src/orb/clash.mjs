// Beam clash: two beams that meet head-on push against each other at the meeting point.
// Pure and clock-agnostic (tests/clash.test.mjs). Every placed orb on a screen shares one hub
// (clashHubOf(scene.userData)), so beams from different placed orbs find each other.
//
// Who decides: every screen detects and simulates the push itself (no wait), but the referee — the
// participant with the smaller user id — sends where the clash point is (10/s) and the result. The
// other screens ease toward its point and take its result, so the two players never see different winners.
import {THRUST_S,beamPower,extraOf,stageOf} from './timeline.mjs'

/** Beams this far from head-on (deg between their directions) do not clash. */
export const CLASH_FACING_DEG=140
/** How far apart (m) the two beam lines may pass and still meet: this, plus CLASH_TOL_PER_M × the span. */
export const CLASH_TOL_M=.8
export const CLASH_TOL_PER_M=.04
/** Longest push (s); then both burst (a draw). */
export const CLASH_MAX_S=6
/** The clash point within this share of the span from a shooter = that shooter lost. */
export const CLASH_EDGE=.04
/** Span share per second, per unit of power difference. */
export const PUSH_RATE=.09
/** Presses counted over this window (s)... */
export const MASH_WINDOW_S=1
/** ...at most this many per second (any device that presses 6 times a second is at the top; spec-beam-v3 M1)... */
export const MASH_MAX_PER_S=6
/** ...each worth this much power (a stage is worth 1). */
export const MASH_WEIGHT=.5
/** At the edge (the clash point within this share of the span from you), your presses weigh EDGE_BOOST times more (M3). */
export const EDGE_ZONE=.2
export const EDGE_BOOST=1.4
/** Even powers do not stall: the point sways this much (share per second) around where it is. */
export const SWAY_RATE=.035
/** How fast the point's speed is smoothed (s) for the pushed-back look. */
const VEL_SMOOTH_S=.25
/** The referee sends the clash point this often (s). */
export const CLASH_SEND_S=.1
/** A referee message older than this (s) no longer steers the point; a silent referee leaves the result to the local simulation. */
export const REFEREE_FRESH_S=.5
/** After the result the winner's beam rushes on at this speed (m/s)... */
export const RUSH_SPEED=45
/** ...and keeps going this long (s) before its tail lets go. */
export const RUSH_HOLD_S=.7
/** The clash stays in the hub this long after its result (the burst plays). */
export const CLASH_LINGER_S=1.2
/** How much the starting point leans toward where the heads met (0 = always the middle, 1 = exactly there). */
export const START_LEAN=.4
/** A published beam older than this (s) is gone (its orb stopped drawing it). */
const BEAM_FRESH_S=.25

const finite=x=>typeof x==='number'&&Number.isFinite(x)
const clamp=(v,lo,hi)=>v<lo?lo:v>hi?hi:v
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const COS_FACING=Math.cos(CLASH_FACING_DEG*Math.PI/180)

/**
 * Where two beams meet, or null. a / b: {origin:[x,y,z], dir:[x,y,z] unit, head:m reached now}.
 * Head-on beams are nearly parallel lines, where closest points are ill-defined (a beam aimed right at the other
 * shooter puts the "closest point" on that shooter's origin), so the test is: each beam points toward the other
 * origin, they face each other, and on average each origin is close to the other beam's line. The heads together
 * must cover the span (they have met); `start` is where along the span (0 at a's origin, 1 at b's) they met.
 * @returns {{ta:number,tb:number,gap:number,span:number,start:number}|null}
 */
export function meetBeams(a,b){
 const da=a.dir,db=b.dir,oa=a.origin,ob=b.origin
 if(!(dot(da,db)<=COS_FACING))return null
 const ab=[ob[0]-oa[0],ob[1]-oa[1],ob[2]-oa[2]],span=Math.hypot(ab[0],ab[1],ab[2])
 if(!(span>1e-3))return null
 const alongA=dot(ab,da),alongB=-dot(ab,db)
 if(!(alongA>0&&alongB>0))return null
 // Distance of b's origin from a's line, and of a's origin from b's line.
 const offA=Math.sqrt(Math.max(0,span*span-alongA*alongA)),offB=Math.sqrt(Math.max(0,span*span-alongB*alongB))
 const gap=(offA+offB)/2
 if(gap>CLASH_TOL_M+CLASH_TOL_PER_M*span)return null
 const ha=finite(a.head)?a.head:0,hb=finite(b.head)?b.head:0
 if(ha+hb<span)return null
 // Leaning toward where the heads met, but near the middle: firing a moment earlier should not decide the clash.
 const start=clamp(.5+START_LEAN*(ha/(ha+hb)-.5),.3,.7)
 return {ta:start*span,tb:(1-start)*span,gap,span,start}
}

/**
 * Power of a shooter: the fired stage plus the recent presses.
 * share: how far the clash point is from this shooter (0 = at their palms, 1 = at the other's); near 0 the presses weigh more.
 */
export function powerOf(stage,pressesPerS,share=.5){
 const boost=finite(share)&&share<EDGE_ZONE?EDGE_BOOST:1
 return stage+MASH_WEIGHT*boost*clamp(finite(pressesPerS)?pressesPerS:0,0,MASH_MAX_PER_S)
}

/**
 * How one side of a clash stands, for the look (pure; spec-beam-v3 H1–H3). side 'a' or 'b'.
 * share: the clash point's distance from this side's palms (share of the span); adv: -1 (pushed to the palms) .. 1;
 * thick: radius factor; fray: the losing beam breaks up (0..1); back: rings rush back to the palms (0..1);
 * backHz: how often; dome: the winner's head presses in like a dome (0..1); mouth: the winner opens to swallow (0..1).
 */
export function clashStanding(clash,side,out){
 const o=out??{}
 const p=clash&&finite(clash.p)?clash.p:.5,share=side==='a'?p:1-p
 const vel=clash&&finite(clash.vel)?(side==='a'?clash.vel:-clash.vel):0
 const adv=clamp((share-.5)/.4,-1,1)
 const over=!!clash?.result
 o.share=share;o.adv=adv
 o.thick=1+.45*adv
 o.fray=clamp(-adv*1.25-.15,0,1)
 const lose=clamp(-adv,0,1)
 o.back=over?0:clamp(lose*.8+Math.max(0,-vel)*5,0,1)
 o.backHz=1.5+3.5*o.back
 o.dome=over?0:clamp(adv*2.5,0,1)
 o.mouth=over?0:clamp((share-.7)/.2,0,1)
 return o
}

/** Seconds of extra hold that keep a fired action's beam up until `until` (never shrinks unless `exact`). */
export function holdUntil(action,until,exact=false){
 if(!action||!finite(action.releasedAt))return
 const pw=beamPower(action.charge,{})
 const need=Math.max(0,until-action.releasedAt-THRUST_S-pw.extend-pw.hold)
 action.extra=exact?need:Math.max(extraOf(action),need)
 // Cut (lost a clash): presses no longer keep it up.
 if(exact)action.cut=true
}

/** Where the clash point is (world) for a clash point share p between two origins. */
export function clashPoint(oa,ob,p,out){
 const o=out??[0,0,0]
 o[0]=oa[0]+(ob[0]-oa[0])*p;o[1]=oa[1]+(ob[1]-oa[1])*p;o[2]=oa[2]+(ob[2]-oa[2])*p
 return o
}

/**
 * The shared record of beams and clashes for one screen.
 * - publish(): each placed orb, every frame, for every beam it draws
 * - step(now, localId): once per frame (the first orb to call it in a frame)
 * - press(): a "use" press of a player in a clash (local, or from their 'push' message)
 * - referee(): the referee's 'clash' message
 */
export function createClashHub(){
 /** action → published beam */
 const beams=new Map()
 /** live and lingering clashes */
 let clashes=[]
 /** userId → press times */
 const presses=new Map()
 let steppedAt=NaN,lastNow=NaN

 const pairKey=(u,v)=>u<v?`${u}\n${v}`:`${v}\n${u}`
 const find=(u,v)=>{const k=pairKey(u,v);return clashes.find(c=>c.key===k)??null}
 const rate=(userId,now)=>{
  const list=presses.get(userId)
  if(!list)return 0
  while(list.length&&!(now-list[0]<=MASH_WINDOW_S))list.shift()
  return list.length/MASH_WINDOW_S
 }
 const latestBeamOf=(userId,now)=>{
  let best=null
  for(const r of beams.values())if(r.userId===userId&&now-r.at<=BEAM_FRESH_S&&r.live&&!r.action.clashed&&(!best||r.action.releasedAt>best.action.releasedAt))best=r
  return best
 }
 function open(ra,rb,start,now){
  // Side a is the smaller user id (the referee).
  if(rb.userId<ra.userId){const t=ra;ra=rb;rb=t;start=1-start}
  const c={key:pairKey(ra.userId,rb.userId),a:ra.userId,b:rb.userId,actionA:ra.action,actionB:rb.action,
   startedAt:now,p:start,start,vel:0,result:null,endedAt:null,remoteP:NaN,remoteAt:-Infinity,remoteSeen:false,sentAt:-Infinity,
   point:[0,0,0],originA:[...ra.origin],originB:[...rb.origin]}
  ra.action.clashed=rb.action.clashed=true
  clashes.push(c)
  return c
 }
 function end(c,result,now){
  if(c.result)return
  c.result=result;c.endedAt=now
  // The loser's beam (both on a draw) lets go now; the winner's rushes on a little before it does.
  const cut=now+.02
  if(result!=='a')holdUntil(c.actionA,cut,true);else holdUntil(c.actionA,now+RUSH_HOLD_S)
  if(result!=='b')holdUntil(c.actionB,cut,true);else holdUntil(c.actionB,now+RUSH_HOLD_S)
 }

 return {
  /**
   * A beam drawn this frame. rec fields are copied (the caller may reuse its vectors).
   * live: the beam can still clash (head out or holding, not letting go).
   */
  publish(action,{userId,origin,dir,head,live,stage},now){
   if(!action)return
   let r=beams.get(action)
   if(!r){r={action,userId,origin:[0,0,0],dir:[0,0,1],head:0,live:false,stage:1,at:now};beams.set(action,r)}
   r.userId=userId;r.head=head;r.live=!!live;r.stage=stage??stageOf(action.charge);r.at=now
   r.origin[0]=origin[0];r.origin[1]=origin[1];r.origin[2]=origin[2]
   r.dir[0]=dir[0];r.dir[1]=dir[1];r.dir[2]=dir[2]
  },
  /** A player's "use" presses (n of them now). */
  press(userId,now,n=1){
   let list=presses.get(userId)
   if(!list){list=[];presses.set(userId,list)}
   for(let i=0;i<n&&i<MASH_MAX_PER_S;i++)list.push(now)
   if(list.length>MASH_MAX_PER_S*MASH_WINDOW_S)list.splice(0,list.length-MASH_MAX_PER_S*MASH_WINDOW_S)
  },
  /** The referee (senderId) says where the clash with `foe` is and how it stands. */
  referee(senderId,foe,p,r,now){
   if(typeof foe!=='string'||!foe||foe===senderId||!finite(p))return null
   // Only the smaller id referees.
   if(!(senderId<foe))return null
   let c=find(senderId,foe)
   if(!c&&r==='on'){
    // The referee saw a clash this screen missed: join it with the two beams we have.
    const ra=latestBeamOf(senderId,now),rb=latestBeamOf(foe,now)
    if(ra&&rb)c=open(ra,rb,clamp(p,0,1),now)
   }
   if(!c)return null
   c.remoteP=clamp(p,0,1);c.remoteAt=now;c.remoteSeen=true
   if(r==='win')end(c,'a',now);else if(r==='lose')end(c,'b',now);else if(r==='draw')end(c,'draw',now)
   return c
  },
  /**
   * Once per frame (idempotent within a frame: pass the same `frame` stamp from every orb).
   * Finds new clashes, pushes the live ones, keeps their beams up and ends them.
   */
  step(now,localId,frame=now){
   if(frame===steppedAt)return false
   const dt=finite(lastNow)&&finite(now)?clamp(now-lastNow,0,.1):0
   steppedAt=frame;lastNow=now
   for(const [action,r] of beams)if(!(now-r.at<=BEAM_FRESH_S*4))beams.delete(action)
   // New clashes: two fresh, live beams of different players that have not clashed yet.
   const live=[]
   for(const r of beams.values())if(r.live&&!r.action.clashed&&now-r.at<=BEAM_FRESH_S)live.push(r)
   for(let i=0;i<live.length;i++)for(let j=i+1;j<live.length;j++){
    const ra=live[i],rb=live[j]
    if(ra.userId===rb.userId||ra.action.clashed||rb.action.clashed)continue
    if(find(ra.userId,rb.userId))continue
    const m=meetBeams(ra,rb)
    if(m)open(ra,rb,m.start,now)
   }
   // Push, follow the referee, end.
   for(const c of clashes){
    const ra=beams.get(c.actionA),rb=beams.get(c.actionB)
    if(ra){c.originA[0]=ra.origin[0];c.originA[1]=ra.origin[1];c.originA[2]=ra.origin[2]}
    if(rb){c.originB[0]=rb.origin[0];c.originB[1]=rb.origin[1];c.originB[2]=rb.origin[2]}
    if(!c.result){
     const pa=powerOf(ra?.stage??stageOf(c.actionA.charge),rate(c.a,now),c.p),pb=powerOf(rb?.stage??stageOf(c.actionB.charge),rate(c.b,now),1-c.p)
     const before=c.p
     c.p=clamp(c.p+(PUSH_RATE*(pa-pb)+SWAY_RATE*Math.sin((now-c.startedAt)*1.7))*dt,0,1)
     const fresh=now-c.remoteAt<=REFEREE_FRESH_S
     if(fresh&&localId!==c.a)c.p+=(c.remoteP-c.p)*Math.min(1,dt/.12)
     if(dt>0)c.vel+=((c.p-before)/dt-c.vel)*Math.min(1,dt/VEL_SMOOTH_S)
     // Keep both beams up while they push.
     holdUntil(c.actionA,now+.25);holdUntil(c.actionB,now+.25)
     // The referee ends it; others end it themselves only when the referee is silent (never heard, or gone quiet).
     const mayEnd=localId===c.a||!fresh
     const gone=!ra||!rb||now-ra.at>BEAM_FRESH_S||now-rb.at>BEAM_FRESH_S
     if(mayEnd){
      if(c.p>=1-CLASH_EDGE)end(c,'a',now)
      else if(c.p<=CLASH_EDGE)end(c,'b',now)
      else if(now-c.startedAt>=CLASH_MAX_S||gone)end(c,'draw',now)
     }
    }
    clashPoint(c.originA,c.originB,c.p,c.point)
   }
   clashes=clashes.filter(c=>!c.result||now-c.endedAt<CLASH_LINGER_S)
   return true
  },
  /** The clash a beam is in (live or lingering), and which side it is on. */
  clashOf(action){
   for(const c of clashes){if(c.actionA===action)return {clash:c,side:'a'};if(c.actionB===action)return {clash:c,side:'b'}}
   return null
  },
  /** The live clash a player is in (their presses push). */
  liveClashOf(userId){return clashes.find(c=>!c.result&&(c.a===userId||c.b===userId))??null},
  /** A clash a player is in, live or just over (presses right after the result should not start a charge). */
  anyClashOf(userId){return clashes.find(c=>c.a===userId||c.b===userId)??null},
  clashes:()=>clashes,
  beamCount:()=>beams.size,
  /** Published beams (dev checks). */
  debugBeams:()=>[...beams.values()].map(r=>({userId:r.userId,live:r.live,head:r.head,at:r.at,clashed:!!r.action.clashed,origin:[...r.origin],dir:[...r.dir]})),
  pressRate:(userId,now)=>rate(userId,now),
  /** Forget the beams of a placed orb that went away. */
  forget(actions){for(const a of actions)beams.delete(a)},
 }
}

const HUB_KEY='kiOrbClashHub:v1'
/** The hub of a screen, kept on a shared object (the scene's userData) so every placed orb finds the same one. */
export function clashHubOf(holder){
 if(!holder||typeof holder!=='object')return createClashHub()
 return holder[HUB_KEY]??=createClashHub()
}

/** How a beam in a clash is drawn: its head stops at the clash point (rushing past it once it has won). */
export function clashedHead(clash,side,origin,now){
 const p=clash.point
 const dist=Math.hypot(p[0]-origin[0],p[1]-origin[1],p[2]-origin[2])
 if(!clash.result)return dist
 const won=clash.result===side
 return won?dist+RUSH_SPEED*Math.max(0,now-clash.endedAt):dist
}
