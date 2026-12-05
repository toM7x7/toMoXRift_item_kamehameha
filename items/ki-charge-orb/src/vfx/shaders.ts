import {INFUSE_DECAY_S,INFUSE_FILL,INFUSE_MAX,PULSE_SLOTS,PULSE_SPEED} from '../orb/timeline.mjs'
const glslFloat=(x:number)=>Number.isInteger(x)?x.toFixed(1):String(x)
// GLSL for the orb and the beam. All additive, depthWrite off, outputs go through
// colorspace_fragment so hex colours read as authored.

/** Small hash-based value noise + fbm (3 octaves). */
export const NOISE=/* glsl */`
float kiHash(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float kiNoise(vec3 x){
 vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
 return mix(mix(mix(kiHash(i),kiHash(i+vec3(1,0,0)),f.x),mix(kiHash(i+vec3(0,1,0)),kiHash(i+vec3(1,1,0)),f.x),f.y),
            mix(mix(kiHash(i+vec3(0,0,1)),kiHash(i+vec3(1,0,1)),f.x),mix(kiHash(i+vec3(0,1,1)),kiHash(i+vec3(1,1,1)),f.x),f.y),f.z);
}
float kiFbm(vec3 p){float a=.5,s=0.;for(int i=0;i<3;i++){s+=a*kiNoise(p);p=p*2.03+vec3(1.7,9.2,3.1);a*=.5;}return s;}
`

/** Lit-like varyings for spheres / cylinders (object position, view normal, view dir). */
export const SURFACE_VERT=/* glsl */`
varying vec3 vObj;varying vec3 vNrm;varying vec3 vView;
void main(){
 vObj=position;
 vec4 mv=modelViewMatrix*vec4(position,1.);
 vNrm=normalize(normalMatrix*normal);
 vView=normalize(-mv.xyz);
 gl_Position=projectionMatrix*mv;
}`

const SURFACE_HEAD=/* glsl */`
varying vec3 vObj;varying vec3 vNrm;varying vec3 vView;
float kiNdv(){return abs(dot(normalize(vNrm),normalize(vView)));}
`

/** White-hot core: brightest facing the viewer. */
export const CORE_FRAG=/* glsl */`
uniform vec3 uColor;uniform vec3 uRim;uniform float uIntensity;
${SURFACE_HEAD}
void main(){
 float c=pow(kiNdv(),1.4);
 vec3 col=mix(uRim,uColor,c);
 gl_FragColor=vec4(col,clamp((.3+.7*c)*uIntensity,0.,1.));
 #include <colorspace_fragment>
}`

/** Cyan inner shell: rim plus a slow shimmer. */
export const SHELL_FRAG=/* glsl */`
uniform vec3 uColor;uniform float uIntensity;uniform float uTime;
${NOISE}
${SURFACE_HEAD}
void main(){
 float f=1.-kiNdv();
 float n=kiNoise(normalize(vObj)*4.+vec3(0.,uTime*.6,uTime*.3));
 float a=(.1+.6*f*f+.18*n)*uIntensity;
 gl_FragColor=vec4(uColor,clamp(a,0.,1.));
 #include <colorspace_fragment>
}`

/** Flow shell: swirling bands from 3D noise; uFlow is the swirl phase (integrated: faster with charge and stage). */
export const FLOW_FRAG=/* glsl */`
uniform vec3 uColor;uniform vec3 uHot;uniform float uIntensity;uniform float uFlow;
${NOISE}
${SURFACE_HEAD}
void main(){
 float rim=pow(1.-kiNdv(),1.8);
 vec3 p=normalize(vObj);
 float t=uFlow;
 float ang=atan(p.z,p.x);
 float w=kiFbm(p*2.5+vec3(0.,t*.3,t*.17));
 float b1=sin(ang*3.+p.y*5.+w*5.-t*2.4);
 float b2=sin(-ang*2.-p.y*4.+w*4.-t*1.7+1.3);
 float s=smoothstep(.72,1.,b1)+.75*smoothstep(.8,1.,b2);
 float sparkle=smoothstep(.93,1.,kiNoise(p*22.+t*.8));
 float a=(s*(.45+.55*rim)+rim*.45+sparkle*.5)*uIntensity;
 if(!gl_FrontFacing)a*=.45;
 gl_FragColor=vec4(mix(uColor,uHot,clamp(s*.6+sparkle,0.,1.)),clamp(a,0.,1.));
 #include <colorspace_fragment>
}`

