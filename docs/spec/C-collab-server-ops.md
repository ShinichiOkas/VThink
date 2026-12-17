# C. 共同編集・サーバ・安全・運用・試験 — 仕様と振り返りレビュー

- 対象: 全体の作り（モジュールの地図）、Yjs のデータと同期、ディスク上の保存、ホストとゲスト、招待（共有）、プレゼンス、版のバッジ、設定、安全、`install.bat`／`start.bat`、試験の仕組み。
- 編集の核（箱・線・枠・レイアウトなど）は `A-editing-core.md`、添付・サムネイル・リンク・クリップボード・JSON・シート操作の中身は `B-files-io.md`。
- 意図の出どころ: `.pair-agent/requests/*.md`（師匠の原文）、`docs/spec-draft.md`（決定表 Q1〜Q20）、`docs/stage6-invite-notes.md` ほか `docs/*-notes.md`。
- 事実の出どころ: コードと試験（2026-12-10 時点の main `8f0dce3`）。
- 書き方: 「決定」は師匠が決めたもの。「実装の選択」は依頼が黙っていて実装が決めたもの。
- 2026-12-11 追記: 2026-12-10 に入った直し（サーバが落ちない・壊れた `.yjs` の退避・シート id の大文字小文字・控え・ゲストのファイル・ゲストの JSON 保存）と、そのあとの機能（PNG コピー・セルの同期・アイコン）を main `c262c20` のコードと試験に合わせた。`path:line` の行番号は、この追記で書いた所を除き作成時（`8f0dce3`）のもの。`server/main.js` は約 130 行、`server/share.js`・`server/sheets.js` も行が増えたので、ずれている。

---

## 1. 仕様

### 1.1 全体の作り

| 部品 | 置き場 | 役目 |
|---|---|---|
| ホストのサーバ | `server/main.js` | 1 プロセス。HTTP と WebSocket。既定で `127.0.0.1:5170` だけで待つ。シートごとに Y.Doc を 1 つメモリに持ち、ディスクに保存する |
| 共有（招待） | `server/share.js` | 共有中だけ、選んだ 1 つの NIC に 2 つ目の待ち受け（OS が選ぶポート）を開く。ゲスト用の入口、制御 API |
| 添付の置き場 | `server/blobs.js` | 中身の SHA-256 を名前にしたファイル。1 つ 50 MB まで |
| シートの一覧・作成 | `server/sheets.js` | 一覧・新規・複製・添付のコピー・控えの口（ホストの画面だけ） |
| シートのファイルの形 | `server/sheetdata.js` | Y.Doc を書く（待ちの部品を除く）・読む（一部だけ読めるかを返す）。`main.js` と `sheets.js` が使う（2026-12-12） |
| 控え（スナップショット） | `server/snapshots.js` | シートごとの控えを `<id>.history/` に書き、数を決めて古い物を消す（1.4） |
| ゲストのファイル | `server/guestfiles.js` | 添付を上げたのがホストかゲストかの記録、ゲストのファイルのダウンロードへの写し（MOTW）、Office に渡してよいか（1.4・B §1.13） |
| Office のサムネイル | `server/thumbs.js`・`tools/office-thumb.ps1` | ホスト PC の Office で PNG を作る |
| リンクの絵 | `server/linkthumb.js` | ホスト PC の Edge／Chrome をヘッドレスで起動して撮る。SSRF 対策のプロキシつき |
| 版の情報 | `server/buildinfo.js` | 版・コミット・コードの時刻。古いコードの検知 |
| 画面に渡す Yjs | `server/vendor-entry.js` | 起動時に esbuild でまとめ、`/vendor/yjs.js` で配る |
| 画面 | `web/index.html`・`web/js/*.js` | 素の JS と SVG。ビルド無し |

画面のスクリプトは `web/index.html:54-105` の順に読む（2026-12-11 に `c262c20` で数え直した）。全部が 1 つの名前空間 `window.VT` に載る。`web/js/main.js` が `VT.app` を作り、後ろのファイルが `VT.app` に機能を足す。

| 順 | ファイル（`web/js/`） | 中身 |
|---|---|---|
| 1 | `/vendor/yjs.js` | `window.Y`・`window.YWebsocketProvider` |
| 1 の次 | `viewonly.js` | つながっていない間は見るだけにする（§1.3）。ほかより先に入力を受けるため、この位置から動かさない |
| 2〜11 | `model.js` `kinds.js` `inner.js` `markdown.js` `nodekinds.js` `storage.js` `history.js` `geometry.js` `route.js` `layout.js` | データ・種類・保存（ブラウザ）・Undo・幾何・線の経路・レイアウト |
| 12〜21 | `groups.js` `frames.js` `contextmenu.js` `menus.js` `styleops.js` `layoutbar.js` `table.js` `cellsync.js` `view.js` `tableview.js` | グループ・枠・メニュー・書式・表・セルとノードの同期・描画 |
| 22〜41 | `tableui.js` `presence.js` `editor.js` `interaction.js` `tableresize.js` `attachments.js` `svgsanitize.js` `thumbs.js` `guestfiles.js` `docview.js` `linknode.js` `arrowshapes.js` `icons.js` `iconpalette.js` `richtext.js` `badges.js` `parts.js` `shapes.js` `innerui.js` `toolpalette.js` | 操作・プレゼンス・添付・サムネイル・ゲストのファイル・リンク・ブロック矢印・アイコン |
| 42 | `main.js` | `VT.app` の組み立て。接続・名前・ツールバー |
| 43〜52 | `shapetools.js` `imagegroup.js` `qrcode.js` `share.js` `version.js` `clipimage.js` `clipboard.js` `saveload.js` `sheets.js` `snapshots.js` | `VT.app` を前提に足す物。共有・版・PNG・クリップボード・保存・シート・控え |

1 つの URL が 1 つのシート: `/s/<シート id>`。シート id は `A-Z a-z 0-9 _ -` の 1〜64 文字（`server/main.js:26`）。大文字小文字は区別しない（2026-12-10、C-05）: 既にある綴り（開いているシート、無ければ `sheets/` の `.yjs` のファイル名）が正で、どれにも当たらなければ打った綴りのまま（`server/main.js` `canonSheet`。小文字にそろえるのではない）。

### 1.2 データ（Y.Doc）

1 シート = 1 つの Y.Doc。最上位の型:

| 名前 | 型 | 中身 | Undo |
|---|---|---|---|
| `nodes` | `Y.Map<id, Y.Map>` | 箱・グループ・表などの置き場（種類・親・位置・大きさ・見た目） | 対象 |
| `contents` | `Y.Map<id, Y.Map>` | 中身（文字・書式・添付の `hash` など）。化身は同じ中身を共有 | 対象 |
| `edges` | `Y.Map<id, Y.Map>` | 線（両端・経路・ラベル・矢印・線種） | 対象 |
| `settings` | `Y.Map` | シートの設定。今は `newEdgeRoute`（新しい線の形） | 対象外 |
| `styles` | `Y.Map` | 名前付きスタイル | 対象外 |

- 形の詳細は `web/js/model.js:7-28` と `A-editing-core.md`。
- 変更は `Model.apply(op)` だけを通る。自分の変更は origin `VT.LOCAL` の 1 トランザクション（`web/js/model.js:34`）。
- Undo は `Y.UndoManager` で **自分の変更だけ**を戻す（`web/js/history.js`）。他の人の変更は戻せない。
- 自分の 1 歩でも、他の人がロック中の物に触れるとき・他の人が書いた物ごと消すときは走らせず、トーストで知らせる（A §1.16「他の人の物を守る」）。ロックで断った 1 歩は残し、書き込みで断った 1 歩は積み荷から外す。
- 表の `rows`／`cols` は `Y.Array`、`cells`・`colW`・`rowH`・`cellColor` は `Y.Map`（`web/js/entity.js` の `toYEntity` は、取り込み・貼り付けでこれらの鍵がある表を必ずこの形で入れる。型の違う値は空の物になる。鍵が無ければ足さない）。この形でない表（ファイルや他の人の書き込みで入りうる）は、セルとノードの同期では「つながり無し」として読み飛ばし、他の操作を止めない。その表を編集すると、その時点の中身を持ったまま Yjs の型に直す（`table.js` の `sub`）。
- 同じ属性を同時に変えたら最後の書き込みが勝つ。別の属性は混ざる（spec 6）。

プレゼンス（Yjs の awareness。保存しない）:

| 欄 | 中身 |
|---|---|
| `user` | `{name, color}`。名前は自己申告（24 文字まで）。色は空いている色から選ぶ |
| `cursor` | `{x, y}`（世界座標）。30 ms に 1 回まで送る |
| `lock` | `{nodeIds, kind}`。`kind` は `move`・`edit`・`resize`・`rotate`（アイコンの回転）・`reconnect`・`bend`（A §1.0） |

- ロックは「同じ箱を取り合ったら clientID の小さい方が勝つ」（`web/js/presence.js:87-102`）。負けた側は手を離す（`app.onLockLost`）。
- 文字の編集は、その中身の化身を全部ロックする。動かすのはその化身だけ。
- 文字の編集は、線で同期しているセルと箱の一群（`cellsync.js`）も全部ロックする（セルを打っている間は、つながった箱も開けない。逆も同じ）。
- 「変えてよいか」は `presence.js` の `holderOf`（と `heldWhere`）が答える。削除・切り取りは、グループの中身・表のセルを誰かが操作中なら、その物を残す。残した物があれば、トーストは消した数と残した数を言う。
- 編集中の箱・線が他の人の操作（クリア・置き換え・控えから戻す・線の端の箱の削除など）で消えたら、編集欄を閉じてトーストで知らせ、打っていた文字をクリップボードに写す（`web/js/editor.js` の `closeIfGone`、試験 `s8_editor_gone`）。自分の操作で消えたときは黙って閉じる。
- 接続が切れている間は編集できない（見るだけ。下の「つながっていない間は見るだけ」。レビュー C-4 の「編集に入るとき知らせる」は 2026-12-17 にこれで置き換えた）。
- 接続が切れると、サーバがその接続のプレゼンスを消す（`server/main.js:163-170`）。ロックもすぐ消える。プレゼンスは最後にそれが届いた接続に結び付く（つなぎ直しの後に届いた物も。`server/main.js` の awareness の受け手）。
- つなぎ直したら、画面は相手のプレゼンスをすぐ受け直し、自分のプレゼンスを新しい時計で送り直す（`presence.js` `rejoin`）。相手の名前・ロックはつながった時点で見える。
- 相手の名前と色は、受けた画面が 1 回だけ検査する（`presence.js` `cleanUser`）: 名前は 24 文字まで、色は `#rrggbb` だけ（それ以外は既定の灰色）。ツールバーの人のチップは、名前・色・人数が変わったときだけ作り直す（カーソルの動きでは作り直さない）。
- ロックは画面の側で守る約束。サーバは見ていない。

### 1.3 同期の手順

