/* #408 翻譯取代：原底色不動、譯文按照原來的文字顏色貼回去、
   無白色或其他色塊（wang 2026-12-30 標準；截圖依指示不上傳）。
   真因：取樣跳過深色像素，黑底眾數變灰/白；譯文存實心 bg、
   圖片來源整塊填色、取不到底色預設白色、字色只依對比選黑/白。
   本測試驗原底色/原字色取樣、備援標記、接線，以及存檔重開
   底層無額外色塊矩形、原文真移除、譯文原字色保留。 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Core = require('../src/translate-replace-core.js');
let n = 0;
const ok = (c, m) => { assert(c, m); n++; };

function samples(bg, ink, bgN, inkN) {
  const out = [];
  for (let i = 0; i < bgN; i++) out.push(bg);
  for (let i = 0; i < inkN; i++) out.push(ink);
  return out;
}
/* 黑底白字（截圖下方黑底區）：眾數必須是黑，不是灰/白 */
ok(Core.pickBackgroundColor(samples([0, 0, 0], [255, 255, 255], 800, 200)) === '#000000',
  '黑底白字取樣為黑');
ok(Core.pickBackgroundColor(samples([8, 8, 8], [160, 160, 160], 700, 300)) === '#080808',
  '黑底灰字取樣為近黑');
ok(Core.contrastTextColor('#000000') === '#ffffff', '黑底白字');
/* 白底黑字維持黑字 */
ok(Core.pickBackgroundColor(samples([255, 255, 255], [0, 0, 0], 800, 200)) === '#ffffff',
  '白底黑字取樣為白');
ok(Core.contrastTextColor('#ffffff') === '#000000', '白底黑字');
/* 警告框淺橘底、藍底標題列 */
ok(Core.pickBackgroundColor(samples([255, 242, 224], [0, 0, 0], 800, 200)) === '#fff2e0',
  '淺橘底取樣');
ok(Core.contrastTextColor('#fff2e0') === '#000000', '淺橘底備援黑字');
ok(Core.contrastTextColor('#14549e') === '#ffffff', '藍底白字');
/* 取不到底色回 null，不預設白色；字色不明回黑字 */
ok(Core.pickBackgroundColor([]) === null, '無樣本回 null');
ok(Core.pickBackgroundColor(null) === null, 'null 樣本回 null');
ok(Core.contrastTextColor(null) === '#000000', '底色不明黑字');
/* 扁平 RGBA（含透明像素略過） */
ok(Core.pickBackgroundColor(new Uint8ClampedArray(
  [0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255, 0])) === '#000000',
  'RGBA 黑底眾數');

/* 原文字顏色保留（wang 標準）：不是深底一律白、淺底一律黑 */
const pick = (bg, ink, a, b) =>
  Core.pickTextAndBackgroundColors(samples(bg, ink, a, b));
let r = pick([0, 0, 0], [255, 235, 59], 800, 200);
ok(r.backgroundColor === '#000000' && r.textColor === '#ffeb3b' &&
  r.originalTextColor === '#ffeb3b' && !r.colorFallback,
  '黑底黃字譯文仍黃字（非備援白字）' + JSON.stringify(r));
r = pick([255, 255, 255], [211, 47, 47], 800, 200);
ok(r.textColor === '#d32f2f' && !r.colorFallback, '白底紅字譯文仍紅字');
r = pick([20, 84, 158], [255, 255, 255], 800, 200);
ok(r.backgroundColor === '#14549e' && r.textColor === '#ffffff' &&
  !r.colorFallback, '藍底白字原色保留、底色取樣準確');
r = pick([255, 242, 224], [93, 64, 55], 800, 200);
ok(r.textColor === '#5d4037' && !r.colorFallback, '淺橘底深棕字保留');
r = pick([255, 255, 255], [97, 97, 97], 800, 200);
ok(r.textColor === '#616161' && !r.colorFallback, '白底灰字保留（非黑字）');
/* 反鋸齒中間色票多也不能贏過筆畫核心色 */
r = Core.pickTextAndBackgroundColors(samples([255, 255, 255], [211, 47, 47], 600, 150)
  .concat(samples([240, 180, 180], [240, 180, 180], 250, 0)));
ok(r.textColor === '#d32f2f', '反鋸齒粉色不冒充原字色 ' + r.textColor);
/* 取不到原字色才用備援色，且明說（colorFallback） */
r = pick([255, 255, 255], [255, 255, 255], 800, 200);
ok(r.originalTextColor === null && r.colorFallback &&
  r.textColor === '#000000', '全白無筆畫：備援黑字並標記');
r = pick([0, 0, 0], [0, 0, 0], 800, 200);
ok(r.originalTextColor === null && r.colorFallback &&
  r.textColor === '#ffffff', '全黑無筆畫：備援白字並標記');
r = Core.pickTextAndBackgroundColors([]);
ok(r.backgroundColor === null && r.colorFallback &&
  r.textColor === '#000000', '無樣本：底色 null、備援黑字並標記');

/* 接線：所有表面一致（翻譯、主畫面、右頁預覽、匯出、再編輯、
   搜尋取代、圖片來源、文字編輯取樣），無深色跳過 */
