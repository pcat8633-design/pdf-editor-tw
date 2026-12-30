/* wang 2026-12-30：編輯文字的屬性視窗不見了。
   真因鏈：未釘選 AI 面板浮在右側（z66）蓋住屬性窗格（舊 z60），
   且點文件區自動收合 AI 面板靠 mousedown，但頁面 overlay 的
   pointerdown preventDefault 取消相容 mousedown，永遠收不到；
   另外編輯既有文字區塊沒設選取、編輯完成產生的新區塊也沒被
   選取，屬性窗格不出現或顯示上一個物件舊資料。
   真實滑鼠驗證：AI 未釘選開著選文字→屬性可見且 AI 收合；
   編輯既有文字→編輯中屬性顯示該區塊；編輯原文完成→屬性顯示
   新區塊。執行：xvfb-run -a npx electron --no-sandbox test/ui-edittext-props-test.js */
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
  'model-stop','model-status','model-runtime-install','list-printers','print-html','print-pdf',
  'hw-specs','gpu-list','window-control'])
  ipcMain.handle(ch, async () => (ch === 'list-printers' || ch === 'model-list' ? [] : null));
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok', n); } else { fail++; console.log('  FAIL', n); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
setTimeout(() => { console.log(`ui-edittext-props: ${pass} pass, ${fail + 1} fail (timeout)`); app.exit(2); }, 120000).unref();

