// VR only, for the person charging: a faint line from the orb along the aim, with a small ring ahead.
// It shows where the beam will go before it is fired (the orb itself has no "front").
import {AdditiveBlending,BufferGeometry,Color,DoubleSide,Float32BufferAttribute,Group,Line,LineBasicMaterial,Mesh,MeshBasicMaterial,Quaternion,RingGeometry,Vector3} from 'three'

const NEAR=.22,FAR=3.2
const FORWARD=new Vector3(0,0,-1),q=new Quaternion(),d=new Vector3()

export interface AimGuide{root:Group;update(origin:{x:number;y:number;z:number},dir:{x:number;y:number;z:number},strength:number,time:number):void;hide():void;setColor(c:Color):void;dispose():void}

export function createAimGuide(color:string):AimGuide{
 const root=new Group();root.name='ki-aim-guide';root.visible=false
 const lineGeo=new BufferGeometry();lineGeo.setAttribute('position',new Float32BufferAttribute([0,0,-NEAR,0,0,-FAR],3))
 const lineMat=new LineBasicMaterial({color:new Color(color),transparent:true,opacity:0,blending:AdditiveBlending,depthWrite:false,toneMapped:false})
 const line=new Line(lineGeo,lineMat);line.frustumCulled=false;line.raycast=()=>{}
 const ringGeo=new RingGeometry(.05,.062,40)
 const ringMat=new MeshBasicMaterial({color:new Color(color),transparent:true,opacity:0,blending:AdditiveBlending,depthWrite:false,side:DoubleSide,toneMapped:false})
 const ring=new Mesh(ringGeo,ringMat);ring.position.z=-FAR;ring.frustumCulled=false;ring.raycast=()=>{}
 root.add(line,ring)
 return {
  root,
  update(origin,dir,strength,time){
   d.set(dir.x,dir.y,dir.z)
   if(d.lengthSq()<1e-8||!(strength>0)){root.visible=false;return}
   root.visible=true
   root.position.set(origin.x,origin.y,origin.z)
   root.quaternion.copy(q.setFromUnitVectors(FORWARD,d.normalize()))
   const s=Math.min(1,strength)
   lineMat.opacity=.1+.25*s
   ringMat.opacity=.25+.45*s
   // The ring breathes a little and tightens as the charge fills.
   ring.scale.setScalar((1.5-.5*s)*(1+.06*Math.sin(time*6)))
  },
  setColor(c:Color){lineMat.color.copy(c);ringMat.color.copy(c)},
  hide(){root.visible=false},
  dispose(){lineGeo.dispose();lineMat.dispose();ringGeo.dispose();ringMat.dispose()},
 }
}
