/* v2 自動化測試：表單建立/OCR/比對/浮水印/裁切/連結/遮蔽/轉換/批次/分割/加密/簽章/拼版/書籤 */
const fs = require('fs');
const path = require('path');
const PDFLib = require('@cantoo/pdf-lib');
const fontkit = require('@cantoo/fontkit');
const JSZip = require('jszip');
const ExportCore = require('../src/export-core.js');
const Core2 = require('../src/core2.js');

const ROOT = path.join(__dirname, '..');
const fontBytes = fs.readFileSync(path.join(ROOT, 'assets', 'NotoSansTC-Regular.otf'));
let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log('  PASS', name); }
  else { fail++; console.log('  FAIL', name); }
}
async function makeDoc(lines, pages) {
  const doc = await PDFLib.PDFDocument.create();
  const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
  for (let i = 0; i < (pages || 2); i++) {
    const p = doc.addPage([595, 842]);
    lines.forEach((line, li) => p.drawText(line, { x: 60, y: 760 - li * 28, size: 16, font }));
  }
  return doc.save();
}
async function extract(bytes) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: bytes.slice(),
    cMapUrl: path.join(ROOT, 'node_modules/pdfjs-dist/cmaps') + '/', cMapPacked: true }).promise;
  let text = '';
  const pageTexts = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const tc = await (await doc.getPage(i)).getTextContent();
    const t = tc.items.map(it => it.str).join(' ');
    pageTexts.push(t);
    text += t + '\n';
  }
  return { doc, text, pageTexts, numPages: doc.numPages };
}
const basePages = (anns) => [
  { src: 0, srcIndex: 0, blank: false, rot: 0, anns: anns || [] },
  { src: 0, srcIndex: 1, blank: false, rot: 0, anns: [] }
];

