// Version badge + stale detection.
// The badge in the toolbar shows which build this page loaded with (version, commit, code time).
// /api/ping is polled every 15 s (and on every WebSocket (re)connect):
//   - server codeTime newer than the server's bootCodeTime -> the server process runs old code
//   - server commit/codeTime differs from what this page loaded with -> this page is old
// Either way a non-blocking banner shows at the top.
(function () {
  'use strict';
  var app = VT.app;
  var POLL_MS = 15000;
  var pageLoadedAt = new Date();
  var loaded = null;   // the build info this page loaded with (first ping)
  var current = null;  // last ping
  var state = 'ok';    // ok | page-old | server-old

  var elBadge = document.getElementById('build-badge');
  var elBanner = document.getElementById('stale-banner');
  var elBannerText = document.getElementById('stale-text');
  var elReload = document.getElementById('stale-reload');

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function short(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '?';
    return pad(d.getMonth() + 1) + '/' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function full(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }
  function commitText(b) { return b.commit + (b.dirty ? '+dirty' : ''); }

  function details() {
    var b = loaded.build;
    var lines = [
      'VThink v' + b.version,
      'commit: ' + b.commit + ' (dirty: ' + (b.dirty === null ? 'unknown' : b.dirty ? 'yes' : 'no') + ')',
      'branch: ' + b.branch,
      'code time (build): ' + full(b.codeTime),
      'server started: ' + full(b.startedAt),
      'page loaded: ' + full(pageLoadedAt.toISOString()),
      'sheet: ' + (app.sheet || '')
    ];
    if (state === 'server-old') lines.push('NOTE: server is running old code (files changed after start)');
    if (state === 'page-old') lines.push('NOTE: a newer build is on the server (reload the page)');
    return lines.join('\n');
  }

  function renderBadge() {
    if (!loaded) return;
    var b = loaded.build;
    elBadge.textContent = 'v' + b.version + ' · ' + commitText(b) + ' · ' + short(b.codeTime);
    elBadge.className = 'build-badge' + (state === 'ok' ? '' : ' stale');
    elBadge.title = details() + '\n\n(クリックでコピー)';
  }

  function setState(next, sv) {
    if (next === state && next === 'ok') return;
    state = next;
    if (state === 'ok') {
      elBanner.style.display = 'none';
      document.body.classList.remove('has-banner');
    } else if (state === 'server-old') {
      elBannerText.textContent = 'サーバーが古いコードで動いています。start.bat を開き直してください';
      elReload.style.display = 'none';
      elBanner.style.display = 'flex';
      document.body.classList.add('has-banner');
    } else {
      elBannerText.textContent = '新しい版があります（読み込み済み: ' + short(loaded.build.codeTime) + ' → サーバー: ' + short(sv.build.codeTime) + '）';
      elReload.style.display = '';
      elBanner.style.display = 'flex';
      document.body.classList.add('has-banner');
    }
    elBanner.setAttribute('data-state', state);
    renderBadge();
  }

  function evaluate(p) {
    var b = p.build, ms = function (s) { return new Date(s).getTime(); };
    if (b.codeTime && p.bootCodeTime && ms(b.codeTime) > ms(p.bootCodeTime)) return 'server-old';
    if (b.commit !== loaded.build.commit || b.codeTime !== loaded.build.codeTime) return 'page-old';
    return 'ok';
  }

  function check() {
    // While the WebSocket is down (server restarting / unreachable) do not poll: a refused fetch makes the
    // browser itself log "Failed to load resource: net::ERR_CONNECTION_REFUSED" (not catchable from JS), and
    // the 'connected' status event below re-checks the moment the server is back.
    if (loaded && app.provider && !app.provider.wsconnected) return Promise.resolve();
    return fetch('/api/ping', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (p) {
      if (!p || !p.build) return;
      current = p;
      if (!loaded) {
        loaded = p;
        var line = 'VThink v' + p.build.version + ' | ' + commitText(p.build) + ' (' + p.build.branch + ') | code ' + p.build.codeTime + ' | server started ' + p.build.startedAt;
        console.log(line);
        renderBadge();
      }
      setState(evaluate(p), p);
    }).catch(function () { /* server unreachable: the connection status already says so */ });
  }

  function toast(msg) { if (app.toast) app.toast(msg); }
  function copy(text) {
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch (e) { /* ignore */ }
      document.body.removeChild(ta);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(function () { fallback(); });
    }
    fallback();
    return Promise.resolve();
  }

  elBadge.addEventListener('click', function () {
    if (!loaded) return;
    copy(details()).then(function () { toast('ビルド情報をコピーしました'); });
  });
  elReload.addEventListener('click', function () { location.reload(); });

  app.checkBuild = check; // for tests and manual use
  check();
  setInterval(check, POLL_MS);
  if (app.provider) app.provider.on('status', function (ev) { if (ev.status === 'connected') check(); });
})();
