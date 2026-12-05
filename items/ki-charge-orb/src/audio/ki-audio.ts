/**
 * Positional sound for one placed orb (Web Audio).
 *
 * - The AudioContext is shared by the page and is only created / resumed from a user gesture
 *   (the first pointerdown / keydown, or the item's own use / おまかせ / grab). Nothing plays before.
 * - Every cue has an optional file slot in public/ root (src/audio/cues.mjs). A missing or
 *   undecodable file silently falls back to the procedural stand-in (src/audio/synth.mjs).
 * - Cues come from the shared timeline (cueEvents / *LoopLevel), so everyone hears the same thing.
 * - Panners: the orb (hum, charge, stingers, heartbeat, fizzle, cancel) and one per beam (fire,
 *   sustain, tail) at the point of the beam nearest the listener. The camera is the listener.
 * - No browser storage, no network other than the item's own files, failures never affect visuals.
 */
import {FileLoader,Quaternion,Vector3,type Camera} from 'three'
import type {BeamLook,OrbAction,PoseClock} from '../orb/timeline.mjs'
import {SE_FILES} from './se-files'
import {CUES,CUE_IDS,MASTER_GAIN,beamLoopLevel,chargeLoopLevel,cueEvents,cueUrl,fullLoopLevel,humLevel,oneShotLevel,type CueEvent,type CueId,type LoopLevel} from './cues.mjs'
import {synthSamples} from './synth.mjs'

type WindowWithWebkitAudio=Window&{webkitAudioContext?:typeof AudioContext}

let shared:AudioContext|null=null
function audioContext(create:boolean):AudioContext|null{
 if(shared||!create)return shared
 try{
  const Ctor=window.AudioContext||(window as WindowWithWebkitAudio).webkitAudioContext
  if(Ctor)shared=new Ctor()
 }catch{shared=null}
 return shared
}

/** Stand-ins render at this rate (cheap; resampled by Web Audio). */
const SYNTH_RATE=24000
/** Per page: file results (null = missing / undecodable) and stand-ins. */
const fileResults=new Map<string,AudioBuffer|null>()
const fileLoads=new Set<string>()
const synthBuffers=new Map<CueId,AudioBuffer>()
let synthQueued=false

function loadFile(ctx:AudioContext,url:string){
 if(fileLoads.has(url))return
 fileLoads.add(url)
 new FileLoader().setResponseType('arraybuffer').loadAsync(url)
  .then(data=>ctx.decodeAudioData(data as ArrayBuffer))
  .then(buffer=>{fileResults.set(url,buffer)},()=>{fileResults.set(url,null)})
}
function makeSynth(ctx:AudioContext,id:CueId):AudioBuffer|null{
 let b=synthBuffers.get(id)
 if(b)return b
 const samples=synthSamples(id,SYNTH_RATE)
 if(!samples)return null
 try{b=ctx.createBuffer(1,samples.length,SYNTH_RATE);b.copyToChannel(samples as Float32Array<ArrayBuffer>,0);synthBuffers.set(id,b);return b}catch{return null}
}
/** Render every stand-in, one per task, so the first gesture does not stall a frame. */
function queueSynths(ctx:AudioContext){
 if(synthQueued)return
 synthQueued=true
 let i=0
 const next=()=>{if(i>=CUE_IDS.length)return;makeSynth(ctx,CUE_IDS[i++]);setTimeout(next,0)}
 setTimeout(next,0)
}

function makePanner(ctx:AudioContext,ref:number,dest:AudioNode){
 const p=ctx.createPanner()
 p.panningModel='equalpower';p.distanceModel='inverse';p.refDistance=ref;p.rolloffFactor=1;p.maxDistance=80
 p.connect(dest)
 return p
}
function placePanner(p:PannerNode,v:Vector3){
 if(p.positionX){p.positionX.value=v.x;p.positionY.value=v.y;p.positionZ.value=v.z}else p.setPosition(v.x,v.y,v.z)
}

