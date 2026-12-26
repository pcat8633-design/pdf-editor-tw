/* #238 Office 轉換群組：Word/Excel 大按鈕、圖示、排列與英俄字串。
   執行：node test/office-ribbon-test.js */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'src/renderer/index.html'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'src/renderer/styles.css'), 'utf8');
const i18n = require('../src/i18n-core.js');
let pass = 0, fail = 0;
const check = (n, ok, d) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };

const convert = html.slice(html.indexOf('data-panel="convert"'), html.indexOf('data-panel="share"'));
const officeAt = convert.indexOf('office-convert-group');
const cadAt = convert.indexOf('data-act="cadToPdf"');
check('Office 轉換群組在 CAD 左邊', officeAt >= 0 && cadAt > officeAt);
check('群組標籤', convert.includes('<div class="glabel">Office 轉換</div>'));
for (const [act, icon, label, sub] of [
  ['exportDocx', 'i-word-convert', 'PDF 轉 Word', '保留版面表格'],
  ['exportXlsx', 'i-excel-convert', 'PDF 轉 Excel', '保留表格樣式']
]) {
  const btn = new RegExp(`<button class="rb-lg office-convert-btn[^"]*" data-act="${act}"[^>]*><svg class="ic"[^>]*><use href="#${icon}"/></svg><span class="rb-label">${label}</span><span class="rb-sub">${sub}</span></button>`);
  check(label + ' 大按鈕圖示副標', btn.test(convert));
  check(label + ' 不再藏匯出下拉', !convert.includes(`class="split-item" data-act="${act}"`));
  check(label + ' 只出現一次入口', (convert.match(new RegExp(`data-act="${act}"`, 'g')) || []).length === 1);
}
check('Word 藍 W 自製圖示', /id="i-word-convert"[\s\S]*?fill="#2563eb"[\s\S]*?>W<\/text>/.test(html));
check('Excel 綠 X 加格線自製圖示', /id="i-excel-convert"[\s\S]*?fill="#16803c"[\s\S]*?>X<\/text>/.test(html) && html.includes('M13.4 10.5h4.2'));
check('卡片排列樣式', css.includes('.office-convert-group .group-body{gap:6px}') && css.includes('.rb-lg.office-word{background:#eff6ff') && css.includes('.rb-lg.office-excel{background:#f0fdf4'));
check('深色與收納樣式', css.includes('body.dark .rb-lg.office-word') && css.includes('body.rb-fit-3 .rb-lg .rb-sub{display:none}'));
const en = i18n.DICT && i18n.DICT.en, ru = i18n.DICT && i18n.DICT.ru;
check('英俄字典可讀', !!(en && ru));
if (en && ru) {
  for (const k of ['Office 轉換', 'PDF 轉 Word', 'PDF 轉 Excel', '保留版面表格', '保留表格樣式', 'PDF 轉 Word：保留版面表格', 'PDF 轉 Excel：保留表格樣式'])
    check('英俄同步 ' + k, !!en[k] && !!ru[k] && !/[\u4e00-\u9fff]/.test(en[k] + ru[k]));
}
console.log(`\noffice-ribbon: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
