/* #406 既有向量線條編輯 UI 實測（真實滑鼠/鍵盤）：
   CAD CTM 縮小座標線條選取不粗藍、選取工具拖移、改色/粗細、Delete 刪除。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-vector-line-edit-test.js */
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
  const stream = doc.context.flateStream(
    'q 0.2 0 0 0.2 0 0 cm 1 0 0 RG 5 w 500 3500 m 1500 3500 l S ' +
    '0 0 1 RG 500 3000 m 1500 3000 l S Q ' +
    '0 0 0 RG 1 w 250 450 m 250 505 295 550 350 550 c ' +
    '405 550 450 505 450 450 c 450 395 405 350 350 350 c ' +
    '295 350 250 395 250 450 c h S');
  page.node.set(L.PDFName.of('Contents'), doc.context.register(stream));
  const bytes = await doc.save();
  await js(`window.__f = new Uint8Array(${JSON.stringify(Array.from(bytes))})`);
  await js(`window.AppBridge.openDocument('cad-lines.pdf', window.__f, null, false)`);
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
    return p;
  };
  await js(`document.querySelector('[data-tool="select"]').click()`);
  await sleep(250);
  await click(200, 700);
  ok(await js(`!!window.AppBridge.selectedVector`), '#406 選取工具點 CTM 線條有選取');
  ok(await js(`document.querySelector('#v8-sh-lw') &&
    Math.abs(parseFloat(document.querySelector('#v8-sh-lw').value) - 1) < 0.01`),
    '#406 編輯器粗細顯示有效值 1pt（非原始 5）');
  ok(await js(`!document.querySelector('#props').hidden &&
    !!document.querySelector('#vprop-stroke') &&
    !!document.querySelector('#vprop-lw') &&
    !!document.querySelector('#vprop-opacity') &&
    !!document.querySelector('#vprop-fill')`),
    '#406 右側屬性面板顯示填充/不透明度/邊框色彩/邊框寬度');
  ok(await js(`(()=>{const B=window.AppBridge,sv=B.selectedVector;
    const hs=B.vectorHandles(sv.shape,B.vectorEditOf(B.pages[0],sv.shape.index));
    return hs.filter(h=>h.kind==='endpoint').length===2 &&
      hs.filter(h=>h.kind==='midpoint').length===1;})()`),
    '#406 線條控制點=2 端點+1 中點（無大外框）');
  // 拖中點移動整條（真實滑鼠，起點即線中點）
  const p0 = await pt(200, 700);
  win.webContents.sendInputEvent({ type: 'mouseDown', x: p0.x, y: p0.y, button: 'left', clickCount: 1 });
  await sleep(200);
  for (let i = 1; i <= 5; i++) {
    win.webContents.sendInputEvent({ type: 'mouseMove', x: p0.x + i * 10, y: p0.y + i * 8 });
    await sleep(90);
  }
  win.webContents.sendInputEvent({ type: 'mouseUp', x: p0.x + 50, y: p0.y + 40, button: 'left', clickCount: 1 });
  await sleep(600);
  const moved = await js(`JSON.stringify(window.AppBridge.pages[0].vectorEdits || [])`);
  const mv = JSON.parse(moved)[0] || {};
  ok(mv.dx > 5 && mv.dy < -5, '#406 選取工具拖移線條 dx/dy=' + mv.dx + '/' + mv.dy);
  // 右側面板即時改邊框色彩/寬度/不透明度，左側同步
  await js(`(()=>{const set=(sel,v)=>{const el=document.querySelector(sel);
      el.value=v; el.dispatchEvent(new Event('input',{bubbles:true}));};
    set('#vprop-stroke','#00aa00'); set('#vprop-lw','3');
    set('#vprop-opacity-num','50');})()`);
  await sleep(500);
  const styled = JSON.parse(await js(`JSON.stringify(window.AppBridge.pages[0].vectorEdits || [])`))[0] || {};
  ok(styled.stroke === '#00aa00' && styled.lineWidth === 3 && styled.opacity === 0.5,
    '#406 右側改色/寬度/不透明度生效 ' + styled.stroke + '/' + styled.lineWidth + '/' + styled.opacity);
  ok(await js(`document.querySelector('#v8-sh-stroke').value==='#00aa00' &&
    parseFloat(document.querySelector('#v8-sh-lw').value)===3`),
    '#406 左側編輯器與右側面板即時同步');
  // 拖端點改形狀（真實滑鼠）：左端點往右下拖，右端點不動
  const ep = await pt(100 + styled.dx, 700 + styled.dy);
  win.webContents.sendInputEvent({ type: 'mouseDown', x: ep.x, y: ep.y, button: 'left', clickCount: 1 });
  await sleep(200);
  for (let i = 1; i <= 4; i++) {
    win.webContents.sendInputEvent({ type: 'mouseMove', x: ep.x + i * 8, y: ep.y + i * 6 });
    await sleep(90);
  }
  win.webContents.sendInputEvent({ type: 'mouseUp', x: ep.x + 32, y: ep.y + 24, button: 'left', clickCount: 1 });
  await sleep(500);
  const reshaped = JSON.parse(await js(`JSON.stringify(window.AppBridge.pages[0].vectorEdits || [])`))[0] || {};
  ok(reshaped.points && reshaped.points[0][0] > 110 && reshaped.points[1][0] === 300,
    '#406 拖端點改形狀、另一端不動 ' + JSON.stringify(reshaped.points));
  // Ctrl+Z 復原端點拖曳
  await js(`document.activeElement && document.activeElement.blur()`);
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Z', modifiers: ['control'] });
  await sleep(150);
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Z', modifiers: ['control'] });
  await sleep(600);
  const undone = JSON.parse(await js(`JSON.stringify(window.AppBridge.pages[0].vectorEdits || [])`))[0] || {};
  ok(!undone.points && undone.stroke === '#00aa00',
    '#406 Ctrl+Z 復原端點、保留改色');
  // 取消選取後編輯仍在（預覽遮原線，不殘留）
  await click(500, 200);
  ok(await js(`!window.AppBridge.selectedVector &&
    (window.AppBridge.pages[0].vectorEdits || []).length === 1 &&
    document.querySelector('#props').hidden`),
    '#406 取消選取後編輯保留、不回復、面板收起');
  // 圓形：點圓周選取，右側開填充+改色，拖東邊中點放大
  await click(350, 550);
  ok(await js(`!!window.AppBridge.selectedVector &&
    window.AppBridge.selectedVector.shape.index===2 &&
    !document.querySelector('#props').hidden`),
    '#406 選取圓形、右側面板顯示');
  await js(`(()=>{const f=document.querySelector('#vprop-fill');
    f.value='#ffee58'; f.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await sleep(400);
  const circEdit = JSON.parse(await js(`JSON.stringify(
    (window.AppBridge.pages[0].vectorEdits||[]).find(e=>e.index===2)||{})`));
  ok(circEdit.paint === 'fillStroke' && circEdit.fill === '#ffee58',
    '#406 圓形右側填充即時生效');
  const mp = await pt(450, 450);
  win.webContents.sendInputEvent({ type: 'mouseDown', x: mp.x, y: mp.y, button: 'left', clickCount: 1 });
  await sleep(200);
  for (let i = 1; i <= 4; i++) {
    win.webContents.sendInputEvent({ type: 'mouseMove', x: mp.x + i * 10, y: mp.y });
    await sleep(90);
  }
  win.webContents.sendInputEvent({ type: 'mouseUp', x: mp.x + 40, y: mp.y, button: 'left', clickCount: 1 });
  await sleep(500);
  const circScaled = JSON.parse(await js(`JSON.stringify(
    (window.AppBridge.pages[0].vectorEdits||[]).find(e=>e.index===2)||{})`));
  ok(circScaled.scaleX > 1.05, '#406 拖圓形邊中點放大 scaleX=' + circScaled.scaleX);
  // 真實程式截圖：圓形選取（細高亮＋端點/中點）＋右側屬性面板
  await sleep(400);
  const shot = await win.webContents.capturePage();
  fs.mkdirSync(path.join(ROOT, '..', '..', 'your_files'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, '..', '..', 'your_files',
    'vector-line-edit-406.png'), shot.toPNG());
  // 選第二條線 Delete 刪除
  await click(200, 600);
  ok(await js(`!!window.AppBridge.selectedVector`), '#406 選取第二條線');
  await js(`document.activeElement && document.activeElement.blur()`);
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Delete' });
  await sleep(150);
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Delete' });
  await sleep(600);
  const edits = JSON.parse(await js(`JSON.stringify(window.AppBridge.pages[0].vectorEdits || [])`));
  ok(edits.some(e => e.index === 1 && e.delete), '#406 Delete 刪除線條');
  // 存檔真改寫、重開一致（頁內解析輸出內容串流）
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
    const res = page.node.Resources();
    const egs = res && res.lookup(PDFLib.PDFName.of('ExtGState'));
    return JSON.stringify({ n: shapes.length,
      line: shapes[0] && { stroke: shapes[0].stroke, lw: shapes[0].lineWidth,
        opacity: shapes[0].opacity, bbox: shapes[0].bbox },
      circ: shapes[1] && { paint: shapes[1].paint, fill: shapes[1].fill },
      hasGs: !!(egs && egs.lookup(PDFLib.PDFName.of('PWDV50'))) });
  })()`));
  ok(reopened.n === 2 && reopened.line.lw === 3 && reopened.line.opacity === 0.5 &&
    reopened.hasGs && reopened.circ.paint === 'fillStroke',
    '#406 存檔重開一致（刪線無殘留/改色寬度不透明度/圓形填充） ' + JSON.stringify(reopened));
  const img = await win.webContents.capturePage();
  fs.mkdirSync(path.join(ROOT, '..', '..', 'your_files'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, '..', '..', 'your_files', 'vector-line-edit-preview.png'),
    img.toPNG());
  ok(errors.length === 0, 'console error 0' + (errors.length ? ': ' + errors[0] : ''));
  console.log(pass + ' pass, ' + fail + ' fail');
  app.exit(fail ? 1 : 0);
});
