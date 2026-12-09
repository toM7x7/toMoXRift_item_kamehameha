// ラボ専用：キャンセラー（items/canceller）の代役。キャンセラーと同じ「不活性の場」の記録を帳簿（tomo-link）に書く。
// 本物のキャンセラーを読み込むと @xrift/world-components が 2 つになるので、記録だけを同じ形で書く。
import {useFrame,useThree} from '@react-three/fiber'
import {useRef} from 'react'
import {DoubleSide,type Group} from 'three'
import {dropRec,linkOf,writeRec} from '../link/tomo-link.mjs'

export const labWard={on:false,x:0,z:-1,radius:4,height:4}
const ID='canceller:lab-ward:field'

export function LabWard(){
 const scene=useThree(s=>s.scene)
 const g=useRef<Group>(null)
 useFrame(()=>{
  const link=linkOf(scene.userData)
  if(labWard.on)writeRec(link,{id:ID,type:'field',item:'canceller',placement:'lab-ward',pos:[labWard.x,0,labWard.z],effect:'nullify',radius:labWard.radius,height:labWard.height,by:'local-dev',since:0})
  else dropRec(link,ID)
  if(g.current){g.current.visible=labWard.on;g.current.position.set(labWard.x,0,labWard.z);g.current.scale.set(labWard.radius/4,labWard.height/4,labWard.radius/4)}
 })
 return <group ref={g} visible={false}>
  <mesh rotation={[-Math.PI/2,0,0]} position={[0,.02,0]}><ringGeometry args={[3.94,4,96]}/><meshBasicMaterial color="#9a8cff" transparent opacity={.85} side={DoubleSide}/></mesh>
  <mesh position={[0,2,0]}><cylinderGeometry args={[4,4,4,96,1,true]}/><meshBasicMaterial color="#9a8cff" transparent opacity={.06} side={DoubleSide} depthWrite={false}/></mesh>
  <mesh position={[0,.55,0]}><cylinderGeometry args={[.1,.14,1.1,16]}/><meshStandardMaterial color="#8a8a8a" roughness={.8}/></mesh>
 </group>
}
