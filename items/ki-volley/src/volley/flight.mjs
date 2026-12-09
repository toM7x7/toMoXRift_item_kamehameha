// How a shot flies, lands and leaves smoke: pure functions of the shot and the time (tests/flight.test.mjs).
// Every client computes the same path from the same shot (the spread comes from the shot's seq).

/** Aim range (m) when the view ray does not reach the ground first. */
export const AIM_RANGE=16
export const MIN_RANGE=3
/** Spread of the hits around the aim point (m), smaller for strong shots. */
export const SPREAD_M=.45
export const MUZZLE_S=.09,FLASH_S=.16,RING_S=.32
export const PUFF_LIFE_S=2.6,FINISH_PUFFS=7
/**
 * Impacts (flash, ring, smoke, sound at the landing point). Off since v3 (2026-12-05, the user: not needed for now,
 * it could lead to hit tests and weight): a shot flies to the aim point and fades out on the last stretch.
 */
export const IMPACTS=false
/** Without impacts, the last part of the flight (0..1 of it) over which a bullet fades out. */
export const FADE_U=.3

const clamp=(x,a,b)=>Math.min(b,Math.max(a,x))
/** Deterministic 0..1 from an integer and a salt. */
export function hash01(n,salt=0){let x=(n|0)*374761393+(salt|0)*668265263;x=(x^(x>>>13))*1274126177;x=x^(x>>>16);return (x>>>0)/4294967296}

export const speedOf=shot=>shot.finish?17:22+7*Math.min(1.4,shot.power)

/** Where this shot actually lands (aim point + its own spread, which the finisher does not have). */
export function landing(shot,out=[0,0,0]){
 out[0]=shot.target[0];out[1]=shot.target[1];out[2]=shot.target[2]
 if(shot.finish)return out
 const r=SPREAD_M*(1.15-.35*Math.min(1,shot.power))*Math.sqrt(hash01(shot.seq,1)),a=hash01(shot.seq,2)*Math.PI*2
 out[0]+=Math.cos(a)*r;out[1]+=Math.sin(a)*r*.6;out[2]+=Math.sin(a+1.3)*r*.5
 return out
}
const dist=(a,b)=>Math.hypot(b[0]-a[0],b[1]-a[1],b[2]-a[2])
export function flightTime(shot){const p=landing(shot,_l);return Math.max(.08,dist(shot.origin,p)/speedOf(shot))}
const _l=[0,0,0]

/**
 * The control point of the curved path: each hand's bullet swings out to its own side first, then meets the
 * other stream at the aim point (two braided streams). The finisher flies straight.
 */
export function controlPoint(shot,end,out=[0,0,0]){
 const o=shot.origin,dx=end[0]-o[0],dy=end[1]-o[1],dz=end[2]-o[2],L=Math.hypot(dx,dy,dz)||1
 out[0]=o[0]+dx*.38;out[1]=o[1]+dy*.38;out[2]=o[2]+dz*.38
 if(shot.finish)return out
 // left = up × forward (the player's left looking along the path).
 let lx=dz,lz=-dx;const ll=Math.hypot(lx,lz)||1;lx/=ll;lz/=ll
 const side=shot.hand==='left'?1:-1,bulge=Math.min(1.1,.09*L)*(.75+.5*hash01(shot.seq,3))
 out[0]+=lx*bulge*side;out[2]+=lz*bulge*side;out[1]+=bulge*.25*(hash01(shot.seq,4)-.3)
 return out
}

/** A bullet leaves the palm at this share of its size and reaches full size after GROW_M metres (v6). */
export const GROW_FROM=.3,GROW_M=2
/** Full radius (m) of a bullet: v6 (2026-12-07, the user: bigger) about a metre across, the finisher ~2.5 m. */
export const radiusOf=shot=>shot.finish?.95+.15*Math.min(2,shot.power):(.32+.12*Math.min(1.4,shot.power))*(shot.grade==='early'?.7:1)

/**
 * State of a bullet at `now` (writes into `out`, no garbage).
 * phase: 'flight' (pos/dir valid) → 'impact' (at the landing point) → 'done'.
 * end: fly here instead of the shot's own landing point (a clash point; the path follows it while it moves).
 */
