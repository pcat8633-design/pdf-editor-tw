/* #469 複驗阻擋問題迴歸（真實滑鼠）：右頁/連續/分割拖已選線整組移動、
   形狀找不到不無限重繪凍結、跨頁加選保留、點已多選線收合單選。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-marquee-drag-469-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();
let store = { prefs: { uiLanguage: 'zh-Hant' } };
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => {
  store = Object.assign({}, store, d); return store;
});
ipcMain.handle('read-font', async () =>
  new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => {
  const f = path.join(ROOT, 'assets/sRGB.icc');
  return fs.existsSync(f) ? new Uint8Array(fs.readFileSync(f)) : new Uint8Array(0);
});
for (const ch of ['open-pdf', 'open-files', 'open-external', 'save-pdf', 'save-file',
  'choose-folder', 'clipboard-read', 'clipboard-write-text', 'clipboard-write-image',
  'encrypt-pdf', 'sign-pdf', 'office-to-pdf', 'scanner-list', 'scanner-scan',
  'verify-signatures', 'tsa-request', 'pending-open', 'app-version', 'read-file-path',
  'open-image', 'save-overwrite', 'save-to-folder', 'email-document', 'url-to-pdf',
  'html-to-pdf', 'ocr-start', 'ocr-recognize', 'ocr-cancel', 'check-update',
  'open-app-folder', 'watch-folder-start', 'watch-folder-stop', 'rust-engine',
  'llm-chat', 'llm-test', 'model-search', 'model-files', 'model-download',
  'model-cancel', 'model-list', 'model-start', 'model-stop', 'model-status',
  'model-runtime-install', 'list-printers', 'print-html', 'print-pdf', 'print-images',
  'model-delete', 'hw-specs', 'gpu-list', 'window-control'])
  ipcMain.handle(ch, async () =>
    (ch === 'list-printers' || ch === 'model-list' ? [] : null));
let pass = 0, fail = 0;
const ok = (c, n, d) => {
  if (c) { pass++; console.log('  ok', n, d || ''); }
  else { fail++; console.log('  FAIL', n, d || ''); }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
setTimeout(() => {
  console.log(`marquee-drag-469: ${pass} pass, ${fail + 1} fail (timeout)`);
  app.exit(2);
}, 150000).unref();
app.whenReady().then(async () => {
  const errors = [];
  try {
    const win = new BrowserWindow({ width: 1600, height: 1000, show: true,
      webPreferences: { preload: path.join(ROOT, 'src/preload.js'),
        contextIsolation: true } });
    win.webContents.on('console-message', (_e, level, msg) => {
      if (level >= 3) errors.push(msg);
    });
    await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
    await sleep(1500);
    const js = s => win.webContents.executeJavaScript(s, true);
    const L = require('@cantoo/pdf-lib');
    const doc = await L.PDFDocument.create();
    for (let i = 0; i < 3; i++) {
      const pg = doc.addPage([595, 842]);
      pg.drawLine({ start: { x: 100, y: 400 }, end: { x: 400, y: 400 },
        thickness: 3, color: L.rgb(0, 0, 1) });
      pg.drawLine({ start: { x: 100, y: 300 }, end: { x: 400, y: 300 },
        thickness: 3, color: L.rgb(0, 0.6, 0) });
    }
    const bytes = await doc.save();
    await js(`window.AppBridge.openDocument('marquee469.pdf', ` +
      `new Uint8Array(${JSON.stringify([...bytes])}), null, false)`);
    await sleep(1300);
    await js(`window.AppBridge.fitPage()`);
    await sleep(700);
    const mainPt = (x, y) => js(`(()=>{const ov=document.getElementById('overlay')` +
      `.getBoundingClientRect();const [vx,vy]=window.AppBridge.pdfToView(${x},${y});` +
      `return {x:Math.round(ov.left+vx),y:Math.round(ov.top+vy)}})()`);
    const altPt = (idx, x, y) => js(`(()=>{const ov=document.getElementById('overlay2')` +
      `.getBoundingClientRect();const [vx,vy]=window.AppBridge.pdfToViewAlt(${x},${y},` +
      `window.AppBridge.pages[${idx}],window.AppBridge.scale);` +
      `return {x:Math.round(ov.left+vx),y:Math.round(ov.top+vy)}})()`);
    const scrollPt = (idx, x, y) => js(`(()=>{const h=document.querySelector(` +
      `'.scroll-page[data-idx="${idx}"]');if(!h)return null;` +
      `const ov=h.querySelector('canvas.ann').getBoundingClientRect();` +
      `const [vx,vy]=window.AppBridge.pdfToViewAlt(${x},${y},` +
      `window.AppBridge.pages[${idx}],window.ScrollView.getScale());` +
      `return {x:Math.round(ov.left+vx),y:Math.round(ov.top+vy)}})()`);
    const dragPts = async (a, b, modifiers) => {
      win.webContents.sendInputEvent({ type: 'mouseMove', x: a.x, y: a.y,
        modifiers: modifiers || [] });
      win.webContents.sendInputEvent({ type: 'mouseDown', x: a.x, y: a.y,
        button: 'left', clickCount: 1, modifiers: modifiers || [] });
      await sleep(220);
      for (let i = 1; i <= 6; i++) {
        win.webContents.sendInputEvent({ type: 'mouseMove',
          x: Math.round(a.x + (b.x - a.x) * i / 6),
          y: Math.round(a.y + (b.y - a.y) * i / 6), modifiers: modifiers || [] });
        await sleep(90);
      }
      win.webContents.sendInputEvent({ type: 'mouseUp', x: b.x, y: b.y,
        button: 'left', clickCount: 1, modifiers: modifiers || [] });
      await sleep(950);
    };
    const clickPt = async (a) => {
      win.webContents.sendInputEvent({ type: 'mouseDown', x: a.x, y: a.y,
        button: 'left', clickCount: 1 });
      await sleep(180);
      win.webContents.sendInputEvent({ type: 'mouseUp', x: a.x, y: a.y,
        button: 'left', clickCount: 1 });
      await sleep(900);
    };
    const vec = () => js(`window.AppBridge.selectedVectors` +
      `.map(v=>v.pageIdx+':'+v.shape.index).join(',')`);
    const editsOf = async (idx) =>
      JSON.parse(await js(`JSON.stringify(window.AppBridge.pages[${idx}].vectorEdits||[])`));
    const groupMoved = (before, after) => {
      const dx = (arr, i) => (arr.find(e => e.index === i) || {}).dx || 0;
      const ds = [0, 1].map(i => dx(after, i) - dx(before, i));
      return ds[0] > 10 && Math.abs(ds[0] - ds[1]) < 0.01 ? ds : null;
    };
    const blueAt = async (pt) => {
      const shot = await win.webContents.capturePage();
      const bmp = shot.toBitmap(); const size = shot.getSize();
      for (let yy = pt.y - 3; yy <= pt.y + 3; yy++)
        for (let xx = pt.x - 3; xx <= pt.x + 3; xx++) {
          const o = (yy * size.width + xx) * 4;
          if (bmp[o] > 150 && bmp[o + 1] < 90 && bmp[o + 2] < 90) return true;
        }
      return false;
    };
    await js(`document.querySelector('[data-tool="select"]').click()`);
    await sleep(300);
    /* 主頁：圈選 2 條 → 點一下藍線收合單選 → 再圈選 → 跨頁加選保留 */
    await dragPts(await mainPt(80, 430), await mainPt(430, 270));
    ok(await js(`window.AppBridge.selectedVectors.length`) === 2,
      '主頁圈選 2 條', await vec());
    await clickPt(await mainPt(200, 400));
    ok(await js(`window.AppBridge.selectedVectors.length`) === 1,
      '#469 點已多選線收合單選', await vec());
    await dragPts(await mainPt(80, 430), await mainPt(430, 270));
    await js(`window.AppBridge.marqueeSelectObjects(1,` +
      `{x:80,y:270,w:350,h:160},{additive:true})`);
    await sleep(500);
    ok(await js(`window.AppBridge.selectedVectors.length`) === 4,
      '#469 跨頁加選保留先前頁（共 4 條）', await vec());
    /* 雙頁右頁：圈選後拖已選藍線本身整組移動＋原處無殘影 */
    await js(`window.AppBridge.setScale(0.65)`);
    await sleep(800);
    await js(`window.AppBridge.setViewMode('two')`);
    await sleep(1200);
    ok(await js(`window.AppBridge.secondPageIndex()`) === 1, '雙頁右頁=第 2 頁');
    await dragPts(await altPt(1, 80, 430), await altPt(1, 430, 270));
    ok(await js(`window.AppBridge.selectedVectors.length`) === 2 &&
      await js(`window.AppBridge.selectedVectors.every(v=>v.pageIdx===1)`),
      '右頁圈選 2 條', await vec());
    const before1 = await editsOf(1);
    await dragPts(await altPt(1, 200, 400), await altPt(1, 245, 365));
    const ds1 = groupMoved(before1, await editsOf(1));
    ok(!!ds1, '#469 右頁拖已選線整組同量移動', ds1 && ds1.join('/'));
    await sleep(400);
    ok(!(await blueAt(await altPt(1, 150, 400))), '右頁原處無藍線殘影（像素）');
    /* 連續捲動第 3 頁：圈選後拖已選藍線本身整組移動＋原處無殘影 */
    await js(`window.AppBridge.setViewMode('single')`);
    await sleep(700);
    await js(`window.AppBridge.setViewMode('scroll')`);
    await sleep(1100);
    await js(`window.ScrollView.goPage(2)`);
    await sleep(900);
    const s1 = await scrollPt(2, 80, 430), s2 = await scrollPt(2, 430, 270);
    ok(!!s1 && !!s2, '連續第 3 頁 holder 存在');
    if (s1 && s2) {
      await dragPts(s1, s2);
      ok(await js(`window.AppBridge.selectedVectors.length`) === 2 &&
        await js(`window.AppBridge.selectedVectors.every(v=>v.pageIdx===2)`),
        '連續圈選 2 條', await vec());
      const before2 = await editsOf(2);
      await dragPts(await scrollPt(2, 200, 400), await scrollPt(2, 245, 365));
      const ds2 = groupMoved(before2, await editsOf(2));
      ok(!!ds2, '#469 連續拖已選線整組同量移動', ds2 && ds2.join('/'));
      await sleep(400);
      ok(!(await blueAt(await scrollPt(2, 150, 400))),
        '連續原處無藍線殘影（像素）');
    }
    /* 分割區（第 2 頁，線已移過一次）：圈選後拖已選線再整組移動 */
    await js(`window.AppBridge.setViewMode('single')`);
    await sleep(800);
    await js(`window.AppBridge.goPage(0)`);
    await sleep(600);
    await js(`window.AppBridge.setViewMode('split')`);
    await sleep(1200);
    const splitIdx = await js(`window.AppBridge.secondPageIndex()`);
    ok(splitIdx === 1, '分割區=第 2 頁', 'splitIdx=' + splitIdx);
    await dragPts(await altPt(1, 80, 430), await altPt(1, 500, 240));
    ok(await js(`window.AppBridge.selectedVectors.length`) === 2 &&
      await js(`window.AppBridge.selectedVectors.every(v=>v.pageIdx===1)`),
      '分割區圈選 2 條', await vec());
    const beforeS = await editsOf(1);
    const blueY = 400 + ((beforeS.find(e => e.index === 0) || {}).dy || 0);
    const blueX = 200 + ((beforeS.find(e => e.index === 0) || {}).dx || 0);
    await dragPts(await altPt(1, blueX, blueY), await altPt(1, blueX + 45, blueY - 35));
    const dsS = groupMoved(beforeS, await editsOf(1));
    ok(!!dsS, '#469 分割區拖已選線整組同量移動', dsS && dsS.join('/'));
    /* 形狀找不到：注入失效 index，載入事件有上限且畫面仍可操作 */
    await js(`window.AppBridge.setViewMode('single')`);
    await sleep(800);
    await js(`window.AppBridge.goPage(0)`);
    await sleep(600);
    await js(`window.__loadedCount=0;` +
      `window.addEventListener('vector-shapes-loaded',()=>window.__loadedCount++)`);
    await js(`window.AppBridge.pages[0].vectorEdits=` +
      `(window.AppBridge.pages[0].vectorEdits||[])` +
      `.concat([{index:9999,dx:10,dy:0}]);window.AppBridge.drawOverlay()`);
    await sleep(2500);
    const loaded = await js(`window.__loadedCount`);
    ok(loaded <= 3, '#469 失效形狀不無限重繪（載入事件有上限）',
      'loadedEvents=' + loaded);
    ok(await js(`1+1`) === 2, '#469 失效形狀後 renderer 仍可回應');
    await js(`window.AppBridge.pages[0].vectorEdits=` +
      `window.AppBridge.pages[0].vectorEdits.filter(e=>e.index!==9999);` +
      `window.AppBridge.drawOverlay()`);
    ok(errors.length === 0, 'console error 0', errors[0] || '');
  } catch (e) { fail++; console.error('TEST ERROR', e); }
  console.log(`marquee-drag-469: ${pass} pass, ${fail} fail`);
  app.exit(fail ? 1 : 0);
});
