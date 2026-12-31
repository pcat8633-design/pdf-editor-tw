/* CAD 雙向轉換：DXF 結構、向量 PDF 座標精度、圖片轉 DXF 標準圖層、
   AI 語意規格、UI/Rust 接線守門。執行：node test/cad-dwg-test.js */
'use strict';
const fs = require('fs');
const path = require('path');
const Cad = require('../src/cad-core.js');
const Img = require('../src/image-cad-core.js');
let pass = 0, fail = 0;
const check = (n, ok, d) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

/* 向量 PDF → DXF：座標精度（72pt = 25.4mm） */
const shapes = [
  { points: [[0, 0], [72, 0], [72, 72], [0, 72]], closed: true, layer: 'A-WALL' },
  { points: Array.from({ length: 36 }, (_, i) => {
      const a = i / 36 * Math.PI * 2;
      return [144 + 36 * Math.cos(a), 36 + 36 * Math.sin(a)];
    }), closed: true, layer: 'A-GLAZ' }
];
const r = Cad.pdfVectorToDxf(shapes, [{ text: '客廳', x: 10, y: 80, height: 12 }], { unit: 'mm' });
for (const sec of ['HEADER', 'TABLES', 'BLOCKS', 'ENTITIES', 'EOF'])
  check('DXF 結構含 ' + sec, r.dxf.includes('\n' + sec + '\n') || r.dxf.trimEnd().endsWith('EOF'));
check('OCG 圖層保留', r.dxf.includes('A-WALL') && r.dxf.includes('A-GLAZ'));
check('文字轉 MTEXT', r.dxf.includes('MTEXT') && r.dxf.includes('客廳'));
const parsed = Cad.parseDxf(r.dxf);
const wall = parsed.entities.find(e => e.layer === 'A-WALL');
check('座標精度 72pt=25.4mm', wall && Math.abs(wall.points[2][0] - 25.4) < 1e-6 &&
  Math.abs(wall.points[2][1] - 25.4) < 1e-6, JSON.stringify(wall && wall.points));
const circ = parsed.entities.find(e => e.type === 'circle');
check('近圓擬合真 CIRCLE', !!circ && Math.abs(circ.r - 12.7) < 0.01, JSON.stringify(circ));
check('單位 cm 換算', Math.abs(Cad.pdfVectorToDxf(shapes, [], { unit: 'cm' })
  .entities[0].points[2][0] - 2.54) < 1e-6);

/* DXF 解析：LINE/CIRCLE/ARC/TEXT/單位 */
const sample = ['0','SECTION','2','HEADER','9','$INSUNITS','70','5','0','ENDSEC',
  '0','SECTION','2','ENTITIES',
  '0','LINE','8','WALL','10','0','20','0','11','10','21','0',
  '0','CIRCLE','8','MECH','10','5','20','5','40','2',
  '0','ARC','8','MECH','10','5','20','5','40','3','50','0','51','90',
  '0','TEXT','8','ANNO','10','1','20','2','40','2.5','1','廚房',
  '0','ENDSEC','0','EOF',''].join('\n');
const p2 = Cad.parseDxf(sample);
check('DXF 解析圖元數', p2.entities.length === 4, String(p2.entities.length));
check('DXF 單位 cm→mm x10', Cad.insUnitsToMm(p2.insUnits) === 10);
check('DXF 文字解析', p2.entities.some(e => e.type === 'text' && e.text === '廚房'));

/* BLOCKS 圖塊定義不可混進 ENTITIES（原點幽靈圖塊回歸） */
const withBlock = ['0','SECTION','2','BLOCKS',
  '0','BLOCK','8','0','2','GHOST','10','0','20','0',
  '0','LINE','8','GHOST','10','0','20','0','11','5','21','5',
  '0','CIRCLE','8','GHOST','10','0','20','0','40','3',
  '0','ENDBLK','0','ENDSEC',
  '0','SECTION','2','ENTITIES',
  '0','LINE','8','WALL','10','100','20','100','11','110','21','100',
  '0','ENDSEC','0','EOF',''].join('\n');
const pb = Cad.parseDxf(withBlock);
check('BLOCKS 定義不混入圖元', pb.entities.length === 1 && pb.entities[0].layer === 'WALL',
  JSON.stringify(pb.entities));
check('幽靈圖塊不污染 bbox', pb.bbox && pb.bbox.minX === 100 && pb.bbox.minY === 100,
  JSON.stringify(pb.bbox));

/* 旋轉橢圓寫出保留 angle（往返解析角度/半軸不變） */
const ellDxf = Cad.dxfDocument([{ type: 'ellipse', layer: 'MECH', cx: 10, cy: 20,
  rx: 8, ry: 3, angle: Math.PI / 4 }]);
const ellBack = Cad.parseDxf(ellDxf).entities.find(e => e.type === 'ellipse');
check('旋轉橢圓往返保留角度', !!ellBack && Math.abs(ellBack.angle - Math.PI / 4) < 1e-6 &&
  Math.abs(ellBack.rx - 8) < 1e-6 && Math.abs(ellBack.ry - 3) < 1e-6,
  JSON.stringify(ellBack));
const ellFlat = Cad.parseDxf(Cad.dxfDocument([{ type: 'ellipse', layer: 'MECH',
  cx: 0, cy: 0, rx: 3, ry: 8 }])).entities.find(e => e.type === 'ellipse');
check('無角度直立橢圓仍正確', !!ellFlat && Math.abs(Math.abs(ellFlat.angle) - Math.PI / 2) < 1e-6 &&
  Math.abs(ellFlat.rx - 8) < 1e-6 && Math.abs(ellFlat.ry - 3) < 1e-6, JSON.stringify(ellFlat));

/* rx<ry 且帶 angle：群碼 40 必須 <=1，主軸轉 90° 指向較長軸 */
const ellTallDxf = Cad.dxfDocument([{ type: 'ellipse', layer: 'MECH', cx: 1, cy: 2,
  rx: 3, ry: 8, angle: 0.5 }]);
const ellLines = ellTallDxf.split('\n');
const ellIdx = ellLines.indexOf('ELLIPSE');
let ratio40 = null, majorVec = null;
for (let i = ellIdx + 1; i + 1 < ellLines.length && ellLines[i + 1] !== 'ENDSEC'; i += 2) {
  if (ellLines[i] === '40') ratio40 = parseFloat(ellLines[i + 1]);
  if (ellLines[i] === '11') majorVec = [parseFloat(ellLines[i + 1]), parseFloat(ellLines[i + 3])];
}
check('rx<ry 橢圓群碼40介於0到1', ratio40 !== null && ratio40 > 0 && ratio40 <= 1 &&
  Math.abs(ratio40 - 3 / 8) < 1e-6, String(ratio40));
check('rx<ry 橢圓主軸向量轉90度', !!majorVec &&
  Math.abs(majorVec[0] - 8 * Math.cos(0.5 + Math.PI / 2)) < 1e-5 &&
  Math.abs(majorVec[1] - 8 * Math.sin(0.5 + Math.PI / 2)) < 1e-5, JSON.stringify(majorVec));
const ellTallBack = Cad.parseDxf(ellTallDxf).entities.find(e => e.type === 'ellipse');
check('rx<ry 橢圓往返形狀不變', !!ellTallBack && Math.abs(ellTallBack.rx - 8) < 1e-5 &&
  Math.abs(ellTallBack.ry - 3) < 1e-5 &&
  Math.abs(ellTallBack.angle - (0.5 + Math.PI / 2)) < 1e-5, JSON.stringify(ellTallBack));

/* POINT 往返：parseDxf → dxfDocument → parseDxf 不拋錯、座標保留 */
const pointSample = ['0','SECTION','2','ENTITIES',
  '0','POINT','8','SURVEY','10','12.5','20','-3.25','30','0',
  '0','LINE','8','WALL','10','0','20','0','11','10','21','0',
  '0','ENDSEC','0','EOF',''].join('\n');
