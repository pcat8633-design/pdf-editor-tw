#!/usr/bin/env node
/* 關於對話框 GitHub repo 網址守門（wang 2026-12-28，#335）。
   網址顯示在關於框、可點選走 openExternal 系統瀏覽器開啟；
   標籤英/俄同步，長網址窄視窗換行。截圖不上傳。 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
let pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) { pass++; console.log('  ok ' + name); }
  else { fail++; console.log('  FAIL ' + name); }
}
const app = read('src/renderer/app.js');
const i18n = read('src/i18n-core.js');
const css = read('src/renderer/styles.css');
const REPO = 'https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor';

console.log('about-repo-url');
ok(app.includes("const repoUrl = '" + REPO + "'"), 'repo 網址正確');
ok(app.includes('id="about-repo-link"') && app.includes('GitHub 專案網址'),
  '關於框顯示標籤＋可點選網址');
ok(app.includes('window.api.openExternal(repoUrl)'),
  '點選走 openExternal 系統瀏覽器開啟');
ok(app.includes("link.addEventListener('click'") && app.includes('ev.preventDefault()'),
  'preventDefault 不在 WebView 內導航');
ok(app.includes('無法自動開啟連結，請手動開啟'),
  '開啟失敗有手動開啟提示（不靜默失敗）');
ok(i18n.includes('"GitHub 專案網址": "GitHub project"'), '英文標籤同步');
ok(i18n.includes('"GitHub 專案網址": "Проект на GitHub"'), '俄文標籤同步');
ok(i18n.includes('"無法自動開啟連結，請手動開啟": "Could not open the link automatically'),
  '英文失敗提示同步');
ok(i18n.includes('"無法自動開啟連結，請手動開啟": "Не удалось открыть ссылку автоматически'),
  '俄文失敗提示同步');
ok(/\.about-repo-link\{[^}]*word-break:break-all/.test(css),
  '長網址窄視窗換行不溢出');
ok(read('package.json').includes('about-repo-url-test.js'),
  '已接進 npm test');

console.log(`about-repo-url-test: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