/** Camera-facing quad (PlaneGeometry 1×1) of world size uSize, ignoring the model rotation. */
export const BILLBOARD_VERT=/* glsl */`
uniform float uSize;varying vec2 vUv;
void main(){
 vUv=position.xy*2.;
 vec4 mv=modelViewMatrix*vec4(0.,0.,0.,1.);
 mv.xy+=position.xy*uSize;
 gl_Position=projectionMatrix*mv;
}`

/** Soft halo sprite. */
export const HALO_FRAG=/* glsl */`
uniform vec3 uColor;uniform vec3 uHot;uniform float uIntensity;
varying vec2 vUv;
void main(){
 float d=length(vUv);
 if(d>1.)discard;
 float g=exp(-d*d*4.)*(1.-d);
 float core=exp(-d*d*28.);
 gl_FragColor=vec4(mix(uColor,uHot,core),clamp((g*.85+core*.45)*uIntensity,0.,1.));
 #include <colorspace_fragment>
}`

/** Muzzle bloom (uMode 0: star rays) / fizzle puff (uMode 1: noisy disc with an edge). */
export const FLARE_FRAG=/* glsl */`
uniform vec3 uColor;uniform vec3 uHot;uniform float uAlpha;uniform float uTime;uniform float uMode;
${NOISE}
varying vec2 vUv;
void main(){
 float d=length(vUv);
 if(d>1.)discard;
 float ang=atan(vUv.y,vUv.x);
 float core=exp(-d*d*14.);
 float glow=exp(-d*d*4.)*(1.-d);
 float a;float hot;
 if(uMode<.5){
  float rays=pow(abs(sin(ang*7.+uTime*.7)),18.)+.7*pow(abs(sin(ang*11.-uTime*.5+1.)),30.);
  a=core*.9+glow*.5+rays*(1.-d)*.9;hot=core+rays*.3;
 }else{
  float n=kiNoise(vec3(vUv*3.,uTime*2.));
  float edge=smoothstep(.5,.8,d+n*.25)*(1.-smoothstep(.82,1.,d));
  a=glow*.6+edge*.8;hot=core;
 }
 gl_FragColor=vec4(mix(uColor,uHot,clamp(hot,0.,1.)),clamp(a*uAlpha,0.,1.));
 #include <colorspace_fragment>
}`

/** Orbiting sparks (Points): positions are a pure function of seed + the spin phase; uSparks = share shown. */
export const SPARK_VERT=/* glsl */`
attribute vec4 aSeed;
uniform float uTime;uniform float uSpin;uniform float uRadius;uniform float uScale;uniform float uIntensity;uniform float uCharge;uniform float uSparks;
varying float vA;
void main(){
 float sp=.7+aSeed.x*1.3;
 float a=aSeed.y*6.2831853+uSpin*sp;
 float tilt=(aSeed.z-.5)*2.2;
 float r=uRadius*(1.2+aSeed.w*.7);
 vec3 p=vec3(cos(a)*r,0.,sin(a)*r);
 p=vec3(p.x,-p.z*sin(tilt),p.z*cos(tilt));
 float yaw=aSeed.x*6.2831853;
 p=vec3(p.x*cos(yaw)+p.z*sin(yaw),p.y,-p.x*sin(yaw)+p.z*cos(yaw));
 vec4 mv=modelViewMatrix*vec4(p,1.);
 gl_Position=projectionMatrix*mv;
 float on=step(aSeed.w,uSparks);
 vA=(.55+.45*sin(uTime*(6.+aSeed.w*9.)+aSeed.y*40.))*uIntensity*on;
 gl_PointSize=on*uScale*(.012+.01*aSeed.w)*(1.+uCharge)/max(.05,-mv.z);
}`

export const POINT_FRAG=/* glsl */`
uniform vec3 uColor;uniform vec3 uHot;
varying float vA;
void main(){
 vec2 c=gl_PointCoord*2.-1.;
 float d=dot(c,c);
 if(d>1.)discard;
 gl_FragColor=vec4(mix(uColor,uHot,exp(-d*8.)),clamp(exp(-d*3.5)*vA,0.,1.));
 #include <colorspace_fragment>
}`

