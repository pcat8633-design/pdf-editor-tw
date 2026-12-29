/* #381 裁切／分割頁面：核心邏輯＋存檔重開驗證每塊尺寸不變 */
const assert = require('assert');
const C = require('../src/crop-split-core.js');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

/* 快速切塊 */
ok(JSON.stringify(C.quickBlocks(2)) === '{"x":[0.5],"y":[]}', '2塊');
ok(C.cells(C.quickBlocks(4).x, C.quickBlocks(4).y).length === 4, '4塊');
ok(C.cells(C.quickBlocks(6).x, C.quickBlocks(6).y).length === 6, '6塊');
ok(C.cells(C.quickBlocks(9).x, C.quickBlocks(9).y).length === 9, '9塊');
/* 切一半可疊加、再按取消 */
let x = C.toggleHalf([]); ok(x.on && x.lines[0] === 0.5, 'X切一半');
let y = C.toggleHalf([]); ok(C.cells(x.lines, y.lines).length === 4, '疊加十字4塊');
ok(C.toggleHalf(x.lines).on === false, '再按取消');
/* 新增線條上限10、放最大空隙、右鍵刪除 */
let lines = [];
for (let i = 0; i < 10; i++) lines = C.addLine(lines);
ok(lines.length === 10 && C.addLine(lines) === null, '最多10條');
ok(C.removeLine([0.25, 0.5, 0.75], 1).length === 2, '刪除線條');
ok(JSON.stringify(C.distribute([0.1, 0.9])) === JSON.stringify([1 / 3, 2 / 3]), '平均分配');
/* 每塊尺寸＝原頁實際占的寬高（不縮放） */
const vs = { w: 600, h: 800, rot: 0, baseW: 600, baseH: 800, ox: 0, oy: 0 };
const cs = C.cells([0.5], [0.5]);
const crops = cs.map(c => C.viewRectToPdfCrop(c, vs));
ok(crops.every(c => c.w === 300 && c.h === 400), '每塊300x400pt原尺寸');
ok(crops[0].x === 0 && crops[0].y === 400 && crops[3].x === 300 && crops[3].y === 0, '塊位置');
/* 旋轉頁 */
const vs90 = { w: 800, h: 600, rot: 90, baseW: 600, baseH: 800, ox: 10, oy: 20 };
const c90 = C.viewRectToPdfCrop(cs[0], vs90);
ok(c90.w === 300 && c90.h === 400 && c90.x === 10 && c90.y === 20, '旋轉90塊尺寸與原點');
/* 邊距裁切 */
const mc = C.marginsToCrop({ left: 30, right: 30, top: 40, bottom: 40 }, vs);
ok(mc.x === 30 && mc.y === 40 && mc.w === 540 && mc.h === 720, '邊距轉裁切框');
/* 去白邊 */
const px = new Uint8ClampedArray(10 * 10 * 4).fill(255);
for (let yy = 2; yy < 8; yy++) for (let xx = 3; xx < 7; xx++) {
  const i = (yy * 10 + xx) * 4; px[i] = px[i + 1] = px[i + 2] = 0;
}
const wm = C.whiteMargins(px, 10, 10);
ok(Math.abs(wm.left - 0.3) < 1e-9 && Math.abs(wm.top - 0.2) < 1e-9, '去白邊邊界');
ok(C.whiteMargins(new Uint8ClampedArray(4 * 4 * 4).fill(255), 4, 4) === null, '全白無內容');
/* 範圍＋奇偶 */
ok(JSON.stringify(C.rangeIndices('1-3,5', 6, 'all', 0)) === '[0,1,2,4]', '範圍');
ok(JSON.stringify(C.rangeIndices('', 6, 'odd', 0)) === '[0,2,4]', '奇數頁');
ok(JSON.stringify(C.rangeIndices('', 6, 'even', 0)) === '[1,3,5]', '偶數頁');
ok(JSON.stringify(C.rangeIndices('current', 6, 'all', 2)) === '[2]', '目前頁');
/* 分割頁清單＋書籤位移 */
const pages = [{ id: 1 }, { id: 2 }, { id: 3 }];
const r = C.splitPageList(pages, [1], [0.5], [0.5], () => vs,
  (pg, cell, v) => ({ id: pg.id, crop: C.viewRectToPdfCrop(cell, v) }));
ok(r.pages.length === 6 && r.added === 3, '一頁切4塊共6頁');
const bms = C.bookmarkShift([{ page: 0 }, { page: 1 }, { page: 2 }], [1], 4);
ok(bms[0].page === 0 && bms[1].page === 1 && bms[2].page === 5, '書籤位移');

/* #402 cropToMargins 反函數：四種旋轉 roundtrip */
for (const rot of [0, 90, 180, 270]) {
  const v = rot % 180
    ? { w: 800, h: 600, rot, baseW: 600, baseH: 800, ox: 0, oy: 0 }
    : { w: 600, h: 800, rot, baseW: 600, baseH: 800, ox: 0, oy: 0 };
  const mg = { left: 60, right: 90, top: 80, bottom: 120 };
  const back = C.cropToMargins(C.marginsToCrop(mg, v), v);
  ok(['left','right','top','bottom'].every(k => Math.abs(back[k] - mg[k]) < 0.01),
    'rot' + rot + ' 邊距還原 ' + JSON.stringify(back));
}
/* 存檔重開：分割塊寫入 PDF 後每頁尺寸＝塊尺寸、內容不縮放 */
(async () => {
  const fs = require('fs'), path = require('path');
  const PDFLib = require('@cantoo/pdf-lib');
  const fontkit = require('@cantoo/fontkit');
  const ExportCore = require('../src/export-core.js');
  const fontBytes = fs.readFileSync(path.join(__dirname, '..', 'assets', 'NotoSansTC-Regular.otf'));
  const src = await PDFLib.PDFDocument.create();
  const p = src.addPage([600, 800]);
  p.drawText('TANK', { x: 50, y: 700, size: 24 });
  p.drawText('BOTTOM', { x: 350, y: 100, size: 24 });
  const srcBytes = await src.save();
  const splitPages = cs.map(c => ({ src: 0, srcIndex: 0, rot: 0, anns: [],
    crop: C.viewRectToPdfCrop(c, vs),
    cropBoxes: ['CropBox', 'MediaBox', 'TrimBox', 'BleedBox', 'ArtBox'] }));
  const out = await ExportCore.buildPdf({ PDFLib, fontkit, fontBytes,
    sources: [srcBytes], sourceFields: [[]], pages: splitPages,
    formValues: {}, metadata: {}, flattenForms: true });
  const doc = await PDFLib.PDFDocument.load(out);
  ok(doc.getPageCount() === 4, '存檔後4頁');
  for (let i = 0; i < 4; i++) {
    const s = doc.getPage(i).getSize();
    ok(Math.abs(s.width - 300) < 0.5 && Math.abs(s.height - 400) < 0.5,
      '第' + (i + 1) + '塊尺寸300x400，實際' + s.width + 'x' + s.height);
  }
  console.log('crop-split', n, 'passed');
})().catch(e => { console.error(e); process.exit(1); });