- 画面は `YWebsocketProvider` で `ws://<今のホスト>/ws/<シート>` に繋ぐ（`web/js/main.js:38-39`、BroadcastChannel は使わない）。
- 中身は y-websocket の手順そのまま。種類 0 = 同期、1 = awareness（`server/main.js:84-85`）。
- 繋いだら、サーバが同期の 1 歩目と今のプレゼンスを送る（`server/main.js:197-208`）。
- サーバの Y.Doc が変わるたびに、そのシートの全接続へ差分を配る（`server/main.js:106-113`）。ホストの接続もゲストの接続も同じ Sheet に入る。
- 切れたら y-websocket が繋ぎ直す。閉じる理由が 4400〜4499 のときは繋ぎ直さない（下の表）。
- 最初の同期が終わると `VT.app.synced = true`（試験はこれを待つ）。

#### つながっていない間は見るだけ（2026-12-17、`web/js/viewonly.js`、試験 `s8_view_only`）

師匠の決め: サーバに届かない編集をさせない。つながっていないことがひと目で分かる。

- 「つながっている」= WebSocket がつながり、同期も終わっている（`app.canEdit()`）。ページを開いてから最初の同期までも編集できない。ホストもゲストも同じ。
- 効くのは画面の移動（右・中ボタンのドラッグ、Space＋左ドラッグ。Esc で戻る）と拡大／縮小（ホイール）、文書ノードの中のスクロールだけ。右クリックのメニューは開かない（中の「全体を表示」「ズームをリセット」も使えない）。
- 止める所は 2 つだけで、個々の機能には条件を書かない:
  1. 入力の入口: `index.html` で最初に読む `viewonly.js` が、window の捕捉段階で、操作の始まり（押す・クリック・キー・貼り付け・ドロップ・入力・送信など）を止める。動きと離すイベントは通す。
  2. 書き込みの口: `ydoc.transact`（`Model.apply`・貼り付け・開く・控えから戻す・シートの設定・スタイル）と Undo の 1 歩。遅れて届く書き込み（送り終えた画像、リンクの題など）もここで止まり、1 回だけ「変更できませんでした」と出す。**Y の Map を直接書く機能を足すときは `app.ydoc.transact` で包む。**
- 見せ方: トップバーは赤い「未接続」、図の上に「サーバーにつながっていません。見るだけできます」を出し続ける（操作しようとすると小さく揺れるだけ。操作のたびの通知は出さない）。パレットとボタンは薄くする。図の上に浮く物（棒・メニュー・入力中のダイアログ）は隠し、戻ったら入力中のまま出す。見せるだけの物（ホバーの拡大表示など）は `web/app.css` の除外の並びに足すと隠れない。開いた直後は 2 秒まで灰色の「読み込み中…」。
- 切れた瞬間: 編集中の文字はそこまでを残して編集欄を閉じる（日本語の変換中の文字も、変換前のまま残す）。ドラッグは始める前の位置に戻す。描きかけの図形と選んだ道具は片付ける。画面の移動は続く。選択は外す（戻った後に打ち続けたキーで、選んでいたトピックを書き換えないため）。
- 戻ったとき: 再読み込みなしでつなぎ直し、切れる直前の編集も同期で送る（ページを閉じずにいれば失われない）。
- 固まったサーバ（接続は残り、返事が無い）: 何も届かないまま 3 秒たったら自分のプレゼンスを送り直し（サーバは本人にも返す）、5 秒以内に何も届かなければ切ってつなぎ直す。気づくまで 8〜10 秒ほど（実測 6.8〜7.9 秒。直前まで動かしていれば長め）。y-websocket だけだと 30〜33 秒。

共有の待ち受けがゲストを切るときの理由（`server/share.js:20`）:

| コード | 理由 | ゲストの画面の文 |
|---|---|---|
| 4401 | キック | ホストによりこのセッションから外されました。 |
| 4402 | 期限切れ | 共有の期限が切れました。… |
| 4403 | 終了 | ホストが共有を終了しました。 |
| 4404 | リンク再発行 | このリンクは無効になりました。… |
| 4405 | IP が変わった | ホストの接続先が変わりました。… |
| 4406 | 最大人数に達している（離れていた人が戻ったとき） | 参加人数の上限に達しています。… |

切るときは理由のコードで閉じ、1 秒たっても閉じ終わらない接続は打ち切る（`server/share.js` `dropSession`）。閉じると決めた接続から届いた物は、そのときから図に入れない（`server/main.js` の受け口は、開いていて接続の表にある接続だけを読む）。

### 1.4 保存（ディスク）

既定の置き場は作業ツリーの `data/`（`--data-dir` で変えられる）。

```
data/
  settings.json                    ホストの設定（1.9）
  sheets/
    <id>.yjs                       シートの全状態（Yjs の update）
    <id>.meta.json                 {title}。題が id と違うときだけ
    <id>.blobs/<sha256>            添付。.up-* は受け取り中の一時ファイル
    <id>.history/<yyyymmdd-hhmmss-mmm>_<理由>_n<箱の数>.yjs   控え（その時点の全状態。下）
    <id>.corrupt-<yyyymmdd-hhmmss>[-<n>].yjs                  読めなかった保存ファイルを移した物・一部だけ読めたファイルの写し（下。シートの一覧には出ない）
  thumbs/
    <sha256>.png / <sha256>.fail   Office のサムネイル / 失敗の印（以後は試さない）
    link-<sha256(URL)>.png / .json リンクの絵とタイトル
  blob-origins/<sha256>.json       その中身を最初に上げたのがホストかゲストか・ダウンロードの写しの場所・Office を許したか
%TEMP%/vthink-thumb-*, vthink-link-*  作業用。リンク用は起動時に 10 分より古い物を消す
<ダウンロード>\VThink\<id>\<名前>   ゲストが上げたファイルの写し（Mark-of-the-Web 付き。data/ の外。B §1.13）
```

- 保存: 変更から 200 ms 後に、全状態を `<id>.yjs.tmp<pid>` に書いて `<id>.yjs` へ名前を変える（2026-12-12 から `server/sheetstore.js` `saveSheet`。それまでは `server/main.js`）。
- 保存の失敗（2026-12-12、レビュー S-04）: 書けなかったとき（ほかのプログラムがファイルを開いている・ディスクが一杯・ドライブが外れた）は、次の編集を待たずに 1・2・5・10・30 秒（以後 30 秒ごと）でやり直す。新しい編集はいつもどおり 200 ms 後に書く。失敗が続く間、ホストの画面の下に赤い知らせ「このシートを保存できていません。自動でやり直しています。」（失敗の回数と理由）が出て、保存できると消える。ゲストの画面には出ない。ホストの画面は 3 秒ごとに `/api/ping`（ホストの待ち受けだけが `save: {changes, unsaved, failing}` を返す）を見る（`web/js/snapshots.js`、試験 `s8_save_retry`・単体 `sheet_save_retry`）。
- データのフォルダは 1 つのサーバだけが使う（2026-12-12、レビュー S-11）: 起動すると `<data-dir>/vthink.lock` に pid・ポート・起動ごとの印（`boot`）を書く。同じフォルダを別のサーバが使っていて、そのポートの `/api/ping` が同じ印を返すときは、2 つ目は起動せず、そのサーバのページを開いて終わる（「VThink is already running with this data folder」。同じポートの二重起動と同じ扱い）。持ち主のプロセスが無い（強制終了・落ちた）か、印が合わない（pid の使い回し）・答えないときは、ロックを引き継いで起動する。終わるときに自分のロックだけ消す。ホストの待ち受けの `/api/ping` は `boot` も返す。
- **書くのは文書に入った物だけ**（2026-12-12、レビュー S6）: 前の部品がまだ届いていない update は Yjs が「待ち」（`pendingStructs` / `pendingDs`）としてメモリに持つ。保存・控え・新しいシート（複製など）のファイルには、待ちの部品を書かない（`server/sheetdata.js` `encode`・`normalise`）。待ちの部品は捨てずにメモリに残し、前の部品が届いて文書に入ったら、次の保存で書く（つなぎ直した直後の画面が、まだ送っていない変更より先に新しい変更を送る場合など）。受け口では断らない。
- 終了: Ctrl+C・SIGTERM・`exit` で全シートを保存する（`server/main.js:337-350`）。
- 読み込み: 最初に誰かがそのシートを開いたとき、ファイルから読む（`server/main.js:92-104`）。メモリからは下ろさない。
- **一部だけ読めるファイル**（2026-12-12、レビュー S6）: 読み込みで例外は出ないが、前の部品がファイルに無い部品が残る（前の版が書いた物）ときは、読めた中身で開く。その前に元のファイルを `<id>.corrupt-<時刻>.yjs` に**写し**（移さない）、読めた中身を `<id>.yjs` に書き直す（次の起動からは知らせが出ない）。写せなかったときは、この起動の間は保存しない。ホストの画面には赤い知らせ（「このシートのファイルの一部を読めませんでした。」「読めた中身で開いています。」・写した先）が出る（`server/main.js` `getSheet`・`keepCorruptAside` の `copy`、`web/js/snapshots.js`、試験 `s8_corrupt_sheet`・`tests/unit/sheet_save.test.js`）。
- **読めないファイル**（2026-12-10、C-04）: 読み込みで例外が出るときは、空のシートとして開くが、元のファイルを `<id>.corrupt-<時刻>.yjs` に移してから進む（同じ名前があれば `-2` から番号を付け、前に移した物を置き換えない）。移せなかったときは、そのシートをこの起動の間は保存しない（元のファイルに触らない）。ホストの画面には赤い知らせ（「このシートのファイルを読めませんでした。」・移した先・読めなかった理由・［控えから戻す…］［閉じる］）が出る。「閉じる」で知らせはこの起動の間出なくなる。ゲストの画面には出ない（`server/main.js` `keepCorruptAside`、`web/js/snapshots.js`、試験 `s8_corrupt_sheet`）。
- **控え**（2026-12-10、C-02。`server/snapshots.js`）: ホストのサーバが、シートの全状態を `<id>.history/` に書く。理由は 4 つ:

  | 理由 | いつ | 画面の表示 |
  |---|---|---|
  | `auto` | 編集中、保存のたびに、前の `auto`／`open` から 5 分（`--snapshot-ms`）以上たっていれば。箱が 0 のシートは取らない | 自動 |
  | `open` | 箱のあるシートをファイルから開いたとき、前の `auto`／`open` から 5 分以上たっていれば | 開いたとき |
  | `clear` | 1 回の変更で箱が全部消えたとき、または 5 つ以上かつ半分以上が消えたとき（「クリア」・大量の削除。誰の変更でも、ゲストのでも）、その**直前**の状態（最後の保存＋そのあとに届いた変更） | クリア・大量削除の直前 |
  | `restore` | ホストが「控えから戻す…」で戻す直前 | 控えから戻す直前 |
  | `replace` | ホストが「ファイルから開く…（置き換え）」で置き換える直前（画面が頼む。同じ id のファイルでも取る。取れなければ置き換えない。2026-12-12、レビュー F-3） | ファイルで置き換える直前 |

  - 残し方: `auto`＋`open` と `clear`＋`restore`＋`replace` の 2 組を別々に、それぞれ新しい 20 件と、直近 7 日の各日の最新 1 件を残し、ほかは消す。`clear`＋`restore`＋`replace` の組は、それより新しいどの控えよりも箱の多い控えも残す（最大 20 件。2026-12-12、レビュー S-06: 大きな「クリア」のあとに小さなクリアが続いても、大きい方の直前の控えが押し出されない）。同じ組の最新と中身が同じなら書かない。「置き換え」「戻す」の前に画面が頼んだとき、同じ組の最新がすでに今の中身ならそれを控えとし（応答 `{name, same: true}`）、書けなかったときは 500 を返して、画面は置き換えず・戻さず知らせを出す（2026-12-12、レビュー F-3 の残り）。
  - 名前の時刻（2026-12-12、レビュー S-16）: `<yyyymmdd-hhmmss-mmm>Z_<理由>_n<箱の数>.yjs`。時刻は UTC（PC の時間帯が変わっても順が狂わない）。それより前の名前（`Z` なし）は PC の地方時として読む。最新の `auto`／`open` の時刻が未来に見えるとき（時計が戻った）も、次の控えを取る。画面の表示は今までどおり地方時。
  - 戻す: ホストの画面の「ファイル ▾」→「控えから戻す…」（B §1.9）。ゲストの画面では灰色で、共有の待ち受けには控えの口が無い（試験 `s8_snapshots` が 404 を確かめる）。