let pointBack = null, pointErr = null;
try {
  pointBack = Cad.parseDxf(Cad.dxfDocument(Cad.parseDxf(pointSample).entities))
    .entities.find(e => e.type === 'point');
} catch (err) { pointErr = err; }
check('POINT 往返不拋錯座標保留', !pointErr && !!pointBack && pointBack.layer === 'SURVEY' &&
  Math.abs(pointBack.x - 12.5) < 1e-6 && Math.abs(pointBack.y + 3.25) < 1e-6,
  pointErr ? pointErr.message : JSON.stringify(pointBack));
/* 未知型別/點數不足不中斷整批匯出 */
let guardOk = true;
try {
  const g = Cad.dxfDocument([{ type: 'unknown-thing', layer: 'X' },
    { type: 'polyline', layer: 'X', points: [[0, 0]] },
    { type: 'point', layer: 'X', x: 1, y: 1 }]);
  guardOk = Cad.parseDxf(g).entities.length === 1;
} catch (err) { guardOk = false; }
check('未知圖元防呆不中斷匯出', guardOk);

/* 圖片轉 DXF：腳踏車/濾器模擬圖 → 標準圖層 LWPOLYLINE/CIRCLE */
function canvas(w, h) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([255, 255, 255, 255], i * 4);
  return { width: w, height: h, data,
    set(x, y, rgb) { if (x >= 0 && y >= 0 && x < w && y < h) data.set([...rgb, 255], (y * w + x) * 4); } };
}
function bicycle() {
  const img = canvas(320, 200);
  const thick = (x, y, r, rgb) => { for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) img.set(x + dx, y + dy, rgb); };
  const line = (x1, y1, x2, y2, rgb) => {
    const n = Math.ceil(Math.hypot(x2 - x1, y2 - y1));
    for (let i = 0; i <= n; i++) thick(Math.round(x1 + (x2 - x1) * i / n), Math.round(y1 + (y2 - y1) * i / n), 2, rgb);
  };
  for (const cx of [70, 250]) for (let a = 0; a < Math.PI * 2; a += 0.01)
    thick(Math.round(cx + 48 * Math.cos(a)), Math.round(140 + 48 * Math.sin(a)), 2, [20, 20, 20]);
  line(70, 140, 150, 70, [180, 30, 30]); line(150, 70, 250, 140, [180, 30, 30]);
  line(165, 140, 70, 140, [180, 30, 30]);
  return img;
}
const bike = Img.imageToBlockDxf(bicycle(), { detail: 65, targetWidthMm: 1700, name: 'bicycle', mode: 'trace' });
const std = Cad.remapToStandardLayers(bike.block);
check('圖片圖塊標準圖層', std.entities.every(e => Cad.STANDARD_LAYERS.includes(e.layer)),
  [...new Set(std.entities.map(e => e.layer))].join(','));
const stdDxf = Img.blockToDxf(std);
check('標準圖層 DXF 分層 LWPOLYLINE', stdDxf.includes('LWPOLYLINE') &&
  Cad.STANDARD_LAYERS.some(L => stdDxf.includes(L)));

/* AI 語意規格：0–100 百分比、上限 20、非法退回 */
const spec = Cad.parseSemanticSpec(JSON.stringify({ category: 'equipment', parts: [
  { name: '筒身', shape: 'rect', layer: 'STRUCTURE', x: 30, y: 10, w: 40, h: 70 },
  { name: '壓力錶', shape: 'circle', layer: 'CIRCLES_MECH', x: 45, y: 5, w: 10, h: 10 },
  { name: '壞部件', shape: 'rect', layer: 'NOPE', x: 0, y: 0, w: 10, h: 10 }
] }));
check('語意規格驗證過濾', !!spec && spec.parts.length === 2);
const ents = Cad.semanticPartsToEntities(spec, 1000, 2000);
check('語意部件轉實體 CIRCLE', ents.some(e => e.type === 'circle' && e.layer === 'CIRCLES_MECH'));
check('語意 schema 上限 20', Cad.SEMANTIC_SCHEMA.properties.parts.maxItems === 20);
check('非法語意規格回 null', Cad.parseSemanticSpec('not json') === null);

/* 接線守門：Rust/commands/bridge/UI/偏好/打包清單 */
const cadRs = read('src-tauri/core-lib/src/cad.rs');
check('Rust 無 LibreDWG 相依', !/libredwg/i.test(read('src-tauri/core-lib/Cargo.toml')) &&
  cadRs.includes('嚴禁 GPLv3'));
check('Rust 引擎分級', cadRs.includes('accoreconsole') && cadRs.includes('ODAFileConverter') &&
  cadRs.includes('NO_ENGINE_DWG_GUIDE'));
check('commands 註冊', read('src-tauri/src/lib.rs').includes('commands::dwg_to_pdf') &&
  read('src-tauri/src/commands.rs').includes('pub async fn dxf_to_dwg'));
check('bridge 對映', read('src/renderer/bridge.js').includes("invoke('dwg_to_pdf'"));
const html = read('src/renderer/index.html');
check('Ribbon CAD 群組 3 按鈕', ['cadToPdf', 'pdfToCad', 'imageToCadBlock']
  .every(a => html.includes('data-act="' + a + '"')) && html.includes('>CAD</div>'));
check('cad-core 載入與打包', html.includes('../cad-core.js') &&
  read('scripts/prepare-tauri-frontend.js').includes("'cad-core.js'"));
check('偏好 CAD 設定', read('src/v8-core.js').includes("cadDefaultDwgVersion") &&
  read('src/v8-core.js').includes("cadScaleUnit"));
const app = read('src/renderer/app.js');
check('掃描警告與引擎誠實顯示', app.includes('掃描檔僅能輪廓描圖') && app.includes('偵測引擎'));
check('圖片即時預覽與 DWG 輸出', app.includes('icb-preview') && app.includes('cadDxfToDwg'));

/* 轉換遺失清單：跳過/近似/正規化逐項記錄，不默默丟東西 */
const lossDxf = ['0','SECTION','2','HEADER','9','$INSUNITS','70','0','0','ENDSEC',
  '0','SECTION','2','TABLES','0','TABLE','2','LAYER','70','2',
  '0','LAYER','2','A-HIDDEN','70','1','62','7','6','Continuous',
  '0','LAYER','2','WALL','70','0','62','7','6','Continuous','0','ENDTAB','0','ENDSEC',
  '0','SECTION','2','BLOCKS',
  '0','BLOCK','8','0','2','CHAIR','70','0','10','0','20','0',
  '0','LINE','8','0','10','0','20','0','11','5','21','5','0','ENDBLK','0','ENDSEC',
  '0','SECTION','2','ENTITIES',
  '0','INSERT','8','A-FURN','2','CHAIR','10','10','20','10',
  '0','INSERT','8','A-FURN','2','CHAIR','10','20','20','10',
  '0','HATCH','8','A-HATCH','10','0','20','0',
  '0','SPLINE','8','A-CURVE','70','8',
  '0','LINE','8','WALL','6','DASHED','62','1','370','50','10','0','20','0','11','10','21','0',
  '0','LINE','8','A-HIDDEN','10','0','20','5','11','10','21','5',
  '0','ARC','8','MECH','10','5','20','5','40','3','50','0','51','90',
  '0','LWPOLYLINE','8','WALL','90','2','70','0','10','0','20','0','42','0.5','10','10','20','0',
  '0','LWPOLYLINE','8','WALL','90','1','70','0','10','3','20','3',
  '0','MTEXT','8','ANNO','10','1','20','2','40','2.5','50','30','1','{\\fSimSun;廚房}',
  '0','POINT','8','SURVEY','10','1','20','1',
  '0','ENDSEC','0','EOF',''].join('\n');
