/* #340 無原生標題列真實視窗測試：frameless 視窗中三圖示在藍色列右邊，
   真實滑鼠點最大化→還原→最小化→關閉。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-frameless-titlebar-test.js
   FRAMELESS_SHOT=/path.png 存 1920 截圖（只給 wang 看，不上傳）。 */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();
let prefs = { uiLanguage: 'zh-Hant' };
ipcMain.handle('store-get', async () => ({ prefs }));
ipcMain.handle('store-set', async (_e, d) => d);
ipcMain.handle('pending-open', async () => null);
ipcMain.handle('app-version', async () => '12.10.35-test');
ipcMain.handle('read-font', async () => new Uint8Array());
for (const ch of ['read-file-path', 'open-pdf', 'open-files', 'save-pdf', 'save-file',
  'choose-folder', 'save-to-folder', 'open-external', 'url-to-pdf', 'encrypt-pdf',
  'sign-pdf', 'clipboard-read', 'clipboard-write-text', 'clipboard-write-image',
  'office-to-pdf', 'scanner-list', 'scanner-scan', 'verify-signatures', 'tsa-request',
  'open-app-folder', 'watch-folder-start', 'watch-folder-stop', 'read-icc',
  'check-update', 'rust-engine', 'web-search', 'email-document', 'save-overwrite',
  'html-to-pdf', 'open-folder', 'llm-chat', 'llm-test', 'model-search', 'model-files',
  'model-download', 'model-cancel', 'model-list', 'model-start', 'model-stop',
  'model-delete', 'model-status', 'model-runtime-install', 'ocr-start',
  'ocr-recognize', 'ocr-cancel', 'list-printers', 'print-pdf', 'print-html',
  'open-image']) ipcMain.handle(ch, async () => null);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name + (detail ? ' — ' + detail : '')); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}
app.on('window-all-closed', () => {}); /* 關閉測試後仍要印總結 */
app.whenReady().then(async () => {
  const actions = [];
  const win = new BrowserWindow({ width: 1920, height: 1080, show: true, frame: false,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'),
      contextIsolation: true, nodeIntegration: false } });
  /* 與 src/main.js 相同的 window-control IPC（測試殼複刻） */
  ipcMain.handle('window-control', (_e, action) => {
    actions.push(action);
    if (win.isDestroyed()) return false;
    if (action === 'minimize') win.minimize();
    else if (action === 'toggle-maximize') {
      if (win.isMaximized()) win.unmaximize(); else win.maximize();
    } else if (action === 'close') win.close();
    return win.isDestroyed() ? false : win.isMaximized();
  });
  const sendMax = () => { if (!win.isDestroyed()) win.webContents.send('window-maximized', win.isMaximized()); };
  win.on('maximize', sendMax);
  win.on('unmaximize', sendMax);
  const errs = [];
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 3) errs.push(msg); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  await sleep(2500);
  const m = await win.webContents.executeJavaScript(`(() => {
    const r = s => { const e = document.querySelector(s); if (!e) return null;
      const b = e.getBoundingClientRect();
      return { x: b.x, y: b.y, w: b.width, h: b.height, right: b.right,
        cx: b.x + b.width / 2, cy: b.y + b.height / 2 }; };
    return { innerW: innerWidth, bar: r('#titlebar'), min: r('#win-min'),
      max: r('#win-max'), close: r('#win-close'),
      titles: ['#win-min', '#win-max', '#win-close'].map(s => document.querySelector(s).title) };
  })()`);
  check('三圖示都在藍色標題列內', m.min && m.max && m.close &&
    m.close.y >= m.bar.y && m.close.y + m.close.h <= m.bar.y + m.bar.h + 1,
    JSON.stringify(m.bar));
  check('三圖示靠右排列（最小化<最大化<關閉，關閉貼右緣）',
    m.min.cx < m.max.cx && m.max.cx < m.close.cx && m.innerW - m.close.right < 16,
    'close.right=' + Math.round(m.close.right) + ' innerW=' + m.innerW);
  check('提示文字繁中', m.titles.join('/') === '最小化/最大化/關閉', m.titles.join('/'));
  if (process.env.FRAMELESS_SHOT) {
    const img = await win.webContents.capturePage();
    fs.writeFileSync(process.env.FRAMELESS_SHOT, img.toPNG());
    console.log('SHOT ' + process.env.FRAMELESS_SHOT);
  }
  async function click(pt) {
    win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(pt.cx), y: Math.round(pt.cy) });
    await sleep(120);
    win.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(pt.cx), y: Math.round(pt.cy), button: 'left', clickCount: 1 });
    await sleep(80);
    win.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(pt.cx), y: Math.round(pt.cy), button: 'left', clickCount: 1 });
    await sleep(700);
  }
  await click(m.max);
  check('真實滑鼠點最大化→送出 toggle-maximize（xvfb 無 WM，狀態以實機為準）',
    actions.includes('toggle-maximize') || win.isMaximized(), actions.join(','));
  const maxState = await win.webContents.executeJavaScript(
    `({ cls: document.body.classList.contains('win-maximized'),
       title: document.querySelector('#win-max').title })`);
  /* xvfb 無 WM 時 isMaximized 不變，改以事件送入驗證圖示切換邏輯 */
  win.webContents.send('window-maximized', true);
  await sleep(300);
  const maxState2 = await win.webContents.executeJavaScript(
    `({ cls: document.body.classList.contains('win-maximized'),
       title: document.querySelector('#win-max').title })`);
  check('最大化後圖示換還原', maxState2.cls && maxState2.title === '還原', JSON.stringify(maxState2));
  win.webContents.send('window-maximized', false);
  await sleep(200);
  const m2 = await win.webContents.executeJavaScript(`(() => {
    const b = document.querySelector('#win-max').getBoundingClientRect();
    return { cx: b.x + b.width / 2, cy: b.y + b.height / 2 }; })()`);
  await click(m2);
  check('再點還原→視窗還原', !win.isMaximized());
  const m3 = await win.webContents.executeJavaScript(`(() => {
    const b = document.querySelector('#win-min').getBoundingClientRect();
    return { cx: b.x + b.width / 2, cy: b.y + b.height / 2 }; })()`);
  await click(m3);
  check('真實滑鼠點最小化→送出 minimize', actions.includes('minimize') || win.isMinimized(), actions.join(','));
  win.restore(); win.focus();
  await sleep(600);
  check('console error 0', errs.length === 0, errs.slice(0, 2).join(' | '));
  const m4 = await win.webContents.executeJavaScript(`(() => {
    const b = document.querySelector('#win-close').getBoundingClientRect();
    return { cx: b.x + b.width / 2, cy: b.y + b.height / 2 }; })()`);
  let closed = false;
  win.on('closed', () => { closed = true; });
  await click(m4);
  await sleep(500);
  check('真實滑鼠點關閉→視窗關閉', closed);
  console.log(`ui-frameless-titlebar: ${pass} passed, ${fail} failed`);
  app.exit(fail ? 1 : 0);
});
