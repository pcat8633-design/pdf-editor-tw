/* 壓平測試（#243）：來源註解／圖章／表單 widget 外觀畫進頁面，
   壓平後重開無 /Annots、無 AcroForm，外觀與表單值仍在。 */
const L = require('@cantoo/pdf-lib');
const fontkit = require('@cantoo/fontkit');
const fs = require('fs');
const path = require('path');
const ExportCore = require('../src/export-core.js');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name + (detail ? ' — ' + detail : '')); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}

(async () => {
  const src = await L.PDFDocument.create();
  const f = await src.embedFont(L.StandardFonts.Helvetica);
  const page = src.addPage([595, 842]);
  page.drawText('Flatten source page', { x: 60, y: 780, size: 16, font: f });

  // 真表單欄位（有 widget 外觀）
  const form = src.getForm();
  const tf = form.createTextField('applicant');
  tf.setText('OriginalValue');
  tf.addToPage(page, { x: 60, y: 700, width: 220, height: 24, font: f });
  const cb = form.createCheckBox('agree');
  cb.check();
  cb.addToPage(page, { x: 60, y: 660, width: 20, height: 20 });

  // 圖章註解（自帶 /AP 外觀串流：紅框＋文字）
  const ctx = src.context;
  const apStream = ctx.flateStream(
    'q 1 0 0 RG 2 w 1 1 118 38 re S BT /Helv 14 Tf 1 0 0 rg 10 14 Td (APPROVED) Tj ET Q',
    { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 120, 40],
      Resources: { Font: { Helv: f.ref } } });
  const stamp = ctx.obj({
    Type: 'Annot', Subtype: 'Stamp', Rect: [300, 680, 420, 720],
    Contents: L.PDFString.of('approved stamp'),
    AP: { N: ctx.register(apStream) }
  });
  // 無外觀的 FreeText 註解（應近似繪出＋警告）
  const freetext = ctx.obj({
    Type: 'Annot', Subtype: 'FreeText', Rect: [60, 560, 320, 600],
    Contents: L.PDFHexString.fromText('NoAppearanceNote')
  });
  // 連結註解（壓平應移除）
  const link = ctx.obj({
    Type: 'Annot', Subtype: 'Link', Rect: [60, 520, 200, 540], Border: [0, 0, 0],
    A: { Type: 'Action', S: 'URI', URI: L.PDFString.of('https://example.com') }
  });
  const annots = page.node.lookup(L.PDFName.of('Annots'));
  annots.push(ctx.register(stamp));
  annots.push(ctx.register(freetext));
  annots.push(ctx.register(link));
  const srcBytes = await src.save();

  const fontBytes = fs.readFileSync(path.join(__dirname, '../assets/NotoSansTC-Regular.otf'));
  const fields = await ExportCore.getFormFields(L, srcBytes);
  check('來源表單欄位讀得到', fields.length === 2, fields.map((x) => x.name).join(','));

  async function build(extra) {
    const warnings = [];
    const bytes = await ExportCore.buildPdf(Object.assign({
      PDFLib: L, fontkit, fontBytes, sources: [srcBytes], sourceFields: [fields],
      pages: [{ src: 0, srcIndex: 0, blank: false, rot: 0, anns: [
        { type: 'stamp', x: 380, y: 560, w: 140, h: 50, text: '已核准', color: '#c62828', size: 20 },
        { type: 'link', x: 60, y: 480, w: 140, h: 20, url: 'https://example.org' }
      ] }],
      formValues: {}, metadata: {}, flattenAll: true,
      onWarning: (m) => warnings.push(m)
    }, extra || {}));
    return { bytes, warnings };
  }

  const { bytes: out, warnings } = await build();
  check('無外觀註解有警告', warnings.some((w) => w.includes('近似')), warnings.join('|'));

  const d2 = await L.PDFDocument.load(out);
  const p2 = d2.getPage(0);
  check('壓平後無 Annots', !p2.node.get(L.PDFName.of('Annots')));
  check('壓平後無 AcroForm', !d2.catalog.get(L.PDFName.of('AcroForm')));
  check('壓平後表單欄位數為 0', d2.getForm().getFields().length === 0);

  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: out.slice() }).promise;
  const pg = await doc.getPage(1);
  const text = (await pg.getTextContent()).items.map((i) => i.str).join(' ');
  check('圖章外觀文字還在頁面上', text.includes('APPROVED'), text);
  check('表單原值還在頁面上', text.includes('OriginalValue'), text);
  check('無外觀註解文字近似繪出', text.includes('NoAppearanceNote'), text);
  check('本程式圖章還在頁面上', text.includes('已核准'), text);
  const annList = await pg.getAnnotations();
  check('pdf.js 讀不到任何註解', annList.length === 0, 'count=' + annList.length);

  // 使用者改過表單值：畫新值、不畫舊外觀
  const { bytes: out2 } = await build({ formValues: { 0: { applicant: 'ChangedValue' } } });
  const doc2 = await pdfjs.getDocument({ data: out2.slice() }).promise;
  const text2 = (await (await doc2.getPage(1)).getTextContent()).items.map((i) => i.str).join(' ');
  check('改過的表單值畫上頁面', text2.includes('ChangedValue'), text2);
  check('舊表單值不殘留', !text2.includes('OriginalValue'), text2);

  // 對照組：不壓平時來源註解仍在（證明測試真的量到壓平效果）
  const warnings3 = [];
  const out3 = await ExportCore.buildPdf({
    PDFLib: L, fontkit, fontBytes, sources: [srcBytes], sourceFields: [fields],
    pages: [{ src: 0, srcIndex: 0, blank: false, rot: 0, anns: [] }],
    formValues: {}, metadata: {}, flattenForms: false,
    onWarning: (m) => warnings3.push(m)
  });
  const d3 = await L.PDFDocument.load(out3);
  check('對照組未壓平仍有 Annots', !!d3.getPage(0).node.get(L.PDFName.of('Annots')));

  // #243 wang：壓平不強制存檔——套用到目前文件、不跳存檔視窗、Ctrl+Z 可復原
  const appJs = fs.readFileSync(path.join(__dirname, '../src/renderer/app.js'), 'utf8');
  const flatStart = appJs.indexOf('flattenAll: async () => {');
  const flatEnd = appJs.indexOf('\n});', flatStart);
  const flatBody = appJs.slice(flatStart, flatEnd);
  check('壓平動作存在', flatStart >= 0 && flatEnd > flatStart);
  check('壓平不呼叫 saveAs（不強制存檔）', !/saveAs\s*\(/.test(flatBody));
  check('壓平不呼叫 savePdf（不跳存檔視窗）', !/savePdf\s*\(/.test(flatBody));
  check('壓平套用到目前文件（換來源）', /sources = \[src\]/.test(flatBody));
  check('壓平前先進歷史（Ctrl+Z 復原）',
    flatBody.indexOf('pushHistory()') >= 0 &&
    flatBody.indexOf('pushHistory()') < flatBody.indexOf('sources = [src]'));
  check('壓平後清掉已烘進頁面的浮水印/頁首頁尾/附件',
    /watermark: null, headerFooter: null, attachments: \[\]/.test(flatBody));
  check('歷史項目記住 sources 參照（復原來源）',
    /function historyEntry\(\) \{ return \{ json: snapshot\(\), sources: sources\.slice\(\) \}; \}/.test(appJs));
  check('restore 還原 sources', /if \(Array\.isArray\(entry\.sources\)\) sources = entry\.sources\.slice\(\);/.test(appJs));
  check('undo/redo 用 historyEntry', /redoStack\.push\(historyEntry\(\)\)/.test(appJs) &&
    /undoStack\.push\(historyEntry\(\)\)/.test(appJs));

  console.log(`\nflatten-test: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
