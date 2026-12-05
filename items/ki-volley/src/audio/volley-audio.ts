// Positional sound for the volley: short synthesized buffers (made once, on the first user gesture, a few ms),
// played through one panner each. No files. Silent until unlocked; never for the copy being placed.
import type {Camera} from 'three'
import {Vector3} from 'three'

export type SoundId='shot'|'just'|'impact'|'finish'|'finishHit'|'ready'
const SR=24000
/** Deterministic noise (the same sound every load). */
function noise(seed:number){let x=seed>>>0||1;return()=>{x^=x<<13;x^=x>>>17;x^=x<<5;return ((x>>>0)/4294967296)*2-1}}
function make(id:SoundId):Float32Array<ArrayBuffer>{
 const len={shot:.16,just:.22,impact:.42,finish:.5,finishHit:1.1,ready:.05}[id],n=Math.floor(len*SR),out=new Float32Array(n),rnd=noise(id.length*977+n)
 let lp=0,lp2=0,bp=0,ph=0
 for(let i=0;i<n;i++){
  const t=i/SR,u=t/len,w=rnd()
  let s=0
  if(id==='shot'||id==='just'){
   // A breathy "fwoom": noise swept down through a resonant low-pass, over a quick sub thump.
   const cut=id==='just'?.55-.45*u:.4-.33*u
   lp+=(w-lp)*cut;bp+=(lp-bp)*.5
   const env=Math.min(1,t/.004)*Math.exp(-t*(id==='just'?16:22))
   ph+=2*Math.PI*(140-90*u)/SR
   s=(lp-bp*.6)*1.4*env+Math.sin(ph)*.55*Math.exp(-t*30)
   if(id==='just'){lp2+=(w-lp2)*.9;s+=(w-lp2)*.35*Math.exp(-t*38)} // a bright crack on top
  }else if(id==='impact'||id==='finishHit'){
   // A muffled pop that rolls off into dust.
   const big=id==='finishHit'?1:0
   lp+=(w-lp)*(.18-.12*u);lp2+=(lp-lp2)*.3
   ph+=2*Math.PI*((big?48:70)-(big?26:35)*u)/SR
   const env=Math.min(1,t/.003)*Math.exp(-t*(big?3.2:9))
   s=(lp2*2.2+Math.sin(ph)*(big?1.1:.7))*env
  }else if(id==='finish'){
   // The two-handed push: a rising rush of air.
   const cut=.08+.5*u
   lp+=(w-lp)*cut;lp2+=(lp-lp2)*.4
   s=(lp-lp2)*Math.sin(Math.PI*Math.min(1,u*1.2))*1.6
  }else{
   // ready: a soft wooden tick (a filtered click, not a beep).
   lp+=(w-lp)*.35
   s=lp*Math.exp(-t*140)*.9
  }
  out[i]=Math.tanh(s*1.2)
 }
 return out
}

export class VolleyAudio{
 private ctx:AudioContext|null=null
 private master:GainNode|null=null
 private buffers=new Map<SoundId,AudioBuffer>()
 private ear=new Vector3();private fwd=new Vector3();private up=new Vector3()
 private live=0
 report(){return {unlocked:!!this.ctx&&this.ctx.state==='running',buffers:this.buffers.size,live:this.live}}
 /** On a user gesture (use / press / おまかせ). */
 unlock(){
  if(!this.ctx){
   const AC=(globalThis as {AudioContext?:typeof AudioContext}).AudioContext
   if(!AC)return
   this.ctx=new AC();this.master=this.ctx.createGain();this.master.gain.value=.8;this.master.connect(this.ctx.destination)
   for(const id of ['shot','just','impact','finish','finishHit','ready'] as SoundId[]){const d=make(id),b=this.ctx.createBuffer(1,d.length,SR);b.copyToChannel(d,0);this.buffers.set(id,b)}
  }
  if(this.ctx.state==='suspended')void this.ctx.resume()
 }
 /** Once a frame: the camera is the ear. */
 listen(camera:Camera){
  const c=this.ctx;if(!c||c.state!=='running')return
  camera.getWorldPosition(this.ear);camera.getWorldDirection(this.fwd);this.up.set(0,1,0).applyQuaternion(camera.quaternion)
  const l=c.listener,t=c.currentTime
  if(l.positionX){l.positionX.setTargetAtTime(this.ear.x,t,.02);l.positionY.setTargetAtTime(this.ear.y,t,.02);l.positionZ.setTargetAtTime(this.ear.z,t,.02);l.forwardX.setTargetAtTime(this.fwd.x,t,.02);l.forwardY.setTargetAtTime(this.fwd.y,t,.02);l.forwardZ.setTargetAtTime(this.fwd.z,t,.02);l.upX.setTargetAtTime(this.up.x,t,.02);l.upY.setTargetAtTime(this.up.y,t,.02);l.upZ.setTargetAtTime(this.up.z,t,.02)}
  else{l.setPosition(this.ear.x,this.ear.y,this.ear.z);l.setOrientation(this.fwd.x,this.fwd.y,this.fwd.z,this.up.x,this.up.y,this.up.z)}
 }
 play(id:SoundId,pos:ArrayLike<number>|{x:number;y:number;z:number},gain=1,rate=1){
  const c=this.ctx,m=this.master,b=this.buffers.get(id)
  if(!c||!m||!b||c.state!=='running'||this.live>24)return false
  const src=c.createBufferSource();src.buffer=b;src.playbackRate.value=rate
  const g=c.createGain();g.gain.value=gain
  const p=c.createPanner();p.panningModel='HRTF';p.distanceModel='inverse';p.refDistance=2.5;p.maxDistance=60;p.rolloffFactor=1
  const [x,y,z]='x' in pos?[pos.x,pos.y,pos.z]:[pos[0],pos[1],pos[2]]
  if(p.positionX){p.positionX.value=x;p.positionY.value=y;p.positionZ.value=z}else p.setPosition(x,y,z)
  src.connect(g).connect(p).connect(m)
  this.live++;src.onended=()=>{this.live--;src.disconnect();g.disconnect();p.disconnect()}
  src.start()
  return true
 }
 dispose(){void this.ctx?.close();this.ctx=null;this.buffers.clear()}
}
