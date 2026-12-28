/* #337 所有按鈕減少周圍空白真實視窗量測：
   繁中 1920 各表面按鈕內距/尺寸守門、全頁籤標籤不裁切、分割箭頭在
   主按鈕正下方、窄視窗 1280/1024/900 群組收合與幫助/AI 可點、
   深色、英/俄不裁切、使用者選「大」仍可放大、150% 縮放不裁切。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-button-compact-337-test.js
   BTN337_SHOT_DIR=/path 存截圖（home/comment/prefs/ai）。 */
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
ipcMain.handle('app-version', async () => '12.10.36-test');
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
  if (ok) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}
const MEASURE = `(() => {
  const q = s => document.querySelector(s);
  const pad = s => { const e = q(s); if (!e) return null;
    const c = getComputedStyle(e);
    return [c.paddingTop, c.paddingRight, c.paddingBottom, c.paddingLeft]
      .map(v => parseFloat(v)); };
  const rect = s => { const e = q(s); if (!e) return null;
    const r = e.getBoundingClientRect();
    return { w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 }; };
  const clipped = [...document.querySelectorAll('.panel.active .rb-label')]
    .filter(e => e.offsetParent !== null &&
      (e.scrollHeight > e.clientHeight + 2 || e.scrollWidth > e.clientWidth + 2))
    .map(e => e.textContent.trim());
  const splits = [...document.querySelectorAll('.panel.active .split')].map(sp => {
    const btn = sp.querySelector(':scope > .rb-lg, :scope > .rb-sm');
    const arrow = sp.querySelector(':scope > .split-arrow');
    if (!arrow || !btn) return null;
    const b = btn.getBoundingClientRect(), a = arrow.getBoundingClientRect();
    const sm = btn.classList.contains('rb-sm');
    return { sm, dx: Math.round(Math.abs((a.left + a.width / 2) -
        (b.left + b.width / 2)) * 10) / 10,
      dy: Math.round(Math.abs((a.top + a.height / 2) -
        (b.top + b.height / 2)) * 10) / 10,
      gap: Math.round((a.top - b.bottom) * 10) / 10,
      arrowW: Math.round(a.width), arrowH: Math.round(a.height) };
  }).filter(Boolean);
  const reach = {};
  for (const name of ['help', 'ai']) {
    const e = q('.tab[data-tab="' + name + '"]');
    if (!e) { reach[name] = null; continue; }
    const r = e.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    reach[name] = { w: Math.round(r.width), hit: hit === e || e.contains(hit),
      clipped: e.scrollWidth > e.clientWidth + 2 };
  }
  return { innerW: innerWidth, lang: document.documentElement.lang,
    dark: document.body.classList.contains('dark'),
    total: Math.round(q('#main').getBoundingClientRect().top),
    title: rect('#titlebar'), tabsH: rect('#tabs'),
    panel: rect('.panel.active'), status: rect('#statusbar'),
    tabPad: pad('#tabs .tab[data-tab="home"]'),
    tabFilePad: pad('#tabs .tab-file'),
    qaPad: pad('#titlebar .qa-btn'), qa: rect('#titlebar .qa-btn'),
    winBtn: rect('.win-btn'),
    rbLgPad: pad('.panel.active .rb-lg'), rbLg: rect('.panel.active .rb-lg'),
    rbSmPad: pad('.panel.active .rb-sm'), rbSm: rect('.panel.active .rb-sm'),
    groupPad: pad('.panel.active .group'), panelPad: pad('.panel.active'),
    rail: rect('#side-rail'), sideBtnPad: pad('#side-tabs button'),
    sideBtn: rect('#side-tabs button'),
    sbPad: pad('.sb-btn'), sb: rect('.sb-btn'),
    welcomeCardPad: pad('.welcome-card'), welcomeCard: rect('.welcome-card'),
    lgIcon: rect('.panel.active .rb-lg .ic'),
    collapsed: [...document.querySelectorAll('.panel.active .group.rb-collapsed')].length,
    groups: document.querySelectorAll('.panel.active .group').length,
    clipped, splits, reach };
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
  async function click(sel) {
    const pt = await ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)});
      if (!e) return null; const r = e.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
    if (!pt) return false;
    wc.sendInputEvent({ type: 'mouseMove', x: pt.x, y: pt.y });
    wc.sendInputEvent({ type: 'mouseDown', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
    wc.sendInputEvent({ type: 'mouseUp', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
    await sleep(650); return true;
  }
  async function shot(name) {
    if (!process.env.BTN337_SHOT_DIR) return;
    fs.mkdirSync(process.env.BTN337_SHOT_DIR, { recursive: true });
    const img = await wc.capturePage();
    const p = path.join(process.env.BTN337_SHOT_DIR, name);
    fs.writeFileSync(p, img.toPNG()); console.log('SHOT ' + p);
  }
  async function at(w) { win.setSize(w, 1080); await sleep(900); return ev(MEASURE); }

  await load('zh-Hant');
  let m = await at(1920);
  console.log('MEASURE zh 1920', JSON.stringify(m));
  check('繁中1920 功能區大按鈕內距<=1/2/0（修前2/3/1）',
    m.rbLgPad && m.rbLgPad[0] <= 1 && m.rbLgPad[1] <= 2 && m.rbLgPad[2] <= 0,
    JSON.stringify(m.rbLgPad));
  check('繁中1920 功能區小按鈕左右內距<=3/2（修前5/4）',
    m.rbSmPad && m.rbSmPad[1] <= 3 && m.rbSmPad[3] <= 2, JSON.stringify(m.rbSmPad));
  check('繁中1920 群組/面板左右留白<=4/5（修前6/7）',
    m.groupPad[1] <= 4 && m.panelPad[1] <= 5,
    JSON.stringify([m.groupPad, m.panelPad]));
  check('繁中1920 頁籤左右內距<=5、檔案頁籤<=7（修前6/9）',
    m.tabPad[1] <= 5 && m.tabFilePad[1] <= 7,
    JSON.stringify([m.tabPad, m.tabFilePad]));
  check('繁中1920 快速存取內距<=1/3、視窗鈕<=38x28（修前2/4、42x30）',
    m.qaPad[0] <= 1 && m.qaPad[1] <= 3 && (!m.winBtn || m.winBtn.w <= 38),
    JSON.stringify([m.qaPad, m.winBtn]));
  check('繁中1920 左側欄<=48、側欄鈕上下內距<=4（修前52/6）',
    m.rail.w <= 48 && m.sideBtnPad[0] <= 4, JSON.stringify([m.rail, m.sideBtnPad]));
  check('繁中1920 狀態列<=30、狀態鈕內距<=1/5（修前32、2/7）',
    m.status.h <= 30 && m.sbPad[0] <= 1 && m.sbPad[1] <= 5,
    JSON.stringify([m.status, m.sbPad]));
  check('繁中1920 歡迎卡內距<=9/10（修前12/12）',
    m.welcomeCardPad[0] <= 9 && m.welcomeCardPad[1] <= 10,
    JSON.stringify(m.welcomeCardPad));
  check('繁中1920 首頁標籤不裁切、群組不收合',
    m.clipped.length === 0 && m.collapsed === 0, m.clipped.join(','));
  check('分割箭頭在主按鈕正下方（大）/右側貼齊（小）、箭頭高<=11',
    m.splits.length > 0 && m.splits.every(s => s.sm
      ? s.dy <= 2 && s.arrowW <= 13
      : s.dx <= 2 && s.gap >= -2 && s.gap <= 3 && s.arrowH <= 11),
    JSON.stringify(m.splits));
  await shot('btn337-home-1920.png');
  for (const tab of ['comment', 'convert', 'organize', 'protect', 'form',
    'review', 'view', 'ai', 'home']) {
    const ok = await click('.tab[data-tab="' + tab + '"]');
    m = await ev(MEASURE);
    console.log('MEASURE zh tab ' + tab, JSON.stringify(
      { panelH: m.panel && m.panel.h, total: m.total,
        clipped: m.clipped, collapsed: m.collapsed, splits: m.splits.length }));
    check('繁中1920 頁籤 ' + tab + ' 標籤不裁切、箭頭位置正確',
      ok && m.clipped.length === 0 && m.splits.every(s => s.sm
        ? s.dy <= 2 : s.dx <= 2 && s.gap >= -2 && s.gap <= 3),
      m.clipped.join(','));
    if (tab === 'comment') await shot('btn337-comment-1920.png');
  }
  /* 偏好設定對話框 */
  check('點快速存取偏好設定開啟對話框', await click('#titlebar .qa-btn[data-act="prefs"]'));
  const pref = await ev(`(() => { const q = s => document.querySelector(s);
    const pad = s => { const e = q(s); if (!e) return null;
      const c = getComputedStyle(e);
      return [c.paddingTop, c.paddingRight].map(v => parseFloat(v)); };
    const r = s => { const e = q(s); if (!e) return null;
      const b = e.getBoundingClientRect();
      return { w: Math.round(b.width), h: Math.round(b.height) }; };
    return { modalHidden: !q('#modal-back') || q('#modal-back').hidden,
      catPad: pad('.v8-pref-cat'), cat: r('.v8-pref-cat'),
      btn: r('#modal-btns button'), btnPad: pad('#modal-btns button') }; })()`);
  console.log('MEASURE prefs', JSON.stringify(pref));
  check('偏好設定分類鈕內距<=3/7、對話框鈕高<=28（修前5/9、32）',
    !pref.modalHidden && pref.catPad && pref.catPad[0] <= 3 && pref.catPad[1] <= 7 &&
    pref.btn && pref.btn.h <= 28, JSON.stringify(pref));
  await shot('btn337-prefs-1920.png');
  await ev(`document.querySelector('#modal-btns button') &&
    document.querySelector('#modal-btns button').click()`);
  await sleep(500);
  /* AI 面板 */
  check('點左欄 AI 入口開啟面板', await click('#side-tabs button[data-side="ai"]'));
  const ai = await ev(`(() => { const q = s => document.querySelector(s);
    const pad = s => { const e = q(s); if (!e) return null;
      const c = getComputedStyle(e);
      return [c.paddingTop, c.paddingRight].map(v => parseFloat(v)); };
    const r = s => { const e = q(s); if (!e) return null;
      const b = e.getBoundingClientRect();
      return { w: Math.round(b.width), h: Math.round(b.height) }; };
    return { hidden: !q('#ai-dock') || q('#ai-dock').hidden,
      headPad: pad('#ai-dock-head'), tabPad: pad('#ai-dock .ai-tab'),
      tab: r('#ai-dock .ai-tab'), pinPad: pad('#ai-dock-pin') }; })()`);
  console.log('MEASURE ai', JSON.stringify(ai));
  check('AI 面板標題內距<=6/10、頁籤內距<=4/3、固定針<=3/5',
    !ai.hidden && ai.headPad[0] <= 6 && ai.headPad[1] <= 10 &&
    ai.tabPad[0] <= 4 && ai.tabPad[1] <= 3 && ai.pinPad[0] <= 3,
    JSON.stringify(ai));
  await shot('btn337-ai-1920.png');
  await click('#ai-dock-close');
  /* 使用者自選大小保留 */
  await ev(`window.RibbonDisplay.apply({ ribbonIconSize: 'large' })`);
  await sleep(600); m = await ev(MEASURE);
  check('使用者選大仍放大（大圖示約32）', m.lgIcon && Math.abs(m.lgIcon.w - 32) < 1,
    JSON.stringify(m.lgIcon));
  await ev(`window.RibbonDisplay.apply({ ribbonIconSize: 'medium' })`);
  await sleep(600);
  /* 窄視窗 */
  for (const w of [1280, 1024, 900]) {
    m = await at(w);
    console.log('MEASURE zh ' + w, JSON.stringify(
      { total: m.total, collapsed: m.collapsed, groups: m.groups,
        clipped: m.clipped, reach: m.reach }));
    check('窄視窗' + w + ' 幫助/AI 頁籤點得到不被蓋住、不裁切',
      m.reach.help && m.reach.help.hit && !m.reach.help.clipped &&
      m.reach.ai && m.reach.ai.hit && !m.reach.ai.clipped,
      JSON.stringify(m.reach));
    if (w === 900) check('窄視窗900 放得下或群組收合接手（按鈕變小後可不收合）',
      m.clipped.length === 0, m.collapsed + '/' + m.groups);
  }
  m = await at(760);
  console.log('MEASURE zh 760', JSON.stringify(
    { total: m.total, collapsed: m.collapsed, groups: m.groups, clipped: m.clipped }));
  check('更窄760 群組收合機制照舊接手', m.collapsed > 0,
    m.collapsed + '/' + m.groups);
  win.setSize(1920, 1080); await sleep(700);
  /* 150% 縮放（DPI 近似）：標籤不裁切 */
  wc.setZoomFactor(1.5); await sleep(700);
  m = await ev(MEASURE);
  console.log('MEASURE zoom150', JSON.stringify(
    { innerW: m.innerW, clipped: m.clipped, reach: m.reach }));
  check('150% 縮放標籤不裁切', m.clipped.length === 0, m.clipped.join(','));
  wc.setZoomFactor(1); await sleep(500);
  /* 深色 + 英/俄 */
  for (const [lang, dark] of [['zh-Hant', true], ['en', false], ['ru', false]]) {
    await load(lang, dark);
    m = await at(1920);
    console.log('MEASURE ' + lang + (dark ? ' dark' : ''), JSON.stringify(
      { total: m.total, clipped: m.clipped, tabPad: m.tabPad }));
    check(lang + (dark ? ' 深色' : '') + ' 1920 首頁標籤不裁切',
      m.lang === lang && (!dark || m.dark) && m.clipped.length === 0,
      m.clipped.join(','));
    if (lang !== 'zh-Hant') {
      await click('.tab[data-tab="comment"]');
      m = await ev(MEASURE);
      check(lang + ' 註解頁籤標籤不裁切', m.clipped.length === 0,
        m.clipped.join(','));
    }
  }
  check('console error 0', errs.length === 0, errs.slice(0, 3).join(' | '));
  console.log(`\nui-button-compact-337-test: ${pass} passed, ${fail} failed`);
  app.exit(fail ? 1 : 0);
});