const tr = fs.readFileSync('src/renderer/translate-replace.js', 'utf8');
const app = fs.readFileSync('src/renderer/app.js', 'utf8');
const exp = fs.readFileSync('src/export-core.js', 'utf8');
const te = fs.readFileSync('src/renderer/textedit.js', 'utf8');
ok(tr.includes("bg: 'transparent', coverColor: bg"), '譯文透明底+coverColor');
ok(tr.includes('color: textColor, origColor, colorFallback') &&
  tr.includes('取不到原文字顏色，已用可讀備援色'),
  '譯文用原字色、備援明說');
ok(tr.includes('preserveBackground: true'), '圖片來源也保留背景（不整塊填）');
ok(!/r < 40/.test(tr) && !/r < 40/.test(te), '取樣不再跳過深色');
ok(app.includes('a.coverColor') && exp.includes('coverColorOf'), '預覽/匯出用 coverColor');
ok(app.includes('pickTextAndBackgroundColors') &&
  app.includes('origColor, colorFallback: !origColor'),
  '搜尋取代用原字色、備援標記');
ok(te.includes('pickTextAndBackgroundColors') &&
  te.includes('style.color = sampled.textColor') &&
  te.includes('colorTouched'),
  '文字編輯取樣原字色、手選字色不覆蓋');
ok(te.includes('bgTouched'), '使用者手選背景色仍照選的填');
ok(!tr.includes('contrastTextColor(bg)') &&
  !app.includes('contrastTextColor(coverColor)'),
  '翻譯/搜尋取代不再只依對比選黑白字');
ok(!exp.includes("ann.bg === 'transparent' ? '#ffffff'") ||
   exp.includes('coverColorOf'), '匯出不預設白塊');

/* 存檔重開底層：原文真刪除後譯文用原字色、無額外底色矩形；
   原黑底保留。 */
(async () => {
  const L = require('@cantoo/pdf-lib');
  const fontkit = require('@cantoo/fontkit');
  const ExportCore = require('../src/export-core.js');
  const fontBytes = fs.readFileSync(
    path.join(__dirname, '../assets/NotoSansTC-Regular.otf'));
  const doc = await L.PDFDocument.create();
  const font = await doc.embedFont(L.StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  page.drawText('x', { x: 0, y: 0, size: 1, font });
  const fd = page.node.Resources().lookup(L.PDFName.of('Font'));
  const F = fd.entries()[0][0].toString();
  page.node.set(L.PDFName.of('Contents'), doc.context.register(
    doc.context.flateStream([
      '0 0 0 rg 0 0 612 300 re f', // 黑底區
      `BT ${F} 1 Tf 1 0.92 0.23 rg 14 0 0 14 60 200 Tm (Public Safety) Tj ET`,
      `BT ${F} 1 Tf 0.83 0.18 0.18 rg 12 0 0 12 60 600 Tm (Law Enforcement) Tj ET`
    ].join('\n'))));
  const ann = (x, y, w, h, text, color, coverColor) => ({
    type: 'textblock', x, y, w, h, text, size: 14, color,
    align: 'left', lineHeight: 1.3, lineSpacing: 1.3, bold: true,
    italic: false, fontFamily: 'sans', cover: true,
    bg: 'transparent', coverColor, preserveBackground: true,
    coverRects: [{ x, y, w, h }], eraseRect: { x, y, w, h },
    translatedByAgent: true });
  const out = await ExportCore.buildPdf({
    PDFLib: L, fontkit, fontBytes, sources: [await doc.save()],
    pages: [{ src: 0, srcIndex: 0, anns: [
      ann(60, 197, 130, 18, '公共安全', '#ffeb3b', '#000000'),
      ann(60, 597, 150, 16, '法律意識現況', '#d32f2f', '#ffffff')
    ] }],
    onWarning: () => {}
  });
  const d2 = await L.PDFDocument.load(out);
  const c = d2.getPage(0).node.Contents();
  const refs = c.asArray ? c.asArray() : [c];
  const stream = refs.map(r => Buffer.from(
    L.decodePDFRawStream(d2.context.lookup(r)).decode())
    .toString('latin1')).join('\n');
  ok(stream.includes('0 0 612 300 re'), '原黑底保留');
  ok(!stream.includes('Public Safety') && !stream.includes('Law Enforcement'),
    '原文真移除');
  /* 真刪除成功不得再畫遮蓋矩形：內容串流中 re 只剩原黑底一處
     （pdf-lib 矩形以 cm+路徑寫入，另查譯文框尺寸路徑不存在） */
  ok((stream.match(/ re(?=\s|$)/g) || []).length === 1,
    '無額外底色矩形 re=' + (stream.match(/ re(?=\s|$)/g) || []).length +
    ' stream=' + stream.slice(0, 300));
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const tc = await (await (await pdfjs.getDocument({ data: out.slice() })
    .promise).getPage(1)).getTextContent();
  const text = tc.items.map(it => it.str).join(' ');
  ok(text.includes('公共安全') && text.includes('法律意識現況') &&
    !text.includes('Public') && !text.includes('Law Enforcement'),
    '存檔重開譯文在：' + text.slice(0, 80));
  /* 譯文原字色寫入存檔：黃字/紅字色值在內容串流（容許小數格式差） */
  ok(/1 0\.9\d* 0\.2\d* rg/.test(stream), '黑底譯文黃字保留');
  ok(/0\.8\d* 0\.1\d* 0\.1\d* rg/.test(stream), '白底譯文紅字保留');
  console.log('translate-transparent-bg ' + n + ' passed');
})().catch(e => { console.error(e); process.exit(1); });
