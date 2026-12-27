/* Ribbon 標籤裁切全面檢查：全分頁 × 圖示大小 × 文字設定 × 視窗寬度，
   可見標籤不得被 panel 裁切（上下左右）、不得被 line-clamp 截斷、按鈕不得重疊。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-ribbon-label-test.js */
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
  'model-stop','model-status','model-runtime-install','list-printers','print-html','print-pdf'])
  ipcMain.handle(ch, async () => null);
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok', n); } else { fail++; console.log('  FAIL', n); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1600, height: 972, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true } });
  const errors = [];
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 3) errors.push(msg); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  await sleep(1500);
  const js = s => win.webContents.executeJavaScript(s);
  const scan = `(() => {
    const bad = [];
    document.querySelectorAll('.panel').forEach(p => {
      const was = p.classList.contains('active');
      document.querySelectorAll('.panel.active').forEach(x => x.classList.remove('active'));
      p.classList.add('active');
      if (window.RibbonOverflow) window.RibbonOverflow.fit(true);
      const pr = p.getBoundingClientRect();
      p.querySelectorAll('.rb-label').forEach(l => {
        const cs = getComputedStyle(l);
        if (cs.display === 'none' || cs.visibility === 'hidden') return;
        const r = l.getBoundingClientRect();
        if (!r.width || !r.height) return;
        // 垂直裁切（標籤只露一半）與 clamp 截斷；橫向超出 panel 屬可捲動區，不算裁切
        if (r.top < pr.top - 1 || r.bottom > pr.bottom + 1)
          bad.push(p.dataset.panel + ' 垂直裁切「' + l.textContent.trim() + '」' +
            Math.round(r.top - pr.top) + '..' + Math.round(r.bottom - pr.top) + '/' + Math.round(pr.height));
        if (l.scrollHeight > l.clientHeight + 2)
          bad.push(p.dataset.panel + ' 標籤截斷「' + l.textContent.trim() + '」' +
            l.scrollHeight + '>' + l.clientHeight);
      });
      const btns = [...p.querySelectorAll('.rb-lg,.rb-sm')]
        .filter(b => b.offsetParent !== null)
        .map(b => ({ b, r: b.getBoundingClientRect() }))
        .filter(x => x.r.width && x.r.height);
      for (let i = 0; i < btns.length; i++) for (let j = i + 1; j < btns.length; j++) {
        const a = btns[i].r, c = btns[j].r;
        const ix = Math.min(a.right, c.right) - Math.max(a.left, c.left);
        const iy = Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top);
        if (ix > 2 && iy > 2)
          bad.push(p.dataset.panel + ' 按鈕重疊「' +
            btns[i].b.textContent.trim().slice(0, 10) + '」/「' +
            btns[j].b.textContent.trim().slice(0, 10) + '」');
      }
      p.classList.toggle('active', was);
    });
    return bad;
  })()`;
  for (const width of [1920, 1366, 1150, 900]) {
    win.setSize(width, 900);
    await sleep(250);
    for (const icon of ['small', 'medium', 'large']) {
      for (const label of ['iconText', 'iconOnly', 'textOnly']) {
        await js(`(() => { const b = document.body;
          b.classList.remove('ribbon-icon-small','ribbon-icon-medium','ribbon-icon-large',
            'ribbon-label-icon-text','ribbon-label-icon-only','ribbon-label-text-only');
          b.classList.add('ribbon-icon-${icon}');
          b.classList.add('ribbon-label-${label === 'iconText' ? 'icon-text' : label === 'iconOnly' ? 'icon-only' : 'text-only'}');
          if (window.RibbonOverflow) window.RibbonOverflow.sync();
        })()`);
        await sleep(60);
        const bad = await js(scan);
        ok(bad.length === 0, width + 'px 圖示' + icon + ' 文字' + label +
          (bad.length ? '：' + bad.slice(0, 4).join('；') : ' 全分頁標籤完整無重疊'));
      }
    }
  }
  /* 高 DPI／窄視窗／大圖示檢核清單情境 A–D（wang 2026-12-27）：
     走 RibbonDisplay.apply 真實偏好路徑（inline 變數同步），非只切 class。 */
  const applyDisplay = (size, mode) => js(`(() => {
    if (window.RibbonDisplay) window.RibbonDisplay.apply(
      { ribbonIconSize: '${size}', ribbonLabelMode: '${mode}' });
    if (window.RibbonOverflow) window.RibbonOverflow.sync();
  })()`);
  // 情境 A：僅文字 + 960px，作用中面板零空白按鈕；逐顆自訂標籤豁免、
  // 但僅圖示模式自訂標籤仍隱藏（不違背使用者選擇）。
  win.setSize(960, 900); await sleep(250);
  await applyDisplay('medium', 'textOnly'); await sleep(120);
  const scenA = await js(`(() => {
    const p = document.querySelector('.panel.active') || document.querySelector('.panel');
    p.classList.add('active');
    const bad = [];
    p.querySelectorAll('.rb-lg,.rb-sm').forEach(b => {
      if (b.offsetParent === null) return;
      const l = b.querySelector('.rb-label');
      if (!l || !l.textContent.trim()) return;
      const r = l.getBoundingClientRect();
      if (getComputedStyle(l).display === 'none' || r.width <= 0)
        bad.push(b.textContent.trim().slice(0, 12));
    });
    return bad;
  })()`);
  ok(scenA.length === 0, '情境A 960px 僅文字零空白按鈕' +
    (scenA.length ? '：' + scenA.slice(0, 4).join('、') : ''));
  await applyDisplay('medium', 'iconText'); await sleep(120);
  const scenA2 = await js(`(() => {
    const p = document.querySelector('.panel.active') || document.querySelector('.panel');
    p.classList.add('active');
    const sm = [...p.querySelectorAll('.rb-sm')].find(b =>
      b.offsetParent !== null && b.querySelector('.rb-label') &&
      b.querySelector('.rb-label').textContent.trim());
    if (!sm) return 'no-sm';
    sm.classList.add('rb-custom-size');
    const shown = getComputedStyle(sm.querySelector('.rb-label')).display;
    document.body.classList.add('ribbon-label-icon-only');
    const iconOnly = getComputedStyle(sm.querySelector('.rb-label')).display;
    document.body.classList.remove('ribbon-label-icon-only');
    sm.classList.remove('rb-custom-size');
    return shown + '/' + iconOnly;
  })()`);
  ok(scenA2 !== 'none/none' && scenA2.endsWith('/none'),
    '情境A 逐顆自訂標籤窄視窗豁免、僅圖示仍隱藏（' + scenA2 + '）');
  // 情境 B：大／特大圖示，小按鈕高度 >= 圖示 + 4px 且不重疊。
  win.setSize(1600, 900); await sleep(250);
  for (const size of ['large', 'xlarge']) {
    await applyDisplay(size, 'iconText'); await sleep(120);
    const scenB = await js(`(() => {
      const p = document.querySelector('.panel.active') || document.querySelector('.panel');
    p.classList.add('active');
      const bad = [];
      const sms = [...p.querySelectorAll('.rb-sm')]
        .filter(b => b.offsetParent !== null && b.querySelector('.ic'));
      sms.forEach(b => {
        const ic = b.querySelector('.ic').getBoundingClientRect();
        const r = b.getBoundingClientRect();
        if (ic.height && r.height < ic.height + 4)
          bad.push(b.textContent.trim().slice(0, 8) + ' ' +
            Math.round(r.height) + '<' + Math.round(ic.height) + '+4');
      });
      for (let i = 0; i < sms.length; i++) for (let j = i + 1; j < sms.length; j++) {
        const a = sms[i].getBoundingClientRect(), c = sms[j].getBoundingClientRect();
        const ix = Math.min(a.right, c.right) - Math.max(a.left, c.left);
        const iy = Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top);
        if (ix > 2 && iy > 2) bad.push('重疊 ' +
          sms[i].textContent.trim().slice(0, 6) + '/' + sms[j].textContent.trim().slice(0, 6));
      }
      return bad;
    })()`);
    ok(scenB.length === 0, '情境B ' + size + ' 小按鈕高度自適應無重疊' +
      (scenB.length ? '：' + scenB.slice(0, 4).join('；') : ''));
  }
  // 情境 C：窄視窗「更多」按鈕 bottom 不超出功能區（不遮文件分頁列）。
  win.setSize(900, 900); await sleep(250);
  await applyDisplay('medium', 'iconText'); await sleep(120);
  const scenC = await js(`(() => {
    const more = document.querySelector('#ribbon-more');
    const ribbon = document.querySelector('#ribbon');
    if (!more || !ribbon) return 'missing';
    const wasHidden = more.hidden;
    more.hidden = false;
    const mr = more.getBoundingClientRect(), rr = ribbon.getBoundingClientRect();
    more.hidden = wasHidden;
    return Math.round(mr.bottom) + '/' + Math.round(rr.bottom);
  })()`);
  ok(scenC !== 'missing' &&
    Number(scenC.split('/')[0]) <= Number(scenC.split('/')[1]) + 1,
    '情境C 更多按鈕不超出功能區底部（' + scenC + '）');
  // 情境 D：900px 狀態訊息寬度 >= 120px 且未被裁出視窗。
  const scenD = await js(`(() => {
    const m = document.querySelector('#status-msg');
    m.textContent = '狀態訊息測試：翻譯完成，共處理 161 段，排版放不下 0 段';
    const r = m.getBoundingClientRect();
    return Math.round(r.width) + '/' + Math.round(r.right) + '/' + window.innerWidth;
  })()`);
  ok(Number(scenD.split('/')[0]) >= 120 &&
    Number(scenD.split('/')[1]) <= Number(scenD.split('/')[2]) + 1,
    '情境D 900px 狀態訊息寬度>=120px 未裁切（' + scenD + '）');
  /* 群組漸進收合（wang ribbon.md）：註解頁籤窄視窗逐組收合不藏字、
     浮層搬移原 DOM、控件/色票不誤關、Esc 歸位、深色頁籤、三語。 */
  const clickAt = async (x, y) => {
    win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
    await sleep(40);
    win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    await sleep(160);
  };
  const centerOf = sel => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)});
    if (!el) return null; const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2),
      w: Math.round(r.width), h: Math.round(r.height) }; })()`);
  await applyDisplay('medium', 'iconText');
  await js(`window.I18n && window.I18n.apply({ uiLanguage: 'zh-Hant' })`);
  await sleep(300);
  for (const width of [1280, 1024, 900]) {
    win.setSize(width, 900); await sleep(300);
    const tabC = await centerOf('#tabs .tab[data-tab="comment"]');
    if (tabC) await clickAt(tabC.x, tabC.y);
    await js(`window.RibbonOverflow && window.RibbonOverflow.sync()`);
    await sleep(120);
    const st = await js(`(() => {
      const p = document.querySelector('.panel[data-panel="comment"]');
      const collapsed = [...p.querySelectorAll(':scope > .group.rb-collapsed')]
        .map(g => { const t = g.querySelector('.rb-group-trigger .rb-label');
          return t ? t.textContent.trim() : '?'; });
      const hiddenLabels = [];
      p.querySelectorAll(':scope > .group:not(.rb-collapsed) .rb-sm .rb-label, ' +
        ':scope > .group:not(.rb-collapsed) > .glabel').forEach(l => {
        if (l.textContent.trim() && getComputedStyle(l).display === 'none')
          hiddenLabels.push(l.textContent.trim());
      });
      return { fit2: document.body.classList.contains('rb-fit-2'),
        fit3: document.body.classList.contains('rb-fit-3'),
        collapsed, hiddenLabels,
        active: p.classList.contains('active') };
    })()`);
    ok(st.active && !st.fit2 && !st.fit3 && st.hiddenLabels.length === 0,
      width + 'px 註解不藏字（收合：' + (st.collapsed.join('、') || '無') + '）' +
      (st.hiddenLabels.length ? ' 藏了：' + st.hiddenLabels.slice(0, 3).join('、') : ''));
    if (width === 1024)
      ok(st.collapsed.includes('管理') && st.collapsed.includes('樣式'),
        '1024px 管理/樣式群組優先收合（' + st.collapsed.join('、') + '）');
  }
  // 1024px 點開「樣式」浮層：原控件在浮層、調滑桿/開色票不關、Esc 歸位
  win.setSize(1024, 900); await sleep(300);
  await js(`window.RibbonOverflow && window.RibbonOverflow.sync()`); await sleep(120);
  const styleTrig = await js(`(() => {
    const p = document.querySelector('.panel[data-panel="comment"]');
    const g = p.querySelector(':scope > .group.rb-collapsed[data-collapse-priority="2"]');
    if (!g) return null;
    const r = g.querySelector('.rb-group-trigger').getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  })()`);
  ok(!!styleTrig, '1024px 樣式群組收合為下拉按鈕');
  if (styleTrig) {
    await clickAt(styleTrig.x, styleTrig.y);
    const fly = await js(`(() => { const f = document.querySelector('#ribbon-group-flyout');
      return { open: !!f && !f.hidden,
        hasSlider: !!f && !!f.querySelector('#opt-linewidth'),
        hasColor: !!f && !!f.querySelector('#opt-color'),
        dupIds: document.querySelectorAll('#opt-linewidth').length }; })()`);
    ok(fly.open && fly.hasSlider && fly.hasColor && fly.dupIds === 1,
      '樣式浮層開啟、原控件搬入且 id 不重複');
    await js(`(() => { const s = document.querySelector('#opt-linewidth-range');
      if (s) { s.value = '5'; s.dispatchEvent(new Event('input', { bubbles: true })); } })()`);
    await sleep(120);
    const stillOpen = await js(`(() => { const f = document.querySelector('#ribbon-group-flyout');
      return !!f && !f.hidden; })()`);
    ok(stillOpen, '浮層內調線寬滑桿不關閉');
    const colorC = await centerOf('#ribbon-group-flyout #opt-color');
    if (colorC) await clickAt(colorC.x, colorC.y);
    const popState = await js(`(() => ({
      pop: !!document.querySelector('.color-picker-pop'),
      fly: (() => { const f = document.querySelector('#ribbon-group-flyout');
        return !!f && !f.hidden; })() }))()`);
    ok(popState.fly, '開色票盤不關樣式浮層（色票盤：' + popState.pop + '）');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    await sleep(150);
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    await sleep(200);
    const restored = await js(`(() => {
      const f = document.querySelector('#ribbon-group-flyout');
      const g = document.querySelector('.panel[data-panel="comment"] ' +
        '.group[data-collapse-priority="2"]');
      return { flyHidden: !f || f.hidden,
        backInGroup: !!g && !!g.querySelector(':scope > .group-body #opt-linewidth') };
    })()`);
    ok(restored.flyHidden && restored.backInGroup, 'Esc 關浮層且 group-body 歸位');
  }
  // 深色模式作用中頁籤非純白底
  await js(`document.body.classList.add('dark')`);
  await sleep(450); /* 等背景轉場結束再量 */
  const darkBg = await js(`(() => {
    const t = document.querySelector('#tabs .tab.active');
    const bg = t ? getComputedStyle(t).backgroundColor : '';
    document.body.classList.remove('dark'); return bg; })()`);
  ok(darkBg && darkBg !== 'rgb(255, 255, 255)',
    '深色模式作用中頁籤非純白底（' + darkBg + '）');
  // 三語切換：收合按鈕標籤同步、en 1280px 狀態訊息 >=120px
  win.setSize(1280, 900); await sleep(300);
  for (const lang of ['en', 'ru', 'zh-Hant']) {
    await js(`window.I18n && window.I18n.apply({ uiLanguage: '${lang}' })`);
    await sleep(250);
    await js(`window.RibbonOverflow && window.RibbonOverflow.sync()`);
    await sleep(150);
    const st = await js(`(() => {
      const p = document.querySelector('.panel[data-panel="comment"]');
      const trigs = [...p.querySelectorAll('.group.rb-collapsed .rb-group-trigger .rb-label')]
        .map(l => l.textContent.trim());
      const m = document.querySelector('#status-msg');
      m.textContent = 'Status message test for ribbon collapse layout check';
      return { lang: document.documentElement.lang, trigs,
        msgW: Math.round(m.getBoundingClientRect().width),
        fit2: document.body.classList.contains('rb-fit-2') };
    })()`);
    ok(st.lang === lang && !st.fit2 &&
      (lang === 'zh-Hant' || st.trigs.every(t => !/[\u4e00-\u9fff]/.test(t))),
      lang + ' 收合按鈕標籤同步（' + (st.trigs.join('、') || '無收合') + '）');
    if (lang === 'en')
      ok(st.msgW >= 120, 'en 1280px 狀態訊息寬度>=120px（' + st.msgW + '）');
  }
  await applyDisplay('medium', 'iconText');
  ok(errors.length === 0, 'console error 0' + (errors.length ? '：' + errors[0] : ''));
  console.log(`\nui-ribbon-label: ${pass} passed, ${fail} failed`);
  app.exit(fail ? 1 : 0);
});
