/* PWD-Editor - AI 轉換核心（#238 第一期，瀏覽器與 Node 共用）
   目標：PDF 轉 Word/Excel 的版面表格辨識（CAD 轉換已依 wang 指示取消）。
   設計：幾何/版面啟發式為底（無模型也能用，不是空包彈），
   AI 視覺模型以 JSON 結構回覆增強，parseAiStructure 驗證後才採用，
   驗證失敗一律退回啟發式結果，絕不把模型幻覺直接寫進檔案。 */
(function (global) {
  'use strict';

  /* ---------- Excel 儲存格型別辨識 ---------- */
  function classifyCellValue(raw) {
    var s = String(raw == null ? '' : raw).trim()
      .replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 65248); })
      .replace(/[﹩＄]/g, '$').replace(/，/g, ',').replace(/．/g, '.')
      .replace(/^(NT|US)\s*\$/i, '$1$');
    /* 手寫金額尾綴 16,800.- / 16,800- 視為整數金額 */
    var hw = s.match(/^(-?[\d,]+(?:\.\d+)?)\s*(?:\.-|-)$/);
    if (hw && /\d/.test(hw[1]) && s.length > 2)
      return { type: 'number', value: parseFloat(hw[1].replace(/,/g, '')), text: s };
    if (!s) return { type: 'empty', value: null, text: s };
    var m;
    // 百分比 12.5% / 12.5％
    if ((m = s.match(/^(-?[\d,]+(?:\.\d+)?)\s*[%％]$/)))
      return { type: 'percent', value: parseFloat(m[1].replace(/,/g, '')) / 100, text: s };
    // 金額 NT$1,234 / $1,234.50 / 1,234元
    if (((m = s.match(/^(-)?\s*(?:NT\$|US\$|\$|¥|￥)\s*(-?[\d,]+(?:\.\d+)?)$/)) &&
         (m = [m[0], (m[1] ? '-' : '') + m[2]])) ||
        (m = s.match(/^(-?[\d,]+(?:\.\d+)?)\s*元$/)))
      return { type: 'currency', value: parseFloat(m[1].replace(/,/g, '')), text: s };
    // 日期 2026-12-26 / 2026/12/26 / 民國115/12/26
    if ((m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/)))
      return { type: 'date', value: m[1] + '-' + pad2(m[2]) + '-' + pad2(m[3]), text: s };
    if ((m = s.match(/^(?:民國)?(\d{2,3})[-/](\d{1,2})[-/](\d{1,2})$/)) && +m[1] < 300)
      return { type: 'date', value: (+m[1] + 1911) + '-' + pad2(m[2]) + '-' + pad2(m[3]), text: s };
    // 括號負數 (1,234) 會計格式
    if ((m = s.match(/^\(([\d,]+(?:\.\d+)?)\)$/)))
      return { type: 'number', value: -parseFloat(m[1].replace(/,/g, '')), text: s };
    // 純數字（含千分位），但電話/編號型（前導0且長）保留文字
    if (/^-?[\d,]+(?:\.\d+)?$/.test(s) && !/^0\d{6,}$/.test(s.replace(/,/g, '')))
      return { type: 'number', value: parseFloat(s.replace(/,/g, '')), text: s };
    return { type: 'text', value: s, text: s };
  }
  function pad2(n) { return String(n).length < 2 ? '0' + n : String(n); }

  /* ---------- 文字項目 -> 表格（列聚類 + 欄切分 + 型別 + 樣式） ----------
     items 接受三種來源格式，統一正規化（#238 wang 範例重現）：
     1) pageText 文字層 {str,transform,width,height,fontName}（y 為 PDF 左下原點）
     2) OCR 字 {text,x,y,w,h}（y 為左上原點；opts.flipY 時 y 為左下原點）
     3) 測試/幾何 {str,x,y,w,h,bold,size,color,fill}
     舊版只讀 x/y，pageText 項目全變 x=0,y=0 壓成一列；圖片型 PDF
     無文字層則整頁空白，匯出端改走 AI 視覺/OCR（見 app.js）。 */
  function normalizeTextItem(i, opts) {
    opts = opts || {};
    var str = String(i && (i.str != null ? i.str : i.text) || '').trim();
    if (!str) return null;
    var x, y, w, h;
    if (Array.isArray(i.transform)) {
      x = i.transform[4] || 0; y = -(i.transform[5] || 0);
      h = Math.abs(i.transform[3]) || i.height || 10; w = i.width || 0;
    } else {
      x = i.x || 0; y = opts.flipY ? -(i.y || 0) : (i.y || 0);
      w = i.w || i.width || 0; h = i.h || i.height || 10;
    }
    var font = String(i.fontName || '');
    return { str: str, x: x, y: y, w: w, h: h,
      size: i.size || h, bold: !!i.bold || /bold|black|heavy/i.test(font),
      italic: !!i.italic || /italic|oblique/i.test(font),
      color: normColor(i.color), fill: normColor(i.fill),
      align: normAlign(i.align), strike: !!i.strike,
      conf: i.conf != null ? i.conf : i.confidence };
  }
  function normColor(c) {
    if (!c) return null;
    var m = String(c).trim().match(/^#?([0-9a-fA-F]{6})$/);
    return m ? m[1].toUpperCase() : null;
  }
  function normAlign(a) {
    return ['left', 'center', 'right'].indexOf(a) >= 0 ? a : null;
  }
  function styledCell(text, style) {
    var t = classifyCellValue(text);
    var st = {};
    style = style || {};
    ['bold', 'italic', 'strike', 'wrap'].forEach(function (k) { if (style[k]) st[k] = true; });
    if (style.size) st.size = Math.min(36, Math.max(8, Math.round(style.size * 10) / 10));
    if (normColor(style.color)) st.color = normColor(style.color);
    if (normColor(style.fill)) st.fill = normColor(style.fill);
    st.align = normAlign(style.align) ||
      ((t.type === 'number' || t.type === 'currency' || t.type === 'percent') ? 'right' : 'left');
    st.valign = ['top', 'center', 'bottom'].indexOf(style.valign) >= 0 ? style.valign : 'center';
    if (style.border && style.border !== 'none') st.border = style.border;
    if (t.type === 'currency') st.numFmt = '"$"#,##0.00';
    else if (t.type === 'percent') st.numFmt = '0.00%';
    else if (t.type === 'date') st.numFmt = 'yyyy/mm/dd';
    else if (t.type === 'number' && /,/.test(String(text))) st.numFmt = /\./.test(String(text)) ? '#,##0.00' : '#,##0';
    var cell = { text: String(text == null ? '' : text), style: st };
    if (t.type === 'date') {
      var dp = String(t.value).split('-');
      cell.value = Math.round((Date.UTC(+dp[0], +dp[1] - 1, +dp[2]) -
        Date.UTC(1899, 11, 30)) / 86400000);
      cell.type = t.type;
    } else if (t.type !== 'text' && t.type !== 'empty') {
      cell.value = t.value; cell.type = t.type;
    }
    return cell;
  }
  /* OCR 清理（#238 wang 4 張報價單實測）：低解析圖 OCR 會把表格格線
     認成 | ˍ 等符號、每字一詞，欄數爆到上限、內容全是噪聲。
     濾低信心與純符號詞，同行相鄰字合併成詞組再分欄。 */
  function cleanOcrItems(its) {
    var ws = its.filter(function (w) {
      if (w.conf != null && w.conf < 35) return false;
      return !/^[|ˍ﹍_~﹁﹂【】\[\]{}()<>\\\/+=*•·.,:;'"`^﹒﹕-]+$/.test(w.str.trim());
    }).sort(function (a, b) { return a.y - b.y || a.x - b.x; });
    var out = [];
    ws.forEach(function (w) {
      var last = out[out.length - 1];
      if (last && Math.abs(w.y - last.y) <= Math.max(4, Math.min(w.h, last.h) * 0.6) &&
          w.x >= last.x && w.x - (last.x + last.w) <= Math.max(6, last.h * 0.9)) {
        var gap = w.x - (last.x + last.w);
        last.str += (gap > last.h * 0.55 &&
          !/[\u4e00-\u9fff]$/.test(last.str) ? ' ' : '') + w.str;
        last.w = w.x + w.w - last.x;
        last.h = Math.max(last.h, w.h);
        last.size = Math.max(last.size || 0, w.size || 0);
      } else out.push(Object.assign({}, w));
    });
    return out;
  }

  /* ---------- #387 第一期（不靠 AI）：格線/底色量測 ----------
     shapes 為向量解析結果（bbox PDF 左下原點、stroke/fill 為 0~1 RGB）。
     細長軸向矩形/線段 -> 格線；填色矩形 -> 儲存格底色證據。
     這是表格最可靠的證據，優先於文字座標猜測。 */
  function rgbArrToHex(a) {
    if (!Array.isArray(a) || a.length < 3) return null;
    return a.slice(0, 3).map(function (v) {
      var n = Math.max(0, Math.min(255, Math.round((Number(v) || 0) * 255)));
      return (n < 16 ? '0' : '') + n.toString(16);
    }).join('').toUpperCase();
  }
  function extractGridLines(shapes) {
    var v = [], h = [], fills = [];
    (shapes || []).forEach(function (sh) {
      if (!sh || !Array.isArray(sh.bbox)) return;
      var x = sh.bbox[0], y = sh.bbox[1], w = sh.bbox[2], hh = sh.bbox[3];
      if (!(w >= 0 && hh >= 0)) return;
      if (w <= 2.5 && hh >= 18) v.push({ x: x + w / 2, y0: y, y1: y + hh });
      else if (hh <= 2.5 && w >= 18) h.push({ y: y + hh / 2, x0: x, x1: x + w });
      else {
        /* 路徑內含多條軸向線段（整表框線常畫成一條 path） */
        var cur = null;
        (sh.segments || []).forEach(function (seg) {
          if (seg.op === 'm' && seg.pts[0]) cur = seg.pts[0];
          else if (seg.op === 'l' && seg.pts[0] && cur) {
            var a = cur, b = seg.pts[0];
            if (Math.abs(a[0] - b[0]) <= 1.5 && Math.abs(a[1] - b[1]) >= 18)
              v.push({ x: a[0], y0: Math.min(a[1], b[1]), y1: Math.max(a[1], b[1]) });
            else if (Math.abs(a[1] - b[1]) <= 1.5 && Math.abs(a[0] - b[0]) >= 18)
              h.push({ y: a[1], x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]) });
            cur = b;
          } else if (seg.op === 're' && seg.pts.length >= 4) {
            var xs = seg.pts.map(function (q) { return q[0]; });
            var ys = seg.pts.map(function (q) { return q[1]; });
            var rx = Math.min.apply(null, xs), ry = Math.min.apply(null, ys);
            var rw = Math.max.apply(null, xs) - rx, rh = Math.max.apply(null, ys) - ry;
            if (rw <= 2.5 && rh >= 18) v.push({ x: rx + rw / 2, y0: ry, y1: ry + rh });
            else if (rh <= 2.5 && rw >= 18) h.push({ y: ry + rh / 2, x0: rx, x1: rx + rw });
          }
        });
      }
      if ((sh.paint === 'fill' || sh.paint === 'fillStroke') && w > 8 && hh > 6) {
        var hex = rgbArrToHex(sh.fill);
        if (hex && hex !== 'FFFFFF')
          fills.push({ x: x, y: y, w: w, h: hh, fill: hex });
      }
    });
    function cluster(lines, key, lo, hi) {
      lines.sort(function (a, b) { return a[key] - b[key]; });
      var out = [];
      lines.forEach(function (l) {
        var last = out[out.length - 1];
        if (last && Math.abs(l[key] - last[key]) <= 2) {
          last[lo] = Math.min(last[lo], l[lo]); last[hi] = Math.max(last[hi], l[hi]);
        } else out.push(Object.assign({}, l));
      });
      return out;
    }
    return { vertical: cluster(v, 'x', 'y0', 'y1'),
             horizontal: cluster(h, 'y', 'x0', 'x1'), fills: fills };
  }
  /* 格線 -> 表格區域（正規化座標：x 向右、y 向下為負 PDF y）。
     至少 3 條垂直線 + 2 條水平線且範圍重疊才認定為表格。 */
  function gridTableRegion(grid) {
    if (!grid) return null;
    var v = (grid.vertical || []).filter(function (l) { return l.y1 - l.y0 >= 18; });
    var h = (grid.horizontal || []).filter(function (l) { return l.x1 - l.x0 >= 18; });
    if (v.length < 3 || h.length < 2) return null;
    var x0 = Math.min.apply(null, v.map(function (l) { return l.x; }));
    var x1 = Math.max.apply(null, v.map(function (l) { return l.x; }));
    var yBot = Math.min.apply(null, h.map(function (l) { return l.y; }));
    var yTop = Math.max.apply(null, h.map(function (l) { return l.y; }));
    if (x1 - x0 < 40 || yTop - yBot < 18) return null;
    var vb = v.filter(function (l) { return l.y1 >= yTop - 4 && l.y0 <= yBot + 4; })
      .map(function (l) { return l.x; }).sort(function (a, b) { return a - b; });
    var hb = h.filter(function (l) { return l.x1 >= x1 - 4 && l.x0 <= x0 + 4; })
      .map(function (l) { return -l.y; }).sort(function (a, b) { return a - b; });
    if (vb.length < 3 || hb.length < 2) return null;
    return { colBounds: vb, rowBounds: hb, x0: x0, x1: x1,
             yTopNorm: -yTop, yBotNorm: -yBot };
  }
  function fillAtPoint(fills, cx, cyNorm) {
    var best = null, bestArea = 1e18;
    (fills || []).forEach(function (f) {
      var top = -(f.y + f.h), bot = -f.y;
      if (cx >= f.x - 1 && cx <= f.x + f.w + 1 && cyNorm >= top - 1 && cyNorm <= bot + 1) {
        var area = f.w * f.h;
        if (area < bestArea) { bestArea = area; best = f.fill; }
      }
    });
    return best;
  }
  /* 區塊分割：格線表格內/外、大段距、雙欄空白帶（閱讀順序左欄先）。
     先切區塊再各自轉，避免整頁硬塞一組欄寬（#387）。 */
  function segmentBlocks(items, opts) {
    opts = opts || {};
    var its = (items || []).map(function (i) { return normalizeTextItem(i, opts); })
      .filter(Boolean);
    if (!its.length) return [];
    var grid = opts.grid || (opts.shapes ? extractGridLines(opts.shapes) : null);
    var region = gridTableRegion(grid);
    function split(list, depth) {
      if (list.length < 2 || depth > 4) return [list];
      if (region) {
        var inside = [], outside = [];
        list.forEach(function (it) {
          var cx = it.x + it.w / 2, cy = it.y + it.h / 2;
          (cx >= region.x0 - 2 && cx <= region.x1 + 2 &&
           cy >= region.yTopNorm - 2 && cy <= region.yBotNorm + 2
            ? inside : outside).push(it);
        });
        if (inside.length && outside.length) {
          var above = outside.filter(function (it) { return it.y < region.yTopNorm; });
          var below = outside.filter(function (it) { return it.y >= region.yTopNorm; });
          var parts = [];
          if (above.length) parts = parts.concat(split(above, depth + 1));
          parts.push(inside);
          if (below.length) parts = parts.concat(split(below, depth + 1));
          return parts;
        }
      }
      /* 雙欄：找寬 >=36pt 且無文字跨越的垂直空白帶，兩側都夠多才切 */
      var minX = Math.min.apply(null, list.map(function (i) { return i.x; }));
      var maxX = Math.max.apply(null, list.map(function (i) { return i.x + i.w; }));
      var bestGap = null;
      var edges = list.map(function (i) { return i.x + i.w; })
        .sort(function (a, b) { return a - b; });
      edges.forEach(function (e) {
        var next = Math.min.apply(null, list.filter(function (i) { return i.x > e; })
          .map(function (i) { return i.x; }).concat([maxX]));
        if (next - e >= 36 && e > minX + 60 && next < maxX - 60 &&
            (!bestGap || next - e > bestGap.w)) bestGap = { x: (e + next) / 2, w: next - e };
      });
      if (bestGap) {
        var left = list.filter(function (i) { return i.x + i.w / 2 < bestGap.x; });
        var right = list.filter(function (i) { return i.x + i.w / 2 >= bestGap.x; });
        var yOverlap = function (a, b) {
          var a0 = Math.min.apply(null, a.map(function (i) { return i.y; }));
          var a1 = Math.max.apply(null, a.map(function (i) { return i.y; }));
          var b0 = Math.min.apply(null, b.map(function (i) { return i.y; }));
          var b1 = Math.max.apply(null, b.map(function (i) { return i.y; }));
          return Math.min(a1, b1) - Math.max(a0, b0);
        };
        /* 同一列左右都有字 = 表格欄位，不是雙欄版面，不切 */
        var sharedRows = left.filter(function (i) {
          return right.some(function (j) { return Math.abs(j.y - i.y) <= Math.max(4, i.h * 0.6); });
        }).length;
        var avgW = function (a) { return a.reduce(function (x, i) { return x + i.w; }, 0) / a.length; };
        var longLines = avgW(left) > 120 && avgW(right) > 120;
        if (left.length >= 4 && right.length >= 4 && yOverlap(left, right) > 60 &&
            (longLines || sharedRows <= Math.max(1, left.length * 0.25)))
          return split(left, depth + 1).concat(split(right, depth + 1));
      }
      /* 大段距切區塊 */
      var sorted = list.slice().sort(function (a, b) { return a.y - b.y; });
      for (var k = 1; k < sorted.length; k++) {
        var gap = sorted[k].y - sorted[k - 1].y;
        if (gap > Math.max(54, (sorted[k].h || 12) * 5)) {
          return split(sorted.slice(0, k), depth + 1)
            .concat(split(sorted.slice(k), depth + 1));
        }
      }
      return [list];
    }
    return split(its, 0).map(function (list) {
      var cx = list.reduce(function (a, i) { return a + i.x + i.w / 2; }, 0) / list.length;
      var cy = list.reduce(function (a, i) { return a + i.y; }, 0) / list.length;
      return { items: list, inGrid: !!(region && cx >= region.x0 && cx <= region.x1 &&
               cy >= region.yTopNorm - 4 && cy <= region.yBotNorm + 4) };
    });
  }

  function itemsToTable(items, opts) {
    opts = opts || {};
    var its = (items || []).map(function (i) { return normalizeTextItem(i, opts); })
      .filter(Boolean).sort(function (a, b) { return a.y - b.y || a.x - b.x; });
    if (its.some(function (i) { return i.conf != null; })) its = cleanOcrItems(its);
    if (!its.length) return { rows: [], cols: 0, typedRows: [], styledRows: [],
      colWidths: [], rowHeights: [], merges: [] };
    var rowTol = opts.rowTol || 4;
    var rows = [];
    its.forEach(function (it) {
      var r = rows[rows.length - 1];
      if (r && Math.abs(it.y - r.y) <= Math.max(rowTol, it.h * 0.6)) r.items.push(it);
      else rows.push({ y: it.y, items: [it] });
    });
    /* 欄聚類：起點接近同欄；右緣對齊（金額靠右）即使起點差很多也同欄 */
    var colGap = opts.colGap || 18;
    var cols = [];
    its.forEach(function (it) {
      var right = it.x + it.w;
      var c = cols.find(function (c) {
        return Math.abs(c.x - it.x) <= colGap ||
          (it.w > 0 && Math.abs(c.right - right) <= colGap && Math.abs(c.x - it.x) <= 110);
      });
      if (!c) { c = { x: it.x, right: right }; cols.push(c); }
      c.x = Math.min(c.x, it.x); c.right = Math.max(c.right, right);
    });
    cols.sort(function (a, b) { return a.x - b.x; });
    /* #387 格線優先：有完整格線就照格線切欄，不用座標猜 */
    var grid = opts.grid || (opts.shapes ? extractGridLines(opts.shapes) : null);
    var region = gridTableRegion(grid);
    var gridCols = null;
    if (region) {
      var inCount = its.filter(function (it) {
        var cx = it.x + it.w / 2, cy = it.y + it.h / 2;
        return cx >= region.x0 - 2 && cx <= region.x1 + 2 &&
          cy >= region.yTopNorm - 2 && cy <= region.yBotNorm + 2;
      }).length;
      if (inCount >= Math.max(2, its.length * 0.5)) {
        gridCols = [];
        for (var gi = 0; gi + 1 < region.colBounds.length; gi++)
          gridCols.push({ x: region.colBounds[gi], right: region.colBounds[gi + 1] });
        cols = gridCols;
      }
    }
    /* 欄數過多（每字一欄）時併到上限，保留最左欄界 */
    var maxCols = opts.maxCols || 64; /* #387 取消 8 欄上限（64 僅防爆） */
    if (cols.length > maxCols) cols = cols.slice(0, maxCols - 1)
      .concat([{ x: cols[maxCols - 1].x, right: cols[cols.length - 1].right }]);
    function colOf(it) {
      if (gridCols) {
        var cx = it.x + it.w / 2;
        for (var k = 0; k < cols.length; k++)
          if (cx >= cols[k].x - 1 && cx <= cols[k].right + 1) return k;
        return cx < cols[0].x ? 0 : cols.length - 1;
      }
      var ci = 0, best = 1e18, right = it.x + it.w;
      cols.forEach(function (c, k) {
        var d = Math.min(Math.abs(c.x - it.x), Math.abs(c.right - right) + 4);
        if (d < best) { best = d; ci = k; }
      });
      return ci;
    }
    var out = [], styledRows = [], rowHeights = [], merges = [];
    var pageW = opts.pageW || Math.max.apply(null, its.map(function (i) { return i.x + i.w; }));
    rows.forEach(function (r, ri) {
      /* 大段落間距留空白列，保留版面呼吸感 */
      if (ri > 0) {
        var gap = r.y - rows[ri - 1].y;
        var lineH = Math.max(10, r.items[0].h);
        if (gap > lineH * 4.2) {
          out.push(cols.map(function () { return ''; }));
          styledRows.push(cols.map(function () { return styledCell('', {}); }));
          rowHeights.push(Math.min(28, Math.max(8, gap * 0.35)));
        }
      }
      var cells = cols.map(function () { return ''; });
      var cellItems = cols.map(function () { return []; });
      r.items.sort(function (a, b) { return a.x - b.x; }).forEach(function (it) {
        var ci = colOf(it);
        cellItems[ci].push(it);
        cells[ci] = cells[ci] ? cells[ci] + ' ' + it.str : it.str;
      });
      var nonEmpty = cells.filter(function (c) { return c; }).length;
      var maxH = Math.max.apply(null, r.items.map(function (i) { return i.h; }).concat([10]));
      var isHeader = ri === 0 && nonEmpty >= 2 &&
        r.items.some(function (i) { return i.bold; });
      var styled = cells.map(function (text, ci) {
        var list = cellItems[ci];
        var first = list[0] || {};
        return styledCell(text, {
          bold: list.some(function (i) { return i.bold; }) || isHeader,
          italic: list.some(function (i) { return i.italic; }),
          strike: list.some(function (i) { return i.strike; }),
          size: Math.max.apply(null, list.map(function (i) { return i.size || 11; }).concat([11])),
          color: first.color, fill: first.fill || fillAtPoint(grid && grid.fills,
            list.length ? first.x + first.w / 2 : 0, list.length ? first.y + first.h / 2 : 0),
          align: first.align,
          border: gridCols ? 'all' : (nonEmpty >= 2 ? (isHeader ? 'bottom' : 'bottom-light') : null),
          wrap: true
        });
      });
      /* 單欄長行（標題/段落）跨欄合併，照原版面一整行 */
      if (nonEmpty === 1 && cols.length > 1) {
        var only = r.items[0];
        if (only.w > pageW * 0.42 || only.size >= 15) {
          var ci0 = cells.findIndex(function (c) { return c; });
          if (ci0 >= 0 && ci0 < cols.length - 1)
            merges.push({ r: out.length, c: ci0, rowSpan: 1, colSpan: cols.length - ci0 });
        }
      }
      out.push(cells); styledRows.push(styled);
      rowHeights.push(Math.min(64, Math.max(16, maxH * 1.55)));
    });
    var colWidths = cols.map(function (c, k) {
      var nextX = k + 1 < cols.length ? cols[k + 1].x : Math.max(c.right, pageW);
      var pt = gridCols ? Math.max(24, c.right - c.x) : Math.max(42, nextX - c.x);
      return Math.min(72, Math.max(12, Math.round(pt / 6.4 * 10) / 10));
    });
    return { rows: out, cols: cols.length,
      typedRows: out.map(function (r) { return r.map(classifyCellValue); }),
      styledRows: styledRows, colWidths: colWidths,
      rowHeights: rowHeights, merges: merges };
  }
  /* 文字/OCR 項目 -> 可直接餵 buildXlsx 的樣式工作表 */
  function itemsToSheet(items, opts) {
    opts = opts || {};
    var blocks = segmentBlocks(items, opts);
    if (blocks.length <= 1) {
      var t = itemsToTable(items, opts);
      return { rows: t.styledRows, plainRows: t.rows, colWidths: t.colWidths,
        rowHeights: t.rowHeights, merges: t.merges, cols: t.cols };
    }
    /* #387 先切區塊再轉：各區塊自己的欄位，上下堆疊，窄區塊合併跨欄 */
    var tables = blocks.map(function (b) {
      return itemsToTable(b.items, Object.assign({}, opts,
        b.inGrid ? {} : { grid: null, shapes: null }));
    }).filter(function (t) { return t.rows.length; });
    var cols = Math.max.apply(null, tables.map(function (t) { return t.cols; }).concat([1]));
    var widest = tables.reduce(function (a, t) { return t.cols > a.cols ? t : a; }, tables[0]);
    var rows = [], plainRows = [], rowHeights = [], merges = [];
    tables.forEach(function (t, ti) {
      if (ti > 0) {
        rows.push(Array.from({ length: cols }, function () { return styledCell('', {}); }));
        plainRows.push(Array.from({ length: cols }, function () { return ''; }));
        rowHeights.push(8);
      }
      var base = rows.length;
      t.merges.forEach(function (m) {
        merges.push({ r: base + m.r, c: m.c, rowSpan: m.rowSpan, colSpan: m.colSpan });
      });
      t.styledRows.forEach(function (r, ri) {
        var plain = t.rows[ri].slice();
        var cells = r.slice();
        var nonEmpty = plain.filter(function (c) { return c; }).length;
        if (t.cols < cols && nonEmpty === 1)
          merges.push({ r: rows.length, c: 0, rowSpan: 1, colSpan: cols });
        while (cells.length < cols) { cells.push(styledCell('', {})); plain.push(''); }
        rows.push(cells); plainRows.push(plain);
        rowHeights.push(t.rowHeights[ri] || 18);
      });
    });
    var colWidths = widest.colWidths.slice();
    while (colWidths.length < cols) colWidths.push(16);
    return { rows: rows, plainRows: plainRows, colWidths: colWidths,
      rowHeights: rowHeights, merges: merges, cols: cols };
  }
  /* AI 文件結構 -> 樣式工作表：全部區塊照順序排（標題/段落/表格），
     不再只取第一個表格丟掉抬頭、客戶、總計（#238 報價單範例）。 */
  function structureToSheet(structure) {
    var blocks = (structure && structure.blocks) || [];
    var tableCols = 0, ratios = null;
    blocks.forEach(function (b) {
      if (b && b.kind === 'table' && Array.isArray(b.rows)) {
        var bc = b.cols || b.rows.reduce(function (m, r) {
          return Math.max(m, Array.isArray(r) ? r.length : 1); }, 0);
        if (bc >= tableCols) {
          tableCols = bc;
          if (Array.isArray(b.colWidths) && b.colWidths.length) ratios = b.colWidths;
        }
      }
    });
    var cols = Math.max(2, tableCols);
    var rows = [], plainRows = [], rowHeights = [], merges = [];
    function pushRow(cells, height, mergeAll) {
      var plain = cells.map(function (c) { return c.text; });
      while (cells.length < cols) { cells.push(styledCell('', {})); plain.push(''); }
      if (mergeAll && cols > 1)
        merges.push({ r: rows.length, c: 0, rowSpan: 1, colSpan: cols });
      rows.push(cells); plainRows.push(plain); rowHeights.push(height);
    }
    function spacer() { pushRow([styledCell('', {})], 8, false); }
    blocks.forEach(function (b, bi) {
      if (!b) return;
      var st = b.style || {};
      if (b.kind === 'table' && Array.isArray(b.rows)) {
        var baseRow = rows.length;
        b.rows.forEach(function (row, ri) {
          var arr = Array.isArray(row) ? row : [row];
          var isHeader = ri === 0 && b.header !== false;
          var rowText = arr.map(function (c) {
            return c && typeof c === 'object' ? String(c.text || '') : String(c == null ? '' : c);
          }).join(' ');
          var isTotal = /總計|合計|總金額|grand total|^total/i.test(rowText);
          var maxLines = 1;
          var cells = arr.map(function (c, ci) {
            var obj = c && typeof c === 'object' ? c : { text: c == null ? '' : String(c) };
            var cs = obj.style || {};
            /* 依欄寬比例估換行數，列高不足會裁切規格說明（範例2） */
            var ratioSum = ratios ? ratios.reduce(function (a, v) { return a + (Number(v) || 0); }, 0) : 0;
            var colChars = ratios && ratioSum ?
              Math.max(6, 112 * (Number(ratios[ci]) || ratioSum / cols) / ratioSum) *
              (ci === 0 && arr.length < cols ? 4 : 1) : 18;
            String(obj.text || '').split('\n').forEach(function (line) {
              var w = 0;
              for (var ch = 0; ch < line.length; ch++)
                w += line.charCodeAt(ch) > 255 ? 2 : 1;
              maxLines = Math.max(maxLines, Math.ceil(w / colChars));
            });
            if ((obj.colSpan > 1 || obj.rowSpan > 1) && !obj.covered)
              merges.push({ r: baseRow + ri, c: ci,
                rowSpan: obj.rowSpan || 1, colSpan: obj.colSpan || 1 });
            return styledCell(obj.text, {
              bold: cs.bold || isHeader || isTotal, italic: cs.italic,
              strike: cs.strike, size: cs.size || st.size || 11,
              color: cs.color || st.color,
              fill: cs.fill || (isHeader ? (st.fill || 'F2F2F2') : null),
              align: cs.align, valign: cs.valign,
              border: cs.border || b.borders || 'all', wrap: true
            });
          });
          /* 窄表（單號/總計 2 欄）放進寬工作表：首格合併擴展，
             金額落在右側，不擠在左邊兩欄 */
          if (arr.length > 1 && arr.length < cols &&
              !arr.some(function (c) { return c && (c.colSpan > 1 || c.rowSpan > 1); })) {
            var pad = cols - arr.length;
            merges.push({ r: baseRow + ri, c: 0, rowSpan: 1, colSpan: pad + 1 });
            var tail = cells.slice(1);
            cells = [cells[0]];
            for (var pi = 0; pi < pad; pi++) cells.push(styledCell('', {}));
            cells = cells.concat(tail);
          }
          pushRow(cells, Math.max(isHeader ? 24 : 22, maxLines * 16 + 6), false);
        });
      } else if (b.text) {
        var level = b.kind === 'heading' ? Math.min(3, Math.max(1, b.level || 1)) : 0;
        var size = st.size || (level === 1 ? 18 : level === 2 ? 14 : level === 3 ? 12 : 11);
        var text = (b.kind === 'list' ? '• ' : '') + String(b.text);
        pushRow([styledCell(text, {
          bold: st.bold || level > 0, italic: st.italic, strike: st.strike, size: size,
          color: st.color || (level === 1 && st.fill ? 'FFFFFF' : null),
          fill: st.fill, align: st.align || (level === 1 && st.fill ? 'center' : 'left'),
          wrap: true
        })], Math.max(20, size * 1.9, text.split('\n').length * 17), true);
      }
      if (bi < blocks.length - 1 && b.kind !== 'list') spacer();
    });
    var colWidths;
    if (ratios && ratios.length) {
      var sum = ratios.reduce(function (a, v) { return a + (Number(v) || 0); }, 0) || 1;
      colWidths = [];
      for (var k = 0; k < cols; k++)
        colWidths.push(Math.max(9, Math.round(112 * (Number(ratios[k]) || sum / cols) / sum)));
    } else if (cols === 2) colWidths = [76, 30];
    else {
      colWidths = [];
      for (var j = 0; j < cols; j++) colWidths.push(j === 0 ? 52 : Math.max(16, 60 / (cols - 1)));
    }
    return { rows: rows, plainRows: plainRows, colWidths: colWidths,
      rowHeights: rowHeights, merges: merges, cols: cols };
  }

  /* ---------- 版面區塊 -> 文件結構（Word 用） ---------- */
  // blocks: [{text,size?,bold?,x?,y?}] 或既有 blocks 格式 {lines:[{text,size}]}
  function blocksToStructure(blocks) {
    var flat = [];
    (blocks || []).forEach(function (b) {
      if (!b) return;
      if (Array.isArray(b.lines)) b.lines.forEach(function (l) {
        flat.push({ text: String(l.text || '').trim(), size: l.size || b.size || 12, bold: !!l.bold });
      });
      else if (b.text) flat.push({ text: String(b.text).trim(), size: b.size || 12, bold: !!b.bold });
      else if (Array.isArray(b.rows)) flat.push({ table: b.rows });
    });
    flat = flat.filter(function (f) { return f.table || f.text; });
    var sizes = flat.filter(function (f) { return f.size; }).map(function (f) { return f.size; }).sort(function (a, b) { return a - b; });
    var body = sizes.length ? sizes[Math.floor(sizes.length * 0.25)] : 12;
    return flat.map(function (f) {
      if (f.table) return { kind: 'table', rows: f.table };
      var ratio = f.size / body;
      if (/^([•·\-*▪◦]|\d+[.)、])\s*/.test(f.text) && ratio < 1.25)
        return { kind: 'list', text: f.text.replace(/^([•·\-*▪◦]|\d+[.)、])\s*/, '') };
      if (ratio >= 1.6) return { kind: 'heading', level: 1, text: f.text };
      if (ratio >= 1.3) return { kind: 'heading', level: 2, text: f.text };
      if (ratio >= 1.15 && f.text.length <= 60) return { kind: 'heading', level: 3, text: f.text };
      return { kind: 'paragraph', text: f.text };
    });
  }

  /* ---------- AI 視覺模型介面（#238 1:1 還原加強） ----------
     提示詞要求完整區塊+表格結構+樣式；parseAiStructure 做 JSON
     驗證修復（欄數一致、補齊缺格、合併夾限、金額型別），修復
     處數記在 obj.repairs，驗證不過（無 blocks）回 null，匯出端
     明說需啟動視覺模型，不靜默產糟糕檔。 */
  var BORDER_MODES = ['all', 'horizontal', 'vertical', 'outer', 'bottom', 'none'];
  function sanitizeStyle(st) {
    st = st || {};
    var out = {};
    ['bold', 'italic', 'strike', 'wrap'].forEach(function (k) { if (st[k]) out[k] = true; });
    if (typeof st.size === 'number' && isFinite(st.size))
      out.size = Math.min(48, Math.max(7, st.size));
    if (normColor(st.color)) out.color = normColor(st.color);
    if (normColor(st.fill)) out.fill = normColor(st.fill);
    if (normAlign(st.align)) out.align = st.align;
    if (['top', 'center', 'bottom'].indexOf(st.valign) >= 0) out.valign = st.valign;
    if (BORDER_MODES.indexOf(st.border) >= 0) out.border = st.border;
    return out;
  }
  function sanitizeCell(c) {
    var obj = c && typeof c === 'object' ? c : { text: c };
    var text = obj.text != null ? obj.text : (obj.value != null && typeof obj.value !== 'object' ? obj.value : '');
    var cell = { text: String(text == null ? '' : text).slice(0, 1000),
                 style: sanitizeStyle(obj.style) };
    var cs = Math.floor(Number(obj.colSpan) || 1), rs = Math.floor(Number(obj.rowSpan) || 1);
    if (cs > 1) cell.colSpan = cs;
    if (rs > 1) cell.rowSpan = rs;
    var t = classifyCellValue(cell.text);
    if (t.type !== 'text' && t.type !== 'empty') {
      cell.valueType = t.type; cell.value = t.value;
    }
    return cell;
  }
  function docPrompt(target) {
    return '你是文件版面 1:1 還原助手。看這頁文件（可能是圖片型 PDF 或掃描報價單），' +
      '把整頁照原版面轉成 ' + target + '，只回一個 JSON 物件，不要 markdown、不要說明：' +
      '{"blocks":[' +
      '{"kind":"heading","level":1,"text":"標題","style":{"bold":true,"size":18,"color":"FFFFFF","fill":"000000","align":"center"}},' +
      '{"kind":"paragraph","text":"公司/客戶/日期等資訊","style":{"size":11,"align":"left"}},' +
      '{"kind":"list","text":"條款一項","style":{"size":10}},' +
      '{"kind":"table","header":true,"borders":"all|horizontal|vertical|outer|none",' +
      '"colWidths":[10,30,25,10,10,15],"rows":[[{"text":"表頭","colSpan":1,"rowSpan":1,' +
      '"style":{"bold":true,"size":11,"color":null,"fill":"F2F2F2","align":"center","valign":"center","strike":false}}]]}]}。' +
      '完整性規則：抬頭/LOGO文字、文件標題橫幅、單號/日期/客戶/公司資訊、每一個表格、' +
      '小計/稅額/總計、付款與保固條款、簽名與日期欄、頁尾，全部照由上而下、由左而右順序收進 blocks，不要只給表格，不要漏掉任何看得到的文字。' +
      '表格規則：逐列逐格填 rows，每列格數必須相同（等於欄數）；空白格也要給 {"text":""}，空白編號列也要保留；' +
      'colWidths 長度必須等於欄數，數字是各欄視覺寬度比例（寬欄給大數字）；' +
      '合併儲存格：左上格給 colSpan/rowSpan，被合併涵蓋的位置仍給 {"text":""} 佔位；' +
      '第一列是表頭時 header=true 並給表頭 fill/粗體；borders 照原表框線（全格線 all、只有橫線 horizontal、無框線 none）；' +
      '兩欄價格表（描述+金額）也是 table。' +
      '樣式規則：style 給實際看到的 bold/size（約略 pt，標題大、內文約 10-12）/color/fill（6 碼 hex，無底色填 null）/' +
      'align（金額與數字靠右 right、數量單位置中 center、文字靠左 left）/刪除線 strike=true 並保留原文；' +
      '標題橫幅有底色時 fill 給底色、color 給字色。' +
      '內容規則：數字金額照原文保留（$、千分位、小數、贈送等文字不要改、不要自行計算或更正總計）；' +
      '格內多行用 \\n 分行；手寫字盡力辨識，看不清的格填 ""，不要臆造頁面上沒有的內容。';
  }
  function aiPrompt(kind) {
    if (kind === 'sheet') return docPrompt('Excel');
    return docPrompt('Word');
  }
  var AI_RETRY_SUFFIX = '再次提醒：只回一個完整 JSON 物件，不要 markdown 圍欄、不要說明、不要中途截斷。';
  function extractJson(text) {
    var raw = String(text || '').replace(/```(?:json)?/gi, '').trim();
    var candidates = [raw];
    var a = raw.indexOf('{'), b = raw.lastIndexOf('}');
    if (a >= 0 && b > a) candidates.push(raw.slice(a, b + 1));
    for (var i = 0; i < candidates.length; i++) {
      try { return JSON.parse(candidates[i]); } catch (e) { /* 試修復版 */ }
      try { return JSON.parse(candidates[i].replace(/,\s*([}\]])/g, '$1')); }
      catch (e) { /* 下一個候選 */ }
    }
    return null;
  }
  /* 文件 blocks 驗證修復：欄數以最長列/colWidths 為準補齊缺格、
     colWidths 補到欄數、合併 span 夾限並標 covered、金額型別標記 */
  function repairDocBlocks(blocks, repairs) {
    var out = [];
    (blocks || []).forEach(function (b) {
      if (!b || typeof b !== 'object') { repairs.push('丟棄無效區塊'); return; }
      var kind = b.kind || b.type;
      if (['heading', 'paragraph', 'list', 'table'].indexOf(kind) < 0) {
        repairs.push('丟棄未知區塊 ' + kind); return;
      }
      if (kind !== 'table') {
        var text = String(b.text != null ? b.text :
          (b.content != null ? b.content : '')).slice(0, 4000);
        if (!text.trim()) { repairs.push('丟棄空白文字區塊'); return; }
        out.push({ kind: kind, level: Math.min(3, Math.max(1, Math.floor(b.level) || 1)),
                   text: text, style: sanitizeStyle(b.style) });
        return;
      }
      var rawRows = Array.isArray(b.rows) ? b.rows : [];
      var rows = rawRows.slice(0, 500).map(function (row) {
        var cells = Array.isArray(row) ? row :
          (row && Array.isArray(row.cells) ? row.cells :
           (row && Array.isArray(row.columns) ? row.columns : [row]));
        return cells.slice(0, 16).map(sanitizeCell);
      }).filter(function (r) { return r.length; });
      if (!rows.length) { repairs.push('丟棄空表格'); return; }
      var widths = (Array.isArray(b.colWidths) ? b.colWidths : [])
        .map(Number).filter(function (v) { return isFinite(v) && v > 0 && v < 1000; })
        .slice(0, 16);
      var cols = Math.max.apply(null, rows.map(function (r) { return r.length; })
        .concat([widths.length, 1]));
      rows.forEach(function (r) {
        while (r.length < cols) {
          r.push({ text: '', style: {} });
          repairs.push('表格缺格補齊');
        }
      });
      if (widths.length !== cols) {
        var avg = widths.length ?
          widths.reduce(function (x, y) { return x + y; }, 0) / widths.length : 10;
        while (widths.length < cols) widths.push(Math.round(avg * 10) / 10);
        widths = widths.slice(0, cols);
        repairs.push('欄寬比例補齊到 ' + cols + ' 欄');
      }
      /* 合併夾限 + covered 標記（重疊 span 縮到不重疊） */
      var covered = {};
      rows.forEach(function (r, ri) {
        r.forEach(function (c, ci) {
          if (covered[ri + ':' + ci]) {
            if (c.text) repairs.push('合併涵蓋格文字清除');
            c.text = ''; delete c.value; delete c.valueType;
            delete c.colSpan; delete c.rowSpan; c.covered = true;
            return;
          }
          var cs = Math.min(c.colSpan || 1, cols - ci);
          var rs = Math.min(c.rowSpan || 1, rows.length - ri);
          while (cs > 1 && covered[ri + ':' + (ci + cs - 1)]) cs--;
          while (rs > 1 && covered[(ri + rs - 1) + ':' + ci]) rs--;
          if ((c.colSpan || 1) !== cs || (c.rowSpan || 1) !== rs)
            repairs.push('合併範圍夾限');
          if (cs > 1) c.colSpan = cs; else delete c.colSpan;
          if (rs > 1) c.rowSpan = rs; else delete c.rowSpan;
          for (var dr = 0; dr < rs; dr++) for (var dc = 0; dc < cs; dc++)
            if (dr || dc) covered[(ri + dr) + ':' + (ci + dc)] = true;
        });
      });
      if (!rows.some(function (r) { return r.some(function (c) { return c.text.trim(); }); })) {
        repairs.push('丟棄全空表格'); return;
      }
      out.push({ kind: 'table', header: b.header !== false, cols: cols,
        borders: BORDER_MODES.indexOf(b.borders) >= 0 ? b.borders : 'all',
        colWidths: widths, rows: rows, style: sanitizeStyle(b.style) });
    });
    return out;
  }
  function parseAiStructure(text, kind) {
    if (!text) return null;
    var obj = extractJson(text);
    if (!obj || typeof obj !== 'object') return null;
    if (!Array.isArray(obj.blocks) || !obj.blocks.length) return null;
    var repairs = [];
    obj.blocks = repairDocBlocks(obj.blocks, repairs);
    obj.repairs = repairs;
    return obj.blocks.length ? obj : null;
  }

  /* ---------- AI 結構 -> 既有 blocks 格式（Word 匯出用） ---------- */
  function structureToBlocks(structure) {
    var blocks = (structure && structure.blocks) || structure || [];
    var out = [], listBuf = [];
    function flushList() {
      if (listBuf.length) { out.push({ type: 'list', items: listBuf }); listBuf = []; }
    }
    (Array.isArray(blocks) ? blocks : []).forEach(function (b) {
      if (!b) return;
      if (b.kind === 'list') { if (b.text) listBuf.push(String(b.text)); return; }
      flushList();
      if (b.kind === 'heading')
        out.push({ type: 'heading', level: Math.min(3, Math.max(1, b.level || 1)),
          text: String(b.text || ''), style: sanitizeStyle(b.style) });
      else if (b.kind === 'table' && Array.isArray(b.rows)) {
        var rows = [], rowStyles = [], cellSpans = [];
        b.rows.forEach(function (r) {
          var cells = (Array.isArray(r) ? r : [r]).map(sanitizeCell);
          rows.push(cells.map(function (c) { return c.text; }));
          rowStyles.push(cells.map(function (c) { return c.style; }));
          cellSpans.push(cells.map(function (c, ci) {
            return { colSpan: c.colSpan || 1, rowSpan: c.rowSpan || 1,
                     covered: !!c.covered ||
                       (r[ci] && typeof r[ci] === 'object' && !!r[ci].covered) };
          }));
        });
        out.push({ type: 'table', rows: rows, rowStyles: rowStyles,
          cellSpans: cellSpans, header: b.header !== false,
          borders: BORDER_MODES.indexOf(b.borders) >= 0 ? b.borders : 'all',
          colWidths: Array.isArray(b.colWidths) ? b.colWidths : null,
          style: sanitizeStyle(b.style) });
      }
      else if (b.text) out.push({ type: 'para', text: String(b.text),
        style: sanitizeStyle(b.style) });
    });
    flushList();
    return out.filter(function (b) { return b.type === 'table' ? b.rows.length : (b.items || b.text); });
  }


  /* ---------- 文字型優先：AI 只補樣式（#238 wang 實測） ----------
     文字型 PDF 程式照座標抽的文字/欄位比 AI 看圖猜的準；AI 整批
     取代反而更糟。故有文字層時保留程式結果的文字、欄位、合併、
     欄寬列高，AI 樣式只套到文字對得上的格子/區塊；AI 改字、
     漏字、幻覺的格子一律不採用（rejected 計數）。圖片型無文字
     層才由匯出端整批採用 AI 結構。 */
  function normMatchText(t) {
    return String(t == null ? '' : t).toLowerCase()
      .replace(/[\s　]+/g, '')
      .replace(/[，。、；：！？·・|｜\-—_~～'"“”‘’()（）\[\]【】{}<>《》/\\]/g, '');
  }
  function styleOnly(st) {
    var out = sanitizeStyle(st || {});
    if (st && st.border && BORDER_MODES.indexOf(st.border) < 0 &&
        ['bottom', 'bottom-light'].indexOf(st.border) >= 0) out.border = st.border;
    return out;
  }
  function applyStyleOnly(cell, aiStyle) {
    var st = styleOnly(aiStyle), applied = 0;
    ['bold', 'italic', 'strike', 'wrap', 'size', 'color', 'fill',
     'align', 'valign', 'border'].forEach(function (k) {
      if (st[k] != null && st[k] !== '' && cell.style[k] !== st[k]) {
        cell.style[k] = st[k]; applied++;
      }
    });
    return applied;
  }
  function mergeAiStylesIntoSheet(sheet, structure) {
    if (!sheet || !structure) return { sheet: sheet, applied: 0, rejected: 0 };
    var out = JSON.parse(JSON.stringify(sheet));
    var aiSheet = structureToSheet(structure);
    var byText = {};
    out.rows.forEach(function (row, ri) {
      row.forEach(function (cell, ci) {
        var key = normMatchText(cell && cell.text);
        if (key) (byText[key] = byText[key] || []).push({ ri: ri, ci: ci, cell: cell });
      });
    });
    var applied = 0, rejected = 0;
    aiSheet.rows.forEach(function (row, ri) {
      row.forEach(function (aiCell, ci) {
        var key = normMatchText(aiCell && aiCell.text);
        if (!key) return;
        var cands = byText[key];
        if (!cands || !cands.length) { rejected++; return; }
        var best = cands[0], bestD = 1e18;
        cands.forEach(function (c) {
          var d = Math.abs(c.ri - ri) * 4 + Math.abs(c.ci - ci);
          if (d < bestD) { bestD = d; best = c; }
        });
        if (applyStyleOnly(best.cell, aiCell.style)) applied++;
      });
    });
    return { sheet: out, applied: applied, rejected: rejected };
  }
  function mergeAiStylesIntoBlocks(blocks, structure) {
    if (!blocks || !structure) return { blocks: blocks, applied: 0, rejected: 0 };
    var out = JSON.parse(JSON.stringify(blocks));
    var aiBlocks = structureToBlocks(structure);
    var textTargets = [], cellTargets = [];
    out.forEach(function (b) {
      if (b.type === 'table') {
        (b.rows || []).forEach(function (row, ri) {
          row.forEach(function (text, ci) {
            var key = normMatchText(text && text.text != null ? text.text : text);
            if (!key) return;
            b.rowStyles = b.rowStyles || [];
            b.rowStyles[ri] = b.rowStyles[ri] || [];
            if (!b.rowStyles[ri][ci]) b.rowStyles[ri][ci] = {};
            cellTargets.push({ key: key, ri: ri, ci: ci,
              style: b.rowStyles[ri][ci], block: b });
          });
        });
      } else if (b.text) {
        var key2 = normMatchText(b.text);
        if (key2) { b.style = b.style || {};
          textTargets.push({ key: key2, style: b.style }); }
      } else if (b.items) {
        b.items.forEach(function (t) {
          var k = normMatchText(t);
          if (k) textTargets.push({ key: k, style: null });
        });
      }
    });
    var applied = 0, rejected = 0;
    function applyTo(targets, key, aiStyle, ri, ci) {
      var cands = targets.filter(function (t) { return t.key === key; });
      if (!cands.length) { rejected++; return; }
      var best = cands[0], bestD = 1e18;
      cands.forEach(function (c) {
        var d = ri == null ? 0 :
          Math.abs((c.ri || 0) - ri) * 4 + Math.abs((c.ci || 0) - ci);
        if (d < bestD) { bestD = d; best = c; }
      });
      if (best.style) {
        var holder = { style: best.style };
        if (applyStyleOnly(holder, aiStyle)) applied++;
      }
      return best;
    }
    aiBlocks.forEach(function (b) {
      if (b.type === 'table') {
        var matchedBlock = null;
        (b.rows || []).forEach(function (row, ri) {
          row.forEach(function (text, ci) {
            var key = normMatchText(text);
            if (!key) return;
            var hit = applyTo(cellTargets, key,
              (b.rowStyles && b.rowStyles[ri] && b.rowStyles[ri][ci]) || {}, ri, ci);
            if (hit && hit.block) matchedBlock = hit.block;
          });
        });
        /* 框線是樣式可補；欄寬/合併屬結構，保留程式結果 */
        if (matchedBlock && b.borders && matchedBlock.borders !== b.borders) {
          matchedBlock.borders = b.borders; applied++;
        }
      } else if (b.type === 'list') {
        (b.items || []).forEach(function (t) {
          var key = normMatchText(t);
          if (key) applyTo(textTargets, key, {});
        });
      } else if (b.text) {
        var key3 = normMatchText(b.text);
        if (key3) applyTo(textTargets, key3, b.style || {});
      }
    });
    return { blocks: out, applied: applied, rejected: rejected };
  }



  /* ---------- 表格還原設計第 3、4 步（#238 wang 核准） ----------
     第3步：AI 只能回固定 JSON 表格規格，llama.cpp 以 JSON schema
     格式限制綁住輸出（llm-core/Rust 只對 llama 引擎送
     response_format），格式不合由匯出端重試。
     第4步：成品規格轉預覽圖與原頁並排，視覺模型只回差異修正
     規格（fixes），程式套用後再比對，2~3 輪、無修正就停；
     快速模式跳過比對。文字型修正不得改文字（allowText=false，
     改字計入 rejected），圖片型才可修辨識文字。 */
  function docJsonSchema() {
    var style = { type: 'object', additionalProperties: false, properties: {
      bold: { type: 'boolean' }, italic: { type: 'boolean' },
      strike: { type: 'boolean' }, size: { type: 'number' },
      color: { type: ['string', 'null'] }, fill: { type: ['string', 'null'] },
      align: { type: 'string', enum: ['left', 'center', 'right'] },
      valign: { type: 'string', enum: ['top', 'center', 'bottom'] } } };
    var cell = { type: 'object', additionalProperties: false,
      required: ['text'], properties: {
        text: { type: 'string' }, colSpan: { type: 'integer', minimum: 1 },
        rowSpan: { type: 'integer', minimum: 1 }, style: style } };
    return { type: 'object', additionalProperties: false, required: ['blocks'],
      properties: { blocks: { type: 'array', items: {
        type: 'object', additionalProperties: false, required: ['kind'],
        properties: {
          kind: { type: 'string', enum: ['heading', 'paragraph', 'list', 'table'] },
          level: { type: 'integer', minimum: 1, maximum: 3 },
          text: { type: 'string' }, style: style,
          header: { type: 'boolean' },
          borders: { type: 'string', enum: BORDER_MODES.slice() },
          colWidths: { type: 'array', items: { type: 'number', exclusiveMinimum: 0 } },
          rows: { type: 'array', items: { type: 'array', items: cell } } } } } } };
  }
  function comparePrompt() {
    return '你是表格還原比對助手。第一張圖是原文件頁，第二張圖是依目前表格規格畫出的成品預覽。' +
      '逐格比對：欄寬比例、合併格、標題列底色、框線、對齊、粗體、字級、文字錯漏。' +
      '只回一個 JSON 物件，不要 markdown、不要說明：' +
      '{"done":false,"fixes":[{"block":0,"row":0,"col":0,"style":{"fill":"D9E2F3","align":"center","bold":true},' +
      '"colSpan":1,"rowSpan":1,"text":"修正後文字（僅圖片型辨識錯誤時給）"},' +
      '{"block":1,"colWidths":[20,50,30],"borders":"all|horizontal|vertical|outer|none","header":true}]}。' +
      'block/row/col 是規格裡的索引（由 0 起）；只給真的有差異的修正，不要重給整份規格；' +
      '兩圖已一致時回 {"done":true,"fixes":[]}。';
  }
  function parseCompareFixes(text) {
    var obj = extractJson(text);
    if (!obj || typeof obj !== 'object' || !Array.isArray(obj.fixes)) return null;
    return { done: !!obj.done, fixes: obj.fixes.slice(0, 200) };
  }
  function applyCompareFixes(structure, parsed, opts) {
    opts = opts || {};
    var blocks = (structure && structure.blocks) || [];
    var applied = 0, rejected = 0;
    ((parsed && parsed.fixes) || []).forEach(function (f) {
      if (!f || typeof f !== 'object') { rejected++; return; }
      var b = blocks[Math.floor(f.block)];
      if (!b) { rejected++; return; }
      var touched = false;
      if (b.kind === 'table') {
        if (Array.isArray(f.colWidths) && f.colWidths.length === (b.cols || f.colWidths.length)) {
          var w = f.colWidths.map(Number);
          if (w.every(function (v) { return isFinite(v) && v > 0 && v < 1000; })) {
            b.colWidths = w; touched = true;
          } else rejected++;
        }
        if (BORDER_MODES.indexOf(f.borders) >= 0) { b.borders = f.borders; touched = true; }
        if (typeof f.header === 'boolean') { b.header = f.header; touched = true; }
        var row = Array.isArray(b.rows) ? b.rows[Math.floor(f.row)] : null;
        var cell = row ? row[Math.floor(f.col)] : null;
        if (cell && typeof cell === 'object') {
          if (f.style && typeof f.style === 'object') {
            cell.style = Object.assign({}, cell.style, sanitizeStyle(f.style));
            touched = true;
          }
          ['colSpan', 'rowSpan'].forEach(function (k) {
            var v = Math.floor(Number(f[k]) || 0);
            if (v >= 1 && v <= 16) {
              if (v > 1) cell[k] = v; else delete cell[k];
              touched = true;
            }
          });
          if (typeof f.text === 'string' && f.text !== cell.text) {
            if (opts.allowText) {
              cell.text = f.text.slice(0, 1000);
              var t = classifyCellValue(cell.text);
              if (t.type !== 'text' && t.type !== 'empty') {
                cell.valueType = t.type; cell.value = t.value;
              } else { delete cell.value; delete cell.valueType; }
              touched = true;
            } else rejected++;
          }
        } else if (f.row != null || f.col != null) rejected++;
      } else {
        if (f.style && typeof f.style === 'object') {
          b.style = Object.assign({}, b.style, sanitizeStyle(f.style));
          touched = true;
        }
        if (typeof f.text === 'string' && f.text !== b.text) {
          if (opts.allowText) { b.text = f.text.slice(0, 4000); touched = true; }
          else rejected++;
        }
      }
      if (touched) applied++; else if (!rejected) rejected++;
    });
    /* 合併修正後重新驗證修復（covered/夾限），文字不被改動 */
    if (applied && structure && Array.isArray(structure.blocks)) {
      var repairs = [];
      structure.blocks = repairDocBlocks(structure.blocks, repairs);
      structure.repairs = (structure.repairs || []).concat(repairs);
    }
    return { structure: structure, applied: applied, rejected: rejected };
  }

  var api = { classifyCellValue: classifyCellValue, itemsToTable: itemsToTable,
    blocksToStructure: blocksToStructure, aiPrompt: aiPrompt, parseAiStructure: parseAiStructure,
    structureToBlocks: structureToBlocks, itemsToSheet: itemsToSheet,
    structureToSheet: structureToSheet, styledCell: styledCell,
    mergeAiStylesIntoSheet: mergeAiStylesIntoSheet,
    mergeAiStylesIntoBlocks: mergeAiStylesIntoBlocks, normMatchText: normMatchText,
    repairDocBlocks: repairDocBlocks, extractGridLines: extractGridLines,
    gridTableRegion: gridTableRegion, segmentBlocks: segmentBlocks, AI_RETRY_SUFFIX: AI_RETRY_SUFFIX,
    docJsonSchema: docJsonSchema, comparePrompt: comparePrompt,
    parseCompareFixes: parseCompareFixes, applyCompareFixes: applyCompareFixes, sanitizeStyle: sanitizeStyle, sanitizeCell: sanitizeCell, cleanOcrItems: cleanOcrItems, };
  global.AiConvertCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