/** In-falling streaks (LineSegments, aEnd 0 = tail / 1 = head); POINTS adds a dot at the head. */
export const INFLOW_VERT=/* glsl */`
attribute vec3 aDir;attribute vec2 aSeed;attribute float aEnd;
uniform float uInflowT;uniform float uRadius;uniform float uInflow;uniform float uIntensity;uniform float uScale;uniform float uHeads;
varying float vA;
void main(){
 float life=fract(uInflowT*(.9+aSeed.x*.8)+aSeed.y);
 float r=uRadius*(1.1+1.9*(1.-life));
 float len=uRadius*(.2+.45*(1.-life));
 vec3 p=aDir*(r+(1.-aEnd)*len);
 vec4 mv=modelViewMatrix*vec4(p,1.);
 gl_Position=projectionMatrix*mv;
 vA=smoothstep(0.,.25,life)*(1.-smoothstep(.85,1.,life))*uInflow*uIntensity*mix(.15+.85*aEnd,aEnd,uHeads);
 gl_PointSize=uScale*.014/max(.05,-mv.z);
}`

export const LINE_FRAG=/* glsl */`
uniform vec3 uColor;
varying float vA;
void main(){
 gl_FragColor=vec4(uColor,clamp(vA,0.,1.));
 #include <colorspace_fragment>
}`

/** Equatorial wind ring (RingGeometry in XY, radii 1.25..2 of the orb radius). */
export const WIND_FRAG=/* glsl */`
uniform vec3 uColor;uniform vec3 uHot;uniform float uTime;uniform float uRing;uniform float uIntensity;
${NOISE}
varying vec3 vObj;
void main(){
 float r=length(vObj.xy);
 float radial=smoothstep(1.25,1.5,r)*(1.-smoothstep(1.55,2.,r));
 float ang=atan(vObj.y,vObj.x);
 float s=pow(.5+.5*sin(ang*4.-uTime*7.+r*3.),3.);
 float n=kiNoise(vec3(ang*3.,r*4.,uTime*1.5));
 gl_FragColor=vec4(mix(uColor,uHot,s*.5),clamp(radial*(.25+.75*s)*(.6+.4*n)*uRing*uIntensity,0.,1.));
 #include <colorspace_fragment>
}`

export const OBJ_VERT=/* glsl */`
varying vec3 vObj;
void main(){vObj=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`

/**
 * Beam body vertex: the unit cylinder (z 0..1 of the visible segment) swells where ki is poured in
 * (spec-beam-v3 A+D, H1–H3). Every term matches orb/timeline.mjs infuseLook / orb/clash.mjs clashStanding.
 * - uPulse: ages (s) of the newest presses (-1 none): a swelling runs out at PULSE_SPEED, the beam stays thicker behind it
 * - uFlare: the head end has swollen (arrived swellings), the beam widens toward it
 * - uBack / uBackHz: rings rush from the head back to the palms (pushed back in a clash)
 * - uMouth: the outer layers open at the head to swallow the other beam
 * The white core (layer 0) swells less, so it does not wash out.
 */
export const BEAM_VERT=/* glsl */`
uniform float uLength;uniform float uTail;uniform float uLayer;uniform float uTime;uniform float uRadius;
uniform float uPulse[${PULSE_SLOTS}];uniform float uFlare;uniform float uHeadM;uniform float uBack;uniform float uBackHz;uniform float uMouth;
varying vec3 vObj;varying vec3 vNrm;varying vec3 vView;varying float vSwell;varying float vRing;varying float vDepth;
float kiBump(float x,float w){return exp(-x*x/(w*w));}
void main(){
 float m=uTail+position.z*uLength;
 float swell=0.,fill=0.,w=max(.45,uRadius*4.);
 for(int i=0;i<${PULSE_SLOTS};i++){
  float age=uPulse[i];
  if(age<0.)continue;
  float z=age*${glslFloat(PULSE_SPEED)};
  fill+=${glslFloat(INFUSE_FILL)}*exp(-age/${glslFloat(INFUSE_DECAY_S)})*(1.-smoothstep(z-.4,z+.4,m));
  if(z<uHeadM+.5)swell+=.5*kiBump(m-z,w)*exp(-age/2.5);
 }
 fill=min(fill,${glslFloat(INFUSE_MAX)});
 float toHead=clamp(m/max(uHeadM,.1),0.,1.);
 float ring=0.;
 if(uBack>.001){
  for(int k=0;k<2;k++){
   float ph=fract(uTime*uBackHz+float(k)*.5);
   ring=max(ring,kiBump(m-uHeadM*(1.-ph),.4));
  }
  ring*=uBack;
 }
 // How much each layer takes of the swelling: the core little (no white-out), the wide glow and spiral less than the
 // sheath (they are already 2.3–2.7 times wider), so the outline grows by about the same metres everywhere.
 float gain=uLayer<.5?.3:uLayer<1.5?1.:uLayer<2.5?.45:.4;
 float prof=1.+gain*((1.+fill+swell+.35*ring)*(1.+uFlare*.7*toHead*toHead)-1.);
 // The mouth: the outer layers open at the head (to about three times the beam's width).
 if(uLayer>1.5)prof+=uMouth*.9*smoothstep(uHeadM-2.5,uHeadM,m);
 vec3 pos=vec3(position.xy*prof,position.z);
 vObj=position;vSwell=.4*fill+swell;vRing=ring;
 vec4 mv=modelViewMatrix*vec4(pos,1.);
 vNrm=normalize(normalMatrix*normal);
 vView=normalize(-mv.xyz);vDepth=-mv.z;
 gl_Position=projectionMatrix*mv;
}`

