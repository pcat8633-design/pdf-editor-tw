/* 表格 UI（#435，wang 核准設計）：首頁「表格」下拉選列欄後拖曳畫表、
   點格原地打字、Tab 跳格、多選、拖格線/邊角/邊框、右鍵選單、
   右側屬性面板隨選即改（無套用按鈕）。
   五種檢視模式共用：以被點 canvas 判斷頁面/holder/倍率，
   座標一律 AppBridge.viewToPdfAlt / pdfToViewAlt 換算。 */
(function () {
  'use strict';
  var B = new Proxy({}, {
    get: function (_, k) { return window.AppBridge ? window.AppBridge[k] : undefined; },
    set: function (_, k, v) { if (window.AppBridge) window.AppBridge[k] = v; return true; }
  });
  var TC = window.TableCore;
  if (!TC) return;
  var $ = function (s) { return document.querySelector(s); };
  var pending = { rows: 3, cols: 4, style: 'grid' };
  var sel = { annId: null, pageIdx: -1, keys: [], anchor: null };
  var editor = null;
  var QUICK = [['blue-header', '藍色表頭'], ['grid', '黑白格線'],
    ['striped', '淡色條紋']];
  var SWATCHES = ['#ffffff', '#f2f6fd', '#dbe7fb', '#2f6fed', '#fff59d',
    '#c8e6c9', '#ffcdd2', '#ffe0b2', '#e1bee7', '#cfd8dc', '#333333', '#000000'];

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;')
      .replace(/</g, '&lt;').replace(/"/g, '&quot;');
  }
  function redrawAll() {
    if (B.drawOverlay) B.drawOverlay();
    if (B.drawAltOverlay) B.drawAltOverlay();
    if (window.ScrollView && window.ScrollView.refreshAnns)
      window.ScrollView.refreshAnns();
    document.querySelectorAll('.split-cont-page').forEach(function (h) {
      var ann = h.querySelector('canvas.ann');
      if (ann && B.drawAnnsToCanvas)
        B.drawAnnsToCanvas(ann, Number(h.dataset.idx), B.scale);
    });
  }
  function contextOf(canvas) {
    if (!canvas || !B.pages || !B.pages.length) return null;
    var pageIdx, holder, scaleVal, kind;
    if (canvas.id === 'overlay') {
      pageIdx = B.current; holder = $('#page-holder');
      scaleVal = B.scale; kind = 'main';
    } else if (canvas.id === 'overlay2') {
      pageIdx = B.secondPageIndex(); holder = $('#page-holder2');
      scaleVal = B.scale; kind = 'alt';
    } else if (canvas.closest && canvas.closest('#scroll-view .scroll-page')) {
      holder = canvas.closest('.scroll-page');
      pageIdx = Number(holder.dataset.idx);
      scaleVal = window.ScrollView ? window.ScrollView.getScale() : B.scale;
      kind = 'scroll';
    } else if (canvas.closest && canvas.closest('.split-cont-page')) {
      holder = canvas.closest('.split-cont-page');
      pageIdx = Number(holder.dataset.idx);
      scaleVal = B.scale; kind = 'splitcont';
    } else return null;
    if (pageIdx < 0 || !B.pages[pageIdx] || !holder) return null;
    var pg = B.pages[pageIdx];
    return { pageIdx: pageIdx, holder: holder, scaleVal: scaleVal,
      canvas: canvas, kind: kind,
      toPdf: function (clientX, clientY) {
        var r = canvas.getBoundingClientRect();
        return B.viewToPdfAlt(clientX - r.left, clientY - r.top, pg, scaleVal);
      },
      toView: function (x, y) { return B.pdfToViewAlt(x, y, pg, scaleVal); },
      redraw: redrawAll };
  }
  function ctxForPage(pageIdx, hint) {
    if (hint && hint.holder && hint.scaleVal) {
      var pg = B.pages[pageIdx];
      return { pageIdx: pageIdx, holder: hint.holder,
        scaleVal: hint.scaleVal, kind: 'hint',
        toView: function (x, y) {
          return B.pdfToViewAlt(x, y, pg, hint.scaleVal);
        },
        redraw: redrawAll };
    }
    var candidates = [];
    if (pageIdx === B.current) candidates.push($('#overlay'));
    if (B.secondPageIndex && pageIdx === B.secondPageIndex())
      candidates.push($('#overlay2'));
    document.querySelectorAll(
      '#scroll-view .scroll-page[data-idx="' + pageIdx + '"] canvas.ann,' +
      '.split-cont-page[data-idx="' + pageIdx + '"] canvas.ann')
      .forEach(function (c) { candidates.push(c); });
    for (var i = 0; i < candidates.length; i++) {
      var ctx = candidates[i] && contextOf(candidates[i]);
      if (ctx && ctx.pageIdx === pageIdx) return ctx;
    }
    return null;
  }
  function tableAt(pageIdx, px, py) {
    var anns = (B.pages[pageIdx] && B.pages[pageIdx].anns) || [];
    for (var i = anns.length - 1; i >= 0; i--) {
      var a = anns[i];
      var b = B.annBBox(a);
      if (px >= b.x - 4 && px <= b.x + b.w + 4 &&
          py >= b.y - 4 && py <= b.y + b.h + 4)
        return a.type === 'table' ? a : null;
    }
    return null;
  }
  function selectTable(ann, pageIdx, keys, anchor) {
    sel = { annId: ann.id, pageIdx: pageIdx,
      keys: keys.slice(), anchor: anchor || null };
    B.selectedId = ann.id;
    if (B.multiSel) { B.multiSel.clear(); B.multiSel.add(ann.id); }
    redrawAll();
    if (B.updateProps) B.updateProps();
  }
  function selectedTable() {
    if (sel.annId == null) return null;
    for (var i = 0; i < (B.pages || []).length; i++) {
      var found = (B.pages[i].anns || []).find(function (a) {
        return a.id === sel.annId && a.type === 'table';
      });
      if (found) { sel.pageIdx = i; return found; }
    }
    return null;
  }

  /* ---------- 原地編輯 ---------- */
  function closeEditor() {
    if (!editor) return;
    var ed = editor; editor = null;
    var cell = ed.ann.cells[ed.r][ed.c];
    cell.text = ed.el.value; /* 輸入法/合成輸入未觸發 input 時也同步 */
    TC.autoGrowRow(ed.ann, ed.r);
    if (cell.text === ed.origText && B.undoStack &&
        B.undoStack.length === ed.undoLen + 1)
      B.undoStack.pop(); /* 沒改字不留空歷史 */
    ed.el.remove();
    redrawAll();
    if (B.updateProps) B.updateProps();
    if (B.buildAnnotList) B.buildAnnotList();
  }
  function positionEditor() {
    if (!editor) return;
    var ed = editor, ann = ed.ann;
    var rect = TC.cellRect(ann, ed.r, ed.c);
    var c1 = ed.ctx.toView(rect.x, rect.y + rect.h);
    var c2 = ed.ctx.toView(rect.x + rect.w, rect.y);
    var cell = ann.cells[ed.r][ed.c];
    ed.el.style.left = Math.min(c1[0], c2[0]) + 'px';
    ed.el.style.top = Math.min(c1[1], c2[1]) + 'px';
    ed.el.style.width = Math.abs(c2[0] - c1[0]) + 'px';
    ed.el.style.height = Math.abs(c2[1] - c1[1]) + 'px';
    ed.el.style.fontSize = (cell.size || 12) * ed.ctx.scaleVal + 'px';
    ed.el.style.textAlign = cell.align || 'left';
    ed.el.style.color = cell.color || '#000';
    ed.el.style.background = cell.bg && cell.bg !== 'transparent'
      ? cell.bg : '#ffffff';
    ed.el.style.fontWeight = cell.bold ? '700' : '400';
    ed.el.style.fontStyle = cell.italic ? 'italic' : 'normal';
    ed.el.style.textDecoration = cell.underline ? 'underline' : 'none';
  }
  function openEditor(ann, pageIdx, r, c, ctx) {
    closeEditor();
    ctx = ctxForPage(pageIdx, ctx);
    if (!ctx) return false;
    if (getComputedStyle(ctx.holder).position === 'static')
      ctx.holder.style.position = 'relative';
    var cell = ann.cells[r][c];
    var el = document.createElement('textarea');
    el.className = 'table-cell-editor';
    el.value = cell.text || '';
    el.setAttribute('aria-label', '表格儲存格編輯');
    ctx.holder.appendChild(el);
    editor = { el: el, ann: ann, pageIdx: pageIdx, r: r, c: c, ctx: ctx,
      origText: cell.text || '',
      undoLen: B.undoStack ? B.undoStack.length : 0 };
    B.pushHistory();
    selectTable(ann, pageIdx, [TC.key(r, c)], { r: r, c: c });
    positionEditor();
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
    el.addEventListener('input', function () {
      cell.text = el.value;
      TC.autoGrowRow(ann, r);
      positionEditor();
      redrawAll();
    });
    el.addEventListener('keydown', function (e) {
      e.stopPropagation();
      if (e.key === 'Tab') {
        e.preventDefault();
        var next = TC.nextCell(ann, r, c, e.shiftKey ? -1 : 1);
        closeEditor();
        if (next) openEditor(ann, pageIdx, next.r, next.c, ctx);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeEditor();
      }
      /* Enter 格內換行（textarea 預設） */
    });
    el.addEventListener('blur', function () {
      setTimeout(function () {
        if (editor && editor.el === el) closeEditor();
      }, 0);
    });
    el.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    return true;
  }

  /* ---------- 結構操作（右鍵/面板共用） ---------- */
  function anchorCell(ann) {
    if (sel.anchor && ann.cells[sel.anchor.r] &&
        ann.cells[sel.anchor.r][sel.anchor.c]) return sel.anchor;
    if (sel.keys.length) return TC.parseKey(sel.keys[0]);
    return { r: 0, c: 0 };
  }
  function structural(ann, pageIdx, fn, afterKeys, msg) {
    closeEditor();
    B.pushHistory();
    var ok = fn();
    if (ok === false) { B.undoStack.pop(); return false; }
    TC.normalize(ann);
    var keys = (afterKeys || sel.keys).filter(function (k) {
      var p = TC.parseKey(k);
      return ann.cells[p.r] && ann.cells[p.r][p.c] &&
        !ann.cells[p.r][p.c].covered;
    });
    if (!keys.length) keys = ['0,0'];
    selectTable(ann, pageIdx, keys, TC.parseKey(keys[0]));
    if (msg) B.status(msg);
    return true;
  }
  function opInsertRow(ann, pageIdx, where) {
    var a = anchorCell(ann);
    var at = where === 'above' ? a.r : a.r + ann.cells[a.r][a.c].rowSpan;
    structural(ann, pageIdx, function () { TC.insertRow(ann, at); },
      [TC.key(Math.min(at, ann.rows.length - 1), a.c)],
      where === 'above' ? '已在上方插入列' : '已在下方插入列');
  }
  function opInsertCol(ann, pageIdx, where) {
    var a = anchorCell(ann);
    var at = where === 'left' ? a.c : a.c + ann.cells[a.r][a.c].colSpan;
    structural(ann, pageIdx, function () { TC.insertCol(ann, at); },
      [TC.key(a.r, Math.min(at, ann.cols.length - 1))],
      where === 'left' ? '已在左方插入欄' : '已在右方插入欄');
  }
  function opDeleteRow(ann, pageIdx) {
    var a = anchorCell(ann);
    structural(ann, pageIdx, function () { return TC.deleteRow(ann, a.r); },
      [TC.key(Math.min(a.r, ann.rows.length - 2), a.c)], '已刪除這一列');
  }
  function opDeleteCol(ann, pageIdx) {
    var a = anchorCell(ann);
    structural(ann, pageIdx, function () { return TC.deleteCol(ann, a.c); },
      [TC.key(a.r, Math.min(a.c, ann.cols.length - 2))], '已刪除這一欄');
  }
  function opMerge(ann, pageIdx) {
    var b = TC.selectionBounds(ann, sel.keys);
    structural(ann, pageIdx, function () { return TC.merge(ann, sel.keys); },
      [TC.key(b.r0, b.c0)], '已合併儲存格');
  }
  function opUnmerge(ann, pageIdx) {
    structural(ann, pageIdx, function () { return TC.unmerge(ann, sel.keys); },
      sel.keys, '已取消合併');
  }

  /* ---------- 屬性面板 ---------- */
  var propsHistoryPushed = false;
  function pushOnce() {
    if (!propsHistoryPushed) { B.pushHistory(); propsHistoryPushed = true; }
  }
  function renderProps(ann) {
    var body = $('#props-body');
    if (!body) return;
    TC.normalize(ann);
    if (sel.annId !== ann.id || !sel.keys.length)
      sel = { annId: ann.id, pageIdx: B.pages.findIndex(function (pg) {
        return (pg.anns || []).includes(ann);
      }), keys: ['0,0'], anchor: { r: 0, c: 0 } };
    var pageIdx = sel.pageIdx;
    var first = TC.parseKey(sel.keys[0]);
    var cell = ann.cells[first.r][first.c];
    var bd = cell.borders.top || TC.defBorder();
    var badge = document.querySelector('.props-badge');
    if (badge) badge.textContent = '表格';
    propsHistoryPushed = false;
    var sec = function (t) { return '<div class="props-sec">' + t + '</div>'; };
    var prow = function (label, inner) {
      return '<div class="row"><label>' + label +
        '</label><div class="props-ctl">' + inner + '</div></div>';
    };
    var btn = function (id, label, opts) {
      opts = opts || {};
      return '<button type="button" class="tbl-btn' +
        (opts.on ? ' on' : '') + (opts.danger ? ' danger' : '') +
        '" id="' + id + '"' + (opts.disabled ? ' disabled' : '') +
        (opts.title ? ' title="' + esc(opts.title) + '"' : '') + '>' +
        label + '</button>';
    };
    var swatches = function (prefix) {
      return '<div class="tbl-swatches">' + SWATCHES.map(function (col) {
        return '<button type="button" class="tbl-swatch" data-' + prefix +
          '="' + col + '" style="background:' + col +
          '" title="' + col + '"></button>';
      }).join('') + '</div>';
    };
    var fontOpts = window.V8Core && window.V8Core.fontOptions
      ? window.V8Core.fontOptions(
          window.FontDetect ? window.FontDetect.available() : null)
      : [['jhenghei', '微軟正黑體']];
    var curFont = window.V8Core && window.V8Core.normalizeFontId
      ? window.V8Core.normalizeFontId(cell.fontFamily) : cell.fontFamily;
    body.innerHTML =
      sec('表格') +
      prow('選取', '<span class="props-val" id="tbl-sel-info">選取：' +
        sel.keys.length + ' 格（共 ' + ann.rows.length + ' 列 × ' +
        ann.cols.length + ' 欄）</span>') +
      prow('快速樣式', '<div class="tbl-btnrow">' + QUICK.map(function (q) {
        return btn('tbl-quick-' + q[0], q[1], { on: ann.style === q[0] });
      }).join('') + '</div>') +
      sec('框線') +
      prow('套用範圍', '<div class="tbl-btnrow">' +
        [['all', '全部'], ['outer', '外框'], ['inner', '內線'],
         ['none', '無框線'], ['top', '上'], ['bottom', '下'],
         ['left', '左'], ['right', '右']].map(function (s) {
          return btn('tbl-scope-' + s[0], s[1]);
        }).join('') + '</div>') +
      prow('線條樣式', '<select id="tbl-border-style">' +
        [['solid', '實線'], ['dashed', '虛線'], ['dotted', '點線'],
         ['double', '雙線']].map(function (s) {
          return '<option value="' + s[0] + '"' +
            (bd.style === s[0] ? ' selected' : '') + '>' + s[1] + '</option>';
        }).join('') + '</select>') +
      prow('粗細', '<select id="tbl-border-width">' +
        [0.5, 0.75, 1, 1.5, 2.25, 3].map(function (w) {
          return '<option value="' + w + '"' +
            (Math.abs((bd.width || 0.75) - w) < 0.01 ? ' selected' : '') +
            '>' + w + ' pt</option>';
        }).join('') + '</select>') +
      prow('框線顏色', swatches('border') +
        '<input id="tbl-border-color" type="color" value="' +
        (/^#[0-9a-f]{6}$/i.test(bd.color || '') ? bd.color : '#333333') + '">') +
      sec('儲存格') +
      prow('底色', swatches('bg') +
        '<div class="tbl-btnrow">' + btn('tbl-bg-none', '透明') +
        '<input id="tbl-bg-color" type="color" value="' +
        (/^#[0-9a-f]{6}$/i.test(cell.bg || '') ? cell.bg : '#ffffff') +
        '"></div>') +
      prow('字型', '<select id="tbl-font">' + fontOpts.map(function (o) {
        return '<option value="' + esc(o[0]) + '"' +
          (curFont === o[0] ? ' selected' : '') + '>' + esc(o[1]) + '</option>';
      }).join('') + '</select>') +
      prow('字級', '<input id="tbl-size" type="number" min="6" max="72" value="' +
        (cell.size || 12) + '">') +
      prow('樣式', '<div class="tbl-btnrow">' +
        btn('tbl-bold', '粗體', { on: cell.bold }) +
        btn('tbl-italic', '斜體', { on: cell.italic }) +
        btn('tbl-underline', '底線', { on: cell.underline }) + '</div>') +
      prow('字色', '<input id="tbl-color" type="color" value="' +
        (/^#[0-9a-f]{6}$/i.test(cell.color || '') ? cell.color : '#000000') + '">') +
      prow('水平對齊', '<div class="tbl-btnrow">' +
        [['left', '靠左'], ['center', '置中'], ['right', '靠右']].map(function (s) {
          return btn('tbl-align-' + s[0], s[1], { on: cell.align === s[0] });
        }).join('') + '</div>') +
      prow('垂直對齊', '<div class="tbl-btnrow">' +
        [['top', '靠上'], ['middle', '置中'], ['bottom', '靠下']].map(function (s) {
          return btn('tbl-valign-' + s[0], s[1], { on: cell.valign === s[0] });
        }).join('') + '</div>') +
      sec('列與欄') +
      prow('插入', '<div class="tbl-btnrow">' +
        btn('tbl-ins-row-above', '上方插入列') +
        btn('tbl-ins-row-below', '下方插入列') +
        btn('tbl-ins-col-left', '左方插入欄') +
        btn('tbl-ins-col-right', '右方插入欄') + '</div>') +
      prow('刪除', '<div class="tbl-btnrow">' +
        btn('tbl-del-row', '刪除這一列',
          { danger: true, disabled: ann.rows.length <= 1 }) +
        btn('tbl-del-col', '刪除這一欄',
          { danger: true, disabled: ann.cols.length <= 1 }) + '</div>') +
      prow('合併', '<div class="tbl-btnrow">' +
        btn('tbl-merge', '合併儲存格',
          { disabled: !TC.isRectSelection(ann, sel.keys) }) +
        btn('tbl-unmerge', '取消合併',
          { disabled: !TC.canUnmerge(ann, sel.keys) }) + '</div>') +
      prow('平均分配', '<div class="tbl-btnrow">' +
        btn('tbl-dist-cols', '平均分配欄寬') +
        btn('tbl-dist-rows', '平均分配列高') + '</div>') +
      sec('位置與尺寸') +
      prow('位置 X / Y', '<div class="props-two">' +
        '<input id="tbl-geo-x" type="number" value="' + Math.round(ann.x) + '">' +
        '<input id="tbl-geo-y" type="number" value="' + Math.round(ann.y) + '"></div>') +
      prow('寬 / 高', '<div class="props-two">' +
        '<input id="tbl-geo-w" type="number" min="20" value="' + Math.round(ann.w) + '">' +
        '<input id="tbl-geo-h" type="number" min="16" value="' + Math.round(ann.h) + '"></div>') +
      '<div class="props-foot"><span class="hint">隨選即時生效，不用按套用</span>' +
      '<button id="tbl-delete">刪除表格</button></div>';

    var on = function (id, ev, fn) {
      var el = document.getElementById(id);
      if (el) el.addEventListener(ev, fn);
    };
    var refresh = function (rerender) {
      redrawAll();
      if (editor) positionEditor();
      if (rerender) renderProps(ann);
    };
    QUICK.forEach(function (q) {
      on('tbl-quick-' + q[0], 'click', function () {
        pushOnce(); TC.applyQuickStyle(ann, q[0]); refresh(true);
        B.status('已套用快速樣式：' + q[1]);
      });
    });
    var curBorder = function () {
      return { style: $('#tbl-border-style').value,
        width: parseFloat($('#tbl-border-width').value) || 0.75,
        color: $('#tbl-border-color').value };
    };
    ['all', 'outer', 'inner', 'none', 'top', 'bottom', 'left', 'right']
      .forEach(function (scope) {
        on('tbl-scope-' + scope, 'click', function () {
          pushOnce();
          TC.applyBorders(ann, sel.keys, scope, curBorder());
          refresh(false);
        });
      });
    ['tbl-border-style', 'tbl-border-width', 'tbl-border-color']
      .forEach(function (id) {
        on(id, 'input', function () {
          /* 改線條設定即套用到選取格現有框線（隨選即改） */
          pushOnce();
          var b = curBorder();
          sel.keys.forEach(function (k) {
            var p = TC.parseKey(k), c = ann.cells[p.r][p.c];
            TC.SIDES.forEach(function (s) {
              if (c.borders[s].style !== 'none')
                c.borders[s] = Object.assign({}, b);
            });
          });
          refresh(false);
        });
      });
    body.querySelectorAll('[data-border]').forEach(function (el) {
      el.addEventListener('click', function () {
        $('#tbl-border-color').value = el.dataset.border;
        $('#tbl-border-color').dispatchEvent(new Event('input'));
      });
    });
    body.querySelectorAll('[data-bg]').forEach(function (el) {
      el.addEventListener('click', function () {
        pushOnce();
        TC.setCellProps(ann, sel.keys, { bg: el.dataset.bg });
        refresh(false);
      });
    });
    on('tbl-bg-none', 'click', function () {
      pushOnce(); TC.setCellProps(ann, sel.keys, { bg: null }); refresh(false);
    });
    on('tbl-bg-color', 'input', function (e) {
      pushOnce(); TC.setCellProps(ann, sel.keys, { bg: e.target.value });
      refresh(false);
    });
    on('tbl-font', 'change', function (e) {
      pushOnce();
      TC.setCellProps(ann, sel.keys, { fontFamily: e.target.value });
      refresh(false);
    });
    on('tbl-size', 'input', function (e) {
      pushOnce();
      TC.setCellProps(ann, sel.keys,
        { size: Math.max(6, Math.min(72, parseFloat(e.target.value) || 12)) });
      sel.keys.forEach(function (k) { TC.autoGrowRow(ann, TC.parseKey(k).r); });
      refresh(false);
    });
    [['tbl-bold', 'bold'], ['tbl-italic', 'italic'],
     ['tbl-underline', 'underline']].forEach(function (pair) {
      on(pair[0], 'click', function () {
        pushOnce();
        var cur = ann.cells[first.r][first.c][pair[1]];
        var props = {}; props[pair[1]] = !cur;
        TC.setCellProps(ann, sel.keys, props);
        refresh(true);
      });
    });
    on('tbl-color', 'input', function (e) {
      pushOnce(); TC.setCellProps(ann, sel.keys, { color: e.target.value });
      refresh(false);
    });
    ['left', 'center', 'right'].forEach(function (v) {
      on('tbl-align-' + v, 'click', function () {
        pushOnce(); TC.setCellProps(ann, sel.keys, { align: v }); refresh(true);
      });
    });
    ['top', 'middle', 'bottom'].forEach(function (v) {
      on('tbl-valign-' + v, 'click', function () {
        pushOnce(); TC.setCellProps(ann, sel.keys, { valign: v }); refresh(true);
      });
    });
    on('tbl-ins-row-above', 'click', function () { opInsertRow(ann, pageIdx, 'above'); });
    on('tbl-ins-row-below', 'click', function () { opInsertRow(ann, pageIdx, 'below'); });
    on('tbl-ins-col-left', 'click', function () { opInsertCol(ann, pageIdx, 'left'); });
    on('tbl-ins-col-right', 'click', function () { opInsertCol(ann, pageIdx, 'right'); });
    on('tbl-del-row', 'click', function () { opDeleteRow(ann, pageIdx); });
    on('tbl-del-col', 'click', function () { opDeleteCol(ann, pageIdx); });
    on('tbl-merge', 'click', function () { opMerge(ann, pageIdx); });
    on('tbl-unmerge', 'click', function () { opUnmerge(ann, pageIdx); });
    on('tbl-dist-cols', 'click', function () {
      structural(ann, pageIdx, function () { TC.distributeCols(ann); },
        sel.keys, '已平均分配欄寬');
    });
    on('tbl-dist-rows', 'click', function () {
      structural(ann, pageIdx, function () { TC.distributeRows(ann); },
        sel.keys, '已平均分配列高');
    });
    ['tbl-geo-x', 'tbl-geo-y', 'tbl-geo-w', 'tbl-geo-h'].forEach(function (id) {
      on(id, 'change', function () {
        pushOnce();
        var nx = parseFloat($('#tbl-geo-x').value);
        var ny = parseFloat($('#tbl-geo-y').value);
        var nw = Math.max(20, parseFloat($('#tbl-geo-w').value) || ann.w);
        var nh = Math.max(16, parseFloat($('#tbl-geo-h').value) || ann.h);
        TC.resizeTable(ann, isFinite(nx) ? nx : ann.x,
          isFinite(ny) ? ny : ann.y, nw, nh);
        refresh(false);
      });
    });
    on('tbl-delete', 'click', function () { closeEditor(); B.deleteSelected(); });
  }

  /* ---------- 下拉選列欄 ---------- */
  function buildMenu() {
    var menu = $('#table-menu');
    if (!menu || menu.dataset.built) return;
    menu.dataset.built = '1';
    var grid = '';
    for (var r = 1; r <= 6; r++)
      for (var c = 1; c <= 8; c++)
        grid += '<button type="button" class="tbl-grid-cell" data-r="' + r +
          '" data-c="' + c + '" title="' + r + ' 列 × ' + c + ' 欄"></button>';
    menu.innerHTML =
      '<div class="tbl-menu-title">選擇列與欄</div>' +
      '<div class="tbl-grid">' + grid + '</div>' +
      '<div class="tbl-grid-label" id="tbl-grid-label">' +
        pending.rows + ' 列 × ' + pending.cols + ' 欄</div>' +
      '<div class="tbl-menu-row"><label>列</label>' +
      '<input id="tbl-custom-rows" type="number" min="1" max="50" value="' +
        pending.rows + '"><label>欄</label>' +
      '<input id="tbl-custom-cols" type="number" min="1" max="30" value="' +
        pending.cols + '">' +
      '<button type="button" id="tbl-custom-use">自訂列欄</button></div>' +
      '<div class="tbl-menu-title">快速樣式</div>' +
      '<div class="tbl-btnrow">' + QUICK.map(function (q) {
        return '<button type="button" class="tbl-btn" data-quick="' + q[0] +
          '">' + q[1] + '</button>';
      }).join('') + '</div>' +
      '<p class="hint">選好後到頁面拖曳決定位置與大小，放開即建立。</p>';
    var label = menu.querySelector('#tbl-grid-label');
    var paint = function (rows, cols) {
      menu.querySelectorAll('.tbl-grid-cell').forEach(function (el) {
        el.classList.toggle('on',
          +el.dataset.r <= rows && +el.dataset.c <= cols);
      });
      label.textContent = rows + ' 列 × ' + cols + ' 欄';
    };
    paint(pending.rows, pending.cols);
    menu.querySelectorAll('.tbl-grid-cell').forEach(function (el) {
      el.addEventListener('mouseenter', function () {
        paint(+el.dataset.r, +el.dataset.c);
      });
      el.addEventListener('click', function (e) {
        e.stopPropagation();
        arm(+el.dataset.r, +el.dataset.c);
      });
    });
    menu.addEventListener('mouseleave', function () {
      paint(pending.rows, pending.cols);
    });
    menu.querySelector('#tbl-custom-use').addEventListener('click',
      function (e) {
        e.stopPropagation();
        arm(parseInt(menu.querySelector('#tbl-custom-rows').value, 10) || 1,
          parseInt(menu.querySelector('#tbl-custom-cols').value, 10) || 1);
      });
    menu.querySelectorAll('[data-quick]').forEach(function (el) {
      el.addEventListener('click', function (e) {
        e.stopPropagation();
        pending.style = el.dataset.quick;
        var ann = selectedTable();
        if (ann && B.selectedId === ann.id) {
          B.pushHistory();
          TC.applyQuickStyle(ann, pending.style);
          redrawAll();
          if (B.updateProps) B.updateProps();
          B.status('已套用快速樣式到選取表格');
        } else {
          B.status('快速樣式已選，下次畫表格套用');
        }
        menu.hidden = true;
      });
    });
    function arm(rows, cols) {
      pending.rows = Math.max(1, Math.min(50, rows));
      pending.cols = Math.max(1, Math.min(30, cols));
      menu.querySelector('#tbl-custom-rows').value = pending.rows;
      menu.querySelector('#tbl-custom-cols').value = pending.cols;
      paint(pending.rows, pending.cols);
      menu.hidden = true;
      if (B.setTool) B.setTool('table');
      B.status('表格 ' + pending.rows + ' 列 × ' + pending.cols +
        ' 欄：在頁面拖曳決定位置與大小');
    }
  }

  /* ---------- 頁面指標操作（五種模式共用） ---------- */
  function isPageCanvas(el) {
    return el && (el.id === 'overlay' || el.id === 'overlay2' ||
      (el.closest && (el.closest('#scroll-view .scroll-page') ||
        el.closest('.split-cont-page'))));
  }
  document.addEventListener('pointerdown', function (e) {
    if (e.button !== 0 || !isPageCanvas(e.target)) return;
    if (!['select', 'editannot', 'edittext', 'table', 'editobjects']
        .includes(B.tool)) return;
    var ctx = contextOf(e.target);
    if (!ctx) return;
    var p = ctx.toPdf(e.clientX, e.clientY);
    var ann = tableAt(ctx.pageIdx, p[0], p[1]);
    if (!ann) return;
    e.preventDefault();
    e.stopPropagation();
    closeEditor();
    TC.normalize(ann);
    var cellPos = TC.hitCell(ann, p[0], p[1]) || { r: 0, c: 0 };
    var tol = 7 / Math.max(ctx.scaleVal, 0.3);
    var corner = null;
    [[ann.x, ann.y, 'sw'], [ann.x + ann.w, ann.y, 'se'],
     [ann.x, ann.y + ann.h, 'nw'], [ann.x + ann.w, ann.y + ann.h, 'ne']]
      .forEach(function (q) {
        if (Math.abs(p[0] - q[0]) <= tol + 3 &&
            Math.abs(p[1] - q[1]) <= tol + 3) corner = q[2];
      });
    var colLine = -1, rowLine = -1, acc = ann.x, i;
    for (i = 0; i < ann.cols.length - 1; i++) {
      acc += ann.cols[i];
      if (Math.abs(p[0] - acc) <= tol) colLine = i + 1;
    }
    acc = ann.y + ann.h;
    for (i = 0; i < ann.rows.length - 1; i++) {
      acc -= ann.rows[i];
      if (Math.abs(p[1] - acc) <= tol) rowLine = i + 1;
    }
    /* 合併格內部的格線不拖 */
    if (colLine > 0) {
      var m1 = TC.masterOf(ann, cellPos.r,
        Math.min(colLine, ann.cols.length - 1));
      var m2 = TC.masterOf(ann, cellPos.r, colLine - 1);
      if (m1.r === m2.r && m1.c === m2.c) colLine = -1;
    }
    if (rowLine > 0) {
      var m3 = TC.masterOf(ann,
        Math.min(rowLine, ann.rows.length - 1), cellPos.c);
      var m4 = TC.masterOf(ann, rowLine - 1, cellPos.c);
      if (m3.r === m4.r && m3.c === m4.c) rowLine = -1;
    }
    var onOuter = Math.abs(p[0] - ann.x) <= tol ||
      Math.abs(p[0] - (ann.x + ann.w)) <= tol ||
      Math.abs(p[1] - ann.y) <= tol ||
      Math.abs(p[1] - (ann.y + ann.h)) <= tol;

    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      var keys = sel.annId === ann.id ? sel.keys.slice() : [];
      var k = TC.key(cellPos.r, cellPos.c);
      if (e.shiftKey) { if (!keys.includes(k)) keys.push(k); }
      else keys = keys.includes(k)
        ? keys.filter(function (x) { return x !== k; }) : keys.concat([k]);
      if (!keys.length) keys = [k];
      selectTable(ann, ctx.pageIdx, keys, cellPos);
      B.status('選取：' + keys.length + ' 格');
      return;
    }

    var kind = corner ? 'resize' : colLine > 0 ? 'colline'
      : rowLine > 0 ? 'rowline' : onOuter ? 'move' : 'cells';
    if (kind === 'cells')
      selectTable(ann, ctx.pageIdx, [TC.key(cellPos.r, cellPos.c)], cellPos);
    else if (sel.annId !== ann.id)
      selectTable(ann, ctx.pageIdx, [TC.key(cellPos.r, cellPos.c)], cellPos);

    var drag = { kind: kind, ann: ann, ctx: ctx, start: p,
      startClient: [e.clientX, e.clientY], moved: false,
      corner: corner, colLine: colLine, rowLine: rowLine,
      orig: TC.clone(ann), anchor: cellPos, historyPushed: false };
    var move = function (ev) {
      var q = ctx.toPdf(ev.clientX, ev.clientY);
      var dx = q[0] - drag.start[0], dy = q[1] - drag.start[1];
      if (!drag.moved &&
          Math.hypot(ev.clientX - drag.startClient[0],
            ev.clientY - drag.startClient[1]) < 4) return;
      if (!drag.historyPushed && kind !== 'cells') {
        B.pushHistory(); drag.historyPushed = true;
      }
      drag.moved = true;
      if (kind === 'cells') {
        var cur = TC.hitCell(ann,
          Math.max(ann.x, Math.min(ann.x + ann.w, q[0])),
          Math.max(ann.y, Math.min(ann.y + ann.h, q[1]))) || cellPos;
        sel.keys = TC.rangeSelection(ann, drag.anchor, cur);
        sel.anchor = drag.anchor;
        redrawAll();
        if (B.updateProps) B.updateProps();
      } else if (kind === 'move') {
        ann.x = drag.orig.x + dx; ann.y = drag.orig.y + dy;
        redrawAll();
      } else if (kind === 'colline') {
        ann.cols = drag.orig.cols.slice();
        TC.resizeColLine(ann, drag.colLine, dx);
        redrawAll();
      } else if (kind === 'rowline') {
        ann.rows = drag.orig.rows.slice();
        TC.resizeRowLine(ann, drag.rowLine, -dy);
        redrawAll();
      } else if (kind === 'resize') {
        var o = drag.orig;
        var nx = o.x, ny = o.y, nw = o.w, nh = o.h;
        if (corner.includes('e')) nw = Math.max(40, o.w + dx);
        if (corner.includes('w')) {
          nw = Math.max(40, o.w - dx); nx = o.x + o.w - nw;
        }
        if (corner.includes('n')) nh = Math.max(30, o.h + dy);
        if (corner.includes('s')) {
          nh = Math.max(30, o.h - dy); ny = o.y + o.h - nh;
        }
        ann.cols = o.cols.slice(); ann.rows = o.rows.slice();
        ann.x = o.x; ann.y = o.y; TC.syncSize(ann);
        TC.resizeTable(ann, nx, ny, nw, nh);
        redrawAll();
      }
    };
    var up = function () {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      if (kind === 'cells' && !drag.moved) {
        openEditor(ann, ctx.pageIdx, cellPos.r, cellPos.c, ctx);
      } else {
        redrawAll();
        if (B.updateProps) B.updateProps();
        if (kind === 'cells')
          B.status('選取：' + sel.keys.length + ' 格');
      }
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  }, true);

  /* ---------- 右鍵選單 ---------- */
  var menuEl = null;
  function closeCtxMenu() { if (menuEl) { menuEl.remove(); menuEl = null; } }
  document.addEventListener('click', closeCtxMenu);
  document.addEventListener('contextmenu', function (e) {
    if (!isPageCanvas(e.target)) return;
    var ctx = contextOf(e.target);
    if (!ctx) return;
    var p = ctx.toPdf(e.clientX, e.clientY);
    var ann = tableAt(ctx.pageIdx, p[0], p[1]);
    if (!ann) return;
    e.preventDefault();
    e.stopPropagation();
    closeEditor();
    TC.normalize(ann);
    var cellPos = TC.hitCell(ann, p[0], p[1]) || { r: 0, c: 0 };
    if (sel.annId !== ann.id ||
        !sel.keys.includes(TC.key(cellPos.r, cellPos.c)))
      selectTable(ann, ctx.pageIdx, [TC.key(cellPos.r, cellPos.c)], cellPos);
    else { sel.anchor = cellPos; redrawAll(); }
    closeCtxMenu();
    menuEl = document.createElement('div');
    menuEl.className = 'ux-menu table-ctx-menu';
    menuEl.style.cssText = 'position:fixed;left:' + e.clientX + 'px;top:' +
      e.clientY + 'px;z-index:999;';
    var items = [
      ['上方插入列', function () { opInsertRow(ann, ctx.pageIdx, 'above'); }],
      ['下方插入列', function () { opInsertRow(ann, ctx.pageIdx, 'below'); }],
      ['左方插入欄', function () { opInsertCol(ann, ctx.pageIdx, 'left'); }],
      ['右方插入欄', function () { opInsertCol(ann, ctx.pageIdx, 'right'); }],
      '-',
      ['刪除這一列', function () { opDeleteRow(ann, ctx.pageIdx); },
        { danger: true, disabled: ann.rows.length <= 1 }],
      ['刪除這一欄', function () { opDeleteCol(ann, ctx.pageIdx); },
        { danger: true, disabled: ann.cols.length <= 1 }],
      '-',
      ['合併儲存格', function () { opMerge(ann, ctx.pageIdx); },
        { disabled: !TC.isRectSelection(ann, sel.keys) }],
      ['取消合併', function () { opUnmerge(ann, ctx.pageIdx); },
        { disabled: !TC.canUnmerge(ann, sel.keys) }]
    ];
    items.forEach(function (it) {
      if (it === '-') {
        var hr = document.createElement('hr');
        hr.style.margin = '4px 0';
        menuEl.appendChild(hr);
        return;
      }
      var d = document.createElement('div');
      d.className = 'ux-menu-item' + (it[2] && it[2].danger ? ' danger' : '') +
        (it[2] && it[2].disabled ? ' disabled' : '');
      d.textContent = it[0];
      if (!(it[2] && it[2].disabled))
        d.addEventListener('click', function (ev) {
          ev.stopPropagation();
          closeCtxMenu();
          it[1]();
        });
      menuEl.appendChild(d);
    });
    document.body.appendChild(menuEl);
    var r = menuEl.getBoundingClientRect();
    if (r.right > innerWidth) menuEl.style.left = (innerWidth - r.width - 8) + 'px';
    if (r.bottom > innerHeight) menuEl.style.top = (innerHeight - r.height - 8) + 'px';
  }, true);

  window.TableUI = {
    pending: function () { return Object.assign({}, pending); },
    selectionFor: function (id) {
      return sel.annId === id ? sel.keys.slice() : null;
    },
    renderProps: renderProps,
    afterCreate: function (pageIdx, ann, ctx) {
      selectTable(ann, pageIdx, ['0,0'], { r: 0, c: 0 });
      openEditor(ann, pageIdx, 0, 0, ctx);
      B.status('表格已建立：直接打字，Tab 跳下一格，Esc 完成');
    },
    openEditor: openEditor,
    closeEditor: closeEditor,
    _state: function () {
      return { pending: Object.assign({}, pending),
        sel: { annId: sel.annId, pageIdx: sel.pageIdx,
          keys: sel.keys.slice() },
        editing: !!editor };
    }
  };
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', buildMenu);
  else buildMenu();
})();
