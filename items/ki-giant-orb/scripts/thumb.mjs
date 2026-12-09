// 512×512 Marketplace thumbnail: the original wooden mannequin (dev-assets/mannequin.glb) posed by the real bridge,
// charging with the ball over its raised finger. Real lab render, no paint-over.
// Usage: HOLD=3 CAM=3.2,0.9,7.4,0,3.6,0 node scripts/thumb.mjs [--save]   (dev server on 5351; these values made public/thumbnail.png on 2026-12-09; the first one was HOLD=4.2 CAM=11,0.6,21,0,8.3,0)
import {chromium} from 'playwright'
import {copyFileSync,existsSync,mkdirSync} from 'node:fs'
import {join,resolve} from 'node:path'
const root=resolve(import.meta.dirname,'..'),out=join(root,'output');mkdirSync(out,{recursive:true})
const exe=join(process.env.LOCALAPPDATA??'','ms-playwright','chromium-1243','chrome-win64','chrome.exe')
const browser=await chromium.launch({executablePath:existsSync(exe)?exe:undefined,args:['--use-angle=d3d11','--mute-audio','--ignore-gpu-blocklist','--enable-gpu']})
const page=await browser.newPage({viewport:{width:512,height:512},deviceScaleFactor:1})
const cam=process.env.CAM??'3.2,0.6,4.2,0,5.2,-1'
await page.goto(`http://127.0.0.1:5351/?lab&vrm=${encodeURIComponent(join(root,'dev-assets','mannequin.glb'))}&cam=${cam}`)
await page.waitForFunction(()=>!!window.__giant?.report?.(),null,{timeout:60000});await page.waitForTimeout(2500)
const hold=Number(process.env.HOLD??4)
const info=await page.evaluate(([hold])=>{
 const G=window.__giant
 for(const r of G.lab.remotes??[]){r.position.x=0;r.position.y=-300;r.position.z=0}
 G.grab.grab();G.freeze();G.step(1/60,30)
 G.press();G.step(1/60,Math.round(hold*60))
 return G.report()
},[hold])
await page.waitForTimeout(400)
const file=join(out,'thumb.png');await page.screenshot({path:file})
console.log(JSON.stringify(info).slice(0,600))
if(process.argv.includes('--save')){mkdirSync(join(root,'public'),{recursive:true});copyFileSync(file,join(root,'public','thumbnail.png'));console.log('→ public/thumbnail.png')}
await browser.close()