(async () => {
  const src = await makeDoc(['Hello World Alpha', 'Second line here', 'Name: ____________'], 2);

  console.log('== 真表單欄位建立 + 重讀填寫 ==');
  const formOut = await ExportCore.buildPdf({
    PDFLib, fontkit, fontBytes, sources: [src], sourceFields: [[]],
    pages: basePages([
      { type: 'formfield', fieldType: 'text', name: '姓名', x: 60, y: 640, w: 220, h: 26, fontSize: 14, required: true },
      { type: 'formfield', fieldType: 'checkbox', name: '同意', x: 60, y: 600, w: 18, h: 18 },
      { type: 'formfield', fieldType: 'dropdown', name: '縣市', x: 60, y: 550, w: 160, h: 26, options: ['台北市', '台中市', '高雄市'] },
      { type: 'formfield', fieldType: 'radiogroup', name: '性別', option: '男', x: 60, y: 510, w: 16, h: 16 },
      { type: 'formfield', fieldType: 'radiogroup', name: '性別', option: '女', x: 120, y: 510, w: 16, h: 16 }
    ]),
    formValues: {}, newFieldValues: { '姓名': '王小明', '同意': true, '縣市': '台中市', '性別': '女' },
    metadata: {}, flattenForms: false
  });
  const fields = await ExportCore.getFormFields(PDFLib, formOut);
  check('建立 4 個欄位（單選成一組）', fields.length === 4);
  check('欄位名稱正確', ['姓名', '同意', '縣市', '性別'].every(n => fields.some(f => f.name === n)));
  const reDoc = await PDFLib.PDFDocument.load(formOut);
  const reForm = reDoc.getForm();
  check('文字欄位值可讀回', reForm.getTextField('姓名').getText() === '王小明');
  check('勾選框已勾', reForm.getCheckBox('同意').isChecked() === true);
  check('下拉選單值正確', (reForm.getDropdown('縣市').getSelected() || [])[0] === '台中市');
  check('單選值正確', reForm.getRadioGroup('性別').getSelected() === '女');
  reForm.getTextField('姓名').setText('李大華');
  const refilled = await reDoc.save();
  const fields2 = await ExportCore.getFormFields(PDFLib, refilled);
  check('欄位可再次填寫', fields2.find(f => f.name === '姓名').value === '李大華');

  console.log('== 浮水印 / 頁首頁尾 / Bates ==');
  const wmOut = await ExportCore.buildPdf({
    PDFLib, fontkit, fontBytes, sources: [src], sourceFields: [[]], pages: basePages([]),
    formValues: {}, metadata: {},
    watermark: { text: '機密文件', size: 54, opacity: 0.18, rotation: 45 },
    headerFooter: { footerCenter: '第 {page} 頁 / 共 {total} 頁', headerLeft: '測試文件', batesPrefix: 'DOC-', pad: 6 }
  });
  const wmEx = await extract(wmOut);
  check('浮水印文字在輸出中', wmEx.text.includes('機密文件'));
  check('頁碼正確', wmEx.pageTexts[0].includes('第 1 頁') && wmEx.pageTexts[1].includes('第 2 頁'));
  check('Bates 編號正確', wmEx.text.includes('DOC-000001') && wmEx.text.includes('DOC-000002'));

  console.log('== 裁切 / 連結 / 書籤 / 附件 ==');
  const linkOut = await ExportCore.buildPdf({
    PDFLib, fontkit, fontBytes, sources: [src], sourceFields: [[]],
    pages: [
      { src: 0, srcIndex: 0, blank: false, rot: 0, crop: { x: 40, y: 40, w: 400, h: 600 }, anns: [
        { type: 'link', x: 60, y: 700, w: 200, h: 24, url: 'https://example.com' },
        { type: 'link', x: 60, y: 660, w: 200, h: 24, targetPage: 1 }
      ] },
      { src: 0, srcIndex: 1, blank: false, rot: 0, anns: [] }
    ],
    formValues: {}, metadata: {},
    bookmarks: [{ title: '第一章', page: 0, depth: 0 }, { title: '第二章', page: 1, depth: 0 }],
    attachments: [{ name: '說明.txt', bytes: new TextEncoder().encode('附件內容') }]
  });
  const linkDoc = await PDFLib.PDFDocument.load(linkOut);
  const crop = linkDoc.getPage(0).getCropBox();
  check('裁切框已套用', Math.round(crop.width) === 400 && Math.round(crop.height) === 600);
  const raw = Buffer.from(linkOut).toString('latin1');
  check('URL 連結註解存在', raw.includes('/URI') && raw.includes('example.com'));
  check('內部連結 Dest 存在', raw.includes('/Dest'));
  const linkEx = await extract(linkOut);
  const outline = await linkEx.doc.getOutline();
  check('書籤大綱寫入（2 個）', outline && outline.length === 2 && outline[0].title === '第一章');
  const atts = await linkEx.doc.getAttachments();
  check('附件已嵌入', atts && Object.values(atts).some(a => a.filename === '說明.txt'));

  console.log('== 遮蔽（圖片頁取代，文字不可擷取）==');
  const png1x1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
  const redactOut = await ExportCore.buildPdf({
    PDFLib, fontkit, fontBytes, sources: [src], sourceFields: [[]],
    pages: [
      { src: -1, srcIndex: -1, blank: false, imageDataUrl: png1x1, w: 595, h: 842, rot: 0, anns: [] },
      { src: 0, srcIndex: 1, blank: false, rot: 0, anns: [] }
    ],
    formValues: {}, metadata: {}
  });
  const redactEx = await extract(redactOut);
  check('遮蔽頁原文不可擷取', !redactEx.pageTexts[0].includes('Hello'));
  check('未遮蔽頁文字保留', redactEx.pageTexts[1].includes('Hello'));

  console.log('== OCR（離線繁中）==');
  const ocr = require('../src/ocr.js');
  const worker = await ocr.createOcrWorker(null);
  const ocrResult = await ocr.recognize(worker, fs.readFileSync(path.join(__dirname, 'fixtures', 'ocr-chinese.png')));
  await worker.terminate();
  const ocrClean = ocrResult.text.replace(/\s/g, '');
  console.log('  OCR 結果:', ocrClean);
  check('OCR 辨識出中文關鍵字', ocrClean.includes('中文') && ocrClean.includes('辨識'));
  check('OCR 有字詞座標', ocrResult.words.length > 5 && ocrResult.words[0].bbox.x1 > 0);
  // OCR 文字層寫入 PDF 後可搜尋
  const ocrWords = ocrResult.words.slice(0, 20).map((w, i) => ({
    text: w.text, x: 60 + (i % 10) * 30, y: 700 - Math.floor(i / 10) * 40, w: 28, h: 24
  }));
  const ocrOut = await ExportCore.buildPdf({
    PDFLib, fontkit, fontBytes, sources: [src], sourceFields: [[]],
    pages: [{ src: 0, srcIndex: 0, blank: false, rot: 0, anns: [], ocrWords },
      { src: 0, srcIndex: 1, blank: false, rot: 0, anns: [] }],
    formValues: {}, metadata: {}
  });
  const ocrEx = await extract(ocrOut);
  check('OCR 文字層可擷取', ocrEx.text.replace(/\s/g, '').includes('中文'));

  console.log('== 文件比對 ==');
  const diff = Core2.compareDocuments(
    ['第一行相同', '舊的第二行', '將被刪除'],
    ['第一行相同', '新的第二行', '新增的一行']);
  check('比對偵測修改', diff.some(d => d.type === 'mod'));
  check('比對偵測差異總數 >=2', diff.length >= 2);
  check('比對報告產生', Core2.diffReportText(diff, 'a.pdf', 'b.pdf').includes('文件比對報告'));
  const report = Core2.diffReportText(diff, 'a.pdf', 'b.pdf');
  check('比對報告含修改標籤', report.includes('【修改】'));
  const addReport = Core2.diffReportText(
    Core2.compareDocuments(['留下'], ['留下', '新增這行']), 'a.pdf', 'b.pdf');
  check('比對報告含新增標籤', addReport.includes('【新增】新增這行'));
  const delReport = Core2.diffReportText(
    Core2.compareDocuments(['留下', '刪掉這行'], ['留下']), 'a.pdf', 'b.pdf');
  check('比對報告含刪除標籤', delReport.includes('【刪除】刪掉這行'));

  console.log('== 搜尋取代邏輯 / 表單辨識 / 測量 ==');
  check('全字搜尋', Core2.findMatches('cat category cat', 'cat', { wholeWord: true }).length === 2);
  check('正則搜尋', Core2.findMatches('abc123 def456', '\\d+', { regex: true }).length === 2);
  check('區分大小寫', Core2.findMatches('Hello hello', 'Hello', { caseSensitive: true }).length === 1);
  const cands = Core2.detectFormCandidates([
    { str: '姓名：____________', transform: [1, 0, 0, 12, 60, 700], width: 220, height: 12 },
    { str: '□ 同意條款', transform: [1, 0, 0, 12, 60, 660], width: 110, height: 12 },
    { str: '電話：', transform: [1, 0, 0, 12, 60, 620], width: 42, height: 12 }
  ], 0);
  check('辨識底線欄位', cands.some(c => c.fieldType === 'text' && c.name.includes('姓名')));
  check('辨識勾選框', cands.some(c => c.fieldType === 'checkbox'));
  check('辨識標籤欄位', cands.some(c => c.name.includes('電話')));
  check('距離測量', Math.abs(Core2.measureDistance([[0, 0], [3, 4]], 2) - 10) < 0.01);
  check('面積測量', Math.abs(Core2.measureArea([[0, 0], [10, 0], [10, 10], [0, 10]], 1) - 100) < 0.01);
  check('頁面範圍解析', JSON.stringify(Core2.parsePageRange('1-3,5', 10)) === '[0,1,2,4]');

  console.log('== 轉換 DOCX/XLSX/PPTX/HTML/CSV/XFDF ==');
  const docx = await Core2.buildDocx(JSZip, ['第一頁標題\n內文段落中文', '第二頁內容'], '測試文件');
  const docxZip = await JSZip.loadAsync(docx);
  const docxXml = await docxZip.file('word/document.xml').async('string');
  check('DOCX 有效且含中文', docxXml.includes('內文段落中文'));
  const xlsx = await Core2.buildXlsx(JSZip, [{ name: '第1頁', rows: [['姓名', '金額'], ['王小明', '1,200']] }]);
  const xlsxZip = await JSZip.loadAsync(xlsx);
  const sheetXml = await xlsxZip.file('xl/worksheets/sheet1.xml').async('string');
  check('XLSX 有效且含資料', sheetXml.includes('王小明') && sheetXml.includes('<v>1200</v>'));
  const plainStyles = await xlsxZip.file('xl/styles.xml').async('string');
  check('純字串 XLSX 樣式保底', /<fonts count="[1-9]/.test(plainStyles) &&
    /<borders count="[1-9]/.test(plainStyles) && /<cellXfs count="[1-9]/.test(plainStyles),
    plainStyles);
  const emptyXlsx = await Core2.buildXlsx(JSZip, [{ name: '空表', rows: [] }]);
  const emptyStyles = await (await JSZip.loadAsync(emptyXlsx))
    .file('xl/styles.xml').async('string');
  check('空工作表 XLSX 樣式保底', /<fonts count="[1-9]/.test(emptyStyles) &&
    /<borders count="[1-9]/.test(emptyStyles) && /<cellXfs count="[1-9]/.test(emptyStyles),
    emptyStyles);
  const pptx = await Core2.buildPptx(JSZip, ['投影片標題\n重點一'], '簡報');
  const pptxZip = await JSZip.loadAsync(pptx);
  check('PPTX 有效', !!(await pptxZip.file('ppt/slides/slide1.xml').async('string')).includes('投影片標題'));
  check('HTML 產生', Core2.pagesToHtml(['內容'], '標題').includes('內容'));
  check('CSV 產生', Core2.rowsToCsv([['a', 'b,c']]).includes('"b,c"'));
  const xfdf = Core2.formDataToXfdf({ '姓名': '王小明' });
  check('XFDF 往返', Core2.parseXfdf(xfdf)['姓名'] === '王小明');
  const rows = Core2.itemsToRows([
    { str: '姓名', transform: [1, 0, 0, 12, 60, 700], width: 30 },
    { str: '金額', transform: [1, 0, 0, 12, 300, 700], width: 30 }
  ]);
  check('表格分欄', rows[0].length === 2);

  console.log('== 批次處理 / 分割 / 拼版 ==');
  const src2 = await makeDoc(['Batch B'], 1);
  for (const [name, bytes] of [['A', src], ['B', src2]]) {
    const out = await ExportCore.batchTransform({
      PDFLib, fontkit, fontBytes, bytes,
      watermark: { text: '批次浮水印', size: 48, opacity: 0.2, rotation: 45 },
      headerFooter: { footerCenter: '第 {page} 頁' }, rotate: 90
    });
    const ex = await extract(out);
    check('批次 ' + name + ' 浮水印+頁碼', ex.text.includes('批次浮水印') && ex.text.includes('第 1 頁'));
    const d = await PDFLib.PDFDocument.load(out);
    check('批次 ' + name + ' 旋轉', d.getPage(0).getRotation().angle === 90);
  }
  const splitOut = await ExportCore.buildPdf({
    PDFLib, fontkit, fontBytes, sources: [src], sourceFields: [[]], pages: basePages([]),
    formValues: {}, metadata: {}, onlyIndices: [1]
  });
  check('分割擷取頁數', (await PDFLib.PDFDocument.load(splitOut)).getPageCount() === 1);
  const nup = await ExportCore.imposePdf({ PDFLib, bytes: src, cols: 2, rows: 1, sheetW: 842, sheetH: 595 });
  check('N-up 拼版頁數', (await PDFLib.PDFDocument.load(nup)).getPageCount() === 1);
  check('小冊子順序', JSON.stringify(ExportCore.bookletOrder(4)) === '[3,0,1,2]');

  console.log('== 加密 / 數位簽章 ==');
  const protect = require('../src/protect.js');
  const enc = await protect.encryptPdf(src, {
    userPassword: 'test1234', ownerPassword: 'owner1234',
    permissions: { print: true, modify: false, copy: false, annotate: false }
  });
  check('加密輸出含 Encrypt', Buffer.from(enc).includes('/Encrypt'));
  const encDoc = await PDFLib.PDFDocument.load(enc, { ignoreEncryption: true });
  check('加密文件標記 isEncrypted', encDoc.isEncrypted === true);
  let wrongRejected = false;
  try { await PDFLib.PDFDocument.load(enc, { password: 'wrong' }); } catch (e) { wrongRejected = true; }
  check('錯誤密碼被拒', wrongRejected);
  const decDoc = await PDFLib.PDFDocument.load(enc, { password: 'test1234' });
  check('正確密碼可開啟', decDoc.getPageCount() === 2);
  const signed = await protect.signPdfBytes(src, { name: 'Wang Test', reason: '核准' });
  check('簽章含 ByteRange', Buffer.from(signed).includes('ByteRange'));
  check('簽章文件可開啟', (await PDFLib.PDFDocument.load(signed)).getPageCount() === 2);

  console.log('== 最佳化 / 清理 ==');
  const opt = await ExportCore.buildPdf({
    PDFLib, fontkit, fontBytes, sources: [src], sourceFields: [[]], pages: basePages([]),
    formValues: {}, metadata: { title: '秘密標題', author: '某人' }, optimize: true
  });
  check('最佳化輸出有效', (await PDFLib.PDFDocument.load(opt)).getPageCount() === 2);
  const sanitized = await ExportCore.buildPdf({
    PDFLib, fontkit, fontBytes, sources: [src], sourceFields: [[]], pages: basePages([]),
    formValues: {}, metadata: { title: '秘密標題' }, sanitize: true
  });
  check('清理後標題為空', !(await PDFLib.PDFDocument.load(sanitized)).getTitle());

  console.log('\nv2 結果: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
