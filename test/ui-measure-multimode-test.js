/* 測量多模式真實滑鼠 UI 測試（PR #427 修復 ⑦）：
   角度/半徑/距離等 poly 工具在雙頁右頁、分割區、連續捲動、雙頁連續
   都要能點、標記落在被點的那一頁（不落左頁）、右頁 overlay 畫得出標記；
   跨頁點第二點要提示並重新開始，不跨頁混點。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-measure-multimode-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const PDFLib = require('@cantoo/pdf-lib');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();

let store = { prefs: { uiLanguage: 'zh-Hant', units: 'pt', measureUnit: 'pt' } };
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => {
  const f = path.join(ROOT, 'assets/sRGB.icc');
  return fs.existsSync(f) ? new Uint8Array(fs.readFileSync(f)) : new Uint8Array(0);
});
for (const ch of ['open-pdf', 'open-files', 'open-external', 'save-pdf', 'save-file', 'choose-folder',
  'clipboard-read', 'clipboard-write-text', 'clipboard-write-image', 'encrypt-pdf', 'sign-pdf',
  'office-to-pdf', 'scanner-list', 'scanner-scan', 'verify-signatures', 'tsa-request', 'pending-open',
  'app-version', 'read-file-path', 'open-image', 'save-overwrite', 'save-to-folder', 'email-document',
  'url-to-pdf', 'html-to-pdf', 'ocr-start', 'ocr-recognize', 'ocr-cancel', 'check-update',
  'open-app-folder', 'watch-folder-start', 'watch-folder-stop', 'rust-engine', 'llm-chat', 'llm-test',
  'model-search', 'model-files', 'model-download', 'model-cancel', 'model-list', 'model-start',
  'model-stop', 'model-status', 'model-runtime-install', 'list-printers', 'print-html', 'print-pdf',
  'hw-specs', 'gpu-list', 'window-control'])
  ipcMain.handle(ch, async () => (ch === 'list-printers' || ch === 'model-list' ? [] : null));

let pass = 0, fail = 0;
const ok = (c, n, d) => { if (c) { pass++; console.log('  ok', n, d || ''); } else { fail++; console.log('  FAIL', n, d || ''); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
setTimeout(() => { console.log(`ui-measure-multimode: ${pass} pass, ${fail + 1} fail (timeout)`); app.exit(2); }, 120000).unref();

app.whenReady().then(async () => {
  const errors = [];
  try {
    const win = new BrowserWindow({ width: 1600, height: 1000, show: true,
      webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true } });
    win.webContents.on('console-message', (_e, level, msg) => { if (level >= 3) errors.push(msg); });
    await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
    await sleep(1500);
    const js = s => win.webContents.executeJavaScript(s, true);
    const clickXY = async (x, y) => {
      win.webContents.sendInputEvent({ type: 'mouseMove', x, y });
      win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1, buttons: 1 });
      await sleep(70);
      win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1, buttons: 0 });
      await sleep(260);
    };
    const clickEl = async (sel) => {
      const r = await js(`(()=>{ const e=document.querySelector(${JSON.stringify(sel)}); if(!e)return null; const b=e.getBoundingClientRect(); return {x:Math.round(b.left+b.width/2),y:Math.round(b.top+b.height/2)}; })()`);
      if (!r) throw new Error('missing element: ' + sel);
      await clickXY(r.x, r.y);
    };
    const mainPt = (px, py) => js(`(()=>{
      const ov=document.getElementById('overlay').getBoundingClientRect();
      const [vx,vy]=window.AppBridge.pdfToView(${px},${py});
      return {x:Math.round(ov.left+vx),y:Math.round(ov.top+vy)}; })()`);
    const altPt = (idx, px, py) => js(`(()=>{
      const ov=document.getElementById('overlay2').getBoundingClientRect();
      const [vx,vy]=window.AppBridge.pdfToViewAlt(${px},${py},
        window.AppBridge.pages[${idx}],window.AppBridge.scale);
      return {x:Math.round(ov.left+vx),y:Math.round(ov.top+vy),w:ov.width,h:ov.height}; })()`);
    const scrollPt = (idx, px, py) => js(`(()=>{
      const holder=document.querySelector('.scroll-page[data-idx="${idx}"]');
      if(!holder) return null;
      const ov=holder.querySelector('canvas.ann').getBoundingClientRect();
      const [vx,vy]=window.AppBridge.pdfToViewAlt(${px},${py},
        window.AppBridge.pages[${idx}],window.ScrollView.getScale());
      return {x:Math.round(ov.left+vx),y:Math.round(ov.top+vy),w:ov.width,h:ov.height}; })()`);
    const waitFor = async (expr, ms = 8000) => {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        try { if (await js(expr)) return true; } catch (e) { /* retry */ }
        await sleep(200);
      }
      return false;
    };
    const annCount = () => js(`window.AppBridge.pages.map(p=>p.anns.filter(a=>a.type==='measure').length)`);
    const modalText = () => js(`document.querySelector('#modal-body p')?.textContent || ''`);
    const confirmModal = async () => { await clickEl('#modal-ok'); await sleep(300); };

    const doc = await PDFLib.PDFDocument.create();
    for (let i = 0; i < 3; i++) {
      const pg = doc.addPage([500, 700]);
      pg.drawRectangle({ x: 60, y: 560, width: 200, height: 80, color: PDFLib.rgb(0.2, 0.4, 0.8) });
    }
    const bytes = await doc.save();
    await js(`window.AppBridge.openDocument('multimode.pdf', new Uint8Array(${JSON.stringify([...bytes])}), null)`);
    ok(await waitFor(`document.getElementById('zoom-label').textContent ===
      Math.round(window.AppBridge.scale * 100) + '%'`, 15000),
      'initial page render completed before mode switch');
    await clickEl('#tabs .tab[data-tab="comment"]');
    await sleep(250);

    /* ---- 1. 雙頁右頁角度 90°：標記落第 2 頁、不落左頁、右頁畫得出 ---- */
    /* 先降到 100% 再切雙頁：直接以符合寬度倍率切換時 fitWidth 重渲染
       與開檔渲染競態，右頁 holder 可能不顯示（既有行為，非測量路徑） */
    await js(`window.AppBridge.setScale(1)`);
    await sleep(800);
    await js(`window.AppBridge.setViewMode('two')`);
    ok(await waitFor(`!document.getElementById('page-holder2').hidden &&
      document.getElementById('overlay2').getBoundingClientRect().width > 100`),
      'right page holder visible in two-page mode');
    ok(await js(`window.AppBridge.viewMode`) === 'two', 'two-page mode on');
    ok(await js(`window.AppBridge.secondPageIndex()`) === 1, 'right page is page 2');
    await clickEl('button[data-tool="measureAngle"]');
    await sleep(200);
    for (const [px, py] of [[350, 450], [200, 450], [200, 600]]) {
      const pt = await altPt(1, px, py);
      await clickXY(pt.x, pt.y);
    }
    await sleep(350);
    const angleText = await modalText();
    ok(/角度\s+(89|90)\.[0-9]°/.test(angleText), 'right-page angle modal ~90°', angleText);
    await confirmModal();
    let counts = await annCount();
    ok(counts[1] === 1 && counts[0] === 0, 'angle mark on right page only, not left', JSON.stringify(counts));
    ok(await js(`window.AppBridge.current`) === 0, 'current page unchanged by right-page measuring');
    const overlay2Pixels = await js(`(()=>{
      const c=document.getElementById('overlay2');
      const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
      let n=0; for(let i=3;i<d.length;i+=4) if(d[i]>0) n++;
      return n; })()`);
    ok(overlay2Pixels > 50, 'measure mark drawn on right-page overlay', String(overlay2Pixels));

    /* ---- 2. 跨頁混點：右頁點圓心、左頁點第二點 → 提示重啟、不混點 ---- */
    await clickEl('button[data-tool="measureRadius"]');
    await sleep(200);
    let pt = await altPt(1, 250, 350);
    await clickXY(pt.x, pt.y);
    pt = await mainPt(250, 350);
    await clickXY(pt.x, pt.y);
    const crossStatus = await js(`document.getElementById('status-msg').textContent`);
    ok(/同一頁/.test(crossStatus) && /重新開始/.test(crossStatus),
      'cross-page click warns and restarts', crossStatus);
    const polyState = await js(`window.AppBridge.polyPoints &&
      {pageIdx:window.AppBridge.polyPoints.pageIdx, n:window.AppBridge.polyPoints.points.length}`);
    ok(polyState && polyState.pageIdx === 0 && polyState.n === 1,
      'restarted on left page with single point (no mixed points)', JSON.stringify(polyState));
    pt = await mainPt(350, 350);
    await clickXY(pt.x, pt.y);
    await sleep(350);
    ok(/半徑/.test(await modalText()), 'radius modal after restart on left page', await modalText());
    await confirmModal();
    counts = await annCount();
    ok(counts[0] === 1 && counts[1] === 1, 'radius mark on left page after restart', JSON.stringify(counts));

    /* ---- 3. 分割區距離：標記落分割頁 ---- */
    await js(`window.AppBridge.setViewMode('split')`);
    ok(await waitFor(`!document.getElementById('page-holder2').hidden &&
      document.getElementById('overlay2').getBoundingClientRect().width > 100`),
      'split pane holder visible');
    const splitIdx = await js(`window.AppBridge.secondPageIndex()`);
    ok(await js(`window.AppBridge.viewMode`) === 'split' && splitIdx >= 0,
      'split mode on, split page index', String(splitIdx));
    const beforeSplit = await annCount();
    await clickEl('button[data-tool="measureDist"]');
    await sleep(200);
    await sleep(800);
    for (const [px, py] of [[80, 300], [260, 300]]) { /* 分割區可見寬度內，避免被右側窗格遮住 */
      const p = await altPt(splitIdx, px, py);
      await clickXY(p.x, p.y);
      await sleep(400);
    }
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
    await sleep(400);
    const distText = await modalText();
    ok(/距離\s+17[0-9]|距離\s+18[0-9]/.test(distText), 'split-pane distance modal ~180pt', distText);
    await confirmModal();
    counts = await annCount();
    ok(counts[splitIdx] === beforeSplit[splitIdx] + 1,
      'distance mark landed on split page', JSON.stringify(counts));

    /* ---- 4. 連續捲動角度（第 2 頁） ---- */
    await js(`window.AppBridge.setViewMode('single')`);
    await sleep(600);
    await js(`window.AppBridge.setViewMode('scroll')`);
    await sleep(1000);
    await js(`window.ScrollView.goPage(1)`);
    await sleep(800);
    const beforeScroll = await annCount();
    await clickEl('button[data-tool="measureAngle"]');
    await sleep(200);
    for (const [px, py] of [[350, 450], [200, 450], [200, 600]]) {
      const p = await scrollPt(1, px, py);
      if (!p) throw new Error('scroll page 2 holder missing');
      await clickXY(p.x, p.y);
    }
    await sleep(350);
    ok(/角度\s+(89|90)\.[0-9]°/.test(await modalText()),
      'scroll-mode angle modal ~90°', await modalText());
    await confirmModal();
    counts = await annCount();
    ok(counts[1] === beforeScroll[1] + 1, 'scroll angle mark on page 2', JSON.stringify(counts));

    /* ---- 5. 雙頁連續半徑（第 3 頁） ---- */
    await js(`window.AppBridge.setViewMode('two-scroll')`);
    await sleep(1000);
    await js(`window.ScrollView.goPage(2)`);
    await sleep(800);
    const beforeTwoScroll = await annCount();
    await clickEl('button[data-tool="measureRadius"]');
    await sleep(200);
    for (const [px, py] of [[250, 350], [350, 350]]) {
      const p = await scrollPt(2, px, py);
      if (!p) throw new Error('two-scroll page 3 holder missing');
      await clickXY(p.x, p.y);
    }
    await sleep(350);
    ok(/半徑/.test(await modalText()), 'two-scroll radius modal', await modalText());
    await confirmModal();
    counts = await annCount();
    ok(counts[2] === beforeTwoScroll[2] + 1, 'two-scroll radius mark on page 3', JSON.stringify(counts));

    ok(errors.length === 0, 'zero console errors', errors.join(' | '));
  } catch (e) {
    fail++; console.error('TEST ERROR:', e);
  } finally {
    console.log(`ui-measure-multimode: ${pass} pass, ${fail} fail`);
    app.exit(fail ? 1 : 0);
  }
});
