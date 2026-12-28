/* UI v8 測試：模擬真實滑鼠/鍵盤操作偏好設定中心、動作編輯器、
   內容物件樹向量形狀編輯、多文件搜尋、覆寫儲存、條碼欄位。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-v8-test.js
   環境變數：UI_DPR=1.25/1.5；V8_SCREENSHOT=1 另存 1920x1080 截圖。 */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const L = require('@cantoo/pdf-lib');

const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();
if (process.env.UI_DPR) app.commandLine.appendSwitch('force-device-scale-factor', process.env.UI_DPR);

/* 測試檔：向量線 + 矩形 + 文字 */
const FIXTURE = '/tmp/v8-fixture.pdf';
const FIXTURE2 = '/tmp/v8-fixture2.pdf';
async function makeFixture(p, label) {
  const doc = await L.PDFDocument.create();
  const page = doc.addPage([595, 842]);
  page.drawLine({ start: { x: 100, y: 700 }, end: { x: 300, y: 700 },
    thickness: 2, color: L.rgb(1, 0, 0) });
  page.drawRectangle({ x: 50, y: 500, width: 80, height: 60, color: L.rgb(0, 0, 1) });
  page.drawText(label + ' VectorTest Skydio', { x: 72, y: 760, size: 14 });
  fs.writeFileSync(p, await doc.save());
}

let store = {};
let savedFiles = [];
let openQueue = [];
ipcMain.handle('read-file-path', async (_e, p) => fs.existsSync(p)
  ? { name: path.basename(p), path: p, bytes: new Uint8Array(fs.readFileSync(p)) } : null);
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('clipboard-write-text', async () => true);
ipcMain.handle('clipboard-write-image', async () => true);
ipcMain.handle('pending-open', async () => null);
ipcMain.handle('app-version', async () => '8.0.0-test');
ipcMain.handle('save-file', async (_e, bytes, name) => { savedFiles.push({ name, bytes: Buffer.from(bytes) }); return '/tmp/' + name; });
ipcMain.handle('save-pdf', async (_e, bytes, name) => { savedFiles.push({ name, bytes: Buffer.from(bytes) }); return '/tmp/' + name; });
ipcMain.handle('open-pdf', async () => openQueue.length ? openQueue.shift() : null);
ipcMain.handle('choose-folder', async () => '/tmp/v8batch');
ipcMain.handle('save-to-folder', async (_e, folder, files) => {
  fs.mkdirSync(folder, { recursive: true });
  const saved = [];
  for (const f of files) {
    const p = path.join(folder, f.name);
    fs.writeFileSync(p, Buffer.from(f.bytes));
    saved.push(p);
  }
  return saved;
});
/* 與 main.js save-overwrite 相同邏輯（備份 + 暫存檔 + rename） */
ipcMain.handle('save-overwrite', async (_e, filePath, bytes, makeBackup) => {
  if (!filePath || !/\.pdf$/i.test(filePath) || !fs.existsSync(filePath)) {
    throw new Error('找不到原檔，無法覆寫');
  }
  let backup = '';
  if (makeBackup) { backup = filePath + '.bak'; fs.copyFileSync(filePath, backup); }
  const tmp = filePath + '.tmp-' + Date.now();
  fs.writeFileSync(tmp, Buffer.from(bytes));
  fs.renameSync(tmp, filePath);
  return { path: filePath, backup };
});
ipcMain.handle('ocr-start', async () => true);
ipcMain.handle('ocr-cancel', async () => true);
ipcMain.handle('ocr-recognize', async () => ({ text: '', words: [] }));
ipcMain.handle('rust-engine', async (_e, req) => {
  const { execFileSync } = require('child_process');
  try {
    const out = execFileSync(path.join(ROOT, 'rust-core/target/release/pdf-editor-rust-core'),
      { input: JSON.stringify(req) + '\n', timeout: 5000 }).toString();
    return JSON.parse(out.trim().split('\n')[0]);
  } catch (e) { return null; }
});
for (const ch of ['open-files', 'open-external', 'url-to-pdf', 'encrypt-pdf', 'sign-pdf',
  'clipboard-read', 'office-to-pdf', 'scanner-list', 'scanner-scan', 'verify-signatures',
  'tsa-request', 'open-app-folder', 'watch-folder-start', 'watch-folder-stop', 'read-icc',
  'check-update', 'print-pdf', 'open-image']) {
  ipcMain.handle(ch, async () => null);
}

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : ''));
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

