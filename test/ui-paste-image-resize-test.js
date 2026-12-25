/* 貼上剪貼簿圖片後調整大小 UI 實測（截圖 d93a72b4：貼上圖片無法調整大小）。
   情境：不在選取工具時 Ctrl+V 貼上圖片，圖片須現地被選取並顯示 8 個
   調整大小控制點（四角+四邊）；用真實滑鼠事件拖曳角點/邊點/Shift 角點
   斷言尺寸真的改變；點空白取消選取、點圖片重新選取；存檔重開後
   頁面圖片尺寸與調整後一致。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-paste-image-resize-test.js */
const { app, BrowserWindow, ipcMain, clipboard, nativeImage } = require('electron');
const fs = require('fs'); const path = require('path');
const L = require('@cantoo/pdf-lib');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox'); app.disableHardwareAcceleration();
const FIXTURE = path.join(ROOT, '.tmp', 'paste-resize-fixture.pdf');
async function makeFixture() {
  fs.mkdirSync(path.dirname(FIXTURE), { recursive: true });
  const doc = await L.PDFDocument.create();
  const font = await doc.embedFont(L.StandardFonts.Helvetica);
  const p = doc.addPage([595, 842]);
  p.drawText('PASTE RESIZE TEST', { x: 60, y: 760, size: 28, font });
  fs.writeFileSync(FIXTURE, await doc.save());
}
let store = {};
ipcMain.handle('read-file-path', async (_e, p) => fs.existsSync(p)
  ? { name: 'paste-resize.pdf', path: p, bytes: new Uint8Array(fs.readFileSync(p)) } : null);
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))));
/* 與 src/main.js 相同的真剪貼簿 IPC（不是 stub） */
ipcMain.handle('clipboard-write-text', async (_e, text) => { clipboard.writeText(String(text || '')); return true; });
ipcMain.handle('clipboard-write-image', async (_e, dataUrl) => {
  clipboard.writeImage(nativeImage.createFromDataURL(dataUrl)); return true;
});
ipcMain.handle('clipboard-read', async () => {
  const img = clipboard.readImage();
  return { hasImage: !img.isEmpty(),
    imageDataUrl: img.isEmpty() ? null : img.toDataURL(),
    text: clipboard.readText() || '' };
});
ipcMain.handle('pending-open', async () => null);
ipcMain.handle('app-version', async () => 'test');
ipcMain.handle('save-file', async (_e, b, n) => '/tmp/' + n);
ipcMain.handle('save-pdf', async (_e, b, n) => '/tmp/' + n);
ipcMain.handle('rust-engine', async () => null);
ipcMain.handle('ocr-start', async () => true);
ipcMain.handle('ocr-cancel', async () => true);
ipcMain.handle('ocr-recognize', async () => ({ text: '', words: [] }));
ipcMain.handle('model-status', async () => ({ dir: '/tmp', inference: { running: false },
  llamaServer: { found: false }, ollama: { running: false, models: [] }, llamaRuntime: {} }));
ipcMain.handle('model-list', async () => ({ dir: '/tmp', recommended: [], models: [] }));
for (const ch of ['open-pdf','open-files','open-external','encrypt-pdf','sign-pdf',
  'office-to-pdf','scanner-list','scanner-scan','verify-signatures',
  'tsa-request','open-app-folder','watch-folder-start','watch-folder-stop',
  'check-update','print-pdf','open-image','choose-folder','save-to-folder',
  'save-overwrite','url-to-pdf','html-to-pdf','email-document','web-search',
  'llm-chat','llm-test'])
  ipcMain.handle(ch, async () => null);
