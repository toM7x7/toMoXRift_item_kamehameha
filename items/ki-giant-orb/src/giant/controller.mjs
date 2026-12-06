// 自分の操作：入力 → 決まり → 帳簿＋合図 1 つ。React も three も使わない（tests/controller.test.mjs）。
//   何もしていない：押す → 溜め始め
//   溜めている：離す → 放つ（短すぎたら不発）
//   玉が飛んでいる：押す → 連打の 1 押し（狙いは押した瞬間の視線の先）。押さなくても、持っている間は視線の先を追う
import {MIN_HELD_S,aimTarget,radiusOf} from './rules.mjs'
import {makeAim,makeBoom,makeCancel,makeCharge,makeFire,makePush} from './channel.mjs'

/** 溜めの合図をくり返す間隔（s）：途中で入った人と、合図を落とした人のため。 */
export const CHARGE_REFRESH_S=4
/** 連打の最短の間隔（s）。 */
export const MIN_PUSH_GAP_S=.08
/** 爆発してから次を溜められるまで（s）。 */
export const COOLDOWN_S=.6
/** 飛んでいる間、視線の先を測り直す間隔（s）と、狙いを送り直す動きの下限（m）。押さなくても玉は視線の先へ向かう。 */
export const STEER_GAP_S=.2,STEER_MIN_M=1.2
/** おまかせ：この秒だけ溜めて放ち、PUSHES 回押す。 */
export const AUTO_HOLD_S=3.4,AUTO_PUSHES=10,AUTO_PUSH_GAP_S=.17

/**
 * aim の hit：視線がワールドに当たった点。ground：その場所の地面の高さを測る（狙いを押し出したとき用）。
 * @param {{
 *  book: ReturnType<import('./book.mjs').createGiantBook>,
 *  now: () => number,
 *  getLocalId: () => string | null,
 *  emit: (payload: object) => void,
 *  aim: () => ({eye:number[], dir:number[], feet:number[], groundY:number, hit?:number[]|null, hitIsWall?:boolean, ground?:(x:number,z:number,y:number|null)=>number|null} | null),
 *  ballCenter: (held:number) => (number[] | null),
 *  isEnabled?: () => boolean,
 * }} deps
 */
