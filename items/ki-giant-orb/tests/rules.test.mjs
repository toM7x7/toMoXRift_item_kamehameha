import test from 'node:test'
import assert from 'node:assert/strict'
import {AIM_SPAN_M,FULL_S,MAX_R,MIN_HELD_S,PRESS_STALE_S,STAGES,advanceFlight,aimTarget,boomRadius,createFlight,heatOf,minTargetDist,planImpact,pressFlight,radiusOf,stageOf} from '../src/giant/rules.mjs'

test('溜め：半径は段の境目で途切れず、満タンで直径 20 m',()=>{
 let prev=0
 for(let h=0;h<=FULL_S+1;h+=.01){const r=radiusOf(h);assert.ok(r>=prev-1e-9,`h=${h}`);prev=r}
 for(const s of STAGES.slice(0,-1))assert.ok(Math.abs(radiusOf(s.until-1e-6)-radiusOf(s.until+1e-6))<.01)
 assert.equal(radiusOf(FULL_S+5),MAX_R);assert.equal(MAX_R*2,20)
 assert.equal(stageOf(.5),1);assert.equal(stageOf(2),2);assert.equal(stageOf(FULL_S),3)
 assert.ok(Math.abs(heatOf(FULL_S)-3)<1e-9)
 assert.ok(MIN_HELD_S>0)
})

/** 放って、ずっと押さない／押しこみ続ける。爆発の時刻と位置を返す。 */
function fly(held,{press=false,dir=[0,-.12,-1],cast=null}={}){
 const r=radiusOf(held),feet=[0,0,0]
 const origin=[0,2+r*.92,0]
 const g=aimTarget(dir,feet,0,r)
 const p=planImpact(origin,g,r,cast)
 const f=createFlight({origin,target:p.center,hit:p.hit,radius:r,groundY:0,t0:0})
 let t=0,minY=Infinity,maxOff=0
 while(f.boomAt==null&&t<40){
  t+=1/60
  if(press&&Math.round(t*60)%30===0)pressFlight(f,t,true)
  advanceFlight(f,t);minY=Math.min(minY,f.pos[1]-r)
  // まっすぐ：出発点と行き先を結ぶ線からはずれない
  const ax=p.center[0]-origin[0],ay=p.center[1]-origin[1],az=p.center[2]-origin[2],L=Math.hypot(ax,ay,az)
  const bx=f.pos[0]-origin[0],by=f.pos[1]-origin[1],bz=f.pos[2]-origin[2]
  const cx=ay*bz-az*by,cy=az*bx-ax*bz,cz=ax*by-ay*bx
  maxOff=Math.max(maxOff,Math.hypot(cx,cy,cz)/L)
 }
 return {f,g,p,r,minY,maxOff}
}

for(const held of [.5,2,FULL_S+.5]){
 test(`玉は行き先へまっすぐ進み、地面に触れた瞬間に爆発する（溜め ${held} 秒）`,()=>{
  const {f,g,r,minY,maxOff}=fly(held)
  assert.ok(f.boomAt!=null,'爆発する')
  assert.ok(maxOff<1e-6,`まっすぐ（ずれ ${maxOff}）`)
  assert.deepEqual(f.boomPos,[g[0],0,g[2]],'地面の点で爆発')
  assert.ok(minY>=-1e-6,'地面に潜らない')
  const d=Math.hypot(f.boomPos[0],f.boomPos[2])
  assert.ok(d>=minTargetDist(r)-1e-6,`撃った人の爆発の外（${d}）`)
  assert.ok(d<=minTargetDist(r)+AIM_SPAN_M+1e-6,`遠すぎない（${d}）`)
 })
}
test('押しこむと早く着く。行き先は変わらない',()=>{
 const a=fly(FULL_S+.5),b=fly(FULL_S+.5,{press:true})
 assert.ok(b.f.boomAt<a.f.boomAt*.6,`${b.f.boomAt} < ${a.f.boomAt}`)
 assert.deepEqual(a.f.boomPos,b.f.boomPos)
})
test('押しこみの合図が途切れたら、やめたことにする',()=>{
 const r=radiusOf(FULL_S),f=createFlight({origin:[0,15,0],target:[0,10,-200],radius:r,groundY:0,t0:0})
 pressFlight(f,.1,true)
 advanceFlight(f,1);const v1=f.speed
 advanceFlight(f,.1+PRESS_STALE_S+.5)
 assert.ok(!f.pressing);assert.ok(f.speed<v1+5)
})
test('狙いの距離：見下ろすほど近く、前や上を見ても爆発の外＋16 m まで',()=>{
 const r=radiusOf(FULL_S),feet=[0,0,0],lo=minTargetDist(r)
 const d=dir=>{const t=aimTarget(dir,feet,0,r);return Math.hypot(t[0],t[2])}
 assert.ok(Math.abs(d([0,-1,-.01])-lo)<1e-6,'真下＝一番近い')
 assert.ok(Math.abs(d([0,.3,-1])-(lo+AIM_SPAN_M))<1e-6,'上向き＝一番遠い')
 assert.ok(Math.abs(d([0,-.03,-1])-(lo+AIM_SPAN_M))<1,'三人称でほぼ水平＝一番遠い')
 const mid=d([0,-Math.tan(15*Math.PI/180),-1]);assert.ok(mid>lo&&mid<lo+AIM_SPAN_M)
 // 左右は視線のまま
 const t=aimTarget([1,-.2,0],feet,0,r);assert.ok(t[0]>0&&Math.abs(t[2])<1e-9)
 assert.ok(boomRadius(r)+2<=lo)
})
test('途中に壁があれば、壁に触れた所で即爆発する',()=>{
 // z=-12 に正面向きの壁
 const cast=(o,d,far)=>{if(d[2]>=0)return null;const k=(-12-o[2])/d[2];if(k<0||k>far)return null;return {point:[o[0]+d[0]*k,o[1]+d[1]*k,-12],normal:[0,0,1]}}
 const {f,r}=fly(2,{cast})
 assert.ok(f.boomAt!=null)
 assert.ok(Math.abs(f.boomPos[2]+12)<1e-6,'壁の面で爆発')
 assert.ok(f.pos[2]>-12+r*.99,'中心は壁から半径ぶん手前')
})
test('空から撃つ：行き先の地面（30 m 下）までまっすぐ落ちて爆発する',()=>{
 const r=radiusOf(FULL_S),origin=[0,30+15,0],g=aimTarget([0,-.5,-1],[0,30,0],30,r);g[1]=0
 const p=planImpact(origin,g,r,null)
 const f=createFlight({origin,target:p.center,hit:p.hit,radius:r,groundY:0,t0:0})
 let t=0;while(f.boomAt==null&&t<60){t+=1/60;advanceFlight(f,t)}
 assert.ok(f.boomAt!=null&&f.boomAt<30,`時間内（${f.boomAt}）`)
 assert.equal(f.boomPos[1],0)
})
