# 指示書：土と煙のエフェクトを新しく作る（src/vfx/earth-vfx.ts）

## 背景

XRift（WebXR の集まり場）のアイテム「指先の大玉」です。

- 指先に紫のエネルギー玉を溜める（最大で直径 20 m）→ 放つ → 地面に触れたら大爆発する。
- 玉と爆発の光は、加算合成の紫です（src/vfx/giant-vfx.ts、別の人が作り直し中）。
- 足りないのは、重さを伝える**土と煙**です。加算の光だけでは、明るいワールドで白く飛びます。そのうえ、爆発がドームとともに消えると何も残りません。

そこで、**ふつうの不透明度合成（NormalBlending）の暗い煙・破片・焦げ跡**を受けもつ新しい部品を作ります。
書き方の手本は、同じアイテムの `src/vfx/press-vfx.ts` です（インスタンス描画の板、属性に書いて end() で送る）。

three.js 0.183、WebGL2、`ShaderMaterial`。光源・テクスチャー・レンダーターゲットは使いません。

## 作るもの

```ts
export interface EarthVfx {
  root: Group
  warmables: Object3D[]
  begin(time: number, camera: Camera): void
  /** 爆発の煙と破片。pos＝爆発の位置、radius＝爆発の半径（2〜19 m）、groundY＝地面の高さ、age 0..8 s。同時 4 */
  blast(pos: Vector3, radius: number, groundY: number, age: number, seed: number): void
  /** 溜めの小石：足元のまわりから浮かぶ。radius＝広がり（1〜3 m）、strength 0..1。同時 4 */
  pebbles(feet: Vector3, radius: number, strength: number, seed: number): void
  /** 焦げ跡（地面）。radius＝爆発の半径、age 0..30 s。同時 6 */
  scorch(pos: Vector3, radius: number, age: number, seed: number): void
  /** 2 = PC 高（初期値）、1 = PC 標準、0 = VR・スマホ */
  setQuality(level: 0 | 1 | 2): void
  end(): void
  dispose(): void
}
export function createEarthVfx(): EarthVfx
```

### blast：きのこ雲・土の輪・破片

- **立ちのぼる柱**：煙のかたまり 14 個。地面から高さ 2.5×radius まで、0〜4 秒で昇る。
- **かさ**：18 個。柱の上で、外へ巻きこむ輪（ドーナツの断面の向きに回りながら広がる）。
- **地をはう土の輪**：20 個。地面に沿って 2.4×radius まで外へ広がる。低く、横に長い。
- **煙の見た目**：
  - カメラを向く柔らかい丸。縁は noise3 でちぎれる（1 画素 2 回まで）。
  - 光源なしの見せかけの陰影：上は明るい青灰（#8a90a8 くらい）、下は暗い（#2a2430 くらい）。
  - 最初の 2.5 秒は、下側と中心近くが紫（#9c46ff くらい）に照らされ、だんだん消える。
  - 時間とともに大きくなる。3.5〜8 秒で薄れて消える。
- **破片（岩のかけら）**：24 個。
  - 0〜0.1 秒に上と外へ飛び出す弾道。重力は radius の平方根で強める（大きい爆発ほど高く遠く、見た目の時間は長すぎない）。
  - 地面（groundY）に落ちたら止まる。4〜8 秒で消える。
  - 形：5〜7 角の角ばった板（ハッシュで形を決める）。こげ茶〜灰色で、上側を少し明るく。最初の 1 秒は縁が紫に焼けて光る。
  - 回転しながら飛ぶ。
- 爆発の位置 pos が壁（地面より高い所）でも、煙は pos から、破片は groundY へ落ちる。

### pebbles：溜めの小石

- 12 個。足元のまわり（radius の 0.4〜1 倍の輪の中）から、strength に応じて 0〜1.5 m 浮かぶ。
- ゆっくり上下に揺れ、回る。時間で決まる動きにする（CPU に状態を持たない）。
- 暗い灰色で、下側の縁が紫に照らされる。大きさは 3〜12 cm。

### scorch：焦げ跡

- 地面（pos.y + 0.02）に水平な板。半径 1.1×radius。
- 中心は黒く焦げる（不透明度 0.75 くらい）。外へ向かう放射状の筋と、ちぎれた縁。
- 最初の 4 秒は、ひびの中が紫に熱く光り（明るく）、だんだん冷める。20〜30 秒で消える。
- 地面とのちらつきを防ぐ：polygonOffset（factor −2、units −2）。

## 中身の決まり（重くしない）

- **描く回数は 3 つ**（blast・pebbles・scorch のメッシュ 1 つずつ）。使わないものは visible=false にする。
- 板のまとめ方は press-vfx.ts と同じ考え。1 つの「技」を 1 インスタンスにし、その中に部品番号 `part` の板を並べる。
- 動きはすべて頂点シェーダーで、時刻（age）とハッシュから計算する。CPU で 1 粒ずつ動かさない。
- 毎フレームの new は禁止。
- 材質：
  - transparent、depthWrite: false、NormalBlending、toneMapped: false、forceSinglePass。
  - renderOrder は scorch 0、pebbles 3、blast 6（煙は光の後に描いて、光を少し隠す）。
- 画質の段：uniform `uQuality` で数を間引く。上限を超えた番号の板は、頂点を 1 点につぶす。
  - 目安（level 0 / 1 / 2）：
    - 煙：柱 7 / 10 / 14、かさ 9 / 13 / 18、土の輪 10 / 14 / 20
    - 破片：10 / 16 / 24
    - 小石：6 / 9 / 12
- 不透明度が 0.004 未満なら discard する。
- 明るい昼のワールドでも、暗い煙として読めること。夜のワールドで真っ黒の穴にならないこと（下からの紫の照り返しと、上の青灰で形が読める）。
- GLSL の予約語を変数名にしない（patch, sample, filter, input, output, active, common, partition, resource など）。
- 全メッシュを warmables に入れる（置いた時点でシェーダーを準備する）。frustumCulled は false、raycast は無効にする（press-vfx と同じ）。

## 返すもの

`src/vfx/earth-vfx.ts` の全文。
