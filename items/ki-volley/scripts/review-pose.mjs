// Review the volley pose on the lab's built-in test body at three sizes with the lab's checker
// (the same 60 fps timeline review as `npm run review:charge-wave`). No private assets needed.
//   node scripts/review-pose.mjs [--fps 240] [--pattern beat|fast|ragged]
// Scripted volley: start → shots on the beat (alternating) up to full power → finisher → recover.
import {readFileSync} from 'node:fs'
const LAB=new URL('../../../lab/xrift-avatar-pose-control/src/',import.meta.url)
const {Scene,Group,Vector3}=await import(new URL('../node_modules/three/build/three.module.js',LAB).href)
const {createDetailedPoseFixture}=await import(new URL('vendor/detailed-fixture.mjs',LAB).href)
const {inspectHumanoidRigs,prepareRig,captureBones,restoreBones}=await import(new URL('vendor/render-pose.mjs',LAB).href)
const {authoringRig}=await import(new URL('authoring/rig.mjs',LAB).href)
const {applyAuthoredPose}=await import(new URL('authoring/solve.mjs',LAB).href)
const {lerpFrame,resolvedKeys}=await import(new URL('authoring/clip.mjs',LAB).href)
const {frameChannels,summarize,DEFAULT_THRESHOLDS}=await import(new URL('authoring/quality.mjs',LAB).href)
const {createVolleySampler}=await import('../src/volley/pose.mjs')
const {createVolleyBook}=await import('../src/volley/book.mjs')
const {judge,applyShot,readyAt,other,canFinish,finishPower}=await import('../src/volley/rules.mjs')

const arg=k=>{const i=process.argv.indexOf(k);return i>0?process.argv[i+1]:null}
const fps=Number(arg('--fps')??60),pattern=arg('--pattern')??'beat'
const clip=JSON.parse(readFileSync(new URL('../src/pose/volley.v1.json',import.meta.url),'utf8'))
const sample=createVolleySampler({lerpFrame,resolvedKeys})

