// Attached badges (milestone K2): a small rounded pill that belongs to a node (a status such as 作成済み / 作成中 / 計画中,
// an owner tag ...). It is NOT a separate node: it is stored in the node's CONTENT (keys badge / badgeColor / badgePos), so
// it moves with the node, undoes, syncs, and is shared by every avatar of the content.
//
//   content.badge        the label (missing / '' = no badge)
//   content.badgeColor   '#rrggbb' fill (missing = grey); the text is white or dark, whichever reads
//   content.badgePos     'tr' (default) top-right, straddling the top edge | 'tl' top-left, straddling | 'lead' inside, before the text
//
// A kind may supply its own badge: `badge(n, content) -> {text, color, pos} | null` (kinds.js base reads the keys above; a
// derived kind can compute one, e.g. from its own data). It is drawn by a node DECORATOR (kinds.js H0), above the face.
// UI: node right-click -> バッジ (presets with colours, 編集… dialog for any label / colour / position, 位置, 外す).
var VT = window.VT || (window.VT = {});

VT.Badges = (function () {
  var H = 16, FONT = '700 11px ' + (VT.Text ? VT.Text.FONT_FAMILY : 'sans-serif');
  var PRESETS = [['作成済み', '#30a46c'], ['作成中', '#2b7de9'], ['計画中', '#6b7280'], ['別管理', '#8e4ec6'], ['要確認', '#f76b15'], ['停止', '#e5484d']];
  var POS = [['tr', '右上（縁にまたがる）'], ['tl', '左上（縁にまたがる）'], ['lead', '文頭（文字の前）']];
  var SWATCH = ['#30a46c', '#2b7de9', '#6b7280', '#8e4ec6', '#f76b15', '#e5484d', '#12a594', '#e93d82', '#f5c518', '#1f4f99'];
  var HEX = /^#[0-9a-f]{6}$/i, ctx = null;

  function textW(t) {
    if (!ctx) ctx = document.createElement('canvas').getContext('2d');
    ctx.font = '700 11px ' + VT.Text.FONT_FAMILY;
    return Math.ceil(ctx.measureText(t || '').width);
  }
  function width(text) { return textW(text) + 14; }
  function contrast(hex) { // white on dark fills, near-black on light ones
    var m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || '');
    if (!m) return '#fff';
    var l = (0.299 * parseInt(m[1], 16) + 0.587 * parseInt(m[2], 16) + 0.114 * parseInt(m[3], 16)) / 255;
    return l > 0.68 ? '#1f2937' : '#fff';
  }

  // the badge a node shows (kind hook; default: the content keys), normalised
  function of(n, content) {
    var k = VT.Kinds.get(n);
    if (!k.badgeable || !k.badge) return null;
    var b = k.badge(n, content);
    if (!b || !String(b.text || '').trim()) return null;
    return { text: String(b.text).replace(/\s+/g, ' ').trim().slice(0, 24), color: HEX.test(b.color || '') ? b.color : '#6b7280', pos: POS.some(function (p) { return p[0] === b.pos; }) ? b.pos : 'tr' };
  }
  VT.Kinds.extend('text', { badge: function (n, c) { return c && c.badge ? { text: c.badge, color: c.badgeColor, pos: c.badgePos } : null; } });

  // width reserved at the start of the first text line for an in-line ('lead') badge of this content, else 0
  function leadW(content) {
    if (!content || !content.badge || content.badgePos !== 'lead' || !String(content.badge).trim()) return 0;
    return width(String(content.badge).replace(/\s+/g, ' ').trim().slice(0, 24)) + 6;
  }
  function sig(content) {
    return content && content.badge ? '|' + content.badge + '|' + (content.badgePos || '') : '';
  }

  // ---------- drawing: a node decorator ----------
  function decorate(view, g, n, model) {
    var c = model.doc.contents[n.contentId], b = of(n, c), bg = g._badge;
    if (!b) { if (bg && bg.style.display !== 'none') bg.style.display = 'none'; return; }
    if (!bg) {
      bg = g._badge = view.el('g', { 'class': 'badge' }, g);
      bg.style.pointerEvents = 'none';
      view.el('rect', { rx: H / 2, ry: H / 2, height: H }, bg);
      var t = view.el('text', { 'text-anchor': 'middle' }, bg);
      t.style.font = FONT; t.style.fontWeight = '700';
    }
    bg.style.display = '';
    var w = width(b.text), x, y = -H / 2;
    var st = VT.Text.styleOf(c), k = VT.Kinds.get(n), lead = null;
    if (b.pos === 'lead' && VT.TextRenderers.of(k) === VT.TextRenderers.specs.rich) lead = VT.TextRenderers.specs.rich.leadAt(c.text, st, n, c);
    if (lead) { x = lead.x; y = lead.y - H / 2; }
    else if (b.pos === 'tl' || b.pos === 'lead') x = 8; // 'lead' needs the rich renderer; other kinds fall back to the left edge
    else x = n.w - w - 8;
    bg.setAttribute('transform', 'translate(' + x + ',' + y + ')');
    var rect = bg.childNodes[0], txt = bg.childNodes[1];
    rect.setAttribute('width', w); rect.style.fill = b.color;
    rect.style.stroke = '#fff'; rect.style.strokeWidth = '1.5px';
    txt.setAttribute('x', w / 2); txt.setAttribute('y', H / 2 + 4);
    txt.style.fill = contrast(b.color);
    if (txt.textContent !== b.text) txt.textContent = b.text;
    g.setAttribute('data-badge', b.text);
    // above the face and the corner handles, below the avatar mark
    var ref = g._rz && g._rz.parentNode === g ? g._rz : g._mark;
    if (bg.nextSibling !== ref) g.insertBefore(bg, ref);
  }
  VT.Kinds.addDecorator(function (view, g, n, model) { if (VT.Kinds.get(n).badgeable) decorate(view, g, n, model); else if (g._badge) g._badge.style.display = 'none'; });

  // ---------- editing ----------
  // Set (spec {text, color, pos}) or remove (spec null) the badge of nodes `ids` in ONE undo step. Nodes that share a
  // content (avatars) share the badge; a node whose size depends on the badge (an in-line one) re-measures.
  function set(app, ids, spec) {
    var N = app.model.doc.nodes, C = app.model.doc.contents, cids = {}, ops = [];
    ids = ids.filter(function (i) { return N[i] && VT.Kinds.get(N[i]).badgeable; });
    if (!ids.length) { app.toast('バッジを付けられるノードがありません'); return false; }
    for (var d = 0; d < ids.length; d++) if (app.deniedByLock(ids[d])) return false;
    ids.forEach(function (i) { cids[N[i].contentId] = 1; });
    var patch = spec && String(spec.text || '').trim()
      ? { badge: String(spec.text).replace(/\s+/g, ' ').trim().slice(0, 24), badgeColor: HEX.test(spec.color || '') ? spec.color : '#6b7280', badgePos: spec.pos || 'tr' }
      : { badge: null, badgeColor: null, badgePos: null };
    Object.keys(cids).forEach(function (cid) {
      ops.push({ type: 'updateContent', id: cid, patch: patch });
      var merged = Object.assign({}, C[cid]);
      for (var k in patch) { if (patch[k] === null) delete merged[k]; else merged[k] = patch[k]; }
      for (var nid in N) {
        var o = N[nid];
        if (o.contentId !== cid || !VT.Kinds.get(o).badgeable) continue;
        var sp = VT.Kinds.sizeFor(o, merged);
        if (sp) ops.push({ type: 'updateNode', id: nid, patch: sp });
      }
    });
    app.model.apply({ type: 'batch', ops: ops });
    app.requestRender();
    return true;
  }

  // ---------- the dialog (any label / colour / position) ----------
  var dlg = null;
  VT.injectCss('k2-badge-css',
    '.badge-dlg .row{display:flex;gap:6px;align-items:center;margin:8px 0;flex-wrap:wrap}' +
    '.badge-dlg input[type=text]{flex:1;min-width:160px;padding:5px 8px;font:inherit}' +
    '.badge-dlg .sw{width:22px;height:22px;border-radius:50%;border:2px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.3);cursor:pointer;padding:0}' +
    '.badge-dlg .sw.on{box-shadow:0 0 0 2px #2b7de9}' +
    '.badge-dlg .chip{padding:2px 9px;border-radius:9px;border:0;color:#fff;font:700 11px "Segoe UI","Yu Gothic UI",sans-serif;cursor:pointer}' +
    '.badge-dlg .pv{margin-left:auto}' +
    '.badge-dlg .btns{display:flex;gap:8px;justify-content:flex-end;margin-top:12px}');
  function build() {
    dlg = document.createElement('div');
    dlg.id = 'badge-dialog'; dlg.className = 'modal'; dlg.style.display = 'none';
    var h = '<form class="modal-box badge-dlg" id="badge-form"><div class="modal-title">バッジ</div>' +
      '<div class="row"><input id="badge-text" type="text" maxlength="24" autocomplete="off" placeholder="例: 作成済み"></div>' +
      '<div class="row" id="badge-presets"></div>' +
      '<div class="row" id="badge-swatches"></div>' +
      '<div class="row"><label>位置: <select id="badge-pos">' + POS.map(function (p) { return '<option value="' + p[0] + '">' + p[1] + '</option>'; }).join('') + '</select></label></div>' +
      '<div class="btns"><button type="button" id="badge-remove">バッジを外す</button><button type="button" id="badge-cancel">キャンセル</button><button type="submit" id="badge-ok">付ける</button></div></form>';
    dlg.innerHTML = h; // static markup only: no user text goes through innerHTML
    document.body.appendChild(dlg);
    var pr = dlg.querySelector('#badge-presets'), sw = dlg.querySelector('#badge-swatches');
    PRESETS.forEach(function (p) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'chip'; b.style.background = p[1]; b.textContent = p[0]; b.setAttribute('data-preset', p[0]);
      pr.appendChild(b);
    });
    SWATCH.forEach(function (c) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'sw'; b.style.background = c; b.setAttribute('data-color', c); b.title = c;
      sw.appendChild(b);
    });
    var ci = document.createElement('input');
    ci.type = 'color'; ci.id = 'badge-color'; ci.value = '#2b7de9'; ci.title = '色を指定';
    sw.appendChild(ci);
    dlg.querySelector('#badge-text').addEventListener('keydown', function (e) { e.stopPropagation(); });
  }
  var state = { color: '#2b7de9', ids: null, app: null };
  function pickColor(c) {
    state.color = c;
    dlg.querySelector('#badge-color').value = HEX.test(c) ? c : '#2b7de9';
    Array.prototype.forEach.call(dlg.querySelectorAll('.sw'), function (b) { b.classList.toggle('on', b.getAttribute('data-color') === c); });
  }
  function close() { if (dlg) dlg.style.display = 'none'; state.ids = null; }

  function openDialog(app, ids) {
    if (!dlg) {
      build();
      dlg.addEventListener('click', function (e) {
        var p = e.target.closest && e.target.closest('[data-preset]'), s = e.target.closest && e.target.closest('.sw');
        if (p) { dlg.querySelector('#badge-text').value = p.getAttribute('data-preset'); pickColor(p.style.background ? rgb2hex(p.style.background) : state.color); }
        else if (s) pickColor(s.getAttribute('data-color'));
        else if (e.target.id === 'badge-cancel' || e.target === dlg) close();
        else if (e.target.id === 'badge-remove') { var a = state.app, i = state.ids; close(); a.history.mark(); set(a, i, null); }
      });
      dlg.querySelector('#badge-color').addEventListener('input', function (e) { pickColor(e.target.value); });
      dlg.querySelector('#badge-form').addEventListener('submit', function (e) {
        e.preventDefault();
        var a = state.app, i = state.ids, spec = { text: dlg.querySelector('#badge-text').value, color: state.color, pos: dlg.querySelector('#badge-pos').value };
        close();
        a.history.mark();
        set(a, i, spec);
      });
    }
    state.app = app; state.ids = ids;
    var N = app.model.doc.nodes, C = app.model.doc.contents, first = N[ids[0]], c = first && C[first.contentId], b = first && of(first, c);
    dlg.querySelector('#badge-text').value = b ? b.text : '';
    dlg.querySelector('#badge-pos').value = b ? b.pos : 'tr';
    pickColor(b ? b.color : '#2b7de9');
    dlg.style.display = 'flex';
    setTimeout(function () { var t = dlg.querySelector('#badge-text'); t.focus(); t.select(); }, 0);
  }
  function rgb2hex(v) {
    var m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(v);
    if (!m) return HEX.test(v) ? v : '#6b7280';
    return '#' + [m[1], m[2], m[3]].map(function (x) { return ('0' + (+x).toString(16)).slice(-2); }).join('');
  }

  // ---------- the right-click item (kind menu hook of the base kind: every box kind gets it) ----------
  function menuItem(ctx, id) {
    var app = ctx.app, N = app.model.doc.nodes, C = app.model.doc.contents, n = N[id], c = n && C[n.contentId], b = n && of(n, c), why = ctx.lockReason([id]);
    var g = ctx.gate;
    var sub = PRESETS.map(function (p, i) {
      return g(why, { key: 'badge-preset-' + i, label: p[0], swatch: p[1], checked: !!b && b.text === p[0] && b.color === p[1],
        action: function () { set(app, [id], { text: p[0], color: p[1], pos: b ? b.pos : 'tr' }); } });
    });
    sub.push({ separator: true });
    sub.push(g(why, { key: 'badge-edit', label: 'バッジを編集…（文字・色・位置）', action: function () { openDialog(app, [id]); } }));
    if (b) { // only when the node has a badge (no greyed-out items otherwise)
      sub.push(g(why, { key: 'badge-pos', label: '位置', submenu: POS.map(function (p) {
        return g(why, { key: 'badge-pos-' + p[0], label: p[1], checked: !!b && b.pos === p[0],
          action: function () { set(app, [id], { text: b.text, color: b.color, pos: p[0] }); } });
      }) }));
      sub.push(g(why, { key: 'badge-clear', label: 'バッジを外す', danger: true, action: function () { set(app, [id], null); } }));
    }
    return g(why, { key: 'badge', label: b ? 'バッジ: ' + b.text : 'バッジを付ける', submenu: sub });
  }
  // right after the "枠線" item of the box menu
  var boxMenu = VT.Kinds.specs.text.menu; // the box's own hook (nodekinds.js: 「自動サイズに戻す」) stays, after the badge
  VT.Kinds.extend('text', { menu: function (ctx, items, id) {
    var k = VT.Kinds.get(ctx.app.model.node(id));
    if (k.badgeable) {
      var at = -1;
      items.forEach(function (it, i) { if (it.key === 'border') at = i; });
      items.splice(at >= 0 ? at + 1 : items.length, 0, menuItem(ctx, id));
    }
    if (boxMenu) boxMenu.apply(this, arguments);
  } });

  // the same item for SEVERAL selected boxes (multi-selection menu): one preset / the dialog / clear, in ONE undo step
  function multiItem(ctx, ids) {
    var app = ctx.app, N = app.model.doc.nodes, g = ctx.gate, why = ctx.lockReason(ids);
    var ok = ids.filter(function (i) { return N[i] && VT.Kinds.get(N[i]).badgeable; });
    if (!ok.length) return null;
    var sub = PRESETS.map(function (p, i) {
      return g(why, { key: 'badge-preset-' + i, label: p[0], swatch: p[1], action: function () { set(app, ok, { text: p[0], color: p[1], pos: 'tr' }); } });
    });
    sub.push({ separator: true });
    sub.push(g(why, { key: 'badge-edit', label: 'バッジを編集…（文字・色・位置）', action: function () { openDialog(app, ok); } }));
    sub.push(g(why, { key: 'badge-clear', label: 'バッジを外す', danger: true, action: function () { set(app, ok, null); } }));
    return g(why, { key: 'badge', label: 'バッジを付ける（' + ok.length + ' 個）', submenu: sub });
  }

  return { of: of, set: set, multiItem: multiItem, openDialog: openDialog, leadW: leadW, sig: sig, width: width, PRESETS: PRESETS, POS: POS, contrast: contrast };
})();
