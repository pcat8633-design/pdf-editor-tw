/* 表格核心（#435）：純邏輯，瀏覽器與 node 共用。
   模型：ann {type:'table', x,y,w,h, cols:[欄寬], rows:[列高],
   cells:[[cell]]}；x,y 為左下角（PDF 座標），rows[0] 是最上列。
   cell {text,bg,color,size,fontFamily,bold,italic,underline,
   align,valign,borders:{top,right,bottom,left},colSpan,rowSpan,covered}
   border {style:'solid|dashed|dotted|double|none',width,color} */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.TableCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var SIDES = ['top', 'right', 'bottom', 'left'];
  var OPP = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function defBorder() { return { style: 'solid', width: 0.75, color: '#333333' }; }
  function defCell() {
    return { text: '', bg: null, color: '#000000', size: 12,
      fontFamily: 'jhenghei', bold: false, italic: false, underline: false,
      align: 'left', valign: 'middle', colSpan: 1, rowSpan: 1, covered: false,
      borders: { top: defBorder(), right: defBorder(),
        bottom: defBorder(), left: defBorder() } };
  }
  function syncSize(t) {
    t.w = t.cols.reduce(function (s, v) { return s + v; }, 0);
    t.h = t.rows.reduce(function (s, v) { return s + v; }, 0);
    return t;
  }
  function create(x, y, w, h, nRows, nCols, style) {
    nRows = Math.max(1, Math.min(50, nRows | 0 || 1));
    nCols = Math.max(1, Math.min(30, nCols | 0 || 1));
    var t = { type: 'table', x: x, y: y, w: w, h: h,
      cols: [], rows: [], cells: [], style: style || 'grid' };
    for (var c = 0; c < nCols; c++) t.cols.push(w / nCols);
    for (var r = 0; r < nRows; r++) {
      t.rows.push(h / nRows);
      var row = [];
      for (var c2 = 0; c2 < nCols; c2++) row.push(defCell());
      t.cells.push(row);
    }
    applyQuickStyle(t, t.style);
    return syncSize(t);
  }
  function normalize(t) {
    if (!t || t.type !== 'table') return t;
    var nR = t.rows.length, nC = t.cols.length;
    for (var r = 0; r < nR; r++) {
      t.cells[r] = t.cells[r] || [];
      for (var c = 0; c < nC; c++) {
        var cell = Object.assign(defCell(), t.cells[r][c] || {});
        cell.borders = Object.assign(defCell().borders, cell.borders || {});
        SIDES.forEach(function (s) {
          cell.borders[s] = Object.assign(defBorder(), cell.borders[s] || {});
        });
        cell.colSpan = Math.max(1, Math.min(nC - c, cell.colSpan | 0 || 1));
        cell.rowSpan = Math.max(1, Math.min(nR - r, cell.rowSpan | 0 || 1));
        t.cells[r][c] = cell;
      }
      t.cells[r].length = nC;
    }
    t.cells.length = nR;
    return syncSize(t);
  }
  /* 格矩形（PDF 座標，左下原點）。covered 格回傳其主格矩形需先 masterOf。 */
  function cellRect(t, r, c) {
    var cell = t.cells[r][c];
    var x = t.x, i;
    for (i = 0; i < c; i++) x += t.cols[i];
    var w = 0;
    for (i = c; i < c + (cell.colSpan || 1); i++) w += t.cols[i];
    var top = t.y + t.h;
    for (i = 0; i < r; i++) top -= t.rows[i];
    var h = 0;
    for (i = r; i < r + (cell.rowSpan || 1); i++) h += t.rows[i];
    return { x: x, y: top - h, w: w, h: h };
  }
  function masterOf(t, r, c) {
    if (!t.cells[r] || !t.cells[r][c]) return null;
    if (!t.cells[r][c].covered) return { r: r, c: c };
    for (var rr = 0; rr <= r; rr++)
      for (var cc = 0; cc <= c; cc++) {
        var cell = t.cells[rr][cc];
        if (!cell.covered && rr + cell.rowSpan > r && cc + cell.colSpan > c)
          return { r: rr, c: cc };
      }
    return { r: r, c: c };
  }
  function hitCell(t, px, py) {
    if (px < t.x || px > t.x + t.w || py < t.y || py > t.y + t.h) return null;
    var x = t.x, c = t.cols.length - 1, i;
    for (i = 0; i < t.cols.length; i++) {
      if (px <= x + t.cols[i] || i === t.cols.length - 1) { c = i; break; }
      x += t.cols[i];
    }
    var top = t.y + t.h, r = t.rows.length - 1;
    for (i = 0; i < t.rows.length; i++) {
      if (py >= top - t.rows[i] || i === t.rows.length - 1) { r = i; break; }
      top -= t.rows[i];
    }
    return masterOf(t, r, c);
  }
  function key(r, c) { return r + ',' + c; }
  function parseKey(k) { var p = k.split(','); return { r: +p[0], c: +p[1] }; }
  /* 選取矩形（含合併跨距擴張）：回傳主格 key 陣列 */
  function rangeSelection(t, a, b) {
    var r0 = Math.min(a.r, b.r), r1 = Math.max(a.r, b.r);
    var c0 = Math.min(a.c, b.c), c1 = Math.max(a.c, b.c);
    var changed = true, guard = 0;
    while (changed && guard++ < 20) {
      changed = false;
      for (var r = r0; r <= r1; r++)
        for (var c = c0; c <= c1; c++) {
          var m = masterOf(t, r, c), cell = t.cells[m.r][m.c];
          var nr0 = Math.min(r0, m.r), nc0 = Math.min(c0, m.c);
          var nr1 = Math.max(r1, m.r + cell.rowSpan - 1);
          var nc1 = Math.max(c1, m.c + cell.colSpan - 1);
          if (nr0 !== r0 || nc0 !== c0 || nr1 !== r1 || nc1 !== c1) {
            r0 = nr0; c0 = nc0; r1 = nr1; c1 = nc1; changed = true;
          }
        }
    }
    var out = [];
    for (var r2 = r0; r2 <= r1; r2++)
      for (var c2 = c0; c2 <= c1; c2++) {
        var m2 = masterOf(t, r2, c2), k = key(m2.r, m2.c);
        if (out.indexOf(k) < 0) out.push(k);
      }
    return out;
  }
  function selectionBounds(t, sel) {
    var r0 = 1e9, c0 = 1e9, r1 = -1, c1 = -1;
    sel.forEach(function (k) {
      var p = parseKey(k), cell = t.cells[p.r][p.c];
      r0 = Math.min(r0, p.r); c0 = Math.min(c0, p.c);
      r1 = Math.max(r1, p.r + cell.rowSpan - 1);
      c1 = Math.max(c1, p.c + cell.colSpan - 1);
    });
    return { r0: r0, c0: c0, r1: r1, c1: c1 };
  }
  function isRectSelection(t, sel) {
    if (!sel || sel.length < 2) return false;
    var b = selectionBounds(t, sel);
    var expect = rangeSelection(t, { r: b.r0, c: b.c0 }, { r: b.r1, c: b.c1 });
    if (expect.length !== sel.length) return false;
    return expect.every(function (k) { return sel.indexOf(k) >= 0; });
  }
  function merge(t, sel) {
    if (!isRectSelection(t, sel)) return false;
    var b = selectionBounds(t, sel);
    var master = t.cells[b.r0][b.c0];
    var texts = [];
    sel.forEach(function (k) {
      var p = parseKey(k), cell = t.cells[p.r][p.c];
      if (cell.text) texts.push(cell.text);
    });
    for (var r = b.r0; r <= b.r1; r++)
      for (var c = b.c0; c <= b.c1; c++) {
        var cell2 = t.cells[r][c];
        cell2.covered = !(r === b.r0 && c === b.c0);
        if (cell2.covered) { cell2.text = ''; cell2.colSpan = 1; cell2.rowSpan = 1; }
      }
    master.covered = false;
    master.colSpan = b.c1 - b.c0 + 1;
    master.rowSpan = b.r1 - b.r0 + 1;
    master.text = texts.join('\n');
    return true;
  }
  function unmerge(t, sel) {
    var done = false;
    (sel || []).forEach(function (k) {
      var p = parseKey(k), cell = t.cells[p.r] && t.cells[p.r][p.c];
      if (!cell || cell.covered || (cell.colSpan === 1 && cell.rowSpan === 1)) return;
      var spanR = cell.rowSpan, spanC = cell.colSpan;
      for (var r = p.r; r < p.r + spanR; r++)
        for (var c = p.c; c < p.c + spanC; c++) {
          var cc = t.cells[r][c];
          cc.covered = false; cc.colSpan = 1; cc.rowSpan = 1;
          if (!(r === p.r && c === p.c)) {
            cc.bg = cell.bg; cc.color = cell.color; cc.size = cell.size;
            cc.align = cell.align; cc.valign = cell.valign;
            cc.borders = clone(cell.borders);
          }
        }
      cell.colSpan = 1; cell.rowSpan = 1;
      done = true;
    });
    return done;
  }
  function canUnmerge(t, sel) {
    return (sel || []).some(function (k) {
      var p = parseKey(k), cell = t.cells[p.r] && t.cells[p.r][p.c];
      return cell && !cell.covered && (cell.colSpan > 1 || cell.rowSpan > 1);
    });
  }
  function insertRow(t, at) { /* at: 新列插入位置 0..rows.length */
    at = Math.max(0, Math.min(t.rows.length, at));
    var refH = t.rows[Math.min(at, t.rows.length - 1)] || 24;
    var newRow = [];
    for (var c = 0; c < t.cols.length; c++) {
      var cell = defCell();
      var m = (at > 0 && at < t.rows.length) ? masterOf(t, at - 1, c) : null;
      var cross = m && t.cells[m.r][m.c].rowSpan > 1 &&
        m.r + t.cells[m.r][m.c].rowSpan > at;
      if (cross) { cell.covered = true; }
      else if (at < t.rows.length) {
        var src = t.cells[at][masterOf(t, at, c).c];
        cell.bg = src.bg; cell.color = src.color; cell.size = src.size;
        cell.align = src.align; cell.valign = src.valign;
        cell.borders = clone(src.borders);
      }
      newRow.push(cell);
    }
    /* 跨越插入點的合併格列跨距 +1（每主格只加一次） */
    var seen = {};
    if (at > 0 && at < t.rows.length)
      for (var c2 = 0; c2 < t.cols.length; c2++) {
        var m2 = masterOf(t, at - 1, c2), k = key(m2.r, m2.c);
        var mc = t.cells[m2.r][m2.c];
        if (!seen[k] && mc.rowSpan > 1 && m2.r + mc.rowSpan > at) {
          mc.rowSpan++; seen[k] = 1;
        }
      }
    t.rows.splice(at, 0, refH);
    t.cells.splice(at, 0, newRow);
    t.y -= refH; /* 上緣固定、往下長 */
    return syncSize(t);
  }
  function insertCol(t, at) {
    at = Math.max(0, Math.min(t.cols.length, at));
    var refW = t.cols[Math.min(at, t.cols.length - 1)] || 60;
    var seen = {};
    for (var r = 0; r < t.rows.length; r++) {
      var cell = defCell();
      var m = (at > 0 && at < t.cols.length) ? masterOf(t, r, at - 1) : null;
      var cross = m && t.cells[m.r][m.c].colSpan > 1 &&
        m.c + t.cells[m.r][m.c].colSpan > at;
      if (cross) {
        cell.covered = true;
        var k = key(m.r, m.c);
        if (!seen[k]) { t.cells[m.r][m.c].colSpan++; seen[k] = 1; }
      } else if (at < t.cols.length) {
        var src = t.cells[masterOf(t, r, at).r][at];
        cell.bg = src.bg; cell.color = src.color; cell.size = src.size;
        cell.align = src.align; cell.valign = src.valign;
        cell.borders = clone(src.borders);
      }
      t.cells[r].splice(at, 0, cell);
    }
    t.cols.splice(at, 0, refW);
    return syncSize(t);
  }
  function deleteRow(t, at) {
    if (t.rows.length <= 1 || at < 0 || at >= t.rows.length) return false;
    /* 主格在被刪列且跨多列：主格下移到下一列保留文字 */
    var seenM = {};
    for (var c = 0; c < t.cols.length; c++) {
      var cell = t.cells[at][c];
      if (!cell.covered && cell.rowSpan > 1) {
        var below = t.cells[at + 1][c];
        var keep = clone(cell);
        keep.rowSpan = cell.rowSpan - 1;
        t.cells[at + 1][c] = keep;
        void below;
      } else if (cell.covered) {
        var m = masterOf(t, at, c), mk = key(m.r, m.c);
        if (m.r < at && !seenM[mk]) { seenM[mk] = 1;
          t.cells[m.r][m.c].rowSpan =
            Math.max(1, t.cells[m.r][m.c].rowSpan - 1); }
      }
    }
    t.y += t.rows[at];
    t.rows.splice(at, 1);
    t.cells.splice(at, 1);
    normalize(t);
    return true;
  }
  function deleteCol(t, at) {
    if (t.cols.length <= 1 || at < 0 || at >= t.cols.length) return false;
    var seenM2 = {};
    for (var r = 0; r < t.rows.length; r++) {
      var cell = t.cells[r][at];
      if (!cell.covered && cell.colSpan > 1) {
        var keep = clone(cell);
        keep.colSpan = cell.colSpan - 1;
        t.cells[r][at + 1] = keep;
      } else if (cell.covered) {
        var m = masterOf(t, r, at), mk2 = key(m.r, m.c);
        if (m.c < at && !seenM2[mk2]) { seenM2[mk2] = 1;
          t.cells[m.r][m.c].colSpan =
            Math.max(1, t.cells[m.r][m.c].colSpan - 1); }
      }
    }
    t.cols.splice(at, 1);
    t.cells.forEach(function (row) { row.splice(at, 1); });
    normalize(t);
    return true;
  }
  function distributeCols(t) {
    var w = t.w / t.cols.length;
    t.cols = t.cols.map(function () { return w; });
    return syncSize(t);
  }
  function distributeRows(t) {
    var h = t.h / t.rows.length;
    t.rows = t.rows.map(function () { return h; });
    return syncSize(t);
  }
  /* 拖內格線：相鄰欄/列互補，整表尺寸不變；最小 12pt */
  function resizeColLine(t, lineIdx, delta) { /* lineIdx 1..cols-1（左欄右界） */
    if (lineIdx < 1 || lineIdx >= t.cols.length) return false;
    var d = Math.max(12 - t.cols[lineIdx - 1],
      Math.min(t.cols[lineIdx] - 12, delta));
    t.cols[lineIdx - 1] += d; t.cols[lineIdx] -= d;
    return syncSize(t);
  }
  function resizeRowLine(t, lineIdx, deltaDown) { /* lineIdx 1..rows-1，deltaDown>0 線下移 */
    if (lineIdx < 1 || lineIdx >= t.rows.length) return false;
    var d = Math.max(10 - t.rows[lineIdx - 1],
      Math.min(t.rows[lineIdx] - 10, deltaDown));
    t.rows[lineIdx - 1] += d; t.rows[lineIdx] -= d;
    return syncSize(t);
  }
  /* 整表縮放（拖邊角）：欄寬列高等比，x,y 為新左下角 */
  function resizeTable(t, x, y, w, h) {
    var sx = w / t.w, sy = h / t.h;
    t.cols = t.cols.map(function (v) { return Math.max(8, v * sx); });
    t.rows = t.rows.map(function (v) { return Math.max(8, v * sy); });
    t.x = x; t.y = y;
    return syncSize(t);
  }
  function setCellProps(t, sel, props) {
    (sel || []).forEach(function (k) {
      var p = parseKey(k), cell = t.cells[p.r][p.c];
      Object.keys(props).forEach(function (f) { cell[f] = props[f]; });
    });
  }
  /* 框線：scope all|outer|inner|none|top|bottom|left|right。
     同步鏡像到鄰格對邊，共用邊只存一份一致值。 */
  function applyBorders(t, sel, scope, border) {
    if (!sel || !sel.length) return;
    var b = selectionBounds(t, sel);
    var setSide = function (r, c, side, val) {
      var m = masterOf(t, r, c);
      t.cells[m.r][m.c].borders[side] = clone(val);
      var cell = t.cells[m.r][m.c];
      var nr = m.r, nc = m.c;
      if (side === 'top') nr = m.r - 1;
      if (side === 'bottom') nr = m.r + cell.rowSpan;
      if (side === 'left') nc = m.c - 1;
      if (side === 'right') nc = m.c + cell.colSpan;
      if (t.cells[nr] && t.cells[nr][nc]) {
        var nm = masterOf(t, nr, nc);
        t.cells[nm.r][nm.c].borders[OPP[side]] = clone(val);
      }
    };
    sel.forEach(function (k) {
      var p = parseKey(k), cell = t.cells[p.r][p.c];
      var onTop = p.r === b.r0, onBottom = p.r + cell.rowSpan - 1 === b.r1;
      var onLeft = p.c === b.c0, onRight = p.c + cell.colSpan - 1 === b.c1;
      var sides = [];
      if (scope === 'all') sides = SIDES.slice();
      else if (scope === 'none') sides = SIDES.slice();
      else if (scope === 'outer') {
        if (onTop) sides.push('top');
        if (onBottom) sides.push('bottom');
        if (onLeft) sides.push('left');
        if (onRight) sides.push('right');
      } else if (scope === 'inner') {
        if (!onTop) sides.push('top');
        if (!onBottom) sides.push('bottom');
        if (!onLeft) sides.push('left');
        if (!onRight) sides.push('right');
      } else if (SIDES.indexOf(scope) >= 0) {
        var on = scope === 'top' ? onTop : scope === 'bottom' ? onBottom
          : scope === 'left' ? onLeft : onRight;
        if (on) sides.push(scope);
      }
      var val = scope === 'none'
        ? { style: 'none', width: border.width || 0.75, color: border.color || '#333333' }
        : border;
      sides.forEach(function (s) { setSide(p.r, p.c, s, val); });
    });
  }
  function applyQuickStyle(t, style) {
    t.style = style;
    var all = [];
    t.cells.forEach(function (row, r) {
      row.forEach(function (cell, c) { if (!cell.covered) all.push(key(r, c)); });
    });
    t.cells.forEach(function (row, r) {
      row.forEach(function (cell) {
        if (style === 'blue-header') {
          cell.bg = r === 0 ? '#2f6fed' : (r % 2 ? '#eef3fe' : '#ffffff');
          cell.color = r === 0 ? '#ffffff' : '#000000';
          cell.bold = r === 0;
          if (r === 0) cell.align = 'center';
        } else if (style === 'striped') {
          cell.bg = r === 0 ? '#dbe7fb' : (r % 2 ? '#f2f6fd' : '#ffffff');
          cell.color = '#000000';
          cell.bold = r === 0;
        } else { /* grid 黑白格線 */
          cell.bg = null; cell.color = '#000000'; cell.bold = false;
        }
      });
    });
    var bc = style === 'grid' ? '#333333' : '#9db9e8';
    applyBorders(t, all, 'all',
      { style: 'solid', width: style === 'grid' ? 0.75 : 0.5, color: bc });
    if (style === 'blue-header' || style === 'striped') {
      var head = all.filter(function (k) { return parseKey(k).r === 0; });
      applyBorders(t, head, 'bottom',
        { style: 'solid', width: 1.5, color: style === 'blue-header' ? '#1d4fb8' : '#7aa2e0' });
    }
    return t;
  }
  /* 文字所需列高估計（CJK 全形寬=size，拉丁約 0.52*size） */
  function estimateLines(text, size, width) {
    var avail = Math.max(10, width - 8), lines = 0;
    String(text || '').split('\n').forEach(function (para) {
      if (!para) { lines++; return; }
      var w = 0, n = 1;
      for (var i = 0; i < para.length; i++) {
        var cw = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(para[i])
          ? size : size * 0.52;
        if (w + cw > avail && w > 0) { n++; w = 0; }
        w += cw;
      }
      lines += n;
    });
    return Math.max(1, lines);
  }
  function neededRowHeight(t, r) {
    var need = 0;
    t.cells[r].forEach(function (cell, c) {
      if (cell.covered) return;
      var rect = cellRect(t, r, c);
      var lines = estimateLines(cell.text, cell.size || 12, rect.w);
      var h = lines * (cell.size || 12) * 1.3 + 6;
      need = Math.max(need, h / cell.rowSpan);
    });
    return need;
  }
  /* 列高自動長大（不縮小使用者手動高度）：上緣固定往下長 */
  function autoGrowRow(t, r) {
    var need = neededRowHeight(t, r);
    if (need > t.rows[r] + 0.5) {
      var d = need - t.rows[r];
      t.rows[r] = need; t.y -= d; syncSize(t);
      return true;
    }
    return false;
  }
  function nextCell(t, r, c, dir) { /* Tab 順序：列優先跳主格 */
    var masters = [];
    t.cells.forEach(function (row, rr) {
      row.forEach(function (cell, cc) {
        if (!cell.covered) masters.push({ r: rr, c: cc });
      });
    });
    var i = masters.findIndex(function (m) { return m.r === r && m.c === c; });
    if (i < 0) return masters[0] || null;
    var j = i + (dir < 0 ? -1 : 1);
    if (j < 0 || j >= masters.length) return null;
    return masters[j];
  }
  /* 存檔往返：只存表格資料本身（不含 id/還原標記） */
  function serialize(t) {
    var c = clone(t);
    delete c.id; delete c._restoredRect; delete c._restoredData;
    delete c.author; delete c.opacity;
    return c;
  }
  function dataEquals(a, b) {
    return JSON.stringify(serialize(a)) === JSON.stringify(serialize(b));
  }
  return { SIDES: SIDES, defCell: defCell, defBorder: defBorder,
    create: create, normalize: normalize, syncSize: syncSize,
    cellRect: cellRect, masterOf: masterOf, hitCell: hitCell,
    key: key, parseKey: parseKey, rangeSelection: rangeSelection,
    selectionBounds: selectionBounds, isRectSelection: isRectSelection,
    merge: merge, unmerge: unmerge, canUnmerge: canUnmerge,
    insertRow: insertRow, insertCol: insertCol,
    deleteRow: deleteRow, deleteCol: deleteCol,
    distributeCols: distributeCols, distributeRows: distributeRows,
    resizeColLine: resizeColLine, resizeRowLine: resizeRowLine,
    resizeTable: resizeTable, setCellProps: setCellProps,
    applyBorders: applyBorders, applyQuickStyle: applyQuickStyle,
    estimateLines: estimateLines, neededRowHeight: neededRowHeight,
    autoGrowRow: autoGrowRow, nextCell: nextCell,
    serialize: serialize, dataEquals: dataEquals, clone: clone };
});
