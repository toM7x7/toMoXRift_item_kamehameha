import test from 'node:test'
import assert from 'node:assert/strict'
import {INTERVAL,JUST_S,applyShot,freshState,judge,readyAt,fillAt,tierOf,canFinish} from '../src/volley/rules.mjs'
import {IMPACTS,bulletAt,landing,puffAt,puffCount,flightTime,shotDoneAt} from '../src/volley/flight.mjs'
import {createVolleyBook} from '../src/volley/book.mjs'
import {createVolleyController,DEMO_SHOTS} from '../src/volley/controller.mjs'
import {makeShot,readEvent} from '../src/volley/channel.mjs'

test('tiers and intervals', () => {
  assert.equal(tierOf(0), 1); assert.equal(tierOf(3), 1); assert.equal(tierOf(4), 2); assert.equal(tierOf(10), 3); assert.equal(tierOf(25), 4)
})

test('alternating on the beat is just and builds the combo', () => {
  const s = freshState(); let t = 0, hand = 'left'
  const first = judge(s, hand, t); assert.equal(first.grade, 'start'); applyShot(s, hand, t, first)
  for (let i = 0; i < 25; i++) {
    hand = hand === 'left' ? 'right' : 'left'
    t = readyAt(s, hand) + .01
    const r = judge(s, hand, t)
    assert.equal(r.grade, 'just', `shot ${i}`)
    applyShot(s, hand, t, r)
  }
  assert.equal(s.combo, 26); assert.equal(tierOf(s.combo), 4)
})

test('early breaks the combo and is weak; the same hand twice is early', () => {
  const s = freshState()
  applyShot(s, 'left', 0, judge(s, 'left', 0))
  const r1 = judge(s, 'right', INTERVAL[0] + .1); assert.equal(r1.grade, 'good'); applyShot(s, 'right', INTERVAL[0] + .1, r1)
  assert.equal(s.combo, 2)
  const t = INTERVAL[0] + .15
  const r2 = judge(s, 'right', t); assert.equal(r2.grade, 'early'); assert.equal(r2.combo, 0); assert.ok(r2.power < .4)
  assert.ok(fillAt(s, 'right', t) < .3)
})

test('a long pause restarts the chain', () => {
  const s = freshState(); applyShot(s, 'left', 0, judge(s, 'left', 0)); s.combo = 9
  const r = judge(s, 'right', 3); assert.equal(r.grade, 'start'); assert.equal(r.combo, 1)
  assert.ok(Math.abs(judge(s, 'right', INTERVAL[1] + JUST_S * .5).offset) < JUST_S)
  assert.equal(canFinish(5), false); assert.equal(canFinish(6), true)
})

test('flight: a bullet leaves the hand, curves to its side and lands at its spread point', () => {
  const shot = {t: 0, hand: 'left', grade: 'just', power: 1, tier: 2, origin: [0, 1.3, 0], target: [0, 1.3, -16], seq: 5, finish: false}
  const T = flightTime(shot); assert.ok(T > .4 && T < .9, `T=${T}`)
  const mid = bulletAt(shot, T / 2); assert.equal(mid.phase, 'flight'); assert.ok(mid.pos[0] < 0, 'left hand swings left')
  const right = bulletAt({...shot, hand: 'right'}, T / 2); assert.ok(right.pos[0] > 0)
  const end = bulletAt(shot, T + .01); assert.equal(end.phase, IMPACTS ? 'impact' : 'done')
  const land = landing(shot); assert.ok(Math.hypot(land[0], land[1] - 1.3, land[2] + 16) < .6)
  assert.equal(bulletAt(shot, T + 3).phase, 'done')
  if (IMPACTS) { assert.equal(puffCount(shot), 1); assert.ok(puffAt(shot, 0, T + .5).alive); assert.ok(!puffAt(shot, 0, shotDoneAt(shot)).alive) }
  else { assert.equal(puffCount(shot), 0); assert.ok(bulletAt(shot, T * .95).alpha < .2, 'fades out before the end') }
})

test('wire format round trip and rejection', () => {
  const p = makeShot({hand: 'right', grade: 'just', combo: 7, power: 1.1, origin: [1, 2, 3], target: [1, 2, -10], seq: 4})
  const e = readEvent({senderId: 'a', payload: p}); assert.equal(e.t, 'shot'); assert.equal(e.hand, 'right'); assert.equal(e.combo, 7)
  const f = readEvent({senderId: 'a', payload: makeShot({finish: true, combo: 9, power: 2.3, origin: [0, 1, 0], target: [0, 1, -9], seq: 9})}); assert.equal(f.t, 'finish')
  assert.equal(readEvent({senderId: 'a', payload: {...p, hand: 'up'}}), null)
  assert.equal(readEvent({senderId: 'a', payload: {...p, target: [500, 0, 0]}}), null)
  assert.equal(readEvent({senderId: 'a', payload: {...p, power: 9}}), null)
})

function rig() {
  let t = 10; const sent = []
  const book = createVolleyBook()
  const c = createVolleyController({book, now: () => t, getLocalId: () => 'me', emit: p => sent.push(p), aim: () => ({origin: [0, 1.3, 0], target: [0, 1.3, -16]})})
  return {book, c, sent, step: dt => { t += dt }, at: x => { t = x }, get t() { return t }}
}

test('controller: Z/X alternate, both together closes with the finisher', () => {
  const r = rig(); r.c.setHeld(true)
  assert.equal(r.c.press('left', 'key').grade, 'start')
  let hand = 'right'
  for (let i = 0; i < 7; i++) {
    const v = r.book.get('me'); r.at(readyAt(v.state, hand) + .005)
    assert.equal(r.c.press(hand, 'key').grade, 'just'); hand = hand === 'left' ? 'right' : 'left'
  }
  assert.equal(r.book.get('me').combo, 8)
  r.step(.3); r.c.press('left', 'key'); r.step(.03)
  const f = r.c.press('right', 'key'); assert.equal(f.finish, true)
  assert.equal(r.sent.at(-1).t, 'finish')
})

test('controller: click alternates hands; long press finishes; not held does nothing', () => {
  const r = rig()
  assert.equal(r.c.press('auto', 'mouse'), null)
  r.c.setHeld(true)
  const hands = []
  for (let i = 0; i < 8; i++) { const s = r.c.press('auto', 'mouse'); hands.push(s.hand); r.c.release('auto'); r.step(.3) }
  assert.deepEqual(hands, ['right', 'left', 'right', 'left', 'right', 'left', 'right', 'left'])
  r.c.press('auto', 'mouse'); r.step(.5); r.c.tick()
  assert.equal(r.sent.at(-1).t, 'finish')
})

test('controller: おまかせ fires on the beat and ends with the finisher', () => {
  const r = rig()
  assert.equal(r.c.auto(), true)
  for (let i = 0; i < 600 && r.c.state.demo; i++) { r.c.tick(); r.step(1 / 60) }
  const shots = r.sent.filter(p => p.t === 'shot')
  assert.equal(shots.length, DEMO_SHOTS)
  assert.ok(shots.slice(1).every(p => p.grade === 'just'), shots.map(p => p.grade).join(','))
  assert.equal(r.sent.at(-1).t, 'finish')
})
