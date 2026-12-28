/* v7 測試：表單深化（清單/簽名/格式/驗證/計算/外觀/CSV 往返/批次）、
   OCR 前處理（去歪斜/對比/二值化/放大/校正）、匯出版面分析（DOCX/HTML/PPTX/XLSX）、
   向量形狀解析 JS 規格、圖層 OCG 實檔切換。存檔重開驗底層。 */
const L = require('@cantoo/pdf-lib');
const fontkit = require('@cantoo/fontkit');
const fs = require('fs');
const path = require('path');
const V7 = require('../src/v7-core.js');
const Core2 = require('../src/core2.js');
const ExportCore = require('../src/export-core.js');
const Engine = require('../src/engine.js');
const JSZip = require('jszip');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name + (detail ? ' — ' + detail : '')); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}

(async () => {
  /* ---- 表單格式/驗證/計算 ---- */
  check('格式腳本 currency', V7.formatScript('currency').includes('NT$'));
  check('格式套用 currency', V7.applyFormat('currency', '12345') === 'NT$ 12,345', V7.applyFormat('currency', '12345'));
  check('格式套用 phone', V7.applyFormat('phone', '0912345678') === '0912-345-678');
  check('格式套用 date', V7.applyFormat('date', '2026-12-23') === '2026/12/23');
  check('驗證 regex 腳本', V7.validateScript('regex:^09\\d{8}$').includes('RegExp'));
  check('驗證 len 腳本', V7.validateScript('len:2-10').includes('length'));
  check('計算 SUM 腳本', V7.calcScript('SUM(金額,稅額)').includes('getField("金額")'));
  check('計算 AVG 腳本', V7.calcScript('AVG(a,b,c)').includes('/3'));
  check('即時計算 SUM', V7.evalCalc('SUM(金額,稅額)', { '金額': '1,000', '稅額': 50 }) === 1050);
  check('即時計算四則', V7.evalCalc('[數量]*[單價]', { '數量': 3, '單價': 200 }) === 600);
  check('即時計算拒絕注入', V7.evalCalc('process.exit()', {}) === null);
  check('格式推測', V7.guessFieldFormat('簽署日期') === 'date' && V7.guessFieldFormat('總金額') === 'currency');

  /* ---- CSV 往返 + 批次 ---- */
  const csv = V7.formValuesToCsv({ '姓名': '王小明', '金額': '1,000', '備註': '含"引號"' });
  const rows = V7.csvToFormRows(csv);
  check('CSV 往返', rows.length === 1 && rows[0]['姓名'] === '王小明' && rows[0]['金額'] === '1,000' && rows[0]['備註'] === '含"引號"',
    JSON.stringify(rows[0]));
  const batch = V7.csvToFormRows('姓名,金額\r\n甲,100\r\n乙,200\r\n');
  check('批次 CSV 多筆', batch.length === 2 && batch[1]['姓名'] === '乙');

  /* ---- 自動辨識強化 ---- */
  const items = [
    { str: '簽名：', transform: [12, 0, 0, 12, 72, 700], width: 36, height: 12 },
    { str: '日期：', transform: [12, 0, 0, 12, 72, 660], width: 36, height: 12 },
    { str: '姓名：________', transform: [12, 0, 0, 12, 72, 620], width: 110, height: 12 }
  ];
  const cands = V7.detectFormCandidatesV7(items, 0, Core2.detectFormCandidates);
  check('辨識簽名欄位', cands.some(c => c.fieldType === 'signature'), cands.map(c => c.fieldType).join(','));
  check('辨識日期格式', cands.some(c => c.name === '日期' && c.format === 'date'));

  /* ---- 表單欄位存檔重開（全部類型） ---- */
  const doc = await L.PDFDocument.create();
  doc.registerFontkit(fontkit);
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(L.StandardFonts.Helvetica);
  const defs = [
    { name: '姓名', fieldType: 'text', x: 100, y: 720, w: 200, h: 22, page: 0, required: true, tooltip: '請填姓名', borderColor: '#ff0000', bgColor: '#ffffcc' },
    { name: '金額', fieldType: 'text', x: 100, y: 680, w: 150, h: 22, page: 0, format: 'currency', validateExpr: '0-999999' },
    { name: '總計', fieldType: 'text', x: 100, y: 640, w: 150, h: 22, page: 0, calcExpr: 'SUM(金額,稅額)' },
    { name: '密碼', fieldType: 'text', x: 100, y: 600, w: 150, h: 22, page: 0, password: true, maxLength: 8 },
    { name: '同意', fieldType: 'checkbox', x: 100, y: 560, w: 16, h: 16, page: 0 },
    { name: '縣市', fieldType: 'dropdown', x: 100, y: 520, w: 160, h: 22, page: 0, options: ['台北', '台中', '高雄'] },
    { name: '興趣', fieldType: 'listbox', x: 100, y: 450, w: 160, h: 60, page: 0, options: ['飛行', '攝影', '維修'] },
    { name: '等級', fieldType: 'radiogroup', x: 100, y: 410, w: 16, h: 16, page: 0, option: 'A' },
    { name: '等級', fieldType: 'radiogroup', x: 140, y: 410, w: 16, h: 16, page: 0, option: 'B' },
    { name: '送出', fieldType: 'button', x: 100, y: 370, w: 90, h: 26, page: 0, defaultValue: '送出' },
    { name: '簽名欄', fieldType: 'signature', x: 100, y: 300, w: 220, h: 50, page: 0 }
  ];
  const created = ExportCore.createFormFields(doc, L, font, defs,
    { '姓名': 'Wang', '同意': true, '縣市': '台中', '興趣': '飛行', '等級': 'B' });
  check('欄位建立數量', created.length >= 10, created.join(','));
  const bytes = await doc.save();
  const doc2 = await L.PDFDocument.load(bytes);
  const form2 = doc2.getForm();
  const names = form2.getFields().map(f => f.getName());
  check('重開欄位齊全', ['姓名', '金額', '總計', '密碼', '同意', '縣市', '興趣', '等級', '送出'].every(n => names.includes(n)),
    names.join(','));
  check('勾選值保留', form2.getCheckBox('同意').isChecked());
  check('下拉值保留', form2.getDropdown('縣市').getSelected().includes('台中'));
  check('清單值保留', form2.getOptionList('興趣').getSelected().includes('飛行'));
  check('單選值保留', form2.getRadioGroup('等級').getSelected() === 'B');
  check('密碼旗標', form2.getTextField('密碼').isPassword());
  check('最大字數', form2.getTextField('密碼').getMaxLength() === 8);
  check('必填旗標', form2.getTextField('姓名').isRequired());
  const raw = Buffer.from(bytes).toString('latin1');
  const acroDict = doc2.catalog.lookup(L.PDFName.of('AcroForm'), L.PDFDict);
  const sigFlags = acroDict.lookup(L.PDFName.of('SigFlags'));
  check('簽名欄位 FT Sig', names.includes('簽名欄') && sigFlags && (sigFlags.asNumber() & 3) === 3,
    names.join(',') + ' SigFlags=' + (sigFlags && sigFlags.asNumber()));
  // AA 動作字典在物件串流可能被壓縮；改以解析後字典檢查
  const amtDict = form2.getTextField('金額').acroField.dict;
  const aa = amtDict.lookup(L.PDFName.of('AA'), L.PDFDict);
  check('格式/驗證 AA 動作', !!aa && !!aa.lookup(L.PDFName.of('F')) && !!aa.lookup(L.PDFName.of('V')));
  const totDict = form2.getTextField('總計').acroField.dict;
  const aa2 = totDict.lookup(L.PDFName.of('AA'), L.PDFDict);
  check('計算 AA 動作', !!aa2 && !!aa2.lookup(L.PDFName.of('C')));
  const tu = form2.getTextField('姓名').acroField.dict.lookup(L.PDFName.of('TU'));
  check('提示文字 TU', !!tu && tu.decodeText() === '請填姓名');

  /* ---- OCR 前處理 ---- */
  // 合成歪斜文字行影像：水平黑條旋轉 3 度
  const W = 800, H = 400;
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  const rad = 3 * Math.PI / 180;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const ry = Math.round((y - H / 2) * Math.cos(rad) - (x - W / 2) * Math.sin(rad)) + H / 2;
    if (ry > 60 && ry < 340 && (ry % 40) < 10 && x > 80 && x < 720) {
      const o = (y * W + x) * 4; data[o] = data[o + 1] = data[o + 2] = 30;
    }
  }
  const img = { data, w: W, h: H };
  const angle = V7.estimateSkew(V7.toGray(img));
  check('去歪斜角度估計', Math.abs(Math.abs(angle) - 3) <= 1, 'angle=' + angle);
  const pre = V7.preprocessOcr(img, { deskew: true, contrast: true, binarize: true, upscale: 1.5 });
  check('前處理輸出尺寸', pre.image.w === 1200 && pre.image.h === 600, pre.image.w + 'x' + pre.image.h);
  check('二值化閾值', pre.threshold != null && pre.threshold > 0 && pre.threshold < 255, 'thr=' + pre.threshold);
  const vals = new Set();
  for (let i = 0; i < pre.image.data.length; i += 4000) vals.add(pre.image.data[i]);
  check('二值化像素', [...vals].every(v => v === 0 || v === 255), [...vals].join(','));
  check('低信心字篩選', V7.lowConfidenceWords([{ text: '甲', confidence: 30 }, { text: '乙', confidence: 95 }]).length === 1);
  check('OCR 校正套用', V7.applyOcrCorrections('無人機飛仃', { '飛仃': '飛行' }) === '無人機飛行');

  /* ---- OCR 實辨識（fixture，量測） ---- */
  const ocr = require('../src/ocr.js');
  const worker = await ocr.createOcrWorker(null);
  const t0 = Date.now();
  const res = await ocr.recognize(worker, fs.readFileSync(path.join(__dirname, 'fixtures', 'ocr-chinese.png')));
  await worker.terminate();
  const clean = res.text.replace(/\s/g, '');
  check('OCR fixture 辨識', clean.length >= 4, clean + ' (' + (Date.now() - t0) + 'ms, words=' + res.words.length + ')');

  /* ---- 匯出版面分析 ---- */
  const mk = (str, x, y, size, w) => ({ str, transform: [size, 0, 0, size, x, y], width: w || str.length * size, height: size });
  const pageItems = [
    mk('第一章 總覽', 72, 760, 20, 120),
    mk('本章說明無人機操作的基本流程與安全注意事項，請操作人員務必詳閱。', 72, 720, 11, 380),
    mk('起飛前檢查電池電量與螺旋槳狀態，確認周邊無障礙物。', 72, 700, 11, 340),
    mk('1.1 概述', 72, 660, 15, 70),
    mk('• 檢查電池', 72, 630, 11, 80),
    mk('• 校準羅盤', 72, 612, 11, 80),
    mk('項目', 72, 570, 11, 40), mk('規格', 220, 570, 11, 40), mk('備註', 370, 570, 11, 40),
    mk('重量', 72, 548, 11, 40), mk('249g', 220, 548, 11, 40), mk('含電池', 370, 548, 11, 50),
    mk('續航', 72, 526, 11, 40), mk('45分鐘', 220, 526, 11, 55), mk('無風', 370, 526, 11, 40)
  ];
  const blocks = V7.itemsToBlocks(pageItems);
  check('版面標題偵測', blocks.some(b => b.type === 'heading' && b.level === 1 && b.text.includes('總覽')),
    JSON.stringify(blocks.map(b => b.type)));
  check('版面條列偵測', blocks.some(b => b.type === 'list' && b.items.length === 2));
  check('版面表格偵測', blocks.some(b => b.type === 'table' && b.rows.length === 3 && b.rows[1][1] === '249g'));
  const docx = await V7.buildDocxLayout(JSZip, [blocks], '測試文件');
  const dz = await JSZip.loadAsync(docx);
  const docXml = await dz.file('word/document.xml').async('string');
  check('DOCX 版面內容', docXml.includes('Heading1') && docXml.includes('總覽') && docXml.includes('<w:tbl>'));
  check('DOCX styles 存在', !!dz.file('word/styles.xml'));

  /* #238 報價單兩欄價格表 + Word 樣式（欄寬/表頭底色/金額靠右/橫幅） */
  const quoteItems = [
    mk('描述', 72, 600, 11, 30), mk('價格', 500, 600, 11, 30),
    mk('安裝 9000 BTU 分離式冷氣機', 72, 570, 11, 180), mk('$332.50', 470, 570, 11, 60),
    mk('2 x 吊扇維護', 72, 540, 11, 90), mk('$160.00', 470, 540, 11, 60),
    mk('更換電熱水器加熱元件', 72, 510, 11, 130), mk('$60.00', 480, 510, 11, 50)];
  const qb = V7.itemsToBlocks(quoteItems);
  check('兩欄價格表偵測', qb.length === 1 && qb[0].type === 'table' && qb[0].rows.length === 4,
    JSON.stringify(qb.map(b => b.type)));
  check('價格表欄寬與靠右', qb[0].colWidths[0] > qb[0].colWidths[1] * 3 &&
    qb[0].rowStyles[1][1].align === 'right' && !qb[0].rowStyles[0][0].fill /* #387 不編造底色 */);
  const qdocx = await V7.buildDocxLayout(JSZip, [[
    { type: 'heading', level: 1, text: '報價單 報價-2025-001',
      style: { align: 'center', color: 'FFFFFF', fill: '0E6B87', size: 20 } },
    qb[0]]], 'Quote_報價-2025-001');
  const qxml = await (await JSZip.loadAsync(qdocx)).file('word/document.xml').async('string');
  check('DOCX 橫幅底色置中', qxml.includes('0E6B87') && qxml.includes('jc w:val="center"'));
  check('DOCX 表格欄寬表頭', qxml.includes('<w:tblGrid>') && qxml.includes('F2F2F2') &&
    qxml.includes('jc w:val="right"') && qxml.includes('tblHeader'));
  check('DOCX 標題不重複', (qxml.match(/2025-001/g) || []).length === 1);
  /* OCR 噪聲濾除（wang 4 張報價單）：格線符號/低信心不進 Word、字級夾限 */
  const ocrB = V7.itemsToBlocks([
    Object.assign(mk('報價單', 72, 700, 20, 70), { confidence: 90 }),
    Object.assign(mk('|', 200, 700, 20, 5), { confidence: 95 }),
    Object.assign(mk('噪聲字', 250, 700, 20, 60), { confidence: 10 }),
    Object.assign(mk('總計 154,350', 72, 660, 12, 120), { confidence: 88 })]);
  const ocrText = JSON.stringify(ocrB);
  check('OCR 噪聲濾除', ocrText.includes('報價單') && !ocrText.includes('噪聲字') &&
    !ocrText.includes('"|"'), ocrText.slice(0, 200));
  const html = V7.pagesBlocksToHtml([blocks], '測試');
  check('HTML 版面內容', html.includes('<table>') && html.includes('<ul>') && html.includes('總覽'));
  const slide = V7.blocksToSlideLines(blocks);
  check('PPTX 標題條列', slide.title.includes('總覽') && slide.lines.some(l => l.includes('檢查電池')));
  const xlsx = await Core2.buildXlsx(JSZip, [{ name: '第1頁', rows: [['項目', '規格'], ['重量', '249g']] }]);
  const xz = await JSZip.loadAsync(xlsx);
  const sheetXml = await xz.file('xl/worksheets/sheet1.xml').async('string');
  check('XLSX 欄寬凍結', sheetXml.includes('<cols>') && sheetXml.includes('frozen'));

  /* ---- 向量形狀 JS 解析 ---- */
  const shapes = Engine.parseVectorShapes(
    '1 0 0 RG 2 w 100 100 200 50 re S 0 0 1 rg 10 10 m 110 10 l 110 60 l h f q 1 0 0 1 50 50 cm 0 0 20 20 re B Q');
  check('向量解析數量', shapes.shapes.length === 3, JSON.stringify(shapes.shapes.map(s => s.paint)));
  check('向量 bbox/CTM', shapes.shapes[0].bbox.join(',') === '100,100,200,50' &&
    shapes.shapes[2].points[0].join(',') === '50,50');

  /* ---- 圖層 OCG 實檔 ---- */
  const ldoc = await L.PDFDocument.create();
  const lpage = ldoc.addPage([300, 300]);
  const ctx = ldoc.context;
  const ocg = ctx.obj({ Type: 'OCG', Name: L.PDFHexString.fromText('標註層') });
  const ocgRef = ctx.register(ocg);
  const ocprops = ctx.obj({});
  ocprops.set(L.PDFName.of('OCGs'), ctx.obj([ocgRef]));
  const dDict = ctx.obj({});
  dDict.set(L.PDFName.of('ON'), ctx.obj([ocgRef]));
  dDict.set(L.PDFName.of('OFF'), ctx.obj([]));
  ocprops.set(L.PDFName.of('D'), dDict);
  ldoc.catalog.set(L.PDFName.of('OCProperties'), ctx.register(ocprops));
  const resDict = ctx.obj({});
  const props = ctx.obj({});
  props.set(L.PDFName.of('OC1'), ocgRef);
  resDict.set(L.PDFName.of('Properties'), props);
  lpage.node.set(L.PDFName.of("Resources"), resDict);
  const content = ctx.flateStream('/OC /OC1 BDC 1 0 0 rg 50 50 100 100 re f EMC');
  lpage.node.set(L.PDFName.of('Contents'), ctx.register(content));
  const lbytes = await ldoc.save();
  const ldoc2 = await L.PDFDocument.load(lbytes);
  const groups = ldoc2.getOptionalContentGroups();
  check('圖層列出', groups.length === 1 && groups[0].name === '標註層',
    JSON.stringify(groups.map(g => g.name + ':' + g.visible)));
  ldoc2.setOptionalContentGroupVisibility('標註層', false);
  const lbytes2 = await ldoc2.save();
  const ldoc3 = await L.PDFDocument.load(lbytes2);
  const groups3 = ldoc3.getOptionalContentGroups();
  check('圖層隱藏存檔重開', groups3.length === 1 && groups3[0].visible === false,
    JSON.stringify(groups3.map(g => g.name + ':' + g.visible)));

  console.log('\nv7 測試：' + pass + ' 通過 / ' + fail + ' 失敗');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
