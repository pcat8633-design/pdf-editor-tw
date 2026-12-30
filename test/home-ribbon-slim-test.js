/* 首頁選單分類整理（wang 2026-12-28 影片：分類亂了、擠成一顆大按鈕）：
   首頁不再放與註解頁籤重複的文字元件/形狀大按鈕、整頁快照大按鈕，
   圖章併入註解群組；1280px 繁中首頁不收合（真實量測見 ui 探測），
   窄視窗先收註解、再快照。被移出的功能在註解頁籤/下拉仍可達。
   執行：node test/home-ribbon-slim-test.js */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
const html = read('src/renderer/index.html');
let pass = 0, fail = 0;
const check = (n, ok, d) => {
  ok ? pass++ : fail++;
  console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : ''));
};
const hi = html.indexOf('data-panel="home"');
const home = html.slice(hi, html.indexOf('data-panel=', hi + 10));
const ci = html.indexOf('data-panel="comment"');
const comment = html.slice(ci, html.indexOf('data-panel=', ci + 10));
const groups = home.split('<div class="group"').slice(1).map(part => ({
  attrs: part.slice(0, part.indexOf('>')),
  label: (part.match(/<div class="glabel">([^<]+)<\/div>/) || [])[1],
  body: part
}));
const byLabel = {};
groups.forEach(g => { byLabel[g.label] = g; });
check('首頁群組分類：工具/尋找/快照/縮放/編輯/註解（無獨立圖章群組）',
  JSON.stringify(groups.map(g => g.label)) ===
  JSON.stringify(['工具', '尋找', '快照', '縮放', '編輯', '註解']),
  groups.map(g => g.label).join('/'));
const editLabels = [...byLabel['編輯'].body.matchAll(
  /class="rb-lg[^"]*"[^>]*>(?:(?!<\/button>).)*?<span class="rb-label">([^<]+)<\/span>/gs)]
  .map(m => m[1]);
check('編輯群組只留編輯文字/表格/所有內容/圖像/選擇（#435 新增表格）',
  JSON.stringify(editLabels) ===
  JSON.stringify(['編輯文字', '表格', '所有內容', '圖像', '選擇']), editLabels.join('/'));
check('首頁無文字元件/形狀大按鈕（註解頁籤仍有文字框/形狀）',
  !home.includes('<span class="rb-label">文字元件</span>') &&
  !home.includes('<span class="rb-label">形狀</span>') &&
  comment.includes('<span class="rb-label">文字框</span>') &&
  comment.includes('<span class="rb-label">形狀</span>'));
check('整頁快照只在快照下拉（無重複大按鈕）',
  !/<button class="rb-lg" data-act="snapshotPage"/.test(home) &&
  home.includes('data-act="snapshotPage"'));
check('圖章併入註解群組（含自訂圖章下拉）',
  byLabel['註解'].body.includes('<span class="rb-label">圖章</span>') &&
  byLabel['註解'].body.includes('自訂圖章'));
check('螢光標籤縮短為螢光筆（英俄字典已有）',
  home.includes('<span class="rb-label">螢光筆</span>') &&
  !home.includes('<span class="rb-label">用螢光筆突顯文字</span>'));
check('窄視窗收合順序：註解優先級1、快照2，編輯代表圖示明確',
  byLabel['註解'].attrs.includes('data-collapse-priority="1"') &&
  byLabel['快照'].attrs.includes('data-collapse-priority="2"') &&
  byLabel['編輯'].attrs.includes('data-collapse-icon="i-edittext"'));
console.log(`\nhome-ribbon-slim: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
