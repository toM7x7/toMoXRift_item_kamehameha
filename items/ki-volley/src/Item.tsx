import {Suspense,createContext,useCallback,useContext,useEffect,useMemo,useRef,useState,useSyncExternalStore,type ReactNode} from 'react'
import {useFrame,useThree} from '@react-three/fiber'
import {Grabbable,GrabbableContext,InstanceEventContext,Interactable,ViewpointContext,createDefaultGrabbableImplementation,useItem,usePlacementState,useUsers,type GrabUseEvent,type GrabbableContextValue,type InstanceEventContextValue,type PlayerMovement,type ViewpointContextValue} from '@xrift/world-components'
import {AdditiveBlending,Color,Group,MeshBasicMaterial,SphereGeometry,Vector3,type Camera,type Object3D,type Scene} from 'three'
import {avatarPoint,validVec,vrHandsWorld} from './orb/anchors.mjs'
import {createOrbClock} from './orb/clock.mjs'
import {HOLD_REFRESH_S,createHolderBook} from './orb/holder.mjs'
import {createVolleyBook,type Shot,type Volley} from './volley/book.mjs'
import {channelFor,createRateGate,grabIdFor,interactIdFor,makeHold,readEvent} from './volley/channel.mjs'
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
const HIT_RADIUS=.36
const AUTO_TEXT='気弾を連射する（おまかせ）'
/** First person (PC): where the two palm orbs sit in view (m from the eye: right, up, forward). */
const VIEW_HAND={right:.17,up:-.15,forward:.45}
/** Without a readable skeleton: an estimate of the palms (avatar frame, 1.5 m eye units). */
const HAND_GUESS={right:.19,up:1.18,forward:.36}
const READY_FLASH_S=.14

const GrabCtx=GrabbableContext??createContext<GrabbableContextValue>(createDefaultGrabbableImplementation())
const EventCtx=InstanceEventContext??createContext<InstanceEventContextValue|null>(null)
const ViewCtx=ViewpointContext??createContext<ViewpointContextValue|null>(null)
const GrabbableSafe=Grabbable??(({children}:{children:ReactNode})=><group position={[0,ORB_HEIGHT,0]}>{children}</group>)
const noopSubscribe=()=>()=>{}
const isTyping=()=>{const el=document.activeElement;return !!el&&(el.tagName==='INPUT'||el.tagName==='TEXTAREA'||(el as HTMLElement).isContentEditable)}

