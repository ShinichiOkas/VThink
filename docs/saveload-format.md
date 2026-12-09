# シートの保存形式（.vthink.json）

シートを 1 つの JSON ファイルとして保存・読み込みする（コード: `web/js/saveload.js`、試験: `tests/e2e/s7_saveload.py`）。

## 使い方

- ツールバーの **ファイル ▾** → 「保存（JSON）」（**Ctrl+S**）。ファイル名は `<シート名>-<YYYYMMDD>.vthink.json`。ゲストも保存できる。
- **ファイルから開く…（現在のシートを置き換え）**: 確認ダイアログの後、シートの中身をファイルの内容に置き換える。**Ctrl+Z 1 回で元に戻る**（Ctrl+Y でやり直し）。ホストのみ（ゲストは灰色）。空のシートは確認なし。
- **ファイルを取り込む…（現在のシートに追加）**: 既存の内容は触らず、ファイルの図を **全部新しい id** で足す（画面の中央へ。ドロップなら落とした位置）。取り込んだ箱が選択され、Ctrl+Z 1 回で全部消える。ゲストも可。
- `.vthink.json` をキャンバスにドロップ: 取り込み（上と同じ）。それ以外のファイルのドロップは従来どおり添付。
- 壊れた・別形式・新しい版・大きすぎる（96 MB 超）ファイルは、日本語のメッセージ（トースト）を出して何も変えない。

## 形式（version 1）

```json
{
  "format": "vthink-sheet",
  "version": 1,
  "savedAt": "2026-12-09T13:20:00.000Z",
  "generator": "VThink",
  "sheet": { "name": "s7a" },
  "settings": { "newEdgeRoute": "ortho" },
  "styles": { "st_x": { "id": "st_x", "name": "強調", "kind": "node", "a": { "bg": "#ffd3d3" }, "order": 1 } },
  "nodes": [
    {"id":"n_..","type":"text","parentId":"root","contentId":"c_..","x":300,"y":250,"w":80,"h":36},
    {"id":"t_..","type":"table","parentId":"root","contentId":"c_..","x":950,"y":600,"header":false,
     "rows":["r_a","r_b"],"cols":["k_a","k_b"],"colW":{},"rowH":{},"cells":{"r_a|k_b":"c_cell"},"cellColor":{},
     "$y":{"cellColor":"map","cells":"map","colW":"map","cols":"array","rowH":"map","rows":"array"}}
  ],
  "contents": [ {"id":"c_..","text":"起点 A"} ],
  "edges": [ {"id":"e_..","from":{"nodeId":"n_..","anchor":"auto"},"to":{"nodeId":"n_..","anchor":"auto"},"label":"","dir":"forward","route":"curve"} ],
  "maps": { },
  "attachments": { "<sha256>": { "name": "pic.png", "mime": "image/png", "size": 123, "embedded": true, "encoding": "base64", "data": "..." } }
}
```

- **nodes / contents / edges**: シート（Y.Doc）の同名マップを **そのまま** 1 エントリ 1 オブジェクトで書く（キーは全部。種類ごとの書き分けはしない）。グループ・枠・表・画像・アイコンも `nodes` の中（`type` が `group` / `table` / `image` / `icon` …。グループ用の別配列は無い）。後から増える種類・属性（例: `edge.route = "curve"`）も、知らない値のまま保存・復元される。1 行 1 エントリで、diff が取りやすい。並びは id 順。
- 内部ノード（ノード内テキストの一部の範囲。`docs/s7-inner-node-notes.md`）は、範囲の印 `{@id}…{/@id}` が `contents[].text / props / ops` の中に、線の端の `anchorId`（`edges[].from / to`）が edge の中にあり、どちらも他の属性と同じに保存・復元される。`anchorId` は親の文字の中でだけ意味を持つので、取り込みの id 振り直しでも一貫する。
- **`$y`**: エントリの中の入れ子の Yjs 型（表の `rows` / `cols` は配列、`colW` `rowH` `cells` `cellColor` はマップ）を、読み込み時に同じ Yjs 型で作り直すための目印（`"array"` / `"map"` / `"text"`）。JSON としては普通の配列・オブジェクトで、人が読める。
- **settings / styles**: シートの共有設定（`newEdgeRoute` など）と名前付きスタイル。**開く**ではファイルの値を重ねる（ファイルに無いキーは残す。取り消し Ctrl+Z の対象外）。**取り込む**では設定は変えず、スタイルはシートに無いものだけ足す。
- **maps**: 上記以外のトップレベルのマップ（将来の機能）。開くときだけ戻す。
- **sheet.name / savedAt / generator**: 情報のみ。読み込みでは使わない（シート名は今のシートのまま）。

## 添付（画像・ファイル・アイコン）

実体はホストの blob 置き場（SHA-256 で内容アドレス）にあり、シートの内容は `hash` で参照しているだけ。そこで **1 つ 10 MB 以下・合計 48 MB 以下** のものは `attachments` に base64 で埋め込み、読み込み時にそのシートの blob 置き場へ送り直す（サーバが返す hash が一致したものだけ有効）。これを超えるものは **参照のみ**（`embedded: false`。同じホストの blob が無いと画像は出ない。ファイルの中身は持ち歩けない）。対象は内容の `hash`（画像・ファイル）とノードの `icon: "b:<hash>"`（取り込んだ SVG）。

## 互換性

- 読み手は **知らないキーを無視／素通し** する。`version` を上げるのは、古い読み手が読めなくなる変更だけ。新しい版のファイルは「新しい版」と日本語で断る。
- 検証・補正: id の無いエントリ・配列でない `nodes` 等は拒否。存在しない親は root へ、座標・大きさの欠けは既定値へ、中身の無い箱には空の内容を足し（補正）、端が存在しない線・重複 id は除外する。件数はトーストに出る。`__proto__` 等のキーは捨てる。描画は同期経由のデータと同じ経路（SVG は許可リスト再構築）。
- 取り込みの id 振り直し: 箱・内容・線の id を全部新しくし、参照（`parentId`・`contentId`・線の端・表のセル部品 id `<表>#...`・グループの `layout` が指す箱など、`text` `label` `name` `title` 以外の文字列値）を張り替える。

## 未対応・注意

- 参加者の位置・選択などの一時状態、カメラ（表示位置）は保存しない。
- 他人が操作中（ロック中）の箱の扱いは、置き換え時に考慮しない（全員の画面が置き換わる旨を確認ダイアログに出す）。
- 取り込み時の位置ずらしは `nodes` の `x` / `y` と線の `waypoints`（絶対座標）のみ。将来、別の絶対座標の属性を足す場合は `applyImport` に追記する。
