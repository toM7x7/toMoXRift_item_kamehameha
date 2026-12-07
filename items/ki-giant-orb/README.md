# 指先の大玉（仮）

人差し指を天に立てて気を溜めると、指先の玉が頭上でどんどん大きくなる XRift アイテム（満タンで直径 20 m）。離すと指を振り下ろして放ち、放った後は「使う」の連打で両手で押しこむ。玉は狙いの上まで進み、地面にめり込んで大爆発する。チャージ気功波（items/ki-charge-orb）と連弾気弾（items/ki-volley）の、持つ・使う・同期・全身ポーズの仕組みが土台。企画は [../ki-charge-orb/docs/plan-finger-orb.md](../ki-charge-orb/docs/plan-finger-orb.md)、PoC の設計は [docs/design.md](docs/design.md)。

- dev：`npm run dev`（5351）。`/?lab` が検証ラボ（`?vrm=<手元VRM の絶対パス>`・`?vrm2=` で姿勢を確かめる。木の人形は骨が足りず姿勢は出ない）。非表示の画面でも `__giant.step(dt, n)` でコマを進められる。
- 検査：`npm test`（溜め・飛び方・連打・合図）、`npm run build`、`npx @xrift/cli@latest check item`。
- 姿勢：`node scripts/build-pose.mjs` が `src/pose/giant.v1.json` を書く（かぎ：hold・raise・raiseBig・wind・throw・push・shove）。
- 見た目：`src/vfx/giant-vfx.ts`（玉・弾け・足元のオーラ・爆発）。Codex に `briefs/vfx.md` で書いてもらい、明るさと黒点の形をこちらで調整した（`scripts/codex-run.py`）。一押しの手応えは `src/vfx/push-vfx.ts`（手元の閃光・気の波・玉の表面の波紋、`briefs/push-vfx.md`）。
- 音：`src/audio/giant-audio.ts`（全部その場で合成、最初の「使う」で 11 本を約 0.14 秒で作る。`briefs/audio.md`）。
- サムネイル：`node scripts/thumb.mjs --save`（ラボの実写、木の人形。値はスクリプトの先頭）。
- 確かめた SDK：`@xrift/world-components` 0.64（手元）／本番 0.74（2026-12-06）。持つ・使う・視点の約束は 0.74 まで変わっていない（2026-12-03 の公式読み）。

## 状態

v3 アップロード済み（2026-12-06、アイテム ID `d40b2a7f-27f4-499e-ab52-d10aacbcad63`、v1 `dcdfd9f91291` → v2 `450db0b8a629` → v3 `ae032267d2a8` → v4 `ba47ab700bc7` → v5 `532166d066df` → v6 `3962debae339`、名前は仮）。v6：小さい玉は速い気弾・大玉は重い（S1）、押しこみの手応え（つぶれ・圧の輪・うなり、P1）、エフェクトの作り込み（にじむ光・外へ跳ねる稲妻・尾・火の粉・地面の光だまり・浮かぶ小石・きのこ雲・破片・焦げ跡、画質の段 0〜2）。測った重さは docs/plan-v5.md §7。v5：下の地面に当たらない件を修正（物理の当たり＋自前シェーダーの面も地面として測る・縁を越える弧）。次の計画は docs/plan-v5.md。v4：行き先は放つ瞬間に決めてまっすぐ（左右は視線、距離はゲームとして強制）・ぶつかったら即爆発・「使う」を押し続けて押しこむ（地割れと土煙、気の波はなし）・紫の玉に白い稲妻（docs/plan-v2.md §7）。v2 は本番の録画からの直し（視線の先の本物の地面を狙う・空から撃てる・撃った本人は爆発の外・溜めの玉は大きくなるほど浮く・人差し指をまっすぐ）。本番・VR・スマホ・複数人は未確認。キャプチャや録画は `feedback/`（git に入れない）。
