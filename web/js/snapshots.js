// 控え (snapshots) on the host page (C-02) and the notice about a sheet whose file could not be read (C-04).
//
// - [ファイル ▾] > 控えから戻す… (host only; a guest's entry is greyed): the host's snapshots of this sheet, newest first, with the time,
//   why it was taken and how many boxes it has. 「戻す」 = the server first snapshots the current state ('restore'), then the page replaces
//   the drawing (nodes / contents / edges, styles merged) with the snapshot in ONE transaction of its own: it syncs to everyone (guests
//   too) and is one Ctrl+Z step on the host's page.
// - 「ファイルから開く（置き換え）」 asks for a 'replace' snapshot first (N.take, saveload.js openFile).
// - When the host's server could not read this sheet's file (it moved it aside, server/main.js keepCorruptAside), a red notice on the
//   host's page says so and where the original is.
// The server side is server/snapshots.js + server/sheets.js (/api/sheets/snapshots*, loopback + control token: never the share listener).
var VT = window.VT || (window.VT = {});

VT.snapshots = (function () {
  var app = VT.app, SH = VT.sheets;
  if (!app || !SH || !SH.ui) return null;
  var ui = SH.ui, el = ui.el;
  var N = {};
  var SAVE_POLL_MS = 3000; // the host page asks whether this sheet's saves are failing
  var REASON = { auto: '自動', open: '開いたとき', clear: 'クリア・大量削除の直前', restore: '控えから戻す直前', replace: 'ファイルで置き換える直前' };

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function when(at) {
    var d = new Date(at), now = new Date();
    var t = pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
    if (d.toDateString() === now.toDateString()) return '今日 ' + t;
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + t;
  }
  function q(id) { return '?id=' + encodeURIComponent(id); }
  function api(method, path) {
    return ui.control().then(function (tok) { return fetch(path, { method: method, headers: { 'X-VT-Control': tok }, cache: 'no-store' }); });
  }
  N.list = function () { return api('GET', '/api/sheets/snapshots' + q(app.sheet)).then(ui.jsonOrError); };
  // take a snapshot of the sheet as it is now (reason 'replace': right before 「ファイルから開く」 replaces the drawing, saveload.js)
  N.take = function (reason) { return api('POST', '/api/sheets/snapshots/take' + q(app.sheet) + '&reason=' + encodeURIComponent(reason)).then(ui.jsonOrError); };

  // a Y value of the snapshot's scratch document -> a new value for this page's document
  function cloneVal(v) {
    if (v instanceof Y.AbstractType) return v.clone();
    if (v && typeof v === 'object') return JSON.parse(JSON.stringify(v));
    return v;
  }

  // Restore snapshot `s` ({name, at, nodes}). Resolves the number of boxes restored.
  N.restore = function (s) {
    return api('POST', '/api/sheets/snapshots/take' + q(app.sheet)).then(ui.jsonOrError).then(function () {
      return api('GET', '/api/sheets/snapshot' + q(app.sheet) + '&name=' + encodeURIComponent(s.name));
    }).then(function (r) {
      if (!r.ok) throw new Error('控えを読めませんでした（' + r.status + '）');
      return r.arrayBuffer();
    }).then(function (buf) {
      var d = new Y.Doc();
      Y.applyUpdate(d, new Uint8Array(buf));
      var ydoc = app.ydoc;
      app.editor.commit();
      app.sel.clear();
      app.history.mark();
      ydoc.transact(function () {
        ['contents', 'nodes', 'edges'].forEach(function (k) {
          var dst = ydoc.getMap(k), src = d.getMap(k);
          Array.from(dst.keys()).forEach(function (key) { dst.delete(key); });
          src.forEach(function (v, key) { dst.set(key, cloneVal(v)); });
        });
        var ys = ydoc.getMap('styles');
        d.getMap('styles').forEach(function (v, key) { ys.set(key, cloneVal(v)); });
      }, VT.LOCAL);
      app.history.mark();
      var n = d.getMap('nodes').size;
      d.destroy();
      return n;
    });
  };

  // ---------------------------------------------------------------- the dialog
  N.dialog = function () {
    var d = ui.dialog('dlg-restore', '控えから戻す', 'このシートの控え（ホストが自動で取っています。編集中は 5 分ごと、クリアや大量の削除の直前、控えから戻す直前）。選んだ控えに図全体を戻します。参加している全員の画面に反映され、あなたの画面では Ctrl+Z で取り消せます。');
    var listBox = el('div', { class: 'snap-list', style: 'max-height:320px;overflow:auto;border:1px solid #ddd;border-radius:4px;padding:4px 8px' });
    listBox.appendChild(el('div', { class: 'snap-loading', style: 'font-size:12px;color:#777;padding:6px 0' }, '読み込んでいます…'));
    d.form.appendChild(listBox);
    var err = el('div', { class: 'err' });
    d.form.appendChild(err);
    var b = ui.buttons(d, '戻す');
    b.ok.disabled = true;
    var items = [], picked = null;
    N.list().then(function (j) {
      items = j.snapshots || [];
      while (listBox.firstChild) listBox.removeChild(listBox.firstChild);
      if (!items.length) {
        listBox.appendChild(el('div', { class: 'snap-empty', style: 'font-size:12px;color:#777;padding:6px 0' }, 'まだ控えはありません（編集すると 5 分ごとに自動で取ります。クリアや大量の削除の直前にも取ります）。'));
        return;
      }
      // pre-selected: the newest one that is not just the drawing as it is now (after a 「クリア」 that is the one taken before it)
      var cur = app.ydoc.getMap('nodes').size, pre = 0;
      for (var k = 0; k < items.length; k++) if (items[k].nodes !== cur) { pre = k; break; }
      items.forEach(function (s, i) {
        var row = el('label', { class: 'opt snap-row', 'data-name': s.name });
        var r = el('input', { type: 'radio', name: 'snap-pick', value: s.name });
        r.addEventListener('change', function () { if (r.checked) { picked = s; b.ok.disabled = false; } });
        row.appendChild(r);
        var t = el('span');
        t.appendChild(document.createTextNode(when(s.at) + '　箱 ' + s.nodes + ' 個'));
        t.appendChild(el('small', null, REASON[s.reason] || s.reason));
        row.appendChild(t);
        listBox.appendChild(row);
        if (i === pre) { r.checked = true; picked = s; b.ok.disabled = false; }
      });
    }, function (e) {
      while (listBox.firstChild) listBox.removeChild(listBox.firstChild);
      err.textContent = e && e.status === 403 ? '控えを見られるのはホストだけです。' : '控えの一覧を取得できませんでした（' + (e && e.message || e) + '）';
    });
    d.form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!picked) return;
      var s = picked;
      b.ok.disabled = true; err.textContent = '';
      N.restore(s).then(function (n) {
        d.close();
        app.toast('控え（' + when(s.at) + '・箱 ' + n + ' 個）に戻しました。Ctrl+Z で取り消せます');
      }, function (e2) { b.ok.disabled = false; err.textContent = '戻せませんでした（' + (e2 && e2.message || e2) + '）'; });
    });
    return d;
  };

  // ---------------------------------------------------------------- the notice: this sheet's file could not be read (C-04)
  function showNotice(nt) {
    if (document.getElementById('sheet-notice')) return;
    var box = el('div', { id: 'sheet-notice', role: 'alert', style: 'position:fixed;top:58px;left:50%;transform:translateX(-50%);z-index:45;max-width:820px;background:#fdecea;border:1px solid #e0a39c;color:#7a1f16;border-radius:6px;padding:8px 12px;font-size:13px;line-height:1.5;display:flex;gap:10px;align-items:flex-start;box-shadow:0 2px 8px rgba(0,0,0,.12)' });
    var text = el('div', { class: 'sheet-notice-text' });
    if (nt.kind === 'incomplete') { // the file was read except for some parts (server/main.js): the sheet is open with what was read
      text.appendChild(el('b', null, 'このシートのファイルの一部を読めませんでした。'));
      text.appendChild(document.createTextNode(nt.noSave
        ? '読めた中身で開いています。元のファイルの写しを残せなかったため、このシートの変更は保存しません（元のファイル ' + nt.file + ' はそのままです）。'
        : '読めた中身で開いています。元のファイルは ' + nt.file + ' として残しました。'));
    } else {
      text.appendChild(el('b', null, 'このシートのファイルを読めませんでした。'));
      text.appendChild(document.createTextNode(nt.noSave
        ? '空のシートとして開いています。元のファイルを移せなかったため、このシートの変更は保存しません（元のファイル ' + nt.file + ' はそのままです）。'
        : '空のシートとして開いています。元のファイルは上書きせず、' + nt.file + ' として残しました。'));
    }
    text.appendChild(el('br'));
    text.appendChild(el('small', null, '控えがあれば ファイル ▾ > 控えから戻す… で戻せます。（読めなかった理由: ' + nt.error + '）'));
    box.appendChild(text);
    var bRestore = el('button', { type: 'button', 'data-act': 'restore', style: 'white-space:nowrap' }, '控えから戻す…');
    bRestore.addEventListener('click', function () { N.dialog(); });
    var bClose = el('button', { type: 'button', 'data-act': 'close', style: 'white-space:nowrap' }, '閉じる');
    bClose.addEventListener('click', function () {
      if (box.parentNode) box.parentNode.removeChild(box);
      api('POST', '/api/sheets/notice/dismiss' + q(app.sheet)).catch(function () { /* ignore */ });
    });
    box.appendChild(bRestore); box.appendChild(bClose);
    document.body.appendChild(box);
  }
  // only the host page asks (a guest's page never calls the host's sheet API); after the first sync the server has opened the sheet
  function whenSynced(fn) { if (app.synced) fn(); else setTimeout(function () { whenSynced(fn); }, 200); }
  whenSynced(function () {
    fetch('/api/share/state', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j || j.role !== 'host') return null;
      setInterval(checkSave, SAVE_POLL_MS);
      return N.list();
    }).then(function (j) { if (j && j.notice) showNotice(j.notice); }, function () { /* no notice */ });
  });

  // ---------------------------------------------------------------- the notice: this sheet cannot be saved right now (S-04)
  // The host's server tries a failed save again by itself; while it keeps failing, the host page's /api/ping lists the sheet
  // (server/sheetstore.js saveState). This notice stays while it is listed and goes away by itself once a save works.
  function checkSave() {
    if (app.status !== 'connected') return; // the server is away: ask again once it is back (the notice stays as it is)
    fetch('/api/ping', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (p) {
      var list = p && p.save && p.save.failing || [], f = null;
      for (var i = 0; i < list.length; i++) if (list[i].sheet === app.sheet) f = list[i];
      showSaveTrouble(f);
    }, function () { /* the server is away: the connection status says so */ });
  }
  function showSaveTrouble(f) {
    var box = document.getElementById('save-notice');
    if (!f) { if (box && box.parentNode) box.parentNode.removeChild(box); return; }
    if (!box) {
      box = el('div', { id: 'save-notice', role: 'alert', style: 'position:fixed;bottom:16px;left:50%;transform:translateX(-50%);z-index:45;max-width:720px;background:#fdecea;border:1px solid #e0a39c;color:#7a1f16;border-radius:6px;padding:8px 12px;font-size:13px;line-height:1.5;box-shadow:0 2px 8px rgba(0,0,0,.12)' });
      document.body.appendChild(box);
    }
    box.textContent = '';
    box.appendChild(el('b', null, 'このシートを保存できていません。'));
    box.appendChild(document.createTextNode('自動でやり直しています。保存できると、この知らせは消えます。'));
    box.appendChild(el('br'));
    box.appendChild(el('small', null, '失敗 ' + f.failures + ' 回（理由: ' + f.error + '）'));
  }

  return N;
})();