const lp = Cad.parseDxf(lossDxf);
const byCode = c => lp.diagnostics.filter(d => d.code === c);
check('遺失清單 INSERT 已展開不跳過', !byCode('unsupported-entity')
  .some(d => d.entityType === 'INSERT') &&
  byCode('block-expanded').some(d => d.count === 2) &&
  lp.entities.filter(e => e.layer === 'A-FURN').length === 2,
  JSON.stringify(lp.diagnostics));
check('遺失清單 HATCH 跳過、SPLINE 近似', byCode('unsupported-entity')
  .some(d => d.entityType === 'HATCH' && d.kind === 'skipped') &&
  byCode('spline-polyline').some(d => d.entityType === 'SPLINE' && d.kind === 'approx'));
check('遺失清單線型顏色線寬近似', byCode('entity-style').length >= 1);
check('遺失清單凍結圖層提醒', byCode('hidden-layer')
  .some(d => d.layer === 'A-HIDDEN' && d.count === 1));
check('遺失清單圓弧與 bulge 近似', byCode('arc-segments').length === 1 &&
  byCode('polyline-bulge').length === 1);
check('遺失清單退化多段線跳過', byCode('degenerate-polyline')
  .some(d => d.count === 2)); // 1 頂點多段線＋無控制點 SPLINE
check('遺失清單 MTEXT 格式碼與旋轉保留', byCode('mtext-formatting').length === 1 &&
  lp.entities.some(e => e.type === 'text' && e.rotation === 30));
check('遺失清單圖塊定義與單位正規化', byCode('block-definitions')
  .some(d => d.count === 1) && byCode('unit-assumed-mm').length === 1);
check('遺失清單摘要計數', lp.summary.skipped >= 3 && lp.summary.approx >= 4 &&
  lp.summary.total === lp.diagnostics.reduce((a, d) => a + d.count, 0),
  JSON.stringify(lp.summary));
check('遺失清單文字格式可複製', Cad.formatDiagnostics(lp.diagnostics)
  .includes('【提醒】圖塊已展開繪製 ×2'));
const cleanParsed = Cad.parseDxf(r.dxf);
check('乾淨 DXF 無跳過項目', cleanParsed.summary.skipped === 0,
  JSON.stringify(cleanParsed.diagnostics));
const lossPdf = Cad.pdfVectorToDxf([
  { points: [[0,0]], layer: 'A' },
  { points: [[0,0],[10,0],[10,10]], closed: true, layer: 'B/WALL',
    paint: 'fillStroke', hasClip: true,
    segments: [{ op: 'c', pts: [[0,0],[5,5],[10,0]] }] }
], [{ text: '', x: 0, y: 0 }, { text: '客廳', x: 1, y: 2, height: 12 }], { unit: 'mm' });
const pdfCodes = lossPdf.diagnostics.map(d => d.code);
check('PDF轉CAD遺失清單齊全', ['degenerate-shape','empty-text',
  'clip-lost','hatch-boundary','text-style','layer-name-sanitized',
  'unit-converted'].every(c => pdfCodes.includes(c)) &&
  !['curve-polyline','fill-lost','shape-style'].some(c => pdfCodes.includes(c)), pdfCodes.join(','));
const diagApp = read('src/renderer/app.js');
check('完成視窗顯示遺失清單', diagApp.includes('conversionLossHtml') &&
  diagApp.includes('轉換遺失清單') && diagApp.includes('複製清單'));
