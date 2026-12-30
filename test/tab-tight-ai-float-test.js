/* #333 頁籤收緊＋AI 結果面板浮動/釘選回歸守門（靜態）：
   頁籤 padding 上限、浮動不擠壓（絕對定位）、釘選狀態/持久化、
   打字中不收合、英俄字典同步。真實視窗量測見
   test/ui-tab-tight-ai-float-test.js。 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
const css = read('src/renderer/styles.css');
const shell = read('src/renderer/shell.js');
const html = read('src/renderer/index.html');
const i18n = read('src/i18n-core.js');
const block = css.slice(css.indexOf('頁籤收緊＋AI 結果面板浮動/釘選（#333'));
let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}
check('#333 區塊在 styles.css 末段（覆寫 #330 縮小版頁籤）',
  block.length > 800 &&
  css.indexOf('頁籤收緊＋AI 結果面板浮動/釘選（#333') >
    css.indexOf('全介面字型與圖示再縮小一階（#330'));
check('頁籤內距收緊（左右 9→6、上下 2/3→1/2、間距 0）',
  block.includes('#tabs{padding:1px 6px 0;gap:0}') &&
  block.includes('.tab{padding:1px 6px 2px}') &&
  block.includes('.tab-file{padding:1px 9px'));
check('窄視窗/英俄斷點同步收緊、不藏字',
  block.includes('@media (max-width:1500px){.tab{padding:1px 5px 2px}') &&
  block.includes('@media (max-width:1000px){.tab{padding:1px 3px 2px}') &&
  block.includes('html[lang="en"] .tab{padding:1px 4px 2px}') &&
  block.includes('html[lang="ru"] .tab{padding:1px 3px 2px}') &&
  !/\.tab[^{]*\{[^}]*display:none/.test(block));
check('AI 面板固定針按鈕存在（同左欄 i-pin、aria-pressed）',
  html.includes('id="ai-dock-pin"') && html.includes('aria-pressed="true"') &&
  block.includes('#ai-dock-pin.active{color:var(--accent-dark)') &&
  block.includes('#ai-dock-pin:not(.active) svg{transform:rotate(45deg)'));
check('未釘選浮動覆蓋不擠壓（絕對定位＋陰影＋窄視窗 vw 上限）',
  block.includes('#ai-dock.ai-unpinned{position:absolute;top:0;right:0;bottom:0') &&
  block.includes('width:min(400px,94vw);min-width:min(320px,94vw)') &&
  block.includes('box-shadow:-12px 0 32px') &&
  block.includes('@media (max-width:1100px)') &&
  block.includes('#ai-dock.ai-unpinned{width:min(340px,94vw)'));
check('釘選狀態切換＋選擇記住（aiDockPinned localStorage）',
  shell.includes("localStorage.getItem('aiDockPinned') !== '0'") &&
  shell.includes("localStorage.setItem('aiDockPinned', aiDockPinned ? '1' : '0')") &&
  shell.includes("aiDock.classList.toggle('ai-unpinned', !aiDockPinned)") &&
  shell.includes("pin.setAttribute('aria-pressed', aiDockPinned ? 'true' : 'false')"));
check('移開/點文件區自動收合、滑過 AI 入口浮出',
  shell.includes("aiDock.addEventListener('mouseleave', scheduleAiHide)") &&
  shell.includes("document.addEventListener('pointerdown'") &&
  shell.includes('hideAiDockAuto();') &&
  shell.includes('button[data-side="ai"]') &&
  shell.includes('aiDock.hidden = false'));
check('打字中/操作中不收合（焦點在輸入欄或對話框開著）',
  shell.includes('function aiDockBusy()') &&
  shell.includes('/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)') &&
  shell.includes("const modal = $('#modal-back')") &&
  /* #414：已擺放浮動視窗/拖移中同樣不自動收合，未擺放浮動照舊 */
  shell.includes('if (aiDockPinned || aiWinPlaced() || aiWinOp || !aiDock || aiDock.hidden || aiDockBusy()) return;'));
check('Esc 可關浮動面板（釘選且焦點不在面板內不誤關）',
  shell.includes("if (e.key !== 'Escape' || !aiDock || aiDock.hidden) return;") &&
  shell.includes('if (aiDockPinned && !focusInDock) return;'));
check('左側欄固定針既有實作未被破壞',
  shell.includes("localStorage.getItem('panePinned') !== '0'") &&
  shell.includes("sidebar.classList.toggle('pane-unpinned', !panePinned)"));
check('英俄字典同步新增文字（各 5 條）',
  ['"釘選 AI 結果面板": "Pin AI results panel"',
   '"未釘選 AI 結果面板（浮動自動收合；點一下固定停靠）": "AI results panel unpinned',
   '"AI 結果面板已釘選：固定停靠，不會自動收合": "AI results panel pinned',
   '"AI 結果面板未釘選：浮動顯示不擠壓文件，滑鼠移開或點文件區自動收合": "AI results panel unpinned:',
   '"釘選 AI 結果面板": "Закрепить панель результатов ИИ"',
   '"未釘選 AI 結果面板（浮動自動收合；點一下固定停靠）": "Панель результатов ИИ откреплена',
   '"AI 結果面板已釘選：固定停靠，不會自動收合": "Панель результатов ИИ закреплена',
   '"AI 結果面板未釘選：浮動顯示不擠壓文件，滑鼠移開或點文件區自動收合": "Панель результатов ИИ откреплена:']
    .every(s => i18n.includes(s)));
console.log(`\ntab-tight-ai-float-test: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
