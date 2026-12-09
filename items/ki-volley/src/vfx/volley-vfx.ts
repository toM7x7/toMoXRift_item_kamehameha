// Everything the volley draws, in three instanced meshes (three draw calls however many shots fly):
//  - comets: the bullets (a strip along the flight direction, head + tapered tail, drawn in the shader)
//  - sprites: palm orbs, the approach ring, muzzle stars, impact flashes and shock rings (camera-facing)
//  - smoke: the puffs that pile up where the shots land (camera-facing, soft noise)
// Positions are world space (the item cancels its parent transform). Fixed instance counts, no per-frame garbage.
import {AdditiveBlending,Color,DynamicDrawUsage,Group,InstancedBufferAttribute,InstancedBufferGeometry,Float32BufferAttribute,Mesh,NormalBlending,ShaderMaterial,Uint16BufferAttribute,type Object3D} from 'three'

export const COMETS=96,SPRITES=224,PUFFS=160

/** Yellow, hotter with the tier (docs/design.md §2). [glow, core] per tier 1..4; index 0 = weak (early). */
export const TIER_COLORS:[string,string][]=[['#a89040','#ece0a8'],['#ffe03a','#fffbd0'],['#ffc21f','#fffbe6'],['#ffaa22','#ffffff'],['#ffd21a','#ffffff']]
export const CYAN='#6ff3ff'
export const SPRITE={orb:0,ring:1,star:2,shock:3,aura:4} as const


const quad=(g:InstancedBufferGeometry)=>{g.setAttribute('position',new Float32BufferAttribute([-1,-1,0,1,-1,0,1,1,0,-1,1,0],3));g.setIndex(new Uint16BufferAttribute([0,1,2,0,2,3],1));return g}
function inst(g:InstancedBufferGeometry,name:string,size:number,count:number){const a=new InstancedBufferAttribute(new Float32Array(size*count),size);a.setUsage(DynamicDrawUsage);g.setAttribute(name,a);return a}

const BILLBOARD=/* glsl */`
vec3 camRight=vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]);
vec3 camUp=vec3(viewMatrix[0][1],viewMatrix[1][1],viewMatrix[2][1]);`

// --- comets ---------------------------------------------------------------
const cometVert=/* glsl */`
attribute vec4 aHead;   // xyz head, w radius
attribute vec4 aDir;    // xyz unit direction, w tail length
attribute vec4 aLook;   // x tier (0 weak..4), y alpha, z seed, w finisher
attribute vec3 aGlow;
attribute vec3 aCore;
varying vec2 vP;        // metres: x along (0 head, + toward tail), y across
varying float vR,vLen,vTier,vAlpha,vSeed,vFin;
varying vec3 vGlow,vCore;
void main(){
 vec3 head=(modelMatrix*vec4(aHead.xyz,1.)).xyz;
 vec3 dir=normalize(aDir.xyz);
 vec3 toCam=normalize(cameraPosition-head);
 // Build the strip in the plane facing the camera: the head stays round from any angle (a finisher seen from
 // behind was a sliver), only the tail shortens with the view angle.
 float dc=dot(dir,toCam);
 vec3 axis=dir-toCam*dc;
 float f=length(axis);
 axis=f>1e-3?axis/f:vec3(viewMatrix[0][1],viewMatrix[1][1],viewMatrix[2][1]);
 vec3 side=normalize(cross(axis,toCam));
 // 2.4 r: the halo (exp(-1.6 d²)) has faded out before the strip's edge (1.8 r left a visible cut).
 float r=aHead.w,len=aDir.w*f,hw=r*2.4;
 float along=mix(-hw,len+r*.5,position.x*.5+.5);
 float across=position.y*hw;
 vec3 p=head-axis*along+side*across;
 vP=vec2(along,across);vR=r;vLen=max(len,1e-4);vTier=aLook.x;vAlpha=aLook.y;vSeed=aLook.z;vFin=aLook.w;vGlow=aGlow;vCore=aCore;
 gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}`
