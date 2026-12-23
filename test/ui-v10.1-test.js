/* v10.1 迴歸測試（wang 真 Windows Tauri 版回報）：
   1. 未縮放、搜尋窗格開啟時頁面右側被切掉
   2. ribbon 分頁文字太大，後面分頁（AI）與尋找/搜尋被擠出畫面
   序列：橫向表單頁開啟（自動符合寬度）→ 真實滑鼠點搜尋窗格 →
   視窗縮小/放大 → 點符合頁面 → 量測頁面左右邊距與分頁可見性。
   環境變數 UI_W（視窗寬 DIP，預設 1280）、UI_DPR（預設 1.5，
   比照 wang 1920 實體像素 / 150% 縮放 ≈ 1280 CSS 寬）。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-v10.1-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const L = require('@cantoo/pdf-lib');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();
if (process.env.UI_DPR) app.commandLine.appendSwitch('force-device-scale-factor', process.env.UI_DPR);
const WIN_W = parseInt(process.env.UI_W || '1280', 10);

const FIXTURE = '/tmp/v101-fixture.pdf';
async function makeFixture() {
  const doc = await L.PDFDocument.create();
  for (let p = 0; p < 3; p++) {
    const page = doc.addPage([792, 612]); // Letter 橫向表單
    page.drawRectangle({ x: 36, y: 36, width: 720, height: 540, borderColor: L.rgb(0, 0, 0), borderWidth: 2 });
    page.drawText('LEFT-EDGE', { x: 44, y: 550, size: 16 });
    page.drawText('RIGHT-EDGE', { x: 650, y: 550, size: 16 });
    page.drawText('Page ' + (p + 1), { x: 380, y: 300, size: 20 });
  }
  fs.writeFileSync(FIXTURE, await doc.save());
}
let store = {};
ipcMain.handle('read-file-path', async (_e, p) => fs.existsSync(p)
  ? { name: path.basename(p), path: p, bytes: new Uint8Array(fs.readFileSync(p)) } : null);
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))));
ipcMain.handle('clipboard-write-text', async () => true);
ipcMain.handle('clipboard-write-image', async () => true);
ipcMain.handle('pending-open', async () => null);
ipcMain.handle('app-version', async () => '10.1.0-test');
ipcMain.handle('save-file', async (_e, b, n) => '/tmp/' + n);
ipcMain.handle('save-pdf', async (_e, b, n) => '/tmp/' + n);
ipcMain.handle('email-document', async () => '/tmp/x.pdf');
ipcMain.handle('rust-engine', async () => null);
for (const ch of ['open-pdf', 'open-files', 'open-external', 'encrypt-pdf', 'sign-pdf',
  'clipboard-read', 'office-to-pdf', 'scanner-list', 'scanner-scan', 'verify-signatures',
  'tsa-request', 'open-app-folder', 'watch-folder-start', 'watch-folder-stop',
  'check-update', 'print-pdf', 'open-image', 'choose-folder', 'save-to-folder',
  'save-overwrite', 'ocr-start', 'ocr-cancel', 'ocr-recognize', 'url-to-pdf', 'html-to-pdf',
  'llm-chat', 'llm-test']) ipcMain.handle(ch, async () => null);

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : ''));
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

app.whenReady().then(async () => {
  await makeFixture();
  const win = new BrowserWindow({ width: WIN_W, height: 800, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true, nodeIntegration: false } });
  const errors = [];
  win.webContents.on('console-message', (_e, lv, m) => { if (lv >= 3) errors.push(m); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  const wc = win.webContents;
  const js = s => wc.executeJavaScript(s);
  async function waitFor(expr) {
    const t0 = Date.now();
    while (Date.now() - t0 < 9000) { try { if (await js(expr)) return true; } catch (e) {} await sleep(120); }
    return false;
  }
  async function click(sel) {
    const pt = await js(`(() => { const el = document.querySelector(${JSON.stringify(sel)});
      if (!el) return null; const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
    if (!pt) return false;
    wc.sendInputEvent({ type: 'mouseMove', x: pt.x, y: pt.y });
    wc.sendInputEvent({ type: 'mouseDown', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
    wc.sendInputEvent({ type: 'mouseUp', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
    await sleep(450);
    return true;
  }
  const measure = () => js(`(() => {
    const wrap = document.querySelector('#viewer-wrap');
    const holder = document.querySelector('#page-holder');
    const wr = wrap.getBoundingClientRect(), hr = holder.getBoundingClientRect();
    const tabs = document.querySelector('#tabs');
    const ai = document.querySelector('.tab[data-tab="ai"]');
    const tools = document.querySelector('.tab-tools');
    const ar = ai.getBoundingClientRect(), tr = tools.getBoundingClientRect();
    return { innerW: window.innerWidth, dpr: window.devicePixelRatio,
      scale: window.AppBridge.scale,
      leftGap: Math.round(hr.left - wr.left), rightGap: Math.round(wr.right - hr.right),
      pageW: Math.round(hr.width), clientW: wrap.clientWidth,
      scrollL: wrap.scrollLeft, scrollW: wrap.scrollWidth,
      tabsScrollW: tabs.scrollWidth, tabsClientW: tabs.clientWidth,
      aiLeft: Math.round(ar.left), aiRight: Math.round(ar.right),
      toolsRight: Math.round(tr.right),
      sidebarCollapsed: document.querySelector('#sidebar').classList.contains('pane-collapsed') };
  })()`);
  const fmt = m => 'innerW=' + m.innerW + ' dpr=' + m.dpr + ' scale=' + m.scale.toFixed(3) +
    ' pageW=' + m.pageW + ' clientW=' + m.clientW + ' leftGap=' + m.leftGap +
    ' rightGap=' + m.rightGap + ' scrollL=' + m.scrollL + ' scrollW=' + m.scrollW +
    ' tabs=' + m.tabsScrollW + '/' + m.tabsClientW + ' ai=' + m.aiLeft + '..' + m.aiRight +
    ' toolsRight=' + m.toolsRight;

  check('app 載入', await waitFor('!!window.AppBridge'));
  await js(`(async () => { const f = await window.api.readFilePath(${JSON.stringify(FIXTURE)});
    await window.AppBridge.openDocument(f.name, f.bytes, f.path, false); })()`);
  check('文件開啟', await waitFor('window.AppBridge.pages.length === 3'));
  await sleep(700);
  let m = await measure();
  console.log('  [開啟後] ' + fmt(m));
  check('開啟後頁面左右完整可見', m.leftGap >= 0 && m.rightGap >= 0, fmt(m));

  // 真實滑鼠點左側搜尋窗格（wang 截圖狀態）
  const clickedSearch = await click('#side-tabs button[data-side="search"]');
  check('搜尋窗格按鈕可點', clickedSearch);
  await sleep(500);
  m = await measure();
  console.log('  [搜尋窗格開] ' + fmt(m) + ' collapsed=' + m.sidebarCollapsed);
  check('搜尋窗格開啟後頁面不切邊（自動重算符合寬度）',
    m.leftGap >= 0 && m.rightGap >= 0, fmt(m));

  // 關閉窗格再開，頁面仍完整
  await click('#pane-close'); await sleep(500);
  m = await measure();
  console.log('  [窗格關] ' + fmt(m));
  check('窗格關閉後頁面完整', m.leftGap >= 0 && m.rightGap >= 0, fmt(m));
  await click('#side-tabs button[data-side="search"]'); await sleep(500);

  // 視窗縮小（符合寬度模式應自動重算）
  win.setSize(Math.max(1024, WIN_W - 260), 800);
  await sleep(700);
  m = await measure();
  console.log('  [視窗縮小] ' + fmt(m));
  check('視窗縮小後頁面不切邊', m.leftGap >= 0 && m.rightGap >= 0, fmt(m));
  win.setSize(WIN_W, 800);
  await sleep(700);
  m = await measure();
  console.log('  [視窗還原] ' + fmt(m));
  check('視窗還原後頁面完整', m.leftGap >= 0 && m.rightGap >= 0, fmt(m));

  // 符合頁面
  await click('.tab[data-tab="view"]');
  await click('.panel.active [data-act="fitP"]');
  await sleep(500);
  m = await measure();
  console.log('  [符合頁面] ' + fmt(m));
  check('符合頁面左右完整', m.leftGap >= 0 && m.rightGap >= 0, fmt(m));

  // 分頁列：AI 分頁與尋找/搜尋不得被擠出畫面
  m = await measure();
  check('AI 分頁在畫面內', m.aiLeft >= 0 && m.aiRight <= m.innerW, fmt(m));
  check('尋找/搜尋工具不溢出右緣', m.toolsRight <= m.innerW, fmt(m));
  check('分頁列不需捲動即可全見（或可捲動）',
    m.tabsScrollW <= m.tabsClientW + 1, fmt(m));
  const aiClicked = await click('.tab[data-tab="ai"]');
  await sleep(400);
  const aiActive = await js(`document.querySelector('.tab[data-tab="ai"]').classList.contains('active')`);
  check('AI 分頁可點選切換', aiClicked && aiActive);

  check('console error 0', errors.length === 0, errors.slice(0, 3).join(' | '));
  const passed = results.filter(r => r.ok).length;
  console.log('v10.1 UI: ' + passed + '/' + results.length);
  app.exit(passed === results.length ? 0 : 1);
});
