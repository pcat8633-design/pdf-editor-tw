/* #337 所有按鈕減少周圍空白回歸守門（靜態）：
   整個表面的按鈕內距上限都在 styles.css 末段 #337 區塊，
   不藏字、英/俄三行標籤保留、使用者自選大小功能保留、
   分割箭頭仍在主按鈕正下方。真實量測見
   test/ui-button-compact-337-test.js。 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const css = read('src/renderer/styles.css');
const pkg = JSON.parse(read('package.json'));
const block = css.slice(css.indexOf('所有按鈕減少周圍空白（#337'));
let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}
check('#337 區塊在 styles.css 末段（覆寫 #330/#333 與視窗鈕）',
  block.length > 4000 &&
  css.indexOf('所有按鈕減少周圍空白（#337') >
    css.indexOf('無原生標題列（wang 2026-12-28 #340'));
check('通用按鈕內距 3/7、大按鈕 8/18（修前 4/9、10/22）',
  block.includes('button{padding:3px 7px}') &&
  block.includes('button.big{padding:8px 18px}'));
check('標題列快速存取 1/3、視窗鈕 38x28（修前 2/4、42x30）',
  block.includes('#titlebar .qa-btn{padding:1px 3px}') &&
  block.includes('.win-btn{width:38px;height:28px}') &&
  block.includes('@media (max-width:980px){.win-btn{width:34px}}'));
check('頁籤再收 1px（1/5/2、檔案 1/7）、窄視窗/英俄斷點同步、不藏字',
  block.includes('.tab{padding:1px 5px 2px}') &&
  block.includes('.tab-file{padding:1px 7px') &&
  block.includes('@media (max-width:1500px){.tab{padding:1px 4px 2px}') &&
  block.includes('html[lang="en"] .tab{padding:1px 3px 2px}') &&
  block.includes('html[lang="ru"] .tab{padding:1px 2px 2px}') &&
  !/\.tab[^{]*\{[^}]*display:none/.test(block));
check('功能區大按鈕 1/2/0、小按鈕 0/3/0/2、群組 0/4、面板 1/5/0',
  block.includes('.rb-lg{gap:1px;padding:1px 2px 0}') &&
  block.includes('.rb-sm{gap:3px;padding:0 3px 0 2px;') &&
  block.includes('.panel .group{padding:0 4px}') &&
  block.includes('.panel{padding:1px 5px 0}') &&
  block.includes('--rb-lg-minw:calc(44px'));
check('分割箭頭高 11 貼齊主按鈕正下方結構不變、小分割箭頭寬 12',
  css.includes('.split{position:relative;display:flex;flex-direction:column}') &&
  block.includes('.split-arrow{height:11px;min-height:11px}') &&
  block.includes('.split-sm .split-arrow{width:12px;min-width:12px'));
check('標籤不裁切：最大寬與英/俄三行 clamp 未被本區塊縮小',
  !/\.rb-label\{[^}]*max-width/.test(block) &&
  css.includes('html[lang="en"] .rb-lg .rb-label,\nhtml[lang="ru"] .rb-lg .rb-label{-webkit-line-clamp:3}') &&
  !/\.rb-label\{[^}]*display:none/.test(block) &&
  !/\.glabel\{[^}]*display:none/.test(block));
check('文件分頁 1/6/1/9、新增鈕 19px',
  block.includes('.doctab{gap:5px;padding:1px 6px 1px 9px}') &&
  block.includes('#doctab-new{width:19px;height:19px'));
check('左側欄 48px、側欄鈕上下 4、浮動窗格左緣同步 48',
  block.includes('#side-rail{width:48px;padding:4px 2px}') &&
  block.includes('#side-tabs button,#doc-options button{padding:4px 1px') &&
  block.includes('#sidebar.pane-unpinned #side-body{left:48px}'));
check('右屬性/AI 窗格收緊（AI 標題 6/10、頁籤 4/3、固定針 3/5）',
  block.includes('#props-head{padding:3px 7px}') &&
  block.includes('#ai-dock-head{padding:6px 10px 5px}') &&
  block.includes('#ai-dock .ai-tab{padding:4px 3px;min-height:30px}') &&
  block.includes('#ai-dock-pin{padding:3px 5px}'));
check('狀態列 30px、狀態鈕 1/5 下限 20px、窄視窗小間距保留',
  block.includes('#statusbar{height:30px;padding:1px 8px;gap:6px}') &&
  block.includes('.sb-btn{padding:1px 5px;min-height:20px}') &&
  block.includes('@media (max-width:1120px){'));
check('歡迎卡 9/10、檔案後台 nav 196/項目 6/14',
  block.includes('.welcome-card{width:138px;padding:9px 10px;gap:3px}') &&
  block.includes('#bs-nav{width:196px;padding:6px 0}') &&
  block.includes('#bs-back,.bs-item{gap:7px;padding:6px 14px}'));
check('對話框鈕下限 72x28、選單項目 3/7 下限 24px',
  block.includes('#modal-btns button{min-width:72px;min-height:28px;padding:3px 10px}') &&
  block.includes('#ctx-menu button{padding:3px 7px}') &&
  block.includes('.split-item,.ql-item{min-height:24px;padding:3px 6px;gap:6px}'));
check('偏好分類 3/7 下限 24px、模型管理鈕 4/11 下限 28px',
  block.includes('.v8-pref-cat{min-height:24px;padding:3px 7px}') &&
  block.includes('#mm-panel button{min-height:28px;padding:4px 11px}') &&
  block.includes('.mm-chips .mm-chip{padding:3px 8px}'));
check('可點下限保留（主要/對話框 >=28、選單 >=24、狀態 >=20）',
  block.includes('min-height:28px') && block.includes('min-height:24px') &&
  block.includes('min-height:20px'));
check('深色模式只改尺寸不改顏色（#337 區塊無 dark 顏色覆寫）',
  !/body\.dark[^{]*\{[^}]*(color|background)/.test(block));
check('守門測試已接進 npm test 與 UI 測試指令',
  pkg.scripts.test.includes('node test/button-compact-337-test.js') &&
  (pkg.scripts['test:ui:btn337'] || '').includes('ui-button-compact-337-test.js'));
console.log(`\nbutton-compact-337-test: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
