/* PR #463 複驗邊界回歸：各檢視新增空白頁、連續/分割/右頁 Ctrl+X、
   剪全部頁保護、輸入框原生剪下、拖到上一頁/右頁/分割頁、既有圖片遮蓋、
   Ctrl+Z、多欄縮圖拖曳重排（真實滑鼠/鍵盤，自產測試檔）
   xvfb-run -a npx electron --no-sandbox test/ui-blank-cut-drag-thumb-verify-test.js */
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
  for (let i = 0; i < 8; i++) doc.addPage([595, 842]);
  fs.writeFileSync('/tmp/blank-cut-drag-verify-fixture.pdf', await doc.save());
  const win = new BrowserWindow({ width: 1400, height: 900, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true, nodeIntegration: false } });
  const errs = []; win.webContents.on('console-message', (_e, lv, m) => { if (lv >= 3) errs.push(m); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  const js = s => win.webContents.executeJavaScript(s);
  const mouse = (type, x, y, mods) => win.webContents.sendInputEvent(
    { type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1, modifiers: mods || [] });
  const drag = async (x0, y0, x1, y1) => {
    mouse('mouseMove', x0, y0); await sleep(60);
    mouse('mouseDown', x0, y0); await sleep(90);
    for (let i = 1; i <= 10; i++) {
      mouse('mouseMove', x0 + (x1 - x0) * i / 10, y0 + (y1 - y0) * i / 10);
      await sleep(50);
    }
    mouse('mouseUp', x1, y1); await sleep(400);
  };
  const click = async (x, y) => { mouse('mouseMove', x, y); await sleep(50);
    mouse('mouseDown', x, y); await sleep(70); mouse('mouseUp', x, y); await sleep(350); };
  const ctrlKey = async (k) => {
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: k, modifiers: ['control'] });
    await sleep(80);
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: k, modifiers: ['control'] });
    await sleep(400);
  };
  await sleep(1500);
  await js(`(async()=>{const f=await window.api.readFilePath('/tmp/blank-cut-drag-verify-fixture.pdf');
    await window.AppBridge.openDocument(f.name,f.bytes,f.path,false);})()`);
  await sleep(800);
  const N = () => js(`window.AppBridge.pages.length`);
  const clearAnns = () => js(`(()=>{const B=window.AppBridge;B.pages.forEach(p=>p.anns=[]);
    B.selectedId=null;B.multiSel.clear();if(window.__thumbSel)window.__thumbSel.clear();})()`);

  /* A1 單頁連續新增空白頁 */
  await js(`window.AppBridge.setViewMode('scroll')`); await sleep(900);
  await js(`window.AppBridge.goPage(1)`); await sleep(500);
  let before = await N();
  await js(`window.AppBridge.actions.blank()`); await sleep(700);
  let st = await js(`(()=>{const h=document.querySelector('.scroll-page[data-idx="2"]');
    const sv=document.getElementById('scroll-view');
    const r=h?h.getBoundingClientRect():null,sr=sv?sv.getBoundingClientRect():null;
    return {pages:window.AppBridge.pages.length,current:window.AppBridge.current,
      blank:!!window.AppBridge.pages[2].blank,visible:!!(r&&sr&&r.bottom>sr.top&&r.top<sr.bottom)};})()`);
  check('A1 單頁連續新增空白頁馬上顯示', st.pages === before + 1 && st.current === 2 && st.blank && st.visible, JSON.stringify(st));
  await js(`window.AppBridge.actions.deletePages([2])`); await sleep(500);

  /* A2 雙頁（非連續）新增空白頁 */
  await js(`window.AppBridge.setViewMode('single')`); await sleep(600);
  await js(`window.AppBridge.setViewMode('two')`); await sleep(800);
  await js(`window.AppBridge.goPage(0)`); await sleep(500);
  before = await N();
  await js(`window.AppBridge.actions.blank()`); await sleep(700);
  st = await js(`(()=>({pages:window.AppBridge.pages.length,current:window.AppBridge.current,
    blank:!!window.AppBridge.pages[window.AppBridge.current].blank,
    mode:window.AppBridge.viewMode,second:window.AppBridge.secondPageIndex(),
    h1:!document.getElementById('page-holder').hidden,
    h2:!document.getElementById('page-holder2').hidden,
    pnum:document.getElementById('pnum')?.textContent,
    pnum2:document.getElementById('pnum2')?.textContent}))()`);
  check('A2 雙頁新增空白頁馬上顯示', st.pages === before + 1 && st.current === 1 && st.blank && st.h1 && st.h2, JSON.stringify(st));
  await js(`window.AppBridge.actions.deletePages([1])`); await sleep(500);

  /* A3 分割新增空白頁 */
  await js(`window.AppBridge.setViewMode('single')`); await sleep(600);
  await js(`window.AppBridge.goPage(0)`); await sleep(400);
  await js(`window.AppBridge.setViewMode('split')`); await sleep(900);
  before = await N();
  await js(`window.AppBridge.actions.blank()`); await sleep(700);
  st = await js(`(()=>({pages:window.AppBridge.pages.length,current:window.AppBridge.current,
    blank:!!window.AppBridge.pages[window.AppBridge.current].blank,mode:window.AppBridge.viewMode,
    split:window.AppBridge.splitPage,second:window.AppBridge.secondPageIndex(),
    h1:!document.getElementById('page-holder').hidden,
    h2:!document.getElementById('page-holder2').hidden,
    pnum:document.getElementById('pnum')?.textContent,
    pnum2:document.getElementById('pnum2')?.textContent}))()`);
  check('A3 分割新增空白頁馬上顯示', st.pages === before + 1 && st.current === 1 && st.blank && st.h1 && st.h2, JSON.stringify(st));
  await js(`window.AppBridge.actions.deletePages([1])`); await sleep(500);
  await js(`window.AppBridge.setViewMode('single')`); await sleep(600);

  /* B 連續模式 Ctrl+X 剪註解 + Ctrl+V + Ctrl+Z×2 */
  await clearAnns();
  await js(`(()=>{const B=window.AppBridge;B.setTool('select');
    B.pages[2].anns.push({id:9101,type:'image',dataUrl:${JSON.stringify(PNG)},x:150,y:500,w:140,h:100,opacity:1});
    B.setViewMode('scroll');})()`); await sleep(1000);
  await js(`window.AppBridge.goPage(2)`); await sleep(600);
  let geo = await js(`(()=>{const h=document.querySelector('.scroll-page[data-idx="2"]');
    if(!h) return null;const r=h.querySelector('canvas.ann').getBoundingClientRect();
    const s=window.ScrollView.getScale();
    return {cx:r.left+220*s,cy:r.top+(842-550)*s};})()`);
  check('B0 連續模式第3頁holder', !!geo, JSON.stringify(geo));
  if (geo) await click(geo.cx, geo.cy);
  st = await js(`({sel:window.AppBridge.selectedId,current:window.AppBridge.current,pages:window.AppBridge.pages.length})`);
  check('B1 連續模式點選註解', st.sel === 9101, JSON.stringify(st));
  before = await N();
  await js(`document.body.focus()`);
  await ctrlKey('X');
  st = await js(`({pages:window.AppBridge.pages.length,ann:window.AppBridge.pages[2].anns.length})`);
  check('B2 連續模式Ctrl+X剪註解不剪頁', st.pages === before && st.ann === 0, JSON.stringify(st));
  await ctrlKey('V');
  st = await js(`({pages:window.AppBridge.pages.length,ann:window.AppBridge.pages[2].anns.map(a=>a.type)})`);
  check('B3 連續模式Ctrl+V貼回', st.pages === before && st.ann.length === 1, JSON.stringify(st));
  await ctrlKey('Z');
  st = await js(`({ann:window.AppBridge.pages[2].anns.length})`);
  check('B4 Ctrl+Z復原貼上', st.ann === 0, JSON.stringify(st));
  await ctrlKey('Z');
  st = await js(`({ann:window.AppBridge.pages[2].anns.map(a=>a.id)})`);
  check('B5 Ctrl+Z復原剪下', st.ann.includes(9101), JSON.stringify(st));

  /* C 分割模式 Ctrl+X 剪分割頁註解（不可誤剪目前頁） */
  await js(`window.AppBridge.setViewMode('single')`); await sleep(600);
  await clearAnns();
  await js(`(()=>{const B=window.AppBridge;B.setTool('select');B.goPage(0);
    B.pages[1].anns.push({id:9102,type:'image',dataUrl:${JSON.stringify(PNG)},x:150,y:500,w:140,h:100,opacity:1});
    B.refreshAll();})()`); await sleep(600);
  await js(`window.AppBridge.setViewMode('split')`); await sleep(1000);
  geo = await js(`(()=>{const r=document.getElementById('overlay2').getBoundingClientRect();
    const s=window.AppBridge.scale;
    return {cx:r.left+220*s,cy:r.top+(842-550)*s,split:window.AppBridge.splitPage,
      current:window.AppBridge.current,second:window.AppBridge.secondPageIndex()};})()`);
  await click(geo.cx, geo.cy);
  st = await js(`({sel:window.AppBridge.selectedId,multi:[...window.AppBridge.multiSel],
    current:window.AppBridge.current,split:window.AppBridge.splitPage,pages:window.AppBridge.pages.length})`);
  check('C1 分割區點選註解', st.sel === 9102, JSON.stringify({geo, st}));
  before = await N();
  await js(`document.body.focus()`);
  await ctrlKey('X');
  st = await js(`({pages:window.AppBridge.pages.length,
    p0:window.AppBridge.pages[0].anns.length,
    p1:(window.AppBridge.pages[1]||{anns:[]}).anns.length})`);
  check('C2 分割Ctrl+X剪註解不剪頁', st.pages === before && st.p1 === 0, JSON.stringify(st));
  if (st.pages !== before) { await ctrlKey('Z'); await sleep(300); }

  /* C3 雙頁右頁 Ctrl+X */
  await js(`window.AppBridge.setViewMode('single')`); await sleep(600);
  await clearAnns();
  await js(`(()=>{const B=window.AppBridge;B.setTool('select');B.goPage(0);
    B.pages[1].anns.push({id:9103,type:'image',dataUrl:${JSON.stringify(PNG)},x:150,y:500,w:140,h:100,opacity:1});
    B.refreshAll();})()`); await sleep(600);
  await js(`window.AppBridge.setViewMode('two')`); await sleep(1000);
  geo = await js(`(()=>{const r=document.getElementById('overlay2').getBoundingClientRect();
    const s=window.AppBridge.scale;
    return {cx:r.left+220*s,cy:r.top+(842-550)*s,current:window.AppBridge.current,
      second:window.AppBridge.secondPageIndex()};})()`);
  await click(geo.cx, geo.cy);
  st = await js(`({sel:window.AppBridge.selectedId,multi:[...window.AppBridge.multiSel],
    current:window.AppBridge.current,pages:window.AppBridge.pages.length})`);
  check('C3a 雙頁右頁點選註解', st.sel === 9103, JSON.stringify({geo, st}));
  before = await N();
  await js(`document.body.focus()`);
  await ctrlKey('X');
  st = await js(`({pages:window.AppBridge.pages.length,
    p1:(window.AppBridge.pages[1]||{anns:[]}).anns.length})`);
  check('C3b 雙頁右頁Ctrl+X剪註解不剪頁', st.pages === before && st.p1 === 0, JSON.stringify(st));
  if (st.pages !== before) { await ctrlKey('Z'); await sleep(300); }
  await js(`window.AppBridge.setViewMode('single')`); await sleep(600);

  /* D 剪全部頁保護（縮圖全選 + Ctrl+X） */
  await clearAnns();
  before = await N();
  await js(`(()=>{document.querySelectorAll('.side-pane').forEach(e=>e.classList.toggle('active',e.id==='side-thumbs'));
    window.AppBridge.buildThumbs();})()`); await sleep(400);
  await js(`(()=>{window.__thumbSel.clear();
    window.AppBridge.pages.forEach((p,i)=>window.__thumbSel.add(i));document.body.focus();})()`);
  await ctrlKey('X');
  st = await js(`({pages:window.AppBridge.pages.length})`);
  check('D 剪全部頁保護', st.pages === before, JSON.stringify(st) + ' before=' + before);
  await js(`if(window.__thumbSel)window.__thumbSel.clear()`);

  /* E 輸入框 Ctrl+X 不攔截（原生剪下文字、頁面不動） */
  before = await N();
  await js(`(()=>{window.AppBridge.showSide('search');const i=document.getElementById('search-input');
    i.focus();i.value='ABC123';i.select();})()`); await sleep(300);
  st = await js(`({active:document.activeElement.id})`);
  check('E0 搜尋輸入框取得焦點', st.active === 'search-input', JSON.stringify(st));
  await ctrlKey('X');
  st = await js(`({pages:window.AppBridge.pages.length,
    val:document.getElementById('search-input').value})`);
  check('E 輸入框Ctrl+X原生剪字不剪頁', st.pages === before && st.val === '', JSON.stringify(st));
  await js(`document.getElementById('search-input').blur();document.body.focus()`);

  /* F 單頁拖到上一頁 + Ctrl+Z */
  await clearAnns();
  await js(`(()=>{const B=window.AppBridge;B.setTool('select');B.setViewMode('single');B.goPage(1);
    B.pages[1].anns.push({id:9104,type:'image',dataUrl:${JSON.stringify(PNG)},x:200,y:350,w:140,h:100,opacity:1});
    B.selectedId=null;B.multiSel.clear();B.refreshAll();})()`); await sleep(800);
  geo = await js(`(()=>{const r=document.getElementById('overlay').getBoundingClientRect();
    const s=window.AppBridge.scale;
    return {cx:r.left+270*s,cy:r.top+(842-400)*s,top:r.top};})()`);
  await drag(geo.cx, geo.cy, geo.cx, geo.top - 45);
  st = await js(`({p0:window.AppBridge.pages[0].anns.map(a=>a.id),
    p1:window.AppBridge.pages[1].anns.map(a=>a.id)})`);
  check('F1 圖片拖出上緣到上一頁', st.p0.includes(9104) && !st.p1.includes(9104), JSON.stringify(st));
  await js(`document.body.focus()`); await ctrlKey('Z');
  st = await js(`({p0:window.AppBridge.pages[0].anns.map(a=>a.id),
    p1:window.AppBridge.pages[1].anns.map(a=>a.id)})`);
  check('F2 Ctrl+Z復原跨頁拖曳', st.p1.includes(9104) && !st.p0.includes(9104), JSON.stringify(st));

  /* G 雙頁拖到右頁 */
  await clearAnns();
  await js(`(()=>{const B=window.AppBridge;B.setTool('select');B.goPage(0);
    B.pages[0].anns.push({id:9105,type:'image',dataUrl:${JSON.stringify(PNG)},x:150,y:500,w:140,h:100,opacity:1});
    B.selectedId=null;B.multiSel.clear();B.refreshAll();})()`); await sleep(600);
  await js(`window.AppBridge.setViewMode('two')`); await sleep(1000);
  geo = await js(`(()=>{const r=document.getElementById('overlay').getBoundingClientRect();
    const r2=document.getElementById('overlay2').getBoundingClientRect();
    const s=window.AppBridge.scale;
    return {cx:r.left+220*s,cy:r.top+(842-550)*s,tx:r2.left+r2.width/2,ty:r2.top+r2.height/2};})()`);
  await drag(geo.cx, geo.cy, geo.tx, geo.ty);
  st = await js(`({p0:window.AppBridge.pages[0].anns.map(a=>a.id),
    p1:window.AppBridge.pages[1].anns.map(a=>a.id)})`);
  check('G 雙頁圖片拖到右頁', st.p1.includes(9105) && !st.p0.includes(9105), JSON.stringify({geo, st, pos: await js(`window.AppBridge.pages.flatMap((p,i)=>p.anns.map(a=>({i,id:a.id,x:Math.round(a.x),y:Math.round(a.y)})))`), status: await js(`document.getElementById('status-msg')?.textContent`)}));
  await js(`document.body.focus()`); await ctrlKey('Z');

  /* H 分割拖到分割頁 */
  await js(`window.AppBridge.setViewMode('single')`); await sleep(600);
  await clearAnns();
  await js(`(()=>{const B=window.AppBridge;B.setTool('select');B.goPage(0);
    B.pages[0].anns.push({id:9106,type:'image',dataUrl:${JSON.stringify(PNG)},x:150,y:500,w:140,h:100,opacity:1});
    B.selectedId=null;B.multiSel.clear();B.refreshAll();})()`); await sleep(600);
  await js(`window.AppBridge.setViewMode('split')`); await sleep(1000);
  geo = await js(`(()=>{const r=document.getElementById('overlay').getBoundingClientRect();
    const r2=document.getElementById('overlay2').getBoundingClientRect();
    const s=window.AppBridge.scale;
    return {cx:r.left+220*s,cy:r.top+(842-550)*s,tx:r2.left+r2.width/2,ty:r2.top+r2.height/2,
      split:window.AppBridge.splitPage};})()`);
  await drag(geo.cx, geo.cy, geo.tx, geo.ty);
  st = await js(`({p0:window.AppBridge.pages[0].anns.map(a=>a.id),
    p1:window.AppBridge.pages[1].anns.map(a=>a.id)})`);
  check('H 分割圖片拖到分割頁', st.p1.includes(9106) && !st.p0.includes(9106), JSON.stringify({geo, st, pos: await js(`window.AppBridge.pages.flatMap((p,i)=>p.anns.map(a=>({i,id:a.id,x:Math.round(a.x),y:Math.round(a.y)})))`), status: await js(`document.getElementById('status-msg')?.textContent`)}));
  await js(`document.body.focus()`); await ctrlKey('Z');
  await js(`window.AppBridge.setViewMode('single')`); await sleep(600);

  /* I 既有圖片跨頁背景遮蓋（拖曳 + Ctrl+X 兩路） */
  await clearAnns();
  await js(`(()=>{const B=window.AppBridge;B.setTool('select');B.goPage(0);
    B.pages[0].anns.push({id:9107,type:'imageedit',dataUrl:${JSON.stringify(PNG)},
      x:200,y:350,w:140,h:100,opacity:1,orig:{x:200,y:350,w:140,h:100},
      bgPatch:${JSON.stringify(PNG)},bgPatchRect:{x:200,y:350,w:140,h:100}});
    B.selectedId=null;B.multiSel.clear();B.refreshAll();})()`); await sleep(800);
  geo = await js(`(()=>{const r=document.getElementById('overlay').getBoundingClientRect();
    const s=window.AppBridge.scale;
    return {cx:r.left+270*s,cy:r.top+(842-400)*s,bottom:r.bottom};})()`);
  await drag(geo.cx, geo.cy, geo.cx, geo.bottom + 45);
  st = await js(`({p0:window.AppBridge.pages[0].anns.map(a=>({id:a.id,type:a.type,x:a.x,y:a.y,w:a.w,h:a.h})),
    p1:window.AppBridge.pages[1].anns.map(a=>({id:a.id,type:a.type,orig:!!a.orig}))})`);
  check('I1 既有圖片拖跨頁原頁留遮蓋', st.p0.length === 1 && st.p0[0].type === 'image' &&
    st.p0[0].x === 200 && st.p0[0].y === 350 &&
    st.p1.length === 1 && st.p1[0].type === 'image' && !st.p1[0].orig, JSON.stringify(st));
  await js(`document.body.focus()`); await ctrlKey('Z');
  await clearAnns();
  await js(`(()=>{const B=window.AppBridge;B.goPage(2);
    B.pages[2].anns.push({id:9108,type:'imageedit',dataUrl:${JSON.stringify(PNG)},
      x:100,y:600,w:120,h:80,opacity:1,orig:{x:100,y:600,w:120,h:80}});
    B.selectedId=9108;B.multiSel.clear();B.multiSel.add(9108);B.drawOverlay();document.body.focus();})()`);
  await sleep(400);
  await ctrlKey('X');
  st = await js(`({p2:window.AppBridge.pages[2].anns.map(a=>({type:a.type,x:a.x,y:a.y}))})`);
  check('I2 Ctrl+X剪既有圖片原頁留遮蓋', st.p2.length === 1 && st.p2[0].type === 'cover' &&
    st.p2[0].x === 100 && st.p2[0].y === 600, JSON.stringify(st));
  await js(`window.AppBridge.goPage(3);document.body.focus()`); await sleep(400);
  await ctrlKey('V');
  st = await js(`({p3:window.AppBridge.pages[3].anns.map(a=>({type:a.type,orig:!!a.orig,x:a.x,y:a.y}))})`);
  check('I3 貼上為一般圖片同位置', st.p3.length === 1 && st.p3[0].type === 'image' &&
    !st.p3[0].orig && st.p3[0].x === 100 && st.p3[0].y === 600, JSON.stringify(st));

  /* J 多欄縮圖實際拖曳重排 + Ctrl+Z */
  await clearAnns();
  await js(`(()=>{const B=window.AppBridge;B.setViewMode('single');B.goPage(0);
    document.querySelectorAll('.side-pane').forEach(e=>e.classList.toggle('active',e.id==='side-thumbs'));
    B.buildThumbs();})()`); await sleep(500);
  await js(`(()=>{const s=document.getElementById('thumb-size');s.value='60';
    s.dispatchEvent(new Event('input',{bubbles:true}));})()`); await sleep(600);
  const order0 = await js(`window.AppBridge.pages.map(p=>p.srcIndex)`);
  await js(`document.getElementById('side-thumbs').scrollTop=0`); await sleep(300);
  geo = await js(`(()=>{const t=[...document.querySelectorAll('.thumb')];
    const r0=t[0].getBoundingClientRect(),r1=t[1].getBoundingClientRect();
    return {x0:r0.left+r0.width/2,y0:r0.top+r0.height/2,
      x1:r1.left+r1.width*0.8,y1:r1.top+r1.height/2,
      multi:document.getElementById('side-thumbs').classList.contains('thumb-multi'),
      r0:{l:r0.left,t:r0.top},r1:{l:r1.left,t:r1.top}};})()`);
  check('J0 多欄縮圖版面', geo.multi && geo.r1.t === geo.r0.t && geo.r1.l > geo.r0.l, JSON.stringify(geo));
  await drag(geo.x0, geo.y0, geo.x1, geo.y1);
  st = await js(`({order:window.AppBridge.pages.map(p=>p.srcIndex),current:window.AppBridge.current})`);
  check('J1 多欄縮圖拖曳重排', JSON.stringify(st.order) !== JSON.stringify(order0) &&
    st.order[0] === order0[1] && st.order[1] === order0[0], JSON.stringify({order0, st}));
  await js(`document.body.focus()`); await ctrlKey('Z');
  st = await js(`({order:window.AppBridge.pages.map(p=>p.srcIndex)})`);
  check('J2 Ctrl+Z復原縮圖重排', JSON.stringify(st.order) === JSON.stringify(order0), JSON.stringify(st));

  check('無console錯誤', errs.length === 0, errs.slice(0, 3).join(' | '));
  console.log(results.filter(Boolean).length + '/' + results.length + ' PASS');
  app.exit(results.every(Boolean) ? 0 : 1);
});
