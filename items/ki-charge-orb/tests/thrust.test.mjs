import test from 'node:test'
import assert from 'node:assert/strict'
import {createThrustDetector} from '../src/orb/thrust.mjs'

const run=(d,zs,dt=1/72)=>{let n=0;zs.forEach((z,i)=>{if(d.step([0,1.3,z],[0,0,-1],i*dt))n++});return n}

test('a forward push of the hands is one press; holding still or drifting is none', ()=>{
 const d=createThrustDetector()
 const still=Array(50).fill(-.4)
 assert.equal(run(d,still),0)
 d.reset()
 // Pull back slightly, then push 25 cm forward in 0.12 s (≈2 m/s), then hold.
 const push=[...Array(10).fill(-.3),...Array.from({length:9},(_,i)=>-.3-.25*(i+1)/9),...Array(20).fill(-.55)]
 assert.equal(run(d,push),1)
 d.reset()
 const drift=Array.from({length:100},(_,i)=>-.3-i*.005) // 0.36 m/s
 assert.equal(run(d,drift),0)
})

test('pumping the hands counts each stroke', ()=>{
 const d=createThrustDetector(),zs=[]
 for(let k=0;k<4;k++){for(let i=0;i<9;i++)zs.push(-.3-.25*(i+1)/9);for(let i=0;i<14;i++)zs.push(-.55+.25*(i+1)/14)}
 assert.equal(run(d,[-.3,-.3,-.3,...zs]),4)
})

test('a tracking hitch is not a push', ()=>{
 const d=createThrustDetector()
 d.step([0,1.3,-.3],[0,0,-1],0)
 assert.equal(d.step([0,1.3,-.9],[0,0,-1],.5),false)
 assert.equal(d.step([0,1.3,-.9],[0,0,-1],.51),false)
})