check('三條 CAD 路徑都接遺失清單',
  (diagApp.match(/conversionLossHtml\(/g) || []).length >= 4);
check('遺失清單樣式存在', read('src/renderer/styles.css').includes('.conversion-loss-row'));

/* 儲存 log：完成視窗按鈕、文字檔內容含轉換資訊＋遺失清單逐項，
   依目前介面語言（繁中/English/Русский）輸出，不刪不覆寫。 */
const I18n = require('../src/i18n-core.js');
const logMeta = { type: 'DWG/DXF 轉 PDF', time: '2026-12-28 08:00',
  lines: [
    { label: '來源檔案', value: 'C:/drawings/floorplan.dxf' },
    { label: '輸出檔案', value: 'C:/drawings/floorplan.pdf' },
    { label: '使用引擎', value: '內建 DXF 渲染', translateValue: true },
    { label: '備註', value: '內建 DXF 渲染。', translateValue: true }
  ] };
const logOpts = loc => ({ locale: loc, translate: z => I18n.t(loc, z) });
const logZh = Cad.formatConversionLog(lp.diagnostics, logMeta, logOpts('zh-Hant'));
check('log 繁中含轉換資訊與逐項清單',
  logZh.includes('轉換紀錄') && logZh.includes('轉換類型：DWG/DXF 轉 PDF') &&
  logZh.includes('來源檔案：C:/drawings/floorplan.dxf') &&
  logZh.includes('輸出檔案：C:/drawings/floorplan.pdf') &&
  logZh.includes('遺失摘要：已跳過') &&
  logZh.includes('【提醒】圖塊已展開繪製 ×2') &&
  logZh.includes('所在圖層 A-HATCH'), logZh.slice(0, 200));
const logEn = Cad.formatConversionLog(lp.diagnostics, logMeta, logOpts('en'));
check('log English 依介面語言且無殘留中文',
  logEn.includes('Conversion log') && logEn.includes('Conversion type: DWG/DXF to PDF') &&
  logEn.includes('Source file: C:/drawings/floorplan.dxf') &&
  logEn.includes('Loss summary: Skipped') &&
  logEn.includes('[Note] Blocks expanded and drawn ×2') &&
  !/[\u4e00-\u9fff]/.test(logEn), logEn.slice(0, 200));
const logRu = Cad.formatConversionLog(lp.diagnostics, logMeta, logOpts('ru'));
check('log Русский 依介面語言且無殘留中文',
  logRu.includes('Журнал преобразования') &&
  logRu.includes('Тип преобразования: DWG/DXF в PDF') &&
  logRu.includes('Исходный файл: C:/drawings/floorplan.dxf') &&
  logRu.includes('Сводка потерь: Пропущено') &&
  logRu.includes('[Пропущено]') &&
  !/[\u4e00-\u9fff]/.test(logRu), logRu.slice(0, 200));
check('log 空清單誠實標示', Cad.formatConversionLog([], logMeta, logOpts('en'))
  .includes('No skipped or approximated items detected.'));
check('完成視窗有儲存 log 按鈕', diagApp.includes('conversion-loss-save-log') &&
  diagApp.includes('儲存 log') && diagApp.includes('bindConversionLossActions'));
check('儲存 log 不刪不覆寫同名自動改名',
  /conversion-loss-save-log[\s\S]{0,1200}noOverwrite: true/.test(diagApp) &&
  diagApp.includes('protectPaths: meta.protectPaths'));
check('三條路徑 log 都帶轉換資訊',
  (diagApp.match(/fileBase: baseName/g) || []).length >= 3 &&
  diagApp.includes("label: '來源檔案'") && diagApp.includes("label: '輸出檔案'"));
check('儲存 log 英俄字典同步',
  ['儲存 log', '轉換紀錄', '轉換類型', '來源檔案', '輸出檔案', '遺失摘要',
   '轉換 log 已儲存：', '已取消儲存 log', '儲存 log 失敗：']
    .every(k => k in I18n.DICT.en && k in I18n.DICT.ru));


/* DXF 品質：顏色線寬圖層/SPLINE/HATCH/文字樣式/裁切（wang 3229 近似回歸） */
const q = Cad.pdfVectorToDxf([{ points: [[0,0],[72,0],[72,72]], closed: true,
  paint: 'fillStroke', stroke: [1,0,0], fill: [0,0,1], lineWidth: 2, layer: 'WALL',
  dash: { array: [6,3], phase: 0 },
  segments: [{op:'m',pts:[[0,0]]},{op:'c',pts:[[24,72],[48,72],[72,0]]},{op:'l',pts:[[72,72]]},{op:'h',pts:[]}]},
  { points: [[200,200],[210,200]], closed: false, paint: 'stroke', layer: 'WALL',
    bbox: [200,200,10,0], clipRect: [0,0,100,100], hasClip: true,
    segments: [{op:'m',pts:[[200,200]]},{op:'l',pts:[[210,200]]}] }],
  [{ text: 'A1', x: 0, y: 0, height: 12, fontName: 'Arial', rotation: 30, color: [0,1,0] }], { unit: 'mm' });
check('DXF 真曲線 SPLINE', q.dxf.includes('\nSPLINE\n'));
check('DXF 填色 HATCH SOLID', q.dxf.includes('\nHATCH\n') && q.dxf.includes('SOLID'));
check('DXF 真色與線寬寫入', q.dxf.includes('\n420\n16711680') && /\n370\n70/.test(q.dxf));
/* LibreOffice 拒載回歸（wang 實檔）：缺 $EXTMIN/$EXTMAX 會被拒載，
   370 線寬任意整數（如 212/423）不合法、表頭缺 handle 無效。 */
{
  const big = Cad.pdfVectorToDxf([{ points: [[0,0],[1190,0],[1190,842]], closed: true,
    paint: 'stroke', stroke: [1,0,1], lineWidth: 6, layer: 'PIPE',
    segments: [{op:'m',pts:[[0,0]]},{op:'l',pts:[[1190,0]]},{op:'l',pts:[[1190,842]]},{op:'h',pts:[]}] }],
    [{ text: 'TANK', x: 100, y: 100, height: 24 }], { unit: 'mm', pageHeightPt: 842 });
  const pairs = big.dxf.trim().split('\n');
  const get = (code, after) => { const i = pairs.indexOf(after); return i >= 0 ? pairs[i + 2] : null; };
  check('DXF HEADER 有 EXTMIN/EXTMAX', big.dxf.includes('$EXTMIN') && big.dxf.includes('$EXTMAX'));
  check('DXF EXTMAX 涵蓋圖面範圍', parseFloat(get('10', '$EXTMAX')) >= 419 &&
    parseFloat(pairs[pairs.indexOf('$EXTMAX') + 4]) >= 296, big.dxf.slice(0, 300));
  const VALID_LW = new Set([0,5,9,13,15,18,20,25,30,35,40,50,53,60,70,80,90,100,106,120,140,158,200,211]);
  const lws = []; pairs.forEach((c, i) => { if (c === '370') lws.push(parseInt(pairs[i + 1], 10)); });
  check('DXF 線寬皆合法列舉值', lws.length > 0 && lws.every(w => VALID_LW.has(w)), lws.join(','));
  check('DXF 表頭有 handle 與 AcDbSymbolTable',
    /TABLE\n2\nLTYPE\n5\n[0-9A-F]+\n330\n0\n100\nAcDbSymbolTable/.test(big.dxf) &&
    /TABLE\n2\nLAYER\n5\n[0-9A-F]+\n330\n0\n100\nAcDbSymbolTable/.test(big.dxf));
  const seed = parseInt(pairs[pairs.indexOf('$HANDSEED') + 2], 16);
  const seedIdx = pairs.indexOf('$HANDSEED') + 1;
  const handles = []; pairs.forEach((c, i) => { if (c === '5' && i !== seedIdx) handles.push(parseInt(pairs[i + 1], 16)); });
  check('DXF HANDSEED 大於所有 handle', seed > Math.max(...handles), `seed=${seed}`);
}
check('DXF 圖層與線型表', q.dxf.includes('WALL') && q.dxf.includes('LTYPE') && q.dxf.includes('PDF-DASH'));
check('DXF 文字樣式旋轉顏色', q.dxf.includes('STYLE') && q.dxf.includes('Arial') && q.dxf.includes('\n50\n30'));
check('DXF 不再報顏色曲線填色遺失', !q.diagnostics.some(d => ['shape-style','curve-polyline','fill-lost','text-style'].includes(d.code)),
  JSON.stringify(q.diagnostics.map(d=>d.code)));
check('DXF 裁切外形狀跳過', q.diagnostics.some(d => d.code === 'clipped-out'));
const appSrc = read('src/renderer/app.js');
check('ODA 非商業授權明說', appSrc.includes('非商業用途免費') && appSrc.includes('商業使用需其授權'));

/* #384 PDF 轉 DXF/DWG 頁面範圍：目前／全部／自訂 */
check('CAD 頁面範圍三選項', ['cad-range-mode','目前頁面','全部頁面','自訂頁面','cad-range']
  .every(k => diagApp.includes(k)));
check('CAD 自訂範圍解析去重', diagApp.includes('Core2.parsePageRange') &&
  diagApp.includes('new Set(Core2.parsePageRange'));
check('CAD 每頁各輸出檔案', diagApp.includes("'-p' + (pi + 1)") &&
  diagApp.includes('savedList.push(saved)'));
check('CAD 掃描頁跳過彙報', diagApp.includes('scan-pages') && diagApp.includes('掃描頁已跳過'));

/* MTEXT 跳脫：{ } 與反斜線是格式碼字元，字面文字必須跳脫往返 */
function mtextChunks(dxf) {
  const lines = dxf.split('\n');
  let inM = false;
  const out = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    if (lines[i] === '0') { inM = lines[i + 1] === 'MTEXT'; continue; }
    if (inM && (lines[i] === '3' || lines[i] === '1')) out.push([lines[i], lines[i + 1]]);
  }
  return out;
}
const escText = 'A{B}C\\D \\P {x}\n第二行 {未閉合 \\';
const escDxf = Cad.dxfDocument([{ type: 'text', layer: 'ANNO', x: 1, y: 2, height: 3, text: escText }]);
check('MTEXT 寫出跳脫括號與反斜線', escDxf.includes('A\\{B\\}C\\\\D') &&
  escDxf.includes('\\\\P') && escDxf.includes('\\P第二行'), mtextChunks(escDxf).join('|'));
check('MTEXT 括號反斜線換行往返完整',
  Cad.parseDxf(escDxf).entities.find(e => e.type === 'text').text === escText);
const escOnly = Cad.parseDxf(Cad.dxfDocument([{ type: 'text', layer: 'ANNO',
  x: 0, y: 0, height: 3, text: 'A{B}\\C' }]));
check('跳脫字元不誤報格式碼移除', escOnly.entities[0].text === 'A{B}\\C' &&
  !escOnly.diagnostics.some(d => d.code === 'mtext-formatting'),
  JSON.stringify(escOnly.diagnostics));
check('cleanMtext 移除真格式碼保留文字',
  Cad.cleanMtext('{\\fSimSun;廚房}\\P第二行 \\L底線\\l \\C1;紅色') ===
  '廚房\n第二行 底線 紅色');
check('cleanMtext 還原跳脫且不吃無分號路徑',
  Cad.cleanMtext('\\{x\\} \\\\') === '{x} \\' &&
  Cad.cleanMtext('C:\\path') === 'C:\\path');
const textEnt = Cad.parseDxf(['0','SECTION','2','ENTITIES',
  '0','TEXT','8','ANNO','10','1','20','2','40','2.5','1','A{B}\\C',
  '0','ENDSEC','0','EOF',''].join('\n'));
check('TEXT 圖元括號反斜線字面保留',
  textEnt.entities[0].text === 'A{B}\\C', JSON.stringify(textEnt.entities));

