/* 雙面掃描交錯合併與空白頁偵測／刪除／分割測試（含 PDF 存檔重開底層驗證） */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const PDFLib = require('pdf-lib');
const fontkit = require('@pdf-lib/fontkit');
const V6Core = require('../src/v6-core.js');
const ExportCore = require('../src/export-core.js');
const fontBytes = fs.readFileSync(path.join(__dirname, '..', 'assets', 'NotoSansTC-Regular.otf'));

let passed = 0;
function ok(cond, msg) {
  assert.strictEqual(!!cond, true, msg);
  passed++;
}

function makeRgba(w, h, fillR, fillG, fillB) {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    buf[i * 4] = fillR; buf[i * 4 + 1] = fillG; buf[i * 4 + 2] = fillB; buf[i * 4 + 3] = 255;
  }
  return buf;
}

(async () => {
  // 1. interleavePages 基本與邊界條件
  const front = ['F1', 'F2', 'F3'];
  const backRev = ['B3', 'B2', 'B1'];
  ok(JSON.stringify(V6Core.interleavePages(front, backRev, { reverseBack: true })) ===
    JSON.stringify(['F1', 'B1', 'F2', 'B2', 'F3', 'B3']),
    'interleave with reverseBack=true restores 1,2,3,4,5,6 order');

  ok(JSON.stringify(V6Core.interleavePages(front, ['B1', 'B2', 'B3'], { reverseBack: false })) ===
    JSON.stringify(['F1', 'B1', 'F2', 'B2', 'F3', 'B3']),
    'interleave with reverseBack=false keeps back order');

  ok(JSON.stringify(V6Core.interleavePages(['F1', 'F2', 'F3'], ['B1'], { reverseBack: false })) ===
    JSON.stringify(['F1', 'B1', 'F2', 'F3']),
    'interleave appends leftover pages when counts differ');

  ok(JSON.stringify(V6Core.interleavePages(['F1', 'F2', 'F3', 'F4'], ['B1', 'B2'], { reverseBack: false, groupSize: 2 })) ===
    JSON.stringify(['F1', 'F2', 'B1', 'B2', 'F3', 'F4']),
    'interleave respects groupSize=2');

  // 2. isBlankPageRgba
  const white = makeRgba(100, 100, 255, 255, 255);
  const rWhite = V6Core.isBlankPageRgba(white, 100, 100);
  ok(rWhite.isBlank === true && rWhite.nonWhitePixels === 0, 'pure white page is blank');

  // 邊緣 2px 黑框（掃描邊影），在預設 marginRatio=0.05 (5px) 下應仍判定為空白頁
  const edgeShadow = makeRgba(100, 100, 255, 255, 255);
  for (let y = 0; y < 100; y++) {
    for (let x = 0; x < 100; x++) {
      if (x < 2 || x >= 98 || y < 2 || y >= 98) {
        const i = (y * 100 + x) * 4;
        edgeShadow[i] = 20; edgeShadow[i + 1] = 20; edgeShadow[i + 2] = 20;
      }
    }
  }
  const rShadow = V6Core.isBlankPageRgba(edgeShadow, 100, 100, { marginRatio: 0.05 });
  ok(rShadow.isBlank === true, 'scanner edge shadows within margin still classified as blank');

  // 中央有黑色文字區塊（10x10 = 100 像素 > 0.25%）→ 非空白頁
  const content = makeRgba(100, 100, 255, 255, 255);
  for (let y = 40; y < 50; y++) {
    for (let x = 40; x < 50; x++) {
      const i = (y * 100 + x) * 4;
      content[i] = 0; content[i + 1] = 0; content[i + 2] = 0;
    }
  }
  const rContent = V6Core.isBlankPageRgba(content, 100, 100);
  ok(rContent.isBlank === false && rContent.nonWhitePixels === 100, 'page with content block is non-blank');

  // 3. splitRangesByBlanks
  ok(JSON.stringify(V6Core.splitRangesByBlanks(7, [0, 2, 3, 6])) === JSON.stringify([[1], [4, 5]]),
    'splitRangesByBlanks strips leading, consecutive, and trailing blank dividers');
  ok(JSON.stringify(V6Core.splitRangesByBlanks(4, [])) === JSON.stringify([[0, 1, 2, 3]]),
    'splitRangesByBlanks returns single full segment when no blanks');

  // 4. PDF 存檔重開底層驗證：交錯合併兩份不同尺寸頁面並以 ExportCore 輸出重開
  const makeSizedPdf = async (widths) => {
    const d = await PDFLib.PDFDocument.create();
    widths.forEach(w => d.addPage([w, 700]));
    return d.save();
  };
  const bytesFront = await makeSizedPdf([301, 303, 305]); // 正面 1, 3, 5
  const bytesBack = await makeSizedPdf([306, 304, 302]);  // 翻面掃描背面 6, 4, 2
  const frontDescriptors = [0, 1, 2].map(i => ({ src: 0, srcIndex: i, blank: false, rot: 0, anns: [] }));
  const backDescriptors = [0, 1, 2].map(i => ({ src: 1, srcIndex: i, blank: false, rot: 0, anns: [] }));
  const interleaved = V6Core.interleavePages(frontDescriptors, backDescriptors, { reverseBack: true });
  const outBytes = await ExportCore.buildPdf({
    PDFLib, fontkit, fontBytes,
    sources: [bytesFront, bytesBack],
    pages: interleaved
  });
  const reopened = await PDFLib.PDFDocument.load(outBytes);
  ok(reopened.getPageCount() === 6, 'reopened interleaved PDF has 6 pages');
  const widths = Array.from({ length: 6 }, (_, i) => Math.round(reopened.getPage(i).getSize().width));
  ok(JSON.stringify(widths) === JSON.stringify([301, 302, 303, 304, 305, 306]),
    'reopened interleaved pages are in exact 1,2,3,4,5,6 order: ' + JSON.stringify(widths));

  // 5. 依空白頁分割輸出重開驗證：假設索引 2 為空白分隔頁 → 切成 [0,1] 與 [3,4,5] 兩份 PDF
  const segs = V6Core.splitRangesByBlanks(interleaved.length, [2]);
  ok(segs.length === 2, 'split by blank page produces 2 segments');
  const part1 = await PDFLib.PDFDocument.load(await ExportCore.buildPdf({
    PDFLib, fontkit, fontBytes, sources: [bytesFront, bytesBack],
    pages: segs[0].map(i => interleaved[i])
  }));
  const part2 = await PDFLib.PDFDocument.load(await ExportCore.buildPdf({
    PDFLib, fontkit, fontBytes, sources: [bytesFront, bytesBack],
    pages: segs[1].map(i => interleaved[i])
  }));
  ok(part1.getPageCount() === 2 && Math.round(part1.getPage(0).getSize().width) === 301 &&
    Math.round(part1.getPage(1).getSize().width) === 302, 'split part 1 reopened with exact pages 1-2');
  ok(part2.getPageCount() === 3 && Math.round(part2.getPage(0).getSize().width) === 304 &&
    Math.round(part2.getPage(2).getSize().width) === 306, 'split part 2 reopened with exact pages 4-6');

  console.log(`interleave-blank-pages-test: ${passed} passed, 0 failed`);
})().catch(err => {
  console.error(err);
  process.exit(1);
});
