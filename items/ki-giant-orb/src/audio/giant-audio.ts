import type {Camera} from 'three'
import {Quaternion,Vector3} from 'three'

type Vec={x:number;y:number;z:number}|ArrayLike<number>
export type GiantSound=
 'stage2'|'stage3'|'beat'|'throw'|'push'|'fizzle'|'sinkStart'|'boom'|
 'clashHit'|'clashBreak'

type LoopKind='charge'|'roll'
type BufferKey=GiantSound|'chargeLoop'|'rollLoop'|'gritLoop'|'clashLoop'

interface LoopSlot{
 id:string|null
 seen:boolean
 fading:boolean
 releaseAt:number
 sources:AudioBufferSourceNode[]
 gain:GainNode
 grit:GainNode|null
 filter:BiquadFilterNode
 panner:PannerNode
 swayPhase?:number
 swayAt?:number
}

interface Voice{
 source:AudioBufferSourceNode
 gain:GainNode
 panner:PannerNode
}

const SR=24000
const TAU=Math.PI*2
const LOOP_SECONDS=4
const LOOP_LIMIT=16
const CLASH_LIMIT=2
const SHOT_LIMIT=32
const FADE_SECONDS=.25

const SOUNDS:readonly GiantSound[]=[
 'stage2','stage3','beat','throw','push','fizzle','sinkStart','boom',
 'clashHit','clashBreak',
]

const LENGTH:Record<GiantSound,number>={
 stage2:.52,
 stage3:.8,
 beat:.35,
 throw:.6,
 push:.2,
 fizzle:.4,
 sinkStart:.9,
 boom:4.5,
 clashHit:.8,
 clashBreak:1.3,
}

const LEVEL:Record<GiantSound,number>={
 stage2:.57,
 stage3:.72,
 beat:.4,
 throw:.66,
 push:.44,
 fizzle:.35,
 sinkStart:.83,
 boom:1.1,
 clashHit:.82,
 clashBreak:.92,
}

function clamp(value:number,min:number,max:number):number{
 return Number.isFinite(value)?Math.max(min,Math.min(max,value)):min
}

function finite(value:number|undefined):number{
 return typeof value==='number'&&Number.isFinite(value)?value:0
}

function position(pos:Vec,out:Vector3):void{
 if('x' in pos)out.set(finite(pos.x),finite(pos.y),finite(pos.z))
 else out.set(finite(pos[0]),finite(pos[1]),finite(pos[2]))
}

/** 読み込みごとに同じ音になる乱数。 */
function noise(seed:number):()=>number{
 let x=seed>>>0||1
 return()=>{
  x^=x<<13
  x^=x>>>17
  x^=x<<5
  return (x>>>0)/4294967296*2-1
 }
}

function seedOf(text:string):number{
 let seed=2166136261
 for(let i=0;i<text.length;i++){
  seed=Math.imul(seed^text.charCodeAt(i),16777619)
 }
 return seed>>>0
}

function coefficient(hz:number):number{
 const k=TAU*hz/SR
 return k/(1+k)
}

function attack(t:number,seconds=.002):number{
 return Math.min(1,Math.max(0,t/seconds))
}

function tail(t:number,length:number,seconds:number):number{
 const x=clamp((length-t)/seconds,0,1)
 return x*x*(3-2*x)
}

/** 周期の終端と始端でフィルターの状態を一致させる。 */
function periodicLowpass(
 input:Float32Array<ArrayBuffer>,
 hz:number,
):Float32Array<ArrayBuffer>{
 const a=Math.exp(-TAU*hz/SR)
 const b=1-a
 let state=0

 for(let i=0;i<input.length;i++)state=a*state+b*input[i]!
 state/=1-Math.pow(a,input.length)

 const out=new Float32Array(input.length)
 for(let i=0;i<input.length;i++){
  state=a*state+b*input[i]!
  out[i]=state
 }
 return out
}