const cometFrag=/* glsl */`
uniform float uTime;
uniform vec3 uCyan;
varying vec2 vP;
varying float vR,vLen,vTier,vAlpha,vSeed,vFin;
varying vec3 vGlow,vCore;
void main(){
 float d=length(vP)/vR;
 float halo=exp(-d*d*1.6);
 // A solid ball (like the palm orb), not a pin-point.
 float core=smoothstep(.8,.3,d);
 float t=clamp(vP.x/vLen,0.,1.);
 float w=vR*(1.-.75*t)+1e-4;
 // The tail fades in behind the head (switching it on at the centre left a hard vertical edge across the ball).
 float grow=smoothstep(0.,vR*.9,vP.x);
 float tail=exp(-pow(vP.y/w,2.)*2.2)*pow(1.-t,1.6)*.85*grow;
 float tailCore=exp(-pow(vP.y/(w*.35),2.)*2.)*pow(1.-t,2.2)*grow;
 vec3 c=vGlow*(halo*.9+tail)+vCore*(core*1.6+tailCore*.9);
 // Full power: cyan lightning crawling along the tail.
 if(vTier>3.5){
  // Broad, slow arcs (fine, fast zigzags read as noise at room distance).
  float wave=sin(vP.x*14.+uTime*30.+vSeed*20.)*.6+sin(vP.x*31.-uTime*45.)*.15;
  float f=abs(vP.y/w-wave);
  float flick=step(.35,fract(sin(floor(uTime*24.+vSeed*7.)*12.9898)*43758.5453));
  c+=uCyan*smoothstep(.2,.0,f)*(1.-t)*flick*1.4*grow;
 }
 // The finisher: a hot rim that churns.
 if(vFin>.5){float rim=smoothstep(.95,.7,d)*smoothstep(.45,.75,d);c+=vCore*rim*(.6+.4*sin(atan(vP.y,vP.x)*7.+uTime*18.));}
 float a=clamp(max(halo,tail),0.,1.)*vAlpha;
 if(a<.004)discard;
 gl_FragColor=vec4(c*vAlpha,1.);
}`

// --- sprites ----------------------------------------------------------------
const spriteVert=/* glsl */`
attribute vec4 aPos;   // xyz centre, w size (half extent, m)
attribute vec4 aLook;  // x kind, y alpha, z param, w spin
attribute vec3 aColor;
varying vec2 vUv;varying float vKind,vAlpha,vParam,vSpin;varying vec3 vColor;
void main(){
 ${BILLBOARD}
 vec3 c=(modelMatrix*vec4(aPos.xyz,1.)).xyz;
 vec3 p=c+(camRight*position.x+camUp*position.y)*aPos.w;
 vUv=position.xy;vKind=aLook.x;vAlpha=aLook.y;vParam=aLook.z;vSpin=aLook.w;vColor=aColor;
 gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}`
