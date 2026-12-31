/* #464 DWG/DXF 全部頁籤勾選轉換 UI 實測：真實滑鼠點轉換，
   勾選視窗列模型＋各版面，取消勾選的頁籤不出現在完成清單。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-cad-layouts-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();
let store = { prefs: { uiLanguage: 'zh-Hant' } }, saved = null;
const layoutObj = (name, order, w, h) => ['0','LAYOUT','5','AA','330','0',
  '100','AcDbPlotSettings','1','','2','DWG To PDF.pc3','4','ISO A3',
  '44',String(w),'45',String(h),'73','0',
  '100','AcDbLayout','1',name,'70','0','71',String(order)];
const DXF = ['0','SECTION','2','ENTITIES',
  '0','LINE','8','M','10','0','20','0','11','1000','21','500',
  '0','TEXT','8','M','10','100','20','100','40','25','1','MODEL-TEXT',
  '0','LINE','8','P','67','1','410','SheetA','10','0','20','0','11','420','21','297',
  '0','VIEWPORT','8','VP','67','1','410','SheetA','10','210','20','148.5',
  '40','400','41','280','12','500','22','250','45','560','68','2','69','2',
  '0','TEXT','8','P','67','1','410','SheetB','10','10','20','10','40','5','1','B-SHEET',
  '0','ENDSEC','0','SECTION','2','OBJECTS',
  ...layoutObj('Model',0,420,297), ...layoutObj('SheetA',1,420,297),
  ...layoutObj('SheetB',2,297,210), ...layoutObj('SheetC',3,420,297),
  '0','ENDSEC','0','EOF',''].join('\n');
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))));
ipcMain.handle('open-files', async () => [{ name: 'multi.dwg',
  bytes: new Uint8Array(Buffer.from('AC1032mock', 'utf8')), path: '/tmp/multi.dwg' }]);
ipcMain.handle('cad-status', async () => ({ hasAutoCad: false, hasOda: true, engine: 'oda' }));
ipcMain.handle('cad-dwg-to-pdf', async () => ({ engine: 'oda', dxfText: DXF,
  title: 'multi', note: '已用 ODA File Converter 把 DWG 轉成 DXF，再以內建渲染出 PDF，全部頁籤可勾選轉換。' }));
ipcMain.handle('cad-dxf-to-dwg', async () => ({ engine: 'builtin', ext: 'dxf', note: '' }));
ipcMain.handle('save-file', async (_e, bytes, name) => {
  saved = { name, size: bytes.length, bytes: Buffer.from(bytes) };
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
  await sleep(3000);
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
  await js(`window.I18n && window.I18n.apply({ uiLanguage: 'zh-Hant' })`);
  await sleep(600);
  ok(await clickAt('.tab[data-tab="convert"]'), '真實滑鼠切轉換頁籤');
  let clicked = false;
  for (let i = 0; i < 5 && !clicked; i++) {
    if (!await js(`!!document.querySelector('[data-panel="convert"].active')`))
      await clickAt('.tab[data-tab="convert"]');
    await sleep(500);
    clicked = await clickAt('[data-panel="convert"] [data-act="cadToPdf"]');
  }
  ok(clicked, '真實滑鼠點 DWG/DXF 轉 PDF');
  await sleep(1500);
  const dlg = await js(`(()=>{const m=document.querySelector('#modal-back:not([hidden])');
    const checks=[...document.querySelectorAll('.cad-layout-check')];
    return { text: m?m.innerText.replace(/\\s+/g,' '):'',
      n: checks.length, checked: checks.map(c=>c.checked) }})()`);
  ok(dlg.n === 4 && dlg.text.includes('選擇要轉換的頁籤') &&
    dlg.text.includes('SheetA') && dlg.text.includes('SheetB') &&
    dlg.text.includes('SheetC'), '勾選視窗列全部頁籤：' + dlg.text.slice(0, 160));
  ok(JSON.stringify(dlg.checked) === '[true,true,true,false]',
    '預設全選、空白頁籤不勾：' + JSON.stringify(dlg.checked));
  /* 全不選時開始轉換要停用 */
  ok(await clickAt('#cad-layout-none'), '真實滑鼠點全不選');
  ok(await js(`document.querySelector('#modal-ok').disabled`), '全不選時開始轉換停用');
  ok(await clickAt('#cad-layout-all'), '真實滑鼠點全選');
  /* 取消勾選模型與空白 SheetC，只轉 SheetA+SheetB */
  await js(`document.querySelectorAll('.cad-layout-check')[0].click();
    document.querySelectorAll('.cad-layout-check')[3].click();`);
  await sleep(300);
  const checked2 = await js(`[...document.querySelectorAll('.cad-layout-check')].map(c=>c.checked)`);
  ok(JSON.stringify(checked2) === '[false,true,true,false]',
    '勾選狀態正確：' + JSON.stringify(checked2));
  ok(await clickAt('#modal-ok'), '真實滑鼠點開始轉換');
  await sleep(3000);
  ok(saved && saved.name === 'multi.pdf' && saved.size > 1000,
    'PDF 已存出：' + JSON.stringify(saved && { name: saved.name, size: saved.size }));
  if (process.env.CAD_LAYOUTS_PDF_OUT && saved)
    fs.writeFileSync(process.env.CAD_LAYOUTS_PDF_OUT, saved.bytes);
  const modal = await js(`(()=>{const m=document.querySelector('#modal-back:not([hidden])');
    return m?m.innerText.replace(/\\s+/g,' '):''})()`);
  ok(modal.includes('DWG/DXF 轉 PDF 完成'), '完成視窗出現');
  ok(modal.includes('已依勾選頁籤逐頁轉換'), '完成清單列逐頁籤轉換');
  /* 產出 PDF 實查：2 頁（A3＋A4 橫式）、書籤 SheetA/SheetB 順序 */
  const { PDFDocument, PDFName } = require('pdf-lib');
  const outDoc = await PDFDocument.load(saved.bytes);
  const sizes = outDoc.getPages().map(pg =>
    [Math.round(pg.getWidth()), Math.round(pg.getHeight())]);
  ok(outDoc.getPageCount() === 2 &&
    JSON.stringify(sizes) === '[[1191,842],[842,595]]',
    'PDF 2 頁 A3+A4 橫式：' + JSON.stringify(sizes));
  const outlines = outDoc.catalog.lookup(PDFName.of('Outlines'));
  const marks = [];
  let mRef = outlines && outlines.lookup(PDFName.of('First'));
  while (mRef) {
    const d = outDoc.context.lookup(mRef);
    marks.push(d.lookup(PDFName.of('Title')).decodeText());
    mRef = d.lookup(PDFName.of('Next'));
  }
  ok(marks.join(',') === 'SheetA,SheetB', 'PDF 書籤頁籤名順序：' + marks.join(','));
  ok(errors.length === 0, 'console error 0' + (errors[0] ? ' ' + errors[0] : ''));
  console.log(`ui-cad-layouts-test: ${pass} pass, ${fail} fail`);
  app.exit(fail ? 1 : 0);
});
