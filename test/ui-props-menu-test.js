/* #92 右鍵選單與屬性面板逐功能補齊實測。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-props-menu-test.js */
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
setTimeout(() => { console.log(`ui-props-menu: ${pass} pass, ${fail + 1} fail (timeout)`); app.exit(2); }, 150000).unref();

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1600, height: 972, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true } });
  const errors = [];
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 3) errors.push(msg); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  await sleep(1500);
  const js = s => win.webContents.executeJavaScript(s);
  const { PDFDocument, StandardFonts } = require('pdf-lib');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 2; i++) {
    const pg = doc.addPage([612, 792]);
    pg.drawText('Props page ' + (i + 1), { x: 50, y: 730, size: 18, font });
  }
  const bytes = await doc.save();
  await js(`window.__f = new Uint8Array(${JSON.stringify(Array.from(bytes))})`);
  await js(`window.AppBridge.openDocument('props.pdf', window.__f, null, false)`);
  await sleep(1200);
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';
  await js(`(()=>{const B=window.AppBridge;const add=(a)=>B.addAnnToPage(a,0);
    add({type:'text',text:'文字框',x:60,yTop:700,w:180,size:14,color:'#111111'});
    add({type:'callout',text:'標註',x:300,y:600,w:180,h:60,size:12,color:'#c62828',fill:'#ffebee',points:[[270,630]],styleName:'紅色'});
    add({type:'note',text:'便籤',x:60,y:520,w:160,h:80,size:12,color:'#d9b310',bg:'#fff59d',richText:{color:'#333333',size:12}});
    add({type:'rect',x:300,y:500,w:140,h:70,color:'#1565c0',lineWidth:2});
    add({type:'arrow',points:[[80,470],[240,470]],color:'#c62828',lineWidth:3,arrowStyle:'solid'});
    add({type:'highlight',x:300,y:450,w:160,h:18,rects:[{x:300,y:450,w:160,h:18}],color:'#ffee58'});
    add({type:'image',dataUrl:${JSON.stringify(PNG)},x:60,y:360,w:90,h:70});
    add({type:'link',x:300,y:400,w:160,h:24,url:'https://example.com'});
    add({type:'formfield',fieldType:'text',name:'姓名',x:60,y:300,w:160,h:26});
    add({type:'barcode',format:'qr',text:'HELLO',x:300,y:300,w:90,h:90,showText:true});
    add({type:'measure',points:[[60,260],[160,260],[160,200]],text:'距離 100',color:'#c62828',lineWidth:2});
    add({type:'attachment',x:300,y:240,fileName:'附件.txt',text:'附件.txt',fileDataUrl:'data:text/plain;base64,SGVsbG8='});
    add({type:'redact',x:60,y:140,w:140,h:30});
    add({type:'stamp',text:'已審閱',x:300,y:140,w:140,h:50,size:18,color:'#c62828'});
  })()`);
  await sleep(500);
  const select = async type => {
    await js(`(()=>{const a=window.AppBridge.pages[0].anns.find(x=>x.type==='${type}');
      window.AppBridge.selectedId=a.id;window.AppBridge.updateProps();})()`);
    await sleep(130);
  };
  const has = id => js(`!!document.getElementById('${id}')`);
  const setVal = async (id, val, ev) => {
    await js(`(()=>{const e=document.getElementById('${id}');e.value=${JSON.stringify(val)};
      e.dispatchEvent(new Event('${ev || 'input'}',{bubbles:true}));})()`);
    await sleep(130);
  };
  const setCheck = async (id, on) => {
    await js(`(()=>{const e=document.getElementById('${id}');e.checked=${on};
      e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await sleep(130);
  };
  const ann = (type, expr) => js(`(()=>{const a=window.AppBridge.pages[0].anns.find(x=>x.type==='${type}');
    return ${expr}})()`);

  for (const t of ['text','callout','note','rect','arrow','highlight','image','link',
                   'formfield','barcode','measure','attachment','redact','stamp']) {
    await select(t);
    ok(await has('prop-geo-x') && (t === 'attachment' || await has('prop-geo-w')) && await has('prop-delete'),
      t + ' 屬性含位置/尺寸/刪除');
  }

  await select('text');
  ok(await has('prop-font') && await has('prop-underline') && await has('prop-border-on'),
    '文字框字型/底線/邊框');
  await setCheck('prop-underline', true);
  ok(await ann('text', 'a.underline') === true, '文字框底線即時生效');

  await select('callout');
  ok(await has('prop-callout-style') && await has('prop-font') &&
     await has('prop-textcolor') && await has('prop-underline') && await has('prop-border-on'),
    '標註樣式/字型/文字色/底線/邊框齊全');
  await setVal('prop-textcolor', '#00695c');
  ok(await ann('callout', 'a.textColor') === '#00695c', '標註文字色即時生效');
  const beforeX = await ann('callout', 'a.x');
  await setVal('prop-geo-x', String(beforeX + 20));
  ok(await ann('callout', 'a.x') === beforeX + 20, '標註位置 X 數值移動');

  await select('rect');
  ok(await has('prop-dashed') && await has('prop-fill-on'), '矩形虛線/填滿');
  await setCheck('prop-dashed', true);
  ok(await ann('rect', 'a.dashed') === true, '矩形虛線即時生效');
  await setVal('prop-geo-w', '200');
  ok(Math.round(await ann('rect', 'a.w')) === 200, '矩形寬度數值生效');

  await select('arrow');
  ok(await has('prop-arrow-style') && await has('prop-dashed'), '箭頭形式/虛線');

  await select('image');
  ok(await has('prop-rotation') && await has('prop-opacity'), '圖片旋轉/透明');
  await setVal('prop-rotation', '30');
  ok(await ann('image', 'a.rotation') === 30, '圖片旋轉即時生效');

  await select('link');
  ok(await has('prop-url') && await has('prop-targetpage'), '連結網址/頁碼');
  await setVal('prop-targetpage', '2');
  ok(await ann('link', 'a.targetPage') === 1 && await ann('link', 'a.url') === '',
    '連結改頁碼生效並清網址');

  await select('barcode');
  ok(await has('prop-bc-format') && await has('prop-bc-show'), '條碼格式/顯示文字');
  await setVal('prop-bc-format', 'code128', 'change');
  ok(await ann('barcode', 'a.format') === 'code128' &&
     await ann('barcode', '!!(a.modules&&a.modules.length)'), '條碼換格式重新編碼');

  await select('measure');
  ok(await has('prop-measure-closed'), '測量封閉區域');
  await setCheck('prop-measure-closed', true);
  ok(await ann('measure', 'a.closed') === true, '測量封閉即時生效');

  await select('attachment');
  ok((await js(`document.getElementById('props-body').textContent`)).includes('附件.txt'),
    '附件檔名顯示');
  await select('redact');
  ok((await js(`document.getElementById('props-body').textContent`)).includes('套用遮蔽'),
    '遮蔽操作提示');

  /* 右鍵選單逐類型 */
  const rightClick = async (x, y) => {
    const rect = await js(`(()=>{const r=document.getElementById('page-holder').getBoundingClientRect();
      return {l:r.left,t:r.top,w:r.width,h:r.height}})()`);
    const cx = Math.round(rect.l + x / 612 * rect.w);
    const cy = Math.round(rect.t + (792 - y) / 792 * rect.h);
    win.webContents.sendInputEvent({ type: 'mouseDown', x: cx, y: cy, button: 'right', clickCount: 1 });
    await sleep(200);
    win.webContents.sendInputEvent({ type: 'mouseUp', x: cx, y: cy, button: 'right', clickCount: 1 });
    await sleep(550);
    return js(`[...document.querySelectorAll('.ux-menu div')].map(e=>e.textContent)`);
  };
  const closeMenu = async () => {
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    await js(`document.body.click()`);
    await sleep(300);
  };
  let labels = await rightClick(390, 630); // callout
  ok(labels.includes('編輯文字') && labels.includes('標註樣式庫…') &&
     labels.includes('複製樣式') && labels.includes('套用樣式') && labels.includes('屬性（右側面板）'),
    '右鍵標註選單齊全 ' + labels.join('/'));
  await closeMenu();
  labels = await rightClick(160, 470); // arrow
  ok(labels.includes('旋轉 15°') && labels.includes('水平翻轉'), '右鍵箭頭旋轉/翻轉 ' + labels.join('/'));
  const p0 = await ann('arrow', 'a.points[0][0]');
  await js(`[...document.querySelectorAll('.ux-menu div')]
    .find(e=>e.textContent==='水平翻轉').click()`);
  await sleep(400);
  ok(await ann('arrow', 'a.points[0][0]') !== p0, '右鍵翻轉真的翻');
  labels = await rightClick(380, 412); // link
  ok(labels.includes('編輯連結目標'), '右鍵連結編輯目標 ' + labels.join('/'));
  await closeMenu();
  await js(`document.getElementById('viewer-wrap').scrollTop += 350`);
  await sleep(500);
  labels = await rightClick(105, 395); // image
  ok(labels.includes('取代圖片…') && labels.includes('擷取/另存圖片…') && labels.includes('旋轉 15°') &&
     labels.includes('轉成 CAD 圖塊…'),
    '右鍵圖片選單齊全（含轉成 CAD 圖塊） ' + labels.join('/'));
  await closeMenu();

  /* Ctrl+D 複製文字框（不是開編輯） */
  await select('text');
  const n0 = await js(`window.AppBridge.pages[0].anns.length`);
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'd', modifiers: ['control'] });
  await sleep(500);
  ok(await js(`window.AppBridge.pages[0].anns.length`) === n0 + 1, 'Ctrl+D 複製註解');

  const outLen = await js(`window.AppBridge.buildOutput(null).then(b=>b.length)`);
  ok(outLen > bytes.length, '另存 PDF 正常 ' + outLen);
  ok(errors.length === 0, 'console error 0' + (errors[0] ? ' ' + errors[0] : ''));
  console.log(`ui-props-menu: ${pass} pass, ${fail} fail`);
  app.exit(fail ? 1 : 0);
});
