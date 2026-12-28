/* #321 上方空間緊湊化真實視窗量測：繁中 1920/1280 上方總高度上限、
   頁籤不重疊、標籤不裁切、窄視窗群組收合、深色、英/俄總高。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-compact-top-test.js
   COMPACT_SHOT=/path.png 存 1920 繁中首頁截圖；UI_DPR=1.5 驗 150% DPI。 */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();
if (process.env.UI_DPR) app.commandLine.appendSwitch('force-device-scale-factor', process.env.UI_DPR);
let prefs = { uiLanguage: 'zh-Hant' };
ipcMain.handle('store-get', async () => ({ prefs }));
ipcMain.handle('store-set', async (_e, d) => d);
ipcMain.handle('pending-open', async () => null);
ipcMain.handle('app-version', async () => '12.10.33-test');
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
const MEASURE = `(() => {
  const h = s => { const e = document.querySelector(s); return e ? e.getBoundingClientRect().height : -1; };
  const panel = document.querySelector('.panel.active');
  const tabs = [...document.querySelectorAll('#tabs .tab')].filter(e => e.offsetParent !== null)
    .map(e => e.getBoundingClientRect());
  let tabOverlap = 0;
  for (let i = 1; i < tabs.length; i++) if (tabs[i].left < tabs[i - 1].right - 1) tabOverlap++;
  const clipped = [...document.querySelectorAll('.panel.active .rb-label')]
    .filter(e => e.offsetParent !== null &&
      (e.scrollHeight > e.clientHeight + 2 || e.scrollWidth > e.clientWidth + 2))
    .map(e => e.textContent.trim());
  const splits = [...document.querySelectorAll('.panel.active .split')].map(sp => {
    const btn = sp.querySelector(':scope > .rb-lg, :scope > .rb-sm');
    const arrow = sp.querySelector(':scope > .split-arrow');
    if (!arrow) return null;
    if (!btn) return { detached: true };
    const b = btn.getBoundingClientRect(), a = arrow.getBoundingClientRect();
    return { detached: false,
      dx: Math.abs((a.left + a.width / 2) - (b.left + b.width / 2)),
      gap: a.top - b.bottom, arrowH: a.height };
  }).filter(Boolean);
  return { innerW: innerWidth, dpr: devicePixelRatio, lang: document.documentElement.lang,
    title: h('#titlebar'), tabsH: h('#tabs'),
    panelH: panel ? panel.getBoundingClientRect().height : -1,
    doctab: h('#doctab-bar'),
    total: document.querySelector('#main').getBoundingClientRect().top,
    viewerH: h('#viewer-wrap'), tabOverlap, clipped, splits,
    collapsed: [...document.querySelectorAll('.panel.active .group.rb-collapsed')].length,
    groups: document.querySelectorAll('.panel.active .group').length,
    dark: document.body.classList.contains('dark') };
})()`;
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1920, height: 1080, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'),
      contextIsolation: true, nodeIntegration: false } });
  const errs = [];
  win.webContents.on('console-message', (_e, l, m) => { if (l >= 3) errs.push(m); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  const wc = win.webContents;
  const ev = c => wc.executeJavaScript(c, true);
  await sleep(2500);
  const dpr = await ev('devicePixelRatio');
  async function at(cssW) {
    win.setSize(cssW, 1080); /* Electron 尺寸為 DIP，CSS 寬不隨 DPR 變 */
    await sleep(900);
    return ev(MEASURE);
  }
  let m = await at(1920);
  console.log('MEASURE zh 1920', JSON.stringify(m));
  check('繁中1920 標題列<=32（#330）', m.title <= 32, m.title);
  check('繁中1920 頁籤列<=30（#330）', m.tabsH <= 30, m.tabsH);
  check('繁中1920 功能區面板<=92（#330，縮小前97）', m.panelH <= 92, m.panelH);
  check('繁中1920 文件分頁列<=26（#330）', m.doctab <= 26, m.doctab);
  check('繁中1920 上方總高<=180（#330，v12.10.35 為190）', m.total <= 180, Math.round(m.total));
  check('繁中1920 頁籤不重疊', m.tabOverlap === 0);
  check('繁中1920 首頁標籤不裁切', m.clipped.length === 0, m.clipped.join(','));
  check('繁中1920 首頁群組不收合（不擠成大按鈕）', m.collapsed === 0, m.collapsed + '/' + m.groups);
  const aligned = m.splits.filter(s => !s.detached);
  const detached = m.splits.filter(s => s.detached).length;
  /* #317 已知分離由停 PR #318 修復；整合後 detached 應為 0 且全部對齊。
     本批不重複 #318 修法，箭頭結構（直向 split、14px）由靜態測試守門。 */
  check('下拉箭頭位置（整合#318後須全在主按鈕正下方；目前已知分離' + detached + '顆）',
    aligned.every(s => s.dx <= 2 && s.gap >= -2 && s.gap <= 3 && s.arrowH <= 16),
    JSON.stringify(m.splits));
  if (process.env.COMPACT_SHOT) {
    const img = await wc.capturePage();
    fs.writeFileSync(process.env.COMPACT_SHOT, img.toPNG());
    console.log('SHOT ' + process.env.COMPACT_SHOT);
  }
  m = await at(1280);
  console.log('MEASURE zh 1280', JSON.stringify(m));
  check('繁中1280 上方總高<=180（#330）', m.total <= 180, Math.round(m.total));
  check('繁中1280 標籤不裁切、頁籤不重疊', m.clipped.length === 0 && m.tabOverlap === 0);
  m = await at(900);
  console.log('MEASURE zh 900', JSON.stringify(m));
  check('窄視窗900 群組收合接手（有收合群組）', m.collapsed > 0, m.collapsed + '/' + m.groups);
  check('窄視窗900 上方總高<=195（#330）', m.total <= 195, Math.round(m.total));
  /* 深色 + 英/俄：切 prefs 後重載 */
  for (const [lang, dark, limit] of [['zh-Hant', true, 180], ['en', false, 180], ['ru', false, 200]]) {
    prefs = { uiLanguage: lang, dark };
    await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
    await sleep(2200);
    m = await at(1920);
    console.log('MEASURE ' + lang + (dark ? ' dark' : ''), JSON.stringify(m));
    check(lang + (dark ? ' 深色' : '') + ' 1920 上方總高<=' + limit,
      m.total <= limit && m.lang === lang && (!dark || m.dark), Math.round(m.total));
    if (lang !== 'ru') check(lang + ' 首頁標籤不裁切', m.clipped.length === 0, m.clipped.join(','));
    else check('ru 首頁標籤不裁切（#330）', m.clipped.length === 0, m.clipped.join(','));
  }
  check('console error 0', errs.length === 0, errs.slice(0, 3).join(' | '));
  console.log(`\nui-compact-top-test: ${pass} passed, ${fail} failed`);
  app.exit(fail ? 1 : 0);
});
