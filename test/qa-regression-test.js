/* QA 回歸測試：B-1 加密洗白、B-3 缺字、B-5 範圍、B-6 零頁、B-8 壞註解、B-11 簽章損壞檔 */
const fs = require('fs');
const path = require('path');
const PDFLib = require('@cantoo/pdf-lib');
const fontkit = require('@cantoo/fontkit');
const ExportCore = require('../src/export-core.js');
const Core2 = require('../src/core2.js');
const Protect = require('../src/protect.js');
const Protect3 = require('../src/protect3.js');
let pass = 0, fail = 0;
function ok(name, cond) { if (cond) { pass++; console.log('PASS', name); } else { fail++; console.log('FAIL', name); } }
(async () => {
  const fontBytes = fs.readFileSync(path.join(__dirname, '..', 'assets', 'NotoSansTC-Regular.otf'));
  const doc = await PDFLib.PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(fontBytes, { subset: true });
  const page = doc.addPage([595, 842]);
  page.drawText('ORIGINAL TEXT', { x: 60, y: 700, size: 16, font });
  const plain = await doc.save();
  const enc = await Protect.encryptPdf(plain, { userPassword: 'secret123', ownerPassword: 'owner123' });
  // B-1 buildPdf 加密來源必須丟錯而非空白
  let threw = false;
  try {
    const src = await PDFLib.PDFDocument.load(enc, { ignoreEncryption: true });
    await ExportCore.buildPdf({
      PDFLib, fontkit, fontBytes, sources: [enc],
      pages: [{ src: 0, srcIndex: 0, rot: 0, anns: [] }], formValues: {}, metadata: {}, extras: {}
    });
  } catch (e) { threw = /加密/.test(e.message); }
  ok('B-1 加密來源匯出丟繁中錯誤（不洗白）', threw);
  threw = false;
  try { await ExportCore.batchTransform({ PDFLib, fontkit, fontBytes, bytes: enc, watermark: 'WM' }); }
  catch (e) { threw = /加密/.test(e.message); }
  ok('B-2 批次處理加密檔丟錯', threw);
  // 解密後可正常匯出且文字保留
  const dec = await Protect.decryptPdf(enc, 'secret123');
  const out = await ExportCore.buildPdf({
    PDFLib, fontkit, fontBytes, sources: [dec],
    pages: [{ src: 0, srcIndex: 0, rot: 0, anns: [] }], formValues: {}, metadata: {}, extras: {}
  });
  ok('B-1 解密後匯出成功', out.length > 1000);
  // B-6 零頁丟錯
  threw = false;
  try {
    await ExportCore.buildPdf({ PDFLib, fontkit, fontBytes, sources: [plain], pages: [], formValues: {}, metadata: {}, extras: {} });
  } catch (e) { threw = /沒有可輸出/.test(e.message); }
  ok('B-6 零頁匯出丟錯', threw);
  // B-5 範圍嚴格化
  ok('B-5 "-3" 無效', Core2.parsePageRange('-3', 5).length === 0);
  ok('B-5 "2abc" 無效', Core2.parsePageRange('2abc', 5).length === 0);
  ok('B-5 "1-999999999" 快速夾限', JSON.stringify(Core2.parsePageRange('1-999999999', 5)) === '[0,1,2,3,4]');
  ok('B-5 "3-" 到結尾', JSON.stringify(Core2.parsePageRange('3-', 5)) === '[2,3,4]');
  // B-3 emoji 不變 NUL
  const out2 = await ExportCore.buildPdf({
    PDFLib, fontkit, fontBytes, sources: [plain],
    pages: [{ src: 0, srcIndex: 0, rot: 0, anns: [{ type: 'text', x: 60, yTop: 600, w: 300, text: '你好😀世界', size: 16, color: '#000000' }] }],
    formValues: {}, metadata: {}, extras: {}
  });
  ok('B-3 emoji 文字框匯出不崩潰', out2.length > 1000);
  // B-8 壞註解不拖垮整份
  let warned = 0;
  const out3 = await ExportCore.buildPdf({
    PDFLib, fontkit, fontBytes, sources: [plain],
    pages: [{ src: 0, srcIndex: 0, rot: 0, anns: [
      { type: 'signature', x: 60, y: 500, w: 100, h: 40, dataUrl: 'data:image/png;base64,AAAA' },
      { type: 'text', x: 60, yTop: 450, w: 300, text: '正常文字', size: 16, color: '#000000' }
    ] }],
    formValues: {}, metadata: {}, extras: {}, onWarning: () => warned++
  });
  ok('B-8 壞簽名註解被略過且整份可存', out3.length > 1000 && warned >= 1);
  // B-11 損壞檔簽章驗證回錯誤
  const v = Protect3.verifySignatures(Buffer.from('not a pdf'));
  ok('B-11 損壞檔簽章驗證回繁中錯誤', !!(v && v.error) && Array.isArray(v.signatures));
  // imageedit 匯出
  const png1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const out4 = await ExportCore.buildPdf({
    PDFLib, fontkit, fontBytes, sources: [plain],
    pages: [{ src: 0, srcIndex: 0, rot: 0, anns: [{ type: 'imageedit', x: 100, y: 400, w: 80, h: 60, orig: { x: 90, y: 390, w: 100, h: 80 }, dataUrl: png1 }] }],
    formValues: {}, metadata: {}, extras: {}
  });
  ok('編輯物件 imageedit 匯出成功', out4.length > 1000);
  console.log(`\nQA 回歸測試：${pass} 通過，${fail} 失敗`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