function makeLoop(kind:LoopKind|'grit'):Float32Array<ArrayBuffer>{
 const n=Math.round(LOOP_SECONDS*SR)
 const white=new Float32Array(n)
 const rnd=noise(seedOf(`giant-loop-${kind}`))
 for(let i=0;i<n;i++)white[i]=rnd()

 const out=new Float32Array(n)

 if(kind==='charge'){
  const low=periodicLowpass(white,110)
  const high=periodicLowpass(white,650)

  for(let i=0;i<n;i++){
   const t=i/SR
   // 基音の倍音を残し、低域を通したのこぎり波に近づける。
   const tone=
    .32*Math.sin(TAU*55*t)+
    .12*Math.sin(TAU*110*t)+
    .065*Math.sin(TAU*165*t)+
    .04*Math.sin(TAU*220*t)+
    .13*Math.sin(TAU*82.5*t)
   const sway=
    .68+.18*Math.sin(TAU*.5*t)+.14*Math.sin(TAU*.75*t)
   out[i]=Math.tanh(tone+(high[i]!-low[i]!)*1.3*sway)*.9
  }
 }else if(kind==='roll'){
  // 積分したノイズを弱く戻し、低域へ偏らせる。
  const brown=periodicLowpass(white,12)
  const deep=periodicLowpass(brown,110)

  for(let i=0;i<n;i++){
   const t=i/SR
   const swell=.94+.06*Math.sin(TAU*.5*t)
   out[i]=Math.tanh(deep[i]!*14*swell)*.9
  }
 }else{
  const low=periodicLowpass(white,35)
  const high=periodicLowpass(white,260)

  for(let i=0;i<n;i++){
   const t=i/SR
   const pulse=.5+.5*Math.sin(TAU*11*t)
   const grind=.2+.8*pulse*pulse
   const rough=.85+.15*Math.sin(TAU*13.5*t)
   out[i]=Math.tanh((high[i]!-low[i]!)*3.2*grind*rough)*.9
  }
 }

 return out
}

/** 全成分を4秒周期にそろえた押し合いのうなり。 */
function makeClashLoop():Float32Array<ArrayBuffer>{
 const n=Math.round(LOOP_SECONDS*SR)
 const white=new Float32Array(n)
 const rnd=noise(seedOf('giant-loop-clash'))
 for(let i=0;i<n;i++)white[i]=rnd()

 const low=periodicLowpass(white,260)
 const middle=periodicLowpass(white,650)
 const high=periodicLowpass(white,1250)
 const out=new Float32Array(n)

 // 4秒で整数周期になり、位相が継ぎ目で戻る。
 const step0=54.75/SR
 const step1=55.25/SR
 const step2=55.75/SR
 let phase0=0
 let phase1=.17
 let phase2=.39

 // 三角関数は初期化時だけ計算する。
 const slowStep=TAU*.5/SR
 const slowSin=Math.sin(slowStep)
 const slowCos=Math.cos(slowStep)
 let swaySin=0
 let swayCos=1

 for(let i=0;i<n;i++){
  const x0=phase0*2-1
  const x1=phase1*2-1
  const x2=phase2*2-1

  // 値と傾きが周期境界でそろう、丸めたのこぎり波。
  const core=.68*(
   x0*(1-x0*x0)+
   x1*(1-x1*x1)+
   x2*(1-x2*x2)
  )*(.86+.14*swaySin)

  // 約400Hzと900Hzの帯域をゆっくり行き来する。
  const blend=.5+.5*swayCos
  const lower=middle[i]!-low[i]!
  const upper=high[i]!-middle[i]!
  const friction=(lower+(upper-lower)*blend)*1.8
  const mixed=core+friction
  out[i]=.9*mixed/(1+Math.abs(mixed))

  phase0+=step0
  phase1+=step1
  phase2+=step2
  if(phase0>=1)phase0-=1
  if(phase1>=1)phase1-=1
  if(phase2>=1)phase2-=1

  const nextSin=swaySin*slowCos+swayCos*slowSin
  swayCos=swayCos*slowCos-swaySin*slowSin
  swaySin=nextSin
 }

 return out
}

