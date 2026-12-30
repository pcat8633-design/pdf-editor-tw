/* #341 標註箭頭與圖框合一顏色 UI 實測：屬性面板只剩一個顏色選擇、
   改色後 color 與 borderColor 同步、邊框開關、原地工具列無邊框色選擇。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-callout-single-color-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();
let store = { prefs: { uiLanguage: 'zh-Hant' } };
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
  'web-search','open-folder','model-delete','gpu-list'])
  ipcMain.handle(ch, async () => null);
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok', n); } else { fail++; console.log('  FAIL', n); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
setTimeout(() => { console.log(`ui-callout-single-color: ${pass} pass, ${fail + 1} fail (timeout)`); app.exit(2); }, 120000).unref();

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1600, height: 972, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true } });
  const errors = [];
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 3) errors.push(msg); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  await sleep(1600);
  const js = s => win.webContents.executeJavaScript(s);
  const { PDFDocument, StandardFonts } = require('pdf-lib');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pg = doc.addPage([612, 792]);
  pg.drawText('Callout color page', { x: 50, y: 730, size: 18, font });
  const bytes = await doc.save();
  await js(`window.__f = new Uint8Array(${JSON.stringify(Array.from(bytes))})`);
  await js(`window.AppBridge.openDocument('callout-color.pdf', window.__f, null, false)`);
  await sleep(1200);
  // 舊標註：箭頭紫、圖框綠（兩色不同）
  await js(`window.AppBridge.addAnnToPage({type:'callout',text:'標註文字',x:320,y:430,w:190,h:64,
    size:12,color:'#8e24aa',borderColor:'#43a047',points:[[210,600]],styleName:'紫色雲',cloud:true,shape:'cloud',fill:'#8e24aa',textColor:'#ffffff'},0)`);
  await sleep(300);
  await js(`(()=>{const a=window.AppBridge.pages[0].anns[0];
    window.AppBridge.selectedId=a.id;window.AppBridge.updateProps();})()`);
  await sleep(400);
  ok(await js(`!!document.getElementById('prop-color')`), '有合一顏色選擇');
  ok(await js(`!document.getElementById('prop-border-color')`), '沒有第二個邊框色選擇');
  ok(await js(`['與箭頭同色','Same as arrow','Как стрелка'].some(t=>
    document.getElementById('props-body').textContent.includes(t))`),
    '邊框列註明與箭頭同色（依介面語言）');
  ok(await js(`document.getElementById('prop-border-on').checked`), '邊框開關勾選中');
  const colorInputs = await js(`document.querySelectorAll('#props-body input[type=color]').length`);
  console.log('  props color inputs:', colorInputs,
    await js(`[...document.querySelectorAll('#props-body input[type=color]')].map(e=>e.id).join(',')`));

  // 真實滑鼠點顏色選擇後以鍵盤/事件改色：直接設值觸發 input（原生色盤無法自動化）
  await js(`(()=>{const el=document.getElementById('prop-color');el.focus();
    el.value='#1e88e5';el.dispatchEvent(new Event('input',{bubbles:true}));
    el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await sleep(400);
  const ann = await js(`(()=>{const a=window.AppBridge.pages[0].anns[0];
    return {color:a.color,borderColor:a.borderColor}})()`);
  ok(ann.color === '#1e88e5' && ann.borderColor === '#1e88e5',
    '改一個顏色箭頭與圖框同步：' + JSON.stringify(ann));

  // 邊框關閉再開啟，開啟後仍跟主色
  await js(`(()=>{const el=document.getElementById('prop-border-on');el.click();})()`);
  await sleep(300);
  ok(await js(`window.AppBridge.pages[0].anns[0].borderColor`) === 'none', '邊框可關閉');
  await js(`(()=>{const el=document.getElementById('prop-border-on');el.click();})()`);
  await sleep(300);
  ok(await js(`window.AppBridge.pages[0].anns[0].borderColor`) === '#1e88e5',
    '邊框再開啟跟主色');

  // 套用樣式：主色與邊框一起換，不殘留
  await js(`(()=>{const el=document.getElementById('prop-callout-style');el.value='紫色雲';
    el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await sleep(400);
  const ann2 = await js(`(()=>{const a=window.AppBridge.pages[0].anns[0];
    return {color:a.color,borderColor:a.borderColor}})()`);
  ok(ann2.color === '#8e24aa' && ann2.borderColor === '#8e24aa',
    '套用紫色雲箭頭與圖框同紫：' + JSON.stringify(ann2));

  if (process.env.SHOT) {
    const img = await win.webContents.capturePage();
    fs.writeFileSync(process.env.SHOT, img.toPNG());
    console.log('  screenshot', process.env.SHOT);
  }

  // 無浮動工具列：原地編輯 Esc 完成，改色走右側屬性面板（單一顏色）
  await js(`window.AppBridge.inlineEditAnn(0, window.AppBridge.pages[0].anns[0], {})`);
  await sleep(700);
  ok(await js(`!!document.querySelector('.te-editor') &&
    !document.querySelector('.te-toolbar')`), '原地編輯無浮動工具列');
  await js(`document.querySelector('.te-editor')
    .dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  await sleep(500);
  await js(`(()=>{const a=window.AppBridge.pages[0].anns[0];
    window.AppBridge.selectedId=a.id;window.AppBridge.updateProps();
    const el=document.getElementById('prop-color');el.value='#43a047';
    el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await sleep(300);
  const ann3 = await js(`(()=>{const a=window.AppBridge.pages[0].anns[0];
    return {color:a.color,borderColor:a.borderColor}})()`);
  ok(ann3.color === '#43a047' && ann3.borderColor === '#43a047',
    '屬性面板改色後箭頭與圖框同步：' + JSON.stringify(ann3));
  ok(errors.length === 0, 'console error 0' + (errors.length ? '：' + errors[0] : ''));
  console.log(`ui-callout-single-color: ${pass} pass, ${fail} fail`);
  app.exit(fail ? 1 : 0);
}).catch(e => { console.error(e); app.exit(1); });
