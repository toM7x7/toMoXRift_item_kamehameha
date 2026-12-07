import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,existsSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {KI_FRESH_S,KI_LINK_KEY,KI_STALE_S,beamTip,dropKi,kiLinkOf,readKi,writeKi} from '../src/link/ki-link.mjs'

const beam={id:'ki-charge-orb:p1:0',item:'ki-charge-orb',kind:'beam',owner:'u1',placement:'p1',shot:'12.5',phase:'beam',pos:[0,1.4,0],dir:[0,0,-1],len:8,radius:.4,speed:45,power:.7,push:.2,live:true,hue:200}
const ball={id:'ki-giant-orb:g1:u2',item:'ki-giant-orb',kind:'ball',owner:'u2',placement:'g1',shot:'3',phase:'fly',pos:[0,3,-20],dir:[0,0,1],len:0,radius:5,speed:2.5,power:.6,push:0,live:true,hue:null}

test('two separately built items share one ledger through scene.userData', async()=>{
 // 別々のビルド＝別々のモジュール。クエリを変えて同じファイルを 2 回読み込む
 const A=await import('../src/link/ki-link.mjs?charge'),B=await import('../src/link/ki-link.mjs?giant')
 assert.notEqual(A.writeKi,B.writeKi)
 const userData={}
 A.writeKi(A.kiLinkOf(userData),beam,10)
 B.writeKi(B.kiLinkOf(userData),ball,10)
 assert.ok(userData[KI_LINK_KEY].recs instanceof Map)
 const seenByGiant=B.readKi(B.kiLinkOf(userData),10.1,{notItem:'ki-giant-orb'})
 const seenByCharge=A.readKi(A.kiLinkOf(userData),10.1,{notItem:'ki-charge-orb'})
 assert.deepEqual(seenByGiant.map(r=>r.id),[beam.id])
 assert.deepEqual(seenByCharge.map(r=>r.id),[ball.id])
 assert.deepEqual(seenByGiant[0].pos,[0,1.4,0])
 assert.equal(seenByCharge[0].radius,5)
})

test('records are plain data, reused in place, and clamped', ()=>{
 const link=kiLinkOf({})
 const r1=writeKi(link,beam,1),pos=r1.pos
 const r2=writeKi(link,{...beam,pos:[1,2,3],power:4,push:-1,hue:undefined},2)
 assert.equal(r1,r2);assert.equal(r2.pos,pos)
 assert.deepEqual(r2.pos,[1,2,3]);assert.equal(r2.power,1);assert.equal(r2.push,0);assert.equal(r2.hue,null)
 assert.equal(writeKi(link,{...beam,force:4.5},3).force,4.5);assert.equal(writeKi(link,{...beam,force:-2},3).force,0)
 assert.equal(JSON.stringify(JSON.parse(JSON.stringify(r2))),JSON.stringify(r2))
 for(const v of Object.values(r2))assert.notEqual(typeof v,'function')
})

test('fresh, stale and filters', ()=>{
 const link=kiLinkOf({})
 writeKi(link,beam,0);writeKi(link,ball,0);writeKi(link,{...ball,id:'x',live:false},0)
 assert.equal(readKi(link,KI_FRESH_S*.9).length,3)
 assert.equal(readKi(link,0,{kind:'beam'}).length,1)
 assert.equal(readKi(link,0,{live:true}).length,2)
 assert.equal(readKi(link,KI_FRESH_S+.01).length,0)
 assert.equal(link.recs.size,3)
 readKi(link,KI_STALE_S+.01)
 assert.equal(link.recs.size,0)
})

test('drop one or a placement', ()=>{
 const link=kiLinkOf({})
 writeKi(link,beam,0);writeKi(link,{...beam,id:'ki-charge-orb:p1:1'},0);writeKi(link,ball,0)
 dropKi(link,beam.id);assert.equal(link.recs.size,2)
 dropKi(link,'ki-charge-orb:p1:',true);assert.deepEqual([...link.recs.keys()],[ball.id])
})

test('an unknown or older ledger shape is replaced', ()=>{
 const userData={[KI_LINK_KEY]:{v:0,recs:{}}}
 const link=kiLinkOf(userData)
 assert.equal(link.v,1);assert.ok(link.recs instanceof Map)
 assert.equal(kiLinkOf(userData),link)
})

test('beam tip', ()=>assert.deepEqual(beamTip(beam),[0,1.4,-8]))

test('the copy in ki-charge-orb is identical (when it sits next to this item)', ()=>{
 const here=fileURLToPath(new URL('../src/link/ki-link.mjs',import.meta.url))
 const there=fileURLToPath(new URL('../../ki-charge-orb/src/link/ki-link.mjs',import.meta.url))
 if(!existsSync(there))return
 assert.equal(readFileSync(there,'utf8'),readFileSync(here,'utf8'))
})
