// Sheet management in the browser: 新規シート / シートを開く / 名前を付けて保存 (as a new sheet of this host or as a JSON file)
// / 選択部分を名前を付けて保存. The menu entries live in saveload.js's [ファイル ▾]; this file holds the sheet list, the dialogs
// and the calls to the host (server/sheets.js, loopback + control token: the host page only, a guest never gets there).
//
//   sheet id   = what the URL / file name use (A-Z a-z 0-9 _ -); title = what the user typed (any text; shown in the toolbar for the host)
//   switching  = loading /s/<id> (1 URL = 1 sheet). The sheet left behind is untouched (the host saves continuously) and stays in the list.
//   sharing    = the invitation stays on the sheet that was shared (guests stay there); the host just moves on to another sheet.
var VT = window.VT || (window.VT = {});

VT.sheets = (function () {
  var app = VT.app;
  var S = { cache: null, titles: {} };
  var FLASH = 'vthink.flash', MODE_KEY = 'vthink.saveas.mode';
  var open = null; // the dialog on screen (one at a time)

  // ---------------------------------------------------------------- host API
  function control() {
    if (VT.share && VT.share.state && VT.share.state.controlToken) return Promise.resolve(VT.share.state.controlToken);
    return fetch('/api/share/state', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) { return j.controlToken || ''; });
  }
  function jsonOrError(r) {
    return r.json().then(function (j) { if (!r.ok) { var e = new Error(j && j.error || ('error ' + r.status)); e.status = r.status; throw e; } return j; });
  }
  // [{id, title, mtime, size}] newest first; null when this page cannot ask (a guest) or the host does not answer
  S.list = function () {
    return fetch('/api/sheets', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || !Array.isArray(j.sheets)) return null;
      S.cache = j.sheets;
      j.sheets.forEach(function (s) { S.titles[s.id] = s.title; });
      return j.sheets;
    }, function () { return null; });
  };
  S.titleOf = function (id) { return S.titles[id] || id; };
  // state: Uint8Array (a Yjs update) or null (an empty sheet). Resolves {id, title}
  S.create = function (title, state) {
    return control().then(function (tok) {
      return fetch('/api/sheets/create?title=' + encodeURIComponent(title), { method: 'POST', headers: { 'X-VT-Control': tok, 'Content-Type': 'application/octet-stream' }, body: state && state.length ? state : undefined }).then(jsonOrError);
    });
  };
  S.copyBlobs = function (from, to, hashes) {
    if (!hashes || !hashes.length) return Promise.resolve({ copied: 0, missing: 0 });
    return control().then(function (tok) {
      return fetch('/api/sheets/copy-blobs', { method: 'POST', headers: { 'X-VT-Control': tok, 'Content-Type': 'application/json' }, body: JSON.stringify({ from: from, to: to, hashes: hashes }) }).then(jsonOrError);
    });
  };
  S.go = function (id, flash) {
    if (flash) { try { sessionStorage.setItem(FLASH, flash); } catch (e) { /* ignore */ } }
    location.href = '/s/' + encodeURIComponent(id);
  };

  // ---------------------------------------------------------------- small helpers
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function today() { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  // true when no sheet has this title (the server checks too; asking first keeps a refusal out of the browser's error log)
  function titleFree(title) {
    return S.list().then(function (sheets) {
      var t = title.toLowerCase();
      return !(sheets || []).some(function (s) { return String(s.title).normalize('NFC').toLowerCase() === t.normalize('NFC'); });
    });
  }
  function uniqueTitle(base, sheets) {
    var used = {};
    (sheets || []).forEach(function (s) { used[String(s.title).toLowerCase()] = 1; });
    var t = base, n = 2;
    while (used[t.toLowerCase()]) t = base + ' (' + (n++) + ')';
    return t;
  }
  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    if (attrs) for (var k in attrs) { if (k === 'class') e.className = attrs[k]; else e.setAttribute(k, attrs[k]); }
    if (text != null) e.textContent = text;
    return e;
  }
  function style() {
    if (document.getElementById('sheets-style')) return;
    var st = el('style', { id: 'sheets-style' });
    st.textContent =
      '.vt-dlg .modal-box{min-width:420px;max-width:520px}' +
      '.vt-dlg label.opt{display:flex;gap:8px;align-items:flex-start;font-size:13px;line-height:1.4;padding:4px 0;cursor:pointer}' +
      '.vt-dlg label.opt.off{color:#999;cursor:not-allowed}' +
      '.vt-dlg label.opt small{display:block;color:#777;font-size:11px}' +
      '.vt-dlg .row{display:flex;flex-direction:column;gap:4px;font-size:12px;color:#555}' +
      '.vt-dlg .err{color:#b3261e;font-size:12px;min-height:1.2em}' +
      '.vt-dlg .btns{display:flex;gap:8px;justify-content:flex-end}' +
      '.vt-dlg .btns button.primary{background:#2d6cdf;color:#fff;border:1px solid #2d6cdf;border-radius:4px;padding:6px 16px}' +
      '.vt-dlg .btns button.cancel{background:#fff;border:1px solid #bbb;border-radius:4px;padding:6px 14px}';
    document.head.appendChild(st);
  }

  // Dialog shell: {root, box, close()}. Esc / the backdrop close it; keys typed inside never reach the drawing's shortcuts.
  function dialog(id, titleText, noteText) {
    style();
    if (open) open.close();
    var root = el('div', { id: id, class: 'modal vt-dlg' });
    var form = el('form', { class: 'modal-box' });
    form.appendChild(el('div', { class: 'modal-title' }, titleText));
    if (noteText) form.appendChild(el('div', { class: 'modal-note' }, noteText));
    root.appendChild(form);
    var d = { root: root, form: form, close: function () { if (root.parentNode) root.parentNode.removeChild(root); if (open === d) open = null; } };
    root.addEventListener('keydown', function (e) { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); d.close(); } });
    root.addEventListener('mousedown', function (e) { if (e.target === root) d.close(); });
    document.body.appendChild(root);
    open = d;
    return d;
  }
  function buttons(d, okText) {
    var row = el('div', { class: 'btns' });
    var cancel = el('button', { type: 'button', class: 'cancel', 'data-act': 'cancel' }, 'キャンセル');
    var ok = el('button', { type: 'submit', class: 'primary', 'data-act': 'ok' }, okText);
    cancel.addEventListener('click', function () { d.close(); });
    row.appendChild(cancel); row.appendChild(ok);
    d.form.appendChild(row);
    return { ok: ok, cancel: cancel };
  }
  function nameRow(d, label, value) {
    var row = el('label', { class: 'row' }, label);
    var inp = el('input', { type: 'text', maxlength: '100', autocomplete: 'off', spellcheck: 'false', 'data-field': 'name' });
    inp.value = value;
    row.appendChild(inp);
    d.form.appendChild(row);
    return inp;
  }
  function focusSelect(inp) { setTimeout(function () { inp.focus(); inp.select(); }, 0); }

  function reasonText(e) {
    if (e && e.status === 409) return '同じ名前のシートがあります。別の名前にしてください。';
    if (e && e.status === 403) return 'ホストのページからだけ作れます（ゲストの画面からは作れません）。';
    return '作れませんでした（' + (e && e.message || e) + '）';
  }

  // ---------------------------------------------------------------- 新規シート
  S.newSheetDialog = function () {
    var curTitle = S.titleOf(app.sheet);
    var d = dialog('dlg-new-sheet', '新規シート', '新しい空のシートを作って、そちらに切り替えます。今のシート「' + curTitle + '」はそのまま残ります（ファイル ▾ > シートを開く で戻れます）。');
    var inp = nameRow(d, 'シートの名前', '無題 ' + today());
    var err = el('div', { class: 'err' });
    d.form.appendChild(err);
    var b = buttons(d, '作成');
    S.list().then(function (sheets) { if (open === d && inp.dataset.touched !== '1') { inp.value = uniqueTitle('無題 ' + today(), sheets); inp.select(); } });
    inp.addEventListener('input', function () { inp.dataset.touched = '1'; });
    focusSelect(inp);
    d.form.addEventListener('submit', function (e) {
      e.preventDefault();
      var title = inp.value.trim();
      if (!title) { err.textContent = '名前を入れてください。'; return; }
      b.ok.disabled = true; err.textContent = '';
      titleFree(title).then(function (free) {
        if (!free) { var e = new Error('taken'); e.status = 409; throw e; }
        return S.create(title, null);
      }).then(function (r) {
        d.close();
        S.go(r.id, '新しいシート「' + r.title + '」を作りました。「' + curTitle + '」はそのまま残っています（ファイル ▾ > シートを開く）');
      }, function (e2) { b.ok.disabled = false; err.textContent = reasonText(e2); });
    });
    return d;
  };

  // ---------------------------------------------------------------- 名前を付けて保存 / 選択部分を名前を付けて保存
  // part: the selected part only. guest: this page is a guest's (no new sheets, JSON only).
  S.saveAsDialog = function (part, guest) {
    var SL = VT.saveload;
    if (!SL) return null;
    if (part && !SL.hasSelection()) { app.toast('先に保存したい箱（や線）を選んでください'); return null; }
    var curTitle = S.titleOf(app.sheet), nSel = app.sel.nodeIds().length;
    var d = dialog(part ? 'dlg-save-part' : 'dlg-save-as', part ? '選択部分を名前を付けて保存' : '名前を付けて保存',
      part ? '選んだ箱 ' + nSel + ' 個（グループ・枠は中身ごと、表は丸ごと）と、その両端がどちらも選んだ中にある線を保存します。' : '今のシート「' + curTitle + '」の全体を保存します。');
    var mode = 'sheet';
    try { mode = localStorage.getItem(MODE_KEY) === 'json' ? 'json' : 'sheet'; } catch (e) { /* ignore */ }
    if (guest) mode = 'json';
    var optSheet = el('label', { class: 'opt' + (guest ? ' off' : ''), title: guest ? '新しいシートを作れるのはホストだけです' : '' });
    var rSheet = el('input', { type: 'radio', name: 'saveas-mode', value: 'sheet', 'data-mode': 'sheet' });
    rSheet.disabled = !!guest;
    optSheet.appendChild(rSheet);
    var tSheet = el('span');
    tSheet.appendChild(document.createTextNode('VThink のシートとして保存（このホストの中）'));
    tSheet.appendChild(el('small', null, guest ? 'ゲストはホストだけの操作です' : (part ? '新しいシートを作って、そちらに切り替えます。今のシートはそのまま残ります' : '今のシートの複製を新しいシートとして作り、そちらに切り替えます。今のシートはそのまま残ります')));
    optSheet.appendChild(tSheet);
    var optJson = el('label', { class: 'opt' });
    var rJson = el('input', { type: 'radio', name: 'saveas-mode', value: 'json', 'data-mode': 'json' });
    optJson.appendChild(rJson);
    var tJson = el('span');
    tJson.appendChild(document.createTextNode('JSON ファイルに書き出す'));
    tJson.appendChild(el('small', null, 'ブラウザの保存ダイアログで場所とファイル名を選べます（使えないブラウザでは、ダウンロードになります）'));
    optJson.appendChild(tJson);
    d.form.appendChild(optSheet); d.form.appendChild(optJson);
    var inp = nameRow(d, '名前', '');
    var err = el('div', { class: 'err' });
    d.form.appendChild(err);
    var b = buttons(d, '保存');

    var touched = false;
    function defName() {
      var base = part ? curTitle + ' の一部' : curTitle + (mode === 'sheet' ? ' のコピー' : '');
      return mode === 'sheet' ? uniqueTitle(base, S.cache) : base;
    }
    function setMode(m) { mode = m; rSheet.checked = m === 'sheet'; rJson.checked = m === 'json'; if (!touched) inp.value = defName(); }
    setMode(mode);
    rSheet.addEventListener('change', function () { if (rSheet.checked) setMode('sheet'); });
    rJson.addEventListener('change', function () { if (rJson.checked) setMode('json'); });
    inp.addEventListener('input', function () { touched = true; });
    if (!guest) S.list().then(function () { if (open === d && !touched) inp.value = defName(); });
    focusSelect(inp);

    d.form.addEventListener('submit', function (e) {
      e.preventDefault();
      var name = inp.value.trim();
      if (!name) { err.textContent = '名前を入れてください。'; return; }
      try { if (!guest) localStorage.setItem(MODE_KEY, mode); } catch (e2) { /* ignore */ }
      if (mode === 'json') { // straight from the click: the browser's save dialog needs it
        d.close();
        SL.exportJson({ part: part, name: name });
        return;
      }
      b.ok.disabled = true; err.textContent = '';
      var data;
      try { data = part ? SL.partAsState() : SL.wholeAsState(); } catch (e3) { b.ok.disabled = false; err.textContent = '保存できませんでした（' + (e3 && e3.message || e3) + '）'; return; }
      if (!data) { b.ok.disabled = false; err.textContent = '保存したい箱を選んでください。'; return; }
      var from = app.sheet;
      titleFree(name).then(function (free) {
        if (!free) { var e = new Error('taken'); e.status = 409; throw e; }
        return S.create(name, data.state);
      }).then(function (r) {
        return S.copyBlobs(from, r.id, data.hashes).then(function (c) { return { r: r, c: c }; });
      }).then(function (x) {
        d.close();
        var warn = x.c.missing ? '（添付 ' + x.c.missing + ' 件は元の場所に無く、コピーできませんでした）' : '';
        S.go(x.r.id, (part ? '選択部分（箱 ' + data.nodes + '・線 ' + data.edges + '）' : 'シートの複製（箱 ' + data.nodes + '・線 ' + data.edges + '）') + 'を、新しいシート「' + x.r.title + '」として保存しました。「' + curTitle + '」はそのまま残っています' + warn);
      }, function (e4) { b.ok.disabled = false; err.textContent = reasonText(e4); });
    });
    return d;
  };

  // ---------------------------------------------------------------- the top of the [ファイル ▾] menu
  S.menuTop = function (guest, sheets) {
    var items = [];
    items.push({ key: 'file-new', label: '新規シート…', disabled: !!guest, reason: '新しいシートを作れるのはホストだけです', action: function () { S.newSheetDialog(); } });
    var sub = [];
    (sheets || []).slice(0, 40).forEach(function (s) {
      sub.push({ key: 'sheet-' + s.id, label: s.title + (s.title !== s.id ? '（' + s.id + '）' : ''), checked: s.id === app.sheet, action: function () { if (s.id !== app.sheet) S.go(s.id); } });
    });
    if ((sheets || []).length > 40) sub.push({ header: '新しい順に 40 件まで表示しています' });
    items.push({ key: 'file-sheets', label: 'シートを開く', disabled: !!guest || !sub.length, reason: guest ? 'シートを切り替えられるのはホストだけです' : 'シートの一覧を取得できませんでした', submenu: sub.length ? sub : undefined });
    // C-02: the host's way back after a 「クリア」 / a big delete / a broken file (web/js/snapshots.js)
    items.push({ key: 'file-restore', label: '控えから戻す…', disabled: !!guest || !VT.snapshots, reason: guest ? '控えから戻せるのはホストだけです' : '準備中です', action: function () { VT.snapshots.dialog(); } });
    items.push({ separator: true });
    return items;
  };

  // the dialog pieces, for the other host-page dialogs (web/js/snapshots.js)
  S.ui = { dialog: dialog, buttons: buttons, el: el, control: control, jsonOrError: jsonOrError };

  // ---------------------------------------------------------------- start-up
  // a message left by the page we came from ("新しいシートを作りました" ...)
  try {
    var msg = sessionStorage.getItem(FLASH);
    if (msg) { sessionStorage.removeItem(FLASH); setTimeout(function () { app.toast(msg); }, 300); }
  } catch (e) { /* ignore */ }
  // the host sees the sheet's title (what was typed when it was made), not only its id
  fetch('/api/share/state', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) { return j.role === 'host' ? S.list() : null; }, function () { return null; }).then(function (sheets) {
    if (!sheets) return; // a guest's page never asks the host's sheet API
    var t = S.titles[app.sheet];
    if (t && t !== app.sheet) {
      var nameEl = document.getElementById('sheet-name');
      if (nameEl) { nameEl.textContent = t; nameEl.title = 'シート ID: ' + app.sheet; }
      document.title = 'VThink - ' + t;
    }
  });

  return S;
})();
