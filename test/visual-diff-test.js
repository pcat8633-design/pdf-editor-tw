/* 視覺像素比對核心測試：相同頁、刪除紅標、新增藍標、改色紫標、缺頁與靈敏度門檻 */
'use strict';
const assert = require('assert');
const Core2 = require('../src/core2.js');

let passed = 0;
function ok(cond, msg) {
  assert.strictEqual(!!cond, true, msg);
  passed++;
}

function makeBuf(w, h, r, g, b) {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    buf[i * 4] = r; buf[i * 4 + 1] = g; buf[i * 4 + 2] = b; buf[i * 4 + 3] = 255;
  }
  return buf;
}

// 1. 完全相同：diffPixels = 0，輸出淡灰
const a1 = makeBuf(10, 10, 200, 200, 200);
const b1 = makeBuf(10, 10, 200, 200, 200);
const r1 = Core2.computeVisualDiff(a1, b1, 10, 10);
ok(r1.diffPixels === 0 && r1.diffPercent === 0, 'identical images have 0 diff');
ok(r1.diffRgba[0] > 230 && r1.diffRgba[0] === r1.diffRgba[1], 'unchanged pixel faded to light gray');

// 2. 原檔有黑塊、新檔全白（刪除）→ 紅色 (225, 45, 57)
const a2 = makeBuf(10, 10, 255, 255, 255);
const b2 = makeBuf(10, 10, 255, 255, 255);
for (let i = 0; i < 10; i++) { // 10 pixels = 10%
  a2[i * 4] = 10; a2[i * 4 + 1] = 10; a2[i * 4 + 2] = 10;
}
const r2 = Core2.computeVisualDiff(a2, b2, 10, 10);
ok(r2.diffPixels === 10 && r2.diffPercent === 10, '10% removed pixels detected');
ok(r2.diffRgba[0] === 225 && r2.diffRgba[1] === 45 && r2.diffRgba[2] === 57, 'removed pixel colored red');

// 3. 新檔有黑塊、原檔全白（新增）→ 藍色 (37, 99, 235)
const r3 = Core2.computeVisualDiff(b2, a2, 10, 10);
ok(r3.diffPixels === 10 && r3.diffPercent === 10, '10% added pixels detected');
ok(r3.diffRgba[0] === 37 && r3.diffRgba[1] === 99 && r3.diffRgba[2] === 235, 'added pixel colored blue');

// 4. 同亮度色相改變（紅變綠）→ 紫色 (168, 40, 210)
const a4 = makeBuf(4, 4, 180, 70, 70);
const b4 = makeBuf(4, 4, 70, 130, 130);
const r4 = Core2.computeVisualDiff(a4, b4, 4, 4);
ok(r4.diffPixels === 16, 'color-changed pixels detected');
ok(r4.diffRgba[0] === 168 && r4.diffRgba[1] === 40 && r4.diffRgba[2] === 210, 'same-luma color change colored purple');

// 5. 缺頁（rgbaB = null，視為全白）
const r5 = Core2.computeVisualDiff(a2, null, 10, 10);
ok(r5.diffPixels === 10, 'missing B page treated as white');

// 6. 靈敏度門檻控制：差異 20 在 threshold=24 時忽略，在 threshold=10 時偵測
const a6 = makeBuf(4, 4, 240, 240, 240);
const b6 = makeBuf(4, 4, 220, 220, 220);
ok(Core2.computeVisualDiff(a6, b6, 4, 4, { threshold: 24 }).diffPixels === 0, 'sub-threshold noise ignored');
ok(Core2.computeVisualDiff(a6, b6, 4, 4, { threshold: 10 }).diffPixels === 16, 'tighter threshold catches subtle diff');

console.log(`visual-diff-test: ${passed} passed, 0 failed`);
