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
/** 放つ。target は弧の終わり（地面＋半径）、k は触れる所の進み（0..1）、hit は爆発の位置。 */
export const makeFire=({held,origin,target,k=1,e=2,hit,groundY})=>({v:1,t:'fire',held:round(held,3),origin:vec(origin),target:vec(target),k:round(Math.min(1,Math.max(0,k)),4),e:round(e,2),hit:vec(hit),g:round(groundY)})
/** 押しこむ（押している間 0.5 秒ごとに on をくり返す）／やめる。 */
export const makePress=on=>({v:1,t:'press',on:!!on})
export const makeBoom=pos=>({v:1,t:'boom',pos:vec(pos)})
/** 光線に止められた（C1、玉の持ち主が決める）。by は光線の持ち主、u は止まった所の進み、at は光線が玉に入る点。 */
export const makeStop=({by,u,at,pos})=>({v:1,t:'stop',by:String(by).slice(0,200),u:round(Math.min(1,Math.max(0,u)),5),at:vec(at),...(pos?{pos:vec(pos)}:{})})
/** 光線が離れた・終わった：また進む。 */
export const makeGo=()=>({v:1,t:'go'})
/** 押し合いの最中の玉の中心（持ち主が 1 秒に 10 回まで送る）。 */
export const makeTug=pos=>({v:1,t:'tug',pos:vec(pos)})
/** 押し合いの決着（C3、持ち主が決める）。r：'ball'|'beam'|'draw'、pos：玉の中心、to：玉が飛んで爆発する所。 */
export const makeEnd=({r,pos,to})=>({v:1,t:'end',r,pos:vec(pos),to:vec(to)})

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
   const origin=readVec(p.origin),target=readVec(p.target),hit=p.hit===undefined?null:readVec(p.hit)
   if(!origin||!target||p.hit!==undefined&&!hit||!finite(p.held)||p.held<0||p.held>600||!finite(p.g)||Math.abs(p.g)>MAX_COORD)return null
   // 玉と狙いが離れすぎ（狙いは足元から 40 m ほど、玉は頭上 20 m まで）
   if(Math.hypot(target[0]-origin[0],target[2]-origin[2])>120)return null
   const k=finite(p.k)&&p.k>=0&&p.k<=1?p.k:1
   const e=finite(p.e)&&p.e>=1&&p.e<=12?p.e:2
   return {senderId,t:'fire',held:p.held,origin,target,k,e,hit:hit??[target[0],p.g,target[2]],groundY:p.g}
  }
  case 'press':return typeof p.on==='boolean'?{senderId,t:'press',on:p.on}:null
  case 'boom':{const pos=readVec(p.pos);return pos?{senderId,t:'boom',pos}:null}
  case 'stop':{
   const at=readVec(p.at),pos=p.pos===undefined?null:readVec(p.pos)
   if(!at||p.pos!==undefined&&!pos||typeof p.by!=='string'||!p.by||p.by.length>200||!finite(p.u)||p.u<0||p.u>1)return null
   return {senderId,t:'stop',by:p.by,u:p.u,at,pos}
  }
  case 'go':return {senderId,t:'go'}
  case 'tug':{const pos=readVec(p.pos);return pos?{senderId,t:'tug',pos}:null}
  case 'end':{
   const pos=readVec(p.pos),to=readVec(p.to)
   if(!pos||!to||!['ball','beam','draw'].includes(p.r))return null
   if(Math.hypot(to[0]-pos[0],to[1]-pos[1],to[2]-pos[2])>80)return null
   return {senderId,t:'end',r:p.r,pos,to}
  }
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
