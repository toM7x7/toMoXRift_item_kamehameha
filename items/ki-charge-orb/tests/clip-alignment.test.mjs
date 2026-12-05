import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {THRUST_S,FOLLOW_S,RECOVER_S} from '../src/orb/timeline.mjs'

// The item's release timing and the vendored pose clip must agree, or the avatar would still be
// thrusting while the beam is already out (or snap back before the beam ends).
test('item release timing matches the vendored charge-wave clip',()=>{
 const clip=JSON.parse(readFileSync(new URL('../src/pose-lib/specs/charge-wave.v1.json',import.meta.url),'utf8'))
 const [thrust,beam,follow,recover]=clip.action.release
 assert.equal(thrust.duration,THRUST_S);assert.equal(beam.hold,'beam');assert.equal(follow.duration,FOLLOW_S);assert.equal(recover.duration,RECOVER_S)
})