/**
 * Beam body (unit cylinder along +Z, z 0..1 of the visible segment).
 * uLayer 0: white core (x uCore), 1: cyan sheath with spiral streaks, 2: deep-blue outer glow,
 * 3: outer spiral sheath (stage 3, x uSheath; also the swallowing mouth).
 * uFray: the losing beam breaks up; uInvade (m back from the head) / uFoe: the winner's colour creeps in (different colours only).
 */
export const BEAM_FRAG=/* glsl */`
uniform vec3 uColor;uniform vec3 uHot;uniform vec3 uDeep;uniform vec3 uFoe;
uniform float uTime;uniform float uAlpha;uniform float uLength;uniform float uTail;uniform float uLayer;uniform float uCore;uniform float uSheath;
uniform float uHeadM;uniform float uFlare;uniform float uMouth;uniform float uFray;uniform float uInvade;
varying float vSwell;varying float vRing;varying float vDepth;
${NOISE}
${SURFACE_HEAD}
void main(){
 float ndv=kiNdv();
 float s=vObj.z;
 float meters=uTail+s*uLength;
 float fadeLen=uTail>.001?2.5:.12;
 float ends=smoothstep(0.,fadeLen/max(uLength,.01),s);
 float ang=atan(vObj.y,vObj.x);
 vec3 col;float a;
 if(uLayer<.5){
  // a base level so the beam still reads when seen along its axis (from behind the charger)
  a=(.55+.45*pow(ndv,.8))*uCore;col=mix(uColor,uHot,clamp(uCore,0.,1.));
 }else if(uLayer<1.5){
  float sp=fract(ang/6.2831853*2.-meters*.35+uTime*2.4);
  float streak=smoothstep(.82,.95,sp)*(1.-smoothstep(.95,1.,sp));
  float sp2=fract(-ang/6.2831853*3.-meters*.22+uTime*3.1+.37);
  streak+=.6*smoothstep(.88,.97,sp2)*(1.-smoothstep(.97,1.,sp2));
  float body=pow(ndv,1.2);
  float n=kiNoise(vec3(meters*1.4-uTime*9.,ang*2.,uTime));
  a=.15+body*(.5+.25*n)+streak*.9;
  col=mix(uColor,uHot,clamp(body*.45+streak*.7,0.,1.));
 }else if(uLayer<2.5){
  a=pow(ndv,2.5)*.4;col=mix(uDeep,uColor,pow(ndv,2.));
 }else{
  // two counter-twisting ribbons wrapped around the beam, racing forward
  float an=ang/6.2831853;
  float h1=fract(an*2.+meters*.55-uTime*4.2);
  float h2=fract(-an*2.+meters*.42-uTime*3.4+.5);
  float band=smoothstep(0.,.05,h1)*(1.-smoothstep(.07,.2,h1))+.7*smoothstep(0.,.05,h2)*(1.-smoothstep(.06,.17,h2));
  float mouthK=uMouth*smoothstep(uHeadM-3.,uHeadM,meters);
  a=band*pow(ndv,.9)*.5*max(uSheath,mouthK);col=mix(uColor,uHot,band*.45);
 }
 // Poured-in ki glows hotter; rings pushed back are bright and jagged.
 float jag=.55+.45*kiNoise(vec3(ang*3.,meters*2.,uTime*8.));
 a+=(uLayer<.5?0.:.35)*vSwell+.9*vRing*jag;
 col=mix(col,uHot,clamp(.4*vSwell+.7*vRing*jag,0.,1.));
 // The head end flares like flame when ki has arrived there.
 if(uFlare>.001&&uLayer>.5){
  float tip=smoothstep(.55,1.,meters/max(uHeadM,.1));
  a*=1.-uFlare*tip*.45*(1.-2.*kiNoise(vec3(meters*2.5-uTime*11.,ang*2.,uTime*2.)));
 }
 // Losing: the beam breaks up into flickering pieces.
 if(uFray>.001){
  float dash=smoothstep(.38,.58,kiNoise(vec3(meters*1.8-uTime*16.,ang*1.5,uTime*4.)));
  a*=mix(1.,.08+.92*dash,uFray);
 }
 // The winner's colour creeps in from the head (different colours only).
 if(uInvade>.01){
  float edge=uHeadM-uInvade+.6*(kiNoise(vec3(ang*2.,uTime*3.,meters*.5))-.5);
  float k=smoothstep(edge-.3,edge+.3,meters);
  col=mix(col,uLayer<.5?mix(uFoe,uHot,.5):uFoe,k);
 }
 // Close to the eye (your own palms, a beam swallowing you) the stacked layers would wash the view white:
 // the outer layers thin out within a few metres, the core a little.
 a*=mix(uLayer<.5?.55:.18,1.,smoothstep(.5,3.5,vDepth));
 gl_FragColor=vec4(col,clamp(a*uAlpha*ends,0.,1.));
 #include <colorspace_fragment>
}`

