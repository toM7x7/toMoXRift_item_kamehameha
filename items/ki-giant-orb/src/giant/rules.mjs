// 指先の大玉の決まり（純関数）。溜めた秒数 → 大きさ・段、放った玉の動き（連打で押す・地面にめり込んで爆発）。
// 自分も他人も、同じ入力（放った時刻・押した時刻と狙い）から同じ動きを再生する。

const clamp=(x,a,b)=>Math.min(b,Math.max(a,x))
const lerp=(a,b,t)=>a+(b-a)*t
const outQuad=u=>1-(1-u)*(1-u)

// --- 溜め -------------------------------------------------------------------
/** 段の区切り（溜めた秒）と、その間の玉の半径（m）。満タンは直径 20 m。 */
export const STAGES=[
 {until:1.2,r0:.1,r1:.6},
 {until:3.0,r0:.6,r1:2.6},
 {until:6.0,r0:2.6,r1:10},
]
export const FULL_S=STAGES[STAGES.length-1].until
export const MAX_R=STAGES[STAGES.length-1].r1
/** これより短く離すと不発（ぷすっと消える）。 */
export const MIN_HELD_S=.3
/** 満タン後の鼓動の間隔（s）。 */
export const BEAT_S=.8

/** 段（1..3）。 */
export function stageOf(held){
 for(let i=0;i<STAGES.length;i++)if(held<STAGES[i].until)return i+1
 return STAGES.length
}
/** 0..3 の連続値（段 + 段の中の進み）。見た目の熱さに使う。 */
export function heatOf(held){
 if(!(held>0))return 0
 let from=0
 for(let i=0;i<STAGES.length;i++){const s=STAGES[i];if(held<s.until)return i+(held-from)/(s.until-from);from=s.until}
 return STAGES.length
}
/** 溜めた秒 → 玉の半径（m）。段の中は出だしが速く、終わりでゆるむ。 */
export function radiusOf(held){
 if(!(held>0))return STAGES[0].r0
 let from=0
 for(const s of STAGES){
  if(held<s.until)return lerp(s.r0,s.r1,outQuad((held-from)/(s.until-from)))
  from=s.until
 }
 return MAX_R
}
/** 満タン後の鼓動（0..1、1 が一番膨らむ瞬間）。 */
export function beatOf(held){
 if(!(held>FULL_S))return 0
 const u=((held-FULL_S)%BEAT_S)/BEAT_S
 return Math.exp(-u*7)*(u<.04?u/.04:1)
}
/** 段が上がった瞬間（溜めた秒）。弾けの演出に使う。 */
export const STAGE_UP_AT=STAGES.slice(0,-1).map(s=>s.until)

// --- 放つ・押す -------------------------------------------------------------
/** 離してから：反る → 振り下ろす。玉が指先を離れるのは LAUNCH_S 後。 */
export const WIND_S=.22,THROW_S=.16,LAUNCH_S=WIND_S+THROW_S*.5
/** 大きさ 0..1（溜めの大きさの割合）。大きい玉ほど遅く重い。 */
export const sizeOf=r=>clamp((r-STAGES[0].r0)/(MAX_R-STAGES[0].r0),0,1)
/** 放った直後の速さ（m/s）。 */
export const launchSpeed=r=>lerp(10,3,sizeOf(r))
/** 連打 1 回で足される速さ（m/s）。 */
export const pushKick=r=>lerp(4,2,sizeOf(r))
/** 押しているときの最高速（m/s）。 */
export const maxSpeed=r=>lerp(20,10,sizeOf(r))
/** 押さずにいると、この速さまで落ちて漂う（m/s）。 */
export const DRIFT=2.5
/** 最後に押してからこれだけ速さを保ち、そのあと DECAY_TAU で漂いへ落ちる。 */
export const PUSH_KEEP_S=.25,DECAY_TAU=.8
/** 向きを変える速さ（rad/s）。大きい玉ほど曲がりにくい。 */
export const turnRate=r=>lerp(3.6,2,sizeOf(r))
/** 地面にめり込む間の速さ（m/s）：ずぶずぶと沈む。押すと早く沈む。 */
export const sinkSpeed=r=>lerp(1,2.4,sizeOf(r))
/** 放ってからこれだけたったら、その場で爆発する（s）。 */
export const MAX_FLIGHT_S=22
/** 下へ向かうときの速さの上乗せ（真下で 1+FALL_BOOST 倍）。空から撃った玉が重く落ちていく。 */
export const FALL_BOOST=.9
/** 押さずに漂って届く時間＋めり込み、の 1.4 倍までは時間切れにしない（空から遠くへ撃ったとき）。 */
export function flightLimit(origin,target,groundY,r){
 const path=Math.hypot(target[0]-origin[0],groundY+r-origin[1],target[2]-origin[2])
 return Math.max(MAX_FLIGHT_S,(path/DRIFT+r/sinkSpeed(r))*1.4)
}
/** 狙いの点の近さの下限（足元から、m）：近すぎて自分に落ちないように。 */
export const MAX_TARGET_DIST=70
/** 溜めの玉が指先から浮く高さ（下の端と指先の間）。半径 2 m までは 0、満タン（10 m）で 4 m。 */
export const liftOf=r=>.5*Math.max(0,r-2)
/** 爆発の半径（m）。 */
export const boomRadius=r=>2+r*1.7
/** 足元から狙える一番近い距離：撃った本人が爆発の外にいる（爆発の半径＋2 m）。 */
export const minTargetDist=r=>Math.max(4,boomRadius(r)+2)
/** 爆発の見た目の長さ（s）。 */
export const BOOM_S=6
const STEP=1/120