/** 衝突と決着の一発音。既存の一発音とは別に合成する。 */
function makeClashShot(
 kind:'clashHit'|'clashBreak',
):Float32Array<ArrayBuffer>{
 const length=LENGTH[kind]
 const out=new Float32Array(Math.round(length*SR))
 const rnd=noise(seedOf(`giant-shot-${kind}`))
 const grainStarts=new Float32Array(16)
 const grainLengths=new Float32Array(16)
 const grainLevels=new Float32Array(16)

 if(kind==='clashHit'){
  for(let i=0;i<grainStarts.length;i++){
   grainStarts[i]=i*.025+(rnd()+1)*.002
   grainLengths[i]=.01+(rnd()+1)*.004
   grainLevels[i]=.6+(rnd()+1)*.2
  }
 }

 const aSparkLow=coefficient(2500)
 const aSparkHigh=coefficient(8500)
 let sparkLow=0
 let sparkHigh=0
 let airLow=0
 let airHigh=0
 let breath=0
 let bassPhase=0
 let ringPhase=0
 let grain=0
 let previousIn=0
 let previousOut=0

 for(let i=0;i<out.length;i++){
  const t=i/SR
  const w=rnd()
  let s=0

  if(kind==='clashHit'){
   if(t<.5){
    bassPhase+=TAU*(60-18*t/.5)/SR
    s+=Math.sin(bassPhase)*1.4*
     attack(t,.0015)*Math.exp(-t*6.5)*tail(t,.5,.08)
   }

   if(t<.4){
    sparkLow+=(w-sparkLow)*aSparkLow
    sparkHigh+=(w-sparkHigh)*aSparkHigh

    while(
     grain+1<grainStarts.length&&
     t>=grainStarts[grain+1]!
    )grain++

    const age=t-grainStarts[grain]!
    const duration=grainLengths[grain]!

    if(age>=0&&age<duration){
     const remaining=1-age/duration
     const decay=1-t/.4
     const envelope=
      attack(age,.0004)*remaining*remaining*decay*decay

     s+=(sparkHigh-sparkLow)*2.2*
      grainLevels[grain]!*envelope
    }
   }

   if(t<.3){
    const center=2000-1400*t/.3
    airLow+=(w-airLow)*coefficient(center*.6)
    airHigh+=(w-airHigh)*coefficient(center*1.6)
    s+=(airHigh-airLow)*2.1*
     attack(t,.002)*Math.exp(-t*7)*tail(t,.3,.055)
   }
  }else{
   if(t<.008){
    s+=w*1.2*attack(t,.0002)*
     Math.exp(-t*700)*tail(t,.008,.003)
   }

   if(t<.05){
    ringPhase+=TAU*(4500-1000*t/.05)/SR
    s+=Math.sin(ringPhase)*.65*
     attack(t,.0003)*Math.exp(-t*70)*tail(t,.05,.012)
   }

   if(t<1.15){
    const progress=clamp((t-.15)/1,0,1)
    breath+=(w-breath)*coefficient(3000-2700*progress)
    s+=breath*1.9*attack(t,.15)*tail(t,1.15,1)
   }

   if(t<.9){
    bassPhase+=TAU*(35+15*Math.exp(-t*5))/SR
    s+=Math.sin(bassPhase)*1.35*
     attack(t,.003)*Math.exp(-t*3.4)*tail(t,.9,.12)
   }
  }

  // 直流成分と末尾のクリックを抑える。
  const clean=s-previousIn+.9979*previousOut
  previousIn=s
  previousOut=clean
  out[i]=Math.tanh(clean*.95)*.94*tail(t,length,.025)
 }

 return out
}

