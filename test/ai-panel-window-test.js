/* #414 AI 結果面板浮動視窗化回歸守門（靜態）：
   拖標題列移動（釘選撕下）、四邊＋四角拉伸、放大不放大字（#453）、最大化／還原方框鈕＋關閉×、位置大小記住、
   未擺放浮動自動收合既有行為不破壞、英俄字典同步。
   真實滑鼠量測見 test/ui-ai-panel-window-test.js。 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
const css = read('src/renderer/styles.css');
const shell = read('src/renderer/shell.js');
const html = read('src/renderer/index.html');
const i18n = read('src/i18n-core.js');
const block = css.slice(css.indexOf('AI 結果面板浮動視窗化（#414'));
let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}
check('#414 樣式區塊在 styles.css 末段（覆寫 #333 貼右浮動）',
  block.length > 800 &&
  css.indexOf('AI 結果面板浮動視窗化（#414') >
    css.indexOf('頁籤收緊＋AI 結果面板浮動/釘選（#333'));
check('標題列最大化/還原方框鈕＋關閉×（aria-pressed、雙圖示切換）',
  html.includes('id="ai-dock-max"') && html.includes('ai-win-ic-max') &&
  html.includes('ai-win-ic-restore') && html.includes('id="ai-dock-close"') &&
  block.includes('#ai-dock.ai-maximized .ai-win-ic-max{display:none}') &&
  block.includes('#ai-dock.ai-maximized .ai-win-ic-restore{display:block}'));
check('拖標題列移動、雙擊最大化/還原、按鈕不拖',
  shell.includes("aiDockHead.addEventListener('pointerdown'") &&
  shell.includes("aiDockHead.addEventListener('dblclick'") &&
  shell.includes("if (e.target.closest('button')) return;") &&
  block.includes('#ai-dock-head{cursor:move'));
check('四邊＋四角拉伸把手（8 向、游標、最大化停用）',
  shell.includes("['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']") &&
  ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].every(d =>
    block.includes('.ai-win-resize-' + d + '{')) &&
  block.includes('#ai-dock.ai-maximized .ai-win-resize{display:none}'));
check('拉伸最小尺寸保底、不超出主工作區',
  shell.includes('AI_WIN_MIN_W = 320, AI_WIN_MIN_H = 360') &&
  shell.includes('function aiClampGeom(g)') &&
  shell.includes("if (dir.includes('w'))") &&
  shell.includes("if (dir.includes('n'))"));
check('#453 放大不放大字（無 zoom、scale 固定 1、左右分欄 container query）',
  shell.includes('function aiWinScale(g) { return 1; }') &&
  !css.includes('#ai-dock-body{zoom') &&
  css.includes('@container (min-width:760px)') &&
  css.includes('#ai-dock .ai-split{display:grid;grid-template-columns:320px'));
check('位置大小/最大化記住（aiDockWindow localStorage、壞檔不擋開啟）',
  shell.includes("localStorage.getItem('aiDockWindow')") &&
  shell.includes("localStorage.setItem('aiDockWindow', JSON.stringify(aiWin))") &&
  shell.includes('aiWin.maximized') && shell.includes('aiWin.prev'));
check('最大化還原回原位（原釘選回停靠、原浮動回原幾何）',
  shell.includes('function aiSetMaximized(on)') &&
  shell.includes('prev.pinned') && shell.includes('prev.geom'));
check('既有釘選/未擺放浮動不破壞（自動收合只擋已擺放/拖移中）',
  shell.includes("localStorage.getItem('aiDockPinned') !== '0'") &&
  shell.includes('if (aiDockPinned || aiWinPlaced() || aiWinOp || !aiDock || aiDock.hidden || aiDockBusy()) return;') &&
  shell.includes("aiDock.addEventListener('mouseleave', scheduleAiHide)") &&
  shell.includes('function aiDockBusy()'));
check('英俄字典同步新增文字（各 6 條）',
  ['"最大化 AI 結果面板": "Maximize AI results panel"',
   '"還原 AI 結果面板": "Restore AI results panel"',
   '"拖曳移動 AI 結果面板，雙擊最大化／還原": "Drag to move',
   '"AI 結果面板已最大化": "AI results panel maximized',
   '"最大化 AI 結果面板": "Развернуть панель результатов ИИ"',
   '"還原 AI 結果面板": "Восстановить панель результатов ИИ"',
   '"拖曳移動 AI 結果面板，雙擊最大化／還原": "Перетаскивайте',
   '"AI 結果面板已還原到原本位置大小": "Панель результатов ИИ восстановлена']
    .every(s => i18n.includes(s)));
console.log(`\nai-panel-window-test: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
