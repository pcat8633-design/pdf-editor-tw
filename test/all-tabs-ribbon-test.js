/* 全頁籤檢查守門（wang 2026-12-28：首頁以外每個頁籤逐一實測）。
   真實視窗量測在 test/ui-all-tabs-test.js；本檔守靜態不變量，
   接進 npm test 防止修復被後續 CSS/JS 改動蓋掉。
   執行：node test/all-tabs-ribbon-test.js */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'src/renderer/index.html'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'src/renderer/styles.css'), 'utf8').replace(/\r\n/g, '\n'); // Windows CI checkout CRLF 正規化
const v12 = fs.readFileSync(path.join(ROOT, 'src/renderer/v12-ui.js'), 'utf8');
let pass = 0, fail = 0;
const check = (n, ok, d) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };

/* 15 個 panel + file 後台都在 */
const PANELS = ['home', 'handtool', 'view', 'comment', 'organize', 'convert',
  'form', 'protect', 'share', 'review', 'format', 'bookmarks', 'access', 'ai', 'help'];
for (const p of PANELS)
  check('panel 存在 ' + p, html.includes('data-panel="' + p + '"'));
check('file 後台存在', html.includes('id="backstage"'));

/* 每個 split 容器內同時有主按鈕/箭頭/選單（箭頭不脫節的結構前提） */
const splits = html.match(/<div class="split">/g) || [];
const arrows = html.match(/class="split-arrow"/g) || [];
const menus = html.match(/class="split-menu"/g) || [];
check('split 容器/箭頭/選單數量一致', splits.length > 0 &&
  splits.length === arrows.length && splits.length === menus.length,
  splits.length + '/' + arrows.length + '/' + menus.length);

/* 頁籤列修復：晚段斷點必須在新 UI .tab 大 padding 之後（否則被蓋掉，
   1280px 幫助/AI 被 sticky 尋找/搜尋蓋住點不到） */
const bigTab = css.lastIndexOf('.tab{padding:8px 14px 9px');
const bp1500 = css.indexOf('@media (max-width:1500px){\n  .tab{font-size:13px;padding:7px 9px 8px}');
check('1500px 頁籤縮小斷點在新 UI 之後', bp1500 > bigTab && bigTab > 0);
check('1350px 尋找/搜尋只留圖示',
  css.includes('@media (max-width:1350px)') && css.includes('.tab-tool span{display:none}'));
check('1150/1000px 頁籤再縮小',
  css.includes('@media (max-width:1150px){\n  .tab{font-size:12px') &&
  css.includes('@media (max-width:1000px)'));
check('頁籤列捲軸可見（溢出時找得到後面的頁籤）',
  css.includes('#tabs::-webkit-scrollbar{height:6px}') &&
  css.lastIndexOf('#tabs::-webkit-scrollbar{height:6px}') >
    css.indexOf('#tabs::-webkit-scrollbar{display:none}'));

/* 英/俄長標籤三行（俄文四顆在 1280px 被兩行 clamp 截斷） */
check('英/俄大按鈕標籤三行 clamp',
  css.includes('html[lang="ru"] .rb-lg .rb-label{-webkit-line-clamp:3}'));
/* 收合觸發鈕標籤放寬（浮水印與頁首頁尾不單字一行） */
check('收合觸發鈕標籤放寬 128px',
  css.includes('.rb-lg.rb-group-trigger .rb-label{max-width:max(128px'));

/* 作用中頁籤捲到可見處 + 滾輪橫捲 */
check('點頁籤捲到可見處（避開 sticky 尋找/搜尋）',
  v12.includes('bar.scrollLeft += tr.right - limit + 8'));
check('頁籤列滾輪橫捲', v12.includes("bar.addEventListener('wheel'"));

console.log(`\nall-tabs-ribbon: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
