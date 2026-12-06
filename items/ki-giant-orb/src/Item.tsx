import {Suspense,createContext,useCallback,useContext,useEffect,useMemo,useRef,useState,useSyncExternalStore,type ReactNode} from 'react'
import {useFrame,useThree} from '@react-three/fiber'
import {Grabbable,GrabbableContext,InstanceEventContext,Interactable,ViewpointContext,createDefaultGrabbableImplementation,useItem,usePlacementState,useUsers,type GrabUseEvent,type GrabbableContextValue,type InstanceEventContextValue,type PlayerMovement,type ViewpointContextValue} from '@xrift/world-components'
import {AdditiveBlending,Color,Group,MathUtils,MeshBasicMaterial,SphereGeometry,Vector3,type Camera,type Object3D,type Scene} from 'three'
import {avatarPoint,validVec,vrHandsWorld} from './orb/anchors.mjs'
import {createOrbClock} from './orb/clock.mjs'
import {HOLD_REFRESH_S,createHolderBook} from './orb/holder.mjs'
import {createGiantBook} from './giant/book.mjs'
import {channelFor,createRateGate,grabIdFor,interactIdFor,makeHold,readEvent} from './giant/channel.mjs'
import {createGiantController} from './giant/controller.mjs'
import {BEAT_S,BOOM_S,FULL_S,STAGE_UP_AT,beatOf,boomRadius,heatOf,liftOf,radiusOf,sizeOf,stageOf} from './giant/rules.mjs'
import {createGiantBridge,type GiantBridge,type PoseActor} from './giant-bridge'
import {createGiantVfx,type BallLook,type GiantVfx} from './vfx/giant-vfx'
import {createPushVfx,type PushVfx} from './vfx/push-vfx'
import {GiantAudio} from './audio/giant-audio'
import {createWorldRay} from './giant/world-ray'

export interface ItemProps{position?:[number,number,number];rotation?:[number,number,number];scale?:number}

/** 置いた玉は胸の高さに浮かぶ。 */
const ORB_HEIGHT=1.1
const REST_TRANSFORM={position:{x:0,y:ORB_HEIGHT,z:0},rotation:{x:0,y:0,z:0}}
const HIT_RADIUS=.3
const AUTO_TEXT='大玉を掲げて放つ（おまかせ）'
/** 骨が読めないときの指先の見当（アバター基準、目の高さ 1.5 m の単位）。 */
const TIP_GUESS={right:.2,up:2.0,forward:.05}
/** 持っているだけのときの指先の灯（半径 m）。 */
const HOLD_FLAME_R=.05
/** 玉の下の端を指先にどれだけ食いこませるか（半径の割合）。 */
const TIP_SINK=.08
const BURST_S=.6
/** 一押しの見た目：気の波が玉に着くまで（s）と、全部消えるまで（s）。 */
const WAVE_TRAVEL_S=.14,PUSH_FX_S=.6
/** 骨が読めないときの両手の間の見当（押す構え）。 */
const PALMS_GUESS={right:0,up:1.45,forward:.55}
/** 一押しで玉がへこむ深さ（半径の割合）と戻り。 */
const MAX_AIM_M=160,WALL_BACK_M=1,GROUND_PROBE_UP_M=40
const PUSH_SQUASH=.07
const squashEnv=(s:number)=>s<0?0:s<.04?s/.04:Math.exp(-(s-.04)*9)

const GrabCtx=GrabbableContext??createContext<GrabbableContextValue>(createDefaultGrabbableImplementation())
const EventCtx=InstanceEventContext??createContext<InstanceEventContextValue|null>(null)
const ViewCtx=ViewpointContext??createContext<ViewpointContextValue|null>(null)
const GrabbableSafe=Grabbable??(({children}:{children:ReactNode})=><group position={[0,ORB_HEIGHT,0]}>{children}</group>)
const noopSubscribe=()=>()=>{}

interface RestLink{now:()=>number;hidden:boolean;bodyHeld:boolean}
type Act=NonNullable<ReturnType<ReturnType<typeof createGiantBook>['get']>>

export function Item(props:ItemProps){return <Suspense fallback={null}><GiantOrb {...props}/></Suspense>}