/** Shared with the resting twin orbs inside the Grabbable. */
interface RestLink{now:()=>number;hidden:boolean;bodyHeld:boolean}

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
 const rest=useMemo<RestLink>(()=>({now:clock.now,hidden:false,bodyHeld:false}),[clock])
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
  cam:new Vector3(),camDir:new Vector3(),camRight:new Vector3(),camUp:new Vector3(),tmp:new Vector3(),tmp2:new Vector3(),
  hands:{left:new Vector3(),right:new Vector3()},vrL:new Vector3(),vrR:new Vector3(),
  bullet:undefined as BulletState|undefined,puff:undefined as PuffState|undefined,
  colors:TIER_COLORS.map(([g])=>new Color(g)),white:new Color('#fff8e0'),
  readyFlash:{left:-Infinity,right:-Infinity},readyWas:{left:1,right:1},
  holding:new Set<string>(),
  /** The way each player's volley faces (kept after its shots are gone, so the pose does not snap back mid fade). */
  faceYaw:new Map<string,number>(),
 }),[])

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
   if(e.t==='shot'&&!rate.allow(e.senderId,performance.now()))return
   holders.charge(e.senderId)
   book.add(e.senderId,clock.now(),{hand:e.hand,grade:e.grade,combo:e.combo,power:e.power,origin:e.origin,target:e.target,seq:e.seq,finish:e.t==='finish'})
  })
 },[events,preview,ids.channel,book,clock,rate,holders])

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
 useEffect(()=>{if(preview)return;const a=new VolleyAudio();audioRef.current=a;return()=>{a.dispose();if(audioRef.current===a)audioRef.current=null}},[preview])
 useEffect(()=>()=>{controller.cancel()},[controller])

 const isPresent=useCallback((userId:string)=>userId===latest.current.localId||!!latest.current.users.getMovement?.(userId),[])
 const report=useRef<Record<string,unknown>>({}),lastReport=useRef(0)
 /** Shots already heard (fired / landed). */
 const heard=useRef(new WeakMap<Shot,number>())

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
   const size=(view?.12:.36)*(.45+.55*fill)*(1+.1*(tier-1))
   // A thrust pushes the orb out of the palm (it becomes the bullet): it dims while the arm is out.
   const out=ext?ext[side]:0
   const flash=Math.max(0,1-(now-s.readyFlash[side])/READY_FLASH_S)
   vfx.sprite(SPRITE.orb,s.hands[side],size*(1+.5*flash),color,(.35+.65*fill)*(1-.6*out),.25*flash+.08*Math.sin(now*9))
   if(mine&&st&&st.lastShot!=null){
    const next=st.left!=null&&(st.right==null||st.left>st.right)?'right':'left'
    if(side===next&&fill<1){
     // The ring closes in on the orb: it meets it exactly when the hand is ready (= the just moment).
     vfx.sprite(SPRITE.ring,s.hands[side],size*1.6,s.white,.25+.65*fill,.28+.72*(1-fill))
    }
   }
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
  for(const uid of book.prune(now,isPresent)){bridge?.release(uid);s.faceYaw.delete(uid);s.actors.delete(uid);s.vr.delete(uid)}
  rest.bodyHeld=bodyFollows&&held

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
   for(const uid of holding){const a=resolveActor(uid,uid===st.localId);if(a&&!a.isInVR)bridge.hold(a,true,uid===st.localId&&firstPerson()?a.yaw:bridge.bodyYaw(uid)??a.yaw)}
   for(const uid of s.holding)if(!holding.has(uid)){const a=resolveActor(uid,uid===st.localId);if(a)bridge.hold(a,false)}
   s.holding=holding
  }
  rest.hidden=held

  // Bullets, flashes, smoke.
  if(vfx){
   for(const shot of book.shots()){
    const b=s.bullet=bulletAt(shot,now,s.bullet)
    const tier=shot.grade==='early'?0:shot.finish?4:shot.tier
    const color=s.colors[tier]
    const h=heard.current.get(shot)??0
    if(b.age>=0&&b.age<MUZZLE_S*(shot.finish?2.5:1))vfx.sprite(SPRITE.star,shot.origin,(shot.finish?.8:.42+.12*shot.power)*(1-b.age/(MUZZLE_S*2)),color,1-b.age/(MUZZLE_S*(shot.finish?2.5:1)),0,shot.seq)
    if(b.age>=0&&h<1&&audio){audio.play(shot.finish?'finish':shot.grade==='just'?'just':'shot',shot.origin,shot.finish?1:.45+.35*shot.power,shot.hand==='left'?.96:1.04);heard.current.set(shot,1)}
    if(b.phase==='flight')vfx.comet(b.pos,b.radius,b.dir,b.tail,tier,b.alpha,(shot.seq%97)/97,shot.finish)
    else if(IMPACTS&&b.phase==='impact'){
     const k=shot.finish?2.2:1,fa=1-b.impactAge/(FLASH_S*k),ra=b.impactAge/(RING_S*k)
     if(fa>0)vfx.sprite(SPRITE.star,b.end,(shot.finish?1.8:.6+.3*shot.power)*(.6+.4*fa),color,fa,0,shot.seq*1.7)
     if(ra<1)vfx.sprite(SPRITE.shock,b.end,(shot.finish?3.4:1.1+.5*shot.power),s.white,(1-ra)*.8,ra)
     if(h<2&&audio){audio.play(shot.finish?'finishHit':'impact',b.end,shot.finish?1.2:.35+.25*shot.power,.9+.2*((shot.seq%7)/7));heard.current.set(shot,2)}
    }
    if(IMPACTS)for(let k=0;k<puffCount(shot);k++){const p=s.puff=puffAt(shot,k,now,s.puff);if(p.alive)vfx.puff(p.pos,p.size,p.alpha,p.heat,p.seed)}
   }
   vfx.end()
  }

  const isBusy=book.volleys().some(v=>now<v.endAt)
  if(isBusy!==busyRef.current){busyRef.current=isBusy;setBusy(isBusy)}
  if(import.meta.env.DEV&&performance.now()/1000-lastReport.current>.05){
   lastReport.current=performance.now()/1000
   const me=st.localId?book.get(st.localId):undefined
   report.current={placementId,heldByMe:mine,heldAny:held,busy:isBusy,now,
    volley:me?{combo:me.combo,tier:me.tier,count:me.count,endAt:me.endAt,finishAt:me.finishAt,fill:{left:fillAt(me.state,'left',now),right:fillAt(me.state,'right',now)}}:null,
    shots:book.shots().length,last:controller.state.last,demo:controller.state.demo,stats:{...stats.current},audio:audio?.report()??null,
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
 const parts=useMemo(()=>{
  // Each orb about the charge orb's size (12-16 cm): a bright core in a soft halo.
  const core=new SphereGeometry(.085,24,16),halo=new SphereGeometry(.15,24,16)
  const coreMat=new MeshBasicMaterial({color:new Color('#fff6c8'),toneMapped:false})
  const haloMat=new MeshBasicMaterial({color:new Color('#ffd23a'),transparent:true,opacity:.28,blending:AdditiveBlending,depthWrite:false,toneMapped:false})
  return {core,halo,coreMat,haloMat}
 },[])
 useEffect(()=>()=>{parts.core.dispose();parts.halo.dispose();parts.coreMat.dispose();parts.haloMat.dispose()},[parts])
 useFrame(()=>{
  const g=bob.current,sp=spin.current;if(!g||!sp)return
  const t=link.now()
  g.visible=!link.hidden
  if(link.bodyHeld)g.position.set(0,0,0);else g.position.set(.008*Math.sin(t*.7),.03*Math.sin(t*1.25),.008*Math.cos(t*.55))
  sp.rotation.set(.35*Math.sin(t*.4),t*1.6,.2)
  parts.haloMat.opacity=.24+.08*Math.sin(t*5)
 })
 return <group ref={bob}>
  <Interactable id={autoId} interactionText={AUTO_TEXT} enabled={enabled} onInteract={onAuto}>
   <mesh name="ki-volley-hit"><sphereGeometry args={[HIT_RADIUS,24,16]}/><meshBasicMaterial colorWrite={false} depthWrite={false} transparent opacity={0}/></mesh>
  </Interactable>
  <group ref={spin}>
   {[-1,1].map(k=><group key={k} position={[.17*k,0,0]}>
    <mesh geometry={parts.core} material={parts.coreMat}/>
    <mesh geometry={parts.halo} material={parts.haloMat}/>
   </group>)}
  </group>
 </group>
}
