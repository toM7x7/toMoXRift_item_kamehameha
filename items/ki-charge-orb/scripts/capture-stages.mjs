// Stills of the three charge stages and of weak vs full beams (lab page, GPU Chrome, dev server on 5285).
// Usage: node scripts/capture-stages.mjs   → output/stages/*.png + results.json
// Also checks the sound engine in the real page: locked before a gesture, stand-ins when files are
// missing, and the cue counts of one full charge (window.__kiOrb.find().audio.report()).
import {chromium} from 'playwright'
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {inflateSync} from 'node:zlib'
import {BEAT_S,STAGE_2_HELD_S,STAGE_3_HELD_S,THRUST_S,beamPower,chargeAt,heldForCharge} from '../src/orb/timeline.mjs'
import {CUE_IDS,cueFile} from '../src/audio/cues.mjs'
import {seFiles} from './se-files.mjs'

// KI_BASE points at another dev server (e.g. a second one started after adding SE files).
const BASE=process.env.KI_BASE??'http://127.0.0.1:5285/'
const ROOT=join(import.meta.dirname,'..')
const OUT=join(ROOT,'output','stages')
const exe=join(process.env.LOCALAPPDATA??'','ms-playwright','chromium-1243','chrome-win64','chrome.exe')
mkdirSync(OUT,{recursive:true})

// The local player stands at the origin facing -Z; the orb charges at the right hip (≈0.28, 0.95, -0.08).
const VIEW={
 // in front of the charger, a little to the right, ≈2.3 m from the orb: orb + feet (aura) in frame
 front:[[1.3,1.45,-2.0],[.1,.78,0]],
 // beside the beam line
 side:[[6.4,1.9,-2.8],[-.3,1.2,-4.2]],
 sideFar:[[22,7,-15],[0,1.2,-15]],
}
const camQuery=v=>'cam='+[...VIEW[v][0],...VIEW[v][1]].join(',')

function decodePng(buf){
 let p=8,w=0,h=0,ct=0
 const idat=[]
 while(p<buf.length){
  const len=buf.readUInt32BE(p),type=buf.toString('ascii',p+4,p+8),data=buf.subarray(p+8,p+8+len)
  if(type==='IHDR'){w=data.readUInt32BE(0);h=data.readUInt32BE(4);ct=data[9]}
  else if(type==='IDAT')idat.push(data)
  p+=12+len
 }
 const ch=ct===6?4:3,raw=inflateSync(Buffer.concat(idat)),stride=w*ch,out=Buffer.alloc(w*h*ch)
 for(let y=0;y<h;y++){
  const f=raw[y*(stride+1)],src=y*(stride+1)+1
  for(let x=0;x<stride;x++){
   const a=x>=ch?out[y*stride+x-ch]:0,b=y>0?out[(y-1)*stride+x]:0,c=x>=ch&&y>0?out[(y-1)*stride+x-ch]:0
   let v=raw[src+x]
   if(f===1)v+=a;else if(f===2)v+=b;else if(f===3)v+=(a+b)>>1
   else if(f===4){const pp=a+b-c,pa=Math.abs(pp-a),pb=Math.abs(pp-b),pc=Math.abs(pp-c);v+=pa<=pb&&pa<=pc?a:pb<=pc?b:c}
   out[y*stride+x]=v&255
  }
 }
 return {w,h,ch,data:out}
}
function imageStats(file){
 const {w,h,ch,data}=decodePng(readFileSync(file))
 let sum=0,sum2=0,glow=0,hot=0
 for(let i=0;i<w*h;i++){
  const r=data[i*ch],g=data[i*ch+1],b=data[i*ch+2],l=.2126*r+.7152*g+.0722*b
  sum+=l;sum2+=l*l
  if(b>=200&&g>=150)glow++
  if(r>=235&&g>=235&&b>=235)hot++
 }
 const n=w*h,mean=sum/n
 return {mean:+mean.toFixed(1),std:+Math.sqrt(sum2/n-mean*mean).toFixed(1),glow:+(glow/n).toFixed(4),hot:+(hot/n).toFixed(4)}
}

