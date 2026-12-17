# 段 6（ノード種の基底継承と新しいノード種）の作りと、仕様からずれた所

仕様は `docs/spec-draft.md` 3.6。テストは `tests/e2e/s6_node_kinds.py`。

## 作り

### 種類（kind）のレジストリ — `web/js/kinds.js`

- ノードの種類 = ノードの `type` 属性。レジストリ `VT.Kinds` に `define(名前, 仕様)` で登録する。`get(名前 | ノード)` は**プロトタイプの鎖で親の仕様を受け継ぐ**解決済みの仕様を返す（`parent` を省くと基底 `text`）。知らない名前・`type` が無いノード・別名 `box` は基底の `text` を返す。
- 基底 `text` = 今までの箱。定義はすべてここにあり、派生は上書きするものだけを書く。`group`・`table`・`attachment`（→ `image`・`file`）・`memo`・`doc`・`class` も同じ登録簿の 1 種類（`web/js/nodekinds.js`）。
- 既存データ互換: `Model.rebuild()` が `type` の無いノードのミラーに `'text'` を入れる（Y.Doc は書き換えない）。`addNode` が `type` を省くと基底。古い `data/sheets/*.yjs` はそのまま読める。`Model.apply` の API は変えていない（`addNode` に種類固有の content キー〈`contentFields`〉の既定を足すだけ）。

### 拡張点（`VT.Kinds.define('名前', {...})` に書けるもの。全部省略可）

| キー | 内容 |
|---|---|
| `parent` | 親の種類（既定 `text`）。以下の値・関数は鎖で受け継ぐ |
| `label` / `createLabel` / `creatable` | メニューの「…を作る」。`creatable` な種類は空白の右クリックに自動で並ぶ（`Kinds.createItems`） |
| `look` | `{bg, bcolor, bstyle, bwidth, rx}` 既定の見た目。**ノードに属性が無いとき**に使う（鎖でキーごとに合成）。メニューの「標準」＝この既定に戻す |
| `content` / `contentFields` | 新規ノードの中身の初期値（鎖で合成）／種類固有の content のキーと既定（Yjs に入る。クラスの `props`・`ops`） |
| `fields` / `fieldAt(n, content, ローカル座標)` | エディタが編集できる content のキー／ダブルクリック位置が編集する区画 |
| `size(content)` / `measure(text, style, n)` / `fit(n, content, style)` / `minSize` / `resizable` / `keepAspect` / `maxSize` | 新規サイズ／文字に合わせた自動サイズ（箱・メモ）／中身が収まる最小サイズ（文章・クラスは**伸びるだけ**）／四隅のつまみで大きさを変える（`VT.Resize`・画像だけ縦横比を保つ） |
| `render(view, g, n, model, ui, cam)` / `ownLabel` | ノードの `<g>` に面を描く（`Kinds.face` がキャッシュ）／基底の中央文字を描かない |
| `editor(n, field, content, style)` / `enterCommits(field)` | textarea の位置と見た目／Enter で確定するか（しないなら Ctrl+Enter） |
| `activate(app, id, field)` | ダブルクリック・Enter の動作（添付は開く）。省くと文字の編集 |
| `editItems(ctx, id)` / `extraItems(ctx, id)` / `frameOnly` / `menu(ctx, items, id)` | 右クリックメニューの拡張（編集の項目・「線を引く…」の後ろ・スタイルを背景と枠だけにする・自由な書き換え。鎖の根から順に呼ぶ） |
| `avatar` / `textStyle` / `composite` | 能力の旗（化身を作れる／フォント・文字色が効く／グループ・表のように専用の描画） |

`VT.Kinds.can(ノード, '旗')`・`extend(名前, 追加の仕様)`（登録後にフックを足す。`menus.js` が group・table に `nodeMenu` を付ける）・`isKind(ノード, 名前)`・`lookOf(ノード)`（属性＋種類の既定）・`sizeFor(ノード, content)`・`newNode(種類, x, y, 親)` が基底側の道具。これまで `type === 'group' / 'table' / 'text' / 'image'` を直に見ていた所（化身・描画・スタイルのメニュー・エディタ・添付の面）はこれらに置き換えた。

### エッジ — `VT.EdgeKinds`（同じ構造）

