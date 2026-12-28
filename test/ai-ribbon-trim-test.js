/* wang 2026-12-28：移除總結文件/總結頁面範圍/AI 結果面板三按鈕（沒用），AI 其他入口保留 */
const fs=require('fs'),path=require('path');
const html=fs.readFileSync(path.join(__dirname,'../src/renderer/index.html'),'utf8');
let fail=0;const ok=(n,c)=>{console.log((c?'PASS ':'FAIL ')+n);if(!c)fail++;};
for(const a of ['v10SummarizeDoc','v10SummarizeRange','v10AiPanel'])
  ok('已移除 '+a,!html.includes('data-act="'+a+'"'));
for(const a of ['v10TranslateSelection','v10TranslatePage','v10TranslateDoc','v10AiSettings','v10AiTabModel','v10AiTabSummary','v10AiTabChat','v10AiTabTranslate','v10ModelManager'])
  ok('保留 '+a,html.includes('data-act="'+a+'"'));
// 翻譯取代範圍欄位統一樣式
const tr=fs.readFileSync(path.join(__dirname,'../src/renderer/translate-replace.js'),'utf8');
const css=fs.readFileSync(path.join(__dirname,'../src/renderer/styles.css'),'utf8');
ok('頁數框有標籤欄位',tr.includes('id="ai-tr-range-field"')&&tr.includes('<span>頁數</span>'));
ok('頁數框無 inline 寬度',!tr.includes('id="ai-tr-range" type="text" placeholder="如 1-3,5" style='));
ok('下拉與輸入框同高同圓角',css.includes('.ai-tr-field select,.ai-tr-field input{height:36px'));
if(fail)process.exit(1);
