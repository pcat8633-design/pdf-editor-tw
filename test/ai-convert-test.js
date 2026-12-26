/* #238 第一期：AI 轉換核心測試 */
const assert = require('assert');
const C = require('../src/ai-convert-core.js');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

// 型別辨識
ok(C.classifyCellValue('1,234.50').value === 1234.5, 'number');
ok(C.classifyCellValue('12.5%').type === 'percent', 'percent');
ok(C.classifyCellValue('NT$8,800').type === 'currency', 'currency');
ok(C.classifyCellValue('2026-12-26').type === 'date', 'date');
ok(C.classifyCellValue('民國115/12/26').value === '2026-12-26', 'roc date');
ok(C.classifyCellValue('(500)').value === -500, 'paren negative');
ok(C.classifyCellValue('0912345678').type === 'text', 'phone stays text');

// 表格歸位
const t = C.itemsToTable([
  { str: '品名', x: 0, y: 0, h: 12 }, { str: '金額', x: 200, y: 0, h: 12 },
  { str: '蘋果', x: 0, y: 20, h: 12 }, { str: '1,200', x: 200, y: 20, h: 12 },
]);
ok(t.cols === 2 && t.rows[1][0] === '蘋果', 'table grid');
ok(t.typedRows[1][1].value === 1200, 'table typed');

// 文件結構
const s = C.blocksToStructure([
  { text: '大標題', size: 24 }, { text: '小標', size: 16 },
  { text: '內文段落文字', size: 12 }, { text: '• 項目一', size: 12 },
]);
ok(s[0].kind === 'heading' && s[0].level === 1, 'h1');
ok(s[2].kind === 'paragraph' && s[3].kind === 'list', 'para/list');

// 建築分層：牆雙線、窗三線、門弧+扇、尺寸文字
const ents = [
  { type: 'line', x1: 0, y1: 0, x2: 300, y2: 0 },
  { type: 'line', x1: 0, y1: 12, x2: 300, y2: 12 },
  { type: 'line', x1: 0, y1: 100, x2: 120, y2: 100 },
  { type: 'line', x1: 0, y1: 106, x2: 120, y2: 106 },
  { type: 'line', x1: 0, y1: 112, x2: 120, y2: 112 },
  { type: 'arc', cx: 400, cy: 0, r: 60, start: 0, end: Math.PI / 2 },
  { type: 'line', x1: 400, y1: 0, x2: 460, y2: 0 },
  { type: 'text', x: 140, y: -25, text: '3000' },
  { type: 'text', x: 50, y: 50, text: '客廳' },
  { type: 'line', x1: 0, y1: -30, x2: 300, y2: -30 },
];
const r = C.classifyArchEntities(ents);
ok(r.counts.WALL >= 2, 'wall ' + JSON.stringify(r.counts));
ok(r.counts.WINDOW >= 2, 'window ' + JSON.stringify(r.counts));
ok(r.counts.DOOR === 2, 'door ' + JSON.stringify(r.counts));
ok(r.counts.DIM >= 2 && r.counts.TEXT === 1, 'dim text+line/text ' + JSON.stringify(r.counts));

// 比例：3000mm 對 300 單位 = 10 mm/unit
const sc = C.estimateScale(ents);
ok(sc && Math.abs(sc.mmPerUnit - 10) < 0.01, 'scale ' + JSON.stringify(sc));

// polyline 施工圖分層 + 比例標註
const pr = C.classifyArchEntities([
 {type:'polyline',points:[[0,0],[200,0]],closed:false},
 {type:'polyline',points:[[0,10],[200,10]],closed:false},
 {type:'polyline',points:[[0,20],[200,20]],closed:false},
 {type:'arc',cx:300,cy:0,r:80,start:0,end:1.57},
 {type:'polyline',points:[[300,0],[380,0]],closed:false}]);
ok((pr.counts.WINDOW||0)+(pr.counts.WALL||0) >= 2, 'polyline wall/window '+JSON.stringify(pr.counts));
ok(pr.counts.DOOR >= 1, 'polyline door '+JSON.stringify(pr.counts));
const ls = C.estimateScale([{type:'text',x:0,y:0,text:'比例 1:100'}]);
ok(ls && ls.label==='1:100' && ls.reliable && Math.abs(ls.mmPerUnit-35.28)<0.1, 'scale label '+JSON.stringify(ls));
ok(sc.reliable === false, 'scale unreliable flagged');

