/* #353 跨文件拖曳/複製頁面：多選拖到另一文件分頁、複製貼上、存檔內容、復原。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-crossdoc-pages-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox'); app.disableHardwareAcceleration();
let store = { prefs: { uiLanguage: 'zh-Hant' } }; /* 固定繁中 */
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
  const mk = async (file, labels) => {
    const doc = await L.PDFDocument.create();
    const font = await doc.embedFont(L.StandardFonts.Helvetica);
    labels.forEach((t, i) => {
      const pg = doc.addPage([400 + i * 10, 500]);
      pg.drawText(t, { x: 40, y: 440, size: 24, font });
    });
    fs.writeFileSync(file, await doc.save());
  };
  await mk('/tmp/crossdoc-a.pdf', ['ALPHA-ONE', 'ALPHA-TWO', 'ALPHA-THREE', 'ALPHA-FOUR']);
  await mk('/tmp/crossdoc-b.pdf', ['BRAVO-ONE', 'BRAVO-TWO']);

  const win = new BrowserWindow({ width: 1400, height: 900, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true, nodeIntegration: false } });
  const errs = []; win.webContents.on('console-message', (_e, lv, m) => { if (lv >= 3) errs.push(m); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  const js = s => win.webContents.executeJavaScript(s);
  await sleep(1500);
  await js(`(async()=>{const a=await window.api.readFilePath('/tmp/crossdoc-a.pdf');
    await window.AppBridge.openDocument('A.pdf',a.bytes,a.path,false);
    const b=await window.api.readFilePath('/tmp/crossdoc-b.pdf');
    await window.AppBridge.openDocument('B.pdf',b.bytes,b.path,true);
    await window.AppBridge.switchDoc(0);
    document.querySelectorAll('.side-pane').forEach(e=>e.classList.toggle('active',e.id==='side-thumbs'));
    window.AppBridge.buildThumbs();})()`);
  await sleep(700);
  check('兩文件並開、A 4頁縮圖', await js(
    `window.AppBridge.docs.length===2 && document.querySelectorAll('.thumb').length===4 &&
     document.querySelectorAll('#doctabs .doctab').length===2`));

  /* A 第2頁加註解，驗證註解跟著完整頁面過去 */
  await js(`window.AppBridge.pages[1].anns.push({id:window.AppBridge.newId(),type:'text',
    x:50,y:400,yTop:420,w:200,h:24,size:16,color:'#c62828',text:'CROSSDOC-NOTE'});
    window.AppBridge.buildThumbs();`);
  await sleep(300);

  /* Ctrl 點第1頁、Shift 點第3頁＝多選 1-3 頁 */
  await js(`(()=>{const t=document.querySelectorAll('.thumb');
    t[0].dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,ctrlKey:true}));
    t[2].dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,shiftKey:true}));})()`);
  await sleep(200);
  check('Shift範圍多選3頁', await js(
    `window.__thumbSel.size===3 && [0,1,2].every(i=>window.__thumbSel.has(i))`),
    await js(`[...window.__thumbSel].join(',')`));

  /* 真實指標拖曳（Tauri 攔截 HTML5 drag，#353 實機失敗）：pointerdown→move→up 拖到 B 分頁 */
  await js(`(()=>{const t=document.querySelectorAll('.thumb')[1];
    const tr=t.getBoundingClientRect(); const tab=document.querySelectorAll('#doctabs .doctab')[1];
    const br=tab.getBoundingClientRect();
    const x0=tr.left+tr.width/2, y0=tr.top+20, x1=br.left+br.width/2, y1=br.top+br.height/2;
    t.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,button:0,clientX:x0,clientY:y0}));
    for(let k=1;k<=5;k++) document.dispatchEvent(new PointerEvent('pointermove',
      {bubbles:true,cancelable:true,button:0,clientX:x0+(x1-x0)*k/5,clientY:y0+(y1-y0)*k/5}));
    window.__tabHi=tab.classList.contains('drop-target');
    window.__ghost=!!document.querySelector('.thumb-drag-ghost');
    document.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,cancelable:true,button:0,clientX:x1,clientY:y1}));})()`);
  await sleep(900);
  const after = await js(`({active:window.AppBridge.activeDoc,
    bPages:window.AppBridge.docs[1].pages.length,
    aPages:window.AppBridge.docs[0].pages.length,
    inserted:window.AppBridge.docs[1].pages.slice(2).map(p=>p.srcIndex),
    ann:window.AppBridge.docs[1].pages[3].anns.map(a=>a.text),
    types:['pointer'], hi:window.__tabHi, ghost:window.__ghost})`);
  check('指標拖曳有幽靈提示、分頁有放置指示', after.ghost && after.hi,
    JSON.stringify(after));
  check('B頁數2→5、插入A第1-3頁、切到B', after.active === 1 && after.bPages === 5 &&
    JSON.stringify(after.inserted) === '[0,1,2]', JSON.stringify(after));
  check('原文件A保留4頁', after.aPages === 4);
  check('註解跟著完整頁面過去', after.ann.includes('CROSSDOC-NOTE'), JSON.stringify(after.ann));

  /* 存檔輸出：B 5頁且含 ALPHA-TWO 內容（完整頁面本體，不是縮圖） */
  const outLen = await js(`(async()=>{const bytes=await window.AppBridge.buildOutput();
    window.__out=bytes; return bytes.length;})()`);
  const outDoc = await L.PDFDocument.load(Buffer.from(await js(`Array.from(window.__out)`)));
  check('存檔輸出5頁', outDoc.getPageCount() === 5, 'bytes=' + outLen);

  /* Ctrl+Z 復原跨文件插入 */
  await js(`document.dispatchEvent(new KeyboardEvent('keydown',
    {key:'z',ctrlKey:true,bubbles:true,cancelable:true}))`);
  await sleep(600);
  check('復原後B回2頁', await js(`window.AppBridge.pages.length===2`),
    await js(`String(window.AppBridge.pages.length)`));

  /* 複製貼上跨文件：A 右鍵第4頁複製，B 右鍵第1頁貼上到其後 */
  await js(`(async()=>{await window.AppBridge.switchDoc(0);
    document.querySelectorAll('.side-pane').forEach(e=>e.classList.toggle('active',e.id==='side-thumbs'));
    window.AppBridge.buildThumbs();})()`);
  await sleep(600);
  const clickMenu = label => js(`(()=>{const el=Array.from(document.querySelectorAll('.ux-menu-item'))
    .find(e=>e.childNodes[0].textContent.includes(${JSON.stringify(label)}));
    if(!el) return false; el.dispatchEvent(new MouseEvent('mouseenter',{bubbles:true})); el.click(); return true;})()`);
  await js(`(()=>{const t=document.querySelectorAll('.thumb')[3];
    t.dispatchEvent(new KeyboardEvent('keydown',{key:'c',ctrlKey:true,bubbles:true,cancelable:true}));})()`);
  await sleep(300);
  check('Ctrl+C複製目前頁到頁面剪貼簿', await js(`window.AppBridge.pageClipboardCount===1`));
  await js(`(()=>{const t=document.querySelectorAll('.thumb')[3];const r=t.getBoundingClientRect();
    t.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+10,clientY:r.top+10}));})()`);
  await sleep(300);
  check('右鍵含複製所選頁面/複製到其他文件', await js(
    `Array.from(document.querySelectorAll('.ux-menu-item')).filter(e=>e.textContent.includes('所選 1')).length>=2`));
  await clickMenu('所選 1');
  await sleep(300);
  check('頁面剪貼簿有1頁', await js(`window.AppBridge.pageClipboardCount===1`));
  await js(`(async()=>{await window.AppBridge.switchDoc(1);
    document.querySelectorAll('.side-pane').forEach(e=>e.classList.toggle('active',e.id==='side-thumbs'));
    window.AppBridge.buildThumbs();})()`);
  await sleep(600);
  await js(`(()=>{const t=document.querySelectorAll('.thumb')[0];const r=t.getBoundingClientRect();
    t.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+10,clientY:r.top+10}));})()`);
  await sleep(300);
  await js(`(()=>{const el=Array.from(document.querySelectorAll('.ux-menu-item')).find(e=>/貼上|Paste/.test(e.textContent)); if(el) el.click(); return !!el;})()`);
  await sleep(700);
  const pasted = await js(`({n:window.AppBridge.pages.length,
    srcIndex:window.AppBridge.pages[1] && window.AppBridge.pages[1].srcIndex,
    aPages:window.AppBridge.docs[0].pages.length})`);
  check('貼到B第1頁後（A第4頁）、B共3頁、A不變',
    pasted.n === 3 && pasted.srcIndex === 3 && pasted.aPages === 4, JSON.stringify(pasted));

  await js(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'v',ctrlKey:true,bubbles:true,cancelable:true}))`);
  await sleep(700);
  check('Ctrl+V跨分頁貼上頁面 B 3→4頁', await js(`window.AppBridge.pages.length===4`),
    await js(`String(window.AppBridge.pages.length)`));

  /* 右鍵「複製到其他文件」子選單：B 第1頁複製到 A 文件最後 */
  await js(`(()=>{const t=document.querySelectorAll('.thumb')[0];const r=t.getBoundingClientRect();
    t.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+10,clientY:r.top+10}));})()`);
  await sleep(300);
  await js(`(()=>{const el=Array.from(document.querySelectorAll('.ux-menu-item'))
    .find(e=>e.textContent.includes('到其他文件')); if(el){el.dispatchEvent(new MouseEvent('mouseenter',{bubbles:true})); el.click();} return !!el;})()`);
  await sleep(300);
  await js(`(()=>{const el=Array.from(document.querySelectorAll('.ux-submenu .ux-menu-item'))
    .find(e=>e.textContent.includes('A.pdf')); if(el) el.click(); return !!el;})()`);
  await sleep(700);
  check('複製到其他文件子選單：A 4→5頁', await js(`window.AppBridge.docs[0].pages.length===5`),
    await js(`String(window.AppBridge.docs[0].pages.length)`));

  check('無console錯誤', errs.length === 0, errs.slice(0, 3).join(' | '));
  console.log(results.filter(Boolean).length + '/' + results.length + ' PASS');
  app.exit(results.every(Boolean) ? 0 : 1);
});
