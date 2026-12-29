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
  check('右鍵選單只要複製頁面/複製到其他文件', await js(
    `(()=>{const t=Array.from(document.querySelectorAll('.ux-menu-item')).map(e=>e.childNodes[0].textContent);
      return t.includes('複製頁面') && t.some(x=>x.startsWith('複製到其他文件')) && t.includes('刪除頁面') &&
        !t.some(x=>x.includes('剪貼簿'));})()`));
  await clickMenu('複製頁面');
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

  /* 鍵盤多頁：A 單點第1頁、Shift點第3頁，Ctrl+C（事件在 document，
     焦點不在縮圖元素）複製3頁；切B點縮圖後 Ctrl+V 貼上3頁 */
  await js(`(async()=>{await window.AppBridge.switchDoc(0);
    document.querySelectorAll('.side-pane').forEach(e=>e.classList.toggle('active',e.id==='side-thumbs'));
    window.AppBridge.buildThumbs();})()`);
  await sleep(600);
  await js(`(()=>{const t=document.querySelectorAll('.thumb');
    t[0].dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}));
    t[2].dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,shiftKey:true}));
    document.dispatchEvent(new KeyboardEvent('keydown',{key:'c',ctrlKey:true,bubbles:true,cancelable:true}));})()`);
  await sleep(400);
  check('鍵盤Ctrl+C多選複製3頁', await js(`window.AppBridge.pageClipboardCount===3`),
    await js(`String(window.AppBridge.pageClipboardCount)`));
  await js(`(async()=>{await window.AppBridge.switchDoc(1);
    document.querySelectorAll('.side-pane').forEach(e=>e.classList.toggle('active',e.id==='side-thumbs'));
    window.AppBridge.buildThumbs();})()`);
  await sleep(600);
  const bBefore = await js(`window.AppBridge.pages.length`);
  await js(`(()=>{const t=document.querySelectorAll('.thumb')[0];
    t.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}));
    document.dispatchEvent(new KeyboardEvent('keydown',{key:'v',ctrlKey:true,bubbles:true,cancelable:true}));})()`);
  await sleep(800);
  check('鍵盤Ctrl+V貼上多頁（+3）', await js('window.AppBridge.pages.length===' + (bBefore + 3)),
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

  /* 全域穩定：點回編輯區（縮圖焦點失效）後 Ctrl+C 仍複製目前頁、
     切文件點編輯區 Ctrl+V 仍貼上頁面（間歇性回歸） */
  await js(`(()=>{document.querySelector('#viewer').dispatchEvent(
      new PointerEvent('pointerdown',{bubbles:true,cancelable:true,button:0}));
    document.dispatchEvent(new KeyboardEvent('keydown',{key:'c',ctrlKey:true,bubbles:true,cancelable:true}));})()`);
  await sleep(400);
  check('編輯區焦點Ctrl+C全域複製目前頁', await js(`window.AppBridge.pageClipboardCount===1`),
    await js(`String(window.AppBridge.pageClipboardCount)`));
  await js(`(async()=>{await window.AppBridge.switchDoc(1);})()`);
  await sleep(500);
  const bGlobal = await js(`window.AppBridge.pages.length`);
  await js(`(()=>{document.querySelector('#viewer').dispatchEvent(
      new PointerEvent('pointerdown',{bubbles:true,cancelable:true,button:0}));
    document.dispatchEvent(new KeyboardEvent('keydown',{key:'v',ctrlKey:true,bubbles:true,cancelable:true}));})()`);
  await sleep(800);
  check('編輯區焦點Ctrl+V全域貼上頁面', await js('window.AppBridge.pages.length===' + (bGlobal + 1)),
    await js(`String(window.AppBridge.pages.length)`));

  /* Delete鍵刪多頁：A 單點第4頁、Shift點第5頁，Delete 刪2頁，Ctrl+Z 復原 */
  await js(`(async()=>{await window.AppBridge.switchDoc(0);
    document.querySelectorAll('.side-pane').forEach(e=>e.classList.toggle('active',e.id==='side-thumbs'));
    window.AppBridge.buildThumbs();})()`);
  await sleep(600);
  const aBefore = await js(`window.AppBridge.pages.length`);
  await js(`(()=>{const t=document.querySelectorAll('.thumb');
    t[3].dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}));
    t[4].dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,shiftKey:true}));
    document.dispatchEvent(new KeyboardEvent('keydown',{key:'Delete',bubbles:true,cancelable:true}));})()`);
  await sleep(700);
  check('Delete鍵刪除多頁（-2）', await js('window.AppBridge.pages.length===' + (aBefore - 2)),
    await js(`String(window.AppBridge.pages.length)`));
  await js(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true,cancelable:true}))`);
  await sleep(700);
  check('Ctrl+Z復原刪除多頁', await js('window.AppBridge.pages.length===' + aBefore),
    await js(`String(window.AppBridge.pages.length)`));

  /* 同文件縮圖拖曳重排：第1頁拖到第3頁下半放開，順序變 2,3,1 */
  const orderBefore = await js(`window.AppBridge.pages.map(p=>p.srcIndex).join(',')`);
  await js(`(()=>{const t=document.querySelectorAll('.thumb');
    const r0=t[0].getBoundingClientRect(), r2=t[2].getBoundingClientRect();
    const x0=r0.left+r0.width/2, y0=r0.top+20, x1=r2.left+r2.width/2, y1=r2.top+r2.height*0.75;
    t[0].dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,button:0,clientX:x0,clientY:y0}));
    for(let k=1;k<=5;k++) document.dispatchEvent(new PointerEvent('pointermove',
      {bubbles:true,cancelable:true,button:0,clientX:x0+(x1-x0)*k/5,clientY:y0+(y1-y0)*k/5}));
    document.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,cancelable:true,button:0,clientX:x1,clientY:y1}));})()`);
  await sleep(700);
  const orderAfter = await js(`window.AppBridge.pages.map(p=>p.srcIndex).join(',')`);
  check('同文件拖曳重排', orderAfter.startsWith('1,2,0'), orderBefore + ' -> ' + orderAfter);
  await js(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true,cancelable:true}))`);
  await sleep(700);

  /* 多頁拖曳變更排序：Ctrl 多選第1、2頁，拖到第3頁下半，
     整批移到後面且多選狀態跟著新位置（#374） */
  const multiBefore = await js(`window.AppBridge.pages.map(p=>p.srcIndex).join(',')`);
  await js(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))`);
  await sleep(200);
  await js(`(()=>{const t=document.querySelectorAll('.thumb');
    t[0].dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,ctrlKey:true}));
    t[1].dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,ctrlKey:true}));})()`);
  await sleep(300);
  await js(`(()=>{const t=document.querySelectorAll('.thumb');
    const r0=t[0].getBoundingClientRect(), r3=t[2].getBoundingClientRect();
    const x0=r0.left+r0.width/2, y0=r0.top+20, x1=r3.left+r3.width/2, y1=r3.top+r3.height*0.75;
    t[0].dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,button:0,clientX:x0,clientY:y0}));
    for(let k=1;k<=5;k++) document.dispatchEvent(new PointerEvent('pointermove',
      {bubbles:true,cancelable:true,button:0,clientX:x0+(x1-x0)*k/5,clientY:y0+(y1-y0)*k/5}));
    document.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,cancelable:true,button:0,clientX:x1,clientY:y1}));})()`);
  await sleep(700);
  const multiAfter = await js(`window.AppBridge.pages.map(p=>p.srcIndex).join(',')`);
  const multiSel = await js(`[...window.__thumbSel].sort((a,b)=>a-b).join(',')`);
  check('多頁拖曳整批變更排序', multiAfter.startsWith('2,0,1,3'),
    multiBefore + ' -> ' + multiAfter + ' status=' +
    await js(`document.querySelector('#status-msg').textContent`));
  check('多頁重排後多選跟著新位置', multiSel === '1,2', multiSel);
  await js(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true,cancelable:true}))`);
  await sleep(700);

  /* Esc 取消多選、點縮圖區空白取消多選 */
  await js(`(()=>{const t=document.querySelectorAll('.thumb');
    t[0].dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,ctrlKey:true}));
    t[1].dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,ctrlKey:true}));})()`);
  await sleep(200);
  const selBeforeEsc = await js(`window.__thumbSel.size`);
  await js(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))`);
  await sleep(200);
  check('Esc取消多選', selBeforeEsc === 2 && await js(`window.__thumbSel.size===0`),
    String(selBeforeEsc));
  await js(`(()=>{const t=document.querySelectorAll('.thumb');
    t[0].dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,ctrlKey:true}));
    t[1].dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,ctrlKey:true}));
    document.querySelector('#side-thumbs').dispatchEvent(
      new MouseEvent('click',{bubbles:true,cancelable:true}));})()`);
  await sleep(200);
  check('點縮圖區空白取消多選', await js(`window.__thumbSel.size===0`));

  /* 文字優先（wang 實機）：縮圖多選還在、又選了文字，Ctrl+C 要複製
     文字不是頁面，頁面剪貼簿清掉，貼上不會變頁面標記 */
  await js(`(()=>{const t=document.querySelectorAll('.thumb');
    t[0].dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,ctrlKey:true}));
    t[1].dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,ctrlKey:true}));
    window.AppBridge.copyPagesToClipboard([0]);
    window.AppBridge.setTextSelection({text:'HELLO-TEXT',page:window.AppBridge.current,
      rects:[{x:40,y:440,w:100,h:24}]},true);
    document.dispatchEvent(new KeyboardEvent('keydown',{key:'c',ctrlKey:true,bubbles:true,cancelable:true}));})()`);
  await sleep(500);
  check('縮圖多選+文字選取Ctrl+C複製文字非頁面',
    await js(`window.AppBridge.pageClipboardCount===0 &&
      document.querySelector('#status-msg').textContent.includes('已複製')`),
    await js(`document.querySelector('#status-msg').textContent`));
  await js(`window.AppBridge.setTextSelection(null,true);
    document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))`);
  await sleep(200);

  check('無console錯誤', errs.length === 0, errs.slice(0, 3).join(' | '));
  console.log(results.filter(Boolean).length + '/' + results.length + ' PASS');
  app.exit(results.every(Boolean) ? 0 : 1);
});
