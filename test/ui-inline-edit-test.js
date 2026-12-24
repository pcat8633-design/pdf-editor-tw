/* #71 各模式文字原地 inline 編輯（不跳窗）UI 實測。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-inline-edit-test.js */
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
  const doc = await PDFDocument.create();
  for (let i = 0; i < 3; i++) {
    const pg = doc.addPage([595, 842]);
    pg.drawText('Controller version 46.46.49 page ' + i, { x: 50, y: 750, size: 24 });
  }
  const bytes = await doc.save();
  await js(`window.__f = new Uint8Array(${JSON.stringify(Array.from(bytes))})`);
  await js(`window.AppBridge.openDocument('inline.pdf', window.__f, null, false)`);
  await sleep(1000);
  // 進入連續捲動
  await js(`document.getElementById('btn-scroll').click()`);
  await sleep(1000);
  ok(await js(`!!document.querySelector('#scroll-view .scroll-page')`), '連續模式已開啟');
  // 切編輯文字工具，點第 1 頁文字處（x=50.. , y=750/842 => 距頂約 0.09）
  await js(`document.querySelector('[data-tool="edittext"]').click()`);
  await sleep(300);
  const clickAt = async (fx, fy) => {
    const r = await js(`(()=>{const h=document.querySelector('#scroll-view .scroll-page canvas.ann');
      const b=h.getBoundingClientRect();return {l:b.left,t:b.top,w:b.width,h:b.height}})()`);
    const x = Math.round(r.l + fx * r.w), y = Math.round(r.t + fy * r.h);
    win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
    await sleep(150);
    win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    await sleep(600);
  };
  await clickAt(0.2, 0.1);
  const hasInline = await js(`!!document.querySelector('#scroll-view .scroll-page .te-editor')`);
  ok(hasInline, '連續模式點文字出現原地 inline 編輯器');
  const modalOpen = await js(`(()=>{const m=document.getElementById('modal');
    return !!(m && !m.hidden && m.offsetParent !== null &&
      (m.textContent||'').includes('編輯原文'));})()`);
  ok(!modalOpen, '沒有跳出「編輯原文」視窗');
  const inlineText = await js(`(document.querySelector('.te-editor')||{}).innerText || ''`);
  ok(inlineText.includes('Controller'), 'inline 內容為原文：' + inlineText.trim().slice(0, 40));
  // 改字後 Esc 完成
  await js(`(()=>{const el=document.querySelector('.te-editor');
    el.focus(); el.innerText='Controller version 99.99.99';})()`);
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  await sleep(600);
  ok(!(await js(`!!document.querySelector('.te-editor')`)), 'Esc 完成後編輯器關閉');
  const ann = await js(`JSON.stringify(window.AppBridge.pages[0].anns
    .filter(a=>a.type==='textblock').map(a=>({text:a.text,erase:!!a.eraseRect})))`);
  ok(ann.includes('99.99.99') && ann.includes('"erase":true'),
    '改字寫入第1頁 textblock 且有 eraseRect：' + ann);
  // 新增文字工具在連續模式也原地
  await js(`document.querySelector('[data-tool="text"]').click()`);
  await sleep(200);
  await clickAt(0.5, 0.25);
  ok(await js(`!!document.querySelector('#scroll-view .scroll-page .te-editor')`),
    '連續模式新增文字原地打字（不跳窗）');
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  await sleep(400);
  ok(errors.length === 0, 'console error 0' + (errors.length ? '：' + errors[0] : ''));
  console.log(`\nui-inline-edit: ${pass} passed, ${fail} failed`);
  app.exit(fail ? 1 : 0);
});
