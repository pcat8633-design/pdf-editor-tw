/* DXF/DWG 雙向轉換測試（#56） */
'use strict';
const assert = require('assert');
const DxfCore = require('../src/dxf-core.js');
const PDFLib = require('@cantoo/pdf-lib');

let pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name); }
}
function near(a, b, eps) { return Math.abs(a - b) <= (eps || 0.01); }

const SAMPLE_DXF = [
  '0', 'SECTION', '2', 'TABLES',
  '0', 'TABLE', '2', 'LAYER', '70', '2',
  '0', 'LAYER', '2', '牆', '70', '0', '62', '1', '6', 'Continuous',
  '0', 'LAYER', '2', '門窗', '70', '0', '62', '5', '6', 'Continuous',
  '0', 'ENDTAB', '0', 'ENDSEC',
  '0', 'SECTION', '2', 'BLOCKS',
  '0', 'BLOCK', '8', '0', '2', '門', '70', '0', '10', '0', '20', '0', '30', '0',
  '0', 'LINE', '8', '門窗', '10', '0', '20', '0', '30', '0', '11', '90', '21', '0', '31', '0',
  '0', 'ARC', '8', '門窗', '10', '0', '20', '0', '30', '0', '40', '90', '50', '0', '51', '90',
  '0', 'ENDBLK', '8', '0',
  '0', 'ENDSEC',
  '0', 'SECTION', '2', 'ENTITIES',
  '0', 'LINE', '8', '牆', '10', '0', '20', '0', '30', '0', '11', '500', '21', '0', '31', '0',
  '0', 'LWPOLYLINE', '8', '牆', '90', '4', '70', '1',
  '10', '0', '20', '0', '10', '500', '20', '0', '10', '500', '20', '300', '10', '0', '20', '300',
  '0', 'CIRCLE', '8', '門窗', '62', '3', '10', '250', '20', '150', '30', '0', '40', '60',
  '0', 'ARC', '8', '門窗', '10', '100', '20', '100', '30', '0', '40', '40', '50', '0', '51', '180',
  '0', 'TEXT', '8', '牆', '10', '20', '20', '320', '30', '0', '40', '20', '1', '客廳平面圖',
  '0', 'MTEXT', '8', '牆', '10', '20', '20', '280', '30', '0', '40', '12', '1', '比例 1:50\\P單位 cm',
  '0', 'INSERT', '8', '門窗', '2', '門', '10', '200', '20', '0', '30', '0', '41', '1', '42', '1', '50', '0',
  '0', 'POLYLINE', '8', '牆', '66', '1', '70', '0',
  '0', 'VERTEX', '8', '牆', '10', '0', '20', '350', '30', '0',
  '0', 'VERTEX', '8', '牆', '10', '500', '20', '350', '30', '0',
  '0', 'SEQEND', '8', '牆',
  '0', 'ENDSEC', '0', 'EOF', ''
].join('\n');