/** A looping cue with its own gain + lowpass, started when audible and stopped after a quiet second. */
class Loop{
 private src:AudioBufferSourceNode|null=null
 private buffer:AudioBuffer|null=null
 private gain:GainNode
 private filter:BiquadFilterNode
 private quiet=0
 private last={gain:-1,rate:-1,cutoff:-1}
 constructor(private owner:KiAudio,private ctx:AudioContext,readonly id:CueId,dest:AudioNode){
  this.filter=ctx.createBiquadFilter();this.filter.type='lowpass';this.filter.frequency.value=20000;this.filter.Q.value=.5
  this.gain=ctx.createGain();this.gain.gain.value=0
  this.filter.connect(this.gain);this.gain.connect(dest)
 }
 set(level:LoopLevel,dt:number){
  const ctx=this.ctx,now=ctx.currentTime,g=level.gain*CUES[this.id].gain
  if(g>.0005){
   this.quiet=0
   const buffer=this.owner.bufferOf(this.id)
   // A file that arrived while the stand-in loops takes over at the next start.
   if(!this.src&&buffer){
    const src=ctx.createBufferSource();src.buffer=buffer;src.loop=true;src.connect(this.filter)
    src.start(now,Math.random()*buffer.duration*.5);this.src=src;this.buffer=buffer;this.last.rate=-1
   }
   if(!this.src)return
   const l=this.last
   if(Math.abs(g-l.gain)>.002){this.gain.gain.setTargetAtTime(g,now,.04);l.gain=g}
   if(Math.abs(level.rate-l.rate)>.003){this.src.playbackRate.setTargetAtTime(level.rate,now,.05);l.rate=level.rate}
   if(Math.abs(level.cutoff-l.cutoff)>l.cutoff*.01){this.filter.frequency.setTargetAtTime(Math.min(20000,level.cutoff),now,.05);l.cutoff=level.cutoff}
  }else if(this.src){
   if(this.last.gain!==0){this.gain.gain.setTargetAtTime(0,now,.05);this.last.gain=0}
   this.quiet+=dt
   if(this.quiet>1)this.stop()
  }
 }
 get playing(){return !!this.src}
 stop(){
  const s=this.src
  this.src=null;this.buffer=null;this.last.gain=-1
  if(!s)return
  try{s.stop()}catch{/* already stopped */}
  s.disconnect()
 }
 dispose(){this.stop();this.gain.disconnect();this.filter.disconnect()}
}

interface BeamVoice{panner:PannerNode;loop:Loop;action:OrbAction|null;seen:number}

const L=new Vector3(),F=new Vector3(),U=new Vector3(),P=new Vector3(),Q=new Quaternion()
const LEVEL:LoopLevel={gain:0,rate:1,cutoff:20000},SHOT:LoopLevel={gain:0,rate:1,cutoff:20000}
const OFF:LoopLevel=Object.freeze({gain:0,rate:1,cutoff:20000}) as LoopLevel
const BEAM_VOICES=3
/** Cues within this many seconds before an action is first heard still play (catches its start). */
const FIRST_WINDOW_S=.15,MAX_GAP_S=.3

export class KiAudio{
 private ctx:AudioContext|null=null
 private master:GainNode|null=null
 private orbPanner:PannerNode|null=null
 private hum:Loop|null=null
 private charge:Loop|null=null
 private full:Loop|null=null
 private voices:BeamVoice[]=[]
 private byAction=new Map<OrbAction,BeamVoice>()
 private orbHeard=new WeakMap<OrbAction,number>()
 private beamHeard=new WeakMap<OrbAction,number>()
 private events:CueEvent[]=[]
 private disposed=false
 private wasHeld=false
 private frame=0
 private now=0
 private lastCtxTime=0
 private dt=0
 /** How many times each one-shot played (development report). */
 private readonly played:Partial<Record<CueId,number>>={}
 private readonly onGesture=()=>this.unlock()

 constructor(private readonly baseUrl:string){
  window.addEventListener('pointerdown',this.onGesture,true)
  window.addEventListener('keydown',this.onGesture,true)
 }

