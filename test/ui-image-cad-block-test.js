/* 圖片轉 CAD 圖塊 UI 實測：真實滑鼠切轉換頁籤、點圖片轉圖塊、設定對話框、存檔完成。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-image-cad-block-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();
let store = {}, saved = null;
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))));
ipcMain.handle('open-files', async () => {
  // 用 canvas 合成的 PNG 由 renderer 端測試資料提供不便，改回傳 repo 內既有 PNG 圖示放大當圖案
  const p = path.join(ROOT, 'src-tauri/icons/icon.png');
  const bytes = fs.existsSync(p) ? fs.readFileSync(p) : fs.readFileSync(path.join(ROOT, 'assets/icon.png'));
  return [{ name: 'pattern.png', bytes: new Uint8Array(bytes) }];
});
ipcMain.handle('save-file', async (_e, bytes, name) => {
  saved = { name, text: Buffer.from(bytes).toString('utf8') };
  return '/tmp/' + name;
});
for (const ch of ['open-pdf','open-external','save-pdf','choose-folder','open-folder',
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
    await sleep(800);
    return true;
  };
  const { PDFDocument } = require('pdf-lib');
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]).drawText('Image Block', { x: 50, y: 750, size: 24 });
  const bytes = await doc.save();
  await js(`window.__f = new Uint8Array(${JSON.stringify(Array.from(bytes))})`);
  await js(`window.AppBridge.openDocument('image-block.pdf', window.__f, null, false)`);
  await sleep(1000);
  ok(await clickAt('.tab[data-tab="convert"]'), '真實滑鼠切轉換頁籤');
  const btn = await js(`(()=>{const b=document.querySelector('[data-panel="convert"] [data-act="imageToCadBlock"]');
    return b?{text:b.innerText.replace(/\\s+/g,' ').trim(),w:b.getBoundingClientRect().width,
      group:b.closest('.group')?.querySelector('.glabel')?.textContent}:null})()`);
  ok(btn && /圖片轉圖塊|Image to Block/.test(btn.text) && btn.w >= 60, '圖片轉圖塊大按鈕可見 ' + JSON.stringify(btn));
  ok(btn && ['圖塊','Block'].includes(btn.group), '獨立圖塊群組（CAD 取消不受影響）');
  ok(await clickAt('[data-panel="convert"] [data-act="imageToCadBlock"]'), '真實滑鼠點圖片轉圖塊');
  const modal = await js(`(()=>{const m=document.querySelector('.modal-back:not([hidden]),#modal-back:not([hidden])');
    return m?m.innerText.replace(/\\s+/g,' ').slice(0,300):''})()`);
  ok(/細節量|Detail/.test(modal) && /圖塊寬度|Block width/.test(modal) && /圖塊名稱|Block name/.test(modal),
    '設定對話框開啟：' + modal);
  // 點確定（modal 主要按鈕）
  const confirmed = await js(`(()=>{const bs=[...document.querySelectorAll('.modal-back button,#modal-back button')]
    .filter(b=>b.offsetParent); const b=bs.find(x=>/確定|OK|開始/.test(x.textContent))||bs[bs.length-1];
    if(b){b.click();return b.textContent.trim()} return ''})()`);
  ok(!!confirmed, '點確定開始描圖：' + confirmed);
  await sleep(2500);
  ok(saved && /圖塊\.dxf$|-block\.dxf$/.test(saved.name), '存檔視窗存出 DXF：' + (saved && saved.name));
  ok(saved && saved.text.includes('BLOCK') && saved.text.includes('INSERT') &&
     saved.text.includes('BLOCK-OUTLINE') && saved.text.includes('$INSUNITS'),
     'DXF 含圖塊定義/插入/圖層/mm');
  const done = await js(`(()=>{const m=document.querySelector('.modal-back:not([hidden]),#modal-back:not([hidden])');
    return m?m.innerText.replace(/\\s+/g,' ').slice(0,300):''})()`);
  ok(/完成|complete/i.test(done) && done.includes('/tmp/'), '完成視窗顯示路徑：' + done);
  ok(errors.length === 0, 'console error 0' + (errors[0] ? ' ' + errors[0] : ''));
  console.log(`ui-image-cad-block-test: ${pass} pass, ${fail} fail`);
  app.exit(fail ? 1 : 0);
});
