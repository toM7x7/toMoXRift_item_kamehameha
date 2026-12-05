import test from 'node:test'
import assert from 'node:assert/strict'
import {BLEND_S,createVrStance,vrHandsWorld} from '../src/orb/vr-stance.mjs'

const feet={x:0,y:0,z:0},V=(x,y,z)=>({x,y,z})
const near=(a,b,e=1e-6)=>Math.abs(a-b)<e

test('hands together: the orb sits between them and flies from the chest through that point',()=>{
 const s=createVrStance()
 // Both hands pushed out in front at chest height (yaw 0 faces -Z).
 const r=s.update({left:V(-.12,1.2,-.5),right:V(.12,1.2,-.5),feet,yaw:0,eyeHeight:1.5},1/72)
 assert.ok(r.valid&&r.two&&r.w===1)
 assert.ok(near(r.point.x,0)&&near(r.point.y,1.2)&&near(r.point.z,-.5))
 assert.ok(near(r.dir.x,0)&&Math.abs(r.dir.y)<1e-6&&near(r.dir.z,-1),JSON.stringify(r.dir))
 // Held at the right hip: the aim points down and back to the side, the point follows the hands.
 const hip=s.update({left:V(.2,.95,-.05),right:V(.32,.9,0),feet,yaw:0,eyeHeight:1.5},1/72)
 assert.ok(hip.two&&near(hip.point.x,.26)&&hip.dir.y<-.5)
 // Pushed up and to the left: the aim follows.
 const up=s.update({left:V(-.4,1.7,-.4),right:V(-.2,1.7,-.45),feet,yaw:0,eyeHeight:1.5},1/72)
 assert.ok(up.dir.x<-.3&&up.dir.y>.3&&up.dir.z<-.3)
})

test('hands apart: the holding hand, aimed from its shoulder; the hand nearest the held orb holds it',()=>{
 const s=createVrStance()
 const left=V(-.25,.8,0),right=V(.17,1.2,-.55)
 const r=s.update({left,right,feet,yaw:0,eyeHeight:1.5,holdPoint:V(.18,1.2,-.5)},1/72)
 assert.ok(r.valid&&!r.two&&r.w===0&&r.hand==='right')
 assert.ok(near(r.point.x,.17)&&near(r.point.z,-.55))
 // From the right shoulder (0.17 to the right of the chest) straight ahead.
 assert.ok(near(r.chest.x,.17)&&near(r.dir.x,0)&&near(r.dir.z,-1)&&Math.abs(r.dir.y)<1e-6,JSON.stringify(r))
 const l=createVrStance().update({left:V(-.17,1.2,-.55),right:V(.25,.8,0),feet,yaw:0,eyeHeight:1.5,holdPoint:V(-.2,1.2,-.5)},1/72)
 assert.equal(l.hand,'left');assert.ok(near(l.chest.x,-.17)&&near(l.dir.z,-1))
 // Unknown held place: the right hand.
 assert.equal(createVrStance().update({left,right,feet,yaw:0,eyeHeight:1.5},1/72).hand,'right')
})

test('bringing the hands together glides the orb to the midpoint, with hysteresis; yaw and body size carry over',()=>{
 const s=createVrStance(),right=V(.2,1.2,-.4)
 s.update({left:V(-.5,1.2,-.4),right,feet,yaw:0,eyeHeight:1.5,holdPoint:right},1/72)
 let r=s.update({left:V(-.2,1.2,-.4),right,feet,yaw:0,eyeHeight:1.5,holdPoint:right},BLEND_S/2)
 assert.ok(r.two&&r.w>0&&r.w<1&&r.point.x<.2&&r.point.x>0,'on the way '+r.w)
 r=s.update({left:V(-.2,1.2,-.4),right,feet,yaw:0,eyeHeight:1.5,holdPoint:right},BLEND_S)
 assert.ok(r.w===1&&near(r.point.x,0))
 // 0.5 m apart: still together (off only beyond 0.6 m); a fresh stance at 0.5 m is not.
 r=s.update({left:V(-.3,1.2,-.4),right,feet,yaw:0,eyeHeight:1.5,holdPoint:right},1/72)
 assert.ok(r.two)
 assert.ok(!createVrStance().update({left:V(-.3,1.2,-.4),right,feet,yaw:0,eyeHeight:1.5},1/72).two)
 // Facing +X (yaw -90°): hands in front of that body aim along +X.
 const t=createVrStance().update({left:V(2.5,1.2,-.12),right:V(2.5,1.2,.12),feet:V(2,0,0),yaw:-Math.PI/2,eyeHeight:1.5},1/72)
 assert.ok(near(t.dir.x,1)&&Math.abs(t.dir.z)<1e-6,JSON.stringify(t.dir))
 // A small avatar (eye 0.75 m): the thresholds scale; 0.3 m apart is not "together".
 assert.ok(!createVrStance().update({left:V(-.15,.6,-.2),right:V(.15,.6,-.2),feet,yaw:0,eyeHeight:.75},1/72).two)
})

