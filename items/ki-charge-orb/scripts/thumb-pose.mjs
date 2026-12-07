// 512×512 Marketplace thumbnail with the original wooden mannequin (dev-assets/mannequin.glb,
// built by blender/build_mannequin.py) posed by the real bridge, beam just out.
// Usage: KI_THUMB=1 node scripts/thumb-pose.mjs   (dev server on 5285)
import {chromium} from 'playwright'
import {copyFileSync,existsSync,mkdirSync} from 'node:fs'
import {join,resolve} from 'node:path'
const root=resolve(import.meta.dirname,'..'),out=join(root,'output','pose');mkdirSync(out,{recursive:true})
const exe=join(process.env.LOCALAPPDATA??'','ms-playwright','chromium-1243','chrome-win64','chrome.exe')
const browser=await chromium.launch({executablePath:existsSync(exe)?exe:undefined,args:['--use-angle=d3d11','--mute-audio','--ignore-gpu-blocklist','--enable-gpu']})
const page=await browser.newPage({viewport:{width:512,height:512},deviceScaleFactor:2})
const cam=process.env.KI_CAM??'-1.55,1.05,-2.55,0.25,1.05,-0.55'
await page.goto(`http://127.0.0.1:5285/?lab&vrm=${encodeURIComponent(join(root,'dev-assets','mannequin.glb'))}&cam=${cam}`)
await page.waitForFunction(()=>!!window.__kiOrb?.report?.(),null,{timeout:60000})
await page.waitForFunction(()=>window.__kiPoseBridge!==undefined,null,{timeout:60000});await page.waitForTimeout(1500)
const k=(fn,...a)=>page.evaluate(fn,...a)
await k(()=>{const o=window.__kiOrb;o.freeze();o.setAim([-.35,.03,-1]);o.grab.grab()})
await k(()=>window.__kiOrb.advance(.2));await k(()=>window.__kiOrb.grab.useStart())
for(const dt of [.5,.5,.8,.8])await k(d=>window.__kiOrb.advance(d),dt)
await k(()=>window.__kiOrb.grab.useEnd())
await k(t=>window.__kiOrb.advance(t),Number(process.env.KI_T??.42));await page.waitForTimeout(400)
const file=join(out,'thumb.png');await page.screenshot({path:file})
console.log('bridge',JSON.stringify(await k(()=>window.__kiPoseBridge.debug().map(b=>({rig:b.rig,valid:b.valid})))))
if(process.env.KI_THUMB==='1'){copyFileSync(file,join(root,'public','thumbnail.png'));console.log('→ public/thumbnail.png')}
await browser.close()
