/* #91 箭頭標註（callout）：點既有原地編輯、點空白新增，四模式實測。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-callout-edit-test.js */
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
setTimeout(() => { console.log(`ui-callout-edit: ${pass} pass, ${fail + 1} fail (timeout)`); app.exit(2); }, 90000).unref();

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1600, height: 972, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true } });
  const errors = [];
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 3) errors.push(msg); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  await sleep(1500);
  const js = s => win.webContents.executeJavaScript(s);
  const { PDFDocument, StandardFonts } = require('pdf-lib');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 2; i++) {
    const pg = doc.addPage([612, 792]);
    pg.drawText('Callout page ' + (i + 1), { x: 50, y: 730, size: 18, font });
  }
  const bytes = await doc.save();
  await js(`window.__f = new Uint8Array(${JSON.stringify(Array.from(bytes))})`);
  await js(`window.AppBridge.openDocument('callout-edit.pdf', window.__f, null, false)`);
  await sleep(1200);
  // 兩頁各放一筆既有標註
  await js(`(()=>{for (let i=0;i<2;i++) window.AppBridge.addAnnToPage(
    {type:'callout',text:'原標註'+(i+1),x:300,y:430,w:180,h:60,size:12,
     color:'#c62828',fill:'#ffebee',points:[[270,460]],styleName:'紅色'}, i);})()`);
  await sleep(400);
  await js(`document.querySelector('[data-tool="callout"]').click()`);
  await sleep(300);
  ok(await js(`window.AppBridge.tool`) === 'callout', '標註工具啟用');

  const rectOf = sel => js(`(()=>{const h=document.querySelector('${sel}');
    if(!h) return null; const b=h.getBoundingClientRect();
    return {l:b.left,t:b.top,w:b.width,h:b.height}})()`);
  const pt = async (x, y, sel) => {
    const r = await rectOf(sel);
    return [Math.round(r.l + x / 612 * r.w), Math.round(r.t + (792 - y) / 792 * r.h)];
  };
  const click = async (x, y) => {
    win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
    await sleep(180);
    win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    await sleep(650);
  };
  const drag = async (x1, y1, x2, y2) => {
    win.webContents.sendInputEvent({ type: 'mouseDown', x: x1, y: y1, button: 'left', clickCount: 1 });
    await sleep(180);
    win.webContents.sendInputEvent({ type: 'mouseMove', x: (x1 + x2) / 2, y: (y1 + y2) / 2 });
    await sleep(180);
    win.webContents.sendInputEvent({ type: 'mouseMove', x: x2, y: y2 });
    await sleep(180);
    win.webContents.sendInputEvent({ type: 'mouseUp', x: x2, y: y2, button: 'left', clickCount: 1 });
    await sleep(750);
  };
  const count = p => js(`window.AppBridge.pages[${p}].anns.filter(a=>a.type==='callout').length`);
  const editorText = () => js(`(()=>{const e=document.querySelector('.te-editor');
    return e ? e.innerText : null})()`);
  const commitText = async text => {
    await js(`(()=>{const e=document.querySelector('.te-editor');
      if(e){e.focus();e.innerText=${JSON.stringify(text)};}
      if(e) e.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));})()`); // 無浮動工具列，Esc 完成
    await sleep(650);
  };

  /* 單頁：點既有框（390,460）原地編輯，數量不變 */
  let [x, y] = await pt(390, 460, '#page-holder');
  await click(x, y);
  ok((await editorText() || '').includes('原標註1'), '單頁點既有開原地編輯 ' + await editorText());
  ok(await count(0) === 1, '單頁點既有不新增');
  await commitText('單頁改好');
  ok(await js(`window.AppBridge.pages[0].anns[0].text`) === '單頁改好', '單頁改字寫回同一筆');

  /* 單頁：點空白（100,650）拖到（280,560）新增 */
  let [x1, y1] = await pt(100, 650, '#page-holder');
  let [x2, y2] = await pt(280, 560, '#page-holder');
  await drag(x1, y1, x2, y2);
  ok(await count(0) === 2, '單頁空白拖曳新增');
  ok(await editorText() !== null, '單頁新增後原地打字');
  await commitText('單頁新標註');

  /* 連續：點既有編輯、空白新增 */
  await js(`document.querySelector('#btn-scroll').click()`);
  await sleep(900);
  await js(`document.querySelector('[data-tool="callout"]').click()`);
  await sleep(300);
  [x, y] = await pt(390, 460, '.scroll-page[data-idx="0"]');
  await click(x, y);
  ok((await editorText() || '').includes('單頁改好'), '連續點既有開原地編輯 ' + await editorText());
  ok(await count(0) === 2, '連續點既有不新增');
  await commitText('連續改好');
  [x1, y1] = await pt(60, 545, '.scroll-page[data-idx="0"]');
  [x2, y2] = await pt(250, 505, '.scroll-page[data-idx="0"]');
  await drag(x1, y1, x2, y2);
  ok(await count(0) === 3, '連續空白拖曳新增');
  await commitText('連續新標註');
  await js(`document.querySelector('#btn-scroll').click()`);
  await sleep(800);

  /* 雙頁：右頁（第2頁）點既有編輯、空白新增 */
  await js(`window.AppBridge.setViewMode('two')`);
  await sleep(900);
  await js(`document.querySelector('[data-tool="callout"]').click()`);
  await sleep(300);
  [x, y] = await pt(390, 460, '#page-holder2');
  await click(x, y);
  ok((await editorText() || '').includes('原標註2'), '雙頁右頁點既有開原地編輯 ' + await editorText());
  ok(await count(1) === 1, '雙頁點既有不新增');
  await commitText('雙頁改好');
  [x1, y1] = await pt(100, 650, '#page-holder2');
  [x2, y2] = await pt(280, 560, '#page-holder2');
  await drag(x1, y1, x2, y2);
  ok(await count(1) === 2, '雙頁空白拖曳新增');
  await commitText('雙頁新標註');

  /* 分割：右區點既有編輯 */
  await js(`window.AppBridge.setViewMode('split')`);
  await sleep(900);
  await js(`document.querySelector('[data-tool="callout"]').click()`);
  await sleep(300);
  [x, y] = await pt(390, 460, '#page-holder2');
  await click(x, y);
  ok((await editorText() || '').includes('雙頁改好'), '分割右區點既有開原地編輯 ' + await editorText());
  ok(await count(1) === 2, '分割點既有不新增');
  await commitText('分割改好');
  ok(await js(`window.AppBridge.pages[1].anns[0].text`) === '分割改好', '分割改字寫回同一筆');

  /* 存檔輸出含改好文字 */
  const outLen = await js(`window.AppBridge.buildOutput(null).then(b=>b.length)`);
  ok(outLen > bytes.length, '另存 PDF 含標註 ' + outLen);
  ok(errors.length === 0, 'console error 0' + (errors[0] ? ' ' + errors[0] : ''));
  console.log(`ui-callout-edit: ${pass} pass, ${fail} fail`);
  app.exit(fail ? 1 : 0);
});
