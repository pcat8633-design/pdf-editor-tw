/* 剪貼簿貼上 UI 實測：編輯區 Ctrl+V / 右鍵選單貼上圖片與文字、
   空剪貼簿不崩潰、輸入框內 Ctrl+V 不被攔截（原生貼上）。
   用 Electron 真剪貼簿（與 src/main.js 相同 IPC 實作）+ 真實按鍵/滑鼠事件，
   斷言物件真的加入頁面、文字真的出現。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-clipboard-paste-test.js */
const { app, BrowserWindow, ipcMain, clipboard, nativeImage } = require('electron');
const fs = require('fs'); const path = require('path');
const L = require('@cantoo/pdf-lib');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox'); app.disableHardwareAcceleration();
const FIXTURE = path.join(ROOT, '.tmp', 'clipboard-paste-fixture.pdf');
async function makeFixture() {
  fs.mkdirSync(path.dirname(FIXTURE), { recursive: true });
  const doc = await L.PDFDocument.create();
  const font = await doc.embedFont(L.StandardFonts.Helvetica);
  for (let i = 0; i < 2; i++) {
    const p = doc.addPage([595, 842]);
    p.drawText('PASTE TEST PAGE ' + (i + 1), { x: 60, y: 760, size: 28, font });
  }
  fs.writeFileSync(FIXTURE, await doc.save());
}
let store = {};
ipcMain.handle('read-file-path', async (_e, p) => fs.existsSync(p)
  ? { name: 'paste.pdf', path: p, bytes: new Uint8Array(fs.readFileSync(p)) } : null);
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))));
/* 與 src/main.js 相同的真剪貼簿 IPC（不是 stub） */
ipcMain.handle('clipboard-write-text', async (_e, text) => { clipboard.writeText(String(text || '')); return true; });
ipcMain.handle('clipboard-write-image', async (_e, dataUrl) => {
  clipboard.writeImage(nativeImage.createFromDataURL(dataUrl)); return true;
});
ipcMain.handle('clipboard-read', async () => {
  const img = clipboard.readImage();
  return { hasImage: !img.isEmpty(),
    imageDataUrl: img.isEmpty() ? null : img.toDataURL(),
    text: clipboard.readText() || '' };
});
ipcMain.handle('pending-open', async () => null);
ipcMain.handle('app-version', async () => 'test');
ipcMain.handle('save-file', async (_e, b, n) => '/tmp/' + n);
ipcMain.handle('save-pdf', async (_e, b, n) => '/tmp/' + n);
ipcMain.handle('rust-engine', async () => null);
ipcMain.handle('ocr-start', async () => true);
ipcMain.handle('ocr-cancel', async () => true);
ipcMain.handle('ocr-recognize', async () => ({ text: '', words: [] }));
ipcMain.handle('model-status', async () => ({ dir: '/tmp', inference: { running: false },
  llamaServer: { found: false }, ollama: { running: false, models: [] }, llamaRuntime: {} }));
ipcMain.handle('model-list', async () => ({ dir: '/tmp', recommended: [], models: [] }));
for (const ch of ['open-pdf','open-files','open-external','encrypt-pdf','sign-pdf',
  'office-to-pdf','scanner-list','scanner-scan','verify-signatures',
  'tsa-request','open-app-folder','watch-folder-start','watch-folder-stop',
  'check-update','print-pdf','open-image','choose-folder','save-to-folder',
  'save-overwrite','url-to-pdf','html-to-pdf','email-document','web-search',
  'llm-chat','llm-test'])
  ipcMain.handle(ch, async () => null);
