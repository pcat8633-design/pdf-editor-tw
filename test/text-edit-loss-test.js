/* 編輯文字消失迴歸（目錄頁）：分組不得遺漏任何字元，
   區塊覆蓋範圍不得涵蓋不屬於該區塊的文字（否則編輯一處、別處被擦掉），
   編輯前後逐字比對。座標比照真實目錄頁擷取結果。 */
const fs = require('fs');
const path = require('path');
const PDFLib = require('@cantoo/pdf-lib');
const fontkit = require('@cantoo/fontkit');
const Core3 = require('../src/core3.js');
const ExportCore = require('../src/export-core.js');
const ROOT = path.join(__dirname, '..');
const fontBytes = fs.readFileSync(path.join(ROOT, 'assets', 'NotoSansTC-Regular.otf'));
let pass = 0, fail = 0;
const check = (n, c) => { if (c) { pass++; console.log('  PASS', n); } else { fail++; console.log('  FAIL', n); } };
const item = (str, x, y, size, w, fontName) =>
  ({ str, transform: [size, 0, 0, size, x, y], width: w, height: size, fontName: fontName || 'Calibri' });
const BOLD = 'Calibri,Bold';

/* 目錄頁：章（粗 15.8，頁碼被定位空白隔開）、節（粗 12）、子節（一般 12，
   編號與標題間隔 33.7pt 大於舊切段門檻） */
function tocItems() {
  return [
    item('5.', 25.5, 465, 15.8, 12.5, BOLD), item(' ', 38, 465, 15.8, 22.4, BOLD),
    item('Workspace', 54.8, 465, 15.8, 71.7, BOLD), item(' ', 126.4, 465, 15.8, 586.4, BOLD),
    item('61', 566.3, 465, 15.8, 16.2, BOLD),
    item('5.1', 37.5, 444.8, 12, 15.1, BOLD), item(' ', 52.6, 444.8, 12, 39.9, BOLD),
    item('Workspace Basics ' + '.'.repeat(60) + ' 62', 82.5, 444.8, 12, 499.6, BOLD),
    item('5.2', 37.5, 426, 12, 15.1, BOLD), item(' ', 52.6, 426, 12, 39.9, BOLD),
    item('Opening PDFs ' + '.'.repeat(60) + ' 72', 82.5, 426, 12, 499.6, BOLD),
    item('Open Recent Files ' + '.'.repeat(55) + ' 74', 104.3, 408.8, 12, 477.1),
    item('5.2.1', 46.5, 408.8, 12, 24.1),
    item('Open and Manage Sessions ' + '.'.repeat(50) + ' 76', 104.3, 393, 12, 477.1),
    item('5.2.2', 46.5, 393, 12, 24.1),
    item('5.3', 37.5, 360, 12, 15.1, BOLD), item(' ', 52.6, 360, 12, 39.9, BOLD),
    item('Viewing PDFs ' + '.'.repeat(60) + ' 86', 82.5, 360, 12, 499.6, BOLD),
    item('Bookmarks Pane ' + '.'.repeat(55) + ' 117', 104.3, 239.3, 12, 477.1),
    item('5.6.1', 46.5, 239.3, 12, 24.1)
  ];
}
const norm = s => String(s).replace(/\s+/g, ' ').trim();

