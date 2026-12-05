// Who is holding the orb, as everyone else sees it.
// The platform tells every client *that* the orb is held (isHeld), not *by whom*, and in production it
// does not draw the held copy (renderGhost) for other people. So the holder announces itself ('hold'
// events, repeated for late joiners); until an announcement arrives, the nearest other player to where
// the orb was resting when it got picked up is taken as the holder. The one who starts charging is
// holding it.

/** The holder repeats its announcement this often (s), so people who join later learn it. */
export const HOLD_REFRESH_S=4
/** A pick-up guess only considers players within this distance (m) of the resting orb. */
export const GUESS_RANGE_M=6

export function createHolderBook(){
 /** @type {{userId:string,source:'event'|'charge'|'guess'}|null} */
 let holder=null,prevHeld=false
 return {
  /** A 'hold' event from userId (on = holding). */
  event(userId,on){
   if(on)holder={userId,source:'event'}
   else if(holder?.userId===userId)holder=null
  },
  /** Somebody started charging: they are holding it. */
  charge(userId){holder={userId,source:'charge'}},
  /**
   * Per frame. held: the platform says someone else holds it. nearest(): the other player nearest to the
   * resting orb (id or null), asked only at the moment of a pick-up nobody announced yet.
   * @returns {string|null} the holder to draw the orb at, or null
   */
  update(held,nearest){
   if(held&&!prevHeld&&!holder){const id=nearest();if(id)holder={userId:id,source:'guess'}}
   if(!held&&prevHeld)holder=null
   prevHeld=held
   return held?holder?.userId??null:null
  },
  get current(){return holder},
 }
}

/** Nearest of `players` ({id, x, z}) to (x, z) within range, or null. */
export function nearestPlayer(players,x,z,range=GUESS_RANGE_M){
 let best=null,bd=range
 for(const p of players){const d=Math.hypot(p.x-x,p.z-z);if(d<=bd){bd=d;best=p.id}}
 return best
}