function makeShot(kind:GiantSound):Float32Array<ArrayBuffer>{
 if(kind==='clashHit'||kind==='clashBreak')return makeClashShot(kind)

 const length=LENGTH[kind]
 const out=new Float32Array(Math.round(length*SR))
 const rnd=noise(seedOf(`giant-shot-${kind}`))
 let lp=0
 let fast=0
 let brown=0
 let deep=0
 let phase=0
 let crackle=0
 let previousIn=0
 let previousOut=0

 const aFast=coefficient(4000)
 const aDeep=coefficient(110)

 for(let i=0;i<out.length;i++){
  const t=i/SR
  const u=t/length
  const w=rnd()
  let s=0

  fast+=(w-fast)*aFast
  brown=brown*.997+w*.045
  deep+=(brown-deep)*aDeep

  if(kind==='push'){
   const progress=Math.min(1,t/.16)
   phase+=TAU*(75-33*progress)/SR
   lp+=(w-lp)*coefficient(180)

   const kick=t<.16?
    Math.sin(phase)*1.3*attack(t)*Math.exp(-t*16)*tail(t,.16,.025):0
   const palm=t<.004?
    (w-fast)*.8*Math.pow(1-t/.004,2):0
   const grunt=t<.12?
    lp*1.7*attack(t)*Math.exp(-t*20)*tail(t,.12,.025):0

   s=kick+palm+grunt
  }else if(kind==='stage2'||kind==='stage3'){
   const big=kind==='stage3'
   const frequency=big?32+30*u:44+40*u
   phase+=TAU*frequency/SR
   lp+=(w-lp)*coefficient(180+1100*u)

   crackle=Math.max(crackle*.94,Math.abs(w)>.987?1:0)

   const lift=attack(t,.018)*Math.exp(-t*(big?3.4:5))
   const body=
    Math.sin(phase)*(big?1.1:.9)+
    Math.sin(phase*1.5)*.17+
    lp*.55
   const sparks=(w-fast)*crackle*(big?.65:.4)*Math.exp(-t*6)

   s=body*lift+sparks*attack(t)
  }else if(kind==='beat'){
   const thump=(time:number):number=>{
    if(time<0)return 0
    const integral=40*time+.18*(1-Math.exp(-time/.02))
    return Math.sin(TAU*integral)*attack(time)*Math.exp(-time*28)
   }

   lp+=(w-lp)*coefficient(140)
   s=thump(t)*1.15+thump(t-.13)*.74+
    lp*.22*attack(t)*Math.exp(-t*24)
  }else if(kind==='throw'){
   const sweep=90+650*Math.sin(Math.PI*Math.sqrt(u))
   lp+=(w-lp)*coefficient(sweep)
   phase+=TAU*(62-32*u)/SR

   const breath=attack(t,.012)*Math.exp(-t*4.8)
   s=lp*2.2*breath+
    Math.sin(phase)*.75*attack(t)*Math.exp(-t*11)
  }else if(kind==='fizzle'){
   lp+=(w-lp)*coefficient(500+1500*(1-u))
   phase+=TAU*(115-65*u)/SR

   s=(
    (w-lp)*.14*Math.exp(-t*12)+
    lp*.4*Math.exp(-t*7)+
    Math.sin(phase)*.15*Math.exp(-t*30)
   )*attack(t,.003)
  }else if(kind==='sinkStart'){
   phase+=TAU*(28+50*Math.exp(-t*15))/SR
   lp+=(w-lp)*coefficient(180+1800*Math.exp(-t*12))

   const impact=Math.sin(phase)*1.35*Math.exp(-t*7)
   const fracture=(w-fast)*.8*Math.exp(-t*27)
   const rubble=lp*1.2*Math.exp(-t*7)+deep*.9*Math.exp(-t*4)

   s=(impact+fracture+rubble)*attack(t)
  }else{
   phase+=TAU*(27+39*Math.exp(-t*15))/SR
   lp+=(w-lp)*coefficient(90+5000*Math.exp(-t*5))

   const impact=Math.sin(phase)*1.9*Math.exp(-t*9)
   const blast=lp*2.5*Math.exp(-t*11)+
    (w-fast)*.75*Math.exp(-t*32)
   const swell=.72+
    .18*Math.sin(TAU*.8*t)+
    .1*Math.sin(TAU*1.7*t)

   const thunder=(start:number):number=>{
    const age=t-start
    return age<0?0:(1-Math.exp(-age*18))*Math.exp(-age*3)
   }

   const distant=
    thunder(1.05)*.5+
    thunder(2.25)*.45+
    thunder(3.25)*.35

   const rumble=deep*(
    1.8*(1-Math.exp(-t*20))*Math.exp(-t*.7)*swell+
    distant
   )

   s=(impact+blast+rumble)*attack(t)*tail(t,length,.65)
  }

  // 直流成分と末尾のクリックを抑える。
  const clean=s-previousIn+.9979*previousOut
  previousIn=s
  previousOut=clean
  out[i]=Math.tanh(clean*.95)*.94*tail(t,length,.025)
 }

 return out
}

/** 直前の滑らかさを保ち、古い予約を積み重ねない。 */
function hold(param:AudioParam,time:number):void{
 if(typeof param.cancelAndHoldAtTime==='function'){
  param.cancelAndHoldAtTime(time)
 }else{
  const value=param.value
  param.cancelScheduledValues(time)
  param.setValueAtTime(value,time)
 }
}

function target(
 param:AudioParam,
 value:number,
 time:number,
 seconds=.045,
):void{
 hold(param,time)
 param.setTargetAtTime(value,time,seconds)
}

function movePanner(panner:PannerNode,pos:Vector3,time:number):void{
 if(panner.positionX){
  target(panner.positionX,pos.x,time,.02)
  target(panner.positionY,pos.y,time,.02)
  target(panner.positionZ,pos.z,time,.02)
 }else{
  panner.setPosition(pos.x,pos.y,pos.z)
 }
}

function disconnect(node:AudioNode|null):void{
 try{node?.disconnect()}catch{}
}

function stop(source:AudioBufferSourceNode):void{
 source.onended=null
 try{source.stop()}catch{}
 disconnect(source)
}

function nowMs():number{
 return typeof performance==='undefined'?Date.now():performance.now()
}

const GESTURES=['pointerdown','keydown','touchend'] as const
const GESTURE_OPT={capture:true,passive:true} as const

export class GiantAudio{
 private ctx:AudioContext|null=null
 private master:GainNode|null=null
 private compressor:DynamicsCompressorNode|null=null
 private buffers=new Map<BufferKey,AudioBuffer>()
 private voices=new Set<Voice>()
 private charges:LoopSlot[]=[]
 private rolls:LoopSlot[]=[]
 private clashes:LoopSlot[]=[]
 private ear=new Vector3()
 private fwd=new Vector3()
 private up=new Vector3()
 private worldRotation=new Quaternion()
 private point=new Vector3()
 private synthMs=0
 private lastError:string|null=null
 private readonly onGesture=()=>this.unlock()