(async () => {
  console.log('DXF 解析');
  const parsed = DxfCore.parseDxf(SAMPLE_DXF);
  const byType = {};
  parsed.entities.forEach(e => { byType[e.type] = (byType[e.type] || 0) + 1; });
  ok(byType.line === 2, 'LINE 含 INSERT 展開共 2（實得 ' + byType.line + '）');
  ok(byType.polyline === 2, 'LWPOLYLINE+POLYLINE 共 2');
  ok(byType.circle === 1 && byType.arc === 2, 'CIRCLE 1、ARC 2（含圖塊）');
  ok(byType.text === 2, 'TEXT+MTEXT 共 2');
  const wall = parsed.entities.find(e => e.type === 'line' && e.layer === '牆');
  ok(wall && wall.color[0] === 255 && wall.color[1] === 0, '圖層顏色（牆=紅）');
  const circ = parsed.entities.find(e => e.type === 'circle');
  ok(circ && circ.color[1] === 255 && near(circ.r, 60), '圖元顏色覆寫（綠）與半徑');
  const mtext = parsed.entities.find(e => e.type === 'text' && e.text.includes('比例'));
  ok(mtext && mtext.text.includes('\n'), 'MTEXT 換行清理');
  const b = DxfCore.bounds(parsed.entities);
  ok(b && near(b.maxX, 500) && b.maxY >= 350, '邊界計算');

  console.log('DXF -> PDF');
  const pdfBytes = await DxfCore.entitiesToPdf(PDFLib, parsed.entities, { title: '測試圖' });
  ok(pdfBytes.length > 1000 && String.fromCharCode(...pdfBytes.slice(0, 4)) === '%PDF', '產出 PDF ' + pdfBytes.length + ' bytes');

  console.log('PDF 向量抽取 -> DXF');
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdf = await pdfjs.getDocument({ data: pdfBytes.slice() }).promise;
  const page = await pdf.getPage(1);
  const ops = await page.getOperatorList();
  const vec = DxfCore.extractPdfVectors(ops, pdfjs.OPS);
  ok(vec.paths.length >= 5, '抽出向量路徑 ' + vec.paths.length + ' 條');
  const tc = await page.getTextContent();
  const ents = DxfCore.pdfPageToEntities(vec, tc.items, 0, 0);
  ok(ents.length >= 5, '轉圖元 ' + ents.length + ' 個');
  ok(ents.some(e => e.layer.includes('向量')), '向量圖層分開');
  const dxfOut = DxfCore.entitiesToDxf(ents);
  const reParsed = DxfCore.parseDxf(dxfOut);
  ok(reParsed.entities.length >= 5, 'DXF 往返圖元 ' + reParsed.entities.length + ' 個');

  console.log('DXF 往返座標');
  const dxf2 = DxfCore.entitiesToDxf(parsed.entities, parsed.layers);
  const re2 = DxfCore.parseDxf(dxf2);
  const line2 = re2.entities.find(e => e.type === 'line' && near(e.x2, 500));
  ok(!!line2, 'LINE 座標往返一致');
  const circ2 = re2.entities.find(e => e.type === 'circle');
  ok(circ2 && near(circ2.cx, 250) && near(circ2.r, 60), 'CIRCLE 往返一致');
  const text2 = re2.entities.find(e => e.type === 'text' && e.text.includes('客廳'));
  ok(!!text2, '繁中 TEXT 往返');

  console.log('DWG 往返（acad-ts）');
  const AcadTs = await import('@node-projects/acad-ts');
  const dwgBytes = DxfCore.entitiesToDwgBytes(AcadTs, parsed.entities);
  const head = String.fromCharCode(...dwgBytes.slice(0, 6));
  ok(head === 'AC1032' && dwgBytes.length > 1000, '寫出 DWG ' + head + ' ' + dwgBytes.length + ' bytes');
  const back = DxfCore.dwgBytesToEntities(AcadTs, dwgBytes);
  const bt = {};
  back.entities.forEach(e => { bt[e.type] = (bt[e.type] || 0) + 1; });
  ok(back.entities.length >= 7, 'DWG 讀回圖元 ' + back.entities.length + ' 個 ' + JSON.stringify(bt));
  const dwgLine = back.entities.find(e => e.type === 'line' && near(e.x2, 500, 0.1));
  ok(!!dwgLine, 'DWG LINE 座標往返');
  const dwgCirc = back.entities.find(e => e.type === 'circle');
  ok(dwgCirc && near(dwgCirc.r, 60, 0.1), 'DWG CIRCLE 往返');
  const dwgText = back.entities.find(e => e.type === 'text' && e.text.includes('客廳'));
  ok(!!dwgText, 'DWG 繁中文字往返');
  const dwgPdf = await DxfCore.entitiesToPdf(PDFLib, back.entities, {});
  ok(dwgPdf.length > 1000, 'DWG -> PDF');

  console.log('頁面旋轉（建築施工圖 rotation=90）');
  const rotVec = { paths: [{ subpaths: [[[0, 0], [842, 1191]]], closed: false, stroke: [0,0,0], fill: null }], images: 0 };
  const rotEnts = DxfCore.pdfPageToEntities(rotVec,
    [{ str: '平面圖', transform: [0, 10, -10, 0, 100, 200] }], 0, 0,
    { rotation: 90, width: 842, height: 1191 });
  const rl = rotEnts.find(e => e.type === 'line');
  ok(rl && near(rl.x1, 0, 0.1) && near(rl.y1, 842, 0.1) && near(rl.x2, 1191, 0.1) && near(rl.y2, 0, 0.1),
    'rot90 線條轉正 ' + JSON.stringify(rl));
  const rt = rotEnts.find(e => e.type === 'text');
  ok(rt && near(rt.x, 200, 0.1) && near(rt.y, 742, 0.1) && near(rt.rotation, 0, 0.01),
    'rot90 文字可讀（水平） ' + JSON.stringify(rt));

  console.log('1:1 mm 單位/線寬/虛線（施工圖轉 CAD）');
  const mmDxf = DxfCore.entitiesToDxf([
    { type: 'line', layer: 'WALL', color: [0, 0, 0], width: 0.48, x1: 0, y1: 0, x2: 9000, y2: 0 },
    { type: 'line', layer: 'OTHER', color: [255, 0, 0], width: 0.24, dash: [6, 3], x1: 0, y1: 100, x2: 9000, y2: 100 },
    { type: 'text', layer: 'DIM', x: 4000, y: 200, height: 458, rotation: 0, text: '900' },
  ], null, null, { units: 'mm' });
  ok(mmDxf.includes('$INSUNITS'), 'DXF $INSUNITS=mm');
  ok(/\n370\n/.test(mmDxf), 'DXF lineweight 370');
  ok(mmDxf.includes('DASHED'), 'DXF dashed linetype');
  const mmBack = DxfCore.parseDxf(mmDxf);
  const mmLine = mmBack.entities.find(e => e.type === 'line' && e.layer === 'WALL');
  ok(mmLine && near(mmLine.x2, 9000, 0.1), 'DXF 1:1 mm 座標往返');
  const mmDwg = DxfCore.entitiesToDwgBytes(AcadTs, [
    { type: 'line', layer: 'WALL', color: [0, 0, 0], width: 0.48, x1: 0, y1: 0, x2: 9000, y2: 0 },
  ], { units: 'mm' });
  const mmDwgBack = DxfCore.dwgBytesToEntities(AcadTs, mmDwg);
  ok(mmDwgBack.entities.length === 1 && near(mmDwgBack.entities[0].x2, 9000, 0.1), 'DWG 1:1 mm 往返');
  // 線寬/虛線保留：pdfPageToEntities 帶 width/dash
  const wEnts = DxfCore.pdfPageToEntities(
    { paths: [{ subpaths: [[[0, 0], [100, 0]]], closed: false, stroke: [0, 0, 0], fill: null, width: 0.48, dash: [6, 3] }], images: 0 },
    [], 0, 0);
  ok(wEnts[0].width === 0.48 && wEnts[0].dash.length === 2, 'width/dash carried');

  console.log('錯誤處理');
  let threw = false;
  try { DxfCore.dwgBytesToEntities(AcadTs, new Uint8Array([1, 2, 3])); } catch (e) { threw = true; }
  ok(threw, '非 DWG 檔頭丟出錯誤');
  threw = false;
  try { await DxfCore.entitiesToPdf(PDFLib, [], {}); } catch (e) { threw = true; }
  ok(threw, '空圖元丟出錯誤');

  console.log('\nDXF/DWG 測試：' + pass + ' 通過、' + fail + ' 失敗');
  process.exit(fail ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
