// Rays against the world (terrain, buildings), for the aim point and the ground under it.
// Only called when the ball is thrown or pushed, never per frame. Avatars are left out before
// the raycast (a scene-wide ray that tests skinned avatars is heavy), as are the sky sphere
// (BackSide), additive effects and this item itself.
import {BackSide,Raycaster,Vector3,type Intersection,type Material,type Mesh,type Object3D,type Scene} from 'three'

export interface WorldHit{point:[number,number,number];normal:[number,number,number];normalY:number;distance:number}
export interface WorldRay{
  /** First solid hit along the ray, at least `near` away. */
  cast(origin:Vector3,dir:Vector3,far:number,near?:number):WorldHit|null
  /** Height of the walkable surface under (x, z), searching down from fromY. */
  groundAt(x:number,z:number,fromY:number,depth?:number):number|null
}

const CACHE_S=1,MAX_INSTANCES=64
const skipMaterial=(m:Material|Material[])=>{
  const list=Array.isArray(m)?m:[m]
  // 空（裏面）と、光るだけの効果（奥行きを書かない透明）は地面でない。自前のシェーダーで描いた地面は数える
  return list.every(x=>!x||!x.visible||x.side===BackSide||x.depthWrite===false&&(x.transparent||x.blending!==1))
}

export function createWorldRay(getScene:()=>Scene|null,isOwn:(o:Object3D)=>boolean):WorldRay{
  const ray=new Raycaster(),hits:Intersection[]=[],n=new Vector3(),o=new Vector3(),d=new Vector3()
  let list:Mesh[]=[],at=-Infinity
  const candidates=()=>{
    const now=performance.now()/1000
    if(now-at<CACHE_S)return list
    at=now;list=[]
    const scene=getScene();if(!scene)return list
    const walk=(obj:Object3D)=>{
      if(!obj.visible||isOwn(obj)||obj.name.startsWith('remote-player-'))return
      // Anything hung on a skeleton (avatar bodies, accessories, held items) is not ground.
      if((obj as {isBone?:boolean}).isBone||(obj as {isSkinnedMesh?:boolean}).isSkinnedMesh)return
      const mesh=obj as Mesh
      // 並べた物（草・木）は数が多いと重いので、少ないときだけ数える
      const inst=(obj as {isInstancedMesh?:boolean;count?:number})
      if(mesh.isMesh&&(!inst.isInstancedMesh||(inst.count??0)<=MAX_INSTANCES)&&mesh.geometry&&!skipMaterial(mesh.material))list.push(mesh)
      for(const c of obj.children)walk(c)
    }
    walk(scene)
    return list
  }
  const first=(far:number,near:number,walkable:boolean)=>{
    hits.length=0;ray.far=far;ray.near=near
    ray.intersectObjects(candidates(),false,hits)
    for(const h of hits){
      n.set(0,1,0)
      if(h.face)n.copy(h.face.normal).transformDirection(h.object.matrixWorld)
      // 裏から当たった面は表へ向け直す
      if(n.dot(ray.ray.direction)>0&&!walkable)n.negate()
      const ny=n.y
      if(walkable&&ny<.35)continue
      return {point:[h.point.x,h.point.y,h.point.z] as [number,number,number],normal:[n.x,n.y,n.z] as [number,number,number],normalY:ny,distance:h.distance}
    }
    return null
  }
  return {
    cast(origin,dir,far,near=.4){ray.set(origin,d.copy(dir).normalize());return first(far,near,false)},
    groundAt(x,z,fromY,depth=400){ray.set(o.set(x,fromY,z),d.set(0,-1,0));return first(depth,0,true)?.point[1]??null},
  }
}
