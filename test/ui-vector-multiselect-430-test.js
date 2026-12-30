/* #430 交叉線不被遮罩切斷＋Shift 多選線/箭頭一起移動（真實滑鼠）
   執行：xvfb-run -a npx electron --no-sandbox test/ui-vector-multiselect-430-test.js */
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
  'model-stop','model-status','model-runtime-install','list-printers','print-html','print-pdf',
  'print-images','model-delete'])
  ipcMain.handle(ch, async () => null);
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok', n); } else { fail++; console.log('  FAIL', n); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1500, height: 950, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true } });
  const errors = [];
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 3) errors.push(msg); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  await sleep(1500);
  const js = s => win.webContents.executeJavaScript(s);
  const L = require('@cantoo/pdf-lib');
  const doc = await L.PDFDocument.create();
  const page = doc.addPage([595, 842]);
  /* 0 橘水平線 y600；1 粉紅垂直線 x300 交叉；2 紅箭頭（獨立填色路徑）；
     3 藍水平線 y400 */
  const stream = doc.context.flateStream(
    '1 0.5 0 RG 2 w 100 600 m 480 600 l S ' +
    '1 0 1 RG 2 w 300 500 m 300 700 l S ' +
    '1 0 0 rg 480 592 m 510 600 l 480 608 l h f ' +
    '0 0 1 RG 2 w 100 400 m 400 400 l S');
  page.node.set(L.PDFName.of('Contents'), doc.context.register(stream));
  const bytes = await doc.save();
  await js(`window.__f = new Uint8Array(${JSON.stringify(Array.from(bytes))})`);
  await js(`window.AppBridge.openDocument('cross-lines.pdf', window.__f, null, false)`);
  await sleep(1200);
  await js(`window.AppBridge.fitPage()`);
  await sleep(600);
  const pt = async (pdfX, pdfY) => js(`(()=>{const h=document.querySelector('#overlay');
    const b=h.getBoundingClientRect();
    return {x:Math.round(b.left+(${pdfX}/595)*b.width),
            y:Math.round(b.top+((842-${pdfY})/842)*b.height)}})()`);
  const click = async (pdfX, pdfY, modifiers) => {
    const p = await pt(pdfX, pdfY);
    win.webContents.sendInputEvent({ type: 'mouseDown', x: p.x, y: p.y, button: 'left', clickCount: 1, modifiers: modifiers || [] });
    await sleep(150);
    win.webContents.sendInputEvent({ type: 'mouseUp', x: p.x, y: p.y, button: 'left', clickCount: 1, modifiers: modifiers || [] });
    await sleep(900);
    return p;
  };
  const drag = async (x1, y1, dxPx, dyPx) => {
    const p = await pt(x1, y1);
    win.webContents.sendInputEvent({ type: 'mouseDown', x: p.x, y: p.y, button: 'left', clickCount: 1 });
    await sleep(200);
    for (let i = 1; i <= 5; i++) {
      win.webContents.sendInputEvent({ type: 'mouseMove', x: p.x + dxPx * i / 5, y: p.y + dyPx * i / 5 });
      await sleep(90);
    }
    win.webContents.sendInputEvent({ type: 'mouseUp', x: p.x + dxPx, y: p.y + dyPx, button: 'left', clickCount: 1 });
    await sleep(600);
  };
  await js(`document.querySelector('[data-tool="select"]').click()`);
  await sleep(250);
  // 選粉紅垂直線並移開
  await click(300, 660);
  ok(await js(`window.AppBridge.selectedVectors.length===1 &&
    window.AppBridge.selectedVector.shape.index===1`), '#430 選取垂直線');
  await drag(300, 660, 45, 0);
  const e1 = JSON.parse(await js(`JSON.stringify(window.AppBridge.pages[0].vectorEdits||[])`))
    .find(e => e.index === 1) || {};
  ok(e1.dx > 20, '#430 垂直線已移開 dx=' + e1.dx);
  // 交叉處橘線不可被白色遮罩切斷：截圖取像素（原交叉點 300,600）
  await sleep(400);
  const shot = await win.webContents.capturePage();
  const bmp = shot.toBitmap(); const size = shot.getSize();
  const cp = await pt(300, 600);
  let orange = false;
  for (let yy = cp.y - 3; yy <= cp.y + 3 && !orange; yy++)
    for (let xx = cp.x - 3; xx <= cp.x + 3; xx++) {
      const o = (yy * size.width + xx) * 4; // BGRA
      const b = bmp[o], g = bmp[o + 1], r = bmp[o + 2];
      if (r > 180 && g > 70 && g < 190 && b < 90) orange = true;
    }
  ok(orange, '#430 交叉處橘線未被遮罩切斷（像素檢查）');
  // Shift 多選：箭頭＋藍線
  await click(492, 600, ['shift']);
  await click(200, 400, ['shift']);
  ok(await js(`window.AppBridge.selectedVectors.length===3`),
    '#430 Shift 多選線+箭頭共3個，實際=' + await js(`window.AppBridge.selectedVectors.length`));
  const before = JSON.parse(await js(`JSON.stringify(window.AppBridge.pages[0].vectorEdits||[])`));
  const dxOf = (arr, i) => (arr.find(e => e.index === i) || {}).dx || 0;
  // 拖藍線，整組一起移動
  await drag(200, 400, 36, 27);
  const after = JSON.parse(await js(`JSON.stringify(window.AppBridge.pages[0].vectorEdits||[])`));
  const dPink = dxOf(after, 1) - dxOf(before, 1);
  const dArrow = dxOf(after, 2) - dxOf(before, 2);
  const dBlue = dxOf(after, 3) - dxOf(before, 3);
  ok(dBlue > 10 && Math.abs(dPink - dBlue) < 0.01 && Math.abs(dArrow - dBlue) < 0.01,
    '#430 整組同量移動 pink/arrow/blue=' + dPink + '/' + dArrow + '/' + dBlue);
  // Shift 點藍線（新位置）取消多選
  const blueEdit = after.find(e => e.index === 3) || {};
  await click(200 + (blueEdit.dx || 0), 400 + (blueEdit.dy || 0), ['shift']);
  ok(await js(`window.AppBridge.selectedVectors.length===2`),
    '#430 Shift 再點取消一個，剩2個，實際=' + await js(`window.AppBridge.selectedVectors.length`));
  // 方向鍵整組移動
  const b2 = JSON.parse(await js(`JSON.stringify(window.AppBridge.pages[0].vectorEdits||[])`));
  await js(`document.activeElement && document.activeElement.blur()`);
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Right' });
  await sleep(150);
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Right' });
  await sleep(500);
  const a2 = JSON.parse(await js(`JSON.stringify(window.AppBridge.pages[0].vectorEdits||[])`));
  ok(Math.abs((dxOf(a2, 1) - dxOf(b2, 1)) - 1) < 0.01 &&
     Math.abs((dxOf(a2, 2) - dxOf(b2, 2)) - 1) < 0.01,
    '#430 方向鍵整組移動');
  // Delete 整組刪除，存檔重開：只剩橘線與藍線
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Delete' });
  await sleep(150);
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Delete' });
  await sleep(600);
  const reopened = JSON.parse(await js(`(async()=>{
    const out = await window.AppBridge.buildOutput();
    const doc = await PDFLib.PDFDocument.load(out);
    const page = doc.getPage(0);
    const contents = doc.context.lookup(page.node.get(PDFLib.PDFName.of('Contents')));
    const refs = contents && contents.asArray ? contents.asArray() : [page.node.get(PDFLib.PDFName.of('Contents'))];
    let text='';
    for (const r of refs) {
      const st = doc.context.lookup(r);
      const dec = PDFLib.decodePDFRawStream(st).decode();
      for (let i=0;i<dec.length;i+=8192) text += String.fromCharCode.apply(null, dec.subarray(i,i+8192));
    }
    const shapes = window.V8Core.parseVectorPaths(text);
    return JSON.stringify({ n: shapes.length,
      bboxes: shapes.map(s => s.bbox) });
  })()`));
  ok(reopened.n === 2, '#430 存檔重開剩2形狀（橘線+藍線） ' + JSON.stringify(reopened));
  ok(errors.length === 0, 'console error 0' + (errors.length ? ': ' + errors[0] : ''));
  console.log(pass + ' pass, ' + fail + ' fail');
  app.exit(fail ? 1 : 0);
});
