# チャージ気功波 効果音（SE）キューシート

効果音を探すときの買い物リストと、見つけた音の差し込み方をまとめた文書です。

コード側の枠（スロット）はもう用意してあります。ファイルを `public/` に置けば、その音に差し替わります。置いていない枠は、Web Audio で作った仮の音（プレースホルダー）が自動で鳴ります。そのため、ファイルが揃う前から鳴るタイミングを確かめられます。

- 音の一覧と音量: `src/audio/cues.mjs`（`CUES`・`MASTER_GAIN`）
- 鳴らす仕組み: `src/audio/ki-audio.ts`
- 仮の音: `src/audio/synth.mjs`
- テスト: `tests/audio-cues.test.mjs`

## 1. しくみ（先に知っておくこと）

- **同じタイミングで鳴る**: どの音も、見た目と同じタイムライン（`src/orb/timeline.mjs`）から鳴る時刻を決めています。そのため、練っている本人にも見ている人にも、同じ流れで聞こえます。新しい同期イベントは使っていません。
- **位置から聞こえる**: 音はオーブの位置から鳴ります。光線の音は、光線の中で自分にいちばん近い点から鳴ります。カメラが耳の役をします。距離で小さくなるので、離れた人のチャージも遠くに聞こえます。
  - オーブの音: 1.2m までは元の音量です。そこから距離に反比例して小さくなります。
  - 光線の音: 2m までは元の音量です。
  - 待機中のハム音: 近くでしか聞こえません（1.2m まで全部、4m で無音）。
- **最初の操作までは鳴らない**: 自動再生は禁止です。ページ上で最初のクリック・タップ・キー入力があったとき（またはアイテムの「使う」「おまかせ」）に、音の準備をします。それまでは何も鳴りません。
- **ファイルが無いときは仮の音**: ファイルが無い、または読めないとき、エラーは出さずに仮の音を鳴らします。
- **ブラウザー保存は使わない**: localStorage などのブラウザー保存は使いません。読み込むのはアイテム自身のファイルだけです。

## 2. 段階と時刻の早見表

| 名前 | 値 | 意味 |
|---|---|---|
| 段階2 | 押してから約 **0.69秒**（溜め 0.40） | 風の輪が開く。光の衝撃波と火花 |
| 段階3（満タン扱い） | 押してから約 **1.72秒**（溜め 0.85） | 白熱・放電・足元のオーラ。大きな衝撃波 |
| 心音 | 段階3から **0.72秒ごと**（1回目は段階3の 0.72秒後） | オーブが「ドクン」と脈打つ |
| 発射 | 離してから **0.16秒**（`THRUST_S`） | 両手を突き出し終えて、光線が出る瞬間 |
| 不発・取り消し | 離した瞬間 | 溜め 0.15 未満なら不発、溜まっていたのに中断なら取り消し |

光線の長さは、撃った段階で変わります（`BEAM_STAGES`）。

| 段階 | 伸びる | 保つ | 尾が離れる | 合計 | 尾の音が鳴る時刻（離してから） |
|---|---|---|---|---|---|
| 1 | 0.13秒 | 0.20〜0.32秒 | 0.22秒 | 0.55〜0.67秒 | 0.49〜0.61秒 |
| 2 | 0.20秒 | 0.55〜0.85秒 | 0.35秒 | 1.10〜1.40秒 | 0.91〜1.21秒 |
| 3 | 0.30秒 | 1.20〜1.35秒 | 0.55秒 | 2.05〜2.20秒 | 1.66〜1.81秒 |

## 3. キューシート（一覧）

- 音量は `CUES[id].gain`（倍率）と、その dB 換算です。全体にさらにマスター 0.55（約 −5.2dB）が掛かります。
- 素材自体はピーク −1dBFS に揃えておき、バランスはこの表の値で取る前提です。
  - 2026-11-05 に置いた素材は、この代わりに各枠の仮の音と同じ聞こえの大きさに揃えています（7章）。表の値は仮の音で決めたものなので、このやり方なら値を直さずに済みます。

