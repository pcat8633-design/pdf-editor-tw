/* #95 翻譯選字工具殘留 + 全面工具狀態盤點 + #82 檢視模式切換。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-tool-residue-viewmode-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();
let store = { prefs: { llmEngine: 'api', llmApiBaseUrl: 'https://example.invalid/v1',
  llmApiModel: 'mock', llmApiKey: 'x' } };
let llmCalls = 0;
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))));
ipcMain.handle('llm-chat', async () => { llmCalls++; return { text: '翻譯結果 mock', backend: 'js' }; });
for (const ch of ['open-pdf','open-files','open-external','save-pdf','save-file','choose-folder',
  'clipboard-read','clipboard-write-text','clipboard-write-image','encrypt-pdf','sign-pdf',
  'office-to-pdf','scanner-list','scanner-scan','verify-signatures','tsa-request','pending-open',
  'app-version','read-file-path','open-image','save-overwrite','save-to-folder','email-document',
  'url-to-pdf','html-to-pdf','ocr-start','ocr-recognize','ocr-cancel','check-update',
  'open-app-folder','watch-folder-start','watch-folder-stop','rust-engine','llm-test',
  'model-search','model-files','model-download','model-cancel','model-list','model-start',
  'model-stop','model-status','model-runtime-install','list-printers','print-html','print-pdf',
  'web-search','open-folder','model-delete','gpu-list'])
  ipcMain.handle(ch, async () => null);
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok', n); } else { fail++; console.log('  FAIL', n); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
setTimeout(() => { console.log(`ui-tool-residue-viewmode: ${pass} pass, ${fail + 1} fail (timeout)`); app.exit(2); }, 150000).unref();

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1600, height: 972, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true } });
  const errors = [];
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 3) errors.push(msg); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  await sleep(1600);
  const js = s => win.webContents.executeJavaScript(s);
  const { PDFDocument, StandardFonts } = require('pdf-lib');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 4; i++) {
    const pg = doc.addPage([612, 792]);
    pg.drawText('Translate selection page ' + (i + 1) + ' hello world', { x: 50, y: 730, size: 18, font });
    pg.drawText('Second line of text for dragging selection', { x: 50, y: 690, size: 16, font });
  }
  const bytes = await doc.save();
  await js(`window.__f = new Uint8Array(${JSON.stringify(Array.from(bytes))})`);
  await js(`window.AppBridge.openDocument('residue.pdf', window.__f, null, false)`);
  await sleep(1200);
  const annCount = () => js(`window.AppBridge.pages.reduce((n,p)=>n+(p.anns||[]).length,0)`);
  const tool = () => js(`window.AppBridge.tool`);
  async function dragOnPage(x1, y1, x2, y2) {
    const r = await js(`(()=>{const o=document.getElementById('overlay');
      const b=o.getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height}})()`);
    const px = (x, y) => [Math.round(r.x + r.w * x / 612), Math.round(r.y + r.h * (792 - y) / 792)];
    const [ax, ay] = px(x1, y1), [bx, by] = px(x2, y2);
    win.webContents.sendInputEvent({ type: 'mouseDown', x: ax, y: ay, button: 'left', clickCount: 1 });
    for (let i = 1; i <= 8; i++)
      win.webContents.sendInputEvent({ type: 'mouseMove',
        x: Math.round(ax + (bx - ax) * i / 8), y: Math.round(ay + (by - ay) * i / 8), button: 'left' });
    win.webContents.sendInputEvent({ type: 'mouseUp', x: bx, y: by, button: 'left', clickCount: 1 });
    await sleep(600);
  }

  /* --- #95 主重現：標註工具 -> 翻譯選取文字 -> 拖曳選字 --- */
  await js(`window.AppBridge.setTool('callout')`);
  ok(await tool() === 'callout', '前置：標註工具啟用');
  await js(`window.AppBridge.clearTextSelection()`);
  await js(`window.AppBridge.actions.v10TranslateSelection()`);
  await sleep(400);
  ok(await tool() === 'textsel', '點翻譯選取文字後切到選取文字工具（非標註）');
  const before = await annCount();
  await dragOnPage(52, 736, 330, 724);
  ok(await annCount() === before, '拖曳選字不新增標註（註解數 ' + before + ' 不變）');
  const sel = await js(`window.AppBridge.selection && window.AppBridge.selection.text`);
  ok(!!sel && sel.length > 3, '選取文字正確：' + sel);
  await sleep(1200);
  ok(llmCalls >= 1, '選完自動啟動翻譯（mock LLM 呼叫 ' + llmCalls + ' 次）');
  ok(await js(`document.getElementById('ai-result').value.includes('翻譯結果')`),
    '翻譯結果顯示在總結/翻譯頁籤');

  /* --- 工具殘留盤點：繪圖工具 -> 非繪圖功能 -> 拖曳不新增 --- */
  const audit = [
    ['AI 面板', `window.V10UI.openAiPane()`],
    ['翻譯取代', `window.AppBridge.actions.v10AiTabTranslate()`],
    ['搜尋窗格', `window.AppBridge.showSide('search')`],
    ['書籤窗格', `window.AppBridge.showSide('outline')`],
    ['偏好設定', `window.AppBridge.actions.prefs(); true`],
  ];
  for (const [name, code] of audit) {
    await js(`window.AppBridge.setTool('callout')`);
    await js(code);
    await sleep(500);
    const t = await tool();
    if (name === '偏好設定') { await js(`document.getElementById('modal-cancel').click()`); await sleep(300); }
    const n0 = await annCount();
    await dragOnPage(100, 500, 300, 420);
    ok(t !== 'callout' && await annCount() === n0,
      name + ' 後工具已解除（' + t + '），拖曳不新增註解');
  }
  /* 列印：只驗工具解除（不真的開列印對話框拖曳） */
  await js(`window.AppBridge.setTool('arrow')`);
  await js(`window.AppBridge.disarmDrawingTool()`);
  ok(await tool() === 'select', '列印/偏好共用解除路徑：箭頭 -> 選取');

  /* 反過來：選字/手形後點標註/箭頭正確進入新工具 */
  for (const t of ['callout', 'arrow', 'rect', 'freehand', 'text', 'highlight']) {
    await js(`window.AppBridge.setTool('textsel')`);
    await js(`window.AppBridge.setTool('${t}')`);
    ok(await tool() === t, '選字後切 ' + t + ' 正確進入');
  }
  await js(`window.AppBridge.setTool('select')`);

  /* --- #82 檢視模式任意順序（頂部+底部按鈕） --- */
  const modeState = () => js(`(()=>({vm:window.AppBridge.viewMode,
    scroll:(window.AppBridge.viewMode==='scroll'||window.AppBridge.viewMode==='two-scroll'||!!window.AppBridge.splitContinuous),
    sbSingle:document.getElementById('sb-single').classList.contains('active'),
    sbTwo:document.getElementById('sb-two').classList.contains('active'),
    sbScroll:document.getElementById('sb-scroll').classList.contains('active')}))()`);
  const click = async (sel) => { await js(`document.querySelector('${sel}').click()`); await sleep(800); };
  await click('#sb-two');
  let m = await modeState();
  ok(m.vm === 'two' && !m.scroll && m.sbTwo, '底部雙頁 -> 雙頁');
  await click('#sb-scroll');
  m = await modeState();
  ok(m.vm === 'scroll' && m.scroll && m.sbScroll && !m.sbSingle, '雙頁 -> 連續停在連續（vm=scroll，不跳單頁）');
  await click('#sb-scroll');
  m = await modeState();
  ok(m.vm === 'scroll' && m.scroll, '連續再點連續仍停連續（不 toggle 跳走）');
  await click('#btn-twopage');
  m = await modeState();
  ok(m.vm === 'two' && !m.scroll, '連續 -> 頂部雙頁');
  await click('#btn-twopage');
  m = await modeState();
  ok(m.vm === 'two' && !m.scroll, '雙頁再點雙頁仍停雙頁');
  await click('#btn-scroll');
  m = await modeState();
  ok(m.vm === 'scroll' && m.scroll && m.sbScroll, '雙頁 -> 頂部連續停在連續');
  await click('#sb-single');
  m = await modeState();
  ok(m.vm === 'single' && !m.scroll && m.sbSingle, '連續 -> 單頁');
  await click('#btn-split');
  m = await modeState();
  ok(m.vm === 'split' && !m.scroll, '單頁 -> 分割');
  await click('#sb-scroll');
  m = await modeState();
  ok(m.vm === 'split' && m.scroll, '分割+連續（不離開分割）');
  await click('#btn-split');
  m = await modeState();
  ok(m.vm === 'split' && m.scroll, '分割+連續按分割仍保留');
  await click('#sb-scroll');
  m = await modeState();
  ok(m.vm === 'split' && !m.scroll, '再按連續只關連續保留分割');
  await click('#sb-two');
  m = await modeState();
  ok(m.vm === 'two' && !m.scroll, '分割 -> 雙頁');
  await click('#sb-single');
  m = await modeState();
  ok(m.vm === 'single' && !m.scroll, '雙頁 -> 單頁');

  /* Ctrl+滾輪只縮放不換模式 */
  await click('#sb-two');
  const scaleBefore = await js(`window.AppBridge.scale`);
  await js(`(()=>{const o=document.getElementById('overlay');const r=o.getBoundingClientRect();
    o.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,ctrlKey:true,
      deltaY:-240,clientX:r.x+r.width/2,clientY:r.y+r.height/2}))})()`);
  await sleep(500);
  m = await modeState();
  ok(m.vm === 'two' && await js(`window.AppBridge.scale`) !== scaleBefore,
    'Ctrl+滾輪只縮放、模式不變');
  /* 縮圖點擊跳頁後模式不變 */
  await js(`window.AppBridge.showSide('thumbs')`);
  await sleep(400);
  await js(`(()=>{const t=document.querySelectorAll('.thumb')[2];if(t)t.click()})()`);
  await sleep(700);
  m = await modeState();
  ok(m.vm === 'two' && await js(`window.AppBridge.current`) === 2,
    '縮圖跳第3頁、雙頁模式不變');

  ok(errors.length === 0, 'console error 0' + (errors[0] ? ' ' + errors[0] : ''));
  console.log(`ui-tool-residue-viewmode: ${pass} pass, ${fail} fail`);
  app.exit(fail ? 1 : 0);
});
