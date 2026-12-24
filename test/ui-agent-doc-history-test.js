/* AI Agent/對話歷史依文件分開（wang：跨文件混在一起）。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-agent-doc-history-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs'); const path = require('path');
const L = require('@cantoo/pdf-lib');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox'); app.disableHardwareAcceleration();
async function fixture(name, title) {
  const fp = path.join(ROOT, '.tmp', name);
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  const doc = await L.PDFDocument.create();
  const font = await doc.embedFont(L.StandardFonts.Helvetica);
  const p = doc.addPage([595, 842]);
  p.drawText(title, { x: 60, y: 760, size: 20, font });
  p.drawText('Warning content for ' + title, { x: 60, y: 700, size: 13, font });
  fs.writeFileSync(fp, await doc.save());
  return fp;
}
let store = { prefs: { llmEngine: 'ollama', llmOllamaModel: 'test-model' } };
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
ipcMain.handle('llm-chat', async (_e, req) => {
  const user = req.messages[req.messages.length - 1].content;
  if (/動作|JSON|actions/.test(req.messages[0].content) || user.includes('螢光'))
    return { text: JSON.stringify({ summary: '標記警告',
      actions: [{ action: 'add_highlight', query: 'Warning' }] }), backend: 'js' };
  return { text: '回覆：' + user.slice(-30), backend: 'js' };
});
ipcMain.handle('llm-test', async () => ({ ok: true, reply: '正常', backend: 'js' }));
ipcMain.handle('model-status', async () => ({ dir: '/tmp', inference: { running: false },
  llamaServer: { found: false }, ollama: { running: false, models: [] }, llamaRuntime: {} }));
ipcMain.handle('model-list', async () => ({ dir: '/tmp', recommended: [], models: [] }));
for (const ch of ['open-pdf','open-files','open-external','encrypt-pdf','sign-pdf',
  'clipboard-read','office-to-pdf','scanner-list','scanner-scan','verify-signatures',
  'tsa-request','open-app-folder','watch-folder-start','watch-folder-stop',
  'check-update','print-pdf','open-image','choose-folder','save-to-folder',
  'save-overwrite','url-to-pdf','html-to-pdf','email-document','web-search'])
  ipcMain.handle(ch, async () => null);
const results = [];
const check = (n, ok, d) => { results.push(ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
app.whenReady().then(async () => {
  const fa = await fixture('doc-a.pdf', 'Alpha Manual');
  const fb = await fixture('doc-b.pdf', 'Beta Manual');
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
    check('載入', await waitFor('!!window.AppBridge && !!window.AgentUI'));
    await ev(`(async()=>{const f=await window.api.readFilePath(${JSON.stringify(fa)});
      await window.AppBridge.openDocument(f.name,f.bytes,f.path,false);})()`);
    await waitFor('window.AppBridge.pages.length===1');
    await sleep(500);
    check('標示目前文件 A', await ev(
      `document.querySelector('#ai-agent-doc').textContent.includes('doc-a.pdf') &&
       document.querySelector('#ai-chat-doc').textContent.includes('doc-a.pdf')`),
      await ev(`document.querySelector('#ai-agent-doc').textContent`));
    // A：對話 + Agent 計畫
    await ev(`document.querySelector('#ai-chat-input').value='Alpha 的問題';
      document.querySelector('#ai-chat-send').click()`);
    check('A 對話完成', await waitFor(
      `document.querySelector('#ai-chat-log').textContent.includes('Alpha')`));
    await ev(`document.querySelector('#ai-agent-input').value='把 Warning 螢光標記';
      document.querySelector('#ai-agent-plan').click()`);
    check('A 計畫預覽', await waitFor(
      `document.querySelectorAll('.ai-agent-pick').length===1`),
      await ev(`document.querySelector('#ai-agent-status').textContent`));
    // 開 B（新分頁）
    await ev(`(async()=>{const f=await window.api.readFilePath(${JSON.stringify(fb)});
      await window.AppBridge.openDocument(f.name,f.bytes,f.path,true);})()`);
    await sleep(800);
    check('標示目前文件 B', await ev(
      `document.querySelector('#ai-agent-doc').textContent.includes('doc-b.pdf')`));
    check('B 歷史空白不混 A', await ev(
      `!document.querySelector('#ai-chat-log').textContent.includes('Alpha') &&
       document.querySelectorAll('.ai-agent-pick').length===0 &&
       document.querySelector('#ai-agent-input').value===''`),
      await ev(`document.querySelector('#ai-chat-log').textContent.slice(0,80)`));
    await ev(`document.querySelector('#ai-chat-input').value='Beta 的問題';
      document.querySelector('#ai-chat-send').click()`);
    check('B 對話完成', await waitFor(
      `document.querySelector('#ai-chat-log').textContent.includes('Beta')`));
    // 切回 A
    await ev(`window.AppBridge.switchDoc(0)`);
    await sleep(600);
    check('切回 A 歷史還原', await ev(
      `document.querySelector('#ai-chat-log').textContent.includes('Alpha') &&
       !document.querySelector('#ai-chat-log').textContent.includes('Beta') &&
       document.querySelectorAll('.ai-agent-pick').length===1 &&
       document.querySelector('#ai-agent-doc').textContent.includes('doc-a.pdf')`),
      await ev(`document.querySelector('#ai-chat-log').textContent.slice(0,120)`));
    // 再切 B
    await ev(`window.AppBridge.switchDoc(1)`);
    await sleep(600);
    check('切回 B 歷史還原', await ev(
      `document.querySelector('#ai-chat-log').textContent.includes('Beta') &&
       !document.querySelector('#ai-chat-log').textContent.includes('Alpha') &&
       document.querySelector('#ai-chat-doc').textContent.includes('doc-b.pdf')`));
    check('console error 0', errs.length === 0, errs.join('; ').slice(0, 200));
  } catch (e) { check('例外', false, e.message); }
  const fail = results.filter(r => !r).length;
  console.log(fail ? `FAIL ${fail}/${results.length}` : `ALL PASS ${results.length}/${results.length}`);
  app.exit(fail ? 1 : 0);
});