/* MTEXT 長文字分段：群碼 3 每段 <=250、群碼 1 最後一段 <=250 */
const longText = '字'.repeat(600);
const longDxf = Cad.dxfDocument([{ type: 'text', layer: 'ANNO', x: 0, y: 0, height: 3, text: longText }]);
const longChunks = mtextChunks(longDxf);
check('長文字分段群碼3/1且每段<=250字元與250位元組',
  longChunks[longChunks.length - 1][0] === '1' &&
  longChunks.slice(0, -1).every(c => c[0] === '3') &&
  longChunks.every(c => c[1].length <= 250 && Buffer.byteLength(c[1], 'utf8') <= 250),
  longChunks.map(c => c[0] + ':' + c[1].length).join(','));
check('MTEXT 路徑與未知碼字面保留、真格式碼仍移除',
  Cad.cleanMtext('路徑 C:\\temp; 備註') === '路徑 C:\\temp; 備註' &&
  Cad.cleanMtext('A\\x;B') === 'A\\x;B' &&
  Cad.cleanMtext('{\\fArial;粗體} \\C1;紅字 \\H2.5x;大') === '粗體 紅字 大');
check('長文字分段往返完整',
  Cad.parseDxf(longDxf).entities.find(e => e.type === 'text').text === longText);
const escBoundary = 'a'.repeat(249) + '{' + 'b'.repeat(100);
const escBChunks = mtextChunks(Cad.dxfDocument([{ type: 'text', layer: 'A',
  x: 0, y: 0, height: 3, text: escBoundary }]));
check('分段不切斷跳脫序列', escBChunks[0][1].length === 249 &&
  escBChunks.map(c => c[1]).join('') === Cad.escapeMtext(escBoundary) &&
  Cad.parseDxf(Cad.dxfDocument([{ type: 'text', layer: 'A', x: 0, y: 0,
    height: 3, text: escBoundary }])).entities[0].text === escBoundary,
  escBChunks.map(c => c[1].length).join(','));
const surrogateBoundary = 'a'.repeat(249) + '\u{1F600}' + 'b'.repeat(50);
const surChunks = mtextChunks(Cad.dxfDocument([{ type: 'text', layer: 'A',
  x: 0, y: 0, height: 3, text: surrogateBoundary }]));
check('分段不切斷 surrogate pair', surChunks[0][1].length === 249 &&
  surChunks.every(c => c[1].length <= 250) &&
  Cad.parseDxf(Cad.dxfDocument([{ type: 'text', layer: 'A', x: 0, y: 0,
    height: 3, text: surrogateBoundary }])).entities[0].text === surrogateBoundary);
const spaceBoundary = 'a'.repeat(248) + '  ' + 'b'.repeat(100);
const spaceChunks = mtextChunks(Cad.dxfDocument([{ type: 'text', layer: 'A',
  x: 0, y: 0, height: 3, text: spaceBoundary }]));
check('分段邊界避開首尾空白且往返完整',
  spaceChunks.every(c => c[1].length <= 250 && !/^[ \t]|[ \t]$/.test(c[1])) &&
  Cad.parseDxf(Cad.dxfDocument([{ type: 'text', layer: 'A', x: 0, y: 0,
    height: 3, text: spaceBoundary }])).entities[0].text === spaceBoundary,
  spaceChunks.map(c => c[1].length).join(','));
const mixedLong = '{標註}\\路徑\n'.repeat(80);
check('長文字含括號反斜線換行往返完整',
  Cad.parseDxf(Cad.dxfDocument([{ type: 'text', layer: 'A', x: 0, y: 0,
    height: 3, text: mixedLong }])).entities[0].text === mixedLong);

/* 註解與表單文字收集：編輯器註解＋來源註解/Widget，座標 PDF pt y 向上 */
const collected = Cad.collectAnnotationTexts([
  { type: 'text', text: '編輯文字', x: 50, yTop: 800, w: 300, size: 14 },
  { type: 'note', text: '便籤內容', x: 10, y: 700, w: 175, h: 100, size: 12 },
  { type: 'callout', text: '標註內容', x: 200, y: 600, w: 160, h: 60, size: 12,
    points: [[100, 500]] },
  { type: 'formfield', fieldType: 'text', name: '姓名', x: 60, y: 640, w: 220, h: 26, fontSize: 14 },
  { type: 'formfield', fieldType: 'checkbox', name: '同意', x: 60, y: 600, w: 18, h: 18 },
  { type: 'formfield', fieldType: 'radiogroup', name: '性別', option: '男', x: 60, y: 560, w: 16, h: 16 },
  { type: 'formfield', fieldType: 'radiogroup', name: '性別', option: '女', x: 120, y: 560, w: 16, h: 16 },
  { type: 'note', text: '', x: 0, y: 0, w: 175, h: 100, size: 12 },
  { type: 'rect', x: 0, y: 0, w: 50, h: 50 },
  { type: 'link', x: 0, y: 0, w: 50, h: 20, url: 'https://example.invalid' }
], [
  { subtype: 'FreeText', rect: [100, 600, 300, 640],
    contentsObj: { str: '來源標註' }, defaultAppearanceData: { fontSize: 14 } },
  { subtype: 'Text', rect: [20, 500, 44, 524], contents: '來源便籤' },
  { subtype: 'Widget', rect: [60, 500, 280, 526], fieldName: '地址',
    fieldType: 'Tx', fieldValue: '舊地址' },
  { subtype: 'Widget', rect: [60, 460, 78, 478], fieldName: '訂閱',
    fieldType: 'Btn', checkBox: true, fieldValue: true },
  { subtype: 'Widget', rect: [60, 420, 76, 436], fieldName: '方案',
    fieldType: 'Btn', radioButton: true, buttonValue: '基本', fieldValue: '基本' },
  { subtype: 'Widget', rect: [120, 420, 136, 436], fieldName: '方案',
    fieldType: 'Btn', radioButton: true, buttonValue: '進階', fieldValue: '基本' },
  { subtype: 'Widget', rect: [60, 380, 280, 406], fieldName: '備註欄',
    fieldType: 'Tx', fieldValue: '' },
  { subtype: 'Highlight', rect: [0, 0, 100, 20], contents: '不轉的留言' },
  { subtype: 'Popup', rect: [44, 500, 244, 600] }
], { newFieldValues: { '姓名': '王小明', '同意': true, '性別': '男' },
     fieldValues: { '地址': '新地址' } });
const collectedTexts = collected.texts.map(t => t.text);
check('編輯器文字/便籤/標註轉 DXF texts',
  ['編輯文字', '便籤內容', '標註內容'].every(t => collectedTexts.includes(t)),
  collectedTexts.join(','));
check('編輯器表單目前值與勾選/單選轉換',
  collectedTexts.includes('王小明') && collectedTexts.includes('X') &&
  collectedTexts.includes('男') && !collectedTexts.includes('女'));
check('來源 FreeText/Text/Widget 轉換且目前值優先',
  ['來源標註', '來源便籤', '新地址', '基本'].every(t => collectedTexts.includes(t)) &&
  !collectedTexts.includes('舊地址') && !collectedTexts.includes('進階') &&
  !collectedTexts.includes('不轉的留言'), collectedTexts.join(','));
const noteText = collected.texts.find(t => t.text === '便籤內容');
const freeText = collected.texts.find(t => t.text === '來源標註');
check('註解座標 PDF pt 且 y 向上不翻轉',
  collected.texts[0].x === 50 && collected.texts[0].y === 786 &&
  noteText.x === 16 && noteText.y === 788 &&
  freeText.x === 102 && freeText.y === 626 && freeText.height === 14,
  JSON.stringify(collected.texts.slice(0, 2)));