基底 `line`（`type` 属性なし）が `defaults {dir, style, width, color}`・`render(view, g, e, p, model)`・`menu(ctx, items, eids)` を持つ。`EdgeKinds.attr(e, 名前)` が「エッジの値、無ければ最寄りの種類の既定」を返し、描画（太さ・線種・矢印・色）とメニューの ✓ はこれを使う。新しい線の種類は `VT.EdgeKinds.define('名前', {defaults: {...}})` ＋ `app.connect(from, to, anchor, '名前')`（`type` を保存する。基底は保存しない）。メニューの UI で線の種類を選ぶ所は作っていない（依頼は拡張点まで）。

### 新しい種類

- **memo**: `look` 黄色・濃い黄の枠・直角に近い角、右下の折り目（`render`）と CSS の影。`measure` が最小 120×84。編集は基底そのまま。
- **doc**: `look` 白・灰青の細い枠・角丸 5。面は `<foreignObject>` に `VT.Markdown.render` の HTML（`web/js/markdown.js`）。`fit` は見えない同じ幅の `div` に描いて `scrollHeight` を測る（伸びるだけ）。`resizable`。`enterCommits` なし。
- **class**: `look` 薄い青・濃い青・直角。名前 30 px の帯 ＋ プロパティ（行数×18＋12）＋ 操作の 3 区画。罫線 2 本と文字は SVG。`fit` が幅（最長の行・最小 160）と高さ（3 区画の合計）。`fieldAt` が区画を決め、`editor` がその区画の矩形に textarea を重ねる。

### Markdown（`web/js/markdown.js`）の安全

入力は全部 `& < > " '` をエスケープしてから、決まった規則で決まったタグ（h1〜6・p・br・strong・em・del・code・pre・ul・ol・li・blockquote・hr・a）だけを出す。コード片とリンクは先に退避して再解釈しない。リンクは `http(s)://`・`mailto:` だけ（`javascript:` は文字のまま）で `rel="noopener noreferrer" target="_blank"`。生の HTML は文字として見える。E2E で `<script>`・`<img onerror>`・`javascript:` を入れ、要素が出来ず `window.__xss` が未定義のままであることを確かめている。

### 大きさ変更（統合: 四隅のつまみ 1 本）

画像のリサイズ（s6-image-resize）と種類の `resizable`（s6-node-kinds）を **1 つの仕組み**に統合した（`web/js/kinds.js` の `VT.Resize`）。以前は画像専用の四隅ハンドルと、種類汎用の右下 `.resize-grip` が、同じ `mode:'resize'`・`kind:'resize'` を別の実装で二重に持っていた。

- **正は画像の挙動**: 選択した（1 つだけ選んだ）`resizable` なノードに四隅のつまみ（`.rz-handle`・`data-corner`）が出て、対角の角を固定して大きさを変える。ドラッグ中は大きさの表示（`.rz-tip`）、ロック `presence.acquire([id], 'resize')`（他の人には「サイズ変更中」）、1 ドラッグ = Ctrl+Z 1 回、ロックを失えば元の大きさに戻す。`.resize-grip` は廃止。
- **種類のフラグ**: `resizable: true` でつまみが出る。`keepAspect: true`（画像だけ）は縦横比を保ち、Shift で自由。文章・クラスは常に自由。`minSize(n, content)`（既定 60×36。画像 24×24・文章 160×80・クラスは中身が収まる大きさ）と `maxSize`（既定は 4000 の正方形）が下限・上限。
- **画像の種類**は `nodekinds.js` の登録簿の中で `resizable: true, keepAspect: true, minSize: 24` を持つ（`attachment` / `file` は持たない＝つまみなし）。`attachments.js` から画像専用のリサイズ（`renderResize`・`resizeRect`・`renderResizeTip`）は消し、`view.js` は `kind.resizable` なら `VT.Resize.render`、図の最後に `VT.Resize.renderTip` を呼ぶ。`interaction.js` の `hit()` は `.rz-handle` だけを `kind:'resize'`（`corner` つき）で返し、`startResize` が種類の `resizable` を見る。
- **テスト**: `s6_image_resize.py`（画像）と `s6_node_kinds.py`（文章を選んで右下のつまみ → Bob に反映 → Ctrl+Z）が同じ仕組みを通る。文章・クラスのつまみは「選択中だけ」（以前の右下の三角は「ホバー中も」）に変わった。

