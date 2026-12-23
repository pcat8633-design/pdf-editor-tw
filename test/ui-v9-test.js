/* UI v9 測試：模擬真實滑鼠/鍵盤操作校對工具、自由螢光、混色屬性、
   寄送 Email、ICC、自訂快捷鍵、順序/標籤/3D/拼字窗格。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-v9-test.js
   環境變數：UI_DPR=1.5；V9_SCREENSHOT=1 另存截圖。 */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const L = require('@cantoo/pdf-lib');
const V9 = require('../src/v9-core.js');

const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();
if (process.env.UI_DPR) app.commandLine.appendSwitch('force-device-scale-factor', process.env.UI_DPR);

const FIXTURE = '/tmp/v9-fixture.pdf';
async function makeFixture() {
  const doc = await L.PDFDocument.create();
  const page = doc.addPage([595, 842]);
  page.drawText('Proofing Test Heading', { x: 60, y: 770, size: 20 });
  page.drawText('The quick brown fox will recieve teh package today.', { x: 60, y: 730, size: 12 });
  page.drawText('Second line of body text for reading order checks.', { x: 60, y: 712, size: 12 });
  page.drawRectangle({ x: 60, y: 560, width: 160, height: 90, color: L.rgb(0.2, 0.4, 0.9) });
  await doc.attach(new Uint8Array([1, 2, 3]), 'engine.stl', { description: '3D model' });
  const annot = doc.context.obj({
    Type: 'Annot', Subtype: '3D', Rect: [300, 560, 460, 650],
    NM: L.PDFHexString.fromText('EngineModel')
  });
  page.node.set(L.PDFName.of('Annots'),
    doc.context.obj([doc.context.register(annot)]));
  fs.writeFileSync(FIXTURE, await doc.save());
}

