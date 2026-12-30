/* PR #427 修復 B 回歸測試：增量儲存靜默遺失閘門 + 解密結構保留／失敗提示。
   1. 填表單／改書籤／浮水印／頁首頁尾／附件／OCR／圖章等降級類型
      → canIncrementalSave 擋下並誠實提示改一般另存（不得靜默遺失）。
   2. 刪／改檔案既有註解（快照比對、_existing 標記）→ 擋下
      （放行會復活／變兩份）。
   3. 只加新註解 → 增量成功、原檔前綴位元組不變、重開註解在、
      既有註解只保留一份。
   4. 解密另存：書籤／表單／附件／XMP／圖層／頁面標籤保留並回報，
      未保留項目明說；錯密碼友善中文錯誤；僅權限密碼可解密。
   5. 簽署加密文件不得靜默降級：簽完仍加密、簽章在。 */
'use strict';
const fs = require('fs');
const path = require('path');
const PDFLib = require('@cantoo/pdf-lib');
const Inc = require('../src/incremental-save-core.js');
const Dec = require('../src/decrypt-core.js');
const Protect = require('../src/protect.js');

let pass = 0, fail = 0;
const check = (name, ok, detail) => {
  if (ok) { pass++; console.log('PASS ' + name + (detail ? ' — ' + detail : '')); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
};
const prefixEqual = (a, b) => b.length >= a.length && a.every((v, i) => v === b[i]);

async function makeRichPdf() {
  const { PDFDocument, PDFName, PDFString, StandardFonts } = PDFLib;
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p1 = doc.addPage([612, 792]);
  p1.drawText('Rich Page One', { x: 60, y: 720, size: 16, font });
  const p2 = doc.addPage([612, 792]);
  p2.drawText('Rich Page Two', { x: 60, y: 720, size: 16, font });
  doc.setTitle('Rich Title'); doc.setAuthor('Rich Author');
  const form = doc.getForm();
  const tf = form.createTextField('applicant.name');
  tf.setText('Wang Test');
  tf.addToPage(p1, { x: 60, y: 640, width: 200, height: 24, font });
  const cb = form.createCheckBox('agree');
  cb.check();
  cb.addToPage(p1, { x: 60, y: 600, width: 18, height: 18 });
  await doc.attach(new TextEncoder().encode('attachment-content-123'), 'note.txt',
    { mimeType: 'text/plain', description: 'test att' });
  const ctx = doc.context;
  const outlinesRef = ctx.nextRef();
  const item1Ref = ctx.nextRef(), item2Ref = ctx.nextRef();
  ctx.assign(item1Ref, ctx.obj({ Title: PDFString.of('Chapter 1'), Parent: outlinesRef,
    Next: item2Ref, Dest: ctx.obj([p1.ref, PDFName.of('XYZ'), null, 792, null]) }));
  ctx.assign(item2Ref, ctx.obj({ Title: PDFString.of('Chapter 2'), Parent: outlinesRef,
    Prev: item1Ref, Dest: ctx.obj([p2.ref, PDFName.of('XYZ'), null, 792, null]) }));
  ctx.assign(outlinesRef, ctx.obj({ Type: 'Outlines', First: item1Ref, Last: item2Ref, Count: 2 }));
  doc.catalog.set(PDFName.of('Outlines'), outlinesRef);
  doc.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
  doc.catalog.set(PDFName.of('PageLabels'),
    ctx.obj({ Nums: [0, { S: 'D', P: PDFString.of('A-') }, 1, { S: 'r' }] }));
  const xmp = ctx.flateStream(
    '<?xpacket begin="\ufeff"?><x:xmpmeta xmlns:x="adobe:ns:meta/">' +
    '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
    '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">' +
    '<dc:title><rdf:Alt><rdf:li xml:lang="x-default">XMP Title</rdf:li></rdf:Alt></dc:title>' +
    '</rdf:Description></rdf:RDF></x:xmpmeta>',
    { Type: 'Metadata', Subtype: 'XML' });
  doc.catalog.set(PDFName.of('Metadata'), ctx.register(xmp));
  const ocgRef = ctx.register(ctx.obj({ Type: 'OCG', Name: PDFString.of('Layer1') }));
  doc.catalog.set(PDFName.of('OCProperties'),
    ctx.obj({ OCGs: [ocgRef], D: { BaseState: 'ON', ON: [ocgRef], Order: [ocgRef] } }));
  /* 檔案既有註解（便籤） */
  const annotRef = ctx.register(ctx.obj({
    Type: 'Annot', Subtype: 'Text', Rect: [500, 700, 524, 724],
    Contents: PDFString.of('existing note'), Open: false
  }));
  p1.node.set(PDFName.of('Annots'), ctx.obj([annotRef]));
  return doc.save({ useObjectStreams: false });
}

(async () => {
  const baseBytes = await makeRichPdf();
  const baseState = (over) => Object.assign({
    sources: [{ bytes: baseBytes, pageCount: 2 }],
    pages: [
      { src: 0, srcIndex: 0, anns: [] },
      { src: 0, srcIndex: 1, anns: [] }
    ],
    origPageCount: 2,
    formValues: { 0: { 'applicant.name': 'Wang Test', agree: true } },
    origFormValues: { 0: { 'applicant.name': 'Wang Test', agree: true } },
    extras: { watermark: null, headerFooter: null, bookmarks: [{ title: 'Chapter 1', page: 0, depth: 0 }],
      attachments: [], newFieldValues: {}, ocrText: {} },
    origBookmarks: [{ title: 'Chapter 1', page: 0, depth: 0 }],
    metadata: { title: 'Rich Title', author: 'Rich Author' },
    origMetadata: { title: 'Rich Title', author: 'Rich Author' },
    origAnnots: []
  }, over || {});
  const blocked = (name, state, kw) => {
    const r = Inc.canIncrementalSave(state);
    check(name, !r.ok && /一般另存/.test(r.reason) && (!kw || r.reason.includes(kw)), r.reason);
  };

  /* --- 增量閘門：無變更／只加新註解放行 --- */
  check('閘門：無文件層變更放行', Inc.canIncrementalSave(baseState()).ok === true);
  check('閘門：只加新便籤放行', Inc.canIncrementalSave(baseState({
    pages: [{ src: 0, srcIndex: 0, anns: [{ id: 1, type: 'note', x: 80, y: 650, text: '新批註' }] },
            { src: 0, srcIndex: 1, anns: [] }]
  })).ok === true);

  /* --- 增量閘門：靜默遺失項目擋下 --- */
  blocked('閘門：填表單擋下', baseState({
    formValues: { 0: { 'applicant.name': '改過的名字', agree: true } } }), '表單');
  blocked('閘門：清空表單欄位擋下', baseState({
    formValues: { 0: { 'applicant.name': '', agree: true } } }), '表單');
  blocked('閘門：改書籤擋下', baseState({
    extras: { bookmarks: [{ title: '改名書籤', page: 0, depth: 0 }], attachments: [], newFieldValues: {}, ocrText: {} } }), '書籤');
  blocked('閘門：刪書籤擋下', baseState({
    extras: { bookmarks: [], attachments: [], newFieldValues: {}, ocrText: {} } }), '書籤');
  blocked('閘門：浮水印擋下', baseState({
    extras: { watermark: { text: '機密' }, bookmarks: [{ title: 'Chapter 1', page: 0, depth: 0 }], attachments: [], newFieldValues: {}, ocrText: {} } }), '浮水印');
  blocked('閘門：頁首頁尾擋下', baseState({
    extras: { headerFooter: { header: '頁首' }, bookmarks: [{ title: 'Chapter 1', page: 0, depth: 0 }], attachments: [], newFieldValues: {}, ocrText: {} } }), '頁首');
  blocked('閘門：新增附件擋下', baseState({
    extras: { bookmarks: [{ title: 'Chapter 1', page: 0, depth: 0 }], attachments: [{ name: 'a.txt', bytes: new Uint8Array([1]) }], newFieldValues: {}, ocrText: {} } }), '附件');
  blocked('閘門：OCR 文字擋下', baseState({
    extras: { bookmarks: [{ title: 'Chapter 1', page: 0, depth: 0 }], attachments: [], newFieldValues: {}, ocrText: { 0: '辨識文字' } } }), 'OCR');
  blocked('閘門：頁面 OCR 文字層擋下', baseState({
    pages: [{ src: 0, srcIndex: 0, anns: [], ocrWords: [{ text: '字', x: 1, y: 1, w: 5, h: 5 }] },
            { src: 0, srcIndex: 1, anns: [] }] }), 'OCR');
  blocked('閘門：文件資訊清空擋下', baseState({
    metadata: { title: '', author: 'Rich Author' } }), '清空');
  blocked('閘門：頁面尺寸變更擋下', baseState({
    pages: [{ src: 0, srcIndex: 0, anns: [], targetSize: { w: 300, h: 400 } },
            { src: 0, srcIndex: 1, anns: [] }] }));

  /* 降級類型不得靜默變 FreeText */
  for (const t of ['stamp', 'placeholder', 'proof', 'formfield', 'table', 'callout']) {
    blocked('閘門：' + t + ' 擋下不降級', baseState({
      pages: [{ src: 0, srcIndex: 0, anns: [{ id: 2, type: t, x: 10, y: 10, w: 100, h: 40, text: 'x', points: [[10, 10]] }] },
              { src: 0, srcIndex: 1, anns: [] }] }));
  }
  blocked('閘門：覆蓋改字 textblock 擋下', baseState({
    pages: [{ src: 0, srcIndex: 0, anns: [{ id: 3, type: 'textblock', cover: true, x: 10, y: 10, text: '新字' }] },
            { src: 0, srcIndex: 1, anns: [] }] }));
  blocked('閘門：跳頁連結擋下', baseState({
    pages: [{ src: 0, srcIndex: 0, anns: [{ id: 4, type: 'link', x: 10, y: 10, w: 50, h: 12, targetPage: 1 }] },
            { src: 0, srcIndex: 1, anns: [] }] }));

  /* 既有註解刪／改 */
  const existingPages = [
    { src: 0, srcIndex: 0, anns: [{ id: 99, type: 'note', x: 500, y: 700, text: 'existing note' }] },
    { src: 0, srcIndex: 1, anns: [] }
  ];
  const snap = Inc.annotSnapshot(existingPages);
  blocked('閘門：刪既有註解擋下（快照比對）', baseState({ origAnnots: snap }), '刪除');
  blocked('閘門：改既有註解擋下（快照比對）', baseState({
    origAnnots: snap,
    pages: [{ src: 0, srcIndex: 0, anns: [{ id: 99, type: 'note', x: 500, y: 700, text: '改過' }] },
            { src: 0, srcIndex: 1, anns: [] }] }), '修改');
  check('閘門：既有註解未動放行', Inc.canIncrementalSave(baseState({
    origAnnots: snap, pages: existingPages })).ok === true);
  blocked('閘門：_existing 標記註解擋下', baseState({
    pages: [{ src: 0, srcIndex: 0, anns: [{ id: 5, type: 'note', _existing: true, x: 1, y: 1, text: '舊' }] },
            { src: 0, srcIndex: 1, anns: [] }] }), '既有註解');

  /* --- 只加新註解：增量寫出正確 --- */
  const inc = await Inc.buildIncrementalPdf({
    PDFLib, origBytes: baseBytes,
    pages: [{ anns: [{ type: 'note', x: 80, y: 650, w: 24, h: 24, text: '新增批註' },
                      { type: 'cloud', x: 100, y: 500, w: 120, h: 60, color: '#d32f2f', lineWidth: 2 }] },
            { anns: [] }],
    metadata: { title: 'Rich Title', author: 'Rich Author' }
  });
  check('增量：原檔前綴位元組不變', prefixEqual(baseBytes, inc.bytes),
    `orig=${baseBytes.length} out=${inc.bytes.length}`);
  const reInc = await PDFLib.PDFDocument.load(inc.bytes);
  const annots = reInc.context.lookup(reInc.getPage(0).node.get(PDFLib.PDFName.of('Annots')));
  check('增量：重開註解 = 既有 1 + 新增 2（既有不重複）',
    annots && annots.asArray().length === 3, annots && String(annots.asArray().length));
  check('增量：雲朵註解寫出 /BE 雲朵邊框',
    Buffer.from(inc.bytes.slice(baseBytes.length)).toString('latin1').includes('/BE << /S /C'));
  let stampThrew = false;
  try {
    await Inc.buildIncrementalPdf({ PDFLib, origBytes: baseBytes,
      pages: [{ anns: [{ type: 'stamp', x: 10, y: 10, text: '核准' }] }, { anns: [] }] });
  } catch (e) { stampThrew = /一般另存/.test(e.message); }
  check('增量：寫出層拒絕圖章降級（繞過閘門也擋）', stampThrew);

  /* --- 解密：結構保留 + 回報 --- */
  const encBytes = await Protect.encryptPdf(baseBytes,
    { userPassword: 'open123', ownerPassword: 'owner456',
      permissions: { print: true, modify: false, copy: false, annotate: true } });
  const dec = await Dec.decryptPdfBytes(PDFLib, encBytes, 'open123');
  const reDec = await PDFLib.PDFDocument.load(dec.bytes);
  const catKeys = ['Outlines', 'AcroForm', 'Names', 'Metadata', 'OCProperties', 'PageLabels']
    .filter(k => reDec.catalog.get(PDFLib.PDFName.of(k)));
  check('解密：未加密且頁數一致', !reDec.isEncrypted && reDec.getPageCount() === 2);
  check('解密：書籤／表單／附件／XMP／圖層／頁面標籤結構保留',
    catKeys.length === 6, catKeys.join(','));
  const fields = reDec.getForm().getFields()
    .map(f => f.getName() + '=' + (f.getText ? f.getText() : f.isChecked()));
  check('解密：表單欄位與值保留', fields.includes('applicant.name=Wang Test') && fields.includes('agree=true'),
    fields.join(' '));
  const atts = reDec.getAttachments();
  check('解密：附件內容保留',
    atts.length === 1 && Buffer.from(Object.values(atts[0].data)).toString() === 'attachment-content-123');
  const outlines = reDec.context.lookup(reDec.catalog.get(PDFLib.PDFName.of('Outlines')));
  const first = reDec.context.lookup(outlines.get(PDFLib.PDFName.of('First')));
  const dest = reDec.context.lookup(first.get(PDFLib.PDFName.of('Dest')));
  check('解密：書籤目的地指向新文件正確頁面',
    dest.asArray()[0].toString() === reDec.getPage(0).ref.toString(),
    dest.asArray()[0].toString() + ' vs ' + reDec.getPage(0).ref.toString());
  const metaStream = reDec.context.lookup(reDec.catalog.get(PDFLib.PDFName.of('Metadata')));
  check('解密：XMP 內容保留',
    Buffer.from(PDFLib.decodePDFRawStream(metaStream).decode()).toString('utf8').includes('XMP Title'));
  check('解密：回報保留清單且未保留明說',
    dec.preserved.some(x => x.includes('書籤')) && dec.preserved.some(x => x.includes('表單')) &&
    Array.isArray(dec.lost),
    'preserved=' + dec.preserved.join('、') + ' lost=' + (dec.lost.join('、') || '(無)'));

  let wrongMsg = '';
  try { await Dec.decryptPdfBytes(PDFLib, encBytes, 'wrong'); } catch (e) { wrongMsg = e.message; }
  check('解密：錯密碼友善中文錯誤', wrongMsg === Dec.FRIENDLY_ERROR, wrongMsg);

  const permBytes = await Protect.encryptPdf(baseBytes,
    { userPassword: '', ownerPassword: 'owner456',
      permissions: { print: false, modify: false, copy: false, annotate: false } });
  const decPerm = await Protect.decryptPdfWithReport(permBytes, '');
  const rePerm = await PDFLib.PDFDocument.load(decPerm.bytes);
  check('解密：僅權限密碼以空密碼解密且結構保留',
    !rePerm.isEncrypted && !!rePerm.catalog.get(PDFLib.PDFName.of('Outlines')) &&
    decPerm.preserved.length > 0);

  /* --- 簽署不得靜默降級 --- */
  const signedPerm = await Protect.signPdfBytes(permBytes, { name: 'Tester', reason: 'test' });
  const checkPerm = await PDFLib.PDFDocument.load(signedPerm, { ignoreEncryption: true });
  check('簽署：權限密碼文件簽完仍加密且簽章在',
    checkPerm.isEncrypted && Buffer.from(signedPerm).toString('latin1').includes('/ByteRange'));
  const signedEnc = await Protect.signPdfBytes(encBytes, { name: 'Tester', reason: 'test' });
  const checkEnc = await PDFLib.PDFDocument.load(signedEnc, { ignoreEncryption: true });
  check('簽署：開啟密碼文件簽完仍加密', checkEnc.isEncrypted);
  const signedPlain = await Protect.signPdfBytes(baseBytes, { name: 'Tester', reason: 'test' });
  const checkPlain = await PDFLib.PDFDocument.load(signedPlain);
  check('簽署：未加密文件簽署正常', !checkPlain.isEncrypted && checkPlain.getPageCount() === 2);

  /* --- 接線靜態檢查（app 傳狀態、解密不開半套、Tauri 打包清單） --- */
  const appJs = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/app.js'), 'utf8');
  check('接線：saveIncremental 傳入 formValues/extras/快照',
    appJs.includes('formValues, extras, metadata') && appJs.includes('origAnnots'));
  check('接線：loadSource 解密失敗拋友善中文不開半套',
    appJs.includes('解密失敗：密碼不正確') && appJs.includes('decryptNote'));
  const prep = fs.readFileSync(path.join(__dirname, '..', 'scripts/prepare-tauri-frontend.js'), 'utf8');
  check('接線：Tauri 前端打包含 decrypt-core.js', prep.includes("'decrypt-core.js'"));

  console.log(`\npr427-fix-b-test: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