- 消す・名前を変える口は無い。添付・サムネイル・リンクの絵・ゲストのファイルの写しも消えない（spec 3.4「掃除は後」）。`server/` を `unlink`／`rmSync` で grep すると、サーバが自分で消すのは、古い控え（上の残し方）・作業用の一時ファイルとフォルダ・撮り直して絵が取れなかったリンクの古い絵だけ。
- spec §5 の「1 シート＝1 ファイル（画像・添付も中に入る）」とは形が違う（3 章 C-13）。

### 1.5 ホストとゲスト

| 言葉 | 意味 | どう決まるか |
|---|---|---|
| ホスト | サーバを起動した PC の人。図の持ち主（決定 Q7） | ループバックの待ち受けから来た画面 |
| ゲスト | 招待リンクで入った人 | 共有の待ち受けから来た画面 |

- 画面は起動時に `GET /api/share/state` を読み、`role: 'host'|'guest'` で振る舞いを変える（`web/js/share.js:360-366`）。
- 認証は無い。名前だけ（決定 Q3）。

できることの表（「守り」= どこで止めているか。サーバ = サーバが断る。画面 = 画面が出さないだけ）:

| できること | ホスト | ゲスト | 招待を知らない LAN の人 | 同じ PC の別サイト（ブラウザ） | 守り |
|---|---|---|---|---|---|
| 図を見る・描く・消す・クリア | ○ | ○ | × | × | 図の中は全員同じ権利。ゲストの「クリア」も効く |
| 自分の変更を Ctrl+Z | ○ | ○ | — | — | 他人の変更は戻せない。他人がロック中の物・他人が書いた物を消す 1 歩は**画面**が断る |
| 他人のロックを無視して書く | × | × | — | — | **画面**（悪意ある画面なら書ける） |
| シートの設定（新しい線の形）・名前付きスタイル | ○ | ○ | × | × | 図と同じ（Y.Doc） |
| ファイルから開く（置き換え） | ○ | × | — | — | **画面**（`saveload.js:605-606`）。Y.Doc への書き込みなのでサーバは区別しない |
| ファイルを取り込む（追加） | ○ | ○ | — | — | — |
| JSON に書き出す（手元に保存） | ○ | ○ | — | — | 決定（2026-12-10・C-08）。添付もすべて JSON に入る |
| 添付を上げる・取り出す | ○（全シート） | ○（招待のシートだけ） | × | × | サーバ（`share.js:255-258`）。ゲストが上げた物はホストのダウンロードにも写す（B §1.13） |
| Office のサムネイルを頼む | ○ | ○ | × | △（`<img>` の GET は Origin が付かず通る。hash を知っている必要あり。推定） | サーバ。ただしゲストが上げたファイルは、誰が頼んでも 404 `why:'guest'`（ホストが右クリックで許したファイルだけ作る。C-03） |
| ゲストのファイルの印・「ダウンロードフォルダで開く」・Office を許す | ○ | × | × | × | サーバ（`/api/blob-origin/*` はループバックだけ。POST は `X-VThink: 1`） |
| 控えから戻す… | ○ | × | × | × | サーバ（控えの口はループバックだけ・`X-VT-Control`）＋画面（灰色） |
| リンクの絵を頼む | ○（社内アドレスは設定次第） | ○（公開アドレスだけ） | × | × | サーバ（`linkthumb.js:433`） |
| シートの一覧・新規・複製・切り替え | ○ | × | × | × | サーバ（ゲストの待ち受けに口が無い） |
| サムネイル・リンクの設定を変える | ○ | × | × | × | サーバ（同上＋`X-VThink: 1`） |
| 共有の開始・終了・キック・再発行 | ○ | × | × | × | サーバ（制御トークン＋Host/Origin） |
| 入室（`/j/<token>`） | — | ○ | トークンが要る | — | サーバ（128 ビット・1 分 20 回まで） |

### 1.6 招待（共有）

決定 Q15〜Q20（spec §5.1、詳細は `docs/stage6-invite-notes.md`）。実装は次のとおり。

- **待ち受けの分離**: ホストの画面は `127.0.0.1` だけ。共有中だけ、選んだ NIC の 1 アドレス・OS が選ぶポートに 2 つ目を開く（`share.js:312-332`）。`0.0.0.0` にはしない。既定で選ぶのはプライベート（RFC1918）だけ。
- **閉じる契機**: 共有を終了・期限・ホストの離脱（ループバックの WS が 0 本のまま 20 秒・`share.js:450-458`）・プロセス終了。閉じるとき WS を理由コードつきで切る。
- **リンク**: 128 ビットの乱数。期限 1／4（既定）／8 時間・手動。最初のアクセスで `vts<ポート>` クッキー（HttpOnly・SameSite=Strict）に換えて `/s/<シート>` へ移す（`share.js:285-310`）。
- **最大人数**: 「接続中か、30 秒以内に切れた人」で数える。入室（`/j/`）と WebSocket の受け入れの両方で数える（`share.js` `admit`）。数えられなくなった人が戻ってきたとき、空きが無ければ入れない（ページは 403、WebSocket は 4406）。
- **キック**: そのセッションを終わらせる。同じリンクから入り直すのは防げない（再発行で防ぐ。notes §4 に明記）。
- **ゲストの「届かない」と「終わった」**: ゲストの画面が「共有は終わりました」の覆いを出すのは、終わりが確かなときだけ（閉じる理由のコード・サーバーの答えの `ended`・期限の時刻を過ぎた）。状態の問い合わせ（3 秒ごと）が届かないだけなら覆いは出さず、ツールバーの「切断（再接続を試みています）」とタグの「ホストに届きません」で知らせ、つながれば続けられる。覆いを出したら問い合わせを止める。
- **終わったセッションの状態**: キック・再発行・終了などで終わったセッションにも、`GET /api/share/state` は理由つき（`ended.reason`）で答える。ほかの口は終わりの案内（410）。
- **IP の変化**: 3 秒ごとに見る。同じ NIC に新しい IP があれば開き直す（トークンは同じ・ゲストは新しいリンクが要る）。新しい待ち受けが開けてから切り替えて古い方を閉じる（`share.js` `rebind`）。開けなければ古い待ち受けのまま次の見回りでやり直し、3 回続けて開けなければ理由（`unbound`）つきで共有を終える。共有の状態は 1 つの欄（`opening`／`open`／`moving`／`closed`）で持つ。
- **診断**: 自分から共有 URL へ繋ぐ・ファイアウォールの受信の既定・外から届いた回数（`/__reach`）。
- **ホストが別のシートへ移ったとき**: 共有は元のシートのまま続く。ゲストは残る。ホストのバッジに「共有中（別のシート「x」）」（`docs/saveload-format.md:22`、`web/js/share.js:287`）。ホストがどのシートにも繋いでいない時間が 20 秒を超えたら終わる。
- **サーバの再起動・異常終了**: 共有の状態（トークン・セッション・待ち受け）はメモリにだけある。再起動や異常終了で共有は消え、ゲストのタグが「ホストに届きません」に変わる（添え書きに「共有が終わっていれば、ホストに新しいリンクを頼んでください」）（`web/js/share.js` `startGuest`）。続けるには新しいリンクが要る。図そのものはディスクに残る。
- 未実装（画面に「未実装」）: 参加の承認・中継（B）・WebRTC（C）・TLS・exe 化。

### 1.6.1 依頼が黙っていて、実装が決めたこと

