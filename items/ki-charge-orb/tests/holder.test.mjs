import test from 'node:test'
import assert from 'node:assert/strict'
import {createHolderBook,nearestPlayer,GUESS_RANGE_M} from '../src/orb/holder.mjs'
import {makeHold,readEvent} from '../src/orb/channel.mjs'

test('hold events: well-formed only, the sender is who holds',()=>{
 assert.deepEqual(makeHold(true),{v:1,t:'hold',on:true})
 assert.deepEqual(readEvent({senderId:'a',payload:makeHold(false)}),{senderId:'a',t:'hold',on:false,c:null})
 assert.equal(readEvent({senderId:'a',payload:{v:1,t:'hold'}}),null)
 assert.equal(readEvent({senderId:'a',payload:{v:1,t:'hold',on:'yes'}}),null)
 assert.equal(readEvent({senderId:'',payload:makeHold(true)}),null)
})

test('holder: a pick-up nobody announced takes the nearest player; an announcement or a charge wins',()=>{
 const b=createHolderBook()
 let asked=0
 const nearest=()=>{asked++;return 'near'}
 assert.equal(b.update(false,nearest),null)
 assert.equal(b.update(true,nearest),'near','guessed at the pick-up');assert.equal(asked,1)
 assert.equal(b.update(true,nearest),'near');assert.equal(asked,1,'asked only at the pick-up')
 b.event('real',true);assert.equal(b.update(true,nearest),'real')
 b.charge('charger');assert.equal(b.update(true,nearest),'charger')
 b.event('someone-else',false);assert.equal(b.update(true,nearest),'charger','another user letting go does not clear it')
 assert.equal(b.update(false,nearest),null,'put down');assert.equal(b.current,null)
})

test('holder: an announcement that arrives before the platform says "held" is kept',()=>{
 const b=createHolderBook()
 b.event('early',true)
 assert.equal(b.update(false,()=>'other'),null,'not held yet: nothing drawn')
 assert.equal(b.update(true,()=>'other'),'early','no guess over a known holder')
 b.event('early',false);assert.equal(b.update(true,()=>'other'),null)
})

test('nearest player within range',()=>{
 const players=[{id:'a',x:3,z:0},{id:'b',x:1,z:1},{id:'far',x:30,z:0}]
 assert.equal(nearestPlayer(players,0,0),'b')
 assert.equal(nearestPlayer([{id:'far',x:GUESS_RANGE_M+1,z:0}],0,0),null)
 assert.equal(nearestPlayer([],0,0),null)
})
