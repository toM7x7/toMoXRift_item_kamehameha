// Positional sound for the volley. Files in public/ (docs/sfx.md), loaded on the first user gesture; until a file is
// decoded (or if it is missing) a short synthesized stand-in plays instead. Silent until unlocked; never for the copy
// being placed.
// Since v8 (2026-12-09): layered stereo shots with three variations each (scripts/make-sfx-v8.py, set B "deep and heavy"),
// played round robin with a little random pitch / level, a light room (one shared convolver send, wetter when far) and a
// compressor on the master; the sounds at the listener's own hands play in direct stereo (a panner squeezes them).
import type {Camera} from 'three'
import {FileLoader,Vector3} from 'three'

export type SoundId='shot'|'just'|'impact'|'finish'|'finishHit'|'ready'|'tier'|'tierMax'|'grab'|'break'|'clash'
/** Files in public/ (the synthesized stand-in plays until one is decoded). */
/** Files in public/ (several = variations, played in turn). */
const FILES:Partial<Record<SoundId,string[]>>={
 shot:['se-shot-1.mp3','se-shot-2.mp3','se-shot-3.mp3'],just:['se-just-1.mp3','se-just-2.mp3','se-just-3.mp3'],
 clash:['se-clash-1.mp3','se-clash-2.mp3','se-clash-3.mp3'],finish:['se-finish.mp3'],
 ready:['se-ready.mp3'],tier:['se-tier.mp3'],tierMax:['se-tier-max.mp3'],grab:['se-grab.mp3'],break:['se-break.mp3'],
}
/** Within this distance of the ear a sound is "at my hands" and plays in direct stereo (m). */
const NEAR_M=1.3
const HUM_FILE='se-hum.ogg'
/** Stand-ins for the sounds that have no synthesized version (none: silent until the file arrives). */
const SYNTH:SoundId[]=['shot','just','impact','finish','finishHit','ready']
const SR=24000
/** Deterministic noise (the same sound every load). */
function noise(seed:number){let x=seed>>>0||1;return()=>{x^=x<<13;x^=x>>>17;x^=x<<5;return ((x>>>0)/4294967296)*2-1}}
function make(id:SoundId):Float32Array<ArrayBuffer>{
 const len=({shot:.16,just:.22,impact:.42,finish:.5,finishHit:1.1,ready:.05} as Record<string,number>)[id]??.1,n=Math.floor(len*SR),out=new Float32Array(n),rnd=noise(id.length*977+n)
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

/** A short dark room: stereo decaying noise that loses its highs as it fades. */
function roomIR(ctx:BaseAudioContext,sec=1.2,tau=.32){
 const n=Math.floor(sec*ctx.sampleRate),b=ctx.createBuffer(2,n,ctx.sampleRate),pre=Math.floor(.012*ctx.sampleRate)
 for(let ch=0;ch<2;ch++){
  const d=b.getChannelData(ch),rnd=noise(ch*7919+13);let lp=0
  for(let i=pre;i<n;i++){const t=(i-pre)/ctx.sampleRate,k=Math.max(.04,.7*Math.exp(-t/.25));lp+=(rnd()-lp)*k;d[i]=lp*Math.exp(-t/tau)}
 }
 return b
}

export class VolleyAudio{
 constructor(private readonly baseUrl=''){}
 private ctx:AudioContext|null=null
 private files=new Map<SoundId,AudioBuffer[]>()
 private turn=new Map<SoundId,number>()
 private room:ConvolverNode|null=null
 private seed=1
 private humBuffer:AudioBuffer|null=null
 private hum:{src:AudioBufferSourceNode;gain:GainNode;panner:PannerNode}|null=null
 private master:GainNode|null=null
 private buffers=new Map<SoundId,AudioBuffer>()
 private ear=new Vector3();private fwd=new Vector3();private up=new Vector3()
 private live=0
 /** Plays started, by sound (development report). */
 private played:Record<string,number>={}
 report(){return {unlocked:!!this.ctx&&this.ctx.state==='running',buffers:this.buffers.size,files:[...this.files.keys()],hum:!!this.hum,live:this.live,played:{...this.played},room:!!this.room}}
 /**
  * Start on any gesture on the page, not only on using this item: a watcher never presses anything of ours, and the
  * browser lets a page start sound only after the person clicked or pressed a key there (v10: "a third person heard
  * nothing"). If the page already had a gesture (entering the world), start now. Returns the cleanup.
  */
 armOnGesture(){
  const go=()=>this.unlock()
  const opt={capture:true,passive:true} as const
  const evs=['pointerdown','keydown','touchend'] as const
  for(const e of evs)window.addEventListener(e,go,opt)
  if((navigator as {userActivation?:{hasBeenActive:boolean}}).userActivation?.hasBeenActive)this.unlock()
  return()=>{for(const e of evs)window.removeEventListener(e,go,opt)}
 }
 /** On a user gesture (use / press / おまかせ / any gesture on the page). */
 unlock(){
  if(!this.ctx){
   const AC=(globalThis as {AudioContext?:typeof AudioContext}).AudioContext
   if(!AC)return
   this.ctx=new AC();this.master=this.ctx.createGain();this.master.gain.value=.8
   {
    // Glue for a fast volley (many shots overlap) and a little room so it does not sound like a box.
    const comp=this.ctx.createDynamicsCompressor();comp.threshold.value=-16;comp.knee.value=8;comp.ratio.value=3.5;comp.attack.value=.004;comp.release.value=.2
    this.master.connect(comp).connect(this.ctx.destination)
    this.room=this.ctx.createConvolver();this.room.buffer=roomIR(this.ctx);this.room.connect(this.master)
   }
   for(const id of SYNTH){const d=make(id),b=this.ctx.createBuffer(1,d.length,SR);b.copyToChannel(d,0);this.buffers.set(id,b)}
   const ctx=this.ctx
   const load=(url:string)=>new FileLoader().setResponseType('arraybuffer').loadAsync(url).then(d=>ctx.decodeAudioData(d as ArrayBuffer))
   for(const [id,list] of Object.entries(FILES) as [SoundId,string[]][]){
    Promise.all(list.map(f=>load(`${this.baseUrl}${f}`).then(b=>b,()=>null))).then(bs=>{const ok=bs.filter((b):b is AudioBuffer=>!!b);if(ok.length)this.files.set(id,ok)})
   }
   load(`${this.baseUrl}${HUM_FILE}`).then(b=>{this.humBuffer=b},()=>{})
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
 /** near: play at the listener's own hands in direct stereo (default: within NEAR_M of the ear). */
 play(id:SoundId,pos:ArrayLike<number>|{x:number;y:number;z:number},gain=1,rate=1,near?:boolean){
  const c=this.ctx,m=this.master,list=this.files.get(id),synth=this.buffers.get(id)
  if(!c||!m||c.state!=='running'||this.live>24)return false
  // Round robin over the variations (v8), never the same one twice in a row.
  let b:AudioBuffer|undefined=synth
  if(list?.length){const k=((this.turn.get(id)??-1)+1)%list.length;this.turn.set(id,k);b=list[k]}
  if(!b)return false
  const [x,y,z]='x' in pos?[pos.x,pos.y,pos.z]:[pos[0],pos[1],pos[2]]
  {const r=this.rand(),q=this.rand();rate*=1+(r-.5)*.05;gain*=10**((q-.5)*.1)}
  const src=c.createBufferSource();src.buffer=b;src.playbackRate.value=rate
  const g=c.createGain();g.gain.value=gain
  src.connect(g)
  const nodes:AudioNode[]=[src,g]
  const dx=x-this.ear.x,dy=y-this.ear.y,dz=z-this.ear.z,dist=Math.hypot(dx,dy,dz)
  let out:AudioNode
  if((near??dist<NEAR_M)&&c.createStereoPanner){
   // At my own hands: full stereo, leaning a little to the hand's side.
   const right=this.fwd.clone().cross(this.up).normalize(),side=(dx*right.x+dy*right.y+dz*right.z)/.5
   const sp=c.createStereoPanner();sp.pan.value=Math.max(-.45,Math.min(.45,side*.45))
   g.connect(sp);out=sp;nodes.push(sp)
  }else{
   const p=c.createPanner();p.panningModel='HRTF';p.distanceModel='inverse';p.refDistance=2.5;p.maxDistance=60;p.rolloffFactor=1
   if(p.positionX){p.positionX.value=x;p.positionY.value=y;p.positionZ.value=z}else p.setPosition(x,y,z)
   g.connect(p);out=p;nodes.push(p)
  }
  out.connect(m)
  if(this.room){
   // Farther sounds are wetter (a depth cue); the room is shared by every sound.
   const s=c.createGain();s.gain.value=Math.min(.5,.14+.025*dist);out.connect(s).connect(this.room);nodes.push(s)
  }
  this.played[id]=(this.played[id]??0)+1
  this.live++;src.onended=()=>{this.live--;for(const n of nodes)n.disconnect()}
  src.start()
  return true
 }
 private rand(){let x=this.seed=(this.seed*1103515245+12345)>>>0;x^=x>>>15;return (x>>>0)/4294967296}
 /**
  * The orbs' hum (a loop): at pos with this gain, or off (pos null / gain 0). Near only: full within 1 m, gone by ~5 m.
  * Called every frame; changes glide (no clicks).
  */
 setHum(pos:{x:number;y:number;z:number}|null,gain:number){
  const c=this.ctx,m=this.master
  if(!c||!m||c.state!=='running')return
  if(!this.hum){
   if(!pos||gain<=0||!this.humBuffer)return
   const src=c.createBufferSource();src.buffer=this.humBuffer;src.loop=true
   const g=c.createGain();g.gain.value=0
   const p=c.createPanner();p.panningModel='HRTF';p.distanceModel='linear';p.refDistance=1;p.maxDistance=5;p.rolloffFactor=1
   src.connect(g).connect(p).connect(m);src.start()
   this.hum={src,gain:g,panner:p}
  }
  const h=this.hum,t=c.currentTime
  h.gain.gain.setTargetAtTime(pos?Math.max(0,gain):0,t,.08)
  if(pos){if(h.panner.positionX){h.panner.positionX.setTargetAtTime(pos.x,t,.03);h.panner.positionY.setTargetAtTime(pos.y,t,.03);h.panner.positionZ.setTargetAtTime(pos.z,t,.03)}else h.panner.setPosition(pos.x,pos.y,pos.z)}
 }
 dispose(){try{this.hum?.src.stop()}catch{};this.hum=null;void this.ctx?.close();this.ctx=null;this.buffers.clear();this.files.clear()}
}
