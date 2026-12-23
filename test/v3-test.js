/* v3 核心測試：目錄頁/標籤/重疊/FDF/Tab/PDF-A/X/預檢/灰階/註解串/無障礙/捲動/更新 */
const fs = require('fs');
const path = require('path');
const PDFLib = require('@cantoo/pdf-lib');
const fontkit = require('@cantoo/fontkit');
const Core3 = require('../src/core3.js');
const ExportCore = require('../src/export-core.js');

const ROOT = path.join(__dirname, '..');
const fontBytes = fs.readFileSync(path.join(ROOT, 'assets', 'NotoSansTC-Regular.otf'));
const iccBytes = fs.readFileSync(path.join(ROOT, 'assets', 'sRGB.icc'));
let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log('  PASS', name); }
  else { fail++; console.log('  FAIL', name); }
}
async function makeDoc(pages, withForm) {
  const doc = await PDFLib.PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(fontBytes, { subset: true });
  for (let i = 0; i < pages; i++) {
    const p = doc.addPage([595, 842]);
    p.drawText('第 ' + (i + 1) + ' 頁 測試內容', { x: 60, y: 760, size: 16, font });
    p.drawRectangle({ x: 60, y: 700, width: 120, height: 40, color: PDFLib.rgb(1, 0, 0) });
  }
  if (withForm) {
    const form = doc.getForm();
    const a = form.createTextField('欄位甲');
    a.addToPage(doc.getPage(0), { x: 60, y: 600, width: 200, height: 24, font });
    const b = form.createTextField('欄位乙');
    b.addToPage(doc.getPage(0), { x: 60, y: 560, width: 200, height: 24, font });
    const c = form.createCheckBox('欄位丙');
    c.addToPage(doc.getPage(0), { x: 60, y: 520, width: 18, height: 18 });
  }
  doc.setTitle('測試文件');
  return doc.save();
}
async function extractText(bytes) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: bytes.slice(),
    cMapUrl: path.join(ROOT, 'node_modules/pdfjs-dist/cmaps') + '/', cMapPacked: true }).promise;
  let text = '';
  for (let i = 1; i <= doc.numPages; i++) {
    const tc = await (await doc.getPage(i)).getTextContent();
    text += tc.items.map(it => it.str).join(' ') + '\n';
  }
  return { text, numPages: doc.numPages };
}