const browser=await chromium.launch({executablePath:exe,args:['--use-angle=d3d11','--mute-audio','--ignore-gpu-blocklist','--enable-gpu']})
const results={},info={},errors=[],shots=[]
const check=(name,ok,detail)=>{results[name]={ok:!!ok,detail};console.log(ok?'PASS':'FAIL',name,detail===undefined?'':JSON.stringify(detail))}

async function open(query){
 const page=await browser.newPage({viewport:{width:1280,height:800}})
 page.on('pageerror',e=>errors.push(String(e)))
 page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
 await page.goto(BASE+'?'+query)
 await page.waitForFunction(()=>!!window.__kiOrb?.report?.(),null,{timeout:40000})
 await page.waitForTimeout(800)
 return page
}
const R=page=>page.evaluate(()=>window.__kiOrb.report())
const K=(page,fn,arg)=>page.evaluate(fn,arg)
/** Step the frozen item clock in small steps so the integrated swirl keeps moving, then let frames render. */
async function step(page,dt){
 const n=Math.max(1,Math.ceil(dt/.05))
 for(let i=0;i<n;i++){await page.evaluate(d=>window.__kiOrb.advance(d),dt/n);await page.waitForTimeout(18)}
 await page.waitForTimeout(120)
}
async function shot(page,name){
 const file=join(OUT,name+'.png')
 await page.screenshot({path:file})
 const s=imageStats(file);shots.push({file,...s})
 check(`shot ${name}: not blank`,s.std>8&&s.glow>.0005,s)
 return s
}

// --- charging stills: the three stages, both crossing bursts, a heartbeat --------------------
{
 const page=await open('lab&'+camQuery('front'))
 await K(page,()=>{const k=window.__kiOrb;k.freeze();k.setAim([0,0,-1]);k.grab.grab()})
 await step(page,.1)
 await K(page,()=>window.__kiOrb.grab.useStart())
 let held=0
 const to=async target=>{await step(page,target-held);held=target}
 const stills=[
  ['charge-stage1',.5],
  ['charge-stage2-burst',STAGE_2_HELD_S+.07],
  ['charge-stage2',1.35],
  ['charge-stage3-burst',STAGE_3_HELD_S+.07],
  ['charge-stage3',STAGE_3_HELD_S+.62],
  ['charge-stage3-heartbeat',STAGE_3_HELD_S+BEAT_S+.02],
 ]
 const looks={}
 for(const [name,t] of stills){
  await to(t)
  const r=await R(page)
  looks[name]={stage:r.owner?.stage,charge:+r.owner?.charge.toFixed(3),radius:+r.look.radius.toFixed(3),intensity:+r.look.intensity.toFixed(2),ring:+r.look.ring.toFixed(2),filaments:r.look.filaments,arcs:+r.look.arcs.toFixed(2),aura:+r.look.aura.toFixed(2),beat:+r.look.beat.toFixed(2),flash:+r.look.flash.toFixed(2),burstStage:r.look.burstStage,auraVisible:r.aura}
  await shot(page,name)
 }
 check('stages: 1 → 2 → 3 while charging',looks['charge-stage1'].stage===1&&looks['charge-stage2'].stage===2&&looks['charge-stage3'].stage===3,looks)
 check('stages: bursts on the crossings',looks['charge-stage2-burst'].burstStage===2&&looks['charge-stage3-burst'].burstStage===3&&looks['charge-stage2-burst'].flash>.3,{s2:looks['charge-stage2-burst'],s3:looks['charge-stage3-burst']})
 // Since v9 the aura also shows faintly while charging (it stands in for the removed light); the full aura is still stage 3 only.
 check('stages: full aura only at stage 3 (faint glow before), ring from stage 2',looks['charge-stage1'].aura===0&&looks['charge-stage2'].aura===0&&looks['charge-stage3'].aura>.5&&looks['charge-stage3'].auraVisible&&looks['charge-stage1'].ring===0&&looks['charge-stage2'].ring>.9,{s1:looks['charge-stage1'],s3:looks['charge-stage3']})
 check('stages: heartbeat pulse',looks['charge-stage3-heartbeat'].beat>.6,looks['charge-stage3-heartbeat'])
 info.looks=looks
 await page.close()
}

