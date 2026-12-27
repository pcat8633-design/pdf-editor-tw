/* Ribbon 群組漸進收合為下拉按鈕 + 多語排版防呆（wang ribbon.md 規格）：
   註解頁籤收合優先級、浮層搬移原 DOM、簽章快取、深色頁籤、
   英俄防呆、右鍵非同步競態。靜態守門，真實互動見 ui-ribbon-label-test。
   執行：node test/ribbon-group-collapse-test.js */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
const html = read('src/renderer/index.html');
const v12 = read('src/renderer/v12-ui.js');
const css = read('src/renderer/styles.css');
const ux = read('src/renderer/ux.js');
let pass = 0, fail = 0;
const check = (n, ok, d) => {
  ok ? pass++ : fail++;
  console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : ''));
};

/* 註解頁籤群組收合優先級（數字小先收合，圖章/標記/文字註解不設） */
const ci = html.indexOf('data-panel="comment"');
const comment = html.slice(ci, html.indexOf('data-panel=', ci + 10));
const groups = comment.split('<div class="group"').slice(1).map(part => ({
  attrs: part.slice(0, part.indexOf('>')),
  label: (part.match(/<div class="glabel">([^<]+)<\/div>/) || [])[1]
}));
const byLabel = {};
groups.forEach(g => { byLabel[g.label] = g.attrs; });
check('註解群組齊全', ['文字註解', '標記', '圖形', '圖章', '測量',
  '附件與連結', '樣式', '管理'].every(l => byLabel[l] !== undefined),
  groups.map(g => g.label).join('/'));
check('管理優先級1、樣式2+調色盤圖示、附件3、測量4、圖形5',
  byLabel['管理'].includes('data-collapse-priority="1"') &&
  byLabel['樣式'].includes('data-collapse-priority="2"') &&
  byLabel['樣式'].includes('data-collapse-icon="i-palette"') &&
  byLabel['附件與連結'].includes('data-collapse-priority="3"') &&
  byLabel['測量'].includes('data-collapse-priority="4"') &&
  byLabel['圖形'].includes('data-collapse-priority="5"'));
check('圖章/標記/文字註解不設優先級（最後才收合）',
  !byLabel['圖章'].includes('data-collapse-priority') &&
  !byLabel['標記'].includes('data-collapse-priority') &&
  !byLabel['文字註解'].includes('data-collapse-priority'));
check('收合圖示 i-palette / 備援 i-manage 存在',
  html.includes('id="i-palette"') && html.includes('id="i-manage"'));

/* v12-ui 收合邏輯 */
check('不再套用 rb-fit-2/3 藏字（只清除）',
  !v12.includes("classList.add('rb-fit-'") &&
  v12.includes("classList.remove('rb-fit-1', 'rb-fit-2', 'rb-fit-3')") &&
  v12.includes("classList.add('rb-fit-1')"));
check('逐組收合、放得下立即停止',
  v12.includes("candidates[i].classList.add('rb-collapsed')") &&
  v12.includes('if (p.scrollWidth <= p.clientWidth + 4) break;'));
check('收合順序：自訂按鈕群組最後、優先級小先、同級由右到左',
  v12.includes("g.querySelector('.rb-custom-size')") &&
  v12.includes('a.pri - b.pri') && v12.includes('b.idx - a.idx'));
check('浮層搬移原 DOM 節點、關閉歸位（零重綁零重複 id）',
  v12.includes("flyoutEl.id = 'ribbon-group-flyout'") &&
  v12.includes('fl.appendChild(n.el)') &&
  v12.includes('g.insertBefore(n.el'));
check('浮層開啟中不重算、簽章含語系與寬度',
  v12.includes('if (openFlyout)') &&
  v12.includes('document.documentElement ? document.documentElement.lang') &&
  v12.includes('sig === lastFitSig'));
check('點外部/Esc/切頁籤/縮放關浮層，色票盤不誤關',
  v12.includes("t.closest('.color-picker-pop')") &&
  v12.includes("e.key === 'Escape'") && v12.includes('closeFlyout()') &&
  v12.includes("window.addEventListener('resize'"));
check('浮層內動作按鈕自動關閉、控件保持開啟',
  v12.includes("t.closest('input, select, textarea, label, .split-arrow')") &&
  v12.includes("t.closest('.rb-lg, .rb-sm')"));
check('收合按鈕不進逐顆大小掃描與右鍵逐顆選單',
  v12.includes('.rb-lg:not(.rb-group-trigger)') &&
  v12.includes("target.closest('.rb-group-trigger')"));
check('RibbonDisplay.apply 關浮層並強制重算',
  v12.includes('if (overflowReady) { closeFlyout(); fitRibbon(true); }'));
check('RibbonOverflow 對外介面保留並加 closeFlyout',
  v12.includes('window.RibbonOverflow = { sync: syncMore, fit: fitRibbon, closeFlyout: closeFlyout }'));

/* styles.css */
check('解除 <=1200px 強制藏字（僅圖示除外）',
  css.includes('body:not(.ribbon-label-icon-only) .panel .rb-sm .rb-label'));
check('收合群組只顯示代表按鈕、浮層 fixed 不被裁切',
  css.includes('.panel .group.rb-collapsed > :not(.rb-group-trigger)') &&
  css.includes('#ribbon-group-flyout') && css.includes('position: fixed'));
check('深色作用中頁籤深色底（非純白）',
  css.includes('body.dark #tabs .tab.active') &&
  css.includes('background: var(--ribbon-panel) !important'));
check('英俄大按鈕斷字與狀態列 1480px 提早收斂',
  css.includes('html[lang="en"] .rb-lg .rb-label') &&
  css.includes('html[lang="ru"] .rb-lg .rb-label') &&
  css.includes('@media (max-width: 1480px)') &&
  css.includes('html[lang="ru"] #status-msg'));

/* ux 右鍵競態 */
check('右鍵非同步競態序號防呆',
  ux.includes('let ctxSeq = 0') && ux.includes('const seq = ++ctxSeq') &&
  ux.includes('if (seq !== ctxSeq) return;'));

console.log(`\nribbon-group-collapse: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