const spriteFrag=/* glsl */`
uniform float uTime;
varying vec2 vUv;varying float vKind,vAlpha,vParam,vSpin;varying vec3 vColor;
float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float s=0.,a=.5;for(int i=0;i<4;i++){s+=a*n(p);p*=2.03;a*=.5;}return s;}
void main(){
 float r=length(vUv),a=0.;vec3 c=vColor;
 if(vKind>3.5){ // aura: the waiting orb, burning (v11, 2026-12-09 「待機時のエフェクトをもっとかっこよく」, draft A 燃える気). param = energy (0 empty .. 1 full, more = the ready flash), spin = seed
  // e: how far the flames reach (stops at full). flash: past full = the ready moment, the core flares instead (v6:
  // big glows by the eye filled the first-person view).
  float e=clamp(vParam,0.,1.),flash=clamp(vParam-1.,0.,.6);vec3 hot=vec3(1.,.98,.9);vec2 p=vUv;
  // Three layers with crisp edges: orange-red outer tongues, the yellow inner flame, the white-hot core. Tongues are
  // noise stretched upward (camera up) and scrolling up; taller above the orb than below.
  float up=.12+.88*smoothstep(-.3,.65,p.y);
  float n1=fbm(vec2(p.x*6.5+vSpin*7.,p.y*1.7-uTime*3.1));n1=min(n1*n1*2.2,1.25); // squared: pointed tips, not bumps; capped inside the quad
  float n2=fbm(vec2(p.x*7.5-vSpin*3.,p.y*3.6-uTime*4.6));
  float n3=fbm(vec2(p.x*7.5+vSpin*11.,p.y*2.4-uTime*3.8));n3=n3*n3*2.;
  float eo=.19+.06*e+(.16+.2*e)*n1*up+.04*n2;
  float ei=.13+.04*e+(.07+.11*e)*n3*up;
  float outer=smoothstep(eo,eo-.05,r)*(.6+.4*n2);
  float inner=smoothstep(ei,ei-.06,r);
  float core=smoothstep(.11+.03*e+.06*flash,.02,r)*(1.+1.5*flash),halo=exp(-r*r*11.)*(.18+.14*e);
  vec3 ember=mix(vec3(1.,.28,.02),vColor,.15);
  vec3 col=ember*outer*.75+vColor*inner*1.1+hot*core*1.4+vColor*halo;
  a=max(max(outer*.75,inner),max(core,halo));
  c=col/max(a,.001);
  a=clamp(a,0.,1.);
 }else if(vKind<.5){ // orb: white core, coloured halo; param = how full (pulses brighter when ready)
  float core=smoothstep(.34,.0,r),halo=exp(-r*r*7.);
  a=max(core,halo*.8);c=mix(vColor,vec3(1.),core*.85)*(1.+vParam);
 }else if(vKind<1.5){ // approach ring: param = ring radius (0..1 of the quad)
  float d=abs(r-vParam);a=smoothstep(.06,.0,d)*.9+smoothstep(.2,.0,d)*.25;
 }else if(vKind<2.5){ // star (muzzle / impact flash): six spikes and a core
  float ang=atan(vUv.y,vUv.x)+vSpin;
  float spikes=pow(abs(cos(ang*3.)),18.)*smoothstep(1.,.0,r);
  a=max(smoothstep(.45,.0,r),spikes);c=mix(vColor,vec3(1.),smoothstep(.3,.0,r));
 }else{ // shock ring: param = radius
  float d=abs(r-vParam);a=smoothstep(.14,.0,d)*(1.-vParam*.6);
 }
 a*=vAlpha*smoothstep(1.,.92,r);
 if(a<.004)discard;
 gl_FragColor=vec4(c*a,1.);
}`

// --- smoke ------------------------------------------------------------------
const smokeVert=/* glsl */`
attribute vec4 aPos;  // xyz centre, w size
attribute vec4 aLook; // x alpha, y heat, z seed
varying vec2 vUv;varying float vAlpha,vHeat,vSeed;
void main(){
 ${BILLBOARD}
 vec3 c=(modelMatrix*vec4(aPos.xyz,1.)).xyz;
 float ang=aLook.z*6.2831;mat2 rot=mat2(cos(ang),-sin(ang),sin(ang),cos(ang));
 vec2 q=rot*position.xy;
 vec3 p=c+(camRight*q.x+camUp*q.y)*aPos.w;
 vUv=position.xy;vAlpha=aLook.x;vHeat=aLook.y;vSeed=aLook.z;
 gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}`
const smokeFrag=/* glsl */`
uniform float uTime;
varying vec2 vUv;varying float vAlpha,vHeat,vSeed;
float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float s=0.,a=.5;for(int i=0;i<4;i++){s+=a*n(p);p*=2.03;a*=.5;}return s;}
void main(){
 float r=length(vUv);
 float f=fbm(vUv*2.2+vSeed*17.+vec2(0.,-uTime*.25));
 float m=smoothstep(1.,.35,r+(f-.5)*.75);
 if(m<.01)discard;
 vec3 dust=mix(vec3(.42,.38,.34),vec3(.78,.72,.64),f);
 vec3 fire=mix(vec3(1.,.55,.18),vec3(1.,.9,.6),smoothstep(.5,0.,r));
 float heat=vHeat*smoothstep(.9,.1,r);
 vec3 c=mix(dust,fire,clamp(heat,0.,1.));
 gl_FragColor=vec4(c+fire*heat*.6,m*vAlpha*(.75+.25*f));
}`

export interface VolleyVfx{
 root:Group
 /** Start a frame (every slot is cleared). */
 begin(time:number):void
 comet(head:ArrayLike<number>,radius:number,dir:ArrayLike<number>,tail:number,tier:number,alpha:number,seed:number,finish:boolean):void
 sprite(kind:number,pos:{x:number;y:number;z:number}|ArrayLike<number>,size:number,color:Color,alpha:number,param?:number,spin?:number):void
 puff(pos:ArrayLike<number>,size:number,alpha:number,heat:number,seed:number):void
 /** Upload this frame's instances. */
 end():void
 dispose():void
 /** For a prewarm compile: every program. */
 warmables:Object3D[]
}