const annInfo = collected.diagnostics.find(d => d.code === 'annotation-text-converted');
check('註解轉換 info 計數', !!annInfo && annInfo.kind === 'info' &&
  annInfo.count === collected.texts.length && collected.converted === collected.texts.length,
  JSON.stringify(collected.diagnostics));
check('空值與非文字註解計入 skipped',
  collected.diagnostics.some(d => d.code === 'annotation-empty' &&
    d.entityType === 'note' && d.count === 1) &&
  collected.diagnostics.some(d => d.code === 'annotation-empty' &&
    d.entityType === 'Widget' && d.count === 2) &&
  ['rect', 'link', 'Highlight'].every(t => collected.diagnostics.some(
    d => d.code === 'annotation-nontext' && d.entityType === t && d.count === 1)) &&
  !collected.diagnostics.some(d => d.entityType === 'Popup'),
  JSON.stringify(collected.diagnostics));
const annDxf = Cad.pdfVectorToDxf([], collected.texts, { unit: 'mm' });
const annBack = Cad.parseDxf(annDxf.dxf).entities.filter(e => e.type === 'text');
check('註解文字進 DXF 且座標換算正確',
  annBack.some(e => e.text === '便籤內容' &&
    Math.abs(e.y - 788 * 25.4 / 72) < 1e-6) &&
  annBack.some(e => e.text === '王小明') &&
  annBack.some(e => e.text === '來源標註'),
  JSON.stringify(annBack.map(e => e.text)));
check('app.js 接線收集註解與表單文字',
  appSrc.includes('collectAnnotationTexts') && appSrc.includes('getAnnotations()') &&
  appSrc.includes('annotation-read-failed') &&
  appSrc.includes('註解與表單欄位文字一併轉成 DXF 文字'));
check('DXF 轉 PDF 多行文字逐行繪製',
  appSrc.includes('segLines') && appSrc.includes("split('\\n')"));
check('註解診斷英俄字典同步',
  ['註解與表單文字已轉換', '空值註解或欄位未轉換', '非文字註解未轉換',
   '單選欄位位置無法判定未轉換', '來源註解讀取失敗未轉換']
    .every(k => k in I18n.DICT.en && k in I18n.DICT.ru));


/* #455 INSERT 圖塊展開：基點/旋轉/縮放/陣列/巢狀/ATTRIB/找不到/循環 */
function dxfOf(blocks, ents) {
  return ['0','SECTION','2','HEADER','9','$INSUNITS','70','4','0','ENDSEC',
    '0','SECTION','2','BLOCKS', ...blocks, '0','ENDSEC',
    '0','SECTION','2','ENTITIES', ...ents, '0','ENDSEC','0','EOF',''].join('\n');
}
const symBlock = ['0','BLOCK','8','0','2','SYM','10','5','20','5',
  '0','LINE','8','0','10','5','20','5','11','15','21','5',
  '0','CIRCLE','8','INNER','10','10','20','10','40','2',
  '0','ATTDEF','8','ANNO','10','5','20','0','40','2','2','TAG1','1','預設','70','0',
  '0','ENDBLK'];
const ins1 = Cad.parseDxf(dxfOf(symBlock,
  ['0','INSERT','8','ELEC','2','SYM','10','100','20','50']));
check('INSERT 展開基點偏移與圖層0繼承',
  ins1.entities.some(e => e.type === 'line' && e.layer === 'ELEC' &&
    e.points[0][0] === 100 && e.points[0][1] === 50 &&
    e.points[1][0] === 110 && e.points[1][1] === 50) &&
  ins1.entities.some(e => e.type === 'circle' && e.layer === 'INNER' &&
    e.cx === 105 && e.cy === 55 && e.r === 2) && ins1.expandedInserts === 1,
  JSON.stringify(ins1.entities));
check('INSERT 無 ATTRIB 時 ATTDEF 預設不繪製',
  !ins1.entities.some(e => e.type === 'text'));
const ins2 = Cad.parseDxf(dxfOf(symBlock,
  ['0','INSERT','8','ELEC','2','SYM','10','0','20','0','41','2','42','2','50','90',
   '66','1',
   '0','ATTRIB','8','ANNO','10','3','20','4','40','2.5','2','TAG1','1','K1',
   '0','SEQEND']));
const rotLine = ins2.entities.find(e => e.type === 'line');
check('INSERT 旋轉90縮放2倍座標換算', !!rotLine &&
  Math.abs(rotLine.points[0][0]) < 1e-9 && Math.abs(rotLine.points[0][1]) < 1e-9 &&
  Math.abs(rotLine.points[1][0]) < 1e-9 && Math.abs(rotLine.points[1][1] - 20) < 1e-9,
  JSON.stringify(rotLine));
check('ATTRIB 屬性文字以圖面座標繪製',
  ins2.entities.some(e => e.type === 'text' && e.text === 'K1' && e.x === 3 && e.y === 4));
const insArr = Cad.parseDxf(dxfOf(symBlock,
  ['0','INSERT','8','ELEC','2','SYM','10','0','20','0','70','3','71','2','44','20','45','30']));
check('INSERT 欄列陣列展開 3x2',
  insArr.entities.filter(e => e.type === 'line').length === 6 &&
  insArr.entities.some(e => e.type === 'line' && e.points[0][0] === 40 && e.points[0][1] === 30),
  JSON.stringify(insArr.entities.filter(e => e.type === 'line').map(e => e.points[0])));
const nested = Cad.parseDxf(dxfOf([...symBlock,
  '0','BLOCK','8','0','2','OUTER','10','0','20','0',
  '0','INSERT','8','0','2','SYM','10','10','20','10',
  '0','INSERT','8','0','2','SYM','10','30','20','10',
  '0','ENDBLK'],
  ['0','INSERT','8','ELEC','2','OUTER','10','100','20','100']));
check('巢狀圖塊遞迴展開',
  nested.entities.filter(e => e.type === 'line').length === 2 &&
  nested.entities.some(e => e.type === 'line' && e.points[0][0] === 110),
  JSON.stringify(nested.entities));
const missing = Cad.parseDxf(dxfOf([],
  ['0','INSERT','8','ELEC','2','NOPE','10','0','20','0']));
check('圖塊定義找不到列入遺失清單', missing.entities.length === 0 &&
  missing.diagnostics.some(d => d.code === 'block-not-found' && d.kind === 'skipped'));
const cyclic = Cad.parseDxf(dxfOf(
  ['0','BLOCK','8','0','2','LOOP','10','0','20','0',
   '0','LINE','8','0','10','0','20','0','11','1','21','1',
   '0','INSERT','8','0','2','LOOP','10','5','20','5','0','ENDBLK'],
  ['0','INSERT','8','ELEC','2','LOOP','10','0','20','0']));
check('循環巢狀圖塊停止展開不無限遞迴',
  cyclic.entities.filter(e => e.type === 'line').length === 1 &&
  cyclic.diagnostics.some(d => d.code === 'block-cycle'));
const mirror = Cad.parseDxf(dxfOf(symBlock,
  ['0','INSERT','8','ELEC','2','SYM','10','0','20','0','41','-1','42','1']));
check('鏡射插入座標正確且文字近似彙報',
  mirror.entities.some(e => e.type === 'line' && e.points[1][0] === -10));
const nonUniform = Cad.parseDxf(dxfOf(symBlock,
  ['0','INSERT','8','ELEC','2','SYM','10','0','20','0','41','2','42','1']));
check('非等比縮放圓變橢圓',
  nonUniform.entities.some(e => e.type === 'ellipse' && Math.abs(e.rx - 4) < 1e-9 &&
    Math.abs(e.ry - 2) < 1e-9), JSON.stringify(nonUniform.entities));
