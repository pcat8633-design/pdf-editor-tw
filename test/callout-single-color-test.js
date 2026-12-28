/* #341 標註箭頭與圖框合一顏色：屬性面板只留一個選擇、邊框只留開關，
   改色/套用樣式/新建/原地編輯/匯出圖框一律跟箭頭同色；其他類型不受影響。 */
const fs = require('fs'); const path = require('path');
const PDFLib = require('@cantoo/pdf-lib');
const fontkit = require('@cantoo/fontkit');
const ExportCore = require('../src/export-core.js');
const ROOT = path.join(__dirname, '..');
const fontBytes = fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'));
let pass = 0, fail = 0;
const check = (n, ok, d) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };
const app = fs.readFileSync(path.join(ROOT, 'src/renderer/app.js'), 'utf8').replace(/\r\n/g, '\n'); // Windows CI CRLF 正規化
const app3 = fs.readFileSync(path.join(ROOT, 'src/renderer/app3.js'), 'utf8').replace(/\r\n/g, '\n'); // Windows CI CRLF 正規化
const te = fs.readFileSync(path.join(ROOT, 'src/renderer/textedit.js'), 'utf8').replace(/\r\n/g, '\n'); // Windows CI CRLF 正規化
const i18n = fs.readFileSync(path.join(ROOT, 'src/i18n-core.js'), 'utf8').replace(/\r\n/g, '\n'); // Windows CI CRLF 正規化

check('合一顏色選擇附共用說明', app.includes('箭頭、引線與圖框共用同一個顏色'));
check('標註邊框列只留開關與同色註明、無第二個顏色選擇',
  app.includes("a.type === 'callout'\n          ? '<span class=\"hint\">與箭頭同色</span>'"));
check('其他類型仍有邊框色選擇', app.includes('id="prop-border-color"'));
check('改色時圖框跟主色', app.includes("a.type === 'callout' ? (a.color || '#d32f2f')"));
check('套用樣式同步邊框色（屬性與樣式庫）',
  (app.match(/borderColor !== 'none'\) [a-z]+\.borderColor = st\.color/g) || []).length === 2);
check('新建標註邊框色=樣式色（單頁/雙頁/分割）',
  (app.match(/borderColor: cst\.color/g) || []).length === 3 &&
  (app3.match(/borderColor: cst\.color/g) || []).length === 1);
check('畫面圖框用主色繪製', app.includes("ctx.strokeStyle = col; // #341"));
check('原地編輯標註不顯示邊框色選擇',
  te.includes("annType === 'callout' ? '' : '<input class=\"te-border\""));
check('原地編輯改色同步邊框',
  te.includes("annType === 'callout' && style.borderColor !== 'none') style.borderColor = style.color"));
check('英俄字典同步新文字',
  i18n.includes('"箭頭、引線與圖框共用同一個顏色": "One color for the arrow, leader line and frame"') &&
  i18n.includes('"箭頭、引線與圖框共用同一個顏色": "Один цвет для стрелки, выноски и рамки"') &&
  i18n.includes('"與箭頭同色": "Same as arrow"') &&
  i18n.includes('"與箭頭同色": "Как стрелка"'));

async function contentOf(ann) {
  const doc = await PDFLib.PDFDocument.create();
  const p = doc.addPage([595, 842]);
  const src = await doc.save();
  const out = await ExportCore.buildPdf({ PDFLib, fontkit, fontBytes,
    sources: [src], sourceFields: [[]],
    pages: [{ src: 0, srcIndex: 0, blank: false, rot: 0, anns: [ann] }],
    formValues: {}, metadata: {} });
  const loaded = await PDFLib.PDFDocument.load(out);
  const page = loaded.getPage(0);
  const contentsObj = loaded.context.lookup(page.node.get(PDFLib.PDFName.of('Contents')));
  const refs = contentsObj && contentsObj.asArray ? contentsObj.asArray() : [contentsObj];
  let content = '';
  for (const ref of refs) {
    const stream = loaded.context.lookup(ref);
    try { content += new TextDecoder('latin1').decode(PDFLib.decodePDFRawStream(stream).decode()); }
    catch (e) { try { content += new TextDecoder('latin1').decode(stream.getContents()); } catch (e2) {} }
  }
  return content;
}
const hasColor = (content, hex) => {
  const want = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  const re = /([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)\s+(?:RG|rg)/g;
  let m;
  while ((m = re.exec(content)))
    if (want.every((v, i) => Math.abs(parseFloat(m[i + 1]) - v) < 0.004)) return true;
  return false;
};
(async () => {
  // 舊標註箭頭紫、圖框綠：匯出後圖框必須跟箭頭同為紫，綠不出現
  const ann = { type: 'callout', text: '123', x: 320, y: 460, w: 200, h: 70,
    size: 12, color: '#8e24aa', borderColor: '#43a047', lineWidth: 2, points: [[200, 600]] };
  const c = await contentOf(ann);
  check('匯出含箭頭主色（紫）', hasColor(c, '#8e24aa'));
  check('匯出不含舊圖框色（綠）', !hasColor(c, '#43a047'));
  const off = await contentOf({ ...ann, borderColor: 'none' });
  check('邊框關閉仍匯出箭頭色', hasColor(off, '#8e24aa'));
  check('邊框關閉與開啟內容不同', off !== c);
  console.log(`\n結果: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
