/* #64 全功能空包再盤點 + #66 書籤層級
   斷言：每個 data-act 有 handler、每個工具被處理、每項偏好有消費點、
   書籤縮排/拖曳/子樹正確且匯出 PDF 大綱為真巢狀。 */
const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
const check = (n, ok, d) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };

const html = fs.readFileSync(path.join(ROOT, 'src/renderer/index.html'), 'utf8');
const rendererFiles = fs.readdirSync(path.join(ROOT, 'src/renderer'))
  .filter(f => f.endsWith('.js') && f !== 'acad-ts.min.js');
const src = rendererFiles.map(f => fs.readFileSync(path.join(ROOT, 'src/renderer', f), 'utf8')).join('\n');

/* --- 按鈕入口 --- */
const acts = [...new Set([...html.matchAll(/data-act="(\w+)"/g)].map(m => m[1]))];
const hasHandler = name =>
  new RegExp('(^|[^\\w])' + name + '\\s*:\\s*(async\\s*)?(\\(|function|[\\w]+\\s*[,}])', 'm').test(src) ||
  src.includes('actions.' + name + ' =') || src.includes("act === '" + name + "'");
const missingActs = acts.filter(a => !hasHandler(a));
check('data-act 全部有 handler（' + acts.length + ' 項）', missingActs.length === 0, missingActs.join(','));

const tools = [...new Set([...html.matchAll(/data-tool="(\w+)"/g)].map(m => m[1]))];
const missingTools = tools.filter(t => !src.includes("'" + t + "'") && !src.includes('"' + t + '"'));
check('data-tool 全部被處理（' + tools.length + ' 項）', missingTools.length === 0, missingTools.join(','));

/* 嚴格消費點檢查（併入 scripts/property-audit.js 的嚴格版，修盲點）：
   消費來源 = renderer 全部 JS + src/*.js，排除定義檔 src/v8-core.js
   （含定義檔時每個 key 都命中自己的定義，永遠通過）；
   且只認 prefs 物件讀取 / key 字串字面參照，同名函式與其他物件欄位
   （restoreSession()、v3store.layout、entry.signerName）不算接線。
   掃描前剝除註解，避免註解裡寫 key 名就假通過。 */
function stripComments(src) {
  let out = '', i = 0, q = null;
  while (i < src.length) {
    const c = src[i], n = src[i + 1];
    if (q) { out += c; if (c === '\\') { out += n || ''; i += 2; continue; }
      if (c === q) q = null; i++; continue; }
    if (c === "'" || c === '"' || c === '`') { q = c; out += c; i++; continue; }
    if (c === '/' && n === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && n === '*') { i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++; i += 2; continue; }
    out += c; i++;
  }
  return out;
}
function strictUnwiredPrefs(ROOT, prefKeys) {
  const files = fs.readdirSync(path.join(ROOT, 'src/renderer'))
    .filter(f => f.endsWith('.js') && f !== 'acad-ts.min.js').map(f => 'src/renderer/' + f)
    .concat(fs.readdirSync(path.join(ROOT, 'src'))
      .filter(f => f.endsWith('.js') && f !== 'v8-core.js').map(f => 'src/' + f));
  const texts = files.map(f => stripComments(fs.readFileSync(path.join(ROOT, f), 'utf8')));
  return prefKeys.filter(k => {
    const read = new RegExp(
      '(prefs\\(\\)|prefs3?|store\\.prefs|s0?\\.prefs|\\bp)\\s*\\.\\s*' + k + '\\b' +
      '|\\.prefs[^)\\n]*\\)\\s*\\.\\s*' + k + '\\b' +
      '|[\'"]' + k + '[\'"]');
    return !texts.some(t => read.test(t));
  });
}
const V8 = require('../src/v8-core.js');
const prefKeys = V8.PREF_CATEGORIES.flatMap(c => c.settings.map(s => s.key));
const v8js = fs.readFileSync(path.join(ROOT, 'src/renderer/v8.js'), 'utf8');
const unwired = strictUnwiredPrefs(ROOT, prefKeys);
check('偏好全部有消費點（' + prefKeys.length + ' 項）', unwired.length === 0, unwired.join(','));
check('showGrid 已接線（drawGrid）', src.includes('prefs.showGrid') && src.includes('function drawGrid'));
check('units 已接線（量測單位）', src.includes('prefs.units'));
check('UNWIRED_PREFS 為空', /UNWIRED_PREFS = new Set\(\[\]\)/.test(v8js));