// AI JSON 解析與防幻覺
ok(C.parseAiStructure('前言 {"blocks":[{"kind":"heading","level":1,"text":"題"}]}', 'doc').blocks.length === 1, 'ai doc');
ok(C.parseAiStructure('不是JSON', 'doc') === null, 'ai reject');
ok(C.parseAiStructure('{"walls":[]}', 'arch').doors.length === 0, 'ai arch defaults');
ok(C.aiPrompt('arch').includes('walls'), 'prompt');

// 第二期：AI 結構 -> blocks（連續 list 合併、表格字串化）
const bl = C.structureToBlocks({ blocks: [
  { kind: 'heading', level: 9, text: '題' },
  { kind: 'list', text: '一' }, { kind: 'list', text: '二' },
  { kind: 'table', rows: [['a', 1], ['b', null]] },
  { kind: 'paragraph', text: '文' },
]});
ok(bl[0].level === 3 && bl[1].type === 'list' && bl[1].items.length === 2, 'structure blocks');
ok(bl[2].rows[0][1] === '1' && bl[2].rows[1][1] === '', 'table stringify');

// 第二期：掃描 AI 辨識 -> 圖元（牆雙線/窗三線/門弧扇/尺寸，y 翻轉，幻覺丟棄）
const aiArch = C.parseAiStructure(JSON.stringify({
  walls: [{ x1: 0, y1: 100, x2: 400, y2: 100, thickness_mm: 120 },
          { x1: 99999, y1: 0, x2: 0, y2: 0 }],
  windows: [{ x1: 100, y1: 100, x2: 220, y2: 100, width_mm: 1200 }],
  doors: [{ x: 300, y: 100, width_mm: 900, swing: 'right' }],
  dimensions: [{ text: '4000', x: 200, y: 60 }],
  scale_mm_per_px: 10,
}), 'arch');
const ae = C.archAiToEntities(aiArch, { imgW: 800, imgH: 600, pageW: 800, pageH: 600 });
ok(ae.counts.WALL === 2 && ae.counts.WINDOW === 3, 'ai wall/window ' + JSON.stringify(ae.counts));
ok(ae.counts.DOOR === 2 && ae.counts.DIM === 1, 'ai door/dim');
const wallLine = ae.entities.find(e => e.layer === 'WALL');
ok(Math.abs(wallLine.y1 - 500) < 10, 'y flipped to page coords ' + wallLine.y1);
ok(C.archAiToEntities(null, {}).entities.length === 0, 'null safe');

// 流程圖向量分層：方框+菱形+箭頭+框內文字
const flowEnts=[
 {type:'line',x1:100,y1:500,x2:300,y2:500},{type:'line',x1:100,y1:440,x2:300,y2:440},
 {type:'line',x1:100,y1:440,x2:100,y2:500},{type:'line',x1:300,y1:440,x2:300,y2:500},
 {type:'line',x1:200,y1:380,x2:300,y2:320},{type:'line',x1:200,y1:380,x2:100,y2:320},
 {type:'line',x1:100,y1:320,x2:200,y2:260},{type:'line',x1:300,y1:320,x2:200,y2:260},
 {type:'line',x1:200,y1:440,x2:200,y2:380},
 {type:'line',x1:200,y1:380,x2:192,y2:392},{type:'line',x1:200,y1:380,x2:208,y2:392},
 {type:'text',x:170,y:465,text:'處理步驟'},{type:'text',x:180,y:315,text:'合格?'},
 {type:'text',x:20,y:20,text:'標題'}];
