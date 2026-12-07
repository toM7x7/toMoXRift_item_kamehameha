// How heavy is the item per frame? Lab page, GPU Chrome, dev server on 5285 (KI_BASE to override).
// Per state (rest / held / charging / full charge / beam / remote charging with a posed VRM) it reports:
//   script ms per frame (CDP ScriptDuration: all JS, the lab scene included), draw calls, triangles,
//   JS heap growth per frame between GCs (allocation pressure), and the item's own time (window.__kiPerf when present).
//   node scripts/profile.mjs [--vrm <path>] [--seconds 3] [--tag before]
// Results: output/profile/<tag>.json. Compare runs on the same machine only.
import {chromium} from 'playwright'
import {mkdirSync,writeFileSync,existsSync} from 'node:fs'
import {join,resolve} from 'node:path'
const args=process.argv.slice(2),opt=(k,d)=>{const i=args.indexOf('--'+k);return i<0?d:args[i+1]}
const vrm=opt('vrm',null),seconds=Number(opt('seconds',3)),tag=opt('tag','run')
const BASE=process.env.KI_BASE??'http://127.0.0.1:5285/'
const out=join(import.meta.dirname,'..','output','profile');mkdirSync(out,{recursive:true})
const exe=join(process.env.LOCALAPPDATA??'','ms-playwright','chromium-1243','chrome-win64','chrome.exe')
const browser=await chromium.launch({executablePath:existsSync(exe)?exe:undefined,args:['--use-angle=d3d11','--mute-audio','--ignore-gpu-blocklist','--enable-gpu','--js-flags=--expose-gc']})
const page=await browser.newPage({viewport:{width:1280,height:800}})
const errors=[];page.on('pageerror',e=>errors.push(String(e)))
const q=new URLSearchParams({lab:'',cam:'1.55,2.05,2.4,-0.1,1.1,-1.3'});if(vrm){q.set('vrm',resolve(vrm));q.set('vrm2',resolve(vrm))}
await page.goto(BASE+'?'+q.toString().replace('lab=&','lab&'))
await page.waitForFunction(()=>!!window.__kiOrb?.report?.(),null,{timeout:60000})
await page.waitForTimeout(vrm?4000:1500)
const cdp=await page.context().newCDPSession(page);await cdp.send('Performance.enable')
const metrics=async()=>Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]))
const K=(fn,a)=>page.evaluate(fn,a)
async function sample(name,setup,keep){
 if(setup)await K(setup)
 await page.waitForTimeout(250)
 await K(()=>{window.gc?.();const g=window.__kiOrb.gl;g.info.autoReset=true;window.__prof={frames:0,calls:0,tris:0,heap0:performance.memory?.usedJSHeapSize??0,grow:0,last:performance.memory?.usedJSHeapSize??0,stop:false}
  const tick=()=>{const p=window.__prof;if(p.stop)return;p.frames++;p.calls+=g.info.render.calls;p.tris+=g.info.render.triangles
   const h=performance.memory?.usedJSHeapSize??0;if(h>p.last)p.grow+=h-p.last;p.last=h;requestAnimationFrame(tick)}
  requestAnimationFrame(tick)})
 const m0=await metrics(),t0=Date.now()
 const end=t0+seconds*1000
 while(Date.now()<end){if(keep)await K(keep);await page.waitForTimeout(keep?200:seconds*1000)}
 const m1=await metrics()
 const p=await K(()=>{const p=window.__prof;p.stop=true;return {...p,perf:window.__kiPerf?.take?.()??null}})
 const r={state:name,frames:p.frames,fps:+(p.frames/((Date.now()-t0)/1000)).toFixed(1),scriptMsPerFrame:+((m1.ScriptDuration-m0.ScriptDuration)*1000/p.frames).toFixed(3),taskMsPerFrame:+((m1.TaskDuration-m0.TaskDuration)*1000/p.frames).toFixed(3),
  calls:+(p.calls/p.frames).toFixed(1),triangles:Math.round(p.tris/p.frames),heapKBPerFrame:+(p.grow/1024/p.frames).toFixed(1),item:p.perf}
 console.log(JSON.stringify(r));return r
}
const rows=[]
rows.push(await sample('rest'))
rows.push(await sample('held',()=>{window.__kiOrb.grab.grab()}))
// Keep charging at full: restart the charge before the 12 s auto release.
rows.push(await sample('charging (0→full)',()=>{window.__kiOrb.grab.useStart()}))
rows.push(await sample('full charge'))
rows.push(await sample('beam + recover',()=>{window.__kiOrb.setAim([0,0,-1]);window.__kiOrb.grab.useEnd()}))
await K(()=>window.__kiOrb.grab.release());await page.waitForTimeout(1500)
rows.push(await sample('remote charging',()=>{window.__kiOrb.deliver('remote-a',{v:1,t:'charge'})}))
rows.push(await sample('remote beam',()=>{window.__kiOrb.deliver('remote-a',{v:1,t:'fire',charge:1,origin:[1.65,1.2,-3.2],dir:[-1,0,0]})}))
const info=await K(()=>{const g=window.__kiOrb.gl;return {programs:g.info.programs?.length??null,geometries:g.info.memory.geometries,textures:g.info.memory.textures,bridge:window.__kiPoseBridge?.debug?.()?.map(b=>({rig:b.rig,valid:b.valid,read:b.read}))??null}})
writeFileSync(join(out,tag+'.json'),JSON.stringify({tag,vrm:!!vrm,seconds,rows,info,errors},null,1))
console.log('info',JSON.stringify(info),errors.length?errors.slice(0,3):'')
await browser.close()
