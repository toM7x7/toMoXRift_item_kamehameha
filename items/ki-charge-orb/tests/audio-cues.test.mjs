import test from 'node:test'
import assert from 'node:assert/strict'
import {
 BEAM_SOUND,CUES,CUE_IDS,HUM_FAR,HUM_NEAR,MASTER_GAIN,RELEASE_FADE_S,
 beamLoopLevel,chargeLoopLevel,cueEvents,cueUrl,fullLoopLevel,humLevel,oneShotLevel,releaseCueOf,
} from '../src/audio/cues.mjs'
import {SYNTH_IDS,SYNTH_PEAK,synthSamples} from '../src/audio/synth.mjs'
import {BEAT_S,STAGE_2_HELD_S,STAGE_3_HELD_S,THRUST_S,beamPower,chargeAt,heartbeat,heldForCharge,poseClock,stageBurst} from '../src/orb/timeline.mjs'

const near=(a,b,eps=1e-9)=>assert.ok(Math.abs(a-b)<=eps,`${a} ≈ ${b}`)
const holding=(t0=0)=>({userId:'u',startedAt:t0,releasedAt:null,charge:null,dir:null,origin:null})
const release=(a,heldFor,extra={})=>{const charge=chargeAt(heldFor);return {...a,releasedAt:a.startedAt+heldFor,charge,dir:[0,0,-1],origin:[0,1,0],outcome:charge>=.15?'fire':'fizzle',...extra}}
/** Every event over [from, to] in frame-sized windows (like the engine does). */
function sweep(action,from,to,dt=1/60){
 const out=[]
 for(let t=from;t<to;t+=dt)cueEvents(action,t,Math.min(to,t+dt),out)
 return out
}
const ids=ev=>ev.map(e=>e.id)

test('cue sheet: every cue has a file slot in public/ root, unique, sane level and length', ()=>{
 const files=new Set()
 for(const id of CUE_IDS){
  const c=CUES[id]
  assert.ok(typeof c.file==='string'&&/^se-[a-z0-9-]+\.(ogg|mp3)$/.test(c.file),`${id}: ${c.file}`)
  assert.ok(!c.file.includes('/'),'files live directly in public/ (Windows uploads 404 on subfolders)')
  assert.ok(!files.has(c.file));files.add(c.file)
  assert.ok(c.gain>0&&c.gain<=1&&(c.bus==='orb'||c.bus==='beam'))
  assert.ok(c.seconds[0]>0&&c.seconds[1]>=c.seconds[0])
 }
 assert.ok(MASTER_GAIN>0&&MASTER_GAIN<=.7,'conservative master')
 assert.deepEqual(CUE_IDS.filter(id=>CUES[id].loop).sort(),['beam-loop','charge-loop','full-loop','hum'])
 assert.equal(cueUrl('https://cdn.example/items/x/1/','fire'),'https://cdn.example/items/x/1/se-fire.ogg')
 assert.equal(cueUrl('/','hum'),'/se-orb-hum.ogg')
 // With the build-time list, only present files are requested; any accepted format with the slot's name works.
 assert.equal(cueUrl('/','fire',[]),null)
 assert.equal(cueUrl('/','fire',['se-fire.mp3','se-grab.ogg']),'/se-fire.mp3')
 assert.equal(cueUrl('/','grab',['se-fire.mp3','se-grab.ogg']),'/se-grab.ogg')
 assert.equal(cueUrl('/','fire',['se-fire.ogg','se-fire.mp3']),'/se-fire.mp3','mp3 first (iPhone)')
 // the full shot is the loudest one-shot; the hum the quietest loop
 assert.ok(CUES['stage-3'].gain>CUES['stage-2'].gain&&CUES.hum.gain<CUES['charge-loop'].gain)
})