const fr=C.classifyFlowEntities(flowEnts);
ok(fr.boxes===1 && fr.counts.FLOW_BOX===4,'flow box '+JSON.stringify(fr.counts));
ok(fr.diamonds===1 && fr.counts.FLOW_DECISION===4,'flow diamond '+JSON.stringify(fr.counts));
ok(fr.counts.FLOW_ARROW===3,'flow arrow '+JSON.stringify(fr.counts));
ok(fr.counts.FLOW_TEXT===2 && fr.counts.TEXT===1,'flow text');
// 掃描流程圖 AI
const aiFlow=C.parseAiStructure(JSON.stringify({nodes:[
 {id:'a',type:'start',x:300,y:50,w:200,h:60,text:'開始'},
 {id:'b',type:'decision',x:280,y:200,w:240,h:120,text:'合格?'},
 {id:'c',type:'process',x:300,y:420,w:200,h:60,text:'出貨'},
 {id:'bad',type:'process',x:99999,y:0,w:10,h:10,text:'幻覺'}],
 edges:[{from:'a',to:'b',label:''},{from:'b',to:'c',label:'是'},{from:'b',to:'nope'}]}),'flow');
ok(aiFlow.nodes.length===4 && C.aiPrompt('flow').includes('decision'),'flow prompt/parse');
const fe=C.flowAiToEntities(aiFlow,{imgW:800,imgH:600,pageW:800,pageH:600});
ok(fe.counts.FLOW_BOX===8 && fe.counts.FLOW_DECISION===4,'ai flow shapes '+JSON.stringify(fe.counts));
ok(fe.counts.FLOW_ARROW===6 && fe.counts.FLOW_TEXT===4,'ai flow arrows/text');
ok(C.flowAiToEntities(null,{}).entities.length===0,'flow null safe');

// 設備圖塊：AI symbols 分類/同類共用 BLOCK/信心度/幻覺丟棄
const aiEq = C.parseAiStructure(JSON.stringify({ walls: [], symbols: [
  { type: 'valve', x: 100, y: 100, w: 40, h: 30, confidence: 0.92, label: 'V-1' },
  { type: 'valve', x: 300, y: 100, w: 40, h: 30, confidence: 0.45 },
  { type: 'pump', x: 500, y: 300, w: 60, h: 60, rotation: 90, confidence: 0.8 },
  { type: 'unknown-thing', x: 0, y: 0, w: 10, h: 10 },
  { type: 'motor', x: 99999, y: 0, w: 10, h: 10 },
]}), 'arch');
ok(aiEq.symbols.length === 4, 'symbols sanitized ' + aiEq.symbols.length);
ok(C.aiPrompt('arch').includes('symbols') && C.aiPrompt('flow').includes('valve'), 'equip prompt');
const eb = C.equipSymbolsToBlocks(aiEq.symbols, { imgW: 800, imgH: 600, pageW: 800, pageH: 600 });
ok(eb.blocks.length === 2 && eb.inserts.length === 3, 'blocks/inserts ' + eb.blocks.length + '/' + eb.inserts.length);
ok(eb.inserts.filter(i => i.block === 'EQ_VALVE').length === 2, 'same type one block');
ok(eb.inserts[1].uncertain === true && eb.inserts[0].uncertain === false, 'uncertain flag');
ok(Math.abs(eb.inserts[0].x - 120) < 0.1 && Math.abs(eb.inserts[0].y - 485) < 0.1, 'insert center/y-flip');
ok(Math.abs(eb.inserts[0].scale - 2) < 0.01, 'insert scale');
const sum = C.summarizeBlocks(eb.blocks, eb.inserts);
ok(sum.find(g => g.name === 'EQ_VALVE').count === 2 &&
   sum.find(g => g.name === 'EQ_VALVE').uncertain === 1, 'summary');
// 展開 INSERT（DWG 退路）：閥門 6 線 x2 + 泵浦 5 圖元
const expanded = C.expandInserts(eb.blocks, eb.inserts);
ok(expanded.length === 17 && expanded.every(e => e.layer === 'EQUIP'), 'expand ' + expanded.length);
// 向量重複小圖示：3 個同尺寸圓 -> 圖塊；牆線不動；2 個不歸
const vecEq = [
  { type: 'line', layer: 'WALL', x1: 0, y1: 0, x2: 400, y2: 0 },
  { type: 'circle', layer: 'OTHER', cx: 100, cy: 100, r: 10 },
  { type: 'circle', layer: 'OTHER', cx: 200, cy: 100, r: 10 },
  { type: 'circle', layer: 'OTHER', cx: 300, cy: 100, r: 10 },
  { type: 'circle', layer: 'OTHER', cx: 100, cy: 300, r: 25 },
  { type: 'circle', layer: 'OTHER', cx: 200, cy: 300, r: 25 },
];
const det = C.detectRepeatedSymbols(vecEq);
ok(det.blocks.length === 1 && det.inserts.length === 3, 'repeat detect');
ok(det.entities.length === 3 && det.entities[0].layer === 'WALL', 'repeat rest untouched');
// DXF 圖塊往返：寫 BLOCKS+INSERT，讀回展開圖元數正確
const Dxf = require('../src/dxf-core.js');
const dxfText = Dxf.entitiesToDxf(
  [{ type: 'line', layer: 'WALL', x1: 0, y1: 0, x2: 400, y2: 0 }].concat(eb.inserts),
  null, eb.blocks);
