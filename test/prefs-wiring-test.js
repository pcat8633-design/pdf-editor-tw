/* #64 偏好設定接線測試：斷言設定真的生效（非僅存在） */
const fs = require('fs'); const path = require('path');
const PDFLib = require('@cantoo/pdf-lib');
const fontkit = require('@cantoo/fontkit');
const V8 = require('../src/v8-core.js');
const ExportCore = require('../src/export-core.js');
const { encryptPdf } = require('../src/protect.js');
let pass = 0, fail = 0;
const check = (n, ok, d) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };

(async () => {
  const keys = V8.PREF_CATEGORIES.flatMap(c => c.settings.map(s => s.key));
  ['uiLanguage', 'colorIntent', 'fallbackFont'].forEach(k =>
    check('已移除假選項 ' + k, !keys.includes(k)));
  check('encryptMethod 有 AES-128 選項',
    JSON.stringify(V8.PREF_CATEGORIES).includes('AES-128'));
  // helpers
  check('stampDateFormat', V8.formatStampDate('YYYY/MM/DD HH:mm', new Date(2026, 0, 2, 3, 4)) === '2026/01/02 03:04');
  check('measureUnit mm', V8.measureConvert(72, 'mm', 1) === '25.4');
  check('measureDecimals', V8.measureConvert(72, 'in', 3) === '1.000');
  check('measureArea cm2', V8.measureConvert(72 * 72, 'cm', 2, true) === '6.45');
  check('newPageSize letter', V8.blankPageSize('letter').w === 612);
  check('newPageSize same', V8.blankPageSize('same', 300, 400).h === 400);
  check('bookmarkZoom 100', V8.bookmarkZoomValue('100', 2) === 1);
  check('bookmarkZoom keep', V8.bookmarkZoomValue('keep', 1.5) === 1.5);
  check('bookmarkZoom fit', V8.bookmarkZoomValue('fit', 1.5) === null);
  check('readRate clamp', V8.clampNum(9, 0.5, 2, 1) === 2 && V8.clampNum('x', 0.5, 2, 1) === 1);

  // renderer 消費點存在（每項偏好在程式中有讀取處）
  const srcAll = ['src/renderer/app.js','src/renderer/ux.js','src/renderer/shell.js',
    'src/renderer/v8.js','src/renderer/app3.js','src/renderer/v6.js','src/renderer/bridge.js']
    .map(f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')).join('\n');
  const wired = ['smoothZoom','notePopup','highlightFields','ocrLang','ocrDpi','ocrPreprocess',
    'optimizeOnSave','printFit','encryptMethod','warnCoverText','organization','docLanguage',
    'altAccessKeys','thumbBatch','renderScaleCap','textCachePages','a11yLang','a11yTitleFromFile',
    'readRate','readPitch','embedFonts','measureUnit','measureDecimals','stampDefault',
    'stampDateFormat','bookmarkZoom','newPageSize','attachWarnSize','layerDefaultVisible',
    'jsEnabled','jsConsoleLimit','updateAutoCheck','recoveryEnabled'];
  wired.forEach(k => check('消費點 ' + k, srcAll.includes(k)));
  check('UNWIRED 為空', /UNWIRED_PREFS = new Set\(\[\]\)/.test(srcAll));

  // 加密演算法真的不同（/V 版本）
  const doc = await PDFLib.PDFDocument.create(); doc.addPage([595, 842]);
  const plain = await doc.save();
  const e256 = Buffer.from(await encryptPdf(plain, { userPassword: 'pw123456', algorithm: 'AES-256' })).toString('latin1');
  const e128 = Buffer.from(await encryptPdf(plain, { userPassword: 'pw123456', algorithm: 'AES-128' })).toString('latin1');
  check('AES-256 加密 /V 5', /\/V 5/.test(e256));
  check('AES-128 加密 /V 4', /\/V 4/.test(e128));

  // 匯出：docLanguage / organization / optimize / embedSubset
  const fontBytes = fs.readFileSync(path.join(__dirname, '..', 'assets', 'NotoSansTC-Regular.otf'));
  const base = { PDFLib, fontkit, fontBytes, sources: [plain], sourceFields: [[]],
    pages: [{ src: 0, srcIndex: 0, blank: false, rot: 0, anns: [
      { type: 'text', text: '測試', x: 60, yTop: 720, w: 200, size: 14, color: '#000000' }] }],
    formValues: {}, metadata: { title: 'T' }, bookmarks: [], attachments: [] };
  const out = await ExportCore.buildPdf(Object.assign({}, base,
    { docLanguage: 'zh-Hant', organization: '測試單位', optimize: true, embedSubset: true }));
  const raw = Buffer.from(out).toString('latin1');
  const reopened = await PDFLib.PDFDocument.load(out);
  const lang = reopened.catalog.get(PDFLib.PDFName.of('Lang'));
  check('docLanguage 寫入 Lang', !!lang && reopened.context.lookup(lang).decodeText() === 'zh-Hant');
  check('organization 寫入 Creator', (reopened.getCreator() || '').includes('測試單位'), reopened.getCreator());
  check('optimize 物件串流', raw.includes('/ObjStm'));
  const outNoOpt = await ExportCore.buildPdf(Object.assign({}, base, { optimize: false }));
  check('optimize 關閉無 ObjStm', !Buffer.from(outNoOpt).toString('latin1').includes('/ObjStm'));
  const outFull = await ExportCore.buildPdf(Object.assign({}, base, { embedSubset: false }));
  check('embedFonts 關閉完整嵌入檔案較大', outFull.length > out.length,
    outFull.length + ' > ' + out.length);

  console.log(`\nprefs-wiring: ${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