/** Thin shockwave ring (RingGeometry 0.82..1 in XY). */
export const SHOCK_FRAG=/* glsl */`
uniform vec3 uColor;uniform vec3 uHot;uniform float uAlpha;
varying vec3 vObj;
void main(){
 float r=length(vObj.xy);
 float k=smoothstep(.82,.93,r)*(1.-smoothstep(.93,1.,r));
 gl_FragColor=vec4(mix(uColor,uHot,k),clamp(k*uAlpha,0.,1.));
 #include <colorspace_fragment>
}`

/** Billboard shockwave ring (BILLBOARD_VERT quad; ring at |uv| ~ 0.9, slightly broken up). */
export const SHOCK_BB_FRAG=/* glsl */`
uniform vec3 uColor;uniform vec3 uHot;uniform float uAlpha;uniform float uTime;
${NOISE}
varying vec2 vUv;
void main(){
 float d=length(vUv);
 if(d>1.)discard;
 float k=smoothstep(.72,.9,d)*(1.-smoothstep(.9,1.,d));
 float n=.65+.35*kiNoise(vec3(vUv*5.,uTime*3.));
 gl_FragColor=vec4(mix(uColor,uHot,k),clamp(k*n*uAlpha,0.,1.));
 #include <colorspace_fragment>
}`

/** Spark spray (Points) thrown out at a stage crossing: aDir unit, aSeed (speed, size), aIdx 0..1. */
export const SPRAY_VERT=/* glsl */`
attribute vec3 aDir;attribute vec2 aSeed;attribute float aIdx;
uniform float uP;uniform float uA;uniform float uRadius;uniform float uReach;uniform float uScale;uniform float uCount;
varying float vA;
void main(){
 float sp=.6+.8*aSeed.x;
 float e=(1.-exp(-4.*uP*sp))/(1.-exp(-4.*sp));
 vec3 p=aDir*uRadius*(1.+uReach*e)-vec3(0.,uRadius*1.2*uP*uP,0.);
 vec4 mv=modelViewMatrix*vec4(p,1.);
 gl_Position=projectionMatrix*mv;
 float on=step(aIdx,uCount);
 vA=uA*on*(.6+.4*aSeed.y);
 gl_PointSize=on*uScale*(.014+.012*aSeed.y)*(1.-.5*uP)/max(.05,-mv.z);
}`

/**
 * Crackling arcs (stage 3): camera-facing ribbons along jagged paths that leave the orb and come
 * back, re-struck ~14 times a second. aArc = arc index, aIdx = vertex 0..uSegs, aSide = +-1.
 */