ok(dxfText.includes('BLOCKS') && dxfText.includes('EQ_VALVE') && dxfText.includes('INSERT'), 'dxf blocks written');
const back = Dxf.parseDxf(dxfText);
ok(back.entities.length === 1 + 17, 'dxf roundtrip expanded ' + back.entities.length);
ok(back.entities.some(e => e.layer === 'EQUIP'), 'dxf roundtrip equip layer');

// #238 wang 實機：PDF 轉 CAD 完成要跳存檔視窗、明說路徑、可開資料夾；取消明說未存
const appJs = require('fs').readFileSync(require('path').join(__dirname, '..', 'src/renderer/app.js'), 'utf8');
ok(appJs.includes('轉換完成，請在存檔視窗選擇存放位置與檔名'), 'cad save dialog prompt');
ok(appJs.includes('CAD 檔案已儲存到：') && appJs.includes('cad-open-folder') &&
   appJs.includes('window.api.openFolder(saved)'), 'cad saved path + open folder');
ok(appJs.includes('已取消存檔，CAD 檔案尚未儲存'), 'cad save cancel notice');
// 回歸 #238：設備圖塊清單下拉曾誤用未定義 typeOpts，轉 CAD 直接失敗
const appSrc = require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'renderer', 'app.js'), 'utf8');
ok(appSrc.includes("typeOptsFor(g.type)"), 'equip type select uses typeOptsFor(g.type)');
ok(!/[^A-Za-z]typeOpts[^A-Za-z]/.test(appSrc.replace(/typeOptsFor/g, '')), 'no bare undefined typeOpts in app.js');
// 施工圖實測型態：1:200 尺寸鏈投票（柱距 900cm=127.6pt）、折線門弧、hatch、1:1
const plan = [];
for (let k = 0; k < 6; k++) { // 尺寸鏈：900 置中於 127.6pt 尺寸線
  plan.push({ type: 'line', x1: k * 127.6, y1: 500, x2: (k + 1) * 127.6, y2: 500 });
  plan.push({ type: 'text', x: k * 127.6 + 52, y: 504, height: 6.5, rotation: 0, text: '900' });
}
plan.push({ type: 'text', x: 0, y: 560, height: 8, rotation: 0, text: '1 : 100' }); // 詳圖標註不壓過尺寸鏈
// 牆雙線（間距 2.8pt=200mm）+ 窗三線（間距 1.4pt）
plan.push({ type: 'line', x1: 0, y1: 0, x2: 200, y2: 0, width: 0.48 });
plan.push({ type: 'line', x1: 0, y1: 2.8, x2: 200, y2: 2.8, width: 0.48 });
plan.push({ type: 'line', x1: 220, y1: 0, x2: 300, y2: 0 });
plan.push({ type: 'line', x1: 220, y1: 1.4, x2: 300, y2: 1.4 });
plan.push({ type: 'line', x1: 220, y1: 2.8, x2: 300, y2: 2.8 });
// 門：折線四分之一弧 r=12.8pt（900mm）+ 門扇線
const arcPts = [];
for (let k = 0; k <= 8; k++) { const a = k / 8 * Math.PI / 2; arcPts.push([400 + 12.8 * Math.cos(a), 12.8 * Math.sin(a)]); }
plan.push({ type: 'polyline', points: arcPts, closed: false });
plan.push({ type: 'line', x1: 400, y1: 0, x2: 412.8, y2: 0 });
// hatch 碎片 + 尺寸箭頭（填實小三角近尺寸線）
plan.push({ type: 'line', x1: 50, y1: 50, x2: 51, y2: 51 });
plan.push({ type: 'polyline', points: [[0, 500], [4, 501], [4, 499]], closed: true, filled: true });
const pc = C.classifyArchEntities(plan);
ok(pc.scale && pc.scale.label === '1:200' && pc.scale.reliable, 'dim chain scale 1:200 ' + JSON.stringify(pc.scale));
ok((pc.counts.DOOR || 0) >= 2, 'polyline door arc ' + JSON.stringify(pc.counts));
ok((pc.counts.WALL || 0) >= 2 && (pc.counts.WINDOW || 0) >= 2, 'wall/window at 1:200 ' + JSON.stringify(pc.counts));
ok((pc.counts.HATCH || 0) >= 1, 'hatch layer ' + JSON.stringify(pc.counts));
ok((pc.counts.DIM || 0) >= 12, 'dim lines+text ' + JSON.stringify(pc.counts));
// 1:1 還原：座標/文字高/插入比例乘 mmPerUnit
const scaled = C.scaleEntities([
  { type: 'line', layer: 'WALL', x1: 0, y1: 0, x2: 127.6, y2: 0 },
  { type: 'text', layer: 'DIM', x: 10, y: 10, height: 6.5, text: '900' },
  { type: 'insert', layer: 'EQUIP', block: 'EQ_VALVE', x: 5, y: 5, scale: 2 },
], pc.scale.mmPerUnit);
ok(Math.abs(scaled[0].x2 - 9003) < 30, '1:1 grid 900cm ' + scaled[0].x2);
ok(Math.abs(scaled[1].height - 458.6) < 2, '1:1 text height ' + scaled[1].height);
ok(Math.abs(scaled[2].scale - 2 * pc.scale.mmPerUnit) < 0.01, '1:1 insert scale');


