/* v5 核心測試：文字真改寫（舊字移除）、圖片底層替換、條碼/QR 向量繪入。
   存檔重開驗底層：pdf.js 文字擷取搜不到舊值、圖片 XObject 尺寸已換。 */
const L = require('@cantoo/pdf-lib');
const fontkit = require('@cantoo/fontkit');
const fs = require('fs');
const path = require('path');
const ExportCore = require('../src/export-core.js');
const BarcodeCore = require('../src/barcode.js');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name + (detail ? ' — ' + detail : '')); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}

(async () => {
  // 條碼編碼單元
  check('Code128 模組數', BarcodeCore.encode('code128', 'ABC-123').modules.length === 112);
  check('EAN-13 檢查碼', BarcodeCore.encode('ean13', '590123412345').text === '5901234123457');
  check('QR 矩陣', BarcodeCore.encode('qr', 'https://example.com 繁中').rows.length >= 21);

  const src = await L.PDFDocument.create();
  const f = await src.embedFont(L.StandardFonts.Helvetica);
  const p = src.addPage([595, 842]);
  p.drawText('Amount 12,345 TWD secret', { x: 60, y: 700, size: 16, font: f });
  p.drawText('Keep this line', { x: 60, y: 660, size: 16, font: f });
  const png = fs.readFileSync(path.join(__dirname, 'fixtures/ocr-chinese.png'));
  const img = await src.embedPng(png);
  p.drawImage(img, { x: 60, y: 400, width: 200, height: 67 });
  const srcBytes = await src.save();
  const fontBytes = fs.readFileSync(path.join(__dirname, '../assets/NotoSansTC-Regular.otf'));
  const redPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
  const warnings = [];
  const out = await ExportCore.buildPdf({
    PDFLib: L, fontkit, fontBytes, sources: [srcBytes],
    pages: [{ src: 0, srcIndex: 0, blank: false, rot: 0, anns: [
      { type: 'textblock', x: 58, y: 692, w: 320, h: 28, text: 'Amount 99,999 TWD', size: 16, color: '#000000', cover: true },
      { type: 'cover', x: 58, y: 652, w: 200, h: 24, text: 'Replaced line', size: 16, color: '#000000',
        eraseRect: { x: 58, y: 652, w: 200, h: 24 } },
      { type: 'imageedit', x: 300, y: 500, w: 100, h: 100, orig: { x: 60, y: 400, w: 200, h: 67 }, dataUrl: redPng },
      { type: 'barcode', format: 'qr', text: 'https://example.com', x: 60, y: 200, w: 120, h: 120 },
      { type: 'barcode', format: 'code128', text: 'ABC-123', x: 220, y: 200, w: 220, h: 70 },
      { type: 'barcode', format: 'ean13', text: '590123412345', x: 60, y: 100, w: 220, h: 70 }
    ] }],
    formValues: {}, metadata: {}, flattenForms: true,
    onWarning: (m) => warnings.push(m)
  });
  check('真改寫無警告', warnings.length === 0, warnings.join('|'));

  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: out.slice() }).promise;
  const page = await doc.getPage(1);
  const tc = await page.getTextContent();
  const text = tc.items.map((i) => i.str).join(' ');
  check('舊金額搜不到', !text.includes('12,345'), text);
  check('舊 secret 搜不到', !text.includes('secret'));
  check('新金額可搜尋', text.includes('99,999'));
  check('取代行舊字移除', !text.includes('Keep this line') && text.includes('Replaced line'));
  check('EAN 標籤文字', text.includes('5901234123457'));

  const ops = await page.getOperatorList();
  const imgOps = ops.fnArray.filter((fn) => fn === pdfjs.OPS.paintImageXObject).length;
  check('圖片繪製運算子存在', imgOps >= 1, 'ops=' + imgOps);

  const d2 = await L.PDFDocument.load(out);
  const pg = d2.getPage(0);
  const xo = pg.node.Resources().lookup(L.PDFName.of('XObject'));
  const dims = [];
  xo.entries().forEach(([k, v]) => {
    const st = d2.context.lookup(v);
    if (st && st.dict) {
      const w = st.dict.get(L.PDFName.of('Width'));
      const h = st.dict.get(L.PDFName.of('Height'));
      if (w) dims.push([k.toString(), +w.toString(), h ? +h.toString() : 0]);
    }
  });
  check('舊圖 XObject 已被新圖取代（1x1）',
    dims.length > 0 && dims.every((d) => d[1] === 1 && d[2] === 1), JSON.stringify(dims));
  check('原始位元組無舊金額 hex', !Buffer.from(out).includes(Buffer.from('31322C333435')));

  console.log('\nv5 測試結果：' + pass + '/' + (pass + fail) + ' 通過');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
