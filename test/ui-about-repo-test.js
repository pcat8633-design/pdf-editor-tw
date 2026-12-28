/* UI 真實滑鼠測試：關於對話框 GitHub repo 網址（#335）。
   真實滑鼠點「關於」→ 網址顯示 → 真實滑鼠點網址 →
   open-external 收到正確 repo 網址（系統瀏覽器開啟），對話框不被導航吞掉。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-about-repo-test.js
   ABOUT_SCREENSHOT=1 另存截圖到 ABOUT_SHOT 路徑（只給 wang 看，不上傳）。 */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const REPO = 'https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor';
app.setPath('userData', fs.mkdtempSync(path.join(require('os').tmpdir(), 'pwd-about-')));
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();

let openedUrl = null;
ipcMain.handle('open-external', async (_e, url) => { openedUrl = String(url); return true; });
ipcMain.handle('read-file-path', async () => null);
ipcMain.handle('store-get', async () => ({}));
ipcMain.handle('store-set', async (_e, d) => d);
ipcMain.handle('read-font', async () => {
  const f = path.join(ROOT, 'assets/NotoSansTC-Regular.otf');
  return fs.existsSync(f) ? new Uint8Array(fs.readFileSync(f)) : new Uint8Array();
});
ipcMain.handle('pending-open', async () => null);
ipcMain.handle('app-version', async () => '12.10.35-test');
for (const ch of ['open-pdf', 'open-files', 'save-pdf', 'save-file', 'choose-folder',
  'save-to-folder', 'url-to-pdf', 'encrypt-pdf', 'sign-pdf', 'clipboard-read',
  'clipboard-write-text', 'clipboard-write-image', 'office-to-pdf', 'scanner-list',
  'scanner-scan', 'verify-signatures', 'tsa-request', 'open-app-folder',
  'watch-folder-start', 'watch-folder-stop', 'read-icc', 'check-update',
  'rust-engine', 'web-search', 'email-document', 'save-overwrite', 'html-to-pdf',
  'open-folder', 'llm-chat', 'llm-test', 'model-search', 'model-files',
  'model-download', 'model-cancel', 'model-list', 'model-start', 'model-stop',
  'model-delete', 'model-status', 'model-runtime-install', 'ocr-start',
  'ocr-recognize', 'ocr-cancel', 'list-printers', 'print-pdf', 'print-html',
  'open-image']) {
  try { ipcMain.handle(ch, async () => null); } catch (e) { /* 已註冊 */ }
}

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : ''));
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1280, height: 900, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  const errors = [];
  win.webContents.on('console-message', (_e, level, message) => { if (level >= 3) errors.push(message); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  const wc = win.webContents;
  const ev = code => wc.executeJavaScript(code, true);
  async function waitFor(code, timeout = 15000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) { if (await ev(code)) return true; await sleep(120); }
    return false;
  }
  async function realClick(selector) {
    const pt = await ev(`(() => { const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null; const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
    if (!pt) return false;
    wc.sendInputEvent({ type: 'mouseMove', x: pt.x, y: pt.y });
    await sleep(60);
    wc.sendInputEvent({ type: 'mouseDown', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
    await sleep(50);
    wc.sendInputEvent({ type: 'mouseUp', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
    await sleep(350);
    return true;
  }

  await sleep(1800);
  await waitFor(`!!document.querySelector('[data-act="about"]')`);
  /* 關於按鈕在幫助頁籤：先真實滑鼠點幫助頁籤（找不到就直接點按鈕） */
  await realClick('#tabs .tab[data-tab="help"]');
  check('真實滑鼠點關於按鈕', await realClick('[data-act="about"]'));
  check('關於對話框開啟', await waitFor(`!document.querySelector('#modal-back').hidden`));
  const info = await ev(`(() => { const a = document.querySelector('#about-repo-link');
    const body = document.querySelector('#modal-body');
    return { text: a ? a.textContent.trim() : null,
      label: body ? /GitHub 專案網址|GitHub project|Проект на GitHub/.test(body.textContent) : false,
      overflow: body ? body.scrollWidth > body.clientWidth + 1 : null }; })()`);
  check('關於框顯示 repo 網址', info.text === REPO, info.text || '（無）');
  check('標籤顯示（依介面語言）', info.label);
  check('1280px 網址不溢出對話框', info.overflow === false);

  if (process.env.ABOUT_SCREENSHOT === '1' && process.env.ABOUT_SHOT) {
    const img = await wc.capturePage();
    fs.writeFileSync(process.env.ABOUT_SHOT, img.toPNG());
    console.log('screenshot: ' + process.env.ABOUT_SHOT);
  }

  const lp = await ev(`(() => { const a = document.querySelector('#about-repo-link');
    const r = a.getClientRects()[0]; return { x: Math.round(r.left + 12), y: Math.round(r.top + r.height / 2) }; })()`);
  wc.sendInputEvent({ type: 'mouseMove', x: lp.x, y: lp.y }); await sleep(60);
  wc.sendInputEvent({ type: 'mouseDown', x: lp.x, y: lp.y, button: 'left', clickCount: 1 }); await sleep(50);
  wc.sendInputEvent({ type: 'mouseUp', x: lp.x, y: lp.y, button: 'left', clickCount: 1 }); await sleep(350);
  check('真實滑鼠點網址', true);
  await sleep(300);
  check('open-external 收到正確 repo 網址', openedUrl === REPO, openedUrl || '（未收到）');
  check('點網址後對話框仍在（未被導航吞掉）',
    await ev(`!document.querySelector('#modal-back').hidden`));
  check('console error 0', errors.length === 0, errors.slice(0, 2).join(' | '));

  const fail = results.filter(r => !r.ok).length;
  console.log(`ui-about-repo-test: ${results.length - fail} passed, ${fail} failed`);
  app.exit(fail ? 1 : 0);
});
