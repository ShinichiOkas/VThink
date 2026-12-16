# マインドマップの操作と見え方のお手本（MindManager・FreeMind・XMind）

2026-12-16 に調べた。目的は、VThink のマインドマップ専用グループに何を入れ、どう動かすかを決めること。
依頼の条件は 2 つ: **親子関係が明確に見えること**、**レイアウトは放射状と右向きの横向きツリーの 2 種類だけ**。

- 章立て: 1 推奨の一覧 ／ 2 操作の対照表 ／ 3 親子関係を明確に見せる工夫（最重要） ／ 4 レイアウト 2 種 ／ 5 入れないもの ／ 6 出典
- 調べた版（Windows）: MindManager は 21 のショートカット一覧 [M1] と 2017 の利用者ガイド [M2]。22 以降は公式の一覧が開けず未確認。XMind は現行の公式ガイド [X1]〜[X12]。FreeMind は公式 wiki・文書 [F1]〜[F5] とソース [F6]
- **Freeplane** は FreeMind の後継。FreeMind に無い所を 1.12 のソースと文書 [P1]〜[P5] で補い、その欄に「Freeplane」と書く
- **XMind 3.5.1** は、昔オープンソースだった版の非公式の写し [X13]。現行版と同じとは限らないので、使った欄に「XMind 3.5.1」と書く
- 「未確認」は、出典で確かめられなかった欄。推測で埋めていない

## 1. 結論: VThink に入れる操作の推奨

キーは**マインドマップのグループの中でトピックを選んでいるときだけ**この意味になる。外では今のまま。
優先度は「最初」→「次」→「後」。一致は 3 ソフトの操作がそろっているか。

### 最初に入れる

