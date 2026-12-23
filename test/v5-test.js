/* v5 核心測試：文字真改寫（舊字移除）、圖片底層替換、條碼/QR 向量繪入。
   存檔重開驗底層：pdf.js 文字擷取搜不到舊值、圖片 XObject 尺寸已換。 */
const L = require('@cantoo/pdf-lib');
const fontkit = require('@cantoo/fontkit');
const fs = require('fs');
const path = require('path');
const ExportCore = require('../src/export-core.js');
const BarcodeCore = require('../src/barcode.js');
const ContentRewrite = require('../src/content-rewrite.js');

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

  /* #53：編輯區塊被拖移到原文下方後存檔，原文必須真移除（只剩新文字）。
     舊行為只擦區塊目前位置，原文殘留且擷取得到新舊兩份。 */
  const src2 = await L.PDFDocument.create();
  const f2 = await src2.embedFont(L.StandardFonts.HelveticaBold);
  const p2 = src2.addPage([595, 842]);
  p2.drawText('ORIGINAL TITLE V11', { x: 100, y: 700, size: 28, font: f2 });
  p2.drawText('USER MANUAL', { x: 100, y: 660, size: 28, font: f2 });
  p2.drawText('Keep footer', { x: 100, y: 100, size: 12, font: f2 });
  const warn2 = [];
  const out2 = await ExportCore.buildPdf({
    PDFLib: L, fontkit, fontBytes, sources: [await src2.save()],
    pages: [{ src: 0, srcIndex: 0, blank: false, rot: 0, anns: [
      { type: 'textblock', x: 140, y: 585, w: 380, h: 70,
        text: 'EDITED TITLE V11\nUSER MANUAL', size: 20, color: '#000000', cover: true,
        eraseRect: { x: 98, y: 653, w: 400, h: 82 } }
    ] }],
    formValues: {}, metadata: {}, onWarning: (m) => warn2.push(m)
  });
  const doc2 = await pdfjs.getDocument({ data: out2.slice() }).promise;
  const tc2 = await (await doc2.getPage(1)).getTextContent();
  const text2 = tc2.items.map((i) => i.str).join(' ');
  check('#53 拖移後存檔重開原文已移除', !text2.includes('ORIGINAL TITLE'), text2);
  check('#53 新文字只剩一份', (text2.match(/USER MANUAL/g) || []).length === 1, text2);
  check('#53 新文字可擷取且其他內容保留',
    text2.includes('EDITED TITLE') && text2.includes('Keep footer'), text2);
  check('#53 真改寫無警告', warn2.length === 0, warn2.join('|'));

  /* #53：縮放 Tm 下的 Td 位移（手冊類 PDF 常見）原點須含縮放，否則擦不到 */
  const scaled = 'BT /F1 1 Tf 28 0 0 28 100 700 Tm (Line One) Tj 0 -1.4 Td (Line Two) Tj ET';
  const rwScaled = ContentRewrite.rewriteContent(scaled,
    { eraseRects: [{ x: 95, y: 652, w: 300, h: 24 }] });
  check('#53 縮放 Tm+Td 第二行可擦除',
    rwScaled.erasedPerRect[0] === 1 && !rwScaled.content.includes('Line Two') &&
    rwScaled.content.includes('Line One'), rwScaled.content);
  const quote = "BT /F1 12 Tf 14 TL 100 700 Td (Line One) Tj (Line Two) ' ET";
  const rwQuote = ContentRewrite.rewriteContent(quote,
    { eraseRects: [{ x: 95, y: 678, w: 300, h: 16 }] });
  check("#53 ' 運算子下一行原點正確",
    rwQuote.erasedPerRect[0] === 1 && !rwQuote.content.includes('Line Two'), rwQuote.content);

  console.log('\nv5 測試結果：' + pass + '/' + (pass + fail) + ' 通過');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
