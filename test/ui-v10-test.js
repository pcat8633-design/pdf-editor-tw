/* UI v10 測試：AI 分頁入口、總結流程（mock LLM IPC + 串流 delta）、
   結果面板（複製/存註解）、隱私提示、引擎狀態列、偏好設定 AI 分類。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-v10-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const L = require('@cantoo/pdf-lib');

const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();

const FIXTURE = path.join(ROOT, '.tmp', 'v10-fixture.pdf');
async function makeFixture() {
  fs.mkdirSync(path.dirname(FIXTURE), { recursive: true });
  const doc = await L.PDFDocument.create();
  const page = doc.addPage([595, 842]);
  page.drawText('Quarterly Report Heading', { x: 60, y: 770, size: 20 });
  page.drawText('Revenue grew by twenty percent this quarter.', { x: 60, y: 730, size: 12 });
  page.drawText('The team shipped the new editor release on schedule.', { x: 60, y: 712, size: 12 });
  fs.writeFileSync(FIXTURE, await doc.save());
}

let store = { prefs: { llmEngine: 'ollama', llmOllamaModel: 'test-model' } };
let llmCalls = [];
ipcMain.handle('read-file-path', async (_e, p) => fs.existsSync(p)
  ? { name: path.basename(p), path: p, bytes: new Uint8Array(fs.readFileSync(p)) } : null);
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))));
ipcMain.handle('clipboard-write-text', async () => true);
ipcMain.handle('clipboard-write-image', async () => true);
ipcMain.handle('pending-open', async () => null);
ipcMain.handle('app-version', async () => '10.0.0-test');
ipcMain.handle('save-file', async (_e, bytes, name) => '/tmp/' + name);
ipcMain.handle('save-pdf', async (_e, bytes, name) => '/tmp/' + name);
ipcMain.handle('rust-engine', async () => null);
ipcMain.handle('llm-chat', async (e, req) => {
  llmCalls.push(req);
  const text = '主旨：季度報告。\n・營收成長百分之二十。';
  e.sender.send('llm-delta', { id: req.id, delta: text.slice(0, 6) });
  e.sender.send('llm-delta', { id: req.id, delta: text.slice(6) });
  return { text, backend: 'js' };
});
ipcMain.handle('llm-test', async () => ({ ok: true, reply: '正常', backend: 'js' }));
ipcMain.handle('model-status', async () => ({ dir: '/tmp/models',
  inference: { running: false }, llamaServer: { found: false },
  ollama: { running: false, url: 'http://localhost:11434', models: [] },
  llamaRuntime: {} }));
ipcMain.handle('model-list', async () => ({ dir: '/tmp/models', recommended: [], models: [] }));
for (const ch of ['open-pdf', 'open-files', 'open-external', 'encrypt-pdf', 'sign-pdf',
  'clipboard-read', 'office-to-pdf', 'scanner-list', 'scanner-scan', 'verify-signatures',
  'tsa-request', 'open-app-folder', 'watch-folder-start', 'watch-folder-stop',
  'check-update', 'print-pdf', 'open-image', 'choose-folder', 'save-to-folder',
  'save-overwrite', 'ocr-start', 'ocr-cancel', 'ocr-recognize', 'url-to-pdf', 'html-to-pdf',
  'email-document']) {
  ipcMain.handle(ch, async () => null);
}

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : ''));
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

app.whenReady().then(async () => {
  await makeFixture();
  const win = new BrowserWindow({
    width: 1500, height: 950, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'),
      contextIsolation: true, nodeIntegration: false }
  });
  const consoleErrors = [];
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 3) consoleErrors.push(message);
  });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  const wc = win.webContents;
  const ev = code => wc.executeJavaScript(code, true);
  async function waitFor(code, timeout = 15000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      try { if (await ev(code)) return true; } catch (e) { /* 重試 */ }
      await sleep(120);
    }
    return false;
  }
  const mouse = (type, x, y) =>
    wc.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 });
  async function clickSel(sel) {
    const c = await ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)});
      if (!el) return null; el.scrollIntoView({inline:'center',block:'nearest'});
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (!c) throw new Error('找不到元素 ' + sel);
    await sleep(120);
    mouse('mouseDown', c.x, c.y); await sleep(70); mouse('mouseUp', c.x, c.y);
    await sleep(420);
  }

  const pdfClient = (x, y) => ev(`(() => {
    const r = document.querySelector('#overlay').getBoundingClientRect();
    const v = window.AppBridge.pdfToView(${x}, ${y});
    return { x: r.left + v[0], y: r.top + v[1] };
  })()`);
  async function dragPts(a, b) {
    mouse('mouseDown', a.x, a.y);
    for (let i = 1; i <= 10; i++) {
      wc.sendInputEvent({ type: 'mouseMove', x: Math.round(a.x + (b.x - a.x) * i / 10),
        y: Math.round(a.y + (b.y - a.y) * i / 10), button: 'left', buttons: 1 });
      await sleep(25);
    }
    mouse('mouseUp', b.x, b.y);
    await sleep(300);
  }
  async function rightClickMenu(pt) {
    wc.sendInputEvent({ type: 'mouseDown', x: Math.round(pt.x), y: Math.round(pt.y), button: 'right', clickCount: 1 });
    await sleep(60);
    wc.sendInputEvent({ type: 'mouseUp', x: Math.round(pt.x), y: Math.round(pt.y), button: 'right', clickCount: 1 });
    await sleep(400);
    return ev(`(() => { const m = document.querySelector('.ux-menu'); return m ? m.textContent : ''; })()`);
  }
  async function clickMenuItem(label) {
    const pt = await ev(`(() => { const it = [...document.querySelectorAll('.ux-menu > div')]
      .find(i => i.textContent.trim() === 'LABEL');
      if (!it) return null; const r = it.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`.replace('LABEL', label));
    if (!pt) return false;
    mouse('mouseDown', pt.x, pt.y); await sleep(60); mouse('mouseUp', pt.x, pt.y);
    await sleep(400);
    return true;
  }

  try {
    check('AppBridge 載入', await waitFor('!!window.AppBridge && !!window.V10UI'));
    await ev(`(async () => {
      const f = await window.api.readFilePath(${JSON.stringify(FIXTURE)});
      await window.AppBridge.openDocument(f.name, f.bytes, f.path, false);
    })()`);
    check('文件開啟', await waitFor('window.AppBridge.pages.length === 1'));
    await sleep(600);

    check('AI 分頁存在', await ev(
      `!!document.querySelector('.tab[data-tab="ai"]') &&
       document.querySelector('.tab[data-tab="ai"]').textContent.includes('AI')`));
    await clickSel('.tab[data-tab="ai"]');
    check('點 AI 分頁切換面板', await ev(
      `document.querySelector('.panel.active').dataset.panel === 'ai'`));
    check('AI 面板有總結/翻譯/設定按鈕', await ev(
      `['v10SummarizeDoc','v10SummarizeRange','v10TranslateSelection',
        'v10TranslatePage','v10TranslateDoc','v10AiSettings','v10AiTest']
        .every(a => document.querySelector('.panel[data-panel="ai"] [data-act="' + a + '"]'))`));

    await clickSel('.panel[data-panel="ai"] [data-act="v10SummarizeDoc"]');
    check('總結結果進 AI 面板', await waitFor(
      `document.querySelector('#ai-result').value.includes('營收成長')`));
    check('AI 面板開啟且隱私提示（本機 Ollama）', await ev(
      `document.querySelector('#side-ai').classList.contains('active') &&
       document.querySelector('#ai-privacy').textContent.includes('不會外傳')`));
    check('LLM IPC 被呼叫且帶模型設定', llmCalls.length === 1 &&
      llmCalls[0].config.llmOllamaModel === 'test-model',
      JSON.stringify(llmCalls.map(c => c.config)));
    check('引擎狀態列顯示', await ev(
      `document.querySelector('#engine-label').textContent.includes('Electron')`));

    await clickSel('#ai-to-note');
    check('結果存成註解', await ev(
      `window.AppBridge.pages[0].anns.some(a => a.type === 'note' &&
        a.text.includes('營收成長'))`));

    await clickSel('.panel[data-panel="ai"] [data-act="v10AiTest"]');
    check('測試連線回報正常', await waitFor(
      `document.querySelector('#ai-progress').textContent.includes('連線正常')`));

    /* #48 右鍵選單翻譯：選取文字 -> 翻譯選取文字；無選取 -> 翻譯本頁 */
    await ev(`window.AppBridge.setTool('textsel')`);
    await dragPts(await pdfClient(60, 734), await pdfClient(330, 734));
    const selMenu = await rightClickMenu(await pdfClient(150, 734));
    check('#48 選取文字右鍵選單有翻譯選取文字', selMenu.includes('翻譯選取文字'), selMenu.slice(0, 80));
    const callsBeforeSel = llmCalls.length;
    check('#48 點翻譯選取文字觸發翻譯流程',
      await clickMenuItem('翻譯選取文字') &&
      await waitFor(`document.querySelector('#ai-progress').textContent.includes('完成：AI 翻譯（選取文字）')`) &&
      llmCalls.length > callsBeforeSel &&
      JSON.stringify(llmCalls[llmCalls.length - 1].messages || llmCalls[llmCalls.length - 1])
        .includes('Revenue grew'),
      'calls=' + llmCalls.length);
    await ev(`window.AppBridge.clearTextSelection && window.AppBridge.clearTextSelection()`);
    await sleep(200);
    const pageMenu = await rightClickMenu(await pdfClient(300, 400));
    check('#48 頁面右鍵選單有翻譯本頁', pageMenu.includes('翻譯本頁'), pageMenu.slice(0, 80));
    const callsBeforePage = llmCalls.length;
    check('#48 點翻譯本頁觸發翻譯流程',
      await clickMenuItem('翻譯本頁') &&
      await waitFor(`document.querySelector('#ai-progress').textContent.includes('完成：AI 翻譯（第 1 頁）')`) &&
      llmCalls.length > callsBeforePage,
      'calls=' + llmCalls.length);

    /* #49 對話回覆語言與翻譯目標語言分開；翻譯結果框高度減半 */
    check('翻譯結果框高度減半（rows 18→9）', await ev(
      `document.querySelector('#ai-result').rows === 9`));
    await ev(`(() => { const s = document.querySelector('#ai-lang');
      s.value = 'vi'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await sleep(300);
    check('#49 翻譯目標語言改越南文不影響回覆語言（預設繁中）', await ev(
      `document.querySelector('#ai-lang').value === 'vi' &&
       document.querySelector('#ai-chat-lang').value === 'zh-TW'`));
    await ev(`document.querySelector('[data-ai-tab="chat"]')?.click()`);
    await sleep(300);
    await ev(`(() => { document.querySelector('#ai-chat-input').value = '這頁重點是什麼？'; })()`);
    const callsBeforeChat = llmCalls.length;
    await clickSel('#ai-chat-send');
    check('#49 對話 system prompt 用繁體中文（非翻譯目標語言）',
      await waitFor(`document.querySelector('#ai-chat-status').textContent.includes('完成')`) &&
      llmCalls.length > callsBeforeChat &&
      llmCalls[llmCalls.length - 1].messages[0].role === 'system' &&
      llmCalls[llmCalls.length - 1].messages[0].content.includes('繁體中文') &&
      !llmCalls[llmCalls.length - 1].messages[0].content.includes('越南文'),
      llmCalls.length > callsBeforeChat
        ? llmCalls[llmCalls.length - 1].messages[0].content.slice(0, 40) : 'no call');
    await ev(`(() => { const s = document.querySelector('#ai-chat-lang');
      s.value = 'ja'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await sleep(300);
    check('#49 回覆語言改日文不影響翻譯目標語言', await ev(
      `document.querySelector('#ai-chat-lang').value === 'ja' &&
       document.querySelector('#ai-lang').value === 'vi'`));
    await ev(`(() => { document.querySelector('#ai-chat-input').value = 'もう一度要約して'; })()`);
    const callsBeforeChat2 = llmCalls.length;
    await clickSel('#ai-chat-send');
    check('#49 對話改用日文回覆',
      await waitFor(`document.querySelector('#ai-chat-status').textContent.includes('完成')`) &&
      llmCalls.length > callsBeforeChat2 &&
      llmCalls[llmCalls.length - 1].messages[0].content.includes('日文'),
      'calls=' + llmCalls.length);

    /* 偏好設定 AI 分類 */
    await ev(`window.AppBridge.actions.prefs(); true`); /* 不 await：偏好對話框等使用者關閉 */
    await sleep(500);
    check('偏好設定有 AI / LLM 分類', await ev(
      `!!document.querySelector('.v8-pref-cat[data-cat="ai"]')`));
    await clickSel('.v8-pref-cat[data-cat="ai"]');
    check('AI 設定欄位（金鑰為 password）', await ev(
      `document.querySelector('#pref-llmApiKey')?.type === 'password' &&
       !!document.querySelector('#pref-llmOllamaUrl') &&
       !!document.querySelector('#pref-llmEngine')`));
    check('#38 AI 對話面板無模型管理入口（只留狀態）', await ev(
      `!document.querySelector('#ai-pane-body #mm-open-btn') &&
       ![...document.querySelectorAll('#ai-pane-body button')]
         .some(b => b.textContent.includes('模型管理')) &&
       !!document.querySelector('#ai-pane-body #mm-pane-status')`));
    check('#38 AI 設定內有模型管理入口', await ev(
      `!!document.querySelector('.v8-pref-page[data-page="ai"] #mm-open-btn')`));
    await clickSel('.v8-pref-page[data-page="ai"] #mm-open-btn');
    check('#38 設定內點模型管理開啟面板（偏好先儲存關閉）', await waitFor(
      `document.querySelector('#mm-back') && !document.querySelector('#mm-back').hidden &&
       document.querySelector('#modal-back').hidden &&
       document.querySelector('#mm-panel').textContent.includes('本機模型管理')`));
    await clickSel('#mm-close');

    check('無 console 錯誤', consoleErrors.length === 0, consoleErrors.join(' | '));
  } catch (e) {
    check('測試執行完成', false, e.message);
  }
  const failed = results.filter(r => !r.ok);
  console.log('\nUI v10: ' + (results.length - failed.length) + '/' + results.length + ' 通過');
  app.exit(failed.length ? 1 : 0);
});
