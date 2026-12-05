// VR: pushing both hands forward along the beam counts as one "use" press (spec-beam-v3 §8).
// Pure: feed the point between the hands and the beam direction every frame.

/** Forward speed (m/s) along the beam that counts as a push... */
export const THRUST_SPEED=1.2
/** ...after the hands have slowed below this (or come back): one push per forward stroke. */
export const THRUST_REARM=.3
/** Frames this far apart (s) are not compared (a hitch is not a push). */
const MAX_DT=.1

export function createThrustDetector({speed=THRUST_SPEED,rearm=THRUST_REARM}={}){
 let px=0,py=0,pz=0,pt=NaN,v=0,armed=false
 return {
  /** @returns {boolean} a push started this frame */
  step(point,dir,t){
   if(!point||!dir||!Number.isFinite(t)){pt=NaN;return false}
   const dt=t-pt
   const ok=dt>1e-4&&dt<=MAX_DT
   const along=ok?((point[0]-px)*dir[0]+(point[1]-py)*dir[1]+(point[2]-pz)*dir[2])/dt:0
   px=point[0];py=point[1];pz=point[2];pt=t
   if(!ok){v=0;return false}
   // A little smoothing against tracking jitter.
   v+=(along-v)*Math.min(1,dt/.03)
   if(v<rearm){armed=true;return false}
   if(armed&&v>=speed){armed=false;return true}
   return false
  },
  reset(){pt=NaN;v=0;armed=false},
 }
}
