/* #434 分割連續快速縮放全白迴歸：
   真因：每次縮放整批重建 holder（舊畫面被丟、舊渲染取消不到排隊），
   新 canvas 從白底開始；observer root 用 viewport，下一頁沒預渲染。 */
const fs = require('fs');
let n = 0;
const ok = (c, m) => { if (!c) throw new Error(m); n++; console.log('ok -', m); };
const app = fs.readFileSync('src/renderer/app.js', 'utf8');
const build = app.slice(app.indexOf('function buildSplitContPane'),
  app.indexOf('function refreshSplitContinuous'));
ok(build.includes('const reusable =') && build.includes('splitContPageKey(pages[idx])'),
  '同文件同頁身分重用 holder，不整批重建');
ok(build.indexOf('if (reusable)') < build.indexOf("box.innerHTML = ''"),
  '重用判斷在清空 DOM 之前');
ok(build.includes('existing.forEach(cancelSplitContHolder)'),
  '真的重建前先取消舊 holder 渲染，不留佇列');
ok(build.includes("{ root: box, rootMargin: '600px 0px' }"),
  'observer 以該區容器為 root，下一頁有預渲染');
const render = app.slice(app.indexOf('async function renderSplitContPage'),
  app.indexOf('function buildSplitContPane'));
ok(render.includes('if (holder._hasBitmap && canvas.width > 0') &&
  render.includes('ctx.drawImage(snapshot, 0, 0, canvas.width, canvas.height)'),
  '改尺寸前快照舊畫面墊底，不白閃');
ok(render.includes("const off = document.createElement('canvas')") &&
  render.includes('renderPdfPageCropped(offCtx') &&
  render.includes('ctx.drawImage(off, 0, 0)'),
  '新倍率離屏渲染，完成才貼上');
ok(render.includes('if (holder._renderTask && !holder._hasBitmap) return;'),
  '無畫面頁首次渲染不取消，畫完當墊底');
ok(render.includes('if (scaleUsed !== scale && holder.isConnected)'),
  '首次渲染期間又縮放，畫完接著畫最新倍率');
const teardown = app.slice(app.indexOf('function teardownSplitContinuous'),
  app.indexOf('function setSplitContinuous'));
ok(teardown.includes('cancelSplitContHolder'), '離開模式取消還在畫的渲染');
console.log('split-cont-zoom-white-434-test: ' + n + ' passed');
