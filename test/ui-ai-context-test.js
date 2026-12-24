/* #72 AI 上下文：掃描件（無文字層）對話自動 OCR 帶入，不可空白送出。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-ai-context-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs'); const path = require('path');
const L = require('@cantoo/pdf-lib');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox'); app.disableHardwareAcceleration();
const FIXTURE = path.join(ROOT, '.tmp', 'ai-scan-fixture.pdf');
async function makeFixture() {
  fs.mkdirSync(path.dirname(FIXTURE), { recursive: true });
  const doc = await L.PDFDocument.create();
  const page = doc.addPage([595, 842]); // 只有圖形、無文字層 = 掃描件
  page.drawRectangle({ x: 60, y: 600, width: 400, height: 160,
    color: L.rgb(0.9, 0.9, 0.9) });
  fs.writeFileSync(FIXTURE, await doc.save());
}
let store = { prefs: { llmEngine: 'ollama', llmOllamaModel: 'test-model' } };
let llmCalls = [], ocrCalls = 0;
ipcMain.handle('read-file-path', async (_e, p) => fs.existsSync(p)
  ? { name: 'Commercial-Invoice.pdf', path: p, bytes: new Uint8Array(fs.readFileSync(p)) } : null);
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
ipcMain.handle('ocr-recognize', async () => { ocrCalls++;
  return { text: 'Commercial Invoice\nInvoice Number 12345\nTotal USD 2417.27', words: [] }; });
ipcMain.handle('llm-chat', async (_e, req) => { llmCalls.push(req);
  return { text: '這是一份商業發票，總額 USD 2417.27。', backend: 'js' }; });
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
const check = (n, ok, d) => { results.push(ok); console.log((ok?'PASS ':'FAIL ')+n+(d?' — '+d:'')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
app.whenReady().then(async () => {
  await makeFixture();
  const win = new BrowserWindow({ width: 1500, height: 950, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'),
      contextIsolation: true, nodeIntegration: false } });
  const errs = [];
  win.webContents.on('console-message', (_e, lv, m) => { if (lv >= 3) errs.push(m); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  const wc = win.webContents, ev = c => wc.executeJavaScript(c, true);
  async function waitFor(c, t = 20000) { const t0 = Date.now();
    while (Date.now() - t0 < t) { try { if (await ev(c)) return true; } catch(e){} await sleep(150); }
    return false; }
  try {
    check('載入', await waitFor('!!window.AppBridge && !!window.V10UI'));
    await ev(`(async()=>{const f=await window.api.readFilePath(${JSON.stringify(FIXTURE)});
      await window.AppBridge.openDocument(f.name,f.bytes,f.path,false);})()`);
    check('掃描件開啟', await waitFor('window.AppBridge.pages.length===1'));
    await sleep(500);
    await ev(`window.V10UI.openAiPane();
      document.querySelector('#ai-chat-scope').value='doc';
      document.querySelector('#ai-chat-ctx').checked=true;
      document.querySelector('#ai-chat-input').value='這一份是什麼資料';`);
    await ev(`document.querySelector('#ai-chat-send').click()`);
    check('對話完成', await waitFor(
      `document.querySelector('#ai-chat-status').textContent.includes('完成')`));
    check('自動 OCR 被呼叫', ocrCalls >= 1, 'ocrCalls=' + ocrCalls);
    const sys = llmCalls.length ? llmCalls[llmCalls.length-1].messages[0].content : '';
    check('上下文帶入 OCR 文字', sys.includes('Commercial Invoice') && sys.includes('2417.27'));
    check('上下文帶文件名稱', sys.includes('Commercial-Invoice.pdf'));
    check('system 指示不要要求再提供文件', sys.includes('不要要求使用者再提供文件'));
    check('OCR 快取回 extras', await ev(
      `(window.AppBridge.extras.ocrText[0]||'').includes('Commercial Invoice')`));
    check('狀態提示自動 OCR', await ev(
      `document.querySelector('#ai-chat-log').textContent.includes('商業發票')`));
    check('console error 0', errs.length === 0, errs.join('; ').slice(0,200));
  } catch (e) { check('例外', false, e.message); }
  const fail = results.filter(r => !r).length;
  console.log(fail ? `FAIL ${fail}/${results.length}` : `ALL PASS ${results.length}/${results.length}`);
  app.exit(fail ? 1 : 0);
});
