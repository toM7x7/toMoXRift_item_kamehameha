// Scenario checks + screenshots on the local dev page with GPU Chrome (dev server on 5285).
// Usage: node scripts/capture.mjs [scenario ...]
// Scenarios: rest, held, beam, steer, fizzle, remote, remoteHeld, remoteHeldBody, vr, drop, auto, mouse, xr, preview, sdk, thumb
import {chromium} from 'playwright'
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {inflateSync} from 'node:zlib'

const BASE='http://127.0.0.1:5285/'
const ROOT=join(import.meta.dirname,'..')
const OUT=join(ROOT,'output','capture')
const exe=join(process.env.LOCALAPPDATA??'','ms-playwright','chromium-1243','chrome-win64','chrome.exe')
mkdirSync(OUT,{recursive:true})
const browser=await chromium.launch({executablePath:exe,args:['--use-angle=d3d11','--mute-audio','--ignore-gpu-blocklist','--enable-gpu']})
const results={},errors=[],shots=[]
const check=(name,ok,detail)=>{results[name]={ok:!!ok,detail};console.log(ok?'PASS':'FAIL',name,detail===undefined?'':JSON.stringify(detail))}

// Views (camera position, target). The local player stands at the origin facing -Z, the orb
// floats at (0, 1.1, -1.5); remote-a stands at (2.2, 0, -3.2) facing -X.
const VIEW={
 third:[[1.55,2.05,2.4],[-.1,1.1,-1.3]],
 close:[[.75,1.45,-.35],[0,1.12,-1.5]],
 hip:[[1.05,1.3,-1.05],[.22,.98,-.06]],
 side:[[6.4,1.9,-2.8],[-.3,1.2,-4.2]],
 sideFar:[[11,3.2,-10],[0,1.3,-13]],
 front:[[.9,1.5,-3.2],[.1,1.05,-.2]],
 remote:[[2.6,2,1.2],[-1.5,1.2,-3.2]],
}
const camQuery=v=>'cam='+[...VIEW[v][0],...VIEW[v][1]].join(',')

// --- tiny PNG decoder (8-bit RGB/RGBA, non-interlaced) for "is the canvas blank" checks ---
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
/** Luminance spread and how many pixels are bright cyan / white glow. */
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
async function shot(page,name,{minGlow=.0005}={}){
 const file=join(OUT,name+'.png')
 await page.screenshot({path:file})
 const s=imageStats(file)
 shots.push({file,...s})
 check(`shot ${name}: not blank, glow visible`,s.std>8&&s.glow>=minGlow,s)
 return s
}

async function open(query='lab',{viewport={width:1280,height:800}}={}){
 const page=await browser.newPage({viewport})
 page.on('pageerror',e=>errors.push(String(e)))
 page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
 await page.goto(BASE+'?'+query)
 await page.waitForFunction(()=>!!window.__kiOrb?.report?.(),null,{timeout:40000})
 await page.waitForTimeout(500)
 return page
}
const R=page=>page.evaluate(()=>window.__kiOrb.report())
const K=(page,fn,arg)=>page.evaluate(fn,arg)
/** Step the item clock and let a couple of frames render. */
async function step(page,dt){await page.evaluate(dt=>window.__kiOrb.advance(dt),dt);await page.waitForTimeout(120)}
// The action messages (charge / fire / cancel); 'hold' announcements are checked on their own.
const sent=page=>page.evaluate(()=>window.__kiOrb.sent().filter(s=>s.data.t!=='hold'&&s.data.t!=='aim').map(s=>s.data.t))
const aims=page=>page.evaluate(()=>window.__kiOrb.sent().filter(s=>s.data.t==='aim').map(s=>s.data.dir))
const holds=page=>page.evaluate(()=>window.__kiOrb.sent().filter(s=>s.data.t==='hold').map(s=>s.data.on))
const view=(page,v)=>page.evaluate(([p,t])=>window.__kiOrb.view(p,t),VIEW[v])

