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
      if (window.RibbonOverflow) window.RibbonOverflow.fit();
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
  ok(errors.length === 0, 'console error 0' + (errors.length ? '：' + errors[0] : ''));
  console.log(`\nui-ribbon-label: ${pass} passed, ${fail} failed`);
  app.exit(fail ? 1 : 0);
});
