/* #32 擷取頁面圖片：JPEG 內嵌圖在 Chromium 經 pdf.js 回 ImageBitmap（data=null），
   舊碼直接讀 srcData.length 拋 Cannot read properties of null (reading 'length')。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-extract-images-test.js */
const { app, BrowserWindow, ipcMain, nativeImage } = require('electron');
const fs = require('fs'); const path = require('path');
const L = require('@cantoo/pdf-lib');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox'); app.disableHardwareAcceleration();
async function fixture() {
  const fp = path.join(ROOT, '.tmp', 'extract-images.pdf');
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  const doc = await L.PDFDocument.create();
  const bmp = Buffer.alloc(64 * 48 * 4);
  for (let i = 0; i < 64 * 48; i++) { bmp[i*4]=200; bmp[i*4+1]=30; bmp[i*4+2]=30; bmp[i*4+3]=255; }
  const jpgBytes = nativeImage.createFromBitmap(bmp, { width: 64, height: 48 }).toJPEG(90);
  const jpg = await doc.embedJpg(jpgBytes);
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
  win.webContents.on('console-message', (_e, lv, m) => { if (lv >= 3) errs.push(m); if (/擷取/.test(m)) console.log('RENDERER', m); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  const wc = win.webContents, ev = c => wc.executeJavaScript(c, true);
  async function waitFor(c, t = 20000) { const t0 = Date.now();
    while (Date.now() - t0 < t) { try { if (await ev(c)) return true; } catch (e) {} await sleep(150); }
    return false; }
  try {
    check('載入', await waitFor('!!window.AppBridge'));
    await ev(`(async()=>{const f=await window.api.readFilePath(${JSON.stringify(fp)});
      await window.AppBridge.openDocument(f.name,f.bytes,f.path,false);})()`);
    check('文件開啟', await waitFor('window.AppBridge.pages.length===1'));
    await sleep(800);
    await ev(`document.querySelector('[data-act="extractImages"]').click()`);
    const modalUp = await waitFor(
      `!document.querySelector('#modal-back').hidden && document.querySelectorAll('.extract-pick').length>=1`, 15000);
    const status1 = await ev(`document.querySelector('#status-msg').textContent`);
    check('擷取清單出現（不拋 null length）', modalUp, status1);
    check('狀態無擷取失敗', !/擷取圖片失敗/.test(status1), status1);
    if (modalUp) {
      const n = await ev(`document.querySelectorAll('.extract-pick').length`);
      check('清單含內嵌圖片', n >= 2, 'n=' + n + ' ' + await ev(`document.querySelector('#modal-body').textContent`));
      await ev(`document.querySelector('#modal-ok').click()`);
      await waitFor(`/已擷取/.test(document.querySelector('#status-msg').textContent)`, 15000);
      const status2 = await ev(`document.querySelector('#status-msg').textContent`);
      check('已擷取存檔', /已擷取 [1-9]/.test(status2), status2);
      check('saveToFolder 收到 PNG 檔', savedFiles.length >= 1 &&
        savedFiles.every(f => f.size > 50 && f.head[0] === 0x89 && f.head[1] === 0x50),
        JSON.stringify(savedFiles));
    }
    check('console error 0', errs.length === 0, errs.slice(0, 3).join(' | '));
  } catch (e) { check('例外', false, e.message); }
  const pass = results.filter(Boolean).length;
  console.log(`ui-extract-images ${pass}/${results.length}`);
  app.exit(pass === results.length ? 0 : 1);
});
