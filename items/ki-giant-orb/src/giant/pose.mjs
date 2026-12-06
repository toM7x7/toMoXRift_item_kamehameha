// 指先の大玉の姿勢：かぎ（src/pose/giant.v1.json）を段階ごとに混ぜる。pose-lib の関数は外から渡す
// （src/giant/sample.mjs が品目の写しを、検査の道具は lab のものを渡す）。

import {FULL_S,LAUNCH_S,THROW_S,WIND_S,beatOf,heatOf} from './rules.mjs'

export const IN_S=.35,OUT_S=.6,THROW_HOLD_S=.22,TO_PUSH_S=.3,BOOM_HOLD_S=.5
/** 押しこみの構え：両手を突き出すまで（s）と、やめて戻るまで（s）。 */
export const PRESS_IN_S=.12,PRESS_OUT_S=.35

const clamp=(x,a,b)=>Math.min(b,Math.max(a,x))
const smooth=u=>{u=clamp(u,0,1);return u*u*(3-2*u)}
const inOutSine=u=>-(Math.cos(Math.PI*clamp(u,0,1))-1)/2
const outCubic=u=>{u=clamp(u,0,1);return 1-(1-u)**3}

/** 押しこみの出具合（0..1）：押している間は突き出したまま、やめたら戻る。 */
export function pressEnvelope(act,now){
 if(act.pressOn)return smooth((now-act.pressAt)/PRESS_IN_S)
 if(!Number.isFinite(act.pressAt))return 0
 return 1-inOutSine((now-act.pressAt)/PRESS_OUT_S)
}

export function createGiantSampler({lerpFrame,resolvedKeys}){
 /** 溜めている姿：腕を上げ → 満タンへ向けて押し上げ・反る。満タン後は鼓動で脈打ち、腕が震える。 */
 function chargeFrame(keys,held,now){
  const heat=heatOf(held)
  const f=lerpFrame(keys.raise,keys.raiseBig,smooth(heat/3))
  const beat=beatOf(held)
  if(heat>2){
   const w=(heat-2)*.005,tr=Math.sin(now*2*Math.PI*9)*w
   if(f.hands.right)f.hands.right.position[0]+=tr
   if(f.hands.left)f.hands.left.position[1]+=tr*.5
  }
  if(beat>0){f.torso.rot[1]-=3*beat;f.pelvis.offset[1]-=.012*beat;if(f.hands.right)f.hands.right.position[1]+=.02*beat}
  return f
 }
 return function sampleGiant(clip,info,act,now){
  const keys=resolvedKeys(clip,info)
  let frame,phase
  const wIn=inOutSine((now-act.startedAt)/IN_S)
  let wOut=1
  if(act.releasedAt==null){
   const t=act.cancelledAt??now
   frame=chargeFrame(keys,t-act.startedAt,now);phase='charge'
   if(act.cancelledAt!=null){wOut=1-inOutSine((now-act.cancelledAt)/OUT_S);phase='cancel'}
  }else{
   const tr=now-act.releasedAt
   const base=chargeFrame(keys,act.held,act.releasedAt)
   if(tr<WIND_S){frame=lerpFrame(base,keys.wind,smooth(tr/WIND_S));phase='wind'}
   else if(tr<WIND_S+THROW_S){frame=lerpFrame(keys.wind,keys.throw,outCubic((tr-WIND_S)/THROW_S));phase='throw'}
   else{
    const s=tr-WIND_S-THROW_S
    const p=pressEnvelope(act,now)
    const stance=lerpFrame(keys.push,keys.shove,p)
    // 押しこんでいる間は腕が重さで震える
    if(p>0){
     const w=.006*p,tr=Math.sin(now*2*Math.PI*11)*w,tr2=Math.sin(now*2*Math.PI*13+1)*w
     if(stance.hands.right)stance.hands.right.position[1]+=tr
     if(stance.hands.left)stance.hands.left.position[1]+=tr2
     stance.pelvis.offset[1]-=.02*p
    }
    frame=s<THROW_HOLD_S?lerpFrame(keys.throw,keys.throw,0):lerpFrame(keys.throw,stance,smooth((s-THROW_HOLD_S)/TO_PUSH_S))
    phase=s<THROW_HOLD_S?'throw':'push'
   }
   const boomAt=act.ball?.boomAt
   if(boomAt!=null&&now>boomAt+BOOM_HOLD_S){wOut=1-inOutSine((now-boomAt-BOOM_HOLD_S)/OUT_S);phase='after'}
  }
  const weight=Math.min(wIn,wOut)
  if(weight<=0)return null
  return {...frame,weight,phase}
 }
}

export {FULL_S,LAUNCH_S}
