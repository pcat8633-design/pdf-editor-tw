/* 繁中 PDF 編輯器 v2 - 共用邏輯（瀏覽器與 Node）：比對、搜尋、表單辨識、轉換、XFDF、測量 */
(function (global) {
'use strict';

/* ---------- 文件比對：逐頁行級 LCS diff ---------- */
function diffLines(aLines, bLines) {
var n = aLines.length, m = bLines.length;
// 大文件保護：行數過多時用集合比對
if (n * m > 400000) {
var setB = {}, setA = {}, out = [];
bLines.forEach(function (l) { setB[l] = (setB[l] || 0) + 1;});
aLines.forEach(function (l) { setA[l] = (setA[l] || 0) + 1;});
aLines.forEach(function (l) { if (!setB[l]) out.push({ type: 'del', text: l}); else setB[l]--;});
bLines.forEach(function (l) { if (!setA[l]) out.push({ type: 'add', text: l}); else setA[l]--;});
return out;
}
var dp = [];
for (var i = 0; i <= n; i++) { dp.push(new Array(m + 1).fill(0));}
for (i = n - 1; i >= 0; i--) for (var j = m - 1; j >= 0; j--) {
dp[i][j] = aLines[i] === bLines[j]? dp[i + 1][j + 1] + 1: Math.max(dp[i + 1][j], dp[i][j + 1]);
}
var res = []; i = 0; j = 0;
while (i < n && j < m) {
if (aLines[i] === bLines[j]) { res.push({ type: 'same', text: aLines[i]}); i++; j++;}
else if (dp[i + 1][j] >= dp[i][j + 1]) { res.push({ type: 'del', text: aLines[i]}); i++;}
else { res.push({ type: 'add', text: bLines[j]}); j++;}
}
while (i < n) res.push({ type: 'del', text: aLines[i++]});
while (j < m) res.push({ type: 'add', text: bLines[j++]});
// 相鄰 del+add 合併為修改
var merged = [];
for (var k = 0; k < res.length; k++) {
if (res[k].type === 'del' && res[k + 1] && res[k + 1].type === 'add') {
merged.push({ type: 'mod', text: res[k].text, newText: res[k + 1].text}); k++;
} else merged.push(res[k]);
}
return merged;
}
/* pagesA/pagesB: [每頁文字]（以 \n 分行） */
function compareDocuments(pagesA, pagesB) {
var results = [];
var total = Math.max(pagesA.length, pagesB.length);
for (var p = 0; p < total; p++) {
var a = (pagesA[p] || '').split('\n').map(function (s) { return s.trim();}).filter(Boolean);
var b = (pagesB[p] || '').split('\n').map(function (s) { return s.trim();}).filter(Boolean);
diffLines(a, b).forEach(function (d) {
if (d.type!== 'same') results.push({ page: p + 1, type: d.type, text: d.text, newText: d.newText || ''});
});
}
return results;
}
function diffReportText(results, nameA, nameB) {
var label = { add: '新增', del: '刪除', mod: '修改'};
var lines = ['文件比對報告', '原文件：' + nameA, '新文件：' + nameB,
'差異共 ' + results.length + ' 處', ''];
results.forEach(function (r) {
lines.push('第 ' + r.page + ' 頁【' + (label[r.type] || r.type || '差異') + '】' + r.text +
(r.type === 'mod'? ' → ' + r.newText: ''));
});
return lines.join('\n');
}
/* 視覺像素比對：紅＝僅原檔（刪除）、藍＝僅新檔（新增）、紫＝雙方皆改、淡灰＝未變更 */
function computeVisualDiff(rgbaA, rgbaB, width, height, opts) {
opts = opts || {};
var w = Math.max(0, width | 0), h = Math.max(0, height | 0);
var totalPixels = w * h;
var out = new Uint8ClampedArray(totalPixels * 4);
if (!totalPixels) return { diffPixels: 0, totalPixels: 0, diffPercent: 0, diffRgba: out };
var threshold = opts.threshold != null ? Math.max(1, Number(opts.threshold)) : 24;
var fade = opts.fade != null ? Number(opts.fade) : 0.32;
var diffPixels = 0;
for (var p = 0; p < totalPixels; p++) {
var i = p * 4;
var rA = rgbaA ? rgbaA[i] : 255, gA = rgbaA ? rgbaA[i + 1] : 255, bA = rgbaA ? rgbaA[i + 2] : 255;
var rB = rgbaB ? rgbaB[i] : 255, gB = rgbaB ? rgbaB[i + 1] : 255, bB = rgbaB ? rgbaB[i + 2] : 255;
var d = Math.max(Math.abs(rA - rB), Math.abs(gA - gB), Math.abs(bA - bB));
if (d <= threshold) {
var lum = Math.round((0.299 * rA + 0.587 * gA + 0.114 * bA) * fade + 255 * (1 - fade));
out[i] = lum; out[i + 1] = lum; out[i + 2] = lum; out[i + 3] = 255;
} else {
diffPixels++;
var lumA = 0.299 * rA + 0.587 * gA + 0.114 * bA;
var lumB = 0.299 * rB + 0.587 * gB + 0.114 * bB;
if (lumA + 18 < lumB) {
// 原檔較深（原檔有內容、新檔變淺／移除）→ 紅色
out[i] = 225; out[i + 1] = 45; out[i + 2] = 57; out[i + 3] = 255;
} else if (lumB + 18 < lumA) {
// 新檔較深（新檔新增內容）→ 藍色
out[i] = 37; out[i + 1] = 99; out[i + 2] = 235; out[i + 3] = 255;
} else {
// 兩者亮度相近但色相／內容改變 → 紫色
out[i] = 168; out[i + 1] = 40; out[i + 2] = 210; out[i + 3] = 255;
}
}
}
var diffPercent = Math.round((diffPixels / totalPixels) * 10000) / 100;
return { diffPixels: diffPixels, totalPixels: totalPixels, diffPercent: diffPercent, diffRgba: out };
}

/* ---------- 進階搜尋 ---------- */
function findMatches(text, query, opts) {
opts = opts || {};
if (!query) return [];
var out = [];
if (opts.regex) {
var re;
try { re = new RegExp(query, 'g' + (opts.caseSensitive? '': 'i'));}
catch (e) { return { error: '正則表達式有誤：' + e.message, matches: []};}
var m;
while ((m = re.exec(text))!== null) {
out.push({ index: m.index, length: m[0].length, text: m[0]});
if (m[0].length === 0) re.lastIndex++;
if (out.length > 5000) break;
}
return out;
}
var hay = opts.caseSensitive? text: text.toLowerCase();
var needle = opts.caseSensitive? query: query.toLowerCase();
var pos = 0;
while (true) {
var at = hay.indexOf(needle, pos);
if (at < 0) break;
if (opts.wholeWord) {
var before = at > 0? text[at - 1]: ' ';
var after = at + needle.length < text.length? text[at + needle.length]: ' ';
if (/[\w]/.test(before) || /[\w]/.test(after)) { pos = at + 1; continue;}
}
out.push({ index: at, length: needle.length, text: text.substr(at, needle.length)});
pos = at + Math.max(1, needle.length);
if (out.length > 5000) break;
}
return out;
}

/* ---------- 自動辨識表單 ----------
items: pdfjs text items [{str, transform, width, height}]，回傳候選欄位 */
function detectFormCandidates(items, pageIndex) {
var cands = [];
items.forEach(function (it) {
var x = it.transform[4], y = it.transform[5];
var h = it.height || Math.abs(it.transform[3]) || 12;
var s = it.str;
// 底線連續 ____
var re = /_{3,}/g, m;
while ((m = re.exec(s))!== null) {
var ratio = m.index / Math.max(1, s.length);
var wRatio = m[0].length / Math.max(1, s.length);
var label = s.slice(0, m.index).replace(/[：:]\s*$/, '').trim() || '欄位';
cands.push({ name: label.slice(-12) || '欄位', fieldType: 'text', page: pageIndex,
x: x + it.width * ratio, y: y - 2, w: Math.max(60, it.width * wRatio), h: Math.max(16, h + 6),
reason: '底線空白'});
}
// □ 勾選框
var re2 = /[□☐]/g;
while ((m = re2.exec(s))!== null) {
var label2 = s.slice(m.index + 1).trim().split(/\s{2,}|[□☐]/)[0].slice(0, 12) || '勾選';
cands.push({ name: label2, fieldType: 'checkbox', page: pageIndex,
x: x + it.width * (m.index / Math.max(1, s.length)), y: y, w: 14, h: 14, reason: '□ 符號'});
}
// 標籤：結尾冒號且後面空白（同行無其他文字時由呼叫端判斷寬度）
if (/[：:]\s*$/.test(s) && s.trim().length >= 2 &&!/_{3,}/.test(s)) {
cands.push({ name: s.replace(/[：:]\s*$/, '').trim().slice(-12), fieldType: 'text', page: pageIndex,
x: x + it.width + 6, y: y - 2, w: 180, h: Math.max(16, h + 6), reason: '標籤後空白'});
}
});
// 去重（同頁相近位置）
return cands.filter(function (c, i) {
return!cands.some(function (o, j) {
return j < i && o.page === c.page && Math.abs(o.x - c.x) < 8 && Math.abs(o.y - c.y) < 8;
});
});
}

/* ---------- 測量 ---------- */
function measureDistance(points, scale) { // scale: 每 pt 對應的實際單位
var d = 0;
for (var i = 1; i < points.length; i++) d += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
return d * (scale || 1);
}
function measureArea(points, scale) {
var a = 0;
for (var i = 0; i < points.length; i++) {
var p = points[i], q = points[(i + 1) % points.length];
a += p[0] * q[1] - q[0] * p[1];
}
return Math.abs(a / 2) * (scale || 1) * (scale || 1);
}
function measureAngle(p1, vertex, p2) {
if (!p1 || !vertex || !p2) return 0;
var ax = p1[0] - vertex[0], ay = p1[1] - vertex[1];
var bx = p2[0] - vertex[0], by = p2[1] - vertex[1];
var la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
if (la === 0 || lb === 0) return 0;
var cos = (ax * bx + ay * by) / (la * lb);
if (cos > 1) cos = 1;
if (cos < -1) cos = -1;
return Math.acos(cos) * 180 / Math.PI;
}
function measureRadius(center, edgePt, scale) {
if (!center || !edgePt) return { radius: 0, diameter: 0, circumference: 0, area: 0 };
var r = Math.hypot(edgePt[0] - center[0], edgePt[1] - center[1]) * (scale || 1);
return {
radius: r,
diameter: r * 2,
circumference: 2 * Math.PI * r,
area: Math.PI * r * r
};
}

/* ---------- 表格文字擷取（CSV/Excel 用）：依 y 分行、x 排序、間距分欄 ---------- */
function itemsToRows(items) {
var lines = [];
items.forEach(function (it) {
if (!it.str.trim()) return;
var y = it.transform[5];
var line = lines.find(function (l) { return Math.abs(l.y - y) < 4;});
if (!line) { line = { y: y, cells: []}; lines.push(line);}
line.cells.push({ x: it.transform[4], w: it.width, text: it.str});
});
lines.sort(function (a, b) { return b.y - a.y;});
return lines.map(function (line) {
line.cells.sort(function (a, b) { return a.x - b.x;});
var row = [], cur = null, curEnd = 0;
line.cells.forEach(function (c) {
if (cur === null || c.x - curEnd > 18) { cur = c.text; row.push(cur);}
else { row[row.length - 1] += ' ' + c.text;}
curEnd = c.x + c.w;
});
return row;
});
}
function rowsToCsv(rows) {
return rows.map(function (r) {
return r.map(function (c) { return '"' + String(c).replace(/"/g, '""') + '"';}).join(',');
}).join('\r\n');
}

/* ---------- OOXML 產生（DOCX/XLSX/PPTX，用 JSZip） ---------- */
function esc(s) {
return String(s == null? '': s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
async function buildDocx(JSZip, pagesText, title) {
var zip = new JSZip();
zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
'<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
'<Default Extension="xml" ContentType="application/xml"/>' +
'<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
var body = '';
if (title) body += '<w:p><w:r><w:rPr><w:b/><w:sz w:val="36"/></w:rPr><w:t xml:space="preserve">' + esc(title) + '</w:t></w:r></w:p>';
pagesText.forEach(function (pageText, pi) {
if (pi > 0) body += '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
String(pageText || '').split('\n').forEach(function (line) {
if (!line.trim()) return;
body += '<w:p><w:r><w:t xml:space="preserve">' + esc(line) + '</w:t></w:r></w:p>';
});
});
zip.file('word/document.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + body +
'<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>');
return zip.generateAsync({ type: 'uint8array'});
}
async function buildXlsx(JSZip, sheets) {
/* sheets: [{name, rows:[[cell]], colWidths?, rowHeights?, merges?, freeze?}]
   cell 可為字串/數字，或 {text, value?, type?, style:{bold,italic,strike,
   size,color,fill,align,valign,wrap,border,numFmt}}（#238 照 PDF 表格樣式）。
   樣式去重寫入 xl/styles.xml；合併儲存格、欄寬列高、列印 fit-to-page。 */
var zip = new JSZip();
var ct = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
'<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
'<Default Extension="xml" ContentType="application/xml"/>' +
'<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
'<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>';
sheets.forEach(function (_, i) {
ct += '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
});
zip.file('[Content_Types].xml', ct + '</Types>');
zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
var wbSheets = '', wbRels = '';
sheets.forEach(function (sh, i) {
wbSheets += '<sheet name="' + esc(sh.name || ('工作表' + (i + 1))).slice(0, 31) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>';
wbRels += '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>';
});
wbRels += '<Relationship Id="rId' + (sheets.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>';
zip.file('xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' + wbSheets + '</sheets></workbook>');
zip.file('xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + wbRels + '</Relationships>');
/* ---- 樣式表（去重） ---- */
var fonts = [], fills = [], borders = [], numFmts = [], cellXfs = [];
var fontMap = {}, fillMap = {}, borderMap = {}, fmtMap = {}, xfMap = {};
function reg(list, map, key, xml) {
if (map[key] == null) { map[key] = list.length; list.push(xml); }
return map[key];
}
reg(fills, fillMap, 'none', '<fill><patternFill patternType="none"/></fill>');
reg(fills, fillMap, 'gray125', '<fill><patternFill patternType="gray125"/></fill>');
function styleIndex(st) {
st = st || {};
var fontKey = [st.bold ? 1 : 0, st.italic ? 1 : 0, st.strike ? 1 : 0,
  st.size || 11, st.color || ''].join('|');
var fontId = reg(fonts, fontMap, fontKey,
  '<font>' + (st.bold ? '<b/>' : '') + (st.italic ? '<i/>' : '') +
  (st.strike ? '<strike/>' : '') + '<sz val="' + (st.size || 11) + '"/>' +
  (st.color ? '<color rgb="FF' + st.color + '"/>' : '') +
  '<name val="Microsoft JhengHei"/><family val="2"/></font>');
var fillId = st.fill ? reg(fills, fillMap, st.fill,
  '<fill><patternFill patternType="solid"><fgColor rgb="FF' + st.fill +
  '"/><bgColor rgb="FF' + st.fill + '"/></patternFill></fill>') : 0;
var b = st.border || '';
var side = function (name, on, color) {
  return on ? '<' + name + ' style="thin"><color rgb="FF' + (color || 'BFBFBF') + '"/></' + name + '>'
            : '<' + name + '/>';
};
var borderId = reg(borders, borderMap, b, '<border>' +
  side('left', b === 'all' || b === 'vertical' || b === 'outer') +
  side('right', b === 'all' || b === 'vertical' || b === 'outer') +
  side('top', b === 'all' || b === 'horizontal' || b === 'outer') +
  side('bottom', b === 'all' || b === 'horizontal' || b === 'outer' ||
       b === 'bottom' || b === 'bottom-light',
       b === 'bottom' ? '808080' : 'BFBFBF') + '<diagonal/></border>');
var fmtId = 0;
if (st.numFmt) {
  fmtId = 164 + reg(numFmts, fmtMap, st.numFmt,
    '<numFmt numFmtId="' + (164 + numFmts.length) + '" formatCode="' + esc(st.numFmt) + '"/>');
}
var xfKey = [fontId, fillId, borderId, fmtId, st.align || '', st.valign || 'center',
  st.wrap ? 1 : 0].join('|');
return reg(cellXfs, xfMap, xfKey,
  '<xf numFmtId="' + fmtId + '" fontId="' + fontId + '" fillId="' + fillId +
  '" borderId="' + borderId + '" xfId="0" applyNumberFormat="1" applyFont="1"' +
  ' applyFill="1" applyBorder="1" applyAlignment="1"><alignment' +
  (st.align ? ' horizontal="' + st.align + '"' : '') +
  ' vertical="' + (st.valign || 'center') + '"' +
  (st.wrap ? ' wrapText="1"' : '') + '/></xf>');
}
var colName = function (n) { var s = ''; n++; while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26);} return s;};
/* 預設樣式保底：純字串/空工作表也要有 fonts/borders/cellXfs 各至少
   1 筆，否則 Excel 開啟會跳「檔案部分內容發生問題」復原警告。 */
styleIndex({});
/* 先掃全部儲存格註冊樣式，再寫工作表 */
sheets.forEach(function (sh) {
(sh.rows || []).forEach(function (row) {
(row || []).forEach(function (cell) {
if (cell && typeof cell === 'object') cell._s = styleIndex(cell.style);
});
});
});
zip.file('xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
'<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
(numFmts.length ? '<numFmts count="' + numFmts.length + '">' + numFmts.join('') + '</numFmts>' : '') +
'<fonts count="' + fonts.length + '">' + fonts.join('') + '</fonts>' +
'<fills count="' + fills.length + '">' + fills.join('') + '</fills>' +
'<borders count="' + borders.length + '">' + borders.join('') + '</borders>' +
'<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
'<cellXfs count="' + cellXfs.length + '">' + cellXfs.join('') + '</cellXfs>' +
'<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>');
sheets.forEach(function (sh, si) {
var rowsXml = '';
(sh.rows || []).forEach(function (row, ri) {
var cells = '';
(row || []).forEach(function (cell, ci) {
var ref = colName(ci) + (ri + 1);
var isObj = cell && typeof cell === 'object';
var text = isObj ? String(cell.text == null ? '' : cell.text) : String(cell == null ? '' : cell);
var sAttr = isObj && cell._s != null ? ' s="' + cell._s + '"' : '';
var val = isObj && typeof cell.value === 'number' && isFinite(cell.value) ? cell.value : null;
if (val === null && !isObj) {
var num = parseFloat(text.replace(/,/g, ''));
if (text !== '' && !isNaN(num) && /^[\d,.\-+]+$/.test(text.trim())) val = num;
}
if (val !== null) {
cells += '<c r="' + ref + '"' + sAttr + '><v>' + val + '</v></c>';
} else if (text !== '') {
cells += '<c r="' + ref + '"' + sAttr + ' t="inlineStr"><is><t xml:space="preserve">' + esc(text) + '</t></is></c>';
} else if (sAttr) {
cells += '<c r="' + ref + '"' + sAttr + '/>';
}
});
var ht = sh.rowHeights && sh.rowHeights[ri];
rowsXml += '<row r="' + (ri + 1) + '"' +
(ht ? ' ht="' + ht + '" customHeight="1"' : '') + '>' + cells + '</row>';
});
var maxCols = Math.max.apply(null, (sh.rows || []).map(function (r) { return (r || []).length; }).concat([0]));
var colWidths = '';
for (var ci2 = 0; ci2 < maxCols; ci2++) {
var w = sh.colWidths && sh.colWidths[ci2];
if (!w) {
var mx = 8;
(sh.rows || []).forEach(function (r) {
var c = (r || [])[ci2];
var t = c && typeof c === 'object' ? String(c.text || '') : String(c || '');
mx = Math.max(mx, t.length * 1.8);
});
w = Math.min(48, mx);
}
colWidths += '<col min="' + (ci2 + 1) + '" max="' + (ci2 + 1) + '" width="' + Number(w).toFixed(1) + '" customWidth="1"/>';
}
var mergesXml = '';
if (sh.merges && sh.merges.length) {
mergesXml = '<mergeCells count="' + sh.merges.length + '">' + sh.merges.map(function (m) {
return '<mergeCell ref="' + colName(m.c) + (m.r + 1) + ':' +
colName(m.c + (m.colSpan || 1) - 1) + (m.r + (m.rowSpan || 1)) + '"/>';
}).join('') + '</mergeCells>';
}
var freeze = sh.freeze === false ? '' :
'<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>';
zip.file('xl/worksheets/sheet' + (si + 1) + '.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
'<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' +
'<sheetViews><sheetView workbookViewId="0" showGridLines="0">' + freeze + '</sheetView></sheetViews>' +
'<sheetFormatPr defaultRowHeight="18"/>' +
/* OOXML 順序（#306）：pageMargins 必須在 pageSetup 之前，順序
   相反 Excel 會報檔案損壞；空表不輸出空 <cols></cols>。 */
(colWidths ? '<cols>' + colWidths + '</cols>' : '') +
'<sheetData>' + rowsXml + '</sheetData>' + mergesXml +
'<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>' +
'<pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="0"/>' +
'</worksheet>');
});
return zip.generateAsync({ type: 'uint8array'});
}
async function buildPptx(JSZip, pagesText, title) {
var zip = new JSZip();
var n = Math.max(1, pagesText.length);
var ct = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
'<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
'<Default Extension="xml" ContentType="application/xml"/>' +
'<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>' +
'<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>' +
'<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>' +
'<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>';
for (var i = 1; i <= n; i++) ct += '<Override PartName="/ppt/slides/slide' + i + '.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>';
zip.file('[Content_Types].xml', ct + '</Types>');
zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>');
var sldIds = '', presRels = '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>';
for (i = 1; i <= n; i++) {
sldIds += '<p:sldId id="' + (255 + i) + '" r:id="rId' + (i + 1) + '"/>';
presRels += '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide' + i + '.xml"/>';
}
zip.file('ppt/presentation.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
'<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">' +
'<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>' + sldIds + '</p:sldIdLst>' +
'<p:sldSz cx="12192000" cy="6858000"/></p:presentation>');
zip.file('ppt/_rels/presentation.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + presRels + '</Relationships>');
zip.file('ppt/theme/theme1.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
'<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office Theme"><a:themeElements>' +
'<a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>' +
'<a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1>' +
'<a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4>' +
'<a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme>' +
'<a:fontScheme name="Office"><a:majorFont><a:latin typeface="Calibri"/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/></a:minorFont></a:fontScheme>' +
'<a:fmtScheme name="Office"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>' +
'<a:lnStyleLst><a:ln><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>' +
'<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>' +
'<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>' +
'</a:themeElements></a:theme>');
zip.file('ppt/slideMasters/slideMaster1.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
'<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">' +
'<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>' +
'<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>' +
'<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>');
zip.file('ppt/slideMasters/_rels/slideMaster1.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>' +
'<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/></Relationships>');
zip.file('ppt/slideLayouts/slideLayout1.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
'<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank">' +
'<p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld></p:sldLayout>');
zip.file('ppt/slideLayouts/_rels/slideLayout1.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>');
pagesText.forEach(function (pageText, pi) {
var lines = String(pageText || '').split('\n').filter(function (l) { return l.trim();}).slice(0, 30);
var paras = lines.map(function (line, li) {
return '<a:p><a:r><a:rPr lang="zh-TW" sz="' + (li === 0? 2800: 1600) + '"' + (li === 0? ' b="1"': '') +
'/><a:t>' + esc(line) + '</a:t></a:r></a:p>';
}).join('');
if (!paras) paras = '<a:p><a:r><a:t>（第 ' + (pi + 1) + ' 頁無文字）</a:t></a:r></a:p>';
zip.file('ppt/slides/slide' + (pi + 1) + '.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
'<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">' +
'<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>' +
'<p:sp><p:nvSpPr><p:cNvPr id="2" name="TextBox"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>' +
'<p:spPr><a:xfrm><a:off x="457200" y="274320"/><a:ext cx="11277600" cy="6309360"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>' +
'<p:txBody><a:bodyPr wrap="square"><a:normAutofit/></a:bodyPr><a:lstStyle/>' + paras + '</p:txBody></p:sp>' +
'</p:spTree></p:cSld></p:sld>');
zip.file('ppt/slides/_rels/slide' + (pi + 1) + '.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>');
});
return zip.generateAsync({ type: 'uint8array'});
}
function pagesToHtml(pagesText, title) {
var body = pagesText.map(function (t, i) {
return '<section><h2>第 ' + (i + 1) + ' 頁</h2>' +
String(t || '').split('\n').filter(function (l) { return l.trim();})
.map(function (l) { return '<p>' + esc(l) + '</p>';}).join('') + '</section>';
}).join('\n');
return '<!DOCTYPE html><html lang="zh-Hant"><head><meta charset="UTF-8"><title>' + esc(title || '文件') +
'</title><style>body{font-family:"Microsoft JhengHei",sans-serif;max-width:900px;margin:24px auto;line-height:1.7}section{border-bottom:1px solid #ccc;padding:12px 0}</style></head><body><h1>' +
esc(title || '文件') + '</h1>' + body + '</body></html>';
}

/* ---------- XFDF / 表單資料 ---------- */
function formDataToXfdf(values) {
var fields = Object.keys(values).map(function (name) {
return '<field name="' + esc(name) + '"><value>' + esc(values[name]) + '</value></field>';
}).join('');
return '<?xml version="1.0" encoding="UTF-8"?>\n<xfdf xmlns="http://ns.adobe.com/xfdf/" xml:space="preserve"><fields>' + fields + '</fields></xfdf>';
}
function parseXfdf(xml) {
var out = {};
var re = /<field\s+name="([^"]*)"[^>]*>(?:<value>([\s\S]*?)<\/value>)?/g, m;
while ((m = re.exec(xml))!== null) {
out[m[1]] = (m[2] || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
}
return out;
}
function annotationsToXfdf(pagesAnns) {
var items = [];
pagesAnns.forEach(function (anns, pi) {
(anns || []).forEach(function (a) {
if (a.text) items.push('<freetext page="' + pi + '" rect="' + [a.x || 0, a.y || a.yTop || 0, (a.x || 0) + (a.w || 100), (a.y || a.yTop || 0) + (a.h || 30)].join(',') +
'" title="' + esc(a.type) + '"><contents>' + esc(a.text) + '</contents></freetext>');
});
});
return '<?xml version="1.0" encoding="UTF-8"?>\n<xfdf xmlns="http://ns.adobe.com/xfdf/" xml:space="preserve"><annots>' + items.join('') + '</annots></xfdf>';
}

/* ---------- 英文拼字檢查（常用字表） ---------- */
var COMMON = ('the of and a to in is you that it he was for on are as with his they i at be this have from or one had by word but not what all were we when your can said there use an each which she do how their if will up other about out many then them these so some her would make like him into time has look two more write go see number no way could people my than first water been call who oil its now find long down day did get come made may part over new sound take only little work know place year live me back give most very after thing our just name good sentence man think say great where help through much before line right too mean old any same tell boy follow came want show also around form three small set put end does another large must big even such because turn here why ask went men read need land different home us move try kind hand picture again change off play spell air away animal house point page letter mother answer found study still learn should world high every near add food between own below country plant last school father keep tree never start city earth eye light thought head under story saw left few while along might close something seem next hard open example begin life always those both paper together got group often run document file page text pdf editor form field data user password print copy').split(' ');
var commonSet = {};
COMMON.forEach(function (w) { commonSet[w] = true;});
function spellCheck(text, extraWords) {
var dict = Object.assign({}, commonSet);
(extraWords || []).forEach(function (w) { dict[String(w).toLowerCase()] = true;});
var bad = {};
(String(text).match(/[A-Za-z][a-z']+/g) || []).forEach(function (w) {
var lw = w.toLowerCase().replace(/'s$/, '');
if (lw.length < 3) return;
if (!dict[lw] &&!dict[lw.replace(/s$/, '')] &&!dict[lw.replace(/ed$/, '')] &&!dict[lw.replace(/ing$/, '')]) {
bad[w] = (bad[w] || 0) + 1;
}
});
return Object.keys(bad).map(function (w) { return { word: w, count: bad[w]};})
.sort(function (a, b) { return b.count - a.count;});
}

/* ---------- 頁面範圍解析 "1-3,5,8-" ---------- */
function parsePageRange(str, total) {
  var out = [];
  String(str || '').split(/[,，]/).forEach(function (part) {
    part = part.trim();
    if (!part) return;
    var m = part.match(/^(\d+)(?:\s*[-~]\s*(\d*))?$/);
    if (!m) return; // 嚴格格式：負數/小數/尾隨文字一律無效，避免刪錯頁
    var a = parseInt(m[1], 10);
    var b = m[2] === '' ? total : (m[2] ? parseInt(m[2], 10) : a);
    if (a < 1 || b < a) return;
    a = Math.max(1, Math.min(a, total));
    b = Math.max(1, Math.min(b, total));
    for (var i = a; i <= b; i++) out.push(i - 1);
  });
  return Array.from(new Set(out)).sort(function (a, b) { return a - b; });
}

var api = {
diffLines: diffLines, compareDocuments: compareDocuments, diffReportText: diffReportText,
computeVisualDiff: computeVisualDiff,
findMatches: findMatches, detectFormCandidates: detectFormCandidates,
measureDistance: measureDistance, measureArea: measureArea,
measureAngle: measureAngle, measureRadius: measureRadius,
itemsToRows: itemsToRows, rowsToCsv: rowsToCsv,
buildDocx: buildDocx, buildXlsx: buildXlsx, buildPptx: buildPptx, pagesToHtml: pagesToHtml,
formDataToXfdf: formDataToXfdf, parseXfdf: parseXfdf, annotationsToXfdf: annotationsToXfdf,
spellCheck: spellCheck, parsePageRange: parsePageRange, esc: esc
};
if (typeof module!== 'undefined' && module.exports) module.exports = api;
global.Core2 = api;
})(typeof window!== 'undefined'? window: globalThis);
