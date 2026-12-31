/* 頁首頁尾與頁碼 UI 真實輸入測試（sendInputEvent 真實滑鼠/鍵盤序列）：
   組織頁籤下拉（加入/全部移除/管理）、六格輸入+插入代碼、自訂範圍、
   預覽切頁、儲存範本、加入頁碼起始頁碼、全部移除確認（否/是）、
   管理範本新增/移除、存檔重開後全部移除真的移除標記。
   xvfb-run -a npx electron --no-sandbox test/ui-header-footer-test.js */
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
  fs.writeFileSync('/tmp/header-footer-ui.pdf', await doc.save());

  const win = new BrowserWindow({ width: 1500, height: 1000, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'),
      contextIsolation: true, nodeIntegration: false } });
  const errs = [];
  win.webContents.on('console-message', (_e, lv, m) => { if (lv >= 3) errs.push(m); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  const js = s => win.webContents.executeJavaScript(s);
  const wc = win.webContents;
  const mouse = (type, x, y, button) => wc.sendInputEvent(
    { type, x: Math.round(x), y: Math.round(y), button: button || 'left', clickCount: 1 });
  const clickAt = async (x, y) => {
    mouse('mouseMove', x, y); mouse('mouseDown', x, y);
    await sleep(60); mouse('mouseUp', x, y); await sleep(180);
  };
  const centerOf = sel => js(`(()=>{const el=document.querySelector(${JSON.stringify(sel)});
    if(!el)return null;const r=el.getBoundingClientRect();
    return {x:r.left+r.width/2,y:r.top+r.height/2,w:r.width,h:r.height};})()`);
  const clickSel = async sel => {
    const c = await centerOf(sel);
    if (!c) { check('找到元素 ' + sel, false); return; }
    await clickAt(c.x, c.y);
  };
  const key = async (keyCode, modifiers) => {
    wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers: modifiers || [] });
    await sleep(50);
    wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers: modifiers || [] });
    await sleep(130);
  };

  await js(`window.__errs=[];window.addEventListener('error',e=>{
    window.__errs.push(String(e.error&&e.error.stack||e.message));});`);
  await js(`localStorage.removeItem('headerFooterTemplates')`);
  await sleep(1600);
  await js(`(async()=>{const a=await window.api.readFilePath('/tmp/header-footer-ui.pdf');
    await window.AppBridge.openDocument('HF.pdf',a.bytes,a.path,false);})()`);
  await sleep(900);
  check('文件開啟', await js(`window.AppBridge.pages.length===4`));

  await clickSel('.tab[data-tab="organize"]');
  await sleep(300);
  check('組織頁籤有頁首頁尾與頁碼按鈕', await js(
    `!!document.querySelector('[data-panel="organize"] [data-act="headerFooter"]') &&
     !!document.querySelector('[data-panel="organize"] [data-act="pageNumber"]')`));

  /* 下拉選單三項 */
  const hfArrow = await js(`(()=>{const b=document.querySelector('[data-panel="organize"] [data-act="headerFooter"]');
    const a=b.closest('.split').querySelector('.split-arrow');
    const r=a.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()`);
  await clickAt(hfArrow.x, hfArrow.y);
  await sleep(300);
  check('頁首頁尾下拉三項', await js(`(()=>{
    const b=document.querySelector('[data-act="headerFooter"]');
    const m=b.closest('.split').querySelector('.split-menu');
    return !m.hidden && m.textContent.includes('加入') &&
      m.textContent.includes('全部移除') && m.textContent.includes('管理');})()`));
  await clickSel('[data-act="headerFooterRemove"]');
  await sleep(400);
  check('全部移除先跳確認（是/否）', await js(
    `!document.getElementById('modal-back').hidden &&
     document.getElementById('modal-ok').textContent==='是' &&
     document.getElementById('modal-cancel').textContent==='否'`));
  await clickSel('#modal-cancel'); /* 否 */
  await sleep(300);
  check('按否不移除、對話框關閉', await js(
    `document.getElementById('modal-back').hidden`));

  /* 加入頁首頁尾對話框 */
  await clickAt(hfArrow.x, hfArrow.y); await sleep(250);
  await clickSel('.split-menu:not([hidden]) [data-act="headerFooter"]');
  await sleep(700);
  check('加入對話框六格+預覽', await js(
    `document.querySelectorAll('.hf-cell input').length===6 &&
     !!document.getElementById('hf-preview') &&
     document.getElementById('hf-preview').width>100 &&
     document.getElementById('hf-preview-page').textContent.includes('1 / 4')`));
  await clickSel('#hf-headerRight');
  await wc.insertText('公司頁首');
  await sleep(150);
  /* Bates 設定欄位補回：前綴/起始號碼/位數可填、列不超出對話框 */
  check('Bates 前綴/起始/位數欄位存在且不超出對話框', await js(`(()=>{
    const row=document.querySelector('.hf-bates');
    const dlg=document.querySelector('.hf-dialog');
    return !!document.getElementById('hf-bates-prefix') &&
      !!document.getElementById('hf-bates-start') &&
      !!document.getElementById('hf-bates-pad') && !!row && !!dlg &&
      row.getBoundingClientRect().right <= dlg.getBoundingClientRect().right + 1;})()`));
  await clickSel('#hf-bates-prefix');
  await wc.insertText('DOC-');
  await clickSel('#hf-bates-start');
  await key('a', ['control']);
  await wc.insertText('5');
  await clickSel('#hf-bates-pad');
  await key('a', ['control']);
  await wc.insertText('4');
  await sleep(200);
  /* 插入代碼：聚焦頁尾右插入選單，鍵盤選「日期 &D」 */
  await clickSel('.hf-insert[data-slot="footerRight"]');
  await sleep(200);
  await key('Down'); await key('Down'); await key('Down');
  await key('Return');
  await sleep(300);
  const footerRightVal = await js(`document.getElementById('hf-footerRight').value`);
  check('插入選單插入 &D 代碼', footerRightVal.includes('&D'), footerRightVal);

  /* 自訂範圍 2-3 + 預覽切頁 */
  await clickSel('#hf-range-mode button[data-val="custom"]');
  await clickSel('#hf-range-custom');
  await wc.insertText('2-3');
  await sleep(200);
  await clickSel('#hf-next');
  await sleep(400);
  check('預覽切到第 2 頁', await js(
    `document.getElementById('hf-preview-page').textContent.includes('2 / 4')`));
  if (process.env.HF_SHOT) {
    const img = await win.capturePage();
    fs.writeFileSync(process.env.HF_SHOT, img.toPNG());
  }
  /* 儲存範本 */
  await clickSel('#hf-template-save');
  await clickSel('#hf-template-name');
  await wc.insertText('公司範本');
  await clickSel('#hf-template-save-ok');
  await sleep(250);
  check('範本存入 localStorage', await js(
    `(localStorage.getItem('headerFooterTemplates')||'').includes('公司範本')`));
  await clickSel('#modal-ok');
  await sleep(400);
  check('套用後 extras 記錄範圍與文字', await js(`(()=>{
    const hf=window.AppBridge.extras.headerFooter;
    return hf && hf.headerRight==='公司頁首' &&
      JSON.stringify(hf.pages)==='[2,3]';})()`));
  check('套用後 extras 記錄 Bates 前綴/起始/位數', await js(`(()=>{
    const hf=window.AppBridge.extras.headerFooter;
    return hf && hf.batesPrefix==='DOC-' && hf.batesStart===5 && hf.pad===4;})()`),
    await js(`JSON.stringify(window.AppBridge.extras.headerFooter)`));

  /* 加入頁碼：起始 10 */
  const pnArrow = await js(`(()=>{const b=document.querySelector('[data-panel="organize"] [data-act="pageNumber"]');
    const a=b.closest('.split').querySelector('.split-arrow');
    const r=a.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()`);
  await clickAt(pnArrow.x, pnArrow.y); await sleep(250);
  await clickSel('.split-menu:not([hidden]) [data-act="pageNumber"]');
  await sleep(700);
  check('加入頁碼對話框（位置/格式/起始/預覽）', await js(
    `!!document.getElementById('hf-pn-position') &&
     !!document.getElementById('hf-pn-format') &&
     !!document.getElementById('hf-preview')`));
  await clickSel('#hf-pn-start');
  await key('a', ['control']);
  await wc.insertText('10');
  await sleep(200);
  await clickSel('#modal-ok');
  await sleep(400);
  check('頁碼起始 10 已套用', await js(
    `window.AppBridge.extras.pageNumber &&
     window.AppBridge.extras.pageNumber.startPage===10`));

  /* 存檔（buildOutput）→ 重開 → 全部移除真的移除標記 */
  const baked = await js(`(async()=>{
    const bytes=await window.AppBridge.buildOutput(null,{});
    window.__hfBaked=bytes;
    const hasHf=await window.ExportCore.hasHeaderFooterInBytes(
      {PDFLib:window.PDFLib,bytes,kind:'headerFooter'});
    const hasPn=await window.ExportCore.hasHeaderFooterInBytes(
      {PDFLib:window.PDFLib,bytes,kind:'pageNumber'});
    await window.AppBridge.openDocument('HF-存檔後.pdf',bytes,null,true);
    return {hasHf,hasPn,pages:window.AppBridge.pages.length};})()`);
  await sleep(800);
  check('存檔輸出含兩種標記', baked.hasHf && baked.hasPn && baked.pages === 4,
    JSON.stringify(baked));
  await clickSel('.tab[data-tab="organize"]');
  await sleep(300);
  const hfArrow2 = await js(`(()=>{const b=document.querySelector('[data-panel="organize"] [data-act="headerFooter"]');
    const a=b.closest('.split').querySelector('.split-arrow');
    const r=a.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()`);
  await clickAt(hfArrow2.x, hfArrow2.y); await sleep(250);
  await clickSel('.split-menu:not([hidden]) [data-act="headerFooterRemove"]');
  await sleep(400);
  await clickSel('#modal-ok'); /* 是 */
  await sleep(900);
  const afterRemove = await js(`(async()=>{
    const src=window.AppBridge.sources[0];
    return {
      hasHf: await window.ExportCore.hasHeaderFooterInBytes(
        {PDFLib:window.PDFLib,bytes:src.bytes,kind:'headerFooter'}),
      hasPn: await window.ExportCore.hasHeaderFooterInBytes(
        {PDFLib:window.PDFLib,bytes:src.bytes,kind:'pageNumber'}),
      status: document.getElementById('status-msg').textContent
    };})()`);
  check('全部移除後目前文件標記消失、頁碼保留',
    !afterRemove.hasHf && afterRemove.hasPn, JSON.stringify(afterRemove));

  /* 管理範本：清單、移除、新增 */
  await clickAt(hfArrow2.x, hfArrow2.y); await sleep(250);
  await clickSel('.split-menu:not([hidden]) [data-act="headerFooterManage"]');
  await sleep(500);
  check('管理視窗列出範本', await js(
    `document.getElementById('hf-manage-list').textContent.includes('公司範本')`));
  await clickSel('.hf-manage-item');
  await clickSel('#hf-manage-remove');
  await sleep(300);
  check('管理移除範本', await js(
    `!document.getElementById('hf-manage-list').textContent.includes('公司範本')`),
    await js(`document.getElementById('hf-manage-list').textContent + '|' +
      document.getElementById('hf-manage-error').textContent + '|' +
      (localStorage.getItem('headerFooterTemplates')||'')`));
  await clickSel('#hf-manage-new');
  await sleep(600);
  check('管理新增開範本對話框', await js(
    `!!document.getElementById('hf-tpl-name')`));
  await clickSel('#hf-tpl-name');
  await wc.insertText('會議範本');
  await clickSel('#hf-headerCenter');
  await wc.insertText('會議文件');
  await clickSel('#modal-ok');
  await sleep(700);
  check('新增範本回到管理清單', await js(
    `!!document.getElementById('hf-manage-list') &&
     document.getElementById('hf-manage-list').textContent.includes('會議範本')`));
  await clickSel('#modal-ok'); /* 關閉 */
  await sleep(300);

  check('無 renderer 錯誤', errs.length === 0,
    errs.slice(0, 3).join(' | ') + ' STACKS:' +
    JSON.stringify(await js(`window.__errs||[]`)).slice(0, 1500));
  const failed = results.filter(r => !r).length;
  console.log('ui-header-footer-test: ' + (results.length - failed) +
    ' passed, ' + failed + ' failed');
  app.exit(failed ? 1 : 0);
}).catch(e => { console.error(e); app.exit(1); });
