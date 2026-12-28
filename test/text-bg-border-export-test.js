/* #90 匯出：所有文字類型背景色/邊框色寫入內容流，透明/無邊框不畫。 */
const fs = require('fs'); const path = require('path');
const PDFLib = require('@cantoo/pdf-lib');
const fontkit = require('@cantoo/fontkit');
const ExportCore = require('../src/export-core.js');
const ROOT = path.join(__dirname, '..');
const fontBytes = fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'));
let pass = 0, fail = 0;
const check = (n, ok, d) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };
function hasColor(content, hex, stroke) {
  const want = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  const re = new RegExp('([0-9.]+)\\s+([0-9.]+)\\s+([0-9.]+)\\s+' + (stroke ? 'RG' : 'rg'), 'g');
  let m;
  while ((m = re.exec(content))) {
    if (want.every((v, i) => Math.abs(parseFloat(m[i + 1]) - v) < 0.004)) return true;
  }
  return false;
}
(async () => {
  const doc = await PDFLib.PDFDocument.create();
  const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
  const p = doc.addPage([595, 842]);
  p.drawText('Base', { x: 60, y: 800, size: 14, font });
  const src = await doc.save();
  const anns = [
    { type: 'textblock', cover: false, text: '新文字', x: 60, y: 700, w: 220, h: 30, size: 14, color: '#000000', bg: '#bbdefb', borderColor: '#1565c0', lineWidth: 2.5 },
    { type: 'text', text: '文字框', x: 60, y: 650, w: 220, h: 30, yTop: 680, size: 14, color: '#000000', bg: '#ffe0b2', borderColor: '#6a1b9a', lineWidth: 2 },
    { type: 'typewriter', text: '打字機', x: 60, y: 610, w: 220, h: 30, yTop: 640, size: 14, color: '#000000', bg: '#d1c4e9', borderColor: '#4527a0', lineWidth: 2 },
    { type: 'cover', text: '覆蓋', x: 60, y: 560, w: 220, h: 30, size: 14, color: '#000000', bg: '#c8e6c9', borderColor: '#2e7d32', lineWidth: 2 },
    { type: 'note', text: '便籤', x: 60, y: 460, w: 200, h: 70, size: 12, color: '#d9b310', bg: '#b2dfdb', borderColor: '#00695c', lineWidth: 2 },
    { type: 'callout', text: '標註', x: 320, y: 460, w: 200, h: 70, size: 12, color: '#d32f2f', bg: '#f8bbd0', fill: '#f8bbd0', borderColor: '#880e4f', lineWidth: 2, points: [[300, 420]] },
    { type: 'stamp', text: '圖章', x: 60, y: 380, w: 180, h: 56, size: 18, color: '#d32f2f', bg: '#dcedc8', borderColor: '#33691e', lineWidth: 2 },
    { type: 'placeholder', text: '提示', x: 320, y: 380, w: 200, h: 50, size: 12, color: '#2f6fed', bg: '#fff9c4', borderColor: '#f57f17', lineWidth: 2 },
    { type: 'proof', text: '校對', x: 60, y: 320, w: 160, h: 24, size: 12, color: '#c62828', proofType: 'replace', bg: '#ffecb3', borderColor: '#ff6f00', lineWidth: 2 },
    { type: 'note', text: '透明便籤', x: 320, y: 260, w: 200, h: 60, size: 12, color: '#d9b310', bg: 'transparent', borderColor: 'none' }
  ];
  const out = await ExportCore.buildPdf({ PDFLib, fontkit, fontBytes,
    sources: [src], sourceFields: [[]],
    pages: [{ src: 0, srcIndex: 0, blank: false, rot: 0, anns }],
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
  if(process.env.DEBUG) console.log(content.split('\n').filter(l=>/ rg| RG/.test(l)).slice(0,30).join('\n'));
  check('內容流可解碼', content.length > 1000, 'len=' + content.length);
  for (const a of anns.slice(0, 9)) {
    check(a.type + ' 背景色入內容流', hasColor(content, a.bg, false), a.bg);
    // #341 標註圖框與箭頭同色，匯出邊框用主色而非舊 borderColor
    const wantBorder = a.type === 'callout' ? a.color : a.borderColor;
    check(a.type + ' 邊框色入內容流', hasColor(content, wantBorder, true), wantBorder);
  }
  check('callout 舊邊框色不入內容流', !hasColor(content, '#880e4f', true));
  check('透明便籤不畫黃底', !hasColor(content, '#fff59d', false));
  console.log(`\n結果: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
