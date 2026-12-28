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

// AI JSON 解析與防幻覺
ok(C.parseAiStructure('前言 {"blocks":[{"kind":"heading","level":1,"text":"題"}]}', 'doc').blocks.length === 1, 'ai doc');
ok(C.parseAiStructure('不是JSON', 'doc') === null, 'ai reject');

// 第二期：AI 結構 -> blocks（連續 list 合併、表格字串化）
const bl = C.structureToBlocks({ blocks: [
  { kind: 'heading', level: 9, text: '題' },
  { kind: 'list', text: '一' }, { kind: 'list', text: '二' },
  { kind: 'table', rows: [['a', 1], ['b', null]] },
  { kind: 'paragraph', text: '文' },
]});
ok(bl[0].level === 3 && bl[1].type === 'list' && bl[1].items.length === 2, 'structure blocks');
ok(bl[2].rows[0][1] === '1' && bl[2].rows[1][1] === '', 'table stringify');

// #238 Excel 版面樣式：pageText transform 格式歸位（舊版全壓一列）
const tt = C.itemsToTable([
  { str: '描述', transform: [12,0,0,12,40,700], width: 24, height: 12, fontName: 'X,Bold' },
  { str: '價格', transform: [12,0,0,12,500,700], width: 24, height: 12 },
  { str: '安裝冷氣', transform: [11,0,0,11,40,660], width: 60, height: 11 },
  { str: '$332.50', transform: [11,0,0,11,470,660], width: 54, height: 11 },
], { pageW: 595 });
ok(tt.rows.length === 2 && tt.rows[0][0] === '描述' && tt.rows[1][1] === '$332.50',
  'transform items grid ' + JSON.stringify(tt.rows));
ok(tt.styledRows[0][0].style.bold && !tt.styledRows[0][0].style.fill /* #387 不編造底色 */, 'header style');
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
// CAD 轉換已取消（wang 指示）：入口與核心不得回來
const _fs = require('fs'), _path = require('path');
const _html = _fs.readFileSync(_path.join(__dirname, '..', 'src/renderer/index.html'), 'utf8');
const _app = _fs.readFileSync(_path.join(__dirname, '..', 'src/renderer/app.js'), 'utf8');
ok(_html.includes('cadToPdf') && _html.includes('pdfToCad') && _html.includes('cad-core'), 'CAD ribbon entry (new tiered-engine approach)');
ok(_app.includes('cadToPdf') && _app.includes('pdfToCad') && _app.includes('CadCore'), 'CAD actions');
ok(_fs.existsSync(_path.join(__dirname, '..', 'src/cad-core.js')), 'cad core exists');
ok(C.classifyArchEntities === undefined && C.archAiToEntities === undefined, 'CAD ai-convert removed');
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

// #238 文字型優先：AI 亂改文字/欄位不採用，只補樣式；原文欄位合併欄寬保留
const textSheet = C.itemsToSheet([
  { str: '描述', transform: [12,0,0,12,40,700], width: 24, height: 12, fontName: 'X,Bold' },
  { str: '價格', transform: [12,0,0,12,500,700], width: 24, height: 12 },
  { str: '安裝冷氣', transform: [11,0,0,11,40,660], width: 60, height: 11 },
  { str: '$332.50', transform: [11,0,0,11,470,660], width: 54, height: 11 },
], { pageW: 595 });
const badAi = C.parseAiStructure(JSON.stringify({ blocks: [
  { kind: 'table', borders: 'all', colWidths: [1, 9, 9], rows: [
    [{ text: '描 述', style: { fill: '0000FF', color: 'FFFFFF', bold: true } },
     { text: '價錢', style: { fill: 'FF0000' } }, { text: '幻覺欄' }],
    [{ text: '安裝冷氣', style: { fill: 'FFF3CD', strike: true } },
     { text: '$999.99', style: { fill: 'FF0000' } }, { text: '多出來' }],
  ]},
]}), 'sheet');
const mergedSheet = C.mergeAiStylesIntoSheet(textSheet, badAi);
ok(JSON.stringify(mergedSheet.sheet.plainRows) === JSON.stringify(textSheet.plainRows),
  'text-first sheet keeps original text/columns');
ok(JSON.stringify(mergedSheet.sheet.colWidths) === JSON.stringify(textSheet.colWidths) &&
   JSON.stringify(mergedSheet.sheet.merges) === JSON.stringify(textSheet.merges),
  'text-first sheet keeps widths/merges');
ok(mergedSheet.sheet.rows[0][0].style.fill === '0000FF' &&
   mergedSheet.sheet.rows[1][0].style.fill === 'FFF3CD' &&
   mergedSheet.sheet.rows[1][0].style.strike === true, 'ai styles applied to matched cells');
ok(!JSON.stringify(mergedSheet.sheet.plainRows).includes('999') &&
   mergedSheet.rejected >= 3, 'ai changed text rejected ' + mergedSheet.rejected);
