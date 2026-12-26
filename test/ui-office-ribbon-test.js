/* #238 Office 轉換群組 UI 實測：真實滑鼠切轉換頁籤、點 Word/Excel 大按鈕開匯出對話框。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-office-ribbon-test.js */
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
  'encrypt-pdf','sign-pdf','office-to-pdf','scanner-list','scanner-scan','verify-signatures',
  'tsa-request','pending-open','app-version','read-file-path','open-image','save-overwrite',
  'save-to-folder','email-document','url-to-pdf','html-to-pdf','ocr-start','ocr-recognize',
  'ocr-cancel','check-update','open-app-folder','watch-folder-start','watch-folder-stop',
  'rust-engine','llm-chat','llm-test','model-search','model-files','model-download',
  'model-cancel','model-list','model-start','model-stop','model-status',
  'model-runtime-install','list-printers','print-html','print-pdf','decrypt-pdf'])
  ipcMain.handle(ch, async () => null);
ipcMain.handle('clipboard-read', async () => ({ hasImage: false, imageDataUrl: null, text: '' }));
ipcMain.handle('clipboard-write-text', async () => true);
ipcMain.handle('clipboard-write-image', async () => true);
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
  const clickAt = async (sel) => {
    const r = await js(`(()=>{const b=document.querySelector(${JSON.stringify(sel)});
      if(!b) return null; b.scrollIntoView({block:'nearest',inline:'center'});
      const q=b.getBoundingClientRect();
      return {x:q.left+q.width/2,y:q.top+q.height/2,w:q.width,h:q.height}})()`);
    if (!r || !r.w) return false;
    win.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(r.x), y: Math.round(r.y), button: 'left', clickCount: 1 });
    win.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(r.x), y: Math.round(r.y), button: 'left', clickCount: 1 });
    await sleep(700);
    return true;
  };
  const { PDFDocument } = require('pdf-lib');
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]).drawText('Office Ribbon', { x: 50, y: 750, size: 24 });
  const bytes = await doc.save();
  await js(`window.__f = new Uint8Array(${JSON.stringify(Array.from(bytes))})`);
  await js(`window.AppBridge.openDocument('office-ribbon.pdf', window.__f, null, false)`);
  await sleep(1000);
  ok(await clickAt('.tab[data-tab="convert"]'), '真實滑鼠切轉換頁籤');
  const state = await js(`(()=>{
    const panel=document.querySelector('[data-panel="convert"]');
    const group=panel.querySelector('.office-convert-group');
    const word=panel.querySelector('[data-act="exportDocx"]');
    const excel=panel.querySelector('[data-act="exportXlsx"]');
    const cad=panel.querySelector('[data-act="cadToPdf"]');
    const info=b=>b?{text:b.innerText.replace(/\\s+/g,' ').trim(),w:b.getBoundingClientRect().width,
      h:b.getBoundingClientRect().height,x:b.getBoundingClientRect().left,
      icon:b.querySelector('use')?.getAttribute('href'),
      inSplit:!!b.closest('.split-menu')}:null;
    return {visible:panel.offsetParent!==null, groupLabel:group?.querySelector('.glabel')?.textContent,
      word:info(word), excel:info(excel), cadX:cad?.getBoundingClientRect().left};
  })()`);
  ok(state.visible && ['Office 轉換','Office Conversion'].includes(state.groupLabel), 'Office 轉換群組可見 ' + JSON.stringify(state));
  ok(state.word && state.word.icon === '#i-word-convert' && /(PDF 轉 Word|PDF to Word)/.test(state.word.text) && /(保留版面表格|Keep layout)/.test(state.word.text) && !state.word.inSplit, 'Word 大按鈕圖示副標不在下拉');
  ok(state.excel && state.excel.icon === '#i-excel-convert' && /(PDF 轉 Excel|PDF to Excel)/.test(state.excel.text) && /(保留表格樣式|Keep table styles)/.test(state.excel.text) && !state.excel.inSplit, 'Excel 大按鈕圖示副標不在下拉');
  ok(state.word.x < state.excel.x && state.excel.x < state.cadX, '排列 Word→Excel→CAD');
  ok(state.word.w >= 88 && state.excel.w >= 88 && state.word.h >= 60, '大按鈕尺寸足夠');
  for (const [act, title] of [['exportDocx', 'Word'], ['exportXlsx', 'Excel']]) {
    ok(await clickAt(`[data-panel="convert"] [data-act="${act}"]`), '真實滑鼠點 PDF 轉 ' + title);
    const modal = await js(`(()=>{const m=document.querySelector('.modal-back:not([hidden]),#modal-back:not([hidden])');
      return m?m.innerText.replace(/\\s+/g,' ').slice(0,160):''})()`);
    ok(modal.includes(title), title + ' 匯出對話框開啟：' + modal);
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await sleep(500);
    await js(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='取消'&&x.offsetParent); if(b)b.click(); return !!b})()`);
    await sleep(500);
  }
  ok(errors.length === 0, 'console error 0' + (errors[0] ? ' ' + errors[0] : ''));
  console.log(`ui-office-ribbon-test: ${pass} pass, ${fail} fail`);
  app.exit(fail ? 1 : 0);
});
