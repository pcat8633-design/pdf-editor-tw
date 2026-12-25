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
      mode: window.AppBridge.viewMode, scroll: !!sv, cont: !!window.AppBridge.splitContinuous,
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
      ['two-scroll', `document.querySelector('#sb-two-scroll').click()`],
      ['scroll', `document.querySelector('#sb-scroll').click()`],
      ['two-scroll', `document.querySelector('#btn-two-scroll').click()`],
      ['two', `document.querySelector('#sb-two').click()`],
      ['two-scroll', `window.AppBridge.setViewMode('two-scroll')`],
      ['split', `window.AppBridge.setViewMode('split')`],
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
      if ((name === 'scroll' || name === 'two-scroll') && prev === 'split') {
        check(label + ' 分割+連續成立', p.mode === 'split' && p.cont, p.mode + '/' + p.cont);
      } else if (name === 'scroll' || name === 'two-scroll') {
        check(label + ' 連續模式成立', p.scroll && p.mode === name, p.mode + '/' + p.scroll);
        check(label + ' 連續倍率不放大（保留切換前）', prev === 'split' || (p.scrollScale &&
          p.scrollScale * 595 * (name === 'two-scroll' ? 2 : 1) <= p.wrapW - 20,
          'scrollScale=' + p.scrollScale + ' wrapW=' + p.wrapW));
        check(label + ' 頁面正向（頂部墨多）', prev === 'split' || (p.scrollInk &&
          p.scrollInk.top > p.scrollInk.bottom * 2), JSON.stringify(p.scrollInk));
        const sorted = p.holders.slice().sort((a, b) => a.idx - b.idx);
        const tops = sorted.map(h => h.top);
        check(label + ' 頁序正確', name === 'two-scroll'
          ? tops.every((t, i) => i === 0 || t >= tops[i - 1]) && sorted.length >= 2 && Math.abs(sorted[0].top - sorted[1].top) < 3 && sorted[1].left > sorted[0].left
          : tops.every((t, i) => i === 0 || t > tops[i - 1]),
          JSON.stringify(sorted));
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
      const eff = (name === 'scroll' || name === 'two-scroll') && prev !== 'split' ? p.scrollScale : p.scale;
      if (prevEff != null)
        check(label + ' 切換不放大倍率', eff <= prevEff * 1.05,
          prevEff + ' -> ' + eff);
      prevEff = eff;
      prev = name;
    }
    /* 各模式 Ctrl+滾輪只縮放不跳模式（wang：連續 Ctrl+滾輪變單頁） */
    for (const name of ['single', 'two', 'scroll', 'two-scroll', 'split']) {
      if (name === 'scroll' || name === 'two-scroll')
        await ev(`window.AppBridge.setViewMode('${name}')`);
      else await ev(`window.AppBridge.setViewMode('${name}')`);
      await sleep(700);
      const before = await probe();
      const target = (name === 'scroll' || name === 'two-scroll') ? '.scroll-page canvas.ann'
        : name === 'split' ? '#split-scroll' : '#overlay';
      await ev(`(()=>{const el=document.querySelector('${target}');
        const r=el.getBoundingClientRect();
        el.dispatchEvent(new WheelEvent('wheel',{deltaY:-240,ctrlKey:true,
          bubbles:true,cancelable:true,clientX:r.left+r.width/2,clientY:r.top+100}));})()`);
      await sleep(600);
      const after = await probe();
      const bEff = (name === 'scroll' || name === 'two-scroll') ? before.scrollScale : before.scale;
      const aEff = (name === 'scroll' || name === 'two-scroll') ? after.scrollScale : after.scale;
      check(name + ' Ctrl+滾輪不跳模式', (name === 'scroll' || name === 'two-scroll')
        ? after.scroll && after.mode === name : (!after.scroll && after.mode === name),
        JSON.stringify({ mode: after.mode, scroll: after.scroll }));
      check(name + ' Ctrl+滾輪有縮放', aEff > bEff * 1.05,
        bEff + ' -> ' + aEff);
    }
    /* #107 分割+連續：兩區各自連續捲動，獨立位置，再按連續保留分割 */
    await ev(`window.AppBridge.setViewMode('split')`);
    await sleep(700);
    // 前段 scroll->split 已是分割+連續，先關閉再驗證分割中按連續開啟
    await ev(`if (window.AppBridge.splitContinuous) document.querySelector('#btn-scroll').click()`);
    await sleep(500);
    await ev(`document.querySelector('#btn-scroll').click()`);
    await sleep(900);
    const sc1 = await ev(`(()=>({mode:window.AppBridge.viewMode,
      cont:window.AppBridge.splitContinuous,
      main:document.querySelectorAll('#split-main-cont .split-cont-page').length,
      side:document.querySelectorAll('#split-side-cont .split-cont-page').length,
      splitActive:document.querySelector('#btn-split').classList.contains('active'),
      scrollActive:document.querySelector('#btn-scroll').classList.contains('active'),
      mainTop:document.querySelector('#split-main-cont').scrollTop,
      sideTop:document.querySelector('#split-side-cont').scrollTop}))()`);
    check('分割+連續成立（不離開分割）', sc1.mode === 'split' && sc1.cont &&
      sc1.main === 4 && sc1.side === 4 && sc1.splitActive && sc1.scrollActive,
      JSON.stringify(sc1));
    await ev(`(()=>{const b=document.querySelector('#split-side-cont');
      b.scrollTop=b.scrollHeight; b.dispatchEvent(new Event('scroll'));})()`);
    await sleep(600);
    const sc2 = await ev(`(()=>({splitPage:window.AppBridge.splitPage,
      current:window.AppBridge.current,
      mainTop:document.querySelector('#split-main-cont').scrollTop,
      sideTop:document.querySelector('#split-side-cont').scrollTop}))()`);
    check('分割區連續捲到底獨立更新頁碼', sc2.sideTop > 100 && sc2.splitPage >= 2 &&
      Math.abs(sc2.mainTop - sc1.mainTop) < 2, JSON.stringify({sc1,sc2}));
    /* #108 分割連續選文字 -> 高亮 -> 右鍵加入書籤 */
    await ev(`window.AppBridge.setTool('textsel')`);
    await ev(`(()=>{const holder=document.querySelector('#split-side-cont .split-cont-page[data-idx="3"]');
      const ann=holder.querySelector('canvas.ann'); const r=ann.getBoundingClientRect();
      const y=r.top+90*window.AppBridge.scale;
      const fire=(type,x)=>ann.dispatchEvent(new PointerEvent(type,{button:0,pointerId:7,
        bubbles:true,cancelable:true,clientX:x,clientY:y}));
      fire('pointerdown',r.left+55*window.AppBridge.scale);
      window.__selFire=fire; window.__selRect=r;})()`);
    await sleep(700);
    await ev(`(()=>{const r=window.__selRect;
      window.__selFire('pointermove',r.left+300*window.AppBridge.scale);
      window.__selFire('pointerup',r.left+300*window.AppBridge.scale);})()`);
    await sleep(500);
    const selInfo = await ev(`(()=>({text:window.AppBridge.selection&&window.AppBridge.selection.text,
      page:window.AppBridge.selection&&window.AppBridge.selection.page,
      boxes:document.querySelectorAll('.sel-box-continuous').length}))()`);
    check('分割連續選文字+高亮', selInfo.text && /TOP PAGE 4/.test(selInfo.text) &&
      selInfo.page === 3 && selInfo.boxes > 0, JSON.stringify(selInfo));
    await ev(`(()=>{const holder=document.querySelector('#split-side-cont .split-cont-page[data-idx="3"]');
      const ann=holder.querySelector('canvas.ann'); const r=ann.getBoundingClientRect();
      ann.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,
        clientX:r.left+120*window.AppBridge.scale,clientY:r.top+90*window.AppBridge.scale}));})()`);
    await sleep(500);
    const menu = await ev(`(()=>{const items=[...document.querySelectorAll('.ux-menu div')];
      const bm=items.find(b=>b.textContent.includes('加入書籤'));
      const labels=items.map(b=>b.textContent.trim());
      if(bm) bm.click();
      return labels;})()`);
    await sleep(600);
    const bmInfo = await ev(`(()=>({bookmarks:window.AppBridge.extras.bookmarks||[],
      outline:document.querySelector('#outline-list')?document.querySelector('#outline-list').textContent:''}))()`);
    check('右鍵加入書籤（選取文字為標題）', menu.some(t=>t.includes('加入書籤')) &&
      bmInfo.bookmarks.some(b=>/TOP PAGE 4/.test(b.title)&&b.page===3),
      JSON.stringify({menu,bmInfo}).slice(0,300));
    await ev(`document.querySelector('#btn-scroll').click()`);
    await sleep(700);
    const sc3 = await ev(`(()=>({mode:window.AppBridge.viewMode,
      cont:window.AppBridge.splitContinuous,
      paneHidden:document.querySelector('#split-pane').hidden}))()`);
    check('再按連續只關連續保留分割', sc3.mode === 'split' && !sc3.cont && !sc3.paneHidden,
      JSON.stringify(sc3));

    /* wang 2026-12-25：預設「選擇」工具拖曳選字（不是 textsel 工具）
       單頁連續/雙頁連續/分割右邊都要能選，與主頁一致 */
    const dragSelect = async (selector, scaleExpr) => {
      await ev(`window.AppBridge.setTool('select');
        window.AppBridge.setTextSelection(null, true);`);
      const holderIdx = await ev(`(()=>{const ann=document.querySelector(${JSON.stringify(selector)});
        const r=ann.getBoundingClientRect(); const sc=${scaleExpr};
        const y=r.top+90*sc;
        const fire=(type,x)=>ann.dispatchEvent(new PointerEvent(type,{button:0,pointerId:9,
          bubbles:true,cancelable:true,clientX:x,clientY:y}));
        fire('pointerdown',r.left+55*sc);
        window.__dsFire=fire; window.__dsRect=r; window.__dsScale=sc;
        const h=ann.closest('[data-idx]');
        return h?Number(h.dataset.idx):null;})()`);
      await sleep(700);
      await ev(`(()=>{const r=window.__dsRect, sc=window.__dsScale;
        window.__dsFire('pointermove',r.left+300*sc);
        window.__dsFire('pointerup',r.left+300*sc);})()`);
      await sleep(500);
      const info = await ev(`(()=>({text:window.AppBridge.selection&&window.AppBridge.selection.text,
        page:window.AppBridge.selection&&window.AppBridge.selection.page,
        boxes:document.querySelectorAll('.sel-box-continuous').length}))()`);
      info.holderIdx = holderIdx;
      return info;
    };
    await ev(`window.AppBridge.setViewMode('single')`); await sleep(700);
    await ev(`window.AppBridge.setViewMode('scroll')`); await sleep(900);
    let ds = await dragSelect('#scroll-view .scroll-page[data-idx="0"] canvas.ann',
      'window.ScrollView.getScale()');
    check('單頁連續 選擇工具拖曳選字', ds.text &&
      ds.text.includes('TOP PAGE ' + (ds.holderIdx + 1)) &&
      ds.page === ds.holderIdx && ds.boxes > 0, JSON.stringify(ds));
    await ev(`window.AppBridge.setViewMode('two-scroll')`); await sleep(900);
    ds = await dragSelect('#scroll-view .scroll-page canvas.ann',
      'window.ScrollView.getScale()');
    check('雙頁連續 選擇工具拖曳選字', ds.text &&
      ds.text.includes('TOP PAGE ' + (ds.holderIdx + 1)) &&
      ds.page === ds.holderIdx && ds.boxes > 0, JSON.stringify(ds));
    await ev(`window.AppBridge.setViewMode('split')`); await sleep(900);
    await ev(`if (window.AppBridge.splitContinuous) document.querySelector('#btn-scroll').click()`);
    await sleep(900);
    const splitIdx = await ev(`window.AppBridge.splitPage`);
    ds = await dragSelect('#overlay2', 'window.AppBridge.scale');
    check('分割右邊 選擇工具拖曳選字', ds.text &&
      ds.text.includes('TOP PAGE ' + (splitIdx + 1)) &&
      ds.page === splitIdx && ds.boxes > 0, JSON.stringify({ ds, splitIdx }));
    await ev(`window.AppBridge.setViewMode('two')`); await sleep(900);
    const twoIdx = await ev(`window.AppBridge.current + 1`);
    ds = await dragSelect('#overlay2', 'window.AppBridge.scale');
    check('雙頁右頁 選擇工具拖曳選字', ds.text &&
      ds.text.includes('TOP PAGE ' + (twoIdx + 1)) &&
      ds.page === twoIdx && ds.boxes > 0, JSON.stringify({ ds, twoIdx }));
    check('console error 0', errs.length === 0, errs.join('; ').slice(0, 200));
  } catch (e) { check('例外', false, e.message); }
  const fail = results.filter(r => !r).length;
  console.log(fail ? `FAIL ${fail}/${results.length}` : `ALL PASS ${results.length}/${results.length}`);
  app.exit(fail ? 1 : 0);
});
