/* 列印對話框 UI 實測（#58）：印表機清單、預覽、範圍、送印參數。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-print-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();
let store = {}, printed = null;
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))));
ipcMain.handle('list-printers', async () => [
  { name: '測試印表機 A', displayName: '測試印表機 A', isDefault: true, status: 0 },
  { name: '測試印表機 B', displayName: '測試印表機 B', isDefault: false, status: 0 }]);
ipcMain.handle('print-html', async (_e, opts) => { printed = opts; return true; });
ipcMain.handle('print-pdf', async () => true);
for (const ch of ['open-pdf','open-files','open-external','save-pdf','save-file','choose-folder',
  'clipboard-read','clipboard-write-text','clipboard-write-image','encrypt-pdf','sign-pdf',
  'office-to-pdf','scanner-list','scanner-scan','verify-signatures','tsa-request','pending-open',
  'app-version','read-file-path','open-image','save-overwrite','save-to-folder','email-document',
  'url-to-pdf','html-to-pdf','ocr-start','ocr-recognize','ocr-cancel','check-update',
  'open-app-folder','watch-folder-start','watch-folder-stop','rust-engine','llm-chat','llm-test',
  'model-search','model-files','model-download','model-cancel','model-list','model-start',
  'model-stop','model-status','model-runtime-install'])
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
  for (let i = 0; i < 3; i++) { const pg = doc.addPage([595, 842]); pg.drawText('Page ' + (i + 1), { x: 50, y: 750, size: 20 }); }
  const bytes = await doc.save();
  await js(`window.__fixture = new Uint8Array(${JSON.stringify(Array.from(bytes))})`);
  await js(`window.AppBridge.openDocument('print.pdf', window.__fixture, null, false)`);
  await sleep(1000);
  // 點列印（快速存取或檔案頁籤）
  const info = await js(`(()=>{const sel=document.getElementById('opt-stamp');
    return {options:sel.options.length,groups:sel.querySelectorAll('optgroup').length,
      values:[...sel.options].map(o=>o.value)}})()`);
  ok(info.options>=29 && info.groups===5,'下拉 29 種/5 分類 '+JSON.stringify(info));
  await js(`document.querySelector('[data-side="stamps"]').click()`);
  await sleep(500);
  const cards=await js(`(()=>({cards:document.querySelectorAll('.stamp-card').length,
    previews:document.querySelectorAll('.stamp-preview').length,
    cats:[...document.querySelectorAll('.stamp-cat')].map(e=>e.textContent)}))()`);
  ok(cards.cards===29&&cards.previews===29,'預覽卡片 29 張 '+JSON.stringify(cards));
  if(process.env.STAMP_SHOT){await js(`(()=>{document.querySelectorAll('.side-pane').forEach(e=>e.classList.toggle('active',e.id==='side-stamps'));const p=document.getElementById('side-stamps');document.getElementById('sidebar').style.width='480px';})()`);await sleep(500);const r=await js(`(()=>{const b=document.getElementById('side-stamps').getBoundingClientRect();return{x:Math.max(0,b.x),y:Math.max(0,b.y),width:Math.min(b.width,innerWidth-b.x),height:Math.min(b.height,innerHeight-b.y)}})()`);console.log('stamp rect',JSON.stringify(r), await js(`[document.querySelector('.side-pane.active')?.id,getComputedStyle(document.getElementById('side-stamps')).display,getComputedStyle(document.getElementById('side-thumbs')).display,document.getElementById('stamps-pane-body').getBoundingClientRect().y]`));const img=await win.webContents.capturePage();require('fs').writeFileSync(process.env.STAMP_SHOT,img.toPNG());}
  await js(`document.querySelector('[data-stamp="urgent"]').click()`);
  await sleep(300);
  const sel=await js(`document.getElementById('opt-stamp').value`);
  ok(sel==='urgent','點預覽選急件章');
  const rect=await js(`(()=>{const r=document.getElementById('overlay').getBoundingClientRect();return{x:r.x+320,y:r.y+320}})()`);
  win.webContents.sendInputEvent({type:'mouseDown',x:Math.round(rect.x),y:Math.round(rect.y),button:'left',clickCount:1});
  win.webContents.sendInputEvent({type:'mouseUp',x:Math.round(rect.x),y:Math.round(rect.y),button:'left',clickCount:1});
  await sleep(500);
  const ann=await js(`(()=>{const a=window.AppBridge.pages[0].anns.find(x=>x.type==='stamp');return a?{text:a.text,shape:a.shape,color:a.color,border:a.borderStyle,w:a.w,h:a.h}:null})()`);
  ok(ann&&ann.text==='急件'&&ann.shape==='circle'&&ann.w===84,'蓋下圓形急件章 '+JSON.stringify(ann));
  await js(`document.getElementById('opt-stamp').value='draft';window.AppBridge.setTool('stamp')`);
  win.webContents.sendInputEvent({type:'mouseDown',x:Math.round(rect.x-150),y:Math.round(rect.y-120),button:'left',clickCount:1});
  win.webContents.sendInputEvent({type:'mouseUp',x:Math.round(rect.x-150),y:Math.round(rect.y-120),button:'left',clickCount:1});
  await sleep(400);
  const ann2=await js(`(()=>{const a=window.AppBridge.pages[0].anns.filter(x=>x.type==='stamp')[1];return a?{text:a.text,border:a.borderStyle,color:a.color}:null})()`);
  ok(ann2&&ann2.border==='dashed','草稿虛線章 '+JSON.stringify(ann2));
  console.log('errors',errors.slice(0,5));
  console.log(`\nSTAMP UI: ${pass} pass, ${fail} fail`);
  app.exit(fail?1:0);
});
