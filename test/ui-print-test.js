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
  const win = new BrowserWindow({ width: 1600, height: 972, show: false,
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
  // 點列印（快速存取或檔案頁籤）；先清上次執行記住的列印視窗大小，
  // 否則起始寬度受 localStorage 殘留影響，拖曳拉伸斷言不 deterministic
  //（拖曳下限 720px 是刻意 clamp，起始 780 時拖 -160 只會到 720）。
  await js(`localStorage.removeItem('printModalSize')`);
  const clicked = await js(`(()=>{const b=document.querySelector('[data-act="print"]');if(b){b.click();return true}return false})()`);
  ok(clicked, '點列印按鈕');
  await sleep(1200);
  const info = await js(`(()=>{const q=id=>document.getElementById(id);return {
    printer:q('pr-printer')?q('pr-printer').value:null,
    options:q('pr-printer')?q('pr-printer').options.length:0,
    paper:q('pr-paper-label')?q('pr-paper-label').textContent:'',
    scale:q('pr-scale-label')?q('pr-scale-label').textContent:'',
    nav:q('pr-nav-label')?q('pr-nav-label').textContent:'',
    range:q('pr-range-info')?q('pr-range-info').textContent:'',
    wide:document.getElementById('modal').classList.contains('modal-wide')}})()`);
  ok(info.printer === '測試印表機 A' && info.options === 2, '印表機下拉含系統清單預設選取');
  ok(/210 x 297/.test(info.paper), '預覽紙張 mm ' + info.paper);
  ok(/縮放：\d+%/.test(info.scale), '預覽縮放% ' + info.scale);
  ok(/紙張 1 \/ 3/.test(info.nav), '頁碼導覽 ' + info.nav);
  ok(info.wide, '寬版對話框');
  // 自定義範圍 1,3 + 選印表機 B + 雙面長邊
  await js(`(()=>{document.querySelector('#pr-range-seg button[data-v="custom"]').click();
    const c=document.getElementById('pr-custom');c.value='1,3';c.dispatchEvent(new Event('input'));
    document.getElementById('pr-printer').value='測試印表機 B';
    document.getElementById('pr-duplex').value='long';})()`);
  await sleep(600);
  const nav2 = await js(`document.getElementById('pr-nav-label').textContent`);
  ok(/紙張 1 \/ 2/.test(nav2), '自定義範圍更新預覽 ' + nav2);
  // #106 小冊子預覽：自動橫向、提示、無關控制停用、空白頁標示
  await js(`(()=>{document.querySelector('#pr-range-seg button[data-v="all"]').click();
    const t=document.getElementById('pr-type');t.value='booklet';
    t.dispatchEvent(new Event('change'));})()`);
  await sleep(800);
  const bk = await js(`(()=>({paper:document.getElementById('pr-paper-label').textContent,
    scale:document.getElementById('pr-scale-label').textContent,
    nav:document.getElementById('pr-nav-label').textContent,
    hint:!document.getElementById('pr-booklet-hint').hidden,
    zoomDis:document.getElementById('pr-zoom').disabled,
    nupDis:document.getElementById('pr-nup').disabled,
    cw:document.getElementById('pr-canvas').width,
    ch:document.getElementById('pr-canvas').height}))()`);
  ok(/297 x 210/.test(bk.paper) && /小冊子/.test(bk.paper), '小冊子預覽橫向紙 ' + bk.paper);
  ok(bk.cw > bk.ch, '小冊子預覽畫布橫向 ' + bk.cw + 'x' + bk.ch);
  ok(bk.hint && bk.zoomDis && bk.nupDis, '小冊子提示+縮放/多頁停用');
  ok(/空白頁/.test(bk.nav), '小冊子首張空白頁標示 ' + bk.nav);
  // #106 列印視窗真實滑鼠拖右下角拉伸 + 記住大小
  const rect = await js(`(()=>{const r=document.getElementById('modal').getBoundingClientRect();
    return {x:r.right-3,y:r.bottom-3,w:r.width,h:r.height}})()`);
  win.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(rect.x), y: Math.round(rect.y), button: 'left', clickCount: 1 });
  win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(rect.x) - 160, y: Math.round(rect.y) - 90 });
  await sleep(300);
  win.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(rect.x) - 160, y: Math.round(rect.y) - 90, button: 'left' });
  await sleep(500);
  const resized = await js(`(()=>{const m=document.getElementById('modal');
    return {w:m.offsetWidth,h:m.offsetHeight,
      saved:JSON.parse(localStorage.getItem('printModalSize')||'null'),
      cw:document.getElementById('pr-canvas').width}})()`);
  ok(resized.w < rect.w - 80 && resized.h < rect.h - 40,
    '列印視窗拖曳拉伸 ' + rect.w + 'x' + rect.h + ' -> ' + resized.w + 'x' + resized.h);
  ok(resized.saved && Math.abs(resized.saved.w - resized.w) <= 2, '列印視窗大小已記住');
  await js(`(()=>{const t=document.getElementById('pr-type');t.value='fit';
    t.dispatchEvent(new Event('change'));
    document.querySelector('#pr-range-seg button[data-v="custom"]').click();})()`);
  await sleep(500);
  await js(`document.getElementById('modal-ok').click()`);
  await sleep(2500);
  ok(printed && printed.printer === '測試印表機 B' && printed.duplex === 'long',
    '送印指定印表機+雙面 ' + JSON.stringify(printed && { p: printed.printer, d: printed.duplex }));
  ok(printed && (printed.html.match(/<img/g) || []).length === 2, '送印 2 張紙圖像');
  ok(errors.length === 0, 'console error 0' + (errors[0] ? ' ' + errors[0] : ''));
  console.log(`ui-print-test: ${pass} pass, ${fail} fail`);
  app.exit(fail ? 1 : 0);
});
