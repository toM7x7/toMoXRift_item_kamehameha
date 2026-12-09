// Ids and the wire format. Everything comes from the placement id, so two placed orbs never share a grab id,
// an Interactable id or an event channel.

export const grabIdFor=placementId=>`ki-volley:${placementId}`
export const interactIdFor=(placementId,part)=>`ki-volley:${placementId}:${part}`
export const channelFor=placementId=>`ki-volley:v1:${placementId}`

export const MAX_COORD=1e4
const GRADES=new Set(['start','just','good','late','early'])
const finite=x=>typeof x==='number'&&Number.isFinite(x)
const round=(x,d)=>{const k=10**d;return Math.round(x*k)/k}
function readVec(v){
 if(!Array.isArray(v)||v.length!==3)return null
 for(const x of v)if(!finite(x)||Math.abs(x)>MAX_COORD)return null
 return [v[0],v[1],v[2]]
}

/** A shot (or the finisher) leaving the local player. null when the input is unusable. */
export function makeShot({hand,grade,combo,power,origin,target,seq,finish=false}){
 const o=readVec(origin),t=readVec(target)
 if(!o||!t||(hand!=='left'&&hand!=='right'&&!finish)||!finite(power)||!finite(combo)||!finite(seq))return null
 if(!finish&&!GRADES.has(grade))return null
 const p={v:1,t:finish?'finish':'shot',combo:Math.max(0,Math.min(999,combo|0)),power:round(Math.max(0,Math.min(3,power)),3),origin:o.map(x=>round(x,3)),target:t.map(x=>round(x,3)),seq:seq|0}
 if(!finish){p.hand=hand;p.grade=grade}
 return p
}
export const makeHold=on=>({v:1,t:'hold',on:!!on})
const RESULTS=new Set(['on','win','lose','draw'])
/** The referee's clash state (v6): the foe, where the point is (0 at the referee's hands, 1 at the foe's), how it stands. */
export function makeClash(foe,p,r){
 if(typeof foe!=='string'||!foe||foe.length>200||!finite(p)||!RESULTS.has(r))return null
 return {v:1,t:'clash',foe,p:round(Math.max(0,Math.min(1,p)),4),r}
}

/** v7: the volley owner's clash against `by`'s kamehameha beam (shot = that beam's id in ki-link): d m along the beam. */
export function makeBeamClash(by,shot,d,r){
 if(typeof by!=='string'||!by||by.length>200||typeof shot!=='string'||shot.length>64||!finite(d)||!RESULTS.has(r))return null
 return {v:1,t:'beam',by,shot,d:round(Math.max(0,Math.min(200,d)),3),r}
}

/**
 * Validate a received instance event ({payload,senderId}). senderId comes from the server.
 * @returns {null|{senderId:string,t:'hold',on:boolean}|{senderId:string,t:'shot'|'finish',hand:'left'|'right'|null,grade:string,combo:number,power:number,origin:number[],target:number[],seq:number}}
 */
export function readEvent(event){
 if(!event||typeof event!=='object')return null
 const {senderId,payload}=event
 if(typeof senderId!=='string'||!senderId||senderId.length>200)return null
 if(!payload||typeof payload!=='object'||payload.v!==1)return null
 if(payload.t==='hold')return typeof payload.on==='boolean'?{senderId,t:'hold',on:payload.on}:null
 if(payload.t==='beam'){
  const {by,shot,d,r}=payload
  if(typeof by!=='string'||!by||by.length>200||by===senderId||typeof shot!=='string'||shot.length>64||!finite(d)||d<0||d>200||!RESULTS.has(r))return null
  return {senderId,t:'beam',by,shot,d,r}
 }
 if(payload.t==='clash'){
  const {foe,p,r}=payload
  if(typeof foe!=='string'||!foe||foe.length>200||foe===senderId||!finite(p)||p<0||p>1||!RESULTS.has(r))return null
  return {senderId,t:'clash',foe,p,r}
 }
 if(payload.t!=='shot'&&payload.t!=='finish')return null
 const origin=readVec(payload.origin),target=readVec(payload.target)
 if(!origin||!target||!finite(payload.power)||payload.power<0||payload.power>3.001||!finite(payload.combo)||!finite(payload.seq))return null
 // A shot from far away to far away is garbage (the aim range is ~16 m).
 if(Math.hypot(target[0]-origin[0],target[1]-origin[1],target[2]-origin[2])>60)return null
 if(payload.t==='finish')return {senderId,t:'finish',hand:null,grade:'finish',combo:payload.combo|0,power:payload.power,origin,target,seq:payload.seq|0}
 if(payload.hand!=='left'&&payload.hand!=='right'||!GRADES.has(payload.grade))return null
 return {senderId,t:'shot',hand:payload.hand,grade:payload.grade,combo:payload.combo|0,power:payload.power,origin,target,seq:payload.seq|0}
}

/** At most one shot per sender every minGapMs (spam guard; the rules allow one every 70 ms). */
export function createRateGate(minGapMs=60){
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
