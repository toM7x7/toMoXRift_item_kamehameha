// Infusing (mash to thicken / lengthen) and the clash gauge (thick / thin, pushed back, dome, swallow) on the dev page.
// Usage: node scripts/capture-duel.mjs [solo] [duel]
// Usage: node scripts/capture.mjs [scenario ...]
// Scenarios: rest, held, beam, steer, fizzle, remote, remoteHeld, remoteHeldBody, vr, drop, auto, mouse, xr, preview, sdk, thumb
import {chromium} from 'playwright'
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {inflateSync} from 'node:zlib'

const BASE='http://127.0.0.1:5285/'
const ROOT=join(import.meta.dirname,'..')
const OUT=join(ROOT,'output','capture-duel')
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


const wait=ms=>new Promise(r=>setTimeout(r,ms))
const at=(page,v)=>page.evaluate(([p,t])=>window.__kiOrb.view(p,t),v)
const FX=async(page,id)=>(await page.evaluate(id=>window.__kiOrb.report(id),id))?.fx??[]
async function press(page,n,gap){for(let i=0;i<n;i++){await K(page,()=>window.__kiOrb.grab.useStart());await step(page,.02);await K(page,()=>window.__kiOrb.grab.useEnd());await step(page,gap-.02)}}
async function pressReal(page,n,gapMs){for(let i=0;i<n;i++){await K(page,()=>window.__kiOrb.grab.useStart());await wait(25);await K(page,()=>window.__kiOrb.grab.useEnd());await wait(gapMs-25)}}

