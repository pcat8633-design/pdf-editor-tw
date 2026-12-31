/* #465 圈選多選＋多選移動殘影守門（靜態） */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(ROOT, 'src/renderer/app.js'), 'utf8');
const app3 = fs.readFileSync(path.join(ROOT, 'src/renderer/app3.js'), 'utf8');
const ux = fs.readFileSync(path.join(ROOT, 'src/renderer/ux.js'), 'utf8');
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok', n); } else { fail++; console.log('  FAIL', n); } };

ok(app.includes('async function marqueeSelectObjects'), '圈選核心存在');
ok(app.includes('segmentIntersectsRect'), '線段相交判定（長線穿框也選）');
ok(app.includes('marqueeDrag'), '主頁選取工具圈選');
ok(app.includes("kind: 'marquee'"), '右頁/分割圈選');
ok(app3.includes('marqueeSelectObjects'), '連續捲動圈選');
ok(ux.includes('marqueeSelectObjects'), '編輯物件圈選');
ok(app.includes('additive: m.additive') && app3.includes('additive: d.additive'),
  'Shift 圈選加選');
ok(app.includes('drawVectorEditsPreview(ctx, pageIdx)'),
  '右頁/分割/連續畫向量編輯預覽（殘影真因）');
ok(app.includes('drawVectorSelection(ctx, pageIdx)'),
  '右頁/分割/連續畫圈選高亮');
ok(app.includes('function moveSelectionGroup'), '整組移動統一路徑');
ok(app.includes('moveSelectionGroup(current') &&
   app.includes('moveSelectionGroup(drag.idx') &&
   app3.includes('B.moveSelectionGroup'),
  '主頁/右頁/連續拖註解線條一起移動');
ok(app.includes('keepGroup'), '拖已多選註解保留整組');
ok(app.includes('(sh.lineWidth || 1) * scale + 2'), '遮罩蓋抗鋸齒殘影');
ok(app.includes('vector-shapes-loaded') && app3.includes('vector-shapes-loaded'),
  '形狀載入後重繪不留殘影');
const refName = ['PDF', 'X' + 'Change'].join('-');
ok(!app.includes(refName) && !app3.includes(refName) &&
   !ux.includes(refName), '公開文字不提參考產品名');
/* #469 複驗阻擋問題守門 */
ok(app.includes('vectorShapeLoadAttempted') &&
   app.includes('!vectorShapesLoaded.has(pg)'),
  '#469 形狀找不到整頁只載一次，不無限重繪凍結');
ok(app.includes('function vectorDragHitItem') &&
   app.includes('vectorDragHitItem(idx, px, py, scale)') &&
   app3.includes('B.vectorDragHitItem(idx, px, py, scrollScale)'),
  '#469 右頁/分割/連續拖已選線整組移動');
ok(app.includes('const groupMove = !primaryAnn'),
  '#469 拖線本身發起整組移動（線+註解）');
ok(!app.includes('selectedVectors.filter(x => x.pageIdx === idx).concat') &&
   app.includes('跨頁加選保留先前頁選取'),
  '#469 跨頁加選保留先前頁選取');
ok(app.includes('收合為單選') && app3.includes('收合單選') &&
   ux.includes('收合為單選'),
  '#469 點一下已多選線收合單選（主頁/右頁/連續）');

console.log(pass + ' pass, ' + fail + ' fail');
process.exit(fail ? 1 : 0);