| 操作 | キー・マウス | ふるまい | 一致 | 決めた理由・今の VThink のキーとの関係 |
|---|---|---|---|---|
| 子を足す | **Tab** | 末尾の子を作り、すぐ文字を打てる。折りたたみ中なら先に開く。中心で押すと主枝 | 割れる | XMind と Freeplane が Tab。MindManager は Insert か Ctrl+Enter（Tab は次のトピックへ移動）、FreeMind は Insert。決定済みの M1-e（Tab＝子）とも合う。Insert も同じ動きにする |
| 兄弟を足す（後ろ） | **Enter** | 選んだトピックのすぐ後ろに作り、すぐ文字を打てる。中心で押すと主枝 | 一致 | **ぶつかる**: 今の Enter は編集。グループの中だけ兄弟にし、編集は F2 で始める |
| 兄弟を足す（前） | **Shift+Enter** | すぐ前に作る | 一致 | 選択中は空き。M1-e の Shift+Tab＝兄弟は、後ろに足す別のキーとして残す |
| 編集を始める | **F2・ダブルクリック・そのまま文字を打つ** | F2 とダブルクリックは今の文字の続きから。そのまま打つと全部置き換え。**日本語入力の最初の 1 文字を落とさない** | 割れる | F2 は MindManager・FreeMind・XMind 3.5.1。打って置き換えは XMind と FreeMind。XMind と MindManager の Space は、VThink では画面の移動（押したまま）なので使わない |
| 編集中の確定 | **Enter**／外をクリック | 確定してそのトピックを選んだまま。もう一度 Enter で兄弟 | 一致 | 今と同じ。続けて打つ流れは「文字 → Enter → Enter → 文字」 |
| 編集中の Tab | **Tab** | 確定して、そのまま子を作る | FreeMind だけ確認 | FreeMind は編集中の Insert で子を作る [F4]。VThink の Kb1（文字を打って Tab → 孫）とも合う |
| 編集中の改行 | **Shift+Enter** | 改行 | ほぼ一致 | MindManager・XMind。FreeMind の長い文字の編集だけ Ctrl+Enter |
| 編集中の Esc | **Esc** | 確定する | 割れる | MindManager は取り消し、他は未確認。VThink の「Esc は確定」に合わせる。戻すのは Ctrl+Z |
| 移動 | **矢印** | 親・子・隣の兄弟へ。意味は 4 章 | 一致 | 今の VThink では空き。畳んだトピックで子の向きを押すと、まず開く（FreeMind と同じ） |
| 下ごと消す | **Delete** | 子孫も消す。消した後は隣の兄弟か親を選ぶ | 一致 | 今と同じ。Backspace では消さない（VThink の決まり。XMind は Backspace でも消える） |
| 順の入れ替え | **Alt+↑／↓** | 兄弟の中で 1 つ前／後ろへ | 割れる | XMind のキー。MindManager は Ctrl+Alt+↑↓、FreeMind は Ctrl+↑↓。3 つとも「修飾キー＋上下」 |
| 付け替え（ドラッグ） | 下ごとドラッグ | 箱の上で離すと子、兄弟の間で離すとその順に入る。自分の子孫の上では離せない。Esc でやめる | 一致 | 落とし先の見せ方は 3.6。Alt+ドラッグは今の化身のまま |
| 折りたたみ（1 つ） | **Ctrl+/**、枝の付け根の印をクリック | 開閉する。畳むと隠れた数を出す。状態は図に保存し、全員で同じに見える | 割れる | XMind のキー。FreeMind の Space は画面の移動とぶつかる。MindManager の Alt+Shift+0 は畳む向きだけ |
| レイアウトの切り替え | 題の上のバー | 放射状 ⇄ 右向きツリー。中身・順・色・折りたたみは変えない | MindManager・XMind | 4.4。FreeMind は同じ物が未確認 |
| 枝と関係線の区別 | — | 親子の枝は各トピックに 1 本だけ。他の線は配置に効かず、見た目も変える | 一致 | 3.1。**これが無いと親子が分からなくなる** |

### 次に入れる

| 操作 | キー・マウス | ふるまい | 一致 | 決めた理由・今の VThink のキーとの関係 |
|---|---|---|---|---|
| 親を足す | **Ctrl+Enter** | 選んだトピックと親の間に 1 つ挟む。中心では効かない | 割れる | XMind のキー。MindManager は Ctrl+Shift+Insert、FreeMind は Shift+Insert、Freeplane は Shift+Tab。編集中の Ctrl+Enter は今のまま確定 |
| そのトピックだけ消す | **Ctrl+Delete** | 子は 1 段上がって、消したトピックの場所に入る | 割れる | XMind のキー。MindManager は Ctrl+Shift+Delete。FreeMind は未確認 |
| 段を上げる・下げる | **Alt+←／→** | 中心から遠い向き＝前の兄弟の子になる。近い向き＝親の次の兄弟になる | 割れる | Alt+↑↓ とそろえる（XMind 3.5.1 が同じ組）。FreeMind は Ctrl+←→。**ブラウザの「戻る」が動かないよう必ず止める** |
| 文字の一覧を貼る | **Ctrl+V** | 1 行＝1 トピック。行頭のタブ・空白・`-`・`#` の深さを親子にする。選んだトピックの子になる | ほぼ一致 | FreeMind は字下げ、XMind は Markdown、MindManager は段落ごと（深さは未確認）。**ぶつかる**: 今は複数行の文字は箱 1 つになる |
| 文字の一覧でコピー | **Ctrl+C** | 今の PNG と VThink の中身に加え、下ごとをタブ字下げの文字で入れる | FreeMind だけ確認 | 他の 2 つは未確認。貼る・写すが往復できる |
| 複数選択 | **Shift+矢印**、Ctrl／Shift+クリック、範囲ドラッグ | 足していく。まとめて消す・動かす・畳む | 一致 | クリックと範囲は今と同じ。Shift+矢印は空き |
| 全部の折りたたみ | **Ctrl+Alt+/** | 中心から全部を畳む／開く | 割れる | XMind のキー。MindManager は Ctrl+F3、FreeMind は Alt+Home／Alt+End |
| 段ごとの折りたたみ | 右クリック「1 段だけ・2 段まで・3 段まで・全部」 | 選んだトピックから下に効く | 割れる | MindManager は Alt+Shift+1〜9、FreeMind は Alt+PageUp／PageDown。数字のキーは増やさずメニューにする |
| ＋ボタン | 選んだトピックの横と下 | 横＝子、下＝兄弟。マウスだけで作れる | MindManager・XMind | 「マウスだけで作れる」という VThink の決まりのため |
| 枝を切り離す | グループの外へドラッグ | 下ごとグループを出て、親との枝は消える。中へ戻せばまた付く | 割れる | XMind は離れた所に放すと浮いたトピックになる。MindManager は Shift+ドラッグ |

### 後でよい

| 操作 | キー・マウス | ふるまい | 理由 |
|---|---|---|---|
| 囲み | Ctrl+Shift+B | 選んだ枝の後ろに薄い面を敷く | 3 ソフトとも Ctrl+Shift+B（XMind は公式の別の頁で Ctrl+B とも書く）。主枝の色分けで足りるか見てから |
| その枝だけ表示 | Ctrl+; | 自分の画面だけ他を隠す | XMind のキー。MindManager は F4。Freeplane は Shift+Esc。FreeMind は未確認 |
| Markdown・OPML の読み書き | メニュー | 一覧の貼り付けで代わりになる | XMind は両方を読み書きする |
| 写しを作る | Ctrl+ドラッグ | 下ごとコピー | 3 ソフトのうち MindManager・FreeMind が同じ。コピー・貼り付けで足りる |

### 覆すならここ（推奨で決めた点）

| 点 | 推奨 | 理由 |
|---|---|---|
| Enter の意味 | グループの中だけ「兄弟」。外は今の「編集」のまま | M1-e は「Enter は編集のまま」と決めたが、3 ソフトが一致する唯一の速い入力で、お手本の操作に慣れた人が最初に押す |
| 放射状の子孫の伸び方 | 今の VThink と同じく、全方向に外へ広げる | 3 ソフトは左右に分けて横へ伸ばす（4.1）。「放射状」という依頼の言葉と、前の依頼「中心から放射状に」に合わせる |
| 折りたたみは全員共通か、自分の画面だけか | 全員共通 | 位置は畳み方で変わる。人ごとに違うと「全員が同じ位置」が崩れ、同時に描けない。自分だけ隠すのは「その枝だけ表示」（後）で足す |

**キーを変えないもの**: Ctrl+D（化身）、Ctrl+Shift+C／V（書式）、Ctrl+Shift+Enter（複製）、Ctrl+G（グループ）、Space（画面の移動）、Ctrl+B（編集中の太字）。3 ソフトでは別の意味だが、そろっていない。

## 2. 操作の対照表

「選択中」はトピックを選んでいて、文字を編集していない状態。

### 2.1 足す・編集する

| 操作 | MindManager 21 [M1][M2] | FreeMind [F1][F3][F6] | XMind 現行 [X1][X2] |
|---|---|---|---|
| 子 | Insert／Ctrl+Enter | Insert（Mac は Tab）。Freeplane は Tab [P1][P2] | Tab |
| 兄弟（後） | Enter | Enter | Enter |
| 兄弟（前） | Shift+Enter | Shift+Enter | Shift+Enter |
| 親 | Ctrl+Shift+Insert | Shift+Insert [F6]。Freeplane は Shift+Tab | Ctrl+Enter |
| 中心で兄弟のキー | 主枝を足す | 子（主枝）を足す [F6] | 未確認 |
| 足した直後 | 仮の文字のトピックが選ばれ、打つと入る | すぐ編集に入る [F6] | 仮の文字のトピックが選ばれ、打つと置き換わる |
| マウスで足す | 青い枠のタブ（親・兄弟・子） | 未確認 | 選ぶと＋ボタン（子・兄弟）[X3] |
| 編集の開始 | F2、もう一度クリック、Space（先頭か末尾）※1 | F2・Home・End、文字を打つと置き換え | ダブルクリック、Space、文字を打つと置き換え |
| 確定 | Enter | Enter | Enter・外をクリック（題・要約などの文字で確認。トピックは同じ方式と書かれている）[X8] |
| 改行 | Shift+Enter | 長い文字の編集で Ctrl+Enter。Enter と入れ替える設定あり | Shift+Enter |
| 編集の取り消し | Esc | 未確認 | 未確認 |
| 1 つを割る | Alt+Shift+↓（兄弟）・Alt+Shift+→（子） | 長い文字の編集で「Split」 | 未確認 |
| 2 つをつなぐ | 未確認 | Ctrl+J | 未確認 |

※1 Space が先頭か末尾かは、21 の一覧（末尾）と 2017 のガイド（先頭）で逆。

### 2.2 選ぶ・移る・見る

| 操作 | MindManager 21 | FreeMind | XMind 現行 |
|---|---|---|---|
| 移動 | 矢印。**Tab／Shift+Tab は次／前のトピック** | 矢印 | 矢印（3.5.1 のソースで確認。現行の説明は未確認） |
| 先頭・末尾の兄弟 | Home／End | Page Up／Page Down（枝の上端・下端） | 未確認 |
| 中心へ | 未確認（Ctrl+F3 は中心へ寄って全部畳む） | Esc | Ctrl+R |
| 複数選択 | Ctrl+クリック、Shift+矢印、範囲ドラッグ | Ctrl／Shift+クリック、Shift+矢印 | Shift+矢印、範囲ドラッグ |
| 兄弟全部・下全部 | Ctrl+Shift+A・Shift+F3 | 下全部: Ctrl+Shift+A [F6]、Alt+クリック [F4] | 未確認 |
| 1 つを開閉 | Alt+Shift+0（畳む）、＋／− の印 | Space、トピックをクリック | Ctrl+/、印か数をクリック |
| 全部を開閉 | Ctrl+F3（畳む） | Alt+Home／Alt+End [F6] | Ctrl+Alt+/（中心を選んで） |
| 段ごと | Alt+Shift+1〜9、Ctrl+D（1 段開く） | Alt+PageUp／PageDown | 未確認 |
| その枝だけ | F4（戻すのも F4）。F3 は他を畳んで寄る | 未確認。Freeplane は Shift+Esc、戻るのは Ctrl+Esc | Ctrl+; |
| 絞り込み | 印・文字・属性で（Power Filter） | 条件・アイコンで [F5] | 印・ラベル・タスク・文字で（Ctrl+F の窓から） |

### 2.3 動かす・消す・写す

| 操作 | MindManager 21 | FreeMind | XMind 現行 |
|---|---|---|---|
| 1 つ上・下 | Ctrl+Alt+↑↓（端へは Ctrl+Alt+Home／End） | Ctrl+↑↓ | Alt+↑↓ |
| 段を上げる・下げる | 未確認 | Ctrl+←→ [F6] | ドラッグ。一覧の画面では Tab／Shift+Tab。3.5.1 は Alt+←→ |
| ドラッグで付け替え | 落とし先を目印で示す | 外側で離すと子、上の部分で離すと兄弟 | 枝の位置が強調されたら離す |
| ドラッグで写す | Ctrl+ドラッグ | Ctrl+ドラッグ | 未確認 |
| 手で位置をずらす | Alt+ドラッグ、取っ手（主枝だけ） | 取っ手をドラッグ | 設定「枝の自由な配置」（マインドマップだけ） |
| 下ごと消す | Delete | Delete | Delete／Backspace |
| そのトピックだけ消す | Ctrl+Shift+Delete（子は 1 段上がる） | 未確認 | Ctrl+Delete |
| コピー・切り取り | 下ごと | 下ごと。1 つだけ: wiki は Ctrl+Y、ソースは Ctrl+Shift+C | Ctrl+C／Ctrl+X |
| 貼る先 | 選んだトピックの子。兄弟は Ctrl+Alt+V。空白なら浮いたトピック | 選んだトピックの子 | 選んだ所 |
| 文字を貼る | 段落ごとに 1 トピック（字下げは未確認） | 1 行 1 トピック、**字下げの深さがそのまま深さ** | Markdown なら見出しと一覧の深さがそのまま深さ。ふつうの文字は文字のまま [X11] |
| 文字で写す | 未確認 | **字下げの文字**・書式つき文書（RTF） | 未確認 |

### 2.4 付け足すもの

| 物 | MindManager 21 | FreeMind | XMind 現行 |
|---|---|---|---|
| 浮いたトピック | 空白をクリックして打つ、Shift+ドラッグで切り離す | 無し。Freeplane は Ctrl+ダブルクリック（見えない枝で中心の子になっている）[P3] | 空白をダブルクリック、空白へドラッグ |
| 関係線 | Ctrl+Shift+R。文字を付けられる | Ctrl+L [F6]。2 つ選んで | Ctrl+Shift+R。文字を付けられる |
| 囲み | Ctrl+Shift+B | 雲: Ctrl+Shift+B（子孫ごと囲む） | Ctrl+Shift+B [X1]／Ctrl+B [X7]（公式の頁どうしで違う） |
| 要約（かっこ） | 囲みに要約トピックを付ける | 無し。Freeplane は Ctrl+Shift+Tab | 挿入から。既定のキーは無し。要約にも子を付けられる |
| 吹き出し | Ctrl+Shift+Enter | 未確認 | 挿入から |
| メモ | Ctrl+T | メモ欄（Freeplane で確認） | Ctrl+Shift+N |
| アイコン | Ctrl+1 など、優先度は Ctrl+Shift+1〜 | Alt+I | 優先度は Ctrl+1〜7 |
| 画像・リンク | 画像は挿入や貼り付け。リンクは Ctrl+K | 画像は Alt+K、リンクは Ctrl+K | 画像は挿入。リンクは Ctrl+K |
| 書き出し | PDF・画像・Web ほか | HTML・画像ほか | PNG・JPEG・SVG・PDF・Excel・Word・OPML・Markdown ほか [X12] |

## 3. 親子関係を明確に見せる工夫

### 要点（まずこれだけ守れば親子が分かる）

1. **枝（親子）と線（それ以外の関係）を別物にする。** 親は 1 つだけ
2. **枝は必ず親の外側の 1 点から出て、子の内側の辺に入る。** 兄弟の枝は同じ点から広がる
3. **主枝ごとに色を変え、子孫は全部その色を継ぐ**
4. **同じ親の子は近く、別の親の子は遠く**
5. **選ぶと、中心までの道と直下の子が浮き出る**
6. **ドラッグ中に、離した後の枝を先に描く**

### 3.1 枝と関係線の区別

| | 実際 |
|---|---|
| MindManager | 枝はトピックの書式、関係線は別の物。片方が畳まれて見えないときは、途中までの線を出して相手の名前を示す [M2] |
| FreeMind | 枝（edge）と矢印の線（graphical link）は別の物。色・形も別々 |
| XMind | 関係線は「階層の外の特別な関係」と定義 [X10]。3.5.1 の既定は枝が灰色の実線、関係線が**青い点線の曲線＋矢印** |

**推奨**: 今の VThink はどの線も配置に使うので、2 本目の親や枝をまたぐ線で木が崩れうる。マインドマップのグループでは:
- Tab・Enter・ドラッグで作る親子だけを枝にする。各トピックの親は必ず 1 つ。輪は作れない
- 手で引いた線は関係線にする。**配置に効かせない**。細い破線＋矢印で、枝の色は使わない
- 今の図をマインドマップに切り替えるときは、中心からたどって最初に届いた線を枝、残りを関係線にする（今の配置と同じ決め方）

### 3.2 枝の線の形と付き方

| | 実際 |
|---|---|
| MindManager | 線の形と、**親のどこから出るか**（line anchor）を選べる。中心と主枝の間だけ太さを別に決められ、手描き風にもできる。既定の形は未確認 |
| FreeMind | 既定は曲線（bezier）。先が細くなる形（sharp）も選べる。**太さ・形・色は決めなければ親から引き継ぐ** [F6] |
| XMind | 形・太さ・端の形・先細り（tapering）を選べる [X2]。3.5.1 の既定は中心→主枝が直線、その先が角の丸い折れ線 |

**推奨**（放射状・ツリー共通）:
- 形は**曲線**。先を細くするのは見た目の仕上げなので後でよい
- 親側は**子のある向きの 1 点**から出す。ツリーなら右辺の中央。放射状なら中心の箱は子の方向の縁、主枝から先は外向きの辺の中央
- 子側は**親に向いた辺の中央**に入れる。他の箱の上を通さない
- **矢印は付けない**。向きは「中心が太く、外へ細い」で伝える

### 3.3 主枝の色分けと引き継ぎ

| | 実際 |
|---|---|
| MindManager | 枝ごとの自動の色分けは未確認 |
| FreeMind | 既定は全部灰色。色を付けると子孫が継ぐ [F6]。Freeplane は**主枝を作った順に色を割り当て、子孫が継ぐ**のが標準の雛形 [P4] |
| XMind | 「色付きの枝」を入れると枝ごとに色が変わる。配色は 9 組から選ぶ [X2][X6] |

**推奨**:
- **最初から色分けする**（設定を探させない）。8 色ほどを作った順に割り当てる。隣の主枝と同じ色にしない
- 色は主枝に持たせ、子孫の枝の線と印は主枝の色を使う。**順を入れ替えても色は変わらない**（場所でなく枝に付く）
- 別の主枝へ付け替えた部分木は、新しい主枝の色に変わる（Freeplane と同じ）。主枝に上げたら新しい色をもらう
- 利用者が手で付けた箱の色は残す。色だけに頼らない（3.2・3.5 と併せて見分ける）

### 3.4 深さごとの差

| | 中心 | 主枝（1 段目） | 2 段目 | 3 段目 | 4 段目 |
|---|---|---|---|---|---|
| XMind 3.5.1 の既定 | 18pt 太字・角丸の箱・塗り | 13pt・角丸の箱・白 | 10pt・**下線だけ** | 同じ | 同じ |
| Freeplane 1.12 の標準 [P4] | 18pt・楕円 | 16pt | 14pt | 12pt | 10pt |
| FreeMind | 灰色の楕円 | 中心以外は差が無いのが既定。「Automatic Layout」を選ぶと段ごとに文字の色が付く [F4] | 同左 | 同左 | 同左 |
| MindManager | 段ごとの既定の数値は未確認（テーマが持つ） | | | | |
| **VThink の推奨** | 大きい太字・濃い塗りの箱 | 中くらい・太字・主枝の色で塗った箱 | 標準・枠を細い主枝の色にした箱 | 標準・**枠なし、主枝の色の下線** | 3 段目と同じ |
| 枝の太さの推奨 | — | 4 px | 2.5 px | 1.5 px | 1.5 px |

- 差を付けるのは 3 段目まで。それより深い所は同じにして、文字を読める大きさに保つ
- 枠なし＋下線は、枝がそのまま文字の下線につながって見えるので、親子のつながりが最も分かりやすい形
- 見た目は深さから自動で決め、付け替えたら新しい深さの見た目になる。手で付けた書式は残す

### 3.5 間の空け方

| | 実際 |
|---|---|
| MindManager | 親と子の距離、兄弟どうしの距離を別々に決められる。主枝どうしの間は別の設定 |
| FreeMind | 自動。Freeplane は取っ手の Ctrl+ドラッグで、同じ親の子全部の間隔を変えられる [P3] |
| XMind | 「詰める」「同じ段の幅をそろえる」「左右の高さをつり合わせる」を選べる [X5] |

**推奨**: 兄弟の間 ＜ いとこの間（別の親の子どうし）＜ 主枝の間。比は **1 : 2 : 4** ほど（例 8・16・32 px）。親と子の間は兄弟の間より広くして（例 40 px）、枝の曲がりが見えるようにする。

### 3.6 選択・ドラッグ・折りたたみの見せ方

| 場面 | MindManager | FreeMind | XMind | **VThink の推奨** |
|---|---|---|---|---|
| 選んだとき | 青い枠＋足すためのタブ | 背景を灰色に。Freeplane には祖先の枝を強調する設定らしき項目がある（`highlightascendantedges`、既定は切。動きは未確認） | ＋ボタンが出る | 選んだ箱は今の枠のまま。加えて**中心までの枝を太く、直下の子の枠を薄く光らせる**。他は薄くしない（読みにくくなる） |
| ドラッグ中 | 入る場所を目印で示す（形は未確認） | 落とす先の箱を塗る。**子になるときは外側へ、兄弟になるときは上から**濃くなる塗り分け | 枝の位置を強調 | ①元の枝は薄く残す ②新しい親を強い枠で示す ③**入る場所に点線の空き箱と、新しい親からの枝を描く** ④枝の色は新しい主枝の色 |
| 落とす先の判定 | 一覧の画面では左半分＝兄弟、右半分＝子 | 箱の**親に近い側 1/3 が兄弟（前）、残りが子** [F6] | 未確認 | 箱の上＝子（末尾）。兄弟の間のすき間＝その位置の兄弟。判定が変わるたびに③を描き直す。落とせない所では何も描かず、離しても元のまま |
| 畳んだ印 | ＋／−。畳むと**隠れた数**に変わる（数は消せる） | 小さい丸。数は無し | 乗せるとボタン。畳むと**数**が出る。数を押すと開く | 枝の付け根に丸。開いている間は乗せたときだけ「−」、**畳んでいる間は常に隠れた子孫の数**（直下だけでなく全部）。色は主枝の色 |

## 4. レイアウトは 2 種類だけ

### 4.1 3 ソフトで相当するもの

| | 放射状 | 右向きの横向きツリー |
|---|---|---|
| MindManager | **Map**（Radial）[M2] | **Right Map**（Right-facing）。「Tree」は別の形 |
| FreeMind | 標準の形（左右に振り分け） | 専用の名前は未確認。主枝を全部右に置けば同じ形 |
| XMind | **Mind Map** [X4] | **Logic Chart**（右向き）。「Tree Chart」は別の形 |

**名前は同じ「放射状」でも中身が違う。** 3 ソフトは主枝を中心の**左右**に並べ、その先はすべて横に伸ばす（FreeMind と XMind 3.5.1 はソースで確認。MindManager は左右に足すタブの説明から）。VThink は依頼どおり**全方向**に広げる。

| | 主枝を足したときの振り分け | 回り方 |
|---|---|---|
| MindManager | 「新しい主枝をつり合わせる」設定あり。どちら側から入るかは未確認 | 並べ替えの説明では**右上から時計回り**、子は上から下 |
| FreeMind | 1 つ目は右、次は左、と**交互**（右が半分を超えたら左）[F6]。Freeplane も同じ | 右も左も上から下 |
| XMind 3.5.1 | 右から先に詰め、**高さの合計が半分になる所で左へ移る**。2 つなら両方右のことがある | 標準は右も左も上から下。時計回りの型は右が上から下、左が下から上。反時計回りの型もある |

### 4.2 放射状（推奨）

```
              [主枝8]   [主枝1]──子
          子──[主枝7]\   |  /[主枝2]──子
                      \  | /
        子──[主枝6]───( 中 心 )───[主枝3]──子
                      /  |  \            \─子
          子──[主枝5]    |   [主枝4]──子
                         子
        順は 12 時の少し右から時計回り。子孫は中心から外へ
```

- 主枝は**12 時から時計回り**に、順どおり並べる。主枝の幅（角度）は子孫の多さに比例させる。MindManager の「右上から時計回り」と合い、今の VThink の計算とも同じ
- 主枝が 1〜2 本のときは、1 本目を右、2 本目を左に置く（今の計算と同じ）
- 部分木は自分の扇の中から出ない。**隣の主枝の扇に入り込まない**ことが、親子の分かりやすさの条件
- 足すのは選んだ主枝の隣。中心で足すと最後（12 時の手前）。周りは動かして見せ（今のアニメ）、色は変えない
- 子の並びは時計回り。画面の左半分では下から上に見える。XMind の時計回りの型と同じ

### 4.3 右向きの横向きツリー（推奨）

```
                 ┌─[主枝1]─┬─子
                 │         └─子
        [中 心]──┼─[主枝2]───子
                 │
                 └─[主枝3]─┬─子
                           └─子
        順は上から下。同じ深さは左端をそろえる
```

- 親は子の束の上下の中央。同じ深さは**左端をそろえる**（読む順と深さが一目で分かる）
- 主枝は上から下へ、順どおり。足すと下に伸び、上のものはなるべく動かさない

### 4.4 矢印キーの意味と、切り替えで変わること

| キー | 3 ソフト | 右向きツリー（推奨） | 放射状（推奨） |
|---|---|---|---|
| → | 右側の枝では子へ。**左側の枝では親へ** | 子へ（前に選んでいた子。無ければ先頭） | **画面の右にある家族**へ |
| ← | 右側の枝では親へ。左側の枝では子へ | 親へ | 画面の左にある家族へ |
| ↑ ↓ | 上下の兄弟。端では隣の枝へ（FreeMind で確認 [F6]。他の 2 つは未確認） | 前後の兄弟。端では同じ深さの隣の枝へ | 画面の上・下にある家族へ |

- 「家族」は親・子・前後の兄弟。押した向きに一番近いものを選び、家族がいなければその向きで一番近いトピックにする。見えている向きと押した向きがいつも合う
- 3 ソフトも「左右の意味は側で入れ替わる」ので、向きで考える点は同じ。放射状は上下にも枝が出るので、それを 4 方向に広げた

| 切り替えたとき | 変わる | 変わらない |
|---|---|---|
| 放射状 ⇄ 右向きツリー | 位置、枝の出る辺、矢印キーの意味、Alt+矢印の見た目の向き | 親子、兄弟の順（時計回りの順＝上から下の順）、色、折りたたみ、選択、関係線のつなぎ先 |

- お手本の切り替え: MindManager は「デザイン」のレイアウト、XMind は書式の「構造」。どちらも枝ごとに混ぜられるが、VThink では**グループ全体で 1 つ**にする（2 種類だけという決定に合わせる）
- 切り替えは Ctrl+Z 1 回で戻る。動きをアニメで見せ、中心の箱は画面の同じ所に残す

## 5. 入れないことを勧めるもの

| もの | 理由 |
|---|---|
| 浮いたトピック | グループの外の箱がそのまま代わりになる。中に置くと「親の無いトピック」ができて、親子が曖昧になる |
| 要約（かっこ）・吹き出し | 兄弟や子と紛れて、親子が読み取りにくくなる。まとめは親を 1 つ挟む（Ctrl+Enter）、補足はメモと線で足りる |
| 手で位置をずらす | 自動の並びと「全員が同じ位置」という今の決まりが崩れる。並びは順の入れ替えで変える。自由に置きたいときは、レイアウトを「自由」に戻す |
| 枝ごとに違うレイアウト | 2 種類だけという決定に反する |
| メモ・アイコン・画像・リンク専用の機能 | 今ある物で足りる: メモと文章のノード、バッジとアイコン、画像の貼り付け、文字の中の URL（Ctrl+クリック） |
| 専用の書き出し | 今ある物で足りる: Ctrl+C の高解像度 PNG、JSON の保存、選択部分の保存 |
| 絞り込み | 折りたたみで足りる。大きな図で困ったら考える |
| 専用の書式・テーマ選び | 自動の見た目（3 章）と、今あるスタイル・書式コピーで足りる |
| 1 つを割る・2 つをつなぐ | 使う場面が少ない。文字の一覧の貼り付けで代わりになる |
| 関係線のキー | Ctrl+Shift+R と Ctrl+L はブラウザが使う（再読み込み・アドレス欄）。線は今の引き方（箱の縁からドラッグ・ツールの「線」）で引ける |
| 発表・タスク・ガント | マインドマップの操作の外 |

## 6. 出典

いずれも 2026-12-16 に読んだ。

**MindManager**
- [M1] MindManager 21 のショートカット一覧: https://onlinehelp.mindjet.com/help/MindManager/21/EN/keyboard_shortcuts.htm
- [M2] MindManager 2017 利用者ガイド（PDF）: https://www.mindmanager.com/static/mm/docs/MindManager_2017_User_Guide_EN.pdf

**FreeMind・Freeplane**
- [F1] ショートカット（wiki）: https://freemind.sourceforge.io/wiki/index.php/Keyboard
- [F2] ドラッグ（wiki）: https://freemind.sourceforge.io/wiki/index.php/Drag_and_drop
- [F3] FreeMind 付属の説明の地図を HTML にしたもの（配布元と別の所の写し）: https://users.jyu.fi/~minurmin/math/projekti/esittelyt/freemind/src/freemind.html
- [F4] 利用者ガイド（PDF）: https://freemind.sourceforge.io/FreeMind%20User%20Guide%20by%20Shailaja%20Kumar%20(manual).pdf
- [F5] 0.9.0 の新機能（wiki）: https://freemind.sourceforge.io/wiki/index.php/FreeMind_0.9.0:_The_New_Features
- [F6] ソース（派生の freemind-mmx。キーの既定は `freemind.properties`、落とし先は `MainView.java`、左右の振り分けは `NodeAdapter.java`、枝の引き継ぎは `EdgeAdapter.java`。本家の版と違うことがある）: https://github.com/jiangxin/freemind-mmx
- [P1] Freeplane の最初の一歩: https://docs.freeplane.org/user-documentation/first-steps.html
- [P2] Freeplane のキー: https://docs.freeplane.org/user-documentation/hot-keys-and-beyond.html
- [P3] Freeplane の位置の調整: https://docs.freeplane.org/user-documentation/positioning-nodes.html
- [P4] Freeplane 1.12 のソース（キーは `mindmapmodemenu.xml`、標準の見た目は `standard-1.6.mm`、色は `AutomaticEdgeColorHook.java`、左右は `LayoutController.java`）: https://github.com/freeplane/freeplane/tree/1.12.x
- [P5] Freeplane のノードの説明: https://docs.freeplane.org/attic/new-wiki-initiative/understanding-nodes.html

**XMind**
- [X1] ショートカット: https://xmind.com/user-guide/preferences-shortcuts-new
- [X2] トピック: https://xmind.com/user-guide/topic-editing-new
- [X3] ＋ボタン: https://xmind.com/user-guide/add-topic-button ／ 浮いたトピック: https://xmind.com/user-guide/floating-topic
- [X4] 構造: https://xmind.com/user-guide/structure-new ／ 構造の使い分け: https://xmind.com/blog/how-to-combine-different-structures-in-xmind-and-why
- [X5] 図の並べ方: https://xmind.com/user-guide/map-style-new ／ 自由な配置: https://xmind.com/user-guide/advanced-layout-new
- [X6] 枝: https://xmind.com/user-guide/branch-new ／ 折りたたみ: https://xmind.com/user-guide/fold-unfold-subtopic-new
- [X7] 囲み: https://xmind.com/user-guide/boundary-new
- [X8] 要約: https://xmind.com/user-guide/summary-new ／ 関係線: https://xmind.com/user-guide/relationship-new
- [X9] 一覧の画面: https://xmind.com/user-guide/outliner-new ／ 絞り込み: https://xmind.com/user-guide/topic-filtering-new
- [X10] 用語: https://xmind.com/user-guide/xmind-glossary-new
- [X11] Markdown: https://xmind.com/user-guide/markdown-to-mind-map
- [X12] 書き出し: https://xmind.com/user-guide/export-new ／ 読み込み: https://xmind.com/user-guide/import-new
- [X13] XMind 3.5.1 のソース（非公式の写し。左右の振り分けは `RadialData.java`、型は `RadialStructure.java`・`ClockwiseRadialStructure.java`、既定の見た目は `defaultStyles.xml`）: https://github.com/juliuskunze/xmind

**VThink の今の仕様**: [README.md](../README.md)、[spec/A-editing-core.md](spec/A-editing-core.md)（1.7・1.12・1.16・1.17・R7・R22）、[spec-draft.md](spec-draft.md)（M1-e）、[milestone-aidd-gap.md](milestone-aidd-gap.md)（Kb1）、[clipboard.md](clipboard.md)
