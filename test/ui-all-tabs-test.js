/* 全頁籤真實視窗回歸（wang 2026-12-28）：首頁以外每頁籤逐一切換量測。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-all-tabs-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..');
const OUT = process.env.AUDIT_OUT || '/tmp/audit-out';
fs.mkdirSync(OUT, { recursive: true });
app.setPath('userData', fs.mkdtempSync(path.join(require('os').tmpdir(), 'pwd-audit-')));
app.commandLine.appendSwitch('no-sandbox'); app.disableHardwareAcceleration();
let store = {};
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))));
for (const ch of ['open-pdf','open-files','open-external','save-pdf','save-file','choose-folder','clipboard-read','clipboard-write-text','clipboard-write-image','encrypt-pdf','sign-pdf','office-to-pdf','scanner-list','scanner-scan','verify-signatures','tsa-request','pending-open','app-version','read-file-path','open-image','save-overwrite','save-to-folder','email-document','url-to-pdf','html-to-pdf','ocr-start','ocr-recognize','ocr-cancel','check-update','open-app-folder','watch-folder-start','watch-folder-stop','rust-engine','llm-chat','llm-test','model-search','model-files','model-download','model-cancel','model-list','model-start','model-stop','model-status','model-runtime-install','list-printers','print-html','print-pdf'])
  ipcMain.handle(ch, async () => null);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const PANELS = ['handtool','view','comment','organize','convert','form','protect','share','review','format','bookmarks','access','ai','help'];
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 900, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true } });
  const errors = [];
  win.webContents.on('console-message', (_e, l, m) => { if (l >= 3) errors.push(m); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  await sleep(1800);
  const js = s => win.webContents.executeJavaScript(s);
  const clickAt = async (x, y) => {
    win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
    await sleep(40);
    win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    await sleep(220);
  };
  const tabCenter = id => js(`(() => { const t = document.querySelector('#tabs .tab[data-tab="${id}"]');
    if (!t) return null; const r = t.getBoundingClientRect();
    return { x: Math.round(r.left + r.width/2), y: Math.round(r.top + r.height/2),
      left: Math.round(r.left), right: Math.round(r.right), w: Math.round(r.width),
      text: t.textContent.trim(), scrollW: t.scrollWidth, clientW: t.clientWidth }; })()`);

  const measure = panel => js(`(() => {
    const p = document.querySelector('.panel[data-panel="${panel}"]');
    if (!p) return { panel: '${panel}', missing: true };
    const pr = p.getBoundingClientRect();
    const vis = el => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden' && el.offsetParent !== null; };
    const groups = [...p.querySelectorAll(':scope > .group')].map(g => {
      const gl = g.querySelector(':scope > .glabel');
      const btns = [...g.querySelectorAll('.rb-lg,.rb-sm')].filter(b => !b.closest('.split-menu'));
      return { name: gl ? gl.textContent.trim() : '(無群組名)',
        glabelHidden: gl ? getComputedStyle(gl).display === 'none' : null,
        collapsed: g.classList.contains('rb-collapsed'),
        prio: g.dataset.collapsePriority || null,
        lg: btns.filter(b => b.classList.contains('rb-lg')).length,
        sm: btns.filter(b => b.classList.contains('rb-sm')).length,
        splits: g.querySelectorAll('.split').length,
        width: Math.round(g.getBoundingClientRect().width),
        right: Math.round(g.getBoundingClientRect().right),
        labels: btns.map(b => { const l = b.querySelector('.rb-label');
          return (l ? l.textContent.trim() : b.textContent.trim()) +
            (b.classList.contains('rb-lg') ? '[大]' : '[小]'); }) };
    });
    const issues = [];
    // 標籤：藏字/垂直裁切/截斷（非收合群組內）
    p.querySelectorAll('.rb-label').forEach(l => {
      if (l.closest('.split-menu') || l.closest('.rb-collapsed') || l.closest('.rb-group-trigger')) return;
      const txt = l.textContent.trim(); if (!txt) return;
      const cs = getComputedStyle(l); const r = l.getBoundingClientRect();
      if (cs.display === 'none') { issues.push('藏字標籤「' + txt + '」'); return; }
      if (!r.width || !r.height) { issues.push('標籤零尺寸「' + txt + '」'); return; }
      if (r.top < pr.top - 1 || r.bottom > pr.bottom + 1)
        issues.push('標籤垂直裁切「' + txt + '」' + Math.round(r.top-pr.top) + '..' + Math.round(r.bottom-pr.top) + '/' + Math.round(pr.height));
      if (l.scrollHeight > l.clientHeight + 2)
        issues.push('標籤上下截斷「' + txt + '」' + l.scrollHeight + '>' + l.clientHeight);
      if (l.scrollWidth > l.clientWidth + 2 && cs.textOverflow === 'ellipsis')
        issues.push('標籤省略號截斷「' + txt + '」' + l.scrollWidth + '>' + l.clientWidth);
    });
    p.querySelectorAll(':scope > .group:not(.rb-collapsed) > .glabel').forEach(l => {
      if (l.textContent.trim() && getComputedStyle(l).display === 'none')
        issues.push('群組名藏字「' + l.textContent.trim() + '」');
      if (l.scrollWidth > l.clientWidth + 2)
        issues.push('群組名截斷「' + l.textContent.trim() + '」' + l.scrollWidth + '>' + l.clientWidth);
    });
    // 空白按鈕
    p.querySelectorAll('.rb-lg,.rb-sm').forEach(b => {
      if (b.closest('.split-menu') || b.closest('.rb-collapsed') || !vis(b)) return;
      const l = b.querySelector('.rb-label');
      const txt = l ? l.textContent.trim() : '';
      const ic = b.querySelector('svg.ic, img');
      const icR = ic ? ic.getBoundingClientRect() : null;
      if (!txt && !b.textContent.trim()) issues.push('空白按鈕(無字) act=' + (b.dataset.act||b.dataset.tool||b.dataset.pane||'?') + ' title=' + (b.title||''));
      else if (l && getComputedStyle(l).display === 'none' && (!icR || !icR.width))
        issues.push('空白按鈕(字藏+無圖示)「' + txt + '」');
      if (ic && (!icR.width || !icR.height)) issues.push('圖示零尺寸「' + (txt||b.title) + '」');
      const use = b.querySelector('use');
      if (use) { const href = use.getAttribute('href') || '';
        if (href.startsWith('#') && !document.querySelector(href))
          issues.push('圖示符號不存在 ' + href + '「' + (txt||b.title) + '」'); }
    });
    // 重疊（含 split-arrow）
    const btns = [...p.querySelectorAll('.rb-lg,.rb-sm,.split-arrow')]
      .filter(b => !b.closest('.split-menu') && !b.closest('.rb-collapsed') && vis(b))
      .map(b => ({ b, r: b.getBoundingClientRect() }));
    for (let i = 0; i < btns.length; i++) for (let j = i+1; j < btns.length; j++) {
      const a = btns[i].r, c = btns[j].r;
      const ix = Math.min(a.right,c.right)-Math.max(a.left,c.left);
      const iy = Math.min(a.bottom,c.bottom)-Math.max(a.top,c.top);
      if (ix > 2 && iy > 2) issues.push('按鈕重疊「' + btns[i].b.textContent.trim().slice(0,12) + '」/「' + btns[j].b.textContent.trim().slice(0,12) + '」');
    }
    // split 箭頭位置：箭頭必須在容器內、貼主按鈕右側或下方
    const splits = [...p.querySelectorAll('.split')].map(s => {
      const main = s.querySelector(':scope > button:not(.split-arrow)');
      const arrow = s.querySelector(':scope > .split-arrow');
      const menu = s.querySelector(':scope > .split-menu');
      const name = main ? main.textContent.trim().slice(0,16) : '?';
      const sr = s.getBoundingClientRect();
      let gap = null, rel = '';
      if (main && arrow) { const mr = main.getBoundingClientRect(), ar = arrow.getBoundingClientRect();
        if (ar.left >= mr.right - 2) { rel = '右'; gap = Math.round(ar.left - mr.right); }
        else if (ar.top >= mr.bottom - 2) { rel = '下'; gap = Math.round(ar.top - mr.bottom); }
        else { rel = '異常位置'; gap = Math.round(ar.left - mr.left); }
        if (vis(s) && !s.closest('.rb-collapsed') && (rel === '異常位置' || gap > 6))
          issues.push('下拉箭頭脫節「' + name + '」rel=' + rel + ' gap=' + gap);
      }
      if (!arrow) issues.push('split 無箭頭「' + name + '」');
      if (!menu) issues.push('split 無選單「' + name + '」');
      return { name, rel, gap, w: Math.round(sr.width) };
    });
    p.querySelectorAll('.split-arrow').forEach(a => {
      if (!a.closest('.split')) issues.push('孤兒下拉箭頭（不在 split 容器）');
    });
    p.querySelectorAll('.split-menu').forEach(m => {
      if (!m.closest('.split')) issues.push('孤兒下拉選單');
    });
    // 重複按鈕（同 act/tool/pane 且同標籤，可見主按鈕；split 選單內不計）
    const seen = {};
    p.querySelectorAll('button[data-act],button[data-tool],button[data-pane]').forEach(b => {
      if (b.closest('.split-menu') || b.closest('.rb-collapsed')) return;
      const key = (b.dataset.act||'') + '|' + (b.dataset.tool||'') + '|' + (b.dataset.pane||'') + '|' + b.textContent.trim();
      (seen[key] = seen[key] || []).push(b);
    });
    Object.entries(seen).forEach(([k, arr]) => {
      if (arr.length > 1 && k.split('|').slice(0,3).join(''))
        issues.push('重複按鈕 ×' + arr.length + ' ' + k);
    });
    // 面板溢出
    const more = document.querySelector('#ribbon-more');
    return { panel: '${panel}', active: p.classList.contains('active'),
      panelW: Math.round(pr.width), scrollW: p.scrollWidth, clientW: p.clientWidth,
      overflowX: p.scrollWidth - p.clientWidth,
      fit2: document.body.classList.contains('rb-fit-2'),
      fit3: document.body.classList.contains('rb-fit-3'),
      moreVisible: more ? !more.hidden && vis(more) : null,
      naturalW: (() => { const was=[...p.querySelectorAll(':scope > .group.rb-collapsed')];
        was.forEach(g=>g.classList.remove('rb-collapsed'));
        const w=p.scrollWidth; was.forEach(g=>g.classList.add('rb-collapsed')); return w; })(),
      groups, splits, issues };
  })()`);

  let pass = 0, fail = 0;
  const ok = (c, n) => { if (c) { pass++; console.log('  ok', n); } else { fail++; console.log('  FAIL', n); } };
  const activate = panel => js(`(() => {
    document.querySelectorAll('#tabs .tab').forEach(t=>t.classList.toggle('active', t.dataset.tab==='${panel}'));
    document.querySelectorAll('.panel').forEach(p=>p.classList.toggle('active', p.dataset.panel==='${panel}'));
    document.body.classList.remove('ribbon-collapsed');
    if (window.RibbonOverflow) window.RibbonOverflow.sync(); })()`);
  const tabBad = () => js(`(() => [...document.querySelectorAll('#tabs .tab')]
    .filter(x => !x.hidden).map(x => { const r = x.getBoundingClientRect();
      const cx = r.left + r.width/2, cy = r.top + r.height/2;
      const el = (cx >= 0 && cx < innerWidth) ? document.elementFromPoint(cx, cy) : null;
      const hit = el ? (el.closest('.tab') ? el.closest('.tab').dataset.tab : 'other') : 'offscreen';
      return { tab: x.dataset.tab, hit }; }).filter(c => c.hit !== c.tab))()`);
  for (const [name, width, lang] of [['zh1280',1280,'zh-Hant'],['zh1024',1024,'zh-Hant'],
      ['zh900',900,'zh-Hant'],['en1280',1280,'en'],['ru1280',1280,'ru']]) {
    win.setSize(width, 900); await sleep(350);
    await js(`window.I18n && window.I18n.apply({ uiLanguage: '${lang}' })`); await sleep(400);
    await js(`document.querySelector('#tabs').scrollLeft = 0`); await sleep(100);
    const bad = await tabBad();
    if (name === 'ru1280') {
      /* 俄文頁籤列必然溢出：允許 help/ai 在畫面外，但不得被尋找/搜尋蓋住，
         且捲動後必須點得到（捲軸/滾輪/作用中捲入）。 */
      ok(bad.every(c => c.hit === 'offscreen'),
        name + ' 頁籤不被尋找/搜尋蓋住（畫面外：' + bad.map(c=>c.tab).join(',') + '）');
      await js(`document.querySelector('#tabs').scrollLeft = 9999`); await sleep(200);
      const bad2 = await tabBad();
      ok(!bad2.some(c => c.tab === 'ai' || c.tab === 'help'),
        name + ' 捲到底後 help/ai 可點');
      await js(`document.querySelector('#tabs').scrollLeft = 0`); await sleep(100);
    } else {
      ok(bad.length === 0, name + ' 全部頁籤中心點可點' +
        (bad.length ? '：' + JSON.stringify(bad) : ''));
    }
    for (const panel of PANELS) {
      await activate(panel); await sleep(160);
      const m = await measure(panel);
      ok(m.active && m.issues.length === 0,
        name + ' ' + panel + ' 無藏字/裁切/重疊/空白/重複/箭頭脫節' +
        (m.issues.length ? '：' + m.issues.slice(0,3).join('；') : ''));
    }
  }
  /* 自訂功能區重建後箭頭仍貼主按鈕（#317 同類） */
  win.setSize(1280, 900); await sleep(300);
  await js(`window.I18n && window.I18n.apply({ uiLanguage: 'zh-Hant' })`); await sleep(300);
  await js(`window.RibbonCustomize && window.RibbonCustomize.apply()`); await sleep(500);
  for (const panel of PANELS) {
    await activate(panel); await sleep(140);
    const m = await measure(panel);
    ok(m.issues.length === 0, '自訂重建後 ' + panel + ' 乾淨' +
      (m.issues.length ? '：' + m.issues.slice(0,3).join('；') : ''));
  }
  /* 深色模式頁籤非純白 */
  await js(`document.body.classList.add('dark')`); await sleep(450);
  const darkBg = await js(`(() => { const t = document.querySelector('#tabs .tab.active');
    return t ? getComputedStyle(t).backgroundColor : ''; })()`);
  ok(darkBg && darkBg !== 'rgb(255, 255, 255)', '深色模式作用中頁籤非純白（' + darkBg + '）');
  ok(errors.length === 0, 'console error 0' + (errors.length ? '：' + errors[0] : ''));
  console.log(`\nui-all-tabs: ${pass} passed, ${fail} failed`);
  app.exit(fail ? 1 : 0);
});