(async () => {
  const src = await makeDoc(3, true);

  console.log('== 檢查更新 / 版面 / 剪貼簿 ==');
  check('版本比較 3.0.0 > 2.9.9', Core3.compareVersions('3.0.0', '2.9.9') === 1);
  check('有新版判斷', Core3.evaluateUpdate('3.0.0', { version: '3.1.0', downloadUrl: 'https://x' }).hasUpdate === true);
  check('已最新判斷', Core3.evaluateUpdate('3.0.0', { version: '3.0.0' }).hasUpdate === false);
  check('版面預設閱讀模式隱藏側欄', Core3.layoutPreset('reading').sidebar === false);
  check('剪貼簿分類圖片', Core3.classifyClipboard({ hasImage: true, text: 'x' }).kind === 'image');
  check('剪貼簿分類文字', Core3.classifyClipboard({ text: ' hi ' }).kind === 'text');
  check('剪貼簿分類空', Core3.classifyClipboard({}).kind === 'empty');

  console.log('== 連續捲動虛擬化 ==');
  const sizes = Array.from({ length: 233 }, () => ({ w: 595, h: 842 }));
  const layout = Core3.computeScrollLayout(sizes, 1, 14);
  check('總高度正確', layout.totalHeight === 14 + 233 * (842 + 14));
  const vr = Core3.visibleRange(layout, layout.offsets[100], 900, 1);
  check('可見範圍含第101頁', vr.firstVisible === 100 && vr.start === 99);
  check('只渲染少數頁（虛擬化）', (vr.end - vr.start) <= 5);
  check('目前頁追蹤', Core3.visibleRange(layout, layout.offsets[50] + 500, 900, 0).current >= 50);
  check('捲到底最後一頁', Core3.visibleRange(layout, layout.totalHeight, 900, 1).end === 232);

  console.log('== 目錄頁 TOC ==');
  const toc = await Core3.addTocPages({ PDFLib, fontkit, fontBytes, bytes: src,
    bookmarks: [{ title: '第一章 總覽', page: 0, depth: 0 }, { title: '第二章 操作', page: 1, depth: 0 },
      { title: '電池更換', page: 2, depth: 1 }] });
  check('目錄頁插入 1 頁', toc.tocPages === 1);
  const tocDoc = await PDFLib.PDFDocument.load(toc.bytes);
  check('總頁數 4', tocDoc.getPageCount() === 4);
  const tocText = await extractText(toc.bytes);
  check('目錄文字含章節與頁碼', tocText.text.includes('第一章') && tocText.text.includes('目錄'));
  const annots = tocDoc.getPage(0).node.get(PDFLib.PDFName.of('Annots'));
  check('目錄連結註解 3 個', annots && tocDoc.context.lookup(annots).asArray().length === 3);

  console.log('== 頁面標籤 ==');
  const rules = [{ startPage: 0, style: 'r', prefix: '', startAt: 1 },
    { startPage: 2, style: 'D', prefix: 'A-', startAt: 1 }];
  check('標籤格式羅馬+前綴', JSON.stringify(Core3.labelsForRules(rules, 4)) === JSON.stringify(['i', 'ii', 'A-1', 'A-2']));
  check('以標籤找頁', Core3.findPageByLabel(rules, 4, 'A-2') === 3);
  const labeled = await Core3.setPageLabels({ PDFLib, bytes: src, rules });
  const parsed = await Core3.parsePageLabels({ PDFLib, bytes: labeled });
  check('標籤寫入後可讀回', parsed.labels[0] === 'i' && parsed.labels[2] === 'A-1');

  console.log('== 重疊頁面 ==');
  const over = await makeDoc(1, false);
  const ov = await Core3.overlayPdf({ PDFLib, bytes: src, overlayBytes: over, range: [2, 3], opacity: 0.4 });
  check('重疊套用 2 頁', ov.applied === 2);
  check('重疊後頁數不變', (await PDFLib.PDFDocument.load(ov.bytes)).getPageCount() === 3);

  console.log('== 多媒體嵌入/擷取 ==');
  const audio = new Uint8Array([0x49, 0x44, 0x33, 1, 2, 3, 4, 5]);
  const withMedia = await Core3.embedMediaFile({ PDFLib, bytes: src, name: '說明.mp3',
    data: audio, mime: 'audio/mpeg', description: '語音說明' });
  const embedded = await Core3.listEmbeddedFiles({ PDFLib, bytes: withMedia });
  check('嵌入檔案清單含 mp3', embedded.some(f => f.name === '說明.mp3'));
  const extracted = await Core3.extractEmbeddedFile({ PDFLib, bytes: withMedia, name: '說明.mp3' });
  check('擷取內容正確', extracted.length === audio.length && extracted[0] === 0x49);

  console.log('== 無障礙檢查/修正 ==');
  const before = await Core3.accessibilityCheck({ PDFLib, bytes: src });
  check('修正前偵測缺語言', before.issues.some(i => i.item.includes('語言')));
  const fixed = await Core3.fixAccessibility({ PDFLib, bytes: src, lang: 'zh-Hant', title: '測試文件' });
  const after = await Core3.accessibilityCheck({ PDFLib, bytes: fixed });
  check('修正後語言正確', after.lang === 'zh-Hant');
  check('修正後 Marked+標題顯示', after.marked === true && after.displayDocTitle === true);
  check('分數提升', after.score > before.score);

  console.log('== 註解回覆串/狀態 ==');
  const threaded = await Core3.addCommentThreads({ PDFLib, bytes: src, threads: [{
    page: 0, x: 100, y: 700, author: '王小明', text: '這段請確認', status: 'none',
    replies: [{ author: '李大華', text: '已確認無誤', status: 'accepted' }]
  }] });
  check('寫入 2 個註解（主+回覆）', threaded.annotations === 2);
  const threads = await Core3.parseCommentThreads({ PDFLib, bytes: threaded.bytes });
  check('回覆串讀回', threads.length === 1 && threads[0].replies.length === 1);
  check('狀態 Accepted 讀回', threads[0].replies[0].status === 'Accepted');
  check('作者/內容讀回', threads[0].author === '王小明' && threads[0].text.includes('確認'));

  console.log('== FDF 往返 ==');
  const fdf = Core3.formDataToFdf({ '姓名': '王(小)明', '同意': true, '備註': '第一行\n第二行' }, 'form.pdf');
  const back = Core3.parseFdf(fdf);
  check('FDF 中文與括號往返', back['姓名'] === '王(小)明');
  check('FDF 勾選往返', back['同意'] === true);
  check('FDF 換行往返', back['備註'] === '第一行\n第二行');

  console.log('== Tab 順序 ==');
  const reordered = await Core3.setTabOrder({ PDFLib, bytes: src, order: ['欄位丙', '欄位甲', '欄位乙'] });
  const tabOrder = await Core3.getTabOrder({ PDFLib, bytes: reordered });
  check('Tab 順序寫入後讀回', JSON.stringify(tabOrder) === JSON.stringify(['欄位丙', '欄位甲', '欄位乙']));

  console.log('== 表單送出 ==');
  check('XFDF 送出資料', Core3.buildSubmitData({ a: '1' }, 'xfdf').includes('<field name="a">'));
  check('HTML 送出資料編碼', Core3.buildSubmitData({ '姓名': '王' }, 'html').includes('%E5%A7%93'));
  const withSubmit = await Core3.addSubmitButton({ PDFLib, fontkit, fontBytes, bytes: src,
    url: 'https://example.com/submit', format: 'xfdf', label: '送出表單' });
  check('送出按鈕含 SubmitForm 動作', Buffer.from(withSubmit).toString('latin1').includes('SubmitForm'));

  console.log('== PDF/A / PDF/X ==');
  const pdfa = await Core3.convertPdfA({ PDFLib, bytes: src, iccBytes, title: '測試文件' });
  console.log('   PDF/A 自檢', pdfa.report.passed + '/' + pdfa.report.total,
    pdfa.report.checks.filter(c => !c.ok).map(c => c.item + (c.detail ? '(' + c.detail + ')' : '')).join('；'));
  check('PDF/A XMP pdfaid 存在', pdfa.report.checks[0].ok === true);
  check('PDF/A 輸出意圖存在', pdfa.report.checks[1].ok === true);
  check('PDF/A 自檢多數通過', pdfa.report.passed >= 6);
  const pdfx = await Core3.convertPdfX({ PDFLib, bytes: src, iccBytes, title: '測試文件' });
  console.log('   PDF/X 自檢', pdfx.report.passed + '/' + pdfx.report.total);
  check('PDF/X TrimBox 已設定', pdfx.report.checks[2].ok === true);
  check('PDF/X 自檢多數通過', pdfx.report.passed >= 4);

  console.log('== 印刷預檢 / 灰階 ==');
  const pre = await Core3.preflightReport({ PDFLib, bytes: src });
  check('預檢頁數', pre.pages === 3);
  check('預檢字型清單非空', pre.fonts.length >= 1);
  check('預檢偵測 RGB 運算子', pre.colorOperators.rgb >= 1);
  check('灰階內容轉換', Core3.grayscaleContent('1 0 0 rg 0 0 1 RG').includes(' g') &&
    !Core3.grayscaleContent('1 0 0 rg').includes('rg'));
  const gray = await Core3.grayscaleConvert({ PDFLib, bytes: src });
  check('灰階轉換串流有變更', gray.changedStreams >= 1);
  const preGray = await Core3.preflightReport({ PDFLib, bytes: gray.bytes });
  check('灰階後無 RGB 運算子', preGray.colorOperators.rgb === 0 && preGray.colorOperators.gray >= 1);

  console.log('== XFDF 註解匯入 ==');
  const anns = Core3.parseAnnotXfdf(
    '<xfdf><annots><text page="0" rect="10,20,34,44" title="王"><contents>你好</contents></text>' +
    '<highlight page="1" rect="0,0,100,20" color="#FFFF00"><contents></contents></highlight></annots></xfdf>');
  check('XFDF 註解解析 2 筆', anns.length === 2 && anns[0].text === '你好' && anns[1].page === 1);

  console.log('== 文字區塊分組 / 原地編輯匯出 ==');
  const mkItem = (str, x, y, size, w) => ({ str, transform: [size, 0, 0, size, x, y], width: w, height: size });
  const blocks = Core3.groupTextBlocks([
    mkItem('標題文字', 56, 760, 24, 120),
    mkItem('這是第一段的第一行內容，繼續說明。', 56, 720, 11, 300),
    mkItem('這是第一段的第二行內容。', 56, 704, 11, 220),
    mkItem('這是第一段的第三行。', 56, 688, 11, 180),
    mkItem('左欄', 56, 640, 10, 40), mkItem('右欄', 320, 640, 10, 40),
    mkItem('警告：請注意安全事項。', 56, 600, 10, 200)
  ]);
  check('標題獨立成塊', blocks.some(b => b.text === '標題文字' && b.fontSize === 24));
  check('段落三行合併成塊', blocks.some(b => b.lines.length === 3 && b.text.includes('第一行')));
  check('表格左右欄分開', blocks.filter(b => b.text === '左欄' || b.text === '右欄').length === 2);
  check('警告框獨立成塊', blocks.some(b => b.text.includes('警告')));
  const edited = await ExportCore.buildPdf({
    PDFLib, fontkit, fontBytes, sources: [src], sourceFields: [[]],
    pages: [{ src: 0, srcIndex: 0, blank: false, rot: 0, anns: [{
      type: 'textblock', x: 56, y: 700, w: 300, h: 60,
      text: '這是原地編輯後的新段落，會在區塊寬度內自動換行重排，中文正確寫回。',
      size: 12, color: '#b71c1c', bold: true, underline: true, lineHeight: 1.4, cover: true
    }] }],
    formValues: {}, metadata: {}
  });
  const editedText = await extractText(edited);
  check('原地編輯文字寫回 PDF', editedText.text.includes('原地編輯後的新段落'));

  console.log('\nv3 核心測試：' + pass + ' 通過，' + fail + ' 失敗');
  process.exit(fail ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
