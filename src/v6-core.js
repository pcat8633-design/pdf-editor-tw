/* 繁中 PDF 編輯器 v6 共用邏輯（瀏覽器與 Node）：
   書籤批次工具、頁面操作、工作階段、註解摘要。純函式，不碰 DOM/PDF 物件。 */
(function (global) {
'use strict';

function clone(x) { return JSON.parse(JSON.stringify(x == null ? null : x)); }
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

/* ---------- 書籤批次工具 ----------
   書籤模型：{title, page(0-based), depth, zoom?, actionUrl?, collapsed?} */
function bmList(bms) { return (bms || []).map(function (b) { return Object.assign({}, b); }); }

function bmAddPrefixSuffix(bms, prefix, suffix) {
  return bmList(bms).map(function (b) {
    b.title = String(prefix || '') + b.title + String(suffix || '');
    return b;
  });
}
function bmFindReplace(bms, find, replace, useRegex) {
  var count = 0;
  var out = bmList(bms).map(function (b) {
    var before = b.title;
    if (useRegex) {
      var re = new RegExp(find, 'g');
      b.title = b.title.replace(re, function () { count++; return replace; });
    } else if (find) {
      var parts = b.title.split(find);
      count += parts.length - 1;
      b.title = parts.join(replace);
    }
    void before;
    return b;
  });
  return { bookmarks: out, count: count };
}
function bmChangeCase(bms, mode) {
  return bmList(bms).map(function (b) {
    if (mode === 'upper') b.title = b.title.toUpperCase();
    else if (mode === 'lower') b.title = b.title.toLowerCase();
    else if (mode === 'title') b.title = b.title.replace(/\b\w/g, function (c) { return c.toUpperCase(); });
    else if (mode === 'sentence') {
      b.title = b.title.toLowerCase().replace(/(^\s*\w)/, function (c) { return c.toUpperCase(); });
    }
    return b;
  });
}
function bmAddPageNumbers(bms, style) {
  // style: 'suffix'（標題（第 N 頁））| 'prefix'（N. 標題）| 'remove'
  return bmList(bms).map(function (b) {
    b.title = b.title.replace(/\s*[（(]第\s*\d+\s*頁[）)]\s*$/, '').replace(/^\d+\.\s*/, '');
    if (style === 'suffix') b.title = b.title + '（第 ' + (b.page + 1) + ' 頁）';
    else if (style === 'prefix') b.title = (b.page + 1) + '. ' + b.title;
    return b;
  });
}
function bmSort(bms, by) {
  var out = bmList(bms);
  // 穩定排序：同頁保持原順序（父在子前由原順序保證）
  var indexed = out.map(function (b, i) { return { b: b, i: i }; });
  indexed.sort(function (x, y) {
    var d = by === 'title'
      ? String(x.b.title).localeCompare(String(y.b.title), 'zh-Hant')
      : (x.b.page - y.b.page);
    return d || (x.i - y.i);
  });
  return indexed.map(function (x) { return x.b; });
}
function bmDedupe(bms) {
  var seen = {}, removed = 0, out = [];
  bmList(bms).forEach(function (b) {
    var key = (b.depth || 0) + '|' + b.page + '|' + b.title;
    if (seen[key]) { removed++; return; }
    seen[key] = 1; out.push(b);
  });
  return { bookmarks: out, removed: removed };
}
function bmDeleteLevel(bms, depth) {
  // 刪除指定層級，其子層上提一級
  var removed = 0;
  var out = [];
  bmList(bms).forEach(function (b) {
    var d = b.depth || 0;
    if (d === depth) { removed++; return; }
    if (d > depth) b.depth = d - 1;
    out.push(b);
  });
  return { bookmarks: out, removed: removed };
}

/* ---------- #66 書籤層級：子樹、縮排、拖曳移動 ---------- */
function bmSubtreeEnd(bms, i) { // 回傳子樹結束 index（不含）
  var d = (bms[i] && bms[i].depth) || 0, j = i + 1;
  while (j < bms.length && ((bms[j].depth || 0) > d)) j++;
  return j;
}
function bmNormalize(bms) { // 修正層級跳躍：depth 至多比前一個多 1、至少 0
  var prev = -1;
  return bmList(bms).map(function (b) {
    b.depth = Math.max(0, Math.min(b.depth || 0, prev + 1));
    prev = b.depth; return b;
  });
}
/* 書籤樹操作：升層／降層／拖曳都以整棵子樹為單位搬移。
   用樹狀結構而非只改 depth 數字，避免升層時後續同層兄弟被誤掛成子層
   （截圖情境：Safety 下 Flying/Preflight 升層後，Environment/Warnings
   應留在 Safety 下，不可變成 Preflight 的子書籤）。 */
function bmTree(bms) {
  var roots = [], stack = [];
  var nodes = bms.map(function (bm, i) {
    return { bm: bm, index: i, children: [], parent: null, pos: -1 };
  });
  nodes.forEach(function (n) {
    var d = n.bm.depth || 0;
    while (stack.length && (stack[stack.length - 1].bm.depth || 0) >= d) stack.pop();
    if (stack.length) { n.parent = stack[stack.length - 1]; n.parent.children.push(n); }
    else roots.push(n);
    stack.push(n);
  });
  return { roots: roots, nodes: nodes };
}
function bmFlatten(roots) {
  var out = [];
  (function walk(list, depth) {
    list.forEach(function (n) {
      n.bm.depth = depth; n.pos = out.length; out.push(n.bm);
      walk(n.children, depth + 1);
    });
  })(roots, 0);
  return out;
}
function bmDetach(roots, node) {
  var list = node.parent ? node.parent.children : roots;
  var at = list.indexOf(node);
  if (at >= 0) list.splice(at, 1);
  node.parent = null;
}
function bmRoots(bms, indices) {
  var picked = {};
  (indices || []).forEach(function (i) { if (i >= 0 && i < bms.length) picked[i] = true; });
  return Object.keys(picked).map(Number).sort(function (a,b){return a-b;}).filter(function (i) {
    return !Object.keys(picked).some(function (j) { j=+j; return j < i && i < bmSubtreeEnd(bms,j); });
  });
}
function bmIndentMany(bms, indices) {
  var out = bmList(bms), rootIdx = bmRoots(out, indices);
  if (!rootIdx.length) return { bookmarks: out, changed: false, indices: [] };
  var tree = bmTree(out), nodes = rootIdx.map(function (i) { return tree.nodes[i]; });
  var selected = {};
  nodes.forEach(function (n) { selected[n.index] = true; });
  // 連續複選的同層兄弟一起降到前一個未選兄弟之下；每組第一個必須有前兄弟。
  var groups = [];
  nodes.forEach(function (n) {
    var sibs = n.parent ? n.parent.children : tree.roots;
    var at = sibs.indexOf(n), prev = at > 0 ? sibs[at - 1] : null;
    if (prev && selected[prev.index] && groups.length &&
        groups[groups.length - 1].nodes.indexOf(prev) >= 0) {
      groups[groups.length - 1].nodes.push(n);
    } else if (prev && !selected[prev.index]) {
      groups.push({ anchor: prev, nodes: [n] });
    } else {
      groups.push({ anchor: null, nodes: [n] });
    }
  });
  if (groups.some(function (g) { return !g.anchor; }))
    return { bookmarks: out, changed: false, indices: rootIdx };
  nodes.forEach(function (n) { bmDetach(tree.roots, n); });
  groups.forEach(function (g) {
    g.nodes.forEach(function (n) { n.parent = g.anchor; g.anchor.children.push(n); });
    g.anchor.bm.collapsed = false;
  });
  var flat = bmFlatten(tree.roots);
  return { bookmarks: flat, changed: true,
    indices: nodes.map(function (n) { return n.pos; }) };
}
function bmOutdentMany(bms, indices) {
  var out = bmList(bms), rootIdx = bmRoots(out, indices);
  if (!rootIdx.length) return { bookmarks: out, changed: false, indices: [] };
  var tree = bmTree(out), nodes = rootIdx.map(function (i) { return tree.nodes[i]; });
  if (nodes.some(function (n) { return !n.parent; }))
    return { bookmarks: out, changed: false, indices: rootIdx };
  // 先記下各自的父層，整棵抽出後插到父層之後（成為父層的下一個兄弟）；
  // 原本留在父層下的後續兄弟不跟著走、也不被誤掛。
  var parents = nodes.map(function (n) { return n.parent; });
  nodes.forEach(function (n) { bmDetach(tree.roots, n); });
  var insertedAfter = {};
  nodes.forEach(function (n, k) {
    var parent = parents[k];
    var list = parent.parent ? parent.parent.children : tree.roots;
    var key = parent.index;
    var offset = insertedAfter[key] || 0;
    list.splice(list.indexOf(parent) + 1 + offset, 0, n);
    n.parent = parent.parent;
    insertedAfter[key] = offset + 1;
  });
  var flat = bmFlatten(tree.roots);
  return { bookmarks: flat, changed: true,
    indices: nodes.map(function (n) { return n.pos; }) };
}
/* 原地左右拖曳改層級：steps 正數降層、負數升層，可多步。
   重複套用單步升/降層（整棵子樹、複選保持相對層級）；
   任一步不合法（第一個書籤降層、已在最上層升層等）整批不動，
   不留下只改一半的結果。 */
function bmShiftDepthMany(bms, indices, steps) {
  var out = bmList(bms), rootIdx = bmRoots(out, indices);
  steps = Math.trunc(Number(steps) || 0);
  if (!rootIdx.length || !steps)
    return { bookmarks: out, changed: false, indices: rootIdx };
  var cur = out, picked = rootIdx;
  for (var s = 0; s < Math.abs(steps); s++) {
    var r = steps > 0 ? bmIndentMany(cur, picked) : bmOutdentMany(cur, picked);
    if (!r.changed) return { bookmarks: out, changed: false, indices: rootIdx };
    cur = r.bookmarks; picked = r.indices;
  }
  return { bookmarks: cur, changed: true, indices: picked };
}
function bmMoveMany(bms, indices, target, where, desiredDepth) {
  var out = bmList(bms), rootIdx = bmRoots(out, indices);
  if (!rootIdx.length || target < 0 || target >= out.length)
    return { bookmarks: out, changed: false, indices: rootIdx };
  var tree = bmTree(out), nodes = rootIdx.map(function (i) { return tree.nodes[i]; });
  var targetNode = tree.nodes[target];
  // 不可拖到自己或自己子樹裡面。
  for (var p = targetNode; p; p = p.parent)
    if (nodes.indexOf(p) >= 0) return { bookmarks: out, changed: false, indices: rootIdx };
  nodes.forEach(function (n) { bmDetach(tree.roots, n); });
  if (where === 'child') {
    nodes.forEach(function (n) { n.parent = targetNode; targetNode.children.push(n); });
    targetNode.bm.collapsed = false;
  } else if (desiredDepth != null && isFinite(desiredDepth)) {
    // 左右拖曳指定層級：往左升層、往右降層，整棵子樹一起搬。
    // 目標層級比落點淺時，插到該層祖先的前/後，未拖的兄弟留在原父層下。
    var anchor = targetNode, anchorDepth = 0;
    for (var q = targetNode.parent; q; q = q.parent) anchorDepth++;
    if (desiredDepth > anchorDepth) {
      nodes.forEach(function (n, k) {
        n.parent = targetNode;
        if (where === 'after') targetNode.children.push(n);
        else targetNode.children.splice(k, 0, n);
      });
      targetNode.bm.collapsed = false;
    } else {
      while (anchorDepth > Math.max(0, desiredDepth) && anchor.parent) {
        anchor = anchor.parent; anchorDepth--;
      }
      var alist = anchor.parent ? anchor.parent.children : tree.roots;
      var aat = alist.indexOf(anchor) + (where === 'after' ? 1 : 0);
      nodes.forEach(function (n, k) {
        alist.splice(aat + k, 0, n); n.parent = anchor.parent;
      });
    }
  } else {
    var list = targetNode.parent ? targetNode.parent.children : tree.roots;
    var at = list.indexOf(targetNode) + (where === 'after' ? 1 : 0);
    nodes.forEach(function (n, k) {
      list.splice(at + k, 0, n); n.parent = targetNode.parent;
    });
  }
  var flat = bmFlatten(tree.roots);
  return { bookmarks: flat, changed: true, index: nodes[0].pos,
    indices: nodes.map(function (n) { return n.pos; }) };
}
function bmIndent(bms, i) {
  var r = bmIndentMany(bms, [i]);
  return { bookmarks: r.bookmarks, changed: r.changed, index: r.indices[0] };
}
function bmOutdent(bms, i) {
  var r = bmOutdentMany(bms, [i]);
  return { bookmarks: r.bookmarks, changed: r.changed, index: r.indices[0] };
}
/* 拖曳：把 i 的整棵子樹移到 target 的 before/after（同層）或 child（成為子層）。 */
function bmMove(bms, i, target, where) {
  var r = bmMoveMany(bms, [i], target, where);
  return { bookmarks: r.bookmarks, changed: r.changed,
    index: r.indices.length ? r.indices[0] : i };
}
function bmDeleteMany(bms, indices) {
  var out=bmList(bms), roots=bmRoots(out,indices), drop={};
  roots.forEach(function(i){for(var j=i;j<bmSubtreeEnd(out,i);j++)drop[j]=true;});
  var kept=out.filter(function(_,i){return !drop[i];});
  return {bookmarks:bmNormalize(kept),changed:roots.length>0,removed:Object.keys(drop).length,indices:[]};
}
function bmSetZoom(bms, zoom) {
  return bmList(bms).map(function (b) {
    if (zoom == null || zoom === '' || zoom === 0) delete b.zoom;
    else b.zoom = Number(zoom);
    return b;
  });
}
function bmValidate(bms, pageCount) {
  var issues = [];
  (bms || []).forEach(function (b, i) {
    if (!String(b.title || '').trim()) issues.push({ index: i, kind: 'empty-title', message: '第 ' + (i + 1) + ' 個書籤標題空白' });
    if (b.page == null || b.page < 0 || b.page >= pageCount) {
      issues.push({ index: i, kind: 'page-out-of-range', message: '「' + b.title + '」指向第 ' + (b.page + 1) + ' 頁，超出文件頁數 ' + pageCount });
    }
    if (i > 0 && (b.depth || 0) > ((bms[i - 1].depth || 0) + 1)) {
      issues.push({ index: i, kind: 'depth-jump', message: '「' + b.title + '」層級跳躍（前一個是第 ' + ((bms[i - 1].depth || 0) + 1) + ' 層）' });
    }
  });
  var seen = {};
  (bms || []).forEach(function (b, i) {
    var key = (b.depth || 0) + '|' + b.page + '|' + b.title;
    if (key in seen) issues.push({ index: i, kind: 'duplicate', message: '「' + b.title + '」與第 ' + (seen[key] + 1) + ' 個書籤重複' });
    else seen[key] = i;
  });
  return issues;
}
function bmExportText(bms) {
  return (bms || []).map(function (b) {
    return new Array((b.depth || 0) + 1).join('\t') + b.title + '\t' + (b.page + 1);
  }).join('\n') + '\n';
}
function bmExportHtml(bms, docName) {
  var rows = (bms || []).map(function (b) {
    return '<li style="margin-left:' + ((b.depth || 0) * 24) + 'px">' + esc(b.title) +
      ' <span style="color:#888">第 ' + (b.page + 1) + ' 頁</span></li>';
  }).join('\n');
  return '<!DOCTYPE html>\n<html lang="zh-Hant"><head><meta charset="UTF-8">' +
    '<title>' + esc(docName || '書籤') + ' 書籤清單</title></head><body>' +
    '<h1>' + esc(docName || '文件') + ' 書籤清單</h1><ul>\n' + rows + '\n</ul></body></html>\n';
}
function bmParseImport(text) {
  // 每行：[Tab 層級]標題[TAB|空白 頁碼]；頁碼 1-based，缺頁碼依序遞增
  var out = [], nextPage = 0;
  String(text || '').split(/\r?\n/).forEach(function (line) {
    if (!line.trim()) return;
    var depth = 0;
    var m = line.match(/^(\t+| {2,})/);
    if (m) depth = m[1].indexOf('\t') >= 0 ? m[1].length : Math.floor(m[1].length / 2);
    var rest = line.trim();
    var page = null;
    var pm = rest.match(/^(.*?)[\t ]+(\d+)\s*$/);
    if (pm && pm[1].trim()) { rest = pm[1].trim(); page = parseInt(pm[2], 10) - 1; }
    if (page == null) page = nextPage;
    nextPage = page + 1;
    out.push({ title: rest, page: Math.max(0, page), depth: depth });
  });
  return out;
}
function bmEveryNPages(pageCount, n, titleTemplate) {
  var out = [];
  n = Math.max(1, n || 10);
  for (var p = 0; p < pageCount; p += n) {
    out.push({ title: String(titleTemplate || '第 {page} 頁').replace(/\{page\}/g, p + 1), page: p, depth: 0 });
  }
  return out;
}
function bmFromHeadingLines(lines, opts) {
  // lines: [{page, text, size}] 已依頁/位置排序；取字級 >= minSize 且長度合理的行當標題
  opts = opts || {};
  var minSize = opts.minSize || 14, maxLen = opts.maxLen || 60;
  var sizes = {};
  lines.forEach(function (l) { if (l.size >= minSize) sizes[Math.round(l.size)] = 1; });
  var sortedSizes = Object.keys(sizes).map(Number).sort(function (a, b) { return b - a; });
  var depthOf = function (size) {
    var i = sortedSizes.indexOf(Math.round(size));
    return i < 0 ? 2 : Math.min(i, 3);
  };
  var seen = {}, out = [];
  lines.forEach(function (l) {
    var t = String(l.text || '').trim();
    if (!t || t.length > maxLen || l.size < minSize) return;
    if (/^[\d\s.,，。、:：;；\-–—]+$/.test(t)) return; // 純數字/標點行略過
    var key = l.page + '|' + t;
    if (seen[key]) return;
    seen[key] = 1;
    out.push({ title: t, page: l.page, depth: depthOf(l.size) });
  });
  return out;
}

/* ---------- 頁面操作（純陣列運算，頁面物件不透明） ---------- */
function pageDuplicate(pages, index, cloneFn) {
  var out = pages.slice();
  var copy = cloneFn ? cloneFn(pages[index]) : clone(pages[index]);
  out.splice(index + 1, 0, copy);
  return out;
}
function pageReverse(pages) { return pages.slice().reverse(); }
function pageSwap(pages, a, b) {
  var out = pages.slice();
  var t = out[a]; out[a] = out[b]; out[b] = t;
  return out;
}
function hashText(s) {
  // FNV-1a 32-bit，夠做重複頁偵測指紋
  var h = 0x811c9dc5;
  s = String(s || '');
  for (var i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = (h * 0x01000193) >>> 0;
  }
  return ('00000000' + h.toString(16)).slice(-8) + ':' + s.length;
}
function findDuplicatePages(fingerprints) {
  // fingerprints: [{hash, w, h}] → [{hash, pages:[idx...]}] 只回傳有重複者
  var groups = {};
  fingerprints.forEach(function (f, i) {
    if (!f || !f.hash) return;
    var key = f.hash + '|' + Math.round(f.w || 0) + 'x' + Math.round(f.h || 0);
    (groups[key] = groups[key] || []).push(i);
  });
  return Object.keys(groups)
    .filter(function (k) { return groups[k].length > 1; })
    .map(function (k) { return { hash: k, pages: groups[k] }; })
    .sort(function (a, b) { return a.pages[0] - b.pages[0]; });
}
/* 調整頁面尺寸計畫（#377）：依模式算目標尺寸與內容變換。
   opts:{mode,baseW,baseH,orient,scalePct,deltaW,deltaH,customW,customH,
         scaleContent,keepRatio,offsetX,offsetY} 單位 pt */
function resizePlan(cur, opts) {
  var o = opts || {}, cw = Math.max(1, cur.w || 595), ch = Math.max(1, cur.h || 842);
  var w = cw, h = ch;
  if (o.mode === 'standard' || o.mode === 'custom') { w = o.baseW || cw; h = o.baseH || ch; }
  else if (o.mode === 'scale') { var p = Math.max(1, o.scalePct || 100) / 100; w = cw * p; h = ch * p; }
  else if (o.mode === 'delta') { w = cw + (o.deltaW || 0); h = ch + (o.deltaH || 0); }
  if (o.orient === 'landscape' && w < h) { var t = w; w = h; h = t; }
  if (o.orient === 'portrait' && w > h) { var t2 = w; w = h; h = t2; }
  if (o.orient === 'auto' && o.mode === 'standard' && (cw > ch) !== (w > h)) { var t3 = w; w = h; h = t3; }
  w = Math.max(36, Math.round(w)); h = Math.max(36, Math.round(h));
  var sx = 1, sy = 1;
  if (o.scaleContent !== false) {
    sx = w / cw; sy = h / ch;
    if (o.keepRatio !== false) { var f = Math.min(sx, sy); sx = f; sy = f; }
  }
  return { w: w, h: h, sx: sx, sy: sy,
    tx: (w - cw * sx) / 2 + (o.offsetX || 0),
    ty: (h - ch * sy) / 2 - (o.offsetY || 0) };
}
var PAGE_SIZES = {
  a4: { w: 595, h: 842, label: 'A4' }, a3: { w: 842, h: 1191, label: 'A3' },
  a5: { w: 420, h: 595, label: 'A5' }, letter: { w: 612, h: 792, label: 'Letter' },
  legal: { w: 612, h: 1008, label: 'Legal' }
};

/* ---------- 雙面掃描交錯合併（Interleave） ---------- */
function interleavePages(frontPages, backPages, opts) {
  opts = opts || {};
  var f = (frontPages || []).slice();
  var b = (backPages || []).slice();
  if (opts.reverseBack !== false) b.reverse();
  var step = Math.max(1, parseInt(opts.groupSize, 10) || 1);
  var first = opts.startWith === 'back' ? b : f;
  var second = opts.startWith === 'back' ? f : b;
  var out = [];
  var fi = 0, si = 0;
  while (fi < first.length || si < second.length) {
    for (var k = 0; k < step && fi < first.length; k++) out.push(first[fi++]);
    for (var j = 0; j < step && si < second.length; j++) out.push(second[si++]);
  }
  return out;
}

/* ---------- 空白頁像素偵測（忽略掃描邊緣陰影） ---------- */
function isBlankPageRgba(rgba, width, height, opts) {
  opts = opts || {};
  var w = Math.max(0, width | 0), h = Math.max(0, height | 0);
  if (!rgba || !w || !h) return { isBlank: true, nonWhiteRatio: 0, nonWhitePixels: 0, checkedPixels: 0 };
  var margin = opts.marginRatio != null ? Math.max(0, Math.min(0.4, Number(opts.marginRatio))) : 0.05;
  var whiteThr = opts.whiteThreshold != null ? Number(opts.whiteThreshold) : 242;
  var maxRatio = opts.maxNonWhiteRatio != null ? Number(opts.maxNonWhiteRatio) : 0.0025;
  var x0 = Math.floor(w * margin), x1 = Math.max(x0 + 1, Math.ceil(w * (1 - margin)));
  var y0 = Math.floor(h * margin), y1 = Math.max(y0 + 1, Math.ceil(h * (1 - margin)));
  var nonWhite = 0, checked = 0;
  for (var y = y0; y < y1; y++) {
    var rowOff = y * w * 4;
    for (var x = x0; x < x1; x++) {
      var i = rowOff + x * 4;
      var a = rgba[i + 3];
      checked++;
      if (a === 0) continue;
      var r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
      var luma = 0.299 * r + 0.587 * g + 0.114 * b;
      if (luma < whiteThr) nonWhite++;
    }
  }
  var ratio = checked > 0 ? nonWhite / checked : 0;
  return {
    isBlank: ratio <= maxRatio,
    nonWhiteRatio: ratio,
    nonWhitePixels: nonWhite,
    checkedPixels: checked
  };
}

/* ---------- 依空白分隔頁切分頁面區段 ---------- */
function splitRangesByBlanks(totalPages, blankIndices) {
  var blankSet = {};
  (blankIndices || []).forEach(function (i) { blankSet[i] = true; });
  var segments = [];
  var cur = [];
  for (var p = 0; p < totalPages; p++) {
    if (blankSet[p]) {
      if (cur.length) { segments.push(cur); cur = []; }
    } else {
      cur.push(p);
    }
  }
  if (cur.length) segments.push(cur);
  return segments;
}

/* ---------- 頁面重新著色（省墨黑白／灰階／暖黃護眼／夜間反色／自訂前後景色） ---------- */
function parseHexRgb(hex, fallback) {
  var m = String(hex || '').trim().match(/^#?([0-9a-f]{6})$/i);
  if (!m) return fallback || [0, 0, 0];
  var v = parseInt(m[1], 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}
function recolorRgba(rgba, width, height, mode, opts) {
  opts = opts || {};
  var len = Math.min(rgba ? rgba.length : 0, Math.max(0, (width | 0) * (height | 0) * 4));
  var out = new Uint8ClampedArray(len);
  var thr = opts.threshold != null ? Number(opts.threshold) : 185;
  var fg = parseHexRgb(opts.fg, [17, 17, 17]);
  var bg = parseHexRgb(opts.bg, [253, 246, 227]);
  for (var i = 0; i < len; i += 4) {
    var r = rgba[i], g = rgba[i + 1], b = rgba[i + 2], a = rgba[i + 3];
    var y = 0.299 * r + 0.587 * g + 0.114 * b;
    var nr = r, ng = g, nb = b;
    if (mode === 'bw-ink') {
      // 高對比省墨：淡背景歸純白，深色字壓純黑，中間保留 18 灰階平滑過渡
      var band = 18;
      var t = y <= thr - band ? 0 : y >= thr + band ? 1 : (y - (thr - band)) / (2 * band);
      var v = Math.round(t * 255);
      nr = v; ng = v; nb = v;
    } else if (mode === 'grayscale') {
      var gv = Math.round(y);
      nr = gv; ng = gv; nb = gv;
    } else if (mode === 'invert') {
      nr = 255 - r; ng = 255 - g; nb = 255 - b;
    } else if (mode === 'sepia') {
      var ts = y / 255;
      nr = Math.round(42 + (248 - 42) * ts);
      ng = Math.round(32 + (239 - 32) * ts);
      nb = Math.round(22 + (216 - 22) * ts);
    } else if (mode === 'custom') {
      var tc = y / 255;
      nr = Math.round(fg[0] + (bg[0] - fg[0]) * tc);
      ng = Math.round(fg[1] + (bg[1] - fg[1]) * tc);
      nb = Math.round(fg[2] + (bg[2] - fg[2]) * tc);
    }
    out[i] = nr; out[i + 1] = ng; out[i + 2] = nb; out[i + 3] = a;
  }
  return out;
}

/* ---------- 光柵化／重新著色後註解座標轉換 ----------
   重新著色把「目前檢視方向」的畫面烘焙成圖片頁（rot:0、尺寸 vs.w×vs.h），
   但註解座標是未旋轉底頁的 PDF 使用者座標（含 CropBox／裁切原點 ox,oy）。
   若原樣保留，旋轉 90°/270° 的註解會整框移到頁外被裁掉、裁切過的頁面
   註解會整批位移（wang 實機回報、PR #427 複驗證實）。
   本函式把每個註解的幾何（x/y/w/h、yTop、points、rects、x1..y2、
   coverRects/eraseRect/coverPolys）換算到新圖片頁座標（左下原點）。
   vs 為 pageViewSize 形狀 {w,h,rot,baseW,baseH,ox,oy}。
   回傳新陣列，不修改原註解（Ctrl+Z 歷史裡的舊頁面不受影響）。 */
function rasterPoint(x, y, vs) {
  var u = x - (vs.ox || 0), v = y - (vs.oy || 0);
  var rot = ((vs.rot % 360) + 360) % 360;
  if (rot === 90) return [v, vs.baseW - u];
  if (rot === 180) return [vs.baseW - u, vs.baseH - v];
  if (rot === 270) return [vs.baseH - v, u];
  return [u, v];
}
function rasterRect(r, vs) {
  if (!r || r.x == null || r.y == null) return r;
  var w = r.w || 0, h = r.h || 0;
  var pts = [rasterPoint(r.x, r.y, vs), rasterPoint(r.x + w, r.y, vs),
    rasterPoint(r.x, r.y + h, vs), rasterPoint(r.x + w, r.y + h, vs)];
  var xs = pts.map(function (p) { return p[0]; });
  var ys = pts.map(function (p) { return p[1]; });
  return Object.assign({}, r, {
    x: Math.min.apply(null, xs), y: Math.min.apply(null, ys),
    w: Math.max.apply(null, xs) - Math.min.apply(null, xs),
    h: Math.max.apply(null, ys) - Math.min.apply(null, ys)
  });
}
function rasterAnns(anns, vs) {
  if (!vs || !vs.baseW || !vs.baseH) return (anns || []).slice();
  var rot = ((vs.rot % 360) + 360) % 360;
  if (!rot && !vs.ox && !vs.oy) return (anns || []).slice();
  return (anns || []).map(function (a) {
    var b = Object.assign({}, a);
    if (Array.isArray(a.points)) {
      b.points = a.points.map(function (p) {
        var q = Array.isArray(p) ? rasterPoint(p[0], p[1], vs)
          : rasterPoint(p.x, p.y, vs);
        return Array.isArray(p) ? q : Object.assign({}, p, { x: q[0], y: q[1] });
      });
    }
    if (Array.isArray(a.rects)) b.rects = a.rects.map(function (r) { return rasterRect(r, vs); });
    if (Array.isArray(a.coverRects)) b.coverRects = a.coverRects.map(function (r) { return rasterRect(r, vs); });
    if (a.eraseRect) b.eraseRect = rasterRect(a.eraseRect, vs);
    if (Array.isArray(a.coverPolys)) {
      b.coverPolys = a.coverPolys.map(function (poly) {
        return (poly || []).map(function (p) {
          return Array.isArray(p) ? rasterPoint(p[0], p[1], vs)
            : (function (q) { return Object.assign({}, p, { x: q[0], y: q[1] }); })(rasterPoint(p.x, p.y, vs));
        });
      });
    }
    if (a.x1 != null && a.y1 != null && a.x2 != null && a.y2 != null) {
      var p1 = rasterPoint(a.x1, a.y1, vs), p2 = rasterPoint(a.x2, a.y2, vs);
      b.x1 = p1[0]; b.y1 = p1[1]; b.x2 = p2[0]; b.y2 = p2[1];
    }
    /* 主框：callout/cloud 的 x/y/w/h 是文字框；points 型註解的 x/y 若存在
       多為快取外框，一併換算保持一致。text/typewriter 以 yTop 為上緣。 */
    if (a.x != null && (a.y != null || a.yTop != null)) {
      var isText = a.type === 'text' || a.type === 'typewriter';
      var bw = a.w, bh = a.h;
      if (bw == null && a.type === 'note') bw = 24;
      if (bw == null && a.type === 'attachment') bw = 22;
      if (bh == null && a.type === 'note') bh = 24;
      if (bh == null && a.type === 'attachment') bh = 22;
      if (bh == null && isText) {
        bh = String(a.text || '').split('\n').length *
          (a.size || 16) * (a.lineSpacing || a.lineHeight || 1.35);
      }
      if (bw != null && bh != null) {
        var by = a.y != null ? a.y : a.yTop - bh;
        var box = rasterRect({ x: a.x, y: by, w: bw, h: bh }, vs);
        /* 文字框（text/callout/textblock/cover）在 90°/270° 若跟著互換
           寬高，文字會擠成直條逐字換行；保留原寬高、以換算後外框中心
           對齊並夾回頁內，文字保持可讀、位置大致不變。 */
        var textBox = ['text', 'typewriter', 'callout', 'textblock', 'cover']
          .indexOf(a.type) >= 0 && (rot === 90 || rot === 270);
        if (textBox) {
          var cx = box.x + box.w / 2, cy = box.y + box.h / 2;
          box = { x: Math.max(0, Math.min(Math.max(0, vs.w - bw), cx - bw / 2)),
            y: Math.max(0, Math.min(Math.max(0, vs.h - bh), cy - bh / 2)),
            w: bw, h: bh };
        }
        b.x = box.x;
        if (a.y != null) b.y = box.y;
        if (a.w != null) b.w = box.w;
        if (a.h != null) b.h = box.h;
        if (a.yTop != null) b.yTop = box.y + box.h;
      } else {
        var pt = rasterPoint(a.x, a.y != null ? a.y : a.yTop, vs);
        b.x = pt[0];
        if (a.y != null) b.y = pt[1];
        if (a.yTop != null) b.yTop = pt[1];
      }
    }
    return b;
  });
}

/* ---------- 工作階段 ----------
   session: {name, savedAt, docs:[{name,path,page,scale}], active} */
function sessionSerialize(name, docs, active) {
  return {
    name: String(name || '工作階段'),
    savedAt: new Date().toISOString(),
    active: active || 0,
    docs: (docs || []).filter(function (d) { return d && d.path; }).map(function (d) {
      return { name: d.name, path: d.path, page: d.page || 0, scale: d.scale || 1.2 };
    })
  };
}
function sessionValidate(s) {
  if (!s || !Array.isArray(s.docs)) return null;
  var docs = s.docs.filter(function (d) { return d && typeof d.path === 'string' && d.path; })
    .map(function (d) {
      return { name: String(d.name || d.path), path: d.path,
        page: Math.max(0, d.page | 0), scale: Math.min(4, Math.max(0.1, Number(d.scale) || 1.2)) };
    });
  if (!docs.length) return null;
  return { name: String(s.name || '工作階段'), savedAt: s.savedAt || '',
    active: Math.min(Math.max(0, s.active | 0), docs.length - 1), docs: docs };
}

/* ---------- 註解摘要 ---------- */
function annotSummary(pages, annLabel, docName) {
  var rows = [];
  (pages || []).forEach(function (pg, pi) {
    (pg.anns || []).forEach(function (a) {
      rows.push({ page: pi + 1, type: (annLabel && annLabel[a.type]) || a.type,
        author: a.author || '', text: a.text || a.name || a.url || '',
        status: a.reviewState || '' });
    });
  });
  var byType = {};
  rows.forEach(function (r) { byType[r.type] = (byType[r.type] || 0) + 1; });
  var lines = ['註解摘要', '文件：' + (docName || ''), '共 ' + rows.length + ' 則註解', ''];
  Object.keys(byType).sort().forEach(function (t) { lines.push(t + '：' + byType[t] + ' 則'); });
  lines.push('');
  var lastPage = 0;
  rows.forEach(function (r) {
    if (r.page !== lastPage) { lines.push('— 第 ' + r.page + ' 頁 —'); lastPage = r.page; }
    lines.push('【' + r.type + '】' + (r.author ? '（' + r.author + '）' : '') +
      (r.status ? '［' + r.status + '］' : '') + ' ' + String(r.text).replace(/\n/g, ' '));
  });
  var htmlRows = rows.map(function (r) {
    return '<tr><td>' + r.page + '</td><td>' + esc(r.type) + '</td><td>' + esc(r.author) +
      '</td><td>' + esc(r.status) + '</td><td>' + esc(r.text) + '</td></tr>';
  }).join('\n');
  var html = '<!DOCTYPE html>\n<html lang="zh-Hant"><head><meta charset="UTF-8">' +
    '<title>註解摘要</title><style>table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:4px 8px}</style></head><body>' +
    '<h1>註解摘要</h1><p>文件：' + esc(docName || '') + '，共 ' + rows.length + ' 則</p>' +
    '<table><tr><th>頁</th><th>類型</th><th>作者</th><th>狀態</th><th>內容</th></tr>\n' +
    htmlRows + '\n</table></body></html>\n';
  return { rows: rows, byType: byType, text: lines.join('\n'), html: html };
}

var api = {
  bmAddPrefixSuffix: bmAddPrefixSuffix, bmFindReplace: bmFindReplace,
  bmChangeCase: bmChangeCase, bmAddPageNumbers: bmAddPageNumbers,
  bmSort: bmSort, bmDedupe: bmDedupe, bmDeleteLevel: bmDeleteLevel,
  bmSetZoom: bmSetZoom, bmSubtreeEnd: bmSubtreeEnd, bmNormalize: bmNormalize,
  bmIndent: bmIndent, bmOutdent: bmOutdent, bmMove: bmMove, bmRoots: bmRoots, bmIndentMany: bmIndentMany, bmOutdentMany: bmOutdentMany, bmShiftDepthMany: bmShiftDepthMany, bmDeleteMany: bmDeleteMany, bmMoveMany: bmMoveMany, bmValidate: bmValidate,
  bmExportText: bmExportText, bmExportHtml: bmExportHtml, bmParseImport: bmParseImport,
  bmEveryNPages: bmEveryNPages, bmFromHeadingLines: bmFromHeadingLines,
  pageDuplicate: pageDuplicate, pageReverse: pageReverse, pageSwap: pageSwap,
  interleavePages: interleavePages, isBlankPageRgba: isBlankPageRgba, splitRangesByBlanks: splitRangesByBlanks,
  recolorRgba: recolorRgba, parseHexRgb: parseHexRgb,
  rasterPoint: rasterPoint, rasterRect: rasterRect, rasterAnns: rasterAnns,
  hashText: hashText, findDuplicatePages: findDuplicatePages, PAGE_SIZES: PAGE_SIZES, resizePlan: resizePlan,
  sessionSerialize: sessionSerialize, sessionValidate: sessionValidate,
  annotSummary: annotSummary, esc: esc
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
global.V6Core = api;
})(typeof window !== 'undefined' ? window : globalThis);
