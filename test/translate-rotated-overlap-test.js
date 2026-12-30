'use strict';
/* 圖面旋轉標籤翻譯重疊回歸：斜向文字框/quad 必須框住原文，
   水平標籤維持原行為；遮蓋繪製接線存在。 */
const assert = require('assert');
const fs = require('fs');
const Core3 = require('../src/core3.js');
function item(str, x, y, size, deg, w) {
  const r = deg * Math.PI / 180;
  return { str, width: w, height: size, fontName: '',
    transform: [size * Math.cos(r), size * Math.sin(r),
      -size * Math.sin(r), size * Math.cos(r), x, y] };
}
const blocks = Core3.groupTextBlocks([
  item('330x80cm水母展缸', 100, 100, 12, 45, 110),
  item('觀賞窗口', 100, 300, 14, 0, 70),
  item('垂直標籤', 400, 200, 12, 90, 60),
]);
const diag = blocks.find(b => b.text.includes('水母'));
assert(diag, '斜向標籤成段');
assert(Math.abs(diag.angle - 45) < 1, '角度 45，實際 ' + diag.angle);
assert.strictEqual(diag.fontSize, 12, '字級不被 cos 縮小');
assert(diag.w > 80 && diag.h > 80, 'bbox 框住斜向全長 ' + diag.w + 'x' + diag.h);
assert(diag.coverPolys && diag.coverPolys.length === 1 &&
  diag.coverPolys[0].length === 4, '有 quad 遮蓋多邊形');
const endX = 100 + 110 * Math.cos(Math.PI / 4);
const endY = 100 + 110 * Math.sin(Math.PI / 4);
assert(diag.x <= 100 && diag.x + diag.w >= endX &&
  diag.y <= 100 && diag.y + diag.h >= endY, 'bbox 涵蓋起訖點');
const horiz = blocks.find(b => b.text.includes('觀賞'));
assert(Math.abs(horiz.angle) < 1 && horiz.w >= 70 && horiz.h < 25,
  '水平標籤不變');
const vert = blocks.find(b => b.text.includes('垂直'));
assert(Math.abs(vert.angle - 90) < 1 && vert.h > 55 && vert.w < 25,
  '垂直標籤 bbox 直立 ' + vert.w + 'x' + vert.h);
/* 接線：agent 傳 coverPolys、畫面與存檔以多邊形遮；#408 取不到
   底色回 null 不預設白色，譯文底色透明只換字色 */
const agent = fs.readFileSync('src/renderer/translate-replace.js', 'utf8');
const app = fs.readFileSync('src/renderer/app.js', 'utf8');
const exp = fs.readFileSync('src/export-core.js', 'utf8');
assert(agent.includes('coverPolys:') && agent.includes('origAngle:'));
assert(agent.includes("bg: 'transparent'") && agent.includes('coverColor: bg'),
  '#408 譯文透明底、取樣色只供遮原文');
assert(app.includes('a.coverPolys') && exp.includes('drawCoverPolys'));
console.log('translate-rotated-overlap: all passed');