/* #456 複驗邊界：空圖塊巨大陣列/隱形屬性/OCS 鏡射/鏡射文字正向 */
const emptyBlock = ['0','BLOCK','8','0','2','EMPTY','10','0','20','0','0','ENDBLK'];
const t0 = Date.now();
const hugeArr = Cad.parseDxf(dxfOf(emptyBlock,
  ['0','INSERT','8','ELEC','2','EMPTY','10','0','20','0',
   '70','100000','71','100000','44','10','45','10']));
check('空圖塊巨大陣列不卡死且列遺失清單', Date.now() - t0 < 5000 &&
  hugeArr.entities.length === 0 &&
  hugeArr.diagnostics.some(d => d.code === 'block-expansion-limit' && d.kind === 'skipped'),
  String(Date.now() - t0) + 'ms');
const attrBlock = ['0','BLOCK','8','0','2','ATTRB','10','0','20','0',
  '0','ATTDEF','8','ANNO','10','0','20','10','40','2','2','C1','1','可見常數','70','2',
  '0','ATTDEF','8','ANNO','10','0','20','20','40','2','2','C2','1','隱形常數','70','3',
  '0','ENDBLK'];
const invis = Cad.parseDxf(dxfOf(attrBlock,
  ['0','INSERT','8','ELEC','2','ATTRB','10','0','20','0','66','1',
   '0','ATTRIB','8','ANNO','10','1','20','1','40','2','2','T1','1','隱形值','70','1',
   '0','ATTRIB','8','ANNO','10','2','20','2','40','2','2','T2','1','顯示值','70','0',
   '0','SEQEND']));
check('隱形 ATTRIB 與隱形常數 ATTDEF 不繪製',
  invis.entities.some(e => e.type === 'text' && e.text === '顯示值') &&
  invis.entities.some(e => e.type === 'text' && e.text === '可見常數') &&
  !invis.entities.some(e => e.type === 'text' &&
    (e.text === '隱形值' || e.text === '隱形常數')),
  JSON.stringify(invis.entities.filter(e => e.type === 'text').map(e => e.text)));
const ocs = Cad.parseDxf(dxfOf(symBlock,
  ['0','INSERT','8','ELEC','2','SYM','10','100','20','50','210','0','220','0','230','-1',
   '66','1',
   '0','ATTRIB','8','ANNO','10','3','20','4','40','2.5','2','TAG1','1','K1',
   '210','0','220','0','230','-1',
   '0','SEQEND']));
const ocsLine = ocs.entities.find(e => e.type === 'line');
const ocsText = ocs.entities.find(e => e.type === 'text' && e.text === 'K1');
check('OCS 230=-1 圖塊鏡射換算', !!ocsLine &&
  ocsLine.points[0][0] === -100 && ocsLine.points[0][1] === 50 &&
  ocsLine.points[1][0] === -110 && ocsLine.points[1][1] === 50 &&
  ocs.entities.some(e => e.type === 'circle' && e.cx === -105 && e.cy === 55),
  JSON.stringify(ocs.entities));
check('OCS 鏡射 ATTRIB 位置換算且文字正向', !!ocsText &&
  ocsText.rotation === 0 && ocsText.x <= -3 && ocsText.y === 4,
  JSON.stringify(ocsText));
const ocsProj = Cad.parseDxf(dxfOf(symBlock,
  ['0','INSERT','8','ELEC','2','SYM','10','0','20','0','210','1','220','0','230','0']));
check('擠出方向非 Z 軸列提醒清單',
  ocsProj.diagnostics.some(d => d.code === 'ocs-extrusion-projection' && d.kind === 'approx'));
const textBlock = ['0','BLOCK','8','0','2','TXTB','10','0','20','0',
  '0','TEXT','8','ANNO','10','5','20','0','40','2','1','K1','50','0',
  '0','ENDBLK'];
const mirrorText = Cad.parseDxf(dxfOf(textBlock,
  ['0','INSERT','8','ELEC','2','TXTB','10','0','20','0','41','-1','42','1']));
const mt = mirrorText.entities.find(e => e.type === 'text');
check('鏡射圖塊文字正向可讀不倒置', !!mt && mt.rotation === 0 && mt.x <= -5 &&
  mirrorText.diagnostics.some(d => d.code === 'mirrored-text'),
  JSON.stringify(mt));
/* #455 前端錯誤字串/Rust ODA 失敗訊息/DXF 結構守門 */
check('前端 errText 處理 Tauri 字串錯誤', diagApp.includes('function errText(err)') &&
  diagApp.includes("esc(errText(err))") && !/esc\(err\.message\)/.test(diagApp) &&
  diagApp.includes("return (err && err.message) || String(err"));
const cadRs2 = read('src-tauri/core-lib/src/cad.rs');
check('Rust ODA 失敗訊息不空白且暫存檔名 ASCII',
  cadRs2.includes('oda_failure_message') && cadRs2.includes('ODA 沒有輸出錯誤訊息') &&
  cadRs2.includes('format!("input.{}"'));
const structDxf = Cad.dxfDocument([{ type: 'line', layer: 'WALL', points: [[0,0],[10,10]] },
  { type: 'text', layer: 'ANNO', x: 1, y: 2, height: 3, text: '中文標註' }]);
check('DXF 結構含 BLOCK_RECORD/Paper_Space/OBJECTS/AC1021',
  structDxf.includes('BLOCK_RECORD') && structDxf.includes('*Paper_Space') &&
  structDxf.includes('OBJECTS') && structDxf.includes('AC1021'));
check('新圖塊診斷英俄字典同步',
  ['圖塊已展開繪製','圖塊定義找不到未繪製','圖塊循環巢狀未展開',
   '圖塊展開數量超過上限','曲線以控制點折線近似','鏡射圖塊文字以正向繪製',
   '擠出方向非 Z 軸以平面投影繪製']
    .every(k => k in I18n.DICT.en && k in I18n.DICT.ru));


/* 黑團/比例/直徑符號：%% 解碼、對齊寬度、空間分開、置中比例 */
const dec = Cad.decodeCadText('3%%C4W %%o5.5%%ox2, R%%U<%%U50 45%%d %%p0.1');
check('%%c 直徑與 %%d/%%p 解碼', dec.text === '3Ø4W 5.5x2, R<50 45° ±0.1', dec.text);
check('%%o 上劃線段保留供繪製', dec.segments.some(g =>
  g.text === '5.5' && g.overline) && dec.segments.some(g =>
  g.text === '<' && g.underline), JSON.stringify(dec.segments));
check('MTEXT 上劃線與格式碼解碼',
  Cad.cleanMtext('{\\fSimSun;\\O5.5\\o} \\U+00D830') === '5.5 Ø30');
const txtDxf = dxfOf([], ['0','TEXT','8','ANNO','10','100','20','50','40','3',
  '41','0.7','72','2','73','3','11','120','21','60','1','%%o14%%o']);
const txtEnt = Cad.parseDxf(txtDxf).entities.find(e => e.type === 'text');
check('TEXT 對齊點/寬度係數/上劃線解析', !!txtEnt && txtEnt.text === '14' &&
  txtEnt.halign === 2 && txtEnt.valign === 3 && txtEnt.alignX === 120 &&
  txtEnt.alignY === 60 && Math.abs(txtEnt.widthFactor - 0.7) < 1e-9 &&
  txtEnt.segments[0].overline, JSON.stringify(txtEnt));
const mixed = Cad.parseDxf(dxfOf([], [
  '0','LINE','8','M','10','0','20','0','11','10000','21','5000',
  '0','LINE','8','P','67','1','410','Layout1','10','0','20','0','11','420','21','297',
  '0','TEXT','8','P','67','1','410','Layout1','10','10','20','10','40','3','1','圖框']));
check('模型/圖紙混雜無視埠分頁籤建頁不擠黑團',
  mixed.entities.length === 1 && mixed.entities[0].layer === 'M' &&
  mixed.pages.length === 2 &&
  mixed.pages[0].name === '模型' && mixed.pages[0].entityCount === 1 &&
  mixed.pages[1].name === 'Layout1' && mixed.pages[1].entityCount === 2,
  JSON.stringify(mixed.layouts));
