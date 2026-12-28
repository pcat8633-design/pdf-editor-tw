const assert = require('assert');
const V6 = require('../src/v6-core.js');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };
// 標準 A4 直式、等比置中
let p = V6.resizePlan({ w: 612, h: 792 }, { mode: 'standard', baseW: 595, baseH: 842, orient: 'auto' });
ok(p.w === 595 && p.h === 842 && p.sx === p.sy && p.ty > 0, 'standard fit');
// 橫式頁面自動橫式
p = V6.resizePlan({ w: 842, h: 595 }, { mode: 'standard', baseW: 595, baseH: 842, orient: 'auto' });
ok(p.w === 842 && p.h === 595, 'auto landscape');
// 比例 / 增減 / 自訂 / 不縮放內容 / 偏移
ok(V6.resizePlan({ w: 400, h: 600 }, { mode: 'scale', scalePct: 50 }).w === 200, 'scale');
ok(V6.resizePlan({ w: 400, h: 600 }, { mode: 'delta', deltaW: 72, deltaH: -72 }).h === 528, 'delta');
p = V6.resizePlan({ w: 400, h: 600 }, { mode: 'custom', baseW: 800, baseH: 600, keepRatio: false });
ok(p.sx === 2 && p.sy === 1, 'stretch');
p = V6.resizePlan({ w: 400, h: 600 }, { mode: 'custom', baseW: 800, baseH: 900, scaleContent: false, offsetX: 10, offsetY: 20 });
ok(p.sx === 1 && p.tx === 210 && p.ty === 130, 'no scale + offset');
console.log('resize-pages-test: ' + n + ' passed');
