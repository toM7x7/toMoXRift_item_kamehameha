// Pose contact sheet on real avatars: hold (just grabbed) / left out / right out / finisher, from front, side,
// diagonally behind and a close view of the hands. For checking the pose on the lab's local VRMs (never committed,
// never published: the sheets stay in output/).
// Usage: node scripts/pose-sheet.mjs [A01|A02|A03|mannequin ...]   (dev server on 5349) → output/sheet-<id>-<state>.png
import {chromium} from 'playwright'
import {existsSync,mkdirSync} from 'node:fs'
import {join,resolve} from 'node:path'
const root=resolve(import.meta.dirname,'..'),out=join(root,'output');mkdirSync(out,{recursive:true})
const VRM=join(root,'..','..','lab','xrift-avatar-pose-control','vrm')
const BODIES={A01:join(VRM,'4dlavatar_002_20240228231555.vrm'),A02:join(VRM,'toMo001.vrm'),A03:join(VRM,'female004_20250310221401.vrm'),mannequin:join(root,'dev-assets','mannequin.glb')}
// --novfx hides the orbs, rings and bullets (to see the hands).
const NOVFX=process.argv.includes('--novfx')
const ids=process.argv.slice(2).filter(a=>!a.startsWith('--'));const list=ids.length?ids:['A01','A02','A03']
const VIEWS={front:[[0,1.35,-2.4],[0,1.1,0]],side:[[2.4,1.35,-.2],[0,1.1,-.2]],back:[[1.6,1.6,1.8],[0,1.1,-.3]],close:[[.55,1.35,-1.05],[0,1.1,-.2]]}
const exe=join(process.env.LOCALAPPDATA??'','ms-playwright','chromium-1243','chrome-win64','chrome.exe')
const browser=await chromium.launch({executablePath:existsSync(exe)?exe:undefined,args:['--mute-audio','--use-angle=d3d11','--ignore-gpu-blocklist','--enable-gpu']})
for(const id of list){
 const page=await browser.newPage({viewport:{width:420,height:420},deviceScaleFactor:1})
 await page.goto(`http://127.0.0.1:5349/?lab&vrm=${encodeURIComponent(BODIES[id])}&cam=0,1.35,-2.4,0,1.1,0`)
 await page.waitForFunction(()=>!!window.__volley?.report?.()&&window.__volleyBridge!==undefined,null,{timeout:60000});await page.waitForTimeout(2500)
 // Frame each body by its height (a 1.0 m chibi and a 1.75 m figure fill the same picture).
 const H=await page.evaluate(()=>{const V=window.__volley;let top=0;V.scene.traverse(o=>{if(o.isSkinnedMesh&&o.visible){o.computeBoundingBox();const b=o.boundingBox.clone().applyMatrix4(o.matrixWorld);if(b.max.y<4)top=Math.max(top,b.max.y)}});return top?top*.9:1.45})
 // A02 (toMo001) has no readable head and bounds that include its hair: framed by hand.
 const k=id==='A02'?.62:H/1.45,sc=([p,t])=>[p.map(x=>x*k),t.map(x=>x*k)]
 const shoot=async(state)=>{for(const [v,pt] of Object.entries(VIEWS)){const [p,t]=sc(pt);await page.evaluate(([p,t,nv])=>{const V=window.__volley;V.scene.traverse(o=>{if(o.name==='ki-volley-vfx')o.visible=!nv});V.view(p,t);V.step(0,1)},[p,t,NOVFX]);await page.screenshot({path:join(out,`sheet-${id}${NOVFX?'-bare':''}-${state}-${v}.png`)})}}
 // Grabbed, nothing fired yet: the ready pose over the host's own hold.
 await page.evaluate(()=>{const V=window.__volley;V.lab.remotes[0].position.x=60;V.grab.grab();V.freeze();V.setAim([0,-.02,-1]);V.step(1/60,48)})
 await shoot('hold')
 const D=1/240
 // The first shot blends in from the stance; 'left' / 'right' are the third and fourth (fully in).
 await page.evaluate(D=>{const V=window.__volley;V.press('left');V.step(D,25)},D);await shoot('first')
 await page.evaluate(D=>{const V=window.__volley;V.step(D,57);V.press('right');V.step(D,82);V.press('left');V.step(D,25)},D);await shoot('left')
 await page.evaluate(D=>{const V=window.__volley;V.step(D,57);V.press('right');V.step(D,25)},D);await shoot('right')
 // Six more on the beat, then both hands at once: the finisher at its peak.
 const info=await page.evaluate(D=>{const V=window.__volley;let h='left';for(let i=0;i<4;i++){V.step(D,58);V.press(h);h=h==='left'?'right':'left'}V.step(D,70);V.press('left');V.press('right');V.step(D,60);return V.report().last},D)
 await shoot('finish')
 console.log(id,JSON.stringify(info),JSON.stringify(await page.evaluate(()=>window.__volleyBridge.debug().map(b=>({rig:b.rig,valid:b.valid})))))
 await page.close()
}
await browser.close()
