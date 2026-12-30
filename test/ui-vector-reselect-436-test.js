/* #436 線條移動後重新選取 UI 實測（真實滑鼠/鍵盤）：
   移動/節點編輯/縮放/刪除後取消選取，點新位置要選得到、點舊空位置選不到。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-vector-reselect-436-test.js */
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
  /* index0 紅水平線 y700、index1 藍水平線 y600、index2 綠水平線 y500、
     index3 描邊矩形 x100-200 y300-380、index4 填色三角形（箭頭類） */
  const stream = doc.context.flateStream(
    '1 0 0 RG 2 w 100 700 m 300 700 l S ' +
    '0 0 1 RG 100 600 m 300 600 l S ' +
    '0 0.6 0 RG 100 500 m 300 500 l S ' +
    '0 0 0 RG 100 300 100 80 re S ' +
    '1 0.5 0 rg 400 700 m 460 700 l 430 650 l h f');
  page.node.set(L.PDFName.of('Contents'), doc.context.register(stream));
  const bytes = await doc.save();
  await js(`window.__f = new Uint8Array(${JSON.stringify(Array.from(bytes))})`);
  await js(`window.AppBridge.openDocument('reselect.pdf', window.__f, null, false)`);
  await sleep(1200);
  await js(`window.AppBridge.fitPage()`);
  await sleep(600);
  const pt = async (pdfX, pdfY) => js(`(()=>{const h=document.querySelector('#overlay');
    const b=h.getBoundingClientRect();
    return {x:Math.round(b.left+(${pdfX}/595)*b.width),
            y:Math.round(b.top+((842-${pdfY})/842)*b.height)}})()`);
  const click = async (pdfX, pdfY) => {
    const p = await pt(pdfX, pdfY);
    win.webContents.sendInputEvent({ type: 'mouseDown', x: p.x, y: p.y, button: 'left', clickCount: 1 });
    await sleep(150);
    win.webContents.sendInputEvent({ type: 'mouseUp', x: p.x, y: p.y, button: 'left', clickCount: 1 });
    await sleep(900);
  };
  const drag = async (x1, y1, x2, y2) => {
    const a = await pt(x1, y1), b = await pt(x2, y2);
    win.webContents.sendInputEvent({ type: 'mouseDown', x: a.x, y: a.y, button: 'left', clickCount: 1 });
    await sleep(250);
    for (let i = 1; i <= 6; i++) {
      win.webContents.sendInputEvent({ type: 'mouseMove',
        x: Math.round(a.x + (b.x - a.x) * i / 6),
        y: Math.round(a.y + (b.y - a.y) * i / 6) });
      await sleep(90);
    }
    win.webContents.sendInputEvent({ type: 'mouseUp', x: b.x, y: b.y, button: 'left', clickCount: 1 });
    await sleep(600);
  };
  const selIdx = async () => js(
    `window.AppBridge.selectedVector ? window.AppBridge.selectedVector.shape.index : -1`);
  const editOf = async (idx) => JSON.parse(await js(
    `JSON.stringify((window.AppBridge.pages[0].vectorEdits||[]).find(e=>e.index===${idx})||{})`));

  await js(`document.querySelector('[data-tool="select"]').click()`);
  await sleep(250);

  /* 1) 移動紅線：(200,700) -> 約 (260,640)，取消選取後點新/舊位置 */
  await click(200, 700);
  ok(await selIdx() === 0, '選取紅線 index0');
  await drag(200, 700, 260, 640);
  const mv = await editOf(0);
  ok(mv.dx > 40 && mv.dy < -40, '拖移紅線 dx/dy=' + mv.dx + '/' + mv.dy);
  const newX = 200 + mv.dx, newY = 700 + mv.dy;
  await click(520, 150);
  ok(await selIdx() === -1, '點空白取消選取');
  await click(newX, newY);
  ok(await selIdx() === 0, '移動後點新位置選得到紅線（' +
    Math.round(newX) + ',' + Math.round(newY) + '）sel=' + await selIdx());
  await click(520, 150);
  await click(200, 700);
  ok(await selIdx() === -1, '移動後點舊空位置選不到（sel=' + await selIdx() + '）');

  /* 2) 方向鍵移動後同樣要更新：先在新位置選回，Shift+下移兩次共 20pt
     （垂直於水平線，舊點才真的離開線身超過容差） */
  await click(newX, newY);
  ok(await selIdx() === 0, '再次點新位置選回紅線');
  await js(`document.activeElement && document.activeElement.blur()`);
  for (let i = 0; i < 2; i++) {
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Down', modifiers: ['shift'] });
    await sleep(150);
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Down', modifiers: ['shift'] });
    await sleep(300);
  }
  const mv2 = await editOf(0);
  ok(mv2.dy < mv.dy - 15, 'Shift+方向鍵移動 dy=' + mv.dy + '->' + mv2.dy);
  await click(520, 150);
  await click(newX, 700 + mv2.dy);
  ok(await selIdx() === 0, '方向鍵移動後點新位置選得到');
  await click(520, 150);
  await click(newX, newY);
  ok(await selIdx() === -1, '方向鍵移動後點前一位置選不到（sel=' + await selIdx() + '）');

  /* 3) 填色三角形移動：點內部選取、拖移、點新內部/舊內部 */
  await click(430, 683);
  ok(await selIdx() === 4, '選取填色三角形 index4 sel=' + await selIdx());
  await drag(430, 683, 430, 563);
  const tri = await editOf(4);
  ok(tri.dy < -90, '拖移三角形 dy=' + tri.dy);
  await click(520, 150);
  await click(430, 683 + tri.dy);
  ok(await selIdx() === 4, '填色形狀移動後點新位置選得到 sel=' + await selIdx());
  await click(520, 150);
  await click(430, 683);
  ok(await selIdx() === -1, '填色形狀移動後點舊位置選不到 sel=' + await selIdx());

  /* 4) 節點編輯綠線：左端點 (100,500)->(100,420) 變斜線 */
  await click(200, 500);
  ok(await selIdx() === 2, '選取綠線 index2');
  await drag(100, 500, 100, 420);
  const grn = await editOf(2);
  ok(grn.points && grn.points[0][1] < 450, '拖端點改形狀 points=' + JSON.stringify(grn.points));
  await click(520, 150);
  await click(200, 460);
  ok(await selIdx() === 2, '節點編輯後點新斜線選得到 sel=' + await selIdx());
  await click(520, 150);
  await click(150, 500);
  ok(await selIdx() === -1, '節點編輯後點舊水平位置選不到 sel=' + await selIdx());

  /* 5) 縮放矩形：東邊中點 (200,340)->(280,340) */
  await click(150, 380);
  ok(await selIdx() === 3, '選取矩形 index3 sel=' + await selIdx());
  await drag(200, 340, 280, 340);
  const rect = await editOf(3);
  ok(rect.scaleX > 1.4, '拖邊中點放大 scaleX=' + rect.scaleX);
  const eastX = 100 + 100 * (rect.scaleX || 1);
  await click(520, 150);
  await click(eastX, 340);
  ok(await selIdx() === 3, '縮放後點新東邊選得到 sel=' + await selIdx());
  await click(520, 150);
  await click(200, 340);
  ok(await selIdx() === -1, '縮放後點舊東邊（框內空處）選不到 sel=' + await selIdx());

  /* 6) 刪除藍線後點舊位置不能選到已刪形狀 */
  await click(200, 600);
  ok(await selIdx() === 1, '選取藍線 index1');
  await js(`document.activeElement && document.activeElement.blur()`);
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Delete' });
  await sleep(150);
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Delete' });
  await sleep(600);
  ok((await editOf(1)).delete === true, 'Delete 刪除藍線');
  ok(await selIdx() === -1, '刪除後選取清除 sel=' + await selIdx());
  await click(200, 600);
  ok(await selIdx() === -1, '刪除後點舊位置選不到已刪線條 sel=' + await selIdx());

  ok(errors.length === 0, 'console error 0' + (errors.length ? ': ' + errors[0] : ''));
  console.log(pass + ' pass, ' + fail + ' fail');
  app.exit(fail ? 1 : 0);
});
