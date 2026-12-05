# 依頼：指先の大玉（仮）の「一押し」の見た目 `src/vfx/push-vfx.ts`

XRift（WebXR、three.js 0.183）のアイテム「指先の大玉（仮）」。放った巨大な玉（半径 0.1〜10 m）を、両手のひらを前に突き出して「使う」の連打で押しこむ。今は押しても見た目の変化が乏しく、連打の手応えがない。**押した 1 回ごとに「効いた！」と分かる見た目**を、新しい独立のモジュールとして作ってほしい（既存の玉の見た目 `giant-vfx.ts` には手を入れない）。

参考に、既存の見た目モジュール `src/vfx/giant-vfx.ts`（同じアイテム、玉と爆発）を貼る。シェーダーの流儀（加算合成・depthWrite:false・toneMapped:false・照明なし・インスタンス描画・`begin`/`end`/`warmables`・プール・毎フレーム確保なし・VR の両目で正しい向き）と、色（PALETTE：芯 `#fff3c0`、表面 `#ff7a1a`、ふち `#ff2d10`、外の光 `#ff4a12`）を合わせて。

## 公開する形（この通り）

```ts
import type {Camera,Group,Object3D,Vector3} from 'three'
export interface PushVfx{
  root:Group
  begin(time:number,camera:Camera):void
  /**
   * 気の波：一押しの瞬間、from（両手のひらの間）から to（玉の表面の、押す人側の点）へ走る光の塊。
   * age は押してからの秒。0〜0.14 で from→to を走り（出だしが速い）、着いたら 0.12 秒で弾けて消える。
   * width は塊の太さ（m、0.25〜1.2）。power 0..1 は連打の速さ（速いほど明るく太く白い）。同時に最大 12。
   */
  wave(from:Vector3,to:Vector3,width:number,age:number,power:number):void
  /** 手元の閃光：押した瞬間、両手の間に。カメラ向きの板。0〜0.2 秒。size は半径（m）。同時に最大 8 */
  palm(pos:Vector3,size:number,age:number,power:number):void
  /**
   * 玉の表面の波紋：波が当たった点（hit、玉の表面）から、玉の表面に沿って広がる光の輪。
   * center と radius は玉。age 0〜0.45 秒で、当たった点のまわりの角度 0→60° まで広がって消える。
   * 輪は玉の表面よりわずかに外（radius×1.01）に、玉の形に沿って描く（球面の帯）。同時に最大 8
   */
  dent(center:Vector3,radius:number,hit:Vector3,age:number,power:number):void
  end():void
  dispose():void
  warmables:Object3D[]
}
export function createPushVfx():PushVfx
```

## 見た目の中身

- **wave**：細長いカメラ向きの板（from→to の線分に沿う、太さ width）。頭（進んでいる先）が明るい白〜黄の塊で、後ろへ橙の尾が伸びて消える。塊は少し揺らぐノイズの炎。power が高いほど、太く白く明るい。距離は 1〜30 m になる（大玉は遠い）。
- **palm**：短い星形の閃光（4〜6 本の光条）＋芯。power で大きく。
- **dent**：玉の表面に沿った光の輪（球面上の小円）。当たった点を中心に角度で広がる。輪の内側は少し白く光る（押されてへこんだ所が熱い感じ）。実装は「玉と同じ中心の球（半径×1.01）を描き、フラグメントで当たった点からの角度を出して、輪の範囲だけ光らせる、ほかは discard」でよい。球のジオメトリは 32×24 程度。表側（FrontSide）だけ。

## 守ること

- 毎フレームの関数で three のオブジェクト・配列を作らない。全部のメッシュは作るときに作り、`warmables` に入れる。`frustumCulled=false`、`raycast=()=>{}`。
- 描画の回数は 3 回まで（wave・palm・dent をそれぞれインスタンス描画で 1 回）。
- tsc strict で通ること。
