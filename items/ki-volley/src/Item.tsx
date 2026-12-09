import {Suspense,createContext,useCallback,useContext,useEffect,useMemo,useRef,useState,useSyncExternalStore,type ReactNode} from 'react'
import {useFrame,useThree} from '@react-three/fiber'
import {Grabbable,GrabbableContext,InstanceEventContext,Interactable,ViewpointContext,createDefaultGrabbableImplementation,useItem,usePlacementState,useUsers,useXRift,type GrabUseEvent,type GrabbableContextValue,type InstanceEventContextValue,type PlayerMovement,type ViewpointContextValue} from '@xrift/world-components'
import {AdditiveBlending,Color,Group,MeshBasicMaterial,SphereGeometry,Vector3,type Camera,type Object3D,type Scene} from 'three'
import {avatarPoint,validVec,vrHandsWorld} from './orb/anchors.mjs'
import {createOrbClock} from './orb/clock.mjs'
import {HOLD_REFRESH_S,createHolderBook} from './orb/holder.mjs'
import {createVolleyBook,type Shot,type Volley} from './volley/book.mjs'
import {channelFor,createRateGate,grabIdFor,interactIdFor,makeBeamClash,makeClash,makeHold,readEvent} from './volley/channel.mjs'
import {kiLinkOf,readKi,wallNow,writeKi} from './link/ki-link.mjs'
import {CLASH_SEND_S,clashHubOf,type Pop} from './volley/clash.mjs'
import {createVolleyController} from './volley/controller.mjs'
import {AIM_RANGE,FLASH_S,IMPACTS,MIN_RANGE,MUZZLE_S,RING_S,bulletAt,puffAt,puffCount,type BulletState,type PuffState} from './volley/flight.mjs'
import {fillAt,other,readyAt,type Hand} from './volley/rules.mjs'
import {createVolleyBridge,type PoseActor,type VolleyBridge} from './volley-bridge'
import {VolleyAudio} from './audio/volley-audio'
import {SPRITE,TIER_COLORS,createVolleyVfx,type VolleyVfx} from './vfx/volley-vfx'


export interface ItemProps{position?:[number,number,number];rotation?:[number,number,number];scale?:number}

/** The twin orbs float at chest height above the item origin. */
const ORB_HEIGHT=1.1
const REST_TRANSFORM={position:{x:0,y:ORB_HEIGHT,z:0},rotation:{x:0,y:0,z:0}}
/** Grab / interact hit sphere around the two placed orbs (v3: the orbs grew to the charge orb's size). */
const HIT_RADIUS=.46
const AUTO_TEXT='気弾を連射する（おまかせ）'
/** First person (PC): where the two palm orbs sit in view (m from the eye: right, up, forward). */
const VIEW_HAND={right:.17,up:-.15,forward:.45}
/** Without a readable skeleton: an estimate of the palms (avatar frame, 1.5 m eye units). */
const HAND_GUESS={right:.19,up:1.18,forward:.36}
const READY_FLASH_S=.14
/** How long a clash hit (ring + spark) and a clash result (the big burst) show (s). */
const HIT_FX_S=.28,RESULT_FX_S=.7
/** Glows this close to the eye (m) shrink (v6: the big bullets and flashes leaving your own palm filled the view). */
const NEAR_M=1.6
/** Bullets (about a metre across, their glow 2.4× that) shrink and dim within this distance of the eye (m). */
const NEAR_BULLET_M=5

const GrabCtx=GrabbableContext??createContext<GrabbableContextValue>(createDefaultGrabbableImplementation())
const EventCtx=InstanceEventContext??createContext<InstanceEventContextValue|null>(null)
const ViewCtx=ViewpointContext??createContext<ViewpointContextValue|null>(null)
const GrabbableSafe=Grabbable??(({children}:{children:ReactNode})=><group position={[0,ORB_HEIGHT,0]}>{children}</group>)
const noopSubscribe=()=>()=>{}
const isTyping=()=>{const el=document.activeElement;return !!el&&(el.tagName==='INPUT'||el.tagName==='TEXTAREA'||(el as HTMLElement).isContentEditable)}

/** Shared with the resting twin orbs inside the Grabbable. */
interface RestLink{now:()=>number;hidden:boolean;bodyHeld:boolean;/** World position of the twin orbs (follows the hand while the body is held). */pos:Vector3;/** World position of each orb (drawn by the VFX). */orbs:[Vector3,Vector3]}

export function Item(props:ItemProps){return <Suspense fallback={null}><KiVolley {...props}/></Suspense>}

