/* #428 縮放裁切迴歸：舊倍率渲染必須真的被取消，四條渲染路徑都要接上。
   真因：pageRenderTask 從未賦值，取消永遠沒生效，大圖面舊畫面晚到蓋新尺寸。 */
const fs = require('fs');
let n = 0;
const ok = (c, m) => { if (!c) throw new Error(m); n++; console.log('ok -', m); };
const app = fs.readFileSync('src/renderer/app.js', 'utf8');
const app3 = fs.readFileSync('src/renderer/app3.js', 'utf8');
ok(app.includes('if (opts && opts.onTask) opts.onTask(task)'), 'renderPdfPageCropped 交回渲染工作');
ok(app.includes('onTask: t => { pageRenderTask = t; }'), '主頁保存渲染工作');
ok(app.includes('onTask: t => { secondRenderTask = t; }'), '第二頁保存渲染工作');
ok(app.includes('onTask: t => { holder._renderTask = t; }'), '分割連續保存渲染工作');
ok(app3.includes('holder._renderTask = task'), '連續捲動保存渲染工作');
const rp = app.indexOf('async function renderPage()');
ok(app.indexOf('pageRenderTask.cancel()', rp) < app.indexOf('const cssW', rp),
  '主頁先取消舊渲染才改 canvas 尺寸');
ok((app.match(/_renderSeq/g) || []).length >= 4 && (app3.match(/_renderSeq/g) || []).length >= 3,
  '分割連續/連續捲動有序號守衛，舊倍率不貼上');
console.log('zoom-render-race-428-test: ' + n + ' passed');
