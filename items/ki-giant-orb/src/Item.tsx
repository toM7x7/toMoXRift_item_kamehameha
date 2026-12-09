import {Suspense,createContext,useCallback,useContext,useEffect,useMemo,useRef,useState,useSyncExternalStore,type ReactNode} from 'react'
import {useFrame,useThree} from '@react-three/fiber'
import {Grabbable,GrabbableContext,InstanceEventContext,Interactable,ViewpointContext,createDefaultGrabbableImplementation,useItem,usePlacementState,useUsers,type GrabUseEvent,type GrabbableContextValue,type InstanceEventContextValue,type PlayerMovement,type ViewpointContextValue} from '@xrift/world-components'
import {AdditiveBlending,CanvasTexture,Color,Group,type Mesh,MeshBasicMaterial,SRGBColorSpace,type Sprite,SpriteMaterial,SphereGeometry,Vector3,type Camera,type Object3D,type Scene} from 'three'
import {avatarPoint,validVec,vrHandsWorld} from './orb/anchors.mjs'
import {createOrbClock} from './orb/clock.mjs'
import {HOLD_REFRESH_S,createHolderBook} from './orb/holder.mjs'
import {createGiantBook} from './giant/book.mjs'
import {channelFor,createRateGate,grabIdFor,interactIdFor,makeEnd,makeGo,makeHold,makeStop,makeTug,readEvent} from './giant/channel.mjs'
import {ballForce,beamEntry,beamForceOf,judgeEnd,judgeHold,surfaceContact,tugEdges,tugStep} from './giant/clash.mjs'
import {createGiantController} from './giant/controller.mjs'
import {BEAT_S,BOOM_S,FULL_S,STAGE_UP_AT,beatOf,boomRadius,heatOf,liftOf,radiusOf,sizeOf,stageOf} from './giant/rules.mjs'
import {createGiantBridge,type GiantBridge,type PoseActor} from './giant-bridge'
import {createGiantVfx,type BallLook,type GiantVfx} from './vfx/giant-vfx'
import {createPressVfx,type PressVfx} from './vfx/press-vfx'
import {createEarthVfx,type EarthVfx} from './vfx/earth-vfx'
import {createClashVfx,type ClashLook,type ClashVfx} from './vfx/clash-vfx'
import {GiantAudio} from './audio/giant-audio'
import {createWorldRay} from './giant/world-ray'
import {PhysicsRayProbe,type PhysicsRay} from './giant/physics-ray'
import {dropKi,kiLinkOf,readKi,wallNow,writeKi} from './link/ki-link.mjs'

export interface ItemProps{position?:[number,number,number];rotation?:[number,number,number];scale?:number}

/** 置いた玉は胸の高さに浮かぶ。 */
const ORB_HEIGHT=1.1
const REST_TRANSFORM={position:{x:0,y:ORB_HEIGHT,z:0},rotation:{x:0,y:0,z:0}}
const HIT_RADIUS=.3
/** 置いてある玉の半径（m）と、強く脈打つ間隔（s）。 */
const REST_R=.13,REST_BEAT_S=2.6
/** 光線の当たり判定をしない（見た目だけの物）。 */
const NO_RAYCAST=()=>{}
/** 置いてある玉の明るさの揺れ（drawRest と RestOrb のにじむ光で同じ値）。 */
const restBreath=(t:number)=>{const breath=.5+.5*Math.sin(t*2.1),ph=(t%REST_BEAT_S)/REST_BEAT_S;return {breath,beat:Math.exp(-ph*9),ph}}
const AUTO_TEXT='大玉を掲げて放つ（おまかせ）'
/** 骨が読めないときの指先の見当（アバター基準、目の高さ 1.5 m の単位）。 */
const TIP_GUESS={right:.2,up:2.0,forward:.05}
/** 持っているだけのときの指先の灯（半径 m）。 */
const HOLD_FLAME_R=.05
/** 玉の下の端を指先にどれだけ食いこませるか（半径の割合）。 */
const TIP_SINK=.08
const BURST_S=.6
/** C4：押し合いの見た目。玉の色（紫）、光線の色相が無いときの色相、決着の弾けの長さ、止められた玉の震え（押しこみと同じ物差し）。 */
const CLASH_BALL_COLOR=new Color(.62,.32,1),CLASH_DEFAULT_HUE=195,CLASH_BREAK_S=1.2,CLASH_STRAIN=.45
/** 狙いの地面を測るとき、目の高さからこれだけ上から下へ測る（m）。 */
const GROUND_PROBE_UP_M=40
/** 押しこみの入り・抜け（s）、玉の震え（半径の割合）、VR の振動の間隔（s）。 */
const PRESS_IN_S=.12,PRESS_OUT_S=.4,PRESS_TREMBLE=.025,PRESS_BUZZ_S=.25
const smooth01=(u:number)=>{u=Math.min(1,Math.max(0,u));return u*u*(3-2*u)}
/** 押しこみの強さ 0..1（構えの入り・抜けをなめらかに）。 */
const pressAmount=(act:{pressOn:boolean;pressAt:number},now:number)=>act.pressOn?smooth01((now-act.pressAt)/PRESS_IN_S):Number.isFinite(act.pressAt)?1-smooth01((now-act.pressAt)/PRESS_OUT_S):0
const AO=new Vector3(),AD=new Vector3()
/** 爆発のあと：煙と破片（s）、焦げ跡（s）。覚えておく数。 */
const BLAST_S=8,SCORCH_S=30,MAX_WAKES=6
interface Wake{pos:Vector3;groundY:number;radius:number;seed:number;t:number}
/** 画質の段：VR・スマホは 0、PC は 2。 */
const IS_MOBILE=typeof navigator!=='undefined'&&/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)
/** 開発ページだけ：?q=0|1|2 で画質の段を固定する。 */
const DEV_QUALITY=import.meta.env.DEV&&typeof location!=='undefined'&&/[?&]q=[012]/.test(location.search)?Number(/[?&]q=([012])/.exec(location.search)![1]):null
/** 行き先の下に何も見つからないとき、足元からこれだけ下を地面とみなす（m）。途中で何かに当たればそこで爆発。 */
const NO_GROUND_DROP_M=60