| 項目 | 実装の選択 | 置き場 |
|---|---|---|
| 保存の間隔 | 変更から 200 ms 後に全状態を書く | `server/main.js:86` |
| ホストの離脱の猶予 | 20 秒（リロードを許すため） | `server/share.js:452` |
| 人数に数える猶予 | 切れてから 30 秒は数える | `server/share.js:106` |
| 入室の速度制限 | 同じ相手から 1 分に 20 回 | `server/share.js:291` |
| シート id | 大文字・小文字を区別しない。既にある綴りが正、`/s/<別の綴り>` は 302 で正の綴りへ、`/ws/`・`?sheet=`・共有の開始も正の綴りに読み替える（2026-12-10、C-05） | `server/main.js` `canonSheet`、`server/share.js`、`server/sheets.js` |
| 控えの間隔・残す数 | 編集中は 5 分ごと（`--snapshot-ms`）。「クリア」とみなすのは箱が全部、または 5 つ以上かつ半分以上消える変更。組ごとに新しい 20 件＋直近 7 日の各日の 1 件 | `server/main.js`（`MASS_DELETE_MIN`）、`server/snapshots.js` |
| 読めない保存ファイル | 空で開き、元を `<id>.corrupt-<時刻>.yjs` に移す。移せなければ保存しない | `server/main.js` `keepCorruptAside` |
| 一部だけ読める保存ファイル（待ちの部品が残る） | 読めた中身で開き、元を `<id>.corrupt-<時刻>.yjs` に写して、読めた中身で書き直す。写せなければ保存しない | `server/main.js` `getSheet`、`server/sheetdata.js` `read` |
| ゲストのファイルの保存先 | `<ダウンロード>\VThink\<シート>\`（`VTHINK_GUEST_DOWNLOADS_DIR` か `guestDownloadsDir` で変える） | `server/guestfiles.js` |
| 保存の置き場 | 作業ツリーの `data/` | `server/main.js:30` |
| 招待中にホストが別シートへ | 共有は元のシートのまま | `docs/saveload-format.md:22` |
| ゲストの書き出し | JSON に保存できる。添付もすべて入る（C-08・師匠の決定 2026-12-10） | `docs/saveload-format.md:7,14` |
| ゲストの「クリア」 | できる（C-02）。直前の状態を控え（`clear`）に残し、ホストが「控えから戻す…」で戻せる | `web/js/main.js:197-203` |
| Office のサムネイル | 既定オン・ゲストの上げたファイルは対象外（ホストが右クリックで明示したときだけ。C-03 対応済み） | `server/thumbs.js`・`server/guestfiles.js` |

### 1.7 HTTP／WS の口

ループバックの待ち受け（`server/main.js` `handleHttp`）。全部の要求で Host が `localhost`／`127.0.0.1`／`[::1]` であること、Origin があればそれもループバックで同じ Host であること（`share.js:463-470`）。

- 壊れた %-列のパス（`/%zz` など）は 400「bad url」。要求の処理で例外が出たら、その要求だけ 500 で答える。誰も受けなかった例外は `process.on('uncaughtException')` が記録して全シートを保存し、サーバは動き続ける（2026-12-10、C-01。試験 `s8_bad_url`）。共有の待ち受けも同じ（400・500）。
- `?sheet=` は正の綴り（1.1）に読み替えてから各口に渡す。

| メソッド・パス | 誰が | 条件・上限 |
|---|---|---|
| `GET /` | ホスト | `/s/<起動時のシート>` へ |
| `GET /s/<id>` | ホスト | `index.html`。id が規則外なら 400。綴りが正の綴りと違えば 302 で正の綴りへ |
| `GET /app.css` `/icons.css` `/js/*` `/icons/*` ほか `web/` の下 | ホスト | `web/` の外は 403 |
| `GET /vendor/yjs.js` | ホスト | 起動時に作った束 |
| `GET /api/ping` | ホスト | 版・上限・サムネイルとリンクの能力・`hostPage: true` |
| `WS /ws/<id>` | ホスト | id が規則どおりなら、無いシートもメモリに作る |
| `POST /blob?sheet=[&name=]` | ホスト | 本文そのまま。50 MB まで（超えたら 413）。トークン不要。上げた人を「ホスト」と記録（最初の 1 回だけ） |
| `GET /blob/<sha256>?sheet=[&name=&dl=1]` | ホスト | どのシートでも。画像（png/jpeg/gif/webp）だけその型、他は `attachment` |
| `GET /thumb/<sha256>?sheet=&ext=` | ホスト | そのシートにある添付だけ。200 PNG／202 作成中／404 なし。ゲストのファイルはホストが許すまで 404 `why:'guest'` |
| `GET /api/blob-origin/<sha256>` | ホスト | `{origin, saved, officeAllowed, downloads}`（`server/guestfiles.js`） |
| `POST /api/blob-origin/reveal {sheet, hash, name}`・`POST /api/blob-origin/office {hash}` | ホスト | `X-VThink: 1`。ゲストのファイルだけ（ほかは 404）。本文 4 KB まで読む |
| `GET /api/thumbs`・`POST /api/thumbs {enabled}` | ホスト | POST は `X-VThink: 1` |
| `POST /api/link {url, sheet, refresh?, own?}` | ホスト | `X-VThink: 1`。本文 8 KB。キュー 20 |
| `GET /linkthumb/<sha256>.png?sheet=` | ホスト | 作った絵だけ（作業は始めない） |
| `GET /api/linkthumbs`・`POST /api/linkthumbs {enabled?, private?}` | ホスト | POST は `X-VThink: 1` |
| `GET /api/sheets` | ホスト | `Sec-Fetch-Site` が別サイトなら 403 |
| `POST /api/sheets/create?title=` | ホスト | `X-VT-Control`。本文 = 空 か Yjs の状態（256 MB まで）。同名は 409 |
| `POST /api/sheets/copy-blobs {from,to,hashes}` | ホスト | `X-VT-Control` |
| `GET /api/sheets/snapshots?id=` | ホスト | `X-VT-Control`。`{id, snapshots: [{name, at, reason, nodes, size}], notice}`（`notice` は読めなかったファイルの知らせ） |
| `GET /api/sheets/snapshot?id=&name=` | ホスト | `X-VT-Control`。控えのバイト列。`name` は控えの名前の規則に合うものだけ |
| `POST /api/sheets/snapshots/take?id=[&reason=replace]` | ホスト | `X-VT-Control`。今の状態を `restore` の控えにする（戻す直前に画面が呼ぶ）。`reason=replace` なら `replace` の控え（ファイルで置き換える直前に画面が呼ぶ） |
| `POST /api/sheets/notice/dismiss?id=` | ホスト | `X-VT-Control`。読めなかったファイルの知らせを消す |
| `GET /api/share/state` | ホスト | 制御トークンは同じオリジン（または `Sec-Fetch-Site` 無し）にだけ入れる |
| `POST /api/share/start` `stop` `regenerate` `kick` `rebind` | ホスト | `X-VT-Control`。本文 10,000 字まで |
| `POST /api/share/_sim` | 試験 | `--share-test` のときだけ |

共有の待ち受け（`server/share.js:214-283`）。Host は見ない。クッキーが無ければ 403 の案内。

| メソッド・パス | 誰が | 条件 |
|---|---|---|
| `GET /__reach` | 誰でも | 固定の短い文。外から来た回数を数える |
| `GET /j/<token>` | トークンを持つ人 | 1 分 20 回／相手。期限・最大人数 |
| `GET /s/<共有シート>`・`GET /` | ゲスト | 他のシートは 403。大文字小文字だけ違う綴りは 302 で共有シートの綴りへ |
| `GET /app.css` `/icons.css` `/js/*` `/icons/catalog.json` `/icons/svg/*.svg` | ゲスト | この許可リストだけ |
| `GET /vendor/yjs.js`・`GET /api/ping`・`GET /api/share/state` | ゲスト | ping は全量（`hostPage` 無し）。state はゲスト用の短い形 |
| `POST /blob`・`GET /blob/<hash>` | ゲスト | `sheet` が共有シート。上げた物は「ゲスト」と記録し、ホストのダウンロードに写す（最初に上げたのがゲストのとき） |
| `GET /thumb/<hash>` | ゲスト | `sheet` が共有シート。ゲストのファイルは 404 `why:'guest'` |
| `POST /api/link` | ゲスト | 社内アドレスは取りに行かない |
| `GET /linkthumb/<hash>.png` | ゲスト | `sheet` が共有シート。社内ページの絵は出さない |
| `WS /ws/<共有シート>` | ゲスト | クッキー＋Origin の host が Host と同じ＋期限内 |
| それ以外 | — | 404 |

### 1.8 版のバッジ

- ツールバーに `v<版> · <コミット>[+dirty] · <コードの時刻>`。クリックで詳細をコピー（`web/js/version.js`）。
- 15 秒ごと（と繋ぎ直したとき）に `/api/ping` を読む。WS が切れている間は読まない。
- サーバの今のコードの時刻が起動時より新しい → 「サーバーが古いコードで動いています。start.bat を開き直してください」。
- 画面を読んだ時とサーバの版が違う → 「新しい版があります」＋［再読み込み］。
- コードの時刻 = `server/*.js` と `web/**` の一番新しい更新時刻（`server/buildinfo.js:43-48`）。

### 1.9 設定

| 置き場 | キー | 既定 | 変えられる人 |
|---|---|---|---|
| `data/settings.json` | `thumbsEnabled` | true（`thumbs.js:55`） | ホスト（右クリック→表示） |
| 〃 | `linkThumbs` | true（無ければオン・`linkthumb.js:281`） | ホスト |
| 〃 | `linkPrivate` | false | ホスト |
| 〃 | `guestDownloadsDir` | 無し（`<ダウンロード>\VThink`） | 画面からは変えられない（ファイルを書く）。指定したフォルダの直下に `<シート>\`。環境変数 `VTHINK_GUEST_DOWNLOADS_DIR` が勝つ（`server/guestfiles.js` `baseDir`） |
| Y.Doc `settings` | `newEdgeRoute` | `straight` | 全員（シートの設定） |
| Y.Doc `styles` | 名前 → 見た目 | 空（標準 6 種は本体に同梱） | 全員 |
| ブラウザ `localStorage` | `vthink.user.v1`（名前・色）、`vthink.camera.v2.<シート>`、`vthink.myicons`、`vthink.saveas.mode` | — | その人 |
| 起動の引数 | `[sheet] --port 5170 --data-dir --no-open --no-office`。試験用 `--share-bind --share-grace-ms --share-watch-ms --share-live-ms --share-test --snapshot-ms`（控えの間隔。既定 5 分） | — | 起動する人 |
| 環境変数 | `VTHINK_MAX_BLOB_BYTES` `VTHINK_GUEST_DOWNLOADS_DIR` `VTHINK_THUMB_TIMEOUT_MS` `VTHINK_LINK_FETCH_MS` `VTHINK_LINK_TIMEOUT_MS` `VTHINK_LINK_BROWSER` `VTHINK_LINK_DEBUG`。試験用 `VTHINK_THUMB_STUB=1`（Office があることにするが何も起動せず、決まった PNG を書いて hash を `/api/thumbs` の `stubRuns` に出す）`VTHINK_NO_REVEAL=1`（「ダウンロードフォルダで開く」でエクスプローラーを起動せず、パスだけ返す）`VTHINK_CODE_ROOT=<フォルダ>`（版の帯の「コードの時刻」を、そのフォルダの `server/`・`web/` から読む。`version_badge.py` が写しで使う） | — | 起動する人 |

`settings.json` は 2 つのモジュールが「読んで足して書く」で共有する（`thumbs.js:57-64`、`linkthumb.js:282-287`）。`server/guestfiles.js` は `guestDownloadsDir` を読むだけで書かない。

### 1.10 動かすのに要る物

| 物 | 要るか | 備考 |
|---|---|---|
| Windows | 実質必須 | Office のサムネイル・リンクの絵・`taskkill`・`netsh` を使う。他の OS ではそれらが「無し」になる |
| Node.js 26.14.0（持ち運び版） | 必須 | `install.bat` が `.tools\node` に取る（SHA-256 を照合） |
| npm の依存（`yjs` `y-websocket` `y-protocols` `lib0` `ws` `esbuild`） | 必須 | 版を固定（`package.json`） |
| Python 3.10 以上と Playwright | 試験だけ | `.venv` |
| Microsoft Office | 任意 | 無ければファイルの 1 行表示 |
| Edge か Chrome | 任意 | 無ければリンクはタイトルだけ |
| 管理者権限 | 不要 | 共有の初回に Windows の許可ダイアログが出ることがある（未確認） |

- 起動: `start.bat [sheet] [--port] [--data-dir] [--no-open]`。`.tools\node` と `node_modules` が無ければ止まる（`start.bat:8-20`）。
- 同じポートで VThink が動いていれば、ブラウザを開いて終わる（`server/main.js:296-319`）。

`install.bat` の作法との突き合わせ（確認済み）:

| 作法（グローバルの規則） | 状態 |
|---|---|
| リポジトリの根にある・先頭で `cd /d "%~dp0"` | ○ |
| 手順を `[n/6]` で出す | ○ |
| 必須の失敗は `exit /b 1` | ○（全手順） |
| pip の残骸（`~*`・`*.deleteme`）を掃除 | ○ |
| 最後に自己検査（venv の python か・依存がこの checkout か） | ○（python は venv、node は依存の読み込みと束の作成まで） |
| ASCII・CRLF・`.gitattributes` | ○ |
| submodule | 対象外（無い） |
| 稼働中の本体を検査して止まる（殺さない） | ×（3 章 C-15） |
| 依存の版を固定 | △ Node 側は固定、`requirements-dev.txt` は `playwright>=1.40` |

### 1.11 試験の考え方

- 本物のブラウザ（Playwright の Chromium）で、本物のマウス・キー・右クリックで通す（`tests/e2e/*.py`）。
- `tests/e2e/host.py` の `Host` が、空きポート・一時フォルダ・`--no-open` で自分のサーバを立てる。止めるときは強制終了（窓を閉じたのと同じ。保存が先に済んでいることも確かめる）。利用者の `data/` とブラウザには触らない。
- 2 人の試験は Alice と Bob の 2 つのブラウザ文脈。多くは 2 人ともループバック（2 人ともホスト役）。ゲストとして試すのは `--share-bind 127.0.0.1` で共有の待ち受けをループバックに立てる試験（作成時は 8 本。2026-12-11 に `share_bind` で数え直すと 14 本: 下の表の「ゲスト経路」）。
- 多くの試験が「再読み込み」と「サーバの再起動」の後に残ることを確かめる。
- 画面の写真は `tests/e2e/out/`。
- 全部を一度に回すのは `tests/e2e/run_all.py`（2026-12-12）。単体（`tests/unit/run.js`）を先に流し、e2e を 1 本ずつ別プロセス・期限つきで直列に流して、結果の表と落ちた本の出力の尻を出す。落ちた本があれば終了コード 1。本物の Office を起こす `s7_thumbs` は流さない。本物の Edge を起こす `s7_linknode` は `--no-browser` で外せる。2026-12-12 の 1 回目は 60 本が緑・約 24 分。
- 試験の土台は `tests/e2e/lib/`（2026-12-12）: `session()` が一時フォルダ・ホスト・ブラウザを起こし、文脈の全ページのエラーを集め（1 件でも落とす。再起動の段だけ `errors.restart()` の区間で接続切れの行を外し、わざと起こす行は `errors.allow()` で名指し）、失敗の道でも止めて消す。`quiet(page, ms)` はイベントを回しながら待つ（`time.sleep` の間はリスナーに何も届かない）。`wait_page_saved(host, page=…)` はホストのファイルがページの中身と同じになるまで待つ（強制終了の前の固定の待ちの代わり）。移したのは `stage1_smoke` から。ほかの本は触ったときに 1 本ずつ移す。

試験の一覧（2026-12-11 に数え直して `.py` が 61 ファイル。うち `host.py` `lib_ops.py` `mm_lib.py` `office_fixtures.py` は道具。作成時は 45 ファイル）:

| 群 | ファイル | ゲスト経路 |
|---|---|---|
| 段 1〜5 | `stage1_smoke` `stage2_sync` `stage3_attachments` `stage3_edges` `stage3_groups` `stage4_layouts` `stage5_table` `selection` `ux_create` `ux_edge_style` `ux_menu_groups` `ux_node_style` `version_badge` | なし |
| 段 6 | `s6_invite` `s6_edge_reconnect` `s6_frames` `s6_icons` `s6_image_resize` `s6_multi_badge` `s6_neworth` `s6_node_kinds` `s6_richtext` `s6_routing` `s6_style` | `s6_invite` |
| 段 7 | `s7_clipboard` `s7_clipboard_guest` `s7_docview` `s7_frame_resize_curve` `s7_image_group` `s7_inner_node` `s7_linknode` `s7_memo_resize` `s7_mindmap_radial` `s7_saveload` `s7_shapes` `s7_sheets` `s7_svg_thumb` `s7_table_resize` `s7_thumbs` `s7_toolpalette` | `s7_clipboard_guest` `s7_docview` `s7_linknode` `s7_saveload` `s7_sheets` `s7_svg_thumb` `s7_thumbs` |
| 段 7（2026-12-10 に追加） | `s7_shape_routes` `s7_icon_paths` `s7_paste_rules` `s7_guest_files` `s7_guest_save` `s7_file_resize` `s7_clip_png` `s7_cell_sync` `s7_icon_arrows` `s7_icon_rotate` `s7_arrow_stretch` `s7_icon_flip` | `s7_guest_files` `s7_guest_save` `s7_cell_sync` |
| 段 7（2026-12-11 に追加） | `s7_guest_icon_download` `s7_guest_sheetcopy_download` | `s7_guest_icon_download` `s7_guest_sheetcopy_download` |
| 段 8（2026-12-10 のレビューの直し） | `s8_bad_url`（C-01）`s8_corrupt_sheet`（C-04）`s8_sheet_case`（C-05）`s8_snapshots`（C-02） | `s8_bad_url` `s8_sheet_case` `s8_snapshots` |
| マイルストーン | `milestone_aidd.py`（＋`lib_ops.py`。`mm_lib.py` はマインドマップの試験〈`s7_mindmap_radial`・`s7_clipboard`〉の道具） | なし |
| 性能 | `tests/perf/perf_scale.py`（合否ではなく数字） | なし |

`milestone_aidd.py`（マイルストーン M1、`docs/milestone-aidd-gap.md` §7）:

- 参照図と同じ形の合成図（枠 5 段の入れ子・カード・バッジ・アイコン・帯・線とラベル）を、本物の操作だけで描く。
- `lib_ops.py` が操作を数える。予算は 700 操作。
- 要素の種類ごとに「OK／未実装（スライス名）／要ドライバ」を出す。未実装は落とさない。
- 結果は `tests/e2e/out/milestone_aidd_report.json` と全体の写真。
- `--ref-svg` で本物の参照図の数だけ読む口はあるが、再現のドライバは未実装。

揺れの歴史（git の履歴から）: 負荷の高い PC での揺れを直したコミットが 10 件以上ある。直し方は「固定の待ち → 条件を待つ」「待ちの上限を 30 秒へ」「入力の前にフォーカスを待つ」「再起動の試験はブラウザの接続失敗の行だけ無視する」（`host.py:101-106`）。

---

## 2. 実装の対応表

| 項目 | 実装 | 試験 |
|---|---|---|
| 1 URL = 1 シート、id の規則 | `server/main.js:26,269-274`、`web/js/main.js:6-7` | `stage1_smoke` ほか全部 |
| id の大文字小文字（正の綴り・302・一覧で 1 つ） | `server/main.js` `canonSheet`、`server/share.js`、`server/sheets.js`（`list`） | `s8_sheet_case`（ゲストを含む） |
| Y.Doc の形・`apply` | `web/js/model.js:7-60,181-270` | `stage2_sync` ほか |
| 自分の変更だけ Undo | `web/js/history.js` | `stage2_sync`（Bob の Ctrl+Z）。他の人の物を守る: `s8_undo_guard`、`tests/unit/undo_guard.test.js` |
| 同期（y-websocket 手順） | `server/main.js:84-209`、`web/js/main.js:38-39,161-164` | `stage2_sync` |
| つながっていない間は見るだけ・固まったサーバに気づく | `web/js/viewonly.js`、`web/app.css`（`.view-only`）、`web/js/main.js`（`renderToolbar`） | `s8_view_only`（サーバを本当に止める・固める。ゲスト・日本語の変換中を含む） |
| プレゼンス・ロック・取り合い | `web/js/presence.js:57-139`、`server/main.js:115-127,163-170` | `stage2_sync`（カーソル・ロック・切断で解除） |
| 保存（200 ms・一時ファイル＋改名）・終了時の保存 | `server/main.js:131-155,337-350` | 各試験の「再起動で残る」 |
| 読み込み（壊れたファイル: 退避・知らせ・保存しない） | `server/main.js` `getSheet` / `keepCorruptAside` / `saveSheet`（`noSave`）、`web/js/snapshots.js`（`showNotice`） | `s8_corrupt_sheet` |
| 控え（取る・残す・戻す） | `server/snapshots.js`、`server/main.js`（`afterTransaction` の大量削除の判定・`snapshotBefore`）、`server/sheets.js`（控えの口）、`web/js/snapshots.js` | `s8_snapshots`（ゲストのクリア・ゲストに口が無いこと・残し方）、`s8_corrupt_sheet` |
| 壊れた URL で落ちない | `server/main.js`（`handleHttp` の try・`uncaughtException`）、`server/share.js`（`shareHandler`） | `s8_bad_url`（ホストと共有の両方の待ち受け） |
| ゲストのファイル | `server/guestfiles.js`、`server/blobs.js`（`onStored`）、`server/sheets.js`（copy-blobs の `onBlobsCopied` → `noteCopied`）、`server/thumbs.js`（`officeAllowed`）、`web/js/guestfiles.js` | `s7_guest_files`、`s7_guest_icon_download`、`s7_guest_sheetcopy_download`（シートとして保存＝全体・選択部分でも新しいシートのダウンロードへ写す） |
| シートの一覧・新規・複製 | `server/sheets.js:54-160`、`web/js/sheets.js` | `s7_sheets` |
| 添付の置き場 | `server/blobs.js:34-116` | `stage3_attachments`、`s7_clipboard_guest` |
| 共有の待ち受け・許可リスト | `server/share.js:214-283` | `s6_invite`、`s7_thumbs`、`s7_linknode`、`s7_sheets`、`s7_docview` |
| 入室・クッキー・速度制限 | `server/share.js:285-310` | `s6_invite` |
| ゲストの WS（クッキー・Origin） | `server/share.js:316-327` | `s6_invite` |
| 期限・終了・再発行・キック・IP 変化 | `server/share.js:334-447` | `s6_invite` |
| ホストの離脱で終了 | `server/share.js:450-458` | `s6_invite`（最後の段） |
| ホストが別シートへ移っても共有は続く | `web/js/share.js:267,287`、`web/js/sheets.js:6-7` | `s7_sheets`（段 6） |
| 制御 API（トークン・Host/Origin） | `server/share.js:463-512`、`server/main.js:251,283` | `s6_invite`（HTTP の Host/Origin/トークン、ループバックと共有の WS の Origin 拒否 `s6_invite.py:246-248`） |
| ゲストの画面（バッジ・終了の覆い） | `web/js/share.js:293-358` | `s6_invite` |
| ゲストは置き換え・新規シート・控えから戻す… 不可 | `web/js/saveload.js:605-606,669`、`web/js/sheets.js`（`file-restore` ほか） | `s7_saveload`、`s7_sheets`、`s8_snapshots` |
| ゲストの JSON 保存（添付をすべて同梱） | `web/js/saveload.js`（`EMBED_ALL`） | `s7_guest_save` |
| Office のサムネイル・設定 | `server/thumbs.js`、`tools/office-thumb.ps1` | `s7_thumbs`（本物の Office を起動する）、`s7_guest_files`・`s7_file_resize`（`VTHINK_THUMB_STUB=1` で Office を起こさない） |
| リンクの絵・SSRF の守り・設定 | `server/linkthumb.js:88-118,200-240,417-501` | `s7_linknode`（本物の Edge を起動する） |
| 版のバッジ・古さの検知 | `server/buildinfo.js:34-62`、`web/js/version.js` | `version_badge` |
| 設定ファイル | `server/thumbs.js:54-64`、`server/linkthumb.js:279-287` | `s7_thumbs`、`s7_linknode` |
| CSP | `web/index.html:5` | `s7_docview`（枠の中の文書） |
| 同じポートの二重起動 | `server/main.js`（`probeExisting`） | 試験なし |
| 同じデータのフォルダの二重起動（2026-12-12、S-11） | `server/datalock.js`、`server/main.js`（`takeDataLock`） | `s8_data_lock`・単体 `datalock` |
| `install.bat`・`start.bat` | `install.bat:1-94`、`start.bat:1-22`、`tools/get-node.ps1` | 試験なし（手で流す） |
| 試験の土台 | `tests/e2e/host.py` | — |
| マイルストーンの計測 | `tests/e2e/milestone_aidd.py`、`lib_ops.py` | 自身 |

---

## 3. レビュー

確かめ方: 「確認済み」はコードを読み、必要なら使い捨ての台本で実際に起こした。台本は自分のサーバ（空きポート・一時フォルダ）だけを使い、利用者の `data/` と動いている本体には触れていない。「推定」はコードから導いたが起こしていない。

### 3.0 確かめて問題が無かった所

- 共有の待ち受けの許可リストは、画面が読みに行く全部の口（`fetch`・`src`・`href` を grep）を覆っている。ゲストに要る口の抜けも、ホスト専用の口の漏れも無い（確認済み）。`/api/sheets`・`/api/thumbs`・`/api/linkthumbs`・`/api/share/*` の POST はゲストの待ち受けに無く、試験もある（`s6_invite:233-245`、`s7_sheets:472`、`s7_thumbs:341`、`s7_linknode:464`）。
- ループバックの全要求（WS を含む）で Host と Origin を見ている（`server/main.js:251,283`）。別サイトのページから POST・WS を開く経路は Origin で止まる（確認済み・コード）。
- 保存は一時ファイル＋改名。途中で落ちても半端なファイルは残りにくい（確認済み・コード）。
- `install.bat` はグローバルの作法をほぼ満たす（1.10 の表）。

### 3.1 指摘

| # | 種類 | 重さ | 確かさ | 要旨 |
|---|---|---|---|---|
| C-01 | 不具合・安全 | 高 | 確認済み | ゲストの 1 回の編集でホストのサーバが落ち、開き直すたびにまた落ちる |
| C-02 | 設計上のリスク | 高 | 確認済み（コード） | 図の履歴・控えが無い。ゲストの「クリア」をホストは戻せない |
| C-03 | 安全 | 高 | 推定 | ゲストが上げた Office ファイルを、既定でホストの Office が開く |
| C-04 | 不具合 | 中 | 確認済み | 壊れた `.yjs` は空で開き、最初の編集で上書きして元が消える |
| C-05 | 不具合 | 中 | 確認済み | `/s/default` と `/s/Default` が同じファイルを奪い合い、片方の編集が消える |
| C-06 | 安全 | 中 | 確認済み（コード） | ゲストがホストの資源を上限なしに使える |
| C-07 | 安全 | 中 | 確認済み（コード） | CSP が `frame-src` だけ。XSS が 1 つあればホストの全操作が奪われる |
| C-08 | 仕様との食い違い | 中 | 確認済み | ゲストがシート全体を JSON で手元に保存できる |
| C-09 | 運用 | 中 | 確認済み | `s7_thumbs.py` が断りなく本物の Office を起動する |
| C-10 | 試験の穴 | 中 | 確認済み | 一括実行が無い。新しい失敗経路とゲスト経路の試験が薄い |
| C-11 | 運用 | 中 | 確認済み | `data/` が作業ツリーの中で、控えも無い |
| C-12 | 試験の穴 | 低 | 確認済み | 「起きないこと」を確かめる固定の待ちが残る |
| C-13 | 仕様との食い違い | 低 | 確認済み | 仕様・メモが新しい口と保存の形に追いついていない |
| C-14 | 運用 | 低 | 確認済み | 消す口が無く、`data/` は増える一方 |
| C-15 | 運用 | 低 | 確認済み（一部推定） | `install.bat` が稼働中の本体を見ない・Playwright の版が固定でない |
| C-16 | 安全 | 低 | 確認済み（コード） | リンクの絵はシートに結び付いていない |
| C-17 | 設計上のリスク | 低 | 確認済み（コード） | ホストの離脱の判定がゆるい |
| C-18 | 設計上のリスク | 低 | 確認済み（コード） | ロック・名前・ホスト専用の操作は画面の約束だけ |
| C-19 | 運用 | 低 | 確認済み | `version_badge.py` が本物の `web/app.css` の時刻を動かす |
| C-20 | 設計上のリスク | 低 | 推定 | 大きな図で保存がサーバを止める |
| C-21 | 安全 | 低 | 推定 | ホストの「サムネイル更新」でゲストの URL に社内アドレスの許可が付く |
| C-22 | 安全 | 低 | 確認済み（コード） | ゲストの `/api/ping` が設定と版を見せる |

#### C-01 ゲストの 1 回の編集でホストのサーバが落ち、開き直すたびにまた落ちる（不具合・安全／高／確認済み）

- **状態（2026-12-10）: 直した**。ループバックの待ち受けも解読を try で囲んで 400。要求の処理を丸ごと try で囲み、失敗はその要求だけ 500（共有の待ち受けも同じ）。`process.on('uncaughtException')` は記録して全シートを保存し、サーバは動き続ける。画面は `hash` を `/^[0-9a-f]{64}$/` で確かめてから URL にし、外れた添付は「壊れたファイル」のカードで描いて要求しない（B §1.1）。試験 `tests/e2e/s8_bad_url.py`（両方の待ち受けへの壊れた %-列、ゲストが書いた壊れた hash、再起動後に開き直す）。

- 根拠:
  - `server/main.js:252` は `decodeURIComponent(url.pathname)` を try の外で呼ぶ。`%E0%A4%A` のような壊れた %-列で `URIError` を投げ、全体の例外処理も無い。プロセスが終わる。共有の待ち受けは try の中（`share.js:219-220`）なので落ちない。
  - 画面は添付の `hash` を確かめずに URL を作る（`web/js/attachments.js:23`、`web/js/thumbs.js:194`）。`hash` は共有の Y.Doc の中身で、ゲストも書ける。
  - 使い捨ての台本で起こした: ゲストが `hash: '%E0%A4%A'` の画像ノードを 1 つ足す → ホストの画面がループバックへ `/blob/%E0%A4%A` を読みに行く → サーバが終了コード 1 で落ち、ログに `URIError`。そのノードはディスクに保存されていて、再起動してシートを開くとまた落ちた。
  - ブラウザで開いた別サイトの `<img src="http://127.0.0.1:5170/%E0%A4%A">` でも落ちる（サーバが落ちることは確認済み。ブラウザがそのサイトから 127.0.0.1 へ送るかはブラウザのローカルネットワークの制限しだいで推定）。
- 影響: 共有は全員切れる。シートは開くたびに落ちるので、ファイルを手で直すまでそのシートが使えない。
- 推奨: `main.js:252` の解読を try で囲んで 400 を返す。画面でも `hash` を `/^[0-9a-f]{64}$/` で確かめてから URL を作る（`clipboard.js` と `saveload.js` は既に確かめている）。`process.on('uncaughtException')` で記録して保存し、落ちない作りにする。ゲストが書ける全ての文字列が URL・パスに入る所を洗う。

#### C-02 図の履歴・控えが無い。ゲストの「クリア」をホストは戻せない（設計上のリスク／高／確認済み・コード）

- **状態（2026-12-10）: 控えと「控えから戻す…」を作った**（1.4、B §1.9。`server/snapshots.js`・`web/js/snapshots.js`、試験 `tests/e2e/s8_snapshots.py`）。推奨のうち「ゲストの画面では『クリア』を出さない」はしていない。ゲストの「クリア」は今も効き（`web/index.html:32`、s8_snapshots 3 で Bob が押す）、その直前の状態を控え（`clear`）に残してホストが戻す形にした。

- 根拠:
  - 「クリア」のボタンは全員の画面にあり、ゲストの画面でも隠していない（`web/index.html:32`、`web/js/main.js:197-203`、`web/js/share.js:293-304` はバッジを足すだけ、`web/app.css` にも隠す規則は無い）。確認のダイアログは出る。
  - Undo は自分の変更だけ（`history.js:14`）。ゲストのクリアや大量の削除を、ホストの Ctrl+Z は戻せない。ゲストが抜けると誰も戻せない。
  - 保存は 200 ms 後に全状態を上書き（`server/main.js:131-148`）。前の版・控え・履歴は残らない（`grep backup|snapshot` で 0 件）。
  - 決定 Q3（認証なし）と notes §4「悪意ある参加者… 図の改変は防げない」は受け入れ済み。ただし「戻す手段が無い」ことは仕様に書かれていない。
- 影響: 決定 Q7「図はホストの持ち物」なのに、誤操作 1 回で図が消え、戻せない。C-04・C-05 の消失も同じ根から来る。
- 推奨: シートごとに一定間隔の控え（例: 共有の開始時と 10 分ごと、`data/sheets/<id>.history/`、数を決めて古い物を消す）と、ホストの「前の版に戻す」を作る。ゲストの画面では「クリア」を出さない（置き換えと同じ扱い）。

#### C-03 ゲストが上げた Office ファイルを、既定でホストの Office が開く（安全／高／推定）

- 根拠:
  - Office のサムネイルは既定でオン（`server/thumbs.js:55`）。ゲストは `/blob` に上げて `/thumb/<hash>?ext=docx` を頼める（`share.js:259-262`）。誰が上げたかは記録していない。
  - `tools/office-thumb.ps1` は読み取り専用・マクロ無効（`AutomationSecurity = 3`）・警告無しで開く（同 61-88 行）。COM で開くので保護ビューは効かない。
  - マクロを止めても、文書の外部テンプレート・リンク・フィールドで外へ取りに行くこと、Office の読み込み処理の穴は残る。同じ LAN の相手がファイル共有の置き場を指せば、ホストの Windows の資格情報（NTLM）が相手に渡りうる。
  - spec 3.4 はこの切り替えを決めている（ホストが切れる・既定オン）。危険の中身までは書いていない。
- 影響: 招待した相手が悪意を持つと、ホスト PC と社内の資格情報が狙える。
- 推奨: 既定を「ホストが置いたファイルだけサムネイルにする」へ。上げた人（ホスト／ゲスト）を添付の記録に残す。ゲストのファイルはホストが明示したときだけ作る。危険を spec 3.4 に書く。師匠の判断が要る（既定の見直し）。
- 対応（2026-12-10・師匠の判断「招待した側が挙げたファイルは、ホスト側にダウンロード保存してください」）: ゲストの添付はインターネットからのダウンロードと同じ扱い。上げた人は受けた待ち受けで決めて記録する（`server/guestfiles.js`・`<data>/blob-origins/<hash>.json`・最初に上げた人）。ゲストのファイルはホストの「ダウンロード\VThink\<シート>\<名前>」に写し、MOTW（`Zone.Identifier`・`ZoneId=3`）を付ける（保存先は環境変数 `VTHINK_GUEST_DOWNLOADS_DIR` か `settings.json` の `guestDownloadsDir` で変えられる。環境変数が勝つ）。ホストの Office ではサムネイルを作らない（`/thumb` は 404 `why:'guest'`）。ホストの画面だけ、カードに「ゲストから」の印、右クリックに「ダウンロードフォルダで開く」「Office でサムネイルを作る（ゲストのファイル）」。試験 `tests/e2e/s7_guest_files.py`（Office を起こさない差し替え）。ホストが明示して作るときは COM で開くので、保護ビューは効かない（明示した 1 件だけ）。
- 追記（2026-12-11）: ホストが「VThink のシートとして保存」（全体・選択部分）でシートを複製したときも、ゲストのファイルを新しいシートのダウンロードのフォルダへ写す（それまでは添付をサーバの中で写すだけで、写しが無かった。B §1.13、`server/guestfiles.js` `noteCopied`、試験 `tests/e2e/s7_guest_sheetcopy_download.py`）。

#### C-04 壊れた `.yjs` は空で開き、最初の編集で上書きして元が消える（不具合／中／確認済み）

- **状態（2026-12-10）: 直した**。元のファイルを `<id>.corrupt-<時刻>.yjs` に移してから空で開き、ホストの画面に赤い知らせを出す。移せなければこの起動の間は保存しない（1.4）。試験 `tests/e2e/s8_corrupt_sheet.py`。

- 根拠: `server/main.js:96-100` は読み込みに失敗しても空の Y.Doc で続け、控えを取らない。最初の変更で `saveSheet` が全状態を上書きする。
- 台本で起こした: 正しいファイルを半分に切った `broken.yjs` を置いて開く → 中身は空 → 1 つ書く → 再起動すると、元の中身は消え、書いた 1 つだけ。
- 影響: ディスクの障害や手でのコピーの失敗のあと、気づかないまま元が消える。
- 推奨: 読み込みで失敗・異常があれば、元のファイルを `<id>.yjs.broken-<時刻>` に移してから進め、画面に知らせる。C-02 の控えから戻せるようにする。

#### C-05 `/s/default` と `/s/Default` が同じファイルを奪い合う（不具合／中／確認済み）

- **状態（2026-12-10）: 直した**。推奨の「小文字に正規化」ではなく、既にある綴りを正にする（`canonSheet`。1.1）。`/s/<別の綴り>` は 302、`/ws/`・`?sheet=`・共有の開始・コピー・控えの口も正の綴りに読み替え、一覧は 1 つにまとめる。試験 `tests/e2e/s8_sheet_case.py`。

- 根拠:
  - シート id の規則は大文字・小文字を区別する（`server/main.js:26`）。メモリのシートも区別して持つ（`main.js:92-104`）。
  - Windows のファイル名は区別しないので、2 つの Y.Doc が同じ `default.yjs` に保存する。
  - 新規作成だけは小文字で比べて重ならないようにしている（`server/sheets.js:115`）。`/s/<id>` と `/ws/<id>` から開く経路は比べない。
- 台本で起こした: `default` に 1 つ、`Default` に 1 つ書く → 再起動後、ファイルは `Default.yjs` だけで、`default` 側の変更は消えていた。一覧には `default` と `Default` が両方出た。
- 影響: URL を手で打つ・別の大文字小文字のリンクを開くだけで、図が黙って消える。
- 推奨: id を小文字に正規化する（違う形で来たら正規の形へ転送する）。一覧も正規化した id で 1 つにする。

#### C-06 ゲストがホストの資源を上限なしに使える（安全／中／確認済み・コード）

- 根拠:
  - 添付は 1 つ 50 MB まで（`blobs.js:15`）。数・合計の上限は無い。ゲストも上げられる。
  - WS の 1 メッセージの上限は `ws` の既定 100 MiB のまま（両方の待ち受けで `new WebSocketServer({ noServer: true })`）。図の大きさの上限も無い。
  - `/api/link` はゲストの頼みで、ホストの Edge が公開ページを開く（キュー 20・1 件 40 秒まで）。頼む速さの制限は無い（`linkthumb.js:423-450`）。作った絵は消えない。
  - 入室の速度制限（1 分 20 回）は `/j/` だけ。
- 影響: ゲストがホストの PC のディスク・メモリ・CPU を使い切れる。ホストの IP から、ゲストが選んだサイトへの訪問が続く。
- 推奨: 共有ごとの添付の合計上限、`maxPayload` を図の想定に合わせて下げる、`/api/link` と `/blob` の速さの制限をゲストに付ける。決定 Q3（信頼できる相手）を前提にするなら、その前提を spec §5.1 に書く。

#### C-07 CSP が `frame-src` だけ（安全／中／確認済み・コード）

- 根拠: `web/index.html:5` の CSP は `frame-src about: data: blob:` だけで、`script-src`・`object-src`・`base-uri` が無い。ループバックの応答には画面を枠に入れさせない指示（`X-Frame-Options`・`frame-ancestors`）も無い。ホストの画面は同じオリジンから制御トークンを読める（`share.js:488-493`）。
- 影響: ゲストが書いた中身（文字・Markdown・SVG・ファイル名）で XSS が 1 つでも起きると、共有の操作・シートの作成・設定の変更までホストの権限で動く。今の描画は `textContent` と許可リストで守っている（`innerHTML` を使う所は Markdown の変換後か固定の文字）が、守りが 1 層しかない。別サイトがホストの画面を見えない枠に入れて押させること（クリックジャッキング）も止めていない（推定）。
- 推奨: `default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; img-src 'self' blob: data:; frame-src about: data: blob:` を基本に、要る所だけ緩める。ループバックの応答に `X-Frame-Options: DENY`（または ヘッダの CSP で `frame-ancestors 'none'`）。

#### C-08 ゲストがシート全体を JSON で手元に保存できる（仕様との食い違い／中／確認済み）

- **状態（2026-12-10）: 師匠の決定で解決**。原文「招待した側はJSON保存できて良いです。むしろできるようにしてください。ただしその場合は添付ファイルもダウンロードすること」。ゲストの JSON 保存（Ctrl+S・名前を付けて保存・選択部分の保存）を正とし、添付はすべて JSON に入れる（`docs/saveload-format.md`「添付」、試験 `tests/e2e/s7_guest_save.py`）。

- 根拠:
  - spec §5「推奨（Q7 からの解釈）: 参加者の手元には保存しない。参加者に渡すかどうかは、ホストが書き出して決める」。notes §9「ゲストの終了表示は不透明な覆いで図を隠す（Q7: ゲストはコピーを持たない）」。
  - 実装は「保存（JSON）」「名前を付けて保存 → JSON」をゲストにも出す（`docs/saveload-format.md:7,14`、`web/js/sheets.js:169`）。
  - 依頼（2026-12-09「シートのセーブ/ロードを追加」）はゲストについて黙っている。実装が選んだ。
  - そもそもクリップボードのコピーでも持ち出せるので、Q7 の解釈は強制できない。
- 影響: 仕様の推奨と実装が逆。ホストの「持ち物」の意味が仕様と食い違う。
- 推奨: 師匠の判断が要る。推奨は「ゲストの書き出しは許す（クリップボードで既に持ち出せる）と決め、spec §5 と notes §9 を直す」。止めるなら、書き出しとコピーの両方をホストの設定にする。

#### C-09 `s7_thumbs.py` が断りなく本物の Office を起動する（運用／中／確認済み）

- 根拠: 冒頭の説明どおり、Office があれば本物の PowerPoint・Word・Excel を起動し、時間切れの試験では自分が起動した Word を止める（`s7_thumbs.py:1-16,361`）。起動を選ぶ引数・環境変数は無い。`s7_linknode.py` も本物の Edge をヘッドレスで起動する。
- 影響: 試験を全部回す人の PC で、作業中に Office が動く。師匠の作業の邪魔になりうる。
- 推奨: 本物の Office・Edge を使う部分は、環境変数（例: `VT_REAL_OFFICE=1`）を付けたときだけ走らせ、既定は `--no-office` の部分だけにする。

#### C-10 一括実行が無い。新しい失敗経路とゲスト経路の試験が薄い（試験の穴／中／確認済み）

- 根拠:
  - 一括で回して結果をまとめる台本が無い（README に 1 本ずつ）。全部が緑かを機械で言えない。
  - 試験の無い経路（`tests/` を grep して該当なし）: C-01（壊れた %-列）・C-04（壊れたファイル）・C-05（大文字小文字）・同じポートの二重起動・ゲストの添付の量。ループバックと共有の WS の Origin 拒否は試験がある（`s6_invite.py:246-248`）。
  - ゲスト（共有の待ち受け越し）で試すのは 8 本。アイコン・画像のまとまり・枠・表・内部ノードなどの「Bob」はループバックのホスト役で、ゲストの許可リストを通っていない。
- 影響: C-01 のような「ゲストの中身でホストが落ちる」類いは、今の試験では見つからない。全部が緑かを毎回人が数える。
- 推奨: `tests/run_all.py`（Office・Edge の部分は除く）で回して 1 行ずつ合否を出す。上の経路の試験を足す。`Host` に「Bob をゲストにする」切り替えを足し、2 人の試験をゲストでも回せるようにする。
- 状態（2026-12-11 確認）: C-01・C-04・C-05 の経路は `s8_bad_url`・`s8_corrupt_sheet`・`s8_sheet_case` が入り、ゲスト経路の試験は 14 本になった（1.11）。一括で回す台本は無い（`tests/` には `e2e/` と `perf/` だけ）。二重起動・ゲストの添付の量の試験が入ったかは確かめていない（未確定）。
- 2026-12-12: 一括で回す台本 `tests/e2e/run_all.py` を足した（1.11）。

#### C-11 `data/` が作業ツリーの中で、控えも無い（運用／中／確認済み）

- 根拠: 既定の置き場は `ROOT/data`（`server/main.js:30`）。`.gitignore` に入っているので git では守られない。
- 影響: `git clean -xfd`、フォルダごと消して clone し直す、別の場所へ移す、で全シートが消える。C-02 と合わさると戻す手段が無い。
- 推奨: 既定を利用者の領域（例: `%LOCALAPPDATA%\VThink`）へ。今の `data/` があればそれを使い続ける。README に置き場を書く。

#### C-12 「起きないこと」を確かめる固定の待ちが残る（試験の穴／低／確認済み）

- 根拠: 中身を見て、条件を待たずに一定時間待ってから判定すると確かめた所: `s7_docview.py:407,442,484`（2.5・2.5・2.0 秒）、`s7_saveload.py:258`（1 秒）、`s7_sheets.py:304`（0.8 秒）。どれも「何も起きないこと」を確かめるための待ち。`sleep`／`wait_for_timeout` の呼び出しは全体で 174 個ある。この 5 か所以外は分類していない（条件を待つループの中の物も混ざる）。
- 影響: 「起きない」を確かめる待ちは、負荷の高い PC で短すぎると見逃し、長いと遅い。
- 推奨: 先に「起きたら必ず出る印」（陽性の対照）を待ってから、短い一定時間で「起きない」を見る。待ちの長さを 1 か所の定数にする。

#### C-13 仕様・メモが新しい口と保存の形に追いついていない（仕様との食い違い／低／確認済み）

- spec §5.1・notes §1-2・§3.2「公開面は最小…ほかのシート・管理 API・`/api` は存在しない」。実装は共有の待ち受けに `/api/ping`・`/api/share/state`・`/thumb/`・`/api/link`・`/linkthumb/` を持つ。うち 2 つ（`/thumb`・`/api/link`）はホスト PC の Office・Edge をゲストの頼みで動かす（C-03・C-06）。
- notes §1.1 h「限定版の ping（アプリ名・ビルド情報だけ）」。実装は全量（C-22）。
- notes §3.1 の `GET /api/share/interfaces` は口が無い（候補は `/api/share/state` に入っている）。
- spec §7「TypeScript」「Node を同梱した 1 つの exe」。実装は素の JS と `start.bat`（exe 化は未実装と明記済み）。
- spec §5「1 シート＝1 ファイル（画像・添付も中に入る）」。実装は `.yjs`＋`.blobs/`＋`.meta.json`＋`thumbs/`（1.4）。
- 影響: 仕様を読んだ人が「ゲストはホスト PC で何も動かせない」「シートは 1 ファイルで持ち運べる」と思い違える。安全の見直しが仕様から始められない。
- 推奨: spec §5.1 と notes §3 を今の口に合わせて直す。§7 と §5 は「推奨だったが今はこう」と書き換える。

#### C-14 消す口が無く、`data/` は増える一方（運用／低／確認済み）

- 根拠: シートの削除・改名の口が無い。添付・Office のサムネイル・`.fail` の印・リンクの絵とタイトルは消えない（spec 3.4「掃除は後」）。開いただけの URL（打ち間違いを含む）もメモリのシートとして一覧に出る（`server/sheets.js:66`）。開いたシートはメモリから下ろさない。
- 影響: 長く使うほどディスクとメモリが増える。打ち間違いのシートが一覧に混ざる（再起動まで）。
- 推奨: シートの削除（ごみ箱へ移す）、参照の無い添付の掃除、使わないシートをメモリから下ろす。

#### C-15 `install.bat` が稼働中の本体を見ない・Playwright の版が固定でない（運用／低／確認済み・一部推定）

- 根拠（確認済み）: グローバルの作法「稼働中の本体が同じ環境を握っていれば止まる（殺さない）」の検査が無い。`requirements-dev.txt` は `playwright>=1.40`（Node 側は版を固定）。
- 根拠（推定）: 本体が動いたまま Node の版が上がると、`get-node.ps1:34` の `Remove-Item` が使用中の `node.exe` で失敗し、分かりにくい理由で止まる。Python は `py -3.12` が無ければ `python` を使うので、Windows のストアの偽 `python` に当たると「3.10 以上が要る」と誤った文になる。
- 影響: `git pull` → `install.bat` の流れが、本体を動かしたままだと途中で止まりうる。Playwright の版が PC ごとに違い、試験の結果が揃わないことがある。
- 推奨: `.tools\node\node.exe` を使うプロセスがあれば、理由を出して止まる。Playwright の版を固定する。

#### C-16 リンクの絵はシートに結び付いていない（安全／低／確認済み・コード）

- 根拠: 共有の待ち受けは `/linkthumb/<hash>.png?sheet=` の `sheet` が共有シートかだけを見る（`share.js:263-266`）。絵は URL のハッシュで全シート共通（`linkthumb.js:277,452-462`）。
- 影響: URL を知っていれば、ホストが他のシートで撮った公開ページの絵をゲストが取れる。社内ページの絵は出さない（`linkthumb.js:456`）。
- 推奨: そのシートにその URL のリンクがあるかを見る、または受け入れて仕様に書く。

#### C-17 ホストの離脱の判定がゆるい（設計上のリスク／低／確認済み・コード）

- 根拠: 「ホストがいる」= ループバックの WS が 1 本でもある（`share.js:454-458`）。どのシートでも、同じ PC のどのプロセスでも数える。
- 影響: ホストが共有のシートを離れて別のシートで作業していても共有は続く（`saveload-format.md:22` で決めた動き）。ホストが共有中の図を見ていないのに、ゲストは描き続けられる。
- 推奨: 今の動きでよいか師匠に確認する価値は低い（決めた動き）。共有のシートを離れたとき、ホストのバッジを目立たせる程度でよい。

#### C-18 ロック・名前・ホスト専用の操作は画面の約束だけ（設計上のリスク／低／確認済み・コード）

- 根拠: ロックは awareness の自己申告で、サーバは見ない。名前も自己申告（ホストの名前を名乗れる）。「置き換え」「クリア」の制限は画面だけで、Y.Doc への書き込みはサーバが区別しない（1.5 の表）。決定 Q2・Q3 で受け入れ済み。
- 影響: 改造した画面を使うゲストは、ロック中の箱を書き換え、置き換えもできる。仕様にその前提が書かれていないので、画面の制限を守りと思い違えやすい。
- 推奨: 仕様に「信頼できる相手向け。画面の制限は誤操作を防ぐためで、悪意は防がない」と 1 行書く。

#### C-19 `version_badge.py` が本物の `web/app.css` の時刻を動かす（運用／低／確認済み）

- 根拠: 試験の途中で `web/app.css` の更新時刻を 120 秒先にし、最後に戻す（`version_badge.py:23,77-78,105`）。
- 影響: 同じ作業ツリーで本体を動かしている人の画面に、試験中「サーバーが古いコード」の帯が出る。
- 推奨: 試験用に `web/` の写しを使う、またはサーバに「見るフォルダ」の引数を足す。
- 2026-12-12 直した: `server/buildinfo.js` が `VTHINK_CODE_ROOT` のフォルダから時刻を読む。`version_badge.py` は `web/`・`server/` の写しを一時フォルダに作り、その時刻だけを動かす（本物の `web/app.css` に触らないことも試験で確かめる）。

#### C-20 大きな図で保存がサーバを止める（設計上のリスク／低／推定）

- 根拠: 変更のたびに 200 ms 後、全状態を作って同期で書く（`server/main.js:137-148`）。図が大きいほど、その間すべての接続の処理が止まる。fsync はしない。
- 影響: 添付ではなく図そのものが大きいシート（数千の箱）で、全員の操作がまとめて遅れる。電源断のときは最後の数秒が残らないことがある。
- 推奨: `tests/perf/perf_scale.py` に保存の時間を足して測る。重ければ差分の追記と、間隔の延長・非同期の書き込みに変える。

#### C-21 ホストの「サムネイル更新」でゲストの URL に社内アドレスの許可が付く（安全／低／推定）

- 根拠: 社内アドレスを取りに行くのは「ホストの画面が自分で貼った・頼んだ（`own`）」ときだけ（`linkthumb.js:433`）。ホストがゲストの貼ったカードで「サムネイル更新」を押すと `own: true` になる（`web/js/linknode.js:95-99`）。
- 影響: 「社内アドレスも」をオンにしたホストが、ゲストの選んだ社内 URL を撮ってしまう。撮った絵はホストの画面にだけ出る。
- 推奨: 更新では `own` を付けない、または「社内アドレスです。取りに行きますか」と聞く。

#### C-22 ゲストの `/api/ping` が設定と版を見せる（安全／低／確認済み・コード）

- 根拠: 共有の待ち受けの `/api/ping` はホストと同じ本文（`share.js:245-248`、`main.js:231-233`）。Office の有無、リンクの設定（社内アドレスの許可）、ブランチ名・コミットが見える。
- 影響: 悪意ある参加者が、ホスト PC に Office があるか（C-03 の的になるか）や、社内アドレスの許可がオンかを知れる。
- 推奨: ゲストには画面が使う欄（上限・能力の有無・版）だけ返す。

### 3.2 数

| 重さ | 件数 | 番号 |
|---|---|---|
| 高 | 3 | C-01, C-02, C-03 |
| 中 | 8 | C-04, C-05, C-06, C-07, C-08, C-09, C-10, C-11 |
| 低 | 11 | C-12〜C-22 |

師匠の判断が要るもの: C-03（Office のサムネイルの既定）、C-08（ゲストの書き出し）。ほかは推奨のまま直せる。

---

## 4. 総評

同期・招待・制御 API の守りは、仕様の決定（Q15〜Q20）どおりに作られ、試験もよく揃っている。共有の待ち受けの許可リストに漏れは無かった。
一方で、「ゲストが書いた中身はホストにとって信頼できない入力」という前提が後から足した機能に行き渡っていない。ゲストの 1 回の編集でホストが落ちて開けなくなる（C-01）のが最も急ぐ直し。
次に、図を戻す手段が無い（C-02・C-04・C-05・C-11）。「図はホストの持ち物」を守るには、控えと戻す口が要る。
試験は量も質も高いが、一括で回す口と、ゲスト経路・異常系の試験が足りない（C-10）。本物の Office を断りなく起動する試験（C-09）は先に既定から外したい。

2026-12-11 追記: 2026-12-10 に C-01・C-04・C-05 を直し、C-02 は控えと「控えから戻す…」で戻せるようにした（ゲストの「クリア」は残す）。C-03・C-08 は師匠の決定どおりに作った（ゲストのファイルはダウンロードへ・Office は止める／ゲストも JSON 保存・添付を同梱）。main `c262c20` で確かめた範囲では、C-06（`maxPayload` の指定なし）・C-07（CSP は今も `frame-src` だけ）・C-09（`s7_thumbs.py` に本物の Office を選ぶ切り替えなし）・C-10 の一括実行（`tests/` に台本なし）・C-11（既定の置き場は今も `ROOT/data`）・C-15（`install.bat`・`requirements-dev.txt` はレビューの後に変わっていない）・C-19（`version_badge.py` も同じ）は未対応のまま。C-12〜C-14・C-16〜C-18・C-20〜C-22 は今回は確かめていない（未確定）。