const results = [];
const check = (n, ok, d) => { results.push(ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
function solidImage(w, h) {
  const buf = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) { buf[i * 4] = 40; buf[i * 4 + 1] = 90; buf[i * 4 + 2] = 220; buf[i * 4 + 3] = 255; }
  return nativeImage.createFromBitmap(buf, { width: w, height: h });
}
app.whenReady().then(async () => {
  await makeFixture();
  const win = new BrowserWindow({ width: 1600, height: 972, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'),
      contextIsolation: true, nodeIntegration: false } });
  const errs = [];
  win.webContents.on('console-message', (_e, lv, m) => { if (lv >= 3) errs.push(m); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  const wc = win.webContents, ev = c => wc.executeJavaScript(c, true);
  async function waitFor(c, t = 20000) { const t0 = Date.now();
    while (Date.now() - t0 < t) { try { if (await ev(c)) return true; } catch (e) {} await sleep(150); }
    return false; }
  const anns = () => ev(`window.AppBridge.pages[window.AppBridge.current].anns
    .map(a=>({type:a.type,text:a.text||'',w:a.w||0,h:a.h||0,
      hasData:!!(a.dataUrl&&a.dataUrl.startsWith('data:image'))}))`);
  const status = () => ev(`document.querySelector('#status-msg').textContent`);
  const ctrlKey = async (keyCode) => {
    wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers: ['control'] });
    await sleep(120);
    wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers: ['control'] });
    await sleep(600);
  };
  /* 右鍵編輯區空白處 -> 點「貼上（圖片/文字）」 */
  const rightClickPaste = async (fx, fy) => {
    const pt = await ev(`(()=>{const r=document.querySelector('#overlay').getBoundingClientRect();
      const w=document.querySelector('#viewer-wrap').getBoundingClientRect();
      const l=Math.max(r.left,w.left), rr=Math.min(r.right,w.right);
      const t=Math.max(r.top,w.top), bb=Math.min(r.bottom,w.bottom);
      return {x:Math.round(l+(rr-l)*${fx}),y:Math.round(t+(bb-t)*${fy}),
        overlay:{l:r.left,t:r.top,w:r.width,h:r.height},
        at:(()=>{const el=document.elementFromPoint(l+(rr-l)*${fx},t+(bb-t)*${fy});
          return el?(el.id||el.className||el.tagName):null;})()};})()`);
    console.log('  right-click at', JSON.stringify(pt));
    wc.sendInputEvent({ type: 'mouseDown', x: pt.x, y: pt.y, button: 'right', clickCount: 1 });
    await sleep(150);
    wc.sendInputEvent({ type: 'mouseUp', x: pt.x, y: pt.y, button: 'right', clickCount: 1 });
    await sleep(500);
    const labels = await ev(`(()=>{const items=[...document.querySelectorAll('.ux-menu div')];
      const it=items.find(b=>b.textContent.includes('貼上（圖片/文字）'));
      const ls=items.map(b=>b.textContent.trim());
      if(it) it.click();
      return ls;})()`);
    await sleep(700);
    return labels;
  };
  try {
    check('載入', await waitFor('!!window.AppBridge'));
    await ev(`(async()=>{const f=await window.api.readFilePath(${JSON.stringify(FIXTURE)});
      await window.AppBridge.openDocument(f.name,f.bytes,f.path,false);})()`);
    check('文件開啟', await waitFor('window.AppBridge.pages.length===2'));
    await sleep(800);
    await ev(`window.AppBridge.setTool('select'); if(document.activeElement) document.activeElement.blur();`);
    check('起始無註解', (await anns()).length === 0);

    /* 1) 編輯區 Ctrl+V 貼上圖片 */
    clipboard.writeImage(solidImage(120, 80));
    check('剪貼簿確有圖片', !clipboard.readImage().isEmpty());
    await ctrlKey('V');
    let list = await anns();
    check('Ctrl+V 貼上圖片：圖片物件真的加入',
      list.length === 1 && list[0].type === 'image' && list[0].hasData &&
      list[0].w > 0 && list[0].h > 0, JSON.stringify(list));

    /* 2) 編輯區 Ctrl+V 貼上文字 */
    clipboard.writeText('PASTED-TEXT-CTRL-V');
    await ctrlKey('V');
    list = await anns();
    check('Ctrl+V 貼上文字：文字物件真的加入且內容正確',
      list.length === 2 && list.some(a => a.type === 'text' && a.text === 'PASTED-TEXT-CTRL-V'),
      JSON.stringify(list));

    /* 3) 右鍵選單貼上文字（點左下空白處，避開已貼物件） */
    clipboard.writeText('PASTED-TEXT-RIGHT-CLICK');
    let labels = await rightClickPaste(0.08, 0.92);
    list = await anns();
    check('右鍵選單有貼上項', labels.some(t => t.includes('貼上（圖片/文字）')),
      labels.join('|').slice(0, 200));
    check('右鍵貼上文字：文字物件真的加入',
      list.length === 3 && list.some(a => a.type === 'text' && a.text === 'PASTED-TEXT-RIGHT-CLICK'),
      JSON.stringify(list));

    /* 4) 右鍵選單貼上圖片（點右下空白處） */
    clipboard.writeImage(solidImage(90, 60));
    labels = await rightClickPaste(0.08, 0.35); /* 右下被浮動屬性面板蓋住，改左上空白 */
    list = await anns();
    check('右鍵貼上圖片：圖片物件真的加入',
      list.length === 4 && list.filter(a => a.type === 'image' && a.hasData).length === 2,
      JSON.stringify(list));

    /* 5) 空剪貼簿 Ctrl+V：不崩潰、不新增、有提示 */
    clipboard.clear();
    check('剪貼簿已清空', clipboard.readImage().isEmpty() && clipboard.readText() === '');
    await ev(`if(document.activeElement) document.activeElement.blur();`);
    await ctrlKey('V');
    list = await anns();
    check('空剪貼簿 Ctrl+V 不新增物件', list.length === 4, JSON.stringify(list));
    check('空剪貼簿有提示文字', /剪貼簿是空的/.test(await status()), await status());

    /* 6) 空剪貼簿右鍵貼上：同樣不崩潰、不新增 */
    await rightClickPaste(0.08, 0.55);
    list = await anns();
    check('空剪貼簿右鍵貼上不新增物件', list.length === 4, JSON.stringify(list));

    /* 7) 輸入框內 Ctrl+V 不被攔截：原生貼上進輸入框、不新增頁面物件 */
    clipboard.writeText('PASTE-IN-INPUT-XYZ');
    await ev(`(()=>{const i=document.querySelector('#ql-input');
      i.focus(); i.value=''; i.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await sleep(200);
    check('輸入框已聚焦', await ev(`document.activeElement.id`) === 'ql-input');
    await ctrlKey('V');
    const inputVal = await ev(`document.querySelector('#ql-input').value`);
    list = await anns();
    check('輸入框 Ctrl+V 原生貼上（文字真的進輸入框）',
      inputVal === 'PASTE-IN-INPUT-XYZ', JSON.stringify(inputVal));
    check('輸入框 Ctrl+V 未被攔截成頁面貼上', list.length === 4, JSON.stringify(list));
    await ev(`(()=>{const i=document.querySelector('#ql-input');
      i.value=''; i.blur();})()`);
    await sleep(300);

    check('console error 0', errs.length === 0, errs.join('; ').slice(0, 200));
  } catch (e) { check('例外', false, e.stack || e.message); }
  const fail = results.filter(r => !r).length;
  console.log(fail ? `FAIL ${fail}/${results.length}` : `ALL PASS ${results.length}/${results.length}`);
  app.exit(fail ? 1 : 0);
});
