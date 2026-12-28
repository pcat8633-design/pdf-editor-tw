'use strict';
/* 翻譯後快照仍原文＋斜字遮蔽白條回歸（wang 實機，截圖不上傳）：
   - CropBox 原點非 (0,0)：快照/縮圖座標換算必須扣原點
   - 快照裁切直接以 renderScale 換算、單一註解失敗不整批中斷
   - 斜向標籤底色只取 quad 內像素、譯文沿原文角度（畫面＋存檔） */
const assert = require('assert');
const fs = require('fs');
const app = fs.readFileSync('src/renderer/app.js', 'utf8');
const agent = fs.readFileSync('src/renderer/translate-replace.js', 'utf8');
const exp = fs.readFileSync('src/export-core.js', 'utf8');

/* 原點記錄與換算 */
assert(app.includes('ox: (p.view && p.view[0])'), 'dims 記錄 CropBox 原點');
assert(app.includes('x -= curDims.ox || 0'), 'pdfToView 扣原點');
assert(app.includes('x -= vs.ox || 0'), 'pdfToViewAlt 扣原點');
assert(app.includes('ox: vs.ox || 0, oy: vs.oy || 0'), 'curDims 帶原點');
/* 快照：裁切與註解合成同一座標系、捕捉頁碼、壞註解不中斷 */
assert(app.includes('pdfToViewAlt(rect.x, rect.y + rect.h, pg, renderScale)'),
  '快照裁切以 renderScale 直接換算');
assert(app.includes('const pageIdx = current, pg = curPage()'), '快照捕捉頁碼');
assert(app.includes('try { drawAnn(ctx, a); } catch'), '單一註解失敗不中斷快照');
/* 斜字：底色取 quad 內、譯文旋轉 */
assert(agent.includes('inPolys'), '底色只取 quad 多邊形內像素');
assert(agent.includes('oxBg'), '底色取樣扣 CropBox 原點');
assert(app.includes('rotation: a.origAngle || 0'), '畫面譯文沿原文角度');
assert(app.includes('ctx.rotate(rotRad - rich.rotation'), 'canvas 斜字旋轉');
assert(exp.includes('rotation: ann.origAngle || 0'), '存檔譯文沿原文角度');
assert(exp.includes('o.rotate = PDFLib.degrees(rotDeg)'), 'pdf-lib 旋轉譯文');

/* 幾何驗證：原點位移與旋轉中心公式 */
function pdfToViewAlt(x, y, vs, s) {
  x -= vs.ox || 0; y -= vs.oy || 0;
  return [x * s, (vs.baseH - y) * s];
}
const vs = { baseW: 1000, baseH: 700, ox: 120, oy: 80 };
assert.deepStrictEqual(pdfToViewAlt(120, 780, vs, 2), [0, 0], '原點左上對齊畫布');
assert.deepStrictEqual(pdfToViewAlt(620, 430, vs, 2), [1000, 700], '中心對齊');
console.log('snapshot-diagonal-translate: all passed');
