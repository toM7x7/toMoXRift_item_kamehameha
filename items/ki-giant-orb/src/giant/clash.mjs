import {HOLD_MAX_S} from './rules.mjs'

// かめはめは（別アイテム）の光線との衝突（C1）。玉の持ち主の画面が決める。
// 光線は ki-link の記録（撃ち出す点 pos・向き dir・長さ len・太さ radius）で読む。

/** 光線の太さに足す余裕（m）。 */
export const BEAM_HIT_PAD=.1
/** 止めた光線が離れて／消えてから、これだけ続いたら放す（s）。ちらつき止め。 */
export const HOLD_GRACE_S=.25

/**
 * 光線（pos から単位ベクトル dir へ len m、太さ br）が球（中心 c、半径 r）に入る所までの距離。
 * 入らない・光線の根元が球の中にある ときは null。out に入る点を書く。
 */
export function beamEntry(pos,dir,len,br,c,r,out=[0,0,0]){
 const R=r+br+BEAM_HIT_PAD
 const ox=pos[0]-c[0],oy=pos[1]-c[1],oz=pos[2]-c[2]
 const b=ox*dir[0]+oy*dir[1]+oz*dir[2],cc=ox*ox+oy*oy+oz*oz-R*R
 if(cc<=0)return null
 const disc=b*b-cc
 if(disc<0)return null
 const t=-b-Math.sqrt(disc)
 if(t<0||t>len)return null
 out[0]=pos[0]+dir[0]*t;out[1]=pos[1]+dir[1]*t;out[2]=pos[2]+dir[2]*t
 return t
}

/**
 * 止めている光線が玉の「本当の表面」に当たる点（見た目用：ぶつかる所の閃光と、かめはめはが光線の先を切る所）。
 * 当たるかどうかの判定（beamEntry）は光線の太さと余裕を足した球で測るが、点まで太った球の上に置くと
 * 閃光と光線の先が玉の手前に浮いて見える。光線の線が玉をかすめて外れたときは、線にいちばん近い表面の点
 * （古い点に残すと、玉が放されるまで閃光と光線の先が取り残される）。out に点を書き、光線の根元からの距離を返す。
 */
export function surfaceContact(pos,dir,c,r,out=[0,0,0]){
 const ox=pos[0]-c[0],oy=pos[1]-c[1],oz=pos[2]-c[2]
 const b=ox*dir[0]+oy*dir[1]+oz*dir[2],cc=ox*ox+oy*oy+oz*oz-r*r,disc=b*b-cc
 if(cc>0&&disc>=0){
  const t=-b-Math.sqrt(disc)
  if(t>=0){out[0]=pos[0]+dir[0]*t;out[1]=pos[1]+dir[1]*t;out[2]=pos[2]+dir[2]*t;return t}
 }
 // 線の上で中心にいちばん近い点から、中心を通って表面へ
 const s=Math.max(0,-b)
 let nx=ox+dir[0]*s,ny=oy+dir[1]*s,nz=oz+dir[2]*s,l=Math.hypot(nx,ny,nz)
 if(l<1e-6){nx=-dir[0];ny=-dir[1];nz=-dir[2];l=1}
 out[0]=c[0]+nx/l*r;out[1]=c[1]+ny/l*r;out[2]=c[2]+nz/l*r
 return (out[0]-pos[0])*dir[0]+(out[1]-pos[1])*dir[1]+(out[2]-pos[2])*dir[2]
}

// --- 押し合い（C2） ---------------------------------------------------------------------------
// 力は ki-link の共通の物差し（かめはめはの段 1〜3 ＋ 連打 1 回/秒ごとに 0.5、全力の連打で ＋3）。
// 玉は光線の向きの線の上を、力の差で動く：光線が勝てば奥へ、玉が勝てば撃った人のほうへ。

/**
 * 玉の力：小さい気弾 1、満タンの大玉 4。押しこむと ＋2（C5、案 C「大きさで有利、押しこみと連打でひっくり返せる」）。
 * 満タンは押さなければ段 3 の光線と引き分け、押しこめば連打 3 回/秒まで勝つ。連打 6 回/秒なら押しこんだ満タンとも引き分け。
 */
export const ballForce=(size,press)=>1+3*Math.min(1,Math.max(0,size))+2*Math.min(1,Math.max(0,press))
/** 光線の力（記録に force が無い古い書き手のとき、溜めと連打から見積もる）。 */
export const beamForceOf=r=>r.force>0?r.force:1+2*(r.power||0)+3*(r.push||0)
/** 力の差 1 あたりの速さ（m/s）。差 2 で端（10 m）まで約 3 秒（C5）。 */
export const TUG_RATE=1.6
/** 速さのなめらかさ（s）。 */
export const TUG_SMOOTH_S=.25
/** 力が釣り合っても止まりきらないゆれ（m/s）。 */
export const TUG_SWAY=.35
/** 玉の表面は撃った人の手元からこれより近づかない（m）。 */
export const TUG_NEAR_M=1.5
/**
 * 端（決着、judgeEnd）は止まった所から測る：玉の表面が止まった所から TUG_SPAN_M 押し戻されたら光線の勝ち、
 * TUG_SPAN_M 押しこんだ（または手元の近さに着いた）ら玉の勝ち。前は奥の端が手元から 28 m 固定で、遠くで止まった大玉は即負けだった。
 */
export const TUG_SPAN_M=10

/** 押し合いの両端（玉の中心の、手元からの距離）。d0：止まったときの距離。 */
export function tugEdges(radius,d0,span=TUG_SPAN_M){
 const hands=radius+TUG_NEAR_M
 return {near:Math.max(hands,Math.min(d0,d0-span)),far:Math.max(d0,hands)+span}
}

