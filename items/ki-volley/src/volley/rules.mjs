// Rules of the volley: tempo per tier, the timing judgement, bullet power. Pure (tests/rules.test.mjs).
// See docs/design.md §1.

export const HANDS=/** @type {const} */(['left','right'])
export const other=h=>h==='left'?'right':'left'

/** Combo thresholds of tiers 1..4 (index = tier-1). */
export const TIER_AT=[0,4,10,20]
/** Seconds until the other hand is ready, per tier. */
export const INTERVAL=[.34,.27,.21,.16]
/** Bullet scale per tier. */
export const TIER_SCALE=[1,1.12,1.25,1.4]
export const JUST_S=.06,EARLY_S=.12,LATE_S=.2
/** A chain breaks when nothing was fired for this long after the hand was ready. */
export const BREAK_S=.6
/** The shortest gap between two shots of one player (also the network rate limit). */
export const MIN_GAP_S=.07
/** Both hands within this time = the finisher (when the combo allows it). */
export const BOTH_S=.09
export const FINISH_MIN_COMBO=6
/** A held click / use button this long = the finisher (one-button devices). */
export const LONG_PRESS_S=.45
/** The volley (and its pose) ends this long after the last shot. */
export const END_AFTER_S=1.1,END_AFTER_FINISH_S=1.5

export const POWER={just:1,good:.75,late:.75,start:.75}

const clamp=(x,a,b)=>Math.min(b,Math.max(a,x))
export function tierOf(combo){let t=1;for(let i=1;i<TIER_AT.length;i++)if(combo>=TIER_AT[i])t=i+1;return t}
export const intervalOf=combo=>INTERVAL[tierOf(combo)-1]
export const tierScale=combo=>TIER_SCALE[tierOf(combo)-1]

/**
 * When `hand` is ready again, given the last shots (`last.left` / `last.right` = time of each hand's last shot,
 * `lastShot` = the time of the latest shot of either hand). The other hand's shot starts this hand's fill; this
 * hand's own shot empties it (it needs two intervals).
 * @param {{left:number|null,right:number|null,combo:number}} s
 */
export function readyAt(s,hand){
 const I=intervalOf(s.combo)
 const own=s[hand],opp=s[other(hand)]
 const fromOpp=opp==null?-Infinity:opp+I
 const fromOwn=own==null?-Infinity:own+2*I
 // Fill starts at the later of: the other hand's shot (ready one interval later), this hand's own shot (two).
 return Math.max(fromOpp,fromOwn)
}

/** 0..1: how full `hand`'s orb is at time t (1 = ready). Before any shot both hands are full. */
export function fillAt(s,hand,t){
 const r=readyAt(s,hand)
 if(!Number.isFinite(r))return 1
 const I=intervalOf(s.combo)
 return clamp(1-(r-t)/I,0,1)
}

/**
 * Judge a shot of `hand` at time t against the volley state.
 * @param {{left:number|null,right:number|null,combo:number,lastShot:number|null}} s
 * @returns {{grade:'start'|'just'|'good'|'late'|'early', combo:number, power:number, tier:number, offset:number, fill:number}}
 */
export function judge(s,hand,t){
 if(s.lastShot==null){const combo=1;return {grade:'start',combo,power:POWER.start*tierScale(combo),tier:tierOf(combo),offset:0,fill:1}}
 const r=readyAt(s,hand),fill=fillAt(s,hand,t),d=t-r
 // The chain broke: start over.
 if(d>BREAK_S){const combo=1;return {grade:'start',combo,power:POWER.start*tierScale(combo),tier:tierOf(combo),offset:d,fill:1}}
 let grade,combo
 if(Math.abs(d)<=JUST_S){grade='just';combo=s.combo+1}
 else if(d<-EARLY_S){grade='early';combo=0}
 else if(d<=LATE_S){grade='good';combo=s.combo+1}
 else {grade='late';combo=s.combo}
 const base=grade==='early'?.35*Math.max(.25,fill):POWER[grade]
 return {grade,combo,power:base*tierScale(Math.max(1,combo)),tier:tierOf(combo),offset:d,fill}
}

/** Finisher power from the combo it closes. */
export const finishPower=combo=>Math.min(3,2+combo*.04)
export const canFinish=combo=>combo>=FINISH_MIN_COMBO

/** A fresh volley state. */
export const freshState=()=>({left:null,right:null,combo:0,lastShot:null})
/** Apply a judged shot to the state (in place). */
export function applyShot(s,hand,t,result){s[hand]=t;s.lastShot=t;s.combo=result.combo;return s}
