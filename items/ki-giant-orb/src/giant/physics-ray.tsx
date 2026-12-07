// Rays against the physics world (Rapier colliders): what people actually stand on. A world's visible ground can be
// drawn with a custom shader, instanced, or hidden behind a separate collider, so the mesh ray alone missed lower
// ground and the ball burst at the thrower's own height. Used only when the ball is thrown, never per frame.
// Outside <Physics> (the lab) useRapier throws: the guard renders nothing and the mesh ray stays the only source.
import {Component,useEffect,type ReactNode} from 'react'
import {useRapier} from '@react-three/rapier'
import type {Vector3} from 'three'

export interface PhysicsHit{point:[number,number,number];normal:[number,number,number];distance:number}
export interface PhysicsRay{
  cast(origin:Vector3,dir:Vector3,far:number,near?:number):PhysicsHit|null
  /** Height of the top surface under (x, z), searching down from fromY. */
  groundAt(x:number,z:number,fromY:number,depth?:number):number|null
}
export interface PhysicsRaySink{current:PhysicsRay|null}

class Guard extends Component<{children:ReactNode},{bad:boolean}>{
  state={bad:false}
  static getDerivedStateFromError(){return {bad:true}}
  componentDidCatch(){/* no physics here: the mesh ray is used alone */}
  render(){return this.state.bad?null:this.props.children}
}

function Probe({sink}:{sink:PhysicsRaySink}){
  const {world,rapier}=useRapier()
  useEffect(()=>{
    if(!world||!rapier){sink.current=null;return}
    // What stands still counts: fixed bodies, and kinematic ones that are not people (capsules). No sensors.
    const solid=(c:{isSensor():boolean;parent():{isFixed():boolean;isKinematic():boolean}|null;shapeType():number})=>{
      if(c.isSensor())return false
      const b=c.parent()
      return !b||b.isFixed()||(b.isKinematic()&&c.shapeType()!==rapier.ShapeType.Capsule)
    }
    const toiOf=(h:unknown)=>{const x=h as {timeOfImpact?:number;toi?:number};return x.timeOfImpact??x.toi??-1}
    const ray=(o:{x:number;y:number;z:number},d:{x:number;y:number;z:number},far:number)=>{
      const r=new rapier.Ray(o,d)
      const h=world.castRayAndGetNormal(r,far,true,undefined,undefined,undefined,undefined,solid as never)
      if(!h)return null
      const t=toiOf(h)
      if(!(t>=0))return null
      const n=(h as unknown as {normal:{x:number;y:number;z:number}}).normal
      return {t,n}
    }
    sink.current={
      cast(origin,dir,far,near=.4){
        try{
          const l=Math.hypot(dir.x,dir.y,dir.z)||1,d={x:dir.x/l,y:dir.y/l,z:dir.z/l}
          const o={x:origin.x+d.x*near,y:origin.y+d.y*near,z:origin.z+d.z*near}
          const h=ray(o,d,Math.max(0,far-near));if(!h)return null
          const t=h.t
          let n:[number,number,number]=[h.n.x,h.n.y,h.n.z]
          if(n[0]*d.x+n[1]*d.y+n[2]*d.z>0)n=[-n[0],-n[1],-n[2]]
          return {point:[o.x+d.x*t,o.y+d.y*t,o.z+d.z*t],normal:n,distance:near+t}
        }catch{return null}
      },
      groundAt(x,z,fromY,depth=400){
        try{const h=ray({x,y:fromY,z},{x:0,y:-1,z:0},depth);return h?fromY-h.t:null}catch{return null}
      },
    }
    return()=>{sink.current=null}
  },[world,rapier,sink])
  return null
}

/** Mount inside the item: fills sink.current with physics rays when the world has physics, else leaves it null. */
export function PhysicsRayProbe({sink}:{sink:PhysicsRaySink}){
  return <Guard><Probe sink={sink}/></Guard>
}
