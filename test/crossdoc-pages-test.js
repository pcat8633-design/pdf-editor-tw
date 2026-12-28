/* #353 跨文件拖曳/複製頁面接線守護（行為驗證見 ui-crossdoc-pages-test.js） */
const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(ROOT, 'src/renderer/app.js'), 'utf8');
const ux = fs.readFileSync(path.join(ROOT, 'src/renderer/ux.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'src/renderer/styles.css'), 'utf8');
let pass = 0, fail = 0;
const check = (n, ok) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n); };
check('完整頁面深複製含註解新id', app.includes('clonePageItemsInto') && app.includes('pg.anns'));
check('來源映射進目標文件sources', app.includes('target.sources.push(it.source)'));
check('目標文件歷史可復原', app.includes('docHistoryEntry(target)'));
check('拖曳帶跨文件payload', app.includes('application/x-pwd-pages'));
check('分頁放置目標', app.includes("div.classList.add('drop-target')"));
check('插入位置指示線', css.includes('.thumb.drop-before') && css.includes('.thumb.drop-after'));
check('右鍵複製到其他文件', ux.includes('複製所選') && ux.includes('到其他文件'));
check('Shift範圍多選', ux.includes('thumbAnchor'));
check('原文件保留說明', app.includes('原文件保留'));
console.log(pass + '/' + (pass + fail) + ' PASS');
process.exit(fail ? 1 : 0);
