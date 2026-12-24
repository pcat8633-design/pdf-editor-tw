/* #94 標註箭頭樣式/大小/引線線型匯出實測：每種樣式內容流不同，
   無箭頭不畫頭、圓點/菱形有對應路徑、虛線引線分段、舊文件預設不報錯。 */
const fs = require('fs'); const path = require('path');
const PDFLib = require('@cantoo/pdf-lib');
const fontkit = require('@cantoo/fontkit');
const ExportCore = require('../src/export-core.js');
const CalloutCore = require('../src/callout-core.js');
const ROOT = path.join(__dirname, '..');
const fontBytes = fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'));
let pass = 0, fail = 0;
const check = (n, ok, d) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };

async function contentOf(ann) {
  const doc = await PDFLib.PDFDocument.create();
  const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
  const p = doc.addPage([595, 842]);
  p.drawText('Base', { x: 60, y: 800, size: 14, font });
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
  return { content, out };
}
const base = { type: 'callout', text: '123', x: 320, y: 460, w: 200, h: 70,
  size: 12, color: '#d32f2f', lineWidth: 2, points: [[200, 600]] };
(async () => {
  check('共用定義含無/實心/空心/開放/圓點/菱形',
    ['none', 'solid', 'hollow', 'open', 'dot', 'diamond']
      .every(v => CalloutCore.ARROW_STYLES.some(s => s.value === v)));
  const streams = {};
  for (const st of CalloutCore.ARROW_STYLES) {
    const { content } = await contentOf({ ...base, arrowStyle: st.value });
    streams[st.value] = content;
    check('匯出樣式 ' + st.value + ' 有內容', content.length > 500, 'len=' + content.length);
  }
  check('無箭頭與實心內容不同', streams.none !== streams.solid);
  check('圓點與菱形內容不同', streams.dot !== streams.diamond);
  check('空心與實心內容不同', streams.hollow !== streams.solid);
  check('開放與實心內容不同', streams.open !== streams.solid);
  check('彎曲引線與實心不同', streams.curved !== streams.solid);
  check('粗箭頭與實心不同', streams.thick !== streams.solid);
  check('雙向比實心多繪製', streams.double.length > streams.solid.length,
    streams.double.length + '>' + streams.solid.length);
  const small = await contentOf({ ...base, arrowStyle: 'solid', arrowSize: 0.4 });
  const big = await contentOf({ ...base, arrowStyle: 'solid', arrowSize: 3 });
  check('箭頭大小改變匯出座標', small.content !== big.content);
  const solidLeader = await contentOf({ ...base, arrowStyle: 'solid', leaderStyle: 'solid' });
  const dashedLeader = await contentOf({ ...base, arrowStyle: 'solid', leaderStyle: 'dashed' });
  const dottedLeader = await contentOf({ ...base, arrowStyle: 'solid', leaderStyle: 'dotted' });
  const lineOps = c => (c.match(/\bl\b/g) || []).length;
  check('虛線引線分段多於實線', lineOps(dashedLeader.content) > lineOps(solidLeader.content),
    lineOps(dashedLeader.content) + '>' + lineOps(solidLeader.content));
  check('點線引線分段多於虛線', lineOps(dottedLeader.content) > lineOps(dashedLeader.content));
  const legacy = await contentOf({ ...base }); // 舊文件無 arrowStyle 等欄位
  check('舊文件無新欄位匯出不報錯且有箭頭', legacy.out.length > 1000 &&
    legacy.content === streams.solid);
  const bogus = await contentOf({ ...base, arrowStyle: 'bogus', arrowSize: 99, leaderStyle: 'x' });
  check('不合法值正規化不報錯', bogus.out.length > 1000);
  console.log(`\n結果: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
