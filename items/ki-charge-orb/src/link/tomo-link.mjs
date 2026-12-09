// tomo-link v1（正本：link-kit/src/tomo-link.mjs。各アイテムには同じ写しを置く）
//
// 同じ部屋のアイテムは、どれも同じ three.js のシーンに描かれる。そこで scene.userData に
// 帳簿を 1 つ置き、各アイテムが自分の記録を書き続け、相手の記録を読む。
// 帳簿は通信しない。書くのは「この端末の画面に今あるもの」だけで、同期は各アイテムが自分でする。
//
// 帳簿の中身はただのデータ（関数・three.js のオブジェクトを入れない）。
// 別々にビルドされたアイテムが、別々のこのファイルの写しで読み書きするため。
// 項目の追加は版を上げずにしてよい（読み手は知らない項目を無視する）。形を壊すときは LINK_KEY の版を上げる。
// 仕様：link-kit/docs/spec-v0.1.md

export const LINK_KEY='toMoLink:v1'
/** これより古い記録は「今はない」とみなす（s）。 */
export const LINK_FRESH_S=.6
/** これより古い記録は帳簿から消す（s）。 */
export const LINK_STALE_S=3

export const wallNow=()=>performance.now()/1000

/**
 * 記録。座標はワールド（m）。
 * @typedef {object} LinkRecord
 * @property {string} id         帳簿の中で一意：`${item}:${placement}:${slot}`
 * @property {'presence'|'field'} type
 * @property {string} item       書いたアイテムの名前
 * @property {string} placement  書いたアイテムの配置 ID
 * @property {number} seen       書いた時刻（wallNow()）
 * @property {number[]} pos      名乗り：今いる場所／場：円柱の底の中心
 * presence（名乗り）:
 * @property {string} [holder]   使っている人の userId（いなければ ''）
 * @property {string[]} [abides] 従う効果（例 ['nullify']）
 * @property {string} [state]    'idle' | 'active' | 'nullified'
 * field（場）:
 * @property {string} [effect]   'nullify'
 * @property {string} [shape]    'cylinder'
 * @property {number} [radius]
 * @property {number} [height]
 * @property {string} [by]       場を張った人の userId
 * @property {number} [since]    張った時刻（サーバ時計、ms）
 */

/** シーンの帳簿（無ければ作る）。帳簿は {v:1, recs:Map<string,LinkRecord>}。 */
export function linkOf(userData){
 let link=userData[LINK_KEY]
 if(!link||link.v!==1||!(link.recs instanceof Map)){link={v:1,recs:new Map()};userData[LINK_KEY]=link}
 return link
}

const vec3=(to,from)=>{to[0]=+from?.[0]||0;to[1]=+from?.[1]||0;to[2]=+from?.[2]||0;return to}
const str=(v)=>typeof v==='string'?v:''

/** 記録を書く（同じ id は上書き。配列は写すので、渡した配列を後で変えてもよい）。 */
export function writeRec(link,rec,seen=wallNow()){
 let r=link.recs.get(rec.id)
 if(!r){r={id:rec.id,pos:[0,0,0]};link.recs.set(rec.id,r)}
 r.type=rec.type==='field'?'field':'presence'
 r.item=str(rec.item);r.placement=str(rec.placement);r.seen=seen
 vec3(r.pos,rec.pos)
 if(r.type==='presence'){
  r.holder=str(rec.holder)
  r.abides=Array.isArray(rec.abides)?rec.abides.filter((a)=>typeof a==='string'):[]
  r.state=str(rec.state)||'idle'
 }else{
  r.effect=str(rec.effect);r.shape='cylinder'
  r.radius=Math.max(0,+rec.radius||0);r.height=Math.max(0,+rec.height||0)
  r.by=str(rec.by);r.since=Number.isFinite(rec.since)?+rec.since:0
 }
 return r
}

/** 記録を消す（id そのもの、または prefix で始まる id をまとめて）。 */
export function dropRec(link,idOrPrefix,prefix=false){
 if(!prefix){link.recs.delete(idOrPrefix);return}
 for(const id of [...link.recs.keys()])if(id.startsWith(idOrPrefix))link.recs.delete(id)
}

/**
 * 今ある記録を読む（古いものは帳簿から消す）。
 * opts: type（'presence'|'field'）、effect（場の効果）、notPlacement（この配置の記録を除く）
 */
export function readRecs(link,seen=wallNow(),opts={},out=[]){
 out.length=0
 for(const [id,r] of link.recs){
  const age=seen-r.seen
  if(age>LINK_STALE_S||age<-LINK_STALE_S){link.recs.delete(id);continue}
  if(age>LINK_FRESH_S)continue
  if(opts.type&&r.type!==opts.type)continue
  if(opts.effect&&r.effect!==opts.effect)continue
  if(opts.notPlacement&&r.placement===opts.notPlacement)continue
  out.push(r)
 }
 return out
}

/** 位置 pos が場 r の中か（円柱：底から height まで、軸から radius まで）。 */
export function inField(r,pos){
 const dy=pos[1]-r.pos[1]
 if(dy<0||dy>r.height)return false
 const dx=pos[0]-r.pos[0],dz=pos[2]-r.pos[2]
 return dx*dx+dz*dz<=r.radius*r.radius
}

const tmp=[]
/** 位置 pos に掛かっている、効果 effect の場の一覧。 */
export function fieldsAt(link,pos,effect,seen=wallNow(),out=[]){
 out.length=0
 for(const r of readRecs(link,seen,{type:'field',effect},tmp))if(inField(r,pos))out.push(r)
 return out
}

const one=[]
/** 位置 pos が不活性の場の中か。 */
export function isNullified(link,pos,seen=wallNow()){
 return fieldsAt(link,pos,'nullify',seen,one).length>0
}

/**
 * 線分 a→b が、不活性の場に入る最初の点（入らなければ null）。
 * 飛んでいる玉が 1 コマで境界をまたいだとき、境界のところで消すために使う。
 * 円柱の側面だけを見る（上下の面からの出入りは、次のコマの isNullified で拾う）。
 */
export function entersNullify(link,a,b,seen=wallNow(),out=[0,0,0]){
 let best=Infinity
 for(const r of readRecs(link,seen,{type:'field',effect:'nullify'},tmp)){
  if(inField(r,a))continue
  const ax=a[0]-r.pos[0],az=a[2]-r.pos[2],dx=b[0]-a[0],dz=b[2]-a[2]
  const A=dx*dx+dz*dz;if(A<1e-12)continue
  const B=2*(ax*dx+az*dz),C=ax*ax+az*az-r.radius*r.radius
  const D=B*B-4*A*C;if(D<0)continue
  const t=(-B-Math.sqrt(D))/(2*A)
  if(t<0||t>1||t>=best)continue
  const y=a[1]+(b[1]-a[1])*t-r.pos[1]
  if(y<0||y>r.height)continue
  best=t
 }
 if(best===Infinity)return null
 out[0]=a[0]+(b[0]-a[0])*best;out[1]=a[1]+(b[1]-a[1])*best;out[2]=a[2]+(b[2]-a[2])*best
 return out
}