## 線の経路（スライス E1・`web/js/route.js`）

- **データ**: 線の属性 `route`（`'straight'`＝既定・欠落／`'ortho'`）と `waypoints`（`[{x,y}]`・絶対のワールド座標・欠落＝自動経路）。端 `from` / `to` に任意の `t`（0〜1・`anchor` が n/e/s/w のときだけ・欠落＝中点）。古いデータはそのまま（`anchor` の文字列は変えていない）。Yjs では `route`・`waypoints` は線の Y.Map の独立したキー（後勝ち）、`t` は端のオブジェクトの中。
- **描画**: `geometry.js` の `edgePoints` は `route === 'ortho'` のときだけ `VT.Route.edgePoints` に渡す（直線の経路は変えていない）。点列は `p1 s1 … s2 p2`（`s` = 箱から 20 の短い線の先。間の `s1…s2` が「チェーン」）。端が `auto` の箱は相手に向かい合う辺の中点（表の行・列は 2 辺だけ）。グループと中の箱の線は、グループ側が内側へ出る。
- **自動経路**: 2 つの短い線の先と、近くの箱（余白 12 で膨らませる）から作る座標の格子の上の最短経路（角 1 つ = 長さ 28 の費用）。箱は避ける（通れる道があれば）。端点から出る向きへの U ターンは禁止。結果は線ごとにキャッシュ（近くの箱の位置が変わったときだけ再計算）。グループの枠は障害物にしない。
- **手で曲げた経路**: チェーン = `s1`・中継点・`s2`。軸が違う 2 点の間には角を 1 つ足す（直前の向きを続ける側を優先）ので、箱を動かしても直交のまま追従する。つまみのドラッグ（`interaction.js` の mode `'bend'`）は線分を**横にだけ**動かす: 線分の両端が中継点ならそのまま動かし、`s1` / `s2` に接していればそこはそのまま残して小さな段差を足す（`Route.dragSegment`）。ドラッグ中は `ui.bend` の上書きで描くだけで、離したときに `updateEdge {waypoints}` を 1 回（= Ctrl+Z 1 回）。ドラッグ中は他の人に「経路を調整中」のタグ（`presence` の kind `'bend'`・線のソフトロック）。Esc で戻す。
- **辺上の位置**: 直交の線の端のハンドルをドラッグして、相手の箱の縁から ~9px（箱の短辺の 22% まで）以内で離すと `{anchor: 辺, t}` が付く（`reconnectEdge` に `t`）。中点のハンドルの上は従来の中点。直線の線は従来どおり。
- **メニュー**: 線の右クリック→線の形（直線／直交）・経路を自動に戻す。形を変えると中継点は捨てる。
- **決めたこと・未対応**: 中継点は絶対座標なので、**グループごと動かすと**手で曲げた線は（直交のまま）角が足されて形が変わる。線ラベルの位置（0〜1）・サイズ、線から線への接続（分岐点）は E1 の残り（まだ無い）。`kinds.js` の `EdgeKinds.route` の口（H0）は使っていない（`EdgeKinds.attr(e, 'route')` で種類ごとの既定は引ける）。

## 仕様からずれた所・未決