/**
 * 押し合いを dt 進める（玉の持ち主だけ）。ball.pos を光線の向きの線の上で動かす。
 * mem：{vel,since}（玉ごと）。戻り値 {dist：手元から玉の中心まで（光線の向き）, edge：'near'|'far'|null, vel}
 */
export function tugStep(ball,beam,ballF,dt,now,mem,{rate=TUG_RATE,span=TUG_SPAN_M}={}){
 const d=beam.dir,o=beam.pos,c=ball.pos
 if(!(mem.since>=0))mem.since=now
 const diff=beamForceOf(beam)-ballF
 const sway=TUG_SWAY*Math.sin((now-mem.since)*1.7)
 const want=rate*diff+sway
 mem.vel=(mem.vel??0)+(want-(mem.vel??0))*Math.min(1,dt/TUG_SMOOTH_S)
 const dist=(c[0]-o[0])*d[0]+(c[1]-o[1])*d[1]+(c[2]-o[2])*d[2]
 if(!Number.isFinite(mem.d0))mem.d0=dist
 const {near,far}=tugEdges(ball.radius,mem.d0,span)
 let next=dist+mem.vel*dt,edge=null
 if(next<=near){next=near;edge='near';if(mem.vel<0)mem.vel=0}
 else if(next>=far){next=far;edge='far';if(mem.vel>0)mem.vel=0}
 const m=next-dist
 c[0]+=d[0]*m;c[1]+=d[1]*m;c[2]+=d[2]*m
 return {dist:next,edge,vel:mem.vel}
}

/**
 * 玉の持ち主が毎フレーム呼ぶ。止める（{t:'stop',by,u,at}）・放す（{t:'go'}）・そのまま（null）。
 * ball：飛行の記録（rules.createFlight）、beams：ki-link の光線の記録、mem：玉ごとの覚え書き {lostAt}。
 * 自分の光線では止まらない。止まっている間は、止めた人の光線がまだ玉を向いているか（長さは問わない）を見る。
 * 1 発の光線（持ち主＋shot）が止められるのは 1 回だけ（放した直後に同じ光線でまた止まらない）。
 * 止めるときは玉の今の中心も返す（押し合いで通り道からずれていても、その場で止まる）。
 */
export function judgeHold(ball,beams,now,mem){
 if(ball.boomAt!=null||ball.result||now<ball.t0)return null
 const tmp=[0,0,0]
 if(!ball.held){
  let best=null
  const spent=mem.spent??(mem.spent=new Set())
  for(const r of beams){
   if(r.kind!=='beam'||!r.live||!r.owner||r.owner===ball.userId||spent.has(r.owner+'|'+r.shot))continue
   const t=beamEntry(r.pos,r.dir,r.len,r.radius,ball.pos,ball.radius,tmp)
   if(t!=null&&(!best||t<best.t))best={t,by:r.owner,key:r.owner+'|'+r.shot,at:[tmp[0],tmp[1],tmp[2]]}
  }
  mem.lostAt=null
  if(!best)return null
  spent.add(best.key)
  return {t:'stop',by:best.by,u:ball.u,at:best.at,pos:[ball.pos[0],ball.pos[1],ball.pos[2]]}
 }
 const r=beams.find(r=>r.kind==='beam'&&r.live&&r.owner===ball.heldBy)
 if(r&&beamEntry(r.pos,r.dir,Infinity,r.radius,ball.pos,ball.radius,tmp)!=null){mem.lostAt=null;return null}
 if(mem.lostAt==null)mem.lostAt=now
 return now-mem.lostAt>=HOLD_GRACE_S?{t:'go'}:null
}

// --- 決着（C3） -------------------------------------------------------------------------------
// 押し勝った側が相手へ進み、負けた側で爆発する。決めるのは玉の持ち主（押し合いを動かしている画面）。

/** 光線が勝ったとき、玉が光線の先へ飛ばされる長さ（m）。 */
export const BLOWN_M=10

/**
 * 押し合いの決着（玉の持ち主が tugStep のあとに呼ぶ）。決まれば {t:'end',r,pos,to}、まだなら null。
 * - 玉が撃った人の手元の端まで押した → 'ball'：玉は手元（光線の撃ち出す点）へ飛びこんで爆発、光線は切れる
 * - 光線が玉を奥の端まで押した → 'beam'：玉は光線の先へ BLOWN_M 飛ばされて爆発、光線はそのあとを追う
 * - どちらも端に着かないまま HOLD_MAX_S → 'draw'：その場で大爆発、光線も切れる
 * beam が無い（光線の記録が途切れた）ときは引き分けだけを見る（光線が消えたら judgeHold が放す）。
 */
export function judgeEnd(ball,beam,edge,now){
 if(!ball.held||ball.result||ball.boomAt!=null)return null
 const pos=[ball.pos[0],ball.pos[1],ball.pos[2]]
 if(beam&&edge==='near')return {t:'end',r:'ball',pos,to:[beam.pos[0],beam.pos[1],beam.pos[2]]}
 if(beam&&edge==='far'){const d=beam.dir;return {t:'end',r:'beam',pos,to:[pos[0]+d[0]*BLOWN_M,pos[1]+d[1]*BLOWN_M,pos[2]+d[2]*BLOWN_M]}}
 if(now-ball.heldAt>=HOLD_MAX_S)return {t:'end',r:'draw',pos,to:[...pos]}
 return null
}
