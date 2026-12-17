// View only while the host server is out of reach: what could not reach the server cannot be edited. Only looking works then:
// pan (right / middle drag, Space + left drag) and zoom (wheel). Everything else is stopped at two mouths, so a feature added later
// is stopped too without knowing about this file:
//   1. input:  window listeners in the capture phase, registered before every other script's (index.html loads this file first).
//              Only what STARTS something is stopped; moves and releases pass, so nothing held down gets stuck.
//   2. writes: the app's only ways to change the shared document on its own: ydoc.transact (Model.apply, paste, open / import, restore,
//              settings, styles) and an undo / redo step (history.js). Writes that come late (an upload, a file dialog, a link's title)
//              end here. What the server sends does not go through them. A new direct write to a Y map must sit in ydoc.transact.
// "In reach" = connected AND synced, seen from here (app.canEdit()). Until the first sync nothing can be edited either.
var VT = window.VT || (window.VT = {});

VT.ViewOnly = (function () {
  var FIRST_MS = 2000;  // a page just opened is given this long before it says 未接続 (no red flash on every load)
  var PROBE_MS = 3000, SILENT_MS = 5000; // nothing heard for PROBE_MS: ask; no answer to that for SILENT_MS: the server is stuck
  var app = null, open = false, hush = false, shown = 'first', refocus = null;
  var V = {};

  V.canEdit = function () { return open; };
  V.hushed = function () { return hush; }; // app.toast (main.js) says nothing now

  // ---------- 1. the mouth of input ----------
  // parts that are not the drawing: the name dialog of a page just opened, the notice that the sharing is over
  function free(t) { return !!(t && t.closest && t.closest('#name-dialog, #guest-overlay')); }
  function stop(e) { e.stopImmediatePropagation(); if (e.cancelable) e.preventDefault(); }
  function nudge() { // an attempt: the notice on the sheet moves a little (no message for each one)
    var n = document.getElementById('offline-note');
    if (!n || shown !== 'offline') return;
    n.classList.remove('nudge'); void n.offsetWidth; n.classList.add('nudge');
  }
  function on(types, f) {
    types.forEach(function (type) { window.addEventListener(type, function (e) { if (!open && !free(e.target)) f(e); }, { capture: true, passive: false }); });
  }

  on(['pointerdown'], function (e) {
    var ia = app && app.interaction, onSheet = ia && ia.svg.contains(e.target);
    if (onSheet && (e.button === 1 || e.button === 2 || (e.button === 0 && ia.spaceDown))) { // pan, and nothing else that listens on the sheet
      stop(e);
      ia.onDown(e);
      if (ia.mode === 'pan') ia.drag.right = false; // a right click without a drag opens no menu
      return;
    }
    if (onSheet && VT.DocView && VT.DocView.ownsPointer(e.target)) { e.stopImmediatePropagation(); return; } // the scrollbar of a page
    stop(e); nudge();
  });
  on(['mousedown'], function (e) { // the focus stays where it is; a page's scrollbar still works
    if (VT.DocView && VT.DocView.ownsPointer(e.target)) e.stopImmediatePropagation(); else stop(e);
  });
  on(['click', 'dblclick', 'auxclick', 'contextmenu', 'submit', 'input', 'change', 'beforeinput', 'compositionstart',
    'copy', 'cut', 'paste', 'dragstart'], stop);
  on(['dragover'], function (e) { stop(e); if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'; });
  on(['drop'], function (e) { stop(e); nudge(); }); // stopped, also so that the browser does not open the file in place of the page
  on(['keydown'], function (e) {
    if (['Control', 'Shift', 'Alt', 'Meta'].indexOf(e.key) >= 0) return; // Ctrl + wheel zooms over a page too (docview.js)
    e.stopImmediatePropagation();
    var ia = app && app.interaction;
    if (e.code === 'Space') { e.preventDefault(); if (ia) ia.holdSpace(); return; }
    if (e.key === 'Escape' && ia && ia.mode === 'pan') { ia.cancel(); return; }
    // the browser's own keys (F5, Ctrl+R, F12 ...) keep working; those the sheet uses must not fall through to the browser (Ctrl+S, Ctrl+D ...)
    var mod = e.ctrlKey || e.metaKey;
    if (mod ? /^(Key[ADGSYZ]|Enter|Delete|Slash)$/.test(e.code) : !e.altKey && (e.key.length === 1 || /^(Enter|Tab|Delete|Backspace|F2|Arrow.+)$/.test(e.key))) { e.preventDefault(); nudge(); }
  });

  // ---------- 2. the mouth of writes ----------
  var told = false;
  function refuse() { // something that began earlier (an upload, a dialog) wanted to write: say it once each time the server is away
    if (!told && shown === 'offline') { told = true; app.toast('サーバーにつながっていないため、変更できませんでした'); }
    if (hush) return;
    hush = true; // what asked for the write does not know it was refused: its 「…しました」 right after would be wrong
    setTimeout(function () { hush = false; }, 0);
  }
  function guardWrites() {
    var ydoc = app.ydoc, transact = ydoc.transact;
    ydoc.transact = function () { if (!open) { refuse(); return undefined; } return transact.apply(ydoc, arguments); };
    app.history.mayWrite = function () { if (!open) refuse(); return open; };
  }

  // ---------- going away and coming back ----------
  // What is going on is finished or put back while writes are still open (it goes out with the next sync): the typed text stays as it is,
  // also the part an IME has not converted yet; a drag goes back to where it started; a half-drawn shape is dropped.
  function settle() {
    var ia = app.interaction, ae = document.activeElement;
    refocus = ae && ae !== app.editor.ta && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) && !free(ae) ? ae : null; // a dialog being filled in
    app.editor.commit();
    if (ia.mode === 'pan') ia.drag.right = false;
    else {
      if (ia.mode) ia.cancel();
      app.svg.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true })); // parts with a drag of their own (shapetools.js)
    }
    if (VT.ToolPalette) VT.ToolPalette.cancel(true); // an armed tool, also one half-way
    if (app.frames.isArmed()) app.frames.disarm();
    if (app.menus) app.menus.menu.close();
    app.sel.clear(); // keys still being typed when the server comes back must not land on a selected box (a topic is overwritten by typing)
    if (refocus) refocus.blur();
    app.requestRender();
  }
  function show(next) { // 'first' (just opened) | 'offline' | 'on'
    shown = next;
    document.body.classList.toggle('view-only', next === 'offline');
    document.getElementById('offline-note').style.display = next === 'offline' ? '' : 'none';
    if (app.onConnection) app.onConnection(next);
  }
  function update() {
    var now = !!(app.provider.wsconnected && app.provider.synced);
    if (now === open) return;
    if (!now) { try { settle(); } catch (e) { console.error('VThink: going view only:', e); } open = false; told = false; show('offline'); return; }
    open = true;
    show('on');
    if (refocus && refocus.isConnected) refocus.focus();
    refocus = null;
    app.requestRender();
  }

  // A server that is stuck (or a network that swallows everything) leaves the connection open and silent. y-websocket notices after 30 to
  // 33 s; here: after PROBE_MS of silence the own presence is sent again, which the server sends back to everyone on the sheet, me too.
  // Nothing at all within SILENT_MS of that: the connection is closed and made again. Counted from the question, not from the last
  // message: the timers of a page in the background are slowed down, and there a long silence says nothing.
  var asked = 0, ticked = 0;
  function watch() {
    var p = app.provider, now = Date.now();
    if (now - ticked > 2500) asked = 0; // this timer came late (a page in the background, a PC that slept): ask again
    ticked = now;
    if (!p.wsconnected || !p.ws) { asked = 0; return; }
    if (asked && p.wsLastMessageReceived >= asked) asked = 0;
    if (asked) {
      if (now - asked >= SILENT_MS) { asked = 0; p.disconnect(); p.connect(); }
    } else if (now - p.wsLastMessageReceived >= PROBE_MS && p.awareness.getLocalState()) {
      asked = now;
      p.awareness.setLocalState(p.awareness.getLocalState());
    }
  }

  // main.js, once everything of the app is there
  V.attach = function (a) {
    app = a;
    app.canEdit = V.canEdit;
    guardWrites();
    app.provider.on('status', update);
    app.provider.on('sync', update);
    update();
    if (!open) setTimeout(function () { if (!open && shown === 'first') show('offline'); }, FIRST_MS);
    setInterval(watch, 1000);
  };
  return V;
})();