 /**
  * ページのどこかをクリック・キー・タッチした時点で音を始める（自分で持って撃たない、見ている人の画面でも鳴るように。
  * 2026-12-09「大玉が第三者に聞こえない」。ブラウザーはその画面で人が操作するまで音を出させない）。
  * 入室で既に操作していれば、すぐ始める。
  */
 constructor(){
  if(typeof window==='undefined')return
  for(const e of GESTURES)window.addEventListener(e,this.onGesture,GESTURE_OPT)
  if((navigator as {userActivation?:{hasBeenActive:boolean}}).userActivation?.hasBeenActive)this.unlock()
 }

 /** 最初のユーザー操作で全バッファとループ用ノードを作る。 */
 unlock():void{
  if(!this.ctx){
   const AC=(globalThis as unknown as {
    AudioContext?:typeof AudioContext
    webkitAudioContext?:typeof AudioContext
   })
   const Constructor=AC.AudioContext??AC.webkitAudioContext
   if(!Constructor)return

   this.lastError=null
   const started=nowMs()

   try{
    const c=new Constructor({latencyHint:'interactive'})
    this.ctx=c

    const master=c.createGain()
    const compressor=c.createDynamicsCompressor()
    this.master=master
    this.compressor=compressor

    master.gain.value=.8
    compressor.threshold.value=-12
    compressor.knee.value=6
    compressor.ratio.value=16
    compressor.attack.value=.002
    compressor.release.value=.25
    master.connect(compressor).connect(c.destination)

    for(const kind of SOUNDS)this.storeBuffer(c,kind,makeShot(kind))
    this.storeBuffer(c,'chargeLoop',makeLoop('charge'))
    this.storeBuffer(c,'rollLoop',makeLoop('roll'))
    this.storeBuffer(c,'gritLoop',makeLoop('grit'))
    this.storeBuffer(c,'clashLoop',makeClashLoop())

    for(let i=0;i<LOOP_LIMIT;i++){
     this.charges.push(this.makeSlot(c,master,'charge',i))
     this.rolls.push(this.makeSlot(c,master,'roll',i))
    }
    for(let i=0;i<CLASH_LIMIT;i++){
     this.clashes.push(this.makeClashSlot(c,master,i))
    }

    this.synthMs=nowMs()-started
   }catch(error:unknown){
    this.teardown()
    this.lastError=error instanceof Error?error.message:String(error)
    return
   }
  }

  const c=this.ctx
  if(c?.state==='suspended'){
   void c.resume().catch((error:unknown)=>{
    if(this.ctx===c){
     this.lastError=error instanceof Error?error.message:String(error)
    }
   })
  }
 }

 /** 毎フレーム、カメラのワールド姿勢を耳へ反映する。 */
 listen(camera:Camera):void{
  const c=this.ctx
  if(!c||c.state!=='running')return

  camera.getWorldPosition(this.ear)
  camera.getWorldDirection(this.fwd)
  camera.getWorldQuaternion(this.worldRotation)
  this.up.set(0,1,0).applyQuaternion(this.worldRotation).normalize()

  const l=c.listener
  const t=c.currentTime

  if(l.positionX){
   target(l.positionX,this.ear.x,t,.02)
   target(l.positionY,this.ear.y,t,.02)
   target(l.positionZ,this.ear.z,t,.02)
   target(l.forwardX,this.fwd.x,t,.02)
   target(l.forwardY,this.fwd.y,t,.02)
   target(l.forwardZ,this.fwd.z,t,.02)
   target(l.upX,this.up.x,t,.02)
   target(l.upY,this.up.y,t,.02)
   target(l.upZ,this.up.z,t,.02)
  }else{
   l.setPosition(this.ear.x,this.ear.y,this.ear.z)
   l.setOrientation(
    this.fwd.x,this.fwd.y,this.fwd.z,
    this.up.x,this.up.y,this.up.z,
   )
  }
 }

 /** このフレームの利用印をリセットする。 */
 begin():void{
  const c=this.ctx
  if(!c||c.state!=='running')return

  this.beginSlots(this.charges,c.currentTime)
  this.beginSlots(this.rolls,c.currentTime)
  this.beginSlots(this.clashes,c.currentTime)
 }

