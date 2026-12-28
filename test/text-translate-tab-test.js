#!/usr/bin/env node
/* AI 面板頁籤改名守門（wang 2026-12-28：「總結/翻譯 改成 文字翻譯」）。
   頁籤本體（v10.js）、AI 功能列同名入口與提示（index.html）、英/俄字典
   一起改；wang 12:05 指出文字框提示沒改到，一併改文字框提示與左欄
   AI 入口提示。頁籤內的總結功能本身不動。截圖不上傳 GitHub。 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) { pass++; console.log('  ok ' + name); }
  else { fail++; console.log('  FAIL ' + name); }
}
const html = fs.readFileSync(path.join(ROOT, 'src/renderer/index.html'), 'utf8');
const v10 = fs.readFileSync(path.join(ROOT, 'src/renderer/v10.js'), 'utf8');
const i18n = fs.readFileSync(path.join(ROOT, 'src/i18n-core.js'), 'utf8');

console.log('text-translate-tab');
ok(v10.includes('data-ai-tab="summary"') &&
   v10.includes('class="ai-tab active">文字翻譯</button>'),
  'AI 面板頁籤顯示「文字翻譯」');
ok(html.includes('<span class="rb-label">文字翻譯</span>'),
  'AI 功能列入口顯示「文字翻譯」');
ok(html.includes('title="開啟 AI 面板「文字翻譯」頁籤"'),
  'AI 功能列入口提示同步改名');
ok(!html.includes('總結／翻譯') && !v10.includes('總結／翻譯'),
  '介面不再出現舊名「總結／翻譯」');
ok(i18n.includes('"文字翻譯": "Text Translation"'),
  '英文字典：Text Translation');
ok(i18n.includes('"文字翻譯": "Перевод текста"'),
  '俄文字典：Перевод текста');
ok(i18n.includes('"開啟 AI 面板「文字翻譯」頁籤": "Open the AI panel Text Translation tab"'),
  '英文提示字典同步');
ok(i18n.includes('"開啟 AI 面板「文字翻譯」頁籤": "Открыть вкладку перевода текста панели AI"'),
  '俄文提示字典同步');
ok(!i18n.includes('"總結／翻譯":'),
  '英/俄字典舊名鍵已移除');
ok(v10.includes('placeholder="AI 文字翻譯結果會顯示在這裡（可直接編輯後再複製或存檔）"'),
  '文字框提示改「AI 文字翻譯結果…」');
ok(!v10.includes('AI 總結/翻譯結果'),
  '文字框不再出現舊提示');
ok(v10.includes("aiRailBtn.title = 'AI 結果面板（文字翻譯）'"),
  '左欄 AI 入口提示同步改名');
ok(i18n.includes('"AI 文字翻譯結果會顯示在這裡（可直接編輯後再複製或存檔）": "AI text translation results appear here (edit directly, then copy or save)"'),
  '英文文字框提示字典同步');
ok(i18n.includes('"AI 文字翻譯結果會顯示在這裡（可直接編輯後再複製或存檔）": "Здесь появятся результаты перевода текста ИИ (можно править, затем копировать или сохранить)"'),
  '俄文文字框提示字典同步');
ok(!i18n.includes('"AI 總結/翻譯結果'),
  '英/俄字典舊文字框提示鍵已移除');
console.log(`text-translate-tab: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
