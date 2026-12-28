/* #387 第一期：PDF 轉 Word/Excel 不靠 AI（格線切格/取消8欄/區塊/原尺寸嵌圖） */
'use strict';
const assert = require('assert');
const C = require('../src/ai-convert-core.js');
const V7 = require('../src/v7-core.js');
const JSZip = require('jszip');

let pass = 0;
function ok(name, fn) { fn(); pass++; console.log('ok -', name); }
async function okA(name, fn) { await fn(); pass++; console.log('ok -', name); }

/* 格線表格：4 欄 x 界 40,140,240,340,440；列界 y 700,660,620（PDF y 上） */
function gridShapes() {
  const shapes = [];
  [40, 140, 240, 340, 440].forEach(x =>
    shapes.push({ bbox: [x, 620, 0.8, 80], paint: 'stroke', stroke: [0,0,0], segments: [] }));
  [700, 660, 620].forEach(y =>
    shapes.push({ bbox: [40, y, 400, 0.8], paint: 'stroke', stroke: [0,0,0], segments: [] }));
  /* 表頭底色 */
  shapes.push({ bbox: [40, 660, 400, 40], paint: 'fill', fill: [0.85, 0.9, 1], segments: [] });
  return shapes;
}
function item(str, x, yTop, w) {
  return { str, transform: [12, 0, 0, 12, x, yTop], width: w || 60, height: 12, fontName: '' };
}
const tableItems = [
  item('品名', 60, 675), item('數量', 170, 675), item('單價', 270, 675), item('金額', 370, 675),
  item('螺絲', 60, 635), item('4', 180, 635, 12), item('100', 280, 635, 30), item('400', 380, 635, 30),
];

(async () => {
  ok('格線擷取：垂直5水平3底色1', () => {
    const g = C.extractGridLines(gridShapes());
    assert.strictEqual(g.vertical.length, 5);
    assert.strictEqual(g.horizontal.length, 3);
    assert.strictEqual(g.fills.length, 1);
    assert.ok(C.gridTableRegion(g));
  });

  ok('Excel 格線切格：4欄正確、表頭真底色、框線all', () => {
    const sheet = C.itemsToSheet(tableItems, { pageW: 595, shapes: gridShapes() });
    assert.strictEqual(sheet.cols, 4);
    assert.deepStrictEqual(sheet.plainRows[0], ['品名', '數量', '單價', '金額']);
    assert.deepStrictEqual(sheet.plainRows[1], ['螺絲', '4', '100', '400']);
    assert.strictEqual(sheet.rows[0][0].style.fill, 'D9E6FF');
    assert.strictEqual(sheet.rows[1][0].style.border, 'all');
    assert.ok(!sheet.rows[1][0].style.fill, '資料列不編底色');
  });

  ok('取消8欄上限：12欄全保留', () => {
    const items = [];
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 12; c++)
        items.push(item('C' + c + 'R' + r, 30 + c * 62, 700 - r * 30, 40));
    const t = C.itemsToTable(items, { pageW: 842 });
    assert.strictEqual(t.cols, 12);
    assert.strictEqual(t.rows[0][11], 'C11R0');
  });

  ok('區塊分割：標題在表格外不被塞進欄位', () => {
    const items = [item('報價單標題', 200, 760, 180)].concat(tableItems);
    const sheet = C.itemsToSheet(items, { pageW: 595, shapes: gridShapes() });
    assert.strictEqual(sheet.cols, 4);
    assert.ok(sheet.plainRows.some(r => r[0] === '報價單標題'));
    assert.ok(sheet.plainRows.some(r => r[0] === '品名' && r[3] === '金額'));
  });

  ok('雙欄閱讀順序：左欄先右欄後', () => {
    const items = [];
    for (let r = 0; r < 6; r++) {
      items.push(item('左欄第' + r + '行文字內容', 40, 700 - r * 24, 200));
      items.push(item('右欄第' + r + '行文字內容', 360, 700 - r * 24, 200));
    }
    const blocks = V7.itemsToBlocks(items);
    const text = blocks.map(b => b.text || '').join('|');
    assert.ok(text.indexOf('左欄') < text.indexOf('右欄'), text);
    assert.ok(text.lastIndexOf('左欄') < text.indexOf('右欄'), '左欄整段先：' + text);
  });

  ok('Word 格線表格區塊', () => {
    const blocks = V7.itemsToBlocks(tableItems, { shapes: gridShapes(), pageW: 595 });
    const tbl = blocks.find(b => b.type === 'table');
    assert.ok(tbl, JSON.stringify(blocks));
    assert.deepStrictEqual(tbl.rows[0], ['品名', '數量', '單價', '金額']);
    assert.strictEqual(tbl.rowStyles[0][0].fill, 'D9E6FF');
  });

  await okA('Word 原頁尺寸（橫向A3）+ 嵌入圖片', async () => {
    /* 1x1 png */
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';
    const blocks = [[
      { type: 'para', text: '內文' },
      { type: 'image', dataUrl: 'data:image/png;base64,' + png, w: 200, h: 100 },
    ]];
    const bytes = await V7.buildDocxLayout(JSZip, blocks, '測試',
      { pageSizes: [{ w: 1191, h: 842 }] });
    const zip = await JSZip.loadAsync(bytes);
    const doc = await zip.file('word/document.xml').async('string');
    assert.ok(doc.includes('w:w="23820"'), 'A3橫向寬');
    assert.ok(doc.includes('w:orient="landscape"'));
    assert.ok(doc.includes('r:embed="rIdImg1"'));
    assert.ok(zip.file('word/media/image1.png'), '圖片檔嵌入');
    const rels = await zip.file('word/_rels/document.xml.rels').async('string');
    assert.ok(rels.includes('media/image1.png'));
    const ct = await zip.file('[Content_Types].xml').async('string');
    assert.ok(ct.includes('image/png'));
  });

  await okA('Word 多頁不同尺寸 section', async () => {
    const bytes = await V7.buildDocxLayout(JSZip,
      [[{ type: 'para', text: '一' }], [{ type: 'para', text: '二' }]], '測試',
      { pageSizes: [{ w: 595, h: 842 }, { w: 842, h: 595 }] });
    const zip = await JSZip.loadAsync(bytes);
    const doc = await zip.file('word/document.xml').async('string');
    assert.ok(doc.includes('w:w="11900"') && doc.includes('w:w="16840"'), doc.slice(-600));
  });

  console.log('office-convert-phase1: ' + pass + ' passed');
})().catch(e => { console.error(e); process.exit(1); });
