/* 編輯文字表格逐格切分回歸（wang 2026-12-27 規格）：
   同列儲存格依垂直格線/大欄距拆開、跨水平格線不合併、
   同格多行仍合併；舊呼叫（無 opts）向下相容。 */
const fs = require('fs');
const path = require('path');
const Core3 = require('../src/core3.js');
let pass = 0, fail = 0;
const check = (n, c, extra) => {
  if (c) { pass++; console.log('  PASS', n); }
  else { fail++; console.log('  FAIL', n, extra || ''); }
};
const item = (str, x, y, size, w) =>
  ({ str, transform: [size, 0, 0, size, x, y], width: w, height: size, fontName: 'Calibri' });

console.log('== 同列 4 儲存格逐格拆分 ==');
const row = [
  item('Salesforce Case #', 60, 680, 11, 90),
  item('00081993', 156, 680, 11, 50),      // 與標籤僅距 6pt，但中間有豎線
  item('Estimate #', 230, 680, 11, 70),    // 與前格距 24pt（大欄距）
  item('6324', 306, 680, 11, 30)           // 與標籤僅距 6pt，但中間有豎線
];
const vLines = [
  { x: 153, y0: 665, y1: 695 },
  { x: 303, y0: 665, y1: 695 }
];
const cells = Core3.groupTextBlocks(row, { vLines, hLines: [] });
check('拆成 4 個獨立區塊', cells.length === 4,
  JSON.stringify(cells.map(b => b.text)));
check('每格文字完整不黏連',
  ['Salesforce Case #', '00081993', 'Estimate #', '6324']
    .every(t => cells.some(b => b.text === t)));
const est = cells.find(b => b.text === '6324');
check('6324 只框該格（原位置/寬度）', !!est && est.x === 306 && est.w === 30,
  JSON.stringify(est && { x: est.x, w: est.w }));

console.log('== #376 格線擷取不到：上下列欄位對齊切格 ==');
const headerData = Core3.groupTextBlocks([
  item('TANK NAME', 60, 700, 16, 110), item('QTY', 185, 700, 16, 40),
  item('VOLUM', 240, 700, 16, 70), item('CIRCULATION FLOW', 325, 700, 16, 170),
  item('11-C-1-4', 75, 665, 16, 80), item('4', 200, 665, 16, 10),
  item('0.82 m3', 250, 665, 16, 60), item('13.6 L/min', 360, 665, 16, 90)
]);
check('表頭四格逐格拆分（不整條）',
  ['TANK NAME', 'QTY', 'VOLUM', 'CIRCULATION FLOW']
    .every(t => headerData.some(b => b.text === t)),
  JSON.stringify(headerData.map(b => b.text)));
check('資料列四格逐格拆分',
  ['11-C-1-4', '4', '0.82 m3', '13.6 L/min']
    .every(t => headerData.some(b => b.text === t)),
  JSON.stringify(headerData.map(b => b.text)));

console.log('== 跨水平格線不合併 ==');
const stacked = [
  item('CS-34058', 60, 680, 11, 70),
  item('00081993', 60, 664, 11, 70)
];
const noGrid = Core3.groupTextBlocks(stacked);
check('對照：無格線時上下行會合併（證明格線是切分關鍵）',
  noGrid.length === 1, JSON.stringify(noGrid.map(b => b.text)));
const withH = Core3.groupTextBlocks(stacked,
  { vLines: [], hLines: [{ y: 672, x0: 50, x1: 220 }] });
check('hLines 隔開的上下兩列不合併', withH.length === 2,
  JSON.stringify(withH.map(b => b.text)));

console.log('== 水平範圍不重疊不合併 ==');
const offset = Core3.groupTextBlocks([
  item('左欄文字', 60, 680, 11, 40),
  item('右欄文字', 130, 664, 11, 40)
]);
check('不同欄位上下行保持獨立', offset.length === 2,
  JSON.stringify(offset.map(b => b.text)));

console.log('== 同格多行仍合併（有鄰欄與外框格線） ==');
const cellMulti = Core3.groupTextBlocks([
  item('07-20-2026', 60, 680, 11, 70),
  item('01:44:15 PM', 60, 664, 11, 75),
  item('Estimate', 200, 680, 11, 60),
  item('6324', 200, 664, 11, 30)
], {
  vLines: [{ x: 180, y0: 650, y1: 695 }],
  hLines: [{ y: 692, x0: 50, x1: 280 }, { y: 650, x0: 50, x1: 280 }]
});
const dt = cellMulti.find(b => b.text.includes('07-20-2026'));
check('日期+時間合併為 1 區塊', !!dt && dt.text.includes('01:44:15 PM') &&
  dt.lines.length === 2, JSON.stringify(cellMulti.map(b => b.text)));
check('鄰欄不被黏進來', !!dt && !dt.text.includes('Estimate') &&
  !dt.text.includes('6324'));

console.log('== 向下相容：一般段落與目錄點線 ==');
const para = Core3.groupTextBlocks([
  item('這是第一段的第一行內容，繼續說明。', 56, 720, 11, 300),
  item('這是第一段的第二行內容。', 56, 704, 11, 220)
]);
check('無 opts 段落兩行仍合併', para.length === 1 && para[0].lines.length === 2);
const toc = Core3.groupTextBlocks([
  item('5.2.1', 46.5, 408.8, 12, 24.1),
  item('Open Recent Files ' + '.'.repeat(55) + ' 74', 104.3, 408.8, 12, 477.1)
], { vLines: [], hLines: [] });
check('目錄點線行不被大欄距規則拆開',
  toc.length === 1 && toc[0].text.includes('5.2.1') && toc[0].text.includes('74'),
  JSON.stringify(toc.map(b => b.text)));

console.log('== textedit 擷取格線並保護格線（靜態接線） ==');
const te = fs.readFileSync(
  path.join(__dirname, '..', 'src', 'renderer', 'textedit.js'), 'utf8');
check('ensureBlocks 擷取頁面向量格線',
  te.includes('pageContentString') && te.includes('buildContentTree'));
check('格線傳入 groupTextBlocks',
  /groupTextBlocks\(items,\s*\{\s*vLines,\s*hLines\s*\}\)/.test(te));
check('m/l 線段與 re 矩形邊都擷取',
  te.includes("seg.op === 're'") && te.includes("seg.op === 'l'"));
check('解析失敗退回空陣列不擋編輯',
  te.includes('vLines: [], hLines: []'));
check('遮蓋/擦除範圍以鄰近格線為界',
  te.includes('clampRectToGrid'));

console.log('\nedittext-table-cells: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