test('cueEvents: a full charge — start, stage stingers, heartbeats, fire + boom, tail', ()=>{
 const a=release(holding(10),3.2),r=a.releasedAt,pw=beamPower(a.charge)
 const ev=sweep(a,9.9,r+5)
 const beats=Math.floor((3.2-STAGE_3_HELD_S)/BEAT_S)
 assert.deepEqual(ids(ev),['charge-start','stage-2','stage-3',...Array(beats).fill('beat'),'fire','fire-boom','beam-tail'])
 const at=id=>ev.find(e=>e.id===id).at
 near(at('charge-start'),10);near(at('stage-2'),10+STAGE_2_HELD_S);near(at('stage-3'),10+STAGE_3_HELD_S)
 near(ev.filter(e=>e.id==='beat')[0].at,10+STAGE_3_HELD_S+BEAT_S)
 near(at('fire'),r+THRUST_S);near(at('beam-tail'),r+THRUST_S+pw.extend+pw.hold)
 assert.ok(ev.every(e=>e.stage>=1&&e.stage<=3))
 assert.equal(ev.find(e=>e.id==='fire').stage,3)
})

test('cueEvents: windows partition the timeline (no double, no miss) at any frame rate', ()=>{
 const a=release(holding(0),4)
 const one=cueEvents(a,-1,10)
 for(const dt of [1/90,1/60,1/24,.37])assert.deepEqual(ids(sweep(a,-1,10,dt)),ids(one),`dt ${dt}`)
 // an empty or reversed window gives nothing
 assert.deepEqual(cueEvents(a,5,5),[]);assert.deepEqual(cueEvents(a,6,5),[])
})

test('cueEvents: weak shots, fizzles and cancels', ()=>{
 // stage 1 shot: no stingers, no boom
 const s1=release(holding(0),.4)
 assert.deepEqual(ids(sweep(s1,-.1,4)),['charge-start','fire','beam-tail'])
 assert.equal(sweep(s1,-.1,4).find(e=>e.id==='fire').stage,1)
 // stage 2 shot: one stinger
 assert.deepEqual(ids(sweep(release(holding(0),1.2),-.1,5)),['charge-start','stage-2','fire','beam-tail'])
 // a tap: fizzle at the release
 const tap=release(holding(0),.1)
 assert.equal(releaseCueOf(tap),'fizzle')
 const ev=sweep(tap,-.1,2);assert.deepEqual(ids(ev),['charge-start','fizzle']);near(ev[1].at,.1)
 // charged, then cancelled (left / dropped out): a power-down, not a beam
 const cancelled=release(holding(0),1.2,{outcome:'fizzle',dir:null,origin:null})
 assert.equal(releaseCueOf(cancelled),'cancel')
 assert.deepEqual(ids(sweep(cancelled,-.1,3)),['charge-start','stage-2','cancel'])
 assert.equal(releaseCueOf(holding()),null)
 // still holding: stingers and beats keep coming, no release cue
 const h=holding(0);assert.deepEqual(ids(sweep(h,-.1,STAGE_3_HELD_S+2*BEAT_S+.01)),['charge-start','stage-2','stage-3','beat','beat'])
})

test('sound and picture agree: stingers on the burst, beats on the heartbeat pulse', ()=>{
 const h=holding(0)
 for(const e of sweep(h,-.1,STAGE_3_HELD_S+3*BEAT_S+.01)){
  const c=poseClock(h,e.at+1e-6)
  if(e.id==='stage-2'||e.id==='stage-3'){const b=stageBurst(c);assert.ok(b.active&&b.p<.01&&b.stage===e.stage,e.id)}
  if(e.id==='beat')assert.ok(heartbeat(c.heldFor-STAGE_3_HELD_S)>.99)
 }
})

test('charge loop rises with the charge and ducks out after the release', ()=>{
 const h=holding(0),lv=t=>({...chargeLoopLevel(poseClock(h,t))})
 const a=lv(.3),b=lv(1.2),c=lv(2.4)
 assert.ok(a.gain<b.gain&&b.gain<c.gain&&a.rate<b.rate&&b.rate<c.rate&&a.cutoff<b.cutoff&&b.cutoff<c.cutoff)
 assert.equal(lv(0).gain,0)
 const r=release(h,2),at=t=>chargeLoopLevel(poseClock(r,r.releasedAt+t)).gain
 assert.ok(at(RELEASE_FADE_S/2)>0&&at(RELEASE_FADE_S/2)<at(0));assert.equal(at(RELEASE_FADE_S+.01),0)
 assert.equal(chargeLoopLevel(null).gain,0)
})

