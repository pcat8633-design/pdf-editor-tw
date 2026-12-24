// 產生 UI 測試用範例 PDF（test/fixtures/sample.pdf，2 頁 A4）。
// UI 測試（ui-zoom-selection / ui-core-edit / ui-shell / ui-v6 / ui-v7）
// 依賴此檔的版面座標：x=50、字級 13、行 y=700/680/650/620、頁面含圖片。
// 需先下載字型：node scripts/download-assets.js
// 用法：node scripts/gen-test-fixtures.js [--signed-only]
//   預設重產 sample.pdf + signed-sample.pdf；--signed-only 只重產簽章檔
//   （保留既有 sample.pdf 位元組，避免版面座標測試受影響）。
// 產出後同步寫入 *.b64 與 fixtures.sha256（#20：二進位不進版控，
// fresh clone 以 node scripts/materialize-fixtures.js 還原）。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const PDFLib = require('@cantoo/pdf-lib');
const { PDFDocument, rgb, StandardFonts } = PDFLib;
const fontkit = require('@cantoo/fontkit');
const forge = require('node-forge');

const FIXTURES = ['ocr-chinese.png', 'sample.pdf', 'signed-sample.pdf'];
function writeB64AndManifest(root) {
  const dir = path.join(root, 'test', 'fixtures');
  const lines = [];
  for (const name of FIXTURES) {
    const bytes = fs.readFileSync(path.join(dir, name));
    const b64 = bytes.toString('base64').replace(/(.{76})/g, '$1\n');
    fs.writeFileSync(path.join(dir, name + '.b64'), b64 + '\n');
    lines.push(crypto.createHash('sha256').update(bytes).digest('hex') + '  ' + name);
  }
  fs.writeFileSync(path.join(dir, 'fixtures.sha256'), lines.join('\n') + '\n');
  console.log('已更新 *.b64 與 fixtures.sha256');
}

// 與前端 bridge.js signPdfFrontend 相同作法（forge PKCS#7 detached、
// Contents 預留 16384 hex 字元、欄位 Signature1），維持跨實作驗證意圖：
// Rust verify_signed_fixture 與 JS v12-tauri-test 驗的都是前端簽章產出。
async function genSignedSample(root) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.drawText('Signed sample for signature verification tests.', { x: 50, y: 760, size: 13, font });
  doc.setTitle('Signed Sample');
  const ctx = doc.context;
  const byteRange = PDFLib.PDFArray.withContext(ctx);
  byteRange.push(PDFLib.PDFNumber.of(0));
  for (let i = 0; i < 3; i++) byteRange.push(PDFLib.PDFName.of('**********'));
  const sigRef = ctx.register(ctx.obj({
    Type: 'Sig', Filter: 'Adobe.PPKLite', SubFilter: 'adbe.pkcs7.detached',
    ByteRange: byteRange,
    Contents: PDFLib.PDFHexString.of('0'.repeat(16384)),
    Reason: PDFLib.PDFString.of('文件簽署'),
    Name: PDFLib.PDFString.of('PDF Editor TW User'),
    M: PDFLib.PDFString.fromDate(new Date()),
    Prop_Build: { Filter: { Name: 'Adobe.PPKLite' } }
  }));
  const apRef = ctx.register(ctx.formXObject([], { BBox: [0, 0, 0, 0], Resources: {} }));
  const widgetRef = ctx.register(ctx.obj({
    Type: 'Annot', Subtype: 'Widget', FT: 'Sig', Rect: [0, 0, 0, 0],
    V: sigRef, T: PDFLib.PDFString.of('Signature1'), F: 132, P: page.ref,
    AP: { N: apRef }
  }));
  page.node.set(PDFLib.PDFName.of('Annots'), ctx.obj([widgetRef]));
  doc.catalog.set(PDFLib.PDFName.of('AcroForm'),
    ctx.register(ctx.obj({ Fields: [widgetRef], SigFlags: 3 })));
  const out = Buffer.from(await doc.save({ useObjectStreams: false }));
  let text = out.toString('latin1');
  const contentsStart = text.indexOf('/Contents <') + '/Contents <'.length;
  if (contentsStart < '/Contents <'.length) throw new Error('簽章佔位建立失敗');
  const contentsEnd = contentsStart + 16384;
  const ranges = [0, contentsStart - 1, contentsEnd + 1, out.length - (contentsEnd + 1)];
  [ranges[1], ranges[2], ranges[3]].forEach((n) => {
    text = text.replace('/**********', ' ' + String(n).padStart(10, ' '));
  });
  Buffer.from(text, 'latin1').copy(out);
  const content = Buffer.concat([out.subarray(0, ranges[1]), out.subarray(ranges[2], ranges[2] + ranges[3])]);

  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date();
  cert.validity.notAfter = new Date(Date.now() + 5 * 365 * 24 * 3600 * 1000);
  const attrs = [
    { name: 'commonName', value: 'PDF Editor TW User' },
    { name: 'organizationName', value: 'Self Signed' }
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, nonRepudiation: true },
    { name: 'extKeyUsage', emailProtection: true }
  ]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(content.toString('latin1'));
  p7.addCertificate(cert);
  p7.addSigner({
    key: keys.privateKey, certificate: cert,
    digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest },
      { type: forge.pki.oids.signingTime, value: new Date() }
    ]
  });
  p7.sign({ detached: true });
  let hex = Buffer.from(forge.asn1.toDer(p7.toAsn1()).getBytes(), 'latin1').toString('hex');
  if (hex.length > 16384) throw new Error('簽章內容過大，無法嵌入');
  out.write(hex.padEnd(16384, '0'), contentsStart, 'latin1');
  const outPath = path.join(root, 'test', 'fixtures', 'signed-sample.pdf');
  fs.writeFileSync(outPath, out);
  console.log('已產生', outPath, out.length, 'bytes');
}

