// Procedural stand-ins for every cue (pure sample generation, no Web Audio; tested in Node).
// They exist so the timing can be judged before real files arrive: a file in public/ replaces
// its stand-in. Mono, peak-normalised to about -1 dBFS; loops are made seamless by cross-fading
// their own continuation into the start.

const TAU=Math.PI*2
/** Peak after normalisation (≈ -1 dBFS). */
export const SYNTH_PEAK=.89

/** Small deterministic PRNG (xorshift32) → -1..1. */
function rng(seed){let s=(seed>>>0)||1;return()=>{s^=s<<13;s^=s>>>17;s^=s<<5;return ((s>>>0)/4294967296)*2-1}}
const expGlide=(f0,f1,k)=>f0*(f1/f0)**Math.min(1,Math.max(0,k))
/** Attack (linear) then exponential decay with time constant `d`. */
const env=(t,a,d)=>t<0?0:t<a?t/a:Math.exp(-(t-a)/d)
/** Chamberlin state-variable filter; `step(x, cutoff, q)` returns {low, band, high}. */
function svf(sr){
 let low=0,band=0
 const out={low:0,band:0,high:0}
 return (x,cutoff,q=.7)=>{
  const f=2*Math.sin(Math.PI*Math.min(cutoff,sr/6.5)/sr)
  low+=f*band;const high=x-low-q*band;band+=f*high
  out.low=low;out.band=band;out.high=high
  return out
 }
}
/** One-pole lowpass. */
function lp1(sr){let y=0;return (x,cutoff)=>{const a=1-Math.exp(-TAU*cutoff/sr);y+=a*(x-y);return y}}
/** Band-limited-ish saw from a phase (0..1) with a few harmonics. */
function saw(ph,n=6){let v=0;for(let k=1;k<=n;k++)v+=Math.sin(TAU*k*ph)/k;return v*.55}

function normalize(buf,peak=SYNTH_PEAK){
 let m=0
 for(let i=0;i<buf.length;i++){const a=Math.abs(buf[i]);if(a>m)m=a}
 if(m>0){const k=peak/m;for(let i=0;i<buf.length;i++)buf[i]*=k}
 return buf
}
/** Render `seconds` (+ a cross-fade tail for loops) with gen(t, i) → sample. */
function render(sr,seconds,gen,{loop=false,fade=.08}={}){
 const n=Math.max(1,Math.round(sr*seconds)),f=loop?Math.min(n>>1,Math.round(sr*fade)):0
 const raw=new Float32Array(n+f)
 for(let i=0;i<n+f;i++)raw[i]=gen(i/sr,i)
 const out=raw.subarray(0,n)
 if(f>0){
  // Seamless: the start becomes the signal's own continuation past the end, faded in.
  for(let i=0;i<f;i++){const w=i/f,a=Math.sin(w*Math.PI/2),b=Math.cos(w*Math.PI/2);out[i]=raw[i]*a+raw[n+i]*b}
 }
 return normalize(Float32Array.from(out))
}

