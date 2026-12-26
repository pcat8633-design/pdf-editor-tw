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
ok(r.counts.DIM === 1 && r.counts.TEXT === 1, 'dim/text');

// 比例：3000mm 對 300 單位 = 10 mm/unit
const sc = C.estimateScale(ents);
ok(sc && Math.abs(sc.mmPerUnit - 10) < 0.01, 'scale ' + JSON.stringify(sc));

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

console.log('ai-convert-test: ' + n + ' passed');