function GiantOrb({position=[0,0,0],rotation=[0,0,0],scale=1}:ItemProps){
 const {id:placementId}=useItem()
 const preview=usePlacementState().mode==='preview'
 const users=useUsers(),grab=useContext(GrabCtx),events=useContext(EventCtx),viewpoint=useContext(ViewCtx)
 const scene=useThree(s=>s.scene),get=useThree(s=>s.get)
 const ids=useMemo(()=>({grab:grabIdFor(placementId),channel:channelFor(placementId),auto:interactIdFor(placementId,'auto')}),[placementId])
 const clock=useMemo(()=>createOrbClock(),[])
 const book=useMemo(()=>createGiantBook(),[])
 const rate=useMemo(()=>createRateGate(),[]),steerRate=useMemo(()=>createRateGate(150),[])
 const holders=useMemo(createHolderBook,[])
 const rest=useMemo<RestLink>(()=>({now:clock.now,hidden:false,bodyHeld:false}),[clock])
 const localId=users.localUser?.id??null
 const latest=useRef({users,events,localId,preview,viewpoint,channel:ids.channel})
 latest.current={users,events,localId,preview,viewpoint,channel:ids.channel}
 const world=useRef<Group>(null),root=useRef<Group>(null)
 const bridgeRef=useRef<GiantBridge|null>(null),vfxRef=useRef<GiantVfx|null>(null),pushRef=useRef<PushVfx|null>(null),audioRef=useRef<GiantAudio|null>(null)
 const stats=useRef({sent:0,received:0,rejected:0})
 const aimOverride=useRef<Vector3|null>(null)
 const [busy,setBusy]=useState(false),busyRef=useRef(false)

 const s=useMemo(()=>({
  actors:new Map<string,PoseActor>(),vr:new Map<string,PlayerMovement['vrTracking']>(),
  cam:new Vector3(),camDir:new Vector3(),tmp:new Vector3(),tmp2:new Vector3(),vrL:new Vector3(),vrR:new Vector3(),
  center:new Vector3(),feet:new Vector3(),from:new Vector3(),hit:new Vector3(),palmL:new Vector3(),palmR:new Vector3(),
  /** 音を鳴らした印（技・玉ごと）。 */
  heard:new WeakMap<object,{stage:number;beat:number;thrown:boolean;push:number;sink:boolean;boom:boolean;fizzle:boolean}>(),
  look:{heat:0,pulse:0,intake:0,sink:0,seed:0,groundY:0} as BallLook,
  /** 放った人の体の向き（玉の狙いへ）。 */
  faceYaw:new Map<string,number>(),
  holding:new Set<string>(),
  /** 放った瞬間の玉の中心（他の人は合図の origin、自分は手元で決めた位置）。 */
  origins:new WeakMap<object,Vector3>(),
 }),[])

 const resolveActor=useCallback((userId:string,isLocal:boolean):PoseActor|null=>{
  const u=latest.current.users,{camera,gl}=get()
  let m:PlayerMovement|undefined,eye:number|undefined
  if(isLocal){m=u.getLocalMovement?.();eye=u.getLocalAvatarHeight?.()?.eyeHeight}
  else{m=u.getMovement?.(userId);if(!m)return null;eye=u.getAvatarHeight?.(userId)?.eyeHeight}
  let a=s.actors.get(userId)
  if(!a){a={userId,isLocal,isInVR:false,feet:new Vector3(),yaw:0,pitch:0,eyeHeight:1.5};s.actors.set(userId,a)}
  a.isLocal=isLocal;a.eyeHeight=typeof eye==='number'&&eye>.5&&eye<3?eye:1.5
  if(isLocal&&(!m||!validVec(m.position))){
   camera.getWorldPosition(s.cam);camera.getWorldDirection(s.camDir)
   a.feet.set(s.cam.x,s.cam.y-a.eyeHeight,s.cam.z);a.yaw=Math.atan2(-s.camDir.x,-s.camDir.z);a.pitch=Math.asin(Math.max(-1,Math.min(1,s.camDir.y)))
  }else if(m&&validVec(m.position)){a.feet.set(m.position.x,m.position.y,m.position.z);a.yaw=m.rotation?.yaw??0;a.pitch=m.rotation?.pitch??0}
  a.isInVR=isLocal?gl.xr.isPresenting||m?.isInVR===true:m?.isInVR===true
  s.vr.set(userId,m?.vrTracking)
  return a
 },[get,s])

 /** 今のカメラ（VR は描画に使うカメラの matrixWorld：台の分を含む）。 */
 const readCamera=()=>{
  const {camera,gl}=get(),c=(gl.xr.isPresenting?gl.xr.getCamera():camera) as Camera
  c.updateMatrixWorld();const e=c.matrixWorld.elements
  s.cam.set(e[12],e[13],e[14]);s.camDir.set(-e[8],-e[9],-e[10]).normalize()
 }
 /** 指先（world）。VR は高いほうの手、姿勢を当てていれば本物の人差し指の先、なければ見当。 */
 const tipOf=(a:PoseActor,out:Vector3)=>{
  if(a.isInVR&&vrHandsWorld(a.feet,a.yaw,s.vr.get(a.userId),s.vrL,s.vrR)){out.copy(s.vrL.y>s.vrR.y?s.vrL:s.vrR);out.y+=.08;return}
  if(bridgeRef.current?.getTip(a.userId,out))return
  avatarPoint(a.feet,a.yaw,a.eyeHeight,TIP_GUESS,out)
 }
 /** 溜めている玉の中心：小さいうちは下の端が指先に触れて乗る。大きくなるほど指先から浮かぶ（撃つ人の三人称のカメラが玉の中に入らない）。 */
 const centerOnTip=(a:PoseActor,r:number,out:Vector3)=>{tipOf(a,out);out.y+=r*(1-TIP_SINK)+liftOf(r);return out}

 const worldRay=useMemo(()=>createWorldRay(()=>get().scene,o=>{for(let p:Object3D|null=o;p;p=p.parent)if(p===root.current)return true;return false}),[get])
 type Aim={eye:number[];dir:number[];feet:number[];groundY:number;hit:number[]|null;hitIsWall:boolean;ground:(x:number,z:number,y:number|null)=>number|null}
 const aimRef=useRef(()=>null as Aim|null)
 aimRef.current=()=>{
  const id=latest.current.localId,a=id?resolveActor(id,true):null
  if(!a)return null
  readCamera()
  const d=import.meta.env.DEV&&aimOverride.current?aimOverride.current:s.camDir
  // 狙い＝画面のまん中に見えている所。線はカメラから引く（三人称で頭から引くと、遠くほど手前にずれた）。
  // 三人称はカメラと自分の間の物（自分の頭の横の壁など）を拾わないよう、頭を越えた所から測る
  const camToHead=s.cam.distanceTo(s.tmp.set(a.feet.x,a.feet.y+a.eyeHeight,a.feet.z))
  const eye=s.cam
  const hit=worldRay.cast(eye,d,MAX_AIM_M+camToHead,!a.isInVR&&camToHead>.6?camToHead+1:.4)
  // 壁に当たったら、壁の手前の足もとを狙う
  const wall=!!hit&&hit.normalY<.35
  let hp:number[]|null=hit?[...hit.point]:null
  if(hp&&wall){const hl=Math.hypot(d.x,d.z)||1;hp[0]-=d.x/hl*WALL_BACK_M;hp[2]-=d.z/hl*WALL_BACK_M}
  return {eye:[eye.x,eye.y,eye.z],dir:[d.x,d.y,d.z],feet:[a.feet.x,a.feet.y,a.feet.z],groundY:a.feet.y,hit:hp,hitIsWall:wall,
   ground:(x,z,y)=>worldRay.groundAt(x,z,y!=null?y+2:a.feet.y+a.eyeHeight+GROUND_PROBE_UP_M)}
 }
 const centerRef=useRef((_held:number)=>null as number[]|null)
 centerRef.current=held=>{
  const id=latest.current.localId,a=id?resolveActor(id,true):null
  if(!a)return null
  centerOnTip(a,radiusOf(held),s.tmp)
  return [s.tmp.x,s.tmp.y,s.tmp.z]
 }

 const controller=useMemo(()=>createGiantController({
  book,now:clock.now,getLocalId:()=>latest.current.localId,
  emit:p=>{const st=latest.current;if(st.events){st.events.emit(st.channel,p);stats.current.sent++}},
  aim:()=>aimRef.current(),ballCenter:h=>centerRef.current(h),isEnabled:()=>!latest.current.preview,
 }),[book,clock])

 const bodyFollows=typeof (grab as {isHeldByMe?:unknown}).isHeldByMe==='function'
 const isMine=useCallback(()=>bodyFollows?grab.isHeldByMe(ids.grab):grab.getGrabbedId?.()===ids.grab,[grab,bodyFollows,ids.grab])
 const heldByMe=useSyncExternalStore(grab.subscribeGrabbedId??noopSubscribe,isMine,()=>false)
 const heldAny=useSyncExternalStore(grab.subscribeGrabbedId??noopSubscribe,()=>grab.isHeld?grab.isHeld(ids.grab):grab.getGrabbedId?.()===ids.grab,()=>false)
 const platformUse=useRef(false)

 // 0.62 より前の本体向け：持っていてポインターロック中のマウス。
 useEffect(()=>{
  controller.setHeld(heldByMe)
  if(!heldByMe)return
  const mdown=(e:MouseEvent)=>{if(e.button===0&&document.pointerLockElement&&!platformUse.current){audioRef.current?.unlock();controller.press('mouse')}}
  const mup=(e:MouseEvent)=>{if(e.button===0&&!platformUse.current)controller.release()}
  window.addEventListener('mousedown',mdown);window.addEventListener('mouseup',mup)
  return()=>{window.removeEventListener('mousedown',mdown);window.removeEventListener('mouseup',mup)}
 },[heldByMe,controller])

 // 持っていると名乗る（本体は「持たれている」ことしか共有しない）。
 useEffect(()=>{
  if(!heldByMe||preview)return
  const send=(on:boolean)=>{const st=latest.current;if(st.events){st.events.emit(st.channel,makeHold(on));stats.current.sent++}}
  send(true);const timer=setInterval(()=>send(true),HOLD_REFRESH_S*1000)
  return()=>{clearInterval(timer);send(false)}
 },[heldByMe,preview])

 const onUseStart=useCallback((_e:GrabUseEvent)=>{platformUse.current=true;audioRef.current?.unlock();controller.press('grab')},[controller])
 const onUseEnd=useCallback(()=>{platformUse.current=true;controller.release()},[controller])
 const onAuto=useCallback(()=>{audioRef.current?.unlock();controller.auto()},[controller])

 // 他の人の合図（届いた時刻で再生）。送った本人は手元で描く。
 useEffect(()=>{
  if(!events||preview)return
  return events.subscribe(ids.channel,data=>{
   const e=readEvent(data)
   if(!e){stats.current.rejected++;return}
   if(e.senderId===latest.current.localId)return
   stats.current.received++
   const now=clock.now()
   switch(e.t){
    case 'hold':holders.event(e.senderId,e.on);break
    case 'charge':holders.charge(e.senderId);book.start(e.senderId,now,e.ago);break
    case 'cancel':book.cancel(e.senderId,now);break
    case 'fire':holders.charge(e.senderId);book.fire(e.senderId,now,{held:e.held,origin:e.origin,target:e.target,groundY:e.groundY});break
    case 'push':if(rate.allow(e.senderId,performance.now()))book.push(e.senderId,now,e.target);break
    case 'aim':if(steerRate.allow(e.senderId,performance.now()))book.steer(e.senderId,now,e.target);break
    case 'boom':book.boom(e.senderId,now,e.pos);break
   }
  })
 },[events,preview,ids.channel,book,clock,rate,holders])

 useEffect(()=>{
  const bridge=createGiantBridge(scene,clock.now);bridgeRef.current=bridge
  return()=>{bridge.dispose();bridgeRef.current=null}
 },[scene,clock])
 useEffect(()=>{
  const g=world.current;if(!g)return
  const v=createGiantVfx();g.add(v.root);vfxRef.current=v
  try{const {gl,camera}=get();v.begin(0,camera);v.end();for(const o of v.warmables)o.visible=true;(gl as {compile?:(o:Object3D,c:Camera,s?:Scene)=>unknown}).compile?.(v.root,camera,scene);v.begin(0,camera);v.end()}catch{/* optional */}
  const pv=createPushVfx();g.add(pv.root);pushRef.current=pv
  try{const {gl,camera}=get();pv.begin(0,camera);for(const o of pv.warmables)o.visible=true;(gl as {compile?:(o:Object3D,c:Camera,s?:Scene)=>unknown}).compile?.(pv.root,camera,scene);pv.end()}catch{/* optional */}
  return()=>{g.remove(v.root);v.dispose();vfxRef.current=null;g.remove(pv.root);pv.dispose();pushRef.current=null}
 },[get,scene])
 useEffect(()=>{if(preview)return;const a=new GiantAudio();audioRef.current=a;return()=>{a.dispose();if(audioRef.current===a)audioRef.current=null}},[preview])
 useEffect(()=>()=>{controller.cancel()},[controller])

 const isPresent=useCallback((userId:string)=>userId===latest.current.localId||!!latest.current.users.getMovement?.(userId),[])
 const report=useRef<Record<string,unknown>>({}),lastReport=useRef(0)

 /** VR：一押しごとに両手のコントローラーを短く震わせる。 */
 const buzz=()=>{
  const session=get().gl.xr.getSession?.();if(!session)return
  for(const src of session.inputSources){
   const gp=src.gamepad as (Gamepad&{hapticActuators?:{pulse?:(v:number,ms:number)=>unknown}[]})|null|undefined
   try{if(gp?.vibrationActuator?.playEffect)void gp.vibrationActuator.playEffect('dual-rumble',{duration:45,strongMagnitude:.8,weakMagnitude:.4});else gp?.hapticActuators?.[0]?.pulse?.(.8,45)}catch{/* optional */}
  }
 }
 /** 押す人の両手のひらの間（world）。VR は両手の中点、姿勢があれば手のひら、なければ見当。 */
 const palmsOf=(a:PoseActor,out:Vector3)=>{
  if(a.isInVR&&vrHandsWorld(a.feet,a.yaw,s.vr.get(a.userId),s.vrL,s.vrR)){out.copy(s.vrL).add(s.vrR).multiplyScalar(.5);return out}
  const b=bridgeRef.current
  if(b?.getPalm(a.userId,'left',s.palmL)&&b.getPalm(a.userId,'right',s.palmR)){out.copy(s.palmL).add(s.palmR).multiplyScalar(.5);return out}
  const yaw=s.faceYaw.get(a.userId)??a.yaw
  return avatarPoint(a.feet,yaw,a.eyeHeight,PALMS_GUESS,out)
 }
 /** 連打の速さ（0..1）：直前 1 秒の押した回数（8 回で 1）。 */
 const pushPower=(pushes:number[],now:number)=>{let n=0;for(const t of pushes)if(now-t<1&&now>=t)n++;return Math.min(1,n/8)}
 const heardOf=(o:object)=>{let h=s.heard.get(o);if(!h){h={stage:1,beat:-1,thrown:false,push:-Infinity,sink:false,boom:false,fizzle:false};s.heard.set(o,h)}return h}

 /** 撃った本人の視線が自分の玉を通るとき 1（玉を薄くして、向こうの狙う先を見せる）。 */
 const seeThrough=(c:Vector3,r:number)=>{
  s.hit.copy(c).sub(s.cam);const dist=s.hit.length()
  if(dist<=r*1.02)return .6
  const ang=Math.acos(Math.min(1,s.hit.dot(s.camDir)/dist)),angR=Math.asin(Math.min(1,r/dist))
  return 1-MathUtils.smoothstep(ang,angR*.75,angR*1.05)
 }
 /** 溜めている人の玉（と弾け・足元のオーラ）。 */
 const drawCharge=(vfx:GiantVfx,a:PoseActor,act:Act,now:number)=>{
  const held=now-act.startedAt,r=radiusOf(held),beat=beatOf(held)
  const c=centerOnTip(a,r*(1+.05*beat),s.center)
  const L=s.look;L.heat=heatOf(held);L.pulse=beat;L.intake=1;L.sink=0;L.seed=seedOf(act.userId);L.groundY=a.feet.y
  vfx.ball(c,r*(1+.05*beat),L)
  for(let i=0;i<STAGE_UP_AT.length;i++){const age=held-STAGE_UP_AT[i];if(age>=0&&age<BURST_S)vfx.burst(c,r,i+2,age)}
  if(L.heat>2)vfx.aura(a.feet,1.1+.6*(L.heat-2),Math.min(1,(L.heat-2)*1.5)*(1+.4*beat))
  const audio=audioRef.current
  if(audio){
   audio.charge(act.userId,c,L.heat,beat)
   const h=heardOf(act),stage=stageOf(held)
   if(stage>h.stage){h.stage=stage;audio.play(stage>=3?'stage3':'stage2',c,{size:sizeOf(r)})}
   const k=held>FULL_S?Math.floor((held-FULL_S)/BEAT_S):-1
   if(k>h.beat){h.beat=k;audio.play('beat',c,{size:1})}
  }
 }

 useFrame(state=>{
  const now=clock.now(),st=latest.current,bridge=bridgeRef.current,vfx=vfxRef.current
  const w=world.current
  if(w?.parent){w.parent.updateWorldMatrix(true,false);w.matrix.copy(w.parent.matrixWorld).invert();w.matrixWorldNeedsUpdate=true}
  readCamera()
  const mine=isMine(),held=grab.isHeld?grab.isHeld(ids.grab):mine
  controller.setHeld(mine)
  controller.tick()
  for(const uid of book.tick(now,isPresent)){bridge?.release(uid);s.faceYaw.delete(uid)}
  rest.bodyHeld=bodyFollows&&held

  vfx?.begin(now,state.camera)
  const pv=pushRef.current,audio=audioRef.current
  pv?.begin(now,state.camera);audio?.listen(state.camera);audio?.begin()
  const acting=new Set<string>()
  for(const act of book.acts()){
   const isLocal=act.userId===st.localId,a=resolveActor(act.userId,isLocal)
   if(!a)continue
   acting.add(act.userId)
   // 体の向き：溜めている間は体の向きのまま、放ったら狙いへ。
   if(act.ball){const t=act.ball.target;s.faceYaw.set(act.userId,Math.atan2(-(t[0]-a.feet.x),-(t[2]-a.feet.z)))}
   const yaw=s.faceYaw.get(act.userId)??bridge?.bodyYaw(act.userId)??a.yaw
   if(bridge&&!a.isInVR)bridge.update(a,act,now,yaw)
   if(vfx&&act.releasedAt==null&&act.cancelledAt==null)drawCharge(vfx,a,act,now)
   // 不発：小さく弾けて消える
   if(vfx&&act.cancelledAt!=null&&now-act.cancelledAt<BURST_S){
    const r=radiusOf(act.cancelledAt-act.startedAt);vfx.burst(centerOnTip(a,r,s.center),r,1,now-act.cancelledAt)
    const h=heardOf(act);if(!h.fizzle){h.fizzle=true;audio?.play('fizzle',s.center,{size:sizeOf(r)})}
   }
   const b=act.ball
   if(b){
    const h=heardOf(act)
    if(!h.thrown&&now>=act.releasedAt!){h.thrown=true;s.center.fromArray(b.pos);audio?.play('throw',s.center,{size:sizeOf(b.radius)})}
    // 一押しの手応え：手元の閃光 → 気の波が玉へ走る → 玉の表面に波紋。音と VR の振動は押した瞬間。
    if(b.boomAt==null||now-b.boomAt<PUSH_FX_S){
     const power=pushPower(act.pushes,now)
     palmsOf(a,s.from)
     for(const t of act.pushes){
      const age=now-t
      if(age<0||age>PUSH_FX_S)continue
      s.center.fromArray(b.pos)
      s.hit.copy(s.from).sub(s.center);const d=s.hit.length()
      if(d<1e-3)continue
      s.hit.multiplyScalar(b.radius/d).add(s.center)
      pv?.palm(s.from,.25+.15*power,age,power)
      pv?.wave(s.from,s.hit,.3+.6*sizeOf(b.radius)+.3*power,age,power)
      if(age>=WAVE_TRAVEL_S)pv?.dent(s.center,b.radius,s.hit,age-WAVE_TRAVEL_S,power)
      if(t>h.push){h.push=t;audio?.play('push',s.from,{size:sizeOf(b.radius),gain:.85+.3*power,rate:.94+.12*Math.random()});if(isLocal)buzz()}
     }
    }
   }
  }
  // 放った玉と爆発
  if(vfx)for(const b of book.balls()){
   const L=s.look;L.seed=seedOf(b.userId??'');L.groundY=b.groundY;L.intake=0;L.pulse=0
   const owner=b.userId?book.get(b.userId):undefined,pushes=owner?.ball===b?owner.pushes:[]
   const h=heardOf(b)
   if(b.boomAt==null||now<b.boomAt){
    // 飛んでいる玉の熱さは大きさから。連打が速いほど明るく、押した瞬間はへこんで光る
    const power=pushPower(pushes,now)
    let sq=0;for(const t of pushes)sq=Math.max(sq,squashEnv(now-t-WAVE_TRAVEL_S))
    L.heat=Math.min(3,3*Math.min(1,.35+b.radius/10)+.6*power);L.sink=b.sink;L.pulse=Math.min(1,.7*sq+.35*power)
    s.center.fromArray(b.pos);L.clear=b.userId===st.localId?seeThrough(s.center,b.radius):0
    vfx.ball(s.center,b.radius*(1-PUSH_SQUASH*sq),L);L.clear=0
    audio?.roll(String(b.t0)+(b.userId??''),s.center,sizeOf(b.radius),b.speed,b.sink)
    if(b.sinking&&!h.sink){h.sink=true;s.hit.set(b.pos[0],b.groundY,b.pos[2]);audio?.play('sinkStart',s.hit,{size:sizeOf(b.radius)})}
   }else if(now-b.boomAt<BOOM_S){
    s.center.fromArray(b.boomPos!);vfx.boom(s.center,boomRadius(b.radius),now-b.boomAt,L.seed)
    if(!h.boom){h.boom=true;audio?.play('boom',s.center,{size:sizeOf(b.radius)})}
   }
  }
  // 持っているだけ：右の指先に小さな灯（体は持つ構え）
  const holderId=holders.update(held&&!mine,()=>null)
  if(bridge){
   const holding=new Set<string>()
   if(mine&&st.localId&&!acting.has(st.localId))holding.add(st.localId)
   if(holderId&&!acting.has(holderId))holding.add(holderId)
   for(const uid of holding){
    const a=resolveActor(uid,uid===st.localId);if(!a)continue
    if(!a.isInVR)bridge.hold(a,true,bridge.bodyYaw(uid)??a.yaw)
    if(vfx){tipOf(a,s.center);s.center.y+=HOLD_FLAME_R;const L=s.look;L.heat=0;L.pulse=0;L.intake=0;L.sink=0;L.seed=seedOf(uid);L.groundY=a.feet.y;vfx.ball(s.center,HOLD_FLAME_R,L)}
   }
   for(const uid of s.holding)if(!holding.has(uid)){const a=resolveActor(uid,uid===st.localId);if(a)bridge.hold(a,false)}
   s.holding=holding
  }
  rest.hidden=held
  vfx?.end();pv?.end();audio?.end()

  const isBusy=st.localId?book.stateOf(st.localId)!=='idle':false
  if(isBusy!==busyRef.current){busyRef.current=isBusy;setBusy(isBusy)}
  if(import.meta.env.DEV&&performance.now()/1000-lastReport.current>.05){
   lastReport.current=performance.now()/1000
   const me=st.localId?book.get(st.localId):undefined,b=me?.ball
   report.current={placementId,heldByMe:mine,heldAny:held,now,state:st.localId?book.stateOf(st.localId):null,
    act:me?{held:me.releasedAt==null?now-me.startedAt:me.held,stage:stageOf(me.releasedAt==null?now-me.startedAt:me.held),radius:radiusOf(me.releasedAt==null?now-me.startedAt:me.held),released:me.releasedAt!=null,pushes:me.pushes.length}:null,
    ball:b?{pos:b.pos.map((x:number)=>+x.toFixed(2)),speed:+b.speed.toFixed(2),sinking:b.sinking,sink:+b.sink.toFixed(2),boomAt:b.boomAt,pushes:b.pushes,target:b.target}:null,
    balls:book.balls().length,last:controller.state.last,stats:{...stats.current},audio:audioRef.current?.report()??null,
    pose:(bridge as unknown as {debug?:()=>unknown})?.debug?.()??null}
  }
 })

 // 開発用（dev.tsx が window.__giant にする）。アイテムのビルドには入らない。
 useEffect(()=>{
  if(!import.meta.env.DEV)return
  const node=root.current;if(!node)return
  node.userData.giantDev={placementId,grabId:ids.grab,channel:ids.channel,clock,book,
   press:()=>controller.press('dev'),release:()=>controller.release(),auto:()=>controller.auto(),unlockAudio:()=>audioRef.current?.unlock(),
   setAim:(dir:number[]|null)=>{aimOverride.current=dir?new Vector3().fromArray(dir).normalize():null},
   report:()=>report.current}
  return()=>{delete node.userData.giantDev}
 },[placementId,ids,clock,controller,book])

 return <group ref={root}>
  <group position={position} rotation={rotation} scale={scale}>
   <GrabbableSafe id={ids.grab} transform={REST_TRANSFORM} enabled={!preview} onUseStart={onUseStart} onUseEnd={onUseEnd}>
    <RestOrb link={rest} autoId={ids.auto} enabled={!preview&&!busy&&!heldAny&&!!localId} onAuto={onAuto}/>
   </GrabbableSafe>
  </group>
  <group ref={world} matrixAutoUpdate={false}/>
 </group>
}

