/* 縮圖右鍵新增空白頁（尺寸）/插入圖片/插入 PDF＋新建 PDF 建立空白檔（尺寸）。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-thumb-insert-blank-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox'); app.disableHardwareAcceleration();
let store = {};
ipcMain.handle('read-file-path', async (_e, p) => fs.existsSync(p) ? { name: path.basename(p), path: p, bytes: new Uint8Array(fs.readFileSync(p)) } : null);
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))));
ipcMain.handle('pending-open', async () => null);
ipcMain.handle('app-version', async () => 'test');
ipcMain.handle('open-files', async () => [{ name: 'ocr-chinese.png',
  path: path.join(ROOT, 'test/fixtures/ocr-chinese.png'),
  bytes: new Uint8Array(fs.readFileSync(path.join(ROOT, 'test/fixtures/ocr-chinese.png'))) }]);
ipcMain.handle('open-pdf', async () => [{ name: 'src.pdf', path: '/tmp/thumb-insert-src.pdf',
  bytes: new Uint8Array(fs.readFileSync('/tmp/thumb-insert-src.pdf')) }]);
for (const ch of ['save-file','save-pdf','clipboard-read','clipboard-write-text',
  'clipboard-write-image','rust-engine','llm-chat','llm-test','print-pdf','check-update'])
  ipcMain.handle(ch, async () => null);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const check = (n, ok, d) => { results.push(ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };

app.whenReady().then(async () => {
  const L = require('@cantoo/pdf-lib');
  const doc = await L.PDFDocument.create();
  doc.addPage([595, 842]); doc.addPage([612, 792]);
  fs.writeFileSync('/tmp/thumb-insert-fixture.pdf', await doc.save());
  const doc2 = await L.PDFDocument.create();
  doc2.addPage([300, 400]); doc2.addPage([300, 400]);
  fs.writeFileSync('/tmp/thumb-insert-src.pdf', await doc2.save());

  const win = new BrowserWindow({ width: 1400, height: 900, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true, nodeIntegration: false } });
  const errs = []; win.webContents.on('console-message', (_e, lv, m) => { if (lv >= 3) errs.push(m); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  const js = s => win.webContents.executeJavaScript(s);
  await sleep(1500);

  /* 新建 PDF 頁有「建立空白檔」卡片（歡迎頁＋檔案>新建） */
  check('建立空白檔卡片存在', await js(`document.querySelectorAll('[data-act="createBlank"]').length>=2`));

  await js(`(async()=>{const f=await window.api.readFilePath('/tmp/thumb-insert-fixture.pdf');
    await window.AppBridge.openDocument(f.name,f.bytes,f.path,false);
    document.querySelectorAll('.side-pane').forEach(e=>e.classList.toggle('active',e.id==='side-thumbs'));
    window.AppBridge.buildThumbs();})()`);
  await sleep(500);
  check('縮圖2張', await js(`document.querySelectorAll('.thumb').length===2`));

  const menuLabels = () => js(`Array.from(document.querySelectorAll('.ux-menu > .ux-menu-item')).map(e=>e.childNodes[0].textContent)`);
  const clickMenu = label => js(`(()=>{const el=Array.from(document.querySelectorAll('.ux-menu-item'))
    .find(e=>e.childNodes[0].textContent.includes(${JSON.stringify(label)}));
    if(!el) return false; el.dispatchEvent(new MouseEvent('mouseenter',{bubbles:true})); el.click(); return true;})()`);

  /* 右鍵第1頁縮圖：選單含新增空白頁/插入圖片/插入PDF */
  await js(`(()=>{const t=document.querySelectorAll('.thumb')[0];const r=t.getBoundingClientRect();
    t.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+10,clientY:r.top+10}));})()`);
  await sleep(300);
  let labels = await menuLabels();
  check('縮圖右鍵含新增空白頁', labels.some(x => x.includes('新增空白頁')), labels.join('|'));
  check('縮圖右鍵含插入圖片', labels.some(x => x.includes('插入圖片')));
  check('縮圖右鍵含插入PDF', labels.some(x => x.includes('插入 PDF')));

  /* 子選單選 A5：插在第1頁後，尺寸 420×595 */
  check('展開尺寸子選單', await clickMenu('新增空白頁'));
  await sleep(200);
  labels = await js(`Array.from(document.querySelectorAll('.ux-submenu .ux-menu-item')).map(e=>e.textContent)`);
  check('尺寸子選單含A3/A4/A5/Letter/Legal/自訂',
    ['A3','A4','A5','Letter','Legal','自訂'].every(k => labels.some(x => x.includes(k))), labels.join('|'));
  await clickMenu('A5');
  await sleep(400);
  let pages = await js(`window.AppBridge.pages.map(p=>({blank:!!p.blank,w:p.w,h:p.h,img:!!p.imageDataUrl,src:p.src}))`);
  check('A5空白頁插在第1頁後', pages.length === 3 && pages[1].blank && pages[1].w === 420 && pages[1].h === 595,
    JSON.stringify(pages));
  check('目前頁跳到新空白頁', await js(`window.AppBridge.current===1`));

  /* 插入圖片：stub 選檔回傳 fixture png，插在目前頁（第2頁）後 */
  await js(`(()=>{const t=document.querySelectorAll('.thumb')[1];const r=t.getBoundingClientRect();
    t.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+10,clientY:r.top+10}));})()`);
  await sleep(300);
  await clickMenu('插入圖片');
  await sleep(800);
  pages = await js(`window.AppBridge.pages.map(p=>({blank:!!p.blank,img:!!p.imageDataUrl}))`);
  check('圖片頁插在第2頁後', pages.length === 4 && pages[2].img, JSON.stringify(pages));

  /* 插入 PDF：2頁來源插在第1頁後 */
  await js(`(()=>{const t=document.querySelectorAll('.thumb')[0];const r=t.getBoundingClientRect();
    t.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+10,clientY:r.top+10}));})()`);
  await sleep(300);
  await clickMenu('插入 PDF');
  await sleep(1000);
  pages = await js(`window.AppBridge.pages.map(p=>({blank:!!p.blank,img:!!p.imageDataUrl,src:p.src,srcIndex:p.srcIndex}))`);
  check('PDF兩頁插在第1頁後', pages.length === 6 && pages[1].src > 0 && pages[2].src === pages[1].src,
    JSON.stringify(pages));

  /* 右鍵窗格空白處（截圖情境）：自訂選單、插文件最後，選 Letter */
  await js(`(()=>{const pane=document.getElementById('side-thumbs');const r=pane.getBoundingClientRect();
    pane.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+20,clientY:r.bottom-20}));})()`);
  await sleep(300);
  labels = await menuLabels();
  check('窗格空白處右鍵有新增選單', labels.some(x => x.includes('新增空白頁') && x.includes('文件最後')), labels.join('|'));
  await clickMenu('新增空白頁'); await sleep(200);
  await clickMenu('Letter'); await sleep(400);
  pages = await js(`window.AppBridge.pages.map(p=>({blank:!!p.blank,w:p.w,h:p.h}))`);
  const last = pages[pages.length - 1];
  check('Letter空白頁在文件最後', pages.length === 7 && last.blank && last.w === 612 && last.h === 792,
    JSON.stringify(last));

  /* 自訂尺寸：100×150mm 橫向 -> 425×283pt */
  await js(`(()=>{window.AppBridge.actions.blank(0,'custom');return true;})()`);
  await sleep(400);
  check('自訂尺寸對話框', await js(`!!document.getElementById('ps-kind') && !document.getElementById('modal-back').hidden`));
  await js(`document.getElementById('ps-kind').value='custom';
    document.getElementById('ps-w').value='100';document.getElementById('ps-h').value='150';
    document.getElementById('ps-orient').value='landscape';
    document.getElementById('modal-ok').click();`);
  await sleep(500);
  pages = await js(`window.AppBridge.pages.map(p=>({blank:!!p.blank,w:p.w,h:p.h}))`);
  check('自訂100x150mm橫向', pages.length === 8 && pages[1].blank && pages[1].w === 425 && pages[1].h === 283,
    JSON.stringify(pages[1]));

  /* 建立空白檔：A3 橫向 3 頁，新分頁 */
  const docsBefore = await js(`window.AppBridge.docs.length`);
  await js(`(()=>{window.AppBridge.actions.createBlank();return true;})()`);
  await sleep(400);
  await js(`document.getElementById('ps-kind').value='a3';
    document.getElementById('ps-orient').value='landscape';
    document.getElementById('ps-count').value='3';
    document.getElementById('modal-ok').click();`);
  await sleep(800);
  const blankDoc = await js(`({docs:window.AppBridge.docs.length,pages:window.AppBridge.pages.length,
    w:window.AppBridge.pages[0].w,h:window.AppBridge.pages[0].h,
    allBlank:window.AppBridge.pages.every(p=>p.blank),name:window.AppBridge.activeDocName})`);
  check('建立空白檔A3橫向3頁', blankDoc.docs === docsBefore + 1 && blankDoc.pages === 3 &&
    blankDoc.w === 1191 && blankDoc.h === 842 && blankDoc.allBlank, JSON.stringify(blankDoc));

  check('無console錯誤', errs.length === 0, errs.slice(0, 3).join(' | '));
  console.log(results.filter(Boolean).length + '/' + results.length + ' PASS');
  app.exit(results.every(Boolean) ? 0 : 1);
});
