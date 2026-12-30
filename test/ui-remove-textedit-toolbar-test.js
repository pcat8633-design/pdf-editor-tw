/* 移除編輯文字紅框浮動工具列（wang 2026-12-30：編輯時很礙事）。
   真實滑鼠流程：點編輯文字工具→點原文原地編輯（無 .te-toolbar）→
   打字→Esc 完成→選取工具點區塊→右側屬性面板改粗體/字級/透明背景；
   再編輯一次，點外面完成。樣式一律走屬性面板，不再有浮動工具列。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-remove-textedit-toolbar-test.js
   截圖：SHOT=/path/out.png xvfb-run -a npx electron --no-sandbox test/ui-remove-textedit-toolbar-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs'); const path = require('path');
const L = require('@cantoo/pdf-lib');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox'); app.disableHardwareAcceleration();
const FIXTURE = path.join(ROOT, '.tmp', 'remove-te-toolbar-fixture.pdf');
async function makeFixture() {
  fs.mkdirSync(path.dirname(FIXTURE), { recursive: true });
  const doc = await L.PDFDocument.create();
  const font = await doc.embedFont(L.StandardFonts.Helvetica);
  const p = doc.addPage([595, 842]);
  p.drawText('Original line for editing', { x: 60, y: 760, size: 14, font });
  fs.writeFileSync(FIXTURE, await doc.save());
}
let store = { prefs: {} };
ipcMain.handle('read-file-path', async (_e, p) => fs.existsSync(p)
  ? { name: 'fixture.pdf', path: p, bytes: new Uint8Array(fs.readFileSync(p)) } : null);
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
ipcMain.handle('llm-chat', async () => ({ text: '{}', backend: 'js' }));
ipcMain.handle('llm-test', async () => ({ ok: true, reply: '正常', backend: 'js' }));
ipcMain.handle('model-status', async () => ({ dir: '/tmp', inference: { running: false },
  llamaServer: { found: false }, ollama: { running: false, models: [] }, llamaRuntime: {} }));
ipcMain.handle('model-list', async () => ({ dir: '/tmp', recommended: [], models: [] }));
for (const ch of ['open-pdf', 'open-files', 'open-external', 'encrypt-pdf', 'sign-pdf',
  'clipboard-read', 'office-to-pdf', 'scanner-list', 'scanner-scan', 'verify-signatures',
  'tsa-request', 'open-app-folder', 'watch-folder-start', 'watch-folder-stop',
  'check-update', 'print-pdf', 'open-image', 'choose-folder', 'save-to-folder',
  'save-overwrite', 'url-to-pdf', 'html-to-pdf', 'email-document', 'web-search'])
  ipcMain.handle(ch, async () => null);
const results = [];
const check = (n, ok, d) => { results.push(ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };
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
  async function waitFor(c, t = 25000) { const t0 = Date.now();
    while (Date.now() - t0 < t) { try { if (await ev(c)) return true; } catch (e) {} await sleep(150); }
    return false; }
  const realClickAt = async (x, y) => {
    wc.sendInputEvent({ type: 'mouseMove', x, y }); await sleep(120);
    wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
    await sleep(150);
    wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    await sleep(400);
  };
  const realClickSel = async (sel) => {
    const pt = await ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});
      if(!e) return null; e.scrollIntoView({block:'center'});
      const r=e.getBoundingClientRect();
      return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)};})()`);
    if (!pt) return false;
    await realClickAt(pt.x, pt.y);
    return true;
  };
  const key = async (keyCode, modifiers) => {
    wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers: modifiers || [] });
    await sleep(80);
    wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers: modifiers || [] });
    await sleep(250);
  };
  try {
    check('載入', await waitFor('!!window.AppBridge && !!window.TextEdit'));
    await ev(`(async()=>{const f=await window.api.readFilePath(${JSON.stringify(FIXTURE)});
      await window.AppBridge.openDocument(f.name,f.bytes,f.path,false);})()`);
    check('文件開啟', await waitFor('window.AppBridge.pages.length===1'));
    await sleep(800);

    // 真實滑鼠：編輯文字工具 → 點原文
    check('真實滑鼠點編輯文字工具', await realClickSel('[data-tool="edittext"]'));
    await sleep(600);
    const textPt = await ev(`(()=>{const v=window.AppBridge.pdfToView(120,767);
      const r=document.getElementById('page-holder').getBoundingClientRect();
      return {x:Math.round(r.left+v[0]),y:Math.round(r.top+v[1])};})()`);
    await realClickAt(textPt.x, textPt.y);
    check('原地編輯開啟且無浮動工具列', await waitFor(
      `!!document.querySelector('.te-editor') && !document.querySelector('.te-toolbar')`),
      await ev(`'toolbar=' + !!document.querySelector('.te-toolbar')`));
    if (process.env.SHOT) {
      await sleep(300);
      const img = await win.webContents.capturePage();
      fs.mkdirSync(path.dirname(process.env.SHOT), { recursive: true });
      fs.writeFileSync(process.env.SHOT, img.toPNG());
      console.log('  screenshot', process.env.SHOT);
    }
    // 真實鍵盤打字 + Esc 完成
    wc.sendInputEvent({ type: 'char', keyCode: 'X' });
    await sleep(300);
    await key('Escape');
    check('Esc 完成編輯、文字寫入區塊', await ev(
      `!document.querySelector('.te-editor') &&
       window.AppBridge.pages[0].anns.some(a=>a.type==='textblock'&&a.text.includes('X'))`),
      await ev(`JSON.stringify(window.AppBridge.pages[0].anns.map(a=>a.text))`));

    // 真實滑鼠：選取工具 → 點區塊 → 右側屬性面板出現
    check('真實滑鼠點選取工具', await realClickSel('[data-tool="select"]'));
    const annPt = await ev(`(()=>{const a=window.AppBridge.pages[0].anns
        .find(x=>x.type==='textblock');
      const v=window.AppBridge.pdfToView(a.x+a.w/2,a.y+a.h/2);
      const r=document.getElementById('page-holder').getBoundingClientRect();
      return {x:Math.round(r.left+v[0]),y:Math.round(r.top+v[1])};})()`);
    await realClickAt(annPt.x, annPt.y);
    check('選取區塊後右側屬性面板有字型/字級/粗體/背景/邊框/對齊/行距/刪除',
      await waitFor(`!document.getElementById('props').hidden &&
        !!document.getElementById('prop-font') && !!document.getElementById('prop-size') &&
        !!document.getElementById('prop-bold') && !!document.getElementById('prop-color') &&
        !!document.getElementById('prop-bg') && !!document.getElementById('prop-bg-clear') &&
        !!document.getElementById('prop-border-on') && !!document.getElementById('prop-align') &&
        !!document.getElementById('prop-ls') && !!document.getElementById('prop-delete')`));

    // 真實滑鼠改樣式：粗體勾選、字級改 22、透明背景
    check('真實滑鼠勾粗體', await realClickSel('#prop-bold'));
    check('屬性面板粗體寫入', await ev(
      `window.AppBridge.pages[0].anns.find(a=>a.type==='textblock').bold===true`));
    check('真實滑鼠點字級欄位', await realClickSel('#prop-size'));
    await key('A', ['control']);
    wc.sendInputEvent({ type: 'char', keyCode: '2' });
    wc.sendInputEvent({ type: 'char', keyCode: '2' });
    await sleep(200);
    await key('Enter');
    check('屬性面板字級改 22 寫入', await ev(
      `window.AppBridge.pages[0].anns.find(a=>a.type==='textblock').size===22`),
      await ev(`String(window.AppBridge.pages[0].anns.find(a=>a.type==='textblock').size)`));
    check('真實滑鼠點透明背景', await realClickSel('#prop-bg-clear'));
    check('屬性面板透明背景寫入', await ev(
      `window.AppBridge.pages[0].anns.find(a=>a.type==='textblock').bg==='transparent'`));

    // 再編輯一次：點外面完成（不靠 Esc、不靠工具列 Done）
    check('真實滑鼠再點編輯文字工具', await realClickSel('[data-tool="edittext"]'));
    await sleep(500);
    const annPt2 = await ev(`(()=>{const a=window.AppBridge.pages[0].anns
        .find(x=>x.type==='textblock');
      const v=window.AppBridge.pdfToView(a.x+a.w/2,a.y+a.h/2);
      const r=document.getElementById('page-holder').getBoundingClientRect();
      return {x:Math.round(r.left+v[0]),y:Math.round(r.top+v[1])};})()`);
    await realClickAt(annPt2.x, annPt2.y);
    check('再編輯開啟仍無浮動工具列', await waitFor(
      `!!document.querySelector('.te-editor') && !document.querySelector('.te-toolbar')`));
    const outsidePt = await ev(`(()=>{const r=document.getElementById('page-holder')
        .getBoundingClientRect();
      const v=window.AppBridge.pdfToView(500,120);
      return {x:Math.round(r.left+v[0]),y:Math.round(r.top+v[1])};})()`);
    await realClickAt(outsidePt.x, outsidePt.y);
    check('點外面完成編輯', await waitFor(`!document.querySelector('.te-editor')`));
    check('console error 0', errs.length === 0, errs.join('; ').slice(0, 300));
  } catch (e) { check('例外', false, e.message + ' ' + e.stack); }
  const fail = results.filter(r => !r).length;
  console.log(fail ? `FAIL ${fail}/${results.length}` : `ALL PASS ${results.length}/${results.length}`);
  app.exit(fail ? 1 : 0);
});