/** Each cue's stand-in: (sampleRate) → Float32Array. */
const SYNTHS={
 // Soft glassy hum (2 s loop): partials on whole multiples of 0.5 Hz, slow breathing.
 'hum':sr=>render(sr,2,t=>{
  const am=.75+.25*Math.sin(TAU*1.5*t)
  return am*(.6*Math.sin(TAU*110*t)+.25*Math.sin(TAU*165*t+.3)+.12*Math.sin(TAU*220.5*t+1.1))+.05*Math.sin(TAU*880.5*t)*(.5+.5*Math.sin(TAU*3*t))
 },{loop:true}),
 // A light "fwip" and a rising chime when someone takes the orb.
 'grab':sr=>{const r=rng(11),f=svf(sr);let ph=0
  return render(sr,.4,t=>{ph+=expGlide(520,1040,t/.25)/sr
   const n=f(r(),expGlide(800,4200,t/.12),.8).band*env(t,.002,.05)
   return .6*Math.sin(TAU*ph)*env(t,.006,.12)+.8*n})},
 // Breathing in: noise opening up, a low swell under it.
 'charge-start':sr=>{const r=rng(23),f=svf(sr);let ph=0
  return render(sr,.7,t=>{ph+=expGlide(70,120,t/.6)/sr
   const shape=t<.45?(t/.45)**1.5:Math.exp(-(t-.45)/.08)
   return .7*f(r(),expGlide(250,3500,t/.55),.6).low*shape+.5*Math.sin(TAU*ph)*shape})},
 // Buzzing energy (2 s loop): 100 Hz buzz with a 7 Hz tremble, a breathing noise band, a thin whine.
 'charge-loop':sr=>{const r=rng(37),f=svf(sr)
  return render(sr,2,t=>{
   const buzz=saw((100*t)%1,7)*(.7+.3*Math.sin(TAU*7*t))
   const air=f(r(),1200,.5).band*(.6+.4*Math.sin(TAU*3.5*t))
   return .55*buzz+.9*air+.12*Math.sin(TAU*600*t+.4*Math.sin(TAU*6*t))
  },{loop:true})},
 // Stage 2: a rising zing, a burst of air and a low thump.
 'stage-2':sr=>{const r=rng(41),f=svf(sr);let ph=0,pl=0
  return render(sr,.9,t=>{ph+=expGlide(280,840,t/.3)/sr;pl+=expGlide(75,45,t/.25)/sr
   return .5*Math.sin(TAU*ph)*env(t,.01,.25)+.6*f(r(),1500,.7).band*env(t,.003,.12)+.7*Math.sin(TAU*pl)*env(t,.004,.18)})},
 // Stage 3: deep boom, a widening chord sweeping up, crackle.
 'stage-3':sr=>{const r=rng(53),f=svf(sr);let pb=0;const ph=[0,0,0],base=[330,415,495]
  return render(sr,1.4,t=>{pb+=expGlide(55,32,t/.6)/sr
   let chord=0
   for(let k=0;k<3;k++){ph[k]+=base[k]*expGlide(1,1.5,t/.4)/sr;chord+=Math.sin(TAU*ph[k])}
   const crack=Math.abs(r())>.992?r():0
   return .9*Math.sin(TAU*pb)*env(t,.006,.45)+.22*chord*env(t,.02,.5)+.8*f(crack+.15*r(),3000,.5).band*env(t,.01,.6)})},
 // Full charge (2 s loop): crackling sparks over a 55 Hz pressure with a 4 Hz throb.
 'full-loop':sr=>{const r=rng(67),f=svf(sr),g=svf(sr)
  return render(sr,2,t=>{
   const crack=Math.abs(r())>.995?r()*2:0
   return .8*f(crack,2600,.4).band+.45*Math.sin(TAU*55*t)*(.8+.2*Math.sin(TAU*4*t))+.35*g(r(),400,.6).band
  },{loop:true})},
 // Heartbeat: lub-dub, two low thumps (the second at 0.19 s, like the visual pulse).
 'beat':sr=>{let p1=0,p2=0
  return render(sr,.5,t=>{p1+=expGlide(62,38,t/.12)/sr;const t2=t-.19;if(t2>=0)p2+=expGlide(58,36,t2/.12)/sr
   return Math.sin(TAU*p1)*env(t,.004,.09)+.65*Math.sin(TAU*p2)*env(t2,.004,.08)})},
 // Fire: a sharp crack, a falling zap and a boom, with air behind.
 'fire':sr=>{const r=rng(79),hp=lp1(sr),lp=lp1(sr),air=lp1(sr);let pz=0,pb=0
  return render(sr,1.1,t=>{pz+=expGlide(1200,160,t/.35)/sr;pb+=expGlide(110,40,t/.3)/sr
   const n=r(),crack=(n-hp(n,2500))*env(t,.001,.03)
   const zap=lp(saw(pz%1,5),3000)*env(t,.003,.18)
   return .9*crack+.5*zap+.8*Math.sin(TAU*pb)*env(t,.003,.3)+.4*air(r(),1500)*env(t,.01,.35)})},
 // Stage-3 layer: a long sub boom and rumble.
 'fire-boom':sr=>{const r=rng(83),lp=lp1(sr);let pb=0
  return render(sr,1.8,t=>{pb+=expGlide(48,26,t/.9)/sr
   return Math.sin(TAU*pb)*env(t,.008,.7)+.9*lp(r(),220)*env(t,.02,.8)})},
 // Beam sustain (2 s loop): a roaring band of air over an 82.5 Hz drone, 11 Hz flutter.
 'beam-loop':sr=>{const r=rng(97),f=svf(sr),g=svf(sr),lp=lp1(sr)
  return render(sr,2,t=>{
   const flutter=.75+.25*Math.sin(TAU*11*t)
   return flutter*(.9*f(r(),700,.3).band+.35*g(r(),2600,.5).band)+.35*lp(saw((82.5*t)%1,8),900)
  },{loop:true})},
 // Beam tail: a closing whoosh and a falling tone.
 'beam-tail':sr=>{const r=rng(101),f=svf(sr);let ph=0
  return render(sr,.9,t=>{ph+=expGlide(240,90,t/.6)/sr
   return .9*f(r(),expGlide(2500,200,t/.7),.6).low*env(t,.02,.35)+.35*Math.sin(TAU*ph)*env(t,.01,.3)})},
 // Fizzle: a sputter of crackles and a soft "pff".
 'fizzle':sr=>{const r=rng(113),f=svf(sr),g=svf(sr);let ph=0
  return render(sr,.55,t=>{ph+=expGlide(300,150,t/.15)/sr
   const crack=Math.abs(r())>.985?r():0
   return .9*g(crack,2200,.5).band*env(t,.002,.15)+.6*f(r(),expGlide(900,400,t/.2),.7).band*env(t,.005,.12)+.3*Math.sin(TAU*ph)*env(t,.003,.06)})},
 // Cancel: the charge powering down.
 'cancel':sr=>{const lp=lp1(sr);let ph=0
  return render(sr,.7,t=>{ph+=expGlide(420,70,t/.6)/sr
   return lp(saw(ph%1,6),expGlide(3000,400,t/.6))*Math.max(0,1-t/.65)**1.5})},
}
export const SYNTH_IDS=Object.freeze(Object.keys(SYNTHS))

/** The stand-in samples of cue `id` at `sampleRate` (mono, peak ≈ SYNTH_PEAK). Null for an unknown id. */
export function synthSamples(id,sampleRate){
 const make=SYNTHS[id]
 if(!make)return null
 const sr=typeof sampleRate==='number'&&sampleRate>=8000&&sampleRate<=192000?sampleRate:48000
 return make(sr)
}
