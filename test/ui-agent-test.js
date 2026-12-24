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
  const font = await doc.embedFont(L.StandardFonts.Helvetica);
  page.drawText('Warning: warranty terms apply here', { x: 60, y: 700, size: 14, font });
  doc.addPage([595,842]).drawText('Second page content', { x: 60, y: 700, size: 14, font });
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
  return { text: JSON.stringify({summary:'標記與書籤',actions:[
    {action:'add_highlight',query:'warranty'},
    {action:'add_bookmark',page:2,title:'第二頁'},
    {action:'add_note',page:1,text:'待確認'}]}), backend: 'js' }; });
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
    check('載入', await waitFor('!!window.AppBridge && !!window.AgentUI'));
    await ev(`(async()=>{const f=await window.api.readFilePath(${JSON.stringify(FIXTURE)});
      await window.AppBridge.openDocument(f.name,f.bytes,f.path,false);})()`);
    check('文件開啟', await waitFor('window.AppBridge.pages.length===2'));
    await sleep(500);
    await ev(`window.AppBridge.actions.aiAgent();
      document.querySelector('#ai-agent-input').value='標記 warranty 加書籤便箋';`);
    await ev(`document.querySelector('#ai-agent-plan').click()`);
    check('預覽 3 項', await waitFor(
      `document.querySelectorAll('.ai-agent-pick').length===3`));
    check('書籤預覽名稱頁數階層', await ev(
      `document.querySelector('.ai-bm-title').value==='第二頁' &&
       document.querySelector('.ai-bm-page').value==='2' &&
       document.querySelector('.ai-bm-depth').value==='0' &&
       document.querySelector('#ai-agent-preview').textContent.includes('階層')`));
    await ev(`document.querySelectorAll('.ai-agent-pick')[2].checked=false;
      document.querySelector('#ai-agent-run').click()`);
    check('執行完成', await waitFor(
      `document.querySelector('#ai-agent-status').textContent.includes('完成 2 項')`));
    check('螢光已加', await ev(
      `window.AppBridge.pages[0].anns.some(a=>a.type==='highlight')`));
    check('書籤已加', await ev(
      `(window.AppBridge.extras.bookmarks||[]).some(b=>b.title==='第二頁'&&b.page===1)`));
    check('未勾選便箋未加', await ev(
      `!window.AppBridge.pages[0].anns.some(a=>a.type==='note')`));
    await ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true}))`);
    await sleep(400);
    check('一次 undo 整批復原', await ev(
      `!window.AppBridge.pages[0].anns.some(a=>a.type==='highlight') &&
       !(window.AppBridge.extras.bookmarks||[]).some(b=>b.title==='第二頁')`));
    await ev(`window.AgentUI.setPlan({summary:'',actions:[
      {action:'add_note',page:1,text:'x'},
      {action:'add_highlight',query:'不存在的詞xyz'}]});
      document.querySelector('#ai-agent-run').click()`);
    check('失敗 rollback', await waitFor(
      `document.querySelector('#ai-agent-status').textContent.includes('已回復')`));
    check('rollback 無殘留便箋', await ev(
      `!window.AppBridge.pages[0].anns.some(a=>a.type==='note')`));
    /* #88 書籤階層預覽：跳級正規化、縮排、預覽改名/改頁/改階層後執行 */
    await ev(`window.AgentUI.setPlan({summary:'',actions:[
      {action:'add_bookmark',page:1,title:'第一章',depth:3},
      {action:'add_bookmark',page:1,title:'1.1 範圍',depth:4},
      {action:'add_bookmark',page:2,title:'第二章',depth:0}]})`);
    check('書籤階層預覽縮排與正規化', await ev(
      `[...document.querySelectorAll('.ai-bm-depth')].map(s=>s.value).join()==='0,1,0' &&
       parseFloat(document.querySelectorAll('.ai-bm-row')[1].style.marginLeft)>0`));
    await ev(`document.querySelectorAll('.ai-bm-title')[1].value='1.1 適用範圍';
      document.querySelectorAll('.ai-bm-page')[1].value='2';
      document.querySelector('#ai-agent-run').click()`);
    check('書籤預覽修改後執行', await waitFor(
      `document.querySelector('#ai-agent-status').textContent.includes('完成 3 項')`));
    check('書籤名稱頁數階層一致', await ev(
      `(window.AppBridge.extras.bookmarks||[]).map(b=>b.title+':'+(b.page+1)+':'+b.depth).join('|')
       ==='第一章:1:0|1.1 適用範圍:2:1|第二章:2:0'`),
      await ev(`JSON.stringify(window.AppBridge.extras.bookmarks)`));
    check('console error 0', errs.length === 0, errs.join('; ').slice(0,200));
  } catch (e) { check('例外', false, e.message); }
  const fail = results.filter(r => !r).length;
  console.log(fail ? `FAIL ${fail}/${results.length}` : `ALL PASS ${results.length}/${results.length}`);
  app.exit(fail ? 1 : 0);
});
