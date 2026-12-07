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
/**
 * 気弾らしさ 0..1（大きさで性格が変わる）。段 1 の終わり（半径 0.6 m）まで 1＝速い気弾、
 * 段 2 の間に重くなり、段 3（半径 2.6 m 〜）は 0＝重い大玉。
 */
export const BOLT_R=STAGES[0].r1,HEAVY_R=STAGES[1].r1
export const boltOf=r=>{const u=clamp((HEAVY_R-r)/(HEAVY_R-BOLT_R),0,1);return u*u*(3-2*u)}
/** 気弾の速さ（m/s）：放った直後も、押さずに飛ぶ間も同じ。 */
export const BOLT_SPEED=26
/** 押さずにいると、この速さまで落ちて漂う（大玉、m/s）。 */
export const DRIFT=2.5
/** 放った直後の速さ（m/s）。 */
export const launchSpeed=r=>lerp(lerp(10,3,sizeOf(r)),BOLT_SPEED,boltOf(r))
/** 押さずに飛ぶ速さ（m/s）。大玉は漂い、気弾は落ちない。 */
export const cruiseSpeed=r=>lerp(DRIFT,BOLT_SPEED,boltOf(r))
/** 押しこんでいる間の加速（m/s²）と最高速（m/s）。大きい玉ほど重い。 */
export const pressAccel=r=>lerp(lerp(14,5,sizeOf(r)),30,boltOf(r))
export const maxSpeed=r=>lerp(lerp(22,11,sizeOf(r)),34,boltOf(r))
/** 押すのをやめてから、押さずに飛ぶ速さへ落ちる速さ（時定数 s）。 */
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
/** 狙う距離の幅（足元から、m）：一番近い所（爆発の外）からこれだけ先まで。気弾は遠くまで届く。 */
export const AIM_SPAN_M=16,BOLT_SPAN_M=26
export const aimSpan=r=>lerp(AIM_SPAN_M,BOLT_SPAN_M,boltOf(r))
/** 見下ろす角度（度）→ 距離：これより下を見ていれば一番近く、AIM_FAR_DEG より上なら一番遠く。 */
export const AIM_NEAR_DEG=-35,AIM_FAR_DEG=-3
/**
 * 狙いの地面の点。左右の向きは視線のまま、距離は視線の上下で [minTargetDist(r), +aimSpan(r)] に強制する
 * （カメラの見ている所をそのまま使うと、三人称ではほとんど 70 m 先になった）。高さは groundY（あとで本物の地面に合わせる）。
 */
export function aimTarget(dir,feet,groundY,r,out=[0,0,0]){
 let hx=dir[0],hz=dir[2];const hl=Math.hypot(hx,hz)
 if(hl<1e-4){hx=0;hz=-1}else{hx/=hl;hz/=hl}
 const pitch=Math.asin(clamp(dir[1]/(Math.hypot(dir[0],dir[1],dir[2])||1),-1,1))*180/Math.PI
 const u=clamp((pitch-AIM_NEAR_DEG)/(AIM_FAR_DEG-AIM_NEAR_DEG),0,1)
 const d=minTargetDist(r)+aimSpan(r)*u
 out[0]=feet[0]+hx*d;out[1]=groundY;out[2]=feet[2]+hz*d
 return out
}
/** 通り道の形：水平はまっすぐ、上下は「高いまま進んで、行き先の手前で落ちる」弧（崖の縁にひっかからない）。 */
export function pathAt(origin,end,u,out=[0,0,0],e=2){
 u=clamp(u,0,1)
 const dy=end[1]-origin[1]
 // 下りは後半に落ちる（u^e）、上りは前半に上がる。e が大きいほど、ぎりぎりまで高さを保つ
 const w=dy<0?u**e:1-(1-u)**e
 out[0]=origin[0]+(end[0]-origin[0])*u
 out[1]=origin[1]+dy*w
 out[2]=origin[2]+(end[2]-origin[2])*u
 return out
}
const PATH_SAMPLES=24
/** 通り道の長さ（m、折れ線で近似）。 */
export function pathLength(origin,end,e=2){
 let L=0;const a=[0,0,0],b=[...origin]
 for(let i=1;i<=PATH_SAMPLES;i++){pathAt(origin,end,i/PATH_SAMPLES,a,e);L+=Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);b[0]=a[0];b[1]=a[1];b[2]=a[2]}
 return L
}
/**
 * 玉がぶつかる所。origin から、地面の点 ground の上（玉の下の端が触れる中心 = ground + r）へ pathAt の弧で進む。
 * cast(from, dir, far) が途中の物（壁・建物・坂）を返したら、そこで触れる。
 * 弧の形 e は pathShapes(r) を順に試し、行き先まで何にも触れない最初の形を使う（崖の下・塀の向こうを狙える）。
 * どれも途中で触れるなら、一番遠くまで行ける形で、そこで爆発する。
 * 返す：{end（弧の終わり）, e（弧の形）, k（触れる所の弧の進み 0..1）, center（触れたときの玉の中心）, hit（爆発の位置）}
 * @param {(o:number[],d:number[],far:number)=>({point:number[],normal:number[]}|null)} [cast]
 */
