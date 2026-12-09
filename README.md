# VThink

思考をまとめるための図（Scribble）を描く道具。仕様は `docs/spec-draft.md`。

## 始め方（段 2）

1. clone と `git pull` の後に `install.bat` を流す（`.venv`・Playwright・Chromium・持ち運び用 Node・npm の依存を整える。管理者権限は要らない）
2. `start.bat` をダブルクリックする。この PC にホストのサーバーが立ち（`http://localhost:5170`）、既定のブラウザでシート `default` が開く
3. 初めて開いたときに名前を聞かれる。入れた名前と色が、ほかの人の画面でカーソルと操作中の箱に出る

- シートは URL で分かれる: `http://localhost:5170/s/<シート名>`（英数字・`_`・`-`）。`start.bat <シート名>` でそのシートを開く
- 同じ URL を別の窓で開けば同時に描ける。**同じブラウザの普通の窓どうしは名前（localStorage）を共有する**ので、別の人として試すときは 2 つ目をシークレット窓か別のブラウザで開く
- 図はホストの持ち物: `data/sheets/<シート名>.yjs` に自動で保存され、サーバーを止めて立て直しても残る
- サーバーを止めるには `start.bat` の窓で Ctrl+C（または窓を閉じる）
- オプション: `start.bat [シート名] [--port 5170] [--data-dir <dir>] [--no-open]`。同じポートで VThink が既に動いていれば、ブラウザだけ開いて終わる
- 今はこの PC からだけ繋がる（127.0.0.1）。LAN への招待は段 6

## 操作

- 右ドラッグ=画面の移動（Space+左ドラッグでも可）、ホイール=ズーム
- 左ドラッグ（空白）=範囲選択（枠に全部入った箱が選ばれる）。Shift+クリック／Shift+範囲で足す。選んだ箱のどれかをドラッグでまとめて動かす、Delete でまとめて消す、Ctrl+Z で戻す
- 空白をダブルクリック=箱を作る、箱の縁・丸いハンドルからドラッグ=線を引く

## 確かめ（E2E）

- `.venv\Scripts\python tests\e2e\selection.py` … 右ドラッグで画面の移動・左ドラッグで範囲選択・複数の箱をまとめて動かす／消す／戻す
- `.venv\Scripts\python tests\e2e\stage2_sync.py` … Alice と Bob の 2 人で同じシートを使う（同期・カーソル・ロック・自分の操作だけの Undo・切断でロック解除・再起動で残る）
- `.venv\Scripts\python tests\e2e\stage1_smoke.py` … 1 人で描く一通り

どれも自分でサーバーを空きポート・一時フォルダで立てて、終わったら止める。スクリーンショットは `tests/e2e/out/`。
