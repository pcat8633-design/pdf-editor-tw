/* 自動化匯出測試：用與 App 相同的 export-core 路徑驗證註解/表單/頁面操作 */
const fs = require('fs');
const path = require('path');
const PDFLib = require('@cantoo/pdf-lib');
const fontkit = require('@cantoo/fontkit');
const ExportCore = require('../src/export-core.js');

const ROOT = path.join(__dirname, '..');
const fontBytes = fs.readFileSync(path.join(ROOT, 'assets', 'NotoSansTC-Regular.otf'));
let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log('  PASS', name); }
  else { fail++; console.log('  FAIL', name); }
}

async function makeSample(withForm) {
  const doc = await PDFLib.PDFDocument.create();
  const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
  for (let i = 0; i < 3; i++) {
    const p = doc.addPage([595, 842]);
    p.drawText('Sample page ' + (i + 1) + ' Hello PDF', { x: 60, y: 760, size: 20, font });
  }
  if (withForm) {
    const form = doc.getForm();
    const tf = form.createTextField('姓名');
    tf.addToPage(doc.getPage(0), { x: 60, y: 680, width: 220, height: 26 });
    const cb = form.createCheckBox('同意');
    cb.addToPage(doc.getPage(0), { x: 60, y: 640, width: 20, height: 20 });
  }
  doc.setTitle('Sample');
  return doc.save();
}

async function extractText(bytes) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  let all = '';
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    all += tc.items.map(it => it.str).join(' ') + '\n';
  }
  return { numPages: doc.numPages, text: all, doc };
}

(async () => {
  console.log('== 建立範例 PDF（含表單）==');
  const srcA = await makeSample(true);
  const srcB = await makeSample(false);
  const fieldsA = await ExportCore.getFormFields(PDFLib, srcA);
  check('偵測到 2 個表單欄位', fieldsA.length === 2);
  check('欄位名稱正確', fieldsA.map(f => f.name).join(',') === '姓名,同意');
  check('欄位 widget 頁碼正確', fieldsA.every(f => f.widgets.length && f.widgets[0].pageIndex === 0));

  const png1x1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
  const pages = [
    { src: 0, srcIndex: 0, blank: false, rot: 0, anns: [
      { type: 'text', text: '繁體中文文字框測試', x: 60, yTop: 720, w: 320, size: 18, color: '#c62828' },
      { type: 'highlight', x: 55, y: 752, w: 260, h: 26, color: '#ffee58' },
      { type: 'freehand', points: [[60, 600], [120, 640], [180, 600], [240, 640]], color: '#1565c0', lineWidth: 3 },
      { type: 'cover', x: 58, y: 556, w: 240, h: 30, text: '覆蓋改字後的新文字', size: 16, color: '#000000' },
      { type: 'stamp', text: '已核准', x: 380, y: 700, w: 150, h: 56, size: 20, color: '#d32f2f' },
      { type: 'note', text: '便利貼備註內容', x: 380, y: 560, w: 175, h: 100, size: 12, color: '#d9b310' },
      { type: 'arrow', points: [[60, 500], [220, 460]], color: '#2e7d32', lineWidth: 2 },
      { type: 'rect', x: 300, y: 440, w: 160, h: 80, color: '#6a1b9a', lineWidth: 2 },
      { type: 'signature', dataUrl: png1x1, x: 380, y: 300, w: 160, h: 70 }
    ]},
    { src: 0, srcIndex: 1, blank: false, rot: 90, anns: [
      { type: 'text', text: '旋轉頁上的文字', x: 60, yTop: 720, w: 300, size: 16, color: '#000000' }
    ]},
    { src: -1, srcIndex: -1, blank: true, w: 595, h: 842, rot: 0, anns: [
      { type: 'text', text: '插入的空白頁', x: 60, yTop: 780, w: 300, size: 20, color: '#000000' }
    ]},
    // 第 3 頁（srcIndex 2）被刪除，不放進來；改放合併進來的 B 文件第 1 頁
    { src: 1, srcIndex: 0, blank: false, rot: 0, anns: [] }
  ];

  console.log('== 匯出（註解+表單+旋轉+空白頁+合併+刪頁）==');
  const out = await ExportCore.buildPdf({
    PDFLib, fontkit, fontBytes,
    sources: [srcA, srcB],
    sourceFields: [fieldsA, []],
    pages,
    formValues: { 0: { '姓名': '王小明', '同意': true } },
    metadata: { title: '測試文件標題', author: 'wang' }
  });
  check('輸出 PDF 非空', out.length > 5000);
  const reloaded = await PDFLib.PDFDocument.load(out);
  check('頁數 = 4（刪1+空白1+合併1）', reloaded.getPageCount() === 4);
  check('第2頁旋轉 90 度', reloaded.getPage(1).getRotation().angle === 90);
  check('標題 metadata 正確', reloaded.getTitle() === '測試文件標題');
  check('作者 metadata 正確', reloaded.getAuthor() === 'wang');

  const ex = await extractText(out);
  check('pdfjs 可開啟輸出', ex.numPages === 4);
  check('中文文字框可擷取', ex.text.includes('繁體中文文字框測試'));
  check('覆蓋改字文字可擷取', ex.text.includes('覆蓋改字後的新文字'));
  check('圖章文字可擷取', ex.text.includes('已核准'));
  check('便利貼文字可擷取', ex.text.includes('便利貼備註內容'));
  check('表單填寫值可擷取', ex.text.includes('王小明'));
  check('空白頁文字可擷取', ex.text.includes('插入的空白頁'));
  check('原始文字保留', ex.text.includes('Sample page 1'));

  console.log('== 擷取頁面範圍 ==');
  const sub = await ExportCore.buildPdf({
    PDFLib, fontkit, fontBytes, sources: [srcA, srcB], sourceFields: [fieldsA, []],
    pages, formValues: {}, metadata: {}, onlyIndices: [1, 2]
  });
  const subDoc = await PDFLib.PDFDocument.load(sub);
  check('擷取後頁數 = 2', subDoc.getPageCount() === 2);

  console.log('== 真實手冊（X2D 88頁）書籤/文字解析 ==');
  const manualPath = process.env.MANUAL_PDF || ''; // optional: set MANUAL_PDF to a large real-world PDF
  if (fs.existsSync(manualPath)) {
    const bytes = new Uint8Array(fs.readFileSync(manualPath));
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const doc = await pdfjs.getDocument({
      data: bytes.slice(),
      cMapUrl: path.join(ROOT, 'node_modules/pdfjs-dist/cmaps') + '/',
      cMapPacked: true
    }).promise;
    check('手冊頁數 = 88', doc.numPages === 88);
    const outline = await doc.getOutline();
    const countOutline = items => (items || []).reduce((n, it) => n + 1 + countOutline(it.items), 0);
    console.log('  書籤總數:', countOutline(outline));
    check('手冊有書籤', countOutline(outline) > 10);
    const p5 = await doc.getPage(5);
    const tc = await p5.getTextContent();
    check('手冊第5頁可擷取文字', tc.items.length > 0);
  } else {
    console.log('  （找不到手冊，略過）');
  }

  console.log('\n結果: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
