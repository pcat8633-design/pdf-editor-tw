/* #357 收合時 hover 頁籤浮動展開真實滑鼠/鍵盤測試：
   收合→hover 頁籤浮動展開不擠壓文件區→換頁籤切換→進展開區不關→
   分割選單開著移開不誤關、Esc 先關選單再關展開區→離開延遲關閉→
   點頁籤永久展開、展開狀態移開不隱藏→輸入控件焦點不誤關→
   鍵盤焦點展開→窄視窗/深色/英/俄/自訂頁籤。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-ribbon-hover-test.js
   HOVER_SHOT=/path.png 存收合 hover 展開截圖（只放本機）。 */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();
let prefs = { uiLanguage: 'zh-Hant',
  ribbonCustomLayout: { version: 2, hiddenTabs: [], builtinOverrides: {},
    customTabs: [{ id: 'ctab_hover1', label: '我的常用',
      groups: [{ id: 'cgrp_hover1', label: '常用', items: [{ type: 'sep' }] }] }] } };
let store = { prefs };
ipcMain.handle('store-get', async () => JSON.parse(JSON.stringify(store)));
ipcMain.handle('store-set', async (_e, d) => {
  store = Object.assign({}, store, JSON.parse(JSON.stringify(d || {})));
  if (store.prefs) prefs = store.prefs;
  return store;
});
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
  'model-status', 'model-runtime-install', 'list-printers', 'print-html', 'print-pdf',
  'open-image', 'decrypt-pdf', 'window-control', 'cad-dwg-to-pdf',
  'cad-dxf-to-dwg', 'cad-status', 'llm-chat-cancel']) ipcMain.handle(ch, async () => null);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name + (detail ? ' — ' + detail : '')); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}