ok(mergedSheet.sheet.rows[1][1].value === 332.5, 'original amount value kept');
// Word blocks 同理
const textBlocks = [
  { type: 'heading', level: 1, text: '報價單', style: { size: 18 } },
  { type: 'table', rows: [['描述', '價格'], ['安裝冷氣', '$332.50']],
    colWidths: [75, 25], rowStyles: [[{}, {}], [{}, {}]] },
];
const mergedBlocks = C.mergeAiStylesIntoBlocks(textBlocks, C.parseAiStructure(JSON.stringify({ blocks: [
  { kind: 'heading', level: 3, text: '報價單', style: { fill: '0E6B87', color: 'FFFFFF', align: 'center' } },
  { kind: 'table', borders: 'horizontal', colWidths: [10, 90], rows: [
    [{ text: '描述', style: { fill: '0000FF', bold: true } }, { text: '價錢' }],
    ['安裝冷氣', { text: '$999.99' }],
  ]},
  { kind: 'paragraph', text: 'AI 幻覺段落' },
]}), 'doc'));
ok(mergedBlocks.blocks[0].level === 1 && mergedBlocks.blocks[0].style.fill === '0E6B87',
  'word heading style only, level kept');
ok(mergedBlocks.blocks[1].rows[1][1] === '$332.50' &&
   mergedBlocks.blocks[1].colWidths[0] === 75 &&
   mergedBlocks.blocks[1].borders === 'horizontal' &&
   mergedBlocks.blocks[1].rowStyles[0][0].fill === '0000FF',
  'word table text/widths kept, style/borders supplemented');
ok(mergedBlocks.rejected >= 3, 'word ai changed text rejected ' + mergedBlocks.rejected);
// 匯出端守門：文字型走 merge、圖片型才整批採用 AI
const appSrcTextFirst = require('fs').readFileSync(require('path').join(__dirname, '..', 'src/renderer/app.js'), 'utf8');
ok(appSrcTextFirst.includes('mergeAiStylesIntoBlocks(blocks[k], r.parsed)') &&
   appSrcTextFirst.includes('mergeAiStylesIntoSheet(sheet, r.parsed)') &&
   appSrcTextFirst.includes('文字型先程式抽，AI 只補樣式'), 'export wiring text-first');
console.log('text-first extra: ' + n + ' passed total');
// 表格還原設計第3步：固定 JSON 規格 schema + llama 格式限制
const schema = C.docJsonSchema();
ok(schema.required.includes('blocks') &&
   schema.properties.blocks.items.properties.kind.enum.includes('table') &&
   schema.properties.blocks.items.properties.rows.items.items.required.includes('text'),
  'doc json schema fixed spec');
const LlmCore = require('../src/llm-core.js');
const llamaCfg = LlmCore.normalizeConfig({ llmEngine: 'llama', llmLlamaModel: 'm', llmJsonSchema: schema });
ok(LlmCore.buildChatBody(llamaCfg, []).response_format.type === 'json_schema',
  'llama gets json_schema response_format');
const apiCfg = LlmCore.normalizeConfig({ llmEngine: 'api', llmApiModel: 'm', llmApiKey: 'k', llmJsonSchema: schema });
ok(!LlmCore.buildChatBody(apiCfg, []).response_format, 'cloud api no response_format');
// 第4步：比對修正規格，文字型不得改文字、圖片型可修
const cmpStruct = C.parseAiStructure(JSON.stringify({ blocks: [
  { kind: 'table', colWidths: [50, 50], rows: [[{ text: '品名' }, { text: '金額' }], [{ text: '冷氣' }, { text: '332.50' }]] },
]}), 'sheet');
const cmpFix = C.parseCompareFixes(JSON.stringify({ done: false, fixes: [
  { block: 0, colWidths: [70, 30], borders: 'all', header: true },
  { block: 0, row: 0, col: 0, style: { fill: 'D9E2F3', bold: true, align: 'center' } },
  { block: 0, row: 1, col: 1, text: '999.99' },
  { block: 9, row: 0, col: 0, style: { bold: true } },
]}));
const cmpApplied = C.applyCompareFixes(cmpStruct, cmpFix, { allowText: false });
ok(cmpApplied.applied === 2 && cmpApplied.rejected >= 2 &&
   cmpStruct.blocks[0].colWidths[0] === 70 &&
   cmpStruct.blocks[0].rows[0][0].style.fill === 'D9E2F3' &&
   cmpStruct.blocks[0].rows[1][1].text === '332.50',
  'compare fixes style/widths, text protected');
const cmpApplied2 = C.applyCompareFixes(cmpStruct,
  C.parseCompareFixes('{"fixes":[{"block":0,"row":1,"col":1,"text":"999.99"}]}'),
  { allowText: true });
ok(cmpApplied2.applied === 1 && cmpStruct.blocks[0].rows[1][1].text === '999.99' &&
   cmpStruct.blocks[0].rows[1][1].value === 999.99, 'image-type compare may fix text');
ok(C.parseCompareFixes('not json') === null &&
   C.parseCompareFixes('{"done":true,"fixes":[]}').done === true, 'compare parse gate');
const appSrcCmp = require('fs').readFileSync(require('path').join(__dirname, '..', 'src/renderer/app.js'), 'utf8');
ok(appSrcCmp.includes('ai-convert-fast') && appSrcCmp.includes('renderSpecPreview(parsed)') &&
   appSrcCmp.includes('llmJsonSchema: schema || null') &&
   appSrcCmp.includes('allowText: !blocksHaveContent(blocks[k])'),
  'export wiring schema+compare+fast');
console.log('table-restore extra: ' + n + ' passed total');