/* --- #66 書籤層級 --- */
const V6 = require('../src/v6-core.js');
const bms = [
  { title: '第一章', page: 0, depth: 0 },
  { title: '1.1', page: 1, depth: 1 },
  { title: '第二章', page: 2, depth: 0 },
  { title: '第三章', page: 3, depth: 0 }
];
check('子樹範圍', V6.bmSubtreeEnd(bms, 0) === 2);
let r = V6.bmIndent(bms, 2);
check('縮排連子樹', r.changed && r.bookmarks[2].depth === 1);
r = V6.bmIndent(bms, 0);
check('第一個不可縮排', !r.changed);
r = V6.bmIndent(bms, 1);
check('已深一層不可再縮排', !r.changed);
r = V6.bmOutdent(bms, 1);
check('取消縮排', r.changed && r.bookmarks[1].depth === 0);
r = V6.bmMove(bms, 3, 0, 'child');
check('拖曳成為子書籤', r.changed && r.bookmarks[r.index].title === '第三章' && r.bookmarks[r.index].depth === 1,
  JSON.stringify(r.bookmarks.map(b => b.title + ':' + b.depth)));
r = V6.bmMove(bms, 0, 3, 'after');
check('拖曳子樹一起搬', r.changed && r.bookmarks.map(b => b.title).join() === '第二章,第三章,第一章,1.1' &&
  r.bookmarks[3].depth === 1);
r = V6.bmMove(bms, 0, 1, 'child');
check('拖到自己子樹拒絕', !r.changed);
r = V6.bmNormalize([{ title: 'a', page: 0, depth: 3 }, { title: 'b', page: 1, depth: 5 }]);
check('層級跳躍正規化', r[0].depth === 0 && r[1].depth === 1);

/* 匯出真巢狀大綱：Count/First/Parent 鏈 */
(async () => {
  const PDFLib = require('@cantoo/pdf-lib');
  const fontkit = require('@cantoo/fontkit');
  const ExportCore = require('../src/export-core.js');
  const doc = await PDFLib.PDFDocument.create();
  for (let i = 0; i < 4; i++) doc.addPage([595, 842]);
  const plain = await doc.save();
  const fontBytes = fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'));
  const out = await ExportCore.buildPdf({
    PDFLib, fontkit, fontBytes, sources: [plain], sourceFields: [[]],
    pages: [0, 1, 2, 3].map(i => ({ src: 0, srcIndex: i, blank: false, rot: 0, anns: [] })),
    formValues: {}, metadata: {}, attachments: [],
    bookmarks: [
      { title: '第一章', page: 0, depth: 0 },
      { title: '1.1 節', page: 1, depth: 1 },
      { title: '1.1.1 項', page: 2, depth: 2 },
      { title: '第二章', page: 3, depth: 0 }
    ]
  });
  const reopened = await PDFLib.PDFDocument.load(out);
  const ctx = reopened.context;
  const outlines = ctx.lookup(reopened.catalog.get(PDFLib.PDFName.of('Outlines')));
  check('大綱 Count=4', outlines.get(PDFLib.PDFName.of('Count')).asNumber() === 4);
  const first = ctx.lookup(outlines.get(PDFLib.PDFName.of('First')));
  check('第一章有子層 First', !!first.get(PDFLib.PDFName.of('First')));
  check('第一章 Count=2（子孫）', first.get(PDFLib.PDFName.of('Count')).asNumber() === 2);
  const child = ctx.lookup(first.get(PDFLib.PDFName.of('First')));
  check('子書籤 Parent 指回第一章',
    child.get(PDFLib.PDFName.of('Parent')).toString() === outlines.get(PDFLib.PDFName.of('First')).toString());
  const grand = ctx.lookup(child.get(PDFLib.PDFName.of('First')));
  check('孫書籤存在（巢狀三層）', !!grand && grand.get(PDFLib.PDFName.of('Title')).decodeText() === '1.1.1 項');

  console.log(`\nfull-audit: ${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