export const ARC_VERT=/* glsl */`
attribute float aArc;attribute float aIdx;attribute float aSide;
uniform float uTime;uniform float uRadius;uniform float uArcs;uniform float uWidth;uniform float uSegs;
varying float vA;varying float vAcross;
float h1(float n){return fract(sin(n*12.9898+4.1)*43758.5453);}
vec3 h3(float n){return vec3(h1(n),h1(n+17.31),h1(n+41.73))*2.-1.;}
vec3 arcPos(float i,float seed){
 float k=i/uSegs;
 vec3 a=normalize(h3(seed*7.13+aArc*3.1)+vec3(.001,.002,.003));
 vec3 b=normalize(a+h3(seed*3.7+aArc*5.3+1.)*1.2);
 vec3 p=normalize(mix(a,b,k));
 float bulge=1.05+(.45+.35*h1(seed+aArc*2.))*sin(3.14159*k);
 vec3 j=h3(seed*1.9+aArc*13.+i*7.7)*.16*sin(3.14159*k);
 return (p*bulge+j)*uRadius;
}
void main(){
 float seed=floor(uTime*14.+h1(aArc)*3.);
 float on=step(.3,h1(seed*2.1+aArc*.7));
 vec3 p0=arcPos(aIdx,seed);
 vec3 pa=arcPos(max(aIdx-1.,0.),seed),pb=arcPos(min(aIdx+1.,uSegs),seed);
 vec4 v0=modelViewMatrix*vec4(p0,1.);
 vec3 tang=(modelViewMatrix*vec4(pb,1.)).xyz-(modelViewMatrix*vec4(pa,1.)).xyz;
 vec3 side=normalize(cross(normalize(tang+vec3(1e-5)),normalize(-v0.xyz)));
 float k=aIdx/uSegs;
 v0.xyz+=side*aSide*uWidth*(.35+.65*sin(3.14159*k));
 gl_Position=projectionMatrix*v0;
 vAcross=aSide;
 vA=uArcs*on*(.7+.3*h1(seed+aArc*9.));
}`
export const ARC_FRAG=/* glsl */`
uniform vec3 uColor;uniform vec3 uHot;
varying float vA;varying float vAcross;
void main(){
 float x=abs(vAcross);
 float core=1.-smoothstep(0.,.45,x),glow=1.-x*x;
 gl_FragColor=vec4(mix(uColor,uHot,core),clamp((core+.45*glow)*vA,0.,1.));
 #include <colorspace_fragment>
}`

/** Aura on the ground at the feet of the charger (PlaneGeometry 2x2 in XY, laid flat). */
export const AURA_FRAG=/* glsl */`
uniform vec3 uColor;uniform vec3 uHot;uniform float uTime;uniform float uAura;uniform float uBeat;
${NOISE}
varying vec3 vObj;
void main(){
 float r=length(vObj.xy);
 if(r>1.)discard;
 float ang=atan(vObj.y,vObj.x);
 float rr=r-.05*uBeat;
 float band=smoothstep(.38,.62,rr)*(1.-smoothstep(.72,.98,rr));
 float flame=kiNoise(vec3(ang*3.+uTime*1.6,rr*5.-uTime*2.2,uTime*.7));
 float streak=pow(.5+.5*sin(ang*9.-uTime*5.+rr*6.),6.);
 float inner=exp(-r*r*6.)*.25;
 float a=(band*(.35+.65*flame)+band*streak*.5+inner)*uAura*(.7+.5*uBeat);
 gl_FragColor=vec4(mix(uColor,uHot,band*streak*.6+inner),clamp(a,0.,1.));
 #include <colorspace_fragment>
}`

/** Dust and motes rising around the feet in a slow swirl (Points). aSeed 0..1 x4. */
export const DUST_VERT=/* glsl */`
attribute vec4 aSeed;
uniform float uTime;uniform float uAura;uniform float uScale;uniform float uSize;
varying float vA;
void main(){
 float life=fract(uTime*(.35+.3*aSeed.x)+aSeed.y);
 float ang=aSeed.z*6.2831853+uTime*(.6+.6*aSeed.w)+life*1.5;
 float rad=mix(.35,.85,aSeed.w)*(1.-.35*life);
 vec3 p=vec3(cos(ang)*rad,life*(.5+.6*aSeed.x),sin(ang)*rad)*uSize;
 vec4 mv=modelViewMatrix*vec4(p,1.);
 gl_Position=projectionMatrix*mv;
 vA=sin(3.14159*life)*uAura*(.5+.5*aSeed.z);
 gl_PointSize=uScale*uSize*(.012+.014*aSeed.x)/max(.05,-mv.z);
}`
