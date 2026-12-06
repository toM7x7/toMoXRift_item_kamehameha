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
/** 押しこんでいる間の加速（m/s²）と最高速（m/s）。大きい玉ほど重い。 */
export const pressAccel=r=>lerp(14,5,sizeOf(r))
export const maxSpeed=r=>lerp(22,11,sizeOf(r))
/** 押さずにいると、この速さまで落ちて漂う（m/s）。 */
export const DRIFT=2.5
/** 押すのをやめてから漂いへ落ちる速さ（時定数 s）。 */
export const DECAY_TAU=.8
/** 押しこみの合図が途切れたら、この秒で押すのをやめたことにする（本人は PRESS_REFRESH_S ごとに送り直す）。 */
export const PRESS_STALE_S=1.5
/** 放ってからこれだけたったら、その場で爆発する（s）。 */
export const MAX_FLIGHT_S=30
/** 溜めの玉が指先から浮く高さ（下の端と指先の間）。半径 2 m までは 0、満タン（10 m）で 4 m。 */
export const liftOf=r=>.5*Math.max(0,r-2)
/** 爆発の半径（m）。 */
export const boomRadius=r=>2+r*1.7
/** 足元から狙える一番近い距離：撃った本人が爆発の外にいる（爆発の半径＋2 m）。 */
export const minTargetDist=r=>Math.max(4,boomRadius(r)+2)
/** 爆発の見た目の長さ（s）。 */
export const BOOM_S=6
const STEP=1/120

// --- 狙い（ゲームとしての強制） ---------------------------------------------
/** 狙う距離の幅（足元から、m）：一番近い所（爆発の外）からこれだけ先まで。 */
export const AIM_SPAN_M=16
/** 見下ろす角度（度）→ 距離：これより下を見ていれば一番近く、AIM_FAR_DEG より上なら一番遠く。 */
export const AIM_NEAR_DEG=-35,AIM_FAR_DEG=-3
/**
 * 狙いの地面の点。左右の向きは視線のまま、距離は視線の上下で [minTargetDist(r), +AIM_SPAN_M] に強制する
 * （カメラの見ている所をそのまま使うと、三人称ではほとんど 70 m 先になった）。高さは groundY（あとで本物の地面に合わせる）。
 */
export function aimTarget(dir,feet,groundY,r,out=[0,0,0]){
 let hx=dir[0],hz=dir[2];const hl=Math.hypot(hx,hz)
 if(hl<1e-4){hx=0;hz=-1}else{hx/=hl;hz/=hl}
 const pitch=Math.asin(clamp(dir[1]/(Math.hypot(dir[0],dir[1],dir[2])||1),-1,1))*180/Math.PI
 const u=clamp((pitch-AIM_NEAR_DEG)/(AIM_FAR_DEG-AIM_NEAR_DEG),0,1)
 const d=minTargetDist(r)+AIM_SPAN_M*u
 out[0]=feet[0]+hx*d;out[1]=groundY;out[2]=feet[2]+hz*d
 return out
}
/**
 * 玉がぶつかる所。origin から地面の点 ground（玉の下の端が触れる中心 = ground + r 上）へまっすぐ進む。
 * cast(origin, dir, far) が途中の物（壁・建物・坂）を返したら、そこで触れる。
 * 返す：{center（触れたときの玉の中心）, hit（触れた面の点＝爆発の位置）}
 * @param {(o:number[],d:number[],far:number)=>({point:number[],normal:number[]}|null)} [cast]
 */