// #238 Excel 版面樣式：pageText transform 格式歸位（舊版全壓一列）
const tt = C.itemsToTable([
  { str: '描述', transform: [12,0,0,12,40,700], width: 24, height: 12, fontName: 'X,Bold' },
  { str: '價格', transform: [12,0,0,12,500,700], width: 24, height: 12 },
  { str: '安裝冷氣', transform: [11,0,0,11,40,660], width: 60, height: 11 },
  { str: '$332.50', transform: [11,0,0,11,470,660], width: 54, height: 11 },
], { pageW: 595 });
ok(tt.rows.length === 2 && tt.rows[0][0] === '描述' && tt.rows[1][1] === '$332.50',
  'transform items grid ' + JSON.stringify(tt.rows));
ok(tt.styledRows[0][0].style.bold && tt.styledRows[0][0].style.fill === 'F2F2F2', 'header style');
ok(tt.styledRows[1][1].value === 332.5 && tt.styledRows[1][1].style.numFmt.includes('$'), 'currency cell');
ok(tt.colWidths.length === 2 && tt.colWidths[0] > tt.colWidths[1], 'col widths by layout');
// AI 結構 -> 樣式工作表：全部區塊保留，不只第一個表格
const aiSheet = C.structureToSheet(C.parseAiStructure(JSON.stringify({ blocks: [
  { kind: 'heading', level: 1, text: '報價單 報價-2025-001',
    style: { fill: '0E6B7A', color: 'FFFFFF', align: 'center', size: 18 } },
  { kind: 'paragraph', text: '客戶: 陳美玲' },
  { kind: 'table', header: true, colWidths: [3, 1], rows: [
    ['描述', '價格'],
    ['安裝冷氣', { text: '$332.50', style: { align: 'right' } }],
    ['總計', '$10,045,551.50'],
  ]},
  { kind: 'paragraph', text: '感謝您的惠顧！' },
]}), 'sheet'));
ok(aiSheet.plainRows.some(r => r[0].includes('報價單')) &&
   aiSheet.plainRows.some(r => r[0].includes('客戶')) &&
   aiSheet.plainRows.some(r => r[0].includes('感謝')), 'sheet keeps all blocks');
