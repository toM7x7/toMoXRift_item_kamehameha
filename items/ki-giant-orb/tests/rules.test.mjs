import test from 'node:test'
import assert from 'node:assert/strict'
import {AIM_SPAN_M,BOLT_SPEED,DRIFT,FULL_S,aimSpan,boltOf,cruiseSpeed,launchSpeed,maxSpeed,MAX_R,MIN_HELD_S,PRESS_STALE_S,STAGES,advanceFlight,aimTarget,boomRadius,createFlight,heatOf,minTargetDist,planImpact,pressFlight,radiusOf,stageOf} from '../src/giant/rules.mjs'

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
 const f=createFlight({origin,target:p.end,k:p.k,e:p.e,hit:p.hit,radius:r,groundY:0,t0:0})
 let t=0,minY=Infinity,maxOff=0
 while(f.boomAt==null&&t<40){
  t+=1/60
  if(press&&Math.round(t*60)%30===0)pressFlight(f,t,true)
  advanceFlight(f,t);minY=Math.min(minY,f.pos[1]-r)
  // 水平はまっすぐ：上から見て、出発点と行き先を結ぶ線からはずれない
  const ax=p.end[0]-origin[0],az=p.end[2]-origin[2],L=Math.hypot(ax,az)||1
  const bx=f.pos[0]-origin[0],bz=f.pos[2]-origin[2]
  maxOff=Math.max(maxOff,Math.abs(ax*bz-az*bx)/L)
 }
 return {f,g,p,r,minY,maxOff}
}

for(const held of [.5,2,FULL_S+.5]){
 test(`玉は行き先へ（水平はまっすぐ）進み、地面に触れた瞬間に爆発する（溜め ${held} 秒）`,()=>{
  const {f,g,r,minY,maxOff}=fly(held)
  assert.ok(f.boomAt!=null,'爆発する')
  assert.ok(maxOff<1e-6,`まっすぐ（ずれ ${maxOff}）`)
  assert.deepEqual(f.boomPos,[g[0],0,g[2]],'地面の点で爆発')
  assert.ok(minY>=-1e-6,'地面に潜らない')
  const d=Math.hypot(f.boomPos[0],f.boomPos[2])
  assert.ok(d>=minTargetDist(r)-1e-6,`撃った人の爆発の外（${d}）`)
  assert.ok(d<=minTargetDist(r)+aimSpan(r)+1e-6,`遠すぎない（${d}）`)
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
 const f=createFlight({origin,target:p.end,k:p.k,e:p.e,hit:p.hit,radius:r,groundY:0,t0:0})
 let t=0;while(f.boomAt==null&&t<60){t+=1/60;advanceFlight(f,t)}
 assert.ok(f.boomAt!=null&&f.boomAt<30,`時間内（${f.boomAt}）`)
 assert.equal(f.boomPos[1],0)
})
test('崖の下を狙う：弧は高いまま進んで縁を越え、下の段で爆発する',()=>{
 // 手前（z > -18）は高さ 0、前は 8 m 下
 const floor=(z)=>z>-18?0:-8
 const cast=(o,d,far)=>{
  for(let s=0;s<=far;s+=.05){const x=o[0]+d[0]*s,y=o[1]+d[1]*s,z=o[2]+d[2]*s;if(y<=floor(z))return {point:[x,floor(z),z],normal:[0,1,0]}}
  return null
 }
 let n=0
 for(const held of [2,3.3,FULL_S+.5]){
  const r=radiusOf(held),origin=[0,2+r*.92,0],g=aimTarget([0,-.08,-1],[0,0,0],0,r);g[1]=-8
  if(g[2]>-18-r)continue
  n++
  const p=planImpact(origin,g,r,cast)
  assert.equal(p.k,1,`溜め ${held} 秒：縁にひっかからない（k=${p.k}, hit=${p.hit}）`)
  assert.equal(p.hit[1],-8)
 }
 assert.ok(n>=2)
})

test('大きさで性格が変わる：段 1 は速い気弾、段 3 は重い大玉、段 2 はその間',()=>{
 const small=radiusOf(1),mid=radiusOf(2),big=radiusOf(FULL_S)
 assert.equal(boltOf(small),1);assert.equal(boltOf(big),0)
 assert.ok(boltOf(mid)>0&&boltOf(mid)<1)
 assert.equal(launchSpeed(small),BOLT_SPEED);assert.equal(cruiseSpeed(small),BOLT_SPEED)
 assert.equal(cruiseSpeed(big),DRIFT)
 assert.ok(launchSpeed(small)>launchSpeed(mid)&&launchSpeed(mid)>launchSpeed(big))
 assert.ok(maxSpeed(small)>maxSpeed(big))
 assert.equal(aimSpan(big),AIM_SPAN_M);assert.ok(aimSpan(small)>AIM_SPAN_M)
})
test('気弾は押さなくても速さを保ち、まっすぐの線で 1 秒ほどで着く',()=>{
 const {f,p}=fly(.8)
 assert.equal(p.e,1,'まっすぐの線')
 assert.ok(f.boomAt<1.2,`早い（${f.boomAt}）`)
 assert.ok(Math.abs(f.speed-BOLT_SPEED)<1e-9)
 const big=fly(FULL_S+.5)
 assert.ok(big.f.boomAt>5,`大玉は遅い（${big.f.boomAt}）`)
})
