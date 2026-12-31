/* #459 雙頁連續新增空白頁馬上顯示 / #460 Ctrl+X 剪下註解與頁面 /
   #461 圖片拖到上下頁 / #462 縮圖依大小並列。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-blank-cut-drag-thumb-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox'); app.disableHardwareAcceleration();
let store = {}, clipText = '';
ipcMain.handle('read-file-path', async (_e, p) => fs.existsSync(p)
  ? { name: path.basename(p), path: p, bytes: new Uint8Array(fs.readFileSync(p)) } : null);
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))));
ipcMain.handle('pending-open', async () => null);
ipcMain.handle('app-version', async () => 'test');
ipcMain.handle('clipboard-write-text', async (_e, t) => { clipText = t; return true; });
ipcMain.handle('clipboard-read', async () => ({ text: clipText, imageDataUrl: null }));
for (const ch of ['save-file', 'save-pdf', 'clipboard-write-image', 'rust-engine',
  'llm-chat', 'llm-test', 'print-pdf', 'check-update', 'open-files', 'open-pdf'])
  ipcMain.handle(ch, async () => null);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const check = (n, ok, d) => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

app.whenReady().then(async () => {
  const L = require('@cantoo/pdf-lib');
  const doc = await L.PDFDocument.create();
  for (let i = 0; i < 6; i++) doc.addPage([595, 842]);
  fs.writeFileSync('/tmp/blank-cut-drag-fixture.pdf', await doc.save());

  const win = new BrowserWindow({ width: 1400, height: 900, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true, nodeIntegration: false } });
  const errs = []; win.webContents.on('console-message', (_e, lv, m) => { if (lv >= 3) errs.push(m); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  const js = s => win.webContents.executeJavaScript(s);
  const mouse = (type, x, y) => win.webContents.sendInputEvent(
    { type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 });
  const drag = async (x0, y0, x1, y1) => {
    mouse('mouseMove', x0, y0); await sleep(60);
    mouse('mouseDown', x0, y0); await sleep(80);
    for (let i = 1; i <= 8; i++) {
      mouse('mouseMove', x0 + (x1 - x0) * i / 8, y0 + (y1 - y0) * i / 8);
      await sleep(50);
    }
    mouse('mouseUp', x1, y1); await sleep(350);
  };
  const ctrlKey = async (k) => {
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: k, modifiers: ['control'] });
    await sleep(80);
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: k, modifiers: ['control'] });
    await sleep(350);
  };
  await sleep(1500);
  await js(`(async()=>{const f=await window.api.readFilePath('/tmp/blank-cut-drag-fixture.pdf');
    await window.AppBridge.openDocument(f.name,f.bytes,f.path,false);})()`);
  await sleep(700);

  /* #462 縮圖依大小並列：60px 多欄、320px 一欄 */
  await js(`document.querySelectorAll('.side-pane').forEach(e=>e.classList.toggle('active',e.id==='side-thumbs'));
    window.AppBridge.buildThumbs();`);
  await sleep(300);
  const setThumb = async (v) => {
    await js(`(()=>{const s=document.getElementById('thumb-size');s.value='${v}';
      s.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await sleep(400);
    return js(`(()=>{const t=[...document.querySelectorAll('.thumb')].slice(0,3)
      .map(e=>{const r=e.getBoundingClientRect();return {x:Math.round(r.left),y:Math.round(r.top)};});
      return {t,multi:document.getElementById('side-thumbs').classList.contains('thumb-multi')};})()`);
  };
  let th = await setThumb(60);
  check('#462 縮圖60px並列多欄', th.multi && th.t[0].y === th.t[1].y && th.t[1].x > th.t[0].x,
    JSON.stringify(th));
  th = await setThumb(320);
  check('#462 縮圖320px一欄', !th.multi && th.t[1].y > th.t[0].y, JSON.stringify(th));
  await setThumb(100);

  /* #459 雙頁連續新增空白頁：右邊馬上顯示、目前頁為新頁 */
  await js(`window.AppBridge.setViewMode('two-scroll')`);
  await sleep(900);
  await js(`window.AppBridge.goPage(1)`);
  await sleep(500);
  const before = await js(`window.AppBridge.pages.length`);
  await js(`window.AppBridge.actions.blank()`);
  await sleep(700);
  const blankState = await js(`(()=>{const h=document.querySelector('.scroll-page[data-idx="2"]');
    const sv=document.getElementById('scroll-view');
    const r=h?h.getBoundingClientRect():null, sr=sv?sv.getBoundingClientRect():null;
    return {pages:window.AppBridge.pages.length,current:window.AppBridge.current,
      blank:!!window.AppBridge.pages[2].blank,holder:!!h,
      visible:!!(r&&sr&&r.bottom>sr.top&&r.top<sr.bottom)};})()`);
  check('#459 雙頁連續新增空白頁馬上顯示', blankState.pages === before + 1 &&
    blankState.current === 2 && blankState.blank && blankState.holder && blankState.visible,
    JSON.stringify(blankState));
  /* 刪除該頁也即時消失（同族） */
  await js(`window.AppBridge.actions.deletePages([2])`);
  await sleep(600);
  check('#459 連續模式刪除頁即時反映', await js(
    `window.AppBridge.pages.length===${before} && !window.AppBridge.pages[2].blank`));

  /* #460 Ctrl+X 剪下圖片註解，換頁 Ctrl+V 貼同位置 */
  await js(`window.AppBridge.setViewMode('single')`);
  await sleep(600);
  await js(`(()=>{const B=window.AppBridge;B.goPage(0);
    B.pages[0].anns.push({id:9001,type:'image',dataUrl:${JSON.stringify(PNG)},
      x:100,y:600,w:120,h:80,opacity:1});
    B.selectedId=9001;B.multiSel.clear();B.multiSel.add(9001);B.drawOverlay();
    document.body.focus();})()`);
  await sleep(300);
  await ctrlKey('X');
  check('#460 Ctrl+X剪下圖片', await js(
    `!window.AppBridge.pages[0].anns.some(a=>a.id===9001)`));
  await js(`window.AppBridge.goPage(1);document.body.focus();`);
  await sleep(400);
  await ctrlKey('V');
  const pasted = await js(`window.AppBridge.pages[1].anns.filter(a=>a.type==='image')
    .map(a=>({x:a.x,y:a.y,w:a.w,h:a.h}))`);
  check('#460 換頁Ctrl+V貼上同位置', pasted.length === 1 && pasted[0].x === 100 &&
    pasted[0].y === 600 && pasted[0].w === 120, JSON.stringify(pasted));

  /* #460 Ctrl+X 剪下頁面（縮圖區），Ctrl+V 貼回 */
  const pageCount = await js(`window.AppBridge.pages.length`);
  await js(`(()=>{const t=document.querySelectorAll('.thumb')[0];t.click();})()`);
  await sleep(500);
  await ctrlKey('X');
  check('#460 Ctrl+X剪下頁面', await js(
    `window.AppBridge.pages.length===${pageCount - 1}`));
  await ctrlKey('V');
  await sleep(500);
  check('#460 Ctrl+V貼回頁面', await js(
    `window.AppBridge.pages.length===${pageCount}`));

  /* #461 單頁把圖片拖出下緣放開＝移到下一頁 */
  await js(`(()=>{const B=window.AppBridge;B.setViewMode('single');B.goPage(0);
    B.pages.forEach(p=>p.anns=[]);
    B.pages[0].anns.push({id:9002,type:'image',dataUrl:${JSON.stringify(PNG)},
      x:200,y:350,w:140,h:100,opacity:1});
    B.selectedId=null;B.multiSel.clear();B.refreshAll();})()`);
  await sleep(700);
  const geo = await js(`(()=>{const r=document.getElementById('overlay').getBoundingClientRect();
    const s=window.AppBridge.scale;
    return {cx:r.left+(200+70)*s,cy:r.top+(842-(350+50))*s,bottom:r.bottom,top:r.top};})()`);
  await drag(geo.cx, geo.cy, geo.cx, geo.bottom + 45);
  const dragState = await js(`({p0:window.AppBridge.pages[0].anns.length,
    p1:window.AppBridge.pages[1].anns.map(a=>({type:a.type,x:Math.round(a.x),y:Math.round(a.y)})),a0:window.AppBridge.pages[0].anns.map(a=>({x:Math.round(a.x),y:Math.round(a.y)}))})`);
  check('#461 圖片拖出下緣移到下一頁', dragState.p0 === 0 && dragState.p1.length === 1 &&
    dragState.p1[0].type === 'image', JSON.stringify(dragState));

  /* #461 雙頁連續把圖片拖到下一頁放開 */
  await js(`(()=>{const B=window.AppBridge;B.pages.forEach(p=>p.anns=[]);
    B.pages[0].anns.push({id:9003,type:'image',dataUrl:${JSON.stringify(PNG)},
      x:150,y:500,w:140,h:100,opacity:1});
    B.setViewMode('two-scroll');})()`);
  await sleep(1000);
  await js(`window.AppBridge.goPage(0)`);
  await sleep(600);
  const sgeo = await js(`(()=>{const h0=document.querySelector('.scroll-page[data-idx="0"]');
    const h1=document.querySelector('.scroll-page[data-idx="1"]');
    if(!h0||!h1) return null;
    const r0=h0.querySelector('canvas.ann').getBoundingClientRect();
    const r1=h1.querySelector('canvas.ann').getBoundingClientRect();
    const s=window.ScrollView.getScale();
    return {cx:r0.left+(150+70)*s,cy:r0.top+(842-(500+50))*s,
      tx:r1.left+r1.width/2,ty:r1.top+r1.height/2};})()`);
  check('#461 連續模式兩頁holder存在', !!sgeo, JSON.stringify(sgeo));
  if (sgeo) {
    await drag(sgeo.cx, sgeo.cy, sgeo.tx, sgeo.ty);
    const sd = await js(`({p0:window.AppBridge.pages[0].anns.length,
      p1:window.AppBridge.pages[1].anns.map(a=>a.type),a0:window.AppBridge.pages[0].anns.map(a=>({x:Math.round(a.x),y:Math.round(a.y)})),tool:window.AppBridge.tool,sel:window.AppBridge.selectedId})`);
    check('#461 連續模式圖片拖到下一頁', sd.p0 === 0 && sd.p1.length === 1,
      JSON.stringify(sd));
  }

  check('無console錯誤', errs.length === 0, errs.slice(0, 3).join(' | '));
  console.log(results.filter(Boolean).length + '/' + results.length + ' PASS');
  app.exit(results.every(Boolean) ? 0 : 1);
});
