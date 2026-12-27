/* 自訂功能區守門：模組載入順序、右鍵入口、儲存鍵、英俄字典、版面預設不誤藏。
   執行：node test/ribbon-customize-test.js */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'src/renderer/index.html'), 'utf8');
const mod = fs.readFileSync(path.join(ROOT, 'src/renderer/ribbon-customize.js'), 'utf8');
const app3 = fs.readFileSync(path.join(ROOT, 'src/renderer/app3.js'), 'utf8');
const i18n = require('../src/i18n-core.js');
let pass = 0, fail = 0;
const check = (n, ok, d) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };

check('index 載入 ribbon-customize.js 且在 v12-ui 之後',
  html.indexOf('src="ribbon-customize.js"') > html.indexOf('src="v12-ui.js"'));
check('右鍵入口掛載', mod.includes('data-rcm-kind') && mod.includes('customize-ribbon'));
check('選單重繪補回入口', mod.includes('MutationObserver') && mod.includes('hookContextMenu'));
check('儲存 prefs.ribbonCustomLayout', mod.includes("STORAGE_KEY = 'ribbonCustomLayout'") &&
  mod.includes('storeSet({ prefs: B.store.prefs })'));
check('匯出/匯入 JSON', mod.includes('ribbon-custom-layout.json') && mod.includes('sanitizeLayout(JSON.parse(reader.result))'));
check('匯入 ID 防碰撞', mod.includes('/^ctab_[a-z0-9]+$/i') && mod.includes('seenTabIds'));
check('自訂按鈕轉發原按鈕', mod.includes('cmd.origBtn.click()'));
check('版面預設不誤藏自訂頁籤', app3.includes(".tab:not(.ctx):not(.rb-custom-tab)"));
for (const k of ['自訂功能區（新增頁籤／拖放按鈕）…', '自訂功能區', '自訂頁籤', '全部重設'])
  check('英俄同步 ' + k, !!i18n.DICT.en[k] && !!i18n.DICT.ru[k] &&
    !/[\u4e00-\u9fff]/.test(i18n.DICT.en[k] + i18n.DICT.ru[k]));
console.log(`\nribbon-customize: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
