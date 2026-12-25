/* #102 屬性面板重新設計 + 整體新 UI 逐頁（偏好/列印/AI）實測。
   真實滑鼠：點頁面物件選取、點勾選框、拖滑桿、拖面板寬度、點 ribbon 按鈕。
   截圖輸出到環境變數 SHOT_DIR（未設則 screenshots/ui-design/after）。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-props-redesign-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const SHOT = process.env.SHOT_DIR || path.join(ROOT, 'screenshots/ui-design/after');
fs.mkdirSync(SHOT, { recursive: true });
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
  'hw-specs','gpu-list'])
  ipcMain.handle(ch, async () => (ch === 'list-printers' || ch === 'model-list' ? [] : null));
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok', n); } else { fail++; console.log('  FAIL', n); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
setTimeout(() => { console.log(`ui-props-redesign: ${pass} pass, ${fail + 1} fail (timeout)`); app.exit(2); }, 180000).unref();

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1600, height: 1000, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true } });
  const errors = [];
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 3) errors.push(msg); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  await sleep(1600);
  const js = s => win.webContents.executeJavaScript(s);
  const shot = async name => {
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(SHOT, name), img.toPNG());
    console.log('  shot', name);
  };
  const mouse = async (type, x, y) => {
    win.webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1,
      buttons: type === 'mouseUp' ? 0 : 1 });
    await sleep(90);
  };
  const clickAt = async (x, y) => { await mouse('mouseDown', x, y); await mouse('mouseUp', x, y); await sleep(260); };
  const clickEl = async sel => {
    const r = await js(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});
      if(!e) return null; e.scrollIntoView({block:'center'});
      const b=e.getBoundingClientRect(); return {x:b.left+b.width/2,y:b.top+b.height/2,w:b.width,h:b.height}})()`);
    if (!r) return null;
    await sleep(150);
    const r2 = await js(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});
      const b=e.getBoundingClientRect(); return {x:b.left+b.width/2,y:b.top+b.height/2}})()`);
    await clickAt(r2.x, r2.y);
    return r;
  };
  const clickPage = async (x, y) => { // PDF 座標 → 畫面座標，真實滑鼠點物件
    const r = await js(`(()=>{const b=document.getElementById('page-holder').getBoundingClientRect();
      return {l:b.left,t:b.top,w:b.width,h:b.height}})()`);
    await clickAt(r.l + x / 612 * r.w, r.t + (792 - y) / 792 * r.h);
  };

  const { PDFDocument, StandardFonts } = require('pdf-lib');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pg = doc.addPage([612, 792]);
  pg.drawText('Props redesign demo', { x: 50, y: 740, size: 18, font });
  const bytes = await doc.save();
  await js(`window.__f = new Uint8Array(${JSON.stringify(Array.from(bytes))})`);
  await js(`window.AppBridge.openDocument('props-redesign.pdf', window.__f, null, false)`);
  await sleep(1400);
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';
  await js(`(()=>{const B=window.AppBridge;const add=a=>B.addAnnToPage(a,0);
    add({type:'text',text:'文字區塊範例',x:60,yTop:720,w:200,size:14,color:'#111111'});
    add({type:'arrow',points:[[330,690],[520,690]],color:'#c62828',lineWidth:3,arrowStyle:'solid'});
    add({type:'image',dataUrl:${JSON.stringify(PNG)},x:60,y:560,w:110,h:80});
    add({type:'callout',text:'標註文字',x:330,y:540,w:190,h:64,size:12,color:'#c62828',fill:'#ffebee',points:[[300,572]],styleName:'紅色'});
    add({type:'formfield',fieldType:'text',name:'姓名',x:60,y:470,w:180,h:28});
    add({type:'highlight',x:330,y:470,w:180,h:20,rects:[{x:330,y:470,w:180,h:20}],color:'#ffee58',opacity:0.45});
  })()`);
  await sleep(600);

  /* 6 種屬性：真實滑鼠點物件 → 面板分區/標籤不擠壓/控制項不裁切 */
  const cases = [
    ['text', 150, 700, '文字', ['內容', '外觀', '位置與尺寸']],
    ['arrow', 420, 690, '形狀', ['線條', '箭頭', '外觀', '位置與尺寸']],
    ['image', 115, 600, '圖片', ['圖片', '位置與尺寸']],
    ['callout', 425, 572, '標註', ['內容', '引線', '外觀', '位置與尺寸']],
    ['formfield', 150, 484, '表單', ['欄位', '位置與尺寸']],
    ['highlight', 420, 480, '螢光', ['標記', '位置與尺寸']],
  ];
  for (const [type, x, y, badge, secs] of cases) {
    await clickPage(x, y);
    const info = await js(`(()=>{const p=document.getElementById('props');
      const body=document.getElementById('props-body');
      const labels=[...body.querySelectorAll('.row > label')];
      const squeezed=labels.filter(l=>l.scrollHeight>l.clientHeight+2||l.scrollWidth>l.clientWidth+2)
        .map(l=>l.textContent);
      const cut=[...body.querySelectorAll('input,select,textarea,button')]
        .filter(e=>{const b=e.getBoundingClientRect(),pb=p.getBoundingClientRect();
          return b.width>0&&(b.right>pb.right+1||b.left<pb.left-1)}).map(e=>e.id||e.tagName);
      return {hidden:p.hidden,w:p.getBoundingClientRect().width,
        text:body.textContent,badge:(document.querySelector('.props-badge')||{}).textContent||'',
        secs:[...body.querySelectorAll('.props-sec')].map(e=>e.textContent),
        squeezed,cut,sel:window.AppBridge.selectedId!=null}})()`);
    ok(!info.hidden && info.sel, type + ' 真實滑鼠點選開啟屬性面板');
    ok(info.w >= 300, type + ' 面板寬 >=300（' + Math.round(info.w) + '）');
    ok(info.badge.includes(badge), type + ' 類型徽章「' + info.badge + '」');
    ok(secs.every(s => info.secs.some(t => t.includes(s))),
      type + ' 分區 ' + info.secs.join('/') + ' 含 ' + secs.join('/'));
    ok(info.squeezed.length === 0, type + ' 標籤不擠壓不直排 ' + info.squeezed.join(','));
    ok(info.cut.length === 0, type + ' 控制項不裁切 ' + info.cut.join(','));
    await shot('props-' + type + '.png');
  }

  /* 真實滑鼠操作控制項：文字粗體勾選、箭頭線寬滑桿拖曳、面板寬度拖曳 */
  await clickPage(150, 700);
  const bold0 = await js(`window.AppBridge.pages[0].anns.find(a=>a.type==='text').bold`);
  await clickEl('#prop-bold');
  ok(await js(`window.AppBridge.pages[0].anns.find(a=>a.type==='text').bold`) !== bold0,
    '真實滑鼠點粗體即時生效');
  await clickPage(420, 690);
  const lw0 = await js(`window.AppBridge.pages[0].anns.find(a=>a.type==='arrow').lineWidth`);
  const sl = await js(`(()=>{const e=document.getElementById('prop-lw-range');
    e.scrollIntoView({block:'center'});const b=e.getBoundingClientRect();
    return {x:b.left,y:b.top+b.height/2,w:b.width}})()`);
  await sleep(200);
  const sl2 = await js(`(()=>{const e=document.getElementById('prop-lw-range');
    const b=e.getBoundingClientRect(); return {x:b.left,y:b.top+b.height/2,w:b.width}})()`);
  Object.assign(sl, sl2);
  console.log('  slider rect', JSON.stringify(sl), 'hit',
    await js(`(()=>{const e=document.elementFromPoint(${0}+0,0);return ''})()`),
    await js(`(()=>{const b=document.getElementById('prop-lw-range').getBoundingClientRect();
      const e=document.elementFromPoint(b.left+b.width*0.3,b.top+b.height/2);
      return e?(e.id||e.tagName):'none'})()`));
  await mouse('mouseMove', sl.x + sl.w * 0.1, sl.y);
  await mouse('mouseDown', sl.x + sl.w * 0.1, sl.y);
  for (let i = 1; i <= 8; i++) {
    await mouse('mouseMove', sl.x + sl.w * (0.1 + 0.45 * i / 8), sl.y);
    await sleep(30);
  }
  await mouse('mouseUp', sl.x + sl.w * 0.55, sl.y);
  await sleep(300);
  const lw1 = await js(`window.AppBridge.pages[0].anns.find(a=>a.type==='arrow').lineWidth`);
  ok(lw1 !== lw0, '真實滑鼠拖線寬滑桿即時生效 ' + lw0 + '→' + lw1);
  const w0 = await js(`document.getElementById('props').getBoundingClientRect().width`);
  const rz = await js(`(()=>{const b=document.getElementById('props').getBoundingClientRect();
    return {x:b.left+2,y:b.top+200}})()`);
  await mouse('mouseDown', rz.x, rz.y);
  for (let i = 1; i <= 6; i++) { await mouse('mouseMove', rz.x - 70 * i / 6, rz.y); await sleep(25); }
  await mouse('mouseUp', rz.x - 70, rz.y);
  await sleep(300);
  const w1 = await js(`document.getElementById('props').getBoundingClientRect().width`);
  ok(w1 > w0 + 30, '真實滑鼠拖面板變寬 ' + Math.round(w0) + '→' + Math.round(w1));
  const rz2 = await js(`(()=>{const b=document.getElementById('props').getBoundingClientRect();
    return {x:b.left+2,y:b.top+200}})()`);
  await mouse('mouseDown', rz2.x, rz2.y);
  for (let i = 1; i <= 6; i++) { await mouse('mouseMove', rz2.x + 400 * i / 6, rz2.y); await sleep(25); }
  await mouse('mouseUp', rz2.x + 400, rz2.y);
  await sleep(300);
  const w2 = await js(`document.getElementById('props').getBoundingClientRect().width`);
  ok(w2 >= 300, '面板拖到最窄不小於 300（' + Math.round(w2) + '）');
  await shot('props-arrow-wide.png');
  await clickPage(115, 600);
  await clickEl('#prop-flip');
  ok(await js(`window.AppBridge.pages[0].anns.find(a=>a.type==='image').flipH`) === true,
    '圖片水平翻轉按鈕即時生效');
  const outLen = await js(`window.AppBridge.buildOutput(null).then(b=>b.length)`);
  ok(outLen > bytes.length, '翻轉後另存 PDF 正常 ' + outLen);

  /* 整體新 UI 逐頁：偏好 / 列印 / AI 面板（真實滑鼠點 ribbon/頁籤） */
  await clickEl('[data-act="prefs"]');
  await sleep(700);
  ok(await js(`!!document.querySelector('.v8-prefs')`), '偏好設定開啟');
  const prefCut = await js(`(()=>{const m=document.getElementById('modal');
    return [...document.querySelectorAll('.v8-prefs-main .row')]
      .filter(r=>!r.closest('[hidden]'))
      .flatMap(r=>[...r.querySelectorAll('input,select')])
      .filter(e=>e.getBoundingClientRect().right>m.getBoundingClientRect().right+1)
      .map(e=>e.id)})()`);
  ok(prefCut.length === 0, '偏好設定控制項不裁切 ' + prefCut.join(','));
  await shot('page-prefs.png');
  await clickEl('#modal-cancel, #modal-btns button:not(#modal-ok)');
  await sleep(500);

  await clickEl('[data-act="print"]');
  await sleep(900);
  ok(await js(`!!document.querySelector('.print-layout')`), '列印設定開啟');
  await shot('page-print.png');
  await clickEl('#modal-cancel, #modal-btns button:not(#modal-ok)');
  await sleep(500);

  const aiBtn = await js(`(()=>{const e=document.querySelector('[data-tab="ai"],#rail-ai,.tab[data-panel="ai"]');
    return e?e.outerHTML.slice(0,120):''})()`);
  console.log('  ai entry:', aiBtn);
  await js(`window.V10UI && window.V10UI.openAiPane && window.V10UI.openAiPane()`);
  await sleep(700);
  ok(await js(`!!document.getElementById('ai-pane-body')`), 'AI 面板開啟');
  await shot('page-ai.png');

  ok(errors.length === 0, 'console error 0' + (errors[0] ? ' ' + errors[0] : ''));
  console.log(`ui-props-redesign: ${pass} pass, ${fail} fail`);
  app.exit(fail ? 1 : 0);
});
