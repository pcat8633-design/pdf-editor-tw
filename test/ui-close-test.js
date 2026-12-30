/* 關閉文件回初始畫面（#61）＋已存檔不跳未存警示（#413）UI 實測。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-close-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();
let store = {};
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))));
for (const ch of ['open-pdf','open-files','open-external','save-pdf','save-file','choose-folder',
  'clipboard-read','clipboard-write-text','clipboard-write-image','encrypt-pdf','sign-pdf',
  'office-to-pdf','scanner-list','scanner-scan','verify-signatures','tsa-request','pending-open',
  'app-version','read-file-path','open-image','save-overwrite','save-to-folder','email-document',
  'url-to-pdf','html-to-pdf','ocr-start','ocr-recognize','ocr-cancel','check-update',
  'open-app-folder','watch-folder-start','watch-folder-stop','rust-engine','llm-chat','llm-test',
  'model-search','model-files','model-download','model-cancel','model-list','model-start',
  'model-stop','model-status','model-runtime-install','list-printers','print-html','print-pdf'])
  ipcMain.handle(ch, async () => null);
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok', n); } else { fail++; console.log('  FAIL', n); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1600, height: 972, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true } });
  const errors = [];
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 3) errors.push(msg); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  await sleep(1500);
  const js = s => win.webContents.executeJavaScript(s);

  const { PDFDocument } = require('pdf-lib');
  async function fixture(name) {
    const doc = await PDFDocument.create();
    for (let i = 0; i < 3; i++) { const pg = doc.addPage([595, 842]); pg.drawText(name + ' ' + i, { x: 50, y: 750, size: 20 }); }
    return await doc.save();
  }
  const b1 = await fixture('A'), b2 = await fixture('B');
  await js(`window.__f1 = new Uint8Array(${JSON.stringify(Array.from(b1))})`);
  await js(`window.AppBridge.openDocument('a.pdf', window.__f1, null, false)`);
  await sleep(800);
  await js(`window.__f2 = new Uint8Array(${JSON.stringify(Array.from(b2))})`);
  await js(`window.AppBridge.openDocument('b.pdf', window.__f2, null, true)`);
  await sleep(800);
  let tabs = await js(`document.querySelectorAll('#doctabs .doctab').length`);
  ok(tabs === 2, '開啟兩份文件分頁');
  // 進入連續捲動後關閉目前分頁，應切到另一份且捲動檢視清除
  await js(`window.AppBridge.actions.v3Scroll ? window.AppBridge.actions.v3Scroll() : document.getElementById('btn-scroll').click()`);
  await sleep(800);
  let sv = await js(`!!document.getElementById('scroll-view')`);
  ok(sv, '已進入連續捲動');
  /* #413 未編輯/已存檔關閉頁籤：不跳「未儲存的修改會遺失」直接關 */
  await js(`document.querySelectorAll('#doctabs .doctab .x')[1].click()`);
  await sleep(800);
  let modalShown = await js(`!document.getElementById('modal-back').hidden`);
  ok(!modalShown, '#413 已存檔/未編輯關閉頁籤不跳未存警示');
  tabs = await js(`document.querySelectorAll('#doctabs .doctab').length`);
  const name1 = await js(`document.getElementById('docname').textContent`);
  sv = await js(`!!document.getElementById('scroll-view')`);
  ok(tabs === 1 && /a\.pdf/.test(name1), '關閉分頁切換正確 ' + name1);
  ok(!sv, '切換後連續捲動已清除');
  /* #413 多頁籤各自記未存：b 編輯未存、切到 a 後 a 是乾淨的，
     關非目前的 b 仍要警示；取消後 b 還在。 */
  await js(`window.AppBridge.openDocument('b.pdf', window.__f2, null, true)`);
  await sleep(800);
  await js(`window.AppBridge.markDirty()`);
  let dirtyState = await js(`({dirty:window.AppBridge.docDirty,
    star:document.getElementById('docname').textContent.endsWith(' *'),
    unsaved:window.AppBridge.hasUnsavedDocs()})`);
  ok(dirtyState.dirty && dirtyState.star && dirtyState.unsaved,
    '#413 編輯後標未存 ' + JSON.stringify(dirtyState));
  await js(`document.querySelectorAll('#doctabs .doctab')[0].click()`);
  await sleep(800);
  dirtyState = await js(`({dirty:window.AppBridge.docDirty,
    star:document.getElementById('docname').textContent.endsWith(' *'),
    unsaved:window.AppBridge.hasUnsavedDocs(),
    bDirty:window.AppBridge.docIsDirty(1)})`);
  ok(!dirtyState.dirty && !dirtyState.star && dirtyState.unsaved && dirtyState.bDirty,
    '#413 切頁籤未存狀態不串到別份 ' + JSON.stringify(dirtyState));
  await js(`document.querySelectorAll('#doctabs .doctab .x')[1].click()`);
  await sleep(500);
  modalShown = await js(`!document.getElementById('modal-back').hidden`);
  ok(modalShown, '#413 真有未存變更關閉仍警示');
  await js(`document.getElementById('modal-cancel').click()`);
  await sleep(500);
  tabs = await js(`document.querySelectorAll('#doctabs .doctab').length`);
  ok(tabs === 2, '#413 警示按取消文件還在');
  /* 存檔成功（markClean）後 Ctrl+W 直接關、不警示 */
  await js(`document.querySelectorAll('#doctabs .doctab')[1].click()`);
  await sleep(800);
  dirtyState = await js(`({dirty:window.AppBridge.docDirty,
    star:document.getElementById('docname').textContent.endsWith(' *')})`);
  ok(dirtyState.dirty && dirtyState.star, '#413 切回 b 未存狀態還在');
  await js(`window.AppBridge.markClean()`);
  await js(`document.dispatchEvent(new KeyboardEvent('keydown',
    {key:'w', ctrlKey:true, bubbles:true}))`);
  await sleep(800);
  modalShown = await js(`!document.getElementById('modal-back').hidden`);
  tabs = await js(`document.querySelectorAll('#doctabs .doctab').length`);
  ok(!modalShown && tabs === 1, '#413 存檔後 Ctrl+W 不跳警示直接關');
  // 再進連續捲動，a 編輯未存後關閉最後一份 -> 警示 -> 初始畫面
  await js(`document.getElementById('btn-scroll').click()`);
  await sleep(800);
  await js(`window.AppBridge.markDirty()`);
  await js(`window.AppBridge.actions.closeDoc();0`);
  await sleep(500);
  modalShown = await js(`!document.getElementById('modal-back').hidden`);
  ok(modalShown, '#413 未存關閉最後一份仍警示');
  await js(`document.getElementById('modal-ok').click()`);
  await sleep(800);
  const st = await js(`(()=>({welcome:!document.getElementById('welcome').hidden,
    viewer:document.getElementById('viewer').hidden,
    sv:!!document.getElementById('scroll-view'),
    tabs:document.querySelectorAll('#doctabs .doctab').length,
    total:document.getElementById('page-total').textContent,
    docname:document.getElementById('docname').textContent,
    pages:window.AppBridge.pages.length}))()`);
  ok(st.welcome && st.viewer, '關閉最後文件回初始畫面');
  ok(!st.sv && st.tabs === 0 && st.total === '0' && st.docname === '' && st.pages === 0,
    '狀態清理 ' + JSON.stringify(st));
  ok(errors.length === 0, 'console error 0' + (errors[0] ? ' ' + errors[0] : ''));
  console.log(`ui-close-test: ${pass} pass, ${fail} fail`);
  app.exit(fail ? 1 : 0);
});