function KiVolley({position=[0,0,0],rotation=[0,0,0],scale=1}:ItemProps){
 const {id:placementId}=useItem()
 const preview=usePlacementState().mode==='preview'
 const users=useUsers(),grab=useContext(GrabCtx),events=useContext(EventCtx),viewpoint=useContext(ViewCtx)
 const scene=useThree(s=>s.scene),get=useThree(s=>s.get)
 const ids=useMemo(()=>({grab:grabIdFor(placementId),channel:channelFor(placementId),auto:interactIdFor(placementId,'auto')}),[placementId])
 const clock=useMemo(()=>createOrbClock(),[])
 const book=useMemo(()=>createVolleyBook(),[])
 const rate=useMemo(()=>createRateGate(),[])
 const holders=useMemo(createHolderBook,[])
 // Clashes (v6): one hub per screen, shared by every placed volley item (found on the scene).
 const hub=useMemo(()=>clashHubOf(scene.userData),[scene])
 useEffect(()=>hub.register(book),[hub,book])
 const rest=useMemo<RestLink>(()=>({now:clock.now,hidden:false,bodyHeld:false,pos:new Vector3(),orbs:[new Vector3(),new Vector3()]}),[clock])
 const {baseUrl}=useXRift()
 const localId=users.localUser?.id??null
 const latest=useRef({users,events,localId,preview,viewpoint,channel:ids.channel})
 latest.current={users,events,localId,preview,viewpoint,channel:ids.channel}
 const world=useRef<Group>(null),root=useRef<Group>(null)
 const bridgeRef=useRef<VolleyBridge|null>(null),vfxRef=useRef<VolleyVfx|null>(null),audioRef=useRef<VolleyAudio|null>(null)
 const stats=useRef({sent:0,received:0,rejected:0})
 const aimOverride=useRef<Vector3|null>(null)
 const [busy,setBusy]=useState(false),busyRef=useRef(false)

 const s=useMemo(()=>({
  actors:new Map<string,PoseActor>(),vr:new Map<string,PlayerMovement['vrTracking']>(),
  cam:new Vector3(),camDir:new Vector3(),camRight:new Vector3(),camUp:new Vector3(),tmp:new Vector3(),tmp2:new Vector3(),pt:new Vector3(),
  hands:{left:new Vector3(),right:new Vector3()},vrL:new Vector3(),vrR:new Vector3(),
  bullet:undefined as BulletState|undefined,puff:undefined as PuffState|undefined,
  colors:TIER_COLORS.map(([g])=>new Color(g)),white:new Color('#fff8e0'),
  readyFlash:{left:-Infinity,right:-Infinity},readyWas:{left:1,right:1},
  holding:new Set<string>(),
  /** Each player's last heard tier (a rise plays the tier-up sound). */
  tierWas:new Map<string,number>(),
  /** The way each player's volley faces (kept after its shots are gone, so the pose does not snap back mid fade). */
  faceYaw:new Map<string,number>(),
  /** Clash hits and results still showing (drawn by the item that steps the hub). */
  fx:[] as Pop[],
  /** v7: kamehameha beams on this screen (ki-link). */
  kiBeams:[] as any[],
  /** v10: balls of other items (the giant orb) on this screen (ki-link). */
  kiBalls:[] as any[],
  beamCol:new Color('#dff6ff'),
  sideA:new Color(),sideB:new Color(),
 }),[])

 /** 0.15..1: how much of its size a glow at pos keeps (small right at the eye, full from NEAR_M on). */
 const nearScale=(pos:ArrayLike<number>)=>Math.max(.15,Math.min(1,Math.hypot(pos[0]-s.cam.x,pos[1]-s.cam.y,pos[2]-s.cam.z)/NEAR_M))
 const firstPerson=()=>(latest.current.viewpoint?.getViewpoint?.()??'first-person')==='first-person'
 /** feet / yaw / VR state of a user this frame (camera fallback when the host gives no movement). */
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

 /** The camera this frame (VR: matrixWorld of the camera the renderer uses, which includes the rig). */
 const readCamera=()=>{
  const {camera,gl}=get(),c=(gl.xr.isPresenting?gl.xr.getCamera():camera) as Camera
  c.updateMatrixWorld();const e=c.matrixWorld.elements
  s.cam.set(e[12],e[13],e[14]);s.camDir.set(-e[8],-e[9],-e[10]).normalize();s.camRight.set(e[0],e[1],e[2]).normalize();s.camUp.set(e[4],e[5],e[6]).normalize()
 }
 /**
  * Where a hand is (world). view=true: the local first-person view anchor (the palms may be out of sight).
  * Otherwise VR tracking, the posed palm, the hand bone, or an estimate.
  */
 const handOf=(a:PoseActor,side:Hand,out:Vector3,view:boolean)=>{
  if(a.isInVR&&vrHandsWorld(a.feet,a.yaw,s.vr.get(a.userId),s.vrL,s.vrR)){out.copy(side==='left'?s.vrL:s.vrR);return}
  if(view){const k=side==='left'?-1:1;out.copy(s.cam).addScaledVector(s.camRight,VIEW_HAND.right*k).addScaledVector(s.camUp,VIEW_HAND.up).addScaledVector(s.camDir,VIEW_HAND.forward);return}
  const b=bridgeRef.current
  if(b?.getPalm(a.userId,side,out))return
  if(b?.getHandPoint(a,side,out))return
  avatarPoint(a.feet,a.yaw,a.eyeHeight,{...HAND_GUESS,right:HAND_GUESS.right*(side==='left'?-1:1)},out)
 }

 /** Aim of a local shot: the body hand it leaves from (sent) and where it lands (view ray, stopped by the ground). */
 const aim=(hand:Hand|'both',_finish:boolean)=>{
  const id=latest.current.localId,a=id?resolveActor(id,true):null
  if(!a)return null
  readCamera()
  const o=s.tmp,d=s.tmp2
  if(hand==='both'){handOf(a,'left',s.hands.left,false);handOf(a,'right',s.hands.right,false);o.copy(s.hands.left).add(s.hands.right).multiplyScalar(.5)}
  else handOf(a,hand,o,false)
  // VR: along head → hand (point the arm where you want it). PC / mobile: the view.
  if(a.isInVR){d.copy(o).sub(s.cam);if(d.lengthSq()<1e-4)d.copy(s.camDir);d.normalize()}else d.copy(s.camDir)
  if(import.meta.env.DEV&&aimOverride.current)d.copy(aimOverride.current)
  let range=AIM_RANGE
  if(d.y<-.02){const tg=(a.feet.y+.05-s.cam.y)/d.y;if(tg>0)range=Math.max(MIN_RANGE,Math.min(range,tg))}
  return {origin:[o.x,o.y,o.z],target:[s.cam.x+d.x*range,s.cam.y+d.y*range,s.cam.z+d.z*range]}
 }
 const aimRef=useRef(aim);aimRef.current=aim

 const controller=useMemo(()=>createVolleyController({
  book,now:clock.now,getLocalId:()=>latest.current.localId,
  emit:p=>{const st=latest.current;if(st.events){st.events.emit(st.channel,p);stats.current.sent++}},
  aim:(h,f)=>aimRef.current(h,f),isEnabled:()=>!latest.current.preview,
  // Through your own eyes the bullets leave the palm orbs you see (the sent origin stays the body's hand).
  onShot:shot=>{
   const id=latest.current.localId,a=id?s.actors.get(id):null
   if(a&&!a.isInVR&&firstPerson()){
    readCamera()
    if(shot.hand){handOf(a,shot.hand,s.tmp,true);shot.origin=[s.tmp.x,s.tmp.y,s.tmp.z]}
    else{handOf(a,'left',s.hands.left,true);handOf(a,'right',s.hands.right,true);s.tmp.copy(s.hands.left).add(s.hands.right).multiplyScalar(.5);shot.origin=[s.tmp.x,s.tmp.y,s.tmp.z]}
   }
  },
 }),[book,clock,s])

 const bodyFollows=typeof (grab as {isHeldByMe?:unknown}).isHeldByMe==='function'
 const isMine=useCallback(()=>bodyFollows?grab.isHeldByMe(ids.grab):grab.getGrabbedId?.()===ids.grab,[grab,bodyFollows,ids.grab])
 const heldByMe=useSyncExternalStore(grab.subscribeGrabbedId??noopSubscribe,isMine,()=>false)
 const heldAny=useSyncExternalStore(grab.subscribeGrabbedId??noopSubscribe,()=>grab.isHeld?grab.isHeld(ids.grab):grab.getGrabbedId?.()===ids.grab,()=>false)
 const platformUse=useRef(false)

 // PC keys while holding: Z = left hand, X = right hand (C / V belong to the host). Mouse = the other hand.
 useEffect(()=>{
  controller.setHeld(heldByMe)
  if(!heldByMe)return
  const down=(e:KeyboardEvent)=>{
   if(e.repeat||isTyping()||get().gl.xr.isPresenting)return
   const hand=e.code==='KeyZ'?'left':e.code==='KeyX'?'right':null
   if(hand){audioRef.current?.unlock();controller.press(hand,'key')}
  }
  const mdown=(e:MouseEvent)=>{if(e.button===0&&document.pointerLockElement&&!platformUse.current){audioRef.current?.unlock();controller.press('auto','mouse')}}
  const mup=(e:MouseEvent)=>{if(e.button===0&&!platformUse.current)controller.release('auto')}
  window.addEventListener('keydown',down);window.addEventListener('mousedown',mdown);window.addEventListener('mouseup',mup)
  return()=>{window.removeEventListener('keydown',down);window.removeEventListener('mousedown',mdown);window.removeEventListener('mouseup',mup)}
 },[heldByMe,controller,get])

 // Holding, announced (the platform shares that it is held, not by whom).
 useEffect(()=>{
  if(!heldByMe||preview)return
  const send=(on:boolean)=>{const st=latest.current;if(st.events){st.events.emit(st.channel,makeHold(on));stats.current.sent++}}
  send(true);const timer=setInterval(()=>send(true),HOLD_REFRESH_S*1000)
  return()=>{clearInterval(timer);send(false)}
 },[heldByMe,preview])

 // The platform's use button (PC click, mobile button): the other hand each press; held long = the finisher.
 // In VR both triggers are read directly (each hand fires itself), so the platform's use is ignored there.
 const onUseStart=useCallback((_e:GrabUseEvent)=>{platformUse.current=true;if(get().gl.xr.isPresenting)return;audioRef.current?.unlock();controller.press('auto','grab')},[controller,get])
 const onUseEnd=useCallback(()=>{platformUse.current=true;controller.release('auto')},[controller])
 const onAuto=useCallback(()=>{audioRef.current?.unlock();controller.auto()},[controller])

 // Everyone else's shots, timed by arrival. The sender draws its own.
 useEffect(()=>{
  if(!events||preview)return
  return events.subscribe(ids.channel,data=>{
   const e=readEvent(data)
   if(!e){stats.current.rejected++;return}
   if(e.senderId===latest.current.localId)return
   stats.current.received++
   if(e.t==='hold'){holders.event(e.senderId,e.on);return}
   if(e.t==='clash'){hub.referee(e.senderId,e.foe,e.p,e.r,clock.now());return}
   if(e.t==='beam'){hub.beamReferee(e.senderId,e.by,e.shot,e.d,e.r,clock.now(),readKi(kiLinkOf(scene.userData),wallNow(),{kind:'beam',notItem:'ki-volley'}));return}
   if(e.t==='shot'&&!rate.allow(e.senderId,performance.now()))return
   holders.charge(e.senderId)
   book.add(e.senderId,clock.now(),{hand:e.hand,grade:e.grade,combo:e.combo,power:e.power,origin:e.origin,target:e.target,seq:e.seq,finish:e.t==='finish'})
  })
 },[events,preview,ids.channel,book,clock,rate,holders,hub,scene])

 useEffect(()=>{
  const bridge=createVolleyBridge(scene,clock.now);bridgeRef.current=bridge
  return()=>{bridge.dispose();bridgeRef.current=null}
 },[scene,clock])
 useEffect(()=>{
  const g=world.current;if(!g)return
  const v=createVolleyVfx();g.add(v.root);vfxRef.current=v
  try{const {gl,camera}=get();v.end();(gl as {compile?:(o:Object3D,c:Camera,s?:Scene)=>unknown}).compile?.(v.root,camera,scene)}catch{/* optional */}
  return()=>{g.remove(v.root);v.dispose();vfxRef.current=null}
 },[get,scene])
 useEffect(()=>{if(preview)return;const a=new VolleyAudio(baseUrl);audioRef.current=a;const disarm=a.armOnGesture();return()=>{disarm();a.dispose();if(audioRef.current===a)audioRef.current=null}},[preview,baseUrl])
 useEffect(()=>()=>{controller.cancel()},[controller])

 const isPresent=useCallback((userId:string)=>userId===latest.current.localId||!!latest.current.users.getMovement?.(userId),[])
 const report=useRef<Record<string,unknown>>({}),lastReport=useRef(0)
 /** Shots already heard (fired / landed). */
 const heard=useRef(new WeakMap<Shot,number>())

 /**
  * One waiting orb (palm or stand): the burning aura sprite and embers rising from it. k scales the embers with the
  * orb (1 = a palm in third person).
  */
 const drawAura=(vfx:VolleyVfx,pos:Vector3,size:number,color:Color,alpha:number,energy:number,seed:number,now:number)=>{
  vfx.sprite(SPRITE.aura,pos,size,color,alpha,energy,seed)
  const k=size/.38
  for(let i=0;i<5;i++){
   // Each ember on its own clock (golden-ratio offsets: they never line up) and its own spot around the orb.
   const ph=(now*(.7+.17*i)+seed*3.7+i*.618)%1,cyc=Math.floor(now*(.7+.17*i)+seed*3.7+i*.618),ang=cyc*2.4+i*1.3+seed*6
   const sw=Math.sin(now*3+i*2.1+seed*9)
   s.pt.set(pos.x+(.03*sw+.08*Math.cos(ang))*k,pos.y+(.05+ph*.32)*k,pos.z+.08*Math.sin(ang)*k)
   vfx.sprite(SPRITE.star,s.pt,.04*k*(1-.6*ph),color,alpha*(1-ph)*(.5+.5*Math.min(1,energy)),0,now*4+i)
  }
 }

 /** Draw the two palm orbs of one player (and, for me, the approach ring on the hand that comes next). */
 const drawHands=(vfx:VolleyVfx,a:PoseActor,v:Volley|null,view:boolean,now:number,mine:boolean)=>{
  const ext=bridgeRef.current?.extension(a.userId)
  for(const side of ['left','right'] as const){
   handOf(a,side,s.hands[side],view)
   const st=v&&now<v.endAt?v.state:null
   const fill=st?fillAt(st,side,now):1
   const tier=v&&now<v.endAt?v.tier:1
   const color=s.colors[tier]
   // Big enough to lightly cover the hand (2026-12-06, the user): the core about 12 cm, the halo past the fingers.
   // v11: the burning aura reaches further than the old glow, so a little smaller (.45 lit up the whole torso).
   const size=(view?.15:.38)*(.45+.55*fill)*(1+.1*(tier-1))
   // A thrust pushes the orb out of the palm (it becomes the bullet): it dims while the arm is out.
   const out=ext?ext[side]:0
   const flash=Math.max(0,1-(now-s.readyFlash[side])/READY_FLASH_S)
   drawAura(vfx,s.hands[side],size*(1+.08*flash),color,(.45+.55*fill)*(1-.6*out),fill+.6*flash,side==='left'?.13:.71,now)
   if(mine&&st&&st.lastShot!=null){
    const next=st.left!=null&&(st.right==null||st.left>st.right)?'right':'left'
    if(side===next&&fill<1){
     // The ring closes in on the orb: it meets it exactly when the hand is ready (= the just moment).
     vfx.sprite(SPRITE.ring,s.hands[side],size*1.6,s.white,.25+.65*fill,.28+.72*(1-fill))
    }
   }
  }
 }

 /**
  * The clash points: two colours pressing against each other at the point, a ring and a crack for every bullet that
  * lands there, and a big burst at the result (where the point ended, at the loser's hands).
  */
 const drawClashes=(vfx:VolleyVfx,now:number)=>{
  const audio=audioRef.current
  for(const p of hub.drainPops()){
   s.fx.push(p)
   if(p.kind==='hit')audio?.play('clash',p.pos,p.finish?1:.3+.25*Math.min(1.4,p.power),.92+.16*((s.fx.length*7)%11)/11)
   else audio?.play('finish',p.pos,p.result==='draw'?.8:1,.82)
  }
  s.fx=s.fx.filter(p=>now-p.t<(p.kind==='hit'?HIT_FX_S:RESULT_FX_S))
  for(const c of hub.clashes()){
   // The giant orb draws its own contact; the volley shows only its bursts there.
   if(c.result||c.kind==='orb')continue
   const P=c.point,ax=c.originB[0]-c.originA[0],ay=c.originB[1]-c.originA[1],az=c.originB[2]-c.originA[2],L=Math.hypot(ax,ay,az)||1
   // Their volleys may be in other placed items' books: the hub reads the tier off their latest shot.
   const ta=hub.tierOf(c.a),tb=c.kind==='beam'?3:hub.tierOf(c.b)
   s.sideA.copy(s.colors[ta]);if(c.kind==='beam')s.sideB.copy(s.beamCol);else s.sideB.copy(s.colors[tb])
   // The ball of clashing ki churns, and swells for a moment with every bullet that lands in it.
   let heat=0;for(const f of s.fx)if(f.kind==='hit'&&f.key===c.key)heat+=Math.max(0,1-(now-f.t)/.15)*(f.finish?2.5:.5)
   const pulse=1+.12*Math.sin(now*31)+.08*Math.sin(now*17.3)+.25*Math.min(2,heat),grow=Math.min(1,(now-c.startedAt)/.25)
   // Each side's glow leans out of the ball toward its own player: who is pushed shows in where the ball is.
   const off=.45
   s.tmp.set(P[0]-ax/L*off,P[1]-ay/L*off,P[2]-az/L*off);vfx.sprite(SPRITE.star,s.tmp,(1.6+.2*ta)*pulse*grow,s.sideA,.85,0,now*2)
   s.tmp.set(P[0]+ax/L*off,P[1]+ay/L*off,P[2]+az/L*off);vfx.sprite(SPRITE.star,s.tmp,(1.6+.2*tb)*pulse*grow,s.sideB,.85,0,-now*2.3)
   s.sideA.lerp(s.sideB,.5);vfx.sprite(SPRITE.orb,P,1.5*pulse*grow,s.sideA,.95,.35)
   vfx.sprite(SPRITE.orb,P,.8*pulse*grow,s.white,.9,.15)
  }
  for(const p of s.fx){
   const age=now-p.t
   if(p.kind==='hit'){const u=age/HIT_FX_S;vfx.sprite(SPRITE.shock,p.pos,(p.finish?2.6:1+.5*Math.min(1.4,p.power))*(.5+.5*u),s.white,(1-u)*.85,u);vfx.sprite(SPRITE.star,p.pos,(p.finish?2:.9)*(1-u),s.white,1-u,0,p.t*13)}
   else{const u=age/RESULT_FX_S;vfx.sprite(SPRITE.star,p.pos,3.2*(1-.5*u),s.white,1-u,0,p.t);vfx.sprite(SPRITE.shock,p.pos,5.5*(.3+.7*u),s.white,(1-u)*.9,u)}
  }
 }

 useFrame(state=>{
  const now=clock.now(),st=latest.current,bridge=bridgeRef.current,vfx=vfxRef.current,audio=audioRef.current
  const w=world.current
  if(w?.parent){w.parent.updateWorldMatrix(true,false);w.matrix.copy(w.parent.matrixWorld).invert();w.matrixWorldNeedsUpdate=true}
  readCamera()
  audio?.listen(state.camera)
  const mine=isMine(),held=grab.isHeld?grab.isHeld(ids.grab):mine
  controller.setHeld(mine)
  pollTriggers(state.gl.xr.getSession?.()??null,mine)
  controller.tick()
  for(const uid of book.prune(now,isPresent)){bridge?.release(uid);s.faceYaw.delete(uid);s.tierWas.delete(uid);s.actors.delete(uid);s.vr.delete(uid)}
  rest.bodyHeld=bodyFollows&&held
  // Clashes: the first item to step the hub this frame draws the clash points.
  // Kamehameha beams (another item) on this screen, from the scene's ki-link ledger (v7).
  const link=kiLinkOf(scene.userData)
  const wall=wallNow()
  const drawsClash=hub.step(now,st.localId,state.clock.elapsedTime,readKi(link,wall,{kind:'beam',notItem:'ki-volley'},s.kiBeams),readKi(link,wall,{kind:'ball',notItem:'ki-volley'},s.kiBalls))
  if(drawsClash){
   // The clash points against beams go back to the ledger as balls the beam holds (its head stops there).
   for(const r of hub.kiBalls(now))writeKi(link,r,wall)
   // Every volley stream as a beam: the giant orb stops and tugs against it (v10).
   for(const r of hub.kiStreams(now))writeKi(link,r,wall)
  }
  // As the referee (the smaller id of the two), the item I fire with sends where the point is and the result.
  if(st.localId&&st.events&&book.get(st.localId)&&!preview)for(const c of hub.clashes()){
   // Against the giant orb its owner decides and sends (the volley follows the orb's record).
   if(c.kind==='orb')continue
   if(c.a!==st.localId)continue
   let m=null
   const say=(r:'on'|'win'|'lose'|'draw')=>c.kind==='beam'?makeBeamClash(c.b,c.shot??'',c.d??0,r):makeClash(c.b,c.p,r)
   if(!c.result&&now-c.sentAt>=CLASH_SEND_S){m=say('on');c.sentAt=now}
   else if(c.result&&!c.finalSent){m=say(c.result==='a'?'win':c.result==='b'?'lose':'draw');c.finalSent=true}
   if(m){st.events.emit(st.channel,m);stats.current.sent++}
  }

  vfx?.begin(now)
  // Poses and palm orbs of everyone firing.
  const drawn=new Set<string>()
  for(const v of book.volleys()){
   const isLocal=v.userId===st.localId,a=resolveActor(v.userId,isLocal)
   if(!a)continue
   const view=isLocal&&!a.isInVR&&firstPerson()
   if(bridge&&!a.isInVR){
    // The pose faces where the shots go (in third person the camera can look elsewhere than the body).
    let last:Shot|null=null
    for(const x of book.shots())if(x.userId===v.userId)last=x
    if(last)s.faceYaw.set(v.userId,Math.atan2(-(last.target[0]-a.feet.x),-(last.target[2]-a.feet.z)))
    const yaw=s.faceYaw.get(v.userId)??a.yaw
    bridge.update(a,v,now,yaw)
   }
   if(vfx&&(now<v.endAt||isLocal&&mine)){drawHands(vfx,a,v,view,now,isLocal);drawn.add(v.userId)}
   // The volley climbs a tier: a swell (the top tier a burst), from between the hands.
   const tw=s.tierWas.get(v.userId)??v.tier
   if(audio&&v.tier>tw&&now<v.endAt&&v.finishAt==null){s.tmp.copy(s.hands.left).add(s.hands.right).multiplyScalar(.5);audio.play(v.tier>=4?'tierMax':'tier',s.tmp,v.tier>=4?.85:.55,.92+.06*v.tier)}
   s.tierWas.set(v.userId,v.tier)
   // Ready tick: the hand that comes next fills up (my own, only).
   if(isLocal&&now<v.endAt&&v.state.lastShot!=null){
    for(const side of ['left','right'] as const){
     const f=fillAt(v.state,side,now)
     if(f>=1&&s.readyWas[side]<1){s.readyFlash[side]=now;if(readyAt(v.state,side)>v.state.lastShot)audio?.play('ready',s.hands[side],.35)}
     s.readyWas[side]=f
    }
   }
  }
  // Holding without firing: the two orbs wait in the palms.
  if(vfx&&mine&&st.localId&&!drawn.has(st.localId)){const a=resolveActor(st.localId,true);if(a)drawHands(vfx,a,null,!a.isInVR&&firstPerson(),now,true)}
  const holderId=holders.update(held&&!mine,()=>null)
  if(vfx&&holderId&&!drawn.has(holderId)){const a=resolveActor(holderId,false);if(a)drawHands(vfx,a,null,false,now,false)}
  // Whoever holds the orb waits in the ready stance (upper body; the host's grab pose twisted the arm).
  if(bridge){
   const holding=new Set<string>()
   if(mine&&st.localId)holding.add(st.localId)
   if(holderId)holding.add(holderId)
   for(const uid of holding){const a=resolveActor(uid,uid===st.localId);if(!a)continue;if(!s.holding.has(uid))audio?.play('grab',rest.pos,uid===st.localId?.5:.3);if(!a.isInVR)bridge.hold(a,true,uid===st.localId&&firstPerson()?a.yaw:bridge.bodyYaw(uid)??a.yaw)}
   for(const uid of s.holding)if(!holding.has(uid)){const a=resolveActor(uid,uid===st.localId);if(a)bridge.hold(a,false)}
   s.holding=holding
  }
  rest.hidden=held
  // The twin orbs resting on their spot (hidden while held: they are in the palms then).
  if(vfx&&!held)for(const i of [0,1])drawAura(vfx,rest.orbs[i],.4,s.colors[2],1,.85,i?.89:.37,now)
  // The orbs hum near them (resting, or in the hand of whoever holds them), quieter while held.
  audio?.setHum(rest.pos,held?.07:.14)

  // Bullets, flashes, smoke.
  if(vfx){
   for(const shot of book.shots()){
    // In a clash a bullet flies to the clash point (or, having won, on through the loser) and bursts there.
    const route=hub.routeOf(shot)
    const b=s.bullet=bulletAt(shot,now,s.bullet,route==='gone'?null:route)
    if(route==='gone')b.phase='done'
    else if(route&&b.phase==='flight'&&route!==shot.target)b.alpha=Math.max(b.alpha,shot.grade==='early'?.6:1)
    const tier=shot.grade==='early'?0:shot.finish?4:shot.tier
    const color=s.colors[tier]
    const h=heard.current.get(shot)??0
    if(b.age>=0&&b.age<MUZZLE_S*(shot.finish?2.5:1))vfx.sprite(SPRITE.star,shot.origin,nearScale(shot.origin)*(shot.finish?1:.55+.15*shot.power)*(1-b.age/(MUZZLE_S*2)),color,1-b.age/(MUZZLE_S*(shot.finish?2.5:1)),0,shot.seq)
    if(b.age>=0&&h<1&&audio){
     // v8: no climbing scale (user, 2026-12-09); the body keeps its pitch (pitched up it squeaked). A timed hit plays the
     // firmer 'just' layer set; the tier lifts it a little.
     const side=shot.hand==='left'?.97:1.03,mine=shot.userId===st.localId
     audio.play(shot.finish?'finish':shot.grade==='just'?'just':'shot',shot.origin,shot.finish?1:.5+.3*shot.power,shot.finish?1:side*(1+.02*(shot.tier-1)),mine)
     if(shot.grade==='early')audio.play('break',shot.origin,.5)
     heard.current.set(shot,1)}
    if(b.phase==='flight'){const d=Math.hypot(b.pos[0]-s.cam.x,b.pos[1]-s.cam.y,b.pos[2]-s.cam.z)/NEAR_BULLET_M;vfx.comet(b.pos,b.radius*Math.max(.25,Math.min(1,d)),b.dir,b.tail,tier,b.alpha*Math.max(.35,Math.min(1,d)),(shot.seq%97)/97,shot.finish)}
    else if(IMPACTS&&b.phase==='impact'){
     const k=shot.finish?2.2:1,fa=1-b.impactAge/(FLASH_S*k),ra=b.impactAge/(RING_S*k)
     if(fa>0)vfx.sprite(SPRITE.star,b.end,(shot.finish?1.8:.6+.3*shot.power)*(.6+.4*fa),color,fa,0,shot.seq*1.7)
     if(ra<1)vfx.sprite(SPRITE.shock,b.end,(shot.finish?3.4:1.1+.5*shot.power),s.white,(1-ra)*.8,ra)
     if(h<2&&audio){audio.play(shot.finish?'finishHit':'impact',b.end,shot.finish?1.2:.35+.25*shot.power,.9+.2*((shot.seq%7)/7));heard.current.set(shot,2)}
    }
    if(IMPACTS)for(let k=0;k<puffCount(shot);k++){const p=s.puff=puffAt(shot,k,now,s.puff);if(p.alive)vfx.puff(p.pos,p.size,p.alpha,p.heat,p.seed)}
   }
   if(drawsClash)drawClashes(vfx,now)
   vfx.end()
  }else if(drawsClash)hub.drainPops()

  const isBusy=book.volleys().some(v=>now<v.endAt)
  if(isBusy!==busyRef.current){busyRef.current=isBusy;setBusy(isBusy)}
  if(import.meta.env.DEV&&performance.now()/1000-lastReport.current>.05){
   lastReport.current=performance.now()/1000
   const me=st.localId?book.get(st.localId):undefined
   report.current={placementId,heldByMe:mine,heldAny:held,busy:isBusy,now,
    volley:me?{combo:me.combo,tier:me.tier,count:me.count,endAt:me.endAt,finishAt:me.finishAt,fill:{left:fillAt(me.state,'left',now),right:fillAt(me.state,'right',now)}}:null,
    bullets:book.shots().map(x=>{const r=hub.routeOf(x),b=bulletAt(x,now,undefined,r==='gone'?null:r);return {u:x.userId,age:+(now-x.t).toFixed(3),phase:r==='gone'?'gone':b.phase,routed:!!r,pos:b.pos.map(v=>+v.toFixed(2)),r:+b.radius.toFixed(2),tail:+b.tail.toFixed(2)}}).filter(x=>x.phase==='flight'),
    shots:book.shots().length,clashes:hub.clashes().map(c=>({kind:c.kind??'volley',a:c.a,b:c.b,p:c.p,d:c.d,d0:c.d0,forceA:c.forceA,forceB:c.forceB,result:c.result,hitsA:c.hitsA,hitsB:c.hitsB,startedAt:c.startedAt,point:[...c.point]})),drawsClash,last:controller.state.last,demo:controller.state.demo,stats:{...stats.current},audio:audio?.report()??null,
    pose:(bridge as unknown as {debug?:()=>unknown})?.debug?.()??null}
  }
 })

 /** VR: each controller's trigger fires its own hand (edges only; an already-held trigger at pick-up does not count). */
 const trig=useRef<{left:boolean;right:boolean;armed:boolean}>({left:false,right:false,armed:false})
 const pollTriggers=(session:XRSession|null,mine:boolean)=>{
  const t=trig.current
  if(!session||!mine){t.armed=false;return}
  const now={left:false,right:false}
  for(const src of session.inputSources){const b=src.gamepad?.buttons?.[0];if(b&&(src.handedness==='left'||src.handedness==='right'))now[src.handedness]=b.pressed}
  if(t.armed)for(const side of ['left','right'] as const)if(now[side]&&!t[side]){audioRef.current?.unlock();controller.press(side,'xr')}
  t.left=now.left;t.right=now.right;t.armed=true
 }

 // Development hooks (dev.tsx turns them into window.__volley). Not in the item build.
 useEffect(()=>{
  if(!import.meta.env.DEV)return
  const node=root.current;if(!node)return
  node.userData.volleyDev={placementId,grabId:ids.grab,channel:ids.channel,clock,book,
   press:(hand:Hand|'auto')=>controller.press(hand,'dev'),release:(hand:Hand|'auto')=>controller.release(hand),
   auto:()=>controller.auto(),setAim:(dir:number[]|null)=>{aimOverride.current=dir?new Vector3().fromArray(dir).normalize():null},
   report:()=>report.current,unlockAudio:()=>audioRef.current?.unlock(),other}
  return()=>{delete node.userData.volleyDev}
 },[placementId,ids,clock,controller,book])

 return <group ref={root}>
  <group position={position} rotation={rotation} scale={scale}>
   <GrabbableSafe id={ids.grab} transform={REST_TRANSFORM} enabled={!preview} onUseStart={onUseStart} onUseEnd={onUseEnd}>
    <TwinOrbs link={rest} autoId={ids.auto} enabled={!preview&&!busy&&!heldAny&&!!localId} onAuto={onAuto}/>
   </GrabbableSafe>
  </group>
  <group ref={world} matrixAutoUpdate={false}/>
 </group>
}