| # | id | ファイル名（`public/` 直下） | 鳴るとき | 目安の長さ | 種類 | 音量 |
|---|---|---|---|---|---|---|
| 1 | `hum` | `se-orb-hum.ogg` | オーブが見えている間ずっと（近くだけ）。練り始めると消え、戻ると戻る | 2〜6秒 | ループ | 0.12（−18dB） |
| 2 | `grab` | `se-grab.ogg` | 誰かがオーブを持った瞬間 | 0.15〜0.5秒 | 単発 | 0.35（−9dB） |
| 3 | `charge-start` | `se-charge-start.ogg` | 「使う」を押した瞬間 | 0.4〜0.8秒 | 単発 | 0.40（−8dB） |
| 4 | `charge-loop` | `se-charge-loop.ogg` | 押している間。溜まるほど高く・明るく・大きく。離すと 0.12秒で消える | 1〜4秒 | ループ | 0.45（−7dB）× 0.35〜1 |
| 5 | `stage-2` | `se-stage2.ogg` | 段階2に上がった瞬間（約0.69秒） | 0.5〜1秒 | 単発 | 0.55（−5dB） |
| 6 | `stage-3` | `se-stage3.ogg` | 段階3に上がった瞬間（約1.72秒） | 0.8〜1.5秒 | 単発 | 0.75（−2.5dB） |
| 7 | `full-loop` | `se-full-loop.ogg` | 段階3の間ずっと（0.3秒でふくらむ）。離すと消える | 1〜4秒 | ループ | 0.40（−8dB） |
| 8 | `beat` | `se-heartbeat.ogg` | 段階3のあと 0.72秒ごと（オーブの脈と同時） | 0.3〜0.6秒 | 単発 | 0.50（−6dB） |
| 9 | `fire` | `se-fire.ogg` | 光線が出る瞬間（離して 0.16秒後）。段階で音量・高さが変わる | 0.6〜1.2秒 | 単発 | 0.70（−3dB）× 段階1 0.55／2 0.8／3 1.0 |
| 10 | `fire-boom` | `se-fire-boom.ogg` | 段階3で撃ったときだけ、`fire` に重ねる | 1.2〜2.5秒 | 単発 | 0.80（−2dB） |
| 11 | `beam-loop` | `se-beam-loop.ogg` | 光線が出ている間（伸びる間にふくらみ、尾で消える） | 1〜3秒 | ループ | 0.45（−7dB）× 段階1 0.5／2 0.75／3 1.0 |
| 12 | `beam-tail` | `se-beam-tail.ogg` | 光線の尾が離れ始める瞬間（上の表） | 0.5〜1秒 | 単発 | 0.40（−8dB）× 段階1 0.55／2 0.8／3 1.0 |
| 13 | `fizzle` | `se-fizzle.ogg` | 溜め不足で離した（不発）瞬間 | 0.3〜0.6秒 | 単発 | 0.40（−8dB） |
| 14 | `cancel` | `se-cancel.ogg` | 溜めていたのに中断された瞬間（退室・取り外しなど） | 0.4〜0.8秒 | 単発 | 0.45（−7dB） |

段階による高さ（再生速度）の変化:

| 音 | 段階1 | 段階2 | 段階3 |
|---|---|---|---|
| `fire` / `beam-tail` | ×1.3（細く高い） | ×1.0 | ×0.85（太く低い） |
| `beam-loop` | ×1.35 | ×1.0 | ×0.82 |
| `beam-loop` のこもり具合（ローパス） | 3.2kHz | 5.5kHz | 12kHz |

`charge-loop` も、溜まるほど変わります。再生速度は ×0.8〜×1.5、ローパスは 700Hz〜5.6kHz です。そのため、元の素材は少し低め・暗めのものを選ぶと伸びしろが出ます。

## 4. キューごとの音のイメージと検索語

検索語は英語と日本語です。既存の作品名やキャラクター名では探さないでください。このアイテムのデザインはオリジナルです。

1. **hum（待機ハム）**
   - 音: 柔らかく澄んだ低い唸り。ガラスのような響きが少し。ゆっくり呼吸するように揺れてよい。
   - 主張しない、ずっと聞いていられる音。
   - EN: `energy orb hum loop`, `magic ambience hum loop`, `soft sci-fi drone loop`
   - JA: 「エネルギー ハム ループ」「魔法 ドローン ループ」「浮遊 オーラ 環境音」