ok(aiSheet.merges.length >= 2, 'heading/paragraph merged');
const titleCell = aiSheet.rows[0][0];
ok(titleCell.style.fill === '0E6B7A' && titleCell.style.color === 'FFFFFF', 'title fill/color');
const totalRow = aiSheet.rows.find(r => r[0].text === '總計');
ok(totalRow && totalRow[0].style.bold && totalRow[1].value === 10045551.5, 'total bold/value');
ok(C.aiPrompt('sheet').includes('不要只給表格'), 'sheet prompt');
// OCR 清理（wang 4 張報價單）：格線符號/低信心濾掉、同行字合併、欄數不爆
const ocrSheet = C.itemsToSheet([
  { text: '報', conf: 90, x: 40, y: 10, w: 12, h: 12 },
  { text: '價', conf: 88, x: 54, y: 10, w: 12, h: 12 },
  { text: '單', conf: 92, x: 68, y: 10, w: 12, h: 12 },
  { text: '|', conf: 95, x: 100, y: 10, w: 4, h: 12 },
  { text: '噪', conf: 10, x: 120, y: 10, w: 12, h: 12 },
  { text: '總計', conf: 90, x: 40, y: 40, w: 28, h: 12 },
  { text: '154,350', conf: 90, x: 300, y: 40, w: 55, h: 12 },
], { pageW: 595 });
ok(ocrSheet.plainRows.flat().join(' ').includes('報價單'), 'ocr chars merged');
ok(!ocrSheet.plainRows.flat().join(' ').includes('噪'), 'ocr low-conf filtered');
ok(ocrSheet.cols <= 8, 'ocr cols capped');
// buildXlsx 樣式寫入：styles.xml、合併、欄寬、金額格式、真數值
(async () => {
  const Core2 = require('../src/core2.js');
  const JSZip = require('jszip');
  const bytes = await Core2.buildXlsx(JSZip, [{ name: '第1頁', rows: aiSheet.rows,
    colWidths: aiSheet.colWidths, rowHeights: aiSheet.rowHeights,
    merges: aiSheet.merges, freeze: false }]);
  const zip = await JSZip.loadAsync(bytes);
  const styles = await zip.file('xl/styles.xml').async('string');
  const sheetXml = await zip.file('xl/worksheets/sheet1.xml').async('string');
  ok(!styles.includes('</>') && styles.includes('0E6B7A') && styles.includes('Microsoft JhengHei'), 'xlsx styles written');
  ok(sheetXml.includes('mergeCell') && sheetXml.includes('customWidth'), 'xlsx merges/widths');
  ok(sheetXml.includes('10045551.5') && sheetXml.includes('報價單'), 'xlsx values/text');
  ok(styles.includes('$#,##0.00') || styles.includes('$'), 'xlsx currency fmt');
  console.log('ai-convert-test: ' + n + ' passed');
})().catch(e => { console.error(e); process.exit(1); });
// #238 報價單：AI 樣式（橫幅底色/欄寬/金額靠右/刪除線）保留到 Word blocks
const quoteAi = C.parseAiStructure(JSON.stringify({ blocks: [
  { kind: 'heading', level: 1, text: '報價單 報價-2025-001',
    style: { align: 'center', color: '#FFFFFF', fill: '#0E6B87', size: 20 } },
  { kind: 'table', colWidths: [75, 25], rows: [
    [{ text: '描述', style: { bold: true, fill: '#F2F2F2' } },
     { text: '價格', style: { bold: true, align: 'right', fill: '#F2F2F2' } }],
    ['安裝冷氣', { text: '$332.50', style: { align: 'right' } }],
    [{ text: '原價', style: { strike: true, color: '#FF0000' } }, '$160.00'],
  ] },
]}), 'doc');
ok(quoteAi && quoteAi.blocks[0].style.fill === '0E6B87', 'ai banner fill kept');
const quoteBlocks = C.structureToBlocks(quoteAi);
ok(quoteBlocks[1].type === 'table' && quoteBlocks[1].colWidths[0] === 75 &&
   quoteBlocks[1].rows[1][1] === '$332.50' &&
   quoteBlocks[1].rowStyles[1][1].align === 'right' &&
   quoteBlocks[1].rowStyles[2][0].strike === true, 'ai table style to blocks');
ok(C.aiPrompt('doc').includes('colWidths') && C.aiPrompt('doc').includes('兩欄價格表'),
  'doc prompt asks style');

