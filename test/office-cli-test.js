/* Office 轉換 / 掃描器腳本 / CLI 自動化測試：node test/office-cli-test.js
   樣本 docx / pptx / xlsx 皆以 JSZip 現場組最小 OOXML。 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const JSZip = require('jszip');
const PDFLib = require('@cantoo/pdf-lib');
const office = require('../src/office.js');
const scanner = require('../src/scanner.js');
const cli = require('../src/cli.js');

let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log('  PASS', name); }
  else { fail++; console.log('  FAIL', name); }
}

async function makeDocx() {
  const zip = new JSZip();
  zip.file('[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '</Types>');
  zip.file('_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>');
  const w = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const para = inner => '<w:p>' + inner + '</w:p>';
  const run = (text, bold) =>
    '<w:r>' + (bold ? '<w:rPr><w:b/></w:rPr>' : '') +
    '<w:t xml:space="preserve">' + text + '</w:t></w:r>';
  const cell = text => '<w:tc>' + para(run(text)) + '</w:tc>';
  zip.file('word/document.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document ' + w + '><w:body>' +
    para(run('這是粗體標題', true)) +
    para(run('一般段落內容，含特殊字元 &lt;標籤&gt; 與 &amp; 符號。')) +
    '<w:tbl><w:tr>' + cell('儲存格甲') + cell('儲存格乙') + '</w:tr>' +
    '<w:tr>' + cell('第二列甲') + cell('第二列乙') + '</w:tr></w:tbl>' +
    '</w:body></w:document>');
  return zip.generateAsync({ type: 'nodebuffer' });
}

async function makeXlsx() {
  // 手組 OOXML：sharedStrings + inlineStr + 數字 + 日期/百分比樣式
  const zip = new JSZip();
  const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  zip.file('xl/workbook.xml',
    '<?xml version="1.0"?><workbook ' + NS + '><sheets>' +
    '<sheet name="成績表" sheetId="1" r:id="rId1"/>' +
    '<sheet name="庫存" sheetId="2" r:id="rId2"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels',
    '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>' +
    '</Relationships>');
  const shared = ['姓名', '分數', '王小明', '<b>李小華</b>', '項目', '數量', '蘋果'];
  zip.file('xl/sharedStrings.xml',
    '<?xml version="1.0"?><sst ' + NS + '>' +
    shared.map(t => '<si><t>' + t.replace(/</g, '&lt;').replace(/>/g, '&gt;') + '</t></si>').join('') +
    '</sst>');
  // 樣式 1 = 日期（numFmtId 14）、樣式 2 = 百分比（自訂 0.00%）
  zip.file('xl/styles.xml',
    '<?xml version="1.0"?><styleSheet ' + NS + '>' +
    '<numFmts count="1"><numFmt numFmtId="164" formatCode="0.00%"/></numFmts>' +
    '<cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="14" applyNumberFormat="1"/>' +
    '<xf numFmtId="164" applyNumberFormat="1"/></cellXfs></styleSheet>');
  zip.file('xl/worksheets/sheet1.xml',
    '<?xml version="1.0"?><worksheet ' + NS + '><sheetData>' +
    '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c>' +
    '<c r="C1" t="inlineStr"><is><t>日期</t></is></c><c r="D1" t="inlineStr"><is><t>比率</t></is></c></row>' +
    '<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>95</v></c>' +
    '<c r="C2" s="1"><v>45658</v></c><c r="D2" s="2"><v>0.955</v></c></row>' +
    '<row r="3"><c r="A3" t="s"><v>3</v></c><c r="B3"><v>88</v></c></row>' +
    '</sheetData></worksheet>');
  zip.file('xl/worksheets/sheet2.xml',
    '<?xml version="1.0"?><worksheet ' + NS + '><sheetData>' +
    '<row r="1"><c r="A1" t="s"><v>4</v></c><c r="B1" t="s"><v>5</v></c></row>' +
    '<row r="2"><c r="A2" t="s"><v>6</v></c><c r="B2"><v>3</v></c></row>' +
    '</sheetData></worksheet>');
  return zip.generateAsync({ type: 'nodebuffer' });
}

const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';

async function makePptx() {
  const zip = new JSZip();
  const slideXml = (paras, extra) =>
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" ' +
    'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<p:cSld><p:spTree>' +
    paras.map(t => '<p:sp><p:txBody><a:p><a:r><a:t>' + t + '</a:t></a:r></a:p></p:txBody></p:sp>').join('') +
    (extra || '') +
    '</p:spTree></p:cSld></p:sld>';
  zip.file('ppt/slides/slide1.xml', slideXml(
    ['簡報標題', '第一張內容 &amp; 說明'],
    '<p:pic><p:blipFill><a:blip r:embed="rId2"/></p:blipFill></p:pic>'));
  zip.file('ppt/slides/_rels/slide1.xml.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/>' +
    '</Relationships>');
  zip.file('ppt/media/image1.png', Buffer.from(PNG_1X1, 'base64'));
  zip.file('ppt/slides/slide2.xml', slideXml(['第二張投影片']));
  zip.file('ppt/slides/slide10.xml', slideXml(['第十張投影片']));
  return zip.generateAsync({ type: 'nodebuffer' });
}

async function makePdf(pages, label) {
  const doc = await PDFLib.PDFDocument.create();
  const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const p = doc.addPage([595, 842]);
    p.drawText(label + ' page ' + (i + 1), { x: 60, y: 760, size: 16, font });
  }
  return doc.save();
}

(async () => {
  console.log('== Office 轉 HTML ==');
  const docx = await office.docxToHtml(await makeDocx());
  check('docx html 含粗體文字', docx.html.includes('<strong>這是粗體標題</strong>'));
  check('docx html 含段落文字', docx.html.includes('一般段落內容'));
  check('docx html 含表格儲存格', docx.html.includes('<table>') && docx.html.includes('儲存格甲'));
  check('docx html 為完整文件且含繁中字型', docx.html.includes('<!DOCTYPE html>') &&
    docx.html.includes('Noto Sans TC') && docx.html.includes('lang="zh-Hant"'));

  const xlsx = await office.xlsxToHtml(await makeXlsx());
  check('xlsx html 含工作表名稱與表頭', xlsx.html.includes('成績表') && xlsx.html.includes('<th>姓名</th>'));
  check('xlsx html 含儲存格值', xlsx.html.includes('王小明') && xlsx.html.includes('95'));
  check('xlsx html 跳脫儲存格 HTML', xlsx.html.includes('&lt;b&gt;李小華&lt;/b&gt;') &&
    !xlsx.html.includes('<b>李小華</b>'));
  check('xlsx html 含第二張工作表', xlsx.html.includes('庫存') && xlsx.html.includes('蘋果'));
  check('xlsx 日期樣式轉日期文字', xlsx.html.includes('2025/01/01'));
  check('xlsx 百分比樣式轉百分比', xlsx.html.includes('95.5%'));

  const csv = office.csvToHtml('姓名,備註\n"王,小明","他說""好"""\n李小華,<b>粗體</b>\n');
  check('csv html 含表頭與引號欄位', csv.html.includes('<th>姓名</th>') &&
    csv.html.includes('王,小明') && csv.html.includes('他說&quot;好&quot;'));
  check('csv html 跳脫 HTML', csv.html.includes('&lt;b&gt;粗體&lt;/b&gt;'));

  const pptx = await office.pptxToHtml(await makePptx());
  check('pptx slideCount 為 3', pptx.slideCount === 3);
  check('pptx html 含投影片文字與編號', pptx.html.includes('簡報標題') &&
    pptx.html.includes('第 1 張 / 共 3 張'));
  check('pptx 依數字順序排列（2 在 10 之前）',
    pptx.html.indexOf('第二張投影片') !== -1 &&
    pptx.html.indexOf('第二張投影片') < pptx.html.indexOf('第十張投影片'));
  check('pptx 圖片以 data URL 嵌入', pptx.html.includes('data:image/png;base64,'));
  check('pptx title 取第一張第一段', pptx.title === '簡報標題');

  const md = office.markdownToHtml([
    '# 文件標題', '',
    '這是 **粗體** 與 *斜體* 與 `code`，還有 [連結](https://example.com)。', '',
    '- 項目一', '- 項目二', '  - 子項目', '',
    '1. 第一步', '2. 第二步', '',
    '| 名稱 | 數量 |', '| --- | ---: |', '| 蘋果 | 3 |', '',
    '> 引言文字', '',
    '---', '',
    '<script>alert(1)</script>'
  ].join('\n'));
  check('markdown 標題與 title', md.html.includes('<h1>文件標題</h1>') && md.title === '文件標題');
  check('markdown 粗體/斜體/code/連結', md.html.includes('<strong>粗體</strong>') &&
    md.html.includes('<em>斜體</em>') && md.html.includes('<code>code</code>') &&
    md.html.includes('<a href="https://example.com">連結</a>'));
  check('markdown 清單（含巢狀）', md.html.includes('<li>項目一</li>') &&
    md.html.includes('<li>子項目</li>') && md.html.includes('<ol>'));
  check('markdown 表格', md.html.includes('<th>名稱</th>') && md.html.includes('蘋果'));
  check('markdown 引言與分隔線', md.html.includes('<blockquote>') && md.html.includes('<hr>'));
  check('markdown 跳脫原始 HTML', !md.html.includes('<script>alert') &&
    md.html.includes('&lt;script&gt;'));

  const dispatched = await office.officeFileToHtml('我的筆記.md', Buffer.from('# 筆記標題\n內容', 'utf8'));
  check('officeFileToHtml 分派 md 且 title 為檔名', dispatched.title === '我的筆記' &&
    dispatched.html.includes('<h1>筆記標題</h1>'));
  const txt = await office.officeFileToHtml('說明.txt', Buffer.from('第一段\n\n第二段 <b>', 'utf8'));
  check('officeFileToHtml 分派 txt 並跳脫', txt.html.includes('第一段') &&
    txt.html.includes('&lt;b&gt;'));
  const dollar = await office.officeFileToHtml("報價$&確認$'單.txt", Buffer.from('內容', 'utf8'));
  check('檔名含 $& / $\' 標題不被 replace 展開',
    dollar.html.includes("<title>報價$&amp;確認$&#39;單</title>"), dollar.html.slice(0, 200));
  let unsupportedMsg = '';
  try { await office.officeFileToHtml('舊檔.doc', Buffer.from('x')); }
  catch (e) { unsupportedMsg = e.message; }
  check('不支援格式丟繁中錯誤', /不支援的檔案格式/.test(unsupportedMsg));

  console.log('== 掃描器（WIA 腳本與解析） ==');
  const listScript = scanner.buildListScannersScript();
  check('列出掃描器腳本含 WIA.DeviceManager 與 Type 1',
    listScript.includes('WIA.DeviceManager') && /Type -eq 1/.test(listScript));
  const scanScript = scanner.buildScanScript("掃描器'甲", "C:\\掃描\\頁'1.jpg", 300);
  check('掃描腳本含 Transfer/SaveFile 與 DPI',
    scanScript.includes('.Transfer(') && scanScript.includes('.SaveFile(') &&
    scanScript.includes('$dpi = 300'));
  check('掃描腳本跳脫單引號', scanScript.includes("掃描器''甲") && scanScript.includes("頁''1.jpg"));
  const parsed = scanner.parseScannerList([
    'WARNING: 雜訊行',
    '{"id":"{ABC-123}","name":"EPSON 掃描器"}',
    '',
    '不是 JSON 的一行',
    '{"id":"{DEF-456}","name":"Canon 掃描器"}',
    '{"id":"{ABC-123}","name":"重複的"}',
    '{壞掉的 JSON'
  ].join('\r\n'));
  check('parseScannerList 容忍雜訊並去重', parsed.length === 2 &&
    parsed[0].name === 'EPSON 掃描器' && parsed[1].id === '{DEF-456}');
  if (process.platform !== 'win32') {
    let listMsg = '';
    try { await scanner.listScanners(); } catch (e) { listMsg = e.message; }
    check('非 Windows listScanners 丟繁中錯誤', /僅支援 Windows WIA/.test(listMsg));
    let scanMsg = '';
    try { await scanner.scanPage({ deviceId: 'x', dpi: 300 }); } catch (e) { scanMsg = e.message; }
    check('非 Windows scanPage 丟繁中錯誤', /僅支援 Windows WIA/.test(scanMsg));
  } else {
    check('Windows 平台略過非 Windows 錯誤測試', true);
    check('Windows 平台略過 scanPage 平台測試', true);
  }

  console.log('== CLI 參數解析 ==');
  const open = cli.parseCliArgs(['--open', 'a.pdf', '--page', '3']);
  check('parseCliArgs --open --page', open.command === 'open' &&
    open.files[0] === 'a.pdf' && open.page === 3 && open.errors.length === 0);
  const merge = cli.parseCliArgs(['--merge', 'a.pdf', 'b.pdf', '-o', 'out.pdf']);
  check('parseCliArgs --merge', merge.command === 'merge' && merge.files.length === 2 &&
    merge.output === 'out.pdf' && merge.errors.length === 0);
  const wm = cli.parseCliArgs(['--watermark', '機密文件', 'in.pdf', '-o', 'out.pdf']);
  check('parseCliArgs --watermark', wm.command === 'transform' &&
    wm.watermark === '機密文件' && wm.files[0] === 'in.pdf' && wm.output === 'out.pdf');
  const combo = cli.parseCliArgs(['--pagenumbers', '--rotate', '90', 'in.pdf', '-o', 'out.pdf']);
  check('parseCliArgs --pagenumbers + --rotate 組合', combo.pagenumbers === true &&
    combo.rotate === 90 && combo.errors.length === 0);
  const macroArgs = cli.parseCliArgs(['--macro', 'macro.json', 'a.pdf', 'b.pdf', '-o', '輸出資料夾']);
  check('parseCliArgs --macro', macroArgs.command === 'macro' &&
    macroArgs.macro === 'macro.json' && macroArgs.files.length === 2 &&
    macroArgs.output === '輸出資料夾');
  const convert = cli.parseCliArgs(['--convert', 'file.docx', '-o', 'out.pdf']);
  check('parseCliArgs --convert', convert.command === 'convert' &&
    convert.files[0] === 'file.docx' && convert.output === 'out.pdf');
  const help = cli.parseCliArgs(['--help']);
  check('parseCliArgs --help', help.help === true && help.errors.length === 0);
  check('parseCliArgs 未知選項有錯誤', cli.parseCliArgs(['--bogus']).errors.length > 0);
  check('parseCliArgs 缺值有錯誤', cli.parseCliArgs(['--watermark']).errors.length > 0);
  check('parseCliArgs 旋轉角度不合法有錯誤',
    cli.parseCliArgs(['--rotate', '45', 'in.pdf', '-o', 'out.pdf']).errors.length > 0);

  console.log('== 巨集驗證與套用 ==');
  const goodMacro = {
    name: '測試巨集',
    actions: [
      { type: 'watermark', text: '機密文件', size: 54, opacity: 0.2, rotation: 45 },
      { type: 'pagenumbers', prefix: '頁碼-', pad: 3 },
      { type: 'rotate', angle: 90 },
      { type: 'optimize' }
    ]
  };
  const checkedGood = cli.validateMacro(goodMacro);
  check('validateMacro 合法巨集 ok', checkedGood.ok && checkedGood.actions.length === 4);
  check('validateMacro 壞巨集不 ok', !cli.validateMacro({ actions: [{ type: 'nope' }] }).ok &&
    !cli.validateMacro({ actions: [] }).ok &&
    !cli.validateMacro({ actions: [{ type: 'watermark' }] }).ok &&
    !cli.validateMacro(null).ok);
  const defaults = cli.validateMacro({ actions: [{ type: 'pagenumbers' }] });
  check('validateMacro 補預設值', defaults.ok && defaults.actions[0].prefix === '' &&
    defaults.actions[0].pad === 1);

  const srcPdf = await makePdf(2, 'Macro');
  const macroOut = await cli.applyMacro(srcPdf, {
    name: '浮水印加頁碼',
    actions: [
      { type: 'watermark', text: '機密文件' },
      { type: 'pagenumbers', prefix: '頁碼-', pad: 3 }
    ]
  });
  const macroDoc = await PDFLib.PDFDocument.load(macroOut);
  check('applyMacro 輸出可重讀且頁數相同', macroDoc.getPageCount() === 2 &&
    macroOut.length > srcPdf.length);

  console.log('== runCli ==');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'office-cli-test-'));
  try {
    const aPath = path.join(tmp, 'a.pdf');
    const bPath = path.join(tmp, 'b.pdf');
    fs.writeFileSync(aPath, await makePdf(2, 'Alpha'));
    fs.writeFileSync(bPath, await makePdf(3, 'Beta'));
    const logs = [];
    const io = { log: m => logs.push(m), error: m => logs.push(m) };

    const mergedPath = path.join(tmp, 'merged.pdf');
    const mergeCode = await cli.runCli(['--merge', aPath, bPath, '-o', mergedPath], io);
    const mergedDoc = fs.existsSync(mergedPath)
      ? await PDFLib.PDFDocument.load(fs.readFileSync(mergedPath)) : null;
    check('runCli merge 成功且頁數為總和', mergeCode === 0 && mergedDoc &&
      mergedDoc.getPageCount() === 5);
    check('runCli 輸出繁中進度', logs.some(m => /合併完成/.test(m)));

    const wmPath = path.join(tmp, 'wm.pdf');
    const wmCode = await cli.runCli(
      ['--watermark', '機密', '--pagenumbers', '--rotate', '90', aPath, '-o', wmPath], io);
    const wmDoc = fs.existsSync(wmPath)
      ? await PDFLib.PDFDocument.load(fs.readFileSync(wmPath)) : null;
    check('runCli 浮水印+頁碼+旋轉成功', wmCode === 0 && wmDoc &&
      wmDoc.getPageCount() === 2 && wmDoc.getPage(0).getRotation().angle === 90);

    const macroPath = path.join(tmp, 'macro.json');
    fs.writeFileSync(macroPath, JSON.stringify(goodMacro), 'utf8');
    const macroOutDir = path.join(tmp, 'macro-out');
    const macroCode = await cli.runCli(['--macro', macroPath, aPath, bPath, '-o', macroOutDir], io);
    check('runCli macro 批次輸出到資料夾', macroCode === 0 &&
      fs.existsSync(path.join(macroOutDir, 'a.pdf')) &&
      fs.existsSync(path.join(macroOutDir, 'b.pdf')));

    check('runCli --help 回傳 0', (await cli.runCli(['--help'], io)) === 0);
    check('runCli 未知選項回傳 2', (await cli.runCli(['--bogus'], io)) === 2);
    check('runCli 無參數回傳 2', (await cli.runCli([], io)) === 2);
    check('runCli merge 檔案不足回傳 2',
      (await cli.runCli(['--merge', aPath, '-o', mergedPath], io)) === 2);
    check('runCli 檔案不存在回傳 1',
      (await cli.runCli(['--merge', aPath, path.join(tmp, '不存在.pdf'), '-o', mergedPath], io)) === 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  console.log('\n結果：PASS ' + pass + ' / FAIL ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(err => {
  console.error('FAIL 測試執行錯誤：', err && err.stack ? err.stack : err);
  console.log('\n結果：PASS ' + pass + ' / FAIL ' + (fail + 1));
  process.exit(1);
});