2. **grab（持つ）**
   - 音: 軽い「フワッ」と小さなきらめき。短く、手に取った感じ。
   - EN: `magic pickup`, `soft whoosh short`, `sparkle chime short`
   - JA: 「魔法 取得」「キラッ 短い」「拾う 効果音」
3. **charge-start（溜め開始）**
   - 音: 息を吸い込むような、空気が集まる「スゥーッ」。終わりが少し持ち上がる。
   - EN: `power up start`, `energy charge start`, `magic inhale whoosh`
   - JA: 「チャージ 開始」「気を溜める」「吸い込み 風」
4. **charge-loop（溜め中）**
   - 音: 細かく震えるエネルギーの「ジジジ…ゴォー」。
   - 高さ・明るさはコード側で上げるので、素材は中低域で単調なものが扱いやすい。継ぎ目なしループ必須。
   - EN: `energy charge loop`, `power charging loop`, `electric buzz loop`
   - JA: 「チャージ ループ」「エネルギー 溜め ループ」「電気 ジジジ ループ」
5. **stage-2（段階2に上がる）**
   - 音: 一段上がった手応え。「ブワッ」と短い上昇音＋軽い低音の押し出し。
   - EN: `power up level up`, `energy surge short`, `magic swell burst`
   - JA: 「パワーアップ」「段階 上昇」「気合 ブワッ」
6. **stage-3（満タン）**
   - 音: いちばん派手な一発。深い低音＋広がる上昇音＋パチパチ。
   - 「覚醒した」感じ。stage-2 より明らかに大きく長い。
   - EN: `power up max`, `charge complete energy burst`, `big power surge`
   - JA: 「最大チャージ」「覚醒」「オーラ 爆発」
7. **full-loop（満タン持続）**
   - 音: 放電の「バチバチ」と、圧のある低い唸り。
   - charge-loop の上に重なるので、帯域はぶつからない方がよい（高めのパチパチ中心が理想）。継ぎ目なしループ必須。
   - EN: `electric crackle loop`, `plasma sizzle loop`, `energy field loop`
   - JA: 「放電 ループ」「バチバチ ループ」「オーラ 持続」
8. **beat（心音）**
   - 音: 「ドクン」。1回でも「ドッ・クン」の2打でもよい。2打なら2打目は約 0.19秒後（見た目の脈と同じ）。低く短く、余韻は短め。
   - EN: `heartbeat single`, `low thump`, `deep pulse hit`
   - JA: 「心音 ドクン」「低音 パルス」「鼓動 一回」
9. **fire（発射）**
   - 音: 鋭い破裂の立ち上がり＋放たれるエネルギーの「バシュッ」。
   - 段階1では高く小さく再生するので、元は太めで迫力のある音がよい。頭の無音は必ず切る。
   - EN: `energy blast`, `beam fire heavy`, `power shot whoosh`
   - JA: 「ビーム 発射」「エネルギー弾 発射」「気功 発射音」
10. **fire-boom（満タン発射の重ね）**
    - 音: 遅れて響く重低音「ドーン」と地鳴り。fire の下に敷く。
    - EN: `deep boom`, `sub impact`, `distant explosion low`
    - JA: 「重低音 爆発」「ドーン 低音」「地鳴り 衝撃」
11. **beam-loop（光線持続）**
    - 音: 押し寄せ続ける「ゴォォー」。空気を裂く帯域があると遠くでも分かる。
    - 段階でピッチとこもりを変えるので、元は明るめ・太めがよい。継ぎ目なしループ必須。
    - EN: `energy beam loop`, `laser beam sustain loop`, `plasma stream loop`
    - JA: 「ビーム 持続 ループ」「レーザー ループ」「放射 ゴォー」
12. **beam-tail（光線の尾）**
    - 音: 力が抜けて遠ざかる「シュウゥ…」。下降する余韻。
    - EN: `whoosh fade out`, `energy dissipate`, `beam power down short`
    - JA: 「シュウ 消える」「エネルギー 消滅」「風切り 余韻」
13. **fizzle（不発）**
    - 音: 情けない「プスッ」＋小さなパチパチ。短く、少しコミカルでもよい。
    - EN: `fizzle out`, `spark sputter`, `small power fail`
    - JA: 「不発」「プスッ」「火花 しぼむ」