 /** 溜めている人に対応するループを更新する。 */
 charge(id:string,pos:Vec,heat:number,beat:number):void{
  const c=this.ctx
  if(!c||c.state!=='running')return

  const slot=this.claim(this.charges,id,c.currentTime)
  if(!slot)return

  const t=c.currentTime
  const h=clamp(heat,0,3)
  const amount=h/3
  const pulse=h>=2.999?Math.pow(clamp(beat,0,1),2):0

  position(pos,this.point)
  movePanner(slot.panner,this.point,t)
  target(slot.gain.gain,(.045+.19*amount)*(1+.4*pulse),t)
  target(slot.filter.frequency,150+650*amount+120*pulse,t,.07)
  target(slot.sources[0]!.playbackRate,.8+.45*amount,t,.08)
 }

 /** 飛行中・めり込み中の玉に対応するループを更新する。 */
 /** press 0..1：押しこみ中は低いうなりと砂利を強める。 */
 roll(id:string,pos:Vec,size:number,speed:number,sink:number,press=0):void{
  const c=this.ctx
  if(!c||c.state!=='running')return

  const slot=this.claim(this.rolls,id,c.currentTime)
  if(!slot)return

  const t=c.currentTime
  const scale=clamp(size,0,1)
  const velocity=clamp(speed,0,250)
  const moving=velocity/(velocity+12)
  const depth=clamp(sink,0,1),push=clamp(press,0,1)

  position(pos,this.point)
  movePanner(slot.panner,this.point,t)

  target(
   slot.gain.gain,
   (.06+.18*scale)*(.25+.75*moving)*(1+.25*depth)*(1+.9*push),
   t,
  )
  target(slot.filter.frequency,155-65*scale+80*depth+140*push,t,.08)
  target(slot.sources[0]!.playbackRate,.75+.35*(1-scale)+.08*moving,t,.08)
  target(slot.sources[1]!.playbackRate,.9+.18*moving,t,.08)

  if(slot.grit)target(slot.grit.gain,Math.min(1,depth*.95+push*.55),t,.055)
 }

 /**
  * 押し合い中、毎フレーム呼ぶ。未使用になると0.25秒で消える。
  * id：押し合いのID。pos：衝突点。
  * strain 0..1：両方の力の合計/12。
  * tension 0..1：決着への近さ。vel：線上の速度、-5〜5m/s。
  */
 clash(id:string,pos:Vec,strain:number,tension:number,vel:number):void{
  const c=this.ctx
  if(!c||c.state!=='running')return

  const t=c.currentTime
  const slot=this.claim(this.clashes,id,t)
  if(!slot)return

  const strength=clamp(strain,0,1)
  const edge=clamp(tension,0,1)
  const moving=Math.abs(clamp(vel,-5,5))/5
  const elapsed=clamp(t-(slot.swayAt??t),0,.1)

  // 速度が変わっても、うねりの位相を飛ばさない。
  const phase=(
   (slot.swayPhase??0)+TAU*(.35+1.65*moving)*elapsed
  )%TAU
  slot.swayPhase=phase
  slot.swayAt=t

  const baseRate=.85+.3*edge+.03*Math.sin(TAU*.5*t)
  const motionRate=1+.04*moving*Math.sin(phase)

  position(pos,this.point)
  movePanner(slot.panner,this.point,t)
  target(slot.gain.gain,(.06+.24*strength)*(1+.3*edge),t)
  target(slot.filter.frequency,220+900*strength+700*edge,t,.07)
  target(slot.sources[0]!.playbackRate,baseRate*motionRate,t,.08)
  target(slot.sources[1]!.playbackRate,.9+.15*strength+.25*edge,t,.08)

  if(slot.grit){
   target(
    slot.grit.gain,
    clamp(.15+.5*strength+.6*edge,0,1),
    t,
    .055,
   )
  }
 }

 /** 一発の音。遅延待ちを含めて最大32音まで。 */
 play(
  kind:GiantSound,
  pos:Vec,
  opts?:{size?:number;gain?:number;rate?:number},
 ):boolean{
  const c=this.ctx
  const master=this.master
  const buffer=this.buffers.get(kind)

  if(
   !c||!master||!buffer||c.state!=='running'||
   this.voices.size>=SHOT_LIMIT
  )return false

  const size=clamp(opts?.size??.5,0,1)
  const gain=clamp(opts?.gain??1,0,2)
  if(gain===0)return false

  const variation=kind==='push'?
   clamp(opts?.rate??1,.94,1.06):
   clamp(opts?.rate??1,.5,2)

  const sizeRate=kind==='boom'?1.5-.5*size:1.12-.22*size
  const rate=sizeRate*variation
  position(pos,this.point)

  const delay=kind==='boom'?
   Math.hypot(
    this.point.x-this.ear.x,
    this.point.y-this.ear.y,
    this.point.z-this.ear.z,
   )/340:0

  let source:AudioBufferSourceNode|null=null
  let volume:GainNode|null=null
  let panner:PannerNode|null=null
  let voice:Voice|null=null

  try{
   source=c.createBufferSource()
   volume=c.createGain()
   panner=this.makePanner(c,kind==='boom')

   source.buffer=buffer
   source.playbackRate.value=rate
   volume.gain.value=LEVEL[kind]*(.55+.45*size)*gain

   if(panner.positionX){
    panner.positionX.value=this.point.x
    panner.positionY.value=this.point.y
    panner.positionZ.value=this.point.z
   }else{
    panner.setPosition(this.point.x,this.point.y,this.point.z)
   }

   source.connect(volume).connect(panner).connect(master)

   const current:Voice={source,gain:volume,panner}
   voice=current
   this.voices.add(current)
   source.onended=()=>this.finishVoice(current)
   source.start(c.currentTime+delay)
   return true
  }catch{
   if(source)stop(source)
   if(voice)this.finishVoice(voice)
   else{
    disconnect(volume)
    disconnect(panner)
   }
   return false
  }
 }

