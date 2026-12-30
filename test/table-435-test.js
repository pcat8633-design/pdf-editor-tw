/* #435 表格：核心邏輯（建立/增刪列欄/合併/樣式/多選框線）
   ＋存檔重開驗證（向量文字可擷取、table 物件往返、改後再存不疊舊表）。
   執行：node test/table-435-test.js */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const T = require('../src/table-core.js');
const PDFLib = require('@cantoo/pdf-lib');
const fontkit = require('@cantoo/fontkit');
const ExportCore = require('../src/export-core.js');
let n = 0;
const ok = (c, m) => { assert(c, m); n++; console.log('  PASS', m); };

/* 建立與幾何 */
let t = T.create(100, 500, 400, 150, 3, 4, 'blue-header');
ok(t.cols.length === 4 && t.rows.length === 3, '建立 3列x4欄');
ok(t.w === 400 && t.h === 150, '整表尺寸');
ok(t.cells[0][0].bg === '#2f6fed' && t.cells[0][0].color === '#ffffff' &&
  t.cells[0][0].bold, '藍色表頭樣式');
let r00 = T.cellRect(t, 0, 0);
ok(r00.x === 100 && r00.y === 600 && r00.w === 100 && r00.h === 50,
  '第一格矩形（上列）');
ok(T.hitCell(t, 150, 620).r === 0 && T.hitCell(t, 450, 520).c === 3,
  '點選命中格');
ok(T.hitCell(t, 50, 620) === null, '表外不命中');

/* 快速樣式 */
T.applyQuickStyle(t, 'grid');
ok(t.cells[0][0].bg === null && t.cells[0][0].borders.top.color === '#333333',
  '黑白格線樣式');
T.applyQuickStyle(t, 'striped');
ok(t.cells[1][0].bg === '#f2f6fd' && t.cells[2][0].bg === '#ffffff',
  '淡色條紋樣式');

/* 多選＋框線範圍（鏡像鄰格） */
let sel = T.rangeSelection(t, { r: 0, c: 0 }, { r: 1, c: 1 });
ok(sel.length === 4, '拖曳框選 4 格');
T.applyBorders(t, sel, 'outer',
  { style: 'double', width: 1.5, color: '#c62828' });
ok(t.cells[0][0].borders.top.style === 'double' &&
  t.cells[0][0].borders.left.style === 'double', '外框套用');
ok(t.cells[0][0].borders.right.style !== 'double', '內線未被外框改到');
T.applyBorders(t, sel, 'inner',
  { style: 'dashed', width: 1, color: '#1565c0' });
ok(t.cells[0][0].borders.right.style === 'dashed' &&
  t.cells[0][1].borders.left.style === 'dashed', '內線＋鄰格鏡像一致');
T.applyBorders(t, ['2,3'], 'none',
  { style: 'solid', width: 1, color: '#000000' });
ok(t.cells[2][3].borders.top.style === 'none' &&
  t.cells[1][3].borders.bottom.style === 'none', '無框線＋鄰格鏡像');
T.setCellProps(t, sel, { bg: '#fff59d', align: 'center' });
ok(t.cells[1][1].bg === '#fff59d' && t.cells[1][1].align === 'center',
  '多選底色/對齊一次套用');

/* 合併/取消合併 */
t.cells[0][0].text = '標題';
ok(T.isRectSelection(t, sel), '矩形選取可合併');
ok(T.merge(t, sel), '合併 2x2');
ok(t.cells[0][0].colSpan === 2 && t.cells[0][0].rowSpan === 2 &&
  t.cells[1][1].covered, '合併跨距與 covered');
ok(T.hitCell(t, 250, 570).r === 0 && T.hitCell(t, 250, 570).c === 0,
  '點合併區命中主格');
ok(T.cellRect(t, 0, 0).w === 200 && T.cellRect(t, 0, 0).h === 100,
  '合併格矩形');
ok(!T.merge(t, ['0,0', '2,3']), '非矩形選取不可合併');
ok(T.canUnmerge(t, ['0,0']) && T.unmerge(t, ['0,0']), '取消合併');
ok(!t.cells[1][1].covered && t.cells[0][0].text === '標題',
  '取消合併保留主格文字');

/* 增刪列欄（含合併跨越） */
T.merge(t, T.rangeSelection(t, { r: 0, c: 0 }, { r: 1, c: 1 }));
const topBefore = t.y + t.h;
T.insertRow(t, 1);
ok(t.rows.length === 4 && t.cells[0][0].rowSpan === 3,
  '合併區中插入列：跨距+1');
ok(Math.abs(t.y + t.h - topBefore) < 0.001, '插入列上緣固定往下長');
ok(T.deleteRow(t, 1) && t.rows.length === 3 &&
  t.cells[0][0].rowSpan === 2, '刪除插入列跨距還原');
T.insertCol(t, 4);
ok(t.cols.length === 5 && t.w === 500, '右方插入欄整表變寬');
ok(T.deleteCol(t, 4) && t.cols.length === 4, '刪除欄');
let one = T.create(0, 0, 100, 40, 1, 1, 'grid');
ok(T.deleteRow(one, 0) === false && T.deleteCol(one, 0) === false,
  '最後一列/欄不可刪');

