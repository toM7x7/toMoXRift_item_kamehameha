// ki-link v1：気の技（光線・玉）を、別のアイテムどうしで見せ合うための目印。
//
// 同じ部屋のアイテムは、どれも同じ three.js のシーンに描かれる。そこで scene.userData に
// 1 つの帳簿を置き、各アイテムが「今出している技」を毎フレーム書き、相手の技を読む。
// 同期（通信）は各アイテムが自分の通り道でする。ここに書くのは、この端末の画面に今あるものだけ。
//
// 正本：link-kit/src/ki-link.mjs（2026-12-10 に ki-giant-orb から移した）。各アイテムの src/link/ に同じ写しを置く（link-kit/tools/kit.mjs sync）。
// 帳簿の中身はただのデータ（関数を入れない）：別々にビルドされたアイテムが、別々のこのファイルで読み書きするため。
// 形を変えるときは KI_LINK_KEY の版を上げる（v1 の読み手を壊さない）。

export const KI_LINK_KEY='xriftKiLink:v1'
/** これより古い記録は「今はない」とみなす（s）。書き手は毎フレーム書く。 */
export const KI_FRESH_S=.3
/** これより古い記録は帳簿から消す（s）。 */
export const KI_STALE_S=2

/**
 * 1 つの技の記録。座標はワールド（m）。
 * @typedef {object} KiRecord
 * @property {string} id        帳簿の中で一意：`${item}:${placement}:${slot}`
 * @property {string} item      書いたアイテム：'ki-charge-orb' | 'ki-giant-orb' | …
 * @property {'beam'|'ball'} kind
 * @property {string} owner     撃った人の userId
 * @property {string} placement 書いたアイテムの配置 ID
 * @property {string} shot      この 1 発の ID（撃ちはじめの時刻など。同じ人の次の 1 発と区別する）
 * @property {string} phase     'charge'（溜め中）| 'fly'（飛んでいる玉）| 'beam'（出ている光線）
 * @property {number[]} pos     光線：撃ち出す点／玉：中心
 * @property {number[]} dir     単位ベクトル。光線：向き／玉：進む向き（止まっていれば 0,0,0）
 * @property {number} len       光線：撃ち出す点から先端まで（m）／玉：0
 * @property {number} radius    光線の太さ（半径）／玉の半径（m）
 * @property {number} speed     玉の速さ（m/s）／光線の先端が伸びる速さ
 * @property {number} power     その技の今の強さ 0〜1（大きさ・溜め。各アイテムが自分の物差しで）
 * @property {number} push      持ち主が今押している強さ 0〜1（連打・押しこみ）
 * @property {number} force     押し合いの力（共通の物差し：かめはめはの段 1〜3 ＋ 連打 1 回/秒ごとに 0.5。上限なし、0 以上）
 * @property {boolean} live     今ぶつかれる（消えかけ・不発・爆発後は false）
 * @property {number|null} hue  気の色相（度）。決まっていなければ null
 * @property {string} by        玉：止めている光線の持ち主の userId（止められていなければ ''）
 * @property {number[]} at      玉：止めている光線が玉に入る点（光線の先端はここまで）
 * @property {string} res       玉：押し合いの決着。''（まだ）| 'ball'（玉の勝ち：by の光線は切れる）| 'beam'（光線の勝ち：玉は飛ばされ、光線は追う）| 'draw'（光線も切れる）
 * @property {number} seen      書いた時刻（performance.now()/1000。同じページなら全アイテム共通）
 */

/** 押し合いの決着（res）の値。 */
export const KI_RESULTS=['ball','beam','draw']

export const wallNow=()=>performance.now()/1000

/** シーンの帳簿（無ければ作る）。帳簿は {v:1, recs:Map<string,KiRecord>}。 */
export function kiLinkOf(userData){
 let link=userData[KI_LINK_KEY]
 if(!link||link.v!==1||!(link.recs instanceof Map)){link={v:1,recs:new Map()};userData[KI_LINK_KEY]=link}
 return link
}

const copy3=(to,from)=>{to[0]=+from[0]||0;to[1]=+from[1]||0;to[2]=+from[2]||0;return to}

/** 記録を書く（同じ id は上書き。配列は使い回すので、渡した配列を後で変えてもよい）。 */
export function writeKi(link,rec,seen=wallNow()){
 let r=link.recs.get(rec.id)
 if(!r){r={id:rec.id,pos:[0,0,0],dir:[0,0,0],at:[0,0,0]};link.recs.set(rec.id,r)}
 r.item=String(rec.item);r.kind=rec.kind==='beam'?'beam':'ball';r.owner=String(rec.owner??'');r.placement=String(rec.placement??'')
 r.shot=String(rec.shot??'');r.phase=String(rec.phase??'')
 copy3(r.pos,rec.pos);copy3(r.dir,rec.dir??[0,0,0])
 r.len=Math.max(0,+rec.len||0);r.radius=Math.max(0,+rec.radius||0);r.speed=Math.max(0,+rec.speed||0)
 r.power=Math.min(1,Math.max(0,+rec.power||0));r.push=Math.min(1,Math.max(0,+rec.push||0));r.force=Math.max(0,+rec.force||0)
 r.live=!!rec.live;r.hue=Number.isFinite(rec.hue)?+rec.hue:null;r.seen=seen
 r.by=typeof rec.by==='string'?rec.by:'';copy3(r.at,rec.by&&rec.at?rec.at:[0,0,0])
 r.res=r.by&&KI_RESULTS.includes(rec.res)?rec.res:''
 return r
}

/** 記録を消す（id そのもの、または prefix で始まる id をまとめて）。 */
export function dropKi(link,idOrPrefix,prefix=false){
 if(!prefix){link.recs.delete(idOrPrefix);return}
 for(const id of [...link.recs.keys()])if(id.startsWith(idOrPrefix))link.recs.delete(id)
}

/**
 * 今ある記録を読む（古いものは帳簿から消す）。
 * opts: kind（'beam'|'ball'）、notItem（このアイテムの記録を除く）、live（ぶつかれるものだけ）
 */
export function readKi(link,seen=wallNow(),opts={},out=[]){
 out.length=0
 for(const [id,r] of link.recs){
  const age=seen-r.seen
  if(age>KI_STALE_S||age<-KI_STALE_S){link.recs.delete(id);continue}
  if(age>KI_FRESH_S)continue
  if(opts.kind&&r.kind!==opts.kind)continue
  if(opts.notItem&&r.item===opts.notItem)continue
  if(opts.live&&!r.live)continue
  out.push(r)
 }
 return out
}

/** 光線の先端（pos + dir·len）。 */
export function beamTip(r,out=[0,0,0]){
 out[0]=r.pos[0]+r.dir[0]*r.len;out[1]=r.pos[1]+r.dir[1]*r.len;out[2]=r.pos[2]+r.dir[2]*r.len
 return out
}
