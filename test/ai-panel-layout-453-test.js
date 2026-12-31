/* #453 AI 面板放大排版守門（靜態）：wang 核准設計圖 v3——
   簡潔有力、文字一般大小、寬時左設定右內容填滿、窄時上下排。
   真實量測見 test/ui-ai-panel-layout-453-test.js。 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
const css = read('src/renderer/styles.css');
const shell = read('src/renderer/shell.js');
const v10 = read('src/renderer/v10.js');
const tr = read('src/renderer/translate-replace.js');
const i18n = read('src/i18n-core.js');
let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}
check('拿掉 zoom 等比例縮放（字體維持一般大小）',
  !css.includes('#ai-dock-body{zoom') && !shell.includes('--ai-scale') &&
  shell.includes('function aiWinScale(g) { return 1; }'));
check('以面板寬度分欄（container query 760px、左欄固定 320px）',
  css.includes('#ai-dock{container-type:inline-size}') &&
  css.includes('@container (min-width:760px)') &&
  css.includes('grid-template-columns:320px minmax(0,1fr)'));
check('右欄填滿高度自己捲（預覽/結果/對話紀錄 flex:1）',
  css.includes('#ai-dock #ai-tr-preview{flex:1') &&
  css.includes('#ai-dock #ai-result{flex:1') &&
  css.includes('#ai-dock #ai-chat-log{flex:1'));
check('翻譯取代左右分欄＋短說明＋譯文預覽標題',
  tr.includes('ai-split-side') && tr.includes('ai-split-main') &&
  tr.includes('逐段翻譯、原地取代。先產生預覽，勾選後套用') &&
  tr.includes('譯文預覽') &&
  tr.includes('圖片／掃描頁無文字層會自動 OCR。'));
check('文字翻譯/AI 對話左右分欄（id 不變）',
  (v10.match(/ai-split-side/g) || []).length >= 2 &&
  v10.includes('id="ai-result"') && v10.includes('id="ai-chat-log"') &&
  v10.includes('id="ai-chat-input"'));
check('模型狀態寬時兩欄',
  css.includes('#ai-tab-model #ai-fixed-head{columns:2'));
check('英俄字典同步新增文字',
  ['"譯文預覽": "Translation preview"', '"勾選後套用": "Check, then apply"',
   '"AI 結果面板已最大化": "AI results panel maximized"',
   '"譯文預覽": "Предпросмотр перевода"',
   '"AI 結果面板已最大化": "Панель результатов ИИ развёрнута"']
    .every(s => i18n.includes(s)));
check('窄版進度不被 .hint order:4 掃到最下面（#ai-progress order:1、排除）',
  css.includes('#ai-tab-summary #ai-progress{order:1}') &&
  css.includes('.ai-split-side .hint:not(#ai-progress)'));
check('#453 區塊無 body.dark 顏色覆寫（--card 本身分主題；也避免掃到 #330/#337 守門）',
  !/body\.dark[^{]*\{[^}]*(color|background)/.test(
    css.slice(css.indexOf('AI 面板放大排版（#453'))));
check('寬版矮高度結果/對話紀錄能壓下（min-height:0 蓋過 inline）',
  css.includes('#ai-result{flex:1;height:auto!important;min-height:0!important}') &&
  css.includes('#ai-chat-log{flex:1;max-height:none!important;min-height:0!important}'));
check('模型狀態兩欄平均（大塊 #ai-llama-box 允許欄內斷開）',
  css.includes('#ai-llama-box{break-inside:auto}') &&
  css.includes('#ai-llama-box>*{break-inside:avoid}'));
console.log(`\nai-panel-layout-453-test: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
