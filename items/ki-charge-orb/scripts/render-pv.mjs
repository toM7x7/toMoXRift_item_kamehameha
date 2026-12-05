// PV of チャージ気功波: renders /?pv frame by frame (window.__pv.render(t)) and encodes an MP4 with the
// soundtrack from scripts/pv-audio.mjs. The dev server must be running on 5285 (npm run dev).
//   node scripts/render-pv.mjs --vrm <absolute VRM path> [--width 1920 --height 1080] [--out output/pv/ki-charge-pv.mp4]
//   node scripts/render-pv.mjs --vrm <path> --stills 1,4,7.5   (a few frames only, to tune the shots)
//   node scripts/render-pv.mjs --vrm <path> --format vertical   (9:16, 1080×1920 → ki-charge-pv-vertical.mp4)
//   node scripts/render-pv.mjs --vrm <path> --encode-only       (sound + video again from the last frames, e.g. after adding SE files)
// Frames and the per-frame info go to output/pv/frames/ (gitignored). The VRM is read through /@fs/ only.
import {chromium} from 'playwright'
import {spawnSync} from 'node:child_process'
import {existsSync,mkdirSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {mixPvAudio} from './pv-audio.mjs'

const root=resolve(import.meta.dirname,'..')
const args=process.argv.slice(2),opt=(k,d)=>{const i=args.indexOf('--'+k);return i<0?d:args[i+1]}
const vrm=opt('vrm',null),format=opt('format','wide')==='vertical'?'vertical':'wide',V=format==='vertical'
const width=Number(opt('width',V?1080:1920)),height=Number(opt('height',V?1920:1080)),tag=V?'-vertical':''
const stills=opt('stills',null)?.split(',').map(Number)
const outDir=join(root,'output','pv'),framesDir=join(outDir,(stills?'stills':'frames')+tag)
const out=resolve(root,opt('out',join('output','pv',`ki-charge-pv${tag}.mp4`)))
if(!vrm)throw Error('--vrm <absolute path> is required')
const reuse=args.includes('--encode-only')
if(!reuse){rmSync(framesDir,{recursive:true,force:true});mkdirSync(framesDir,{recursive:true})}

export function findFfmpeg(){
 if(process.env.FFMPEG&&existsSync(process.env.FFMPEG))return process.env.FFMPEG
 const py=spawnSync('python',['-c','import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())'],{encoding:'utf8'})
 const exe=py.stdout?.trim();return exe&&existsSync(exe)?exe:'ffmpeg'
}

const exe=join(process.env.LOCALAPPDATA??'','ms-playwright','chromium-1243','chrome-win64','chrome.exe')
const browser=reuse?null:await chromium.launch({executablePath:existsSync(exe)?exe:undefined,args:['--use-angle=d3d11','--ignore-gpu-blocklist','--enable-gpu','--hide-scrollbars']})
let frames=[],fps=30,duration=0
if(reuse)({frames,fps,duration}=JSON.parse(readFileSync(join(framesDir,'frames.json'),'utf8')))
else try{
 const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1})
 const errors=[];page.on('pageerror',e=>errors.push(String(e)));page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
 await page.goto(`http://127.0.0.1:5285/?pv&format=${format}&vrm=${encodeURIComponent(resolve(vrm))}`)
 await page.waitForFunction(()=>!!window.__pv?.ready,null,{timeout:90000})
 ;({fps,duration}=await page.evaluate(()=>({fps:window.__pv.fps,duration:window.__pv.duration})))
 // Warm up: shaders, the GLB, the avatar's first pose.
 for(let i=0;i<4;i++)await page.evaluate(()=>window.__pv.render(0))
 const times=stills??Array.from({length:Math.round(duration*fps)},(_,i)=>i/fps)
 // Stills still step through every frame before them, so the item's state matches the full render.
 const all=stills?Array.from({length:Math.round(Math.max(...stills)*fps)+1},(_,i)=>i/fps):times
 const wanted=new Set(stills?stills.map(s=>Math.round(s*fps)):all.map((_,i)=>i))
 const started=Date.now()
 for(let i=0;i<all.length;i++){
  const info=await page.evaluate(t=>window.__pv.render(t),all[i])
  frames.push(info)
  if(wanted.has(i))await page.screenshot({path:join(framesDir,stills?`t${all[i].toFixed(2)}.png`:`f${String(i).padStart(5,"0")}.jpg`),...(stills?{type:'png'}:{type:'jpeg',quality:95})})
  if(i%30===0)console.log(`frame ${i}/${all.length} t=${all[i].toFixed(2)} shot ${info.shot} ${((Date.now()-started)/1000).toFixed(0)}s`)
 }
 if(errors.length)console.warn('page errors:',errors.slice(0,5))
}finally{await browser.close()}
if(!reuse)writeFileSync(join(framesDir,'frames.json'),JSON.stringify({fps,duration,frames},null,1))
if(stills){console.log('stills →',framesDir);process.exit(0)}

// Sound from the same timeline, then the video.
const wav=join(outDir,`ki-charge-pv${tag}.wav`)
await mixPvAudio({frames,fps,duration,out:wav})
const ffmpeg=findFfmpeg()
mkdirSync(resolve(out,'..'),{recursive:true})
const r=spawnSync(ffmpeg,['-y','-loglevel','error','-framerate',String(fps),'-i',join(framesDir,'f%05d.jpg'),'-i',wav,
 '-vf','scale=in_range=pc:out_range=tv,format=yuv420p','-color_range','tv','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-c:v','libx264','-preset','slow','-crf','17','-movflags','+faststart','-c:a','aac','-b:a','192k','-shortest',out],{stdio:'inherit'})
if(r.status!==0)throw Error('ffmpeg failed')
console.log('→',out,readdirSync(framesDir).length-1,'frames')