const scenarios={
 async rest(){
  const page=await open('lab&'+camQuery('close'))
  let r=await R(page)
  check('rest: floats ≈1.1 m above the item origin, on the rest host',r.host==='rest'&&Math.abs(r.restPos[1]-1.1)<.05&&Math.abs(r.restPos[2]+1.5)<.05,r.restPos)
  await K(page,()=>window.__kiOrb.freeze())
  const ys=[]
  for(const [i,dt] of [[0,0],[1,1.25],[2,1.25]]){await step(page,dt);r=await R(page);ys.push(r.restPos[1]);if(i<2)await shot(page,`rest-${i}`)}
  const bob=Math.max(...ys)-Math.min(...ys)
  check('rest: bobs a few cm (ふよふよ)',bob>.01&&bob<.07,{bob:+bob.toFixed(3)})
  const hit=await K(page,()=>{let h=null;window.__kiOrb.scene.traverse(o=>{if(o.name==='ki-orb-hit')h=o.getWorldPosition(o.position.clone()).toArray()});return h})
  check('rest: the hit sphere moves with the visual',hit&&Math.hypot(hit[0]-r.restPos[0],hit[1]-r.restPos[1],hit[2]-r.restPos[2])<1e-3,{hit,rest:r.restPos})
  const p=await K(page,()=>window.__kiOrb.project('ki-orb:ki-orb-one:auto'))
  check('rest: おまかせ Interactable is on the orb',p?.text==='気を練って放つ（おまかせ）'&&p.enabled===true,p)
  await page.close()
 },
 async held(){
  const page=await open('lab&'+camQuery('third'))
  await K(page,()=>{const k=window.__kiOrb;k.freeze();k.setAim([0,0,-1]);k.grab.grab()})
  await step(page,.1)
  let r=await R(page)
  check('held: the platform ghost shows the orb while idle',r.heldByMe&&r.host==='ghost'&&r.ghost.fresh&&r.ghost.show,{host:r.host,ghost:r.ghost})
  await shot(page,'held-charge-0')
  await K(page,()=>window.__kiOrb.grab.useStart())
  await step(page,.06)
  r=await R(page)
  check('held: use → gather from the ghost toward the hip',r.owner?.phase==='gather'&&r.host==='world'&&r.kind==='avatar',r.owner)
  // charge 0.5 and 1.0
  const heldFor=c=>(1-(1-c)**(1/1.5))*2.4
  await step(page,heldFor(.5)-.06)
  r=await R(page)
  check('held: charge ≈0.5, at the right hip',Math.abs(r.owner.charge-.5)<.02&&r.orbPos[0]>.2&&Math.abs(r.orbPos[1]-.95)<.05,{charge:r.owner.charge,pos:r.orbPos})
  await shot(page,'held-charge-50')
  await step(page,heldFor(1)-heldFor(.5)+.01)
  r=await R(page)
  check('held: full charge, stage 3, ring on, radius ≈0.16 m (ORB_RADIUS_FULL, sized to the hands)',r.owner.charge>.99&&r.owner.stage===3&&r.look.ring>.99&&Math.abs(r.look.radius-.16)<.012,r.look)
  await shot(page,'held-charge-100')
  await view(page,'hip');await step(page,0)
  await shot(page,'held-charge-100-close')
  check('held: one charge event so far',JSON.stringify(await sent(page))==='["charge"]',await sent(page))
  check('held: the pick-up was announced once (others draw the orb at this hand)',JSON.stringify(await holds(page))==='[true]',await holds(page))
  await page.close()
 },
 async beam(){
  const page=await open('lab&'+camQuery('side'))
  await K(page,()=>{const k=window.__kiOrb;k.freeze();k.setAim([0,0,-1]);k.grab.grab();k.grab.useStart()})
  await step(page,2.5)
  await K(page,()=>window.__kiOrb.grab.useEnd())
  let r=await R(page)
  const fire=(await page.evaluate(()=>window.__kiOrb.sent().filter(s=>s.data.t!=='hold')))[1]?.data
  check('beam: release sends one fire with origin in front of the chest and the aim',fire?.t==='fire'&&fire.charge>.99&&Math.abs(fire.origin[2]+.55)<.01&&Math.abs(fire.origin[1]-1.2)<.01&&fire.dir[2]<-.99,fire)
  const shots_=[['thrust',.08],['extend',.12+.15],['hold',.12+.9],['tail',.12+1.82]]
  let last=0
  for(const [name,t] of shots_){
   await step(page,t-last);last=t
   r=await R(page)
   if(name==='thrust')check('beam: thrust phase first',r.owner?.phase==='thrust',r.owner)
   if(name==='hold')check('beam: beam phase with a visible beam slot',r.owner?.phase==='beam'&&r.beams[0]===true,{phase:r.owner?.phase,beams:r.beams})
   await shot(page,`beam-${name}`)
  }
  await view(page,'sideFar');await step(page,.1)
  await shot(page,'beam-tail-far')
  await view(page,'third');await step(page,0)
  // replay from the third-person view for the hero shot
  await step(page,6)
  await K(page,()=>{window.__kiOrb.grab.useStart()});await step(page,2.5);await K(page,()=>window.__kiOrb.grab.useEnd())
  await step(page,.12+.9)
  await shot(page,'beam-third')
  r=await R(page)
  check('beam: second shot after the cooldown',r.actions[0]?.outcome==='fire'&&JSON.stringify(await sent(page))==='["charge","fire","charge","fire"]',await sent(page))
  check('beam: an aim that never moves sends no aim messages',(await aims(page)).length===0,await aims(page))
  await page.close()
 },
 // While the beam plays it follows the shooter's view: smoothly, sent to others at most 10 times a second.
 async steer(){
  const page=await open('lab&'+camQuery('side'))
  await K(page,()=>{const k=window.__kiOrb;k.freeze();k.setAim([0,0,-1]);k.grab.grab();k.grab.useStart()})
  await step(page,2.5)
  await K(page,()=>window.__kiOrb.grab.useEnd())
  await step(page,.12+.3)
  await K(page,()=>window.__kiOrb.setAim([Math.SQRT1_2,0,-Math.SQRT1_2])) // look 45° to the right
  const dirs=[]
  // Two animation frames after each clock step, so every step is rendered before it is read.
  const frames=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  for(let i=0;i<12;i++){await page.evaluate(()=>window.__kiOrb.advance(1/30));await frames();dirs.push((await R(page)).actions[0].dir)}
  const angle=d=>Math.acos(Math.max(-1,Math.min(1,-d[2])))*180/Math.PI
  const a=dirs.map(angle)
  // Never faster than 220°/s of item-clock time (1/30 s per step; a render the page skipped makes two steps
  // show up at once), always toward the aim, and it gets there.
  let prevV=0,prevI=-1,ok=true
  a.forEach((v,i)=>{if(Math.abs(v-prevV)<1e-9)return;if(v<prevV-1e-6||v-prevV>220/30*(i-prevI)+.5)ok=false;prevV=v;prevI=i})
  check('steer: the beam turns toward the new aim, without a jump, and gets there',ok&&a.at(-1)>40,a.map(v=>+v.toFixed(1)))
  const msgs=await aims(page)
  check('steer: aim messages sent, at most one per 0.1 s',msgs.length>=1&&msgs.length<=Math.ceil(12/30/.1)+1&&Math.abs(msgs.at(-1)[0]-Math.SQRT1_2)<.01,msgs)
  await view(page,'third');await step(page,0)
  await shot(page,'steer-third')
  // After the tail lets go, the aim no longer moves the beam (beams last 1.6 times longer since v16).
  await step(page,2.95)
  const before=(await R(page)).actions[0]?.dir
  await K(page,()=>window.__kiOrb.setAim([-1,0,0]));await step(page,.2)
  const after=(await R(page)).actions[0]?.dir
  check('steer: the tail keeps its direction',before&&after&&Math.abs(before[0]-after[0])<1e-6,{before,after})
  await page.close()
 },
 async fizzle(){
  const page=await open('lab&'+camQuery('third'))
  await K(page,()=>{const k=window.__kiOrb;k.freeze();k.grab.grab();k.grab.useStart()})
  await step(page,.1)
  await K(page,()=>window.__kiOrb.grab.useEnd())
  await step(page,.1)
  const r=await R(page)
  check('fizzle: a tap under the threshold cancels (no beam)',r.actions[0]?.outcome==='fizzle'&&r.owner?.phase==='recover'&&JSON.stringify(await sent(page))==='["charge","cancel"]',{sent:await sent(page),owner:r.owner})
  await shot(page,'fizzle')
  await step(page,1)
  check('fizzle: back to idle, orb in the ghost again',(await R(page)).host==='ghost')
  await page.close()
 },
 async remote(){
  const page=await open('lab&'+camQuery('remote'))
  await K(page,()=>{const k=window.__kiOrb;k.freeze();k.deliver('remote-a',{v:1,t:'charge'})})
  await step(page,1.6)
  let r=await R(page)
  check('remote: their charge moves the orb to their hip (avatar fallback)',r.owner?.userId==='remote-a'&&r.kind==='avatar'&&Math.abs(r.orbPos[0]-2.2+.08)<.05&&Math.abs(r.orbPos[2]+3.2+.28)<.05,{owner:r.owner,pos:r.orbPos})
  const p=await K(page,()=>window.__kiOrb.project('ki-orb:ki-orb-one:auto'))
  check('remote: おまかせ is disabled while someone charges',p?.enabled===false,p)
  await shot(page,'remote-charge')
  await K(page,()=>window.__kiOrb.deliver('remote-a',{v:1,t:'fire',charge:.9,origin:[1.65,1.2,-3.2],dir:[-1,0,0]}))
  await step(page,.12+.7)
  r=await R(page)
  check('remote: their beam plays from the sent origin',r.owner?.phase==='beam'&&r.beams[0]===true&&r.actions[0].origin[0]===1.65,r.actions[0])
  await shot(page,'remote-beam')
  // They steer: their beam follows their aim messages (and an aim is not a cancel).
  await K(page,()=>window.__kiOrb.deliver('remote-a',{v:1,t:'aim',dir:[0,0,-1]}))
  for(let i=0;i<9;i++){await page.evaluate(()=>window.__kiOrb.advance(1/30));await page.waitForTimeout(30)}
  r=await R(page)
  check('remote: their beam turns toward their aim',r.owner?.phase==='beam'&&r.actions[0].outcome==='fire'&&r.actions[0].dir[2]<-.7&&r.actions[0].dir[0]>-.7,r.actions[0])
  // garbage is rejected
  await K(page,()=>{const k=window.__kiOrb;k.deliver('remote-a',{v:1,t:'fire',charge:NaN,origin:[0,0,0],dir:[0,0,1]});k.deliver('remote-a',{v:1,t:'fire',charge:.5,origin:[1e9,0,0],dir:[0,0,1]})})
  await page.waitForTimeout(150)
  check('remote: NaN / huge payloads are rejected',(await R(page)).stats.rejected===2,(await R(page)).stats)
  await page.close()
 },
 // Production (seen 2026-11-05): the platform draws no held copy for other people's grabs, and does not say who
 // holds it. The orb must still show at the holder's hand, and their charge must start there.
 async remoteHeld(){
  const page=await open('lab&'+camQuery('remote'))
  const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]),HAND=[1.98,.86,-3.44] // remote-a (2.2,0,-3.2) facing -X, right hand estimate
  // A platform that shows nothing for other people's grabs (production before world-components 0.64).
  await K(page,()=>{const k=window.__kiOrb;k.freeze();k.grab.setRemoteBody(false);k.grab.remoteHold('remote-a')})
  await step(page,.3)
  let r=await R(page)
  check('remote held: no platform ghost, the orb shows at the holder hand (nearest player guessed)',r.heldAny&&!r.heldByMe&&r.host==='world'&&dist(r.orbPos,HAND)<.06,{host:r.host,pos:r.orbPos,ghost:r.ghost})
  await shot(page,'remote-held')
  await K(page,()=>{const k=window.__kiOrb;k.deliver('remote-a',{v:1,t:'hold',on:true});k.deliver('remote-a',{v:1,t:'charge'})})
  await step(page,.05)
  r=await R(page)
  check('remote held: their charge starts from their hand, not from the resting spot',r.owner?.userId==='remote-a'&&dist(r.orbPos,HAND)<.15&&dist(r.orbPos,[0,1.1,-1.5])>1.5,{pos:r.orbPos,phase:r.owner?.phase})
  await step(page,1.2)
  r=await R(page)
  check('remote held: then at their hip while charging',r.owner?.phase==='charge'&&r.kind==='avatar'&&Math.abs(r.orbPos[0]-2.2+.08)<.06&&Math.abs(r.orbPos[2]+3.2+.28)<.06,{kind:r.kind,pos:r.orbPos})
  await K(page,()=>window.__kiOrb.deliver('remote-a',{v:1,t:'cancel'}))
  await step(page,1.2)
  r=await R(page)
  check('remote held: after a cancel the orb is back at their hand',r.host==='world'&&dist(r.orbPos,HAND)<.08,{host:r.host,pos:r.orbPos})
  await K(page,()=>{const k=window.__kiOrb;k.deliver('remote-a',{v:1,t:'hold',on:false});k.grab.remoteHold(null)})
  await step(page,.3)
  r=await R(page)
  check('remote held: put down, the orb rests again',!r.heldAny&&r.host==='rest',{host:r.host})
  await page.close()
 },
 // world-components ≥0.64 (docs): the platform moves the body itself to the holder's hand, on everyone's screen.
 async remoteHeldBody(){
  const page=await open('lab&'+camQuery('remote'))
  const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2])
  await K(page,()=>{const k=window.__kiOrb;k.freeze();k.grab.remoteHold('remote-a')})
  await step(page,.3)
  let r=await R(page)
  const nearThem=p=>Math.hypot(p[0]-2.2,p[2]+3.2)<.8
  check('remote held (body moves): the orb shows where the platform holds it, at their hand',r.heldAny&&!r.heldByMe&&r.host==='ghost'&&nearThem(r.orbPos)&&dist(r.orbPos,r.ghost.pos)<.06&&dist(r.orbPos,[0,1.1,-1.5])>1.5,{host:r.host,pos:r.orbPos,ghost:r.ghost})
  await shot(page,'remote-held-body')
  await K(page,()=>{const k=window.__kiOrb;k.deliver('remote-a',{v:1,t:'hold',on:true});k.deliver('remote-a',{v:1,t:'charge'})})
  await step(page,.05)
  r=await R(page)
  check('remote held (body moves): their charge starts from the held body',r.owner?.userId==='remote-a'&&nearThem(r.orbPos)&&dist(r.orbPos,[0,1.1,-1.5])>1.5,{pos:r.orbPos,phase:r.owner?.phase})
  await step(page,1.2)
  r=await R(page)
  check('remote held (body moves): at their hip while charging, the held body hidden',r.owner?.phase==='charge'&&r.host==='world'&&Math.abs(r.orbPos[0]-2.2+.08)<.06&&Math.abs(r.orbPos[2]+3.2+.28)<.06,{host:r.host,pos:r.orbPos})
  await K(page,()=>{const k=window.__kiOrb;k.deliver('remote-a',{v:1,t:'cancel'})})
  await step(page,1.2)
  r=await R(page)
  check('remote held (body moves): after a cancel the held body shows again',r.host==='ghost'&&nearThem(r.orbPos),{host:r.host,pos:r.orbPos})
  await K(page,()=>{const k=window.__kiOrb;k.deliver('remote-a',{v:1,t:'hold',on:false});k.grab.remoteHold(null)})
  await step(page,.3)
  r=await R(page)
  check('remote held (body moves): put down, the orb rests at its spot again',!r.heldAny&&r.host==='rest'&&dist(r.orbPos,[0,1.1,-1.5])<.1,{host:r.host,pos:r.orbPos})
  await page.close()
 },
 async vr(){
  const page=await open('lab&'+camQuery('front'))
  await K(page,()=>{const k=window.__kiOrb;k.freeze();k.lab.local.isInVR=true;k.lab.local.vrTracking=k.VR_REACH;k.grab.setMode('vr');k.grab.grab()})
  await step(page,.1)
  let r=await R(page)
  check('vr: held in the right hand (ghost)',r.host==='ghost'&&Math.abs(r.ghost.pos[0]-.16)<.02&&Math.abs(r.ghost.pos[1]-1.08)<.02,r.ghost)
  // Hands together (VR_REACH: 0.30 m apart, in front of the chest): the orb moves between the hands.
  const eye=await K(page,()=>window.__kiOrb.lab.local.eye),unit=v=>{const l=Math.hypot(...v);return v.map(x=>x/l)}
  const MID=[.01,1.10,-.43],near3=(a,b,e=.03)=>a&&Math.abs(a[0]-b[0])<e&&Math.abs(a[1]-b[1])<e&&Math.abs(a[2]-b[2])<e
  await K(page,()=>window.__kiOrb.grab.useStart())
  await step(page,1.5)
  r=await R(page)
  check('vr: hands together → the charging orb sits between the hands, aim guide on',r.kind==='vr-hands'&&r.host==='world'&&r.owner.phase==='charge'&&r.stance?.two&&near3(r.orbPos,MID)&&r.guide===true,{kind:r.kind,host:r.host,pos:r.orbPos,stance:r.stance,guide:r.guide})
  await shot(page,'vr-charge')
  // Pull both hands to the right hip: the orb follows them (the player carries it).
  await K(page,()=>{const t=structuredClone(window.__kiOrb.VR_REACH);t.leftHand.position={x:.18,y:.95,z:-.08};t.rightHand.position={x:.32,y:.9,z:-.02};window.__kiOrb.lab.local.vrTracking=t})
  await step(page,.3)
  r=await R(page)
  check('vr: hands pulled to the hip → the orb is at the hip',near3(r.orbPos,[.25,.925,-.05])&&r.stance.dir[1]<-.5,{pos:r.orbPos,dir:r.stance?.dir})
  await shot(page,'vr-charge-hip')
  // Push out and release, looking level ahead (the camera is the headset now): it flies from between the hands,
  // up / down from the gaze, left / right half hands (chest → hands) and half gaze (orb/vr-stance.mjs vrIntentDir).
  await K(page,()=>{window.__kiOrb.lab.local.vrTracking=window.__kiOrb.VR_REACH})
  await page.evaluate(e=>window.__kiOrb.view([0,e,0],[0,e,-1]),eye)
  await step(page,.3)
  await K(page,()=>window.__kiOrb.grab.useEnd())
  const fire=(await page.evaluate(()=>window.__kiOrb.sent().filter(s=>s.data.t==='fire')))[0]?.data
  const intent=(h)=>{const l=Math.hypot(h[0],h[2]),b=[h[0]/l*.5,0,h[2]/l*.5-.5];return unit(b)}
  const expect=intent([MID[0],0,MID[2]])
  check('vr: beam from between the hands, level with the gaze (not into the ground)',fire&&near3(fire.origin,MID)&&near3(fire.dir,expect,.02)&&Math.abs(fire.dir[1])<.02,{fire,expect})
  await step(page,.12+.4)
  r=await R(page)
  check('vr: no aim guide after the release',r.guide===false&&r.owner?.phase==='beam',{guide:r.guide,phase:r.owner?.phase})
  // Swing both hands to the left while the beam plays: the beam follows.
  await K(page,()=>{const t=structuredClone(window.__kiOrb.VR_REACH);t.leftHand.position={x:-.5,y:1.12,z:-.2};t.rightHand.position={x:-.3,y:1.08,z:-.3};window.__kiOrb.lab.local.vrTracking=t})
  for(let i=0;i<12;i++){await page.evaluate(()=>window.__kiOrb.advance(1/30));await page.waitForTimeout(30)}
  r=await R(page)
  check('vr: the beam follows the hands',r.actions[0]?.dir[0]<-.4&&(await aims(page)).length>=1,{dir:r.actions[0]?.dir,aims:(await aims(page)).length})
  await shot(page,'vr-beam')
  // One hand (the other hangs by the side): the orb stays in the holding hand, aimed from that shoulder.
  await step(page,6)
  await K(page,()=>{const t=structuredClone(window.__kiOrb.VR_REACH);t.leftHand.position={x:-.25,y:.75,z:.05};window.__kiOrb.lab.local.vrTracking=t;window.__kiOrb.grab.useStart()})
  await step(page,1.5)
  r=await R(page)
  check('vr: one hand → charging stays in the holding hand, aim guide on',r.kind==='ghost'&&r.host==='ghost'&&r.owner.phase==='charge'&&r.stance&&!r.stance.two&&r.stance.hand==='right'&&r.guide===true,{kind:r.kind,host:r.host,stance:r.stance,guide:r.guide})
  await view(page,'front');await shot(page,'vr-charge-one-hand')
  await page.evaluate(e=>window.__kiOrb.view([0,e,0],[0,e,-1]),eye);await step(page,.05)
  await K(page,()=>window.__kiOrb.grab.useEnd())
  const fire1=(await page.evaluate(()=>window.__kiOrb.sent().filter(s=>s.data.t==='fire')))[1]?.data
  const HAND=[.16,1.08,-.44],expect1=intent([HAND[0]-.17*eye/1.5,0,HAND[2]])
  check('vr: one hand → beam from the hand, level with the gaze, half toward the hand',fire1&&near3(fire1.origin,HAND)&&near3(fire1.dir,expect1,.02),{fire1,expect1})
  // a remote VR user charging: their two-hand midpoint
  await K(page,()=>{const k=window.__kiOrb,r=k.lab.remotes[0];k.grab.release();r.isInVR=true;r.vrTracking=k.VR_REACH})
  await step(page,8)
  await K(page,()=>window.__kiOrb.deliver('remote-a',{v:1,t:'charge'}))
  await step(page,1)
  r=await R(page)
  check('vr: remote VR charger → hands midpoint (yaw-rotated)',r.kind==='vr-hands'&&Math.abs(r.orbPos[0]-(2.2-.43))<.03&&Math.abs(r.orbPos[1]-1.1)<.03&&Math.abs(r.orbPos[2]-(-3.2+.01))<.03,{kind:r.kind,pos:r.orbPos})
  await page.close()
 },
 async drop(){
  const page=await open('lab&'+camQuery('third'))
  await K(page,()=>{const k=window.__kiOrb;k.freeze();k.setAim([0,0,-1]);k.grab.grab();k.grab.useStart()})
  await step(page,1.2)
  await K(page,()=>window.__kiOrb.grab.release()) // place while charging: onUseEnd + grab end
  await step(page,.05)
  const r=await R(page)
  check('drop: placing while charging fires once',JSON.stringify(await sent(page))==='["charge","fire"]'&&r.actions[0].outcome==='fire'&&!r.heldByMe,await sent(page))
  check('drop: putting it down is announced',(await holds(page)).at(-1)===false,await holds(page))
  // the orb stays where it was placed (synced transform), bobbing there
  await step(page,8)
  const after=await R(page)
  check('drop: after the sequence the orb rests at the placed spot',after.host==='rest'&&Math.abs(after.restPos[1]-(1.5+.0))<.6&&after.restPos[2]<-.5,after.restPos)
  await page.close()
 },
 async auto(){
  const page=await open('lab&'+camQuery('third'))
  await K(page,()=>{const k=window.__kiOrb;k.freeze();k.setAim([0,0,-1])})
  check('auto: Interactable fires the おまかせ',await K(page,()=>window.__kiOrb.interact('ki-orb:ki-orb-one:auto')))
  await step(page,.2)
  let r=await R(page)
  check('auto: charging as me, Interactable disabled while busy',r.owner?.userId==='local-dev'&&r.owner.auto&&(await K(page,()=>window.__kiOrb.project('ki-orb:ki-orb-one:auto'))).enabled===false,r.owner)
  await step(page,1.0)
  await shot(page,'auto-charge')
  await step(page,.45)
  r=await R(page)
  check('auto: released by itself after 1.6 s',JSON.stringify(await sent(page))==='["charge","fire"]'&&r.owner.fired,await sent(page))
  await page.close()
 },
 async mouse(){
  const page=await open('lab&'+camQuery('third'))
  // Like a host older than 0.62: no onUseStart/onUseEnd, only the window mouse fallback.
  await K(page,()=>{const k=window.__kiOrb;k.setAim([0,0,-1]);k.grab.setUseEvents(false);k.grab.grab()})
  await page.mouse.click(640,600);await page.waitForTimeout(250) // takes the pointer lock
  const locked=await K(page,()=>!!document.pointerLockElement)
  await page.mouse.down();await page.waitForTimeout(900);await page.mouse.up();await page.waitForTimeout(150)
  check('mouse: fallback charge + fire with pointer lock (old host)',locked&&JSON.stringify(await sent(page))==='["charge","fire"]',{locked,sent:await sent(page)})
  // New host: the platform's onUseStart and the mouse both report one click → still one charge.
  await K(page,()=>window.__kiOrb.grab.setUseEvents(true))
  await page.waitForTimeout(4500)
  await page.evaluate(()=>{window.addEventListener('mousedown',()=>window.__kiOrb.grab.useStart(),{once:true});window.addEventListener('mouseup',()=>window.__kiOrb.grab.useEnd(),{once:true})})
  await page.mouse.down();await page.waitForTimeout(700);await page.mouse.up();await page.waitForTimeout(150)
  check('mouse: platform use + mouse fallback for one click → one charge, one fire',JSON.stringify(await sent(page))==='["charge","fire","charge","fire"]',await sent(page))
  await page.close()
 },
 async xr(){
  const page=await open('lab&'+camQuery('third'))
  await K(page,()=>{
   const k=window.__kiOrb,buttons=[{pressed:false,value:0}]
   const right={handedness:'right',targetRayMode:'tracked-pointer',gamepad:{mapping:'xr-standard',connected:true,buttons,axes:[]}}
   const session={visibilityState:'visible',inputSources:[right],addEventListener(){},removeEventListener(){}}
   window.__fakeXR={buttons}
   k.gl.xr.getSession=()=>session
   k.setAim([0,0,-1]);k.grab.setUseEvents(false);k.grab.grab()
  })
  await page.waitForTimeout(150)
  await K(page,()=>{window.__fakeXR.buttons[0].pressed=true});await page.waitForTimeout(800)
  const mid=await R(page)
  await K(page,()=>{window.__fakeXR.buttons[0].pressed=false});await page.waitForTimeout(150)
  check('xr: trigger fallback charges and fires (old host)',mid.owner?.phase==='charge'&&JSON.stringify(await sent(page))==='["charge","fire"]',{phase:mid.owner?.phase,sent:await sent(page)})
  await page.close()
 },
 async preview(){
  const page=await open('lab&preview&'+camQuery('third'))
  const p=await K(page,()=>window.__kiOrb.project('ki-orb:ki-orb-preview:auto'))
  check('preview: the copy being placed shows the orb but cannot be used',p&&p.enabled===false,p)
  await page.close()
 },
 async sdk(){
  // Official DevEnvironment (0.62): spawn faces the orb 1.5 m ahead; eye height 1.44 m.
  const page=await open('')
  await page.waitForTimeout(2500)
  await page.mouse.click(640,400);await page.waitForTimeout(500)
  const locked=await K(page,()=>!!document.pointerLockElement)
  // Look down at the orb (PointerLockControls keeps the camera's own rotation).
  await K(page,()=>{const c=window.__kiOrb.camera;c.rotation.set(-.26,0,0,'YXZ');c.updateMatrixWorld()})
  await page.waitForTimeout(400)
  // 1) the official CenterRaycaster + click → おまかせ
  await page.mouse.click(640,400);await page.waitForTimeout(300)
  let r=await R(page)
  check('sdk: center-ray click on the orb starts the おまかせ',r.owner?.auto===true,{locked,owner:r.owner})
  await page.waitForTimeout(4500)
  // 2) G to grab (the dev PhysicsPlayer may swallow plain keys in capture)
  await page.keyboard.press('KeyG');await page.waitForTimeout(400)
  r=await R(page)
  const plainG=r.heldByMe
  if(!r.heldByMe){await K(page,()=>window.dispatchEvent(new KeyboardEvent('keydown',{key:'g',code:'KeyG',bubbles:true})));await page.waitForTimeout(400);r=await R(page)}
  check('sdk: G reachability (reported, not required)',true,{plainG,heldAfterDispatch:r.heldByMe})
  if(r.heldByMe){
   await page.mouse.down();await page.waitForTimeout(1200)
   const mid=await R(page)
   await page.mouse.up();await page.waitForTimeout(200)
   check('sdk: held click → charge via onUseStart',mid.owner?.phase==='charge'&&mid.controller.platformUseSeen,{owner:mid.owner,ctl:mid.controller})
  }
  await shot(page,'sdk',{minGlow:0})
  await page.close()
 },
 async thumb(){
  // 512×512 Marketplace thumbnail: full charge at the hip, beam just out.
  const page=await open('lab&cam=-1.75,1.5,-3.7,.2,1.1,-.6',{viewport:{width:512,height:512}})
  await K(page,()=>{const k=window.__kiOrb;k.freeze();k.setAim([.12,.04,-1]);k.grab.grab();k.grab.useStart()})
  await step(page,2.5)
  await K(page,()=>window.__kiOrb.grab.useEnd())
  await step(page,.12+.75)
  const file=join(OUT,'thumbnail.png')
  await page.screenshot({path:file})
  const s=imageStats(file);shots.push({file,...s})
  check('thumb: 512 capture not blank',s.std>8&&s.glow>.01,s)
  if(process.env.KI_THUMB==='1'){writeFileSync(join(ROOT,'public','thumbnail.png'),readFileSync(file));console.log('thumbnail → public/thumbnail.png')}
  await page.close()
 },
}

const names=process.argv.slice(2).length?process.argv.slice(2):Object.keys(scenarios)
for(const n of names){try{await scenarios[n]()}catch(e){check(n+': crashed',false,String(e).slice(0,400))}}
console.log('errors',errors)
writeFileSync(join(OUT,'results.json'),JSON.stringify({results,errors,shots},null,1))
await browser.close()
const failed=Object.values(results).filter(r=>!r.ok).length
console.log(`${Object.keys(results).length-failed}/${Object.keys(results).length} passed`)
process.exit(failed||errors.length?1:0)
