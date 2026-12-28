/* #333 頁籤按鈕收緊空白＋AI 結果面板浮動/釘選真實視窗測試：
   頁籤 padding/寬高量測、窄視窗幫助/AI 不被尋找/搜尋蓋住、英俄不裁切、
   AI 面板釘選停靠佔版面、取消釘選浮動不擠壓文件區、移開自動收合、
   打字中不收合、滑過 AI 入口浮出、Esc 關閉、選擇記住（重載保留）。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-tab-tight-ai-float-test.js
   TABAI_SHOT_DIR=/path 存截圖（home/pinned/floating）。 */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();
let prefs = { uiLanguage: 'zh-Hant' };
ipcMain.handle('store-get', async () => ({ prefs }));
ipcMain.handle('store-set', async (_e, d) => d);
ipcMain.handle('pending-open', async () => null);
ipcMain.handle('app-version', async () => '12.10.35-test');
ipcMain.handle('read-font', async () => new Uint8Array());
for (const ch of ['read-file-path', 'open-pdf', 'open-files', 'save-pdf', 'save-file',
  'choose-folder', 'save-to-folder', 'open-external', 'url-to-pdf', 'encrypt-pdf',
  'sign-pdf', 'clipboard-read', 'clipboard-write-text', 'clipboard-write-image',
  'office-to-pdf', 'scanner-list', 'scanner-scan', 'verify-signatures', 'tsa-request',
  'open-app-folder', 'watch-folder-start', 'watch-folder-stop', 'read-icc',
  'check-update', 'rust-engine', 'web-search', 'email-document', 'save-overwrite',
  'html-to-pdf', 'open-folder', 'llm-chat', 'llm-test', 'model-search', 'model-files',
  'model-download', 'model-cancel', 'model-list', 'model-start', 'model-stop',
  'model-delete', 'model-status', 'model-runtime-install', 'ocr-start',
  'ocr-recognize', 'ocr-cancel', 'list-printers', 'print-pdf', 'print-html',
  'open-image']) ipcMain.handle(ch, async () => null);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name + (detail ? ' — ' + detail : '')); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}
