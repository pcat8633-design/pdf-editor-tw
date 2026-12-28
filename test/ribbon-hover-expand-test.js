/* #357 收合時 hover 頁籤浮動展開：靜態守門（真實滑鼠見
   ui-ribbon-hover-test）。執行：node test/ribbon-hover-expand-test.js */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
const shell = read('src/renderer/shell.js');
const css = read('src/renderer/styles.css');
const html = read('src/renderer/index.html');
const i18n = read('src/i18n-core.js');
let pass = 0, fail = 0;
const check = (n, ok, d) => {
  ok ? pass++ : fail++;
  console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : ''));
};

check('浮動展開不移除 ribbon-collapsed（不擠壓文件區）',
  shell.includes("classList.add('ribbon-hover-open')") &&
  !/openHoverPanel[\s\S]{0,600}classList\.remove\('ribbon-collapsed'\)/.test(shell));
check('浮動面板 fixed 全寬覆蓋、top 依頁籤列底邊',
  css.includes('body.ribbon-collapsed.ribbon-hover-open .panel.active') &&
  css.includes('position:fixed;left:0;right:0') &&
  css.includes('top:var(--ribbon-hover-top,64px)') &&
  shell.includes("setProperty('--ribbon-hover-top'"));
check('移入/離開延遲防閃爍、已開啟時換頁籤立即切換',
  shell.includes('HOVER_OPEN_DELAY = 70') &&
  shell.includes('HOVER_CLOSE_DELAY = 350') &&
  shell.includes('if (isHoverOpen()) openHoverPanel(zone.tab)'));
check('委派 pointerover 涵蓋自訂頁籤、檔案頁籤不展開',
  shell.includes("el.closest('#tabs .tab:not(.tab-file)')") &&
  shell.includes("document.addEventListener('pointerover'"));
check('展開區/群組浮層/色票盤/右鍵選單/分割選單皆為安全區',
  shell.includes("'#ribbon .panel.active, #ribbon-group-flyout, '") &&
  shell.includes("'.color-picker-pop, #ribbon-ctx-menu, .split-menu'"));
check('下拉/分割選單開著、打字組字、拖曳中不誤關',
  shell.includes("$$('.split-menu').some((m) => !m.hidden)") &&
  shell.includes('hoverComposing') && shell.includes('hoverPointerDownInPanel'));
check('焦點在展開區輸入控件或鍵盤導覽中不誤關',
  shell.includes("ae.matches('input, select, textarea, [contenteditable]')") &&
  shell.includes('hoverKeyboardNav'));
check('點頁籤永久展開、展開鈕/連點既有行為保留',
  shell.includes("if (isCollapsed()) toggleCollapse(false)") &&
  shell.includes("$('#ribbon-collapse').addEventListener('click'") &&
  shell.includes("t.addEventListener('dblclick'"));
check('Esc 先關選單再關展開區、點文件區關閉',
  shell.includes("e.key !== 'Escape' || !isHoverOpen()") &&
  shell.includes('點文件區（安全區外）立即關閉'));
check('鍵盤焦點到頁籤展開、焦點離開功能區才關',
  shell.includes("document.addEventListener('focusin'") &&
  shell.includes("document.addEventListener('focusout'"));
check('aria-expanded 同步（收合鈕＋頁籤）、自訂頁籤補 aria',
  shell.includes("btn.setAttribute('aria-expanded'") &&
  shell.includes('new MutationObserver(syncCollapseAria)'));
check('剛收合/Esc 指標停在頁籤上不立刻重開',
  shell.includes('hoverSuppressUntilLeave = hoverPointerInSafe'));
check('觸控不走 hover（點按既有展開）、視窗失焦/縮放處理',
  shell.includes("e.pointerType === 'touch'") &&
  shell.includes("window.addEventListener('blur'") &&
  shell.includes("window.addEventListener('resize'"));
check('收合鈕提示英/俄同步（hover 暫時展開）',
  html.includes('收合時滑鼠移到分頁可暫時展開') &&
  i18n.includes('when collapsed, hover a tab to show it temporarily') &&
  i18n.includes('в свёрнутом виде наведите курсор на вкладку'));
check('群組收合重算走既有 RibbonOverflow.sync',
  shell.includes('window.RibbonOverflow.sync()'));

console.log(`\nribbon-hover-expand-test: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
