/* #55 wang 截圖回歸：Skydio 教學 PDF 頁面看得到字，AI Agent
   螢光卻說找不到。真因：執行器只查文字層、跳過圖片頁、不用
   OCR 快取，計畫又只限模型自己猜的第 1 頁。 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const A = require('../src/agent-core.js');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

/* OCR 詞（無 start/end）組成可搜尋文字，座標保留 */
const built = A.buildSearchItems([
  { str: 'Skydio', width: 120, height: 40, transform: [40, 0, 0, 40, 100, 600] },
  { str: 'X2', width: 40, height: 40, transform: [40, 0, 0, 40, 230, 600] },
  { str: '控制器', width: 90, height: 40, transform: [40, 0, 0, 40, 280, 600] },
  { str: '  ', width: 1, height: 1, transform: [1, 0, 0, 1, 0, 0] }
]);
ok(built.items.length === 3, 'OCR 詞建索引略過空白');
const r = A.fuzzySearchText(built.text, 'skydio');
ok(r.matches.length === 1 && r.matches[0].matched === 'Skydio',
  '小寫 skydio 命中 OCR 的 Skydio');
const hitItems = built.items.filter(it =>
  it.end > r.matches[0].start && it.start < r.matches[0].end);
ok(hitItems.length === 1 && hitItems[0].transform[4] === 100,
  '命中對回 OCR 詞座標可螢光');
/* 第 1 頁標題拼字 Skdyio（字母換位）也要放寬命中 */
ok(A.fuzzySearchText('Skdyio X2 介紹', 'skydio',
  { keywords: ['Skydio', 'Skydio X2'] }).matches.length > 0,
  'Skdyio 換位拼字放寬命中');
/* 指令沒指定頁碼：prompt 明說不要猜頁；本機規則認英文 highlight */
ok(A.schemaText(10).includes('不要自己猜第 1 頁'), 'prompt 不猜頁碼');
const local = A.localPlan('把"skydio" higlight起來', 10);
ok(local && local.actions[0].action === 'add_highlight' &&
  local.actions[0].query === 'skydio' && !local.actions[0].page,
  '本機規則：英文 higlight、全文件不猜頁');

/* 執行器接線：圖片/掃描頁自動 OCR、單頁找不到擴大全文件 */
const agent = fs.readFileSync(path.join(__dirname,
  '../src/renderer/agent.js'), 'utf8');
ok(agent.includes('pageSearchData') && agent.includes('ocrItemsForExport'),
  '搜尋/螢光走自動 OCR 取詞');
ok(agent.includes('已自動搜尋全文件'), '單頁找不到擴大全文件並明說');
ok(!agent.includes('pg.blank || pg.imageDataUrl) continue;\n    const { text, items }'),
  '不再跳過圖片頁');
const app = fs.readFileSync(path.join(__dirname,
  '../src/renderer/app.js'), 'utf8');
ok(app.includes('pageText, ocrItemsForExport,'), 'bridge 暴露 OCR 取詞');
ok(app.includes('pg.ocrWords = items.map'), 'OCR 詞快取回頁面共用');
console.log('agent-highlight-ocr ' + n + ' passed');
