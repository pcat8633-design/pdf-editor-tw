/* #457 加密檔無損解密測試：直存保留原物件樹（書籤／表單／附件／圖層／
   未知 catalog 項目／文件資訊），存檔重開底層驗證；錯密碼友善錯誤；
   僅權限密碼、AES-128、未加密輸入。只用自產測試 PDF。 */
'use strict';
const PDFLib = require('@cantoo/pdf-lib');
const Dec = require('../src/decrypt-core.js');
const Protect = require('../src/protect.js');

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS ' + name + (extra ? ' — ' + extra : '')); }
  else { fail++; console.log('FAIL ' + name + (extra ? ' — ' + extra : '')); }
}

async function buildRichPdf() {
  const doc = await PDFLib.PDFDocument.create();
  const page = doc.addPage([612, 792]);
  page.drawText('Hello Lossless 123', { x: 50, y: 700, size: 24 });
  doc.setTitle('Rich Title');
  doc.setAuthor('Wang');
  const form = doc.getForm();
  const tf = form.createTextField('applicant.name');
  tf.setText('Wang Test');
  tf.addToPage(page, { x: 50, y: 600, width: 200, height: 20 });
  const cb = form.createCheckBox('agree');
  cb.check();
  cb.addToPage(page, { x: 50, y: 560, width: 16, height: 16 });
  await doc.attach(Buffer.from('attachment-content-123'), 'notes.txt',
    { mimeType: 'text/plain' });
  const ctx = doc.context;
  const outlinesRef = ctx.nextRef(), itemRef = ctx.nextRef();
  ctx.assign(itemRef, ctx.obj({
    Title: PDFLib.PDFString.of('Chapter One'), Parent: outlinesRef,
    Dest: ctx.obj([page.ref, PDFLib.PDFName.of('XYZ'), 0, 792, null])
  }));
  ctx.assign(outlinesRef, ctx.obj({
    Type: 'Outlines', First: itemRef, Last: itemRef, Count: 1
  }));
  doc.catalog.set(PDFLib.PDFName.of('Outlines'), outlinesRef);
  /* 未知自訂 catalog 項目：深複製會遺失，直存須保留（鍵存在）。 */
  doc.catalog.set(PDFLib.PDFName.of('MyCustomKey'),
    PDFLib.PDFString.of('custom-value'));
  /* 圖層 OCProperties 與頁面標籤 */
  const ocgRef = ctx.register(ctx.obj({ Type: 'OCG', Name: PDFLib.PDFString.of('Layer1') }));
  doc.catalog.set(PDFLib.PDFName.of('OCProperties'), ctx.obj({
    OCGs: [ocgRef],
    D: { BaseState: 'ON', ON: [ocgRef], Order: [ocgRef] }
  }));
  doc.catalog.set(PDFLib.PDFName.of('PageLabels'),
    ctx.obj({ Nums: [0, { S: 'r' }] }));
  return doc.save();
}

(async () => {
  const base = await buildRichPdf();

  for (const algo of ['AES-256', 'AES-128']) {
    const enc = await Protect.encryptPdf(base, {
      algorithm: algo, userPassword: 'open123', ownerPassword: 'owner456',
      permissions: { print: true, modify: false, copy: false, annotate: true }
    });
    const dec = await Dec.decryptPdfBytes(PDFLib, enc, 'open123');
    check(algo + ' 直存路徑', dec.method === 'direct', 'method=' + dec.method);
    check(algo + ' 輸出不帶 /Encrypt',
      !Buffer.from(dec.bytes).toString('latin1').includes('/Encrypt'));
    const re = await PDFLib.PDFDocument.load(dec.bytes.slice(),
      { updateMetadata: false });
    check(algo + ' 免密碼開啟且頁數一致',
      !re.isEncrypted && re.getPageCount() === 1);
    check(algo + ' 文件資訊保留',
      re.getTitle() === 'Rich Title' && re.getAuthor() === 'Wang',
      re.getTitle() + '/' + re.getAuthor());
    const keys = ['Outlines', 'AcroForm', 'Names', 'OCProperties',
      'PageLabels', 'MyCustomKey']
      .filter(k => re.catalog.get(PDFLib.PDFName.of(k)));
    check(algo + ' 書籤／表單／附件／圖層／頁面標籤／未知項目保留',
      keys.length === 6, keys.join(','));
    const fields = re.getForm().getFields()
      .map(f => f.getName() + '=' + (f.getText ? f.getText() : f.isChecked()));
    check(algo + ' 表單欄位與值保留',
      fields.includes('applicant.name=Wang Test') && fields.includes('agree=true'),
      fields.join(' '));
    const atts = re.getAttachments();
    check(algo + ' 附件內容保留',
      atts.length === 1 &&
      Buffer.from(Object.values(atts[0].data)).toString() === 'attachment-content-123');
    const outlines = re.context.lookup(re.catalog.get(PDFLib.PDFName.of('Outlines')));
    const first = re.context.lookup(outlines.get(PDFLib.PDFName.of('First')));
    const dest = re.context.lookup(first.get(PDFLib.PDFName.of('Dest')));
    check(algo + ' 書籤標題與目的地保留',
      first.get(PDFLib.PDFName.of('Title')).decodeText() === 'Chapter One' &&
      dest.asArray()[0].toString() === re.getPage(0).ref.toString());
    let contents = re.context.lookup(
      re.getPage(0).node.get(PDFLib.PDFName.of('Contents')));
    if (contents && contents.asArray) {
      contents = re.context.lookup(contents.asArray()[0]);
    }
    const contentText = Buffer.from(
      PDFLib.decodePDFRawStream(contents).decode()).toString('latin1');
    check(algo + ' 頁面內容可讀（Hello hex）',
      contentText.includes('48656C6C6F'));
    check(algo + ' 保留清單含未知項目',
      dec.preserved.some(x => x.includes('MyCustomKey')),
      dec.preserved.join('、'));
  }

  /* 僅權限密碼（空開啟密碼） */
  const perm = await Protect.encryptPdf(base, {
    userPassword: '', ownerPassword: 'owner456',
    permissions: { print: false, modify: false, copy: false, annotate: false }
  });
  const decPerm = await Dec.decryptPdfBytes(PDFLib, perm, '');
  const rePerm = await PDFLib.PDFDocument.load(decPerm.bytes.slice(),
    { updateMetadata: false });
  check('僅權限密碼直存解密', decPerm.method === 'direct' &&
    !rePerm.isEncrypted && !!rePerm.catalog.get(PDFLib.PDFName.of('Outlines')));

  /* 錯密碼 */
  const enc = await Protect.encryptPdf(base,
    { userPassword: 'open123', ownerPassword: 'owner456' });
  let wrongMsg = '';
  try { await Dec.decryptPdfBytes(PDFLib, enc, 'wrong'); }
  catch (e) { wrongMsg = e.message; }
  check('錯密碼友善中文錯誤', wrongMsg === Dec.FRIENDLY_ERROR, wrongMsg);

  /* 未加密輸入原樣 */
  const plain = await Dec.decryptPdfBytes(PDFLib, base, '');
  check('未加密輸入原樣回傳',
    plain.wasEncrypted === false && plain.bytes.length === base.length);

  console.log('\ndecrypt-lossless-test: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
