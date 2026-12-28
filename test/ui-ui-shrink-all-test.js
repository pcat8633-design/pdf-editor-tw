/* #330 全介面字型與圖示再縮小一階真實視窗量測：
   繁中 1920 上方總高/圖示/字級守門、全頁籤標籤不裁切（真實滑鼠點頁籤）、
   左側欄/狀態列/歡迎頁尺寸、使用者選「大」仍可放大、窄視窗群組收合、
   深色、英/俄總高與不裁切。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-ui-shrink-all-test.js
   SHRINK_SHOT_HOME=/path.png 存 1920 繁中首頁截圖；
   SHRINK_SHOT_TAB=/path.png 存 1920 繁中註解頁籤截圖。 */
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
const MEASURE = `(() => {
  const h = s => { const e = document.querySelector(s); return e ? e.getBoundingClientRect().height : -1; };
  const w = s => { const e = document.querySelector(s); return e ? e.getBoundingClientRect().width : -1; };
  const fs = s => { const e = document.querySelector(s);
    return e ? parseFloat(getComputedStyle(e).fontSize) : -1; };
  const panel = document.querySelector('.panel.active');
  const clipped = [...document.querySelectorAll('.panel.active .rb-label')]
    .filter(e => e.offsetParent !== null &&
      (e.scrollHeight > e.clientHeight + 2 || e.scrollWidth > e.clientWidth + 2))
    .map(e => e.textContent.trim());
  const splits = [...document.querySelectorAll('.panel.active .split')].map(sp => {
    const btn = sp.querySelector(':scope > .rb-lg, :scope > .rb-sm');
    const arrow = sp.querySelector(':scope > .split-arrow');
    if (!arrow || !btn) return null;
    const b = btn.getBoundingClientRect(), a = arrow.getBoundingClientRect();
    return { dx: Math.abs((a.left + a.width / 2) - (b.left + b.width / 2)),
      gap: a.top - b.bottom, arrowH: a.height };
  }).filter(Boolean);
  return { innerW: innerWidth, lang: document.documentElement.lang,
    title: h('#titlebar'), tabsH: h('#tabs'),
    panelH: panel ? panel.getBoundingClientRect().height : -1,
    doctab: h('#doctab-bar'),
    total: document.querySelector('#main').getBoundingClientRect().top,
    lgIcon: w('.panel.active .rb-lg .ic'), smIcon: w('.panel.active .rb-sm .ic'),
    labelFs: fs('.panel.active .rb-lg .rb-label'),
    tabFs: fs('#tabs .tab.active'), glabelFs: fs('.panel.active .glabel'),
    railW: w('#side-rail'), railIcon: w('#side-tabs .ic-rail'),
    railFs: fs('#side-tabs button'),
    statusH: h('#statusbar'), statusFs: fs('#status-msg'),
    welcomeH1: fs('#welcome h1'), welcomeCard: fs('.welcome-card'),
    bodyFs: parseFloat(getComputedStyle(document.body).fontSize),
    clipped, splits,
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
  async function clickTab(tab) {
    const pt = await ev(`(() => { const e = document.querySelector('.tab[data-tab="${tab}"]');
      if (!e) return null; const r = e.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
    if (!pt) return false;
    wc.sendInputEvent({ type: 'mouseMove', x: pt.x, y: pt.y });
    wc.sendInputEvent({ type: 'mouseDown', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
    wc.sendInputEvent({ type: 'mouseUp', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
    await sleep(700);
    return true;
  }
  async function at(cssW) {
    win.setSize(cssW, 1080);
    await sleep(900);
    return ev(MEASURE);
  }
  let m = await at(1920);
  console.log('MEASURE zh 1920', JSON.stringify(m));
  check('繁中1920 標題列<=32', m.title <= 32, m.title);
  check('繁中1920 頁籤列<=30、頁籤字<=12.5', m.tabsH <= 30 && m.tabFs <= 12.5,
    m.tabsH + '/' + m.tabFs);
  check('繁中1920 功能區面板<=92（縮小前97）', m.panelH <= 92, m.panelH);
  check('繁中1920 上方總高<=180（縮小前190）', m.total <= 180, Math.round(m.total));
  check('繁中1920 大圖示24/小圖示12/標籤11.5/群組名9.5',
    Math.abs(m.lgIcon - 24) < 0.6 && Math.abs(m.smIcon - 12) < 0.6 &&
    Math.abs(m.labelFs - 11.5) < 0.1 && Math.abs(m.glabelFs - 9.5) < 0.1,
    [m.lgIcon, m.smIcon, m.labelFs, m.glabelFs].join('/'));
  check('繁中1920 左欄48（#337）/圖示17/字10、狀態列<=32/字12、歡迎24/13.5、body13.5',
    Math.abs(m.railW - 48) < 1 && Math.abs(m.railIcon - 17) < 0.6 &&
    Math.abs(m.railFs - 10) < 0.1 && m.statusH <= 32 &&
    Math.abs(m.statusFs - 12) < 0.1 && Math.abs(m.welcomeH1 - 24) < 0.1 &&
    Math.abs(m.welcomeCard - 13.5) < 0.1 && Math.abs(m.bodyFs - 13.5) < 0.1,
    [m.railW, m.railIcon, m.railFs, m.statusH, m.statusFs,
     m.welcomeH1, m.welcomeCard, m.bodyFs].join('/'));
  check('繁中1920 首頁標籤不裁切、群組不收合',
    m.clipped.length === 0 && m.collapsed === 0, m.clipped.join(','));
  check('下拉箭頭全在主按鈕正下方（12px）',
    m.splits.length > 0 && m.splits.every(s =>
      s.dx <= 2 && s.gap >= -2 && s.gap <= 3 && s.arrowH <= 13),
    JSON.stringify(m.splits));
  if (process.env.SHRINK_SHOT_HOME) {
    const img = await wc.capturePage();
    fs.writeFileSync(process.env.SHRINK_SHOT_HOME, img.toPNG());
    console.log('SHOT ' + process.env.SHRINK_SHOT_HOME);
  }
  /* 全頁籤（真實滑鼠點擊）：標籤不裁切 */
  const tabs = ['comment', 'convert', 'organize', 'protect', 'form',
    'review', 'view', 'ai', 'home'];
  for (const tab of tabs) {
    const okClick = await clickTab(tab);
    m = await ev(MEASURE);
    console.log('MEASURE zh tab ' + tab, JSON.stringify(
      { panelH: m.panelH, total: m.total, clipped: m.clipped, collapsed: m.collapsed }));
    check('繁中1920 頁籤 ' + tab + ' 標籤不裁切',
      okClick && m.clipped.length === 0, m.clipped.join(','));
    if (tab === 'comment' && process.env.SHRINK_SHOT_TAB) {
      const img = await wc.capturePage();
      fs.writeFileSync(process.env.SHRINK_SHOT_TAB, img.toPNG());
      console.log('SHOT ' + process.env.SHRINK_SHOT_TAB);
    }
  }
  /* 使用者自選「大」仍可放大，回「中」回到新基準 */
  await ev(`window.RibbonDisplay.apply({ ribbonIconSize: 'large' })`);
  await sleep(600);
  m = await ev(MEASURE);
  check('使用者選大仍放大（大圖示約32、標籤約12.9）',
    Math.abs(m.lgIcon - 32) < 1 && Math.abs(m.labelFs - 12.9) < 0.2,
    m.lgIcon + '/' + m.labelFs);
  await ev(`window.RibbonDisplay.apply({ ribbonIconSize: 'medium' })`);
  await sleep(600);
  m = await ev(MEASURE);
  check('回中回到新基準（大圖示24）', Math.abs(m.lgIcon - 24) < 0.6, m.lgIcon);
  /* 窄視窗群組收合照舊 */
  m = await at(900);
  console.log('MEASURE zh 900', JSON.stringify(m));
  check('窄視窗900 放得下或群組收合接手、上方總高<=195（#337 按鈕變小可不收合）',
    m.clipped.length === 0 && m.total <= 195, m.collapsed + '/' + Math.round(m.total));
  /* 深色 + 英/俄 */
  for (const [lang, dark, limit] of [['zh-Hant', true, 180], ['en', false, 180], ['ru', false, 200]]) {
    prefs = { uiLanguage: lang, dark };
    await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
    await sleep(2200);
    m = await at(1920);
    console.log('MEASURE ' + lang + (dark ? ' dark' : ''), JSON.stringify(m));
    check(lang + (dark ? ' 深色' : '') + ' 1920 上方總高<=' + limit,
      m.total <= limit && m.lang === lang && (!dark || m.dark), Math.round(m.total));
    check(lang + ' 首頁標籤不裁切', m.clipped.length === 0, m.clipped.join(','));
    if (lang !== 'zh-Hant') {
      await clickTab('comment');
      m = await ev(MEASURE);
      check(lang + ' 註解頁籤標籤不裁切', m.clipped.length === 0,
        m.clipped.join(','));
    }
  }
  check('console error 0', errs.length === 0, errs.slice(0, 3).join(' | '));
  console.log(`\nui-ui-shrink-all-test: ${pass} passed, ${fail} failed`);
  app.exit(fail ? 1 : 0);
});