/** 人ごとの模様のずらし（0..1）。 */
function seedOf(id:string){let h=2166136261;for(let i=0;i<id.length;i++){h^=id.charCodeAt(i);h=Math.imul(h,16777619)}return ((h>>>0)%1000)/1000}

/** 置いてある姿：赤橙の小さな太陽が浮かぶ。持たれている間は隠れる（指先に灯る）。 */
function RestOrb({link,autoId,enabled,onAuto}:{link:RestLink;autoId:string;enabled:boolean;onAuto:()=>void}){
 const bob=useRef<Group>(null)
 const parts=useMemo(()=>{
  const core=new SphereGeometry(.1,24,16),halo=new SphereGeometry(.17,24,16)
  const coreMat=new MeshBasicMaterial({color:new Color('#ffd9a0'),toneMapped:false})
  const haloMat=new MeshBasicMaterial({color:new Color('#ff5a14'),transparent:true,opacity:.3,blending:AdditiveBlending,depthWrite:false,toneMapped:false})
  return {core,halo,coreMat,haloMat}
 },[])
 useEffect(()=>()=>{parts.core.dispose();parts.halo.dispose();parts.coreMat.dispose();parts.haloMat.dispose()},[parts])
 useFrame(()=>{
  const g=bob.current;if(!g)return
  const t=link.now()
  g.visible=!link.hidden
  if(link.bodyHeld)g.position.set(0,0,0);else g.position.set(.008*Math.sin(t*.7),.03*Math.sin(t*1.25),.008*Math.cos(t*.55))
  parts.haloMat.opacity=.26+.08*Math.sin(t*4)
 })
 return <group ref={bob}>
  <Interactable id={autoId} interactionText={AUTO_TEXT} enabled={enabled} onInteract={onAuto}>
   <mesh name="ki-giant-hit"><sphereGeometry args={[HIT_RADIUS,24,16]}/><meshBasicMaterial colorWrite={false} depthWrite={false} transparent opacity={0}/></mesh>
  </Interactable>
  <mesh geometry={parts.core} material={parts.coreMat}/>
  <mesh geometry={parts.halo} material={parts.haloMat}/>
 </group>
}
