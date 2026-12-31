/* #465 線條滑鼠圈選多選＋多選移動無殘影（真實滑鼠）
   執行：xvfb-run -a npx electron --no-sandbox test/ui-marquee-select-465-test.js */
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
  /* 0 橘水平線 y600；1 粉紅垂直線 x300；2 紅箭頭；3 藍水平線 y400 */
  const stream = doc.context.flateStream(
    '1 0.5 0 RG 3 w 100 600 m 480 600 l S ' +
    '1 0 1 RG 3 w 300 500 m 300 700 l S ' +
    '1 0 0 rg 480 592 m 510 600 l 480 608 l h f ' +
    '0 0 1 RG 3 w 100 400 m 400 400 l S');
  page.node.set(L.PDFName.of('Contents'), doc.context.register(stream));
  const bytes = await doc.save();
  await js(`window.__f = new Uint8Array(${JSON.stringify(Array.from(bytes))})`);
  await js(`window.AppBridge.openDocument('marquee.pdf', window.__f, null, false)`);
  await sleep(1200);
  await js(`window.AppBridge.fitPage()`);
  await sleep(600);
  const pt = async (pdfX, pdfY) => js(`(()=>{const h=document.querySelector('#overlay');
    const b=h.getBoundingClientRect();
    return {x:Math.round(b.left+(${pdfX}/595)*b.width),
            y:Math.round(b.top+((842-${pdfY})/842)*b.height)}})()`);
  const dragPdf = async (x1, y1, x2, y2, modifiers) => {
    const a = await pt(x1, y1), b = await pt(x2, y2);
    win.webContents.sendInputEvent({ type: 'mouseDown', x: a.x, y: a.y, button: 'left', clickCount: 1, modifiers: modifiers || [] });
    await sleep(200);
    for (let i = 1; i <= 6; i++) {
      win.webContents.sendInputEvent({ type: 'mouseMove',
        x: Math.round(a.x + (b.x - a.x) * i / 6),
        y: Math.round(a.y + (b.y - a.y) * i / 6), modifiers: modifiers || [] });
      await sleep(90);
    }
    win.webContents.sendInputEvent({ type: 'mouseUp', x: b.x, y: b.y, button: 'left', clickCount: 1, modifiers: modifiers || [] });
    await sleep(900);
  };
  await js(`document.querySelector('[data-tool="select"]').click()`);
  await sleep(250);
  // 圈選橘線+垂直線+箭頭（不含藍線）
  await dragPdf(80, 720, 530, 550);
  ok(await js(`window.AppBridge.selectedVectors.length===3`),
    '#465 圈選一次選3個線/箭頭，實際=' + await js(`window.AppBridge.selectedVectors.length`));
  // Shift 圈選藍線加選
  await dragPdf(80, 440, 430, 360, ['shift']);
  ok(await js(`window.AppBridge.selectedVectors.length===4`),
    '#465 Shift 圈選加選共4個，實際=' + await js(`window.AppBridge.selectedVectors.length`));
  // 拖藍線整組移動
  const before = JSON.parse(await js(`JSON.stringify(window.AppBridge.pages[0].vectorEdits||[])`));
  const dxOf = (arr, i) => (arr.find(e => e.index === i) || {}).dx || 0;
  await dragPdf(200, 400, 245, 365);
  const after = JSON.parse(await js(`JSON.stringify(window.AppBridge.pages[0].vectorEdits||[])`));
  const ds = [0, 1, 2, 3].map(i => dxOf(after, i) - dxOf(before, i));
  ok(ds[3] > 10 && ds.every(d => Math.abs(d - ds[3]) < 0.01),
    '#465 圈選整組同量移動 ' + ds.join('/'));
  // 殘影：原橘線位置（150,600）不應再有橘色像素
  await sleep(400);
  const shot = await win.webContents.capturePage();
  const bmp = shot.toBitmap(); const size = shot.getSize();
  const cp = await pt(150, 600);
  let orange = false;
  for (let yy = cp.y - 2; yy <= cp.y + 2 && !orange; yy++)
    for (let xx = cp.x - 2; xx <= cp.x + 2; xx++) {
      const o = (yy * size.width + xx) * 4;
      const b = bmp[o], g = bmp[o + 1], r = bmp[o + 2];
      if (r > 180 && g > 70 && g < 190 && b < 90) orange = true;
    }
  ok(!orange, '#465 多選移動後原處無橘線殘影（像素檢查）');
  // 註解+線條一起圈選，拖註解整組移動
  await js(`window.AppBridge.addAnn({type:'line',points:[[100,250],[300,250]],color:'#008000',lineWidth:3,opacity:1})`);
  await sleep(300);
  await dragPdf(80, 290, 430, 210);
  ok(await js(`window.AppBridge.multiSel.size===1`),
    '#465 圈選含註解，multiSel=' + await js(`window.AppBridge.multiSel.size`));
  // 上方藍線已移到 y~365，不在此框；框內應只有註解，改圈含藍線+註解
  await dragPdf(80, 400, 500, 210);
  const vecBefore = JSON.parse(await js(`JSON.stringify(window.AppBridge.pages[0].vectorEdits||[])`));
  ok(await js(`window.AppBridge.multiSel.size===1 && window.AppBridge.selectedVectors.length>=1`),
    '#465 註解+線條一起圈選 vec=' + await js(`window.AppBridge.selectedVectors.length`));
  await dragPdf(200, 250, 240, 225);
  const vecAfter = JSON.parse(await js(`JSON.stringify(window.AppBridge.pages[0].vectorEdits||[])`));
  const movedVec = [0, 1, 2, 3].some(i =>
    Math.abs(dxOf(vecAfter, i) - dxOf(vecBefore, i)) > 5);
  ok(movedVec, '#465 拖已多選註解，線條一起移動（不留原處）');
  ok(errors.length === 0, 'console error 0' + (errors.length ? ': ' + errors[0] : ''));
  console.log(pass + ' pass, ' + fail + ' fail');
  app.exit(fail ? 1 : 0);
});