/**
 * 放った玉の動きの記録を作る（t0 = 指先を離れる時刻）。
 * @param {{origin:number[],target:number[],radius:number,groundY:number,t0:number}} o
 */
export function createFlight({origin,target,radius,groundY,t0}){
 const pos=[...origin],d=dirTo(pos,target)
 return {t:t0,t0,pos,dir:d,speed:launchSpeed(radius),radius,groundY,target:[...target],limit:flightLimit(origin,target,groundY,radius),
  lastPush:-Infinity,pushes:0,queue:[],sinking:false,sink:0,boomAt:null,boomPos:null,
 }
}
function dirTo(p,t,out=[0,0,0]){
 const x=t[0]-p[0],y=t[1]-p[1],z=t[2]-p[2],l=Math.hypot(x,y,z)||1
 out[0]=x/l;out[1]=y/l;out[2]=z/l
 return out
}
const WANT=[0,0,0],GLIDE=[0,0,0]
/** 押した（連打の 1 回）。t は押した時刻、target は押したときの狙い（地面の点）。
 * kick=false は「狙いだけ変える」（撃った人の視線を追う。速さは足さない）。 */
export function pushFlight(f,t,target,kick=true){
 if(f.boomAt!=null)return false
 f.queue.push({t:Math.max(t,f.t),target:[...target],kick})
 return true
}
/** 上書きの爆発（撃った本人が決めた位置）。 */
export function forceBoom(f,t,pos){
 if(f.boomAt!=null&&f.boomAt<=t)return
 f.boomAt=Math.max(f.t0,t);f.boomPos=[...pos]
}
/** 時刻 t まで動かす（何度呼んでもよい、時間は前へだけ進む）。 */
export function advanceFlight(f,t){
 if(f.boomAt!=null){return f}
 if(!(t>f.t))return f
 const r=f.radius,vmax=maxSpeed(r),kick=pushKick(r),turn=turnRate(r)
 while(f.t<t&&f.boomAt==null){
  const dt=Math.min(STEP,t-f.t)
  // この刻みの中に来た「押す」
  while(f.queue.length&&f.queue[0].t<=f.t+dt){
   const p=f.queue.shift()
   f.target=p.target
   // 狙いの点の高さ＝その場所の地面（本物の地面を測った値）。沈み始めたら変えない
   if(!f.sinking&&Number.isFinite(p.target[1]))f.groundY=p.target[1]
   if(p.kick!==false){f.speed=Math.min(vmax,f.speed+(f.sinking?kick*.5:kick));f.lastPush=p.t;f.pushes++}
  }
  // 速さ：押してしばらくは保ち、そのあと漂いの速さへ
  if(f.t-f.lastPush>PUSH_KEEP_S)f.speed=DRIFT+(f.speed-DRIFT)*Math.exp(-dt/DECAY_TAU)
  // 向き：狙いの真上の「玉の下の端が地面に触れる高さ」へ、決まった速さで回る（大玉が足元で沈まないように）
  if(!f.sinking){
   GLIDE[0]=f.target[0];GLIDE[1]=f.groundY+r;GLIDE[2]=f.target[2]
   const want=dirTo(f.pos,GLIDE,WANT)
   const dot=clamp(f.dir[0]*want[0]+f.dir[1]*want[1]+f.dir[2]*want[2],-1,1),ang=Math.acos(dot)
   if(ang>1e-5){
    const k=Math.min(1,turn*dt/ang)
    const x=f.dir[0]+(want[0]-f.dir[0])*k,y=f.dir[1]+(want[1]-f.dir[1])*k,z=f.dir[2]+(want[2]-f.dir[2])*k,l=Math.hypot(x,y,z)||1
    f.dir[0]=x/l;f.dir[1]=y/l;f.dir[2]=z/l
   }
   // 狙いの真上に着いたら、めり込み始める。曲がりきれずに行き過ぎたとき（離れていく向き）も、
   // 曲がれる半径の内なら、そこで沈む（狙いのまわりを回り続けないように）
   const hx=f.target[0]-f.pos[0],hz=f.target[2]-f.pos[2],hd=Math.hypot(hx,hz)
   const away=hx*f.dir[0]+hz*f.dir[2]<0
   if(hd<=Math.max(.3,r*.1,f.speed*dt*1.5)||away&&hd<f.speed/turn*1.2)f.sinking=true
  }
  let v=f.speed*(1+FALL_BOOST*Math.max(0,-f.dir[1]))
  if(f.sinking){
   // ずぶずぶ沈む：まっすぐ下へ。押している間は速く沈む
   const pushing=f.t-f.lastPush<PUSH_KEEP_S
   v=sinkSpeed(r)*(pushing?2.2:1)
   f.dir[0]=0;f.dir[1]=-1;f.dir[2]=0
  }
  f.pos[0]+=f.dir[0]*v*dt;f.pos[1]+=f.dir[1]*v*dt;f.pos[2]+=f.dir[2]*v*dt
  if(!f.sinking&&f.pos[1]<f.groundY+r)f.pos[1]=f.groundY+r
  f.t+=dt
  f.sink=clamp((f.groundY+r-f.pos[1])/r,0,1)
  // 玉の中心が地面まで沈んだら爆発。時間切れはその場で。
  if(f.pos[1]<=f.groundY){f.boomAt=f.t;f.boomPos=[f.pos[0],f.groundY,f.pos[2]]}
  else if(f.t-f.t0>=f.limit){f.boomAt=f.t;f.boomPos=[...f.pos]}
 }
 return f
}

