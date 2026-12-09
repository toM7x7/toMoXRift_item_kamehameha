// 512×512 Marketplace thumbnail (v9): a shootout. Two wooden mannequins (dev-assets/mannequin.glb, posed by the real
// bridge) fire volleys at each other; the bullets meet at the clash point between them. From diagonally behind the
// near shooter (docs/design.md §4: thumbnail composition).
// Usage: RIV=.14 FOE_Z=-6 SHOTS=16 CAM=3.1,1.6,2.0,-0.6,1.15,-3.0 node scripts/thumb-clash.mjs [--save]   (dev server on 5349; these values made public/thumbnail.png in v9)
import {chromium} from 'playwright'
import {copyFileSync,existsSync,mkdirSync} from 'node:fs'
import {join,resolve} from 'node:path'
const root=resolve(import.meta.dirname,'..'),out=join(root,'output');mkdirSync(out,{recursive:true})
const exe=join(process.env.LOCALAPPDATA??'','ms-playwright','chromium-1243','chrome-win64','chrome.exe')
const browser=await chromium.launch({executablePath:existsSync(exe)?exe:undefined,args:['--mute-audio','--use-angle=d3d11','--ignore-gpu-blocklist','--enable-gpu']})
const page=await browser.newPage({viewport:{width:512,height:512},deviceScaleFactor:1})
const cam=process.env.CAM??'-2.4,1.75,2.3,0.5,1.25,-3.6',man=encodeURIComponent(join(root,'dev-assets','mannequin.glb'))
await page.goto(`http://127.0.0.1:5349/?lab&vrm=${man}&vrm2=${man}&cam=${cam}`)
await page.waitForFunction(()=>!!window.__volley?.report?.(),null,{timeout:60000})
await page.waitForFunction(()=>window.__volleyBridge!==undefined,null,{timeout:60000});await page.waitForTimeout(2500)
const FOE_Z=Number(process.env.FOE_Z??-7.5),SHOTS=Number(process.env.SHOTS??22),AFTER=Number(process.env.AFTER??.1)
const info=await page.evaluate(([FOE_Z,SHOTS,AFTER,RIV,RPOW])=>{
 const V=window.__volley,I=[.34,.27,.21,.16],tier=c=>c>=20?3:c>=10?2:c>=4?1:0,R=V.lab.remotes[0]
 R.position={x:0,y:0,z:FOE_Z};R.yaw=Math.PI
 V.grab.grab();V.grab.remoteHold('remote-a');V.deliver('remote-a',{v:1,t:'hold',on:true})
 V.freeze();V.setAim([0,-.015,-1]);V.step(1/60,40)
 // The opponent: justs at tier 3 pace, alternating hands, aimed at me.
 let rseq=9000,rnext=0,t=0,h='left'
 const remote=()=>{const L=rseq%2===0;V.deliver('remote-a',{v:1,t:'shot',hand:L?'left':'right',grade:'just',combo:14+(rseq-9000),power:RPOW,origin:[L?.2:-.2,1.25,FOE_Z+.38],target:[0,1.3,8],seq:++rseq})}
 const run=dt=>{const n=Math.round(dt*240);for(let k=0;k<n;k++){if(t>=rnext){remote();rnext=t+RIV}V.step(1/240,1);t+=1/240}}
 for(let i=0;i<SHOTS;i++){const c=V.report().last?.combo??0;V.press(h);h=h==='left'?'right':'left';run(i===SHOTS-1?AFTER:I[tier(c+1)])}
 const r=V.report();return {combo:r.last?.combo,clashes:r.clashes,bullets:r.bullets?.length}
},[FOE_Z,SHOTS,AFTER,Number(process.env.RIV??.16),Number(process.env.RPOW??1.4)])
await page.waitForTimeout(300)
const file=join(out,'thumb-clash.png');await page.screenshot({path:file})
console.log(JSON.stringify(info))
if(process.argv.includes('--save')){copyFileSync(file,join(root,'public','thumbnail.png'));console.log('→ public/thumbnail.png')}
await browser.close()
