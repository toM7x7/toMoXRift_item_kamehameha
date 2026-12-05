# toMoXRift 気弾・エネルギー系アイテム

[XRift](https://xrift.net) のアイテムのうち、気を溜めて放つ・光線・気弾などのエネルギー系をまとめる場所です。

| アイテム | フォルダー | 中身 |
|---|---|---|
| チャージ気功波 | [items/ki-charge-orb](items/ki-charge-orb) | 手のひらの気の玉。「使う」を押し続けて溜め、離すと両手で光線を放つ。向かい合った光線は押し合いになる。光の色は撃つ人のアバターから拾う |

各アイテムは単独で動きます。中のフォルダーで `npm ci` → `npm run dev`（開発ページ）／`npm run build`。
仕様と設計の記録は各アイテムの `docs/` にあります。

## 使い回せる仕組み（チャージ気功波の中）

- `src/orb/` 溜め・光線・撃ちあいの決まり（three.js に頼らない純粋な処理。`npm test` で試験）
- `src/vfx/` 玉・光線・衝突点の見た目（シェーダー）
- `src/avatar-color.ts` アバターのテクスチャから色を拾う（XRift のアバター最適化のアトラス材質に対応）
- `src/pose-lib/` 全身ポーズ（[xrift-avatar-pose-control](https://github.com/toM7x7/xrift-avatar-pose-control) の写し。出どころは `SOURCE.json`）

## このリポジトリの更新

正本は作者の作業場所にあり、ここは写しです。`node tools/sync-from-workspace.mjs` で写します（VRM などは写さず止まります）。

## ライセンス

MIT（[LICENSE](LICENSE)）。効果音は Freesound の CC0 素材です（`items/ki-charge-orb/docs/sfx.md`）。
