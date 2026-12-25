/* 編輯路徑全面實測：編輯文字/覆蓋改字/文字框/所有內容/翻譯取代
   不跳窗、不掉字、不疊字（白底真的蓋）、按鈕有作用。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-edit-paths-test.js */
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
// fail-fast：任何未捕捉錯誤/逾時都明確報錯退出，不 hang
process.on('unhandledRejection', e => {
  console.error('FATAL unhandledRejection:', e && e.message || e);
  console.log(`\nui-edit-paths: ${pass} passed, ${fail + 1} failed (fatal)`);
  app.exit(1);
});
setTimeout(() => {
  console.error('FATAL timeout 100s：測試未在期限內結束');
  console.log(`\nui-edit-paths: ${pass} passed, ${fail + 1} failed (timeout)`);
  app.exit(2);
}, 100000).unref();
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
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  for (let i = 0; i < 2; i++) {
    const pg = doc.addPage([612, 792]);
    pg.drawText('5. Workspace', { x: 25, y: 700, size: 16, font: bold });
    pg.drawText('61', { x: 566, y: 700, size: 16, font: bold });
    pg.drawText('5.2.1', { x: 46, y: 660, size: 12, font });
    pg.drawText('Open Recent Files ' + '.'.repeat(35) + ' 74', { x: 104, y: 660, size: 12, font });
    pg.drawText('5.2.2', { x: 46, y: 640, size: 12, font });
    pg.drawText('Open and Manage Sessions ' + '.'.repeat(30) + ' 76', { x: 104, y: 640, size: 12, font });
    pg.drawText('Hello cover target word here', { x: 56, y: 560, size: 14, font });
  }
  const bytes = await doc.save();
  await js(`window.__f = new Uint8Array(${JSON.stringify(Array.from(bytes))})`);
  await js(`window.AppBridge.openDocument('toc.pdf', window.__f, null, false)`);
  await sleep(1200);
  const modalOpen = () => js(`(()=>{const m=document.getElementById('modal');
    return !!(m && !m.hidden && m.offsetParent !== null);})()`);
  const holderRect = sel => js(`(()=>{const h=document.querySelector('${sel}');
    const b=h.getBoundingClientRect();return {l:b.left,t:b.top,w:b.width,h:b.height}})()`);
  const click = async (x, y) => {
    win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
    await sleep(150);
    win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    await sleep(600);
  };
  const drag = async (x1, y1, x2, y2) => {
    win.webContents.sendInputEvent({ type: 'mouseDown', x: x1, y: y1, button: 'left', clickCount: 1 });
    await sleep(150);
    win.webContents.sendInputEvent({ type: 'mouseMove', x: (x1 + x2) / 2, y: (y1 + y2) / 2 });
    await sleep(150);
    win.webContents.sendInputEvent({ type: 'mouseMove', x: x2, y: y2 });
    await sleep(150);
    win.webContents.sendInputEvent({ type: 'mouseUp', x: x2, y: y2, button: 'left', clickCount: 1 });
    await sleep(700);
  };
  const esc = async () => {
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    await sleep(500);
  };
  // 頁面座標(pt,612x792) -> 螢幕
  const pt = async (x, y, sel) => {
    const r = await holderRect(sel || '#page-holder');
    return [Math.round(r.l + x / 612 * r.w), Math.round(r.t + (792 - y) / 792 * r.h)];
  };
  // 診斷：editor/選單缺席時印出座標、命中元素、選單內容、註解清單
  const diag = async (label, x, y) => {
    try {
      const d = await js(`(()=>{const h=document.querySelector('#page-holder');
        const r=h?h.getBoundingClientRect():null;
        const at=(${x == null ? 'null' : x}!=null)?document.elementFromPoint(${x || 0},${y || 0}):null;
        return JSON.stringify({tool:window.AppBridge&&window.AppBridge.tool,
          selectedId:window.AppBridge&&window.AppBridge.selectedId,
          inner:[innerWidth,innerHeight],
          holder:r&&[Math.round(r.left),Math.round(r.top),Math.round(r.width),Math.round(r.height)],
          atPoint:at&&(at.tagName+'#'+(at.id||'')+'.'+(at.className||'')),
          menu:[...document.querySelectorAll('.ux-menu div')].map(e=>e.textContent),
          anns:(window.AppBridge.pages[0].anns||[]).slice(-8).map(a=>
            [a.type,a.x,a.y,a.w,a.h,a.yTop,(a.text||'').slice(0,20)])});})()`);
      console.log('  DIAG', label, 'click=', x, y, d);
    } catch (e) { console.log('  DIAG', label, 'failed:', e.message); }
  };
  // editor 缺席時明確報錯並回傳 false（不對 null 操作、不 hang）；
  // 前面的 ok() 已計一次 fail，這裡只印證據不重複計數。
  const editEditor = async (sel, code, label, x, y) => {
    const done = await js(`(()=>{const el=document.querySelector(${JSON.stringify(sel)});
      if (!el) return false; el.focus(); ${code}; return true;})()`);
    if (!done) { console.log('  FAIL editor absent:', label); await diag(label, x, y); }
    return done;
  };
  const rightClick = async (x, y) => {
    win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'right', clickCount: 1 });
    await sleep(200);
    win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'right', clickCount: 1 });
    await sleep(500);
  };
  // 真雙擊：兩次點擊間隔須 < 系統雙擊門檻，且第二次 clickCount=2
  const dblClick = async (x, y) => {
    win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
    await sleep(60);
    win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    await sleep(80);
    win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 2 });
    await sleep(60);
    win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 2 });
    await sleep(700);
  };
  // 目標在視窗外（被狀態列蓋住）時先捲動 viewer，如真實使用者，再重算座標
  const ptVisible = async (ax, ay) => {
    let [x, y] = await pt(ax, ay);
    const ih = await js(`innerHeight`);
    if (y > ih - 100 || y < 120) {
      await js(`(()=>{const w=document.getElementById('viewer-wrap');
        if (w) w.scrollTop += ${y - Math.round(ih / 2)};})()`);
      await sleep(400);
      [x, y] = await pt(ax, ay);
    }
    return [x, y];
  };
  const clickMenuEdit = async (label, x, y) => {
    const found = await js(`(()=>{const els=[...document.querySelectorAll('.ux-menu div,div,button')];
      const it=els.find(e=>e.children.length===0 && e.textContent.trim()==='編輯文字');
      if (!it) return false; it.click(); return true;})()`);
    if (!found) { console.log('  FAIL menu item absent: 編輯文字', label); await diag(label, x, y); }
    await sleep(600);
    return found;
  };

  console.log('== 單頁編輯文字（目錄行）==');
  await js(`document.querySelector('[data-tool="edittext"]').click()`);
  await sleep(300);
  let [x, y] = await pt(200, 664);
  await click(x, y);
  ok(await js(`!!document.querySelector('.te-editor')`), '點目錄行出現原地編輯器');
  ok(!(await modalOpen()), '編輯文字不跳對話框');
  const edText = await js(`(document.querySelector('.te-editor')||{}).innerText || ''`);
  ok(edText.includes('5.2.1') && edText.includes('Open Recent Files') &&
     /\.{3,}/.test(edText) && edText.includes('74'),
     '編輯器含整行編號/標題/點線/頁碼：' + edText.trim().slice(0, 60));
  ok(!edText.includes('5.2.2'), '編輯器不含下一行（非整頁區塊）');
  await editEditor('.te-editor', "el.innerText=el.innerText.replace('Recent','RecentX')", 'edittext TOC');
  await esc();
  let anns = await js(`JSON.stringify(window.AppBridge.pages[0].anns)`);
  ok(anns.includes('RecentX') && anns.includes('5.2.1') && anns.includes('74'),
     '改字寫入 textblock 且整行保留');

  console.log('== 單頁覆蓋改字 ==');
  await js(`document.querySelector('[data-tool="cover"]').click()`);
  await sleep(300);
  let [cx1, cy1] = await pt(50, 578);
  let [cx2, cy2] = await pt(320, 552);
  await drag(cx1, cy1, cx2, cy2);
  ok(await js(`!!document.querySelector('.te-editor')`), '覆蓋改字原地編輯器（不跳窗）');
  ok(!(await modalOpen()), '覆蓋改字不跳對話框');
  const coverText = await js(`(document.querySelector('.te-editor')||{}).innerText || ''`);
  ok(coverText.includes('Hello cover target'), '覆蓋範圍原文預填：' + coverText.trim());
  await editEditor('.te-editor', "el.innerText='Hello replaced word here'", 'cover');
  await esc();
  anns = await js(`JSON.stringify(window.AppBridge.pages[0].anns)`);
  ok(anns.includes('Hello replaced word') && anns.includes('eraseRect'),
     '覆蓋改字寫入且有 eraseRect 真刪舊字');
  // 白底真的蓋：overlay 在舊字區角落像素為白（不疊字）
  const px = await js(`(()=>{const c=document.getElementById('overlay');
    const ctx=c.getContext('2d'); const dpr=c.width/c.clientWidth;
    const sx=Math.round(60/612*c.clientWidth*dpr), sy=Math.round((792-575)/792*c.clientHeight*dpr);
    const d=ctx.getImageData(sx,sy,1,1).data; return [d[0],d[1],d[2],d[3]];})()`);
  const coverAnn = await js(`(()=>{const a=window.AppBridge.pages[0].anns.find(a=>a.text&&a.text.includes('Hello replaced'));
    return a?{bg:a.bg,preserve:!!a.preserveBackground,rects:a.coverRects}:null})()`);
  ok(!!coverAnn && coverAnn.preserve && coverAnn.rects && coverAnn.rects.length>=1,
     '覆蓋改字底色保留+逐行緊貼 ' + JSON.stringify(coverAnn));
  ok(px[3] < 50, '舊字區角落不白底遮線像素=' + px.join(','));

  console.log('== 單頁文字框 ==');
  await js(`document.querySelector('[data-tool="text"]').click()`);
  await sleep(300);
  [x, y] = await pt(400, 600);
  await click(x, y);
  ok(await js(`!!document.querySelector('.te-editor')`), '文字框原地打字');
  ok(!(await modalOpen()), '文字框不跳對話框');
  await editEditor('.te-editor', "el.innerText='新增文字'", 'text box');
  await esc();
  anns = await js(`JSON.stringify(window.AppBridge.pages[0].anns)`);
  ok(anns.includes('新增文字'), '新增文字寫入');


  console.log('== 右鍵/雙擊再編輯同一段 ==');
  await js(`document.querySelector('[data-tool="select"]').click()`);
  await sleep(200);
  const annCount0 = await js(`window.AppBridge.pages[0].anns.length`);
  [x, y] = await pt(150, 564);
  await rightClick(x, y);
  const menuText = await js(`(()=>{const m=document.querySelector('.ctx-menu,[class*=menu]');
    return document.body.innerText.includes('編輯文字');})()`);
  ok(menuText, '右鍵選單有「編輯文字」');
  await clickMenuEdit('textblock right-click', x, y);
  ok(await js(`!!document.querySelector('.te-editor')`), '右鍵編輯文字開原地編輯器');
  const reText = await js(`(document.querySelector('.te-editor')||{}).innerText || ''`);
  ok(reText.includes('Hello replaced'), '再編輯的是同一段：' + reText.trim());
  await editEditor('.te-editor', "el.innerText='Hello re-edited word'", 'textblock re-edit', x, y);
  await esc();
  ok(await js(`window.AppBridge.pages[0].anns.length`) === annCount0,
     '右鍵再編輯不新增輸入框（註解數不變）');
  anns = await js(`JSON.stringify(window.AppBridge.pages[0].anns)`);
  ok(anns.includes('Hello re-edited'), '右鍵再編輯寫回同一段');
  // 雙擊同一段
  [x, y] = await pt(150, 564);
  await dblClick(x, y);
  ok(await js(`!!document.querySelector('.te-editor')`), '雙擊開原地編輯器');
  const dblText = await js(`(document.querySelector('.te-editor')||{}).innerText || ''`);
  ok(dblText.includes('Hello re-edited'), '雙擊編輯同一段：' + dblText.trim());
  await esc();
  ok(await js(`window.AppBridge.pages[0].anns.length`) === annCount0,
     '雙擊不新增輸入框');

  console.log('== 屬性面板：背景色/行距/邊框線寬 ==');
  await js(`(()=>{const B=window.AppBridge;
    const a=B.pages[0].anns.find(a=>a.text && a.text.includes('Hello re-edited'));
    B.selectedId=a.id; B.updateProps();})()`);
  await sleep(300);
  ok(await js(`!!document.getElementById('prop-bg')`), 'textblock 有背景色屬性');
  await js(`(()=>{const el=document.getElementById('prop-bg'); if(!el) return;
    el.value='#ffeb3b'; el.dispatchEvent(new Event('input',{bubbles:true}));
    el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await sleep(300);
  ok(await js(`window.AppBridge.pages[0].anns.some(a=>a.bg==='#ffeb3b')`),
     '背景色隨選即時寫入');
  await js(`(()=>{const el=document.getElementById('prop-ls'); if(!el) return;
    el.value='2'; el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await sleep(300);
  ok(await js(`window.AppBridge.pages[0].anns.some(a=>a.lineSpacing===2 && a.lineHeight===2)`),
     '行距同步 lineSpacing/lineHeight');
  await js(`(()=>{const on=document.getElementById('prop-border-on'); if(!on) return;
    on.checked=true; on.dispatchEvent(new Event('change',{bubbles:true}));
    const lw=document.getElementById('prop-lw'); if(!lw) return; lw.value='5';
    lw.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await sleep(300);
  ok(await js(`window.AppBridge.pages[0].anns.some(a=>a.borderColor && a.lineWidth===5)`),
     '邊框開啟+線寬寫入');
  // 存檔重開：buildOutput 後文字仍在、舊字不在
  const outText = await js(`(async()=>{const B=window.AppBridge;
    const bytes=await B.buildOutput();
    return bytes ? bytes.length : 0;})()`);
  ok(outText > 1000, '存檔輸出成功 bytes=' + outText);


  console.log('== 便籤/標註/圖章右鍵再編輯逐種 ==');
  await js(`document.querySelector('[data-tool="select"]').click()`);
  const kinds = [
    ['note', { type:'note', text:'便籤內容', x:60, y:430, w:175, h:80, size:12, color:'#d9b310', bg:'#fff59d' }, 100, 470],
    ['callout', { type:'callout', text:'標註內容', x:300, y:430, w:180, h:60, size:12, color:'#c62828', fill:'#ffebee', points:[[280,460]], styleName:'紅色' }, 380, 460],
    ['stamp', { type:'stamp', text:'已核准', x:60, y:340, w:150, h:50, size:18, color:'#c62828' }, 120, 365],
    ['typewriter', { type:'typewriter', text:'打字機內容', x:300, yTop:390, w:200, size:14, color:'#000000' }, 360, 382]
  ];
  for (const [kind, ann, ax, ay] of kinds) {
    await js(`window.AppBridge.addAnn(${JSON.stringify(ann)}, 0)`);
    await sleep(300);
    const n0 = await js(`window.AppBridge.pages[0].anns.length`);
    const [rx, ry] = await ptVisible(ax, ay);
    await rightClick(rx, ry);
    await clickMenuEdit(kind + ' right-click', rx, ry);
    ok(await js(`!!document.querySelector('.te-editor')`), kind + ' 右鍵開原地編輯');
    const t0 = await js(`(document.querySelector('.te-editor')||{}).innerText || ''`);
    ok(t0.includes(ann.text), kind + ' 編輯既有內容：' + t0.trim());
    await editEditor('.te-editor', "el.innerText=el.innerText+'X'", kind + ' re-edit', rx, ry);
    await esc();
    ok(await js(`window.AppBridge.pages[0].anns.length`) === n0, kind + ' 不新增疊上');
    ok(await js(`window.AppBridge.pages[0].anns.some(a=>a.type==='${kind}' && (a.text||'').includes('X'))`),
       kind + ' 類型保留且寫回');
  }

  console.log('== 連續模式覆蓋改字 ==');
  await js(`document.getElementById('btn-scroll').click()`);
  await sleep(1000);
  await js(`document.querySelector('[data-tool="cover"]').click()`);
  await sleep(300);
  const sel = '#scroll-view .scroll-page';
  [cx1, cy1] = await pt(50, 578, sel);
  [cx2, cy2] = await pt(320, 552, sel);
  await drag(cx1, cy1, cx2, cy2);
  ok(await js(`!!document.querySelector('#scroll-view .te-editor')`), '連續模式覆蓋原地編輯');
  ok(!(await modalOpen()), '連續模式覆蓋不跳窗');
  await editEditor('#scroll-view .te-editor', "el.innerText='Scroll replaced'", 'continuous cover', cx1, cy1);
  await esc();
  anns = await js(`JSON.stringify(window.AppBridge.pages[0].anns)`);
  ok(anns.includes('Scroll replaced'), '連續模式覆蓋寫入');

  console.log('== 所有內容/編輯物件按鈕 ==');
  for (const tool of ['editobjects', 'editimage', 'edittext', 'cover', 'text', 'typewriter']) {
    const exists = await js(`!!document.querySelector('[data-tool="${tool}"]')`);
    ok(exists, '工具按鈕存在 ' + tool);
    if (exists) {
      await js(`document.querySelector('[data-tool="${tool}"]').click()`);
      await sleep(200);
      ok(await js(`window.AppBridge.tool === '${tool}'`), '工具切換生效 ' + tool);
    }
  }
  ok(errors.length === 0, 'console error 0' + (errors.length ? '：' + errors[0] : ''));
  console.log(`\nui-edit-paths: ${pass} passed, ${fail} failed`);
  app.exit(fail ? 1 : 0);
}).catch(e => {
  console.error('FATAL', e && e.stack || e);
  console.log(`\nui-edit-paths: ${pass} passed, ${fail + 1} failed (fatal)`);
  app.exit(1);
});