setTimeout(() => { console.log('TIMEOUT'); app.exit(2); }, 180000);

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1400, height: 900, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'),
      contextIsolation: true, nodeIntegration: false } });
  const errs = [];
  win.webContents.on('console-message', (_e, l, m) => { if (l >= 3) { errs.push(m); console.log('CONSOLE-ERR', m); } });
  const wc = win.webContents;
  const ev = c => wc.executeJavaScript(c, true);
  async function load() {
    store = { prefs };
    await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
    for (let i = 0; i < 60; i++) {
      if (await ev('!!window.AppBridge')) break;
      await sleep(300);
    }
    await sleep(1500);
  }
  const state = () => ev(`(() => {
    const p = document.querySelector('.panel.active');
    const pr = p ? p.getBoundingClientRect() : null;
    const tabs = document.querySelector('#tabs').getBoundingClientRect();
    return { collapsed: document.body.classList.contains('ribbon-collapsed'),
      hover: document.body.classList.contains('ribbon-hover-open'),
      dark: document.body.classList.contains('dark'),
      lang: document.documentElement.lang,
      activeTab: (document.querySelector('#tabs .tab.active') || {}).dataset?.tab,
      activePanel: p ? p.dataset.panel : null,
      panelVisible: !!(p && getComputedStyle(p).display !== 'none' && pr.height > 0),
      panelPos: p ? getComputedStyle(p).position : null,
      panelTop: pr ? Math.round(pr.top) : -1, tabsBottom: Math.round(tabs.bottom),
      panelW: pr ? Math.round(pr.width) : -1, innerW: window.innerWidth,
      mainTop: Math.round(document.querySelector('#main').getBoundingClientRect().top),
      splitOpen: [...document.querySelectorAll('.split-menu')].some(m => !m.hidden),
      ariaBtn: document.querySelector('#ribbon-collapse').getAttribute('aria-expanded'),
      ariaActive: (document.querySelector('#tabs .tab.active') || {})
        .getAttribute?.('aria-expanded') };
  })()`);
  async function center(sel) {
    return ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)});
      if (!e) return null; e.scrollIntoView({block:'nearest', inline:'center'});
      const r = e.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2),
        w: r.width, h: r.height }; })()`);
  }
  async function moveTo(sel) {
    const c = await center(sel);
    if (!c || !c.w) return false;
    wc.sendInputEvent({ type: 'mouseMove', x: c.x, y: c.y });
    return true;
  }
  async function moveXY(x, y) {
    wc.sendInputEvent({ type: 'mouseMove', x, y });
  }
  async function click(sel) {
    const c = await center(sel);
    if (!c || !c.w) return false;
    wc.sendInputEvent({ type: 'mouseMove', x: c.x, y: c.y });
    await sleep(60);
    wc.sendInputEvent({ type: 'mouseDown', x: c.x, y: c.y, button: 'left', clickCount: 1 });
    wc.sendInputEvent({ type: 'mouseUp', x: c.x, y: c.y, button: 'left', clickCount: 1 });
    await sleep(200);
    return true;
  }
  async function key(k) {
    wc.sendInputEvent({ type: 'keyDown', keyCode: k });
    wc.sendInputEvent({ type: 'keyUp', keyCode: k });
    await sleep(200);
  }

  await load();
  let s = await state();
  check('初始展開、面板可見', !s.collapsed && s.panelVisible, JSON.stringify(s));

  /* 收合（真實滑鼠點展開鈕）後移開 */
  await click('#ribbon-collapse');
  await moveXY(700, 650); await sleep(500);
  s = await state();
  check('點收合鈕收合、面板隱藏、aria 同步',
    s.collapsed && !s.hover && !s.panelVisible && s.ariaBtn === 'false',
    JSON.stringify(s));
  const mainTopCollapsed = s.mainTop;

  /* hover 視圖頁籤浮動展開，不擠壓文件區 */
  await moveTo('.tab[data-tab="view"]'); await sleep(300);
  s = await state();
  check('hover 頁籤浮動展開該頁籤（仍收合狀態、fixed、貼齊頁籤列）',
    s.collapsed && s.hover && s.activePanel === 'view' && s.panelVisible &&
    s.panelPos === 'fixed' && Math.abs(s.panelTop - s.tabsBottom) <= 2 &&
    s.ariaActive === 'true', JSON.stringify(s));
  check('浮動展開不擠壓文件區（main 頂邊不變）',
    s.mainTop === mainTopCollapsed, s.mainTop + ' vs ' + mainTopCollapsed);
  if (process.env.HOVER_SHOT) {
    const img = await wc.capturePage();
    fs.writeFileSync(process.env.HOVER_SHOT, img.toPNG());
    console.log('SHOT ' + process.env.HOVER_SHOT);
  }

  /* 移到另一頁籤切換 */
  await moveTo('.tab[data-tab="comment"]'); await sleep(250);
  s = await state();
  check('hover 另一頁籤切換顯示', s.hover && s.activePanel === 'comment',
    JSON.stringify(s));

  /* 進展開區操作不關 */
  const pc = await center('.panel.active');
  await moveXY(pc.x, pc.y); await sleep(600);
  s = await state();
  check('滑鼠在展開區內不關閉', s.hover && s.panelVisible, JSON.stringify(s));

  /* 分割選單開著移開不誤關；Esc 先關選單、再按關展開區 */
  const arrow = await ev(`(() => {
    const a = [...document.querySelectorAll('.panel.active .split-arrow')]
      .find(e => e.offsetParent !== null && e.getBoundingClientRect().width > 0);
    if (a) a.id = 'hover-test-arrow'; return !!a; })()`);
  check('找到可見分割箭頭', arrow);
  await click('#hover-test-arrow'); await sleep(200);
  s = await state();
  check('分割選單開啟', s.splitOpen && s.hover, JSON.stringify(s));
  await moveXY(700, 700); await sleep(700);
  s = await state();
  check('分割選單開著移開不誤關', s.splitOpen && s.hover, JSON.stringify(s));
  await key('Escape');
  s = await state();
  check('Esc 先關分割選單、展開區保留', !s.splitOpen && s.hover, JSON.stringify(s));
  await key('Escape');
  s = await state();
  check('再按 Esc 關展開區（仍收合）', !s.hover && s.collapsed && !s.panelVisible,
    JSON.stringify(s));

  /* hover 後離開延遲關閉 */
  await moveXY(700, 650); await sleep(150);
  await moveTo('.tab[data-tab="home"]'); await sleep(300);
  s = await state();
  check('再次 hover 首頁展開', s.hover && s.activePanel === 'home', JSON.stringify(s));
  await moveXY(700, 650); await sleep(150);
  s = await state();
  check('離開後延遲內不閃關', s.hover, JSON.stringify(s));
  await sleep(600);
  s = await state();
  check('離開頁籤與展開區後關閉', !s.hover && !s.panelVisible, JSON.stringify(s));

  /* 點文件區立即關閉 */
  await moveTo('.tab[data-tab="view"]'); await sleep(300);
  s = await state();
  check('點文件區前已展開', s.hover, JSON.stringify(s));
  wc.sendInputEvent({ type: 'mouseMove', x: 700, y: 650 });
  wc.sendInputEvent({ type: 'mouseDown', x: 700, y: 650, button: 'left', clickCount: 1 });
  wc.sendInputEvent({ type: 'mouseUp', x: 700, y: 650, button: 'left', clickCount: 1 });
  await sleep(250);
  s = await state();
  check('點文件區關閉展開區', !s.hover && s.collapsed, JSON.stringify(s));

  /* 輸入控件焦點（打字中）移開不誤關（首頁縮放下拉） */
  await moveTo('.tab[data-tab="home"]'); await sleep(300);
  const ctl = await ev(`(() => {
    const e = [...document.querySelectorAll(
      '.panel.active select, .panel.active input[type=number]')]
      .find(x => { const r = x.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && getComputedStyle(x).visibility !== 'hidden'; });
    if (e) { e.id = 'hover-test-ctl'; e.focus(); }
    return e ? e.tagName + ':' + (e.type || '') : ''; })()`);
  check('展開區有可聚焦輸入控件', !!ctl, ctl);
  await moveXY(700, 650); await sleep(700);
  s = await state();
  check('輸入控件焦點中移開不誤關', s.hover, JSON.stringify(s));
  await ev('document.activeElement && document.activeElement.blur()');
  await sleep(700);
  s = await state();
  check('輸入結束失焦後關閉', !s.hover, JSON.stringify(s));

  /* 鍵盤焦點到頁籤展開 */
  await ev(`document.querySelector('.tab[data-tab="protect"]').focus()`);
  await sleep(300);
  s = await state();
  check('鍵盤焦點到頁籤展開該頁籤', s.hover && s.activePanel === 'protect',
    JSON.stringify(s));
  await key('Escape');
  s = await state();
  check('鍵盤 Esc 關閉', !s.hover && s.collapsed, JSON.stringify(s));

  /* 自訂頁籤 hover */
  await moveXY(700, 650); await sleep(200);
  const hasCustom = await ev(`!!document.querySelector('.rb-custom-tab')`);
  check('自訂頁籤存在', hasCustom);
  if (hasCustom) {
    await moveTo('.rb-custom-tab'); await sleep(300);
    s = await state();
    check('hover 自訂頁籤浮動展開其面板',
      s.hover && s.activePanel === 'ctab_hover1' && s.panelVisible,
      JSON.stringify(s));
    await moveXY(700, 650); await sleep(700);
  }

  /* 點頁籤永久展開；展開狀態移開不隱藏 */
  await moveTo('.tab[data-tab="home"]'); await sleep(300);
  await click('.tab[data-tab="home"]');
  s = await state();
  check('點頁籤永久展開（既有行為）',
    !s.collapsed && !s.hover && s.panelVisible && s.ariaBtn === 'true',
    JSON.stringify(s));
  await moveXY(700, 650); await sleep(700);
  s = await state();
  check('展開狀態滑鼠移開不隱藏', !s.collapsed && s.panelVisible, JSON.stringify(s));

  /* 窄視窗＋深色＋英/俄：收合 hover 仍全寬貼齊 */
  for (const [w, lang, dark] of [[900, 'zh-Hant', true], [1280, 'en', false],
      [1280, 'ru', false]]) {
    prefs = Object.assign({}, prefs, { uiLanguage: lang, dark });
    win.setSize(w, 900);
    await load();
    await click('#ribbon-collapse');
    await moveXY(Math.round(w / 2), 650); await sleep(400);
    await moveTo('.tab[data-tab="comment"]'); await sleep(350);
    s = await state();
    check(`${lang}${dark ? ' 深色' : ''} ${w}px 收合 hover 展開全寬貼齊`,
      s.collapsed && s.hover && s.activePanel === 'comment' && s.panelVisible &&
      Math.abs(s.panelTop - s.tabsBottom) <= 2 &&
      Math.abs(s.panelW - s.innerW) <= 2 && s.lang === lang &&
      (!dark || s.dark), JSON.stringify(s));
    if (w === 900) { /* 群組收合浮層開著移開不誤關 */
      const trig = await ev(`(() => {
        const e = [...document.querySelectorAll('.panel.active .rb-group-trigger')]
          .find(x => x.getBoundingClientRect().width > 0);
        if (e) e.id = 'hover-test-group'; return !!e; })()`);
      check('窄視窗有群組收合按鈕', trig);
      if (trig) {
        await click('#hover-test-group'); await sleep(300);
        const fly = await ev(`(() => { const f = document.querySelector('#ribbon-group-flyout');
          return !!(f && !f.hidden); })()`);
        check('群組浮層開啟', fly);
        await moveXY(450, 700); await sleep(700);
        s = await state();
        const fly2 = await ev(`(() => { const f = document.querySelector('#ribbon-group-flyout');
          return !!(f && !f.hidden); })()`);
        check('群組浮層開著移開展開區不誤關', s.hover && fly2, JSON.stringify(s));
        await key('Escape'); await sleep(200);
      }
    }
    await moveXY(Math.round(w / 2), 650); await sleep(700);
    s = await state();
    check(`${lang} ${w}px 移開關閉`, !s.hover, JSON.stringify(s));
  }

  check('console error 0', errs.length === 0, errs.slice(0, 3).join(' | '));
  console.log(`\nui-ribbon-hover-test: ${pass} passed, ${fail} failed`);
  app.exit(fail ? 1 : 0);
});
