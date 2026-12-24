/* 選擇下拉工具連續捲動效果（#62）UI 實測。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-select-tools-test.js */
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
    pg.drawText('Hello Select Tools Page ' + i, { x: 50, y: 750, size: 24 });
  }
  const bytes = await doc.save();
  await js(`window.__f = new Uint8Array(${JSON.stringify(Array.from(bytes))})`);
  await js(`window.AppBridge.openDocument('sel.pdf', window.__f, null, false)`);
  await sleep(1000);
  await js(`window.AppBridge.addAnn({type:'rect',x:100,y:600,w:120,h:60,color:'#d32f2f',lineWidth:2})`);
  await js(`document.getElementById('btn-scroll').click()`);
  await sleep(1000);
  const holderRect = () => js(`(()=>{const h=document.querySelector('#scroll-view .scroll-page canvas.ann');
    const r=h.getBoundingClientRect();return {l:r.left,t:r.top,w:r.width,h:r.height}})()`);
  const dragOn = async (fx0, fy0, fx1, fy1) => {
    const r = await holderRect();
    const mouse = (type, fx, fy) => win.webContents.sendInputEvent({ type,
      x: Math.round(r.l + fx * r.w), y: Math.round(r.t + fy * r.h),
      button: 'left', clickCount: 1 });
    mouse('mouseDown', fx0, fy0); await sleep(250);
    mouse('mouseMove', fx1, fy1); await sleep(250);
    mouse('mouseUp', fx1, fy1); await sleep(400);
  };
  // 手形拖曳平移
  await js(`document.querySelector('.split-item[data-tool="hand"]').click()`);
  await sleep(200);
  ok(await js(`window.AppBridge.tool`) === 'hand', '手形工具切換');
  const top0 = await js(`document.getElementById('scroll-view').scrollTop`);
  await dragOn(0.5, 0.3, 0.5, 0.1);
  const top1 = await js(`document.getElementById('scroll-view').scrollTop`);
  ok(top1 > top0 + 20, '手形拖曳平移捲動 ' + top0 + '->' + top1);
  await js(`document.getElementById('scroll-view').scrollTop = 0`);
  await sleep(500);
  // 選取文字拖曳
  await js(`document.querySelector('.split-item[data-tool="textsel"]').click()`);
  await sleep(200);
  await dragOn(0.08, 0.09, 0.5, 0.09);
  const sel = await js(`window.AppBridge.selection ? window.AppBridge.selection.text : ''`);
  ok(sel.length > 3, '連續捲動選取文字：' + sel);
  // 選擇物件點註解
  await js(`document.querySelector('.split-item[data-tool="select"]').click()`);
  await sleep(200);
  await dragOn(0.27, 0.22, 0.27, 0.22);
  const selId = await js(`window.AppBridge.selectedId`);
  ok(selId != null, '連續捲動選擇物件選到註解 id=' + selId);
  // 縮放工具
  await js(`document.querySelector('.split-item[data-tool="zoomtool"]').click()`);
  await sleep(200);
  const sc0 = await js(`window.ScrollView.getScale()`);
  await dragOn(0.5, 0.2, 0.5, 0.2);
  const sc1 = await js(`window.ScrollView.getScale()`);
  ok(sc1 > sc0, '縮放工具放大 ' + sc0 + '->' + sc1);
  ok(errors.length === 0, 'console error 0' + (errors[0] ? ' ' + errors[0] : ''));
  console.log(`ui-select-tools-test: ${pass} pass, ${fail} fail`);
  app.exit(fail ? 1 : 0);
});
