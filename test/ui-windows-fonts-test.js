/* #358 Windows 內建字型真實 UI 測試：
   偏好設定介面字型選單（鍵盤真實輸入切換、即時套用、存檔、重開保留）、
   標註屬性字型選單（套用到標註）、圖片編輯字型選單、
   窄視窗 900px 深色不裁切、英文/俄文標籤。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-windows-fonts-test.js
   FONT_SHOT_PREFS=/path.png 存偏好設定截圖；FONT_SHOT_ANN=/path.png 存標註選單截圖。 */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();
let savedPrefs = { uiLanguage: 'zh-Hant' };
ipcMain.handle('store-get', async () => ({ prefs: savedPrefs }));
ipcMain.handle('store-set', async (_e, d) => {
  if (d && d.prefs) savedPrefs = Object.assign({}, savedPrefs, d.prefs);
  return d;
});
ipcMain.handle('pending-open', async () => null);
ipcMain.handle('app-version', async () => '12.10.36-test');
ipcMain.handle('read-font', async () => new Uint8Array(
  fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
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
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 900, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'),
      contextIsolation: true, nodeIntegration: false } });
  const errs = [];
  win.webContents.on('console-message', (_e, l, m) => { if (l >= 3) errs.push(m); });
  const wc = win.webContents;
  const ev = c => wc.executeJavaScript(c, true);
  const key = async (k) => {
    wc.sendInputEvent({ type: 'keyDown', keyCode: k });
    wc.sendInputEvent({ type: 'keyUp', keyCode: k });
    await sleep(350);
  };
  async function shot(env) {
    if (!process.env[env]) return;
    const img = await wc.capturePage();
    fs.writeFileSync(process.env[env], img.toPNG());
    console.log('SHOT ' + env + ' ' + process.env[env]);
  }

  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  await sleep(2500);

  /* ---- 偏好設定：介面字型選單 ---- */
  await ev(`void window.V8Layer.openPrefs('appearance')`);
  await sleep(700);
  let m = await ev(`(() => { const s = document.querySelector('#pref-uiFont');
    return { exists: !!s, n: s ? s.options.length : 0, val: s && s.value,
      labels: s ? [...s.options].map(o => o.textContent) : [],
      uiVar: document.documentElement.style.getPropertyValue('--ui-font') }; })()`);
  check('偏好設定有介面字型選單 26 種', m.exists && m.n === 26, JSON.stringify(m.n));
  check('預設微軟正黑體', m.val === 'jhenghei', m.val);
  check('選單含標楷體/Consolas/Segoe UI',
    ['標楷體', 'Consolas', 'Segoe UI'].every(t => m.labels.some(l => l.includes(t))),
    m.labels.slice(0, 4).join('/'));
  await shot('FONT_SHOT_PREFS');

  /* 鍵盤真實輸入：聚焦選單，方向鍵下兩次選到標楷體 */
  await ev(`document.querySelector('#pref-uiFont').focus()`);
  await key('Down'); await key('Down');
  m = await ev(`(() => ({ val: document.querySelector('#pref-uiFont').value,
    uiVar: document.documentElement.style.getPropertyValue('--ui-font'),
    bodyFont: getComputedStyle(document.body).fontFamily }))()`);
  check('鍵盤切換到標楷體', m.val === 'dfkai', m.val);
  check('介面即時套用標楷體 fallback 鏈', m.uiVar.includes('DFKai-SB') && m.bodyFont.includes('DFKai-SB'),
    m.uiVar);
  await sleep(500);
  check('選擇已保存', savedPrefs.uiFont === 'dfkai', JSON.stringify(savedPrefs.uiFont));
  await key('Escape');
  await sleep(400);

  /* ---- 重開保留 ---- */
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  await sleep(2500);
  m = await ev(`(() => ({ uiVar: document.documentElement.style.getPropertyValue('--ui-font'),
    bodyFont: getComputedStyle(document.body).fontFamily }))()`);
  check('重開後介面字型保留標楷體', m.uiVar.includes('DFKai-SB'), m.uiVar);

  /* ---- 標註屬性字型選單 ---- */
  await ev(`void window.AppBridge.actions.createBlank()`);
  await sleep(700);
  await ev(`document.getElementById('modal-ok').click()`);
  await sleep(1200);
  await ev(`(() => { const B = window.AppBridge;
    B.pages[0].anns.push(
      { id: 999001, type: 'text', text: '標楷體標註測試 AaBb 123', x: 60, yTop: 700,
        w: 320, size: 20, color: '#000000', fontFamily: 'dfkai' });
    B.selectedId = 999001; B.drawOverlay(); B.updateProps(); })()`);
  await sleep(600);
  m = await ev(`(() => { const s = document.querySelector('#prop-font');
    const r = s && s.getBoundingClientRect();
    return { exists: !!s, n: s ? s.options.length : 0, val: s && s.value,
      inView: !!r && r.left >= 0 && r.right <= innerWidth }; })()`);
  check('標註字型選單 26 種且選中標楷體', m.exists && m.n === 26 && m.val === 'dfkai',
    JSON.stringify(m));
  check('標註字型選單不超出視窗', m.inView);
  await shot('FONT_SHOT_ANN');
  await ev(`document.querySelector('#prop-font').focus()`);
  await key('Down'); /* 標楷體 -> 新細明體 */
  m = await ev(`(() => ({ val: document.querySelector('#prop-font').value,
    ann: window.AppBridge.pages[0].anns[0].fontFamily }))()`);
  check('標註字型切換套用到標註', m.val === 'pmingliu' && m.ann === 'pmingliu', JSON.stringify(m));

  /* ---- 圖片編輯字型選單 ---- */
  const png1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';
  await ev(`window.ImageEditor.openNew(${JSON.stringify(png1)}, () => {})`);
  await sleep(800);
  m = await ev(`(() => { const s = document.querySelector('#ie-text-font');
    return { exists: !!s, n: s ? s.options.length : 0,
      first: s && s.options[0].value }; })()`);
  check('圖片編輯字型選單 26 種', m.exists && m.n === 26, JSON.stringify(m));
  check('圖片編輯字型值為 CSS fallback 鏈', !!m.first && m.first.includes('Microsoft JhengHei'), m.first);
  await ev(`window.ImageEditor.close()`);
  await sleep(400);

  /* ---- 窄視窗 900px 深色 ---- */
  win.setSize(900, 800);
  await ev(`(() => { window.AppBridge.store.prefs.dark = true;
    window.V8Layer.applyPrefs(); window.AppBridge.updateProps(); })()`);
  await sleep(700);
  m = await ev(`(() => { const s = document.querySelector('#prop-font');
    const r = s && s.getBoundingClientRect();
    return { dark: document.body.classList.contains('dark'),
      inView: !!r && r.left >= 0 && r.right <= innerWidth,
      w: r && Math.round(r.width) }; })()`);
  check('900px 深色標註字型選單不裁切', m.dark && m.inView, JSON.stringify(m));

  /* ---- 英文/俄文標籤 ---- */
  win.setSize(1280, 900);
  for (const [lang, expect] of [['en', 'Interface font'], ['ru', 'Шрифт интерфейса']]) {
    await ev(`(() => { window.AppBridge.store.prefs.uiLanguage = '${lang}';
      window.AppBridge.store.prefs.dark = false;
      window.V8Layer.applyPrefs(); void window.V8Layer.openPrefs('appearance'); })()`);
    await sleep(800);
    m = await ev(`(() => { const s = document.querySelector('#pref-uiFont');
      const row = s && s.closest('.row');
      return { label: row && row.querySelector('label').textContent,
        bodyFont: getComputedStyle(document.body).fontFamily }; })()`);
    check(lang + ' 介面字型標籤翻譯', !!m.label && m.label.includes(expect), m.label);
    check(lang + ' 使用者字型不被覆蓋', m.bodyFont.includes('DFKai-SB'), m.bodyFont);
    await key('Escape');
    await sleep(400);
  }

  check('無 console error', errs.length === 0, errs.slice(0, 3).join(' | '));
  console.log(`\nui-windows-fonts-test: ${pass} passed, ${fail} failed`);
  app.exit(fail ? 1 : 0);
}).catch(e => { console.error(e); app.exit(1); });
