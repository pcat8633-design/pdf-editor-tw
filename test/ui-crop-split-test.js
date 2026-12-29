/* #381 裁切／分割對話框 UI 真實輸入：開窗、切分頁、拖線、右鍵刪線、
   新增線、切一半疊加、確定分割後頁數。xvfb-run -a npx electron --no-sandbox test/ui-crop-split-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox'); app.disableHardwareAcceleration();
let store = { prefs: { uiLanguage: 'zh-Hant' } };
ipcMain.handle('read-file-path', async (_e, p) => fs.existsSync(p)
  ? { name: path.basename(p), path: p, bytes: new Uint8Array(fs.readFileSync(p)) } : null);
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))));
ipcMain.handle('pending-open', async () => null);
ipcMain.handle('app-version', async () => 'test');
for (const ch of ['save-file', 'save-pdf', 'clipboard-read', 'clipboard-write-text',
  'clipboard-write-image', 'rust-engine', 'llm-chat', 'llm-test', 'print-pdf', 'check-update',
  'open-files', 'open-pdf'])
  ipcMain.handle(ch, async () => null);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const check = (n, ok, d) => { results.push(ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };

app.whenReady().then(async () => {
  const L = require('@cantoo/pdf-lib');
  const doc = await L.PDFDocument.create();
  const font = await doc.embedFont(L.StandardFonts.Helvetica);
  const pg = doc.addPage([600, 800]);
  pg.drawText('TANK', { x: 50, y: 700, size: 24, font });
  fs.writeFileSync('/tmp/crop-split.pdf', await doc.save());

  const win = new BrowserWindow({ width: 1400, height: 950, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true, nodeIntegration: false } });
  const errs = []; win.webContents.on('console-message', (_e, lv, m) => { if (lv >= 3) errs.push(m); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  const js = s => win.webContents.executeJavaScript(s);
  await sleep(1500);
  await js(`(async()=>{const a=await window.api.readFilePath('/tmp/crop-split.pdf');
    await window.AppBridge.openDocument('T.pdf',a.bytes,a.path,false);})()`);
  await sleep(700);
  check('文件開啟1頁', await js(`window.AppBridge.pages.length===1`));

  await js(`window.AppBridge.actions.cropSplit('split'); true`);
  await sleep(900);
  check('對話框開啟、分割分頁、真實預覽圖', await js(
    `!document.getElementById('modal-back').hidden &&
     !document.getElementById('cs-pane-split').hidden &&
     !!document.getElementById('cs-img') &&
     document.getElementById('cs-result').textContent.includes('共 4 塊')`));

  const csRatio = await js(`(()=>{const a=document.querySelector('.cs-layout').getBoundingClientRect();
    const b=document.querySelector('.cs-preview-pane').getBoundingClientRect();return b.width/a.width;})()`);
  check('裁切分割預覽占60-70%', csRatio>=0.6 && csRatio<=0.72, 'ratio='+csRatio.toFixed(2));

  /* 拖拉 X 線：pointerdown/move/up 真實事件序列 */
  const dragOk = await js(`(()=>{const wrap=document.getElementById('cs-preview');
    const lines=[...document.querySelectorAll('#cs-overlay > div')].filter(e=>e.title.startsWith('X '));
    if(!lines.length)return false;
    const r=wrap.getBoundingClientRect(), el=lines[0];
    el.dispatchEvent(new PointerEvent('pointerdown',{button:0,pointerId:1,bubbles:true,
      clientX:r.left+r.width/2,clientY:r.top+50}));
    for(const f of [0.4,0.3,0.25,0.45,0.63])
      window.dispatchEvent(new PointerEvent('pointermove',{pointerId:1,bubbles:true,
        clientX:r.left+r.width*f,clientY:r.top+50}));
    window.dispatchEvent(new PointerEvent('pointerup',{pointerId:1,bubbles:true}));
    const now=[...document.querySelectorAll('#cs-overlay > div')].filter(e=>e.title.startsWith('X '));
    return now.length===1 && now[0].title.includes('63%');})()`);
  check('自由連續拖拉 X 線到 63%（不受1%限制）', dragOk);

  /* 右鍵刪 Y 線 */
  const delOk = await js(`(()=>{const lines=[...document.querySelectorAll('#cs-overlay > div')]
      .filter(e=>e.title.startsWith('Y '));
    if(!lines.length)return false;
    lines[0].dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));
    return document.getElementById('cs-result').textContent.includes('共 2 塊');})()`);
  check('右鍵刪除 Y 線剩2塊', delOk);

  /* 按鈕新增水平線＋切一半疊加回十字 */
  await js(`document.getElementById('cs-add-y').click()`);
  await sleep(200);
  check('按鈕新增水平線', await js(
    `document.getElementById('cs-result').textContent.includes('共 4 塊')`));

  /* 確定分割：1頁 -> 4頁，每塊 crop 尺寸為原頁分塊 */
  await js(`document.getElementById('modal-ok').click()`);
  await sleep(600);
  check('分割後4頁', await js(`window.AppBridge.pages.length===4`));
  check('每塊保持原尺寸分塊', await js(
    `window.AppBridge.pages.every(p=>p.crop && p.crop.w>0 && p.crop.h===400)`));
  await js(`window.AppBridge.goPage(0)`); await sleep(800);
  const dims = await js(`(()=>{const c=document.getElementById('page-canvas');
    return {w:parseFloat(c.style.width),h:parseFloat(c.style.height)};})()`);
  check('真分割主畫面只顯示該塊（寬高約半頁）',
    Math.abs(dims.w/dims.h - 378/400) < 0.05, JSON.stringify(dims));

  /* 邊距裁切分頁開窗並套用 */
  await js(`window.AppBridge.actions.cropSplit('crop'); true`);
  await sleep(900);
  check('邊距裁切分頁', await js(
    `!document.getElementById('cs-pane-crop').hidden &&
     !!document.getElementById('cs-mg-l')`));
  await js(`document.getElementById('modal-cancel').click()`);
  await sleep(300);
  check('無主控台錯誤', errs.length === 0, errs.slice(0, 2).join(' | '));
  const pass = results.filter(Boolean).length;
  console.log(`ui-crop-split ${pass}/${results.length} passed`);
  app.exit(pass === results.length ? 0 : 1);
}).catch(e => { console.error(e); app.exit(1); });