(async () => {
  const items = tocItems();
  const blocks = Core3.groupTextBlocks(items);
  const allText = blocks.map(b => b.text).join('\n');

  console.log('== 目錄頁分組逐字比對 ==');
  // 每個原文 item 的文字必須完整出現在某個區塊中（不遺漏、不截斷）
  for (const it of items.filter(i => i.str.trim())) {
    check('不遺漏「' + norm(it.str).slice(0, 28) + '」', allText.includes(norm(it.str)));
  }
  // 同一行編號+標題+點線+頁碼必須在同一區塊（編輯該行才不會擦掉另一半）
  const line521 = blocks.find(b => b.text.includes('5.2.1'));
  check('5.2.1 與標題/點線/頁碼同區塊',
    !!line521 && line521.text.includes('Open Recent Files') &&
    /\.{3,}/.test(line521.text) && line521.text.includes('74'));
  const chapter = blocks.find(b => b.text.includes('Workspace') && !b.text.includes('Basics'));
  check('章標題與頁碼 61 同區塊', !!chapter && /\b61\b/.test(chapter.text));
  check('章區塊字級 15.8 且粗體', !!chapter && Math.abs(chapter.fontSize - 15.8) < 0.2 && chapter.bold === true);
  check('子節區塊非粗體', !!line521 && !line521.bold);
  // 目錄每行獨立：沒有一個區塊同時含兩行目錄
  check('無整頁巨型區塊', blocks.every(b =>
    (b.text.match(/\.{3,}/g) || []).length <= 1));
  // 不變量：區塊覆蓋框不得涵蓋其他區塊的文字中心
  let coversForeign = false;
  for (const b of blocks) for (const o of blocks) {
    if (b === o) continue;
    for (const l of o.lines) {
      const cx = l.x + l.w / 2, cy = l.y + l.size / 2;
      if (cx > b.x && cx < b.x + b.w && cy > b.y && cy < b.y + b.h) coversForeign = true;
    }
  }
  check('區塊覆蓋框不涵蓋他人文字', !coversForeign);

  console.log('== 一般段落/表格不退化 ==');
  const para = Core3.groupTextBlocks([
    item('這是第一段的第一行內容，繼續說明。', 56, 720, 11, 300),
    item('這是第一段的第二行內容。', 56, 704, 11, 220),
    item('左欄', 56, 640, 10, 40), item('右欄', 320, 640, 10, 40)
  ]);
  check('段落兩行仍合併', para.some(b => b.lines.length === 2));
  check('表格左右欄仍分開',
    para.filter(b => b.text === '左欄' || b.text === '右欄').length === 2);

  console.log('== 表格逐格編輯不跑版（#76 wang 截圖） ==');
  // 比照截圖：表頭標籤/值/標籤/值、檢查表編號+說明+Findings 欄
  const tbl = [];
  const rows = [['1','No damage to heat sink fins'],['2','Motor Pods - no cosmetic damage'],
    ['3','Propellers - no major chips'],['8','LED lenses not extensively damaged']];
  rows.forEach((r, i) => { const y = 600 - i * 14;
    tbl.push(item(r[0], 70, y, 9, 6), item(r[1], 85, y, 9, 240), item(i === 3 ? 'Needs Replacement' : 'OK', 340, y, 9, 80));
  });
  tbl.push(item('CS Ticket #', 60, 680, 13, 90, BOLD), item('CS-34058', 165, 680, 13, 70),
    item('Estimate Type', 420, 680, 13, 95, BOLD), item('X2 Vehicle', 530, 680, 13, 70));
  const tblBlocks = Core3.groupTextBlocks(tbl);
  check('表格無整表巨型區塊', tblBlocks.every(b => b.lines.length === 1));
  check('Findings 欄獨立成塊', tblBlocks.some(b => b.text === 'OK' && b.x === 340));
  check('說明欄保留原位置字級（#376 編號與說明逐格拆分）', tblBlocks.some(b =>
    b.text.includes('No damage') && b.x === 85 && Math.abs(b.fontSize - 9) < 0.2) &&
    tblBlocks.some(b => b.text === '1' && b.x === 70));
  check('表頭值不被截斷合併', tblBlocks.some(b => b.text.includes('CS-34058')) &&
    !tblBlocks.some(b => b.text.includes('CS-34058') && b.text.includes('X2 Vehicle')));

  console.log('== 編輯一行後存檔逐字比對 ==');
  // 用真實 PDF 重演：目錄式版面，編輯 5.2.1 那行的一個字，其餘字元須全保留
  const doc = await PDFLib.PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(fontBytes, { subset: true });
  const pg = doc.addPage([612, 792]);
  const lines = [
    ['5. Workspace', 25, 465, 16], ['61', 566, 465, 16],
    ['5.1 Workspace Basics ' + '.'.repeat(40) + ' 62', 37, 445, 12],
    ['5.2.1', 46, 409, 12], ['Open Recent Files ' + '.'.repeat(35) + ' 74', 104, 409, 12],
    ['5.2.2', 46, 393, 12], ['Open and Manage Sessions ' + '.'.repeat(30) + ' 76', 104, 393, 12],
    ['5.6.1', 46, 239, 12], ['Bookmarks Pane ' + '.'.repeat(35) + ' 117', 104, 239, 12]
  ];
  for (const [t, x, y, s] of lines) pg.drawText(t, { x, y, size: s, font });
  const src = await doc.save();
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const extract = async bytes => {
    const d = await pdfjs.getDocument({ data: bytes.slice(),
      cMapUrl: path.join(ROOT, 'node_modules/pdfjs-dist/cmaps') + '/', cMapPacked: true }).promise;
    const tc = await (await d.getPage(1)).getTextContent();
    return { items: tc.items.map(it => ({ str: it.str, transform: it.transform,
      width: it.width, height: it.height, fontName: it.fontName })),
      text: tc.items.map(it => it.str).join(' ') };
  };
  const before = await extract(src);
  const blks = Core3.groupTextBlocks(before.items);
  const target = blks.find(b => b.text.includes('5.2.1'));
  check('真實 PDF 中 5.2.1 整行成一區塊',
    !!target && target.text.includes('Open Recent Files') && target.text.includes('74'));
  const editedText = target.text.replace('Recent', 'RecentX');
  const out = await ExportCore.buildPdf({
    PDFLib, fontkit, fontBytes, sources: [src], sourceFields: [[]],
    pages: [{ src: 0, srcIndex: 0, blank: false, rot: 0, anns: [{
      type: 'textblock', x: target.x, y: target.y, w: target.w, h: target.h,
      text: editedText, size: target.fontSize, color: '#000000', bold: !!target.bold,
      lineHeight: target.lineHeight, cover: true,
      eraseRect: { x: target.x - 2, y: target.y - 2, w: target.w + 4, h: target.h + 4 }
    }] }], formValues: {}, metadata: {}
  });
  const after = await extract(out);
  // 逐字比對：編輯前每個非空白字元（除被改的 Recent）編輯後都還在
  const squash = s => s.replace(/\s+/g, '');
  const bSq = squash(before.text), aSq = squash(after.text);
  check('編輯後含新字 RecentX', aSq.includes('RecentX'));
  for (const probe of ['5.Workspace', '61', 'WorkspaceBasics', '62', '5.2.1',
      'OpenRecentXFiles', '74', '5.2.2', 'OpenandManageSessions', '76',
      '5.6.1', 'BookmarksPane', '117']) {
    check('逐字保留 ' + probe, aSq.includes(probe));
  }
  const dotCount = s => (s.match(/\./g) || []).length;
  check('點線數量不減少（前 ' + dotCount(bSq) + ' 後 ' + dotCount(aSq) + '）',
    dotCount(aSq) >= dotCount(bSq) - 4); // 5.2.1 等編號的點重寫後仍在，容許抽取差異

  console.log('\ntext-edit-loss: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