14. **cancel（取り消し）**
    - 音: 溜めた力がしぼむ下降音「フィウゥン…」。fizzle より長く、少し重い。
    - EN: `power down`, `energy shutdown`, `charge cancel descending`
    - JA: 「パワーダウン」「しぼむ 下降音」「停止 下降」

## 5. 素材の条件

### ライセンス（いちばん大事）

- **商用利用ができること。** アイテムは Marketplace で配布されます。
- **公開ウェブコンテンツに組み込んで使えること。**
  - アップロードしたファイルは XRift の CDN に置かれます。アイテムを置いた部屋の誰でも、そのファイルをダウンロードできる状態になります。
  - 規約に「素材ファイル単体の再配布の禁止」がある場合は、注意が必要です。こうした形（コンテンツに組み込んだうえで、ファイル自体は誰でも取得できる）で使ってよいかを、**サイトごとに規約で確認してください。** ここでは特定のサイトの規約を断定しません。判断がつかないときは使わないか、配布元に問い合わせてください。
- **改変できること。** トリミング、音量やピッチの変更、ループ化、コード側での加工をします。
- クレジット表示の要否と書き方（下の CREDITS に記録）を確認してください。
- AI で生成した音や合成した音の場合は、生成サービスの利用規約で商用利用・再配布の条件も確認してください。

### クレジットの記録

使うと決めたファイルは、すべて下の **CREDITS** 表に記録してください。表示が必須のライセンスなら、Marketplace の説明文やリポジトリの README にも載せられるか確認してください。

### 形式

- **OGG Vorbis**（推奨）または **MP3**。
  - ループ（hum・charge-loop・full-loop・beam-loop）は OGG にしてください。MP3 は前後に無音が入り、継ぎ目が切れやすいためです。
  - iPhone の Safari では、版によって OGG を読めない可能性があります（未確認）。読めなかった枠は仮の音で鳴ります。気になる単発音は MP3 にしてもかまいません。
  - **拡張子は `.mp3`・`.m4a`・`.ogg`・`.wav` のどれでも、一覧の名前のまま置けば使われます**（例: `se-fire.mp3`）。同じ名前で複数あるときは MP3 → M4A → OGG → WAV の順に選びます。`cues.mjs` を直す必要はありません。
- **モノラル**。位置から鳴らすので、ステレオの広がりは使いません。
- **44.1kHz か 48kHz**。
- **前後の無音を切る**。
  - 単発: 頭は 0ms。鳴るべき瞬間に鳴らすためです。
  - ループ: 1周がそのまま継ぎ目なくつながるように切ります（ゼロクロスで切る、または両端をクロスフェード）。
- **ピークは −1dBFS 前後**に正規化します。全体の音量バランスは `CUES[id].gain` で取ります。
- ビットレートは 96〜128kbps（モノラル）が目安です。

### サイズの予算

- 1ファイル 150KB 以内、全部で **800KB 以内** が目安です。オーブの GLB が約 620KB あるので、それ以上は重くしない方針です。
- 長さの目安は一覧の「目安の長さ」です。ループは長くしすぎない（4秒以内）ようにしてください。

## 6. 差し込み方と確かめ方

1. ファイルを `public/` の**直下**に、一覧のファイル名で置きます。
   - 例: `public/se-fire.ogg`（`se-fire.mp3` でも可）
   - サブフォルダーには置かないでください。Windows からアップロードすると 404 になります。
2. `npm run dev` を実行し（動いていたら**止めて起動し直す**）、`http://127.0.0.1:5285/?lab` を開きます。
   - `public/` にある `se-*` ファイルの一覧は、開発サーバーの起動時とビルド時に作られます（`scripts/se-files.mjs`）。置いたあとは起動し直してください。
3. 画面のどこかを一度クリックすると、音が使えるようになります。
4. 右上のパネルで次の順に操作します。
   - 「持つ」 → `grab`
   - 「使う（押し続ける）」 → 押している長さで段階が変わります
     - 約 0.4秒で離す: 段階1の弱い光線
     - 約 1.2秒: 段階2
     - 1.8秒以上: 段階3（`stage-3` → 0.72秒ごとに `beat`）
   - とても短く押す: `fizzle`
