// Stage 6a: invite / temporary LAN sharing UI (see docs/stage6-invite-notes.md).
//   host  (loopback page): [共有…] button, share dialog (URL + QR, people, diagnostics), badge
//   guest (page served by the share listener): "ゲスト" tag and the end-of-session overlay
// The role is decided by GET /api/share/state: it answers {role:'host'|'guest'}.
var VT = window.VT || (window.VT = {});

(function () {
  var app = VT.app;
  if (!app) return;
  var CODE_TEXT = {
    4401: 'ホストによりこのセッションから外されました。',
    4402: '共有の期限が切れました。ホストに新しいリンクを頼んでください。',
    4403: 'ホストが共有を終了しました。',
    4404: 'このリンクは無効になりました。ホストに新しいリンクを頼んでください。',
    4405: 'ホストの接続先が変わりました。新しいリンクを受け取ってください。',
    4406: '参加人数の上限に達しています。空きができたら、ページを読み込み直してください。'
  };
  var REASON_TEXT = { kicked: CODE_TEXT[4401], expired: CODE_TEXT[4402], ended: CODE_TEXT[4403], revoked: CODE_TEXT[4404], moved: CODE_TEXT[4405], unbound: 'ホストの接続先が変わり、共有を開き直せませんでした。ホストに新しいリンクを頼んでください。' };
  var S = VT.share = { state: null, role: null, skew: 0, ipNotice: null };
  var toolbar = document.getElementById('toolbar');

  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    if (attrs) for (var k in attrs) { if (k === 'class') e.className = attrs[k]; else e.setAttribute(k, attrs[k]); }
    if (text != null) e.textContent = text;
    return e;
  }
  function fmtLeft(ms) {
    if (ms < 0) ms = 0;
    var s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    return h + ':' + (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r;
  }

  // ---------- API ----------
  function getState() {
    return fetch('/api/share/state', { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('state ' + r.status);
      return r.json();
    });
  }
  function post(path, body) {
    var tok = S.state && S.state.controlToken;
    return fetch('/api/share/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-VT-Control': tok || '' },
      body: JSON.stringify(body || {})
    }).then(function (r) {
      return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || ('error ' + r.status)); return j; });
    });
  }
  S.start = function (o) { return post('start', o).then(apply); };
  S.stop = function () { return post('stop').then(apply); };
  S.regenerate = function () { return post('regenerate').then(apply); };
  S.kick = function (sid) { return post('kick', { sid: sid }).then(apply); };
  S.refresh = function () { return getState().then(apply); };

  // ---------- host UI ----------
  var ui = null;
  function buildHostUi() {
    var btn = el('button', { id: 'btn-share', type: 'button', title: '一時的に LAN に開いて、知っている人だけが入れるリンクを作る' }, '共有…');
    var badge = el('span', { id: 'share-badge', class: 'share-badge', style: 'display:none', title: 'クリックで共有の画面を開く' });
    var badgeText = el('span', { id: 'share-badge-text' });
    var badgeStop = el('button', { id: 'share-badge-stop', type: 'button', title: '共有を今すぐ終了する' }, '停止');
    badge.appendChild(badgeText); badge.appendChild(badgeStop);
    var clear = document.getElementById('btn-clear');
    toolbar.insertBefore(badge, clear);
    toolbar.insertBefore(btn, clear);

    var dlg = el('div', { id: 'share-dialog', class: 'modal', style: 'display:none' });
    var box = el('div', { class: 'modal-box share-box' });
    dlg.appendChild(box);
    box.appendChild(el('div', { class: 'modal-title' }, '共有（招待リンク）'));
    box.appendChild(el('div', { id: 'share-error', class: 'share-error', style: 'display:none' }));

    // --- pane: not sharing ---
    var off = el('div', { id: 'share-pane-off', class: 'share-pane' });
    off.appendChild(el('div', { class: 'modal-note' }, 'この PC を一時的に LAN に開き、知っている人だけが入れるリンクを作ります。終了すると閉じます。'));
    var rowSheet = el('div', { class: 'share-row' });
    rowSheet.appendChild(el('span', { class: 'share-label' }, 'シート'));
    rowSheet.appendChild(el('b', { id: 'share-sheet' }, app.sheet));
    off.appendChild(rowSheet);
    var rowIf = el('div', { class: 'share-row' });
    rowIf.appendChild(el('span', { class: 'share-label' }, 'ネットワーク'));
    var selIf = el('select', { id: 'share-iface' });
    rowIf.appendChild(selIf);
    off.appendChild(rowIf);
    off.appendChild(el('div', { id: 'share-iface-note', class: 'modal-note' }));
    var rowTtl = el('div', { class: 'share-row' });
    rowTtl.appendChild(el('span', { class: 'share-label' }, '期限'));
    var selTtl = el('select', { id: 'share-ttl' });
    [['1 時間', 3600], ['4 時間', 14400], ['8 時間', 28800], ['手動で終了するまで', 0]].forEach(function (o) {
      var op = el('option', { value: String(o[1]) }, o[0]);
      if (o[1] === 14400) op.selected = true;
      selTtl.appendChild(op);
    });
    rowTtl.appendChild(selTtl);
    off.appendChild(rowTtl);
    var rowMax = el('div', { class: 'share-row' });
    rowMax.appendChild(el('span', { class: 'share-label' }, '最大人数'));
    var inMax = el('input', { id: 'share-max', type: 'number', min: '1', max: '100', placeholder: '制限なし' });
    rowMax.appendChild(inMax);
    rowMax.appendChild(el('span', { class: 'modal-note' }, '（同時に入れる人数。1 にすると 1 人だけ）'));
    off.appendChild(rowMax);
    var rowAp = el('label', { class: 'share-row share-disabled', title: '未実装' });
    var cbAp = el('input', { type: 'checkbox', disabled: 'disabled', id: 'share-approve' });
    rowAp.appendChild(cbAp);
    rowAp.appendChild(el('span', null, '参加を承認する（未実装）'));
    off.appendChild(rowAp);
    off.appendChild(el('div', { class: 'modal-note share-warn' }, 'LAN の通信は暗号化されません。信頼できるネットワークで使ってください。'));
    var offBtns = el('div', { class: 'share-buttons' });
    var bStart = el('button', { id: 'share-start', type: 'button' }, '共有を開始');
    var bCloseOff = el('button', { id: 'share-close-off', type: 'button' }, '閉じる');
    offBtns.appendChild(bStart); offBtns.appendChild(bCloseOff);
    off.appendChild(offBtns);
    box.appendChild(off);

    // --- pane: sharing ---
    var on = el('div', { id: 'share-pane-on', class: 'share-pane', style: 'display:none' });
    on.appendChild(el('div', { id: 'share-ipnotice', class: 'share-ipnotice', style: 'display:none' }));
    var rowU = el('div', { class: 'share-row' });
    rowU.appendChild(el('span', { class: 'share-label' }, 'リンク'));
    var inUrl = el('input', { id: 'share-url', type: 'text', readonly: 'readonly', class: 'share-url' });
    var bCopy = el('button', { id: 'share-copy', type: 'button' }, 'コピー');
    rowU.appendChild(inUrl); rowU.appendChild(bCopy);
    on.appendChild(rowU);
    var rowU2 = el('div', { id: 'share-url-name-row', class: 'share-row', style: 'display:none' });
    rowU2.appendChild(el('span', { class: 'share-label' }, 'PC 名'));
    var inUrl2 = el('input', { id: 'share-url-name', type: 'text', readonly: 'readonly', class: 'share-url' });
    var bCopy2 = el('button', { id: 'share-copy-name', type: 'button' }, 'コピー');
    rowU2.appendChild(inUrl2); rowU2.appendChild(bCopy2);
    on.appendChild(rowU2);
    on.appendChild(el('div', { class: 'modal-note' }, 'リンクは人に見られる所（画面共有・スクショ）へ出さないでください。IP が変わると新しいリンクが要ります。PC 名のリンクは同じ LAN の Windows 向けです。'));
    var qrBox = el('div', { id: 'share-qr', class: 'share-qr' });
    on.appendChild(qrBox);
    on.appendChild(el('div', { id: 'share-meta', class: 'modal-note' }));
    on.appendChild(el('div', { class: 'share-label share-h' }, '参加者'));
    on.appendChild(el('ul', { id: 'share-people', class: 'share-people' }));
    var det = el('details', { id: 'share-diag', class: 'share-diag' });
    det.appendChild(el('summary', null, '診断（他の端末から届くか）'));
    det.appendChild(el('div', { id: 'diag-self' }));
    det.appendChild(el('div', { id: 'diag-ext' }));
    det.appendChild(el('ul', { id: 'diag-warn', class: 'share-warnlist' }));
    det.appendChild(el('div', { class: 'modal-note' }, '診断用の QR を別の端末で読むと、その端末に「届きました」と出て、ここに「外から届きました」と出ます。'));
    det.appendChild(el('div', { id: 'share-qr-reach', class: 'share-qr small' }));
    on.appendChild(det);
    var onBtns = el('div', { class: 'share-buttons' });
    var bRegen = el('button', { id: 'share-regen', type: 'button', title: '今のリンクを無効にして新しいリンクを作る（全員が退出します）' }, 'リンクを再発行（全員退出）');
    var bStop = el('button', { id: 'share-stop', type: 'button' }, '共有を終了');
    var bCloseOn = el('button', { id: 'share-close-on', type: 'button' }, '閉じる');
    onBtns.appendChild(bRegen); onBtns.appendChild(bStop); onBtns.appendChild(bCloseOn);
    on.appendChild(onBtns);
    box.appendChild(on);
    document.body.appendChild(dlg);

    dlg.addEventListener('keydown', function (e) { e.stopPropagation(); if (e.key === 'Escape') closeDialog(); });
    dlg.addEventListener('mousedown', function (e) { e.stopPropagation(); });
    dlg.addEventListener('click', function (e) { if (e.target === dlg) closeDialog(); });
    btn.addEventListener('click', openDialog);
    badgeText.addEventListener('click', openDialog);
    badge.addEventListener('click', function (e) { if (e.target === badge) openDialog(); });
    badgeStop.addEventListener('click', function (e) { e.stopPropagation(); doStop(); });
    bCloseOff.addEventListener('click', closeDialog);
    bCloseOn.addEventListener('click', closeDialog);
    bStop.addEventListener('click', doStop);
    bRegen.addEventListener('click', function () {
      showError('');
      S.regenerate().then(function () { app.toast('リンクを再発行しました（旧リンクは無効・全員が退出）'); }).catch(function (e) { showError(e.message); });
    });
    bStart.addEventListener('click', function () {
      showError('');
      var iface = selIf.value || undefined;
      var max = inMax.value ? parseInt(inMax.value, 10) : 0;
      S.start({ sheet: app.sheet, ttlSec: parseInt(selTtl.value, 10), iface: iface, maxPeople: max }).then(function () { app.toast('共有を開始しました'); }).catch(function (e) { showError(e.message); });
    });
    bCopy.addEventListener('click', function () { copy(inUrl); });
    bCopy2.addEventListener('click', function () { copy(inUrl2); });
    selIf.addEventListener('change', updateIfaceNote);

    return { btn: btn, badge: badge, badgeText: badgeText, dlg: dlg, off: off, on: on, selIf: selIf, inUrl: inUrl, inUrl2: inUrl2, rowU2: rowU2, qr: qrBox, qrReach: det.querySelector('#share-qr-reach'), det: det, ifaceKey: '', err: box.querySelector('#share-error') };
  }

  function showError(msg) {
    ui.err.textContent = msg ? '共有できませんでした: ' + msg : '';
    ui.err.style.display = msg ? 'block' : 'none';
  }
  function copy(input) {
    input.select();
    var ok = false;
    try { if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(input.value); ok = true; } } catch (e) { /* fall through */ }
    if (!ok) { try { document.execCommand('copy'); } catch (e) { /* ignore */ } }
    app.toast('コピーしました');
  }
  function openDialog() { ui.dlg.style.display = 'flex'; S.refresh().catch(function () {}); }
  function closeDialog() { ui.dlg.style.display = 'none'; }
  S.openDialog = openDialog;
  function doStop() {
    S.stop().catch(function (e) { showError(e.message); }); // apply() shows the toast
  }

  function qrSvg(text, cell) {
    if (typeof qrcode !== 'function') return '';
    try {
      var q = qrcode(0, 'M');
      q.addData(text);
      q.make();
      return q.createSvgTag({ cellSize: cell, margin: 2, scalable: false });
    } catch (e) { return ''; }
  }

  var CLS = { private: '', other: '（その他・VPN の可能性）', test: '（テスト）' };
  function renderIfaces(st) {
    var key = JSON.stringify(st.interfaces);
    if (key === ui.ifaceKey) return;
    ui.ifaceKey = key;
    var cur = ui.selIf.value;
    while (ui.selIf.firstChild) ui.selIf.removeChild(ui.selIf.firstChild);
    st.interfaces.forEach(function (c) {
      var op = el('option', { value: c.address, 'data-cls': c.cls }, c.name + ' ' + c.address + ' ' + (CLS[c.cls] || ''));
      if (c.address === cur || (!cur && c.preselect)) op.selected = true;
      ui.selIf.appendChild(op);
    });
    if (!st.interfaces.length) ui.selIf.appendChild(el('option', { value: '' }, '使えるネットワークがありません'));
    updateIfaceNote();
  }
  function updateIfaceNote() {
    var op = ui.selIf.options[ui.selIf.selectedIndex];
    var note = document.getElementById('share-iface-note');
    note.textContent = op && op.getAttribute('data-cls') === 'other' ? 'プライベートではないネットワーク（会社の VPN など）です。同じネットワークの人にだけ届きます。' : '';
  }

  function renderPeople(st) {
    var ul = document.getElementById('share-people');
    while (ul.firstChild) ul.removeChild(ul.firstChild);
    if (!st.people.length) { ul.appendChild(el('li', { class: 'share-none' }, 'まだ誰も入っていません')); return; }
    st.people.forEach(function (p) {
      var li = el('li', { 'data-sid': p.sid });
      var u = VT.Presence ? VT.Presence.cleanUser(p) : { name: String(p.name).slice(0, 24), color: '#888' }; // checked like every presence (C-10)
      var dot = el('span', { class: 'share-dot' });
      dot.style.background = u.color;
      li.appendChild(dot);
      li.appendChild(el('span', { class: 'share-pname' }, p.name === '（入室中）' ? p.name : u.name));
      li.appendChild(el('span', { class: 'share-pstate' }, p.connected ? '接続中' : '切断'));
      var k = el('button', { type: 'button', class: 'kick' }, '退出させる');
      k.addEventListener('click', function () { S.kick(p.sid).catch(function (e) { showError(e.message); }); });
      li.appendChild(k);
      ul.appendChild(li);
    });
  }

  function renderDiag(st) {
    var d = st.diag, self = document.getElementById('diag-self'), ext = document.getElementById('diag-ext');
    var warn = document.getElementById('diag-warn');
    self.textContent = 'この PC からの確認: ' + (!d.selfTest ? '確認中…' : d.selfTest.ok ? 'OK（この PC からは届く。ほかの端末は下で確かめます）' : '届きません（' + d.selfTest.code + '）');
    self.className = d.selfTest && !d.selfTest.ok ? 'bad' : '';
    ext.textContent = '外から届いた形跡: ' + (d.external.hits ? d.external.hits + ' 回（最後: ' + d.external.lastFrom + '）' : 'まだありません');
    while (warn.firstChild) warn.removeChild(warn.firstChild);
    d.warnings.forEach(function (w) { warn.appendChild(el('li', null, w)); });
    if (d.selfTest && !d.selfTest.ok && !ui.det.dataset.autoopened) { ui.det.open = true; ui.det.dataset.autoopened = '1'; }
    var qr = qrSvg(st.urls.reach, 3);
    if (ui.qrReach.getAttribute('data-for') !== st.urls.reach) { ui.qrReach.innerHTML = qr; ui.qrReach.setAttribute('data-for', st.urls.reach); }
  }

  function renderHost(st) {
    renderIfaces(st);
    var open = st.open;
    ui.off.style.display = open ? 'none' : '';
    ui.on.style.display = open ? '' : 'none';
    ui.badge.style.display = open ? '' : 'none';
    document.getElementById('share-sheet').textContent = open && st.sheet ? st.sheet : app.sheet; // the shared sheet (the host may have moved on to another one)
    if (!open) { ui.det.dataset.autoopened = ''; return; }
    if (ui.inUrl.value !== st.urls.primary) {
      ui.inUrl.value = st.urls.primary;
      ui.qr.innerHTML = qrSvg(st.urls.primary, 4);
    }
    ui.inUrl2.value = st.urls.secondary || '';
    ui.rowU2.style.display = st.urls.secondary ? '' : 'none';
    var meta = document.getElementById('share-meta');
    meta.textContent = 'ネットワーク: ' + st.iface + ' ' + st.address + ' ・ ' + (st.expiresAt ? '期限: ' + new Date(st.expiresAt).toLocaleTimeString() : '期限: 手動で終了するまで') + (st.maxPeople ? ' ・ 最大 ' + st.maxPeople + ' 人' : '');
    var notice = document.getElementById('share-ipnotice');
    if (S.ipNotice) { notice.textContent = S.ipNotice; notice.style.display = 'block'; } else notice.style.display = 'none';
    renderPeople(st);
    renderDiag(st);
  }

  function tickBadge() {
    var st = S.state;
    if (!ui || !st || !st.open) return;
    var left = st.expiresAt ? fmtLeft(st.expiresAt - (Date.now() + S.skew)) : '手動';
    var text = st.ipChange ? '接続先が変わりました' : '共有中' + (st.sheet && st.sheet !== app.sheet ? '（別のシート「' + st.sheet + '」）' : '') + ' · 残り ' + left + ' · ' + st.count + ' 人';
    ui.badgeText.textContent = text;
    ui.badge.className = 'share-badge' + (st.ipChange || S.ipNotice ? ' warn' : '');
  }

  // ---------- guest UI ----------
  var guestUi = null;
  var TAG_IN = 'ゲスト · ホストの図に参加中';
  var TAG_AWAY = 'ゲスト · ホストに届きません';
  var TAG_AWAY_TIP = 'つながり次第続けます。共有が終わっていれば、ホストに新しいリンクを頼んでください。';
  function buildGuestUi() {
    var tag = el('span', { id: 'guest-badge', class: 'share-badge guest' }, TAG_IN);
    toolbar.insertBefore(tag, document.getElementById('btn-clear'));
    var ov = el('div', { id: 'guest-overlay', class: 'modal', style: 'display:none' });
    var box = el('div', { class: 'modal-box' });
    box.appendChild(el('div', { id: 'guest-overlay-title', class: 'modal-title' }, '共有は終わりました'));
    box.appendChild(el('div', { id: 'guest-overlay-text' }));
    ov.appendChild(box);
    document.body.appendChild(ov);
    return { tag: tag, ov: ov, title: box.querySelector('#guest-overlay-title'), text: box.querySelector('#guest-overlay-text'), ended: false, timer: null };
  }
  // Only a CERTAIN end comes here: a close code from the host, the host's answer that this session is over, or the expiry time
  // having passed. Not reaching the host is not an end (C-5): the toolbar says it is reconnecting, and the page keeps trying.
  function guestEnd(text, full) {
    if (guestUi.ended) return;
    guestUi.ended = true;
    clearInterval(guestUi.timer); guestUi.timer = null; // nothing more to ask (C-12)
    if (full) guestUi.title.textContent = '参加できませんでした';
    guestUi.text.textContent = text;
    guestUi.ov.style.display = 'flex';
    try { app.provider.disconnect(); } catch (e) { /* ignore */ }
    guestUi.tag.textContent = 'ゲスト · 終了';
  }

  // ---------- state loop ----------
  function apply(st) {
    var prev = S.state;
    S.state = st;
    if (st.now) S.skew = st.now - Date.now();
    if (S.role === 'host' && ui) {
      if (prev && prev.open && st.open && prev.address !== st.address) {
        S.ipNotice = 'この PC の IP が変わったため、リンクを新しくしました（' + prev.address + ' → ' + st.address + '）。参加者には新しいリンクを渡してください（旧リンクの参加者は外れます）。';
        app.toast('IP が変わりました。新しいリンクに切り替えました');
      }
      if (prev && prev.open && !st.open) {
        var why = { expired: '共有の期限が切れました', ended: '共有を終了しました', unbound: 'IP が変わり、新しい接続先で共有を開き直せなかったため、共有を終了しました' }[st.ended && st.ended.reason] || '共有を終了しました';
        app.toast(why);
        S.ipNotice = null;
      }
      renderHost(st);
      tickBadge();
    }
    return st;
  }

  function startHost() {
    ui = buildHostUi();
    // only while the sync connection is up: a poll against a stopped host would log ERR_CONNECTION_REFUSED
    setInterval(function () { if (app.status === 'connected') S.refresh().catch(function () {}); }, 1500);
    setInterval(tickBadge, 1000);
    apply(S.state);
  }

  function startGuest() {
    guestUi = buildGuestUi();
    app.provider.on('closed', function (ev) {
      if (CODE_TEXT[ev.code]) guestEnd(CODE_TEXT[ev.code], ev.code === 4406);
    });
    guestUi.timer = setInterval(function () {
      var st0 = S.state;
      if (st0 && st0.expiresAt && Date.now() + S.skew >= st0.expiresAt) { guestEnd(CODE_TEXT[4402]); return; } // the end is known without asking
      getState().then(function (st) {
        if (guestUi.ended) return; // an answer that comes after the end changes nothing
        S.state = st;
        if (st.now) S.skew = st.now - Date.now();
        guestUi.tag.textContent = TAG_IN; guestUi.tag.classList.remove('warn'); guestUi.tag.removeAttribute('title');
        if (st.ended && st.ended.reason) guestEnd(REASON_TEXT[st.ended.reason] || CODE_TEXT[4403]);
      }).catch(function () { // out of reach (sleep, Wi-Fi, the host's network): not an end; the sync keeps reconnecting
        if (guestUi.ended) return;
        guestUi.tag.textContent = TAG_AWAY; guestUi.tag.classList.add('warn'); guestUi.tag.title = TAG_AWAY_TIP;
      });
    }, 3000);
  }

  getState().then(function (st) {
    S.role = st.role;
    S.state = st;
    if (st.now) S.skew = st.now - Date.now();
    if (st.role === 'host') startHost();
    else if (st.role === 'guest') startGuest();
  }).catch(function () { /* no share API (old host): nothing to show */ });
})();
