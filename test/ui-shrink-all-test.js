/* #330 全介面字型與圖示再縮小一階回歸守門（靜態）：
   整個表面的字級/圖示/高度依據都在 styles.css 末段 #330 區塊，
   不藏字、英/俄三行標籤保留、使用者自選大小（大/特大/滑桿/逐顆）
   功能保留。真實高度/字級量測見 test/ui-ui-shrink-all-test.js。 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(ROOT, 'src/renderer/styles.css'), 'utf8').replace(/\r\n/g, '\n'); // Windows CI checkout CRLF 正規化
const v12 = fs.readFileSync(path.join(ROOT, 'src/renderer/v12-ui.js'), 'utf8').replace(/\r\n/g, '\n');
const block = css.slice(css.indexOf('全介面字型與圖示再縮小一階（#330'));
let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}
check('#330 區塊存在且在 styles.css 末段（覆寫 #321 緊湊化）',
  block.length > 3000 && css.indexOf('全介面字型與圖示再縮小一階（#330') >
    css.indexOf('上方空間緊湊化（#321'));
check('全域字級階梯下修（fs 11/12/13/15/18、body 13.5、按鈕 12.5、輸入 13）',
  block.includes('--fs-xs:11px;--fs-sm:12px;--fs-base:13px;--fs-lg:15px;--fs-xl:18px') &&
  block.includes('html,body{font-size:13.5px}') &&
  block.includes('button{font-size:12.5px;padding:4px 9px}') &&
  block.includes('input,select,textarea{font-size:13px;padding:4px 6px}'));
check('通用圖示階梯下修（sm15/xs12/lg28/rail17/welcome42）',
  block.includes('.ic-sm{width:15px;height:15px}') &&
  block.includes('.ic-xs{width:12px;height:12px}') &&
  block.includes('.ic-lg{width:28px;height:28px}') &&
  block.includes('.ic-rail{width:17px;height:17px}') &&
  block.includes('.ic-welcome{width:42px;height:42px}'));
check('標題列 32px、品牌 14px、快速存取圖示 14px、藥丸 24px',
  block.includes('#titlebar{height:32px') &&
  block.includes('#brand b{font-size:14px}') &&
  block.includes('#titlebar .qa-btn .ic-sm{width:14px;height:14px}') &&
  block.includes('#ql-input{width:min(260px,26vw);height:24px') &&
  block.includes('#ui-lang-quick{height:24px'));
check('頁籤列 12.5px、窄視窗斷點同步下修',
  block.includes('.tab{padding:2px 9px 3px;font-size:12.5px}') &&
  block.includes('@media (max-width:1500px){.tab{padding:2px 6px 3px;font-size:12px}}') &&
  block.includes('@media (max-width:1000px){.tab{font-size:11px'));
check('功能區預設基準 24/12/11.5、面板最小高 62、群組名 9.5 不隱藏',
  block.includes('--rb-icon-lg:calc(24px*var(--rb-icon-scale))') &&
  block.includes('--rb-icon-sm:calc(12px*var(--rb-icon-scale))') &&
  block.includes('--rb-label-size:calc(11.5px*var(--rb-text-scale))') &&
  block.includes('--rb-panel-h:calc(62px') &&
  block.includes('.glabel{font-size:9.5px;line-height:11px}') &&
  !/\.glabel\{[^}]*display:none/.test(block) &&
  !/\.rb-label\{[^}]*display:none/.test(block));
check('下拉箭頭 12px 緊貼主按鈕下方結構不變',
  css.includes('.split{position:relative;display:flex;flex-direction:column}') &&
  block.includes('.split-arrow{height:12px;min-height:12px}'));
check('rb-fit 收納公式跟著新基準 24px',
  block.includes('body.rb-fit-2{--rb-icon-lg:calc(24px*min(') &&
  block.includes('body.rb-fit-3{--rb-icon-lg:calc(24px*min('));
check('英/俄長標籤三行不裁切、字級 10.5px',
  css.includes('html[lang="en"] .rb-lg .rb-label,\nhtml[lang="ru"] .rb-lg .rb-label{-webkit-line-clamp:3}') &&
  block.includes('html[lang="ru"] .rb-lg .rb-label{font-size:10.5px;line-height:1.08}'));
check('文件分頁列 12px、新增鈕 20px',
  block.includes('.doctab{padding:2px 7px 2px 11px;font-size:12px}') &&
  block.includes('#doctab-new{width:20px;height:20px'));
check('左側欄：圖示列 52px/字 10px、窗格標題 13.5px、縮圖頁碼 11px、清單 12px',
  block.includes('#side-rail{width:52px') &&
  block.includes('#side-tabs button,#doc-options button{padding:6px 1px;font-size:10px') &&
  block.includes('#pane-head{padding:8px 12px 6px;font-size:13.5px}') &&
  block.includes('.thumb .pnum{font-size:11px') &&
  block.includes('.search-hit,.annot-item,.compare-item{padding:6px 9px;font-size:12px}'));
check('右屬性/AI 窗格下修（props 244px、AI 標題 15px、頁籤 12px）',
  block.includes('#props{width:244px}') &&
  block.includes('#ai-dock-head{padding:10px 14px 8px;font-size:15px}') &&
  block.includes('#ai-dock .ai-tab{padding:6px 5px;font-size:12px}'));
check('狀態列 32px、字 12px',
  block.includes('#statusbar{height:32px') &&
  block.includes('.sb-btn{padding:2px 7px;font-size:12px') &&
  block.includes('#status-msg{font-size:12px}'));
check('歡迎頁 h1 24px、卡片 13.5px；檔案後台 nav 208px/字 13px/h2 21px',
  block.includes('#welcome h1{font-size:24px}') &&
  block.includes('.welcome-card{width:146px;padding:12px 12px;font-size:13.5px') &&
  block.includes('#bs-nav{width:208px') &&
  block.includes('#bs-back,.bs-item{gap:9px;padding:8px 18px;font-size:13px}') &&
  block.includes('.bs-page h2{font-size:21px'));
check('對話框/選單/偏好/模型管理下修',
  block.includes('#modal-btns button{min-width:80px;min-height:32px') &&
  block.includes('#ctx-menu button{padding:5px 9px;font-size:12.5px}') &&
  block.includes('.v8-pref-cat{font-size:12.5px;min-height:28px') &&
  block.includes('#mm-panel h3{font-size:18px}') &&
  block.includes('#mm-panel button{min-height:32px;padding:6px 14px;font-size:13px}'));
check('顯示設定基準同步 24/12/11.5、逐顆中=24/11.5、小=20/10.5 與 10/11',
  v12.includes('var BASE_PX = { lgIcon: 24, smIcon: 12, label: 11.5 }') &&
  v12.includes('small: { icon: 20, label: 10.5 }, medium: { icon: 24, label: 11.5 }') &&
  v12.includes('small: { icon: 10, label: 11 }, medium: { icon: 12, label: 12 }'));
check('使用者仍可放大（大/特大百分比、滑桿範圍、逐顆大/特大絕對值保留）',
  v12.includes('large: { ribbonIconScale: 133.3, ribbonTextScale: 112 }') &&
  v12.includes('xlarge: { ribbonIconScale: 150, ribbonTextScale: 120 }') &&
  v12.includes('var SCALE_RANGE = { ribbonIconScale: [80, 160], ribbonTextScale: [80, 140] }') &&
  v12.includes('large: { icon: 37, label: 13.5 }, xlarge: { icon: 42, label: 14.5 }') &&
  v12.includes('large: { icon: 19, label: 13.5 }, xlarge: { icon: 21, label: 14.5 }'));
check('窄視窗對齊：狀態列小間距、Office 轉換鈕收納保底 80px 不截斷',
  block.includes('@media (max-width:1120px){\n  #statusbar{gap:4px;padding:2px 6px}') &&
  block.includes('body.rb-fit-3 .rb-lg.office-convert-btn{min-width:80px}'));
check('深色模式只改尺寸不改顏色（#330 區塊無 dark 顏色覆寫）',
  !/body\.dark[^{]*\{[^}]*(color|background)/.test(block));
console.log(`\nui-shrink-all-test: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
