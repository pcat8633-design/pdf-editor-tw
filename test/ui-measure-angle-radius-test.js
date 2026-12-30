/* 角度／半徑測量工具真實滑鼠 UI 測試：
   1. 開啟 PDF，切到「註解」分頁
   2. 真實滑鼠點選「角度」工具，在頁面上依序點擊 3 點形成 90° 直角 → 確認測量結果視窗顯示 ~90° 並寫入 measureAngle 標記
   3. 真實滑鼠點選「半徑」工具，在頁面上依序點擊圓心與圓周 → 確認測量結果視窗顯示「半徑 / 直徑」並寫入 measureRadius 標記
   執行：xvfb-run -a npx electron --no-sandbox test/ui-measure-angle-radius-test.js */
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
ipcMain.handle('read-icc', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))));
for (const ch of ['open-pdf','open-files','open-external','save-pdf','save-file','choose-folder',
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
setTimeout(() => { console.log(`ui-measure-angle-radius: ${pass} pass, ${fail + 1} fail (timeout)`); app.exit(2); }, 90000).unref();

app.whenReady().then(async () => {
  const errors = [];
  try {
    const win = new BrowserWindow({ width: 1440, height: 960, show: true,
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
      await sleep(220);
    };
    const clickEl = async (sel) => {
      const r = await js(`(()=>{ const e=document.querySelector(${JSON.stringify(sel)}); if(!e)return null; const b=e.getBoundingClientRect(); return {x:Math.round(b.left+b.width/2),y:Math.round(b.top+b.height/2)}; })()`);
      if (!r) throw new Error('missing element: ' + sel);
      await clickXY(r.x, r.y);
    };
    const pdfPt = (px, py) => js(`(()=>{
      const ov=document.getElementById('overlay').getBoundingClientRect();
      const [vx,vy]=window.AppBridge.pdfToView(${px},${py});
      return {x:Math.round(ov.left+vx),y:Math.round(ov.top+vy)};
    })()`);

    const doc = await PDFLib.PDFDocument.create();
    doc.addPage([600, 800]);
    const bytes = await doc.save();
    await js(`window.AppBridge.openDocument('measure.pdf', new Uint8Array(${JSON.stringify([...bytes])}), null)`);
    await sleep(700);

    // 切到「註解」分頁，點選「角度」工具
    await clickEl('#tabs .tab[data-tab="comment"]');
    await sleep(250);
    await clickEl('button[data-tool="measureAngle"]');
    await sleep(200);

    // 點 3 點形成 90° 直角：(250, 500) -> (150, 500) -> (150, 600)
    const p1 = await pdfPt(250, 500);
    const pv = await pdfPt(150, 500);
    const p2 = await pdfPt(150, 600);
    await clickXY(p1.x, p1.y);
    await clickXY(pv.x, pv.y);
    await clickXY(p2.x, p2.y);
    await sleep(300);

    const angleText = await js(`document.querySelector('#modal-body p')?.textContent || ''`);
    ok(/角度\s+(89|90)\.[0-9]°/.test(angleText), 'angle modal shows ~90°', angleText);
    await clickEl('#modal-ok');
    await sleep(250);

    // 點選「半徑」工具，點圓心 (350, 500) 與圓周 (450, 500) -> 半徑 ~100 pt / 直徑 ~200 pt
    await clickEl('button[data-tool="measureRadius"]');
    await sleep(200);
    const rc = await pdfPt(350, 500);
    const re = await pdfPt(450, 500);
    await clickXY(rc.x, rc.y);
    await clickXY(re.x, re.y);
    await sleep(300);

    const radiusText = await js(`document.querySelector('#modal-body p')?.textContent || ''`);
    ok(/半徑\s+\d+(\.\d+)?\s*\/\s*直徑\s+\d+(\.\d+)?/.test(radiusText), 'radius modal shows radius / diameter', radiusText);
    await clickEl('#modal-ok');
    await sleep(250);

    const anns = await js(`window.AppBridge.pages[0].anns.map(a => ({ type: a.type, measureKind: a.measureKind, text: a.text }))`);
    ok(anns.length === 2, 'both measure annotations saved to page', JSON.stringify(anns));
    ok(anns[0].measureKind === 'measureAngle' && anns[1].measureKind === 'measureRadius',
      'measureKind metadata preserved on annotations');
    ok(errors.length === 0, 'zero console errors', errors.join(' | '));
  } catch (e) {
    fail++; console.error('TEST ERROR:', e);
  } finally {
    console.log(`ui-measure-angle-radius: ${pass} pass, ${fail} fail`);
    app.exit(fail ? 1 : 0);
  }
});
