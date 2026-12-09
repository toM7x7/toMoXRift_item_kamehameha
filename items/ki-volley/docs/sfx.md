# 連弾気弾 効果音（v8、2026-12-09）

v5〜v7 は「ちゃっちい」と言われた。v8 で弾・ジャスト・締め・ぶつかりを作り直し、鳴らし方も変えた。v8 の 4 種は `scripts/make-sfx-v8.py`、それ以外（満ちた・段階・持つ・連切れ・唸り）は今までどおり `scripts/make-sfx.py`。

```
python scripts/make-sfx.py
python scripts/make-sfx-v8.py --set B --public
```

音の確認ページ: dev サーバーで `/sfx.html`（遊んでいる場面を、アイテムと同じ鳴らし方で鳴らす）。

## 0. v8 の直し（ユーザー「音かえたい。今ちゃっちい」→ 聞きくらべで「音階不要で重く太いのに」）

測って分かったちゃっちさの原因と直し:

| 原因（v5〜v7） | v8 |
|---|---|
| ジャストが続くと弾の音を丸ごと最大 19 半音（約 3 倍）上げていた。「ドン」が「ピョ」になる | 弾の音の高さは変えない（段階で最大 +6%）。音階もなし（鈴を重ねる案 C は聞きくらべで不要とされた） |
| 弾はレーザー音の頭 0.16 秒（「パチ」というクリック） | 芯（165→52Hz に下がるサイン、歪ませて小さなスピーカーでも聞こえる倍音）・胴（1.5kHz→300Hz に下がる帯域ノイズ）・破裂（2.2kHz より上の 7ms）・質感（発射音を 3.5kHz で丸めて −15dB）・風（左右で別のノイズ、0.16 秒で消える）を重ねた 0.6 秒 |
| ジャストはほぼ高い雑音（中心 9kHz） | 弾と同じ層に、破裂を +5dB・2.5〜7kHz の締まった「パン」・明るい風を足す |
| 毎回同じ 1 本・モノラル・響きなし | 弾・ジャスト・ぶつかりは 3 種類を順に鳴らす（同じものが続かない）＋ 1 回ごとに高さ ±2.5%・大きさ ±0.5dB。ステレオ。短い暗い部屋の響き（1.2 秒、遠いほど多め）と、連射が重なっても割れないようにコンプレッサー |
| 自分の手元の音も位置の処理（HRTF）で細くなる | 耳から 1.3 m 以内と自分の弾は、そのままのステレオで手の側に少し寄せて鳴らす |

聞きくらべの候補（`python scripts/make-sfx-v8.py` で `output/sfx-cand/B`・`C`）: B 重く太い（採用）／C 鋭く弾ける（高い破裂と電気）。遠くに落ちた所の「ドン」（se-impact）も案として作ったが、着弾は一旦なしのまま入れていない。

## 1. 鳴らす場面

| id | ファイル | 鳴る場面 | 音量（コード側） | 高さ |
|---|---|---|---|---|
| shot | se-shot-1〜3.mp3 | グッド・遅れ・早すぎの弾 | 0.5＋0.3×強さ | 左 0.97／右 1.03 × 段階で＋2% |
| just | se-just-1〜3.mp3 | ジャストの弾 | 同上 | 同上（v7 までの音階は v8 でやめた） |
| break | se-break.mp3 | 早すぎで連が切れた | 0.5 | 1 |
| finish | se-finish.mp3 | 締め（両手同時）。撃ちあいの決着にも 0.82 倍の高さで使う | 1 | 1 |
| clash | se-clash-1〜3.mp3 | 撃ちあいで弾がぶつかり点に届いた（v6） | 0.3＋0.25×強さ（締めは 1） | 0.92〜1.08 |
| ready | se-ready.mp3 | 待っている手の玉が満ちた | 0.35 | 1 |
| tier | se-tier.mp3 | 段階が 2・3 に上がった | 0.55 | 0.92＋0.06×段階 |
| tierMax | se-tier-max.mp3 | 段階が 4（全開）に上がった | 0.85 | 同上 |
| grab | se-grab.mp3 | 玉を持った | 本人 0.5／他人 0.3 | 1 |
| hum | se-hum.ogg | 台の玉・手の玉の唸り（ループ） | 置いてある 0.14／持っている 0.07 | 1 |

