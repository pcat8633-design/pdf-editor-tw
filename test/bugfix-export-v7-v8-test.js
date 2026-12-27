/* 回歸：export-core 3 bug（條碼快取文字 / pageScale 倍率 / bg 填色）
   + v7 evalCalc CSP 安全 + v8 敏感設定漏列 searchApiKey/searchApiUrl。
   匯出後存檔重開，驗頁面尺寸與內容流填色，不只看畫面。 */
const fs = require('fs');
const path = require('path');
const PDFLib = require('@cantoo/pdf-lib');
const fontkit = require('@cantoo/fontkit');
const ExportCore = require('../src/export-core.js');
const BarcodeCore = require('../src/barcode.js');
const V7 = require('../src/v7-core.js');
const V8 = require('../src/v8-core.js');
const ROOT = path.join(__dirname, '..');
const fontBytes = fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'));
let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name + (detail ? ' — ' + detail : '')); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}
function hasFill(content, hex) {
  const want = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  const re = /([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)\s+rg/g;
  let m;
  while ((m = re.exec(content))) {
    if (want.every((v, i) => Math.abs(parseFloat(m[i + 1]) - v) < 0.004)) return true;
  }
  return false;
}

(async () => {
  /* ---- v7 evalCalc：CSP 安全（不得再用 Function/eval） ---- */
  const v7src = fs.readFileSync(path.join(ROOT, 'src/v7-core.js'), 'utf8');
  check('v7-core 無 Function()/eval（CSP 不擋）',
    !/\bFunction\s*\(/.test(v7src) && !/[^.\w]eval\s*\(/.test(v7src));
  check('evalCalc 四則+括號優先序',
    V7.evalCalc('([數量]+2)*[單價]', { '數量': 3, '單價': 200 }) === 1000);
  check('evalCalc 負值欄位與除法',
    V7.evalCalc('[甲]/4-[乙]', { '甲': 100, '乙': -5 }) === 30);
  check('evalCalc 小數',
    Math.abs(V7.evalCalc('[甲]*1.05', { '甲': 1200 }) - 1260) < 1e-9);
  check('evalCalc 拒絕注入與壞運算式',
    V7.evalCalc('process.exit()', {}) === null &&
    V7.evalCalc('[甲]+', { '甲': 1 }) === null &&
    V7.evalCalc('[甲]/0', { '甲': 1 }) === null);

  /* ---- v8 敏感設定：searchApiKey/searchApiUrl 不得被匯入覆蓋 ---- */
  check('SENSITIVE_PREF_KEYS 含 searchApiKey/searchApiUrl',
    V8.SENSITIVE_PREF_KEYS.includes('searchApiKey') &&
    V8.SENSITIVE_PREF_KEYS.includes('searchApiUrl'));
  const clean = V8.sanitizeImportedPrefs(
    { searchApiKey: 'evil-key', searchApiUrl: 'https://evil.example/?q={q}', dark: true },
    { searchApiKey: 'mine', searchApiUrl: 'https://mine.example/?q={q}' });
  check('匯入設定保留本機 search 金鑰/網址',
    clean.dark === true && clean.searchApiKey === 'mine' &&
    clean.searchApiUrl === 'https://mine.example/?q={q}',
    JSON.stringify({ k: clean.searchApiKey, u: clean.searchApiUrl }));
  const noCurrent = V8.sanitizeImportedPrefs(
    { searchApiKey: 'evil-key', searchApiUrl: 'https://evil.example/' }, {});
  check('無本機值時匯入的 search 金鑰/網址被剔除',
    !noCurrent.searchApiKey && !noCurrent.searchApiUrl);

  /* ---- export-core：條碼快取 / pageScale / bg 填色 ---- */
  const doc = await PDFLib.PDFDocument.create();
  const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
  const p = doc.addPage([595, 842]);
  p.drawText('Base', { x: 60, y: 800, size: 14, font });
  const src = await doc.save();

  const cached = BarcodeCore.encode('code128', 'PWD-12345');
  const warnings = [];
  const anns = [
    /* 已快取 modules + showText：舊版 enc.text undefined 整顆被略過 */
    { type: 'barcode', format: 'code128', text: 'PWD-12345', modules: cached.modules,
      showText: true, x: 60, y: 700, w: 260, h: 70, color: '#000000' },
    /* 只設 bg、沒設 fill：舊版填色變純白 */
    { type: 'rect', x: 60, y: 600, w: 140, h: 60, color: '#111111',
      lineWidth: 2, bg: '#ff0000', fillOpacity: 1 },
    { type: 'ellipse', x: 240, y: 600, w: 140, h: 60, color: '#111111',
      lineWidth: 2, bg: '#00cc44', fillOpacity: 1 },
    { type: 'arrow', arrowStyle: 'thick', points: [[60, 540], [260, 540]],
      color: '#111111', lineWidth: 3, bg: '#2244ff' }
  ];
  const out = await ExportCore.buildPdf({ PDFLib, fontkit, fontBytes,
    sources: [src], sourceFields: [[]],
    pages: [{ src: 0, srcIndex: 0, blank: false, rot: 0, pageScale: 0.5, anns }],
    formValues: {}, metadata: {},
    onWarning: m => warnings.push(m) });
  check('快取條碼未被略過（無警告）', warnings.length === 0, warnings.join(' | '));

  const loaded = await PDFLib.PDFDocument.load(out);
  const page = loaded.getPage(0);
  const size = page.getSize();
  check('pageScale 0.5 頁面尺寸減半（非放大數百倍）',
    Math.abs(size.width - 297.5) < 1 && Math.abs(size.height - 421) < 1,
    size.width.toFixed(1) + 'x' + size.height.toFixed(1));

  const contentsObj = loaded.context.lookup(page.node.get(PDFLib.PDFName.of('Contents')));
  const refs = contentsObj && contentsObj.asArray ? contentsObj.asArray() : [contentsObj];
  let content = '';
  for (const ref of refs) {
    const stream = loaded.context.lookup(ref);
    try { content += new TextDecoder('latin1').decode(PDFLib.decodePDFRawStream(stream).decode()); }
    catch (e) { try { content += new TextDecoder('latin1').decode(stream.getContents()); } catch (e2) {} }
  }
  check('內容流可解碼', content.length > 500, 'len=' + content.length);
  check('rect 只設 bg 填色入內容流', hasFill(content, '#ff0000'));
  check('ellipse 只設 bg 填色入內容流', hasFill(content, '#00cc44'));
  check('粗箭頭只設 bg 填色入內容流', hasFill(content, '#2244ff'));

  console.log('\n結果: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
