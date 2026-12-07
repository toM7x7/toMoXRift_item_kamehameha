// Real pose bridge on a local VRM standing in for the host avatar (dev lab page, GPU Chrome).
// Usage: node scripts/pose-capture.mjs <vrm path> [tag] [--remote <vrm path>]
// Writes PNGs + bridge diagnostics to output/pose/ (gitignored). VRMs are read via /@fs/ only.
import {chromium} from 'playwright'
import {mkdirSync,writeFileSync,existsSync} from 'node:fs'
import {join,resolve} from 'node:path'

const args=process.argv.slice(2),vrm=resolve(args[0]),tag=args[1]&&!args[1].startsWith('--')?args[1]:'pose'
const remoteIdx=args.indexOf('--remote'),remote=remoteIdx>=0?resolve(args[remoteIdx+1]):null
const out=join(import.meta.dirname,'..','output','pose');mkdirSync(out,{recursive:true})
const exe=join(process.env.LOCALAPPDATA??'','ms-playwright','chromium-1243','chrome-win64','chrome.exe')
const browser=await chromium.launch({executablePath:existsSync(exe)?exe:undefined,args:['--use-angle=d3d11','--mute-audio','--ignore-gpu-blocklist','--enable-gpu']})
const page=await browser.newPage({viewport:{width:1100,height:900}})
const errors=[];page.on('pageerror',e=>errors.push(String(e)));page.on('console',m=>{if(m.type()==='error'||m.type()==='warning')errors.push(m.type()+': '+m.text())})
const q=new URLSearchParams({lab:'',vrm,cam:process.env.KI_CAM??'2.3,1.45,-1.2,-0.1,0.95,-0.9'});if(remote)q.set('vrm2',remote);if(process.env.KI_EYE)q.set('eye',process.env.KI_EYE)
await page.goto('http://127.0.0.1:5285/?'+q.toString().replace('lab=&','lab&'))
await page.waitForFunction(()=>!!window.__kiOrb?.report?.(),null,{timeout:60000})
await page.waitForFunction(()=>{let n=0;window.__kiOrb.scene.traverse(o=>{if(o.isSkinnedMesh&&/dev-vrm/.test(o.parent?.name??'')||o.name?.startsWith?.('dev-vrm'))n++});return n>0},null,{timeout:60000})
await page.waitForTimeout(800)
const k=(fn,...a)=>page.evaluate(fn,...a)
await k(()=>{window.__kiOrb.freeze();window.__kiOrb.setAim([0,0,-1]);window.__kiOrb.grab.grab()})
await k(()=>window.__kiOrb.advance(.2))
await k(()=>window.__kiOrb.grab.useStart())
const log=[]
const shot=async(name,dt)=>{
 if(dt)await k(d=>window.__kiOrb.advance(d),dt)
 await page.waitForTimeout(260)
 const info=await k(()=>({report:window.__kiOrb.report(),bridge:window.__kiPoseBridge?.debug?.()}))
 log.push({name,phase:info.report?.phase??info.report?.owner?.phase,bridge:info.bridge})
 await page.screenshot({path:join(out,`${tag}-${name}.png`)})
 console.log(name.padEnd(12),JSON.stringify(info.bridge?.map(b=>({rig:b.rig,valid:b.valid,w:b.weight&&+b.weight.toFixed(2),shift:b.pairShiftMm&&Math.round(b.pairShiftMm),reach:b.reach&&Object.values(b.reach).map(v=>v==null?null:+v.toFixed(1)),err:b.error}))))
}
await shot('gather',.3)
await shot('join',.15)
await shot('charge-mid',.9)
await shot('charge-full',1.6)
await k(()=>window.__kiOrb.grab.useEnd())
await shot('thrust',.1)
await shot('beam',.35)
await shot('beam-late',.9)
await shot('follow',1.0)
await shot('recover',.6)
writeFileSync(join(out,`${tag}-log.json`),JSON.stringify({log,errors},null,1))
if(errors.length)console.log('console:',errors.slice(0,8))
await browser.close()
