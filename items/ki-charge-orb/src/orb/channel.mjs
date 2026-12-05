// Ids and the wire format. Everything is derived from the placement id (useItem().id), so two
// placed orbs never share a grab id, an Interactable id or an event channel.

export const grabIdFor=placementId=>`ki-orb:${placementId}`
export const interactIdFor=(placementId,part)=>`ki-orb:${placementId}:${part}`
export const channelFor=placementId=>`ki-orb:v1:${placementId}`

/** Coordinates beyond this (m) are rejected as garbage. */
export const MAX_COORD=1e4
const finite=x=>typeof x==='number'&&Number.isFinite(x)
const round=(x,d)=>{const k=10**d;return Math.round(x*k)/k}

function readVec(v,limit){
 if(!Array.isArray(v)||v.length!==3)return null
 for(const x of v)if(!finite(x)||Math.abs(x)>limit)return null
 return [v[0],v[1],v[2]]
}
/** Normalise; received directions must already be (nearly) unit, sent ones only non-zero. */
function unit(v,strict=true){
 const l=Math.hypot(v[0],v[1],v[2])
 if(strict?!(l>.5&&l<1.5):!(l>1e-6))return null
 return [v[0]/l,v[1]/l,v[2]/l]
}

/** The shooter's ki colour: an avatar hue in whole degrees (0..359), or a tone 360..362. Absent = the original light blue; older clients ignore it. */
// 360..362: the tones of colourless avatars (white / silver / black, vfx/palette.ts TONE); older clients drop them.
const hueOf=c=>!finite(c)?null:Number.isInteger(c)&&c>=360&&c<=362?c:((Math.round(c)%360)+360)%360
const withHue=(m,c)=>{const h=hueOf(c);if(h!==null)m.c=h;return m}
const readHue=c=>Number.isInteger(c)&&c>=0&&c<=362?c:null
export const makeCharge=c=>withHue({v:1,t:'charge'},c)
export const makeCancel=()=>({v:1,t:'cancel'})
/** The holder announces itself (the platform shares that the orb is held, not by whom). */
export const makeHold=(on,c)=>withHue({v:1,t:'hold',on:!!on},c)
/** While its beam plays, the shooter steers it: the direction it is aiming now (unit). null when unusable. */
export function makeAim(dir){
 const d0=readVec(dir,MAX_COORD),d=d0&&unit(d0,false)
 return d?{v:1,t:'aim',dir:d.map(x=>round(x,4))}:null
}
/** Presses during a beam clash since the last message (1..3; sent at most 10/s). */
export const makePush=n=>({v:1,t:'push',n:Math.max(1,Math.min(3,Math.round(n)))})
const CLASH_RESULTS=['on','win','lose','draw']
/** The referee (smaller user id) of a beam clash with `foe`: where the clash point is (0 at the referee, 1 at the foe) and how it stands. */
export function makeClash(foe,p,r){
 if(typeof foe!=='string'||!foe||foe.length>200||!finite(p)||!CLASH_RESULTS.includes(r))return null
 return {v:1,t:'clash',foe,p:round(Math.min(1,Math.max(0,p)),3),r}
}
/** @returns {{v:1,t:'fire',charge:number,origin:number[],dir:number[]}|null} null when the input is unusable */
export function makeFire(charge,origin,dir,c){
 const o=readVec(origin,MAX_COORD),d0=readVec(dir,MAX_COORD)
 if(!finite(charge)||!o||!d0)return null
 const d=unit(d0,false)
 if(!d)return null
 return withHue({v:1,t:'fire',charge:round(Math.min(1,Math.max(0,charge)),4),origin:o.map(x=>round(x,3)),dir:d.map(x=>round(x,4))},c)
}

/**
 * Validate a received instance event ({payload,senderId,timestamp}). senderId is set by the
 * server, so it is who charged; nobody can fire as someone else.
 * c: the sender's ki hue (degrees) or null.
 * @returns {{senderId:string,t:'charge',c:number|null}|{senderId:string,t:'cancel'}|{senderId:string,t:'hold',on:boolean,c:number|null}|{senderId:string,t:'aim',dir:[number,number,number]}|{senderId:string,t:'fire',charge:number,origin:[number,number,number],dir:[number,number,number],c:number|null}|null}
 */
export function readEvent(event){
 if(!event||typeof event!=='object')return null
 const {senderId,payload}=event
 if(typeof senderId!=='string'||!senderId||senderId.length>200)return null
 if(!payload||typeof payload!=='object'||payload.v!==1)return null
 const c=readHue(payload.c)
 if(payload.t==='charge')return {senderId,t:'charge',c}
 if(payload.t==='cancel')return {senderId,t:'cancel'}
 if(payload.t==='hold')return typeof payload.on==='boolean'?{senderId,t:'hold',on:payload.on,c}:null
 if(payload.t==='push')return Number.isInteger(payload.n)&&payload.n>=1&&payload.n<=3?{senderId,t:'push',n:payload.n}:null
 if(payload.t==='clash'){const {foe,p,r}=payload;return typeof foe==='string'&&foe&&foe.length<=200&&foe!==senderId&&finite(p)&&p>=0&&p<=1&&CLASH_RESULTS.includes(r)?{senderId,t:'clash',foe,p,r}:null}
 if(payload.t==='aim'){const d0=readVec(payload.dir,2),dir=d0&&unit(d0);return dir?{senderId,t:'aim',dir}:null}
 if(payload.t!=='fire')return null
 const k=payload.charge
 if(!finite(k)||k<-1e-3||k>1+1e-3)return null
 const origin=readVec(payload.origin,MAX_COORD),d0=readVec(payload.dir,2)
 if(!origin||!d0)return null
 const dir=unit(d0)
 if(!dir)return null
 return {senderId,t:'fire',charge:Math.min(1,Math.max(0,k)),origin,dir,c}
}

/** At most one 'charge' per sender every minGapMs (protects against spam). */
export function createRateGate(minGapMs=120){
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
