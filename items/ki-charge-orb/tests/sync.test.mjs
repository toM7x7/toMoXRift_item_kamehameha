import test from 'node:test'
import assert from 'node:assert/strict'
import {channelFor,createRateGate,grabIdFor,interactIdFor,makeCancel,makeCharge,makeFire,readEvent,MAX_COORD} from '../src/orb/channel.mjs'
import {createActionBook} from '../src/orb/actions.mjs'
import {REMOTE_STALE_S,THRUST_S,actionEndsAt,chargeAt,heldForCharge,poseClock,GATHER_S} from '../src/orb/timeline.mjs'

const ev=payload=>({senderId:'remote-a',timestamp:0,payload})

test('ids are per placement', ()=>{
 assert.equal(grabIdFor('p1'),'ki-orb:p1')
 assert.equal(channelFor('p1'),'ki-orb:v1:p1')
 assert.equal(interactIdFor('p1','auto'),'ki-orb:p1:auto')
 assert.notEqual(channelFor('p1'),channelFor('p2'))
 assert.notEqual(grabIdFor('p1'),grabIdFor('p2'))
})

test('payloads round-trip', ()=>{
 assert.deepEqual(readEvent(ev(makeCharge())),{senderId:'remote-a',t:'charge',c:null})
 assert.deepEqual(readEvent(ev(makeCancel())),{senderId:'remote-a',t:'cancel'})
 const fire=makeFire(.83333333,[1.23456,1.5,-2],[0,0,-2])
 assert.deepEqual(fire,{v:1,t:'fire',charge:.8333,origin:[1.235,1.5,-2],dir:[0,0,-1]})
 assert.deepEqual(readEvent(ev(fire)),{senderId:'remote-a',t:'fire',charge:.8333,origin:[1.235,1.5,-2],dir:[0,0,-1],c:null})
})

test('the ki hue rides on charge / hold / fire; bad hues are ignored, old messages read as light blue', ()=>{
 assert.deepEqual(makeCharge(329.6),{v:1,t:'charge',c:330})
 assert.deepEqual(makeCharge(-30),{v:1,t:'charge',c:330})
 assert.deepEqual(makeCharge(null),{v:1,t:'charge'})
 assert.deepEqual(makeCharge(NaN),{v:1,t:'charge'})
 assert.equal(readEvent(ev(makeCharge(12))).c,12)
 assert.equal(makeFire(.5,[0,1,0],[0,0,-1],200).c,200)
 assert.equal(readEvent(ev(makeFire(.5,[0,1,0],[0,0,-1],200))).c,200)
 for(const c of [363,-1,12.5,'12',null,1e9])assert.equal(readEvent(ev({v:1,t:'charge',c})).c,null,String(c))
 // tones of colourless avatars: 360 white, 361 silver, 362 black
 for(const c of [360,361,362]){assert.equal(makeCharge(c).c,c);assert.equal(readEvent(ev({v:1,t:'hold',on:true,c})).c,c)}
 // a bad hue does not make the message itself invalid
 assert.equal(readEvent(ev({v:1,t:'fire',charge:.5,origin:[0,1,0],dir:[0,0,-1],c:'red'})).t,'fire')
})

test('makeFire refuses unusable input', ()=>{
 assert.equal(makeFire(NaN,[0,0,0],[0,0,1]),null)
 assert.equal(makeFire(.5,[0,NaN,0],[0,0,1]),null)
 assert.equal(makeFire(.5,[0,0,0],[0,0,0]),null)
 assert.equal(makeFire(.5,[MAX_COORD*2,0,0],[0,0,1]),null)
 assert.equal(makeFire(.5,[0,0],[0,0,1]),null)
})

test('readEvent rejects NaN, huge vectors, bad shapes and senders', ()=>{
 const good={v:1,t:'fire',charge:.5,origin:[0,1,0],dir:[0,0,-1]}
 const bad=[
  {...good,charge:NaN},{...good,charge:1.5},{...good,charge:-.2},{...good,charge:'0.5'},
  {...good,origin:[0,NaN,0]},{...good,origin:[1e9,0,0]},{...good,origin:[0,0]},{...good,origin:'0,0,0'},
  {...good,dir:[0,0,0]},{...good,dir:[0,0,1e6]},{...good,dir:[Infinity,0,0]},{...good,dir:[0,0,-.1]},
  {...good,v:2},{...good,t:'boom'},null,'fire',42,
 ]
 for(const p of bad)assert.equal(readEvent(ev(p)),null,JSON.stringify(p))
 assert.equal(readEvent({payload:good}),null)
 assert.equal(readEvent({senderId:'',payload:good}),null)
 assert.equal(readEvent({senderId:'x'.repeat(201),payload:good}),null)
 assert.equal(readEvent(null),null)
 // slightly off-unit directions are normalised
 const d=readEvent(ev({...good,dir:[0,0,-1.2]})).dir
 assert.ok(Math.abs(Math.hypot(...d)-1)<1e-9)
})

