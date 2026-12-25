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
function bmIndent(bms, i) { // 連同子樹右移一層；第一個或已比前一個深一層則不動
  var out = bmList(bms);
  if (i <= 0 || i >= out.length) return { bookmarks: out, changed: false };
  if ((out[i].depth || 0) > (out[i - 1].depth || 0)) return { bookmarks: out, changed: false };
  var end = bmSubtreeEnd(out, i);
  for (var j = i; j < end; j++) out[j].depth = (out[j].depth || 0) + 1;
  return { bookmarks: bmNormalize(out), changed: true };
}
function bmOutdent(bms, i) { // 連同子樹左移一層
  var out = bmList(bms);
  if (i < 0 || i >= out.length || !(out[i].depth > 0)) return { bookmarks: out, changed: false };
  var end = bmSubtreeEnd(out, i);
  for (var j = i; j < end; j++) out[j].depth = Math.max(0, (out[j].depth || 0) - 1);
  return { bookmarks: bmNormalize(out), changed: true };
}
/* 拖曳：把 i 的子樹移到 target 的 before/after（同層）或 child（成為子層）。
   回傳新清單與被拖書籤的新 index；拖到自己子樹內拒絕。 */
function bmMove(bms, i, target, where) {
  var out = bmList(bms);
  if (i < 0 || target < 0 || i >= out.length || target >= out.length)
    return { bookmarks: out, index: i, changed: false };
  var end = bmSubtreeEnd(out, i);
  if (target >= i && target < end) return { bookmarks: out, index: i, changed: false };
  var sub = out.splice(i, end - i);
  var t = target > i ? target - sub.length : target;
  var insertAt, baseDepth;
  if (where === 'child') { insertAt = bmSubtreeEnd(out, t); baseDepth = (out[t].depth || 0) + 1; out[t].collapsed = false; }
  else if (where === 'after') { insertAt = bmSubtreeEnd(out, t); baseDepth = out[t].depth || 0; }
  else { insertAt = t; baseDepth = out[t].depth || 0; }
  var delta = baseDepth - (sub[0].depth || 0);
  sub.forEach(function (b) { b.depth = Math.max(0, (b.depth || 0) + delta); });
  out.splice.apply(out, [insertAt, 0].concat(sub));
  return { bookmarks: bmNormalize(out), index: insertAt, changed: true };
}

function bmRoots(bms, indices) {
  var picked = {};
  (indices || []).forEach(function (i) { if (i >= 0 && i < bms.length) picked[i] = true; });
  return Object.keys(picked).map(Number).sort(function (a,b){return a-b;}).filter(function (i) {
    return !Object.keys(picked).some(function (j) { j=+j; return j < i && i < bmSubtreeEnd(bms,j); });
  });
}
function bmIndentMany(bms, indices) {
  var out=bmList(bms), roots=bmRoots(out,indices), changed=false, inSub={};
  roots.forEach(function(i){ for(var j=i;j<bmSubtreeEnd(out,i);j++) inSub[j]=true; });
  if(roots.some(function(i){return i<=0||(out[i].depth||0)>(out[i-1].depth||0)+(inSub[i-1]?1:0);}))
    return {bookmarks:out,changed:false,indices:roots};
  roots.forEach(function(i){
    for(var j=i;j<bmSubtreeEnd(out,i);j++){out[j].depth=(out[j].depth||0)+1;changed=true;}
  });
  return {bookmarks:bmNormalize(out),changed:changed,indices:roots};
}
function bmOutdentMany(bms, indices) {
  var out=bmList(bms), roots=bmRoots(out,indices), changed=false;
  if(roots.some(function(i){return !(out[i].depth>0);}))return{bookmarks:out,changed:false,indices:roots};
  roots.forEach(function(i){
    for(var j=i;j<bmSubtreeEnd(out,i);j++){out[j].depth=Math.max(0,(out[j].depth||0)-1);changed=true;} });
  return {bookmarks:bmNormalize(out),changed:changed,indices:roots};
}
function bmDeleteMany(bms, indices) {
  var out=bmList(bms), roots=bmRoots(out,indices), drop={};
  roots.forEach(function(i){for(var j=i;j<bmSubtreeEnd(out,i);j++)drop[j]=true;});
  var kept=out.filter(function(_,i){return !drop[i];});
  return {bookmarks:bmNormalize(kept),changed:roots.length>0,removed:Object.keys(drop).length,indices:[]};
}
function bmMoveMany(bms, indices, target, where) {
  var out=bmList(bms), roots=bmRoots(out,indices);
  if(!roots.length||target<0||target>=out.length)return{bookmarks:out,changed:false,indices:roots};
  var drop={}, groups=[];
  roots.forEach(function(i){var g=out.slice(i,bmSubtreeEnd(out,i));groups.push(g);
    for(var j=i;j<bmSubtreeEnd(out,i);j++)drop[j]=true;});
  if(drop[target])return{bookmarks:out,changed:false,indices:roots};
  var targetBm=out[target], kept=out.filter(function(_,i){return !drop[i];}), t=kept.indexOf(targetBm);
  var insertAt, baseDepth;
  if(where==='child'){insertAt=bmSubtreeEnd(kept,t);baseDepth=(kept[t].depth||0)+1;kept[t].collapsed=false;}
  else if(where==='after'){insertAt=bmSubtreeEnd(kept,t);baseDepth=kept[t].depth||0;}
  else{insertAt=t;baseDepth=kept[t].depth||0;}
  var moved=[]; groups.forEach(function(g){moved=moved.concat(g);});
  var delta=baseDepth-(moved[0].depth||0);
  moved.forEach(function(b){b.depth=Math.max(0,(b.depth||0)+delta);});
  kept.splice.apply(kept,[insertAt,0].concat(moved));
  var newIndices=[],pos=insertAt; groups.forEach(function(g){newIndices.push(pos);pos+=g.length;});
  return {bookmarks:bmNormalize(kept),changed:true,index:insertAt,indices:newIndices};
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
var PAGE_SIZES = {
  a4: { w: 595, h: 842, label: 'A4' }, a3: { w: 842, h: 1191, label: 'A3' },
  a5: { w: 420, h: 595, label: 'A5' }, letter: { w: 612, h: 792, label: 'Letter' },
  legal: { w: 612, h: 1008, label: 'Legal' }
};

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
  bmIndent: bmIndent, bmOutdent: bmOutdent, bmMove: bmMove, bmRoots: bmRoots, bmIndentMany: bmIndentMany, bmOutdentMany: bmOutdentMany, bmDeleteMany: bmDeleteMany, bmMoveMany: bmMoveMany, bmValidate: bmValidate,
  bmExportText: bmExportText, bmExportHtml: bmExportHtml, bmParseImport: bmParseImport,
  bmEveryNPages: bmEveryNPages, bmFromHeadingLines: bmFromHeadingLines,
  pageDuplicate: pageDuplicate, pageReverse: pageReverse, pageSwap: pageSwap,
  hashText: hashText, findDuplicatePages: findDuplicatePages, PAGE_SIZES: PAGE_SIZES,
  sessionSerialize: sessionSerialize, sessionValidate: sessionValidate,
  annotSummary: annotSummary, esc: esc
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
global.V6Core = api;
})(typeof window !== 'undefined' ? window : globalThis);