export function planImpact(origin,ground,r,cast,segments=12){
 let best=null
 for(const e of pathShapes(r)){
  const p=impactAlong(origin,ground,r,cast,segments,e)
  if(p.k>=1)return p
  if(!best||p.k*pathLength(origin,p.end,e)>best.k*pathLength(origin,best.end,best.e))best=p
 }
 return best
}
/** 下りの弧の形（u の指数）：ふつう → 高さを保って最後に落ちる。気弾はまずまっすぐ（1）を試す。 */
export const PATH_SHAPES=[2,4,8]
export const pathShapes=r=>boltOf(r)>.5?[1,...PATH_SHAPES]:PATH_SHAPES
function impactAlong(origin,ground,r,cast,segments,e){
 const end=[ground[0],ground[1]+r,ground[2]]
 const a=[...origin],b=[0,0,0]
 for(let i=1;i<=segments&&cast;i++){
  const u0=(i-1)/segments,u1=i/segments
  pathAt(origin,end,u1,b,e)
  const dx=b[0]-a[0],dy=b[1]-a[1],dz=b[2]-a[2],len=Math.hypot(dx,dy,dz)
  if(len>1e-4){
   const dir=[dx/len,dy/len,dz/len]
   const h=cast([...a],dir,len+(i===segments?r:0))
   if(h){
    // 面の向きに対して、中心が r 離れる所で止まる（斜めに当たるほど手前）
    const cos=Math.max(.25,-(dir[0]*h.normal[0]+dir[1]*h.normal[1]+dir[2]*h.normal[2]))
    const hd=Math.hypot(h.point[0]-a[0],h.point[1]-a[1],h.point[2]-a[2])
    // 触れる所がこの区間の手前（前の区間）にかかるときは、この区間の向きのまま戻る
    const s=hd-r/cos
    if(s<len||i<segments){const k=Math.max(0,u0+(u1-u0)*Math.min(1,s/len));return {end,e,k,center:pathAt(origin,end,k,[0,0,0],e),hit:[...h.point]}}
   }
  }
  a[0]=b[0];a[1]=b[1];a[2]=b[2]
 }
 return {end,e,k:1,center:end,hit:[...ground]}
}

// --- 飛ぶ・押しこむ -----------------------------------------------------------
/**
 * 放った玉の動きの記録を作る（t0 = 指先を離れる時刻）。end は弧の終わり、k は触れる所の進み（0..1）、hit は爆発の位置。
 * 玉は pathAt の弧を進み、k に着いたら（＝ぶつかったら）すぐ爆発する。
 * @param {{origin:number[],target:number[],k?:number,e?:number,hit?:number[],radius:number,groundY:number,t0:number}} o
 */
