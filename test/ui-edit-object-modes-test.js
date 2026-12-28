/* #73 編輯圖片/編輯物件：連續/雙頁/分割模式 UI 實測（真實滑鼠）。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-edit-object-modes-test.js */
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
  'model-stop','model-status','model-runtime-install','list-printers','print-html','print-pdf',
  'print-images','model-delete'])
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
  const { PDFDocument, rgb } = require('pdf-lib');
  const doc = await PDFDocument.create();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64');
  const img = await doc.embedPng(png);
  for (let i = 0; i < 4; i++) {
    const pg = doc.addPage([595, 842]);
    pg.drawText('Page ' + (i + 1), { x: 50, y: 800, size: 20 });
    pg.drawImage(img, { x: 100, y: 600, width: 240, height: 180 });
    pg.drawRectangle({ x: 100, y: 300, width: 240, height: 80,
      borderColor: rgb(0, 0, 1), borderWidth: 2 });
  }
  const bytes = await doc.save();
  await js(`window.__f = new Uint8Array(${JSON.stringify(Array.from(bytes))})`);
  await js(`window.AppBridge.openDocument('modes.pdf', window.__f, null, false)`);
  await sleep(1200);
  const clear = async () => {
    await js(`(()=>{window.AppBridge.pages.forEach(p=>p.anns=[]);
      window.AppBridge.selectedId=null;
      if(window.ImageEditor)window.ImageEditor.close();})()`);
    await sleep(250);
  };
  const rectOf = sel => js(`(()=>{const h=document.querySelector(${JSON.stringify(sel)});
    if(!h)return null;const b=h.getBoundingClientRect();
    return {l:b.left,t:b.top,w:b.width,h:b.height}})()`);
  // 圖片中心：x=220/595, 距頂=(842-690)/842
  const FX = 220 / 595, FY = 152 / 842;
  const clickImg = async (sel, drag) => {
    const r = await rectOf(sel);
    const x = Math.round(r.l + FX * r.w), y = Math.round(r.t + FY * r.h);
    win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
    await sleep(900); // 等圖片偵測完成、拖曳接續
    if (drag) {
      for (let i = 1; i <= 5; i++) {
        win.webContents.sendInputEvent({ type: 'mouseMove', x: x + i * 12, y: y + i * 6 });
        await sleep(80);
      }
    }
    win.webContents.sendInputEvent({ type: 'mouseUp', x: x + (drag ? 60 : 0), y: y + (drag ? 30 : 0), button: 'left', clickCount: 1 });
    await sleep(700);
  };
  const annInfo = page => js(`JSON.stringify((window.AppBridge.pages[${page}].anns||[])
    .filter(a=>a.type==='imageedit').map(a=>({x:Math.round(a.x),hasData:!!a.dataUrl})))`);
  const editorOpen = () => js(`!!(window.ImageEditor && window.ImageEditor.isOpen())`);

  let info;
  // 統一命中（單頁）：文字→原地編輯、向量→內容窗格、註解→拖曳、圖片→選取拖曳
  const clickPdf = async (sel, pdfX, pdfY, drag) => {
    const r = await rectOf(sel);
    const x = Math.round(r.l + (pdfX / 595) * r.w);
    const y = Math.round(r.t + ((842 - pdfY) / 842) * r.h);
    win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
    await sleep(900);
    if (drag) {
      for (let i = 1; i <= 5; i++) {
        win.webContents.sendInputEvent({ type: 'mouseMove', x: x + i * 10, y: y + i * 5 });
        await sleep(80);
      }
    }
    win.webContents.sendInputEvent({ type: 'mouseUp', x: x + (drag ? 50 : 0), y: y + (drag ? 25 : 0), button: 'left', clickCount: 1 });
    await sleep(700);
  };
  await js(`window.AppBridge.fitPage()`);
  await sleep(600);
  await js(`document.querySelector('[data-tool="editobjects"]').click()`);
  await sleep(250);
  await clickPdf('#overlay', 80, 808, false);
  ok(await js(`!!document.querySelector('.te-editor')`),
    '單頁 editobjects 點文字開啟原地編輯器');
  await js(`document.querySelector('.te-editor')?.blur(); document.body.click()`);
  await sleep(500);
  await js(`document.querySelector('[data-tool="editobjects"]').click()`);
  await sleep(250);
  await clickPdf('#overlay', 220, 380, false);
  ok(await js(`!!document.querySelector('#side-content.active #v8-shape-editor #v8-sh-stroke')`),
    '單頁 editobjects 點向量線條開啟內容窗格底層編輯器');
  await js(`window.AppBridge.addAnnToPage({type:'rect',x:400,y:450,w:80,h:50,color:'#d32f2f',lineWidth:2},0)`);
  await sleep(300);
  await js(`document.querySelector('[data-tool="editobjects"]').click()`);
  await sleep(250);
  await clickPdf('#overlay', 440, 475, true);
  const annMoved = await js(`(()=>{const a=window.AppBridge.pages[0].anns.find(a=>a.type==='rect');
    return a ? Math.round(a.x) : -1})()`);
  ok(annMoved > 400, '單頁 editobjects 點既有註解可拖曳移動 x=' + annMoved);
  await clear();
  await js(`document.querySelector('[data-tool="editobjects"]').click()`);
  await sleep(250);
  await clickImg('#overlay', true);
  info = await annInfo(0);
  ok(info.includes('"hasData":true') && !info.includes('"x":100'),
    '單頁 editobjects 點圖片選取並拖曳移動：' + info);
  await clear();

  // 連續模式
  await js(`document.getElementById('btn-scroll').click()`);
  await sleep(1200);
  await js(`document.querySelector('[data-tool="editobjects"]').click()`);
  await sleep(250);
  await clickImg('#scroll-view .scroll-page canvas.ann', true);
  info = await annInfo(0);
  ok(info.includes('"hasData":true') && !info.includes('"x":100'),
    '連續模式編輯物件選取並拖曳移動：' + info);
  await js(`document.querySelector('[data-tool="editobjects"]').click()`);
  await sleep(250);
  await clickPdf('#scroll-view .scroll-page canvas.ann', 220, 380, false);
  ok(await js(`!!document.querySelector('#side-content.active #v8-shape-editor #v8-sh-stroke')`),
    '連續模式 editobjects 點向量線條開啟內容窗格底層編輯器');
  await js(`document.querySelector('[data-tool="editimage"]').click()`);
  await sleep(250);
  await clickImg('#scroll-view .scroll-page canvas.ann', false);
  ok(await editorOpen(), '連續模式編輯圖片開啟圖片編輯器');
  await clear();
  await js(`document.getElementById('scroll-exit').click()`);
  await sleep(800);

  // 雙頁模式（右頁 = 第 2 頁）
  await js(`window.AppBridge.goPage(0)`);
  await sleep(600);
  await js(`document.getElementById('btn-twopage').click()`);
  await sleep(1200);
  await js(`document.querySelector('[data-tool="editobjects"]').click()`);
  await sleep(250);
  await clickImg('#overlay2', true);
  info = await annInfo(1);
  ok(info.includes('"hasData":true') && !info.includes('"x":100'),
    '雙頁模式右頁編輯物件選取並拖曳移動：' + info);
  await js(`document.querySelector('[data-tool="editobjects"]').click()`);
  await sleep(250);
  await clickPdf('#overlay2', 220, 380, false);
  ok(await js(`!!document.querySelector('#side-content.active #v8-shape-editor #v8-sh-stroke')`),
    '雙頁模式右頁 editobjects 點向量開啟內容窗格底層編輯器');
  await js(`document.querySelector('[data-tool="editimage"]').click()`);
  await sleep(250);
  await clickImg('#overlay2', false);
  ok(await editorOpen(), '雙頁模式右頁編輯圖片開啟圖片編輯器');
  await clear();

  // 分割模式（分割區頁）
  await js(`document.getElementById('btn-split').click()`);
  await sleep(1200);
  const splitIdx = await js(`window.AppBridge.secondPageIndex()`);
  ok(splitIdx >= 0, '分割模式已開啟，分割區頁=' + (splitIdx + 1));
  await js(`document.querySelector('[data-tool="editobjects"]').click()`);
  await sleep(250);
  await clickImg('#overlay2', true);
  info = await annInfo(splitIdx);
  ok(info.includes('"hasData":true') && !info.includes('"x":100'),
    '分割模式分割區編輯物件選取並拖曳移動：' + info);
  await js(`document.querySelector('[data-tool="editimage"]').click()`);
  await sleep(250);
  await clickImg('#overlay2', false);
  ok(await editorOpen(), '分割模式分割區編輯圖片開啟圖片編輯器');

  // 存檔重開：移動後的圖片位置寫入輸出 PDF 且可重開
  const reopened = await js(`(async()=>{
    const bytes = await window.AppBridge.buildOutput();
    await window.AppBridge.openDocument('輸出.pdf', bytes, null, false);
    return window.AppBridge.pages.length;
  })()`);
  ok(reopened === 4, '存檔重開頁數正確：' + reopened);
  ok(errors.length === 0, 'console error 0' + (errors.length ? '：' + errors[0] : ''));
  console.log(`\nui-edit-object-modes: ${pass} passed, ${fail} failed`);
  app.exit(fail ? 1 : 0);
});
