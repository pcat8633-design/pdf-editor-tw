/* 跨頁連續選字複製 UI 實測：單頁連續 / 雙頁連續模式，
   預設「選擇」(select) 工具跨頁拖曳選字後 Ctrl+C，
   斷言選取文字與剪貼簿都含兩頁內容、兩頁都有選取高亮。
   真實滑鼠拖曳（sendInputEvent）+ 真剪貼簿。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-crosspage-select-test.js */
const { app, BrowserWindow, ipcMain, clipboard, nativeImage } = require('electron');
const fs = require('fs'); const path = require('path');
const L = require('@cantoo/pdf-lib');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox'); app.disableHardwareAcceleration();
const FIXTURE = path.join(ROOT, '.tmp', 'crosspage-select-fixture.pdf');
const WORDS = ['ALPHAONE', 'BRAVOTWO', 'CHARLIETHREE', 'DELTAFOUR'];
async function makeFixture() {
  fs.mkdirSync(path.dirname(FIXTURE), { recursive: true });
  const doc = await L.PDFDocument.create();
  const font = await doc.embedFont(L.StandardFonts.Helvetica);
  for (let i = 0; i < 4; i++) {
    const p = doc.addPage([595, 842]);
    p.drawText(WORDS[i] + ' TOPLINE', { x: 60, y: 760, size: 28, font });
    p.drawText(WORDS[i] + ' MIDLINE', { x: 60, y: 420, size: 28, font });
    p.drawText(WORDS[i] + ' BOTTOMLINE', { x: 60, y: 80, size: 28, font });
  }
  fs.writeFileSync(FIXTURE, await doc.save());
}
let store = {};
ipcMain.handle('read-file-path', async (_e, p) => fs.existsSync(p)
  ? { name: 'cross.pdf', path: p, bytes: new Uint8Array(fs.readFileSync(p)) } : null);
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))));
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
  /* 某頁 holder 內 PDF 座標 (px,py) -> 視窗座標 */
  const pagePoint = (idx, px, py) => ev(`(()=>{
    const h=document.querySelector('#scroll-view .scroll-page[data-idx="${idx}"] canvas.ann');
    if(!h) return null;
    const r=h.getBoundingClientRect(); const sc=window.ScrollView.getScale();
    return {x:Math.round(r.left+${px}*sc), y:Math.round(r.top+(842-${py})*sc),
      rect:{l:r.left,t:r.top,w:r.width,h:r.height}, sc};})()`);
  const drag = async (from, to) => {
    wc.sendInputEvent({ type: 'mouseDown', x: from.x, y: from.y, button: 'left', clickCount: 1 });
    await sleep(500); /* 等文字載入（真人拖曳也有這段） */
    for (let i = 1; i <= 6; i++) {
      wc.sendInputEvent({ type: 'mouseMove',
        x: Math.round(from.x + (to.x - from.x) * i / 6),
        y: Math.round(from.y + (to.y - from.y) * i / 6), button: 'left' });
      await sleep(160);
    }
    wc.sendInputEvent({ type: 'mouseUp', x: to.x, y: to.y, button: 'left', clickCount: 1 });
    await sleep(700);
  };
  const selInfo = () => ev(`(()=>{const s=window.AppBridge.selection;
    const boxes={};
    document.querySelectorAll('#scroll-view .scroll-page').forEach(h=>{
      boxes[h.dataset.idx]=h.querySelectorAll('.sel-box-continuous').length;});
    return {text:s?s.text:null, page:s?s.page:null,
      pages:s?(s.pages||[s.page]):null, boxes,
      tool:window.AppBridge.tool, mode:window.AppBridge.viewMode};})()`);
  const ctrlC = async () => {
    clipboard.writeText('SENTINEL-BEFORE-COPY');
    await ev(`if(document.activeElement) document.activeElement.blur();`);
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'C', modifiers: ['control'] });
    await sleep(150);
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'C', modifiers: ['control'] });
    await sleep(600);
    return clipboard.readText();
  };
  try {
    check('載入', await waitFor('!!window.AppBridge'));
    await ev(`(async()=>{const f=await window.api.readFilePath(${JSON.stringify(FIXTURE)});
      await window.AppBridge.openDocument(f.name,f.bytes,f.path,false);})()`);
    check('文件開啟', await waitFor('window.AppBridge.pages.length===4'));
    await sleep(800);

    /* ---- 單頁連續：p1 底部行 -> p2 頂部行（預設 select 工具） ---- */
    await ev(`window.AppBridge.setViewMode('scroll')`);
    await sleep(900);
    await ev(`window.ScrollView.setScale(0.5);
      document.querySelector('#scroll-view').scrollTop=0;
      window.AppBridge.setTool('select');`);
    await sleep(900);
    let a = await pagePoint(0, 55, 88);   /* p1 BOTTOMLINE 起點 */
    let b = await pagePoint(1, 420, 768); /* p2 TOPLINE 尾端 */
    check('單頁連續兩頁都在畫面上', !!a && !!b &&
      b.y < 940 && a.y > 0, JSON.stringify({ a, b }));
    await drag(a, b);
    let info = await selInfo();
    check('單頁連續跨頁選字含第1頁底部', !!info.text && info.text.includes('ALPHAONE BOTTOMLINE'),
      JSON.stringify(info));
    check('單頁連續跨頁選字含第2頁頂部', !!info.text && info.text.includes('BRAVOTWO TOPLINE'),
      JSON.stringify(info));
    check('單頁連續跨頁選字不含第1頁頂部（起點在底部）',
      !!info.text && !info.text.includes('ALPHAONE TOPLINE'), JSON.stringify(info));
    check('單頁連續兩頁都有選取高亮',
      info.boxes['0'] > 0 && info.boxes['1'] > 0, JSON.stringify(info.boxes));
    let copied = await ctrlC();
    check('單頁連續 Ctrl+C 剪貼簿含兩頁內容',
      copied.includes('ALPHAONE BOTTOMLINE') && copied.includes('BRAVOTWO TOPLINE'),
      JSON.stringify(copied));

    /* 反向拖曳：p2 頂部 -> p1 底部，文字仍依閱讀順序 */
    await ev(`window.AppBridge.setTextSelection(null,true);
      document.querySelector('#scroll-view').scrollTop=0;`);
    await sleep(500);
    a = await pagePoint(1, 420, 768);
    b = await pagePoint(0, 55, 88);
    await drag(a, b);
    info = await selInfo();
    check('單頁連續反向跨頁選字含兩頁且順序正確',
      !!info.text && info.text.includes('ALPHAONE BOTTOMLINE') &&
      info.text.includes('BRAVOTWO TOPLINE') &&
      info.text.indexOf('ALPHAONE') < info.text.indexOf('BRAVOTWO'),
      JSON.stringify(info));

    /* ---- 雙頁連續：左頁 p1 底部 -> 右頁 p2 頂部 ---- */
    await ev(`window.AppBridge.setViewMode('two-scroll')`);
    await sleep(900);
    await ev(`window.ScrollView.setScale(0.6);
      document.querySelector('#scroll-view').scrollTop=0;
      window.AppBridge.setTool('select');
      window.AppBridge.setTextSelection(null,true);`);
    await sleep(900);
    a = await pagePoint(0, 55, 88);
    b = await pagePoint(1, 420, 768);
    check('雙頁連續左右頁都在畫面上', !!a && !!b && b.x > a.x,
      JSON.stringify({ a, b }));
    await drag(a, b);
    info = await selInfo();
    check('雙頁連續跨頁選字含左頁底部', !!info.text && info.text.includes('ALPHAONE BOTTOMLINE'),
      JSON.stringify(info));
    check('雙頁連續跨頁選字含右頁頂部', !!info.text && info.text.includes('BRAVOTWO TOPLINE'),
      JSON.stringify(info));
    check('雙頁連續兩頁都有選取高亮',
      info.boxes['0'] > 0 && info.boxes['1'] > 0, JSON.stringify(info.boxes));
    copied = await ctrlC();
    check('雙頁連續 Ctrl+C 剪貼簿含兩頁內容',
      copied.includes('ALPHAONE BOTTOMLINE') && copied.includes('BRAVOTWO TOPLINE'),
      JSON.stringify(copied));

    /* 雙頁連續跨列：p2 底部 -> p3 頂部（下一列左頁） */
    await ev(`window.AppBridge.setTextSelection(null,true);`);
    await sleep(400);
    a = await pagePoint(1, 55, 88);
    b = await pagePoint(2, 420, 768);
    if (a && b && b.y < 940) {
      await drag(a, b);
      info = await selInfo();
      check('雙頁連續跨列選字含第2頁底部與第3頁頂部',
        !!info.text && info.text.includes('BRAVOTWO BOTTOMLINE') &&
        info.text.includes('CHARLIETHREE TOPLINE'), JSON.stringify(info));
      copied = await ctrlC();
      check('雙頁連續跨列 Ctrl+C 剪貼簿含兩頁內容',
        copied.includes('BRAVOTWO BOTTOMLINE') && copied.includes('CHARLIETHREE TOPLINE'),
        JSON.stringify(copied));
    } else {
      check('雙頁連續跨列兩頁都在畫面上', false, JSON.stringify({ a, b }));
    }

    /* 同頁選字回歸：跨頁改動不能弄壞單頁選取 */
    await ev(`window.AppBridge.setViewMode('scroll')`);
    await sleep(900);
    await ev(`window.ScrollView.setScale(0.5);
      document.querySelector('#scroll-view').scrollTop=0;
      window.AppBridge.setTool('select');
      window.AppBridge.setTextSelection(null,true);`);
    await sleep(900);
    a = await pagePoint(0, 55, 768);
    b = await pagePoint(0, 420, 768);
    await drag(a, b);
    info = await selInfo();
    check('同頁選字回歸（只含該行）',
      !!info.text && info.text.includes('ALPHAONE TOPLINE') &&
      !info.text.includes('MIDLINE'), JSON.stringify(info));

    /* 跨頁選取後螢光筆標記：兩頁都要有標記物件（放最後，標記會跳頁） */
    await ev(`window.AppBridge.setTextSelection(null,true);
      document.querySelector('#scroll-view').scrollTop=0;`);
    await sleep(500);
    a = await pagePoint(0, 55, 88);
    b = await pagePoint(1, 420, 768);
    await drag(a, b);
    await ev(`window.AppBridge.actions.hlSel()`);
    await sleep(500);
    const hl = await ev(`window.AppBridge.pages.map(p=>
      (p.anns||[]).filter(x=>x.type==='highlight').length)`);
    check('跨頁選取螢光筆標記兩頁都有', hl[0] === 1 && hl[1] === 1, JSON.stringify(hl));

    check('console error 0', errs.length === 0, errs.join('; ').slice(0, 200));
  } catch (e) { check('例外', false, e.stack || e.message); }
  const fail = results.filter(r => !r).length;
  console.log(fail ? `FAIL ${fail}/${results.length}` : `ALL PASS ${results.length}/${results.length}`);
  app.exit(fail ? 1 : 0);
});
