import test from 'node:test'
import assert from 'node:assert/strict'
import {createGiantBook} from '../src/giant/book.mjs'
import {createGiantController,COOLDOWN_S} from '../src/giant/controller.mjs'
import {readEvent} from '../src/giant/channel.mjs'

function rig(){
 let t=0
 const book=createGiantBook(),sent=[]
 const c=createGiantController({book,now:()=>t,getLocalId:()=>'me',emit:p=>sent.push(p),
  aim:()=>({eye:[0,1.6,3],dir:[0,-.15,-1],feet:[0,0,0],groundY:0}),ballCenter:h=>[0,2+h,0]})
 c.setHeld(true)
 const step=(dt,n=1)=>{for(let i=0;i<n;i++){t+=dt;book.tick(t,()=>true);c.tick()}}
 return {book,c,sent,step,get t(){return t}}
}
const kinds=sent=>sent.map(p=>p.t)

test('短く押して離すと不発（合図は charge → cancel）',()=>{
 const r=rig();r.c.press('grab');r.step(.1);r.c.release()
 assert.deepEqual(kinds(r.sent),['charge','cancel']);assert.equal(r.book.stateOf('me'),'idle')
})
test('溜めて離すと放ち、押すたびに push、地面で boom を 1 回だけ送る',()=>{
 const r=rig();r.c.press('grab');r.step(1/60,120);r.c.release()
 assert.equal(r.book.stateOf('me'),'flying')
 // 飛んでいる間の「使う」は押す（溜め直さない）
 for(let i=0;i<40&&r.book.stateOf('me')==='flying';i++){r.c.press('grab');r.c.release();r.step(1/60,10)}
 r.step(1/60,600)
 const k=kinds(r.sent)
 assert.equal(k[0],'charge');assert.equal(k[1],'fire')
 assert.ok(k.filter(x=>x==='push').length>=3)
 assert.equal(k.filter(x=>x==='boom').length,1)
 assert.equal(k.filter(x=>x==='charge').length,1,'飛んでいる間に溜め直さない')
 // 送った合図は全部、受け手の検査を通る
 for(const p of r.sent)assert.ok(readEvent({senderId:'me',payload:p}),JSON.stringify(p))
})
test('爆発の直後は少し待ってから次を溜められる',()=>{
 const r=rig();r.c.press('grab');r.step(1/60,40);r.c.release()
 let guard=0;while(r.book.stateOf('me')==='flying'&&guard++<2000)r.step(1/60)
 assert.equal(r.c.press('grab'),null)
 r.c.release();r.step(COOLDOWN_S+.05)
 assert.equal(r.c.press('grab'),'charge')
})
test('持つのをやめたら、溜めていた玉はその場で放つ',()=>{
 const r=rig();r.c.press('grab');r.step(1/60,90);r.c.setHeld(false)
 assert.equal(r.book.stateOf('me'),'flying')
})
test('おかしな合図は捨てる',()=>{
 assert.equal(readEvent({senderId:'x',payload:{v:1,t:'fire',held:NaN,origin:[0,0,0],target:[0,0,0],g:0}}),null)
 assert.equal(readEvent({senderId:'x',payload:{v:1,t:'push',target:[0,1e9,0]}}),null)
 assert.equal(readEvent({senderId:'x',payload:{v:2,t:'boom',pos:[0,0,0]}}),null)
})
test('持っている間は押さなくても視線の先を追う（aim を送り、速さと連打の数は変えない）',()=>{
 let dir=[0,-.15,-1],t=0
 const book=createGiantBook(),sent=[]
 const c=createGiantController({book,now:()=>t,getLocalId:()=>'me',emit:p=>sent.push(p),
  aim:()=>({eye:[0,1.6,3],dir,feet:[0,0,0],groundY:0}),ballCenter:h=>[0,2+h,0]})
 c.setHeld(true)
 const step=(dt,n=1)=>{for(let i=0;i<n;i++){t+=dt;book.tick(t,()=>true);c.tick()}}
 c.press('grab');step(1/60,60);c.release();step(1/60,40)
 const b=book.get('me').ball,v0=b.speed
 step(1/60,30)
 assert.equal(sent.filter(p=>p.t==='aim').length,0,'視線が動かなければ送らない')
 dir=[.7,-.15,-.7];step(1/60,30)
 const aims=sent.filter(p=>p.t==='aim')
 assert.ok(aims.length>=1)
 assert.ok(b.target[0]>3,'狙いが右へ移る')
 assert.equal(b.pushes,0);assert.ok(b.speed<=v0+1e-9)
 for(const p of aims)assert.ok(readEvent({senderId:'me',payload:p}))
 // 0.2 秒に 1 回まで
 assert.ok(aims.length<=Math.ceil(30/60/.2)+1)
})