| 項目 | 今 | 理由 |
|---|---|---|
| group・table の整理 | 登録簿には載せ、能力の旗（`avatar`・`textStyle`・`composite`）とメニュー（`nodeMenu`）は種類のフックで引く。**描画（`renderGroups` / `renderTables`）・エディタの位置と確定（`editor.js` の `group` / `table` / `cell` の枝）・レイアウト（`groups.js` / `layout.js` が `type === 'group'` を見る所）・Delete の中身ごと削除は、まだ `type` を直に見る枝のまま** | 動いている構造化複合ノードの挙動を変えない（依頼の最優先）。`editor` / `render` フックに寄せるのは次 |
| 種類を後から変える（右クリック） | 無い | 余裕があればの項目。`type` を書き換える `updateNode` ＋ 中身のキー補完で作れる |
| 文章のリンク | 見た目だけ（押して開けない） | ノード全体のクリック・ドラッグと両立させる方法が未決（右クリックの「リンクを開く」案） |
| 文章・クラスの縮小 | 中身が少なくなっても自動では縮まない（角で手動） | 利用者の手動サイズを壊さないため（`sizeFor` は伸びるだけ） |
| 箱の手動の幅（2026-12-17） | 角で幅を決めた箱（`fixed`）は幅だけ保ち、高さは文字に合わせて伸び**縮みする**（`measure` が幅を返し `sizeFor` が中心のまわりで測り直す）。`fit` / `fitWhen` は使わない | 依頼「手で幅を変えた箱は、その幅で折り返す（高さは文字に合わせる）」。`fit` を基底に置くと文章・クラスが受け継いで壊れるため。基底のフック（`resizable`・`fixedOnResize`・`heightFollowsText`・`minHeightAt`）は受け継がれるので、中で「箱そのものか」を見る |
| 化身の縁 | メモ・文章・クラスは既定の枠色を持つので、化身でも枠は紫にならない（右上の数字の印は出る） | `.node.avatar .box` は `--bc` があるとそちらを使う（既存の挙動） |
| 文章のフォント | 書体・サイズ・文字色は本文全体。太字・斜体はメニューの属性として効く（本文全体） | Markdown の中の部分指定と二重にしない |
| ファイルの `resizable` | 付けていない（画像は付いた） | ファイルは大きさが固定の札 |

## スライス I1（アイコン）— 作りと、仕様からずれた所

仕様は `docs/spec-draft.md` 3.7（3.4 の svg の扱いも変えた）。テストは `tests/e2e/s6_icons.py`。

- **新規ファイル（既存への影響を最小に）**: `web/js/svgsanitize.js`（`VT.SvgSanitize`: parse → 許可リストの木 → build/serialize）、`web/js/icons.js`（種類 `icon`・カタログ・取り込み・マイアイコン・置く関数。`Kinds.createItems` を包んで「アイコンを置く…」を足す）、`web/js/iconpalette.js`（パネル）、`web/icons.css`、`tools/iconlib/merge_ja.py`（カタログに日本語名 `ja` を入れる。ライブラリの `catalog-viewer.html` から）。
- **既存への小さな追加**: `index.html`（link・ボタン・script 3 行）、`attachments.js`（`addFiles` の先頭で SVG を `VT.Icons.addSvgFile` へ・`addText` で `<svg` で始まる貼り付けを同じ所へ）、`menus.js`（`boxMenu` の ctx に `colorItems` を 1 つ渡す）。
- **種類 `icon`**: `look {bg: transparent, bwidth: 0}`・`resizable`＋`keepAspect`・`ownLabel`（`contentFields {icon}`。基底の中央文字は描かず、ラベルは箱の下に自前で描く。クリック・ドラッグ・選択はラベルの帯でも効く）・`fit` が {0,0}（ラベルを直しても大きさは変わらない）・`editor` が箱の下に textarea・`menu` フックが「アイコン色」「マイアイコンに登録」「アイコンパレットを開く」を足す。
- **描画**: content の `icon` キー → `/icons/svg/<id>.svg`（同梱）または `/blob/<hash>?sheet=`（取り込み）を fetch → `parse` → 木をキャッシュ → 入れ子の `<svg viewBox>` に新しい要素として組む（id と `url(#…)` は呼び出しごとの接頭辞で衝突しない）。色を決めると fill・stroke・stop-color は `none` 以外ぜんぶその色。読み込み中・読めない物は破線の枠（読めない物は「?」）。
- **ずれ・割り切り**: 仕様 §3.4 を変更（svg＝ファイルノード → アイコンノード）。`<style>` 要素は捨てる（クラスで色を付ける SVG は黒になる）。ラベルは箱の外（箱の外接で測るグループの大きさ・全体表示・自動レイアウトにはラベルの分が入らない）。複数選択のアイコン色は未対応（単独の右クリックのみ）。マイアイコンは localStorage（ブラウザごと）。
- **未確認**: 実機（GPU あり）での滑らかさ・多数（数百）のアイコンを置いたときの描画の重さ、PowerPoint 由来などの大きな SVG の見え方。