 /** 未使用になったループを0.25秒で完全に無音にする。 */
 end():void{
  const c=this.ctx
  if(!c||c.state!=='running')return

  this.endSlots(this.charges,c.currentTime)
  this.endSlots(this.rolls,c.currentTime)
  this.endSlots(this.clashes,c.currentTime)
 }

 report():Record<string,unknown>{
  let chargeLoops=0
  let rollLoops=0
  let clashLoops=0
  let fadingLoops=0

  for(const slot of this.charges){
   if(slot.id!==null){
    chargeLoops++
    if(slot.fading)fadingLoops++
   }
  }
  for(const slot of this.rolls){
   if(slot.id!==null){
    rollLoops++
    if(slot.fading)fadingLoops++
   }
  }
  for(const slot of this.clashes){
   if(slot.id!==null){
    clashLoops++
    if(slot.fading)fadingLoops++
   }
  }

  return{
   unlocked:this.ctx?.state==='running',
   buffers:this.buffers.size,
   live:this.voices.size,
   loops:chargeLoops+rollLoops+clashLoops,
   chargeLoops,
   rollLoops,
   clashLoops,
   fadingLoops,
   loopCapacity:{charge:LOOP_LIMIT,roll:LOOP_LIMIT,clash:CLASH_LIMIT},
   synthMs:this.synthMs,
   state:this.ctx?.state??'unavailable',
   lastError:this.lastError,
  }
 }

 dispose():void{
  if(typeof window!=='undefined')for(const e of GESTURES)window.removeEventListener(e,this.onGesture,GESTURE_OPT)
  this.teardown()
 }

 private teardown():void{
  const c=this.ctx
  this.ctx=null

  for(const voice of this.voices){
   stop(voice.source)
   disconnect(voice.gain)
   disconnect(voice.panner)
  }
  this.voices.clear()

  this.disposeSlots(this.charges)
  this.disposeSlots(this.rolls)
  this.disposeSlots(this.clashes)
  this.charges=[]
  this.rolls=[]
  this.clashes=[]

  disconnect(this.master)
  disconnect(this.compressor)
  this.master=null
  this.compressor=null
  this.buffers.clear()
  this.synthMs=0
  this.ear.set(0,0,0)

  if(c&&c.state!=='closed'){
   void c.close().catch(()=>{})
  }
 }

 private storeBuffer(
  c:AudioContext,
  key:BufferKey,
  data:Float32Array<ArrayBuffer>,
 ):void{
  const buffer=c.createBuffer(1,data.length,SR)
  buffer.copyToChannel(data,0)
  this.buffers.set(key,buffer)
 }

 private makePanner(c:AudioContext,boom=false):PannerNode{
  const p=c.createPanner()
  p.panningModel='HRTF'
  p.distanceModel='inverse'
  p.refDistance=boom?10:2.5
  p.maxDistance=boom?10000:250
  p.rolloffFactor=boom?.6:1
  return p
 }