/**
 * 狙いの点（地面の上）。視線（目の位置 eye から向き dir）の先。
 * hit：視線がワールドの物に当たった点（測れたとき）。その点を狙い、高さはそこの地面とする。
 * hit がないとき：視線が地面の高さ groundY の面に当たる所、上を向いていたら一番遠く。
 * 足元 feet からの水平距離を [minTargetDist(r), MAX_TARGET_DIST] に収める。近すぎる・後ろのときは視線の水平の向きへ押し出す。
 */
export function aimTarget(eye,dir,feet,groundY,r,out=[0,0,0],hit=null){
 let hx=dir[0],hz=dir[2];const hl=Math.hypot(hx,hz)
 if(hl<1e-4){hx=0;hz=-1}else{hx/=hl;hz/=hl}
 let px,pz,gy=groundY
 if(hit){px=hit[0];pz=hit[2];gy=hit[1]}
 else if(dir[1]<-.01){const k=(groundY-eye[1])/dir[1];px=eye[0]+dir[0]*k;pz=eye[2]+dir[2]*k}
 else{px=feet[0]+hx*MAX_TARGET_DIST;pz=feet[2]+hz*MAX_TARGET_DIST}
 let dx=px-feet[0],dz=pz-feet[2],d=Math.hypot(dx,dz)
 const lo=minTargetDist(r)
 // 真下・後ろを見ていたら、向きは視線の水平の向き
 if(d<lo&&(d<1e-4||dx*hx+dz*hz<=0||d<lo*.5)){dx=hx;dz=hz;d=1}
 const k=clamp(d,lo,MAX_TARGET_DIST)/d
 out[0]=feet[0]+dx*k;out[1]=gy;out[2]=feet[2]+dz*k
 return out
}
