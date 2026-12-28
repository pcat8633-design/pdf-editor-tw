/* #321 上方空間緊湊化回歸守門（靜態）：標題列單行、頁籤/功能區/文件
   分頁高度上限的 CSS 依據、圖示基準、箭頭在主按鈕下方結構、不藏字。
   真實高度量測見 test/ui-compact-top-test.js。 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(ROOT, 'src/renderer/styles.css'), 'utf8');
const v12 = fs.readFileSync(path.join(ROOT, 'src/renderer/v12-ui.js'), 'utf8');
const compact = css.slice(css.indexOf('上方空間緊湊化（#321'));
let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}
check('緊湊化區塊存在且在 styles.css 末段（覆寫新 UI 高度）', compact.length > 1000);
check('標題列 32px（#330 再縮）、品牌單行、藥丸 24px',
  compact.includes('#titlebar{height:32px') &&
  compact.includes('#brand{flex-direction:row') &&
  compact.includes('#ql-input{width:min(260px,26vw);height:24px') &&
  compact.includes('#ui-lang-quick{height:24px'));
check('頁籤列緊湊 padding/字級（#330 12.5px）',
  compact.includes('.tab{padding:2px 9px 3px;font-size:12.5px'));
check('功能區基準圖示 24/12px、文字 11.5px、面板最小高下修（#330）',
  compact.includes('--rb-icon-lg:calc(24px*var(--rb-icon-scale))') &&
  compact.includes('--rb-icon-sm:calc(12px*var(--rb-icon-scale))') &&
  compact.includes('--rb-label-size:calc(11.5px*var(--rb-text-scale))') &&
  compact.includes('--rb-panel-h:calc(62px'));
check('小按鈕多列列高 16px（圖示+4，#330）',
  compact.includes('min-height:calc(var(--rb-icon-sm,12px) + 4px)'));
check('群組名緊湊但不隱藏（不藏字）',
  compact.includes('.glabel{font-size:9.5px;line-height:11px') &&
  !/\.glabel\{[^}]*display:none/.test(compact) &&
  !/\.rb-label\{[^}]*display:none/.test(compact));
check('下拉箭頭緊貼主按鈕下方結構（split 直向、箭頭 12px，#330）',
  css.includes('.split{position:relative;display:flex;flex-direction:column}') &&
  compact.includes('.split-arrow{height:12px;min-height:12px}'));
check('文件分頁列緊湊（#330）',
  compact.includes('#doctab-bar{padding:2px 9px 0}') &&
  compact.includes('.doctab{padding:2px 7px 2px 11px'));
check('窄視窗媒體查詢仍在（1150/1500 頁籤縮小）',
  compact.includes('@media (max-width:1500px)') &&
  compact.includes('@media (max-width:1150px)'));
check('rb-fit 收納公式跟著新基準',
  compact.includes('body.rb-fit-2{--rb-icon-lg:calc(24px*min(') &&
  compact.includes('body.rb-fit-3{--rb-icon-lg:calc(24px*min('));
check('顯示設定基準同步 24/12/11.5、逐顆快捷中=24/11.5（#330）',
  v12.includes('var BASE_PX = { lgIcon: 24, smIcon: 12, label: 11.5 }') &&
  v12.includes('medium: { icon: 24, label: 11.5 }') &&
  v12.includes('medium: { icon: 12, label: 12 }'));
check('使用者仍可放大（大/特大百分比未拿掉）',
  v12.includes('large: { ribbonIconScale: 133.3, ribbonTextScale: 112 }') &&
  v12.includes('xlarge: { ribbonIconScale: 150, ribbonTextScale: 120 }'));
check('自訂功能區拖拉樣式未被緊湊化移除',
  css.includes('body.ribbon-customizing #ribbon .panel .rb-lg') &&
  css.includes('.rb-drop-indicator'));
console.log(`\ncompact-top-test: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