app.whenReady().then(async () => {
  await makeFixture(FIXTURE, 'Alpha');
  await makeFixture(FIXTURE2, 'Beta');
  const shot = process.env.V8_SCREENSHOT === '1';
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
      if (await ev(code)) return true;
      await sleep(120);
    }
    return false;
  }
  const mouse = (type, x, y, extra = {}) =>
    wc.sendInputEvent(Object.assign({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 }, extra));
  async function click(x, y, extra = {}) {
    mouse('mouseDown', x, y, extra); await sleep(70); mouse('mouseUp', x, y, extra); await sleep(380);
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
  async function typeText(text) {
    for (const ch of text) {
      wc.sendInputEvent({ type: 'char', keyCode: ch });
      await sleep(15);
    }
    await sleep(150);
  }

  try {
    check('AppBridge/V8Core/V8Layer 載入',
      await waitFor('!!window.AppBridge && !!window.V8Core && !!window.V8Layer'));
    await ev(`(async () => {
      const f = await window.api.readFilePath(${JSON.stringify(FIXTURE)});
      await window.AppBridge.openDocument(f.name, f.bytes, f.path, false);
    })()`);
    check('開啟向量測試檔', await waitFor('window.AppBridge.pages.length === 1'));
    await sleep(700);

    /* ---- 偏好設定中心（Ctrl+K 真實鍵盤） ---- */
    await clickSel('.qa-btn[data-act="prefs"]');
    check('偏好對話框開啟', await waitFor(
      `!document.querySelector('#modal-back').hidden && !!document.querySelector('.v8-prefs-cats')`));
    const catCount = await ev(`document.querySelectorAll('[data-cat]').length`);
    check('偏好 38 類別樹（含 AI）', catCount === 38, String(catCount));
    /* #51：1280x720 對話框放大、AI 欄位完整顯示 */
    win.setSize(1280, 720); await sleep(500);
    await clickSel('[data-cat="ai"]');
    const prefLayout = await ev(`(() => {
      const modal = document.querySelector('#modal').getBoundingClientRect();
      const main = document.querySelector('.v8-prefs-main');
      const model = document.querySelector('#pref-llmOllamaModel');
      model.value = 'gemma-4-E2B-it-Q3_K_M.gguf';
      const label = model.closest('.row').querySelector('label').getBoundingClientRect();
      const input = model.getBoundingClientRect();
      return { modalW: modal.width, modalH: modal.height,
        vw: window.innerWidth, vh: window.innerHeight,
        labelW: label.width, inputW: input.width,
        mainScrollW: main.scrollWidth, mainClientW: main.clientWidth };
    })()`);
    check('偏好對話框放大至 min(1100,92vw)x88vh 內',
      prefLayout.modalW >= Math.min(1100, prefLayout.vw * 0.92) - 2 &&
      prefLayout.modalH <= prefLayout.vh * 0.88 + 2,
      JSON.stringify(prefLayout));
    check('偏好 AI 標籤不擠壓、模型名輸入框完整寬',
      prefLayout.labelW >= 200 && prefLayout.inputW >= 380 &&
      prefLayout.mainScrollW <= prefLayout.mainClientW + 1,
      JSON.stringify(prefLayout));
    if (process.env.PREFS_SCREENSHOT === '1') {
      const img = await win.webContents.capturePage();
      fs.writeFileSync('/tmp/prefs-1280x720.png', img.toPNG());
      console.log('prefs screenshot saved /tmp/prefs-1280x720.png');
    }
    /* #51：小視窗仍在畫面內且內容可捲動 */
    win.setSize(800, 600); await sleep(500);
    const prefSmall = await ev(`(() => {
      const modal = document.querySelector('#modal').getBoundingClientRect();
      const main = document.querySelector('.v8-prefs-main');
      const cats = document.querySelector('.v8-prefs-cats');
      return { modalW: modal.width, modalH: modal.height,
        vw: window.innerWidth, vh: window.innerHeight,
        mainScrollable: main.scrollHeight > main.clientHeight,
        catsScrollable: cats.scrollHeight > cats.clientHeight };
    })()`);
    check('偏好小視窗不超出畫面且可捲動',
      prefSmall.modalW <= prefSmall.vw && prefSmall.modalH <= prefSmall.vh &&
      prefSmall.mainScrollable && prefSmall.catsScrollable,
      JSON.stringify(prefSmall));
    /* AI 分組整理：引擎欄位依選擇顯示、其餘分組、窄視窗右側不裁切 */
    win.setSize(900, 700); await sleep(400);
    await clickSel('[data-cat="ai"]');
    const aiGroups = await ev(`(() => {
      const page = document.querySelector('[data-page="ai"]');
      const legends = [...page.querySelectorAll('.pref-group legend')].map(e => e.textContent);
      const vis = id => { const r = document.querySelector(id).closest('.row');
        return getComputedStyle(r).display !== 'none'; };
      const modal = document.querySelector('#modal').getBoundingClientRect();
      const main = document.querySelector('.v8-prefs-main');
      return { legends, engine: document.querySelector('#pref-llmEngine').value,
        llama: vis('#pref-llmLlamaModel'), ollama: vis('#pref-llmOllamaModel'),
        api: vis('#pref-llmApiKey'), modalRight: modal.right, vw: window.innerWidth,
        mainScrollW: main.scrollWidth, mainClientW: main.clientWidth,
        mmSlot: !!document.querySelector('#mm-prefs-slot #mm-open-btn') };
    })()`);
    check('偏好 AI 分組（引擎/回答/搜尋/本機模型）',
      JSON.stringify(aiGroups.legends) ===
        JSON.stringify(['引擎', '回答設定', '上網搜尋（AI 查證用）', '本機模型']) &&
      aiGroups.mmSlot, JSON.stringify(aiGroups));
    check('偏好 AI 只顯示目前引擎欄位且右側不裁切',
      (aiGroups.engine === 'llama' ? aiGroups.llama && !aiGroups.ollama && !aiGroups.api
        : aiGroups.engine === 'ollama' ? aiGroups.ollama && !aiGroups.llama && !aiGroups.api
        : aiGroups.api && !aiGroups.llama && !aiGroups.ollama) &&
      aiGroups.modalRight <= aiGroups.vw + 1 &&
      aiGroups.mainScrollW <= aiGroups.mainClientW + 1,
      JSON.stringify(aiGroups));
    await ev(`(() => { const s = document.querySelector('#pref-llmEngine');
      s.value = 'api'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await sleep(300);
    check('偏好 AI 切換引擎即時換欄位', await ev(`(() => {
      const vis = id => getComputedStyle(
        document.querySelector(id).closest('.row')).display !== 'none';
      return vis('#pref-llmApiKey') && !vis('#pref-llmLlamaModel') &&
        !vis('#pref-llmOllamaModel'); })()`));
    await ev(`(() => { const s = document.querySelector('#pref-llmEngine');
      s.value = 'llama'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await sleep(300);
    win.setSize(1500, 950); await sleep(500);
    await clickSel('[data-cat="general"]');
    await clickSel('#pref-author');
    await typeText('wang');
    await clickSel('[data-cat="editing"]');
    check('切換編輯類別', await ev(
      `!document.querySelector('[data-page="editing"]').hidden`));
    await clickSel('[data-cat="appearance"]');
    await clickSel('#pref-dark');
    if (shot) {
      await sleep(400);
      const img = await win.webContents.capturePage();
      fs.writeFileSync(path.join(ROOT, 'v8-ui-screenshot.png'), img.toPNG());
      console.log('screenshot saved');
    }
    await clickSel('#modal-ok');
    check('偏好儲存後對話框關閉', await waitFor(`document.querySelector('#modal-back').hidden`));
    check('偏好作者持久化', store.prefs && store.prefs.author === 'wang',
      JSON.stringify(store.prefs && store.prefs.author));
    check('偏好深色模式套用', await ev(`document.body.classList.contains('dark')`));
    /* 重開驗證保留 */
    await clickSel('.qa-btn[data-act="prefs"]');
    await waitFor(`!!document.querySelector('#pref-author')`);
    check('偏好重開保留作者',
      await ev(`document.querySelector('#pref-author').value`) === 'wang');
    await clickSel('#modal-cancel');
    await waitFor(`document.querySelector('#modal-back').hidden`);
    /* 關閉深色避免影響後續 */
    await ev(`document.body.classList.remove('dark')`);

    /* ---- 內容物件樹 + 向量形狀編輯 ---- */
    await clickSel('[data-side="content"]');
    check('內容物件樹載入', await waitFor(
      `document.querySelectorAll('.v8-shape-row').length >= 2`, 10000));
    const shapeRows = await ev(`document.querySelectorAll('.v8-shape-row').length`);
    check('內容樹列出向量形狀', shapeRows >= 2, String(shapeRows));
    await clickSel('.v8-shape-row');
    check('形狀編輯器開啟', await waitFor(`!!document.querySelector('#v8-sh-stroke')`));
    await ev(`(() => {
      document.querySelector('#v8-sh-stroke').value = '#00aa00';
      document.querySelector('#v8-sh-dx').value = '20';
    })()`);
    await ev(`document.querySelector('#v8-sh-dx').dispatchEvent(new Event('change',{bubbles:true}))`);
    check('向量編輯已記錄', await waitFor(
      `window.AppBridge.pages[0].vectorEdits && window.AppBridge.pages[0].vectorEdits.length === 1`));
    /* 刪除第二個形狀 */
    await ev(`document.querySelectorAll('.v8-shape-row')[1].click()`);
    await waitFor(`!!document.querySelector('#v8-sh-delete')`);
    await clickSel('#v8-sh-delete');
    check('向量刪除已記錄', await waitFor(
      `window.AppBridge.pages[0].vectorEdits.length === 2`));
    /* 存檔重開驗證底層 */
    const outB64 = await ev(`(async () => {
      const bytes = await window.AppBridge.buildOutput();
      let bin = '';
      const u8 = new Uint8Array(bytes);
      for (let i = 0; i < u8.length; i += 8192) {
        bin += String.fromCharCode.apply(null, u8.subarray(i, i + 8192));
      }
      return btoa(bin);
    })()`);
    const outBytes = Buffer.from(outB64, 'base64');
    const outDoc = await L.PDFDocument.load(outBytes);
    const V8 = require('../src/v8-core.js');
    const page = outDoc.getPage(0);
    const contents = outDoc.context.lookup(page.node.Contents());
    let streamText = '';
    const collect = (obj) => {
      const looked = outDoc.context.lookup(obj);
      if (looked instanceof L.PDFArray) {
        for (let i = 0; i < looked.size(); i++) collect(looked.get(i));
      } else if (looked instanceof L.PDFRawStream) {
        streamText += Buffer.from(L.decodePDFRawStream(looked).decode()).toString('latin1');
      }
    };
    collect(contents);
    const outShapes = V8.parseVectorPaths(streamText);
    check('存檔重開：形狀剩 1 且改色移動', outShapes.length === 1 &&
      Math.abs(outShapes[0].stroke[1] - 170 / 255) < 0.02 && outShapes[0].bbox[0] === 120,
      JSON.stringify(outShapes.map(s => [s.kind, s.bbox])));

    /* ---- 動作編輯器：建立 + 儲存 + 批次套用 ---- */
    await clickSel('.tab[data-tab="review"]');
    await clickSel('[data-act="v8ActionWizard"]');
    check('動作精靈開啟', await waitFor(`!!document.querySelector('#v8-act-name')`));
    await clickSel('#v8-act-name');
    await typeText('V8Test');
    await ev(`document.querySelector('#v8-act-type').value = 'watermark';
      document.querySelector('#v8-act-type').dispatchEvent(new Event('change'))`);
    await sleep(200);
    await ev(`document.querySelector('[data-key="text"]').value = 'CONFIDENTIAL {basename}'`);
    await clickSel('#v8-act-add');
    await ev(`document.querySelector('#v8-act-type').value = 'metadata';
      document.querySelector('#v8-act-type').dispatchEvent(new Event('change'))`);
    await sleep(200);
    await ev(`document.querySelector('[data-key="title"]').value = '{basename}-done'`);
    await clickSel('#v8-act-add');
    const stepCount = await ev(`document.querySelectorAll('#v8-act-steps .v8-step-up').length`);
    check('動作加入 2 步驟', stepCount === 2, String(stepCount));
    await clickSel('#modal-ok');
    check('動作儲存持久化', await waitFor(
      `window.AppBridge.store.actions8 && window.AppBridge.store.actions8.length === 1`));
    await waitFor(`document.querySelector('#modal-back').hidden`);
    await clickSel('[data-act="v8ActionWizard"]');
    await waitFor(`!!document.querySelector('.v8-act-batch')`);
    /* 批次套用到 2 個檔案 */
    const fileObj = p => ({ name: path.basename(p), path: p,
      bytes: new Uint8Array(fs.readFileSync(p)) });
    openQueue = [[fileObj(FIXTURE), fileObj(FIXTURE2)]];
    fs.rmSync('/tmp/v8batch', { recursive: true, force: true });
    await clickSel('.v8-act-batch');
    check('批次動作完成對話框', await waitFor(
      `!document.querySelector('#modal-back').hidden &&
       document.querySelector('#modal-body').textContent.includes('成功 2')`, 20000));
    await clickSel('#modal-ok');
    await waitFor(`document.querySelector('#modal-back').hidden`);
    const batchOut = fs.readdirSync('/tmp/v8batch');
    check('批次輸出 2 檔', batchOut.length === 2, batchOut.join(','));
    const batchDoc = await L.PDFDocument.load(
      fs.readFileSync(path.join('/tmp/v8batch', batchOut[0])));
    check('批次輸出文件資訊變數', /-done$/.test(batchDoc.getTitle() || ''),
      batchDoc.getTitle());

    /* ---- 多文件搜尋 ---- */
    openQueue = [[fileObj(FIXTURE), fileObj(FIXTURE2)]];
    await clickSel('[data-act="v8MultiSearch"]');
    check('多文件搜尋對話框', await waitFor(`!!document.querySelector('#v8-ms-q')`));
    await clickSel('#v8-ms-q');
    await typeText('Skydio');
    await clickSel('#modal-ok');
    check('多文件搜尋結果 2 筆', await waitFor(
      `document.querySelectorAll('.v8-ms-hit').length === 2`, 20000));
    await clickSel('#modal-cancel');
    await waitFor(`document.querySelector('#modal-back').hidden`);

    /* ---- 條碼欄位 ---- */
    await clickSel('.tab[data-tab="form"]');
    await clickSel('[data-act="v8BarcodeField"]');
    check('條碼欄位對話框', await waitFor(`!!document.querySelector('#v8-bf-name')`));
    await clickSel('#modal-ok');
    await waitFor(`document.querySelector('#modal-back').hidden`);
    check('條碼欄位加入頁面', await ev(
      `window.AppBridge.pages[0].anns.some(a => a.fieldType === 'barcode')`));

    /* ---- 覆寫儲存（含備份） ---- */
    const before = fs.readFileSync(FIXTURE);
    await clickSel('.tab[data-tab="share"]');
    await clickSel('[data-act="v8SaveOverwrite"]');
    await sleep(800);
    check('覆寫儲存不跳確認（#7）', await ev(`document.querySelector('#modal-back').hidden`));
    check('覆寫備份建立', fs.existsSync(FIXTURE + '.bak') &&
      fs.readFileSync(FIXTURE + '.bak').equals(before));
    const afterDoc = await L.PDFDocument.load(fs.readFileSync(FIXTURE));
    check('覆寫後檔案可重開', afterDoc.getPageCount() === 1);
    check('覆寫後含條碼欄位',
      afterDoc.getForm().getFields().some(f => f.getName() === '條碼欄位'));

    check('console 無錯誤', consoleErrors.length === 0, consoleErrors.join(' | '));
  } catch (e) {
    check('測試流程例外', false, e.message + '\n' + e.stack);
  }

  const failed = results.filter(r => !r.ok);
  console.log('\nui-v8-test: ' + (results.length - failed.length) + '/' + results.length + ' passed');
  app.exit(failed.length ? 1 : 0);
});
