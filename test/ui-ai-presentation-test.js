/* AI 製作簡報 UI 實測（wang 2026-12-26）：真實滑鼠點 AI 功能列入口 →
   設定對話框 → 大綱預覽（往下排序）→ 產生 pptx 存檔。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-ai-presentation-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();
let store = {}, savedName = null, savedSize = 0;
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))));
for (const ch of ['open-pdf','open-files','open-external','save-pdf','choose-folder',
  'encrypt-pdf','sign-pdf','office-to-pdf','scanner-list','scanner-scan','verify-signatures',
  'tsa-request','pending-open','app-version','read-file-path','open-image','save-overwrite',
  'save-to-folder','email-document','url-to-pdf','html-to-pdf','ocr-start','ocr-recognize',
  'ocr-cancel','check-update','open-app-folder','watch-folder-start','watch-folder-stop',
  'rust-engine','llm-chat','llm-test','model-search','model-files','model-download',
  'model-cancel','model-list','model-start','model-stop','model-status',
  'model-runtime-install','list-printers','print-html','print-pdf','decrypt-pdf'])
  ipcMain.handle(ch, async () => null);
ipcMain.handle('save-file', async (_e, bytes, name) => {
  savedName = name; savedSize = bytes ? bytes.length : 0; return name; });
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
      if(!b) return null; b.scrollIntoView({block:'center'}); const q=b.getBoundingClientRect();
      return {x:q.left+q.width/2,y:q.top+q.height/2,w:q.width,h:q.height}})()`);
    if (!r || !r.w) return false;
    win.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(r.x), y: Math.round(r.y), button: 'left', clickCount: 1 });
    win.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(r.x), y: Math.round(r.y), button: 'left', clickCount: 1 });
    await sleep(700);
    return true;
  };
  const { PDFDocument, StandardFonts } = require('pdf-lib');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 4; i++) {
    const page = doc.addPage([595, 842]);
    page.drawText('Chapter ' + (i + 1) + ' Safety Steps', { x: 50, y: 750, size: 24, font });
    page.drawText('Check the battery before flight', { x: 50, y: 700, size: 14, font });
    page.drawText('Check the propellers carefully', { x: 50, y: 670, size: 14, font });
  }
  const bytes = await doc.save();
  await js(`window.__f = new Uint8Array(${JSON.stringify(Array.from(bytes))})`);
  await js(`window.AppBridge.openDocument('manual.pdf', window.__f, null, false)`);
  await sleep(1000);
  await js(`(()=>{const t=[...document.querySelectorAll('button')].find(b=>/^AI/.test(b.textContent.trim())&&b.closest('#ribbon-tabs,.ribbon-tabs,#tabs')); if(t)t.click(); return !!t})()`);
  await sleep(500);
  const sel = '[data-panel="ai"] [data-act="aiPresentation"]';
  ok(await js(`!!document.querySelector(${JSON.stringify(sel)})`), 'AI 面板群組有 AI 製作簡報入口');
  await clickAt(sel);
  await sleep(600);
  ok(await js(`!document.getElementById('modal-back').hidden &&
    !!document.getElementById('aipres-type')`), '開啟簡報設定對話框');
  ok(await js(`document.querySelectorAll('.aipres-tpl').length === 36 &&
    document.querySelectorAll('#aipres-filters .aipres-pill').length === 7 &&
    !!document.getElementById('aipres-prompt')`),
    '提示詞框＋36 範本格子＋分類篩選');
  await clickAt('.aipres-tag[data-tag="強調安全"]');
  ok(await js(`document.getElementById('aipres-prompt').value.includes('強調安全')`),
    '快速標籤加進提示詞');
  await clickAt('#aipres-filters [data-filter="engineering"]');
  ok(await js(`[...document.querySelectorAll('.aipres-tpl')].filter(c=>!c.hidden).length === 6`),
    '工程分類只顯示 6 種');
  await clickAt('.aipres-tpl[data-template="engineering-blueprint"]');
  ok(await js(`document.getElementById('aipres-template').value === 'engineering-blueprint' &&
    document.querySelector('.aipres-tpl.selected').dataset.template === 'engineering-blueprint'`),
    '點格子選中範本');
  await clickAt('#modal-ok');
  /* 無模型走退路大綱；等大綱預覽出現 */
  let rows = 0;
  for (let i = 0; i < 20 && !rows; i++) {
    await sleep(700);
    rows = await js(`document.querySelectorAll('.aipres-row').length`);
  }
  ok(rows >= 3, '大綱預覽列數 ' + rows);
  const firstBefore = await js(`document.querySelector('.aipres-row .aipres-title').value`);
  await clickAt('.aipres-row .aipres-down');
  await sleep(400);
  const firstAfter = await js(`document.querySelector('.aipres-row .aipres-title').value`);
  ok(firstBefore !== firstAfter, '往下排序生效 ' + firstBefore + ' -> ' + firstAfter);
  await clickAt('#modal-ok');
  await sleep(1200);
  ok(savedName && savedName.endsWith('.pptx') && savedSize > 1000,
    '產生 pptx 存檔 ' + savedName + ' ' + savedSize + ' bytes');
  ok(errors.length === 0, 'console error 0' + (errors[0] ? ' ' + errors[0] : ''));
  console.log(`ui-ai-presentation-test: ${pass} pass, ${fail} fail`);
  app.exit(fail ? 1 : 0);
});
