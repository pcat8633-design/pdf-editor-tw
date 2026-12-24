/* #96 整份文件檢索：長文件問後段內容，命中頁段落必須送進 prompt。
   執行：node test/ai-retrieval-test.js */
const L = require('../src/llm-core.js');
let n = 0;
const ok = (c, name) => { if (!c) { console.error('FAIL ' + name); process.exit(1); } n++; console.log('PASS ' + name); };

/* 85 頁手冊模擬：目錄在第 3-4 頁，更換螺旋槳在第 70 頁 */
const pages = [];
for (let i = 0; i < 85; i++) {
  let text = 'Page ' + (i + 1) + ' general operation notes. '.repeat(30);
  if (i === 2) text = 'Table of Contents Maintenance Hardware Flight Operations '.repeat(20);
  if (i === 69) text = 'Replacing the Propellers. Remove the propeller by turning ' +
    'counterclockwise, install the new propeller and check it is locked. '.repeat(6);
  if (i === 71) text = 'Battery charging and storage safety. '.repeat(20);
  pages.push({ page: i, text });
}
const terms = L.expandQueryTerms('要如何更換螺旋槳，要去哪個頁面看？');
ok(terms.includes('propeller') && terms.includes('replace') && terms.includes('螺旋槳'),
  '中文問題展開中英關鍵字：' + terms.join(','));

const r = L.buildRetrievalContext(pages, '要如何更換螺旋槳，要去哪個頁面看？', 8000, 'manual.pdf');
ok(r.retrieved === true, '長文件走檢索不截斷前段');
ok(r.hitPages.includes(70), '命中第 70 頁（實際 ' + r.hitPages.join(',') + '）');
ok(r.text.includes('【第 70 頁】') && r.text.includes('Replacing the Propellers'),
  '命中頁段落送入上下文');
ok(r.text.length <= 9000, '上下文在預算內 ' + r.text.length);

const built = L.buildChatMessages(
  [{ role: 'user', content: '要如何更換螺旋槳，要去哪個頁面看？' }],
  r.text, 'zh-TW', 12000);
const prompt = built.messages[0].content;
ok(prompt.includes('第 70 頁') && prompt.includes('propeller'),
  'mock prompt 含正確頁碼與段落');
ok(!built.truncated, '檢索後 prompt 不再被截斷');

/* 英文問題 */
const r2 = L.buildRetrievalContext(pages, 'How do I replace the propeller?', 8000, 'm.pdf');
ok(r2.hitPages.includes(70), '英文問題命中第 70 頁');

/* 電池問題命中不同頁 */
const r3 = L.buildRetrievalContext(pages, '電池如何充電？', 8000, 'm.pdf');
ok(r3.hitPages.includes(72), '電池問題命中第 72 頁（實際 ' + r3.hitPages.join(',') + '）');

/* 找不到誠實註明 */
const r4 = L.buildRetrievalContext(pages, '量子電腦如何運作？', 8000, 'm.pdf');
ok(r4.hitPages.length === 0 && r4.text.includes('沒有命中'),
  '無命中誠實註明搜尋關鍵字');

/* 短文件全文送入 */
const small = [{ page: 0, text: 'hello' }, { page: 1, text: 'world propeller' }];
const r5 = L.buildRetrievalContext(small, 'propeller', 8000, 's.pdf');
ok(r5.retrieved === false && r5.text.includes('【第 2 頁】'), '短文件全文送入');
console.log('ai-retrieval 測試通過 ' + n + ' 項');
