/* ai.md 剩餘屬實問題回歸（#306，疊 #305）：
   只有豎線時同格續行合併/對齊與跨豎線防過度合併、翻譯格線偵測、
   深底反白字與底色取樣內縮、Agent 文字註解 yTop、Excel 標籤順序
   與空 cols、" 運算子數字不誤算字距、英俄字典無重複鍵。 */
const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');
const Core3 = require('../src/core3.js');
const Core2 = require('../src/core2.js');
const ContentRewrite = require('../src/content-rewrite.js');
const I18nCore = require('../src/i18n-core.js');
let pass = 0, fail = 0;
const check = (n, c, extra) => {
  if (c) { pass++; console.log('  PASS', n); }
  else { fail++; console.log('  FAIL', n, extra || ''); }
};
const item = (str, x, y, size, w) =>
  ({ str, transform: [size, 0, 0, size, x, y], width: w, height: size, fontName: 'Calibri' });
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

console.log('== 只有垂直格線、右欄有字：同格續行合併 ==');
const twoCol = [
  item('Check the hub and', 60, 680, 11, 90),
  item('all 4 arms', 64, 664, 11, 55),       // 起點對齊 4pt 的續行
  item('OK', 200, 680, 11, 30),
  item('OK', 200, 664, 11, 30)
];
const vOnly = Core3.groupTextBlocks(twoCol,
  { vLines: [{ x: 180, y0: 650, y1: 695 }], hLines: [] });
const left = vOnly.find(b => b.text.includes('hub'));
check('無 hLines、只有 vLines 時續行合併為 1 塊',
  !!left && left.text.includes('all 4 arms') && left.lines.length === 2,
  JSON.stringify(vOnly.map(b => b.text)));
check('右欄自成一塊不黏進左欄',
  !!left && !left.text.includes('OK') && vOnly.length === 2,
  JSON.stringify(vOnly.map(b => b.text)));
const noGrid = Core3.groupTextBlocks(twoCol);
check('對照：完全無格線時有鄰欄仍逐行獨立（#76 防護不退化）',
  noGrid.length === 4, JSON.stringify(noGrid.map(b => b.text)));

console.log('== 跨行合併查起點對齊與跨垂直格線（防過度合併） ==');
const misaligned = Core3.groupTextBlocks([
  item('Left cell text', 60, 680, 11, 90),
  item('shifted line', 95, 664, 11, 60),     // 起點差 35pt，非同欄續行
  item('Right', 220, 680, 11, 40),
  item('Right2', 220, 664, 11, 40)
], { vLines: [{ x: 190, y0: 650, y1: 695 }], hLines: [] });
check('有鄰欄且起點未對齊（>6pt）不合併',
  !misaligned.some(b => b.text.includes('Left cell') &&
    b.text.includes('shifted')),
  JSON.stringify(misaligned.map(b => b.text)));
const crossV = Core3.groupTextBlocks([
  item('Wide header text', 60, 680, 11, 90),
  item('next row text', 64, 664, 11, 90),
  item('OK', 200, 680, 11, 30),
  item('OK', 200, 664, 11, 30)
], { vLines: [{ x: 105, y0: 650, y1: 695 },
              { x: 180, y0: 650, y1: 695 }], hLines: [] });
check('跨垂直格線（豎線穿過兩行範圍）不合併',
  !crossV.some(b => b.text.includes('Wide header') &&
    b.text.includes('next row')),
  JSON.stringify(crossV.map(b => b.text)));
const crossH = Core3.groupTextBlocks([
  item('Row one', 60, 680, 11, 70),
  item('Row two', 60, 664, 11, 70),
  item('A', 200, 680, 11, 20),
  item('B', 200, 664, 11, 20)
], { vLines: [{ x: 180, y0: 650, y1: 695 }],
     hLines: [{ y: 672, x0: 50, x1: 240 }] });
check('跨水平格線不合併（對齊也不合）', crossH.length === 4,
  JSON.stringify(crossH.map(b => b.text)));

console.log('== agent.js 翻譯格線/字色/取樣/yTop（靜態接線） ==');
const agent = read('src/renderer/agent.js');
check('不再檢查不存在的 DxfCore', !agent.includes('DxfCore'));
check('格線改用 V8Layer/V8Core 擷取',
  agent.includes('pageGridLines') &&
  agent.includes('window.V8Layer.pageContentString(pg)') &&
  agent.includes('window.V8Core.buildContentTree'));
check('m/l 線段與 re 矩形邊都擷取',
  agent.includes("seg.op === 're'") && agent.includes("seg.op === 'l'"));
check('格線傳入 collectSegments 的 groupTextBlocks',
  /groupTextBlocks\(items,\s*\{\s*vLines,\s*hLines\s*\}\)/.test(agent));
check('格線加入排版障礙（kind line，inTable 可判定）',
  agent.includes("kind: 'line'") &&
  agent.includes('pageLayoutObstacles(pi, pg, grid)'));