test('hands at the chest keep the last direction; invalid tracking is refused',()=>{
 const s=createVrStance()
 s.update({left:V(-.1,1.2,-.5),right:V(.1,1.2,-.5),feet,yaw:0,eyeHeight:1.5},1/72)
 const r=s.update({left:V(-.05,1.2,-.05),right:V(.05,1.2,-.05),feet,yaw:0,eyeHeight:1.5},1/72)
 assert.ok(r.valid&&near(r.dir.z,-1),'kept '+JSON.stringify(r.dir))
 assert.equal(createVrStance().update({left:null,right:V(0,1,0),feet,yaw:0,eyeHeight:1.5},1/72).valid,false)
 const L=V(0,0,0),R=V(0,0,0)
 assert.equal(vrHandsWorld(feet,0,null,L,R),false)
 assert.ok(vrHandsWorld(V(1,0,2),0,{leftHand:{position:V(-.14,1.12,-.42)},rightHand:{position:V(.16,1.08,-.44)}},L,R))
 assert.ok(near(L.x,.86)&&near(L.z,1.58)&&near(R.x,1.16)&&near(R.y,1.08))
})

test('VR aim: up / down from the gaze, left / right half hands and half gaze', async()=>{
 const {vrIntentDir}=await import('../src/orb/vr-stance.mjs')
 const deg=r=>r*180/Math.PI,o={x:0,y:0,z:0}
 const dirOf=(yawDeg,pitchDeg)=>{const y=yawDeg*Math.PI/180,p=pitchDeg*Math.PI/180;return {x:-Math.sin(y)*Math.cos(p),y:Math.sin(p),z:-Math.cos(y)*Math.cos(p)}}
 const yawOf=v=>deg(Math.atan2(-v.x,-v.z)),pitchOf=v=>deg(Math.asin(v.y))
 // hands at the belly (the chest → hands line points 30° down), looking level: fires level
 assert.ok(vrIntentDir(dirOf(0,-30),dirOf(0,0),o));assert.ok(Math.abs(pitchOf(o))<1e-6);assert.ok(Math.abs(yawOf(o))<1e-6)
 // looking 20° up: fires 20° up
 vrIntentDir(dirOf(0,-30),dirOf(0,20),o);assert.ok(Math.abs(pitchOf(o)-20)<1e-6)
 // hands 30° to the left of the gaze: half way
 vrIntentDir(dirOf(30,-10),dirOf(0,0),o);assert.ok(Math.abs(yawOf(o)-15)<1e-6)
 // hands turned 90° away from the gaze: the gaze alone
 vrIntentDir(dirOf(90,0),dirOf(0,5),o);assert.ok(Math.abs(yawOf(o))<1e-6);assert.ok(Math.abs(pitchOf(o)-5)<1e-6)
 // steep gaze is clamped to 60°
 vrIntentDir(null,dirOf(0,-80),o);assert.ok(Math.abs(pitchOf(o)+60)<1e-6)
 // no gaze: the hands
 assert.ok(vrIntentDir(dirOf(10,-20),null,o));assert.ok(Math.abs(pitchOf(o)+20)<1e-6)
 assert.equal(vrIntentDir(null,null,o),false)
 assert.ok(Math.abs(Math.hypot(o.x,o.y,o.z)-1)<1e-9)
})