app.whenReady().then(async () => { const errors = []; try {
  const win = new BrowserWindow({ width: 1600, height: 1000, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true } });
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 3) errors.push(msg); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  await sleep(1600);
  const js = s => win.webContents.executeJavaScript(s);
  const mouse = async (type, x, y) => {
    win.webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y),
      button: 'left', clickCount: 1, buttons: type === 'mouseUp' ? 0 : 1 });
    await sleep(90);
  };
  const clickAt = async (x, y) => { await mouse('mouseDown', x, y); await mouse('mouseUp', x, y); await sleep(450); };
  const state = () => js(`(()=>{const p=document.getElementById('props'),pr=p.getBoundingClientRect();
    const ai=document.getElementById('ai-dock');
    const topEl=p.hidden?null:document.elementFromPoint(pr.left+40,pr.top+40);
    const ta=document.getElementById('prop-text');
    return {propsHidden:p.hidden,
      propsCovered:!!(topEl&&!p.contains(topEl)),
      propsText:ta?ta.value:null,
      aiHidden:ai.hidden, aiUnpinned:ai.classList.contains('ai-unpinned'),
      editor:!!document.querySelector('.te-editor'),
      toolbar:!!document.querySelector('.te-toolbar'),
      selectedId:window.AppBridge.selectedId}})()`);
  const ptOf = (x, y) => js(`(()=>{const b=document.getElementById('page-holder').getBoundingClientRect();
    const s=window.AppBridge.scale;return {x:b.left+${x}*s,y:b.top+(792-${y})*s}})()`);
  const centerOf = sel => js(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});
    if(!e)return null;const r=e.getBoundingClientRect();
    return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
  const annCount = () => js(`window.AppBridge.pages[0].anns.length`);

  const { PDFDocument, StandardFonts } = require('pdf-lib');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pg = doc.addPage([612, 792]);
  pg.drawText('Original paragraph text here', { x: 50, y: 700, size: 18, font });
  pg.drawText('Second line of original text', { x: 50, y: 670, size: 18, font });
  const bytes = await doc.save();
  await js(`window.__f = new Uint8Array(${JSON.stringify(Array.from(bytes))})`);
  await js(`window.AppBridge.openDocument('edittext-props.pdf', window.__f, null, false)`);
  await sleep(1400);
  await js(`window.AppBridge.addAnnToPage({type:'textblock',text:'譯文區塊',x:200,y:400,w:220,h:40,size:20,color:'#111111'},0)`);
  await sleep(400);
  await js(`window.AppBridge.setScale(0.85)`);
  await sleep(600);

  /* 1) AI 面板未釘選浮動開著，真實滑鼠選文字區塊：
        點文件區應收合 AI 面板，屬性窗格可見且不被蓋住 */
  await js(`(()=>{const b=document.querySelector('button[data-side="ai"]');if(b)b.click();})()`);
  await sleep(600);
  await js(`window.__aiDockPin && window.__aiDockPin.setPinned(false)`);
  await sleep(300);
  let st = await state();
  ok(!st.aiHidden && st.aiUnpinned, 'AI 面板未釘選浮動開著');
  await js(`document.querySelector('[data-tool="edittext"]').click()`);
  await sleep(600);
  let pt = await ptOf(310, 420);
  await clickAt(pt.x, pt.y);
  st = await state();
  ok(st.aiHidden, '編輯文字點文件區未釘選 AI 面板自動收合');
  ok(!st.propsHidden && !st.propsCovered, '選文字屬性視窗出現且不被蓋住');
  ok(st.propsText === '譯文區塊', '屬性視窗顯示選取文字（' + st.propsText + '）');

  /* 2) 編輯文字工具點既有文字區塊：編輯中屬性視窗顯示該區塊 */
  await js(`document.querySelector('[data-tool="edittext"]').click()`);
  await sleep(600);
  pt = await ptOf(310, 420);
  await clickAt(pt.x, pt.y);
  st = await state();
  ok(st.editor && !st.toolbar, '編輯文字原地編輯器開啟且無浮動工具列（#419）');
  ok(!st.propsHidden && !st.propsCovered && st.propsText === '譯文區塊',
    '編輯中屬性視窗顯示該文字區塊（' + st.propsText + '）');
  await js(`window.TextEdit && window.TextEdit.commitEditor(true)`);
  await sleep(300);

  /* 3) 編輯原文段落並改字，點空白完成：
        產生的新文字區塊被選取，屬性視窗顯示新文字不消失 */
  pt = await ptOf(150, 705);
  await clickAt(pt.x, pt.y);
  st = await state();
  ok(st.editor, '編輯原文原地編輯器開啟');
  /* #411 再現：編輯原文（尚無既有 ann）進行中屬性窗也要出現 */
  ok(!st.propsHidden && !st.propsCovered &&
     st.propsText && st.propsText.includes('Original'),
    '編輯原文進行中屬性視窗出現並顯示原文（' + st.propsText + '）');
  /* 真實滑鼠點屬性面板改字級：不得被當點外面結束編輯 */
  let c = await centerOf('#prop-size');
  ok(!!c, '屬性面板字級欄位存在');
  await clickAt(c.x, c.y);
  st = await state();
  ok(st.editor, '點屬性面板不結束編輯');
  await js(`(()=>{const e=document.getElementById('prop-size');
    e.focus();e.select();document.execCommand('insertText',false,'28');
    e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await sleep(300);
  st = await state();
  const edFont = await js(`parseFloat(document.querySelector('.te-editor').style.fontSize)`);
  ok(st.editor && edFont > 20, '屬性面板改字級即時套用到編輯框（' + edFont + 'px）');
  await js(`(()=>{const e=document.querySelector('.te-editor');
    e.focus();document.execCommand('selectAll',false,null);
    document.execCommand('insertText',false,'改過的原文段落');})()`);
  await sleep(200);
  pt = await ptOf(300, 200);
  await clickAt(pt.x, pt.y);
  st = await state();
  ok(!st.editor, '點空白完成編輯');
  ok(!st.propsHidden && !st.propsCovered, '編輯完成屬性視窗仍在且不被蓋住');
  ok(st.propsText && st.propsText.includes('改過的'), '屬性視窗顯示編輯後文字（' + st.propsText + '）');
  ok(st.selectedId != null, '編輯後區塊被選取 selectedId=' + st.selectedId);
  const annSize = await js(`(()=>{const a=window.AppBridge.pages[0].anns
    .find(x=>x.id===window.AppBridge.selectedId);return a?a.size:null})()`);
  ok(annSize === 28, '屬性面板改的字級寫入區塊（size=' + annSize + '）');

  /* 4) 新增文字進行中屬性窗出現，面板勾粗體後打字完成寫入 */
  const beforeNew = await annCount();
  await js(`window.TextEdit.openInlineNew({px:80,py:300,pageIdx:0})`);
  await sleep(400);
  st = await state();
  ok(st.editor && !st.propsHidden, '新增文字進行中屬性視窗出現');
  c = await centerOf('#prop-bold');
  await clickAt(c.x, c.y);
  st = await state();
  ok(st.editor, '新增文字點屬性面板不結束編輯');
  c = await centerOf('.te-editor');
  await clickAt(c.x, c.y);
  await js(`document.execCommand('insertText',false,'新增粗體字')`);
  await sleep(200);
  await js(`window.TextEdit.commitEditor(true)`);
  await sleep(300);
  const newAnn = await js(`(()=>{const a=window.AppBridge.pages[0].anns
    .find(x=>x.text==='新增粗體字');return a?{bold:!!a.bold}:null})()`);
  ok(await annCount() === beforeNew + 1 && newAnn && newAnn.bold,
    '新增文字粗體經屬性面板寫入');

  /* 5) 覆蓋改字進行中屬性窗出現；無修改離開不產生區塊 */
  const beforeCover = await annCount();
  await js(`window.TextEdit.openInlineCover({pageIdx:0,
    rect:{x:45,y:660,w:260,h:30}})`);
  await sleep(500);
  st = await state();
  ok(st.editor && !st.propsHidden, '覆蓋改字進行中屬性視窗出現');
  pt = await ptOf(300, 200);
  await clickAt(pt.x, pt.y);
  st = await state();
  ok(!st.editor && await annCount() === beforeCover,
    '覆蓋改字無修改離開不產生區塊');

  /* 6) 編輯原文無修改離開：不產生區塊、屬性窗收起 */
  const beforeNoop = await annCount();
  pt = await ptOf(150, 675);
  await clickAt(pt.x, pt.y);
  st = await state();
  ok(st.editor && !st.propsHidden, '編輯原文第二行進行中屬性視窗出現');
  pt = await ptOf(300, 200);
  await clickAt(pt.x, pt.y);
  st = await state();
  /* 第二行已被上一段編輯區塊涵蓋：無修改離開不新增區塊，
     屬性窗顯示該既有區塊（不消失、不留舊資料） */
  ok(!st.editor && await annCount() === beforeNoop && !st.propsHidden,
    '無修改離開不產生新區塊，屬性窗顯示既有區塊');

  ok(errors.length === 0, 'console error 0' + (errors.length ? '：' + errors[0] : ''));
  console.log(`ui-edittext-props: ${pass} pass, ${fail} fail`);
  app.exit(fail ? 1 : 0);
} catch (e) { console.log('TEST ERROR', e && e.message, JSON.stringify(errors)); app.exit(1); } });
