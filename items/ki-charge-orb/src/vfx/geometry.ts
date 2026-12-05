import {BufferGeometry,CylinderGeometry,Mesh,PlaneGeometry,RingGeometry,SphereGeometry,type Object3D} from 'three'

/**
 * Geometry seam. Today everything is procedural. The Blender GLB (`public/ki-orb.glb`, directly
 * in public/ — no subfolders, see the Windows upload gotcha) will replace geometry only; the
 * shaders, uniforms and timing stay. Expected node names (meshes, applied transforms):
 *
 * | node            | replaces            | local frame                                    |
 * |-----------------|---------------------|------------------------------------------------|
 * | orb_core        | sphere (core)       | unit radius, centred                           |
 * | orb_inner       | sphere (inner)      | unit radius, centred                           |
 * | orb_flow        | sphere (flow shell) | unit radius, centred (UVs unused; object pos)  |
 * | orb_wind_ring   | windRing            | XY plane, inner/outer radius 1.25 / 2.0        |
 * | beam_body       | beamBody            | +Z from z=0 to z=1, unit radius                |
 * | beam_head       | sphere (beam head)  | unit radius, may be elongated along +Z         |
 * | beam_ring       | shockRing           | XY plane, outer radius 1                       |
 *
 * Load with `useGLTF(baseUrl + 'ki-orb.glb')` (baseUrl from useXRift()) and pass
 * `meshesFromGltf(gltf.scene)` into createOrbVisual / createBeamVisual.
 */
export interface OrbMeshes {
 sphere:BufferGeometry
 core?:BufferGeometry
 inner?:BufferGeometry
 flow?:BufferGeometry
 quad:BufferGeometry
 windRing:BufferGeometry
}
export interface BeamMeshes {
 beamBody:BufferGeometry
 head:BufferGeometry
 quad:BufferGeometry
 shockRing:BufferGeometry
}

export function createOrbMeshes():OrbMeshes{
 return {
  // 32×20 (1,216 triangles): three of these shells are drawn for every orb, all the time; the orb is ≤17 cm across.
  sphere:new SphereGeometry(1,32,20),
  quad:new PlaneGeometry(1,1),
  windRing:new RingGeometry(1.25,2,96,1),
 }
}

export function createBeamMeshes():BeamMeshes{
 const body=new CylinderGeometry(1,1,1,32,48,true)
 body.translate(0,.5,0)
 body.rotateX(Math.PI/2) // +Y → +Z, spanning z 0..1
 return {beamBody:body,head:new SphereGeometry(1,32,20),quad:new PlaneGeometry(1,1),shockRing:new RingGeometry(.82,1,72,1)}
}

/** Pick named meshes out of the Blender GLB (geometry is cloned; the GLTF can be released). */
export function meshesFromGltf(root:Object3D):Partial<Record<'orb_core'|'orb_inner'|'orb_flow'|'orb_wind_ring'|'beam_body'|'beam_head'|'beam_ring',BufferGeometry>>{
 const out:Record<string,BufferGeometry>={}
 root.traverse(o=>{if((o as Mesh).isMesh&&o.name)out[o.name]=(o as Mesh).geometry.clone()})
 return out
}

export function disposeAll(set:object){for(const g of Object.values(set))if(g&&typeof (g as BufferGeometry).dispose==='function')(g as BufferGeometry).dispose()}
