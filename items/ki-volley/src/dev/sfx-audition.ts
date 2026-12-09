// Sound check page (sfx.html, development only): the item's sounds (public/) in the scenes of play, through the item's
// own VolleyAudio, called the way Item.tsx calls it (keep the two in step). v8 (2026-12-09) chose set B here among the
// v5 sounds and candidates B / C (scripts/make-sfx-v8.py writes the candidates to output/sfx-cand/).
import {PerspectiveCamera} from 'three'
import {VolleyAudio} from '../audio/volley-audio'

const cam=new PerspectiveCamera()
type V3=[number,number,number]
const HAND:{left:V3;right:V3}={left:[-.2,-.3,-.4],right:[.2,-.3,-.4]}
const FOE:{left:V3;right:V3}={left:[-.18,-.2,-6],right:[.18,-.2,-6]}

interface Shot{hand:'left'|'right';grade:'good'|'just';tier:number;power:number;finish?:boolean}
/** The same calls as Item.tsx makes for a shot. */
function playShot(a:VolleyAudio,s:Shot,at:{left:V3;right:V3},mine:boolean){
 const side=s.hand==='left'?.97:1.03,o=s.finish?mid(at):at[s.hand]
 a.play(s.finish?'finish':s.grade==='just'?'just':'shot',o,s.finish?1:.5+.3*s.power,s.finish?1:side*(1+.02*(s.tier-1)),mine)
}
const mid=(at:{left:V3;right:V3}):V3=>[(at.left[0]+at.right[0])/2,(at.left[1]+at.right[1])/2,(at.left[2]+at.right[2])/2]
const TIER=[{iv:.34,power:1},{iv:.27,power:1.12},{iv:.21,power:1.25},{iv:.16,power:1.4}]

/** A whole volley: 4 good shots, then justs that raise the tier every 4, then the two-handed finish. */
function rally(a:VolleyAudio,at:{left:V3;right:V3},mine:boolean){
 let t=0,hand:'left'|'right'='left',tier=1
 const at_=(ms:number,f:()=>void)=>setTimeout(f,ms)
 for(let i=0;i<4;i++){const s:Shot={hand,grade:'good',tier:1,power:.75};at_(t*1000,()=>playShot(a,s,at,mine));t+=.34;hand=hand==='left'?'right':'left'}
 for(let i=0;i<18;i++){
  const nt=Math.min(4,1+Math.floor(i/4))
  if(nt>tier){tier=nt;const k=tier;at_(t*1000,()=>a.play(k>=4?'tierMax':'tier',mid(at),k>=4?.85:.55,.92+.06*k,mine))}
  const s:Shot={hand,grade:'just',tier,power:TIER[tier-1].power}
  at_(t*1000,()=>playShot(a,s,at,mine));t+=TIER[tier-1].iv;hand=hand==='left'?'right':'left'
 }
 t+=.15;at_(t*1000,()=>playShot(a,{hand:'left',grade:'just',tier:4,power:1.4,finish:true},at,mine))
}
function clash(a:VolleyAudio){
 const p:V3=[0,-.1,-3.5]
 for(let i=0;i<14;i++)setTimeout(()=>a.play('clash',p,.3+.25*(.8+.5*((i*7)%5)/5),.92+.16*((i*7)%11)/11),i*170)
 setTimeout(()=>a.play('finish',p,1,.82),14*170+120)
}

const cols=document.getElementById('cols')!,all:VolleyAudio[]=[]
{
 const a=new VolleyAudio('/');all.push(a)
 const sec=document.createElement('section')
 sec.innerHTML='<h2>いまの音（v8）</h2><p>重く太い「ドン・ボッ」。弾ごとに 3 種類を順に鳴らす。音階なし。</p>'
 const btn=(label:string,f:()=>void,big=false)=>{const b=document.createElement('button');b.textContent=label;if(big)b.className='big';b.onclick=()=>{a.unlock();a.listen(cam);setTimeout(f,60)};sec.appendChild(b)}
 btn('連射（自分の手元）',()=>rally(a,HAND,true),true)
 btn('連射（6 m 先の相手）',()=>rally(a,FOE,false))
 btn('弾 1 発（グッド）',()=>playShot(a,{hand:'right',grade:'good',tier:1,power:.75},HAND,true))
 btn('ジャスト 6 連',()=>{for(let i=0;i<6;i++)setTimeout(()=>playShot(a,{hand:i%2?'right':'left',grade:'just',tier:2,power:1.12},HAND,true),i*270)})
 btn('締めの一発',()=>playShot(a,{hand:'left',grade:'just',tier:4,power:1.4,finish:true},HAND,true))
 btn('撃ちあい（ぶつかり点 3.5 m 先）',()=>clash(a))
 cols.appendChild(sec)
}
;(window as any).__sfx={ready:true,sets:all}
