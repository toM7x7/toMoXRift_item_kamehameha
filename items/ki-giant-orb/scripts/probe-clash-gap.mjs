// How far apart do the clash effect, the beam's tip and the ball look during a push struggle? (?lab&kame)
// The kamehameha shooter (lab remote-a) turns the beam sideways at STEER deg/s while the giant orb holds it.
// Prints per 0.1 s: held, slip = this screen lets the beam pass (it has slid off), fx = clash point's distance off the ball surface, axis = clash point's distance off the
// beam's line, tip = the beam tip's distance off the ball surface.
// Usage: STEER=0|8|20 node scripts/probe-clash-gap.mjs   (dev server on 5351)
import {chromium} from 'playwright'
import {existsSync} from 'node:fs'
import {join,resolve} from 'node:path'
const root=resolve(import.meta.dirname,'..')
const exe=join(process.env.LOCALAPPDATA??'','ms-playwright','chromium-1243','chrome-win64','chrome.exe')
const browser=await chromium.launch({executablePath:existsSync(exe)?exe:undefined,args:['--use-angle=d3d11','--mute-audio']})
const page=await browser.newPage({viewport:{width:480,height:360}})
page.on('console',m=>{if(m.type()==='error')console.error('[page]',m.text())})
await page.goto(`http://127.0.0.1:5351/?lab&kame&cam=5,4.5,9,0,4,-12`)
await page.waitForFunction(()=>!!window.__giant?.report?.()&&!!window.__giant?.kame?.(),null,{timeout:90000});await page.waitForTimeout(2000)
const STEER=Number(process.env.STEER??0),HELD=Number(process.env.HELD??3),PUSH=Number(process.env.PUSH??1)
const rows=await page.evaluate(async([STEER,HELD,PUSH])=>{
 const G=window.__giant,K_CH='ki-orb:v1:kame-one',sleep=ms=>new Promise(r=>setTimeout(r,ms))
 const both=(dt,n=1)=>{for(let i=0;i<n;i++){G.kame()?.clock.advance(dt);G.step(dt)}}
 G.grab.grab();await sleep(300)
 const gk=G.find(),K=G.kame();gk.clock.freeze();K.clock.freeze()
 G.grab.useStart();both(.05,Math.round(HELD/.05));G.grab.useEnd();both(.05,12)
 const b=gk.book.get('local-dev').ball
 const origin=[b.pos[0]+14,b.pos[1],b.pos[2]+2];let d=b.pos.map((x,i)=>x-origin[i]);const l=Math.hypot(...d);d=d.map(x=>x/l)
 G.deliverTo(K_CH,'remote-a',{v:1,t:'fire',charge:1,origin,dir:d,c:200})
 for(let i=0;i<200&&!b.held;i++)both(.025)
 if(!b.held)return [{error:'not caught'}]
 if(PUSH)G.grab.useStart()
 const out=[];let t=0,yaw=0,aimAt=-1
 const sub=(a,c)=>a.map((x,i)=>x-c[i]),dot=(a,c)=>a[0]*c[0]+a[1]*c[1]+a[2]*c[2],len=a=>Math.hypot(...a)
 while(t<5.5&&b.held&&!b.result){
  yaw+=STEER*Math.PI/180*.025
  if(STEER&&t-aimAt>=.1){aimAt=t;const c=Math.cos(yaw),s=Math.sin(yaw);G.deliverTo(K_CH,'remote-a',{v:1,t:'aim',dir:[d[0]*c-d[2]*s,d[1],d[0]*s+d[2]*c]});await sleep(20)}
  both(.025);t+=.025
  if(Math.round(t*40)%4)continue
  const beam=G.kiLink().find(r=>r.kind==='beam');const C=b.contact
  if(!beam||!C){out.push({t:+t.toFixed(2),held:b.held,beam:!!beam});continue}
  const fx=len(sub(C,b.pos))-b.radius
  const w=sub(C,beam.pos),along=dot(w,beam.dir),axis=len(sub(w,beam.dir.map(x=>x*along)))
  const tip=beam.pos.map((x,i)=>x+beam.dir[i]*beam.len),tipGap=len(sub(tip,b.pos))-b.radius
  // where the beam's line really meets the ball (null: it passes by)
  const o=sub(beam.pos,b.pos),bb=dot(o,beam.dir),cc=dot(o,o)-b.radius*b.radius,disc=bb*bb-cc
  out.push({t:+t.toFixed(2),held:b.held,by:beam&&G.kiLink().some(r=>r.kind==='ball'&&r.by),r:+b.radius.toFixed(2),br:+beam.radius.toFixed(2),fx:+fx.toFixed(2),axis:+axis.toFixed(2),tip:+tipGap.toFixed(2),lineHitsBall:disc>=0,yawDeg:+(yaw*180/Math.PI).toFixed(1)})
 }
 out.push({end:true,t:+t.toFixed(2),held:b.held,result:b.result})
 return out
},[STEER,HELD,PUSH])
for(const r of rows)console.log(JSON.stringify(r))
await browser.close()
