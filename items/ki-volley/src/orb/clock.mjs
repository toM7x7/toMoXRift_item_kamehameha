// The item's clock (seconds). Production: real time. Development: time scale, freeze and
// frame stepping for deterministic captures (window.__kiOrb.advance).
export function createOrbClock(source=()=>performance.now()/1000){
 let base=source(),offset=base,scale=1,frozen=false,frozenAt=0
 const running=()=>offset+(source()-base)*scale
 return {
  now:()=>frozen?frozenAt:running(),
  get scale(){return scale},
  get frozen(){return frozen},
  setScale(s){
   if(!(typeof s==='number'&&Number.isFinite(s)&&s>=0&&s<=10))return scale
   if(!frozen){offset=running();base=source()}
   scale=s
   return scale
  },
  freeze(){if(!frozen){frozenAt=running();frozen=true}return frozenAt},
  /** Step a frozen clock (freezes it first). */
  advance(dt){
   if(!frozen)this.freeze()
   if(typeof dt==='number'&&Number.isFinite(dt)&&dt>0)frozenAt+=dt
   return frozenAt
  },
  run(){if(frozen){offset=frozenAt;base=source();frozen=false}return offset},
 }
}
