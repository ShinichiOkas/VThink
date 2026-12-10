# 選択を高解像度 PNG として Ctrl+C でコピー
- 受けた時刻: 2026-12-10 JST
- 原文: 「選択したオブジェクトを高解像度のPNGとしてCTRL＋Cでコピー。他のアプリにペーストできるようにして」
- 種類: 作る
- 完了の定義（師匠の言葉から）: 選択して Ctrl+C を押すと、高解像度の PNG がクリップボードに載り、他のアプリ（PowerPoint・Word・Teams・ペイント等）に画像として貼れる
- 解釈: 既存の VThink 内の貼り付け（同じ・別シート）と、表を Excel に貼る動きは壊さない。他のアプリに JSON の文字が貼られないようにする。既定は白背景・3 倍（大きすぎるときは上限まで縮める）
- 状態: 確認待ち（main に統合・e2e 緑。他アプリへの貼り付けは師匠の実機確認待ち）
- 確認欄: 有窓の Chromium で本物の Windows クリップボードに Ctrl+C → PNG 1062×420（3 倍）・Bitmap・HTML・UnicodeText="alpha / beta"、ContainsImage=True。そのクリップボードから別シートへ Ctrl+V で箱 2 と線が戻る。s7_clip_png ほか統合後の main で関係 14 本 fail=0・milestone 緑15・赤0。未確認: PowerPoint・Word・Teams・ペイント・Excel への実際の貼り付け、Edge。副作用: 試験で師匠のクリップボードの PowerPoint の中身がビットマップだけになった
- 報告した時刻: 2026-12-10