5. 開発者ツールのコンソールで、次のことができます。
   - `__kiOrb.find().audio.report()`
     - `cues` の各値: `'file'`（ファイルが読めた）、`'synth'`（仮の音）、`'loading'`（読み込み中）
     - `played`: 単発音が鳴った回数
     - `loops`: いま鳴っているループ
   - `__kiOrb.find().audio.play('fire', 3)`: 1つの音だけを試し聴きします。2つ目の数字は段階（1〜3）で、ループの音は1周だけ鳴ります。
     - 試せる id: `hum` `grab` `charge-start` `charge-loop` `stage-2` `stage-3` `full-loop` `beat` `fire` `fire-boom` `beam-loop` `beam-tail` `fizzle` `cancel`
6. 音量の調整は `src/audio/cues.mjs` で行います。各音は `CUES[id].gain`、全体は `MASTER_GAIN`、段階ごとの差は `BEAM_SOUND` です。
7. 確認のコマンドを実行します。
   - `npm run verify`
   - `node scripts/capture-stages.mjs`（開発サーバーが動いている状態で）。ページ上で、ジェスチャー前は無音か、各音が `file` か `synth` になっているか、満タン1回で各音が1回ずつ鳴るかを確かめます。
   - `npx @xrift/cli@latest check item`
   - ビルド後は、`dist/` の直下に置いた `se-*` ファイルが入っていることを確認してください。

### 置かない枠について

ファイルを置いていない枠は読み込みをしません（ビルド時の一覧に無いため）。仮の音で鳴り、404 も出ません。

「この音は要らない（鳴らさない）」と決めた枠は、`cues.mjs` のその `gain` を 0 にしてください。

## 7. CREDITS（使う素材を記録する表）

2026-11-05 に、14枠すべてを Freesound の CC0 素材で埋めました。どれもクレジット表示の義務はありません（CC0 1.0）。ライセンスは、ダウンロードのときに各ページで確かめています。

共通の加工:
- 元は Freesound の試聴用 HQ MP3（128kbps）です。原本（WAV/FLAC）はログインが要るため使っていません。音質を上げたいときは、同じ音の原本を落として同じ範囲で作り直します。
- モノラル化・20Hz ハイパス（直流と超低域の除去）をしています。
- 聞こえの大きさは、各枠の仮の音に揃えています（ピークの上限は −1.5dBFS）。そのため、`CUES[id].gain` は仮の音で決めたバランスのまま使えます。
- 単発は MP3（112kbps、iPhone でも読めるように）、ループは OGG Vorbis（q4、継ぎ目を切らないため）です。14本で約 250KB です。

