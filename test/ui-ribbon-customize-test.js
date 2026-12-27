/* 自訂功能區即時自訂 UI 實測：真實滑鼠右鍵開浮動視窗（無黑幕）→
   切換頁籤 → 指令拖到首頁插入 → 編輯模式點擊不執行 → 內建按鈕拖出隱藏
   → 右鍵加分隔線/切大小 → 新增自訂頁籤拖入指令 → 完成後代理按鈕轉發
   → 重載還原 → 全部重設完整復原。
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
setTimeout(()=>{console.log('TIMEOUT');app.exit(2)},150000);
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1600, height: 972, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true } });
  const errors = [];
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 3) errors.push(msg); });
  const js = s => win.webContents.executeJavaScript(s);
  async function rect(sel) {
    return js(`(()=>{const b=document.querySelector(${JSON.stringify(sel)});
      if(!b) return null; b.scrollIntoView({block:'nearest',inline:'center'});
      const q=b.getBoundingClientRect();
      return {x:q.left+q.width/2,y:q.top+q.height/2,w:q.width,h:q.height,
        left:q.left,right:q.right,top:q.top,bottom:q.bottom}})()`);
  }
  async function mouse(sel, button, clickCount) {
    const r = await rect(sel);
    if (!r || !r.w) return false;
    for (let i = 0; i < (clickCount || 1); i++) {
      win.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(r.x), y: Math.round(r.y), button: button || 'left', clickCount: i + 1 });
      win.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(r.x), y: Math.round(r.y), button: button || 'left', clickCount: i + 1 });
      await sleep(150);
    }
    await sleep(350);
    return true;
  }
  async function drag(fromSel, toX, toY) {
    const r = await rect(fromSel);
    if (!r || !r.w) return false;
    win.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(r.x), y: Math.round(r.y), button: 'left', clickCount: 1 });
    const steps = 24;
    for (let i = 1; i <= steps; i++) {
      win.webContents.sendInputEvent({ type: 'mouseMove',
        x: Math.round(r.x + (toX - r.x) * i / steps),
        y: Math.round(r.y + (toY - r.y) * i / steps), button: 'left' });
      await sleep(25);
    }
    await sleep(200);
    const mid = await js(`(()=>({ghost:!!document.querySelector('.rb-drag-ghost'),
      ind:(()=>{const i=document.getElementById('rb-drop-indicator');
        return !!(i&&!i.hidden)})()}))()`);
    win.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(toX), y: Math.round(toY), button: 'left', clickCount: 1 });
    await sleep(500);
    return mid;
  }
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  for (let i = 0; i < 100; i++) {
    if (await js(`!!(window.AppBridge && window.RibbonCustomize)`)) break;
    await sleep(300);
  }
  ok(await js(`!!window.RibbonCustomize`), 'RibbonCustomize 模組載入');
  ok(await mouse('.tab[data-tab="home"]', 'right'), '真實滑鼠右鍵點頁籤');
  const entry = await js(`(()=>{const m=document.getElementById('ribbon-ctx-menu');
    const bs=m?[...m.querySelectorAll('[data-rcm-kind="customize-ribbon"]')]:[];
    return {menuVisible:!!(m&&!m.hidden), count:bs.length}})()`);
  ok(entry.menuVisible && entry.count === 1, '右鍵選單自訂功能區入口唯一 ' + JSON.stringify(entry));
  ok(await mouse('[data-rcm-kind="customize-ribbon"]'), '真實滑鼠點自訂功能區入口');
  const opened = await js(`(()=>({dlg:!!document.getElementById('rb-cust-dlg'),
    back:!!document.getElementById('rb-cust-back'),
    customizing:document.body.classList.contains('ribbon-customizing'),
    palTabs:[...document.querySelectorAll('.rbc-pal-tab')].map(e=>e.textContent)}))()`);
  ok(opened.dlg && !opened.back && opened.customizing,
    '浮動視窗開啟、無黑幕、編輯模式 ' + JSON.stringify(opened));
  ok(opened.palTabs.length === 2, '浮動視窗兩分頁 ' + JSON.stringify(opened.palTabs));
  // 編輯模式中仍可切換上方頁籤
  ok(await mouse('.tab[data-tab="comment"]'), '編輯模式切到註解頁籤');
  const tabState = await js(`(()=>({activeTab:(document.querySelector('.tab.active')||{}).dataset?.tab,
    activePanel:(document.querySelector('.panel.active')||{}).dataset?.panel}))()`);
  ok(tabState.activePanel === 'comment',
    '註解面板作用中 ' + JSON.stringify(tabState));
  ok(await mouse('.tab[data-tab="home"]'), '編輯模式切回首頁');
  // 拖曳浮動視窗標題列移動位置
  const dlgBefore = await rect('#rb-cust-dlg');
  const head = await rect('.rbc-head');
  win.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(head.left + 60), y: Math.round(head.y), button: 'left', clickCount: 1 });
  for (let i = 1; i <= 10; i++) {
    win.webContents.sendInputEvent({ type: 'mouseMove',
      x: Math.round(head.left + 60 - 30 * i), y: Math.round(head.y - 12 * i), button: 'left' });
    await sleep(25);
  }
  win.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(head.left - 240), y: Math.round(head.y - 120), button: 'left', clickCount: 1 });
  await sleep(300);
  const dlgAfter = await rect('#rb-cust-dlg');
  ok(dlgAfter && dlgBefore && dlgAfter.left < dlgBefore.left - 100,
    '浮動視窗可拖曳移動 ' + JSON.stringify({ dlgBefore, dlgAfter }));
  // 指令清單拖螢光筆到首頁第一群組
  const cmdSel = await js(`(()=>{const els=[...document.querySelectorAll('.rbc-cmd')];
    const i=els.findIndex(e=>/螢光筆|Highlight/.test(e.textContent));
    if(i>=0) els[i].id='rbc-test-cmd'; return i})()`);
  ok(cmdSel >= 0, '指令清單含螢光筆');
  const homeBtn = await js(`(()=>{const p=document.querySelector('.panel[data-panel="home"]');
    const b=[...p.querySelectorAll('.group .rb-lg,.group .rb-sm')]
      .find(x=>x.offsetParent!==null&&!x.classList.contains('rb-group-trigger'));
    if(b) b.id='rbc-home-target'; return b?b.id:''})()`);
  ok(!!homeBtn, '首頁目標按鈕可見');
  const target = await rect('#rbc-home-target');
  const mid1 = await drag('#rbc-test-cmd', target.right - 4, target.y);
  ok(mid1 && mid1.ghost, '拖曳過程 Ghost 顯示 ' + JSON.stringify(mid1));
  ok(mid1 && mid1.ind, '拖曳過程藍色插入線顯示');
  const added = await js(`(()=>{const p=document.querySelector('.panel[data-panel="home"]');
    const proxy=p.querySelector('.rb-custom-btn');
    const lay=window.RibbonCustomize.getLayout();
    return {proxy:!!proxy, label:proxy?proxy.textContent.trim():'',
      ver:lay.version, added:(lay.builtinOverrides.home||{}).addedItems||[]}})()`);
  ok(added.proxy && added.ver === 2 && added.added.length === 1,
    '指令拖入首頁立即出現並存 version2 ' + JSON.stringify(added));
  // 編輯模式點擊工具按鈕不執行
  const toolBefore = await js(`(()=>{try{return window.AppBridge.tool}catch(e){return 'ERR'}})()`);
  ok(await mouse('.panel[data-panel="home"] .rb-custom-btn'), '編輯模式點代理按鈕');
  const toolAfter = await js(`(()=>{try{return window.AppBridge.tool}catch(e){return 'ERR'}})()`);
  ok(toolBefore === toolAfter, '編輯模式點擊不執行功能 tool=' + toolAfter);
  // 截圖預覽（編輯模式 + 浮動視窗）
  try {
    const img = await win.webContents.capturePage();
    const out = process.env.RBC_SHOT;
    if (out) fs.writeFileSync(out, img.toPNG());
  } catch (e) { console.log('  shot skip', e.message); }
  // 內建按鈕拖出功能列 → 隱藏（不刪除 DOM）
  const victim = await js(`(()=>{const p=document.querySelector('.panel[data-panel="home"]');
    const b=[...p.querySelectorAll('button[data-act],button[data-tool]')]
      .find(x=>x.offsetParent!==null&&!x.classList.contains('rb-custom-btn')&&
        !x.classList.contains('rb-group-trigger'));
    if(b) b.id='rbc-victim';
    return b?{key:(b.dataset.tool?'tool:'+b.dataset.tool:'act:'+b.dataset.act),
      label:b.textContent.trim()}:null})()`);
  ok(!!victim, '選定內建按鈕 ' + JSON.stringify(victim));
  const mid2 = await drag('#rbc-victim', 500, 620);
  ok(mid2 && mid2.ghost, '拖出過程 Ghost 顯示');
  const hidden = await js(`(()=>{const b=document.getElementById('rbc-victim');
    const lay=window.RibbonCustomize.getLayout();
    return {inDom:!!b, hidden:!!(b&&b.classList.contains('rb-user-hidden')),
      keys:(lay.builtinOverrides.home||{}).hiddenKeys||[]}})()`);
  ok(hidden.inDom && hidden.hidden && hidden.keys.includes(victim.key),
    '拖出後隱藏但 DOM 保留 ' + JSON.stringify(hidden));
  // 右鍵快速選單：加分隔線 + 切大小
  const ctxBtn = await js(`(()=>{const p=document.querySelector('.panel[data-panel="home"]');
    const b=[...p.querySelectorAll('button[data-act],button[data-tool]')]
      .find(x=>x.offsetParent!==null&&!x.classList.contains('rb-custom-btn')&&
        !x.classList.contains('rb-user-hidden'));
    if(b) b.id='rbc-ctx-btn';
    return b?{size:b.classList.contains('rb-lg')?'lg':'sm'}:null})()`);
  ok(await mouse('#rbc-ctx-btn', 'right'), '編輯模式右鍵按鈕');
  const menu = await js(`(()=>{const m=document.getElementById('rb-cust-menu');
    return m?[...m.querySelectorAll('button')].map(b=>b.textContent):[]})()`);
  ok(menu.length === 3, '右鍵快速選單三項 ' + JSON.stringify(menu));
  await js(`(()=>{const m=document.getElementById('rb-cust-menu');
    const b=[...m.querySelectorAll('button')].find(x=>/分隔線|separator/i.test(x.textContent));
    if(b) b.id='rbc-menu-sep'; return !!b})()`);
  ok(await mouse('#rbc-menu-sep'), '右鍵加入分隔線');
  ok(await js(`!!document.querySelector('.panel[data-panel="home"] .rb-custom-sep')`),
    '分隔線已插入首頁');
  ok(await mouse('#rbc-ctx-btn', 'right'), '再次右鍵按鈕');
  await js(`(()=>{const m=document.getElementById('rb-cust-menu');
    const b=m&&m.querySelector('button'); if(b) b.id='rbc-menu-size'; return !!b})()`);
  ok(await mouse('#rbc-menu-size'), '右鍵切換大/小按鈕');
  const sizeAfter = await js(`(()=>{const b=document.getElementById('rbc-ctx-btn');
    return b?(b.classList.contains('rb-lg')?'lg':'sm'):''})()`);
  ok(ctxBtn && sizeAfter && sizeAfter !== ctxBtn.size,
    '按鈕大小已切換 ' + ctxBtn.size + '->' + sizeAfter);
  // 頁籤與備份：新增自訂頁籤（內嵌 input，不用 prompt）
  ok(await mouse('.rbc-pal-tab[data-pal="manage"]'), '切到頁籤與備份分頁');
  await js(`(()=>{const i=document.getElementById('rbc-new-tab-name');
    i.value='我的常用'; return !!i})()`);
  ok(await mouse('#rbc-add-tab'), '新增自訂頁籤');
  const ct = await js(`(()=>{const t=document.querySelector('.rb-custom-tab');
    const p=document.querySelector('.rb-custom-panel');
    return {tab:t?t.textContent:'', active:!!(p&&p.classList.contains('active'))}})()`);
  ok(/我的常用|My favorites/.test(ct.tab) && ct.active, '自訂頁籤建立並切換 ' + JSON.stringify(ct));
  // 回指令清單，拖螢光筆到自訂頁籤群組
  ok(await mouse('.rbc-pal-tab[data-pal="commands"]'), '切回指令清單');
  await js(`(()=>{const els=[...document.querySelectorAll('.rbc-cmd')];
    const el=els.find(e=>/螢光筆|Highlight/.test(e.textContent));
    if(el) el.id='rbc-test-cmd2'; return !!el})()`);
  const grp = await rect('.rb-custom-panel .group');
  const mid3 = await drag('#rbc-test-cmd2', grp.x, grp.y);
  ok(mid3 && mid3.ghost, '拖到自訂頁籤 Ghost 顯示');
  const ctItems = await js(`(()=>{const lay=window.RibbonCustomize.getLayout();
    return lay.customTabs.length?lay.customTabs[0].groups.map(g=>g.items.length):[]})()`);
  ok(ctItems.some(n => n >= 1), '自訂頁籤已加入指令 ' + JSON.stringify(ctItems));
  // 完成離開編輯模式，代理按鈕可執行
  ok(await mouse('.rbc-pal-tab[data-pal="manage"]'), '切到頁籤與備份');
  ok(await mouse('#rbc-done'), '點完成離開編輯模式');
  ok(await js(`!document.getElementById('rb-cust-dlg') &&
    !document.body.classList.contains('ribbon-customizing')`), '浮動視窗關閉');
  ok(await mouse('.rb-custom-panel .rb-custom-btn'), '點自訂代理按鈕');
  const tool = await js(`(()=>{try{return window.AppBridge.tool}catch(e){return 'ERR:'+e.message}})()`);
  ok(tool === 'highlight', '代理按鈕轉發原功能 tool=' + tool);
  ok(store.prefs && store.prefs.ribbonCustomLayout &&
    store.prefs.ribbonCustomLayout.version === 2, '設定存入 prefs version2');
  // 重載還原
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  for (let i = 0; i < 100; i++) {
    if (await js(`!!(window.AppBridge && document.querySelector('.rb-custom-tab'))`)) break;
    await sleep(300);
  }
  await sleep(800);
  const restored = await js(`(()=>{const t=document.querySelector('.rb-custom-tab');
    const p=document.querySelector('.panel[data-panel="home"]');
    return {tab:t?t.textContent:'',
      proxy:!!p.querySelector('.rb-custom-btn'),
      sep:!!p.querySelector('.rb-custom-sep'),
      hidden:p.querySelectorAll('.rb-user-hidden').length}})()`);
  ok(restored.tab && restored.proxy && restored.sep && restored.hidden >= 1,
    '重開還原自訂頁籤/代理/分隔線/隱藏 ' + JSON.stringify(restored));
  // 全部重設完整復原
  await js(`window.RibbonCustomize.open()`);
  await sleep(400);
  ok(await mouse('.rbc-pal-tab[data-pal="manage"]'), '重設前切到頁籤與備份');
  ok(await mouse('#rbc-reset'), '全部重設第一次（確認）');
  ok(await mouse('#rbc-reset'), '全部重設第二次（執行）');
  await sleep(500);
  const reset = await js(`(()=>{const p=document.querySelector('.panel[data-panel="home"]');
    return {customTab:!!document.querySelector('.rb-custom-tab'),
      proxy:!!p.querySelector('.rb-custom-btn'),
      sep:!!p.querySelector('.rb-custom-sep'),
      hidden:p.querySelectorAll('.rb-user-hidden').length,
      userSize:p.querySelectorAll('.rb-user-size').length}})()`);
  ok(!reset.customTab && !reset.proxy && !reset.sep &&
    reset.hidden === 0 && reset.userSize === 0,
    '全部重設完整復原 ' + JSON.stringify(reset));
  ok(errors.length === 0, 'console error 0' + (errors[0] ? ' ' + errors[0] : ''));
  console.log(`ui-ribbon-customize-test: ${pass} pass, ${fail} fail`);
  app.exit(fail ? 1 : 0);
});