 /** Call from a user gesture (also hooked to the first pointerdown / keydown). */
 unlock(){
  if(this.disposed)return
  const ctx=audioContext(true)
  if(!ctx)return
  if(ctx.state==='suspended')void ctx.resume().catch(()=>undefined)
  if(!this.ctx)this.build(ctx)
 }

 private build(ctx:AudioContext){
  try{
   this.ctx=ctx
   this.master=ctx.createGain();this.master.gain.value=MASTER_GAIN;this.master.connect(ctx.destination)
   this.orbPanner=makePanner(ctx,1.2,this.master)
   this.hum=new Loop(this,ctx,'hum',this.orbPanner)
   this.charge=new Loop(this,ctx,'charge-loop',this.orbPanner)
   this.full=new Loop(this,ctx,'full-loop',this.orbPanner)
   this.voices=Array.from({length:BEAM_VOICES},()=>{const panner=makePanner(ctx,2,this.master!);return {panner,loop:new Loop(this,ctx,'beam-loop',panner),action:null,seen:-1}})
   this.lastCtxTime=ctx.currentTime
   queueSynths(ctx)
   for(const id of CUE_IDS){const url=cueUrl(this.baseUrl,id,SE_FILES);if(url)loadFile(ctx,url)}
  }catch{this.ctx=null}
 }

 /** The decoded file for a cue, else its stand-in (null until either exists). */
 bufferOf(id:CueId):AudioBuffer|null{
  const url=cueUrl(this.baseUrl,id,SE_FILES),file=url?fileResults.get(url):null
  if(file)return file
  return this.ctx?makeSynth(this.ctx,id):null
 }

 /** Per frame, first. False when there is nothing to do (no gesture yet, suspended, disposed). */
 beginFrame(camera:Camera,now:number):boolean{
  const ctx=this.ctx
  if(this.disposed||!ctx||ctx.state!=='running')return false
  this.frame++;this.now=now
  this.dt=Math.min(.25,Math.max(0,ctx.currentTime-this.lastCtxTime));this.lastCtxTime=ctx.currentTime
  camera.getWorldPosition(L);camera.getWorldQuaternion(Q)
  F.set(0,0,-1).applyQuaternion(Q);U.set(0,1,0).applyQuaternion(Q)
  const li=ctx.listener
  if(li.positionX){
   li.positionX.value=L.x;li.positionY.value=L.y;li.positionZ.value=L.z
   li.forwardX.value=F.x;li.forwardY.value=F.y;li.forwardZ.value=F.z
   li.upX.value=U.x;li.upY.value=U.y;li.upZ.value=U.z
  }else{li.setPosition(L.x,L.y,L.z);li.setOrientation(F.x,F.y,F.z,U.x,U.y,U.z)}
  return true
 }

 /** The orb: hum, the owner's charge loops and one-shots, the grab. */
 orb(owner:OrbAction|null,clock:PoseClock|null,pos:Vector3,visible:boolean,held:boolean){
  if(!this.ctx||!this.orbPanner)return
  placePanner(this.orbPanner,pos)
  if(held&&!this.wasHeld)this.shot('grab',1,this.orbPanner)
  this.wasHeld=held
  if(owner)this.cues(owner,this.orbHeard,'orb',this.orbPanner)
  this.hum!.set(visible?humLevel(clock,L.distanceTo(pos),LEVEL):OFF,this.dt)
  this.charge!.set(chargeLoopLevel(clock,LEVEL),this.dt)
  this.full!.set(fullLoopLevel(clock,LEVEL),this.dt)
 }

 /** A fired action's beam: fire, sustain, tail at the nearest point of the visible segment. */
 beam(action:OrbAction,clock:PoseClock,look:BeamLook,origin:Vector3,dir:Vector3){
  if(!this.ctx)return
  let v=this.byAction.get(action)
  if(!v){
   v=this.voices.find(x=>!x.action)
   if(!v)return
   v.action=action;this.byAction.set(action,v)
  }
  v.seen=this.frame
  const from=look.active?look.tail:0,to=look.active?look.head:0
  const along=Math.min(to,Math.max(from,P.copy(L).sub(origin).dot(dir)))
  placePanner(v.panner,P.copy(origin).addScaledVector(dir,along))
  this.cues(action,this.beamHeard,'beam',v.panner)
  v.loop.set(beamLoopLevel(clock,LEVEL),this.dt)
 }

