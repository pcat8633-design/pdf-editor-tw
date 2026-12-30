/* #94 標註箭頭樣式 + #46 新 UI（AI 4 頁籤/偏好搜尋）UI 實測。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-new-ui-callout-test.js */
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
  'web-search','open-folder','model-delete','gpu-list'])
  ipcMain.handle(ch, async () => null);
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok', n); } else { fail++; console.log('  FAIL', n); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
setTimeout(() => { console.log(`ui-new-ui-callout: ${pass} pass, ${fail + 1} fail (timeout)`); app.exit(2); }, 120000).unref();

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
  for (let i = 0; i < 2; i++) {
    const pg = doc.addPage([612, 792]);
    pg.drawText('New UI page ' + (i + 1), { x: 50, y: 730, size: 18, font });
  }
  const bytes = await doc.save();
  await js(`window.__f = new Uint8Array(${JSON.stringify(Array.from(bytes))})`);
  await js(`window.AppBridge.openDocument('new-ui.pdf', window.__f, null, false)`);
  await sleep(1200);
  await js(`window.AppBridge.addAnnToPage({type:'callout',text:'123',x:300,y:430,w:180,h:60,
    size:12,color:'#c62828',points:[[200,600]],styleName:'紅色'},0)`);
  await sleep(300);
  await js(`(()=>{const a=window.AppBridge.pages[0].anns[0];
    window.AppBridge.selectedId=a.id;window.AppBridge.updateProps();})()`);
  await sleep(300);
  ok(await js(`!!document.getElementById('prop-arrow-style')`), '屬性面板有箭頭樣式');
  ok(await js(`!!document.getElementById('prop-arrow-size-num')`), '屬性面板有箭頭大小');
  ok(await js(`!!document.getElementById('prop-leader-style')`), '屬性面板有引線線型');
  ok(await js(`document.getElementById('prop-arrow-style').options.length`) === 9,
    '箭頭樣式 9 種（含無/圓點/菱形）');
  const hash = () => js(`(()=>{const c=document.getElementById('overlay');
    const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
    let h=0;for(let i=0;i<d.length;i+=4){if(d[i+3])h=(h*31+d[i]*3+d[i+1]*5+d[i+2]*7)>>>0}return h})()`);
  const setProp = async (id, v) => {
    await js(`(()=>{const el=document.getElementById('${id}');el.value='${v}';
      el.dispatchEvent(new Event('input',{bubbles:true}));
      el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await sleep(250);
  };
  let prev = await hash();
  for (const st of ['none', 'hollow', 'open', 'dot', 'diamond', 'double', 'curved', 'thick', 'solid']) {
    await setProp('prop-arrow-style', st);
    const ann = await js(`window.AppBridge.pages[0].anns[0].arrowStyle`);
    const h = await hash();
    ok(ann === st && h !== prev, '選箭頭 ' + st + ' 即時寫入且畫面變化');
    prev = h;
  }
  await setProp('prop-arrow-size-num', '2.5');
  ok(await js(`window.AppBridge.pages[0].anns[0].arrowSize`) === 2.5, '箭頭大小即時寫入');
  ok(await hash() !== prev, '箭頭大小畫面變化'); prev = await hash();
  await setProp('prop-leader-style', 'dashed');
  ok(await js(`window.AppBridge.pages[0].anns[0].leaderStyle`) === 'dashed', '引線虛線即時寫入');
  ok(await hash() !== prev, '引線線型畫面變化');

  /* 無浮動工具列：原地編輯不出現工具列，箭頭樣式改右側屬性面板 */
  await js(`window.AppBridge.inlineEditAnn(0, window.AppBridge.pages[0].anns[0], {})`);
  await sleep(600);
  ok(await js(`!!document.querySelector('.te-editor') &&
    !document.querySelector('.te-toolbar')`), '原地編輯無浮動工具列');
  await js(`document.querySelector('.te-editor')
    .dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  await sleep(500);
  await js(`(()=>{const a=window.AppBridge.pages[0].anns[0];
    window.AppBridge.selectedId=a.id;window.AppBridge.updateProps();})()`);
  ok(await js(`!!document.getElementById('prop-arrow-style') &&
    !!document.getElementById('prop-align')`), '屬性面板有箭頭樣式與對齊控制');
  await setProp('prop-arrow-style', 'dot');
  ok(await js(`window.AppBridge.pages[0].anns[0].arrowStyle`) === 'dot',
    'Esc 完成後屬性面板選圓點即時寫回');

  /* 右鍵選單有箭頭項目 */
  await js(`(()=>{const a=window.AppBridge.pages[0].anns[0];
    window.AppBridge.selectedId=a.id;window.AppBridge.updateProps();
    const ov=document.getElementById('overlay');const r=ov.getBoundingClientRect();
    ov.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,
      clientX:r.left+r.width*390/612,clientY:r.top+r.height*(792-460)/792}));})()`);
  await sleep(500);
  const menuText = await js(`(()=>{const m=document.querySelector('.ux-menu');
    return m?m.textContent:''})()`);
  ok(menuText.includes('箭頭樣式') && menuText.includes('引線線型'),
    '右鍵選單有箭頭/引線項目：' + menuText.slice(0, 60));
  await js(`document.dispatchEvent(new MouseEvent('mousedown',{bubbles:true}))`);
  await sleep(200);

  /* 四模式屬性可用 */
  for (const mode of ['two', 'split', 'single']) {
    await js(`window.AppBridge.setViewMode('${mode}')`);
    await sleep(700);
    await js(`(()=>{const a=window.AppBridge.pages[0].anns[0];
      window.AppBridge.selectedId=a.id;window.AppBridge.updateProps();})()`);
    await sleep(200);
    await setProp('prop-arrow-style', 'diamond');
    ok(await js(`window.AppBridge.pages[0].anns[0].arrowStyle`) === 'diamond',
      mode + ' 模式屬性改箭頭可用');
  }
  await js(`document.querySelector('#btn-scroll').click()`);
  await sleep(800);
  await js(`(()=>{const a=window.AppBridge.pages[0].anns[0];
    window.AppBridge.selectedId=a.id;window.AppBridge.updateProps();})()`);
  await sleep(200);
  await setProp('prop-arrow-style', 'open');
  ok(await js(`window.AppBridge.pages[0].anns[0].arrowStyle`) === 'open',
    '連續模式屬性改箭頭可用');
  await js(`window.ScrollView.exit()`);
  await sleep(700);

  /* AI 4 頁籤 */
  await js(`window.V10UI.openAiPane()`);
  await sleep(500);
  ok(await js(`document.querySelectorAll('[data-ai-tab]').length`) === 4, 'AI 4 頁籤存在');
  ok(await js(`!document.getElementById('ai-tab-summary').hidden &&
    document.getElementById('ai-tab-chat').hidden`), '預設總結/翻譯頁籤');
  await js(`document.getElementById('ai-result').value='保留的結果'`);
  await js(`document.querySelector('[data-ai-tab="chat"]').click()`);
  await sleep(200);
  ok(await js(`!document.getElementById('ai-tab-chat').hidden &&
    !!document.getElementById('ai-chat-input')`), '切到 AI 對話');
  await js(`document.getElementById('ai-chat-input').value='保留的問題'`);
  ok(await js(`!document.querySelector('[data-ai-tab="agent"]') &&
    !document.getElementById('ai-tab-agent')`), 'AI Agent 頁籤已取消');
  await js(`document.querySelector('[data-ai-tab="translate"]').click()`);
  await sleep(200);
  ok(await js(`!document.getElementById('ai-tab-translate').hidden &&
    !!document.getElementById('ai-tr-plan')`), '切到翻譯取代');
  await js(`document.querySelector('[data-ai-tab="summary"]').click()`);
  await sleep(200);
  ok(await js(`document.getElementById('ai-result').value`) === '保留的結果',
    '切回總結內容保留');
  await js(`document.querySelector('[data-ai-tab="chat"]').click()`);
  await sleep(200);
  ok(await js(`document.getElementById('ai-chat-input').value`) === '保留的問題',
    '切回對話內容保留');
  ok(await js(`document.getElementById('ai-current-doc').textContent.includes('new-ui.pdf')`),
    '頂部固定目前文件');
  ok(await js(`!!document.getElementById('ai-current-model')`), '頂部固定模型狀態');

  /* 偏好搜尋 */
  await js(`window.AppBridge.actions.prefs(); true`);
  await sleep(700);
  ok(await js(`!!document.getElementById('v8-prefs-search')`), '偏好設定有搜尋框');
  await js(`(()=>{const el=document.getElementById('v8-prefs-search');
    el.value='縮放';el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await sleep(400);
  const visibleCats = await js(`Array.from(document.querySelectorAll('.v8-pref-cat'))
    .filter(b=>!b.hidden).length`);
  const totalCats = await js(`document.querySelectorAll('.v8-pref-cat').length`);
  ok(visibleCats > 0 && visibleCats < totalCats,
    '偏好搜尋過濾分類 ' + visibleCats + '/' + totalCats);
  await js(`document.getElementById('modal-cancel').click()`);
  await sleep(300);

  /* 新 UI token/狀態 */
  const focusOutline = await js(`(()=>{const b=document.querySelector('[data-ai-tab="chat"]');
    b.focus();const s=getComputedStyle(b);return s.outlineStyle+' '+s.borderRadius})()`);
  ok(/solid|auto/.test(focusOutline), '焦點框可見 ' + focusOutline);
  const outLen = await js(`window.AppBridge.buildOutput(null).then(b=>b.length)`);
  ok(outLen > bytes.length, '存檔輸出含標註箭頭 ' + outLen);

  /* 截圖（新 UI + AI 頁籤 + 標註屬性） */
  await js(`(()=>{const a=window.AppBridge.pages[0].anns[0];
    window.AppBridge.selectedId=a.id;window.AppBridge.updateProps();
    window.V10UI.showAiTab('summary');})()`);
  await sleep(500);
  const img = await win.webContents.capturePage();
  const shotDir = path.join(ROOT, 'screenshots/ui-design/after');
  fs.mkdirSync(shotDir, { recursive: true });
  fs.writeFileSync(path.join(shotDir, 'new-ui-ai-tabs-callout.png'), img.toPNG());
  ok(errors.length === 0, 'console error 0' + (errors[0] ? ' ' + errors[0] : ''));
  console.log(`ui-new-ui-callout: ${pass} pass, ${fail} fail`);
  app.exit(fail ? 1 : 0);
});
