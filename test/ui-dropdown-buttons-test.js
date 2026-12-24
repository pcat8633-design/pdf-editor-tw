/* #32 擷取頁面圖片：JPEG 內嵌圖在 Chromium 經 pdf.js 回 ImageBitmap（data=null），
   舊碼直接讀 srcData.length 拋 Cannot read properties of null (reading 'length')。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-dropdown-buttons-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs'); const path = require('path');
const L = require('@cantoo/pdf-lib');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox'); app.disableHardwareAcceleration();
/* 8x8 紅色 JPEG */
const JPG_B64 = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q==';
async function fixture() {
  const fp = path.join(ROOT, '.tmp', 'extract-images.pdf');
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  const doc = await L.PDFDocument.create();
  const jpg = await doc.embedJpg(Buffer.from(JPG_B64, 'base64'));
  const png = await doc.embedPng(fs.readFileSync(path.join(ROOT, 'test/fixtures/ocr-chinese.png')));
  const p = doc.addPage([595, 842]);
  p.drawImage(jpg, { x: 60, y: 600, width: 200, height: 200 });
  p.drawImage(png, { x: 60, y: 300, width: 200, height: 120 });
  fs.writeFileSync(fp, await doc.save());
  return fp;
}
let store = { prefs: {} };
const savedFiles = [];
ipcMain.handle('read-file-path', async (_e, p) => fs.existsSync(p)
  ? { name: path.basename(p), path: p, bytes: new Uint8Array(fs.readFileSync(p)) } : null);
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))));
ipcMain.handle('clipboard-write-text', async () => true);
ipcMain.handle('clipboard-write-image', async () => true);
ipcMain.handle('pending-open', async () => null);
ipcMain.handle('app-version', async () => 'test');
ipcMain.handle('save-file', async (_e, b, n) => '/tmp/' + n);
ipcMain.handle('save-pdf', async (_e, b, n) => '/tmp/' + n);
ipcMain.handle('rust-engine', async () => null);
ipcMain.handle('ocr-start', async () => true);
ipcMain.handle('ocr-cancel', async () => true);
ipcMain.handle('ocr-recognize', async () => ({ text: '', words: [] }));
ipcMain.handle('llm-chat', async () => ({ text: 'ok', backend: 'js' }));
ipcMain.handle('llm-test', async () => ({ ok: true, reply: '正常', backend: 'js' }));
ipcMain.handle('model-status', async () => ({ dir: '/tmp', inference: { running: false },
  llamaServer: { found: false }, ollama: { running: false, models: [] }, llamaRuntime: {} }));
ipcMain.handle('model-list', async () => ({ dir: '/tmp', recommended: [], models: [] }));
ipcMain.handle('choose-folder', async () => '/tmp/extract-out');
ipcMain.handle('save-to-folder', async (_e, folder, files) => {
  for (const f of files) savedFiles.push({ folder, name: f.name, size: (f.bytes || []).length,
    head: Array.from((f.bytes || []).slice(0, 4)) });
  return files.map(f => folder + '/' + f.name);
});
for (const ch of ['open-pdf','open-files','open-external','encrypt-pdf','sign-pdf',
  'clipboard-read','office-to-pdf','scanner-list','scanner-scan','verify-signatures',
  'tsa-request','open-app-folder','watch-folder-start','watch-folder-stop',
  'check-update','print-pdf','open-image','save-overwrite','url-to-pdf',
  'html-to-pdf','email-document','web-search'])
  ipcMain.handle(ch, async () => null);
const results = [];
const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
app.whenReady().then(async () => {
  const fp = await fixture();
  const win = new BrowserWindow({ width: 1500, height: 950, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'),
      contextIsolation: true, nodeIntegration: false } });
  const errs = [];
  win.webContents.on('console-message', (_e, lv, m) => { if (lv >= 3) errs.push(m); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  const wc = win.webContents, ev = c => wc.executeJavaScript(c, true);
  async function waitFor(c, t = 20000) { const t0 = Date.now();
    while (Date.now() - t0 < t) { try { if (await ev(c)) return true; } catch (e) {} await sleep(150); }
    return false; }
  try {
    check('載入', await waitFor('!!window.AppBridge'));
    await sleep(600);
    const n = await ev(`document.querySelectorAll('.split').length`);
    check('下拉按鈕組數', n >= 10, 'n=' + n);
    for (let i = 0; i < n; i++) {
      const r = await ev(`(() => {
        const split = document.querySelectorAll('.split')[${i}];
        const main = [...split.querySelectorAll(':scope > button')]
          .find(b => !b.classList.contains('split-arrow'));
        const label = (main.querySelector('.rb-label') || {}).textContent || main.title;
        const toolBefore = window.AppBridge.tool;
        split.querySelector('.split-arrow').click();
        const menu = split.querySelector('.split-menu');
        const arrowOnly = !!menu && !menu.hidden && window.AppBridge.tool === toolBefore &&
          split.querySelector('.split-arrow').getAttribute('aria-expanded') === 'true';
        split.querySelector('.split-arrow').click();
        const closed = menu.hidden;
        main.click();
        const activated = main.dataset.tool ? window.AppBridge.tool === main.dataset.tool : true;
        const menuAfterMain = !menu.hidden;
        if (!document.querySelector('#modal-back').hidden)
          document.querySelector('#modal-back').hidden = true;
        return { label, arrowOnly, closed, activated, menuAfterMain,
          mainTool: main.dataset.tool || main.dataset.act || '' };
      })()`);
      check('箭頭只開選單：' + r.label, r.arrowOnly && r.closed, JSON.stringify(r));
      check('主按鈕啟用功能：' + r.label, r.activated && !r.menuAfterMain, JSON.stringify(r));
      await sleep(150);
    }
    /* 選單項目仍執行功能：形狀選單選橢圓形 */
    const picked = await ev(`(() => {
      const split = [...document.querySelectorAll('.split')]
        .find(sp => sp.querySelector('.split-item[data-tool="ellipse"]'));
      split.querySelector('.split-arrow').click();
      split.querySelector('.split-item[data-tool="ellipse"]').click();
      return { tool: (document.querySelector('.tool.active') || {}).dataset?.tool || '',
        menuHidden: split.querySelector('.split-menu').hidden };
    })()`);
    const gaps = await ev(`[...document.querySelectorAll('.split')].map(sp => {
      const main = [...sp.querySelectorAll(':scope > button')]
        .find(b => !b.classList.contains('split-arrow'));
      const arrow = sp.querySelector('.split-arrow');
      const mr = main.getBoundingClientRect(), ar = arrow.getBoundingClientRect();
      return { label: (main.querySelector('.rb-label')||{}).textContent || main.title,
        sm: sp.classList.contains('split-sm'),
        vGap: Math.round(ar.top - mr.bottom), hGap: Math.round(ar.left - mr.right),
        arrowH: Math.round(ar.height), arrowW: Math.round(ar.width) };
    })`);
    check('箭頭緊貼主按鈕（間距<=2px）',
      gaps.every(g => g.sm ? (g.hGap <= 2 && g.arrowW <= 20) : (g.vGap <= 2 && g.arrowH <= 20)),
      JSON.stringify(gaps));
    check('選單項目執行功能（橢圓形）', picked.tool === 'ellipse' && picked.menuHidden, JSON.stringify(picked));
    check('console error 0', errs.length === 0, errs.slice(0, 3).join(' | '));
  } catch (e) { check('例外', false, e.message); }
  const pass = results.filter(Boolean).length;
  console.log(`ui-dropdown-buttons ${pass}/${results.length}`);
  app.exit(pass === results.length ? 0 : 1);
});