const vpDxf = Cad.parseDxf(dxfOf([], [
  '0','LINE','8','M','10','0','20','0','11','1000','21','500',
  '0','TEXT','8','M','10','500','20','250','40','25','1','%%C30',
  '0','LINE','8','P','67','1','410','Layout1','10','0','20','0','11','420','21','297',
  '0','VIEWPORT','8','VP','67','1','410','Layout1','10','210','20','148.5',
  '40','400','41','280','12','500','22','250','45','560','68','2','69','2']));
const vpLine = vpDxf.entities.find(e => e.type === 'line' && e.layer === 'M');
const vpText = vpDxf.entities.find(e => e.type === 'text');
check('視埠把模型圖依比例變換進圖紙並附裁切框', !!vpLine &&
  Math.abs(vpLine.points[0][0] - (210 - 500 * 0.5)) < 1e-9 &&
  Math.abs(vpLine.points[1][0] - (210 + 500 * 0.5)) < 1e-9 &&
  vpLine.clipRect && vpLine.clipRect.maxX === 410 &&
  vpText && vpText.text === 'Ø30' && Math.abs(vpText.height - 12.5) < 1e-9 &&
  vpDxf.diagnostics.some(d => d.code === 'paper-space-viewport'),
  JSON.stringify(vpDxf.entities));
const fit = Cad.fitToPage({ minX: 0, minY: 0, maxX: 2000, maxY: 500 },
  1190.55, 841.89, 36, 1);
check('等比置中上下左右留白對稱', Math.abs(fit.offsetX - 36) < 1e-6 &&
  Math.abs(fit.offsetY - (841.89 - fit.heightPt) / 2) < 1e-9 &&
  fit.offsetY > 200, JSON.stringify(fit));
check('字級照比例無 4pt 下限（黑團真因）', 3 * fit.k < 2 &&
  diagApp.includes('const tSize = Math.max(0.05, S(e.height || 2.5))') &&
  !diagApp.includes('Math.max(4, S(e.height'));
check('繪製端細線/置中/上下劃線/裁切守門',
  diagApp.includes('const hair = 0.3') &&
  diagApp.includes('CadCore.fitToPage') &&
  diagApp.includes('sg.overline') && diagApp.includes('e.clipRect') &&
  diagApp.includes('widthFactor'));
check('新空間診斷英俄字典同步',
  ['已依圖紙版面視埠繪製','全部頁籤已列出可勾選轉換','空白頁籤預設不勾選',
   '已依勾選頁籤逐頁轉換','AutoCAD 直接出圖只出目前版面',
   '選擇要轉換的頁籤','圖紙版面','轉換頁籤']
    .every(k => k in I18n.DICT.en && k in I18n.DICT.ru));

/* #464 全部頁籤：OBJECTS LAYOUT 名稱/順序/紙張、逐版面視埠、空白頁籤 */
const layoutObj = (name, order, w, h) => ['0','LAYOUT','5','AA','330','0',
  '100','AcDbPlotSettings','1','','2','DWG To PDF.pc3','4','ISO A3',
  '44',String(w),'45',String(h),'73','0',
  '100','AcDbLayout','1',name,'70','0','71',String(order)];
const multiDxf = ['0','SECTION','2','ENTITIES',
  '0','LINE','8','M','10','0','20','0','11','1000','21','500',
  '0','LINE','8','P','67','1','410','SheetA','10','0','20','0','11','420','21','297',
  '0','VIEWPORT','8','VP','67','1','410','SheetA','10','210','20','148.5',
  '40','400','41','280','12','500','22','250','45','560','68','2','69','2',
  '0','TEXT','8','P','67','1','410','SheetB','10','10','20','10','40','5','1','B sheet',
  '0','VIEWPORT','8','VP','67','1','410','SheetB','10','148','20','105',
  '40','260','41','180','12','250','22','125','45','280','68','2','69','3',
  '0','ENDSEC','0','SECTION','2','OBJECTS',
  ...layoutObj('Model',0,420,297), ...layoutObj('SheetB',2,297,210),
  ...layoutObj('SheetA',1,420,297), ...layoutObj('SheetC',3,420,297),
  '0','ENDSEC','0','EOF'].join('\n');
const multi = Cad.parseDxf(multiDxf);
check('頁籤依順序列出模型與全部版面',
  multi.layouts.map(l => l.name).join(',') === '模型,SheetA,SheetB,SheetC',
  JSON.stringify(multi.layouts.map(l => l.name)));
check('版面紙張尺寸解析', multi.layouts[1].paperWidthMm === 420 &&
  multi.layouts[2].paperWidthMm === 297 && multi.layouts[2].paperHeightMm === 210);
check('每版面各自視埠變換模型圖',
  multi.pages[1].entityCount === 2 && multi.pages[2].entityCount === 2 &&
  multi.pages[2].entities.some(e => e.layer === 'M' && e.clipRect),
  JSON.stringify(multi.pages.map(pg => [pg.name, pg.entityCount])));
check('空白頁籤標示 empty', multi.layouts[3].empty === true &&
  multi.diagnostics.some(d => d.code === 'empty-layout' && d.count === 1));
check('頁籤診斷 layouts-listed', multi.diagnostics.some(
  d => d.code === 'layouts-listed' && d.count === 4));
const noObj = Cad.parseDxf(dxfOf([], [
  '0','LINE','8','M','10','0','20','0','11','100','21','50',
  '0','LINE','8','P','67','1','410','Layout1','10','0','20','0','11','420','21','297',
  '0','LINE','8','P','67','1','410','Layout2','10','0','20','0','11','420','21','297']));
check('無 OBJECTS 退回 410 版面名列頁籤',
  noObj.layouts.map(l => l.name).join(',') === '模型,Layout1,Layout2',
  JSON.stringify(noObj.layouts.map(l => l.name)));
check('勾選視窗與逐頁籤出頁守門',
  diagApp.includes('chooseCadLayouts') &&
  diagApp.includes('cad-layout-check') &&
  diagApp.includes('selectedLayoutIds') &&
  diagApp.includes('selPages.forEach(drawPage)') &&
  diagApp.includes("PDFHexString.fromText(pg.name)") &&
  diagApp.includes('autocad-current-layout'));
check('Rust ODA 優先可勾選頁籤',
  read('src-tauri/core-lib/src/cad.rs').includes('oda_preferred_over_autocad_for_layout_selection'));

/* 複驗補：英/俄備註與空白頁籤不得半中文亂譯（空白曾譯成 space） */
check('頁籤備註英俄無殘留中文', [
  '已用 ODA File Converter 把 DWG 轉成 DXF，再以內建渲染出 PDF，全部頁籤可勾選轉換。',
  '已用內建 DXF 渲染轉 PDF（線條/圓/文字/圖層），全部頁籤可勾選轉換。',
  '已用 AutoCAD（accoreconsole）出圖為 PDF（只出目前版面；安裝 ODA File Converter 後可勾選全部頁籤轉換）。',
  'ODA 橋接未成功（timeout），已改用 AutoCAD 直接出圖（只出目前版面）。',
  '圖紙版面・空白頁籤'
].every(k => !/[一-鿿]/.test(I18n.t('en', k)) && !/[一-鿿]/.test(I18n.t('ru', k)) &&
  !/space|пробел/.test(I18n.t('en', k) + I18n.t('ru', k))));
check('只選一頁籤仍有書籤守門',
  diagApp.includes('selPages.length > 1 || allPages.length > 1') &&
  diagApp.includes('layoutNames && layoutNames.length'));

console.log(`\ncad-dwg: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
