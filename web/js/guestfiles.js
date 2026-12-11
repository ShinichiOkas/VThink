// Files a GUEST of an invitation added, as the HOST sees them (server/guestfiles.js; review C-03 / B-10).
//
// The host decided: 「招待した側が挙げたファイルは、ホスト側にダウンロード保存してください」. The host's server keeps a copy
// in the host's Downloads (<Downloads>\VThink\<sheet>\<name>, marked as from the internet) and never feeds it to the host's
// Office on its own. Here, on the HOST's page only:
//   - the card / picture shows a small 「ゲストから」 mark
//   - right-click: 「ダウンロードフォルダで開く」 (Explorer shows the saved copy), and for an Office file
//     「Office でサムネイルを作る（ゲストのファイル）」 (the host chooses to let its Office open it)
// Who added a file comes from the host's server (decided by the listener that received the upload), never from the Y.Doc.
var VT = window.VT || (window.VT = {});

VT.GuestFiles = (function () {
  var G = { cache: Object.create(null) }; // (own names only) hash -> {state:'pending'|'ok', data}

  function hostPage() { return !!(VT.Thumbs && VT.Thumbs.hostPage); }

  // -> {origin:'guest'|'host'|null, saved:{sheet: path}, officeAllowed} or null (not known yet / not the host's page)
  G.info = function (hash) {
    if (!hash || !hostPage()) return null;
    var e = G.cache[hash];
    if (e) return e.state === 'ok' ? e.data : null;
    e = G.cache[hash] = { state: 'pending' };
    fetch('/api/blob-origin/' + hash).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then(function (j) {
      e.state = 'ok'; e.data = j;
      if (j && j.origin === 'guest' && VT.app) VT.app.requestRender();
    }).catch(function () { setTimeout(function () { if (G.cache[hash] === e) delete G.cache[hash]; }, 3000); }); // asked again later
    return null;
  };
  G.isGuest = function (hash) { var i = G.info(hash); return !!(i && i.origin === 'guest'); };

  // the 「ゲストから」 mark, top-left of the node (drawn into the attachment's face by attachments.js)
  G.renderMark = function (view, f) {
    var m = view.el('g', { 'class': 'att-guest-mark', transform: 'translate(4,4)' }, f);
    view.el('rect', { x: 0, y: 0, width: 62, height: 17, rx: 3, ry: 3 }, m);
    var t = view.el('text', { x: 31, y: 12.5, 'text-anchor': 'middle' }, m);
    t.textContent = 'ゲストから';
  };

  function post(what, body) {
    return fetch('/api/blob-origin/' + what, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-VThink': '1' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j && j.error || ('HTTP ' + r.status)); return j; }); });
  }

  G.reveal = function (c) {
    return post('reveal', { sheet: VT.app.sheet, hash: c.hash, name: c.name || '' }).then(function (j) {
      VT.app.lastGuestReveal = j; // (the e2e reads it: no Explorer window is opened there)
      VT.app.toast((j.revealed ? 'エクスプローラーで表示しました: ' : 'ダウンロードフォルダに保存したファイル: ') + j.path);
      return j;
    }, function (e) { VT.app.toast('ダウンロードフォルダのファイルを開けませんでした（' + e.message + '）'); });
  };

  G.allowOffice = function (c) {
    return post('office', { hash: c.hash }).then(function () {
      delete G.cache[c.hash];
      if (VT.Thumbs) delete VT.Thumbs.cache[c.hash]; // ask the host for the thumbnail again
      VT.app.toast('このファイルのサムネイルを Office で作ります');
      VT.app.requestRender();
    }, function (e) { VT.app.toast('設定を変えられませんでした（' + e.message + '）'); });
  };

  // right-click items of an attachment node (nodekinds.js), host page only
  G.menuItems = function (n, c) {
    if (!c || !c.hash) return [];
    var i = G.info(c.hash);
    if (!i || i.origin !== 'guest') return [];
    var out = [{ key: 'guest-reveal', label: 'ダウンロードフォルダで開く', action: function () { G.reveal(c); } }];
    var T = VT.Thumbs;
    if (n.type === 'file' && T && T.kindOf(c) === 'office' && !i.officeAllowed && T.caps.detected && T.caps.enabled && T.caps.office[T.officeKind(c)]) {
      out.push({ key: 'guest-office-thumb', label: 'Office でサムネイルを作る（ゲストのファイル）', action: function () { G.allowOffice(c); } });
    }
    return out;
  };

  return G;
})();
