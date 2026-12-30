/* #414 AI 結果面板浮動視窗化真實視窗測試（真實滑鼠事件）：
   釘選拖標題列撕下移動、四邊＋四角拉伸、內容等比例縮放、
   最大化/還原方框鈕與雙擊、關閉×、位置大小記住（重載保留）、
   已擺放視窗移開不自動收合、未擺放浮動自動收合照舊、
   四頁籤（模型狀態/文字翻譯/AI 對話/翻譯取代）不藏字不跑版。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-ai-panel-window-test.js
   AIWIN_SHOT_DIR=/path 存截圖（本機給 wang 看，不上傳 GitHub）。 */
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
ipcMain.handle('app-version', async () => '12.10.41-test');
ipcMain.handle('read-font', async () => new Uint8Array());
ipcMain.handle('window-control', async () => null);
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
  const dock = q('#ai-dock'), main = q('#main'), viewer = q('#viewer-wrap');
  const dr = dock && !dock.hidden ? dock.getBoundingClientRect() : null;
  const mr = main.getBoundingClientRect();
  const tab = q('#ai-dock .ai-tab.active') || q('#ai-dock .ai-tab');
  const tr = tab ? tab.getBoundingClientRect() : null;
  const tabs = [...document.querySelectorAll('#ai-dock .ai-tab')].map(t => {
    const r = t.getBoundingClientRect();
    return { text: t.textContent.trim(), w: Math.round(r.width),
      h: Math.round(r.height), clipped: t.scrollWidth > t.clientWidth + 2 &&
        t.scrollHeight > t.clientHeight + 2 };
  });
  const body = q('#ai-dock-body');
  const br = body ? body.getBoundingClientRect() : null;
  return { innerW: innerWidth, innerH: innerHeight,
    main: { x: Math.round(mr.left), y: Math.round(mr.top),
      w: Math.round(mr.width), h: Math.round(mr.height) },
    viewerW: Math.round(viewer.getBoundingClientRect().width),
    hidden: !dock || dock.hidden,
    x: dr ? Math.round(dr.left - mr.left) : -1,
    y: dr ? Math.round(dr.top - mr.top) : -1,
    w: dr ? Math.round(dr.width) : 0, h: dr ? Math.round(dr.height) : 0,
    right: dr ? Math.round(dr.right) : -1, bottom: dr ? Math.round(dr.bottom) : -1,
    pos: dock ? getComputedStyle(dock).position : '',
    isWindow: !!(dock && dock.classList.contains('ai-window')),
    isMax: !!(dock && dock.classList.contains('ai-maximized')),
    unpinned: !!(dock && dock.classList.contains('ai-unpinned')),
    scale: dock && dock.dataset.aiScale ? parseFloat(dock.dataset.aiScale) : 1,
    bodyBottomGap: dr && br ? Math.round(dr.bottom - br.bottom) : -1,
    bodyRightGap: dr && br ? Math.round(dr.right - br.right) : -1,
    tabH: tr ? Math.round(tr.height) : 0, tabs,
    pinPressed: q('#ai-dock-pin') ? q('#ai-dock-pin').getAttribute('aria-pressed') : null,
    maxPressed: q('#ai-dock-max') ? q('#ai-dock-max').getAttribute('aria-pressed') : null,
    maxTitle: q('#ai-dock-max') ? q('#ai-dock-max').title : '',
    handles: document.querySelectorAll('#ai-dock .ai-win-resize').length,
    stored: (() => { try { return localStorage.getItem('aiDockWindow'); }
      catch (e) { return 'err'; } })(),
    state: window.__aiDockPin ? window.__aiDockPin.getWindow() : null };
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
  async function point(sel, fx, fy) {
    /* 面板內容 zoom 縮放時 getBoundingClientRect 為未縮放座標，
       換算成真實滑鼠要點的視覺座標（以面板左緣/內容區上緣為原點） */
    return ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)});
      if (!e) return null; const r = e.getBoundingClientRect();
      const dock = document.querySelector('#ai-dock');
      const body = document.querySelector('#ai-dock-body');
      let left = r.left, top = r.top, w = r.width, h = r.height;
      if (dock && body && dock.classList.contains('ai-window') &&
          body.contains(e)) {
        const scale = parseFloat(dock.dataset.aiScale || '1');
        /* zoom 子樹的 rect 是除以倍率後的座標，乘回倍率才是視覺座標 */
        left = r.left * scale;
        top = r.top * scale;
        w = r.width * scale; h = r.height * scale;
      }
      return { x: Math.round(left + w * ${fx == null ? 0.5 : fx}),
        y: Math.round(top + h * ${fy == null ? 0.5 : fy}),
        left: Math.round(left), top: Math.round(top),
        right: Math.round(left + w), bottom: Math.round(top + h),
        w: Math.round(w), h: Math.round(h) }; })()`);
  }
  async function click(sel) {
    const pt = await point(sel); if (!pt) return false;
    wc.sendInputEvent({ type: 'mouseMove', x: pt.x, y: pt.y });
    wc.sendInputEvent({ type: 'mouseDown', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
    wc.sendInputEvent({ type: 'mouseUp', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
    await sleep(450); return true;
  }
  async function drag(x1, y1, x2, y2) {
    wc.sendInputEvent({ type: 'mouseMove', x: x1, y: y1 });
    await sleep(120);
    wc.sendInputEvent({ type: 'mouseDown', x: x1, y: y1, button: 'left', clickCount: 1 });
    for (let i = 1; i <= 8; i++) {
      wc.sendInputEvent({ type: 'mouseMove',
        x: Math.round(x1 + (x2 - x1) * i / 8),
        y: Math.round(y1 + (y2 - y1) * i / 8) });
      await sleep(60);
    }
    wc.sendInputEvent({ type: 'mouseUp', x: x2, y: y2, button: 'left', clickCount: 1 });
    await sleep(450);
  }
  async function shot(name) {
    if (!process.env.AIWIN_SHOT_DIR) return;
    fs.mkdirSync(process.env.AIWIN_SHOT_DIR, { recursive: true });
    const img = await wc.capturePage();
    const p = path.join(process.env.AIWIN_SHOT_DIR, name);
    fs.writeFileSync(p, img.toPNG()); console.log('SHOT ' + p);
  }
  const tabsOk = m => m.tabs.length === 4 &&
    m.tabs.every(t => t.w > 30 && t.h >= 20 && !t.clipped);

  await load('zh-Hant');
  await ev(`localStorage.removeItem('aiDockPinned');
    localStorage.removeItem('aiDockWindow'); location.reload()`);
  await sleep(2400);
  await click('#side-tabs button[data-side="ai"]');
  let m = await ev(MEASURE);
  console.log('MEASURE pinned', JSON.stringify(m));
  check('預設釘選停靠、四頁籤齊全不藏字、8 個拉伸把手、方框鈕存在',
    !m.hidden && m.pinPressed === 'true' && !m.isWindow && tabsOk(m) &&
    m.handles === 8 && m.maxPressed === 'false', JSON.stringify(m.tabs));
  const pinnedTabH = m.tabH, pinnedX = m.x, viewerPinned = m.viewerW;
  await shot('aiwin-01-pinned.png');

  /* 拖標題列撕下移動（左 520、下 110） */
  const head = await point('#ai-dock-head', 0.25, 0.5);
  await drag(head.x, head.y, head.x - 520, head.y + 110);
  m = await ev(MEASURE);
  console.log('MEASURE after title drag', JSON.stringify(m));
  check('拖標題列撕下成浮動視窗並移動（取消釘選、不擠壓文件）',
    !m.hidden && m.isWindow && m.unpinned && m.pinPressed === 'false' &&
    Math.abs(m.x - (pinnedX - 520)) <= 6 && m.y >= 80 &&
    m.viewerW > viewerPinned + 200,
    'x ' + pinnedX + '->' + m.x + ' y=' + m.y + ' viewer ' +
    viewerPinned + '->' + m.viewerW);
  check('撕下當下內容不跳動（縮放約 100%）、四頁籤不藏字',
    m.scale > 0.92 && m.scale < 1.08 && tabsOk(m), 'scale=' + m.scale);
  await shot('aiwin-02-floating-moved.png');

  /* 已擺放視窗：移開滑鼠＋點文件區不自動收合 */
  const vw = await point('#viewer-wrap', 0.3, 0.5);
  wc.sendInputEvent({ type: 'mouseMove', x: vw.x, y: vw.y });
  await sleep(800);
  await click('#viewer-wrap');
  m = await ev(MEASURE);
  check('已擺放浮動視窗移開/點文件區不自動收合（像一般視窗）', !m.hidden, '');

  /* 右下角拉伸放大：寬+260 高+80，內容等比例放大 */
  const beforeResize = m;
  await drag(m.main.x + m.x + m.w - 4, m.main.y + m.y + m.h - 4,
    m.main.x + m.x + m.w + 256, m.main.y + m.y + m.h + 76);
  m = await ev(MEASURE);
  console.log('MEASURE after se resize', JSON.stringify(m));
  check('右下角拉伸變大（寬高增加）',
    m.w >= beforeResize.w + 220 && m.h >= beforeResize.h + 10,
    beforeResize.w + 'x' + beforeResize.h + '->' + m.w + 'x' + m.h);
  check('拉大後按鈕頁籤等比例放大（縮放>115%、頁籤變高、不藏字）',
    m.scale > 1.15 && m.tabH * m.scale > pinnedTabH + 3 && tabsOk(m),
    'scale=' + m.scale + ' tabH ' + pinnedTabH + '->' +
    Math.round(m.tabH * m.scale));
  check('縮放後內容區不溢出視窗（zoom 座標換算後貼齊右緣）',
    m.right <= m.innerW + 1 && m.bottom <= m.main.y + m.main.h + 1,
    'right=' + m.right + ' bottom=' + m.bottom);
  await shot('aiwin-03-resized-large.png');

  /* 四邊拉伸：左邊往右縮寬、上邊往下縮高、右邊往左、下邊往上 */
  let g = m;
  await drag(g.main.x + g.x + 3, g.main.y + g.y + Math.round(g.h / 2),
    g.main.x + g.x + 123, g.main.y + g.y + Math.round(g.h / 2));
  m = await ev(MEASURE);
  check('左邊拉伸縮寬且左緣跟隨', m.w <= g.w - 90 && m.x >= g.x + 90,
    g.x + '/' + g.w + '->' + m.x + '/' + m.w);
  g = m;
  await drag(g.main.x + g.x + Math.round(g.w / 2), g.main.y + g.y + 3,
    g.main.x + g.x + Math.round(g.w / 2), g.main.y + g.y + 83);
  m = await ev(MEASURE);
  check('上邊拉伸縮高且上緣跟隨', m.h <= g.h - 55 && m.y >= g.y + 55,
    g.y + '/' + g.h + '->' + m.y + '/' + m.h);
  g = m;
  await drag(g.main.x + g.x + g.w - 3, g.main.y + g.y + Math.round(g.h / 2),
    g.main.x + g.x + g.w - 83, g.main.y + g.y + Math.round(g.h / 2));
  m = await ev(MEASURE);
  check('右邊拉伸縮寬', m.w <= g.w - 55, g.w + '->' + m.w);
  g = m;
  await drag(g.main.x + g.x + Math.round(g.w / 2), g.main.y + g.y + g.h - 3,
    g.main.x + g.x + Math.round(g.w / 2), g.main.y + g.y + g.h - 83);
  m = await ev(MEASURE);
  check('下邊拉伸縮高、縮小後內容等比例縮小（>=80% 保底）',
    m.h <= g.h - 55 && m.scale >= 0.8 && m.scale < beforeResize.scale + 0.35 &&
    tabsOk(m), g.h + '->' + m.h + ' scale=' + m.scale);
  /* 其餘三角：西北、東北、西南各拉一次驗證方向 */
  g = m;
  await drag(g.main.x + g.x + 4, g.main.y + g.y + 4,
    g.main.x + g.x - 56, g.main.y + g.y - 36);
  m = await ev(MEASURE);
  check('左上角拉伸（往左上變大）', m.w >= g.w + 35 && m.h >= g.h + 15,
    g.w + 'x' + g.h + '->' + m.w + 'x' + m.h);
  g = m;
  await drag(g.main.x + g.x + g.w - 4, g.main.y + g.y + 4,
    g.main.x + g.x + g.w + 56, g.main.y + g.y - 36);
  m = await ev(MEASURE);
  check('右上角拉伸（往右上變大）', m.w >= g.w + 35 && m.h >= g.h + 15,
    g.w + 'x' + g.h + '->' + m.w + 'x' + m.h);
  g = m;
  await drag(g.main.x + g.x + 4, g.main.y + g.y + g.h - 4,
    g.main.x + g.x - 56, g.main.y + g.y + g.h + 36);
  m = await ev(MEASURE);
  check('左下角拉伸（往左下變大）、不超出主工作區',
    m.w >= g.w + 35 && m.h >= g.h + 15 && m.x >= 0 && m.y >= 0 &&
    m.right <= m.innerW + 1 && m.bottom <= m.main.y + m.main.h + 1,
    g.w + 'x' + g.h + '->' + m.w + 'x' + m.h);
  await shot('aiwin-04-resized-edges.png');

  /* 四頁籤逐一切換不藏字（縮放狀態下） */
  for (const tab of ['model', 'summary', 'chat', 'translate']) {
    await click('[data-ai-tab="' + tab + '"]');
    m = await ev(MEASURE);
    const panelVisible = await ev(
      `!document.querySelector('#ai-tab-${tab}').hidden`);
    check('頁籤 ' + tab + ' 可切換顯示、四頁籤不藏字',
      panelVisible && tabsOk(m), JSON.stringify(m.tabs));
    await shot('aiwin-tab-' + tab + '.png');
  }

  /* 方框鈕最大化 → 還原回原位原尺寸 */
  const preMax = m;
  await click('#ai-dock-max');
  m = await ev(MEASURE);
  console.log('MEASURE maximized', JSON.stringify(m));
  check('方框鈕最大化填滿主工作區（還原圖示/aria、縮放上限150%）',
    m.isMax && m.maxPressed === 'true' && m.x === 0 && m.y === 0 &&
    Math.abs(m.w - m.main.w) <= 2 && Math.abs(m.h - m.main.h) <= 2 &&
    m.scale <= 1.5 && tabsOk(m),
    m.w + 'x' + m.h + ' main ' + m.main.w + 'x' + m.main.h +
    ' scale=' + m.scale + ' title=' + m.maxTitle);
  await shot('aiwin-05-maximized.png');
  await click('#ai-dock-max');
  m = await ev(MEASURE);
  check('再按方框還原回原本位置大小',
    !m.isMax && Math.abs(m.x - preMax.x) <= 3 && Math.abs(m.y - preMax.y) <= 3 &&
    Math.abs(m.w - preMax.w) <= 3 && Math.abs(m.h - preMax.h) <= 3,
    preMax.x + ',' + preMax.y + ' ' + preMax.w + 'x' + preMax.h +
    ' -> ' + m.x + ',' + m.y + ' ' + m.w + 'x' + m.h);

  /* 雙擊標題列最大化、最大化拖標題列還原跟隨 */
  const head2 = await point('#ai-dock-head', 0.25, 0.5);
  wc.sendInputEvent({ type: 'mouseMove', x: head2.x, y: head2.y });
  wc.sendInputEvent({ type: 'mouseDown', x: head2.x, y: head2.y, button: 'left', clickCount: 1 });
  wc.sendInputEvent({ type: 'mouseUp', x: head2.x, y: head2.y, button: 'left', clickCount: 1 });
  wc.sendInputEvent({ type: 'mouseDown', x: head2.x, y: head2.y, button: 'left', clickCount: 2 });
  wc.sendInputEvent({ type: 'mouseUp', x: head2.x, y: head2.y, button: 'left', clickCount: 2 });
  await sleep(500);
  m = await ev(MEASURE);
  check('雙擊標題列最大化', m.isMax, '');
  const head3 = await point('#ai-dock-head', 0.4, 0.5);
  await drag(head3.x, head3.y, head3.x - 200, head3.y + 160);
  m = await ev(MEASURE);
  check('最大化拖標題列還原成視窗並跟隨移動',
    !m.isMax && m.isWindow && m.w < m.main.w - 200 && m.y >= 25,
    m.x + ',' + m.y + ' ' + m.w + 'x' + m.h);
  await shot('aiwin-06-restored-drag.png');

  /* 位置大小記住：重載後開 AI 回到原位 */
  const remembered = m;
  check('位置大小已存本機', !!m.stored && m.stored.includes('"placed":true'),
    String(m.stored).slice(0, 120));
  await load('zh-Hant');
  await click('#side-tabs button[data-side="ai"]');
  m = await ev(MEASURE);
  console.log('MEASURE after reload', JSON.stringify(m));
  check('重載後記住位置大小與浮動視窗狀態',
    !m.hidden && m.isWindow && Math.abs(m.x - remembered.x) <= 3 &&
    Math.abs(m.y - remembered.y) <= 3 && Math.abs(m.w - remembered.w) <= 3 &&
    Math.abs(m.h - remembered.h) <= 3,
    remembered.x + ',' + remembered.y + ' ' + remembered.w + 'x' +
    remembered.h + ' -> ' + m.x + ',' + m.y + ' ' + m.w + 'x' + m.h);

  /* 重新釘選回停靠；再取消釘選回記住的視窗位置 */
  await click('#ai-dock-pin');
  m = await ev(MEASURE);
  check('重新釘選回右側停靠佔版面',
    !m.hidden && !m.isWindow && m.pinPressed === 'true' &&
    m.viewerW < remembered.viewerW - 150, 'viewer=' + m.viewerW);
  await click('#ai-dock-pin');
  m = await ev(MEASURE);
  check('再取消釘選回到記住的浮動視窗位置',
    m.isWindow && Math.abs(m.x - remembered.x) <= 3 &&
    Math.abs(m.w - remembered.w) <= 3, m.x + '/' + m.w);

  /* 關閉× */
  await click('#ai-dock-close');
  m = await ev(MEASURE);
  check('關閉×關閉面板', m.hidden, '');

  /* 未擺放浮動既有行為：清掉視窗記憶、取消釘選、移開自動收合 */
  await ev(`localStorage.removeItem('aiDockWindow');
    localStorage.setItem('aiDockPinned','0'); location.reload()`);
  await sleep(2400);
  await click('#side-tabs button[data-side="ai"]');
  m = await ev(MEASURE);
  check('未擺放浮動貼右全高（原行為）',
    !m.hidden && m.unpinned && !m.isWindow && m.right >= m.innerW - 2,
    'right=' + m.right);
  const dockPt = await point('#ai-dock-head', 0.3, 0.5);
  wc.sendInputEvent({ type: 'mouseMove', x: dockPt.x, y: dockPt.y });
  await sleep(300);
  const vw2 = await point('#viewer-wrap', 0.3, 0.5);
  wc.sendInputEvent({ type: 'mouseMove', x: vw2.x, y: vw2.y });
  await sleep(900);
  m = await ev(MEASURE);
  check('未擺放浮動移開自動收合照舊', m.hidden, '');

  /* 窄視窗 900：擺放視窗夾回可見、四頁籤不藏字 */
  await ev(`localStorage.setItem('aiDockWindow', JSON.stringify(
    {x:700,y:500,w:760,h:700,baseH:800,placed:true,maximized:false,prev:null}));
    localStorage.setItem('aiDockPinned','0'); location.reload()`);
  await sleep(2400);
  win.setSize(900, 900); await sleep(700);
  await click('#side-tabs button[data-side="ai"]');
  m = await ev(MEASURE);
  console.log('MEASURE narrow 900', JSON.stringify(m));
  check('窄視窗900 記住位置夾回可見不溢出、四頁籤不藏字',
    !m.hidden && m.x >= 0 && m.right <= 901 && m.bottom <= 901 && tabsOk(m),
    m.x + ',' + m.y + ' ' + m.w + 'x' + m.h + ' right=' + m.right);
  await shot('aiwin-07-narrow900.png');
  win.setSize(1920, 1080); await sleep(500);

  /* 英/俄：方框鈕 title 有翻譯 */
  for (const lang of ['en', 'ru']) {
    await load(lang);
    await click('#side-tabs button[data-side="ai"]');
    m = await ev(MEASURE);
    check(lang + ' 最大化方框鈕 title 有翻譯、四頁籤不藏字',
      !!m.maxTitle && !/[一-鿿]/.test(m.maxTitle) && tabsOk(m), m.maxTitle);
  }
  /* 深色 */
  await load('zh-Hant', true);
  await click('#side-tabs button[data-side="ai"]');
  m = await ev(MEASURE);
  check('深色模式面板開啟不藏字', !m.hidden && tabsOk(m), '');
  await shot('aiwin-08-dark.png');
  await ev(`localStorage.removeItem('aiDockWindow');
    localStorage.removeItem('aiDockPinned')`);
  check('console error 0', errs.length === 0, errs.slice(0, 3).join(' | '));
  console.log(`\nui-ai-panel-window-test: ${pass} passed, ${fail} failed`);
  app.exit(fail ? 1 : 0);
});
