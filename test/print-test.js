/* 列印邏輯測試（#58） */
const P = require('../src/print-core.js');
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok', n); } else { fail++; console.log('  FAIL', n); } };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
ok(eq(P.parseRange('1-3,5,8-', 10), [0,1,2,4,7,8,9]), '自訂範圍 1-3,5,8-');
ok(eq(P.pageOrder({ total: 6, rangeKind: 'all', subset: 'odd' }).indices, [0,2,4]), '奇數頁子集合');
ok(eq(P.pageOrder({ total: 6, rangeKind: 'all', subset: 'even' }).indices, [1,3,5]), '偶數頁子集合');
ok(eq(P.pageOrder({ total: 4, rangeKind: 'all', reverse: true }).indices, [3,2,1,0]), '反向順序');
ok(eq(P.pageOrder({ total: 3, rangeKind: 'all', copies: 2, collate: true }).order, [0,1,2,0,1,2]), '逐份列印');
ok(eq(P.pageOrder({ total: 3, rangeKind: 'all', copies: 2, collate: false }).order, [0,0,1,1,2,2]), '不逐份');
ok(eq(P.pageOrder({ total: 9, rangeKind: 'current', current: 4 }).indices, [4]), '當前頁');
const a4 = Array(5).fill({ w: 595, h: 842 });
const fit = P.printPlan({ total: 5, rangeKind: 'all', scaleType: 'fit', paper: 'a4', orient: 'auto' }, a4);
ok(fit.sheets.length === 5 && fit.scalePercent > 90 && fit.scalePercent <= 100, '符合邊界 5 張 ' + fit.scalePercent + '%');
const none = P.printPlan({ total: 1, rangeKind: 'all', scaleType: 'none', paper: 'a4' }, a4);
ok(none.scale === 1, '無縮放=實際大小');
const shrink = P.printPlan({ total: 1, rangeKind: 'all', scaleType: 'shrink', paper: 'a4' }, [{ w: 300, h: 400 }]);
ok(shrink.scale === 1, '拉遠不放大');
const custom = P.printPlan({ total: 1, rangeKind: 'all', scaleType: 'custom', zoom: 50, paper: 'a4' }, a4);
ok(custom.scale === 0.5, '自定義 50%');
const nup = P.printPlan({ total: 5, rangeKind: 'all', scaleType: 'nup', nupCols: 2, nupRows: 2, paper: 'a4' }, a4);
ok(nup.sheets.length === 2 && nup.sheets[0].pages.length === 4, '每張多頁 4合1');
const bk = P.printPlan({ total: 8, rangeKind: 'all', scaleType: 'booklet', paper: 'a4', orient: 'landscape' },
  Array(8).fill({ w: 595, h: 842 }));
ok(eq(bk.sheets.map(s => s.pages), [[7,0],[1,6],[5,2],[3,4]]), '小冊子拼版順序');
const tile = P.printPlan({ total: 1, rangeKind: 'all', scaleType: 'tile', paper: 'a4', orient: 'portrait' },
  [{ w: 1190, h: 1684 }]);
ok(tile.sheets.length >= 4, '分塊多張 ' + tile.sheets.length);
const land = P.printPlan({ total: 1, rangeKind: 'all', scaleType: 'fit', paper: 'a4', orient: 'auto', autoRotate: true },
  [{ w: 1190, h: 842 }]);
ok(land.sheet.landscape && land.sheet.mm[0] === 297, '自動旋轉橫向 A4 297mm');
console.log(`print-test: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