impact・finishHit（着弾）は着弾そのものを止めている（`IMPACTS=false`）ので鳴らない。仮の合成音のまま残してある。

聞こえの大きさ（50ms の RMS の最大＋コード側の音量、2026-12-07 に測定）: 弾 −19〜−14dB、締め −11dB、段階 −16dB／全開 −11dB、持つ −18dB、満ちた −28dB、唸り −25dB（持つと −31dB）。弾がいちばん前、締めがいちばん大きい、唸りは下に敷く、の順。

## 2. 作り方（加工）

| ファイル | 元（ki-charge-orb） | 加工 |
|---|---|---|
| se-shot-1〜3.mp3 | 合成 ＋ se-fire | v8（§0）。3 本は乱数の種と芯・胴・風の少しの違い |
| se-just-1〜3.mp3 | 合成 ＋ se-fire | v8。弾の層＋強い破裂・2.5〜7kHz の「パン」・明るい風 |
| se-clash-1〜3.mp3 | 合成 ＋ se-full-loop | v8。芯（140→45Hz）・破裂（0.4〜5kHz）・放電の切れ端 −10dB・飛び散る風 −6dB |
| se-break.mp3 | se-fizzle | 0.25〜0.70 秒、終わり 0.22 秒フェード（「ぷしゅっ」） |
| se-finish.mp3 | 合成 ＋ se-fire ＋ se-fire-boom | v8。芯（120→34Hz、0.45 秒）・左右に広がる轟き・低い唸り・破裂・発射音 1.0 秒 −12dB・低い爆発 −3dB |
| se-ready.mp3 | se-full-loop | 放電の 0.30〜0.42 秒（電子音の「ピッ」ではなく、ぱちっとした手応え） |
| se-tier.mp3 | se-stage2 | 頭 0.6 秒 |
| se-tier-max.mp3 | se-stage3 | 頭 1.1 秒 |
| se-grab.mp3 | se-grab | そのまま |
| se-hum.ogg | se-orb-hum | そのまま（3.0 秒のループ） |

## 3. CREDITS

すべて Freesound の CC0 1.0（v8 の弾・ジャスト・ぶつかり・締めは、合成した層に下の録音を少し重ねたもの。v7 まで弾に使った心音は v8 で使わなくなった）。クレジット表示の義務はない。入手日・元の加工は ki-charge-orb/docs/sfx.md §7。声を素材にした音は使っていない。

| 使った音 | 素材名 | 作者 | 入手元 |
|---|---|---|---|
| shot・just・finish | Energy Weapon Laser.wav | Romeo_Kaleikau | https://freesound.org/people/Romeo_Kaleikau/sounds/588246/ |
| finish | Bass Boom | LordHannes | https://freesound.org/people/LordHannes/sounds/268084/ |
| grab | Magic Whoosh | DustyWind | https://freesound.org/people/DustyWind/sounds/715784/ |
| grab | Magic Spell Fairy Dust | zazz.sound.design | https://freesound.org/people/zazz.sound.design/sounds/683323/ |
| break | Fizzle | michorvath | https://freesound.org/people/michorvath/sounds/388247/ |
| ready・clash | Electricity | FlashTrauma | https://freesound.org/people/FlashTrauma/sounds/398274/ |
| tier・tierMax | Anime_charge_03.wav | Euphrosyyn | https://freesound.org/people/Euphrosyyn/sounds/529020/ |
| tierMax | Anime_explosion_blast_3.wav | Euphrosyyn | https://freesound.org/people/Euphrosyyn/sounds/529025/ |
| tierMax | Charged up | DAN2008 | https://freesound.org/people/DAN2008/sounds/710278/ |
| hum | Dark Plasma.wav | arnasarnas | https://freesound.org/people/arnasarnas/sounds/645352/ |

## 4. 未確認

- v8 はユーザーが聞きくらべページで B を選んだ（2026-12-09）。アイテムの中で遊んでの確認と、VR ヘッドセットのスピーカーでの聞こえはまだ。「軽い・うるさい」があれば、まず §1 のコード側の音量を直す。
- 連打の段階 4（0.16 秒間隔）で弾の音が重なりすぎないか。重なるなら shot の減衰を短くする。