const MEASURE = `(() => {
  const q = s => document.querySelector(s);
  const tabs = [...document.querySelectorAll('#tabs .tab:not([hidden])')];
  const dock = q('#ai-dock'), viewer = q('#viewer-wrap');
  const dr = dock && !dock.hidden ? dock.getBoundingClientRect() : null;
  const vr = viewer.getBoundingClientRect();
  const cs = getComputedStyle(q('#tabs .tab[data-tab="home"]'));
  return { innerW: innerWidth, lang: document.documentElement.lang,
    tabsH: q('#tabs').getBoundingClientRect().height,
    tabPad: [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].join('/'),
    tabWidths: tabs.map(t => Math.round(t.getBoundingClientRect().width)),
    tabsSumW: Math.round(tabs.reduce((a, t) => a + t.getBoundingClientRect().width, 0)),
    total: Math.round(q('#main').getBoundingClientRect().top),
    viewerW: Math.round(vr.width), viewerRight: Math.round(vr.right),
    dockHidden: !dock || dock.hidden,
    dockW: dr ? Math.round(dr.width) : 0,
    dockLeft: dr ? Math.round(dr.left) : -1,
    dockRight: dr ? Math.round(dr.right) : -1,
    dockPos: dock ? getComputedStyle(dock).position : '',
    dockUnpinned: !!(dock && dock.classList.contains('ai-unpinned')),
    pinPressed: q('#ai-dock-pin') ? q('#ai-dock-pin').getAttribute('aria-pressed') : null,
    pinTitle: q('#ai-dock-pin') ? q('#ai-dock-pin').title : '',
    stored: (() => { try { return localStorage.getItem('aiDockPinned'); } catch (e) { return 'err'; } })(),
    activeTag: document.activeElement ? document.activeElement.id || document.activeElement.tagName : '' };
})()`;
const REACHABLE = `(() => {
  const out = {};
  for (const name of ['help', 'ai']) {
    const e = document.querySelector('.tab[data-tab="' + name + '"]');
    const r = e.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    out[name] = { w: Math.round(r.width), left: Math.round(r.left),
      hit: hit === e || e.contains(hit),
      hitDesc: hit ? (hit.className || hit.tagName) : 'none',
      clipped: e.scrollWidth > e.clientWidth + 2 };
  }
  return out;
})()`;
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1920, height: 1080, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'),
      contextIsolation: true, nodeIntegration: false } });
  const errs = [];
  win.webContents.on('console-message', (_e, l, m) => { if (l >= 3) errs.push(m); });
  const wc = win.webContents;
  const ev = c => wc.executeJavaScript(c, true);
  async function load(lang, dark) {
    prefs = { uiLanguage: lang || 'zh-Hant', dark: !!dark };
    await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
    await sleep(2400);
  }
  async function point(sel) {
    return ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)});
      if (!e) return null; const r = e.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
  }
  async function moveTo(sel) {
    const pt = await point(sel); if (!pt) return false;
    wc.sendInputEvent({ type: 'mouseMove', x: pt.x, y: pt.y });
    await sleep(250); return true;
  }
  async function click(sel) {
    const pt = await point(sel); if (!pt) return false;
    wc.sendInputEvent({ type: 'mouseMove', x: pt.x, y: pt.y });
    wc.sendInputEvent({ type: 'mouseDown', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
    wc.sendInputEvent({ type: 'mouseUp', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
    await sleep(500); return true;
  }
  async function shot(name) {
    if (!process.env.TABAI_SHOT_DIR) return;
    fs.mkdirSync(process.env.TABAI_SHOT_DIR, { recursive: true });
    const img = await wc.capturePage();
    const p = path.join(process.env.TABAI_SHOT_DIR, name);
    fs.writeFileSync(p, img.toPNG()); console.log('SHOT ' + p);
  }
  await load('zh-Hant');
  await ev(`localStorage.removeItem('aiDockPinned'); location.reload()`);
  await sleep(2400);
  let m = await ev(MEASURE);
  console.log('MEASURE zh 1920 tabs', JSON.stringify(m));
  check('頁籤左右內距<=5px、上下<=2px（#333 修前 9/2/3，#337 再收 1px）',
    m.tabPad === '1px/5px/2px/5px', m.tabPad);
  check('頁籤列高<=26（修前約28）', m.tabsH <= 26, m.tabsH);
  await shot('tab-tight-home-1920.png');
  const viewerNoDock = m.viewerW;
  /* 開 AI 面板：預設釘選停靠、佔版面 */
  check('點左欄 AI 入口開啟面板', await click('#side-tabs button[data-side="ai"]'));
  m = await ev(MEASURE);
  console.log('MEASURE ai pinned', JSON.stringify(m));
  check('AI 面板預設釘選（aria-pressed=true、非浮動）',
    !m.dockHidden && m.pinPressed === 'true' && !m.dockUnpinned, JSON.stringify(m.pinTitle));
  check('釘選停靠佔版面（文件區變窄）',
    m.viewerW < viewerNoDock - 200, viewerNoDock + '->' + m.viewerW);
  await shot('ai-panel-pinned-1920.png');
  /* 取消釘選：浮動覆蓋、不擠壓 */
  check('點固定針取消釘選', await click('#ai-dock-pin'));
  m = await ev(MEASURE);
  console.log('MEASURE ai floating', JSON.stringify(m));
  check('浮動狀態（class+aria+記住=0）',
    m.dockUnpinned && m.pinPressed === 'false' && m.stored === '0', m.dockPos);
  check('浮動不擠壓文件區（寬度回到無面板時）',
    Math.abs(m.viewerW - viewerNoDock) <= 2, viewerNoDock + ' vs ' + m.viewerW);
  check('浮動覆蓋文件區（面板左緣在文件區右緣內）',
    m.dockLeft < m.viewerRight && m.dockRight <= m.innerW + 1,
    m.dockLeft + '/' + m.viewerRight);
  await shot('ai-panel-floating-1920.png');
  /* 移開自動收合 */
  await moveTo('#viewer-wrap'); await sleep(800);
  m = await ev(MEASURE);
  check('浮動移開自動收合', m.dockHidden, '');
  /* 滑過 AI 入口再浮出 */
  await moveTo('#side-tabs button[data-side="ai"]'); await sleep(400);
  m = await ev(MEASURE);
  check('滑過 AI 入口浮出', !m.dockHidden && m.dockUnpinned, '');
  /* 打字中不收合 */
  await click('[data-ai-tab="chat"]');
  await click('#ai-chat-input');
  await ev(`document.querySelector('#ai-chat-input').value='測試輸入'`);
  await moveTo('#viewer-wrap'); await sleep(800);
  m = await ev(MEASURE);
  check('打字中移開不收合', !m.dockHidden && m.activeTag === 'ai-chat-input', m.activeTag);
  /* 點文件區（焦點離開）收合 */
  await click('#viewer-wrap'); await sleep(500);
  m = await ev(MEASURE);
  check('點文件區收合浮動面板', m.dockHidden, '');
  /* Esc 關閉 */
  await moveTo('#side-tabs button[data-side="ai"]'); await sleep(400);
  m = await ev(MEASURE);
  check('Esc 前面板浮出中', !m.dockHidden, '');
  wc.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  wc.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
  await sleep(400);
  m = await ev(MEASURE);
  check('Esc 關閉浮動面板', m.dockHidden, '');
  /* 選擇記住：目前未釘選，重載後開 AI 仍浮動 */
  await load('zh-Hant');
  await click('#side-tabs button[data-side="ai"]');
  m = await ev(MEASURE);
  console.log('MEASURE ai after reload unpinned', JSON.stringify(m));
  check('重開記住未釘選（浮動開啟、不擠壓）',
    !m.dockHidden && m.dockUnpinned && Math.abs(m.viewerW - viewerNoDock) <= 2,
    m.viewerW + '/' + viewerNoDock);
  /* 重新釘選：移開不收合；重載記住釘選 */
  await click('#ai-dock-pin');
  await moveTo('#viewer-wrap'); await sleep(800);
  m = await ev(MEASURE);
  check('重新釘選後移開不收合', !m.dockHidden && !m.dockUnpinned && m.stored === '1', '');
  await load('zh-Hant');
  await click('#side-tabs button[data-side="ai"]');
  m = await ev(MEASURE);
  check('重開記住釘選停靠', !m.dockHidden && !m.dockUnpinned && m.pinPressed === 'true', '');
  /* 關閉鈕 */
  await click('#ai-dock-close');
  m = await ev(MEASURE);
  check('關閉鈕關閉面板', m.dockHidden, '');
  /* 窄視窗：頁籤可達＋浮動面板不溢出 */
  await ev(`localStorage.setItem('aiDockPinned','0')`);
  for (const w of [1280, 1024, 900]) {
    win.setSize(w, 900); await sleep(800);
    const r = await ev(REACHABLE);
    console.log('REACH zh ' + w, JSON.stringify(r));
    check('窄視窗' + w + ' 幫助/AI 頁籤中心可點不被蓋、不裁切',
      r.help.hit && r.ai.hit && !r.help.clipped && !r.ai.clipped,
      JSON.stringify(r));
  }
  win.setSize(900, 900);
  await load('zh-Hant'); /* 重載讓 aiDockPinned=0 生效，真浮動量測 */
  win.setSize(900, 900); await sleep(500);
  await click('#side-tabs button[data-side="ai"]');
  m = await ev(MEASURE);
  console.log('MEASURE ai floating 900', JSON.stringify(m));
  check('窄視窗900 浮動面板不溢出', !m.dockHidden && m.dockLeft >= 0 &&
    m.dockRight <= 901, m.dockLeft + '-' + m.dockRight);
  /* 英/俄 1280 頁籤可達不裁切、AI 固定針 title 已翻譯 */
  for (const lang of ['en', 'ru']) {
    win.setSize(1280, 900);
    await load(lang);
    const r = await ev(REACHABLE);
    m = await ev(MEASURE);
    console.log('REACH ' + lang + ' 1280', JSON.stringify(r), 'pinTitle=', m.pinTitle);
    check(lang + ' 1280 幫助/AI 頁籤可點不裁切',
      r.help.hit && r.ai.hit && !r.help.clipped && !r.ai.clipped, JSON.stringify(r));
    check(lang + ' AI 固定針 title 有翻譯（非繁中原文）',
      !!m.pinTitle && !/[一-鿿]/.test(m.pinTitle), m.pinTitle);
  }
  /* 深色 */
  win.setSize(1920, 1080);
  await load('zh-Hant', true);
  m = await ev(MEASURE);
  check('深色頁籤列高<=26', m.tabsH <= 26, m.tabsH);
  await ev(`localStorage.removeItem('aiDockPinned')`);
  check('console error 0', errs.length === 0, errs.slice(0, 3).join(' | '));
  console.log(`\nui-tab-tight-ai-float-test: ${pass} passed, ${fail} failed`);
  app.exit(fail ? 1 : 0);
});
