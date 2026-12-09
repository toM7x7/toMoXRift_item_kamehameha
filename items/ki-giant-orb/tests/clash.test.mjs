import test from 'node:test'
import assert from 'node:assert/strict'
import {BEAM_HIT_PAD,BLOWN_M,HOLD_GRACE_S,beamEntry,judgeEnd,judgeHold,surfaceContact} from '../src/giant/clash.mjs'
import {DRAW_BOOM_SCALE,HOLD_MAX_S,HOLD_SLACK_S,MAX_FLIGHT_S,RUSH_BALL_MPS,RUSH_BLOWN_MPS,advanceFlight,createFlight,cruiseSpeed,endFlight,holdFlight} from '../src/giant/rules.mjs'
import {makeEnd,makeGo,makeStop,readEvent} from '../src/giant/channel.mjs'
import {createGiantBook} from '../src/giant/book.mjs'
import {kiLinkOf,readKi,writeKi} from '../src/link/ki-link.mjs'

const near=(a,b,e=1e-6)=>assert.ok(Math.abs(a-b)<=e,`${a} ≉ ${b}`)
const flight=(r=5)=>createFlight({origin:[0,6,0],target:[0,r,-40],k:1,e:1,radius:r,groundY:0,t0:0})
const beam=(o={})=>({kind:'beam',live:true,owner:'kame',shot:'1',pos:[20,6,-10],dir:[-1,0,0],len:30,radius:.2,...o})

test('beam entry: hits the near side, misses beside, ignores a root inside the ball', ()=>{
 const out=[0,0,0]
 const t=beamEntry([20,0,0],[-1,0,0],30,.2,[0,0,0],5,out)
 near(t,20-5-.2-BEAM_HIT_PAD);near(out[0],5.3);near(out[1],0)
 assert.equal(beamEntry([20,5.4,0],[-1,0,0],30,.2,[0,0,0],5),null)
 assert.ok(beamEntry([20,5.2,0],[-1,0,0],30,.2,[0,0,0],5)!=null)
 assert.equal(beamEntry([20,0,0],[-1,0,0],14,.2,[0,0,0],5),null,'too short')
 assert.equal(beamEntry([20,0,0],[1,0,0],30,.2,[0,0,0],5),null,'behind')
 assert.equal(beamEntry([1,0,0],[-1,0,0],30,.2,[0,0,0],5),null,'root inside')
})

test('a held flight stays put, then goes on at cruise speed', ()=>{
 const f=flight();advanceFlight(f,1)
 const z=f.pos[2],u=f.u
 holdFlight(f,1,true,{by:'kame',u,at:[1,2,3]})
 advanceFlight(f,3)
 assert.equal(f.held,true);assert.equal(f.heldBy,'kame');assert.deepEqual(f.contact,[1,2,3])
 near(f.pos[2],z,1e-9)
 holdFlight(f,3,false);advanceFlight(f,4)
 assert.equal(f.held,false);assert.ok(f.pos[2]<z)
 near(f.speed,cruiseSpeed(5),1e-6)
 near(f.heldFor,2,.02)
})

test('another screen snaps its ball to the stop point', ()=>{
 const owner=flight(),late=flight()
 advanceFlight(owner,2);advanceFlight(late,1.8)
 holdFlight(late,1.8,true,{by:'kame',u:owner.u,at:[0,0,0]})
 advanceFlight(late,2)
 for(let i=0;i<3;i++)near(late.pos[i],owner.pos[i],1e-6)
})

test("a hold left without the owner's result ends in a draw by itself; held time does not count toward the flight limit", ()=>{
 const f=flight(.6);f.k=1
 holdFlight(f,.5,true,{by:'kame',u:.01,at:[0,0,0]})
 advanceFlight(f,.5+HOLD_MAX_S+HOLD_SLACK_S-.1);assert.equal(f.held,true);assert.equal(f.boomAt,null)
 advanceFlight(f,.5+HOLD_MAX_S+HOLD_SLACK_S+.1)
 assert.equal(f.result,'draw');assert.ok(f.boomAt!=null);assert.equal(f.boomScale,DRAW_BOOM_SCALE)
 // 止まっていた時間は飛行の上限（MAX_FLIGHT_S）に数えない
 const g=flight(9);g.len=1e6
 holdFlight(g,0,true,{by:'x',u:0,at:[0,0,0]});holdFlight(g,5,false)
 advanceFlight(g,MAX_FLIGHT_S+1);assert.equal(g.boomAt,null)
 advanceFlight(g,MAX_FLIGHT_S+5.5);assert.ok(g.boomAt!=null)
})

