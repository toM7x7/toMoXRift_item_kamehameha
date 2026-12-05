import test from 'node:test'
import assert from 'node:assert/strict'
import {CHEST,HIP,REF_EYE,anchorKind,anchorWeight,avatarPoint,eyeScale,pcBeamOrigin,phaseAnchor,rotateYaw,vrAimDir,vrHandsMidpoint} from '../src/orb/anchors.mjs'
import {GATHER_S,THRUST_S,heldForCharge,poseClock} from '../src/orb/timeline.mjs'

const v=()=>({x:0,y:0,z:0})
const near=(a,b,eps=1e-9)=>{for(const k of ['x','y','z'])assert.ok(Math.abs(a[k]-b[k])<=eps,`${k}: ${a[k]} ≈ ${b[k]}`)}
const feet={x:2,y:.5,z:-3}

test('avatar frame: yaw 0 faces -Z, right is +X', ()=>{
 near(avatarPoint(feet,0,REF_EYE,{right:0,up:0,forward:1},v()),{x:2,y:.5,z:-4})
 near(avatarPoint(feet,0,REF_EYE,{right:1,up:0,forward:0},v()),{x:3,y:.5,z:-3})
 // yaw 90° (turned left like the three camera): forward is -X, right is -Z
 near(avatarPoint(feet,Math.PI/2,REF_EYE,{right:0,up:0,forward:1},v()),{x:1,y:.5,z:-3})
 near(avatarPoint(feet,Math.PI/2,REF_EYE,{right:1,up:0,forward:0},v()),{x:2,y:.5,z:-4})
})

test('hip and chest points follow the brief and scale with eye height', ()=>{
 near(avatarPoint(feet,0,REF_EYE,HIP,v()),{x:2+.28,y:.5+.95,z:-3-.08})
 near(pcBeamOrigin(feet,0,REF_EYE,v()),{x:2,y:.5+CHEST.up,z:-3-.55})
 const tall=avatarPoint({x:0,y:0,z:0},0,1.8,HIP,v())
 near(tall,{x:.28*1.2,y:.95*1.2,z:-.08*1.2})
 assert.equal(eyeScale(NaN),1);assert.equal(eyeScale(10),1);assert.equal(eyeScale(.1),1)
})

test('rotateYaw matches the three rotation about +Y', ()=>{
 near(rotateYaw({x:0,y:1,z:-1},Math.PI/2,v()),{x:-1,y:1,z:0})
 near(rotateYaw({x:1,y:0,z:0},Math.PI,v()),{x:-1,y:0,z:0})
})

test('VR hands midpoint: avatar-relative → world; behind-the-body tracking is flipped', ()=>{
 const out=v()
 const front={leftHand:{position:{x:-.1,y:1.2,z:-.4}},rightHand:{position:{x:.1,y:1.0,z:-.4}}}
 assert.ok(vrHandsMidpoint(feet,0,front,out))
 near(out,{x:2,y:1.6,z:-3.4})
 assert.ok(vrHandsMidpoint(feet,Math.PI/2,front,out))
 near(out,{x:1.6,y:1.6,z:-3})
 // +Z-forward convention (hands at +z): read as in front too
 const vrm={leftHand:{position:{x:.1,y:1.2,z:.4}},rightHand:{position:{x:-.1,y:1.0,z:.4}}}
 assert.ok(vrHandsMidpoint(feet,0,vrm,out))
 near(out,{x:2,y:1.6,z:-3.4})
 assert.equal(vrHandsMidpoint(feet,0,undefined,out),false)
 assert.equal(vrHandsMidpoint(feet,0,{leftHand:{position:{x:NaN,y:0,z:0}},rightHand:front.rightHand},out),false)
 assert.equal(vrHandsMidpoint(feet,0,{leftHand:{position:{x:50,y:0,z:0}},rightHand:{position:{x:50,y:0,z:0}}},out),false)
})

test('VR aim: from the head through the orb', ()=>{
 const out=v()
 assert.ok(vrAimDir({x:0,y:1.6,z:0},{x:0,y:1.6,z:-2},out))
 near(out,{x:0,y:0,z:-1})
 assert.equal(vrAimDir({x:0,y:1,z:0},{x:0,y:1.01,z:0},out),false)
})

test('anchor kind: bridge > local VR ghost > VR hands > avatar', ()=>{
 assert.equal(anchorKind({bridge:true,isLocal:true,holding:true,isInVR:true,ghostFresh:true}),'bridge')
 assert.equal(anchorKind({isLocal:true,holding:true,isInVR:true,ghostFresh:true}),'ghost')
 assert.equal(anchorKind({isLocal:true,holding:true,isInVR:true,ghostFresh:false,hasVrHands:true}),'vr-hands')
 assert.equal(anchorKind({isLocal:false,isInVR:true,hasVrHands:true}),'vr-hands')     // remote VR holder
 assert.equal(anchorKind({isLocal:true,holding:true,isInVR:false,ghostFresh:true}),'avatar') // PC holder
 assert.equal(anchorKind({isLocal:false,isInVR:false}),'avatar')                      // remote PC
})

test('phase anchors: hip while charging, to the origin on the thrust, fizzle recovers from the hip', ()=>{
 const hold={userId:'u',startedAt:0,releasedAt:null,charge:null,dir:null,origin:null}
 const hip=avatarPoint(feet,0,REF_EYE,HIP,v())
 near(phaseAnchor(poseClock(hold,.1),feet,0,REF_EYE,null,v()),hip)
 near(phaseAnchor(poseClock(hold,2),feet,0,REF_EYE,null,v()),hip)
 const origin={x:2,y:1.8,z:-3.6}
 const fired={...hold,releasedAt:2,charge:.8,origin:[2,1.8,-3.6],dir:[0,0,-1]}
 near(phaseAnchor(poseClock(fired,2),feet,0,REF_EYE,origin,v()),hip)
 near(phaseAnchor(poseClock(fired,2+THRUST_S+.05),feet,0,REF_EYE,origin,v()),origin)
 // without an origin the chest point is used
 near(phaseAnchor(poseClock(fired,2+THRUST_S+.05),feet,0,REF_EYE,null,v()),pcBeamOrigin(feet,0,REF_EYE,v()))
 const fizzle={...hold,releasedAt:.1,charge:.05}
 near(phaseAnchor(poseClock(fizzle,.2),feet,0,REF_EYE,null,v()),hip)
 // view assist moves only the hip point, forward and up
 const assisted=phaseAnchor(poseClock(hold,1),feet,0,REF_EYE,null,v(),{viewAssist:true})
 assert.ok(assisted.z<hip.z&&assisted.y>hip.y)
})

test('anchor weight: eases in on gather, holds, eases out on recover', ()=>{
 const hold={userId:'u',startedAt:0,releasedAt:null,charge:null,dir:null,origin:null}
 assert.equal(anchorWeight(poseClock(hold,0)),0)
 assert.ok(anchorWeight(poseClock(hold,GATHER_S/2))>0)
 assert.equal(anchorWeight(poseClock(hold,GATHER_S)),1)
 const f={...hold,releasedAt:heldForCharge(.1),charge:.1}
 assert.ok(anchorWeight(poseClock(f,f.releasedAt+.01))>.9)
 assert.equal(anchorWeight(poseClock(f,f.releasedAt+5)),0)
 assert.equal(anchorWeight(null),0)
})