 /** ループ用のノード作成はunlock内に限定する。 */
 private makeSlot(
  c:AudioContext,
  master:GainNode,
  kind:LoopKind,
  index:number,
 ):LoopSlot{
  const buffer=this.buffers.get(kind==='charge'?'chargeLoop':'rollLoop')
  const gritBuffer=this.buffers.get('gritLoop')
  if(!buffer||!gritBuffer)throw new Error('合成バッファがありません')

  const source=c.createBufferSource()
  const filter=c.createBiquadFilter()
  const gain=c.createGain()
  const panner=this.makePanner(c)
  const sources=[source]
  let grit:GainNode|null=null

  source.buffer=buffer
  source.loop=true
  source.loopStart=0
  source.loopEnd=buffer.duration
  source.playbackRate.value=kind==='charge'?.8:1

  filter.type='lowpass'
  filter.frequency.value=kind==='charge'?150:120
  filter.Q.value=.65
  gain.gain.value=0

  source.connect(filter)
  filter.connect(gain).connect(panner).connect(master)

  if(kind==='roll'){
   const gravel=c.createBufferSource()
   grit=c.createGain()
   grit.gain.value=0

   gravel.buffer=gritBuffer
   gravel.loop=true
   gravel.loopStart=0
   gravel.loopEnd=gritBuffer.duration
   gravel.playbackRate.value=1
   gravel.connect(grit).connect(filter)
   sources.push(gravel)
  }

  const slot:LoopSlot={
   id:null,
   seen:false,
   fading:false,
   releaseAt:0,
   sources,
   gain,
   grit,
   filter,
   panner,
  }

  // 同じバッファの位相が全員で重なることを避ける。
  const offset=((index*.61803398875)%1)*LOOP_SECONDS
  const startAt=c.currentTime
  for(const current of sources)current.start(startAt,offset)

  return slot
 }

 /** 押し合い用の2音源もunlock内で作る。 */
 private makeClashSlot(
  c:AudioContext,
  master:GainNode,
  index:number,
 ):LoopSlot{
  const buffer=this.buffers.get('clashLoop')
  const gritBuffer=this.buffers.get('gritLoop')
  if(!buffer||!gritBuffer)throw new Error('合成バッファがありません')

  const source=c.createBufferSource()
  const sparks=c.createBufferSource()
  const filter=c.createBiquadFilter()
  const gain=c.createGain()
  const grit=c.createGain()
  const panner=this.makePanner(c)
  const sources=[source,sparks]

  source.buffer=buffer
  source.loop=true
  source.loopStart=0
  source.loopEnd=buffer.duration
  source.playbackRate.value=.85

  sparks.buffer=gritBuffer
  sparks.loop=true
  sparks.loopStart=0
  sparks.loopEnd=gritBuffer.duration
  sparks.playbackRate.value=.9

  filter.type='lowpass'
  filter.frequency.value=220
  filter.Q.value=.65
  gain.gain.value=0
  grit.gain.value=0

  source.connect(filter)
  sparks.connect(grit).connect(filter)
  filter.connect(gain).connect(panner).connect(master)

  const startAt=c.currentTime
  const slot:LoopSlot={
   id:null,
   seen:false,
   fading:false,
   releaseAt:0,
   sources,
   gain,
   grit,
   filter,
   panner,
   swayPhase:index*Math.PI,
   swayAt:startAt,
  }

  const offset=((index*.61803398875)%1)*LOOP_SECONDS
  for(const current of sources)current.start(startAt,offset)

  return slot
 }

 private beginSlots(slots:LoopSlot[],time:number):void{
  for(const slot of slots){
   slot.seen=false
   if(slot.fading&&time>=slot.releaseAt){
    slot.id=null
    slot.fading=false
    slot.releaseAt=0
    slot.gain.gain.cancelScheduledValues(time)
    slot.gain.gain.setValueAtTime(0,time)

    if(slot.grit){
     slot.grit.gain.cancelScheduledValues(time)
     slot.grit.gain.setValueAtTime(0,time)
    }
   }
  }
 }

 private claim(slots:LoopSlot[],id:string,time:number):LoopSlot|null{
  let available:LoopSlot|null=null

  for(const slot of slots){
   if(slot.id===id){
    slot.seen=true
    if(slot.fading){
     hold(slot.gain.gain,time)
     slot.fading=false
     slot.releaseAt=0
    }
    return slot
   }
   if(slot.id===null&&available===null)available=slot
  }

  if(!available)return null
  available.id=id
  available.seen=true
  available.fading=false
  available.releaseAt=0
  return available
 }

 private endSlots(slots:LoopSlot[],time:number):void{
  for(const slot of slots){
   if(slot.id===null||slot.seen||slot.fading)continue

   slot.fading=true
   slot.releaseAt=time+FADE_SECONDS
   hold(slot.gain.gain,time)
   slot.gain.gain.linearRampToValueAtTime(0,slot.releaseAt)
  }
 }

 private finishVoice(voice:Voice):void{
  if(!this.voices.delete(voice))return
  voice.source.onended=null
  disconnect(voice.source)
  disconnect(voice.gain)
  disconnect(voice.panner)
 }

 private disposeSlots(slots:LoopSlot[]):void{
  for(const slot of slots){
   for(const source of slot.sources)stop(source)
   disconnect(slot.grit)
   disconnect(slot.filter)
   disconnect(slot.gain)
   disconnect(slot.panner)
  }
 }
}
