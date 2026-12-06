import test from 'node:test'
import assert from 'node:assert/strict'
import {FULL_S,MAX_R,MIN_HELD_S,STAGES,advanceFlight,aimTarget,boomRadius,createFlight,heatOf,minTargetDist,pushFlight,radiusOf,stageOf} from '../src/giant/rules.mjs'

test('溜め：半径は段の境目で途切れず、満タンで直径 20 m',()=>{
 let prev=0
 for(let h=0;h<=FULL_S+1;h+=.01){const r=radiusOf(h);assert.ok(r>=prev-1e-9,`h=${h}`);prev=r}
 for(const s of STAGES.slice(0,-1))assert.ok(Math.abs(radiusOf(s.until-1e-6)-radiusOf(s.until+1e-6))<.01)
 assert.equal(radiusOf(FULL_S+5),MAX_R);assert.equal(MAX_R*2,20)
 assert.equal(stageOf(.5),1);assert.equal(stageOf(2),2);assert.equal(stageOf(FULL_S),3)
 assert.ok(Math.abs(heatOf(FULL_S)-3)<1e-9)
 assert.ok(MIN_HELD_S>0)
})

/** 放って、ずっと押さない／毎 0.15 秒押す。爆発の時刻と位置を返す。 */
function fly(held,{push=false,target}={}){
 const r=radiusOf(held),feet=[0,0,0]
 const origin=[0,2+r*.92,0]
 const tgt=target??aimTarget([0,1.6,4],[0,-.12,-1],feet,0,r)
 const f=createFlight({origin,target:tgt,radius:r,groundY:0,t0:0})
 let t=0,minY=Infinity
 while(f.boomAt==null&&t<30){t+=1/60;if(push&&Math.round(t*60)%9===0)pushFlight(f,t,tgt);advanceFlight(f,t);if(!f.sinking)minY=Math.min(minY,f.pos[1]-r)}
 return {f,tgt,r,minY}
}

for(const held of [.5,2,FULL_S+.5]){
 test(`玉は狙いの上まで進んでから地面にめり込んで爆発する（溜め ${held} 秒）`,()=>{
  const {f,tgt,r,minY}=fly(held)
  assert.ok(f.boomAt!=null,'爆発する')
  assert.equal(f.boomPos[1],0,'地面で爆発')
  const miss=Math.hypot(f.boomPos[0]-tgt[0],f.boomPos[2]-tgt[2])
  assert.ok(miss<Math.max(1,r*.6),`狙いからのずれ ${miss}`)
  assert.ok(minY>=-1e-6,'めり込む前に地面へ潜らない')
  const d=Math.hypot(f.boomPos[0],f.boomPos[2])
  assert.ok(d>=minTargetDist(r)-Math.max(1,r*.6),`撃った人の近くで爆発しない（${d}）`)
 })
}
test('連打で押すと早く爆発する',()=>{
 const a=fly(FULL_S+.5),b=fly(FULL_S+.5,{push:true})
 assert.ok(b.f.boomAt<a.f.boomAt*.75,`${b.f.boomAt} < ${a.f.boomAt}`)
})
test('押して狙いを変えると、新しい狙いに落ちる',()=>{
 const r=radiusOf(2),f=createFlight({origin:[0,3,0],target:[0,0,-15],radius:r,groundY:0,t0:0})
 let t=0
 while(f.boomAt==null&&t<30){t+=1/60;if(t>.5&&t<2&&Math.round(t*60)%9===0)pushFlight(f,t,[12,0,-12]);advanceFlight(f,t)}
 assert.ok(Math.hypot(f.boomPos[0]-12,f.boomPos[2]+12)<2,JSON.stringify(f.boomPos))
})
test('狙い：近すぎ・上向きは範囲に収める',()=>{
 const r=10,near=aimTarget([0,1.6,0],[0,-1,-.01],[0,0,0],0,r)
 assert.ok(Math.hypot(near[0],near[2])>=minTargetDist(r)-1e-9)
 const up=aimTarget([0,1.6,0],[0,.5,-1],[0,0,0],0,r)
 assert.ok(Math.hypot(up[0],up[2])<=70+1e-9&&up[2]<0)
 assert.ok(boomRadius(10)>boomRadius(1))
})

test('空から撃つ：視線が当たった地面（30 m 下）で爆発する、空中では爆発しない',()=>{
 const r=MAX_R,feet=[0,30,0],eye=[0,31.6,0],dir=[0,-.6,-.8]
 const hit=[0,0,-42]
 const t=aimTarget(eye,dir,feet,feet[1],r,[0,0,0],hit)
 assert.equal(t[1],0);assert.ok(Math.hypot(t[0],t[2])>=minTargetDist(r)-1e-9)
 const f=createFlight({origin:[0,31.6+r,0],target:t,radius:r,groundY:t[1],t0:0})
 for(let s=0;s<30&&f.boomAt==null;s+=.25)advanceFlight(f,s)
 assert.ok(f.boomAt!=null,'爆発する');assert.ok(Math.abs(f.boomPos[1]-0)<1e-6,`爆発の高さ ${f.boomPos[1]}`)
 assert.ok(f.boomAt<20,`時間切れより前 ${f.boomAt}`)
})

test('真下を見たとき：視線の水平の向きへ、爆発の外まで押し出す（撃った本人は巻きこまれない）',()=>{
 for(const r of [.3,2.6,MAX_R]){
  const t=aimTarget([0,1.6,0],[0,-1,-.001],[0,0,0],0,r,[0,0,0],[0,0,0])
  const d=Math.hypot(t[0],t[2])
  assert.ok(d>=boomRadius(r)+2-1e-6,`r=${r} d=${d}`);assert.ok(t[2]<0,'前へ')
 }
 // 後ろの地面に当たっても前へ
 const t=aimTarget([0,1.6,0],[0,-.3,-1],[0,0,0],0,1,[0,0,3])
 assert.ok(t[2]<0)
})

test('押す：狙いの高さ（そこの地面）へ合わせる、沈み始めたら変えない',()=>{
 const f=createFlight({origin:[0,5,0],target:[0,0,-40],radius:1,groundY:0,t0:0})
 pushFlight(f,.5,[0,-3,-40]);advanceFlight(f,.6)
 assert.equal(f.groundY,-3)
 for(let s=.6;s<30&&!f.sinking;s+=.1)advanceFlight(f,s)
 const g=f.groundY;pushFlight(f,f.t,[0,9,-40]);advanceFlight(f,f.t+.05)
 assert.equal(f.groundY,g)
})