const GrabCtx=GrabbableContext??createContext<GrabbableContextValue>(createDefaultGrabbableImplementation())
const EventCtx=InstanceEventContext??createContext<InstanceEventContextValue|null>(null)
const ViewCtx=ViewpointContext??createContext<ViewpointContextValue|null>(null)
const GrabbableSafe=Grabbable??(({children}:{children:ReactNode})=><group position={[0,ORB_HEIGHT,0]}>{children}</group>)
const noopSubscribe=()=>()=>{}

interface RestLink{now:()=>number;hidden:boolean;bodyHeld:boolean;/** 置いてある玉の中心と真下の地面（ワールド）。RestOrb が毎フレーム書く */pos:Vector3;ground:Vector3;seen:boolean;/** 本物の玉の描画（GiantVfx）が使えるか。使えないとき（プレビューなど）は簡単な球で描く */fx:boolean}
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
 const rate=useMemo(()=>createRateGate(),[])
 const holders=useMemo(createHolderBook,[])
 const rest=useMemo<RestLink>(()=>({now:clock.now,hidden:false,bodyHeld:false,pos:new Vector3(),ground:new Vector3(),seen:false,fx:false}),[clock])
 const localId=users.localUser?.id??null
 const latest=useRef({users,events,localId,preview,viewpoint,channel:ids.channel})
 latest.current={users,events,localId,preview,viewpoint,channel:ids.channel}
 const world=useRef<Group>(null),root=useRef<Group>(null)
 const bridgeRef=useRef<GiantBridge|null>(null),vfxRef=useRef<GiantVfx|null>(null),pressRef=useRef<PressVfx|null>(null),earthRef=useRef<EarthVfx|null>(null),clashRef=useRef<ClashVfx|null>(null),quality=useRef(-1),audioRef=useRef<GiantAudio|null>(null)
 const stats=useRef({sent:0,received:0,rejected:0})
 const aimOverride=useRef<Vector3|null>(null)
 const [busy,setBusy]=useState(false),busyRef=useRef(false)

 const s=useMemo(()=>({
  actors:new Map<string,PoseActor>(),vr:new Map<string,PlayerMovement['vrTracking']>(),
  cam:new Vector3(),camDir:new Vector3(),tmp:new Vector3(),tmp2:new Vector3(),vrL:new Vector3(),vrR:new Vector3(),
  center:new Vector3(),feet:new Vector3(),from:new Vector3(),hit:new Vector3(),palmL:new Vector3(),palmR:new Vector3(),
  /** 音を鳴らした印（技・玉ごと）。 */
  heard:new WeakMap<object,{stage:number;beat:number;thrown:boolean;push:number;buzz:number;crack:number;boom:boolean;fizzle:boolean}>(),
  look:{heat:0,pulse:0,intake:0,sink:0,seed:0,groundY:0,press:0,vx:0,vy:0,vz:0} as BallLook,
  restLook:{heat:0,pulse:0,intake:0,sink:0,seed:.37,groundY:0,press:0,vx:0,vy:0,vz:0} as BallLook,
  /** 飛ぶ玉の前のフレームの位置（速度を測る）。 */
  prev:new WeakMap<object,{x:number;y:number;z:number;t:number;vx:number;vy:number;vz:number}>(),
  /** 爆発の跡（煙・破片・焦げ跡）。 */
  wakes:[] as Wake[],
  /** 放った人の体の向き（玉の狙いへ）。 */
  faceYaw:new Map<string,number>(),
  holding:new Set<string>(),
  /** 放った瞬間の玉の中心（他の人は合図の origin、自分は手元で決めた位置）。 */
  origins:new WeakMap<object,Vector3>(),
  /** ki-link に書く 1 件（使い回す）と、このフレームに書いた id。 */
  kiRec:{id:'',item:'ki-giant-orb',kind:'ball',owner:'',placement:'',shot:'',phase:'',pos:[0,0,0],dir:[0,0,0],len:0,radius:0,speed:0,power:0,push:0,live:true,hue:null} as Record<string,any>,
  kiIds:new Set<string>(),kiBeams:[] as any[],
  /** 玉ごとの、止めた光線を見失った時刻（judgeHold の覚え書き）。 */
  /** C4：押し合いの見た目（玉ごと、決着の瞬間の値をそのまま残す）。 */
  clashSnap:new WeakMap<object,{look:ClashLook;d0:number;hit:boolean;broke:boolean}>(),
  /** この画面で、止めている光線が玉から外れている玉（持ち主が放すまでの間、光線を切らず閃光も出さない）。 */
  kiSlip:new WeakSet<object>(),tmpHit:[0,0,0] as number[],
  kiMem:new WeakMap<object,{spent?:Set<string>;lostAt?:number|null;tug?:{vel?:number;since?:number};last?:number;sentAt?:number}>(),
 }),[])
 // ki-link：外したら自分の記録を消す
 useEffect(()=>()=>{dropKi(kiLinkOf(scene.userData),`ki-giant-orb:${placementId}:`,true)},[scene,placementId])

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
 const physRef=useRef<PhysicsRay|null>(null)
 type Aim={dir:number[];feet:number[];groundY:number;ground:(x:number,z:number)=>number|null;cast:(o:number[],d:number[],far:number)=>{point:number[];normal:number[]}|null}
 const aimRef=useRef(()=>null as Aim|null)
 aimRef.current=()=>{
  const id=latest.current.localId,a=id?resolveActor(id,true):null
  if(!a)return null
  readCamera()
  // 視線は向き（左右）と見下ろす角度（距離）だけに使う。行き先の距離はゲームとして強制（src/giant/rules.mjs の aimTarget）
  const d=import.meta.env.DEV&&aimOverride.current?aimOverride.current:s.camDir
  const top=a.feet.y+a.eyeHeight+GROUND_PROBE_UP_M
  return {dir:[d.x,d.y,d.z],feet:[a.feet.x,a.feet.y,a.feet.z],groundY:a.feet.y,
   // 地面＝物理の当たり（人が立つ所）と見た目の面の、高いほう。どちらも無ければ足元より下へ落ちていく（空中では爆発しない）
   ground:(x,z)=>{
    const p=physRef.current?.groundAt(x,z,top)??null,m=worldRay.groundAt(x,z,top)
    if(p==null&&m==null)return a.feet.y-NO_GROUND_DROP_M
    return Math.max(p??-Infinity,m??-Infinity)
   },
   // 通り道：物理と見た目の、近いほうに当たる
   cast:(o,dd,far)=>{
    AO.fromArray(o);AD.fromArray(dd)
    const p=physRef.current?.cast(AO,AD,far,.4)??null,m=worldRay.cast(AO,AD,far,.4)
    const h=p&&(!m||p.distance<=m.distance)?p:m
    return h?{point:h.point,normal:h.normal}:null}}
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
    case 'fire':holders.charge(e.senderId);book.fire(e.senderId,now,{held:e.held,origin:e.origin,target:e.target,k:e.k,e:e.e,hit:e.hit,groundY:e.groundY});break
    case 'press':if(!e.on||rate.allow(e.senderId,performance.now()))book.press(e.senderId,now,e.on);break
    case 'boom':book.boom(e.senderId,now,e.pos);break
    // 光線に止められた／放された（玉の持ち主が決めて送る）
    case 'stop':book.hold(e.senderId,now,true,{by:e.by,u:e.u,at:e.at,pos:e.pos});break
    case 'go':book.hold(e.senderId,now,false);break
    case 'tug':book.tug(e.senderId,now,e.pos);break
    // 押し合いの決着（C3）
    case 'end':book.end(e.senderId,now,{r:e.r,pos:e.pos,to:e.to});break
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
  const pv=createPressVfx();g.add(pv.root);pressRef.current=pv
  try{const {gl,camera}=get();pv.begin(0,camera);for(const o of pv.warmables)o.visible=true;(gl as {compile?:(o:Object3D,c:Camera,s?:Scene)=>unknown}).compile?.(pv.root,camera,scene);pv.end()}catch{/* optional */}
  const cv=createClashVfx();g.add(cv.root);clashRef.current=cv
  try{const {gl,camera}=get();cv.begin(0,camera);for(const o of cv.warmables)o.visible=true;(gl as {compile?:(o:Object3D,c:Camera,s?:Scene)=>unknown}).compile?.(cv.root,camera,scene);cv.begin(0,camera);cv.end()}catch{/* optional */}
  const ev=createEarthVfx();g.add(ev.root);earthRef.current=ev
  try{const {gl,camera}=get();ev.begin(0,camera);for(const o of ev.warmables)o.visible=true;(gl as {compile?:(o:Object3D,c:Camera,s?:Scene)=>unknown}).compile?.(ev.root,camera,scene);ev.begin(0,camera);ev.end()}catch{/* optional */}
  quality.current=-1
  return()=>{g.remove(v.root);v.dispose();vfxRef.current=null;g.remove(pv.root);pv.dispose();pressRef.current=null;g.remove(ev.root);ev.dispose();earthRef.current=null;g.remove(cv.root);cv.dispose();clashRef.current=null}
 },[get,scene])
 useEffect(()=>{
  if(preview)return
  const a=new GiantAudio();audioRef.current=a
  // 見ているだけの人にも鳴らす：画面のどこかを押した時点で音を用意する（かめはめはと同じ）。
  // 入室してからもう操作していれば今すぐ（あとから置かれた玉・VR の中で置かれた玉）
  const gesture=()=>a.unlock()
  for(const t of ['pointerdown','keydown','touchstart'])window.addEventListener(t,gesture,true)
  if((navigator as Navigator&{userActivation?:{hasBeenActive?:boolean}}).userActivation?.hasBeenActive)a.unlock()
  return()=>{for(const t of ['pointerdown','keydown','touchstart'])window.removeEventListener(t,gesture,true);a.dispose();if(audioRef.current===a)audioRef.current=null}
 },[preview])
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
 const heardOf=(o:object)=>{let h=s.heard.get(o);if(!h){h={stage:1,beat:-1,thrown:false,push:-Infinity,buzz:-Infinity,crack:-Infinity,boom:false,fizzle:false};s.heard.set(o,h)}return h}

 /**
  * ki-link（C0）：この画面にある溜め中・飛行中の玉をシーンの目印に書く。かめはめは等の別アイテムがこれを読む。
  * 書かなかった自分の記録はこのフレームで消す。
  */
 const writeKiLink=(now:number)=>{
  const link=kiLinkOf(scene.userData),wall=wallNow(),pre=`ki-giant-orb:${placementId}:`,R=s.kiRec,ids=s.kiIds
  ids.clear();R.placement=placementId
  const put=(id:string)=>{R.id=id;writeKi(link,R,wall);ids.add(id)}
  for(const act of book.acts()){
   if(act.releasedAt!=null||act.cancelledAt!=null)continue
   const a=s.actors.get(act.userId);if(!a)continue
   const held=now-act.startedAt,r=radiusOf(held)
   centerOnTip(a,r,s.tmp2)
   R.by='';R.owner=act.userId;R.shot=String(act.startedAt);R.phase='charge';s.tmp2.toArray(R.pos);R.dir[0]=R.dir[1]=R.dir[2]=0
   R.radius=r;R.speed=0;R.power=sizeOf(r);R.push=0;R.live=held>=.3;R.force=ballForce(R.power,0)
   put(pre+act.userId+':c')
  }
  for(const b of book.balls()){
   // 引き分けの爆発は少しのあいだ書き続ける（光線の持ち主の画面が、光線を切る合図として読む）
   const lingering=b.result==='draw'&&b.boomAt!=null&&now-b.boomAt<.5
   if(b.boomAt!=null&&now>=b.boomAt&&!lingering)continue
   const owner=b.userId?book.get(b.userId):undefined,pr=s.prev.get(b)
   let dx=pr?pr.vx:b.target[0]-b.pos[0],dy=pr?pr.vy:b.target[1]-b.pos[1],dz=pr?pr.vz:b.target[2]-b.pos[2]
   const l=Math.hypot(dx,dy,dz);if(l>1e-6){dx/=l;dy/=l;dz/=l}else dx=dy=dz=0
   R.owner=b.userId??'';R.shot=String(b.t0);R.phase='fly';R.pos[0]=b.pos[0];R.pos[1]=b.pos[1];R.pos[2]=b.pos[2];R.dir[0]=dx;R.dir[1]=dy;R.dir[2]=dz
   R.radius=b.radius;R.speed=b.speed
   // C4：押し合い・決着で飛ばされる間は、本当の動き（かめはめはが 1 フレーム遅れを先へ伸ばすのに使う）
   if(b.rush){const u=b.rush.from,v=b.rush.to,l=Math.hypot(v[0]-u[0],v[1]-u[1],v[2]-u[2]);if(l>1e-6){R.dir[0]=(v[0]-u[0])/l;R.dir[1]=(v[1]-u[1])/l;R.dir[2]=(v[2]-u[2])/l;R.speed=l/b.rush.dur}}
   else if(b.held&&pr){R.speed=Math.hypot(pr.vx,pr.vy,pr.vz)}
   R.power=sizeOf(b.radius);R.push=owner&&owner.ball===b?pressAmount(owner,now):0;R.live=!lingering&&!b.result
   if(lingering)R.phase='boom'
   R.by=(b.held&&!s.kiSlip.has(b))||b.result?b.heldBy:'';R.at=b.contact??R.dir;R.force=ballForce(sizeOf(b.radius),R.push);R.res=b.result||''
   put(pre+R.owner+':'+R.shot)
  }
  for(const id of link.recs.keys())if(id.startsWith(pre)&&!ids.has(id))link.recs.delete(id)
 }
 /**
  * C1：自分の飛んでいる玉に、別アイテムの光線（かめはめは）が入ったら止める／離れたら放す。決めるのは玉の持ち主だけ。
  * C2：止まっている間は押し合い。持ち主が光線の向きの線の上で玉を動かし、玉の中心を 1 秒に 10 回送る。
  */
 const judgeStops=(now:number)=>{
  const st=latest.current,me=st.localId
  const beams=readKi(kiLinkOf(scene.userData),wallNow(),{kind:'beam',notItem:'ki-giant-orb'},s.kiBeams)
  // どの画面でも：止まっている玉は、止めた光線が当たる点を自分の画面の光線の記録から測り直す（かめはめははそこで先端を切る）。
  // 点は玉の本当の表面の上。光線がかすめて外れかけても、線にいちばん近い表面の点へ動かす（古い点に残さない）
  for(const x of book.balls()){
   if(!(x.held||x.rush)||x.boomAt!=null||!x.contact)continue
   const r=beams.find(r=>r.owner===x.heldBy)
   if(!r)continue
   surfaceContact(r.pos,r.dir,x.pos,x.radius,x.contact)
   // 光線が（太さと余裕を入れても）玉に掛かっていない：持ち主が放すまで（最大 HOLD_GRACE_S＋届くまで）、光線はそのまま先へ
   if(x.held&&beamEntry(r.pos,r.dir,Infinity,r.radius,x.pos,x.radius,s.tmpHit)==null)s.kiSlip.add(x);else s.kiSlip.delete(x)
  }
  if(!me)return
  const a=book.get(me),b=a?.ball;if(!a||!b||b.boomAt!=null)return
  let mem=s.kiMem.get(b);if(!mem){mem={};s.kiMem.set(b,mem)}
  const dt=Math.min(.1,Math.max(0,now-(mem.last??now)));mem.last=now
  const d=judgeHold(b,beams,now,mem) as {t:'stop'|'go';by:string;u:number;at:number[];pos:number[]}|null
  if(d){
   const p=d.t==='stop'?makeStop(d):makeGo()
   book.hold(me,now,d.t==='stop',d.t==='stop'?d:undefined)
   if(d.t==='go')mem.tug=undefined
   if(st.events){st.events.emit(st.channel,p);stats.current.sent++}
   return
  }
  if(!b.held)return
  const r=beams.find(r=>r.owner===b.heldBy&&r.live)
  const tug=r?tugStep(b,r,ballForce(sizeOf(b.radius),pressAmount(a,now)),dt,now,mem.tug??(mem.tug={})):null
  // C3：端まで押した／上限の時間 → 決着
  const end=judgeEnd(b,r??null,tug?.edge??null,now) as {t:'end';r:'ball'|'beam'|'draw';pos:number[];to:number[]}|null
  if(end){
   book.end(me,now,end)
   if(st.events){st.events.emit(st.channel,makeEnd(end));stats.current.sent++}
   return
  }
  if(r&&st.events&&!(now-(mem.sentAt??-1)<.1)){mem.sentAt=now;st.events.emit(st.channel,makeTug(b.pos));stats.current.sent++}
 }
 /**
  * C4：光線と玉がぶつかっている所（押し合いの最中）と、決着の弾け。どの画面でも、届いた玉の状態と光線の記録から描いて鳴らす。
  * 光線の記録は前のフレームに judgeStops が読んだもの。
  */
 const drawClashes=(now:number,cv:ClashVfx|null,audio:GiantAudio|null,pv:PressVfx|null,ev:EarthVfx|null)=>{
  const me=latest.current.localId
  for(const b of book.balls()){
   let c=s.clashSnap.get(b)
   if(b.held&&b.contact&&b.boomAt==null&&!s.kiSlip.has(b)){
    const r=s.kiBeams.find((r:any)=>r.owner===b.heldBy);if(!r)continue
    const owner=b.userId?book.get(b.userId):undefined,amt=owner&&owner.ball===b?pressAmount(owner,now):0
    const fb=beamForceOf(r),fo=ballForce(sizeOf(b.radius),amt),seed=seedOf(b.userId??'')
    if(!c){c={look:{contact:new Vector3(),dir:new Vector3(),center:new Vector3(),radius:1,beamRadius:.2,beamColor:new Color(),ballColor:CLASH_BALL_COLOR,force:2,adv:0,since:0,seed},d0:NaN,hit:false,broke:false};s.clashSnap.set(b,c)}
    const L=c.look
    L.contact.fromArray(b.contact);L.dir.fromArray(r.dir);L.center.fromArray(b.pos);L.radius=b.radius;L.beamRadius=r.radius
    L.beamColor.setHSL((Number.isFinite(r.hue)?r.hue:CLASH_DEFAULT_HUE)/360,.85,.6);L.force=fb+fo;L.adv=Math.max(-1,Math.min(1,(fo-fb)/3));L.since=now-b.heldAt;L.seed=seed
    // 勝ち負けの近さ：止まった所から手元の端・奥の端までのどこにいるか
    const dist=(b.pos[0]-r.pos[0])*r.dir[0]+(b.pos[1]-r.pos[1])*r.dir[1]+(b.pos[2]-r.pos[2])*r.dir[2]
    if(!Number.isFinite(c.d0))c.d0=dist
    const E=tugEdges(b.radius,c.d0),tension=dist<=c.d0?(c.d0-dist)/Math.max(.5,c.d0-E.near):(dist-c.d0)/Math.max(.5,E.far-c.d0)
    const pr=s.prev.get(b),vel=pr?pr.vx*r.dir[0]+pr.vy*r.dir[1]+pr.vz*r.dir[2]:0
    if(!c.hit){c.hit=true;audio?.play('clashHit',L.contact,{size:sizeOf(b.radius)});if(b.userId===me)buzz()}
    cv?.contact(L)
    audio?.clash(String(b.t0)+(b.userId??''),L.contact,Math.min(1,L.force/12),Math.min(1,Math.max(0,tension)),vel)
    // 地面：ぶつかっている所の下から土煙と小石（近いほど・力が強いほど）
    const close=Math.min(1,Math.max(0,1-(L.contact.y-b.groundY-1)/(6+b.radius*.5))),k=close*Math.min(1,L.force/10)
    if(k>.02){s.hit.set(L.contact.x,b.groundY,L.contact.z);pv?.dust(s.hit,1+b.radius*.45,k,seed);ev?.pebbles(s.hit,1.4+.15*b.radius,k,seed)}
   }else if(c&&b.result&&b.resultAt!=null){
    const age=now-b.resultAt
    if(age>=0&&age<CLASH_BREAK_S){
     cv?.breakup(c.look,b.result,age)
     if(!c.broke){c.broke=true;audio?.play('clashBreak',c.look.contact,{size:sizeOf(b.radius)});if(b.userId===me)buzz()}
    }
   }
  }
 }
 /**
  * 置いてある姿：本物の大玉と同じ描き方の、手のひらほどの気の玉。ゆっくり脈打ち、まわりの気を吸いこみ、
  * ときどき強く脈打つ（溜めの段が上がる時の弾けの小さい版）。まわりのにじむ光は RestOrb の板。
  */
 const drawRest=(vfx:GiantVfx,now:number)=>{
  const {breath,beat,ph:beatPh}=restBreath(now)
  const L=s.restLook;L.heat=1.35+.25*breath+.9*beat;L.pulse=.35*breath+.65*beat;L.intake=.75+.25*breath;L.sink=0;L.press=0;L.vx=L.vy=L.vz=0;L.groundY=rest.ground.y
  const r=REST_R*(1+.04*breath+.1*beat)
  vfx.ball(rest.pos,r,L)
  if(beatPh*REST_BEAT_S<BURST_S*.5)vfx.burst(rest.pos,r,2,beatPh*REST_BEAT_S)
 }
 /** 溜めている人の玉（と弾け・足元のオーラ）。 */
 const drawCharge=(vfx:GiantVfx,a:PoseActor,act:Act,now:number)=>{
  const held=now-act.startedAt,r=radiusOf(held),beat=beatOf(held)
  const c=centerOnTip(a,r*(1+.05*beat),s.center)
  const L=s.look;L.heat=heatOf(held);L.pulse=beat;L.intake=1;L.sink=0;L.seed=seedOf(act.userId);L.groundY=a.feet.y;L.press=0;L.vx=L.vy=L.vz=0
  vfx.ball(c,r*(1+.05*beat),L)
  // 段 2 の半ばから、足元の小石が浮かぶ
  if(L.heat>1.5)earthRef.current?.pebbles(a.feet,1.2+1.3*Math.min(1,(L.heat-1.5)/1.5),Math.min(1,(L.heat-1.5)/1.5)*(1+.3*beat),L.seed)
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

  const ev=earthRef.current
  const q=import.meta.env.DEV&&DEV_QUALITY!=null?DEV_QUALITY:state.gl.xr.isPresenting||IS_MOBILE?0:2
  const cv=clashRef.current
  if(q!==quality.current){quality.current=q;vfx?.setQuality(q as 0|2);ev?.setQuality(q as 0|2);cv?.setQuality(q as 0|2)}
  vfx?.begin(now,state.camera);ev?.begin(now,state.camera);cv?.begin(now,state.camera)
  const pv=pressRef.current,audio=audioRef.current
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
    // 押しこみ：足元の地割れ（押しはじめから伸びる）、始めに重い音、VR は押している間ずっと小刻みに震える
    if(b.boomAt==null){
     const amt=pressAmount(act,now)
     if(act.pressOn&&act.pressAt>h.push){h.push=act.pressAt;h.crack=act.pressAt;s.center.fromArray(b.pos);audio?.play('push',a.feet,{size:sizeOf(b.radius),gain:1,rate:.8});if(isLocal)buzz()}
     if(amt>0&&Number.isFinite(h.crack))pv?.cracks(a.feet,yaw,1.1+1.4*sizeOf(b.radius),now-h.crack,amt,seedOf(act.userId))
     if(isLocal&&act.pressOn&&now-h.buzz>PRESS_BUZZ_S){h.buzz=now;buzz()}
    }
   }
  }
  // 放った玉と爆発
  if(vfx)for(const b of book.balls()){
   const L=s.look;L.seed=seedOf(b.userId??'');L.groundY=b.groundY;L.intake=0;L.pulse=0;L.press=0;L.vx=L.vy=L.vz=0
   const owner=b.userId?book.get(b.userId):undefined,amt=Math.max(owner&&owner.ball===b?pressAmount(owner,now):0,b.held?CLASH_STRAIN:0)
   const h=heardOf(b)
   if(b.boomAt==null||now<b.boomAt){
    // 飛んでいる玉の熱さは大きさから。押しこまれている間は震えて、ばちばちが強まる
    L.heat=Math.min(3,3*Math.min(1,.35+b.radius/10)+.5*amt);L.sink=b.sink;L.pulse=.55*amt;L.press=amt
    // 速度：前のフレームとの差（なめらかに）
    let pr=s.prev.get(b)
    if(!pr){pr={x:b.pos[0],y:b.pos[1],z:b.pos[2],t:now,vx:0,vy:0,vz:0};s.prev.set(b,pr)}
    const dt=now-pr.t
    if(dt>1e-4){const k=Math.min(1,dt/.08);pr.vx+=((b.pos[0]-pr.x)/dt-pr.vx)*k;pr.vy+=((b.pos[1]-pr.y)/dt-pr.vy)*k;pr.vz+=((b.pos[2]-pr.z)/dt-pr.vz)*k;pr.x=b.pos[0];pr.y=b.pos[1];pr.z=b.pos[2];pr.t=now}
    // 光線に止められている間は、動く向き（＝光線の向き）につぶさない（表面が光線から逃げて、ぶつかる所が浮いて見える）
    if(b.held){L.vx=L.vy=L.vz=0}else{L.vx=pr.vx;L.vy=pr.vy;L.vz=pr.vz}
    s.center.fromArray(b.pos)
    const tr=amt*b.radius*PRESS_TREMBLE
    if(tr>0)s.center.add(s.tmp.set(Math.sin(now*61+1.3),Math.sin(now*53+.2),Math.sin(now*67+2.1)).multiplyScalar(tr))
    vfx.ball(s.center,b.radius,L)
    // 玉の下の地面：低くなるほど土煙。押しこんでいると強い
    const low=Math.min(1,Math.max(0,1-(b.pos[1]-b.radius-b.groundY)/(b.radius*.8+1)))
    s.hit.set(b.pos[0],b.groundY,b.pos[2]);pv?.dust(s.hit,b.radius,low*(.3+.7*amt),seedOf(b.userId??''))
    audio?.roll(String(b.t0)+(b.userId??''),s.center,sizeOf(b.radius),b.speed,b.sink,amt)
   }else if(now-b.boomAt<BOOM_S){
    s.center.fromArray(b.boomPos!);vfx.boom(s.center,boomRadius(b.radius)*(b.boomScale??1),now-b.boomAt,L.seed)
    if(!h.boom){
     h.boom=true;audio?.play('boom',s.center,{size:sizeOf(b.radius)})
     s.wakes.push({pos:s.center.clone(),groundY:b.groundY,radius:boomRadius(b.radius)*(b.boomScale??1),seed:L.seed,t:b.boomAt})
     if(s.wakes.length>MAX_WAKES)s.wakes.shift()
    }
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
    if(vfx){tipOf(a,s.center);s.center.y+=HOLD_FLAME_R;const L=s.look;L.heat=0;L.pulse=0;L.intake=0;L.sink=0;L.press=0;L.vx=L.vy=L.vz=0;L.seed=seedOf(uid);L.groundY=a.feet.y;vfx.ball(s.center,HOLD_FLAME_R,L)}
   }
   for(const uid of s.holding)if(!holding.has(uid)){const a=resolveActor(uid,uid===st.localId);if(a)bridge.hold(a,false)}
   s.holding=holding
  }
  // 爆発の跡：煙と破片は 8 秒、焦げ跡は 30 秒
  if(ev){
   for(let i=s.wakes.length-1;i>=0;i--){const w=s.wakes[i];if(now-w.t>=SCORCH_S||now<w.t-1)s.wakes.splice(i,1)}
   for(const w of s.wakes){const age=Math.max(0,now-w.t);if(age<BLAST_S)ev.blast(w.pos,w.radius,w.groundY,age,w.seed);s.hit.set(w.pos.x,w.groundY,w.pos.z);ev.scorch(s.hit,w.radius,age,w.seed)}
  }
  drawClashes(now,cv,audio,pv,ev)
  judgeStops(now)
  writeKiLink(now)
  rest.hidden=held
  rest.fx=!!vfx
  if(vfx&&!held&&rest.seen)drawRest(vfx,now)
  vfx?.end();pv?.end();ev?.end();cv?.end();audio?.end()

  const isBusy=st.localId?book.stateOf(st.localId)!=='idle':false
  if(isBusy!==busyRef.current){busyRef.current=isBusy;setBusy(isBusy)}
  if(import.meta.env.DEV&&performance.now()/1000-lastReport.current>.05){
   lastReport.current=performance.now()/1000
   const me=st.localId?book.get(st.localId):undefined,b=me?.ball
   report.current={placementId,heldByMe:mine,heldAny:held,now,state:st.localId?book.stateOf(st.localId):null,
    act:me?{held:me.releasedAt==null?now-me.startedAt:me.held,stage:stageOf(me.releasedAt==null?now-me.startedAt:me.held),radius:radiusOf(me.releasedAt==null?now-me.startedAt:me.held),released:me.releasedAt!=null,pressOn:me.pressOn}:null,
    ball:b?{pos:b.pos.map((x:number)=>+x.toFixed(2)),speed:+b.speed.toFixed(2),held:b.held,heldBy:b.heldBy,contact:b.contact,result:b.result,rush:b.rush,boomPos:b.boomPos,tug:s.kiMem.get(b)?.tug??null,pressing:b.pressing,u:+b.u.toFixed(3),k:+b.k.toFixed(3),boomAt:b.boomAt,target:b.target,hit:b.hit}:null,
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
   report:()=>report.current,
   /** ki-link（C0）：シーンの目印に今ある記録（自分の玉も相手の光線も）。 */
   kiLink:()=>readKi(kiLinkOf(scene.userData),wallNow(),{}).map(r=>({...r,pos:[...r.pos],dir:[...r.dir],at:[...r.at]}))}
  return()=>{delete node.userData.giantDev}
 },[placementId,ids,clock,controller,book,scene])

 return <group ref={root}>
  <PhysicsRayProbe sink={physRef}/>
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
 const simple=useRef<(Mesh|null)[]>([null,null]),glow=useRef<Sprite>(null)
 const parts=useMemo(()=>{
  const core=new SphereGeometry(.1,24,16),halo=new SphereGeometry(.17,24,16)
  const coreMat=new MeshBasicMaterial({color:new Color('#ecd8ff'),toneMapped:false})
  // にじむ光：中心が白っぽい紫から外へ消える丸い板（いつもカメラを向く）
  const cv=document.createElement('canvas');cv.width=cv.height=128
  const cx=cv.getContext('2d')
  if(cx){const gr=cx.createRadialGradient(64,64,0,64,64,64);gr.addColorStop(0,'rgba(235,205,255,.9)');gr.addColorStop(.18,'rgba(176,110,255,.55)');gr.addColorStop(.45,'rgba(120,60,255,.16)');gr.addColorStop(1,'rgba(90,40,255,0)');cx.fillStyle=gr;cx.fillRect(0,0,128,128)}
  const glowTex=new CanvasTexture(cv);glowTex.colorSpace=SRGBColorSpace
  const glowMat=new SpriteMaterial({map:glowTex,transparent:true,blending:AdditiveBlending,depthWrite:false,toneMapped:false})
  const haloMat=new MeshBasicMaterial({color:new Color('#9a46ff'),transparent:true,opacity:.3,blending:AdditiveBlending,depthWrite:false,toneMapped:false})
  return {core,halo,coreMat,haloMat,glowTex,glowMat}
 },[])
 useEffect(()=>()=>{parts.core.dispose();parts.halo.dispose();parts.coreMat.dispose();parts.haloMat.dispose();parts.glowTex.dispose();parts.glowMat.dispose()},[parts])
 useFrame(()=>{
  const g=bob.current;if(!g)return
  const t=link.now()
  g.visible=!link.hidden
  if(link.bodyHeld)g.position.set(0,0,0);else g.position.set(.008*Math.sin(t*.7),.03*Math.sin(t*1.25),.008*Math.cos(t*.55))
  g.updateWorldMatrix(true,false);g.getWorldPosition(link.pos)
  link.ground.copy(link.pos);link.ground.y-=ORB_HEIGHT+g.position.y;link.seen=true
  // 本物の玉の描き方が使えるなら、簡単な球は隠す（当たりの球は残す）
  simple.current.forEach(m=>{if(m)m.visible=!link.fx})
  const gl=glow.current
  if(gl){const {breath,beat}=restBreath(t);gl.visible=link.fx;gl.scale.setScalar(.62+.06*breath+.18*beat);parts.glowMat.opacity=.45+.2*breath+.35*beat}
  parts.haloMat.opacity=.26+.08*Math.sin(t*4)
 })
 return <group ref={bob}>
  <Interactable id={autoId} interactionText={AUTO_TEXT} enabled={enabled} onInteract={onAuto}>
   <mesh name="ki-giant-hit"><sphereGeometry args={[HIT_RADIUS,24,16]}/><meshBasicMaterial colorWrite={false} depthWrite={false} transparent opacity={0}/></mesh>
  </Interactable>
  <mesh ref={m=>{simple.current[0]=m}} geometry={parts.core} material={parts.coreMat}/>
  <mesh ref={m=>{simple.current[1]=m}} geometry={parts.halo} material={parts.haloMat}/>
  {/* 当たり判定から外す：Sprite はカメラの無い光線（掴む・触るの判定）で例外を投げ、掴めなくなる（v12 の本番で起きた） */}
  <sprite ref={glow} material={parts.glowMat} visible={false} renderOrder={-1} raycast={NO_RAYCAST}/>
 </group>
}