test('judge: stop on a foreign live beam, not my own, then go after the grace', ()=>{
 const f=flight();f.userId='me';advanceFlight(f,1)
 const z=f.pos[2],mem={}
 const crossing=beam({pos:[20,f.pos[1],z]})
 assert.equal(judgeHold(f,[{...crossing,owner:'me'}],1,mem),null,'own beam')
 assert.equal(judgeHold(f,[{...crossing,live:false}],1,mem),null,'not live')
 const d=judgeHold(f,[crossing],1,mem)
 assert.equal(d.t,'stop');assert.equal(d.by,'kame');near(d.u,f.u);near(d.at[0],f.radius+.2+BEAM_HIT_PAD,1e-6)
 holdFlight(f,1,true,d);advanceFlight(f,1.1)
 // 光線の記録の長さは玉の手前で切れていても、向いている限り止めたまま
 assert.equal(judgeHold(f,[{...crossing,len:1}],1.2,mem),null)
 // 光線が消える → 少し待ってから放す
 assert.equal(judgeHold(f,[],1.3,mem),null)
 assert.equal(judgeHold(f,[],1.3+HOLD_GRACE_S-.01,mem),null)
 assert.deepEqual(judgeHold(f,[],1.3+HOLD_GRACE_S,mem),{t:'go'})
 // 光線がそれた（上を通る）ときも
 const m2={},up={...crossing,pos:[20,f.pos[1]+9,z]}
 judgeHold(f,[up],2,m2);assert.deepEqual(judgeHold(f,[up],2+HOLD_GRACE_S,m2),{t:'go'})
})

test('judge: nothing before launch or after the boom', ()=>{
 const f=createFlight({origin:[0,6,0],target:[0,5,-40],radius:5,groundY:0,t0:2});f.userId='me'
 assert.equal(judgeHold(f,[beam({pos:[20,6,0]})],1,{}),null)
 f.boomAt=3;assert.equal(judgeHold(f,[beam({pos:[20,6,0]})],4,{}),null)
})

test('stop / go messages round-trip and reject garbage', ()=>{
 const s=readEvent({senderId:'me',payload:makeStop({by:'kame',u:.4321234,at:[1.23456,2,3]})})
 assert.deepEqual(s,{senderId:'me',t:'stop',by:'kame',u:.43212,at:[1.235,2,3],pos:null})
 assert.deepEqual(readEvent({senderId:'me',payload:makeStop({by:'kame',u:.5,at:[0,0,0],pos:[4,5,6]})}).pos,[4,5,6])
 assert.deepEqual(readEvent({senderId:'me',payload:makeGo()}),{senderId:'me',t:'go'})
 for(const bad of [{by:'',u:.5,at:[0,0,0]},{by:'k',u:2,at:[0,0,0]},{by:'k',u:.5,at:[0,0]},{by:7,u:.5,at:[0,0,0]}])
  assert.equal(readEvent({senderId:'me',payload:{v:1,t:'stop',...bad}}),null)
})

test('book: hold applies to that person\'s flying ball only', ()=>{
 const book=createGiantBook()
 assert.equal(book.hold('me',0,true,{by:'k'}),false)
 book.fire('me',0,{held:2,origin:[0,5,0],target:[0,3,-30],hit:[0,0,-30],groundY:0})
 assert.equal(book.hold('me',1,true,{by:'k',u:.05,at:[0,0,0]}),true)
 book.tick(1.5,()=>true)
 assert.equal(book.get('me').ball.held,true)
 book.hold('me',1.5,false);book.tick(1.6,()=>true)
 assert.equal(book.get('me').ball.held,false)
})

test('ki-link carries who holds a ball and where the beam enters', ()=>{
 const link=kiLinkOf({})
 writeKi(link,{id:'b',item:'ki-giant-orb',kind:'ball',owner:'me',pos:[0,0,0],by:'kame',at:[1,2,3],live:true},0)
 writeKi(link,{id:'c',item:'ki-giant-orb',kind:'ball',owner:'me',pos:[0,0,0],live:true},0)
 const [b,c]=readKi(link,0)
 assert.equal(b.by,'kame');assert.deepEqual(b.at,[1,2,3])
 assert.equal(c.by,'');assert.deepEqual(c.at,[0,0,0])
})