| ファイル名 | 素材名 | 作者 | 入手元 URL | ライセンス（名前・版） | 表示義務 | 入手日 | 加工内容 |
|---|---|---|---|---|---|---|---|
| `se-orb-hum.ogg` | Dark Plasma.wav | arnasarnas | https://freesound.org/people/arnasarnas/sounds/645352/ | CC0 1.0 | なし | 2026-11-05 | 1.2〜4.6秒を切り出し、0.4秒のクロスフェードで 3.0秒のループに |
| `se-grab.mp3` | Magic Whoosh ＋ Magic Spell Fairy Dust | DustyWind ／ zazz.sound.design | https://freesound.org/people/DustyWind/sounds/715784/ ／ https://freesound.org/people/zazz.sound.design/sounds/683323/ | CC0 1.0 | なし | 2026-11-05 | 柔らかい風の膨らみ（0.04〜0.6秒）に、きらめき（0〜0.56秒）を −7dB で重ねる。180Hz ハイパス、終わり 0.22秒フェード。最初に選んだ妖精風の短い一撃（Euphrosyyn 529022）は「ピコン」と機械っぽく聞こえたので外した |
| `se-charge-start.mp3` | Sci-Fi Charge Up.wav | Hemplock | https://freesound.org/people/Hemplock/sounds/558679/ | CC0 1.0 | なし | 2026-11-05 | 0〜0.75秒、頭 0.03秒・終わり 0.18秒フェード |
| `se-charge-loop.ogg` | Sci-Fi Weapon Charging 01.wav | Tim_Verberne | https://freesound.org/people/Tim_Verberne/sounds/514082/ | CC0 1.0 | なし | 2026-11-05 | 2.3〜4.1秒（高さが動かない区間）、0.3秒のクロスフェードで 1.5秒のループに |
| `se-stage2.mp3` | Anime_charge_03.wav | Euphrosyyn | https://freesound.org/people/Euphrosyyn/sounds/529020/ | CC0 1.0 | なし | 2026-11-05 | 3.0〜3.9秒（盛り上がりの山から）、終わり 0.3秒フェード |
| `se-stage3.mp3` | Anime_explosion_blast_3.wav ＋ Anime_charge_03.wav ＋ Charged up | Euphrosyyn ／ Euphrosyyn ／ DAN2008 | https://freesound.org/people/Euphrosyyn/sounds/529025/ ／ https://freesound.org/people/Euphrosyyn/sounds/529020/ ／ https://freesound.org/people/DAN2008/sounds/710278/ | CC0 1.0 | なし | 2026-11-05 | 爆発（0〜1.45秒）を芯に、段階2と同じ素材の盛り上がり（3.05〜4.5秒）を −5dB、放電の唸り（1.0〜2.45秒）を −9dB で重ねる。終わり 0.5秒フェード。最初に選んだ「hero power up sound」（lalazzylee1 323377）は作者の声を加工した素材で、PV で声として聞こえたので外した |
| `se-full-loop.ogg` | Electricity | FlashTrauma | https://freesound.org/people/FlashTrauma/sounds/398274/ | CC0 1.0 | なし | 2026-11-05 | 0.2〜3.1秒、0.35秒のクロスフェードで 2.55秒のループに（3kHz より上が中心で、溜めの音と帯域が重ならない） |
| `se-heartbeat.mp3` | Single Heartbeat Clean HQ_BeatSmith.wav | Lunardrive | https://freesound.org/people/Lunardrive/sounds/22440/ | CC0 1.0 | なし | 2026-11-05 | 全体（0.66秒）、30Hz ハイパス。小さなスピーカーでも聞こえるよう、軽く歪ませて倍音を足す（原音と半々） |
| `se-fire.mp3` | Energy Weapon Laser.wav | Romeo_Kaleikau | https://freesound.org/people/Romeo_Kaleikau/sounds/588246/ | CC0 1.0 | なし | 2026-11-05 | 3.15〜4.15秒（発射の山）、終わり 0.4秒フェード |
| `se-fire-boom.mp3` | Bass Boom | LordHannes | https://freesound.org/people/LordHannes/sounds/268084/ | CC0 1.0 | なし | 2026-11-05 | 0〜2.2秒、25Hz ハイパス、終わり 0.9秒フェード |
| `se-beam-loop.ogg` | Large energy beam 3 | LPHypeR | https://freesound.org/people/LPHypeR/sounds/651108/ | CC0 1.0 | なし | 2026-11-05 | 8.0〜11.3秒（光線が出続けている区間）、0.3秒のクロスフェードで 3.0秒のループに |
| `se-beam-tail.mp3` | Large energy beam 3 | LPHypeR | https://freesound.org/people/LPHypeR/sounds/651108/ | CC0 1.0 | なし | 2026-11-05 | 23.6〜24.45秒、高さを 1.0→0.7倍に下げながら消える（1.0秒） |
| `se-fizzle.mp3` | Fizzle | michorvath | https://freesound.org/people/michorvath/sounds/388247/ | CC0 1.0 | なし | 2026-11-05 | 0.25〜0.85秒、頭の無音を詰める、ピークの鋭い音なのでソフトクリップで最大 +6dB 持ち上げ、終わり 0.3秒フェード |
| `se-cancel.mp3` | sci fi device powers down | squidge316 | https://freesound.org/people/squidge316/sounds/443465/ | CC0 1.0 | なし | 2026-11-05 | 0〜0.8秒、ソフトクリップで最大 +6dB 持ち上げ、終わり 0.35秒フェード |

不発（`fizzle`）は、仮の音より約 6dB、取り消し（`cancel`）は約 3dB、持つ（`grab`）は約 2dB 小さめです。元の音のピークが鋭く、これ以上持ち上げると歪むためです。

