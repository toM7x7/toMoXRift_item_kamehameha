// PV timeline (seconds). Everything the PV shows is a pure function of t: the scripted presses on the
// real item, the camera shots and the captions. scripts/render-pv.mjs renders it frame by frame and
// scripts/pv-audio.mjs mixes the sound from the same actions.
// Layout: the avatar stands at the origin facing -Z (XRift yaw 0); its right hand is on +X; the beam goes to -Z.

export const PV_FPS=30
export const PV_DURATION=16.5
/** Where the item is placed (the orb floats 1.1 m above it). */
export const ITEM_AT:[number,number,number]=[.42,0,-.7]
/** Beam direction for both shots (slightly up so the long beam reads against the horizon). */
export const AIM:[number,number,number]=[0,.035,-1]

export type PvAction={at:number;do:'grab'|'useStart'|'useEnd'}
export const ACTIONS:readonly PvAction[]=[
 {at:2.35,do:'grab'},
 // A tap: stage 1, a thin short beam.
 {at:3.35,do:'useStart'},{at:3.8,do:'useEnd'},
 // A full charge: stage 2 at +0.69 s, stage 3 at +1.72 s, full at +2.4 s, then heartbeats.
 {at:6.15,do:'useStart'},{at:9.35,do:'useEnd'},
]

type V3=[number,number,number]
interface Shot{from:number;to:number;cam:[V3,V3];look:[V3,V3];fov?:[number,number];ease?:'inOut'|'out'|'linear'}
/** Camera shots; each moves from its first to its second position/target, and cuts to the next. */
export const SHOTS:readonly Shot[]=[
 // The orb floats on its own; push in past the avatar.
 {from:0,to:2.35,cam:[[1.9,.62,-2.5],[1.05,.92,-1.75]],look:[[.36,.95,-.72],[.3,.95,-.6]],fov:[40,36],ease:'out'},
 // Taken in hand.
 {from:2.35,to:3.35,cam:[[1.25,.72,-1.35],[1.15,.7,-1.25]],look:[[.12,.55,-.05],[.1,.55,-.05]],fov:[38,38]},
 // A tap: the thin beam, from the side (the beam runs off to the right of the frame).
 {from:3.35,to:5.25,cam:[[2.3,.72,.4],[2.2,.75,.15]],look:[[0,.5,-1.1],[0,.5,-1.45]],fov:[44,44]},
 // Low in front, the orb at the hand: the coil is coming.
 {from:5.25,to:6.15,cam:[[.95,.42,-1.35],[.85,.42,-1.15]],look:[[.12,.46,0],[.12,.46,0]],fov:[40,38]},
 // Close on the hands at the right hip through stage 2 and stage 3, orbiting to the side.
 {from:6.15,to:8.15,cam:[[1.35,.5,-1.05],[1.6,.56,-.25]],look:[[.12,.52,.02],[.12,.52,.04]],fov:[42,40]},
 // Wide front: the whole coil, the aura on the ground, the heartbeat.
 {from:8.15,to:9.35,cam:[[1.75,.62,-2.0],[1.55,.58,-1.75]],look:[[.05,.5,.02],[.05,.5,.02]],fov:[40,38]},
 // Release, side: the stacked hands, the lunge, the muzzle flash.
 {from:9.35,to:10.25,cam:[[2.05,.66,-.95],[2.2,.7,-1.15]],look:[[-.05,.62,-.55],[-.1,.62,-.9]],fov:[44,48]},
 // Beside the hands at shoulder height: the 30 m beam rushes away from the lens.
 {from:10.25,to:11.45,cam:[[.82,.6,.4],[.74,.63,.58]],look:[[-.15,.6,-6],[-.2,.63,-8]],fov:[56,58]},
 // Pull back and up for the title (the avatar in the lower half, under the title).
 {from:11.45,to:PV_DURATION,cam:[[1.9,.95,1.7],[3.6,1.75,3.7]],look:[[0,.75,-1.2],[0,1.25,-2]],fov:[42,40],ease:'out'},
]

