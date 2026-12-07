// C5：押し合いの勝ち負けを、組み合わせごとに数で見る（純関数の tugStep をそのまま回す）。
//   node scripts/clash-balance.mjs [設定 JSON]
//   設定：ballK=[基本,大きさ,押しこみ]（玉の力＝基本＋大きさ×size＋押しこみ×press）、rate（力の差 1 あたり m/s）、span（端までの m）、holdMax（時間切れ s）、d0（止まった所の距離の列）
import {tugStep,TUG_RATE,TUG_SPAN_M} from '../src/giant/clash.mjs'
import {HOLD_MAX_S,radiusOf,sizeOf} from '../src/giant/rules.mjs'
const cfg=JSON.parse(process.argv[2]||'{}')
const holdMax=cfg.holdMax??HOLD_MAX_S,rate=cfg.rate??TUG_RATE,span=cfg.span??TUG_SPAN_M,K=cfg.ballK??[1,2.5,2]
const ballF=(size,press)=>K[0]+K[1]*size+K[2]*press
const beamF=(stage,mash)=>stage+.5*Math.min(6,mash)
function fight({held,press,stage,mash,d0}){
 const r=radiusOf(held),ball={pos:[0,0,d0+r],radius:r}
 const beam={pos:[0,0,0],dir:[0,0,1],force:beamF(stage,mash)}
 const mem={},dt=1/60,fo=ballF(sizeOf(r),press)
 for(let t=0;t<holdMax;t+=dt){
  const e=tugStep(ball,beam,fo,dt,t,mem,{rate,span})
  if(e.edge==='near')return {res:'ball',t}
  if(e.edge==='far')return {res:'beam',t}
 }
 return {res:'draw',t:holdMax}
}
const balls=[['気弾 1s',1],['中玉 3s',3],['大玉 4.5s',4.5],['満タン 6s',6]]
const beams=[['段1 0.3s',1,0],['段3 1.7s',3,0],['段3+連打3/s',3,3],['段3+連打6/s',3,6]]
const mark={ball:'玉',beam:'光',draw:'分'}
const tally={ball:0,beam:0,draw:0}
for(const d0 of cfg.d0??[14]){
 console.log(`\n止まった所 ${d0} m／端 ±${span} m／時間切れ ${holdMax} s／速さ ${rate} m/s・力 1／玉の力 ${K.join(',')}`)
 console.log('玉 \ 光線'.padEnd(14)+beams.map(b=>b[0].padEnd(13)).join(''))
 for(const [bn,held] of balls)for(const press of [0,1]){
  const fo=ballF(sizeOf(radiusOf(held)),press)
  const row=beams.map(([,stage,mash])=>{const f=fight({held,press,stage,mash,d0});tally[f.res]++;return `${mark[f.res]}${f.t.toFixed(1)}s`.padEnd(13)})
  console.log(`${bn}${press?'押':'  '}(${fo.toFixed(1)})`.padEnd(14)+row.join(''))
 }
}
console.log('\n合計',JSON.stringify(tally))