// --- C2 押し合い ---
import {OFFSET_TAU,tugFlight} from '../src/giant/rules.mjs'
import {TUG_NEAR_M,TUG_RATE,TUG_SPAN_M,ballForce,beamForceOf,tugEdges,tugStep} from '../src/giant/clash.mjs'
import {makeTug} from '../src/giant/channel.mjs'

const run=(ball,beam,ballF,secs,mem={},dt=1/60,t0=0)=>{let r;for(let i=0;i<Math.round(secs/dt);i++)r=tugStep(ball,beam,ballF,dt,t0+i*dt,mem);return r}
const heldBall=(x=0,r=4)=>({pos:[x,5,-10],radius:r})

test('forces: ball and beam on one scale', ()=>{
 assert.equal(ballForce(0,0),1);assert.equal(ballForce(1,0),4);assert.equal(ballForce(1,1),6)
 assert.equal(beamForceOf({force:4.5}),4.5)
 assert.equal(beamForceOf({force:0,power:1,push:1}),6)
})

test('tug: the stronger side wins ground along the beam, the ball stays on the beam line', ()=>{
 const beam={pos:[20,5,-10],dir:[-1,0,0],force:3}
 const a=heldBall(0),r1=run(a,beam,5.5,2)
 assert.ok(r1.dist<20-1,'big pressed ball rolls toward the shooter');assert.equal(a.pos[1],5);assert.equal(a.pos[2],-10)
 const b=heldBall(0),r2=run(b,{...beam,force:6},1,1)
 assert.ok(r2.dist>20+3,'beam pushes a bolt away')
 // 速さはおよそ力の差 × TUG_RATE（出だしのなめらかさの分だけ遅い）
 near(r2.dist-20,TUG_RATE*5*(1-.25),1.5)
})

test('tug: even forces only sway', ()=>{
 const beam={pos:[20,5,-10],dir:[-1,0,0],force:3}
 const a=heldBall(0),r=run(a,beam,3,6)
 assert.ok(Math.abs(r.dist-20)<1,`${r.dist}`)
})

test('tug: clamps at both ends and reports the edge', ()=>{
 const beam={pos:[20,5,-10],dir:[-1,0,0],force:1}
 const a=heldBall(0,4),r=run(a,beam,5.5,20)
 assert.equal(r.edge,'near');near(r.dist,20-TUG_SPAN_M)
 const b=heldBall(0,1),r2=run(b,{...beam,force:6},1,20)
 assert.equal(r2.edge,'far');near(r2.dist,20+TUG_SPAN_M)
})

test('edges are measured from where the ball was caught; the hands bound the near one', ()=>{
 // 遠くで止まった大玉も、すぐには負けない（前は手元から 28 m 固定で即負け）
 assert.deepEqual(tugEdges(10,30),{near:20,far:40})
 // 手元の近くで止まったら、手元（表面まで 1.5 m）が玉の勝ちの端
 assert.deepEqual(tugEdges(2,6),{near:2+TUG_NEAR_M,far:16})
 const beam={pos:[40,5,-10],dir:[-1,0,0],force:3},ball=heldBall(0,10)
 const r=tugStep(ball,beam,3,1/60,0,{})
 assert.equal(r.edge,null)
})

test('flight: other screens follow the tug, then drift back to the path after release', ()=>{
 const f=flight();advanceFlight(f,1)
 holdFlight(f,1,true,{by:'k',u:f.u,at:[0,0,0]});advanceFlight(f,1.05)
 const onPath=[...f.pos]
 tugFlight(f,[onPath[0]+3,onPath[1],onPath[2]]);advanceFlight(f,2)
 near(f.pos[0],onPath[0]+3,1e-3)
 holdFlight(f,2,false);advanceFlight(f,2+1/60)
 near(f.off[0],3,.1);near(f.pos[0],onPath[0]+3,.1)
 advanceFlight(f,2+OFFSET_TAU*6)
 assert.ok(Math.abs(f.off[0])<.02)
})

