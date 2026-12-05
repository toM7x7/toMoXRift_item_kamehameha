# 依頼：指先の大玉（仮）の効果音 `src/audio/giant-audio.ts`

XRift（WebXR、three.js 0.183）のアイテム「指先の大玉（仮）」の効果音です。遊び：片手を頭上に上げ、指先の玉に気を溜める（溜めるほど大きく、最大で直径 20 m）→ 離して放つ → 「使う」の連打で玉を押しこむ → 玉が地面にめり込んで大爆発。音のファイルは使わず、全部その場で合成します。

参考に、同じ作りの既存の音モジュール（`ki-volley/src/audio/volley-audio.ts`：最初の操作で AudioContext を作り、短い音を合成した AudioBuffer を Panner で位置から鳴らす）を貼ります。流儀（決まった乱数、`unlock` / `listen` / `play`、`report`、HRTF の Panner、同時に鳴る数の上限）は合わせてください。

## 公開する形（この通り）

```ts
import type {Camera} from 'three'
type Vec={x:number;y:number;z:number}|ArrayLike<number>
export type GiantSound='stage2'|'stage3'|'beat'|'throw'|'push'|'fizzle'|'sinkStart'|'boom'
export class GiantAudio{
  /** 最初のユーザー操作のとき（使う・おまかせ）。ここで AudioContext と全部の音の合成をする */
  unlock():void
  /** 毎フレーム 1 回。カメラが耳 */
  listen(camera:Camera):void
  /** 毎フレームの始め（ループの「今フレーム呼ばれたか」の印をリセット） */
  begin():void
  /** 溜めのうなり（人ごとにループ 1 本）。溜めている間、毎フレーム呼ぶ。heat 0..3、beat 0..1（満タン後の鼓動） */
  charge(id:string,pos:Vec,heat:number,beat:number):void
  /** 飛んでいる玉のとどろき（玉ごとにループ 1 本）。毎フレーム呼ぶ。size 0..1（満タン=1）、speed m/s、sink 0..1（めり込み） */
  roll(id:string,pos:Vec,size:number,speed:number,sink:number):void
  /** 一発の音。size 0..1 で低く大きく。rate は再生の速さ（音の高さのゆらぎに使う） */
  play(kind:GiantSound,pos:Vec,opts?:{size?:number;gain?:number;rate?:number}):boolean
  /** 毎フレームの終わり：このフレームに呼ばれなかったループは 0.25 秒で消して止める */
  end():void
  report():Record<string,unknown>
  dispose():void
}
```

## 音の中身（大事なのは「重さ」と「押した手応え」）

ループ（`charge` / `roll`）は、継ぎ目のない 2〜4 秒の合成バッファを `loop=true` で鳴らし、GainNode・BiquadFilter（lowpass）・playbackRate を毎フレーム `setTargetAtTime` でなめらかに動かす。人・玉ごとに Panner 1 個。

- **charge（溜めのうなり）**：低い持続音（基音 55 Hz 前後のこぎり波を低域だけ通したもの＋5 度上を少し）＋気が渦巻く「ざわざわ」（帯域を通したノイズがゆっくり揺れる）。heat が上がるほど、音量・フィルターの開き・再生の速さ（0.8→1.25）が上がる。満タン（heat 3）では、beat の山で一瞬ふくらむ。
- **roll（飛ぶ玉のとどろき）**：深いゴォォという低いノイズ（ブラウンノイズを 120 Hz 以下に）。size が大きいほど低く大きい。speed で音量が上がる。sink>0 では、地面がきしむ「ゴリゴリ」（低いノイズを 8〜15 Hz で振幅変調）が混ざる。
- **stage2 / stage3**：段が上がった瞬間。下から持ち上がる「ヴォン」＋電気のパチパチ。stage3 はより低く長く派手（0.8 秒）。
- **beat**：満タン後の鼓動。低い「ドクン」（2 打ち、40 Hz 前後、0.35 秒）。
- **throw**：放つ瞬間。大きな空気を押し出す「ブォォン」（0.6 秒、低いノイズのスイープ）。
- **push**：連打の 1 押し。**一番大事**。短く芯のある「ドッ」：キック（75→42 Hz を 0.16 秒で下げるサイン波、立ち上がり 2 ms）＋手のひらが気を打つ乾いた「パン」（短いノイズ、4 ms）＋玉が押されてうなる低い「グッ」（ローパスノイズ 0.12 秒）。連打で何十回も鳴るので、うるさくならず気持ちいい音量と長さにする。rate で ±6% 高さが変わる（こちらで毎回ゆらす）。size が大きいほど低く重い。
- **fizzle**：不発。小さな「ぷすっ」と煙の抜ける音（0.4 秒）。
- **sinkStart**：玉が地面に触れた瞬間。重い「ズン」＋砕ける音（0.9 秒）。
- **boom**：大爆発。**派手に**。最初の破裂（強い低音の打撃＋広い帯域のノイズの炸裂）→ 3〜4 秒の轟きの尾（ブラウンノイズがゆっくり減衰、ときどき遠雷のようなうねり）。size で長さと低さが変わる（size 1 で 4.5 秒）。遠くの人にも聞こえるよう、boom だけ Panner の refDistance を大きく（10 m）、rolloffFactor を小さく（0.6）。さらに音の速さ（340 m/s）で耳までの距離ぶん遅らせて鳴らす（雷のように光が先、音が後）。

## 守ること

- 音は最初の `unlock` で全部合成して AudioBuffer にする（合成は合計 0.3 秒以内に終わる長さに）。毎フレームの関数では Node を作らない（`play` だけは一発ごとに BufferSource / Gain / Panner を作ってよい、終わったら disconnect）。
- 同時に鳴る一発の音は 32 まで（超えたら鳴らさない）。push が速く連打されたら、前の push の尾を待たずに重なってよい。
- 全体の音量（master）は 0.8。最後に DynamicsCompressor を通してクリップを防ぐ。
- `unlock` 前・`AudioContext` がないときは、全部何もしない（エラーにしない）。
- tsc strict で通ること。

## 確かめ方（こちらでやる）
開発ページで鳴らして聞く。`report()` に unlocked・buffers の数・鳴っている数・ループの数を入れて。