const results = [];
const check = (n, ok, d) => { results.push(ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
function solidImage(w, h) {
  const buf = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) { buf[i * 4] = 220; buf[i * 4 + 1] = 90; buf[i * 4 + 2] = 40; buf[i * 4 + 3] = 255; }
  return nativeImage.createFromBitmap(buf, { width: w, height: h });
}
app.whenReady().then(async () => {
  await makeFixture();
  const win = new BrowserWindow({ width: 1600, height: 972, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'),
      contextIsolation: true, nodeIntegration: false } });
  const errs = [];
  win.webContents.on('console-message', (_e, lv, m) => { if (lv >= 3) errs.push(m); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  const wc = win.webContents, ev = c => wc.executeJavaScript(c, true);
  async function waitFor(c, t = 20000) { const t0 = Date.now();
    while (Date.now() - t0 < t) { try { if (await ev(c)) return true; } catch (e) {} await sleep(150); }
    return false; }
  const imgAnn = () => ev(`(()=>{const a=window.AppBridge.pages[window.AppBridge.current].anns
    .find(x=>x.type==='image');
    return a?{id:a.id,x:a.x,y:a.y,w:a.w,h:a.h,
      selected:window.AppBridge.selectedId===a.id,
      tool:window.AppBridge.tool,scale:window.AppBridge.scale}:null;})()`);
  const handleDirs = () => ev(`[...document.querySelectorAll('#ux-handles [data-handle-dir]')]
    .map(h=>h.dataset.handleDir)`);
  const handleCenter = dir => ev(`(()=>{const h=document.querySelector(
    '#ux-handles [data-handle-dir="${dir}"]'); if(!h) return null;
    const r=h.getBoundingClientRect();
    return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)};})()`);
  /* 真實滑鼠拖曳：down -> 多步 move -> up */
  async function drag(from, dx, dy, modifiers) {
    if (!from) return;
    const mods = modifiers || [];
    wc.sendInputEvent({ type: 'mouseDown', x: from.x, y: from.y, button: 'left', clickCount: 1, modifiers: mods });
    await sleep(150);
    for (let i = 1; i <= 5; i++) {
      wc.sendInputEvent({ type: 'mouseMove', x: Math.round(from.x + dx * i / 5),
        y: Math.round(from.y + dy * i / 5), button: 'left', modifiers: mods });
      await sleep(80);
    }
    wc.sendInputEvent({ type: 'mouseUp', x: from.x + dx, y: from.y + dy, button: 'left', clickCount: 1, modifiers: mods });
    await sleep(600);
  }
  async function clickAt(pt) {
    wc.sendInputEvent({ type: 'mouseDown', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
    await sleep(120);
    wc.sendInputEvent({ type: 'mouseUp', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
    await sleep(600);
  }
  const pdfClient = (x, y) => ev(`(()=>{const r=document.querySelector('#overlay').getBoundingClientRect();
    const v=window.AppBridge.pdfToView(${x},${y});
    return {x:Math.round(r.left+v[0]),y:Math.round(r.top+v[1])};})()`);
  try {
    check('載入', await waitFor('!!window.AppBridge'));
    await ev(`(async()=>{const f=await window.api.readFilePath(${JSON.stringify(FIXTURE)});
      await window.AppBridge.openDocument(f.name,f.bytes,f.path,false);})()`);
    check('文件開啟', await waitFor('window.AppBridge.pages.length===1'));
    await sleep(800);

    /* 1) 不在選取工具（手形）時 Ctrl+V 貼上圖片 */
    await ev(`window.AppBridge.setTool('hand'); if(document.activeElement) document.activeElement.blur();`);
    clipboard.writeImage(solidImage(200, 120));
    check('剪貼簿確有圖片', !clipboard.readImage().isEmpty());
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'V', modifiers: ['control'] });
    await sleep(120);
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'V', modifiers: ['control'] });
    check('貼上圖片物件加入', await waitFor(
      `window.AppBridge.pages[0].anns.some(a=>a.type==='image')`));
    await sleep(700);
    let a = await imgAnn();
    check('貼上後圖片被選取且切到選取工具',
      a && a.selected && a.tool === 'select', JSON.stringify(a));
    let dirs = await handleDirs();
    check('貼上後現地顯示 8 個調整大小控制點（四角+四邊）',
      ['nw','n','ne','w','e','sw','s','se'].every(d => dirs.includes(d)),
      dirs.join(','));

    /* 2) 真實拖曳右下角點（se）：寬高都變大，左邊與上邊不動 */
    const before = a;
    let c = await handleCenter('se');
    check('se 控制點在畫面上（貼在可見區、未落在視窗外）',
      !!c && c.x > 0 && c.x < 1600 && c.y > 0 && c.y < 972, JSON.stringify(c));
    await drag(c, 60, 40);
    a = await imgAnn();
    check('拖 se 角點：寬高變大',
      a.w > before.w + 60 / before.scale * 0.6 && a.h > before.h + 40 / before.scale * 0.6,
      JSON.stringify({ before, after: a }));
    check('拖 se 角點：左邊 x 與上邊 y+h 不動',
      Math.abs(a.x - before.x) < 1.5 && Math.abs((a.y + a.h) - (before.y + before.h)) < 1.5,
      JSON.stringify({ before, after: a }));

    /* 3) 真實拖曳右邊點（e）：只改寬 */
    const b2 = a;
    c = await handleCenter('e');
    await drag(c, 36, 0);
    a = await imgAnn();
    check('拖 e 邊點：只改寬、高不變',
      a.w > b2.w + 36 / b2.scale * 0.6 && Math.abs(a.h - b2.h) < 1.5,
      JSON.stringify({ before: b2, after: a }));

    /* 4) 真實拖曳上邊點（n）：只改高 */
    const b3 = a;
    c = await handleCenter('n');
    await drag(c, 0, -36);
    a = await imgAnn();
    check('拖 n 邊點：只改高、寬不變',
      a.h > b3.h + 36 / b3.scale * 0.6 && Math.abs(a.w - b3.w) < 1.5,
      JSON.stringify({ before: b3, after: a }));

    /* 5) Shift+拖 se 角點：等比例 */
    const b4 = a, ratio4 = b4.w / b4.h;
    c = await handleCenter('se');
    await drag(c, 54, 6, ['shift']);
    a = await imgAnn();
    check('Shift+拖角點：等比例放大',
      a.w > b4.w + 20 && Math.abs(a.w / a.h - ratio4) < 0.03,
      JSON.stringify({ before: b4, after: a, ratio4 }));

    /* 6) 點空白取消選取（控制點消失），點圖片重新選取（控制點回來） */
    await clickAt(await pdfClient(45, 800));
    dirs = await handleDirs();
    check('點空白取消選取、控制點消失',
      dirs.filter(d => d !== 'rotate').length === 0, dirs.join(','));
    a = await imgAnn();
    await clickAt(await pdfClient(a.x + a.w / 2, a.y + a.h / 2));
    dirs = await handleDirs();
    a = await imgAnn();
    check('點圖片重新選取、8 控制點回來',
      a.selected && ['nw','n','ne','w','e','sw','s','se'].every(d => dirs.includes(d)),
      dirs.join(',') + ' ' + JSON.stringify(a));

    /* 7) 存檔重開：頁面圖片尺寸/位置與調整後一致 */
    const finalAnn = a;
    const reopened = await ev(`(async()=>{
      const bytes = await window.AppBridge.buildOutput(null);
      await window.AppBridge.openDocument('reopened.pdf', bytes, null, true);
      await new Promise(r=>setTimeout(r,600));
      const imgs = await window.UxLayer.pageImages(0);
      return { len: bytes.length, imgs: imgs.map(i=>({x:i.x,y:i.y,w:i.w,h:i.h})) };
    })()`);
    const placed = (reopened.imgs || []).slice().sort((p, q) => q.w * q.h - p.w * p.h)[0];
    check('存檔重開：圖片尺寸正確',
      !!placed && Math.abs(placed.w - finalAnn.w) < 2 && Math.abs(placed.h - finalAnn.h) < 2,
      JSON.stringify({ finalAnn, reopened }));
    check('存檔重開：圖片位置正確',
      !!placed && Math.abs(placed.x - finalAnn.x) < 2 && Math.abs(placed.y - finalAnn.y) < 2,
      JSON.stringify({ finalAnn, placed }));

    check('console error 0', errs.length === 0, errs.join('; ').slice(0, 200));
  } catch (e) { check('例外', false, e.stack || e.message); }
  const fail = results.filter(r => !r).length;
  console.log(fail ? `FAIL ${fail}/${results.length}` : `ALL PASS ${results.length}/${results.length}`);
  app.exit(fail ? 1 : 0);
});
