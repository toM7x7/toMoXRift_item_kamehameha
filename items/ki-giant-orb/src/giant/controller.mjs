// 自分の操作：入力 → 決まり → 帳簿＋合図 1 つ。React も three も使わない（tests/controller.test.mjs）。
//   何もしていない：押す → 溜め始め
//   溜めている：離す → 放つ（短すぎたら不発）
//   玉が飛んでいる：押している間 → 両手で押しこむ（速くなる）。離す → やめる（漂いへ落ちる）。行き先は放った瞬間に決まる
import {MIN_HELD_S,aimTarget,planImpact,radiusOf} from './rules.mjs'
import {makeBoom,makeCancel,makeCharge,makeFire,makePress} from './channel.mjs'

/** 溜めの合図をくり返す間隔（s）：途中で入った人と、合図を落とした人のため。 */
export const CHARGE_REFRESH_S=4
/** 押しこんでいる間、合図をくり返す間隔（s）。受け手は PRESS_STALE_S 途切れたらやめたことにする。 */
export const PRESS_REFRESH_S=.5
/** 爆発してから次を溜められるまで（s）。 */
export const COOLDOWN_S=.6
/** おまかせ：この秒だけ溜めて放ち、少し待ってから PRESS_S 秒押しこむ。 */
export const AUTO_HOLD_S=3.4,AUTO_WAIT_S=.8,AUTO_PRESS_S=2.5

/**
 * aim：視線の向き dir と足元。ground(x,z)：その場所の地面の高さ（測れなければ null）。
 * cast(origin,dir,far)：玉の通り道にある物（壁・建物・坂）。どちらもなければ平らな地面 groundY とみなす。
 * @param {{
 *  book: ReturnType<import('./book.mjs').createGiantBook>,
 *  now: () => number,
 *  getLocalId: () => string | null,
 *  emit: (payload: object) => void,
 *  aim: () => ({dir:number[], feet:number[], groundY:number, ground?:(x:number,z:number)=>number|null, cast?:(o:number[],d:number[],far:number)=>({point:number[],normal:number[]}|null)} | null),
 *  ballCenter: (held:number) => (number[] | null),
 *  isEnabled?: () => boolean,
 * }} deps
 */
export function createGiantController({book,now,getLocalId,emit,aim,ballCenter,isEnabled=()=>true}){
 let held=false,pressed=false,shoving=false,lastRefresh=-Infinity,lastPress=-Infinity,cooldownUntil=-Infinity
 let auto=null,last=null
 const boomSent=new WeakSet()
 const ready=()=>!!getLocalId()&&isEnabled()
 /** 放つときの行き先：視線の左右の向きへ、強制した距離の地面。途中で物に当たればそこ。 */
 const plan=(r,origin)=>{
  const a=aim();if(!a)return null
  const g=aimTarget(a.dir,a.feet,a.groundY,r)
  const gy=a.ground?.(g[0],g[2]);if(gy!=null&&Number.isFinite(gy))g[1]=gy
  const p=planImpact(origin,g,r,a.cast)
  return {target:p.end,k:p.k,e:p.e,hit:p.hit,groundY:g[1]}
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
  const r=radiusOf(h),origin=ballCenter(h),aimed=origin?plan(r,origin):null
  if(!aimed||!origin){book.cancel(id,t);emit(makeCancel());last={kind:'cancel',why:'no-aim'};return null}
  const payload=makeFire({held:h,origin,target:aimed.target,k:aimed.k,e:aimed.e,hit:aimed.hit,groundY:aimed.groundY})
  book.fire(id,t,{held:payload.held,origin:payload.origin,target:payload.target,k:payload.k,e:payload.e,hit:payload.hit,groundY:payload.g})
  emit(payload);last={kind:'fire',held:h,radius:r}
  return payload
 }
 /** 押しこみ（on）／やめる（off）。 */
 function press(t,on){
  const id=getLocalId(),b=book.get(id)?.ball
  if(on&&(!b||b.boomAt!=null))return null
  if(!on&&!shoving)return null
  shoving=!!on;lastPress=t
  if(b&&b.boomAt==null)book.press(id,t,on)
  const payload=makePress(on);emit(payload);last={kind:on?'press':'unpress'}
  return payload
 }

 const api={
  /** 「使う」が押された。source：'grab' | 'mouse' | 'xr' | 'dev'。 */
  press(source='dev'){
   if(!ready()||(!held&&source!=='dev'))return null
   const t=now(),id=getLocalId(),st=book.stateOf(id)
   if(st==='flying')return press(t,true)?'press':null
   if(st==='charging')return null
   if(start(t)){pressed=true;return 'charge'}
   return null
  },
  /** 「使う」が離された。溜めていれば放つ。 */
  release(){
   if(shoving){press(now(),false);return null}
   if(!pressed)return null
   pressed=false
   return fire(now())
  },
  setHeld(next){
   if(next===held)return
   held=next
   if(!next&&shoving)press(now(),false)
   // 持つのをやめた（置いた・落とした）：溜めていたら、その場で放つ（短ければ不発）
   if(!next&&pressed){pressed=false;fire(now())}
  },
  /** おまかせ：持たずに選んだとき。溜めて放ち、連打で押す見本。 */
  auto(){
   if(!ready()||auto)return false
   const id=getLocalId();if(book.stateOf(id)!=='idle')return false
   const t=now()
   if(!start(t))return false
   auto={releaseAt:t+AUTO_HOLD_S,pressAt:Infinity,stopAt:Infinity}
   return true
  },
  /** 毎フレーム：溜めの合図のくり返し・おまかせ・爆発の位置の合図。 */
  tick(){
   const t=now(),id=getLocalId()
   if(!id)return
   const a=book.get(id)
   if(a&&a.releasedAt==null&&a.cancelledAt==null&&t-lastRefresh>=CHARGE_REFRESH_S){emit(makeCharge(t-a.startedAt));lastRefresh=t}
   if(auto){
    if(t>=auto.releaseAt&&auto.pressAt===Infinity){fire(t);auto.pressAt=t+AUTO_WAIT_S}
    else if(auto.stopAt===Infinity&&t>=auto.pressAt){if(press(t,true))auto.stopAt=t+AUTO_PRESS_S;else auto=null}
    else if(t>=auto.stopAt||book.stateOf(id)!=='flying'){if(shoving)press(t,false);auto=null}
   }
   // 押しこんでいる間は合図をくり返す。玉が爆発したらやめる
   if(shoving){
    if(book.stateOf(id)!=='flying'){shoving=false}
    else if(t-lastPress>=PRESS_REFRESH_S)press(t,true)
   }
   // 自分の玉が爆発した：その位置を 1 回だけ送る（他の人の画面を寄せる）
   const b=a?.ball
   if(b&&b.boomAt!=null&&!boomSent.has(b)){boomSent.add(b);emit(makeBoom(b.boomPos));cooldownUntil=b.boomAt+COOLDOWN_S;last={kind:'boom',pos:b.boomPos}}
   if(!ready()){auto=null;shoving=false}
  },
  cancel(){
   const id=getLocalId();auto=null
   if(shoving)press(now(),false)
   if(id&&pressed){pressed=false;if(book.cancel(id,now()))emit(makeCancel())}
  },
  get state(){return {held,pressed,shoving,auto:auto?{...auto}:null,last}},
 }
 return api
}