/**
 * The resting item: two small yellow orbs circling each other (one for each hand), floating gently. Hidden while
 * someone holds it (the orbs are then drawn in their palms). The bob group carries the hit sphere too.
 */
function TwinOrbs({link,autoId,enabled,onAuto}:{link:RestLink;autoId:string;enabled:boolean;onAuto:()=>void}){
 const bob=useRef<Group>(null),spin=useRef<Group>(null)
 // The orbs themselves are drawn by the item's VFX (the aura sprite, v11); these only carry where they are.
 const orbA=useRef<Group>(null),orbB=useRef<Group>(null)
 useFrame(()=>{
  const g=bob.current,sp=spin.current;if(!g||!sp)return
  const t=link.now()
  g.visible=!link.hidden
  g.getWorldPosition(link.pos)
  if(link.bodyHeld)g.position.set(0,0,0);else g.position.set(.008*Math.sin(t*.7),.03*Math.sin(t*1.25),.008*Math.cos(t*.55))
  sp.rotation.set(.35*Math.sin(t*.4),t*1.6,.2)
  orbA.current?.getWorldPosition(link.orbs[0]);orbB.current?.getWorldPosition(link.orbs[1])
 })
 return <group ref={bob}>
  <Interactable id={autoId} interactionText={AUTO_TEXT} enabled={enabled} onInteract={onAuto}>
   <mesh name="ki-volley-hit"><sphereGeometry args={[HIT_RADIUS,24,16]}/><meshBasicMaterial colorWrite={false} depthWrite={false} transparent opacity={0}/></mesh>
  </Interactable>
  <group ref={spin}>
   <group ref={orbA} position={[-.22,0,0]}/>
   <group ref={orbB} position={[.22,0,0]}/>
  </group>
 </group>
}