(async () => {
  const root = path.join(__dirname, '..');
  if (process.argv.includes('--signed-only')) {
    await genSignedSample(root);
    writeB64AndManifest(root);
    return;
  }
  const fontBytes = fs.readFileSync(path.join(root, 'assets', 'NotoSansTC-Regular.otf'));
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(fontBytes, { subset: true });
  doc.setTitle('PDF編輯器測試檔');
  doc.setAuthor('PDF Editor TW');

  const p1 = doc.addPage([595, 842]);
  p1.drawText('PDF編輯器測試檔', { x: 50, y: 760, size: 22, font, color: rgb(0.1, 0.1, 0.1) });
  const lines = [
    [700, '請用「選取文字」點下面這段文字測試看看'],
    [680, '看文字會不會在區塊內正確選取與複製'],
    [660, '這一行讓文字區塊包含多行內容以便編輯'],
    [650, '第二段文字用來測試三擊選整行功能'],
    [620, '金額範例：新台幣 12,345 元整']
  ];
  for (const [y, text] of lines)
    p1.drawText(text, { x: 50, y, size: 13, font, color: rgb(0, 0, 0) });
  // 向量形狀（內容窗格/物件樹測試需要）
  p1.drawRectangle({ x: 50, y: 520, width: 180, height: 60, borderColor: rgb(0.2, 0.4, 0.8), borderWidth: 2 });
  p1.drawLine({ start: { x: 50, y: 500 }, end: { x: 230, y: 500 }, thickness: 2, color: rgb(0.8, 0.2, 0.2) });
  // 既有圖片（圖片選取/拖曳測試需要）
  const png = fs.readFileSync(path.join(root, 'test', 'fixtures', 'ocr-chinese.png'));
  const img = await doc.embedPng(png);
  p1.drawImage(img, { x: 50, y: 330, width: 350, height: 115 });

  const p2 = doc.addPage([595, 842]);
  p2.drawText('第二頁', { x: 50, y: 760, size: 22, font });
  p2.drawText('這是第二頁的內容，用來測試翻頁與雙頁檢視。', { x: 50, y: 700, size: 13, font });
  p2.drawText('第二頁金額範例：新台幣 67,890 元整', { x: 50, y: 660, size: 13, font });

  const out = path.join(root, 'test', 'fixtures', 'sample.pdf');
  fs.writeFileSync(out, await doc.save());
  console.log('已產生', out);
  await genSignedSample(root);
  writeB64AndManifest(root);
})().catch((e) => { console.error(e); process.exit(1); });
