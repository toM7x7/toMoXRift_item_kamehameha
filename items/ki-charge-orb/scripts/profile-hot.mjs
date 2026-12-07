// Where the time and the allocations go while charging (full charge, own avatar posed) and during a beam.
// CPU: CDP Profiler self time by function. Memory: CDP sampling heap profiler by function.
//   node scripts/profile-hot.mjs --vrm <path> [--state charge|beam|rest] [--seconds 4]
import {chromium} from 'playwright'
import {existsSync} from 'node:fs'
import {join,resolve} from 'node:path'
const args=process.argv.slice(2),opt=(k,d)=>{const i=args.indexOf('--'+k);return i<0?d:args[i+1]}
const vrm=opt('vrm',null),seconds=Number(opt('seconds',4)),state=opt('state','charge')
const BASE=process.env.KI_BASE??'http://127.0.0.1:5285/'
const exe=join(process.env.LOCALAPPDATA??'','ms-playwright','chromium-1243','chrome-win64','chrome.exe')
const browser=await chromium.launch({executablePath:existsSync(exe)?exe:undefined,args:['--use-angle=d3d11','--mute-audio','--ignore-gpu-blocklist','--enable-gpu']})
const page=await browser.newPage({viewport:{width:1280,height:800}})
const q=new URLSearchParams({lab:'',cam:'1.55,2.05,2.4,-0.1,1.1,-1.3'});if(vrm){q.set('vrm',resolve(vrm));q.set('vrm2',resolve(vrm))}
await page.goto(BASE+'?'+q.toString().replace('lab=&','lab&'))
await page.waitForFunction(()=>!!window.__kiOrb?.report?.(),null,{timeout:60000})
await page.waitForTimeout(vrm?4000:1500)
const K=(fn,a)=>page.evaluate(fn,a)
if(state!=='rest'){await K(()=>{window.__kiOrb.grab.grab()});await page.waitForTimeout(300);await K(()=>window.__kiOrb.grab.useStart());await page.waitForTimeout(2600)}
if(state==='beam')await K(()=>{window.__kiOrb.setAim([0,0,-1]);window.__kiOrb.grab.useEnd()})
const cdp=await page.context().newCDPSession(page)
await cdp.send('Profiler.enable');await cdp.send('Profiler.setSamplingInterval',{interval:200});await cdp.send('Profiler.start')
await cdp.send('HeapProfiler.enable');await cdp.send('HeapProfiler.startSampling',{samplingInterval:4096,includeObjectsCollectedByMajorGC:true,includeObjectsCollectedByMinorGC:true})
const frames0=await K(()=>{window.__n=0;const t=()=>{window.__n++;requestAnimationFrame(t)};requestAnimationFrame(t);return 0})
await page.waitForTimeout(state==='beam'?2300:seconds*1000)
const frames=await K(()=>window.__n)
const {profile}=await cdp.send('Profiler.stop'),{profile:heap}=await cdp.send('HeapProfiler.stopSampling')
const short=u=>u.replace(/^.*\/(src|node_modules)\//,'$1/').replace(/\?.*$/,'').replace(/node_modules\/\.vite\/deps\//,'deps/')
// CPU self time.
const dt=profile.timeDeltas,byId=new Map(profile.nodes.map(n=>[n.id,n])),self=new Map()
profile.samples.forEach((id,i)=>{const n=byId.get(id),k=`${n.callFrame.functionName||'(anon)'} ${short(n.callFrame.url)}:${n.callFrame.lineNumber+1}`;self.set(k,(self.get(k)??0)+(dt[i]??0))})
const total=[...self.values()].reduce((a,b)=>a+b,0)
const cpu=[...self].filter(([k])=>!/^\((idle|program|garbage collector)\)/.test(k)).sort((a,b)=>b[1]-a[1])
const gc=self.get([...self.keys()].find(k=>k.startsWith('(garbage collector)')))??0,idle=self.get([...self.keys()].find(k=>k.startsWith('(idle)')))??0
console.log(`\n== ${state}: ${frames} frames, CPU self time per frame (ms). busy ${((total-idle)/1000/frames).toFixed(2)} ms/frame, GC ${(gc/1000/frames).toFixed(3)} ms/frame`)
const byFile=new Map();for(const [k,v] of cpu){const f=k.split(' ').pop().replace(/:\d+$/,'');byFile.set(f,(byFile.get(f)??0)+v)}
console.log('by file:');for(const [f,v] of [...byFile].sort((a,b)=>b[1]-a[1]).slice(0,14))console.log(' ',(v/1000/frames).toFixed(3),f)
// Inclusive time of the functions that matter.
const kids=new Map(profile.nodes.map(n=>[n.id,n.children??[]])),selfT=new Map();profile.samples.forEach((id,i)=>selfT.set(id,(selfT.get(id)??0)+(dt[i]??0)))
const incl=id=>(selfT.get(id)??0)+kids.get(id).reduce((a,c)=>a+incl(c),0)
const WANT=/^(applyAuthoredPose|authoredPose|solveArm|sampleAction|measureAuthoredPose|buildColliders|poseFingers|planArms|resolvedKeys|apply|restore|render|captureBones|restoreBones|update|settle|settleSolved|skinUpdate|collectPosed)$/
const inc=new Map();for(const n of profile.nodes){const f=n.callFrame.functionName;if(!WANT.test(f))continue;const k=`${f} ${short(n.callFrame.url)}:${n.callFrame.lineNumber+1}`;if(/deps\//.test(k)&&f!=='render')continue;inc.set(k,(inc.get(k)??0)+incl(n.id))}
console.log('inclusive:');for(const [k,v] of [...inc].sort((a,b)=>b[1]-a[1]).slice(0,18))console.log(' ',(v/1000/frames).toFixed(3),k)
console.log('by function:');for(const [k,v] of cpu.slice(0,22))console.log(' ',(v/1000/frames).toFixed(3),k)
// Allocations.
const alloc=new Map();(function walk(n,stack){const k=`${n.callFrame.functionName||'(anon)'} ${short(n.callFrame.url)}:${n.callFrame.lineNumber+1}`;if(n.selfSize)alloc.set(k,(alloc.get(k)??0)+n.selfSize);for(const c of n.children??[])walk(c)})(heap.head)
// Sampled live+freed? stopSampling reports objects still alive; use samples[] sizes when present.
const sizes=new Map();if(heap.samples){const nodeOf=new Map();(function idx(n){nodeOf.set(n.id,n);for(const c of n.children??[])idx(c)})(heap.head);for(const s of heap.samples){const n=nodeOf.get(s.nodeId);if(!n)continue;const k=`${n.callFrame.functionName||'(anon)'} ${short(n.callFrame.url)}:${n.callFrame.lineNumber+1}`;sizes.set(k,(sizes.get(k)??0)+s.size)}}
const A=sizes.size?sizes:alloc,totalA=[...A.values()].reduce((a,b)=>a+b,0)
console.log(`allocations still sampled: ${(totalA/1024/frames).toFixed(1)} kB/frame (lower bound; freed objects are not all kept)`)
const aFile=new Map();for(const [k,v] of A){const f=k.split(' ').pop().replace(/:\d+$/,'');aFile.set(f,(aFile.get(f)??0)+v)}
for(const [f,v] of [...aFile].sort((a,b)=>b[1]-a[1]).slice(0,10))console.log(' ',(v/1024/frames).toFixed(2),'kB',f)
for(const [k,v] of [...A].sort((a,b)=>b[1]-a[1]).slice(0,16))console.log('   ',(v/1024/frames).toFixed(2),'kB',k)
await browser.close()
