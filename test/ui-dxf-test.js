/* CAD 轉換 UI 實測（#56）：真實滑鼠點轉換頁籤 CAD 按鈕，
   open-files 注入 DXF/DWG 檔、save-file 攔截輸出驗證。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-dxf-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();

const DXF = ['0','SECTION','2','ENTITIES',
  '0','LINE','8','牆','62','1','10','0','20','0','30','0','11','500','21','0','31','0',
  '0','CIRCLE','8','門窗','10','250','20','150','30','0','40','60',
  '0','TEXT','8','牆','10','20','20','320','30','0','40','20','1','平面圖',
  '0','ENDSEC','0','EOF',''].join('\n');
let openQueue = [];
let saved = null;
let store = {};
ipcMain.handle('open-files', async () => openQueue.length ? [openQueue.shift()] : []);
ipcMain.handle('save-file', async (_e, b, n) => { saved = { name: n, bytes: Buffer.from(b) }; return '/tmp/' + n; });
ipcMain.handle('save-pdf', async (_e, b, n) => '/tmp/' + n);
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))));
ipcMain.handle('read-file-path', async () => null);
ipcMain.handle('pending-open', async () => null);
ipcMain.handle('app-version', async () => 'test');
for (const ch of ['open-pdf','open-external','clipboard-read','clipboard-write-text','clipboard-write-image',
  'encrypt-pdf','sign-pdf','office-to-pdf','scanner-list','scanner-scan','verify-signatures',
  'tsa-request','open-app-folder','watch-folder-start','watch-folder-stop','check-update',
  'print-pdf','choose-folder','save-to-folder','save-overwrite','ocr-start','ocr-cancel',
  'ocr-recognize','url-to-pdf','html-to-pdf','decrypt-pdf','rust-engine','llm-chat','llm-test',
  'email-document','open-image'])
  ipcMain.handle(ch, async () => null);

const results = [];
function check(name, ok, detail) {
  results.push(ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : ''));
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

app.whenReady().then(async () => {
  // 產生 DWG fixture（用核心 + acad-ts）
  const DxfCore = require('../src/dxf-core.js');
  const AcadTs = await import('@node-projects/acad-ts');
  const dwgBytes = DxfCore.entitiesToDwgBytes(AcadTs,
    DxfCore.parseDxf(DXF).entities);

  const win = new BrowserWindow({ width: 1400, height: 800, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true, nodeIntegration: false } });
  const errors = [];
  win.webContents.on('console-message', (_e, lv, m) => { if (lv >= 3) errors.push(m); });
  const wc = win.webContents;
  const js = s => wc.executeJavaScript(s);
  async function waitFor(expr, ms) {
    const t0 = Date.now();
    while (Date.now() - t0 < (ms || 10000)) {
      try { if (await js(expr)) return true; } catch (e) { /* retry */ }
      await sleep(80);
    }
    return false;
  }
  async function clickSel(sel) {
    const pt = await js(`(() => { const el = document.querySelector(${JSON.stringify(sel)});
      if (!el) return null; const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (!pt) return false;
    wc.sendInputEvent({ type: 'mouseMove', x: Math.round(pt.x), y: Math.round(pt.y) });
    wc.sendInputEvent({ type: 'mouseDown', x: Math.round(pt.x), y: Math.round(pt.y), button: 'left', clickCount: 1 });
    wc.sendInputEvent({ type: 'mouseUp', x: Math.round(pt.x), y: Math.round(pt.y), button: 'left', clickCount: 1 });
    await sleep(350);
    return true;
  }
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  await waitFor(`!!window.AppBridge && !!window.DxfCore`);
  check('DxfCore 載入', await js(`!!window.DxfCore`));

  await clickSel('[data-tab="convert"]');
  check('CAD 按鈕存在', await js(`!!document.querySelector('[data-act="cadToPdf"]') && !!document.querySelector('[data-act="pdfToCad"]')`));

  // DXF -> PDF
  openQueue = [{ name: '平面.dxf', path: '/tmp/平面.dxf', bytes: new Uint8Array(Buffer.from(DXF)) }];
  await clickSel('[data-act="cadToPdf"]');
  const opened = await waitFor(`window.AppBridge.pages.length >= 1 && document.querySelector('#status-msg').textContent.includes('已轉換')`, 15000);
  check('DXF 轉 PDF 開啟文件', opened, await js(`document.querySelector('#status-msg').textContent`));

  // PDF -> DXF
  saved = null;
  await clickSel('[data-act="pdfToCad"]');
  await waitFor(`!document.querySelector('#modal-back').hidden`, 5000);
  await clickSel('#modal-ok');
  await waitFor(`document.querySelector('#status-msg').textContent.includes('已轉出 DXF')`, 15000);
  check('PDF 轉 DXF 存檔', !!saved && saved.name.endsWith('.dxf') &&
    saved.bytes.toString('utf8').includes('LWPOLYLINE') || (saved && saved.bytes.toString('utf8').includes('LINE')),
    saved ? saved.name + ' ' + saved.bytes.length + ' bytes' : 'no save');

  // PDF -> DWG
  saved = null;
  await clickSel('[data-act="pdfToCad"]');
  await waitFor(`!document.querySelector('#modal-back').hidden`, 5000);
  await js(`document.querySelector('#cad-fmt').value = 'dwg'`);
  await clickSel('#modal-ok');
  await waitFor(`document.querySelector('#status-msg').textContent.includes('已轉出 DWG')`, 20000);
  check('PDF 轉 DWG 存檔', !!saved && saved.name.endsWith('.dwg') &&
    saved.bytes.slice(0, 6).toString() === 'AC1032',
    saved ? saved.name + ' ' + saved.bytes.length + ' bytes ' + saved.bytes.slice(0, 6).toString() : 'no save');

  // DWG -> PDF
  openQueue = [{ name: '平面.dwg', path: '/tmp/平面.dwg', bytes: dwgBytes }];
  await clickSel('[data-act="cadToPdf"]');
  const dwgOpened = await waitFor(`document.querySelector('#status-msg').textContent.includes('DWG AC1032')`, 20000);
  check('DWG 轉 PDF', dwgOpened, await js(`document.querySelector('#status-msg').textContent + ' modalHidden=' + document.querySelector('#modal-back').hidden + ' modal=' + document.querySelector('#modal-body').textContent.slice(0,120)`));

  check('console error 0', errors.length === 0, errors.join(' | ').slice(0, 300));
  const pass = results.filter(Boolean).length;
  console.log(`\nUI CAD 測試：${pass}/${results.length} 通過`);
  app.exit(pass === results.length ? 0 : 1);
}).catch(err => { console.error(err); app.exit(1); });