声を素材にした音は使いません。Freesound で選ぶときは、分類が「Speech」でないか、説明に「voice」「my voice」などが無いかも確かめます。

## 8. 候補素材（2026-11-05 のウェブ下調べ）

ウェブ検索で見つけた候補の記録です。実際に使った音は7章の CREDITS にあります（A の Freesound CC0 から選び、ここに無い音も追加で探しました）。B・C の配布元はまだ使っていません。規約は配布元のページで読んだ時点の要約で、法的な判断ではありません。使う前に、各ページで最新の規約を確かめてください。

### 8.1 配布元ごとの条件

アイテムは Marketplace に出し、ほかの人が自分の部屋に置いて使います。そのため「素材やテンプレートに組み込んで配る」ことを禁じる規約に当たるかどうかが、いちばんの分かれ目です。

| 区分 | 配布元 | ライセンス | クレジット | 注意 |
|---|---|---|---|---|
| A いちばん安全 | [Freesound](https://freesound.org/)（CC0 の音だけ） | CC0 | 不要 | 音ごとにライセンスが違う。検索で CC0 に絞り、各ページでも確認する。CC BY-NC は使わない。ステレオが多いのでモノラル化する |
| A | [Kenney](https://kenney.nl/assets/sci-fi-sounds)（Sci-Fi Sounds 70個・[Impact Sounds](https://kenney.nl/assets/impact-sounds) 130個） | CC0 | 任意 | OGG で配布。中身のファイル名はページに載っていないので、zip を開いて確かめる |
| B 規約しだい | [効果音ラボ](https://soundeffect-lab.info/agreement/) | 独自（商用無料） | 不要 | 作風にいちばん近い（気弾・オーラ・パワーチャージ）。ただし再配布は禁止で、「素材やテンプレートに組み込んで配る」「アプリに既定の素材として入れる」も再配布に数える。Marketplace のアイテムがこれに当たるかは、**問い合わせてから**使う |
| B | [Springin' Sound Stock](https://www.springin.org/sound-stock/guideline/) | 独自（商用可） | 不要 | 「音を鳴らすことが主目的でないゲームなら、ファイルを取り出せてもよい」とある。素材としての再配布は禁止。効果音ラボと同じ理由で、アイテムへの使用は確認してから |
| B | [Pixabay](https://pixabay.com/service/license-summary/)（効果音） | Pixabay Content License | 不要 | 手を加えずに単体で配るのは禁止。作品に組み込むのは可 |
| B | [Sonniss GDC バンドル](https://sonniss.com/gdc-bundle-license) | 独自（ロイヤリティフリー） | 不要 | 毎年数十 GB の無料配布で、質が高い。AI 学習への利用は禁止 |
| C クレジット必須 | [魔王魂](https://maou.audio/rule/) | CC BY 4.0 | 必須（「効果音：魔王魂」） | アイテム説明欄に表記を入れる |
| C | [OtoLogic](https://otologic.jp/) | CC BY 4.0 | 必須（「OtoLogic」） | 規約ページは今回読めなかった（403）。二次情報での確認 |

方針の案: まず A（CC0）で揃え、足りない枠だけ B・C から選びます。B を使うなら、事前に問い合わせます。

### 8.2 キューごとの候補

「確認済み」は配布ページでライセンス・長さ・形式を読めたものです。それ以外は CC0 で絞った検索結果に出てきた音で、個別ページは未確認です。

| # | id | 候補 | 確認 | メモ |
|---|---|---|---|---|
| 1 | `hum` | [evil space ship warp core hum loop](https://freesound.org/people/qubodup/sounds/861430/)（qubodup） | 確認済み: CC0・13.6秒・モノラル・継ぎ目なしループ | 長いので 4 秒前後のループに切る。同じ作者の [engine room hum loop](https://freesound.org/people/qubodup/sounds/861431/) も候補 |
| 2 | `grab` | [Anime_accent_stab_feeric_3](https://freesound.org/people/Euphrosyyn/sounds/529022/)（Euphrosyyn） | 未確認 | きらめく短いアクセント。Kenney の Interface Sounds も候補 |
| 3 | `charge-start` | [Sci-Fi Charge Up](https://freesound.org/people/Hemplock/sounds/558679/)（Hemplock） | 確認済み: CC0・1.2秒・モノラル | 頭の 0.6 秒前後を使う。[Laser Charge Up (Stronger)](https://freesound.org/people/magnuswaker/sounds/592573/) も候補。B なら効果音ラボ「パワーチャージ」 |
| 4 | `charge-loop` | [Sci-Fi Weapon Charging 01](https://freesound.org/people/Tim_Verberne/sounds/514082/)・[Power Charge](https://freesound.org/people/Sojan/sounds/407052/)・[Mega Charge Cannon](https://freesound.org/people/dpren/sounds/440147/) | 未確認 | 上がりきった後の伸びている部分を切り出してループにする |
| 5 | `stage-2` | [Charged up](https://freesound.org/people/DAN2008/sounds/710278/)・[Power_Up](https://freesound.org/people/gulfstreamav/sounds/843330/) | 未確認 | B なら効果音ラボ「オーラ1」 |
| 6 | `stage-3` | [Anime_charge_03](https://freesound.org/people/Euphrosyyn/sounds/529020/)（Euphrosyyn） | 確認済み: CC0・5.8秒・ステレオ | 作風がいちばん近い。山場の 1〜1.5 秒を切り出す。[hero power up sound](https://freesound.org/people/lalazzylee1/sounds/323377/) も候補。B なら効果音ラボ「オーラ2」 |
| 7 | `full-loop` | 未定 | — | Freesound を CC0 で `electric crackle loop`・`plasma loop` と検索する（今回はアクセス制限で調べきれず）。Kenney Sci-Fi の力場系の音も聴いてみる |
| 8 | `beat` | [Single Heartbeat Clean](https://freesound.org/people/Lunardrive/sounds/22440/)（Lunardrive） | 確認済み: CC0・0.66秒・ステレオ | そのまま使える長さ。同じ作者の [Single Heartbeat](https://freesound.org/people/Lunardrive/sounds/22417/) も候補 |
| 9 | `fire` | [Large energy beam 2](https://freesound.org/people/LPHypeR/sounds/650516/)（LPHypeR）の発射部分 | 確認済み: CC0・28.7秒・ステレオ MP3 | 溜め→発射→大爆発まで入った長い音。発射の瞬間を切り出す。[Energy Weapon Laser](https://freesound.org/people/Romeo_Kaleikau/sounds/588246/) も候補 |
| 10 | `fire-boom` | [Bass Boom](https://freesound.org/people/LordHannes/sounds/268084/)・[Sub Rush 2](https://freesound.org/people/JarredGibb/sounds/263895/)・[Deep Sub-Bass Rumble Drop](https://freesound.org/people/brktkrgll/sounds/856174/) | 未確認 | Large energy beam 2 の終わりの爆発を使う手もある |
| 11 | `beam-loop` | [Weapons Beam Loop](https://freesound.org/people/unfa/sounds/584191/)（unfa） | 確認済み: CC0・2.0秒・ステレオ FLAC | ループ用。[Large energy beam 3](https://freesound.org/people/LPHypeR/sounds/651108/) の持続部分も候補 |
| 12 | `beam-tail` | Large energy beam 2・3 の消えていく部分 | — | 同じ素材から切ると、`beam-loop` と音色がそろう |
| 13 | `fizzle` | 未定 | — | Freesound を CC0 で `fizzle`・`sputter` と検索する |
| 14 | `cancel` | [Machine Start Up/Power Down](https://freesound.org/people/Taylor_Pro_Sounds/sounds/210333/) の下降部分 | 未確認 | Freesound を CC0 で `power down` と検索する |

### 8.3 当たり判定・衝突を作るときの候補（まだ枠はない）

- 着弾の爆発: [Anime_explosion_blast_3](https://freesound.org/people/Euphrosyyn/sounds/529025/)（未確認）、Kenney Sci-Fi Sounds の爆発系・Impact Sounds（CC0）。B なら効果音ラボ「爆発1〜4」「大爆発1・2」。
- 光線どうしの押し合い: B なら効果音ラボ「気弾のせめぎ合い」がそのまま合う。CC0 で探すなら、`beam-loop` の素材を2本重ね、揺らして作る手がある。