export function planImpact(origin,ground,r,cast){
 const end=[ground[0],ground[1]+r,ground[2]]
 const dx=end[0]-origin[0],dy=end[1]-origin[1],dz=end[2]-origin[2],len=Math.hypot(dx,dy,dz)
 if(len<1e-4)return {center:end,hit:[...ground]}
 const dir=[dx/len,dy/len,dz/len]
 const h=cast?.(origin,dir,len+r)
 if(h){
  // 面の向きに対して、中心が r 離れる所で止まる（斜めに当たるほど手前）
  const cos=Math.max(.25,-(dir[0]*h.normal[0]+dir[1]*h.normal[1]+dir[2]*h.normal[2]))
  const hd=Math.hypot(h.point[0]-origin[0],h.point[1]-origin[1],h.point[2]-origin[2])
  const s=Math.max(0,hd-r/cos)
  if(s<len)return {center:[origin[0]+dir[0]*s,origin[1]+dir[1]*s,origin[2]+dir[2]*s],hit:[...h.point]}
 }
 return {center:end,hit:[...ground]}
}

// --- 飛ぶ・押しこむ -----------------------------------------------------------
/**
 * 放った玉の動きの記録を作る（t0 = 指先を離れる時刻）。target は触れたときの玉の中心、hit は爆発の位置。
 * 玉は origin → target をまっすぐ進み、着いたら（＝ぶつかったら）すぐ爆発する。
 * @param {{origin:number[],target:number[],hit?:number[],radius:number,groundY:number,t0:number}} o
 */
export function createFlight({origin,target,hit,radius,groundY,t0}){
 const dx=target[0]-origin[0],dy=target[1]-origin[1],dz=target[2]-origin[2],len=Math.hypot(dx,dy,dz)||1e-6
 return {t:t0,t0,origin:[...origin],pos:[...origin],dir:[dx/len,dy/len,dz/len],len,went:0,
  speed:launchSpeed(radius),radius,groundY,target:[...target],hit:hit?[...hit]:[target[0],groundY,target[2]],
  pressing:false,pressAt:-Infinity,queue:[],boomAt:null,boomPos:null,sink:0,
 }
}
/** 押しこみの始め（on=true、押している間はくり返し届く）と終わり（on=false）。 */
export function pressFlight(f,t,on){
 if(f.boomAt!=null)return false
 f.queue.push({t:Math.max(t,f.t),on:!!on})
 return true
}
/** 上書きの爆発（撃った本人が決めた位置）。 */
export function forceBoom(f,t,pos){
 if(f.boomAt!=null&&f.boomAt<=t)return
 f.boomAt=Math.max(f.t0,t);f.boomPos=[...pos]
}
/** 時刻 t まで動かす（何度呼んでもよい、時間は前へだけ進む）。 */
export function advanceFlight(f,t){
 if(f.boomAt!=null)return f
 if(!(t>f.t))return f
 const r=f.radius,vmax=maxSpeed(r),acc=pressAccel(r)
 while(f.t<t&&f.boomAt==null){
  const dt=Math.min(STEP,t-f.t)
  while(f.queue.length&&f.queue[0].t<=f.t+dt){const p=f.queue.shift();f.pressing=p.on;f.pressAt=p.t}
  if(f.pressing&&f.t-f.pressAt>PRESS_STALE_S)f.pressing=false
  if(f.t>=f.t0){
   if(f.pressing)f.speed=Math.min(vmax,f.speed+acc*dt)
   else if(f.speed>DRIFT)f.speed=DRIFT+(f.speed-DRIFT)*Math.exp(-dt/DECAY_TAU)
   f.went=Math.min(f.len,f.went+f.speed*dt)
   const k=f.went
   f.pos[0]=f.origin[0]+f.dir[0]*k;f.pos[1]=f.origin[1]+f.dir[1]*k;f.pos[2]=f.origin[2]+f.dir[2]*k
  }
  f.t+=dt
  // 下の端が地面に近づくほど白熱（見た目だけ）
  f.sink=clamp(1-(f.pos[1]-r-f.groundY)/Math.max(1,r),0,1)*clamp(f.went/f.len*3-2,0,1)
  if(f.went>=f.len-1e-6){f.boomAt=f.t;f.boomPos=[...f.hit]}
  else if(f.t-f.t0>=MAX_FLIGHT_S){f.boomAt=f.t;f.boomPos=[...f.pos]}
 }
 return f
}
