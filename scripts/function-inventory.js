/* 全功能盤點（#62）：掃 ribbon 按鈕/下拉項/工具，核對 handler 存在，
   輸出 docs-function-inventory.md。執行：node scripts/function-inventory.js */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'src/renderer/index.html'), 'utf8');
let src = '';
for (const f of fs.readdirSync(path.join(ROOT, 'src/renderer')).filter(f => f.endsWith('.js')))
  src += fs.readFileSync(path.join(ROOT, 'src/renderer', f), 'utf8');

const acts = [...html.matchAll(/data-act="(\w+)"/g)].map(m => m[1]);
const tools = [...html.matchAll(/data-tool="(\w+)"/g)].map(m => m[1]);
const splitItems = [...html.matchAll(/class="split-item[^"]*"[^>]*?(?:data-act|data-tool)="(\w+)"/g)]
  .map(m => m[1]);
const ctxItems = [...src.matchAll(/label:\s*'([^']+)'/g)].map(m => m[1]);

function hasHandler(name) {
  return new RegExp('(^|[^\\w])' + name + '\\s*:\\s*(async\\s*)?(\\(|function|[\\w]+\\s*[,}])', 'm')
    .test(src) || src.includes('actions.' + name + ' =');
}
const uniqActs = [...new Set(acts)];
const missing = uniqActs.filter(a => !hasHandler(a));
const dup = uniqActs.filter(a => acts.filter(x => x === a).length > 1)
  .map(a => a + '×' + acts.filter(x => x === a).length);

const out = [
  '# 全功能盤點（#62）',
  '',
  '產生：node scripts/function-inventory.js；效果斷言由 UI 測試套件負責',
  '（button-audit 全按鈕掃描 + 各功能 UI 測試），本表核對入口與 handler 對應。',
  '',
  '- ribbon data-act 按鈕：' + acts.length + '（不重複功能 ' + uniqActs.length + '）',
  '- 工具 data-tool 入口：' + tools.length + '（不重複工具 ' + new Set(tools).size + '）',
  '- 分割下拉項目：' + splitItems.length,
  '- 右鍵/選單 label 項目（原始碼掃描）：' + ctxItems.length,
  '- 無 handler 的 data-act：' + (missing.length ? missing.join(', ') : '無'),
  '',
  '## 重複入口（同一功能多處，保留常用位置）',
  '',
  dup.map(d => '- ' + d).join('\n'),
  '',
  '## 誠實限制（非死按鈕，屬已知不做/不等效）',
  '',
  '- 見 FEATURE_PARITY.md：188 項中 6 不做、3 不等效（雲端協作、商業 OCR 等）。',
  '- 掃描器/印表機/簽章憑證等需實機硬體，模擬測試只能驗邏輯與參數。',
  ''
].join('\n');
fs.writeFileSync(path.join(ROOT, 'docs-function-inventory.md'), out);
console.log(out);
if (missing.length) process.exit(1);
