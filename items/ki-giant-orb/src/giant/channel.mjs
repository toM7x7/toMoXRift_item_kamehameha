// ID と送る形。全部を配置 ID から作るので、2 個置いても混ざらない。

export const grabIdFor=placementId=>`ki-giant:${placementId}`
export const interactIdFor=(placementId,part)=>`ki-giant:${placementId}:${part}`
export const channelFor=placementId=>`ki-giant:v1:${placementId}`

export const MAX_COORD=1e4
const finite=x=>typeof x==='number'&&Number.isFinite(x)
const round=(x,d=3)=>{const k=10**d;return Math.round(x*k)/k}
function readVec(v){
 if(!Array.isArray(v)||v.length!==3)return null
 for(const x of v)if(!finite(x)||Math.abs(x)>MAX_COORD)return null
 return [v[0],v[1],v[2]]
}
const vec=v=>[round(v[0]),round(v[1]),round(v[2])]

export const makeHold=on=>({v:1,t:'hold',on:!!on})
/** 溜めている（ago：もう溜めた秒。4 秒ごとにくり返す）。 */
export const makeCharge=ago=>({v:1,t:'charge',ago:round(Math.max(0,Math.min(600,ago)),2)})
export const makeCancel=()=>({v:1,t:'cancel'})
export const makeFire=({held,origin,target,groundY})=>({v:1,t:'fire',held:round(held,3),origin:vec(origin),target:vec(target),g:round(groundY)})
export const makePush=target=>({v:1,t:'push',target:vec(target)})
/** 狙いだけ変えた（視線を追う。0.2 秒に 1 回まで）。 */
export const makeAim=target=>({v:1,t:'aim',target:vec(target)})
export const makeBoom=pos=>({v:1,t:'boom',pos:vec(pos)})

/**
 * 受けとった合図（{payload,senderId}）を調べる。おかしなものは null。senderId はサーバーが付ける。
 */
export function readEvent(event){
 if(!event||typeof event!=='object')return null
 const {senderId,payload:p}=event
 if(typeof senderId!=='string'||!senderId||senderId.length>200)return null
 if(!p||typeof p!=='object'||p.v!==1)return null
 switch(p.t){
  case 'hold':return typeof p.on==='boolean'?{senderId,t:'hold',on:p.on}:null
  case 'charge':return finite(p.ago)&&p.ago>=0&&p.ago<=600?{senderId,t:'charge',ago:p.ago}:null
  case 'cancel':return {senderId,t:'cancel'}
  case 'fire':{
   const origin=readVec(p.origin),target=readVec(p.target)
   if(!origin||!target||!finite(p.held)||p.held<0||p.held>600||!finite(p.g)||Math.abs(p.g)>MAX_COORD)return null
   // 玉と狙いが離れすぎ（狙いは足元から 70 m まで、玉は頭上 20 m まで）
   if(Math.hypot(target[0]-origin[0],target[2]-origin[2])>120)return null
   return {senderId,t:'fire',held:p.held,origin,target,groundY:p.g}
  }
  case 'push':{const target=readVec(p.target);return target?{senderId,t:'push',target}:null}
  case 'aim':{const target=readVec(p.target);return target?{senderId,t:'aim',target}:null}
  case 'boom':{const pos=readVec(p.pos);return pos?{senderId,t:'boom',pos}:null}
 }
 return null
}

/** 同じ人からの押す合図は minGapMs に 1 回まで（連打は 1 秒に 12 回まで）。 */
export function createRateGate(minGapMs=80){
 const last=new Map()
 return {
  allow(senderId,nowMs){
   const prev=last.get(senderId)
   if(prev!==undefined&&nowMs-prev<minGapMs&&nowMs>=prev)return false
   last.set(senderId,nowMs)
   if(last.size>256)last.delete(last.keys().next().value)
   return true
  },
 }
}