export function createVolleyVfx():VolleyVfx{
 const root=new Group();root.name='ki-volley-vfx'
 const cg=quad(new InstancedBufferGeometry()),sg=quad(new InstancedBufferGeometry()),pg=quad(new InstancedBufferGeometry())
 const cHead=inst(cg,'aHead',4,COMETS),cDir=inst(cg,'aDir',4,COMETS),cLook=inst(cg,'aLook',4,COMETS),cGlow=inst(cg,'aGlow',3,COMETS),cCore=inst(cg,'aCore',3,COMETS)
 const sPos=inst(sg,'aPos',4,SPRITES),sLook=inst(sg,'aLook',4,SPRITES),sColor=inst(sg,'aColor',3,SPRITES)
 const pPos=inst(pg,'aPos',4,PUFFS),pLook=inst(pg,'aLook',4,PUFFS)
 const time={value:0}
 const cm=new ShaderMaterial({vertexShader:cometVert,fragmentShader:cometFrag,uniforms:{uTime:time,uCyan:{value:new Color(CYAN)}},transparent:true,depthWrite:false,blending:AdditiveBlending,toneMapped:false})
 const sm=new ShaderMaterial({vertexShader:spriteVert,fragmentShader:spriteFrag,uniforms:{uTime:time},transparent:true,depthWrite:false,blending:AdditiveBlending,toneMapped:false})
 const pm=new ShaderMaterial({vertexShader:smokeVert,fragmentShader:smokeFrag,uniforms:{uTime:time},transparent:true,depthWrite:false,blending:NormalBlending})
 const comets=new Mesh(cg,cm),sprites=new Mesh(sg,sm),smoke=new Mesh(pg,pm)
 // The smoke under the glow (drawn first), additive light on top.
 smoke.renderOrder=1;comets.renderOrder=2;sprites.renderOrder=3
 for(const m of [comets,sprites,smoke]){m.frustumCulled=false;m.raycast=()=>{};root.add(m)}
 const glows=TIER_COLORS.map(([g,c])=>[new Color(g),new Color(c)] as const)
 let nc=0,ns=0,np=0
 const xyz=(p:{x:number;y:number;z:number}|ArrayLike<number>):[number,number,number]=>'x' in p?[p.x,p.y,p.z]:[p[0],p[1],p[2]]
 return {
  root,warmables:[comets,sprites,smoke],
  begin(t){time.value=t;nc=ns=np=0},
  comet(head,radius,dir,tail,tier,alpha,seed,finish){
   if(nc>=COMETS)return
   const i=nc++,[g,c]=glows[Math.max(0,Math.min(4,tier))]
   cHead.setXYZW(i,head[0],head[1],head[2],radius);cDir.setXYZW(i,dir[0],dir[1],dir[2],tail);cLook.setXYZW(i,tier,alpha,seed,finish?1:0)
   cGlow.setXYZ(i,g.r,g.g,g.b);cCore.setXYZ(i,c.r,c.g,c.b)
  },
  sprite(kind,pos,size,color,alpha,param=0,spin=0){
   if(ns>=SPRITES||!(alpha>.003))return
   const i=ns++,[x,y,z]=xyz(pos)
   sPos.setXYZW(i,x,y,z,size);sLook.setXYZW(i,kind,alpha,param,spin);sColor.setXYZ(i,color.r,color.g,color.b)
  },
  puff(pos,size,alpha,heat,seed){
   if(np>=PUFFS||!(alpha>.003))return
   const i=np++;pPos.setXYZW(i,pos[0],pos[1],pos[2],size);pLook.setXYZW(i,alpha,heat,seed,0)
  },
  end(){
   cg.instanceCount=nc;sg.instanceCount=ns;pg.instanceCount=np
   comets.visible=nc>0;sprites.visible=ns>0;smoke.visible=np>0
   for(const a of [cHead,cDir,cLook,cGlow,cCore])if(nc)a.needsUpdate=true
   for(const a of [sPos,sLook,sColor])if(ns)a.needsUpdate=true
   for(const a of [pPos,pLook])if(np)a.needsUpdate=true
  },
  dispose(){cg.dispose();sg.dispose();pg.dispose();cm.dispose();sm.dispose();pm.dispose()},
 }
}
