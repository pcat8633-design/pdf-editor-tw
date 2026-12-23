/* 效能/正確性實測（手動）：233 頁 X10 手冊全頁匯出 + 一頁文字真改寫。
   執行：node test/perf-manual-test.js */
const L = require('@cantoo/pdf-lib');
const fontkit = require('@cantoo/fontkit');
const fs = require('fs');
const path = require('path');
const ExportCore = require('../src/export-core.js');

(async () => {
  const manual = process.env.PERF_MANUAL_PDF; if (!manual) { console.log('set PERF_MANUAL_PDF to a large PDF'); return; }
  const bytes = fs.readFileSync(manual);
  const src = await L.PDFDocument.load(bytes, { ignoreEncryption: true });
  const total = src.getPageCount();
  console.log('手冊頁數', total, '大小 MB', (bytes.length / 1048576).toFixed(1));
  const fontBytes = fs.readFileSync(path.join(__dirname, '../assets/NotoSansTC-Regular.otf'));
  const pages = Array.from({ length: total }, (_, i) => ({
    src: 0, srcIndex: i, blank: false, rot: 0,
    anns: i === 10 ? [{ type: 'textblock', x: 40, y: 700, w: 500, h: 60,
      text: '效能測試改寫區塊', size: 16, color: '#000000', cover: true }] : []
  }));
  const t0 = Date.now();
  const warnings = [];
  const out = await ExportCore.buildPdf({
    PDFLib: L, fontkit, fontBytes, sources: [bytes], pages,
    formValues: {}, metadata: {}, flattenForms: true,
    onWarning: (m) => warnings.push(m)
  });
  console.log('全頁匯出耗時 ms', Date.now() - t0, '輸出 MB', (out.length / 1048576).toFixed(1),
    '警告', warnings.length);
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: out.slice() }).promise;
  console.log('重開頁數', doc.numPages);
  const page = await doc.getPage(11);
  const tc = await page.getTextContent();
  const text = tc.items.map((i) => i.str).join(' ');
  console.log('改寫區塊新字存在', text.includes('效能測試改寫區塊'));
})().catch((e) => { console.error(e); process.exit(1); });
