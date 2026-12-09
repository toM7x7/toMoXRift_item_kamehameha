# toMoXRift 気弾・エネルギー系アイテム

[XRift](https://xrift.net) のアイテムのうち、気を溜めて放つ・光線・気弾などのエネルギー系をまとめる場所です。

| アイテム | フォルダー | 中身 |
|---|---|---|
| チャージ気功波 | [items/ki-charge-orb](items/ki-charge-orb) | 手のひらの気の玉。「使う」を押し続けて溜め、離すと両手で光線を放つ。放ったあとも連打で光線が太く長くなる。向かい合った光線は押し合いになり、勝ち負けは色でなく太さと形で見える。光の色は撃つ人のアバターから拾う |
| 連弾気弾（仮） | [items/ki-volley](items/ki-volley) | 左右の手で交互に気弾を連射する。待っている手の玉に光の輪が重なった瞬間に撃つと「ジャスト」。締めの一発つき。向かい合って撃ちあうと弾がぶつかった所で押しあいになり、チャージ気功波の光線や指天の大玉とも押しあえる |
| 指天の大玉 | [items/ki-giant-orb](items/ki-giant-orb) | 人差し指を天に立てて溜めると、頭上の玉が育つ（満タンで直径 20 m）。指を振り下ろして放ち、「使う」の連打で両手で押しこむ。地面にめり込んで大爆発。チャージ気功波の光線を受けると押し合いになる |

各アイテムは単独で動きます。中のフォルダーで `npm ci` → `npm run dev`（開発ページ）／`npm run build`。
仕様と設計の記録は各アイテムの `docs/` にあります。

## 使い回せる仕組み

### チャージ気功波（`items/ki-charge-orb`）

- `src/orb/` 溜め・光線・撃ちあいの決まり（three.js に頼らない純粋な処理。`npm test` で試験）
- `src/vfx/` 玉・光線・衝突点の見た目（シェーダー）
- `src/orb/thrust.mjs` VR で両手を前へ突き出す動きを「押す」1 回として数える
- 連打・押しあいの仕様は `docs/spec-beam-v3.md`
- `src/avatar-color.ts` アバターのテクスチャから色を拾う（XRift のアバター最適化のアトラス材質に対応）
- `src/pose-lib/` 全身ポーズ（[xrift-avatar-pose-control](https://github.com/toM7x7/xrift-avatar-pose-control) の写し。出どころは `SOURCE.json`。3 つのアイテムに同じ写しが入っている）

### 連弾気弾（`items/ki-volley`）

- `src/volley/` 交互の連射・ジャストの判定・弾の飛び方・送受信（純粋な処理、`npm test`）
- `src/volley/clash.mjs` 撃ちあい：連射どうしのぶつかり点の押しあいと、チャージ気功波の光線との押しあい（決めるのは連射した人の画面）。連射の流れを ki-link に光線として書くので、指天の大玉はそれを光線と同じように止めて押しあう
- `src/volley-bridge.ts` 左右の手を交互に突き出す全身ポーズを、撃つ人のアバターに当てる
- `src/audio/` 効果音（`public/se-*`）を鳴らす。弾・ジャスト・ぶつかり・締めは層を重ねたステレオを `scripts/make-sfx-v8.py` で作り、3 種類を順に鳴らす。部屋の響きとコンプレッサーつき。確認ページは開発サーバーの `/sfx.html`

### 指天の大玉（`items/ki-giant-orb`）

- `src/giant/` 溜めの段と大きさ・放つ・連打で押す・めり込みと爆発・送受信（純粋な処理、`npm test`）
- `src/giant-bridge.ts` 指先の骨の先を測って玉を乗せる（人差し指を立てる指の形もここから）
- `src/vfx/giant-vfx.ts` 太陽のような玉・吸いこむ筋・爆発（半球・衝撃波・光の柱）
- `src/vfx/push-vfx.ts` 一押しの手応え（手元の閃光・気の波・玉の表面の波紋）
- `src/audio/giant-audio.ts` うなり・とどろき・押す音・爆発を合成（爆発は音の速さで遅れて届く）
- `src/link/ki-link.mjs` シーン上の目印で、チャージ気功波の光線と互いの玉・光線を読む（3 つのアイテムに同じ写し）
- `src/giant/clash.mjs` 光線との押し合い・勝ち負け・6 秒の引き分け（`npm test`）、`src/vfx/clash-vfx.ts` ぶつかる所の見た目

## このリポジトリの更新

正本は作者の作業場所にあり、ここは写しです。`node tools/sync-from-workspace.mjs` で写します（VRM などは写さず止まります）。

## ライセンス

MIT（[LICENSE](LICENSE)）。チャージ気功波の効果音は Freesound の CC0 素材です（`items/ki-charge-orb/docs/sfx.md`）。連弾気弾の効果音は、合成した音にチャージ気功波と同じ CC0 素材を重ねて作っています（`items/ki-volley/docs/sfx.md`）。指天の大玉の効果音はコードで合成しています。
