/* 檢視模式任意順序切換（wang：雙頁切連續頁面翻轉顛倒、放大 206%）。
   單頁/雙頁/連續/分割任意順序，斷言：倍率合理、頁面正向、順序正確、不裁切。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-view-switch-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs'); const path = require('path');
const L = require('@cantoo/pdf-lib');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox'); app.disableHardwareAcceleration();
const FIXTURE = path.join(ROOT, '.tmp', 'view-switch-fixture.pdf');
async function makeFixture() {
  fs.mkdirSync(path.dirname(FIXTURE), { recursive: true });
  const doc = await L.PDFDocument.create();
  const font = await doc.embedFont(L.StandardFonts.Helvetica);
  for (let i = 0; i < 4; i++) {
    const p = doc.addPage([595, 842]);
    // 頂部大字 + 底部小字：像素重心可判正向/顛倒
    p.drawText('TOP PAGE ' + (i + 1), { x: 60, y: 760, size: 36, font });
    p.drawText('bottom ' + (i + 1), { x: 60, y: 60, size: 12, font });
  }
  fs.writeFileSync(FIXTURE, await doc.save());
}
let store = {};
ipcMain.handle('read-file-path', async (_e, p) => fs.existsSync(p)
  ? { name: 'view.pdf', path: p, bytes: new Uint8Array(fs.readFileSync(p)) } : null);
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))));
ipcMain.handle('clipboard-write-text', async () => true);
ipcMain.handle('clipboard-write-image', async () => true);
ipcMain.handle('pending-open', async () => null);
ipcMain.handle('app-version', async () => 'test');
ipcMain.handle('save-file', async (_e, b, n) => '/tmp/' + n);
ipcMain.handle('save-pdf', async (_e, b, n) => '/tmp/' + n);
ipcMain.handle('rust-engine', async () => null);
ipcMain.handle('ocr-start', async () => true);
ipcMain.handle('ocr-cancel', async () => true);
ipcMain.handle('ocr-recognize', async () => ({ text: '', words: [] }));
ipcMain.handle('model-status', async () => ({ dir: '/tmp', inference: { running: false },
  llamaServer: { found: false }, ollama: { running: false, models: [] }, llamaRuntime: {} }));
ipcMain.handle('model-list', async () => ({ dir: '/tmp', recommended: [], models: [] }));
for (const ch of ['open-pdf','open-files','open-external','encrypt-pdf','sign-pdf',
  'clipboard-read','office-to-pdf','scanner-list','scanner-scan','verify-signatures',
  'tsa-request','open-app-folder','watch-folder-start','watch-folder-stop',
  'check-update','print-pdf','open-image','choose-folder','save-to-folder',
  'save-overwrite','url-to-pdf','html-to-pdf','email-document','web-search',
  'llm-chat','llm-test'])
  ipcMain.handle(ch, async () => null);
const results = [];
const check = (n, ok, d) => { results.push(ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
app.whenReady().then(async () => {
  await makeFixture();
  const win = new BrowserWindow({ width: 1600, height: 972, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'),
      contextIsolation: true, nodeIntegration: false } });
  const errs = [];
  win.webContents.on('console-message', (_e, lv, m) => { if (lv >= 3) errs.push(m); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  const wc = win.webContents, ev = c => wc.executeJavaScript(c, true);
  async function waitFor(c, t = 20000) { const t0 = Date.now();
    while (Date.now() - t0 < t) { try { if (await ev(c)) return true; } catch (e) {} await sleep(150); }
    return false; }
  const probe = () => ev(`(()=>{
    const wrap=document.querySelector('#viewer-wrap');
    const sv=document.querySelector('#scroll-view');
    const ink=(cv)=>{ if(!cv||!cv.width) return null;
      const ctx=cv.getContext('2d');
      const d=ctx.getImageData(0,0,cv.width,cv.height).data;
      let top=0,bottom=0;
      for(let y=0;y<cv.height;y+=4) for(let x=0;x<cv.width;x+=4){
        const i=(y*cv.width+x)*4;
        if(d[i]<100&&d[i+1]<100&&d[i+2]<100){ if(y<cv.height/2)top++; else bottom++; } }
      return {top,bottom}; };
    const holders=[...document.querySelectorAll('.scroll-page')]
      .map(h=>({idx:Number(h.dataset.idx),top:parseFloat(h.style.top),
        w:h.getBoundingClientRect().width,
        left:h.getBoundingClientRect().left-wrap.getBoundingClientRect().left,
        right:h.getBoundingClientRect().right-wrap.getBoundingClientRect().left}));
    return {
      mode: window.AppBridge.viewMode, scroll: !!sv,
      scale: window.AppBridge.scale,
      scrollScale: window.ScrollView ? window.ScrollView.getScale() : null,
      zoomLabel: (document.querySelector('#zoom-label')||{}).textContent,
      wrapW: wrap.clientWidth,
      holderTransform: document.querySelector('#page-holder').style.transform,
      mainInk: ink(document.querySelector('#page-canvas')),
      scrollInk: ink(document.querySelector('.scroll-page canvas.page')),
      holders,
      mainRect: (()=>{const r=document.querySelector('#page-holder').getBoundingClientRect();
        const w=wrap.getBoundingClientRect();
        return {left:r.left-w.left,right:r.right-w.left,w:r.width};})(),
      secondHidden: document.querySelector('#page-holder2').hidden
    };})()`);
  try {
    check('載入', await waitFor('!!window.AppBridge'));
    await ev(`(async()=>{const f=await window.api.readFilePath(${JSON.stringify(FIXTURE)});
      await window.AppBridge.openDocument(f.name,f.bytes,f.path,false);})()`);
    check('文件開啟', await waitFor('window.AppBridge.pages.length===4'));
    await sleep(800);
    const seq = [
      ['single', `window.AppBridge.setViewMode('single')`],
      ['two', `window.AppBridge.setViewMode('two')`],
      ['scroll', `document.querySelector('#btn-scroll').click()`],
      ['two', `window.AppBridge.setViewMode('two')`],
      ['split', `window.AppBridge.setViewMode('split')`],
      ['scroll', `document.querySelector('#btn-scroll').click()`],
      ['single', `document.querySelector('#sb-single').click()`],
      ['scroll', `document.querySelector('#btn-scroll').click()`],
      ['split', `window.AppBridge.setViewMode('split')`],
      ['two', `window.AppBridge.setViewMode('two')`],
      ['scroll', `document.querySelector('#btn-scroll').click()`],
      ['single', `window.AppBridge.setViewMode('single')`]
    ];
    let prev = '', prevEff = null;
    for (const [name, code] of seq) {
      await ev(code);
      await sleep(700);
      const p = await probe();
      const label = prev + '→' + name;
      console.log('  ', label, JSON.stringify({ mode: p.mode, scroll: p.scroll,
        scale: Math.round(p.scale * 100), scrollScale: p.scrollScale &&
        Math.round(p.scrollScale * 100), zoom: p.zoomLabel, wrapW: p.wrapW,
        ink: p.scroll ? p.scrollInk : p.mainInk,
        holders: p.holders.map(h => h.idx) }));
      if (name === 'scroll') {
        check(label + ' 連續模式成立', p.scroll && p.mode === 'scroll', p.mode + '/' + p.scroll);
        check(label + ' 連續倍率不放大（保留切換前）', p.scrollScale &&
          p.scrollScale * 595 <= p.wrapW - 20,
          'scrollScale=' + p.scrollScale + ' wrapW=' + p.wrapW);
        check(label + ' 頁面正向（頂部墨多）', p.scrollInk &&
          p.scrollInk.top > p.scrollInk.bottom * 2, JSON.stringify(p.scrollInk));
        const tops = p.holders.slice().sort((a, b) => a.idx - b.idx).map(h => h.top);
        check(label + ' 頁序由上而下', tops.every((t, i) => i === 0 || t > tops[i - 1]),
          JSON.stringify(tops));
        check(label + ' 頁面不超出工作區', p.holders.every(h =>
          h.left >= -2 && h.right <= p.wrapW + 40),
          JSON.stringify(p.holders));
      } else {
        check(label + ' 模式成立', !p.scroll && p.mode === name,
          p.mode + '/' + p.scroll);
        check(label + ' 無殘留 transform', !p.holderTransform, p.holderTransform);
        check(label + ' 頁面正向（頂部墨多）', p.mainInk &&
          p.mainInk.top > p.mainInk.bottom * 2, JSON.stringify(p.mainInk));
        const across = name === 'two' ? 2 : 1;
        check(label + ' 倍率不超出工作區', name === 'split' ||
          p.scale * 595 * across <= p.wrapW - 20,
          'scale=' + p.scale + ' wrapW=' + p.wrapW);
      }
      const eff = name === 'scroll' ? p.scrollScale : p.scale;
      if (prevEff != null)
        check(label + ' 切換不放大倍率', eff <= prevEff * 1.05,
          prevEff + ' -> ' + eff);
      prevEff = eff;
      prev = name;
    }
    /* 各模式 Ctrl+滾輪只縮放不跳模式（wang：連續 Ctrl+滾輪變單頁） */
    for (const name of ['single', 'two', 'scroll', 'split']) {
      if (name === 'scroll')
        await ev(`if(!document.querySelector('#scroll-view')) document.querySelector('#btn-scroll').click()`);
      else await ev(`window.AppBridge.setViewMode('${name}')`);
      await sleep(700);
      const before = await probe();
      const target = name === 'scroll' ? '.scroll-page canvas.ann'
        : name === 'split' ? '#split-scroll' : '#overlay';
      await ev(`(()=>{const el=document.querySelector('${target}');
        const r=el.getBoundingClientRect();
        el.dispatchEvent(new WheelEvent('wheel',{deltaY:-240,ctrlKey:true,
          bubbles:true,cancelable:true,clientX:r.left+r.width/2,clientY:r.top+100}));})()`);
      await sleep(600);
      const after = await probe();
      const bEff = name === 'scroll' ? before.scrollScale : before.scale;
      const aEff = name === 'scroll' ? after.scrollScale : after.scale;
      check(name + ' Ctrl+滾輪不跳模式', name === 'scroll'
        ? after.scroll : (!after.scroll && after.mode === name),
        JSON.stringify({ mode: after.mode, scroll: after.scroll }));
      check(name + ' Ctrl+滾輪有縮放', aEff > bEff * 1.05,
        bEff + ' -> ' + aEff);
    }
    check('console error 0', errs.length === 0, errs.join('; ').slice(0, 200));
  } catch (e) { check('例外', false, e.message); }
  const fail = results.filter(r => !r).length;
  console.log(fail ? `FAIL ${fail}/${results.length}` : `ALL PASS ${results.length}/${results.length}`);
  app.exit(fail ? 1 : 0);
});
