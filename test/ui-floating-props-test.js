/* wang 2026-12-27：屬性視窗浮動不擠壓頁面、編輯文字不跳頁。
   真實滑鼠：放大捲動後點文字物件選取（屬性浮出、頁面寬/捲動不變）、
   點圖片物件（同樣浮動）、右鍵「編輯文字」（捲動位置不變）。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-floating-props-test.js */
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
  'hw-specs','gpu-list'])
  ipcMain.handle(ch, async () => (ch === 'list-printers' || ch === 'model-list' ? [] : null));
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok', n); } else { fail++; console.log('  FAIL', n); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
setTimeout(() => { console.log(`ui-floating-props: ${pass} pass, ${fail + 1} fail (timeout)`); app.exit(2); }, 120000).unref();

app.whenReady().then(async () => { const errors=[]; try {
  const win = new BrowserWindow({ width: 1600, height: 1000, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true } });
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 3) errors.push(msg); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  await sleep(1600);
  const js = s => win.webContents.executeJavaScript(s);
  const mouse = async (type, x, y, button) => {
    win.webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y),
      button: button || 'left', clickCount: 1,
      buttons: type === 'mouseUp' ? 0 : (button === 'right' ? 2 : 1) });
    await sleep(90);
  };
  const clickAt = async (x, y, button) => {
    await mouse('mouseDown', x, y, button); await mouse('mouseUp', x, y, button); await sleep(300);
  };
  const state = () => js(`(()=>{const w=document.getElementById('viewer-wrap');
    const p=document.getElementById('props');const cs=getComputedStyle(p);
    const pr=p.getBoundingClientRect(), mr=document.getElementById('main').getBoundingClientRect();
    return {wrapW:w.clientWidth, sl:w.scrollLeft, st:w.scrollTop,
      propsHidden:p.hidden, pos:cs.position,
      rightGap:Math.round(mr.right-pr.right), topGap:Math.round(pr.top-mr.top),
      propsW:Math.round(pr.width)}})()`);

  const { PDFDocument, StandardFonts } = require('pdf-lib');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pg = doc.addPage([612, 792]);
  pg.drawText('Floating props demo', { x: 50, y: 740, size: 18, font });
  const bytes = await doc.save();
  await js(`window.__f = new Uint8Array(${JSON.stringify(Array.from(bytes))})`);
  await js(`window.AppBridge.openDocument('floating-props.pdf', window.__f, null, false)`);
  await sleep(1400);
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';
  await js(`(()=>{const B=window.AppBridge;const add=a=>B.addAnnToPage(a,0);
    add({type:'textblock',text:'編輯我',x:200,y:400,w:220,h:40,size:20,color:'#111111'});
    add({type:'image',dataUrl:${JSON.stringify(PNG)},x:200,y:250,w:160,h:110});
  })()`);
  await sleep(500);
  /* 放大到可捲動，捲到中間（模擬 wang 圖面放大檢視） */
  await js(`window.AppBridge.setScale(2.2)`);
  await sleep(600);
  await js(`(()=>{const w=document.getElementById('viewer-wrap');
    w.scrollLeft=220; w.scrollTop=420;})()`);
  await js(`(()=>{const B=window.AppBridge;B.selectedId=null;B.multiSel.clear();B.updateProps();})()`);
  await sleep(300);
  const before = await state();
  ok(before.propsHidden, '選取前屬性視窗隱藏');
  ok(before.sl > 0 && before.st > 0, '已捲動到頁面中間 sl=' + before.sl + ' st=' + before.st);

  /* 真實滑鼠點文字物件（畫面座標由 holder 位置換算） */
  const pt = await js(`(()=>{const b=document.getElementById('page-holder').getBoundingClientRect();
    const s=window.AppBridge.scale;return {x:b.left+300*s,y:b.top+(792-420)*s}})()`);
  await clickAt(pt.x, pt.y);
  const afterText = await state();
  ok(!afterText.propsHidden, '點文字物件屬性視窗出現');
  ok(afterText.pos === 'absolute', '屬性視窗浮動定位 absolute（' + afterText.pos + '）');
  ok(afterText.rightGap === 0 && afterText.topGap === 0,
    '屬性視窗同位置右側全高 rightGap=' + afterText.rightGap + ' topGap=' + afterText.topGap);
  ok(afterText.wrapW === before.wrapW,
    '頁面區寬度不被擠壓 ' + before.wrapW + '→' + afterText.wrapW);
  ok(Math.abs(afterText.sl - before.sl) <= 1 && Math.abs(afterText.st - before.st) <= 1,
    '選取文字頁面不跳 sl ' + before.sl + '→' + afterText.sl + ' st ' + before.st + '→' + afterText.st);

  /* 右鍵 → 編輯文字：捲動位置不變、編輯器在原地 */
  await clickAt(pt.x, pt.y, 'right');
  const menuPt = await js(`(()=>{const items=[...document.querySelectorAll('.ux-menu-item')];
    const it=items.find(e=>['編輯文字','Edit Text'].includes(e.textContent.trim()));
    if(!it) return null; const b=it.getBoundingClientRect();
    return {x:b.left+b.width/2,y:b.top+b.height/2}})()`);
  ok(!!menuPt, '右鍵選單有「編輯文字」');
  if (menuPt) {
    await clickAt(menuPt.x, menuPt.y);
    await sleep(400);
    const afterEdit = await state();
    const ed = await js(`(()=>{const e=document.querySelector('.te-editor');
      return {open:!!e, focused:document.activeElement===e}})()`);
    ok(ed.open && ed.focused, '編輯文字原地編輯器開啟並聚焦');
    ok(Math.abs(afterEdit.sl - before.sl) <= 1 && Math.abs(afterEdit.st - before.st) <= 1,
      '編輯文字頁面不跳左下 sl ' + before.sl + '→' + afterEdit.sl +
      ' st ' + before.st + '→' + afterEdit.st);
    await js(`window.TextEdit && window.TextEdit.commitEditor(true)`);
    await sleep(300);
  }

  /* 點圖片物件：屬性同樣浮動、頁面不擠壓 */
  const imgPt = await js(`(()=>{const b=document.getElementById('page-holder').getBoundingClientRect();
    const s=window.AppBridge.scale;return {x:b.left+280*s,y:b.top+(792-305)*s}})()`);
  const preImg = await state();
  await clickAt(imgPt.x, imgPt.y);
  const afterImg = await state();
  ok(!afterImg.propsHidden && afterImg.pos === 'absolute', '點圖片屬性視窗浮動出現');
  ok(afterImg.wrapW === preImg.wrapW, '圖片屬性不擠壓頁面 ' + preImg.wrapW + '→' + afterImg.wrapW);

  ok(errors.length === 0, 'console error 0' + (errors.length ? '：' + errors[0] : ''));
  console.log(`ui-floating-props: ${pass} pass, ${fail} fail`);
  app.exit(fail ? 1 : 0);
  } catch (e) { console.log('TEST ERROR', e && e.message, JSON.stringify(errors)); app.exit(1); }
});
