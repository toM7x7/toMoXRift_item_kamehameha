// An original dusk stage for the PV (development only, never shipped): a low sun on the horizon in
// the beam's direction, a round stone floor with engraved rings, distant mesas in the haze, drifting
// motes. Deterministic: everything that moves takes the PV time.
import {useEffect,useMemo} from 'react'
import {useFrame,useThree} from '@react-three/fiber'
import {AdditiveBlending,BackSide,BufferGeometry,Color,CylinderGeometry,DodecahedronGeometry,Float32BufferAttribute,Fog,Group,Mesh,MeshStandardMaterial,PlaneGeometry,Points,ShaderMaterial,SphereGeometry} from 'three'

const SUN_DIR=[0,.06,-1] as const

function sky(){
 return new ShaderMaterial({
  side:BackSide,depthWrite:false,fog:false,
  uniforms:{uSun:{value:SUN_DIR}},
  vertexShader:'varying vec3 vP;void main(){vP=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader:`uniform vec3 uSun;varying vec3 vP;
void main(){
 float h=vP.y;vec3 sun=normalize(uSun);float s=max(dot(vP,sun),0.);
 vec3 top=vec3(.035,.045,.11),mid=vec3(.20,.16,.32),hor=vec3(.95,.48,.30),low=vec3(.10,.08,.14);
 vec3 c=mix(mid,top,smoothstep(.05,.65,h));
 c=mix(c,hor,exp(-max(h,0.)*h*90.)*(.55+.45*pow(s,3.)));
 c=mix(c,low,smoothstep(0.,-.12,h));
 c+=vec3(1.,.62,.36)*pow(s,40.)*1.6+vec3(1.,.78,.55)*pow(s,900.)*6.;
 gl_FragColor=vec4(c,1.);
 #include <colorspace_fragment>
}`,
 })
}

function floor(){
 return new ShaderMaterial({
  fog:true,
  uniforms:{fogColor:{value:new Color()},fogNear:{value:1},fogFar:{value:2}},
  vertexShader:'varying vec3 vW;\n#include <fog_pars_vertex>\nvoid main(){vec4 w=modelMatrix*vec4(position,1.);vW=w.xyz;vec4 mvPosition=viewMatrix*w;gl_Position=projectionMatrix*mvPosition;\n#include <fog_vertex>\n}',
  fragmentShader:`varying vec3 vW;
#include <fog_pars_fragment>
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
void main(){
 float r=length(vW.xz),n=noise(vW.xz*1.7)*.5+noise(vW.xz*7.)*.25;
 vec3 c=mix(vec3(.018,.017,.026),vec3(.034,.031,.045),n);
 float plaza=1.-smoothstep(3.6,3.75,r);
 c=mix(c,vec3(.042,.039,.054)+n*.012,plaza);
 float ring=0.;for(int k=1;k<=3;k++){float rr=float(k)*1.15;ring+=1.-smoothstep(.0,.025,abs(r-rr));}
 c+=vec3(.25,.45,.8)*ring*.12*plaza;
 c+=vec3(.95,.55,.35)*.03*smoothstep(-2.,-60.,vW.z);
 gl_FragColor=vec4(c,1.);
 #include <colorspace_fragment>
 #include <fog_fragment>
}`,
 })
}

export function PvStage({time}:{time:{t:number}}){
 const scene=useThree(s=>s.scene)
 const parts=useMemo(()=>{
  const dome=new Mesh(new SphereGeometry(400,48,24),sky());dome.renderOrder=-10
  const ground=new Mesh(new PlaneGeometry(600,600,1,1),floor());ground.rotation.x=-Math.PI/2
  // Distant mesas and boulders in the haze (the beam flies between them).
  const rock=new MeshStandardMaterial({color:'#6a5a78',roughness:1,flatShading:true})
  const mesas=new Group()
  const put=(geo:BufferGeometry,x:number,z:number,sy:number,s:number,ry:number)=>{const m=new Mesh(geo,rock);m.position.set(x,0,z);m.scale.set(s,sy,s);m.rotation.y=ry;mesas.add(m)}
  const cyl=new CylinderGeometry(1,1.25,1,7,1),boulder=new DodecahedronGeometry(1,0);boulder.translate(0,.6,0);cyl.translate(0,.5,0)
  ;[[-46,-120,18,12,.3],[-18,-170,30,18,1.1],[30,-140,22,14,2.2],[66,-180,34,22,.7],[-80,-160,26,16,1.7],[95,-110,16,10,2.9],[-110,-80,12,9,.4]].forEach(([x,z,h,s,r])=>put(cyl,x,z,h,s,r))
  ;[[-9,-34,1.3,1.1,.2],[11,-44,1.8,1.6,1.4],[-14,-60,2.4,2,2.6],[16,-70,1.5,1.3,.9],[-8,9,.8,.7,1.9],[9,12,1.1,1,.5]].forEach(([x,z,h,s,r])=>put(boulder,x,z,h,s,r))
  // Drifting motes, lit by the dusk.
  const N=260,pos=new Float32Array(N*3),seed=new Float32Array(N)
  let a=12345;const rnd=()=>{a=(a*1664525+1013904223)>>>0;return a/4294967296}
  for(let i=0;i<N;i++){pos[i*3]=(rnd()-.5)*14;pos[i*3+1]=rnd()*3.2;pos[i*3+2]=(rnd()-.75)*14;seed[i]=rnd()}
  const g=new BufferGeometry();g.setAttribute('position',new Float32BufferAttribute(pos,3));g.setAttribute('seed',new Float32BufferAttribute(seed,1))
  const motes=new Points(g,new ShaderMaterial({transparent:true,depthWrite:false,blending:AdditiveBlending,uniforms:{uT:{value:0}},
   vertexShader:'attribute float seed;uniform float uT;varying float vA;void main(){vec3 p=position;p.y=mod(p.y+uT*(.05+.08*seed),3.2);p.x+=sin(uT*.4+seed*20.)*.15;vec4 mv=modelViewMatrix*vec4(p,1.);gl_Position=projectionMatrix*mv;gl_PointSize=(2.+3.*seed)*(6./-mv.z);vA=.25+.35*seed;}',
   fragmentShader:'varying float vA;void main(){float d=length(gl_PointCoord-.5);gl_FragColor=vec4(1.,.82,.62,vA*smoothstep(.5,.0,d));}'}))
  motes.frustumCulled=false
  return {dome,ground,mesas,motes,dispose(){dome.geometry.dispose();(dome.material as ShaderMaterial).dispose();ground.geometry.dispose();(ground.material as ShaderMaterial).dispose();cyl.dispose();boulder.dispose();rock.dispose();g.dispose();(motes.material as ShaderMaterial).dispose()}}
 },[])
 useEffect(()=>{const prev=scene.fog;scene.fog=new Fog('#5a4160',22,150);return()=>{scene.fog=prev;parts.dispose()}},[scene,parts])
 useFrame(()=>{(parts.motes.material as ShaderMaterial).uniforms.uT.value=time.t})
 return <>
  <color attach="background" args={['#120f22']}/>
  <primitive object={parts.dome}/>
  <primitive object={parts.ground}/>
  <primitive object={parts.mesas}/>
  <primitive object={parts.motes}/>
  <hemisphereLight args={['#8fa6d8','#2a1f2c',.9]}/>
  {/* Low sun ahead (rim on the avatar), cool fill from behind. */}
  <directionalLight position={[2,3,-12]} intensity={1.6} color="#ffb98a"/>
  <directionalLight position={[-3,4,6]} intensity={.7} color="#9fb6ff"/>
 </>
}
