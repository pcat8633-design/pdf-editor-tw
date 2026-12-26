/* AI 製作簡報 UI 實測（wang 2026-12-26）：真實滑鼠點 AI 功能列入口 →
   設定對話框（簡報語言選擇）→ 大綱預覽（往下排序、滾輪捲到底、
   無模型未翻譯提示）→ 產生含來源頁圖片的 pptx 存檔。
   AIPRES_SHOT_DIR 有設定時另存設定/大綱截圖（附 issue 用）。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-ai-presentation-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();
let store = {}, savedName = null, savedSize = 0, savedBytes = null;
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
  savedName = name; savedSize = bytes ? bytes.length : 0;
  savedBytes = bytes ? Buffer.from(bytes) : null; return name; });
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
  /* 產生 400x240 測試 PNG 內嵌進每頁，驗證來源頁圖片擷取入 pptx */
  const makePng = (w, h) => {
    const zlib = require('zlib');
    const crcTable = [];
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
    const crc = buf => {
      let c = 0xFFFFFFFF;
      for (const b of buf) c = crcTable[(c ^ b) & 0xFF] ^ (c >>> 8);
      return (c ^ 0xFFFFFFFF) >>> 0;
    };
    const chunk = (type, data) => {
      const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
      const body = Buffer.concat([Buffer.from(type), data]);
      const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
      return Buffer.concat([len, body, sum]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8; ihdr[9] = 2;
    const raw = Buffer.alloc(h * (1 + w * 3));
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const o = y * (1 + w * 3) + 1 + x * 3;
      raw[o] = 37; raw[o + 1] = 99; raw[o + 2] = 235;
      if ((x + y) % 40 < 20) { raw[o] = 249; raw[o + 1] = 115; raw[o + 2] = 22; }
    }
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)),
      chunk('IEND', Buffer.alloc(0))]);
  };
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const png = await doc.embedPng(makePng(400, 240));
  for (let i = 0; i < 4; i++) {
    const page = doc.addPage([595, 842]);
    page.drawText('Chapter ' + (i + 1) + ' Safety Steps', { x: 50, y: 750, size: 24, font });
    page.drawText('Check the battery before flight', { x: 50, y: 700, size: 14, font });
    page.drawText('Check the propellers carefully', { x: 50, y: 670, size: 14, font });
    page.drawImage(png, { x: 50, y: 380, width: 400, height: 240 });
  }
  const bytes = await doc.save();
  await js(`window.__f = new Uint8Array(${JSON.stringify(Array.from(bytes))})`);
  await js(`window.AppBridge.openDocument('manual.pdf', window.__f, null, false)`);
  await sleep(1000);
  /* 測試環境系統語言為英文；切繁中介面驗證簡報語言預設跟介面（繁中） */
  await js(`window.I18n && window.I18n.apply({ uiLanguage: 'zh-Hant' })`);
  await sleep(300);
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
  ok(await js(`(()=>{const s=document.getElementById('aipres-language');
    return !!s && [...s.options].map(o=>o.value).join()==='zh-TW,en,ru' &&
      s.value==='zh-TW' && document.getElementById('aipres-images').checked})()`),
    '簡報語言三選一預設繁中＋來源頁圖片預設勾選');
  const shot = async (name) => {
    if (!process.env.AIPRES_SHOT_DIR) return;
    fs.mkdirSync(process.env.AIPRES_SHOT_DIR, { recursive: true });
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(process.env.AIPRES_SHOT_DIR, name), img.toPNG());
  };
  await shot('ai-presentation-settings.png');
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
  ok(await js(`(()=>{const n=document.querySelector('.aipres-notice');
    const titles=[...document.querySelectorAll('.aipres-title')].map(i=>i.value);
    return !!n && n.textContent.includes('尚未翻譯') &&
      titles.some(t=>/第 \\d+ 頁重點/.test(t)) &&
      titles.includes('重點整理')})()`),
    '英文 PDF 無模型選繁中：明說未翻譯且標題繁中');
  await shot('ai-presentation-outline.png');
  /* #240 捲動：真實滾輪事件把大綱清單捲到底，最後一列與底部按鈕都可見 */
  const listRect = await js(`(()=>{const l=document.querySelector('.aipres-list');
    const q=l.getBoundingClientRect();
    return {x:q.left+q.width/2,y:q.top+q.height/2,
      scrollable:l.scrollHeight>l.clientHeight+4}})()`);
  ok(listRect.scrollable, '大綱清單內容超出可視區可捲動');
  for (let i = 0; i < 40; i++) {
    win.webContents.sendInputEvent({ type: 'mouseWheel',
      x: Math.round(listRect.x), y: Math.round(listRect.y),
      deltaX: 0, deltaY: -600, wheelTicksX: 0, wheelTicksY: -3,
      accelerationRatioX: 1, accelerationRatioY: 1, hasPreciseScrollingDeltas: true });
    await sleep(120);
    const atBottom = await js(`(()=>{const l=document.querySelector('.aipres-list');
      return l.scrollTop + l.clientHeight >= l.scrollHeight - 2})()`);
    if (atBottom) break;
  }
  const bottomState = await js(`(()=>{const l=document.querySelector('.aipres-list');
    const rows=document.querySelectorAll('.aipres-row');
    const last=rows[rows.length-1].getBoundingClientRect();
    const okBtn=document.getElementById('modal-ok').getBoundingClientRect();
    return {atBottom:l.scrollTop+l.clientHeight>=l.scrollHeight-2,
      lastVisible:last.bottom<=l.getBoundingClientRect().bottom+2 &&
        last.top<l.getBoundingClientRect().bottom,
      okVisible:okBtn.top>=0&&okBtn.bottom<=window.innerHeight,
      scrollTop:l.scrollTop, scrollHeight:l.scrollHeight,
      clientHeight:l.clientHeight}})()`);
  ok(bottomState.atBottom && bottomState.lastVisible && bottomState.okVisible,
    '滾輪捲到底：最後一列可見且底部按鈕固定可見 ' + JSON.stringify(bottomState));
  await shot('ai-presentation-outline-bottom.png');
  await clickAt('#modal-ok');
  await sleep(1200);
  ok(savedName && savedName.endsWith('.pptx') && savedSize > 1000,
    '產生 pptx 存檔 ' + savedName + ' ' + savedSize + ' bytes');
  const JSZip = require('jszip');
  const zip = await JSZip.loadAsync(savedBytes);
  const media = Object.keys(zip.files)
    .filter(n => n.startsWith('ppt/media/') && !n.endsWith('/'));
  ok(media.length >= 1, 'pptx 內含來源頁圖片 ' + media.join(','));
  let picSlides = 0, captionSlides = 0;
  for (const n of Object.keys(zip.files).filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n))) {
    const xml = await zip.file(n).async('string');
    if (xml.includes('<p:pic>')) picSlides++;
    if (xml.includes('圖片來源：原 PDF 第')) captionSlides++;
  }
  ok(picSlides >= 1 && captionSlides === picSlides,
    '圖文版型頁數 ' + picSlides + ' 且每張圖標圖片來源頁碼');
  ok(errors.length === 0, 'console error 0' + (errors[0] ? ' ' + errors[0] : ''));
  console.log(`ui-ai-presentation-test: ${pass} pass, ${fail} fail`);
  app.exit(fail ? 1 : 0);
});