/** Shot times of the scripted volley: [{t, hand} | {t, finish:true}]. */
function script(){
 const s={left:null,right:null,combo:0,lastShot:null},out=[]
 let t=.3,hand='left'
 for(let i=0;i<26;i++){
  const r=judge(s,hand,t);applyShot(s,hand,t,r);out.push({t,hand,r})
  hand=other(hand)
  const beat=readyAt(s,hand)
  t=pattern==='fast'?t+.075:pattern==='ragged'?beat+(i%3===0?-.1:i%3===1?.12:0):beat+.01
 }
 if(canFinish(s.combo))out.push({t:t+.12,finish:true,power:finishPower(s.combo)})
 return out
}
const shots=script()
const total=shots.at(-1).t+2.4
const thresholds={...DEFAULT_THRESHOLDS,fastPhases:{volley:{jointSpeedDegPerS:2600,swivelJumpDeg:60},finish:{jointSpeedDegPerS:2600,swivelJumpDeg:60}}}
const SIDES=['left','right']
for(const [label,scale] of [['small-0.75',.75],['standard',1],['tall-1.3',1.3]]){
 const scene=new Scene(),f=createDetailedPoseFixture(),root=new Group();root.scale.setScalar(scale);root.add(f.mesh);scene.add(root);f.idle(0);scene.updateMatrixWorld(true)
 const rig=prepareRig(inspectHumanoidRigs(scene)[0]),info=authoringRig(rig),state={}
 const book=createVolleyBook();let k=0
 const frames=[],dt=1/fps;let prevLocal=null,prevSwivel={},maxSpeed={value:0,bone:null,t:0},maxJump={value:0}
 const t0=performance.now()
 for(let i=0;i*dt<=total;i++){
  const t=i*dt
  while(k<shots.length&&shots[k].t<=t){const s=shots[k++];book.add('me',s.t,s.finish?{finish:true,combo:20,power:s.power,origin:[0,1,0],target:[0,1,-10],seq:k}:{hand:s.hand,grade:s.r.grade,combo:s.r.combo,power:s.r.power,origin:[0,1,0],target:[0,1,-10],seq:k},{isLocal:true})}
  f.idle(t);rig.mesh.updateWorldMatrix(true,true)
  const snapshot=captureBones(rig.skeleton)
  const v=book.get('me'),frame=v?sample(clip,info,v,t):null
  if(frame){
   const result=applyAuthoredPose(rig,frame,{heading:0,state,...(process.argv.includes('--upper')?{lowerBody:'host'}:{})})
   const channels=frameChannels(result)
   const local=new Map(snapshot.map(s=>[s.bone,s.bone.quaternion.clone()]))
   if(prevLocal){let best=0,which=null;for(const [bone,q] of local){const p=prevLocal.get(bone);if(!p)continue;const sp=q.angleTo(p)*180/Math.PI/dt;if(sp>best){best=sp;which=bone.name}}channels.jointSpeedDegPerS=best;channels.fastBone=which;if(best>maxSpeed.value&&frame.phase!=='volley'&&frame.phase!=='finish')maxSpeed={value:best,bone:which,t}}
   prevLocal=local
   for(const s of SIDES){const sw=channels[s+'Swivel'];if(Number.isFinite(sw)&&Number.isFinite(prevSwivel[s])){const d=Math.abs(Math.atan2(Math.sin(sw-prevSwivel[s]),Math.cos(sw-prevSwivel[s])))*180/Math.PI;channels[s+'SwivelJumpDeg']=d;if(d>maxJump.value)maxJump={value:d,side:s,t}}prevSwivel[s]=sw}
   frames.push({t,phase:frame.phase,weight:frame.weight,channels})
   if(process.env.TRACE&&Math.abs(t-Number(process.env.TRACE))<.06&&label==='standard')console.log(t.toFixed(4),frame.extension.left.toFixed(2),frame.extension.right.toFixed(2),channels.fastBone,channels.jointSpeedDegPerS?.toFixed(0),'Lsw',channels.leftSwivel?.toFixed(2),'Lpro',channels.leftPronationDeg?.toFixed(0),'Lflex',channels.leftElbowFlexDeg?.toFixed(0),'Lhum',channels.leftHumeralRotationDeg?.toFixed(0),'dev',channels.leftWristDeviationDeg?.toFixed(0),channels.rightWristDeviationDeg?.toFixed(0),'flex',channels.leftWristFlexDeg?.toFixed(0),channels.rightWristFlexDeg?.toFixed(0),'reach',channels.leftReachErrorMm?.toFixed(0),channels.rightReachErrorMm?.toFixed(0),'w',frame.weight.toFixed(2))
  }else prevLocal=null
  restoreBones(snapshot);rig.skeleton.update()
  book.prune(t)
 }
 const ms=(performance.now()-t0)/frames.length
 const sum=summarize(frames,thresholds)
 const bad=sum.verdicts.filter(v=>v.status!=='pass'&&v.status!=='n/a')
 console.log(label.padEnd(11),pattern,'score',sum.score,'frames',frames.length,'ms/frame',ms.toFixed(2),bad.map(v=>`${v.status}:${v.metric}=${v.value?.toFixed(1)}@${v.at?.toFixed(2)}`).join(' '))
 for(const ph of ['volley','finish']){const set=frames.filter(f=>f.phase===ph),s2=summarize(set,thresholds),w=set.reduce((m,f)=>f.channels.jointSpeedDegPerS>(m?.channels.jointSpeedDegPerS??0)?f:m,null);console.log('  ',ph,s2.score,s2.verdicts.filter(v=>v.status!=='pass'&&v.status!=='n/a').map(v=>`${v.status}:${v.metric}=${v.value?.toFixed(1)}@${v.at?.toFixed(2)}`).join(' '),'fastest',w?.channels.fastBone,w?.channels.jointSpeedDegPerS?.toFixed(0),'@',w?.t.toFixed(2))}
 if(process.argv.includes('--verbose'))console.log(sum.verdicts.map(v=>`${v.metric}=${v.value?.toFixed?.(1)} (${v.limit}) ${v.status}`).join('\n'))
 f.dispose()
}
