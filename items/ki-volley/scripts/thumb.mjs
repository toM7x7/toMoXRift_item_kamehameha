// 512×512 Marketplace thumbnail: the original wooden mannequin (copied from items/ki-charge-orb/dev-assets) posed by
// the real bridge, mid-volley at full tier, from diagonally behind (docs/design.md §4: thumbnail composition).
// Usage: LAND=0.2,0.3,-7.5 CAM=3,1.6,2.2,0.0,0.95,-2.3 AFTER=6 node scripts/thumb.mjs [--save]   (dev server on 5349; these values made public/thumbnail.png)
import {chromium} from 'playwright'
import {copyFileSync,existsSync,mkdirSync} from 'node:fs'
import {join,resolve} from 'node:path'
const root=resolve(import.meta.dirname,'..'),out=join(root,'output');mkdirSync(out,{recursive:true})
const exe=join(process.env.LOCALAPPDATA??'','ms-playwright','chromium-1243','chrome-win64','chrome.exe')
const browser=await chromium.launch({executablePath:existsSync(exe)?exe:undefined,args:['--mute-audio','--use-angle=d3d11','--ignore-gpu-blocklist','--enable-gpu']})
const page=await browser.newPage({viewport:{width:512,height:512},deviceScaleFactor:1})
const cam=process.env.CAM??'1.25,1.55,1.5,-0.35,1.05,-7'
await page.goto(`http://127.0.0.1:5349/?lab&vrm=${encodeURIComponent(join(root,'dev-assets','mannequin.glb'))}&cam=${cam}`)
await page.waitForFunction(()=>!!window.__volley?.report?.(),null,{timeout:60000})
await page.waitForFunction(()=>window.__volleyBridge!==undefined,null,{timeout:60000});await page.waitForTimeout(2000)
// The aim ray starts at the camera (as in the host's third person): LAND=x,y,z aims it at that ground point.
const land=process.env.LAND?.split(',').map(Number),cp=cam.split(',').map(Number)
const aimDir=land?JSON.stringify([land[0]-cp[0],land[1]-cp[1],land[2]-cp[2]]):process.env.AIM
const shots=Number(process.env.SHOTS??24),after=Number(process.env.AFTER??3)
const info=await page.evaluate(([shots,after,AIM])=>{
 const V=window.__volley,I=[.34,.27,.21,.16],tier=c=>c>=20?3:c>=10?2:c>=4?1:0
 V.lab.remotes[0].position.x=60;V.grab.grab();V.freeze();V.setAim(JSON.parse(AIM));V.step(1/60,30)
 let h='left'
 for(let i=0;i<shots;i++){const c=V.report().last?.combo??0;V.press(h);h=h==='left'?'right':'left';const n=Math.round(I[tier(c+1)]*240);V.step(1/240,i===shots-1?Math.round(after*4):n)}
 return {last:V.report().last,pose:window.__volleyBridge.debug().map(b=>({rig:b.rig,valid:b.valid,ext:b.ext}))}
},[shots,after,aimDir??'[0,-0.02,-1]'])
await page.waitForTimeout(300)
const file=join(out,'thumb.png');await page.screenshot({path:file})
console.log(JSON.stringify(info))
if(process.argv.includes('--save')){mkdirSync(join(root,'public'),{recursive:true});copyFileSync(file,join(root,'public','thumbnail.png'));console.log('→ public/thumbnail.png')}
await browser.close()