export function createFlight({origin,target,k=1,e=2,hit,radius,groundY,t0}){
 e=clamp(Number.isFinite(e)?e:2,1,12)
 const len=Math.max(1e-6,pathLength(origin,target,e))
 return {t:t0,t0,origin:[...origin],pos:[...origin],len,e,k:clamp(k,0,1),u:0,went:0,
  speed:launchSpeed(radius),radius,groundY,target:[...target],hit:hit?[...hit]:[target[0],groundY,target[2]],
  pressing:false,pressAt:-Infinity,queue:[],boomAt:null,boomPos:null,sink:0,
  // 光線に止められている（C1）：holds は届いた合図の列、heldBy は止めた光線の持ち主、contact は光線が玉に入る点
  holds:[],held:false,heldBy:'',heldAt:-Infinity,heldFor:0,contact:null,
  // 押し合い（C2）：tugTo は持ち主から届いた玉の中心（他の画面はそこへ寄せる）、off は放されたときの通り道からのずれ
  tugTo:null,off:[0,0,0],
  // 決着（C3）：result は 'ball'（玉の勝ち）|'beam'（光線の勝ち）|'draw'、rush は勝負のあと爆発する所まで飛ぶ動き
  result:'',resultAt:null,rush:null,boomScale:1,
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
/** 止められていられる長さの上限（s）。玉の持ち主がこれで引き分けにする（C5：かめはめは同士の押し合いと同じ 6 秒）。 */
export const HOLD_MAX_S=6
/** 持ち主の決着の合図が届かない画面は、上限からさらにこれだけ待って自分で引き分けにする（s）。 */
export const HOLD_SLACK_S=1
/**
 * 光線に止められる（on=true）／放される（on=false）。止めた本人の画面が決めて送る（by：光線の持ち主、
 * u：止まった所の進み、at：光線が玉に入る点、pos：止まった所の玉の中心）。他の画面の玉もそこへそろえる。
 */
export function holdFlight(f,t,on,{by='',u=null,at=null,pos=null}={}){
 if(f.boomAt!=null||f.result)return false
 f.holds.push({t:Math.max(t,f.t),on:!!on,by:String(by??''),u:Number.isFinite(u)?u:null,at:at?[...at]:null,pos:pos?[...pos]:null})
 return true
}
/** 勝った玉が撃った人の手元へ飛びこむ速さ／負けた玉が光線に飛ばされる速さ（m/s）。 */
export const RUSH_BALL_MPS=16,RUSH_BLOWN_MPS=30
/** 引き分けの爆発の大きさ（ふつうの爆発の何倍）。 */
export const DRAW_BOOM_SCALE=1.5
/**
 * 押し合いの決着（C3、玉の持ち主が決めて送る）。r：'ball'（玉が押し勝った：to＝撃った人の手元へ飛びこんで爆発）
 * |'beam'（光線が押し勝った：to＝光線の先へ飛ばされて爆発）|'draw'（その場で大爆発）。pos：決着のときの玉の中心。
 */
export function endFlight(f,t,{r,pos=null,to=null}){
 if(f.boomAt!=null||f.result||!['ball','beam','draw'].includes(r))return false
 f.holds.push({t:Math.max(t,f.t),end:r,pos:pos?[...pos]:null,to:to?[...to]:null})
 return true
}
/** 押し合いで動かされた玉が、放されてから通り道へ戻る速さ（s）。 */
export const OFFSET_TAU=.6
/** 押し合いの最中に持ち主から届いた玉の中心（他の画面の玉はそこへ寄る）。 */
export function tugFlight(f,pos){if(f.held&&f.boomAt==null)f.tugTo=[...pos]}
function applyHold(f,h){
 if(f.result)return
 if(h.end){
  f.held=false;f.result=h.end;f.resultAt=h.t;f.tugTo=null;f.speed=0
  if(h.pos){f.pos[0]=h.pos[0];f.pos[1]=h.pos[1];f.pos[2]=h.pos[2]}
  f.off[0]=f.off[1]=f.off[2]=0
  if(h.end==='draw'||!h.to){f.boomAt=h.t;f.boomPos=[...f.pos];f.boomScale=h.end==='draw'?DRAW_BOOM_SCALE:1;return}
  const d=Math.hypot(h.to[0]-f.pos[0],h.to[1]-f.pos[1],h.to[2]-f.pos[2])
  f.rush={from:[...f.pos],to:[...h.to],t:h.t,dur:Math.max(.05,d/(h.end==='ball'?RUSH_BALL_MPS:RUSH_BLOWN_MPS))}
  return
 }
 if(h.on){
  f.held=true;f.heldBy=h.by;f.heldAt=h.t;f.contact=h.at;f.speed=0
  if(h.u!=null){f.u=clamp(h.u,0,Math.max(0,f.k-1e-6));f.went=f.u*f.len;pathAt(f.origin,f.target,f.u,f.pos,f.e)}
  // 止まった所の玉の中心（通り道からずれていてもその場で）
  if(h.pos){f.pos[0]=h.pos[0];f.pos[1]=h.pos[1];f.pos[2]=h.pos[2]}
  f.off[0]=f.off[1]=f.off[2]=0
 }else if(f.held){
  f.held=false;f.heldBy='';f.contact=null;f.speed=cruiseSpeed(f.radius);f.tugTo=null
  // 押し合いで動いた分は、通り道からのずれとして残し、少しずつ戻す
  const p=pathAt(f.origin,f.target,f.u,[0,0,0],f.e)
  f.off[0]=f.pos[0]-p[0];f.off[1]=f.pos[1]-p[1];f.off[2]=f.pos[2]-p[2]
 }
}
/** 時刻 t まで動かす（何度呼んでもよい、時間は前へだけ進む）。 */
export function advanceFlight(f,t){
 if(f.boomAt!=null)return f
 if(!(t>f.t))return f
 const r=f.radius,vmax=maxSpeed(r),acc=pressAccel(r),cruise=cruiseSpeed(r)
 while(f.t<t&&f.boomAt==null){
  const dt=Math.min(STEP,t-f.t)
  while(f.queue.length&&f.queue[0].t<=f.t+dt){const p=f.queue.shift();f.pressing=p.on;f.pressAt=p.t}
  if(f.pressing&&f.t-f.pressAt>PRESS_STALE_S)f.pressing=false
  while(f.holds.length&&f.holds[0].t<=f.t+dt)applyHold(f,f.holds.shift())
  // 持ち主の決着が届かなければ、少し待って引き分け
  if(f.held&&f.t-f.heldAt>=HOLD_MAX_S+HOLD_SLACK_S)applyHold(f,{t:f.t,end:'draw'})
  if(f.boomAt!=null)break
  if(f.rush){
   const R=f.rush,k=clamp((f.t+dt-R.t)/R.dur,0,1)
   for(let i=0;i<3;i++)f.pos[i]=R.from[i]+(R.to[i]-R.from[i])*k
   if(k>=1){f.boomAt=f.t+dt;f.boomPos=[...R.to]}
  }
  else if(f.held){
   f.heldFor+=dt
   if(f.tugTo){const k=Math.min(1,dt/.12);for(let i=0;i<3;i++)f.pos[i]+=(f.tugTo[i]-f.pos[i])*k}
  }
  else if(f.t>=f.t0){
   if(f.pressing)f.speed=Math.min(vmax,f.speed+acc*dt)
   else if(f.speed>cruise)f.speed=cruise+(f.speed-cruise)*Math.exp(-dt/DECAY_TAU)
   f.went+=f.speed*dt
   f.u=Math.min(f.k,f.went/f.len)
   pathAt(f.origin,f.target,f.u,f.pos,f.e)
   if(f.off[0]||f.off[1]||f.off[2]){
    const k=Math.exp(-dt/OFFSET_TAU)
    for(let i=0;i<3;i++){f.off[i]=Math.abs(f.off[i])<1e-4?0:f.off[i]*k;f.pos[i]+=f.off[i]}
   }
  }
  f.t+=dt
  // 下の端が地面に近づくほど白熱（見た目だけ）
  f.sink=clamp(1-(f.pos[1]-r-f.groundY)/Math.max(1,r),0,1)*clamp(f.u/Math.max(1e-6,f.k)*3-2,0,1)
  if(f.boomAt!=null){/* 決着の爆発 */}
  else if(f.u>=f.k-1e-9){f.boomAt=f.t;f.boomPos=[...f.hit]}
  else if(f.t-f.t0-f.heldFor>=MAX_FLIGHT_S){f.boomAt=f.t;f.boomPos=[...f.pos]}
 }
 return f
}