test('tug message', ()=>{
 assert.deepEqual(readEvent({senderId:'me',payload:makeTug([1.23456,2,3])}),{senderId:'me',t:'tug',pos:[1.235,2,3]})
 assert.equal(readEvent({senderId:'me',payload:{v:1,t:'tug',pos:[1,2]}}),null)
})

test('book: tug only while held', ()=>{
 const book=createGiantBook()
 book.fire('me',0,{held:2,origin:[0,5,0],target:[0,3,-30],hit:[0,0,-30],groundY:0})
 assert.equal(book.tug('me',.5,[9,9,9]),false)
 book.hold('me',1,true,{by:'k',u:.05,at:[0,0,0]});book.tick(1.1,()=>true)
 assert.equal(book.tug('me',1.1,[9,9,9]),true)
})

test('one beam shot stops a ball once; a new shot may stop it again', ()=>{
 const f=flight();f.userId='me';advanceFlight(f,1)
 const mem={},b1=beam({pos:[20,f.pos[1],f.pos[2]]})
 const d=judgeHold(f,[b1],1,mem);assert.equal(d.t,'stop');assert.deepEqual(d.pos,f.pos)
 holdFlight(f,1,true,d);holdFlight(f,3,false);advanceFlight(f,3.1)
 assert.equal(f.held,false,'let go')
 assert.equal(judgeHold(f,[{...b1,pos:[20,f.pos[1],f.pos[2]]}],3.1,mem),null,'same shot: no')
 assert.equal(judgeHold(f,[{...b1,shot:'2',pos:[20,f.pos[1],f.pos[2]]}],3.1,mem).t,'stop','new shot: yes')
})

test('a stop keeps the ball where it is, off the path', ()=>{
 const f=flight();advanceFlight(f,1)
 holdFlight(f,1,true,{by:'k',u:f.u,at:[0,0,0],pos:[f.pos[0]+2,f.pos[1],f.pos[2]]});advanceFlight(f,1.1)
 const x=f.pos[0];holdFlight(f,1.1,false);advanceFlight(f,1.1+1/60);near(f.off[0],2,.1)
 holdFlight(f,1.2,true,{by:'k2',u:f.u,at:[0,0,0],pos:[...f.pos]});advanceFlight(f,1.3)
 near(f.pos[0],x,.15);assert.equal(f.off[0],0)
})

// --- C3 決着 ---
const caught=(t=1)=>{const f=flight(2);advanceFlight(f,t);holdFlight(f,t,true,{by:'kame',u:f.u,at:[...f.pos]});advanceFlight(f,t+.01);return f}

test('judge end: near edge = ball wins into the hands, far edge = beam blows it on, timeout = draw', ()=>{
 const f=caught(),bm=beam()
 const a=judgeEnd(f,bm,'near',2)
 assert.equal(a.r,'ball');assert.deepEqual(a.to,bm.pos);assert.deepEqual(a.pos,f.pos)
 const b=judgeEnd(f,bm,'far',2)
 assert.equal(b.r,'beam');near(b.to[0],f.pos[0]-BLOWN_M);near(b.to[2],f.pos[2])
 assert.equal(judgeEnd(f,bm,null,2),null)
 const c=judgeEnd(f,bm,null,f.heldAt+HOLD_MAX_S)
 assert.equal(c.r,'draw');assert.deepEqual(c.to,c.pos)
 // 光線の記録が途切れても、時間切れだけは見る
 assert.equal(judgeEnd(f,null,'near',2),null)
 assert.equal(judgeEnd(f,null,null,f.heldAt+HOLD_MAX_S).r,'draw')
 const free=flight();assert.equal(judgeEnd(free,bm,'near',2),null,'not held')
})

test('ball wins: it rushes to the hands and explodes there; later stop / go are ignored', ()=>{
 const f=caught(),from=[...f.pos],to=[f.pos[0]+8,f.pos[1],f.pos[2]]
 assert.ok(endFlight(f,2,{r:'ball',pos:from,to}))
 endFlight(f,2,{r:'draw',pos:from,to:from})
 holdFlight(f,2.05,true,{by:'x',u:0,at:[0,0,0]})
 const dur=8/RUSH_BALL_MPS
 advanceFlight(f,2+dur/2)
 assert.equal(f.held,false);assert.equal(f.result,'ball','the first result stays');assert.equal(f.boomAt,null)
 assert.equal(endFlight(f,2.2,{r:'draw',pos:from,to:from}),false,'decided')
 near(f.pos[0],from[0]+4,.15)
 advanceFlight(f,2+dur+.02)
 assert.ok(f.boomAt!=null);assert.deepEqual(f.boomPos,to);assert.equal(f.boomScale,1)
 assert.equal(f.heldBy,'kame','who it was against stays (ki-link by)')
})

