// Offline soundtrack for the PV: the same cue sheet, timing and loop levels as the live item
// (src/audio/cues.mjs), mixed from the per-frame info that render-pv.mjs records (camera, orb, actions).
// Each cue uses public/se-* when present (decoded with ffmpeg), else its procedural stand-in.
// Spatial like the live engine: inverse-distance falloff (orb ref 1.2 m, beam ref 2 m) and equal-power pan.
import {spawnSync} from 'node:child_process'
import {existsSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {Quaternion,Vector3} from 'three'
import {BEAM_SOUND,CUES,CUE_IDS,MASTER_GAIN,beamLoopLevel,chargeLoopLevel,cueEvents,cueFile,fullLoopLevel,humLevel,oneShotLevel} from '../src/audio/cues.mjs'
import {synthSamples} from '../src/audio/synth.mjs'
import {beamPower,poseClock} from '../src/orb/timeline.mjs'
import {seFiles} from './se-files.mjs'

const SR=48000,root=resolve(import.meta.dirname,'..')

function ffmpegPath(){
 if(process.env.FFMPEG&&existsSync(process.env.FFMPEG))return process.env.FFMPEG
 const py=spawnSync('python',['-c','import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())'],{encoding:'utf8'})
 const exe=py.stdout?.trim();return exe&&existsSync(exe)?exe:'ffmpeg'
}
/** Cue samples: the file in public/ (any accepted format) or the stand-in. */
function loadCues(){
 const present=seFiles(),out={},source={}
 for(const id of CUE_IDS){
  const f=cueFile(id,present)
  if(f){
   const r=spawnSync(ffmpegPath(),['-loglevel','error','-i',join(root,'public',f),'-f','f32le','-ac','1','-ar',String(SR),'-'],{maxBuffer:1<<28})
   if(r.status===0&&r.stdout.length>=4){out[id]=new Float32Array(r.stdout.buffer,r.stdout.byteOffset,r.stdout.length>>2).slice();source[id]=f;continue}
  }
  out[id]=synthSamples(id,SR);source[id]='stand-in'
 }
 return {buffers:out,source}
}

const v=new Vector3(),right=new Vector3(),fwd=new Vector3(),q=new Quaternion()
/** Inverse-distance gain and equal-power pan of a world point for a camera. */
function spatial(cam,p,ref){
 v.fromArray(p).sub(new Vector3().fromArray(cam.position))
 const d=v.length()
 q.fromArray(cam.quaternion);right.set(1,0,0).applyQuaternion(q);fwd.set(0,0,-1).applyQuaternion(q)
 const az=Math.atan2(v.dot(right),v.dot(fwd)),x=Math.max(-1,Math.min(1,Math.sin(az)))
 const g=ref/(ref+Math.max(0,d-ref))
 return {g,l:Math.cos((x+1)*Math.PI/4)*g,r:Math.sin((x+1)*Math.PI/4)*g,d}
}

export async function mixPvAudio({frames,fps,duration,out}){
 const {buffers,source}=loadCues()
 const N=Math.ceil(duration*SR)+SR,L=new Float32Array(N),R=new Float32Array(N)
 // Item clock → PV time, and every action seen in any frame (keyed by its start).
 const withReport=frames.filter(f=>f.report)
 const base=withReport.length?withReport[0].report.now-withReport[0].clock:0
 const actions=new Map()
 for(const f of withReport)for(const a of f.report.actions??[])actions.set(a.startedAt,{...a})
 const acts=[...actions.values()].sort((a,b)=>a.startedAt-b.startedAt)
 const frameAt=t=>frames[Math.max(0,Math.min(frames.length-1,Math.round(t*fps)))]
 const orbAt=t=>frameAt(t).report?.orbPos??[0,1,0]
 const beamPoint=(a,t)=>{
  const cam=frameAt(t).camera,o=new Vector3().fromArray(a.origin??[0,1,0]),d=new Vector3().fromArray(a.dir??[0,0,-1]).normalize()
  const along=Math.max(0,Math.min(beamPower(a.charge??1).length??30,new Vector3().fromArray(cam.position).sub(o).dot(d)))
  return o.addScaledVector(d,along).toArray()
 }
 const played={}
 // One-shots.
 const shot=(id,stage,t,pos,ref)=>{
  const buf=buffers[id];if(!buf||t<0||t>duration)return
  const lv=oneShotLevel(id,stage),sp=spatial(frameAt(t).camera,pos,ref),gain=lv.gain*CUES[id].gain*MASTER_GAIN
  const start=Math.round(t*SR),rate=lv.rate
  for(let i=0;;i++){
   const x=i*rate,k=Math.floor(x);if(k+1>=buf.length)break
   const s=(buf[k]+(buf[k+1]-buf[k])*(x-k))*gain,j=start+i;if(j>=N)break
   L[j]+=s*sp.l;R[j]+=s*sp.r
  }
  played[id]=(played[id]??0)+1
 }
 let wasHeld=false
 for(const f of frames){const held=!!f.report?.heldAny;if(held&&!wasHeld)shot('grab',1,f.t,f.report.orbPos,1.2);wasHeld=held}
 for(const a of acts){
  const rel={...a,startedAt:a.startedAt-base,releasedAt:a.releasedAt==null?null:a.releasedAt-base}
  for(const e of cueEvents(rel,-1,duration+1)){
   const bus=CUES[e.id].bus
   shot(e.id,e.stage,e.at,bus==='beam'?beamPoint(a,e.at):orbAt(e.at),bus==='beam'?2:1.2)
  }
 }
 // Loops, levels per frame, smoothed like setTargetAtTime (gain 40 ms, rate/cutoff 50 ms).
 const loop=(id,levelAt,posAt,ref,offset=.25)=>{
  const buf=buffers[id];if(!buf)return
  let ph=buf.length*offset,g=0,rate=1,cut=20000,low=0,band=0
  const kg=1-Math.exp(-1/(SR*.04)),kr=1-Math.exp(-1/(SR*.05))
  let tgt={gain:0,rate:1,cutoff:20000},sp={l:0,r:0},nextFrame=0
  for(let j=0;j<N;j++){
   if(j>=nextFrame){const t=j/SR;tgt=levelAt(t);sp=spatial(frameAt(t).camera,posAt(t),ref);nextFrame=j+Math.round(SR/fps)}
   g+=((tgt.gain*CUES[id].gain*MASTER_GAIN)-g)*kg;rate+=(tgt.rate-rate)*kr;cut+=(Math.min(20000,tgt.cutoff)-cut)*kr
   if(g<1e-5&&tgt.gain===0)continue
   ph+=rate;if(ph>=buf.length-1)ph-=buf.length-1
   const k=Math.floor(ph),x=buf[k]+(buf[k+1]-buf[k])*(ph-k)
   const fq=2*Math.sin(Math.PI*Math.min(cut,SR/6.5)/SR);low+=fq*band;const high=x-low-1.4*band;band+=fq*high
   const s=low*g;L[j]+=s*sp.l;R[j]+=s*sp.r
  }
 }
 const owner=t=>{const now=t;let best=null;for(const a of acts){const c=poseClock({...a,startedAt:a.startedAt-base,releasedAt:a.releasedAt==null?null:a.releasedAt-base},now);if(!c.done&&a.startedAt-base<=now)best=c}return best}
 loop('charge-loop',t=>chargeLoopLevel(owner(t)),orbAt,1.2)
 loop('full-loop',t=>fullLoopLevel(owner(t)),orbAt,1.2,.6)
 loop('hum',t=>{const f=frameAt(t),c=owner(t);if(f.report?.host==='hidden')return {gain:0,rate:1,cutoff:20000};return humLevel(c,spatial(f.camera,orbAt(t),1.2).d)},orbAt,1.2,.1)
 for(const a of acts){
  const rel={...a,startedAt:a.startedAt-base,releasedAt:a.releasedAt==null?null:a.releasedAt-base}
  loop('beam-loop',t=>beamLoopLevel(poseClock(rel,t)),t=>beamPoint(a,t),2,.4)
 }
 // Video loudness: bring the loudest moment near full scale (the live mix is quieter on purpose),
 // then a soft limiter, fade the very end, 16-bit stereo WAV.
 const total=Math.round(duration*SR),pcm=Buffer.alloc(44+total*4)
 let raw=0;for(let j=0;j<total;j++)raw=Math.max(raw,Math.abs(L[j]),Math.abs(R[j]))
 const boost=raw>0?Math.min(4,.85/raw):1
 let peak=0
 for(let j=0;j<total;j++){
  const fade=Math.min(1,(total-j)/(SR*.6))
  for(const [ch,buf] of [[0,L],[1,R]]){const y=Math.tanh(buf[j]*boost*1.1)*.95*fade;peak=Math.max(peak,Math.abs(y));pcm.writeInt16LE(Math.round(y*32767),44+j*4+ch*2)}
 }
 pcm.write('RIFF',0);pcm.writeUInt32LE(36+total*4,4);pcm.write('WAVE',8);pcm.write('fmt ',12);pcm.writeUInt32LE(16,16);pcm.writeUInt16LE(1,20);pcm.writeUInt16LE(2,22)
 pcm.writeUInt32LE(SR,24);pcm.writeUInt32LE(SR*4,28);pcm.writeUInt16LE(4,32);pcm.writeUInt16LE(16,34);pcm.write('data',36);pcm.writeUInt32LE(total*4,40)
 writeFileSync(out,pcm)
 console.log('audio →',out,'peak',peak.toFixed(2),'boost',boost.toFixed(2),'cues',JSON.stringify(played),'sources',JSON.stringify(Object.fromEntries(Object.entries(source).filter(([,s])=>s!=='stand-in')))||'all stand-ins')
 return {played,source}
}
