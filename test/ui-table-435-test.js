/* #435 表格 UI 真實輸入測試（sendInputEvent 真實滑鼠/鍵盤序列）：
   下拉選列欄、拖曳畫表、打字、Tab、多選改底色、拖格線、右鍵插入列、
   Ctrl+Z，以及五種檢視模式都能畫表。
   xvfb-run -a npx electron --no-sandbox test/ui-table-435-test.js */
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
  for (let i = 0; i < 4; i++) {
    const pg = doc.addPage([595, 842]);
    pg.drawText('PAGE ' + (i + 1), { x: 50, y: 780, size: 20, font });
  }
  fs.writeFileSync('/tmp/table-435.pdf', await doc.save());

  const win = new BrowserWindow({ width: 1500, height: 1000, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'),
      contextIsolation: true, nodeIntegration: false } });
  const errs = [];
  win.webContents.on('console-message', (_e, lv, m) => { if (lv >= 3) errs.push(m); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  const js = s => win.webContents.executeJavaScript(s);
  const wc = win.webContents;
  const mouse = (type, x, y, button) => wc.sendInputEvent(
    { type, x: Math.round(x), y: Math.round(y), button: button || 'left',
      clickCount: 1 });
  const clickAt = async (x, y, button) => {
    mouse('mouseMove', x, y); mouse('mouseDown', x, y, button);
    await sleep(60); mouse('mouseUp', x, y, button); await sleep(120);
  };
  const dragAt = async (x1, y1, x2, y2) => {
    mouse('mouseMove', x1, y1); mouse('mouseDown', x1, y1);
    for (let i = 1; i <= 6; i++) {
      mouse('mouseMove', x1 + (x2 - x1) * i / 6, y1 + (y2 - y1) * i / 6);
      await sleep(40);
    }
    mouse('mouseUp', x2, y2); await sleep(250);
  };
  const centerOf = sel => js(`(()=>{const el=document.querySelector(${JSON.stringify(sel)});
    if(!el)return null;const r=el.getBoundingClientRect();
    return {x:r.left+r.width/2,y:r.top+r.height/2,w:r.width,h:r.height,
      left:r.left,top:r.top};})()`);
  const key = async (keyCode, modifiers) => {
    wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers: modifiers || [] });
    await sleep(50);
    wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers: modifiers || [] });
    await sleep(120);
  };

  await sleep(1600);
  await js(`(async()=>{const a=await window.api.readFilePath('/tmp/table-435.pdf');
    await window.AppBridge.openDocument('T.pdf',a.bytes,a.path,false);})()`);
  await sleep(900);
  check('文件開啟', await js(`window.AppBridge.pages.length===4`));
  check('首頁有表格按鈕', await js(
    `!!document.querySelector('[data-panel="home"] [data-tool="table"]')`));

  /* 下拉選 3 列 x 4 欄 */
  const arrow = await centerOf('[data-panel="home"] [data-tool="table"]');
  const splitArrow = await js(`(()=>{const b=document.querySelector('[data-panel="home"] [data-tool="table"]');
    const a=b.closest('.split').querySelector('.split-arrow');
    const r=a.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()`);
  void arrow;
  await clickAt(splitArrow.x, splitArrow.y);
  await sleep(300);
  check('表格下拉開啟（格子預覽）', await js(
    `!document.getElementById('table-menu').hidden &&
     document.querySelectorAll('.tbl-grid-cell').length===48`));
  const gridCell = await centerOf('.tbl-grid-cell[data-r="3"][data-c="4"]');
  await clickAt(gridCell.x, gridCell.y);
  check('選好列欄進入表格工具', await js(
    `window.AppBridge.tool==='table' &&
     window.TableUI._state().pending.rows===3 &&
     window.TableUI._state().pending.cols===4`));

  /* 單頁：拖曳畫表 */
  const ov = await centerOf('#overlay');
  await dragAt(ov.left + 90, ov.top + 110, ov.left + 470, ov.top + 290);
  check('單頁拖曳建立表格', await js(
    `window.AppBridge.pages[0].anns.some(a=>a.type==='table'&&a.rows.length===3&&a.cols.length===4)`));
  check('第一格編輯器就緒', await js(
    `!!document.querySelector('.table-cell-editor')`));
  await wc.insertText('項目');
  await sleep(150);
  await key('Tab');
  await wc.insertText('12');
  await sleep(150);
  await key('Escape');
  check('打字＋Tab 跳格＋Esc', await js(
    `(()=>{const a=window.AppBridge.pages[0].anns.find(x=>x.type==='table');
      return a.cells[0][0].text==='項目'&&a.cells[0][1].text==='12';})()`));

  /* 多選拖曳框選兩格 + 屬性面板改底色 */
  const cellPts = await js(`(()=>{const B=window.AppBridge;
    const a=B.pages[0].anns.find(x=>x.type==='table');
    const ov=document.getElementById('overlay').getBoundingClientRect();
    const pt=(r,c)=>{const rect=window.TableCore.cellRect(a,r,c);
      const v=B.pdfToView(rect.x+rect.w/2,rect.y+rect.h/2);
      return {x:ov.left+v[0],y:ov.top+v[1]};};
    return {a:pt(1,0),b:pt(1,1),lineX:ov.left+B.pdfToView(a.x+a.cols[0],a.y)[0],
      midY:pt(1,0).y,cols0:a.cols[0]};})()`);
  await js(`window.AppBridge.setTool('select')`);
  await dragAt(cellPts.a.x, cellPts.a.y, cellPts.b.x, cellPts.b.y);
  check('拖曳框選 2 格', await js(
    `window.TableUI._state().sel.keys.length===2 &&
     document.getElementById('tbl-sel-info').textContent.includes('2 格')`));
  const sw = await centerOf('[data-bg="#fff59d"]');
  await clickAt(sw.x, sw.y);
  check('多選改底色隨選即改', await js(
    `(()=>{const a=window.AppBridge.pages[0].anns.find(x=>x.type==='table');
      return a.cells[1][0].bg==='#fff59d'&&a.cells[1][1].bg==='#fff59d';})()`));

  if (process.env.TABLE_SHOT) {
    const img = await win.capturePage();
    fs.writeFileSync(process.env.TABLE_SHOT, img.toPNG());
  }
  /* 拖格線改欄寬 */
  await dragAt(cellPts.lineX, cellPts.midY, cellPts.lineX + 36, cellPts.midY);
  check('拖格線改欄寬', await js(
    `window.AppBridge.pages[0].anns.find(x=>x.type==='table').cols[0] > ${cellPts.cols0} + 5`));

  /* 右鍵插入列 + Ctrl+Z */
  const rowsBefore = await js(
    `window.AppBridge.pages[0].anns.find(x=>x.type==='table').rows.length`);
  await clickAt(cellPts.a.x, cellPts.a.y, 'right');
  await sleep(300);
  check('右鍵選單出現', await js(
    `!!document.querySelector('.table-ctx-menu')`));
  const insItem = await js(`(()=>{const el=[...document.querySelectorAll('.table-ctx-menu .ux-menu-item')]
    .find(e=>e.textContent==='下方插入列');if(!el)return null;
    const r=el.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()`);
  await clickAt(insItem.x, insItem.y);
  check('右鍵下方插入列', await js(
    `window.AppBridge.pages[0].anns.find(x=>x.type==='table').rows.length===${rowsBefore + 1}`));
  await key('z', ['control']);
  await sleep(300);
  check('Ctrl+Z 復原插入列', await js(
    `window.AppBridge.pages[0].anns.find(x=>x.type==='table').rows.length===${rowsBefore}`));

  /* 五種檢視模式都能畫表 */
  const drawOn = async (canvasSel, label, yOff) => {
    await js(`window.AppBridge.setTool('table')`);
    await sleep(400);
    const c = await centerOf(canvasSel);
    if (!c) { check(label + ' 畫布存在', false); return; }
    const before = await js(
      `window.AppBridge.pages.reduce((s,p)=>s+p.anns.filter(a=>a.type==='table').length,0)`);
    await dragAt(c.left + 40, c.top + (yOff || 320), c.left + 240, c.top + (yOff || 320) + 130);
    const after = await js(
      `window.AppBridge.pages.reduce((s,p)=>s+p.anns.filter(a=>a.type==='table').length,0)`);
    check(label + ' 能畫表格', after === before + 1,
      'before=' + before + ' after=' + after);
    await key('Escape');
    await js(`window.TableUI.closeEditor()`);
  };
  await js(`window.AppBridge.setViewMode('two')`); await sleep(900);
  /* 既有行為：切雙頁後需再 renderPage 右頁才顯示（原快照同樣，見 PR 說明） */
  await js(`window.AppBridge.renderPage()`); await sleep(900);
  await drawOn('#overlay2', '雙頁右頁');
  await js(`window.AppBridge.setViewMode('scroll')`); await sleep(1200);
  await drawOn('#scroll-view .scroll-page[data-idx="0"] canvas.ann', '單頁連續');
  await js(`window.AppBridge.setViewMode('two-scroll')`); await sleep(1200);
  await drawOn('#scroll-view .scroll-page[data-idx="1"] canvas.ann', '雙頁連續', 520);
  await js(`window.AppBridge.setViewMode('split')`); await sleep(1200);
  /* 分割（可能為分割+連續）：找分割區畫布 */
  const splitSel = await js(`(()=>{
    const cand=document.querySelector('#split-side-cont .split-cont-page[data-idx="2"] canvas.ann') ||
      document.querySelector('.split-cont-page[data-idx="2"] canvas.ann');
    if(cand){cand.scrollIntoView({block:'start'});return cand.id?'#'+cand.id:
      (cand.closest('#split-side-cont')?'#split-side-cont ':'')+
      '.split-cont-page[data-idx="2"] canvas.ann';}
    return '#overlay2';})()`);
  await sleep(600);
  await drawOn(splitSel, '分割檢視', 200);
  await js(`window.AppBridge.setViewMode('single')`); await sleep(700);
  check('回到單頁表格仍在', await js(
    `window.AppBridge.pages[0].anns.some(a=>a.type==='table')`));

  const realErrs = errs.filter(e => !/GPU|gpu|dbus|DBus/.test(e));
  check('無主控台錯誤', realErrs.length === 0, realErrs.slice(0, 3).join(' | '));
  const passed = results.filter(Boolean).length;
  console.log(`\nui-table-435: ${passed}/${results.length} passed`);
  app.exit(passed === results.length ? 0 : 1);
}).catch(e => { console.error(e); app.exit(1); });
