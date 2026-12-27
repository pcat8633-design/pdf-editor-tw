/* 自訂功能區 UI 實測：真實滑鼠右鍵開選單→對話框→雙擊加入指令→確定→
   自訂頁籤出現、點自訂按鈕轉發原功能、隱藏內建頁籤、重載後還原。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-ribbon-customize-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();
app.setPath('userData', fs.mkdtempSync(path.join(require('os').tmpdir(), 'rbc-ui-')));
let store = {};
ipcMain.handle('store-get', async () => JSON.parse(JSON.stringify(store)));
ipcMain.handle('store-set', async (_e, d) => {
  store = Object.assign({}, store, JSON.parse(JSON.stringify(d || {})));
  return store;
});
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))));
for (const ch of ['open-pdf','open-files','open-external','save-pdf','save-file','choose-folder',
  'encrypt-pdf','sign-pdf','office-to-pdf','scanner-list','scanner-scan','verify-signatures',
  'tsa-request','pending-open','app-version','read-file-path','open-image','save-overwrite',
  'save-to-folder','email-document','url-to-pdf','html-to-pdf','ocr-start','ocr-recognize',
  'ocr-cancel','check-update','open-app-folder','watch-folder-start','watch-folder-stop',
  'rust-engine','llm-chat','llm-test','model-search','model-files','model-download',
  'model-cancel','model-list','model-start','model-stop','model-status',
  'model-runtime-install','list-printers','print-html','print-pdf','decrypt-pdf'])
  ipcMain.handle(ch, async () => null);
ipcMain.handle('clipboard-read', async () => ({ hasImage: false, imageDataUrl: null, text: '' }));
ipcMain.handle('clipboard-write-text', async () => true);
ipcMain.handle('clipboard-write-image', async () => true);
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok', n); } else { fail++; console.log('  FAIL', n); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
setTimeout(()=>{console.log('TIMEOUT');app.exit(2)},240000);
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1600, height: 972, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true } });
  const errors = [];
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 3) errors.push(msg); if (msg.includes('RBC')) console.log('  [renderer]', msg); });
  const js = s => win.webContents.executeJavaScript(s);
  async function mouse(sel, button, clickCount) {
    const r = await js(`(()=>{const b=document.querySelector(${JSON.stringify(sel)});
      if(!b) return null; b.scrollIntoView({block:'nearest',inline:'center'});
      const q=b.getBoundingClientRect();
      return {x:q.left+q.width/2,y:q.top+q.height/2,w:q.width,h:q.height}})()`);
    if (!r || !r.w) return false;
    for (let i = 0; i < (clickCount || 1); i++) {
      win.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(r.x), y: Math.round(r.y), button: button || 'left', clickCount: i + 1 });
      win.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(r.x), y: Math.round(r.y), button: button || 'left', clickCount: i + 1 });
      await sleep(120);
    }
    await sleep(300);
    return true;
  }
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  for (let i = 0; i < 100; i++) {
    if (await js(`!!(window.AppBridge && window.RibbonCustomize)`)) break;
    await sleep(300);
  }
  ok(await js(`!!window.RibbonCustomize`), 'RibbonCustomize 模組載入');
  // 真實滑鼠右鍵點功能區 → 選單含自訂功能區入口（且只一顆）
  ok(await mouse('.tab[data-tab="home"]', 'right'), '真實滑鼠右鍵點頁籤');
  const entry = await js(`(()=>{const m=document.getElementById('ribbon-ctx-menu');
    const bs=m?[...m.querySelectorAll('[data-rcm-kind="customize-ribbon"]')]:[];
    return {menuVisible:!!(m&&!m.hidden), count:bs.length, text:bs[0]?bs[0].textContent.trim():''}})()`);
  ok(entry.menuVisible && entry.count === 1, '右鍵選單自訂功能區入口唯一 ' + JSON.stringify(entry));
  ok(await mouse('[data-rcm-kind="customize-ribbon"]'), '真實滑鼠點自訂功能區入口');
  ok(await js(`!!document.getElementById('rb-cust-dlg')`), '自訂功能區對話框開啟');
  // 雙擊左側指令（螢光筆）自動建「我的常用」頁籤並加入
  const cmdSel = await js(`(()=>{const els=[...document.querySelectorAll('.rbc-cmd')];
    const i=els.findIndex(e=>/螢光筆|Highlight/.test(e.textContent));
    if(i>=0) els[i].id='rbc-test-cmd'; return i})()`);
  ok(cmdSel >= 0, '指令清單含螢光筆');
  ok(await mouse('#rbc-test-cmd', 'left', 2), '真實滑鼠雙擊加入指令');
  const draft = await js(`(()=>({chips:[...document.querySelectorAll('.rbc-tab-chip')].map(e=>e.textContent),
    items:[...document.querySelectorAll('.rbc-item')].map(e=>e.textContent.replace(/\\s+/g,' '))}))()`);
  ok(draft.chips.length === 1 && draft.items.some(t => /螢光筆|Highlight/.test(t)),
    '草稿自訂頁籤+指令 ' + JSON.stringify(draft));
  // 隱藏內建「分享」頁籤
  await js(`(()=>{const labs=[...document.querySelectorAll('#rbc-builtin label')];
    const lab=labs.find(l=>/分享|Share/.test(l.textContent));
    if(lab){const c=lab.querySelector('input'); c.checked=false;
      c.dispatchEvent(new Event('change',{bubbles:true}));} return !!lab})()`);
  ok(await mouse('#rbc-ok'), '真實滑鼠點確定');
  await sleep(600);
  const applied = await js(`(()=>{try{const t=document.querySelector('.rb-custom-tab');
    const p=document.querySelector('.rb-custom-panel');
    const share=document.querySelector('.tab[data-tab="share"]');
    return {tab:t?t.textContent:'', panelBtns:p?p.querySelectorAll('button').length:0,
      shareHidden:!!(share&&share.hidden),
      saved:!!(window.AppBridge&&window.AppBridge.store.prefs.ribbonCustomLayout), ls:localStorage.getItem('ribbonCustomLayout'), keys:Object.keys(window.AppBridge.store.prefs||{}).filter(k=>/ribbon|custom/i.test(k))}}catch(e){return {error:e.message,stack:e.stack}}})()`);
  ok(applied.tab && applied.panelBtns >= 1, '自訂頁籤與面板套用 ' + JSON.stringify(applied));
  ok(applied.shareHidden, '內建分享頁籤已隱藏');
  ok(applied.saved && store.prefs && store.prefs.ribbonCustomLayout, '設定存入 prefs');
  // 點自訂頁籤 → 面板顯示；點自訂螢光筆按鈕 → 工具切換（轉發原按鈕）
  ok(await mouse('.rb-custom-tab'), '真實滑鼠點自訂頁籤');
  const panelOn = await js(`(()=>{const p=document.querySelector('.rb-custom-panel');
    return !!(p&&p.classList.contains('active')&&p.offsetParent!==null)})()`);
  ok(panelOn, '自訂面板顯示');
  ok(await mouse('.rb-custom-panel button'), '真實滑鼠點自訂按鈕');
  const tool = await js(`(()=>{try{return window.AppBridge.tool}catch(e){return 'ERR:'+e.message}})()`);
  ok(tool === 'highlight', '自訂按鈕轉發原功能（tool=' + tool + '）');
  // 重載還原
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  for (let i = 0; i < 100; i++) {
    if (await js(`!!(window.AppBridge && document.querySelector('.rb-custom-tab'))`)) break;
    await sleep(300);
  }
  const restored = await js(`(()=>{const t=document.querySelector('.rb-custom-tab');
    const share=document.querySelector('.tab[data-tab="share"]');
    return {tab:t?t.textContent:'', shareHidden:!!(share&&share.hidden)}})()`);
  ok(restored.tab && restored.shareHidden, '重開還原自訂頁籤與隱藏 ' + JSON.stringify(restored));
  ok(errors.length === 0, 'console error 0' + (errors[0] ? ' ' + errors[0] : ''));
  console.log(`ui-ribbon-customize-test: ${pass} pass, ${fail} fail`);
  app.exit(fail ? 1 : 0);
});
