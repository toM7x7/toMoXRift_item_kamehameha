import {useEffect,useMemo} from 'react'
import {useFrame,useThree} from '@react-three/fiber'
import {BackSide,Color,ShaderMaterial,SphereGeometry,Vector3} from 'three'

/** Dusk sky dome + dim lights + dark floor, so the glow reads (?bright: a daytime sky, to see the ki on light worlds). Development only. */
const BRIGHT=typeof location!=='undefined'&&new URLSearchParams(location.search).has('bright')
export function Scenery({floor=true}:{floor?:boolean}){
 const {geometry,material}=useMemo(()=>({
  geometry:new SphereGeometry(180,32,16),
  material:new ShaderMaterial({
   side:BackSide,depthWrite:false,
   uniforms:BRIGHT?{uTop:{value:new Color('#5f9be0')},uHorizon:{value:new Color('#dbe8f6')},uGlow:{value:new Color('#ffffff')}}:{uTop:{value:new Color('#070b18')},uHorizon:{value:new Color('#26365a')},uGlow:{value:new Color('#3d5f8f')}},
   vertexShader:'varying vec3 vP;void main(){vP=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
   fragmentShader:'uniform vec3 uTop;uniform vec3 uHorizon;uniform vec3 uGlow;varying vec3 vP;void main(){float h=clamp(vP.y,0.,1.);vec3 c=mix(uHorizon,uTop,pow(h,.55));c+=uGlow*exp(-h*h*60.)*.35;gl_FragColor=vec4(c,1.);\n#include <colorspace_fragment>\n}',
  }),
 }),[])
 useEffect(()=>()=>{geometry.dispose();material.dispose()},[geometry,material])
 return <>
  <color attach="background" args={[BRIGHT?'#cfe0f2':'#0b1222']}/>
  <mesh geometry={geometry} material={material} renderOrder={-10}/>
  <hemisphereLight args={['#9db8e8','#1b2233',1.1]}/>
  <directionalLight position={[4,7,3]} intensity={1.1} color="#ffe2c4"/>
  {floor&&<>
   <mesh rotation={[-Math.PI/2,0,0]} receiveShadow><planeGeometry args={[60,60]}/><meshStandardMaterial color={BRIGHT?'#c9ced6':'#2a3240'} roughness={.85}/></mesh>
   <gridHelper args={[60,60,'#3b4a63','#323d50']} position={[0,.002,0]}/>
  </>}
 </>
}

/**
 * Fixed camera (?cam=x,y,z,tx,ty,tz, or __kiOrb.view): takes over the render each frame so a
 * player controller cannot move it (priority 1 = this callback renders).
 */
export function CameraPin({pin}:{pin:{position:Vector3;target:Vector3;active:boolean}}){
 const camera=useThree(s=>s.camera)
 useFrame(({gl,scene})=>{
  if(pin.active){camera.position.copy(pin.position);camera.lookAt(pin.target);camera.updateMatrixWorld()}
  gl.render(scene,camera)
 },1)
 return null
}

export function parseCam(value:string|null){
 const n=(value??'').split(',').map(Number)
 if(n.length!==6||n.some(x=>!Number.isFinite(x)))return null
 return {position:new Vector3(n[0],n[1],n[2]),target:new Vector3(n[3],n[4],n[5])}
}