 /** Per frame, last: beams no longer drawn fade out and free their voice. */
 endFrame(){
  for(const v of this.voices){
   if(v.action&&v.seen!==this.frame){this.byAction.delete(v.action);v.action=null}
   if(!v.action)v.loop.set(OFF,this.dt)
  }
 }

 private cues(action:OrbAction,heard:WeakMap<OrbAction,number>,bus:'orb'|'beam',dest:AudioNode){
  let t0=heard.get(action)
  if(t0===undefined)t0=this.now-FIRST_WINDOW_S
  else if(this.now-t0>MAX_GAP_S)t0=this.now-MAX_GAP_S
  heard.set(action,this.now)
  if(!(this.now>t0))return
  const ev=this.events;ev.length=0
  cueEvents(action,t0,this.now,ev)
  for(const e of ev)if(CUES[e.id].bus===bus)this.shot(e.id,e.stage,dest)
 }

 private shot(id:CueId,stage:number,dest:AudioNode){
  const ctx=this.ctx,buffer=this.bufferOf(id)
  if(!ctx||!buffer)return
  try{
   const lv=oneShotLevel(id,stage,SHOT)
   const src=ctx.createBufferSource();src.buffer=buffer;src.playbackRate.value=lv.rate
   const g=ctx.createGain();g.gain.value=lv.gain*CUES[id].gain
   src.connect(g);g.connect(dest)
   src.onended=()=>{src.disconnect();g.disconnect()}
   src.start()
   this.played[id]=(this.played[id]??0)+1
  }catch{/* sound is decoration */}
 }

 /** A press pouring ki into a beam: a short low thump at the orb (the hands). gain 0..1 */
 thump(gain=1){
  const ctx=this.ctx,buffer=this.bufferOf('beat')
  if(!ctx||!buffer||!this.orbPanner)return
  try{
   const src=ctx.createBufferSource();src.buffer=buffer;src.playbackRate.value=1.35
   const g=ctx.createGain();g.gain.value=.55*gain*CUES.beat.gain
   src.connect(g);g.connect(this.orbPanner)
   src.onended=()=>{src.disconnect();g.disconnect()}
   src.start()
   this.played.beat=(this.played.beat??0)+1
  }catch{/* sound is decoration */}
 }

 /** Development: play one cue at the orb (a loop plays one cycle). */
 play(id:CueId,stage=3){
  this.unlock()
  if(!this.ctx||!this.orbPanner||!(id in CUES))return false
  this.shot(id,stage,this.orbPanner)
  return true
 }
 /** Development: where each cue comes from right now. */
 report(){
  const ctx=this.ctx,cues:Record<string,string>={}
  for(const id of CUE_IDS){
   const url=cueUrl(this.baseUrl,id,SE_FILES),file=url?fileResults.get(url):undefined
   cues[id]=file?'file':url&&file===undefined&&fileLoads.has(url)?'loading':synthBuffers.has(id)?'synth':'none'
  }
  const loops={hum:!!this.hum?.playing,charge:!!this.charge?.playing,full:!!this.full?.playing,beams:this.voices.filter(v=>v.loop.playing).length}
  return {state:ctx?.state??'locked',sampleRate:ctx?.sampleRate??0,master:MASTER_GAIN,cues,played:{...this.played},loops}
 }

 dispose(){
  this.disposed=true
  window.removeEventListener('pointerdown',this.onGesture,true)
  window.removeEventListener('keydown',this.onGesture,true)
  for(const l of [this.hum,this.charge,this.full])l?.dispose()
  for(const v of this.voices){v.loop.dispose();v.panner.disconnect()}
  this.voices=[];this.byAction.clear()
  try{this.orbPanner?.disconnect();this.master?.disconnect()}catch{/* already disconnected */}
  this.orbPanner=null;this.master=null;this.hum=this.charge=this.full=null;this.ctx=null
 }
}