test('beam wins: blown on at the faster speed; draw: big boom on the spot at once', ()=>{
 const f=caught(),to=[f.pos[0]-BLOWN_M,f.pos[1],f.pos[2]]
 endFlight(f,2,{r:'beam',pos:[...f.pos],to})
 advanceFlight(f,2+BLOWN_M/RUSH_BLOWN_MPS+.02);assert.deepEqual(f.boomPos,to)
 const g=caught(),p=[...g.pos]
 endFlight(g,2,{r:'draw',pos:p,to:p})
 advanceFlight(g,2.01)
 assert.equal(g.boomAt,2);assert.deepEqual(g.boomPos,p);assert.equal(g.boomScale,DRAW_BOOM_SCALE)
 assert.equal(judgeHold(g,[beam()],2.5,{}),null)
})

test('end message round-trips and rejects garbage', ()=>{
 const m=makeEnd({r:'ball',pos:[1,2,3],to:[4,5,6]})
 assert.deepEqual(readEvent({senderId:'u',payload:m}),{senderId:'u',t:'end',r:'ball',pos:[1,2,3],to:[4,5,6]})
 assert.equal(readEvent({senderId:'u',payload:{...m,r:'win'}}),null)
 assert.equal(readEvent({senderId:'u',payload:{...m,to:[400,2,3]}}),null,'too far')
 assert.equal(readEvent({senderId:'u',payload:{...m,pos:[1,2]}}),null)
})

test("book: end applies to that person's held ball", ()=>{
 const book=createGiantBook()
 book.fire('a',0,{held:2,origin:[0,6,0],target:[0,2,-40],k:1,e:1,hit:[0,0,-40],groundY:0})
 assert.equal(book.end('b',1,{r:'draw',pos:[0,0,0],to:[0,0,0]}),false)
 book.hold('a',1,true,{by:'kame',u:.05,at:[0,0,0]})
 assert.ok(book.end('a',2,{r:'draw',pos:[0,6,-3],to:[0,6,-3]}))
 book.tick(2.1,()=>true)
 const b=book.get('a').ball
 assert.equal(b.result,'draw');assert.deepEqual(b.boomPos,[0,6,-3])
})

test('ki-link carries the result only with who it was against', ()=>{
 const link=kiLinkOf({})
 const base={id:'x',item:'ki-giant-orb',kind:'ball',owner:'a',pos:[0,0,0],at:[1,1,1]}
 assert.equal(writeKi(link,{...base,by:'kame',res:'beam'}).res,'beam')
 assert.equal(writeKi(link,{...base,by:'',res:'beam'}).res,'')
 assert.equal(writeKi(link,{...base,by:'kame',res:'win'}).res,'')
})

test('surfaceContact puts the clash point on the real surface, not the padded hit sphere',()=>{
 const out=[0,0,0],t=surfaceContact([20,0,0],[-1,0,0],[0,0,0],5,out)
 assert.ok(Math.abs(t-15)<1e-9);assert.deepEqual(out.map(x=>+x.toFixed(9)),[5,0,0])
 // off-centre but still on the ball: the entry point, on the surface
 surfaceContact([20,3,0],[-1,0,0],[0,0,0],5,out)
 assert.ok(Math.abs(Math.hypot(...out)-5)<1e-9);assert.ok(Math.abs(out[1]-3)<1e-9)
})

test('surfaceContact follows a beam that slides off the ball edge instead of staying behind',()=>{
 const out=[0,0,0]
 // the line passes 6 m from a 5 m ball: the surface point nearest the line, straight towards it
 const t=surfaceContact([20,6,0],[-1,0,0],[0,0,0],5,out)
 assert.deepEqual(out.map(x=>+x.toFixed(9)),[0,5,0]);assert.ok(Math.abs(t-20)<1e-9)
 // the beam origin inside the ball: still a point on the surface
 surfaceContact([1,0,0],[-1,0,0],[0,0,0],5,out)
 assert.ok(Math.abs(Math.hypot(...out)-5)<1e-9)
})