/**
 * The same timeline framed for a vertical 9:16 video (social media): wider vertical fields of view, the beam
 * shots turned so the beam runs into depth instead of across a narrow frame.
 */
export const SHOTS_VERTICAL:readonly Shot[]=[
 {from:0,to:2.35,cam:[[1.3,.55,-2.3],[.85,.8,-1.6]],look:[[.3,.82,-.6],[.28,.86,-.55]],fov:[58,52],ease:'out'},
 {from:2.35,to:3.35,cam:[[1.0,.62,-1.35],[.95,.62,-1.25]],look:[[.12,.52,-.05],[.12,.52,-.05]],fov:[55,55]},
 // The tap from just behind: the avatar low in frame, the thin beam running off into the dusk.
 {from:3.35,to:5.25,cam:[[.58,.86,1.55],[.52,.88,1.4]],look:[[-.12,.5,-2.0],[-.14,.5,-2.4]],fov:[60,60]},
 {from:5.25,to:6.15,cam:[[.85,.45,-1.4],[.8,.45,-1.25]],look:[[.12,.5,0],[.12,.5,0]],fov:[56,54]},
 {from:6.15,to:8.15,cam:[[1.25,.55,-1.2],[1.45,.6,-.35]],look:[[.12,.55,.02],[.12,.56,.04]],fov:[58,55]},
 {from:8.15,to:9.35,cam:[[1.45,.72,-2.2],[1.32,.68,-1.95]],look:[[.05,.6,.02],[.05,.6,.02]],fov:[58,56]},
 // Release from the front-right: the beam passes the lens on its left and runs away.
 {from:9.35,to:10.25,cam:[[1.75,.74,-1.55],[1.85,.76,-1.75]],look:[[0,.6,-.45],[-.05,.6,-.6]],fov:[60,62]},
 {from:10.25,to:11.45,cam:[[.82,.6,.4],[.74,.63,.58]],look:[[-.15,.6,-6],[-.2,.63,-8]],fov:[68,70]},
 {from:11.45,to:PV_DURATION,cam:[[1.6,.88,1.6],[2.6,1.5,2.7]],look:[[-.5,.85,-.9],[-.4,1.15,-.7]],fov:[56,54],ease:'out'},
]

export interface Caption{from:number;to:number;text:string;kind:'line'|'title'}
export const CAPTIONS:readonly Caption[]=[
 {from:3.45,to:5.15,text:'軽く押すと、細い一撃。',kind:'line'},
 {from:7.1,to:9.25,text:'長く溜めるほど、強く。',kind:'line'},
 {from:12.6,to:PV_DURATION+1,text:'チャージ気功波',kind:'title'},
]

const clamp01=(x:number)=>x<0?0:x>1?1:x
const EASE={inOut:(t:number)=>t*t*(3-2*t),out:(t:number)=>1-(1-t)**3,linear:(t:number)=>t}
const mix=(a:V3,b:V3,k:number):V3=>[a[0]+(b[0]-a[0])*k,a[1]+(b[1]-a[1])*k,a[2]+(b[2]-a[2])*k]

/** Camera position, target and field of view at t ('wide' 16:9 or 'vertical' 9:16). */
export function cameraAt(t:number,format:'wide'|'vertical'='wide'){
 const shots=format==='vertical'?SHOTS_VERTICAL:SHOTS
 const s=shots.find(x=>t>=x.from&&t<x.to)??shots[shots.length-1]
 const k=EASE[s.ease??'inOut'](clamp01((t-s.from)/(s.to-s.from)))
 const fov=s.fov?s.fov[0]+(s.fov[1]-s.fov[0])*k:40
 return {position:mix(s.cam[0],s.cam[1],k),target:mix(s.look[0],s.look[1],k),fov,shot:shots.indexOf(s)}
}

/** Caption opacity (fades 0.25 s in and out). */
export function captionsAt(t:number){
 return CAPTIONS.map(c=>({...c,opacity:t<c.from||t>c.to?0:Math.min(1,(t-c.from)/.3,(c.to-t)/.25)}))
}
