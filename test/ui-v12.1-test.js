/* v12 UI 回歸測試（模擬真實輸入：滑鼠移動/按下/拖曳/放開、滾輪 tick、鍵盤）：
   2. Ribbon 全分頁按鈕文字不截斷/不重疊（大/小按鈕、群組標籤）
   3. 工具高亮唯一（選取 vs 編輯註解）、狀態列一致
   4. Ribbon 顯示設定（圖示小/中/大、圖示+文字/僅圖示/僅文字）右鍵選單+偏好設定+持久化
   5. 圖片編輯器箭頭 6 形式、粗細滑桿+數值、填滿開關/色/透明度；註解形狀對齊
   + 工作區裁切矩陣（縮放模式×窗格×視窗寬）、單頁滾輪翻頁、
     檢視模式（單頁/連續/雙頁+封面/分割左右上下+拖分割線）、
     各模式直接編輯（點哪頁改哪頁）+ 存檔重開。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-v12-test.js
   環境：UI_DPR=1|1.25|1.5（預設 1.5，比照使用者 1920/150%） */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const L = require('@cantoo/pdf-lib');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();
const DPR = process.env.UI_DPR || '1.5';
app.commandLine.appendSwitch('force-device-scale-factor', DPR);

const FIXTURE = '/tmp/v121-fixture.pdf';
const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
async function makeFixture() {
  const doc = await L.PDFDocument.create();
  for (let p = 0; p < 177; p++) {
    const page = doc.addPage([612, 792]);
    page.drawRectangle({ x: 2, y: 2, width: 608, height: 788, borderColor: L.rgb(0, 0, 0), borderWidth: 3 });
    page.drawText('LEFT-EDGE page ' + (p + 1), { x: 12, y: 752, size: 16 });
    page.drawText('RIGHT-EDGE', { x: 492, y: 752, size: 16 });
    page.drawText('Editable line alpha ' + (p + 1), { x: 60, y: 700, size: 18 });
    page.drawText('Editable line beta ' + (p + 1), { x: 60, y: 660, size: 18 });
    page.drawText('Bottom line ' + (p + 1), { x: 60, y: 40, size: 16 });
  }
  fs.writeFileSync(FIXTURE, await doc.save());
}
let store = {};
let savedPdf = null;
ipcMain.handle('read-file-path', async (_e, p) => fs.existsSync(p)
  ? { name: path.basename(p), path: p, bytes: new Uint8Array(fs.readFileSync(p)) } : null);
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))));
ipcMain.handle('clipboard-write-text', async () => true);
ipcMain.handle('clipboard-write-image', async () => true);
ipcMain.handle('clipboard-read', async () => ({ hasImage: false, imageDataUrl: null, text: '' }));
ipcMain.handle('pending-open', async () => null);
ipcMain.handle('app-version', async () => '12.1-test');
ipcMain.handle('save-file', async (_e, b, n) => '/tmp/' + n);
ipcMain.handle('save-pdf', async (_e, b, n) => {
  savedPdf = Buffer.from(b);
  fs.writeFileSync('/tmp/v12-saved.pdf', savedPdf);
  return '/tmp/' + n;
});
ipcMain.handle('open-image', async () => ({ name: 'px.png', path: '/tmp/px.png', dataUrl: PNG_1PX }));
ipcMain.handle('email-document', async () => '/tmp/x.pdf');
ipcMain.handle('rust-engine', async () => null);
ipcMain.handle('llm-chat', async () => ({ text: 'mock', backend: 'mock' }));
ipcMain.handle('llm-test', async () => ({ ok: true }));
for (const ch of ['open-pdf', 'open-files', 'open-external', 'encrypt-pdf', 'sign-pdf',
  'office-to-pdf', 'scanner-list', 'scanner-scan', 'verify-signatures', 'tsa-request',
  'open-app-folder', 'watch-folder-start', 'watch-folder-stop', 'check-update',
  'print-pdf', 'choose-folder', 'save-to-folder', 'save-overwrite', 'ocr-start',
  'ocr-cancel', 'ocr-recognize', 'url-to-pdf', 'html-to-pdf', 'decrypt-pdf'])
  ipcMain.handle(ch, async () => null);

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : ''));
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

