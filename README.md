# VThink

思考をまとめるための図（Scribble）を描く道具。仕様は `docs/spec-draft.md`。

## 開き方（段 1）

`web/index.html` をダブルクリックしてブラウザで開く（ビルド・インストール不要）。描いた図はブラウザの localStorage に自動で保存される。

## 確かめ（E2E）

`python tests/e2e/stage1_smoke.py`（Python 3.12 + Playwright。スクリーンショットは `tests/e2e/out/`）
