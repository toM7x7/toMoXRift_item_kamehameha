// 512×512 thumbnail of the clash: the giant orb held over the mannequin's finger, a kamehameha beam
// from the side stopping it, mid push struggle. Real lab render (?lab&kame), no paint-over.
// Usage: SHOT=giant|kame node scripts/thumb-clash.mjs [--save]   (dev server on 5351; kamehameha lab build in
//   ../ki-charge-orb/output/lab-remote via `npx vite build --mode lab` there)
//   The 2026-12-09 thumbnails: SHOT=giant node scripts/thumb-clash.mjs --save
//                              SHOT=kame SHOOTER=1 SCAM=6,-1.6,1.7,-1,-0.5 node scripts/thumb-clash.mjs --save
//   SHOT=giant → public/thumbnail.png here; SHOT=kame → ../ki-charge-orb/public/thumbnail.png
//   CAM=px,py,pz,tx,ty,tz overrides the camera, relative to the contact point. SIDE = beam origin's distance
//   beyond the ball's surface.
import {chromium} from 'playwright'
import {copyFileSync,existsSync,mkdirSync} from 'node:fs'
import {join,resolve} from 'node:path'
const root=resolve(import.meta.dirname,'..'),out=join(root,'output');mkdirSync(out,{recursive:true})
const shot=process.env.SHOT??'giant'
const exe=join(process.env.LOCALAPPDATA??'','ms-playwright','chromium-1243','chrome-win64','chrome.exe')
const browser=await chromium.launch({executablePath:existsSync(exe)?exe:undefined,args:['--use-angle=d3d11','--mute-audio','--ignore-gpu-blocklist','--enable-gpu']})
const page=await browser.newPage({viewport:{width:512,height:512},deviceScaleFactor:1})
page.on('console',m=>{if(m.type()==='error')console.error('[page]',m.text())})
// SHOOTER=1: the lab's other player (mannequin) stands where the beam starts and fires it from the hands
const SHOOTER=process.env.SHOOTER==='1'
const man=encodeURIComponent(join(root,'dev-assets','mannequin.glb'))
await page.goto(`http://127.0.0.1:5351/?lab&kame&vrm=${man}&cam=5,4.5,9,0,4,-12${SHOOTER?`&vrm2=${man}`:''}`)
await page.waitForFunction(()=>!!window.__giant?.report?.()&&!!window.__giant?.kame?.(),null,{timeout:90000});await page.waitForTimeout(2500)
const CHARGE=Number(process.env.CHARGE??1),HELD=Number(process.env.HELD??3),SIDE=Number(process.env.SIDE??14),HOLD_S=Number(process.env.HOLD_S??1.4),LEAD_MPS=Number(process.env.LEAD_MPS??40),HANDS_Y=Number(process.env.HANDS_Y??1.25)
const info=await page.evaluate(async([CHARGE,HELD,SIDE,HOLD_S,LEAD_MPS,SHOOTER,HANDS_Y])=>{
 const G=window.__giant
 const ra=G.lab.remotes?.[0];if(!SHOOTER)for(const r of G.lab.remotes??[]){r.position.y=-300}
 const K_CH='ki-orb:v1:kame-one'
 const both=(dt,n=1)=>{for(let i=0;i<n;i++){G.kame()?.clock.advance(dt);G.step(dt)}}
 G.grab.grab();await new Promise(r=>setTimeout(r,300))
 const gk=G.find(),K=G.kame();gk.clock.freeze();K.clock.freeze()
 if(SHOOTER){G.deliverTo(K_CH,'remote-a',{v:1,t:'charge',c:200});G.deliverTo(K_CH,'remote-a',{v:1,t:'hold',on:true,c:200})}
 G.grab.useStart();both(.05,Math.round(HELD/.05));G.grab.useEnd();both(.05,12)
 const b=gk.book.get('local-dev').ball
 const rad=b.r??b.radius??0,p0=[...b.pos];both(.05);const v=b.pos.map((x,i)=>(x-p0[i])/.05)
 // aim where the ball will be when the beam head gets there (head ~LEAD_MPS)
 let aim=[...b.pos];for(let k=0;k<3;k++){const o=[aim[0]+SIDE+rad,aim[1],aim[2]+2],lead=Math.hypot(...aim.map((x,i)=>x-o[i]))/LEAD_MPS;aim=b.pos.map((x,i)=>x+v[i]*lead)}
 const origin=[aim[0]+SIDE+rad,SHOOTER?HANDS_Y:aim[1],aim[2]+2];const d=aim.map((x,i)=>x-origin[i]);const l=Math.hypot(...d),dir=d.map(x=>x/l)
 if(SHOOTER&&ra){const h=Math.hypot(dir[0],dir[2]);ra.position.x=origin[0]-dir[0]/h*.45;ra.position.y=0;ra.position.z=origin[2]-dir[2]/h*.45;ra.yaw=Math.atan2(-dir[0],-dir[2])
  G.deliverTo(K_CH,'remote-a',{v:1,t:'aim',dir})}
 G.deliverTo(K_CH,'remote-a',{v:1,t:'fire',charge:CHARGE,origin,dir,c:200})
 let t=0,pressing=false,mashAt=-1
 for(let i=0;i<14/.025;i++){
  if(b.held&&!pressing){G.grab.useStart();pressing=true}
  if(b.held&&t-mashAt>=.12){G.deliverTo('ki-orb:v1:kame-one','remote-a',{v:1,t:'push',n:1});mashAt=t;await new Promise(r=>setTimeout(r,30))}
  if(b.held&&gk.clock.now()-b.heldAt>HOLD_S)break
  both(.025);t+=.025
 }
 window.__thumb={b,origin}
 return {t,held:b.held,res:b.result,contact:b.contact,pos:b.pos,origin,r:b.r??b.radius}
},[CHARGE,HELD,SIDE,HOLD_S,LEAD_MPS,SHOOTER,HANDS_Y])
console.log(JSON.stringify(info))
const DEF={giant:'-7,-4,11,-1,-1.5,0',kame:'9,-2,-6,-4,0.5,1'}
const cam=(process.env.CAM??DEF[shot]).split(',').map(Number)
// SCAM=back,side,up[,tside,tup]: camera behind the shooter (beam origin), looking at the contact
const SCAM=process.env.SCAM?process.env.SCAM.split(',').map(Number):null
await page.evaluate(([cam,SCAM])=>{const G=window.__giant,{b}=window.__thumb,c=b.contact||b.pos
 if(SCAM){const o=window.__thumb.origin,d=[c[0]-o[0],0,c[2]-o[2]],h=Math.hypot(d[0],d[2]),f=[d[0]/h,0,d[2]/h],side=[-f[2],0,f[0]]
  G.view([o[0]-f[0]*SCAM[0]+side[0]*SCAM[1],SCAM[2],o[2]-f[2]*SCAM[0]+side[2]*SCAM[1]],[c[0]+(SCAM[3]??0)*side[0],c[1]+(SCAM[4]??0),c[2]+(SCAM[3]??0)*side[2]])}
 else G.view([c[0]+cam[0],c[1]+cam[1],c[2]+cam[2]],[c[0]+cam[3],c[1]+cam[4],c[2]+cam[5]]);G.kame()?.clock.advance(.0001);G.step(.0001)},[cam,SCAM])
await page.waitForTimeout(500)
const file=join(out,`thumb-clash-${shot}.png`);await page.screenshot({path:file})
console.log('→',file)
if(process.argv.includes('--save')){
 const dst=shot==='kame'?join(root,'..','ki-charge-orb','public','thumbnail.png'):join(root,'public','thumbnail.png')
 copyFileSync(file,dst);console.log('→',dst)
}
await browser.close()