test('rate gate: one charge per sender per gap', ()=>{
 const g=createRateGate(120)
 assert.ok(g.allow('a',0));assert.ok(!g.allow('a',50));assert.ok(g.allow('b',50));assert.ok(g.allow('a',130))
})

test('remote: charge then fire on arrival times plays the same sequence', ()=>{
 const book=createActionBook()
 book.begin('remote-a',50)
 assert.equal(poseClock(book.get('remote-a'),50+GATHER_S+.1).phase,'charge')
 book.release('remote-a',52,{charge:.9,origin:[0,1,0],dir:[0,0,-1]})
 const c=poseClock(book.get('remote-a'),52+THRUST_S+.1)
 assert.equal(c.phase,'beam');assert.equal(c.charge,.9)
 assert.equal(book.orbOwner(52.2).userId,'remote-a')
})

test('remote: a fire without its charge (lost event) still plays, with a synthetic start', ()=>{
 const book=createActionBook()
 const a=book.release('remote-a',80,{charge:.6,origin:[0,1,0],dir:[0,0,-1]})
 assert.ok(Math.abs(a.startedAt-(80-heldForCharge(.6)))<1e-9)
 assert.equal(poseClock(a,80.01).phase,'thrust')
})

test('remote: an under-charged fire is a fizzle; cancel is a fizzle', ()=>{
 const book=createActionBook()
 book.begin('a',0);book.release('a',.1,{charge:.05,origin:[0,0,0],dir:[0,0,1]})
 assert.equal(book.get('a').outcome,'fizzle')
 book.begin('b',0);book.cancel('b',1)
 assert.equal(book.get('b').outcome,'fizzle')
 assert.ok(Math.abs(book.get('b').charge-chargeAt(1))<1e-9)
 assert.equal(book.cancel('b',2),null) // only once
})

test('book: begin is idempotent while charging; a new charge after a beam keeps the old beam on the trail', ()=>{
 const book=createActionBook()
 const first=book.begin('a',0)
 assert.equal(book.begin('a',.1),null)
 book.release('a',1,{charge:.9,origin:[0,0,0],dir:[0,0,1]})
 const second=book.begin('a',1.5) // remote clock skew: the next charge arrives during the beam
 assert.notEqual(second,first)
 assert.equal(book.trail().length,1)
 book.prune(actionEndsAt(first)+.01)
 assert.equal(book.trail().length,0)
 assert.equal(book.get('a'),second)
})

test('book: stale remote charges and users who left are cancelled, finished actions pruned', ()=>{
 const book=createActionBook()
 book.begin('a',0);book.begin('b',0);book.begin('me',0,{isLocal:true})
 book.prune(REMOTE_STALE_S+1)
 assert.equal(book.get('a').outcome,'fizzle')
 assert.equal(book.get('me').releasedAt,null) // the local one is the controller's job
 const removed=book.prune(REMOTE_STALE_S+10)
 assert.deepEqual(removed.sort(),['a','b'])
 book.begin('c',100)
 book.prune(100.5,id=>id!=='c')
 assert.equal(book.get('c').outcome,'fizzle')
})

test('book: a remote charger who keeps sending hold messages is never stale (K1)', ()=>{
 const book=createActionBook()
 book.begin('a',0)
 for(let t=4;t<=60;t+=4){book.seen('a',t);book.prune(t+.5)}
 assert.equal(book.get('a').releasedAt,null)
 book.prune(60+REMOTE_STALE_S+.1)
 assert.equal(book.get('a').outcome,'fizzle')
})

test('book: the orb follows the most recent playing action', ()=>{
 const book=createActionBook()
 book.begin('a',0);book.begin('b',.5)
 assert.equal(book.orbOwner(.6).userId,'b')
 book.cancel('b',.7)
 assert.equal(book.orbOwner(.8).userId,'b') // fizzle still recovering
 assert.equal(book.orbOwner(5).userId,'a')
})
