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

console.log(`\ncad-dwg: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
