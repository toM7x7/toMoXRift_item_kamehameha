// The resting orb (placed, nobody holding it): a close and a room-scale view, a few frames apart.
// Usage: node scripts/idle-shot.mjs [name]   (dev server on 5351) → output/idle-<name>.png (2×3 sheet)
import {chromium} from 'playwright'
import {existsSync,mkdirSync} from 'node:fs'
import {join,resolve} from 'node:path'
const root=resolve(import.meta.dirname,'..'),out=join(root,'output');mkdirSync(out,{recursive:true})
const name=process.argv[2]??'now'
const exe=join(process.env.LOCALAPPDATA??'','ms-playwright','chromium-1243','chrome-win64','chrome.exe')
const browser=await chromium.launch({executablePath:existsSync(exe)?exe:undefined,args:['--use-angle=d3d11','--mute-audio','--ignore-gpu-blocklist','--enable-gpu']})
const O=[1.2,1.1,-1.2]
const views={close:[O[0]+.55,O[1]+.12,O[2]+.75,...O],room:[O[0]+1.6,1.45,O[2]+2.6,O[0]-.2,1,O[2]]}
const shots=[]
for(const [k,v] of Object.entries(views)){
 const page=await browser.newPage({viewport:{width:384,height:384},deviceScaleFactor:1})
 await page.goto(`http://127.0.0.1:5351/?lab&cam=${v.map(x=>x.toFixed(3)).join(',')}`)
 await page.waitForFunction(()=>!!window.__giant?.report?.(),null,{timeout:90000});await page.waitForTimeout(1800)
 for(let i=0;i<3;i++){const f=join(out,`idle-${name}-${k}-${i}.png`);await page.screenshot({path:f});shots.push(f);await page.waitForTimeout(370)}
 await page.close()
}
await browser.close()
console.log(shots.join('\n'))
