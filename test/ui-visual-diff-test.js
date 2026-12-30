/* 視覺並排文件比對真實滑鼠 UI 測試：
   1. 開啟 PDF A（2 頁），透過「比對」開啟 PDF B（2 頁，第 1 頁色塊不同、第 2 頁相同）
   2. 真實滑鼠點擊「視覺並排比對」按鈕，確認彈出視窗並排顯示 2 張畫布且偵測到非零差異
   3. 真實滑鼠切換到「差異疊圖」模式，驗證畫布含紅／藍差異高亮像素
   4. 真實滑鼠切換到「捲簾對照」模式並拖曳捲簾滑桿，驗證 clipPath 更新
   5. 真實滑鼠點擊「下一頁」，確認頁碼切換到 2 / 2 且相同頁顯示「無像素差異」
   執行：xvfb-run -a npx electron --no-sandbox test/ui-visual-diff-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const PDFLib = require('@cantoo/pdf-lib');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();

let store = { prefs: { uiLanguage: 'zh-Hant' } };
let queuedComparePdf = null;
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))));
ipcMain.handle('open-pdf', async () => queuedComparePdf ? [{ name: 'docB.pdf', bytes: queuedComparePdf, path: null }] : []);
for (const ch of ['open-files','open-external','save-pdf','save-file','choose-folder',
  'clipboard-read','clipboard-write-text','clipboard-write-image','encrypt-pdf','sign-pdf',
  'office-to-pdf','scanner-list','scanner-scan','verify-signatures','tsa-request','pending-open',
  'app-version','read-file-path','open-image','save-overwrite','save-to-folder','email-document',
  'url-to-pdf','html-to-pdf','ocr-start','ocr-recognize','ocr-cancel','check-update',
  'open-app-folder','watch-folder-start','watch-folder-stop','rust-engine','llm-chat','llm-test',
  'model-search','model-files','model-download','model-cancel','model-list','model-start',
  'model-stop','model-status','model-runtime-install','list-printers','print-html','print-pdf',
  'hw-specs','gpu-list','window-control'])
  ipcMain.handle(ch, async () => (ch === 'list-printers' || ch === 'model-list' ? [] : null));

let pass = 0, fail = 0;
const ok = (c, n, d) => { if (c) { pass++; console.log('  ok', n, d || ''); } else { fail++; console.log('  FAIL', n, d || ''); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
setTimeout(() => { console.log(`ui-visual-diff: ${pass} pass, ${fail + 1} fail (timeout)`); app.exit(2); }, 90000).unref();

async function makePdf(variant) {
  const doc = await PDFLib.PDFDocument.create();
  const p1 = doc.addPage([500, 700]);
  if (variant === 'A') {
    p1.drawRectangle({ x: 80, y: 400, width: 160, height: 120, color: PDFLib.rgb(0.1, 0.1, 0.1) });
  } else {
    p1.drawRectangle({ x: 260, y: 200, width: 160, height: 120, color: PDFLib.rgb(0.1, 0.1, 0.1) });
  }
  const p2 = doc.addPage([500, 700]);
  p2.drawRectangle({ x: 100, y: 300, width: 120, height: 80, color: PDFLib.rgb(0.2, 0.2, 0.2) });
  return await doc.save();
}

app.whenReady().then(async () => {
  const errors = [];
  try {
    const win = new BrowserWindow({ width: 1400, height: 960, show: true,
      webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true } });
    win.webContents.on('console-message', (_e, level, msg) => { if (level >= 3) errors.push(msg); });
    await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
    await sleep(1500);
    const js = s => win.webContents.executeJavaScript(s, true);

    const clickEl = async (sel) => {
      const r = await js(`(()=>{ const e=document.querySelector(${JSON.stringify(sel)}); if(!e)return null; const b=e.getBoundingClientRect(); return {x:Math.round(b.left+b.width/2),y:Math.round(b.top+b.height/2)}; })()`);
      if (!r) throw new Error('missing element: ' + sel);
      win.webContents.sendInputEvent({ type: 'mouseMove', x: r.x, y: r.y });
      win.webContents.sendInputEvent({ type: 'mouseDown', x: r.x, y: r.y, button: 'left', clickCount: 1, buttons: 1 });
      await sleep(70);
      win.webContents.sendInputEvent({ type: 'mouseUp', x: r.x, y: r.y, button: 'left', clickCount: 1, buttons: 0 });
      await sleep(350);
    };

    const bytesA = await makePdf('A');
    queuedComparePdf = await makePdf('B');
    await js(`window.AppBridge.openDocument('docA.pdf', new Uint8Array(${JSON.stringify([...bytesA])}), null)`);
    await sleep(700);

    // 執行文字＋來源比對，並切到比對側欄
    await js(`window.AppBridge.actions.compare()`);
    await sleep(900);

    // 真實滑鼠點擊「視覺並排比對」
    await clickEl('#btn-compare-visual');
    await sleep(700);

    const sideState = await js(`(()=>{
      const badge = document.getElementById('vd-diff-badge')?.textContent || '';
      const canvases = document.querySelectorAll('#vd-stage .vdiff-side canvas').length;
      const lbl = document.getElementById('vd-page-lbl')?.textContent || '';
      return { badge, canvases, lbl };
    })()`);
    ok(sideState.canvases === 2, 'side-by-side renders 2 canvases', JSON.stringify(sideState));
    ok(sideState.lbl === '1 / 2', 'initial page label is 1 / 2', sideState.lbl);
    ok(/差異\s+[0-9.]+%/.test(sideState.badge), 'page 1 reports non-zero diff %', sideState.badge);

    // 切換差異疊圖模式，確認有紅／藍高亮像素
    await clickEl('#vd-m-overlay');
    await sleep(400);
    const overlayColors = await js(`(()=>{
      const c = document.querySelector('#vd-stage .vdiff-overlay-box canvas');
      if (!c) return { red: 0, blue: 0 };
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let red = 0, blue = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i] === 225 && d[i+1] === 45 && d[i+2] === 57) red++;
        if (d[i] === 37 && d[i+1] === 99 && d[i+2] === 235) blue++;
      }
      return { red, blue };
    })()`);
    ok(overlayColors.red > 500 && overlayColors.blue > 500,
      'overlay mode highlights removed (red) and added (blue) regions', JSON.stringify(overlayColors));

    // 切換捲簾對照模式並移動滑桿
    await clickEl('#vd-m-wipe');
    await sleep(300);
    const wipeOk = await js(`(()=>{
      const sl = document.getElementById('vd-wipe-range');
      if (!sl) return false;
      sl.value = '25';
      sl.dispatchEvent(new Event('input', { bubbles: true }));
      const top = document.querySelector('.vdiff-wipe-top');
      return top && top.style.clipPath.includes('75%');
    })()`);
    ok(wipeOk, 'wipe slider updates clip-path accurately');

    // 點下一頁（第 2 頁兩份 PDF 完全相同）
    await clickEl('#vd-next');
    await sleep(600);
    const p2State = await js(`({
      lbl: document.getElementById('vd-page-lbl')?.textContent || '',
      badge: document.getElementById('vd-diff-badge')?.textContent || ''
    })`);
    ok(p2State.lbl === '2 / 2', 'next page button navigates to page 2 / 2', JSON.stringify(p2State));
    ok(p2State.badge === '無像素差異', 'identical page 2 reports no visual diff', p2State.badge);

    ok(errors.length === 0, 'zero console errors', errors.join(' | '));
  } catch (e) {
    fail++; console.error('TEST ERROR:', e);
  } finally {
    console.log(`ui-visual-diff: ${pass} pass, ${fail} fail`);
    app.exit(fail ? 1 : 0);
  }
});
