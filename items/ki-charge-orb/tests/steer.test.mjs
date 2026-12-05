import test from 'node:test'
import assert from 'node:assert/strict'
import {AIM_MAX_DEG_PER_S,AIM_SEND_GAP_S,angleDeg,canSteer,createAimSender,followWeight,followYaw,stepAim,yawOf} from '../src/orb/steer.mjs'
import {makeAim,readEvent} from '../src/orb/channel.mjs'
import {createActionBook} from '../src/orb/actions.mjs'
import {THRUST_S,beamPower,poseClock,heldForCharge} from '../src/orb/timeline.mjs'

const unit=v=>{const l=Math.hypot(...v);return v.map(x=>x/l)}

test('stepAim: approaches the aim smoothly, never faster than the cap, and lands on it',()=>{
 const dir=[0,0,-1],target=unit([1,0,-1]) // 45° to the right
 stepAim(dir,target,1/60)
 const first=angleDeg([0,0,-1],dir)
 assert.ok(first>0&&first<=AIM_MAX_DEG_PER_S/60+1e-6,'first frame '+first)
 for(let i=0;i<120;i++)stepAim(dir,target,1/60)
 assert.ok(angleDeg(dir,target)<.05,'settles on the aim')
 assert.ok(Math.abs(Math.hypot(...dir)-1)<1e-9,'stays unit')
 // A turn of 180° still makes progress (no NaN).
 const back=[0,0,-1];stepAim(back,[0,0,1],1/30)
 assert.ok(back.every(Number.isFinite)&&angleDeg([0,0,-1],back)>1)
 // dt 0 (a frozen clock) changes nothing.
 const still=[0,0,-1];stepAim(still,target,0);assert.deepEqual(still,[0,0,-1])
})

test('aim messages: at most one per gap, only when the aim moved',()=>{
 const s=createAimSender()
 assert.equal(s.shouldSend([0,0,-1],10),true)
 assert.equal(s.shouldSend(unit([.5,0,-1]),10+AIM_SEND_GAP_S/2),false,'too soon')
 assert.equal(s.shouldSend([0,0,-1],10+AIM_SEND_GAP_S*1.5),false,'not moved')
 assert.equal(s.shouldSend(unit([.5,0,-1]),10+AIM_SEND_GAP_S*2),true)
 assert.deepEqual(makeAim([0,0,-2]),{v:1,t:'aim',dir:[0,0,-1]})
 assert.equal(makeAim([0,0,0]),null)
 assert.deepEqual(readEvent({senderId:'a',payload:makeAim([1,0,0])}),{senderId:'a',t:'aim',dir:[1,0,0]})
 assert.equal(readEvent({senderId:'a',payload:{v:1,t:'aim',dir:[0,0,3]}}),null,'not a unit vector')
 assert.equal(readEvent({senderId:'a',payload:{v:1,t:'aim',dir:[0,'x',1]}}),null)
})

test('only a playing beam can be steered, until its tail lets go; the book takes aims only for fired actions',()=>{
 const book=createActionBook(),held=heldForCharge(1)
 book.begin('u',0)
 assert.equal(book.aim('u',[1,0,0]),null,'still charging')
 const a=book.release('u',held,{charge:1,origin:[0,1,0],dir:[0,0,-1]})
 assert.ok(book.aim('u',[1,0,0]))
 assert.deepEqual(a.aim,[1,0,0])
 const pw=beamPower(1),r=a.releasedAt
 assert.equal(canSteer(poseClock(a,r+.05)),true,'thrust')
 assert.equal(canSteer(poseClock(a,r+THRUST_S+pw.extend+pw.hold*.5)),true,'beam')
 assert.equal(canSteer(poseClock(a,r+THRUST_S+pw.extend+pw.hold+pw.tail*.5)),false,'tail')
 // A fizzle has no beam to steer.
 book.begin('w',0);book.release('w',.05,{charge:.05,origin:[0,1,0],dir:[0,0,-1]})
 assert.equal(book.aim('w',[1,0,0]),null)
 // The fired direction is a copy (steering turns it in place without touching the sent payload).
 const dir=[0,0,-1];book.begin('v',0);const b=book.release('v',held,{charge:1,origin:[0,1,0],dir});b.dir[0]=1
 assert.deepEqual(dir,[0,0,-1])
})

test('the body turns with its beam: in over the thrust, fully during the beam, back over the follow-through',()=>{
 const book=createActionBook(),held=heldForCharge(1)
 book.begin('u',0);const a=book.release('u',held,{charge:1,origin:[0,1,0],dir:[0,0,-1]}),r=a.releasedAt
 assert.equal(followWeight(poseClock(a,r)),0)
 assert.equal(followWeight(poseClock(a,r+THRUST_S+.2)),1)
 assert.equal(followWeight(poseClock(a,r+100)),0)
 // Yaw 0 faces -Z; a beam to the right (+X) is yaw -90°.
 assert.ok(Math.abs(yawOf([1,0,0])+Math.PI/2)<1e-9)
 assert.ok(Math.abs(followYaw(0,[1,0,0],1)+Math.PI/2)<1e-9)
 assert.ok(Math.abs(followYaw(0,[1,0,0],.5)+Math.PI/4)<1e-9)
 // Shortest way across ±180°; straight up keeps the player's own yaw.
 assert.ok(Math.abs(followYaw(Math.PI-.1,unit([-Math.sin(-Math.PI+.1),0,-Math.cos(-Math.PI+.1)]),1)-(Math.PI+.1))<1e-6)
 assert.equal(followYaw(.3,[0,1,0],1),.3)
})