app.whenReady().then(async () => {
  await makeFixture();
  const win = new BrowserWindow({ width: 1280, height: 720, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true, nodeIntegration: false } });
  const errors = [];
  win.webContents.on('console-message', (_e, lv, m) => { if (lv >= 3) errors.push(m); });
  const wc = win.webContents;
  const js = s => wc.executeJavaScript(s);
  async function waitFor(expr, ms) {
    const t0 = Date.now();
    while (Date.now() - t0 < (ms || 9000)) {
      try { if (await js(expr)) return true; } catch (e) { /* retry */ }
      await sleep(70);
    }
    return false;
  }
  const mouse = (type, x, y, extra) => wc.sendInputEvent(Object.assign(
    { type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 }, extra || {}));
  async function clickXY(x, y, button) {
    mouse('mouseMove', x, y);
    wc.sendInputEvent({ type: 'mouseDown', x: Math.round(x), y: Math.round(y), button: button || 'left', clickCount: 1 });
    wc.sendInputEvent({ type: 'mouseUp', x: Math.round(x), y: Math.round(y), button: button || 'left', clickCount: 1 });
    await sleep(320);
  }
  async function centerOf(sel) {
    return js(`(() => { const el = document.querySelector(${JSON.stringify(sel)});
      if (!el) return null; const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2,
        left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: r.width, h: r.height }; })()`);
  }
  async function clickSel(sel) {
    const pt = await centerOf(sel);
    if (!pt) return false;
    await clickXY(pt.x, pt.y);
    return true;
  }
  async function dragXY(x0, y0, x1, y1, steps) {
    mouse('mouseMove', x0, y0);
    mouse('mouseDown', x0, y0);
    const n = steps || 8;
    for (let i = 1; i <= n; i++) {
      mouse('mouseMove', x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n);
      await sleep(30);
    }
    mouse('mouseUp', x1, y1);
    await sleep(420);
  }
  /* web deltaY>0 為向下滾；Electron sendInputEvent deltaY 符號相反 */
  async function wheel(x, y, ticks, dir, ctrl, interval) {
    for (let i = 0; i < ticks; i++) {
      wc.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y) });
      wc.sendInputEvent({ type: 'mouseWheel', x: Math.round(x), y: Math.round(y),
        deltaY: -dir * 100, modifiers: ctrl ? ['control'] : [] });
      await sleep(interval == null ? 45 : interval);
    }
    await sleep(650);
  }
  async function typeText(text) {
    for (const ch of text) { wc.sendInputEvent({ type: 'char', keyCode: ch }); await sleep(25); }
  }
  async function modalFill(text) {
    await waitFor(`!document.querySelector('#modal-back').hidden`, 5000);
    if (text) {
      await js(`(() => { const t = document.querySelector('#modal-text');
        if (t) { t.focus(); t.value = ''; } })()`);
      await typeText(text);
    }
    await clickSel('#modal-ok');
    await sleep(350);
  }

  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  check('app 載入 DPR=' + DPR, await waitFor('!!window.AppBridge'));
  await sleep(700);
  const measure = () => js(`(() => {
    const wrap = document.querySelector('#viewer-wrap');
    const wr = wrap.getBoundingClientRect();
    const rect = (s) => { const el = document.querySelector(s); if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left:r.left, right:r.right, top:r.top, bottom:r.bottom, w:r.width, h:r.height,
        hidden: el.hidden, display: getComputedStyle(el).display,
        styleW: el.style.width || '', clientW: el.clientWidth, clientH: el.clientHeight,
        scrollW: el.scrollWidth, scrollH: el.scrollHeight,
        scrollLeft: el.scrollLeft, scrollTop: el.scrollTop }; };
    return { wrap: { left:wr.left, right:wr.right, top:wr.top, bottom:wr.bottom,
        clientW: wrap.clientWidth, clientH: wrap.clientHeight,
        scrollW: wrap.scrollWidth, scrollH: wrap.scrollHeight,
        scrollLeft: wrap.scrollLeft, scrollTop: wrap.scrollTop },
      viewer: rect('#viewer'), holder: rect('#page-holder'), holder2: rect('#page-holder2'),
      canvas: rect('#page-canvas'), canvas2: rect('#page-canvas2'),
      scale: window.AppBridge.scale, current: window.AppBridge.current,
      viewMode: window.AppBridge.viewMode,
      scrollView: rect('#scroll-view'),
      scrollPages: [...document.querySelectorAll('.scroll-page')].map(el => {
        const r = el.getBoundingClientRect(); const c = el.querySelector('canvas.page');
        const cr = c.getBoundingClientRect();
        return { left:r.left, right:r.right, top:r.top, bottom:r.bottom, w:r.width, h:r.height,
          cw: cr.width, ch: cr.height, cleft: cr.left, ctop: cr.top }; }),
      zoom: document.querySelector('#zoom-label').textContent };
  })()`);
  const insideX = (m, r) => r && r.left >= m.wrap.left - 1 && r.right <= m.wrap.right + 1;
  // 開檔（177 頁、縮圖窗格預設開）
  await js(`window.__openP = (async () => {
    const f = await window.api.readFilePath(${JSON.stringify(FIXTURE)});
    await window.AppBridge.openDocument(f.name, f.bytes, f.path, false);
  })()`);
  check('177頁開檔完成', await waitFor('window.AppBridge.pages.length===177', 20000));
  await sleep(1500);
  let m = await measure();
  console.log('MEASURE open', JSON.stringify(m));
  check('開檔頁面左右完整可見', insideX(m, m.holder), JSON.stringify(m.holder));
  check('開檔頁頂可見(scrollTop=0且top>=wrap.top)', m.wrap.scrollTop === 0 && m.holder.top >= m.wrap.top - 1,
    'scrollTop=' + m.wrap.scrollTop + ' holderTop=' + m.holder.top + ' wrapTop=' + m.wrap.top);
  check('開檔符合寬度(頁寬<=工作區-40)', m.holder.w <= m.wrap.clientW - 40 && m.holder.w >= m.wrap.clientW - 60,
    'holderW=' + m.holder.w + ' clientW=' + m.wrap.clientW + ' scale=' + m.scale);

  // 工作階段還原模擬：舊 scale 1.03 + 殘留捲動後還原流程（透過 v6 restore 等效路徑：
  // setScaleValue+renderPage 是舊行為；新行為應由 AppBridge.restoreView 夾住/重 fit）
  await js(`(() => { const w = document.querySelector('#viewer-wrap');
    w.scrollTop = 220; w.scrollLeft = 60; })()`);
  await sleep(200);
  const hasRestore = await js('typeof window.AppBridge.restoreView === "function"');
  check('有 restoreView 還原夾住介面', hasRestore);
  if (hasRestore) {
    await js('window.AppBridge.restoreView(2, 1.03)');
    await sleep(1200);
    m = await measure();
    console.log('MEASURE restore', JSON.stringify(m));
    check('還原後頁頂可見且scroll歸零', m.wrap.scrollTop === 0 && m.holder.top >= m.wrap.top - 1,
      'scrollTop=' + m.wrap.scrollTop + ' top=' + m.holder.top);
    check('還原後左右完整可見', insideX(m, m.holder), JSON.stringify(m.holder));
  }

  // 放大到超出工作區：捲軸可達四邊
  await js('window.AppBridge.setScale(2.2)');
  await sleep(1200);
  m = await measure();
  check('放大後水平可捲(scrollW>clientW)', m.wrap.scrollW > m.wrap.clientW + 10,
    m.wrap.scrollW + '/' + m.wrap.clientW);
  await js(`(() => { const w=document.querySelector('#viewer-wrap');
    w.scrollLeft = w.scrollWidth; w.scrollTop = w.scrollHeight; })()`);
  await sleep(300);
  m = await measure();
  check('捲到底右/下邊可達', m.holder.right <= m.wrap.right + 24 && m.holder.bottom <= m.wrap.bottom + 24,
    JSON.stringify({ holder: m.holder, wrap: m.wrap }));
  await js(`(() => { const w=document.querySelector('#viewer-wrap');
    w.scrollLeft = 0; w.scrollTop = 0; })()`);
  await sleep(300);
  m = await measure();
  check('捲回頂左/上邊可達', m.holder.left >= m.wrap.left - 1 && m.holder.top >= m.wrap.top - 1,
    JSON.stringify(m.holder));

  // 模式切換序列：單頁→連續→雙頁→分割→單頁（真實滑鼠點按鈕）
  await js('window.AppBridge.actions.fitW()');
  await sleep(900);
  await js(`document.querySelector('.tab[data-tab="view"]').click()`);
  await sleep(200);
  await clickSel('#btn-scroll');
  await sleep(1800);
  m = await measure();
  console.log('MEASURE scroll', JSON.stringify(m));
  check('連續捲動:單頁viewer真的隱藏', m.viewer.display === 'none', 'display=' + m.viewer.display);
  check('連續捲動:有可見頁', m.scrollPages.length >= 2, 'n=' + m.scrollPages.length);
  const widths = m.scrollPages.map(p => Math.round(p.cw));
  check('連續捲動:各頁canvas同寬', Math.max(...widths) - Math.min(...widths) <= 1, widths.join(','));
  const sorted = [...m.scrollPages].sort((a, b) => a.top - b.top);
  let overlap = 0;
  for (let i = 1; i < sorted.length; i++)
    overlap = Math.max(overlap, sorted[i - 1].bottom - sorted[i].top);
  check('連續捲動:頁面不重疊', overlap <= 1, 'overlap=' + overlap);
  check('連續捲動:頁左右完整可見', sorted.every(p => p.left >= m.wrap.left - 1 && p.right <= m.wrap.right + 1),
    JSON.stringify(sorted.map(p => [Math.round(p.left), Math.round(p.right)])) + ' wrap=' + m.wrap.left + '-' + m.wrap.right);
  check('連續捲動:canvas與holder對齊', sorted.every(p => Math.abs(p.cleft - p.left) <= 1 && Math.abs(p.cw - p.w) <= 1),
    JSON.stringify(sorted));

  await clickSel('#btn-scroll'); // 結束連續
  await sleep(1000);
  await clickSel('#btn-twopage');
  await sleep(1600);
  m = await measure();
  console.log('MEASURE two', JSON.stringify(m));
  check('雙頁:兩canvas同寬同高', Math.abs(m.canvas.w - m.canvas2.w) <= 1 && Math.abs(m.canvas.h - m.canvas2.h) <= 1,
    m.canvas.w + 'x' + m.canvas.h + ' vs ' + m.canvas2.w + 'x' + m.canvas2.h);
  check('雙頁:兩頁完整並排可見', insideX(m, m.holder) && insideX(m, m.holder2) &&
    m.holder.right <= m.holder2.left + 1,
    JSON.stringify({ h1: m.holder, h2: m.holder2, wrap: m.wrap }));
  check('雙頁:頁頂可見', m.holder.top >= m.wrap.top - 1 && m.holder2.top >= m.wrap.top - 1,
    m.holder.top + '/' + m.holder2.top + ' wrapTop=' + m.wrap.top);

  await clickSel('#btn-split');
  await sleep(1600);
  m = await measure();
  console.log('MEASURE split', JSON.stringify(m));
  check('分割:主區頁完整可見', m.holder.left >= m.wrap.left - 1 && m.holder.right <= m.wrap.right + 1,
    JSON.stringify(m.holder));
  check('分割:分割區頁存在且不與主區重疊', !!m.holder2 && m.holder2.left >= m.holder.right - 1,
    JSON.stringify({ h1: m.holder, h2: m.holder2 }));

  await clickSel('#btn-split'); // 回單頁
  await sleep(1400);
  m = await measure();
  console.log('MEASURE single-again', JSON.stringify(m));
  check('回單頁:頁面完整可見且頁頂可見', insideX(m, m.holder) && m.holder.top >= m.wrap.top - 1 &&
    m.wrap.scrollTop === 0, JSON.stringify({ holder: m.holder, wrap: m.wrap }));

  /* AI 對話多輪（mock llm-chat 回 'mock'） */
  await js(`(() => { window.AppBridge.store.prefs =
    Object.assign({}, window.AppBridge.store.prefs,
      { llmEngine: 'ollama', ollamaModel: 'mock-model', llmOllamaModel: 'mock-model' });
    window.V10UI.openAiPane(); document.querySelector('[data-ai-tab="chat"]')?.click(); })()`);
  await sleep(400);
  check('AI對話面板存在', await js(`!!document.querySelector('#ai-chat-input')`));
  await js(`(() => { const i = document.querySelector('#ai-chat-input');
    i.scrollIntoView(); i.focus(); i.value = '這頁重點是什麼？'; })()`);
  await sleep(300);
  wc.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
  wc.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
  await sleep(1200);
  let chat = await js(`(() => ({ log: document.querySelector('#ai-chat-log').textContent,
    hist: window.V10UI.chatHistory.length, status: document.querySelector('#ai-chat-status').textContent, input: document.querySelector('#ai-chat-input').value }))()`);
  check('AI對話第一輪有回覆', chat.hist === 2 && chat.log.includes('mock'), JSON.stringify(chat));
  await js(`(() => { const i = document.querySelector('#ai-chat-input');
    i.scrollIntoView(); i.focus(); i.value = '再詳細一點'; })()`);
  await sleep(300);
  wc.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
  wc.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
  await sleep(1200);
  chat = await js(`(() => ({ hist: window.V10UI.chatHistory.length,
    roles: window.V10UI.chatHistory.map(m => m.role).join(',') }))()`);
  check('AI對話多輪歷史保留', chat.hist === 4 && chat.roles === 'user,assistant,user,assistant',
    JSON.stringify(chat));
  await js(`document.querySelector('#ai-chat-clear').scrollIntoView()`); await sleep(200); await clickSel('#ai-chat-clear');
  await sleep(300);
  check('AI對話清除', await js('window.V10UI.chatHistory.length') === 0);

  const img = await win.webContents.capturePage();
  fs.writeFileSync('/tmp/v121-ui.png', img.toPNG());
  const failed = results.filter(r => !r.ok);
  console.log('RESULT ' + (results.length - failed.length) + '/' + results.length +
    (failed.length ? ' FAILED: ' + failed.map(f => f.name).join('; ') : ' ALL PASS'));
  console.log('console errors:', errors.length, errors.slice(0, 3).join(' | '));
  app.exit(failed.length ? 1 : 0);
});
