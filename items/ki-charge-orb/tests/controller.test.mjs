import test from 'node:test'
import assert from 'node:assert/strict'
import {createLocalController} from '../src/orb/controller.mjs'
import {createActionBook} from '../src/orb/actions.mjs'
import {createUseGate,createTriggerWatcher,ECHO_S} from '../src/orb/input.mjs'
import {AUTO_CHARGE_S,CHARGE_FULL_S,actionEndsAt,poseClock} from '../src/orb/timeline.mjs'

function rig({id='me'}={}){
 let t=100
 const sent=[],book=createActionBook()
 const ctl=createLocalController({book,now:()=>t,getLocalId:()=>id,emit:p=>sent.push(p),computeFire:()=>({origin:[0,1.2,-.5],dir:[0,0,-1]})})
 return {ctl,book,sent,advance:dt=>{t+=dt},get now(){return t},kinds:()=>sent.map(p=>p.t)}
}
const xr=(left,right)=>[{handedness:'left',gamepad:{buttons:[{pressed:left}]}},{handedness:'right',gamepad:{buttons:[{pressed:right}]}}]

test('gate: press twice = one start, release ends once', ()=>{
 const g=createUseGate()
 assert.equal(g.press('grab',0),'start')
 assert.equal(g.press('mouse',0),null)
 assert.equal(g.press('grab',.1),null)
 assert.equal(g.release('mouse',.5),'end')
 assert.equal(g.release('grab',.5),null)
 assert.equal(g.drop(.6),null)
})

test('gate: a late duplicate press from another path is an echo', ()=>{
 const g=createUseGate()
 assert.equal(g.press('mouse',0),'start')
 assert.equal(g.release('mouse',.05),'end')
 assert.equal(g.press('grab',.08),null) // the platform reporting the same click late
 assert.equal(g.press('grab',ECHO_S+.01),'start')
})

test('onUseStart + mouse fallback for the same click → one charge, one fire', ()=>{
 const r=rig()
 r.ctl.setHeld(true)
 assert.equal(r.ctl.mouseDown(0,true),true)       // our window listener first
 assert.equal(r.ctl.useStart('grab','right'),false) // the platform's onUseStart: same press
 r.advance(1.5)
 assert.equal(r.ctl.mouseUp(0),'fire')
 assert.equal(r.ctl.useEnd('grab'),null)
 assert.deepEqual(r.kinds(),['charge','fire'])
 assert.ok(r.sent[1].charge>.5)
 assert.equal(r.ctl.state.platformUseSeen,true)
})

test('once the platform reported use, the mouse fallback stays out', ()=>{
 const r=rig()
 r.ctl.setHeld(true)
 r.ctl.useStart('grab');r.advance(1);r.ctl.useEnd('grab')
 r.advance(10)
 assert.equal(r.ctl.mouseDown(0,true),false)
 assert.deepEqual(r.kinds(),['charge','fire'])
})

test('mouse fallback needs holding, the left button and pointer lock', ()=>{
 const r=rig()
 assert.equal(r.ctl.mouseDown(0,true),false) // not holding
 r.ctl.setHeld(true)
 assert.equal(r.ctl.mouseDown(2,true),false)
 assert.equal(r.ctl.mouseDown(0,false),false)
 assert.equal(r.ctl.mouseDown(0,true),true)
 assert.equal(r.ctl.mouseUp(2),null)
 r.advance(.6)
 assert.equal(r.ctl.mouseUp(0),'fire')
})

test('VR trigger fallback: edges only, an already-held trigger at grab time does not count', ()=>{
 const r=rig()
 r.ctl.setHeld(true,xr(false,true)) // right trigger already down when grabbing
 assert.equal(r.ctl.xrPoll(xr(false,true)),null)
 assert.equal(r.ctl.xrPoll(xr(false,false)),null) // its release is not ours
 assert.equal(r.ctl.xrPoll(xr(false,true)),'start')
 assert.equal(r.ctl.xrPoll(xr(true,true)),null)   // the other hand too: still one charge
 r.advance(CHARGE_FULL_S)
 assert.equal(r.ctl.xrPoll(xr(true,false)),'fire') // the pressing hand releases
 assert.equal(r.ctl.xrPoll(xr(false,false)),null)
 assert.deepEqual(r.kinds(),['charge','fire'])
})