export function createGiantController({book,now,getLocalId,emit,aim,ballCenter,isEnabled=()=>true}){
 let held=false,pressed=false,lastRefresh=-Infinity,lastPush=-Infinity,cooldownUntil=-Infinity
 let auto=null,last=null,lastSteer=-Infinity,steerTo=null
 const boomSent=new WeakSet()
 const ready=()=>!!getLocalId()&&isEnabled()
 const target=r=>{
  const a=aim();if(!a)return null
  const t=aimTarget(a.eye,a.dir,a.feet,a.groundY,r,[0,0,0],a.hit??null)
  // 視線の当たった所から動かした（押し出した・当たらなかった）ときは、その場所の地面を測り直す
  const moved=!a.hit||Math.hypot(t[0]-a.hit[0],t[2]-a.hit[2])>.05||a.hitIsWall
  if(moved&&a.ground){const g=a.ground(t[0],t[2],a.hit&&!a.hitIsWall?t[1]:null);if(g!=null&&Number.isFinite(g))t[1]=g}
  return {t,groundY:t[1]}
 }

 function start(t){
  const id=getLocalId()
  if(t<cooldownUntil)return false
  book.start(id,t,0);emit(makeCharge(0));lastRefresh=t;last={kind:'charge',t}
  return true
 }
 function fire(t){
  const id=getLocalId(),a=book.get(id)
  if(!a||a.releasedAt!=null||a.cancelledAt!=null)return null
  const h=t-a.startedAt
  if(h<MIN_HELD_S){book.cancel(id,t);emit(makeCancel());last={kind:'fizzle',held:h};return null}
  const r=radiusOf(h),aimed=target(r),origin=ballCenter(h)
  if(!aimed||!origin){book.cancel(id,t);emit(makeCancel());last={kind:'cancel',why:'no-aim'};return null}
  const payload=makeFire({held:h,origin,target:aimed.t,groundY:aimed.groundY})
  steerTo=payload.target;lastSteer=t
  book.fire(id,t,{held:payload.held,origin:payload.origin,target:payload.target,groundY:payload.g})
  emit(payload);last={kind:'fire',held:h,radius:r}
  return payload
 }
 function push(t){
  const id=getLocalId(),a=book.get(id),b=a?.ball
  if(!b||b.boomAt!=null||t-lastPush<MIN_PUSH_GAP_S)return null
  const aimed=target(b.radius);if(!aimed)return null
  const payload=makePush(aimed.t)
  if(!book.push(id,t,payload.target))return null
  lastPush=t;lastSteer=t;steerTo=payload.target;emit(payload);last={kind:'push',n:b.pushes}
  return payload
 }
 /** 持っている間：視線の先が動いたら、狙いだけ送り直す（連打なしでも狙える）。 */
 function steer(t){
  const id=getLocalId(),a=book.get(id),b=a?.ball
  if(!b||b.boomAt!=null||b.sinking||t<b.t0||t-lastSteer<STEER_GAP_S)return null
  lastSteer=t
  const aimed=target(b.radius);if(!aimed)return null
  const prev=steerTo??b.target
  if(Math.hypot(aimed.t[0]-prev[0],aimed.t[1]-prev[1],aimed.t[2]-prev[2])<STEER_MIN_M)return null
  const payload=makeAim(aimed.t)
  if(!book.steer(id,t,payload.target))return null
  steerTo=payload.target;emit(payload)
  return payload
 }

 const api={
  /** 「使う」が押された。source：'grab' | 'mouse' | 'xr' | 'dev'。 */
  press(source='dev'){
   if(!ready()||(!held&&source!=='dev'))return null
   const t=now(),id=getLocalId(),st=book.stateOf(id)
   if(st==='flying')return push(t)
   if(st==='charging')return null
   if(start(t)){pressed=true;return 'charge'}
   return null
  },
  /** 「使う」が離された。溜めていれば放つ。 */
  release(){
   if(!pressed)return null
   pressed=false
   return fire(now())
  },
  setHeld(next){
   if(next===held)return
   held=next
   // 持つのをやめた（置いた・落とした）：溜めていたら、その場で放つ（短ければ不発）
   if(!next&&pressed){pressed=false;fire(now())}
  },
  /** おまかせ：持たずに選んだとき。溜めて放ち、連打で押す見本。 */
  auto(){
   if(!ready()||auto)return false
   const id=getLocalId();if(book.stateOf(id)!=='idle')return false
   const t=now()
   if(!start(t))return false
   auto={releaseAt:t+AUTO_HOLD_S,pushes:0,nextPush:Infinity}
   return true
  },
  /** 毎フレーム：溜めの合図のくり返し・おまかせ・爆発の位置の合図。 */
  tick(){
   const t=now(),id=getLocalId()
   if(!id)return
   const a=book.get(id)
   if(a&&a.releasedAt==null&&a.cancelledAt==null&&t-lastRefresh>=CHARGE_REFRESH_S){emit(makeCharge(t-a.startedAt));lastRefresh=t}
   if(auto){
    if(t>=auto.releaseAt&&auto.nextPush===Infinity){fire(t);auto.nextPush=t+.6}
    else if(t>=auto.nextPush){
     if(auto.pushes<AUTO_PUSHES&&book.stateOf(id)==='flying'){if(push(t))auto.pushes++;auto.nextPush=t+AUTO_PUSH_GAP_S}
     else auto=null
    }
   }
   if(held&&!auto)steer(t)
   // 自分の玉が爆発した：その位置を 1 回だけ送る（他の人の画面を寄せる）
   const b=a?.ball
   if(b&&b.boomAt!=null&&!boomSent.has(b)){boomSent.add(b);emit(makeBoom(b.boomPos));cooldownUntil=b.boomAt+COOLDOWN_S;last={kind:'boom',pos:b.boomPos}}
   if(!ready()){auto=null}
  },
  cancel(){
   const id=getLocalId();auto=null
   if(id&&pressed){pressed=false;if(book.cancel(id,now()))emit(makeCancel())}
  },
  get state(){return {held,pressed,auto:auto?{...auto}:null,last}},
 }
 return api
}