// --- beams: weak (stage 1), medium (stage 2), full (stage 3), same cameras and moment --------
async function beamShots(label,heldFor){
 const page=await open('lab&'+camQuery('side'))
 await K(page,()=>{const k=window.__kiOrb;k.freeze();k.setAim([0,0,-1]);k.grab.grab()})
 await step(page,.1)
 await K(page,()=>window.__kiOrb.grab.useStart())
 await step(page,heldFor)
 await K(page,()=>window.__kiOrb.grab.useEnd())
 const pw=beamPower(chargeAt(heldFor))
 // into the hold, just after the head has arrived
 await step(page,THRUST_S+pw.extend+Math.min(.15,pw.hold*.4))
 const r=await R(page)
 check(`beam ${label}: stage ${pw.stage} beam playing`,r.owner?.phase==='beam'&&r.beamLook?.stage===pw.stage,r.beamLook)
 await shot(page,`beam-${label}`)
 await K(page,([p,t])=>window.__kiOrb.view(p,t),VIEW.sideFar);await step(page,0)
 await shot(page,`beam-${label}-far`)
 await page.close()
 return r.beamLook
}
const weak=await beamShots('stage1',heldForCharge(.28))
const mid=await beamShots('stage2',heldForCharge(.65))
const full=await beamShots('stage3',2.6)
check('beams: stage 1 clearly smaller than stage 3',weak&&full&&full.radius>3*weak.radius&&full.length>2*weak.length&&full.muzzle.size>2*weak.muzzle.size,{weak,mid,full})

// --- sound: silent before a gesture, then the cue schedule plays in real time ------------------
// (A cue without a file in public/ must fall back to its procedural stand-in, silently.)
{
 const page=await open('lab&'+camQuery('front'))
 const A=()=>page.evaluate(()=>window.__kiOrb.find().audio.report())
 const before=await A()
 check('audio: nothing runs before a user gesture',before.state==='locked'&&Object.keys(before.played).length===0,before)
 await page.mouse.click(640,400);await page.waitForTimeout(2500) // pointerdown = the gesture
 let ready=await A()
 for(let i=0;i<20&&Object.values(ready.cues).includes('loading');i++){await page.waitForTimeout(250);ready=await A()}
 check('audio: unlocked on the first pointerdown; every cue has a file or its stand-in',ready.state==='running'&&Object.values(ready.cues).every(c=>c==='synth'||c==='file'),ready)
 // Files the dev server listed at start-up (restart it after adding files) must decode and be used.
 const withFile=CUE_IDS.filter(id=>cueFile(id,seFiles()))
 check(`audio: the ${withFile.length} cues with a file in public/ play the file`,withFile.every(id=>ready.cues[id]==='file'),Object.fromEntries(withFile.map(id=>[id,ready.cues[id]])))
 await K(page,()=>{const k=window.__kiOrb;k.setAim([0,0,-1]);k.grab.grab()})
 await page.waitForTimeout(300)
 await K(page,()=>window.__kiOrb.grab.useStart())
 await page.waitForTimeout(1200)
 const charging=await A()
 await page.waitForTimeout(2100)
 await K(page,()=>window.__kiOrb.grab.useEnd())
 await page.waitForTimeout(700)
 const beaming=await A()
 await page.waitForTimeout(4000)
 const after=await A()
 const p=after.played
 check('audio: charge loop runs while charging, beam loop while the beam plays',charging.loops.charge&&beaming.loops.beams>=1,{charging:charging.loops,beaming:beaming.loops})
 check('audio: full charge → start, both stingers, heartbeats, fire + boom, tail, once each',p.grab===1&&p['charge-start']===1&&p['stage-2']===1&&p['stage-3']===1&&p.beat>=1&&p.fire===1&&p['fire-boom']===1&&p['beam-tail']===1&&!p.fizzle&&!p.cancel,p)
 check('audio: loops stop after the sequence (beam, charge, full)',!after.loops.charge&&!after.loops.full&&after.loops.beams===0,after.loops)
 info.audio={before,ready,charging,beaming,after}
 await page.close()
}

console.log('errors',errors)
writeFileSync(join(OUT,'results.json'),JSON.stringify({results,info,errors,shots},null,1))
await browser.close()
const failed=Object.values(results).filter(r=>!r.ok).length
console.log(`${Object.keys(results).length-failed}/${Object.keys(results).length} passed`)
process.exit(failed||errors.length?1:0)
