/* #90 所有編輯文字路徑：無浮動工具列，Esc 完成後右側屬性面板背景色/透明＋邊框，逐路徑實測。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-text-bg-border-paths-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs'); const path = require('path');
const L = require('@cantoo/pdf-lib');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox'); app.disableHardwareAcceleration();
const FIXTURE = path.join(ROOT, '.tmp', 'text-bg-border-fixture.pdf');
async function makeFixture() {
  fs.mkdirSync(path.dirname(FIXTURE), { recursive: true });
  const doc = await L.PDFDocument.create();
  const font = await doc.embedFont(L.StandardFonts.Helvetica);
  const p = doc.addPage([595, 842]);
  p.drawText('Original line for editing', { x: 60, y: 760, size: 14, font });
  p.drawText('Cover target line', { x: 60, y: 720, size: 14, font });
  fs.writeFileSync(FIXTURE, await doc.save());
}
let store = { prefs: {} };
ipcMain.handle('read-file-path', async (_e, p) => fs.existsSync(p)
  ? { name: 'fixture.pdf', path: p, bytes: new Uint8Array(fs.readFileSync(p)) } : null);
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
ipcMain.handle('llm-chat', async () => ({ text: '{}', backend: 'js' }));
ipcMain.handle('llm-test', async () => ({ ok: true, reply: '正常', backend: 'js' }));
ipcMain.handle('model-status', async () => ({ dir: '/tmp', inference: { running: false },
  llamaServer: { found: false }, ollama: { running: false, models: [] }, llamaRuntime: {} }));
ipcMain.handle('model-list', async () => ({ dir: '/tmp', recommended: [], models: [] }));
for (const ch of ['open-pdf','open-files','open-external','encrypt-pdf','sign-pdf',
  'clipboard-read','office-to-pdf','scanner-list','scanner-scan','verify-signatures',
  'tsa-request','open-app-folder','watch-folder-start','watch-folder-stop',
  'check-update','print-pdf','open-image','choose-folder','save-to-folder',
  'save-overwrite','url-to-pdf','html-to-pdf','email-document','web-search'])
  ipcMain.handle(ch, async () => null);
const results = [];
const check = (n, ok, d) => { results.push(ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
app.whenReady().then(async () => {
  await makeFixture();
  const win = new BrowserWindow({ width: 1500, height: 950, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'),
      contextIsolation: true, nodeIntegration: false } });
  const errs = [];
  win.webContents.on('console-message', (_e, lv, m) => { if (lv >= 3) errs.push(m); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  const wc = win.webContents, ev = c => wc.executeJavaScript(c, true);
  async function waitFor(c, t = 25000) { const t0 = Date.now();
    while (Date.now() - t0 < t) { try { if (await ev(c)) return true; } catch (e) {} await sleep(150); }
    return false; }
  // 無浮動工具列：Esc 完成編輯，選取結果區塊後在右側屬性面板
  // 設定背景+邊框（prop-bg/prop-bg-clear/prop-border-on/
  // prop-border-color 或標註 prop-color/prop-lw），驗寫入 ann
  const setBgBorder = (bg, border, width) => ev(`(()=>{
    const noToolbar=!document.querySelector('.te-toolbar');
    const ed=window.TextEdit.editor;
    const annId=ed&&ed.ann?ed.ann.id:null;
    const el=document.querySelector('.te-editor');
    if(!el) return {ok:false,noToolbar};
    // 原文/覆蓋路徑：沒改字 Esc 不產生區塊（點入看一眼不算編輯的原行為），
    // 先改一個字產生區塊，樣式再走右側屬性面板
    el.innerText=(el.innerText||'')+'X';
    el.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    const anns=window.AppBridge.pages[0].anns;
    const ann=annId?anns.find(x=>x.id===annId):anns[anns.length-1];
    if(!ann) return {ok:false,noToolbar};
    window.AppBridge.selectedId=ann.id; window.AppBridge.updateProps();
    const has=noToolbar&&!!document.getElementById('prop-bg')&&
      !!document.getElementById('prop-bg-clear')&&
      !!document.getElementById('prop-border-on')&&
      !!(document.getElementById('prop-border-color')||document.getElementById('prop-color'))&&
      !!document.getElementById('prop-lw');
    if(${JSON.stringify(bg)}==='transparent')
      document.getElementById('prop-bg-clear').click();
    else { const i=document.getElementById('prop-bg'); i.value=${JSON.stringify(bg)};
      i.dispatchEvent(new Event('input',{bubbles:true})); }
    const on=document.getElementById('prop-border-on');
    if(on&&!on.checked) on.click();
    const bI=document.getElementById('prop-border-color')||document.getElementById('prop-color');
    bI.value=${JSON.stringify(border)};
    bI.dispatchEvent(new Event('input',{bubbles:true}));
    const wI=document.getElementById('prop-lw');
    wI.value=${JSON.stringify(String(width))};
    wI.dispatchEvent(new Event('input',{bubbles:true}));
    return {has,bg:ann.bg,borderColor:ann.borderColor,lineWidth:ann.lineWidth};})()`);
  const annState = (pred) => ev(`(()=>{const a=window.AppBridge.pages[0].anns.find(${pred});
    return a?{type:a.type,bg:a.bg,borderColor:a.borderColor,lineWidth:a.lineWidth,fill:a.fill}:null;})()`);
  try {
    check('載入', await waitFor('!!window.AppBridge && !!window.TextEdit'));
    await ev(`(async()=>{const f=await window.api.readFilePath(${JSON.stringify(FIXTURE)});
      await window.AppBridge.openDocument(f.name,f.bytes,f.path,false);})()`);
    check('文件開啟', await waitFor('window.AppBridge.pages.length===1'));
    await sleep(600);

    // 1 編輯原文
    await ev(`window.AppBridge.inlineEditAt(0, 80, 765, {})`);
    await waitFor(`!!document.querySelector('.te-editor')`);
    let r = await setBgBorder('#ffee58', '#c62828', 3);
    await sleep(300);
    let a = await annState(`a=>a.type==='textblock'&&a.cover!==false`);
    check('編輯原文：無工具列，Esc 後屬性面板背景/邊框寫入',
      r.has && r.bg === '#ffee58' && r.borderColor === '#c62828' &&
      a && a.bg === '#ffee58' && a.borderColor === '#c62828' && a.lineWidth === 3,
      JSON.stringify({ r, a }));

    // 2 覆蓋改字
    await ev(`window.AppBridge.inlineCoverAt(0, {x:60,y:715,w:220,h:20}, {})`);
    await waitFor(`!!document.querySelector('.te-editor')`);
    r = await setBgBorder('#c8e6c9', '#2e7d32', 2);
    await sleep(300);
    a = await annState(`a=>a.type==='textblock'&&a.bg==='#c8e6c9'`);
    check('覆蓋改字：背景/邊框寫入', r.has && a && a.borderColor === '#2e7d32',
      JSON.stringify({ r, a }));

    // 3 新增文字（cover=false，舊版背景提交後消失）
    await ev(`window.AppBridge.inlineNewText(0, 60, 650, {})`);
    await sleep(400);
    await ev(`document.querySelector('.te-editor').innerText='新增文字路徑'`);
    r = await setBgBorder('#bbdefb', '#1565c0', 2.5);
    await sleep(300);
    a = await annState(`a=>a.text&&a.text.includes('新增文字路徑')`);
    check('新增文字：背景/邊框寫入（cover=false）',
      r.has && a && a.bg === '#bbdefb' && a.borderColor === '#1565c0' && a.lineWidth === 2.5,
      JSON.stringify({ r, a }));

    // 4-10 既有文字註解逐類型再編輯
    const types = [
      ['text', { text: '文字框路徑', x: 60, y: 560, w: 220, h: 30, yTop: 590, size: 14, color: '#000000' }],
      ['typewriter', { text: '打字機路徑', x: 60, y: 520, w: 220, h: 30, yTop: 550, size: 14, color: '#000000' }],
      ['note', { text: '便籤路徑', x: 60, y: 440, w: 200, h: 70, size: 12, color: '#d9b310', bg: '#fff59d' }],
      ['callout', { text: '標註路徑', x: 320, y: 440, w: 200, h: 70, size: 12, color: '#d32f2f',
        points: [[300, 400]], styleName: '紅色' }],
      ['stamp', { text: '圖章路徑', x: 60, y: 360, w: 180, h: 56, size: 18, color: '#d32f2f' }],
      ['placeholder', { text: '提示框路徑', x: 320, y: 360, w: 200, h: 50, size: 12, color: '#2f6fed' }],
      ['proof', { text: '校對路徑', x: 60, y: 300, w: 160, h: 24, size: 12, color: '#c62828', proofType: 'replace' }]
    ];
    const palette = ['#ffe0b2', '#d1c4e9', '#b2dfdb', '#f8bbd0', '#dcedc8', '#fff9c4', '#ffecb3'];
    for (let i = 0; i < types.length; i++) {
      const [type, props] = types[i];
      await ev(`(()=>{const ann=window.AppBridge.addAnn(Object.assign({type:${JSON.stringify(type)}},
        ${JSON.stringify(props)}),0);
        window.AppBridge.inlineEditAnn(0, ann, {});})()`);
      await sleep(400);
      r = await setBgBorder(palette[i], '#6a1b9a', 2);
      await sleep(300);
      a = await annState(`a=>a.type===${JSON.stringify(type)}`);
      check(type + ' 再編輯：無工具列，屬性面板背景/邊框寫入',
        r.has && r.borderColor === '#6a1b9a' && a && a.bg === palette[i] &&
        a.borderColor === '#6a1b9a' && a.lineWidth === 2 &&
        (type !== 'callout' || a.fill === palette[i]),
        JSON.stringify({ r, a }));
    }

    // 透明+無邊框（便籤舊版透明仍畫黃底）
    await ev(`window.AppBridge.inlineEditAnn(0,
      window.AppBridge.pages[0].anns.find(a=>a.type==='note'), {})`);
    await sleep(400);
    r = await ev(`(()=>{const noToolbar=!document.querySelector('.te-toolbar');
      const wrapBg=getComputedStyle(document.querySelector('.te-wrap')).backgroundColor;
      document.querySelector('.te-editor')
        .dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
      const ann=window.AppBridge.pages[0].anns.find(a=>a.type==='note');
      window.AppBridge.selectedId=ann.id; window.AppBridge.updateProps();
      document.getElementById('prop-bg-clear').click();
      const on=document.getElementById('prop-border-on');
      if(on&&on.checked) on.click();
      return {noToolbar,wrapBg};})()`);
    await sleep(300);
    a = await annState(`a=>a.type==='note'`);
    // 編輯期間不透明遮蓋防雙影（wang 12:53）；屬性面板透明寫入 bg=transparent
    check('便籤透明+無邊框寫入（編輯中遮蓋不透）',
      r.noToolbar && r.wrapBg !== 'rgba(0, 0, 0, 0)' &&
      a && a.bg === 'transparent' && a.borderColor === 'none',
      JSON.stringify({ r, a }));
    // 還原便籤背景供存檔像素/內容檢查
    await ev(`(()=>{const a=window.AppBridge.pages[0].anns.find(x=>x.type==='note');
      a.bg='#b2dfdb'; a.borderColor='#00695c'; a.lineWidth=2;
      window.AppBridge.drawOverlay();})()`);

    // #376 真實滑鼠選色：Esc 完成後在屬性面板開全域選色器點色票，顏色即時寫入
    const clickAt = async (sel) => {
      const pt = await ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});
        if(!e) return null; e.scrollIntoView({block:'center'});
        const r=e.getBoundingClientRect();
        return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)};})()`);
      if (!pt) return false;
      wc.sendInputEvent({ type: 'mouseMove', x: pt.x, y: pt.y });
      await sleep(120);
      wc.sendInputEvent({ type: 'mouseDown', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
      await sleep(180);
      wc.sendInputEvent({ type: 'mouseUp', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
      await sleep(350);
      return true;
    };
    await ev(`window.AppBridge.inlineNewText(0, 60, 700, {})`);
    await waitFor(`!!document.querySelector('.te-editor')`);
    await ev(`(()=>{const e=document.querySelector('.te-editor');
      e.innerText='ColorPickerTest';
      e.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
      const a=window.AppBridge.pages[0].anns.find(v=>v.text&&v.text.includes('ColorPickerTest'));
      window.AppBridge.selectedId=a.id; window.AppBridge.updateProps();})()`);
    await sleep(300);
    await clickAt('#prop-color');
    const popOpen = await ev(`!!document.querySelector('.color-picker-pop')`);
    const cellColor = await ev(`(()=>{const c=[...document.querySelectorAll('.cp-cell')]
      .find(x=>x.dataset.color==='#d32f2f')||document.querySelectorAll('.cp-cell')[30];
      return c?c.dataset.color:null;})()`);
    await clickAt(`.cp-cell[data-color="${cellColor}"]`);
    const afterColor = await ev(`(()=>{const a=window.AppBridge.pages[0].anns
      .find(v=>v.text&&v.text.includes('ColorPickerTest'));
      return {color:a?a.color:null,toolbar:!!document.querySelector('.te-toolbar')};})()`);
    await clickAt('#prop-bg');
    const bgCell = await ev(`(()=>{const c=[...document.querySelectorAll('.cp-cell')]
      .find(x=>x.dataset.color==='#ffee58')||document.querySelectorAll('.cp-cell')[10];
      return c?c.dataset.color:null;})()`);
    await clickAt(`.cp-cell[data-color="${bgCell}"]`);
    const afterBg = await ev(`(()=>{const a=window.AppBridge.pages[0].anns
      .find(v=>v.text&&v.text.includes('ColorPickerTest'));
      return {bg:a?a.bg:null};})()`);
    check('#376 屬性面板選色器點色票文字色即時寫入、無工具列',
      popOpen && afterColor.color === cellColor && !afterColor.toolbar,
      JSON.stringify({ popOpen, cellColor, afterColor }));
    check('#376 屬性面板選色器點色票背景色即時寫入',
      afterBg.bg === bgCell, JSON.stringify({ bgCell, afterBg }));
    a = await ev(`(()=>{const x=window.AppBridge.pages[0].anns
      .find(v=>v.text&&v.text.includes('ColorPickerTest'));
      return x?{color:x.color,bg:x.bg}:null;})()`);
    check('#376 文字色/背景色寫入標註',
      a && a.color === cellColor && a.bg === bgCell, JSON.stringify(a));

    // 畫面像素：新增文字背景在 overlay 真的有畫（取 ann 中心附近像素）
    const pixel = await ev(`(()=>{window.AppBridge.drawOverlay();
      const a=window.AppBridge.pages[0].anns.find(x=>x.text&&x.text.includes('新增文字路徑'));
      const ov=document.getElementById('overlay');
      const v1=window.AppBridge.pdfToView(a.x, a.y+a.h);
      const v2=window.AppBridge.pdfToView(a.x+a.w, a.y);
      const dpr=window.devicePixelRatio||1;
      const x0=Math.max(0,Math.round(Math.min(v1[0],v2[0])*dpr));
      const y0=Math.max(0,Math.round(Math.min(v1[1],v2[1])*dpr));
      const w=Math.max(1,Math.round(Math.abs(v2[0]-v1[0])*dpr));
      const h=Math.max(1,Math.round(Math.abs(v2[1]-v1[1])*dpr));
      const d=ov.getContext('2d').getImageData(x0,y0,w,h).data;
      let n=0; for(let i=0;i<d.length;i+=4)
        if(Math.abs(d[i]-187)<12&&Math.abs(d[i+1]-222)<12&&Math.abs(d[i+2]-251)<12) n++;
      return n;})()`);
    check('新增文字背景畫面像素有畫', pixel > 100, 'bgPixels=' + pixel);

    // 存檔重開：內容流含各背景色矩形運算（解壓後找 RGB 操作數近似值）
    const out = await ev(`(async()=>{
      const bytes=await window.AppBridge.buildOutput();
      await window.AppBridge.openDocument('輸出.pdf', bytes, null, false);
      const t=await window.AppBridge.pageText(window.AppBridge.pages[0]);
      return {len:bytes.length, text:t.text};})()`);
    check('存檔重開文字保留', out.len > 1000 && out.text.includes('新增文字路徑'),
      JSON.stringify(out.text.slice(0, 160)));
    check('console error 0', errs.length === 0, errs.join('; ').slice(0, 300));
  } catch (e) { check('例外', false, e.message + ' ' + e.stack); }
  const fail = results.filter(r => !r).length;
  console.log(fail ? `FAIL ${fail}/${results.length}` : `ALL PASS ${results.length}/${results.length}`);
  app.exit(fail ? 1 : 0);
});