check('深底自動反白字（亮度 <140 用白字）',
  /lum\s*<\s*140\s*\?\s*'#ffffff'\s*:\s*'#000000'/.test(agent) &&
  agent.includes('0.299 * bgRgb[0]'));
check('譯文字色不再寫死黑色',
  !/color:\s*'#000000',\s*align:/.test(agent));
check('底色取樣框內縮避開相鄰色塊/格線',
  agent.includes('Math.min(2, Math.floor(orc.w / 6), Math.floor(orc.h / 6))'));
check('add_annotation 補 yTop',
  agent.includes('yTop: (a.y == null ? 700 : a.y) + 18'));

console.log('== Excel pageMargins/pageSetup 順序與空 cols ==');
(async () => {
  const xlsx = await Core2.buildXlsx(JSZip,
    [{ name: '表', rows: [['姓名', '金額'], ['王小明', '1,200']] }]);
  const xml = await (await JSZip.loadAsync(xlsx))
    .file('xl/worksheets/sheet1.xml').async('string');
  check('<pageMargins> 在 <pageSetup> 之前',
    xml.indexOf('<pageMargins') >= 0 &&
    xml.indexOf('<pageMargins') < xml.indexOf('<pageSetup'), xml);
  check('有資料時輸出 <cols><col .../></cols>',
    /<cols><col /.test(xml) && xml.includes('</cols>'));
  for (const rows of [[], [[]]]) {
    const empty = await Core2.buildXlsx(JSZip, [{ name: '空表', rows }]);
    const exml = await (await JSZip.loadAsync(empty))
      .file('xl/worksheets/sheet1.xml').async('string');
    check('空表（rows=' + JSON.stringify(rows) + '）無空 <cols></cols>',
      !exml.includes('<cols>') && !exml.includes('</cols>'), exml);
    check('空表 pageMargins 仍在 pageSetup 之前',
      exml.indexOf('<pageMargins') < exml.indexOf('<pageSetup'));
  }

  console.log('== content-rewrite " 運算子數字不誤算字距 ==');
  const advOf = s => {
    const ops = ContentRewrite.parseOps(s).filter(o => o.advance != null);
    return ops.length ? ops[ops.length - 1].advance : null;
  };
  const tj = advOf('BT /F1 12 Tf 14 TL 2 Tc 5 Tw 60 700 Td (Hello) Tj ET');
  const dq = advOf('BT /F1 12 Tf 14 TL 60 700 Td 5 2 (Hello) " ET');
  check('" 的 aw/ac 數字不算字距偏移（與同 Tc/Tw 的 Tj 前進量一致）',
    tj != null && dq != null && Math.abs(tj - dq) < 1e-9,
    'Tj=' + tj + ' "=' + dq);
  const tjArr = advOf('BT /F1 12 Tf 14 TL 2 Tc 5 Tw 60 700 Td [(Hel) -500 (lo)] TJ ET');
  check('TJ 陣列數字仍算字距偏移（-500 = +6pt）',
    tjArr != null && Math.abs(tjArr - tj - 6) < 1e-9,
    'TJ=' + tjArr + ' Tj=' + tj);

  console.log('== i18n 英俄無重複鍵、完成=Done ==');
  check("I18nCore.t('en','完成') === 'Done'",
    I18nCore.t('en', '完成') === 'Done', I18nCore.t('en', '完成'));
  check("I18nCore.t('ru','完成') === 'Готово'",
    I18nCore.t('ru', '完成') === 'Готово', I18nCore.t('ru', '完成'));
  const src = read('src/i18n-core.js').replace(/\r\n/g, '\n'); // Windows CRLF checkout 正規化，否則切段標記對不上
  const section = (from, to) => src.split(from)[1].split(to)[0];
  const pairRe = /("(?:[^"\\]|\\.)*")\s*:\s*("(?:[^"\\]|\\.)*")/g;
  const dictKeys = part => [...part.matchAll(pairRe)]
    .map(m => JSON.parse(m[1]));
  const enKeys = dictKeys(section('"en": {', '\n    },\n    "ru": {'));
  const ruKeys = dictKeys(section('"ru": {', '\n    }\n  };'));
  const dups = ks => ks.filter((k, i) => ks.indexOf(k) !== i);
  check('DICT.en 無重複鍵', dups(enKeys).length === 0,
    JSON.stringify(dups(enKeys)));
  check('DICT.ru 無重複鍵', dups(ruKeys).length === 0,
    JSON.stringify(dups(ruKeys)));
  check('英俄鍵數一致（同步）', enKeys.length === ruKeys.length,
    enKeys.length + ' vs ' + ruKeys.length);
  check('顯示/隱藏保留按鈕譯法',
    I18nCore.t('en', '顯示') === 'Show' &&
    I18nCore.t('en', '隱藏') === 'Hidden' &&
    I18nCore.t('ru', '顯示') === 'Показать');

  console.log('\nai306-remaining-fixes: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