test('full-charge sustain only from stage 3; hum only near and while calm', ()=>{
 const h=holding(0)
 assert.equal(fullLoopLevel(poseClock(h,STAGE_3_HELD_S-.01)).gain,0)
 assert.ok(fullLoopLevel(poseClock(h,STAGE_3_HELD_S+.1)).gain>0)
 near(fullLoopLevel(poseClock(h,STAGE_3_HELD_S+1)).gain,1)
 const r=release(h,3);assert.equal(fullLoopLevel(poseClock(r,r.releasedAt+.2)).gain,0)
 assert.equal(humLevel(null,.5).gain,1);assert.equal(humLevel(null,HUM_FAR).gain,0);assert.equal(humLevel(null,50).gain,0)
 const mid=humLevel(null,(HUM_NEAR+HUM_FAR)/2).gain;assert.ok(mid>0&&mid<1)
 assert.equal(humLevel(poseClock(h,1),.5).gain,0,'ducked under the charge')
 assert.equal(humLevel(poseClock(r,r.releasedAt+.5),.5).gain,0,'silent while the beam plays')
})

test('beam sustain follows the beam timing and is bigger for stronger stages', ()=>{
 for(const held of [.4,1.2,3]){
  const a=release(holding(0),held),pw=beamPower(a.charge),b0=a.releasedAt+THRUST_S
  const at=t=>beamLoopLevel(poseClock(a,b0+t))
  assert.equal(at(-.05).gain,0)
  assert.ok(at(pw.extend/2).gain>0&&at(pw.extend/2).gain<at(pw.extend+pw.hold/2).gain)
  assert.ok(at(pw.extend+pw.hold+pw.tail*.5).gain<at(pw.extend+pw.hold/2).gain)
  assert.equal(at(pw.total+.01).gain,0)
 }
 const top=held=>{const a=release(holding(0),held),pw=beamPower(a.charge);return {...beamLoopLevel(poseClock(a,a.releasedAt+THRUST_S+pw.extend+.05))}}
 const w=top(.4),f=top(3)
 assert.ok(f.gain>w.gain&&f.rate<w.rate&&f.cutoff>w.cutoff,'full: louder, deeper, brighter')
 assert.ok(oneShotLevel('fire',3).gain>oneShotLevel('fire',1).gain&&oneShotLevel('fire',3).rate<oneShotLevel('fire',1).rate)
 assert.equal(oneShotLevel('stage-2',2).gain,1)
 assert.ok(BEAM_SOUND[1].fire<BEAM_SOUND[2].fire&&BEAM_SOUND[2].fire<BEAM_SOUND[3].fire)
})

test('procedural stand-ins: one per cue, finite, normalised, loops seamless', ()=>{
 assert.deepEqual([...SYNTH_IDS].sort(),[...CUE_IDS].sort())
 assert.equal(synthSamples('nope',48000),null)
 const sr=24000
 for(const id of CUE_IDS){
  const s=synthSamples(id,sr)
  const len=s.length/sr,[min,max]=CUES[id].seconds
  assert.ok(len>=min*.5&&len<=max*1.5,`${id} length ${len}`)
  let peak=0,bad=0;const diffs=[]
  for(let i=0;i<s.length;i++){if(!Number.isFinite(s[i]))bad++;peak=Math.max(peak,Math.abs(s[i]));if(i)diffs.push(Math.abs(s[i]-s[i-1]))}
  assert.equal(bad,0,id);near(peak,SYNTH_PEAK,1e-6)
  if(CUES[id].loop){
   diffs.sort((x,y)=>x-y)
   const seam=Math.abs(s[0]-s[s.length-1]),p99=diffs[Math.floor(diffs.length*.99)]
   assert.ok(seam<=p99*1.5+1e-3,`${id} loop seam ${seam} vs typical step ${p99}`)
  }
 }
 // deterministic (same placeholder every load)
 assert.deepEqual(synthSamples('fire',sr),synthSamples('fire',sr))
})