const SIDE=[[6.5,1.45,-5.2],[0,1.2,-5.2]],SHOOTER=[[.5,1.45,-.05],[0,1.2,-9]]
const scenarios={
 async solo(){
  const page=await open('lab&'+camQuery('side'))
  await K(page,()=>{const k=window.__kiOrb;k.freeze();k.setAim([0,0,-1]);k.grab.grab()})
  // Plain shot: no presses.
  await K(page,()=>window.__kiOrb.grab.useStart());await step(page,2.5);await K(page,()=>window.__kiOrb.grab.useEnd())
  await step(page,.16+1.4);await at(page,SIDE);await step(page,0)
  let plain=(await FX(page))[0]
  await shot(page,'solo-plain-side')
  await at(page,SHOOTER);await step(page,0);await shot(page,'solo-plain-shooter')
  await step(page,8)
  // Infused shot: twelve presses at six a second from 0.3 s after the release.
  await K(page,()=>window.__kiOrb.grab.useStart());await step(page,2.5);await K(page,()=>window.__kiOrb.grab.useEnd())
  await step(page,.3)
  await press(page,6,1/6)
  // A strip of the swellings running out (every 0.08 s).
  await at(page,SIDE)
  for(let i=0;i<3;i++){await K(page,()=>window.__kiOrb.grab.useStart());await step(page,.02);await K(page,()=>window.__kiOrb.grab.useEnd());if(i<2){await step(page,.06);await shot(page,`solo-pulse-${i}`)}}
  await step(page,0)
  let r=await R(page),fx=r.fx[0]
  check('solo: presses during the beam infuse it (no new charge)',fx&&fx.presses>=9&&r.owner?.phase==='beam'&&JSON.stringify(await sent(page)).split('charge').length===3,{fx,phase:r.owner?.phase,sent:await sent(page)})
  await shot(page,'solo-infused-side')
  await at(page,SHOOTER);await step(page,0);await shot(page,'solo-infused-shooter')
  await step(page,1/6-.02);await press(page,3,1/6)
  r=await R(page);fx=r.fx[0]
  check('solo: six a second fills toward +50% and keeps the beam up longer',fx.fill>.35&&Math.abs(fx.extra-2.4)<.05,{fill:fx.fill,extra:fx.extra,plain})
  const pushes=(await page.evaluate(()=>window.__kiOrb.sent().filter(s=>s.data.t==='push').map(s=>s.data.n))).reduce((a,b)=>a+b,0)
  check('solo: the presses are sent to everyone (push)',pushes===12,pushes)
  // 0.3 + 2 s of presses; the plain beam (3.55 s) would be over at 3.7 s after the release, this one holds on.
  await step(page,3.7-(.3+2))
  r=await R(page)
  check('solo: still beaming after the plain length',r.owner?.phase==='beam'&&r.beams[0]===true,r.owner?.phase)
  await at(page,SIDE);await step(page,0);await shot(page,'solo-late-side')
  // The head swollen once the swellings arrived.
  check('solo: the head swells when the ki arrives',r.fx[0]?.flare>.1,r.fx[0])
  await page.close()
 },
 async duel(){
  const page=await open('lab&second&hue=195&'+camQuery('side'))
  await page.evaluate(()=>window.__kiOrb.run())
  // The neighbour 9 m away, facing me (a duel at a usual distance).
  await K(page,()=>{const r=window.__kiOrb.lab.remotes[0];r.position.x=3.5;r.position.z=-8.3;r.yaw=Math.PI-Math.atan2(3.5,8.3)})
  const me=[0,1.2,-.55],foe=[3.3,1.2,-7.8],d=foe.map((x,i)=>x-me[i]),l=Math.hypot(...d)
  await K(page,dir=>{const k=window.__kiOrb;k.setAim(dir);k.grab.grab();k.grab.useStart()},d.map(x=>x/l))
  await wait(2600)
  // The neighbour fires at me from the second orb; I let go at the same moment.
  await K(page,()=>{const k=window.__kiOrb,o=[3.3,1.2,-7.8],t=[0,1.2,-.55],dd=t.map((x,i)=>x-o[i]),ll=Math.hypot(...dd);k.deliver('remote-a',{v:1,t:'fire',charge:1,c:195,origin:o,dir:dd.map(x=>x/ll)},'ki-orb-two');k.grab.useEnd()})
  await wait(700)
  let r=await R(page)
  check('duel: the two beams clash',r.clashes.length===1&&!r.clashes[0].result,r.clashes)
  // The neighbour mashes (6/s counted), I do not: I am pushed back.
  for(let i=0;i<5;i++){await K(page,()=>window.__kiOrb.deliver('remote-a',{v:1,t:'push',n:2},'ki-orb-two'));await wait(240)}
  const SIDE2=[[-6.5,2.6,-.5],[1.7,1.2,-4.6]],ME=[[.32,1.58,.08],[3.3,1.2,-7.8]]
  await at(page,SIDE2);await wait(60)
  let mine=(await FX(page))[0],theirs=(await FX(page,'ki-orb-two'))[0]
  check('duel: pushed back — my beam thin, frayed, rings coming back; theirs thick and pressing in',mine?.duel&&mine.duel.adv<-.2&&mine.duel.thick<.95&&mine.duel.fray>0&&mine.duel.back>.3&&theirs?.duel?.thick>1.05&&theirs.duel.dome>.3,{mine:mine?.duel,theirs:theirs?.duel})
  check('duel: close colours show no colour creep (shape only)',mine.invade===0,mine.invade)
  await shot(page,'duel-pushed-side')
  await at(page,ME);await wait(60);await shot(page,'duel-pushed-shooter')
  // Now I mash (six a second) and they stop: I come back, press in, and open to swallow.
  let best=null
  for(let i=0;i<22;i++){
   await pressReal(page,1,166)
   const f=(await FX(page))[0]
   if(f?.duel&&(!best||f.duel.share>best.duel.share))best=f
   if(f?.duel?.mouth>.5)break
  }
  check('duel: my presses push back to the far side, my head opens to swallow',best?.duel?.share>.72&&best.duel.mouth>0&&best.duel.dome>.9,best?.duel)
  await at(page,SIDE2);await wait(40);await shot(page,'duel-swallow-side')
  await at(page,ME);await wait(40);await shot(page,'duel-swallow-shooter')
  theirs=(await FX(page,'ki-orb-two'))[0]
  await at(page,[[3.82,1.58,-8.5],[0,1.2,-.55]]);await wait(40);await shot(page,'duel-swallow-loser')
  await wait(3500)
  r=await R(page)
  check('duel: it ends (a result)',r.clashes.length===0||!!r.clashes[0]?.result,r.clashes)
  await page.close()
 },
}
const want=process.argv.slice(2)
for(const [name,fn] of Object.entries(scenarios)){
 if(want.length&&!want.includes(name))continue
 try{await fn()}catch(e){check(`${name}: ran`,false,String(e?.stack??e))}
}
await browser.close()
const bad=Object.entries(results).filter(([,v])=>!v.ok)
console.log(`\n${Object.keys(results).length-bad.length}/${Object.keys(results).length} passed`,errors.length?`errors: ${errors.slice(0,5).join(' | ')}`:'')
writeFileSync(join(OUT,'results.json'),JSON.stringify({results,errors,shots},null,1))