test('trigger watcher: a controller that disappears while pressed releases', ()=>{
 const w=createTriggerWatcher()
 w.arm(xr(false,false))
 assert.deepEqual(w.poll(xr(false,true)),{edge:'press',hand:'right'})
 assert.deepEqual(w.poll([xr(false,false)[0]]),{edge:'release',hand:'right'})
})

test('grab dropped while charging → released once (fire when charged)', ()=>{
 const r=rig()
 r.ctl.setHeld(true)
 r.ctl.useStart('grab')
 r.advance(1)
 assert.equal(r.ctl.setHeld(false),'fire')
 assert.equal(r.ctl.useEnd('grab'),null) // the platform's onUseEnd on drop
 assert.deepEqual(r.kinds(),['charge','fire'])
})

test('grab dropped right after pressing → fizzle (cancel) once', ()=>{
 const r=rig()
 r.ctl.setHeld(true)
 r.ctl.useStart('grab')
 r.advance(.1)
 assert.equal(r.ctl.useEnd('grab'),'fizzle')
 assert.equal(r.ctl.setHeld(false),null)
 assert.deepEqual(r.kinds(),['charge','cancel'])
 assert.equal(r.book.get('me').outcome,'fizzle')
})

test('a press during the beam / cooldown is ignored, and so is its release', ()=>{
 const r=rig()
 r.ctl.setHeld(true)
 r.ctl.useStart('grab');r.advance(2);r.ctl.useEnd('grab')
 r.advance(.5)
 assert.equal(r.ctl.useStart('grab'),false)
 assert.equal(r.ctl.useEnd('grab'),null)
 const end=actionEndsAt(r.book.get('me'))
 r.advance(end-r.now+1)
 assert.equal(r.ctl.useStart('grab'),true)
 assert.deepEqual(r.kinds(),['charge','fire','charge'])
})

test('おまかせ: charges by itself and fires after AUTO_CHARGE_S', ()=>{
 const r=rig()
 assert.equal(r.ctl.auto(),true)
 assert.equal(r.ctl.auto(),false) // already busy
 r.advance(AUTO_CHARGE_S-.01);assert.equal(r.ctl.tick(),null)
 r.advance(.02);assert.equal(r.ctl.tick(),'fire')
 assert.deepEqual(r.kinds(),['charge','fire'])
 assert.equal(poseClock(r.book.get('me'),r.now).phase,'thrust')
})

test('a held charge has no limit: only letting go fires it (K1)', ()=>{
 const r=rig()
 r.ctl.setHeld(true);r.ctl.useStart('grab')
 for(let i=0;i<60;i++){r.advance(1);assert.equal(r.ctl.tick(),null)}
 assert.equal(r.ctl.state.pressed,true)
 assert.equal(poseClock(r.book.get('me'),r.now).phase,'charge')
 assert.equal(r.ctl.useEnd('grab'),'fire')
})
test('letting go of the orb while charging still releases it', ()=>{
 const r=rig()
 r.ctl.setHeld(true);r.ctl.useStart('grab');r.advance(30)
 assert.equal(r.ctl.setHeld(false),'fire')
})

test('cancel (unmount) turns a charge into a fizzle for everyone', ()=>{
 const r=rig()
 r.ctl.useStart('dev');r.advance(1)
 assert.equal(r.ctl.cancel(),true)
 assert.equal(r.ctl.cancel(),false)
 assert.deepEqual(r.kinds(),['charge','cancel'])
})

test('no local user (or disabled) → nothing starts', ()=>{
 const r=rig({id:null})
 r.ctl.setHeld(true)
 assert.equal(r.ctl.useStart('grab'),false)
 assert.equal(r.ctl.auto(),false)
 assert.deepEqual(r.sent,[])
})

test('fire without a usable aim → fizzle instead of a broken beam', ()=>{
 let t=0;const sent=[],book=createActionBook()
 const ctl=createLocalController({book,now:()=>t,getLocalId:()=>'me',emit:p=>sent.push(p),computeFire:()=>({origin:[NaN,0,0],dir:[0,0,-1]})})
 ctl.useStart('dev');t=2
 assert.equal(ctl.useEnd('dev'),'fizzle')
 assert.deepEqual(sent.map(p=>p.t),['charge','cancel'])
})
