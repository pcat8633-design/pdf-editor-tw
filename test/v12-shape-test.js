/* v12 形狀匯出測試：填滿（開關/色/透明度）與箭頭 6 形式存檔重開，
   檢查內容串流真的有填滿色與透明度（ExtGState），不是只有畫面預覽。
   執行：node test/v12-shape-test.js */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const PDFLib = require('@cantoo/pdf-lib');
const fontkit = require('@cantoo/fontkit');
const ExportCore = require('../src/export-core.js');
const V8 = require('../src/v8-core.js');

const ROOT = path.join(__dirname, '..');
const fontBytes = fs.readFileSync(path.join(ROOT, 'assets', 'NotoSansTC-Regular.otf'));
let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, detail || ''); }
}

function contentStreams(doc) {
  let out = '';
  doc.getPages().forEach(page => {
    const contents = page.node.Contents();
    const refs = contents && contents.asArray ? contents.asArray() : [contents];
    refs.forEach(ref => {
      const stream = doc.context.lookup(ref);
      if (!stream || !stream.getContents) return;
      let bytes = stream.getContents();
      try { bytes = zlib.inflateSync(bytes); } catch (e) { /* 未壓縮 */ }
      out += Buffer.from(bytes).toString('latin1') + '\n';
    });
  });
  return out;
}

(async () => {
  const src = await (async () => {
    const doc = await PDFLib.PDFDocument.create();
    doc.addPage([612, 792]);
    doc.addPage([612, 792]);
    return doc.save();
  })();
  const arrowStyles = ['solid', 'hollow', 'double', 'curved', 'thick', 'open'];
  const anns = [
    { type: 'rect', x: 60, y: 600, w: 160, h: 90, color: '#ff0000',
      lineWidth: 7.5, fill: '#00ff00', fillOpacity: 0.4, opacity: 1 },
    { type: 'ellipse', x: 300, y: 600, w: 160, h: 90, color: '#ff0000',
      lineWidth: 3, fill: '#0000ff', fillOpacity: 0.6, opacity: 1 },
    { type: 'polygon', points: [[60, 420], [220, 420], [140, 520]],
      color: '#ff0000', lineWidth: 2, fill: '#ffff00', fillOpacity: 0.5, opacity: 1 },
    { type: 'rect', x: 300, y: 420, w: 120, h: 80, color: '#123456',
      lineWidth: 2, fill: null, opacity: 1 }
  ];
  arrowStyles.forEach((style, i) => {
    anns.push({ type: 'arrow', arrowStyle: style,
      points: [[60, 380 - i * 50], [360, 380 - i * 50]],
      color: '#d32f2f', lineWidth: 4, fill: '#00ffff', fillOpacity: 0.5, opacity: 1 });
  });
  const pages = [
    { src: 0, srcIndex: 0, blank: false, rot: 0, anns },
    { src: 0, srcIndex: 1, blank: false, rot: 0, anns: [
      { type: 'text', text: '第二頁文字', x: 60, yTop: 720, w: 300, size: 16, color: '#000000' }
    ] }
  ];
  const out = await ExportCore.buildPdf({
    PDFLib, fontkit, fontBytes, sources: [src], sourceFields: [[]],
    pages, formValues: {}, metadata: {}
  });
  check('輸出非空', out.length > 3000, String(out.length));
  const doc = await PDFLib.PDFDocument.load(out);
  check('重開頁數', doc.getPageCount() === 2);
  const cs = contentStreams(doc);
  check('矩形填滿色綠色寫入 (0 1 0 rg)', /0 1 0 rg/.test(cs));
  check('橢圓填滿色藍色寫入 (0 0 1 rg)', /0 0 1 rg/.test(cs));
  check('多邊形填滿色黃色寫入 (1 1 0 rg)', /1 1 0 rg/.test(cs));
  let dictText = '';
  doc.context.enumerateIndirectObjects().forEach(([, obj]) => {
    try { dictText += obj.toString() + '\n'; } catch (e) { /* ignore */ }
  });
  check('填滿透明度 ExtGState 存在 (ca 0.4)', /\/ca 0\.4/.test(dictText),
    dictText.match(/\/ca [0-9.]+/g) && dictText.match(/\/ca [0-9.]+/g).join(','));
  check('箭頭描邊線寬 4 寫入', /(^|\s)4 w(\s|$)/.test(cs));
  check('粗線寬 7.5 寫入', /7\.5 w/.test(cs));
  /* 偏好設定新增 Ribbon 顯示項 */
  const toolbar = V8.PREF_CATEGORIES.find(c => c.id === 'toolbar');
  const keys = toolbar.settings.map(s => s.key);
  check('偏好設定含 ribbonIconSize/ribbonLabelMode',
    keys.includes('ribbonIconSize') && keys.includes('ribbonLabelMode'), keys.join(','));
  const merged = V8.mergePrefs({ ribbonIconSize: 'large', ribbonLabelMode: 'iconOnly' });
  check('mergePrefs 保留顯示設定', merged.ribbonIconSize === 'large' &&
    merged.ribbonLabelMode === 'iconOnly');
  const defaults = V8.prefDefaults();
  check('顯示設定預設中/圖示+文字', defaults.ribbonIconSize === 'medium' &&
    defaults.ribbonLabelMode === 'iconText');

  console.log('\nv12-shape-test: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