// #238 1:1 還原加強：提示詞完整區塊+合併+框線+字級
ok(C.aiPrompt('sheet').includes('不要只給表格') &&
   C.aiPrompt('sheet').includes('colSpan') && C.aiPrompt('doc').includes('borders') &&
   C.aiPrompt('doc').includes('簽名') && C.aiPrompt('sheet').includes('每列格數必須相同'),
  'vision prompt full blocks/spans/borders');
// JSON 修復：markdown 圍欄+尾逗號、缺格補齊、欄寬補齊、合併夾限、金額型別
const repaired = C.parseAiStructure('```json\n{"blocks":[' +
  '{"kind":"heading","level":1,"text":"費用明細","style":{"fill":"000000","color":"FFFFFF","align":"center","size":16}},' +
  '{"kind":"table","header":true,"borders":"horizontal","colWidths":[70],"rows":[' +
  '[{"text":"摘要","colSpan":9,"style":{"bold":true}},"金額"],' +
  '["A. 前期作業","0"],' +
  '["總計 Total","NT$ 64,200"],' +
  '["手寫金額","16,800.-"],' +
  '["贈送項","贈送"],]},' +
  '{"kind":"paragraph","text":"簽名：____"}]}\n```', 'sheet');
ok(repaired && repaired.blocks.length === 3, 'fenced json parsed');
const rtbl = repaired.blocks[1];
ok(rtbl.cols === 2 && rtbl.colWidths.length === 2 &&
   rtbl.rows.every(r => r.length === 2), 'ragged rows/colWidths repaired');
ok(rtbl.rows[0][0].colSpan === 2 && rtbl.rows[0][1].covered === true &&
   rtbl.rows[0][1].text === '', 'span clamped + covered cleared');
ok(rtbl.rows[2][1].valueType === 'currency' && rtbl.rows[2][1].value === 64200,
  'NT$ currency typed');
ok(rtbl.rows[3][1].value === 16800, 'handwritten amount typed');
ok(!rtbl.rows[4][1].valueType, 'gift text stays text');
ok(repaired.repairs.length >= 2, 'repairs recorded ' + repaired.repairs.length);
const rSheet = C.structureToSheet(repaired);
ok(rSheet.merges.some(m => m.colSpan === 2), 'sheet merge from span');
ok(rSheet.rows.flat().some(c => c.value === 64200), 'sheet currency value');
const rBlocks = C.structureToBlocks(repaired);
ok(rBlocks[1].borders === 'horizontal' && rBlocks[1].cellSpans[0][0].colSpan === 2 &&
   rBlocks[1].cellSpans[0][1].covered === true, 'word blocks spans/borders');
// 全形數字金額 + 無效回覆
ok(C.classifyCellValue('１２，３４５').value === 12345, 'fullwidth number');
ok(C.parseAiStructure('{"blocks":[]}', 'doc') === null, 'empty blocks rejected');
ok(C.parseAiStructure('{"blocks":[{"kind":"table","rows":[["",""]]}]}', 'doc') === null,
  'all-empty table rejected');
// Word 合併格/框線寫入 docx、Excel 橫線框線寫入 styles
(async () => {
  const V7 = require('../src/v7-core.js');
  const Core2 = require('../src/core2.js');
  const JSZip = require('jszip');
  const docx = await V7.buildDocxLayout(JSZip, [rBlocks], '費用明細');
  const dz = await JSZip.loadAsync(docx);
  const dxml = await dz.file('word/document.xml').async('string');
  ok(dxml.includes('gridSpan') && dxml.includes('費用明細'), 'docx gridSpan written');
  ok(dxml.includes('insideH') && dxml.includes('w:val="nil"'), 'docx horizontal borders');
  const xlsx = await Core2.buildXlsx(JSZip, [{ name: '第1頁', rows: rSheet.rows,
    colWidths: rSheet.colWidths, rowHeights: rSheet.rowHeights,
    merges: rSheet.merges, freeze: false }]);
  const xz = await JSZip.loadAsync(xlsx);
  const xstyles = await xz.file('xl/styles.xml').async('string');
  ok(xstyles.includes('<bottom style="thin">'), 'xlsx horizontal border style');
  console.log('vision-table extra: ' + n + ' passed total');
})().catch(e => { console.error(e); process.exit(1); });