/* 拖格線/整表縮放/平均分配 */
let t2 = T.create(0, 0, 400, 200, 2, 4, 'grid');
T.resizeColLine(t2, 1, 30);
ok(t2.cols[0] === 130 && t2.cols[1] === 70 && t2.w === 400,
  '拖欄線相鄰互補');
T.resizeRowLine(t2, 1, 20);
ok(t2.rows[0] === 120 && t2.rows[1] === 80 && t2.h === 200,
  '拖列線相鄰互補');
T.resizeTable(t2, 10, 20, 800, 100);
ok(t2.x === 10 && Math.abs(t2.w - 800) < 1 && Math.abs(t2.h - 100) < 1,
  '拖邊角整表等比縮放');
T.distributeCols(t2); T.distributeRows(t2);
ok(t2.cols.every(v => Math.abs(v - 200) < 0.01) &&
  t2.rows.every(v => Math.abs(v - 50) < 0.01), '平均分配欄寬列高');

/* Tab 順序與自動列高 */
ok(T.nextCell(t, 0, 0, 1).c === 2, 'Tab 跳過合併 covered 格');
t.cells[2][0].text = '這是一段很長的文字需要自動換行讓列高變大繼續寫下去';
const hBefore = t.rows[2];
ok(T.autoGrowRow(t, 2) && t.rows[2] > hBefore, '文字太長列高自動變大');

/* 存檔重開：向量＋table 物件往返 */
(async () => {
  const fontBytes = fs.readFileSync(
    path.join(__dirname, '..', 'assets', 'NotoSansTC-Regular.otf'));
  const srcDoc = await PDFLib.PDFDocument.create();
  srcDoc.addPage([595, 842]);
  const srcBytes = await srcDoc.save();

  const ann = T.create(80, 560, 420, 160, 3, 3, 'blue-header');
  ann.cells[0][0].text = '項目';
  ann.cells[0][1].text = '數量';
  ann.cells[1][0].text = '蘋果';
  ann.cells[1][1].text = '12';
  T.merge(ann, T.rangeSelection(ann, { r: 2, c: 0 }, { r: 2, c: 2 }));
  ann.cells[2][0].text = '合計備註';
  T.applyBorders(ann, ['1,0'], 'bottom',
    { style: 'dashed', width: 1.5, color: '#c62828' });
  const pages = [{ src: 0, srcIndex: 0, blank: false, rot: 0,
    anns: [Object.assign({ id: 1 }, ann)] }];
  const out = await ExportCore.buildPdf({
    PDFLib, fontkit, fontBytes, sources: [srcBytes], pages,
    formValues: {}, metadata: {}, flattenForms: false });
  ok(out.length > 1000, '存檔產生 PDF');

  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc1 = await pdfjs.getDocument({ data: out.slice() }).promise;
  const tc1 = await doc1.getPage(1).then(p => p.getTextContent());
  const text1 = tc1.items.map(i => i.str).join(' ');
  ok(text1.includes('項目') && text1.includes('蘋果') &&
    text1.includes('合計備註'), '向量文字可擷取（不是圖片）: ' + text1);

  const restored = await ExportCore.readTables(PDFLib, out);
  ok(restored.length === 1 && restored[0].page === 0, 'table 物件讀回');
  const ra = restored[0].ann;
  ok(ra.cells[1][0].text === '蘋果' && ra.cells[2][0].colSpan === 3,
    '重開文字與合併跨距保留');
  ok(ra.cells[1][0].borders.bottom.style === 'dashed', '重開框線樣式保留');
  ok(!!ra._restoredRect && !!ra._restoredData, '還原標記（避免疊字）');

  /* 重開後改字再存：舊向量被遮、新字出現、舊字不殘留擷取 */
  ra.cells[1][0].text = '香蕉';
  const out2 = await ExportCore.buildPdf({
    PDFLib, fontkit, fontBytes, sources: [out],
    pages: [{ src: 0, srcIndex: 0, blank: false, rot: 0,
      anns: [Object.assign({ id: 2 }, ra)] }],
    formValues: {}, metadata: {}, flattenForms: false });
  const doc2 = await pdfjs.getDocument({ data: out2.slice() }).promise;
  const tc2 = await doc2.getPage(1).then(p => p.getTextContent());
  const text2 = tc2.items.map(i => i.str).join(' ');
  ok(text2.includes('香蕉'), '改後再存新字出現');
  ok(!text2.includes('蘋果'), '舊字真移除，擷取不到: ' + text2);
  const restored2 = await ExportCore.readTables(PDFLib, out2);
  ok(restored2.length === 1 &&
    restored2[0].ann.cells[1][0].text === '香蕉', '二次往返 table 物件更新');

  /* 壓平模式不嵌入 table 物件（定版） */
  const outFlat = await ExportCore.buildPdf({
    PDFLib, fontkit, fontBytes, sources: [srcBytes], pages,
    formValues: {}, metadata: {}, flattenForms: true, flattenAll: true });
  ok((await ExportCore.readTables(PDFLib, outFlat)).length === 0,
    '壓平不嵌入表格物件');

  console.log(`\ntable-435-test: ${n} passed, 0 failed`);
})().catch(e => { console.error(e); process.exit(1); });
