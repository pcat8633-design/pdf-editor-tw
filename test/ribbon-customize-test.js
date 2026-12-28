/* 自訂功能區守門：模組載入順序、右鍵入口、儲存鍵、英俄字典、版面預設不誤藏。
   執行：node test/ribbon-customize-test.js */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'src/renderer/index.html'), 'utf8');
const mod = fs.readFileSync(path.join(ROOT, 'src/renderer/ribbon-customize.js'), 'utf8');
const app3 = fs.readFileSync(path.join(ROOT, 'src/renderer/app3.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'src/renderer/styles.css'), 'utf8');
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

check('即時自訂：無全螢幕遮罩', !mod.includes('rb-cust-back') && css.includes('#rb-cust-dlg{position:fixed'));
check('即時自訂：浮動視窗 z-index 9500', css.includes('z-index:9500'));
check('不使用 window.prompt', !mod.includes('window.prompt('));
check('編輯模式 body class 與虛線外框', mod.includes('ribbon-customizing') &&
  css.includes('body.ribbon-customizing #ribbon .panel .group'));
check('Pointer Events 拖曳 + Ghost + 插入線', mod.includes('pointerdown') &&
  mod.includes('rb-drag-ghost') && mod.includes('rb-drop-indicator') &&
  css.includes('.rb-drop-indicator{position:fixed'));
check('原廠按鈕移除只隱藏不刪除', mod.includes('rb-user-hidden') &&
  css.includes('.rb-user-hidden{display:none!important}'));
check('資料 version 2 + builtinOverrides', mod.includes('version: 2') &&
  mod.includes('builtinOverrides') && mod.includes('hiddenKeys') &&
  mod.includes('addedItems'));
check('右鍵快速選單', mod.includes('rb-cust-menu') && mod.includes('從功能列移除') &&
  mod.includes('加入分隔線'));
check('浮動視窗兩分頁', mod.includes('指令清單') && mod.includes('頁籤與備份'));
for (const k of ['指令清單', '頁籤與備份', '從功能列移除', '加入分隔線', '✕ 放開以移除'])
  check('英俄同步 ' + k, !!i18n.DICT.en[k] && !!i18n.DICT.ru[k] &&
    !/[\u4e00-\u9fff]/.test(i18n.DICT.en[k] + i18n.DICT.ru[k]));
/* #317 下拉箭頭跑到右邊：重建群組的節點池不得把分割容器內的主按鈕
   個別登記覆蓋容器，否則只搬走主按鈕、箭頭被附到群組最後。 */
check('分割容器整體登記、內部按鈕不覆蓋（#317 箭頭不脫節）',
  mod.includes("} else if (el.closest('.split')) {") &&
  mod.indexOf("pool[main.dataset.rbUnitId] = el") <
    mod.indexOf("el.closest('.split')"));
console.log(`\nribbon-customize: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
