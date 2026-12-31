/* #451 移動既有圖片後旁邊文字模糊：背景貼片不可含邊距蓋住原圖外
   向量文字，解析度要夠，繪製要裁切到原圖範圍。
   真實滑鼠路徑見 ui-image-alpha-noedit-test.js 的 #451 檢查。 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const ux = fs.readFileSync(path.join(ROOT, 'src/renderer/ux.js'), 'utf8');
const app = fs.readFileSync(path.join(ROOT, 'src/renderer/app.js'), 'utf8');
let pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name); }
}
ok(ux.includes('Math.min(4, 1800 / Math.max(o.w, o.h, 1))'),
  '貼片擷取倍率上限 4、長邊上限 1800px（舊 2/1200 會模糊）');
ok(!ux.includes('Math.min(2, 1200 / Math.max(o.w, o.h, 1))'),
  '舊低解析擷取已移除');
ok(ux.includes('ann.bgPatch = cropped.toDataURL'),
  '存下來的貼片裁回原圖範圍（邊距只取樣不畫出）');
ok(ux.includes('cx0 + cropX') && ux.includes('cy0 + cropY'),
  'bgPatchRect 以裁切後範圍換算（約等於原圖範圍）');
ok(app.includes('rectPts(a.orig)') && app.includes('ctx.clip()'),
  '畫面繪製貼片裁切到原圖範圍，舊貼片不溢出蓋文字');
ok(app.includes("imageSmoothingQuality = 'high'"),
  '貼片放大繪製用高品質平滑');
console.log(`\nimage-move-blur-451-test: ${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
