/* 裁切／分割頁面核心（#381，設計 v5）：純邏輯，瀏覽器與 node 共用。
   邊距裁切與 X/Y 線分割是兩個功能、同一對話框兩分頁。
   分割後每塊變一頁，保持原尺寸（新頁寬高＝原頁面上實際占的寬高），
   不放大不縮小；改尺寸由使用者另用「調整頁面尺寸」。 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.CropSplitCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var MAX_LINES = 10; /* X、Y 各最多 10 條線（wang 指定） */
  var EPS = 0.002;

  function clampFrac(v) { return Math.max(0.01, Math.min(0.99, v)); }
  function sortLines(lines) {
    var out = [];
    (lines || []).map(clampFrac).sort(function (a, b) { return a - b; })
      .forEach(function (v) {
        if (!out.length || v - out[out.length - 1] > EPS) out.push(v);
      });
    return out.slice(0, MAX_LINES);
  }
  /* 按鈕新增線條：放在最大空隙中央；已滿 10 條回 null */
  function addLine(lines) {
    var cur = sortLines(lines);
    if (cur.length >= MAX_LINES) return null;
    var pts = [0].concat(cur, [1]), best = 0.5, bestGap = -1;
    for (var i = 0; i + 1 < pts.length; i++) {
      var gap = pts[i + 1] - pts[i];
      if (gap > bestGap) { bestGap = gap; best = (pts[i] + pts[i + 1]) / 2; }
    }
    return sortLines(cur.concat([best]));
  }
  function removeLine(lines, idx) {
    var cur = sortLines(lines);
    if (idx < 0 || idx >= cur.length) return cur;
    cur.splice(idx, 1);
    return cur;
  }
  /* 快速切塊：2=左右、4=2x2、6=3x2、9=3x3 */
  function quickBlocks(n) {
    var cols = { 2: 2, 4: 2, 6: 3, 9: 3 }[n];
    var rows = { 2: 1, 4: 2, 6: 2, 9: 3 }[n];
    if (!cols) return null;
    var x = [], y = [], i;
    for (i = 1; i < cols; i++) x.push(i / cols);
    for (i = 1; i < rows; i++) y.push(i / rows);
    return { x: x, y: y };
  }
  /* 切中間一半（可疊加）：X 軸=垂直線 50% 左右分，Y 軸=水平線 50% 上下分。
     已有 50% 線時再按＝取消該軸。 */
  function toggleHalf(lines) {
    var cur = sortLines(lines);
    var at = cur.findIndex(function (v) { return Math.abs(v - 0.5) < 0.01; });
    if (at >= 0) { cur.splice(at, 1); return { lines: cur, on: false }; }
    if (cur.length >= MAX_LINES) return { lines: cur, on: false, full: true };
    return { lines: sortLines(cur.concat([0.5])), on: true };
  }
  function hasHalf(lines) {
    return sortLines(lines).some(function (v) { return Math.abs(v - 0.5) < 0.01; });
  }
  /* 平均分配：線數不變，位置均分 */
  function distribute(lines) {
    var n = sortLines(lines).length, out = [];
    for (var i = 1; i <= n; i++) out.push(i / (n + 1));
    return out;
  }
  /* 線 -> 儲存格（檢視座標，左上原點，分數）：列優先編號 1..N */
  function cells(xLines, yLines) {
    var xs = [0].concat(sortLines(xLines), [1]);
    var ys = [0].concat(sortLines(yLines), [1]);
    var out = [];
    for (var r = 0; r + 1 < ys.length; r++)
      for (var c = 0; c + 1 < xs.length; c++)
        out.push({ col: c, row: r, x0: xs[c], x1: xs[c + 1],
          y0: ys[r], y1: ys[r + 1], n: out.length + 1 });
    return out;
  }
  /* 檢視分數矩形 -> PDF 裁切框（未旋轉底頁座標，左下原點，含 ox/oy）。
     vs: {w,h,rot,baseW,baseH,ox,oy}（pageViewSize 形狀）。
     回傳 {x,y,w,h}，w/h 為該塊在原頁面上的實際尺寸（不縮放）。 */
  function viewRectToPdfCrop(rect, vs) {
    var vx0 = rect.x0 * vs.w, vx1 = rect.x1 * vs.w;
    var vy0 = rect.y0 * vs.h, vy1 = rect.y1 * vs.h; /* 檢視：左上原點 */
    var W = vs.baseW, H = vs.baseH, rot = ((vs.rot % 360) + 360) % 360;
    var x, y, w, h;
    if (rot === 90) { x = vy0; y = vx0; w = vy1 - vy0; h = vx1 - vx0; }
    else if (rot === 180) { x = W - vx1; y = vy0; w = vx1 - vx0; h = vy1 - vy0; }
    else if (rot === 270) { x = W - vy1; y = H - vx1; w = vy1 - vy0; h = vx1 - vx0; }
    else { x = vx0; y = H - vy1; w = vx1 - vx0; h = vy1 - vy0; }
    return { x: x + (vs.ox || 0), y: y + (vs.oy || 0), w: w, h: h };
  }
  /* 邊距（pt，檢視方向）-> 裁切框；任一邊過大時夾住至少留 10pt */
  function marginsToCrop(mg, vs) {
    var l = Math.max(0, mg.left || 0), r = Math.max(0, mg.right || 0);
    var t = Math.max(0, mg.top || 0), b = Math.max(0, mg.bottom || 0);
    if (l + r > vs.w - 10) { var s = (vs.w - 10) / (l + r); l *= s; r *= s; }
    if (t + b > vs.h - 10) { var s2 = (vs.h - 10) / (t + b); t *= s2; b *= s2; }
    return viewRectToPdfCrop(
      { x0: l / vs.w, x1: 1 - r / vs.w, y0: t / vs.h, y1: 1 - b / vs.h }, vs);
  }
  /* 裁切框 -> 邊距（pt，檢視方向）：marginsToCrop 的反函數，
     重開裁切對話框還原既有邊距用（#402）。vs 為完整原頁檢視尺寸。 */
  function cropToMargins(crop, vs) {
    var W = vs.baseW, H = vs.baseH, rot = ((vs.rot % 360) + 360) % 360;
    var x = crop.x - (vs.ox || 0), y = crop.y - (vs.oy || 0);
    var vx0, vy0, vx1, vy1;
    if (rot === 90) { vx0 = y; vy0 = x; vx1 = y + crop.h; vy1 = x + crop.w; }
    else if (rot === 180) { vx0 = W - x - crop.w; vy0 = y; vx1 = W - x; vy1 = y + crop.h; }
    else if (rot === 270) { vx0 = H - y - crop.h; vy0 = W - x - crop.w; vx1 = H - y; vy1 = W - x; }
    else { vx0 = x; vy0 = H - y - crop.h; vx1 = x + crop.w; vy1 = H - y; }
    return { left: Math.max(0, vx0), right: Math.max(0, vs.w - vx1),
      top: Math.max(0, vy0), bottom: Math.max(0, vs.h - vy1) };
  }
  /* 去白邊：掃描 RGBA 像素找非白內容邊界，回傳分數邊距（找不到回 null） */
  function whiteMargins(data, w, h, threshold) {
    var th = threshold == null ? 248 : threshold;
    var minX = w, minY = h, maxX = -1, maxY = -1;
    for (var yy = 0; yy < h; yy++) {
      for (var xx = 0; xx < w; xx++) {
        var i = (yy * w + xx) * 4;
        if (data[i + 3] < 10) continue;
        if (data[i] < th || data[i + 1] < th || data[i + 2] < th) {
          if (xx < minX) minX = xx;
          if (xx > maxX) maxX = xx;
          if (yy < minY) minY = yy;
          if (yy > maxY) maxY = yy;
        }
      }
    }
    if (maxX < 0) return null;
    return { left: minX / w, right: (w - 1 - maxX) / w,
      top: minY / h, bottom: (h - 1 - maxY) / h };
  }
  /* 頁面範圍＋奇偶子集 -> 索引（rangeText 如 1-3,5；空=全部） */
  function rangeIndices(rangeText, total, subset, current) {
    var idx = [];
    var text = String(rangeText || '').trim();
    if (!text || text === 'all') { for (var i = 0; i < total; i++) idx.push(i); }
    else if (text === 'current') { if (current >= 0 && current < total) idx = [current]; }
    else {
      var seen = {};
      text.split(/[,，]/).forEach(function (part) {
        var m = part.trim().match(/^(\d+)\s*-\s*(\d*)$/);
        if (m) {
          var a = Math.max(1, +m[1]), b = m[2] ? Math.min(total, +m[2]) : total;
          for (var k = a; k <= b; k++) if (!seen[k]) { seen[k] = 1; idx.push(k - 1); }
        } else if (/^\d+$/.test(part.trim())) {
          var v = +part.trim();
          if (v >= 1 && v <= total && !seen[v]) { seen[v] = 1; idx.push(v - 1); }
        }
      });
      idx.sort(function (a, b) { return a - b; });
    }
    if (subset === 'odd') idx = idx.filter(function (i) { return i % 2 === 0; });
    if (subset === 'even') idx = idx.filter(function (i) { return i % 2 === 1; });
    return idx;
  }
  /* 分割套用：indices 每頁換成 cells 塊（cloneFn(pg, cell, vs) 回傳新頁）。
     回傳 {pages, added}；書籤位移由呼叫端用 bookmarkShift 處理。 */
  function splitPageList(pages, indices, xLines, yLines, vsOf, cloneFn) {
    var cs = cells(xLines, yLines);
    var target = {};
    indices.forEach(function (i) { target[i] = true; });
    var out = [], added = 0;
    pages.forEach(function (pg, i) {
      if (!target[i] || cs.length < 2) { out.push(pg); return; }
      var vs = vsOf(pg, i);
      cs.forEach(function (cell) { out.push(cloneFn(pg, cell, vs, i)); });
      added += cs.length - 1;
    });
    return { pages: out, added: added, cellsPerPage: cs.length };
  }
  /* 分割後書籤頁碼位移：被分割頁之前的書籤不動，該頁書籤指第一塊，
     之後每跨一張被分割頁 +（塊數-1） */
  function bookmarkShift(bookmarks, indices, cellsPerPage) {
    var sorted = indices.slice().sort(function (a, b) { return a - b; });
    return (bookmarks || []).map(function (bm) {
      var shift = 0;
      sorted.forEach(function (i) { if (bm.page > i) shift += cellsPerPage - 1; });
      return Object.assign({}, bm, { page: bm.page + shift });
    });
  }
  return { MAX_LINES: MAX_LINES, sortLines: sortLines, addLine: addLine,
    removeLine: removeLine, quickBlocks: quickBlocks, toggleHalf: toggleHalf,
    hasHalf: hasHalf, distribute: distribute, cells: cells,
    viewRectToPdfCrop: viewRectToPdfCrop, marginsToCrop: marginsToCrop,
    cropToMargins: cropToMargins,
    whiteMargins: whiteMargins, rangeIndices: rangeIndices,
    splitPageList: splitPageList, bookmarkShift: bookmarkShift };
});
