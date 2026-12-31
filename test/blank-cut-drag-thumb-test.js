/* #459 連續新增空白頁即時顯示 / #460 Ctrl+X / #461 圖片跨頁拖曳 /
   #462 縮圖依大小並列：靜態守門（真實輸入見 ui-blank-cut-drag-thumb-test.js） */
const assert = require('assert');
const fs = require('fs'); const path = require('path');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const app = read('src/renderer/app.js');
const app3 = read('src/renderer/app3.js');
const ux = read('src/renderer/ux.js');
const css = read('src/renderer/styles.css');

/* #459 refreshAll 觸發連續版面重建，簽名變才重建 */
ok(app.includes('window.ScrollView.refreshPages()'), 'refreshAll refreshPages');
ok(app3.includes('refreshPages: () => {'), 'ScrollView.refreshPages');
ok(app3.includes('scrollPagesSignature'), 'page signature');
ok(app3.includes('scrollKeepCurrentUntil'), 'keep current after insert');

/* #460 Ctrl+X 與註解剪貼簿 */
ok(ux.includes("e.key.toLowerCase() === 'x'"), 'Ctrl+X handler');
ok(app.includes('function copyAnnSelection(cut)'), 'copy/cut ann');
ok(app.includes('function pasteAnnSelection(pageIdx)'), 'paste ann');
ok(app.includes('cutPages: (indices)'), 'cut pages action');
ok(ux.includes("label: '剪下'"), 'ann menu cut');
ok(ux.includes("label: '剪下頁面'"), 'thumb menu cut pages');

/* #461 跨頁拖曳：document 追蹤三條路徑＋落點判定 */
ok(app.includes('function moveAnnsToPage('), 'moveAnnsToPage');
ok(app.includes('function annDropTarget('), 'annDropTarget');
ok(app.includes('startMainMoveDoc(drag)'), 'main drag document tracking');
ok(app.includes('startAltMoveDoc(drag)'), 'alt drag document tracking');
ok(app3.includes('startMoveDoc(drag)'), 'scroll drag document tracking');
ok(app.includes('leaveImageCover'), 'existing image cover left behind');

/* #462 縮圖依大小並列 */
ok(css.includes('#side-thumbs.active{display:grid'), 'thumb grid');
ok(css.includes('var(--thumb-w,140px)'), 'thumb column width from size');
ok(app.includes("box.style.setProperty('--thumb-w'"), 'thumb size var set');
ok(app.includes("classList.contains('thumb-multi')"), 'multi-column drag判定');

/* #463 複驗修復：右頁/分割選取註解 Ctrl+C/X 不誤剪頁面、
   主頁拖曳不選介面文字、頁面區擋原生 dragstart */
ok(ux.includes('const annSel ='), 'ann selection on any page');
ok(ux.includes("addEventListener('dragstart'"), 'native dragstart guard');
ok(app.includes('#463 複驗：主頁拖曳註解跨出頁面時'), 'main overlay preventDefault');

console.log('blank-cut-drag-thumb-test: ' + n + ' passed, 0 failed');