let store = {};
let emailCalls = [];
ipcMain.handle('read-file-path', async (_e, p) => fs.existsSync(p)
  ? { name: path.basename(p), path: p, bytes: new Uint8Array(fs.readFileSync(p)) } : null);
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))));
ipcMain.handle('clipboard-write-text', async () => true);
ipcMain.handle('clipboard-write-image', async () => true);
ipcMain.handle('pending-open', async () => null);
ipcMain.handle('app-version', async () => '9.0.0-test');
ipcMain.handle('save-file', async (_e, bytes, name) => '/tmp/' + name);
ipcMain.handle('save-pdf', async (_e, bytes, name) => '/tmp/' + name);
ipcMain.handle('email-document', async (_e, opts) => {
  emailCalls.push({ name: opts.name, mailto: opts.mailto, size: (opts.bytes || []).length });
  return '/tmp/pdf-editor-tw-email/' + opts.name;
});
ipcMain.handle('rust-engine', async () => null);
for (const ch of ['open-pdf', 'open-files', 'open-external', 'encrypt-pdf', 'sign-pdf',
  'clipboard-read', 'office-to-pdf', 'scanner-list', 'scanner-scan', 'verify-signatures',
  'tsa-request', 'open-app-folder', 'watch-folder-start', 'watch-folder-stop',
  'check-update', 'print-pdf', 'open-image', 'choose-folder', 'save-to-folder',
  'save-overwrite', 'ocr-start', 'ocr-cancel', 'ocr-recognize', 'url-to-pdf', 'html-to-pdf']) {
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
  const shot = process.env.V9_SCREENSHOT === '1';
  const win = new BrowserWindow({
    width: shot ? 1920 : 1500, height: shot ? 1080 : 950, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true, nodeIntegration: false }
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
  const mouse = (type, x, y, extra = {}) =>
    wc.sendInputEvent(Object.assign({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 }, extra));
  async function click(x, y) {
    mouse('mouseDown', x, y); await sleep(70); mouse('mouseUp', x, y); await sleep(380);
  }
  async function clickSel(sel) {
    const c = await ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)});
      if (!el) return null; el.scrollIntoView({inline:'center',block:'nearest'});
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (!c) throw new Error('找不到元素 ' + sel);
    await sleep(120);
    const c2 = await ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)});
      const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await click(c2.x, c2.y);
  }
  async function dragOnPage(fx0, fy0, fx1, fy1) {
    const r = await ev(`(() => { const el = document.querySelector('#overlay');
      const b = el.getBoundingClientRect();
      return { left: b.left, top: b.top, w: b.width, h: b.height }; })()`);
    const x0 = r.left + r.w * fx0, y0 = r.top + r.h * fy0;
    const x1 = r.left + r.w * fx1, y1 = r.top + r.h * fy1;
    mouse('mouseDown', x0, y0); await sleep(90);
    for (let i = 1; i <= 6; i++) {
      mouse('mouseMove', x0 + (x1 - x0) * i / 6, y0 + (y1 - y0) * i / 6);
      await sleep(45);
    }
    mouse('mouseUp', x1, y1); await sleep(450);
  }
  async function typeText(text) {
    for (const ch of text) { wc.sendInputEvent({ type: 'char', keyCode: ch }); await sleep(15); }
    await sleep(150);
  }

  try {
    check('AppBridge/V9Core/V9UI 載入',
      await waitFor('!!window.AppBridge && !!window.V9Core && !!window.V9UI'));
    await ev(`(async () => {
      const f = await window.api.readFilePath(${JSON.stringify(FIXTURE)});
      await window.AppBridge.openDocument(f.name, f.bytes, f.path, false);
    })()`);
    check('開啟測試檔', await waitFor('window.AppBridge.pages.length === 1'));
    await sleep(700);

    /* ---- 自由螢光：註解分頁工具拖曳塗抹 ---- */
    await clickSel('.tab[data-tab="comment"]');
    check('校對工具群組存在', await ev(
      `!!document.querySelector('[data-tool="proofInsert"]') &&
       !!document.querySelector('[data-tool="freehighlight"]')`));
    await clickSel('[data-tool="freehighlight"]');
    await dragOnPage(0.15, 0.30, 0.55, 0.34);
    check('自由螢光拖曳建立', await waitFor(
      `window.AppBridge.pages[0].anns.some(a => a.type === 'freehighlight' && a.points.length >= 2)`));
    check('自由螢光預設 Multiply 混色', await ev(
      `window.AppBridge.pages[0].anns.find(a => a.type === 'freehighlight').blendMode === 'Multiply'`));

    /* ---- 混色模式屬性面板 ---- */
    check('屬性面板有混色選單', await waitFor(`!!document.querySelector('#prop-blend')`));
    await ev(`document.querySelector('#prop-blend').value = 'Screen'`);
    await clickSel('#prop-apply');
    check('混色改 Screen 套用', await ev(
      `window.AppBridge.pages[0].anns.find(a => a.type === 'freehighlight').blendMode === 'Screen'`));

    /* ---- 校對工具：插入 + 刪除 ---- */
    await clickSel('[data-tool="proofInsert"]');
    await dragOnPage(0.30, 0.16, 0.30, 0.16);
    check('校對插入對話框', await waitFor(`!!document.querySelector('#v9-proof-text')`));
    await clickSel('#v9-proof-text');
    await typeText('InsertedWord');
    await clickSel('#modal-ok');
    check('校對插入標記建立', await waitFor(
      `window.AppBridge.pages[0].anns.some(a => a.type === 'proof' && a.proofType === 'insert')`));
    await clickSel('[data-tool="proofDelete"]');
    await dragOnPage(0.12, 0.15, 0.40, 0.18);
    check('校對刪除標記建立', await waitFor(
      `window.AppBridge.pages[0].anns.some(a => a.type === 'proof' && a.proofType === 'delete')`));

    /* ---- 拼字窗格 ---- */
    await clickSel('.tab[data-tab="review"]');
    await clickSel('[data-act="v9SpellPane"]');
    check('拼字窗格列出 recieve', await waitFor(
      `document.querySelector('#spell-pane-body').textContent.includes('recieve')`, 20000));
    /* ---- 順序窗格 ---- */
    await clickSel('[data-act="v9OrderPane"]');
    check('順序窗格列出區塊', await waitFor(
      `document.querySelectorAll('#order-pane-body [data-order]').length >= 1`, 20000));
    await clickSel('#v9-order-apply');
    check('標籤樹排定寫入', await waitFor(
      `!!(window.AppBridge.extras.tags && window.AppBridge.extras.tags.pagesBlocks.length)`));
    /* ---- 標籤窗格 ---- */
    await clickSel('[data-act="v9TagsPane"]');
    check('標籤窗格顯示', await waitFor(
      `document.querySelector('#tags-pane-body').textContent.includes('標籤')`, 20000));
    /* ---- 3D 窗格 ---- */
    await clickSel('[data-act="v9Model3dPane"]');
    check('3D 窗格列出模型', await waitFor(
      `document.querySelector('#model3d-pane-body').textContent.includes('STL') ||
       document.querySelector('#model3d-pane-body').textContent.includes('EngineModel')`, 20000));

    /* ---- ICC 色彩管理 ---- */
    await clickSel('.tab[data-tab="convert"]');
    await clickSel('[data-act="v9Icc"]');
    check('ICC 對話框開啟', await waitFor(`!!document.querySelector('#v9-icc-source')`));
    await clickSel('#modal-ok');
    check('ICC 排定嵌入', await waitFor(
      `!!(window.AppBridge.extras.icc && window.AppBridge.extras.icc.bytes.length > 100)`));

    /* ---- 存檔重開驗混色/ICC/標籤 ---- */
    const outB64 = await ev(`(async () => {
      const bytes = await window.AppBridge.buildOutput();
      let bin = '';
      const u8 = new Uint8Array(bytes);
      for (let i = 0; i < u8.length; i += 8192)
        bin += String.fromCharCode.apply(null, u8.subarray(i, i + 8192));
      return btoa(bin);
    })()`);
    const outBytes = Buffer.from(outB64, 'base64');
    ok: {
      check('存檔含 /Screen 混色', outBytes.toString('latin1').includes('/Screen'));
      const reopened = await L.PDFDocument.load(outBytes);
      check('存檔重開 ICC 輸出意圖', V9.readOutputIntents(reopened, L).length === 1);
      const tree = V9.readStructTree(reopened, L);
      check('存檔重開標籤樹', !!tree && JSON.stringify(tree).includes('Document'));
    }

    /* ---- 自訂快捷鍵：改綁 + 衝突 + 持久化 + 生效 ---- */
    await clickSel('.tab[data-tab="help"]');
    await clickSel('[data-act="v9Shortcuts"]');
    check('快捷鍵對話框開啟', await waitFor(`!!document.querySelector('#v9-sc-save')`));
    await clickSel('#v9-sc-emailDoc');
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'M', modifiers: ['control', 'shift'] });
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'M', modifiers: ['control', 'shift'] });
    await sleep(300);
    check('組合鍵擷取 Ctrl+Shift+M',
      await ev(`document.querySelector('#v9-sc-emailDoc').value`) === 'Ctrl+Shift+M');
    await clickSel('#modal-ok');
    check('快捷鍵持久化', await waitFor(
      `!!(window.AppBridge.store.shortcuts && window.AppBridge.store.shortcuts.emailDoc === 'Ctrl+Shift+M')`));
    check('store 收到快捷鍵', store.shortcuts && store.shortcuts.emailDoc === 'Ctrl+Shift+M',
      JSON.stringify(store.shortcuts));

    /* ---- 寄送 Email（用新快捷鍵觸發） ---- */
    await ev(`document.body.focus()`);
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'M', modifiers: ['control', 'shift'] });
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'M', modifiers: ['control', 'shift'] });
    check('新快捷鍵開啟 Email 對話框', await waitFor(
      `!!document.querySelector('#v9-mail-to')`, 10000));
    await clickSel('#v9-mail-to');
    await typeText('wang@example.com');
    await clickSel('#modal-ok');
    await sleep(900);
    check('Email IPC 收到附件與 mailto', emailCalls.length === 1 &&
      emailCalls[0].mailto.includes('wang@example.com') && emailCalls[0].size > 1000,
      JSON.stringify(emailCalls));

    if (shot) {
      await clickSel('.tab[data-tab="comment"]');
      await sleep(400);
      const img = await win.webContents.capturePage();
      fs.writeFileSync(path.join(ROOT, 'v9-ui-screenshot.png'), img.toPNG());
      console.log('screenshot saved');
    }
    check('console 無錯誤', consoleErrors.length === 0, consoleErrors.join(' | '));
  } catch (e) {
    check('測試流程例外', false, e.message + '\n' + e.stack);
  }

  const failed = results.filter(r => !r.ok);
  console.log('\nui-v9-test: ' + (results.length - failed.length) + '/' + results.length + ' passed');
  app.exit(failed.length ? 1 : 0);
});