export function bulletAt(shot,now,out,end=null){
 out??={phase:'done',pos:[0,0,0],dir:[0,0,-1],u:0,age:0,impactAge:0,radius:0,tail:0,alpha:0,end:[0,0,0],ctrl:[0,0,0]}
 const age=now-shot.t
 out.age=age
 if(end){out.end[0]=end[0];out.end[1]=end[1];out.end[2]=end[2]}else landing(shot,out.end)
 controlPoint(shot,out.end,out.ctrl)
 const T=Math.max(.08,dist(shot.origin,out.end)/speedOf(shot))
 if(age<0){out.phase='done';return out}
 const P=shot.power,big=shot.finish?1:0
 // The orb itself flies, swelling out of the palm over the first metres (in first person it would fill the view).
 out.radius=radiusOf(shot)*Math.min(1,GROW_FROM+(1-GROW_FROM)*Math.max(0,age)*speedOf(shot)/GROW_M)
 if(age<T){
  const u=age/T,o=shot.origin,c=out.ctrl,e=out.end,a=(1-u)*(1-u),b=2*(1-u)*u,d=u*u
  out.phase='flight';out.u=u
  out.pos[0]=a*o[0]+b*c[0]+d*e[0];out.pos[1]=a*o[1]+b*c[1]+d*e[1];out.pos[2]=a*o[2]+b*c[2]+d*e[2]
  // Derivative of the quadratic Bézier.
  let tx=2*(1-u)*(c[0]-o[0])+2*u*(e[0]-c[0]),ty=2*(1-u)*(c[1]-o[1])+2*u*(e[1]-c[1]),tz=2*(1-u)*(c[2]-o[2])+2*u*(e[2]-c[2])
  const tl=Math.hypot(tx,ty,tz)||1;out.dir[0]=tx/tl;out.dir[1]=ty/tl;out.dir[2]=tz/tl
  // The tail grows in the first metres (it leaves the palm) and with the tier.
  const tierTail=[0,.35,.7,1.05,1.45][shot.tier??1]??.7
  out.tail=Math.min(age*speedOf(shot),1.3*(big?1.8:.4+tierTail+.35*P))
  out.alpha=(shot.grade==='early'?.55+.25*Math.sin(age*90):1)*(IMPACTS?1:Math.min(1,(1-u)/FADE_U))
  out.impactAge=0
  return out
 }
 out.impactAge=age-T;out.u=1
 if(!IMPACTS){out.phase='done';out.tail=0;out.alpha=0;return out}
 out.pos[0]=out.end[0];out.pos[1]=out.end[1];out.pos[2]=out.end[2]
 const life=Math.max(FLASH_S,RING_S)*(big?2.2:1)
 out.phase=out.impactAge<life?'impact':'done'
 out.tail=0;out.alpha=1
 return out
}

/** When everything a shot leaves behind (bullet, impact, smoke) is gone. */
export const shotDoneAt=shot=>shot.t+flightTime(shot)+(IMPACTS?PUFF_LIFE_S*(shot.finish?1.6:1):0)+.2

/**
 * The smoke puffs a shot leaves at its landing point (k = 0..count-1).
 * @returns {number} how many puffs this shot leaves
 */
export const puffCount=shot=>!IMPACTS?0:shot.finish?FINISH_PUFFS:shot.grade==='early'?0:1
export function puffAt(shot,k,now,out){
 out??={alive:false,pos:[0,0,0],size:0,alpha:0,heat:0,seed:0}
 const land=landing(shot,_p),T=flightTime(shot),age=now-shot.t-T,life=PUFF_LIFE_S*(shot.finish?1.6:1)
 out.seed=hash01(shot.seq*13+k,7)
 if(age<0||age>life){out.alive=false;return out}
 const u=age/life,s=hash01(shot.seq*13+k,5),a=hash01(shot.seq*13+k,6)*Math.PI*2
 const spread=shot.finish?.9:.22,base=shot.finish?1.3+.4*s:.6+.45*Math.min(1.4,shot.power)
 const grow=1-Math.exp(-age*3.2)
 out.alive=true
 out.pos[0]=land[0]+Math.cos(a)*spread*s*(.6+grow);out.pos[2]=land[2]+Math.sin(a)*spread*s*(.6+grow)
 out.pos[1]=land[1]+.45*u+(shot.finish?.3*s:0)
 out.size=base*(.55+.95*grow)
 // Fade in fast, out slowly.
 out.alpha=clamp(age/.08,0,1)*Math.pow(1-u,1.4)*(shot.finish?.9:.7)
 out.heat=Math.exp(-age*(shot.finish?2.2:4.5))
 return out
}
const _p=[0,0,0]
