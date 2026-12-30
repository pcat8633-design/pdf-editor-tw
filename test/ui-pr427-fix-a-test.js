/* PR #427 修復 A 真實滑鼠 UI 迴歸測試：
   1. 視覺比對綁文件：docA 比 docB 後開 docC 分頁，點視覺比對不得直接比 docC vs docB
      （必須重新選檔）；切回 docA 分頁應還原 docA vs docB 直接開啟。
   2. 差異率正規化：同內容頁面尺寸 2 倍差異率 <1% 且 badge 明示尺寸；
      裁切版（高度減半、內容上緣對齊）差異率 <1%。
   3. 選取優先序拖曳：先選底層向量線條，再拖上層註解 → 註解移動、向量不動；
      之後拖無註解處向量仍可拖（原行為不退步）。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-pr427-fix-a-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const PDFLib = require('@cantoo/pdf-lib');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();

let store = { prefs: { uiLanguage: 'zh-Hant' } };
let queued = null; // {name, bytes}
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))));
ipcMain.handle('open-pdf', async () => queued ? [{ name: queued.name, bytes: queued.bytes, path: null }] : []);
for (const ch of ['open-files','open-external','save-pdf','save-file','choose-folder',
  'clipboard-read','clipboard-write-text','clipboard-write-image','encrypt-pdf','sign-pdf',
  'office-to-pdf','scanner-list','scanner-scan','verify-signatures','tsa-request','pending-open',
  'app-version','read-file-path','open-image','save-overwrite','save-to-folder','email-document',
  'url-to-pdf','html-to-pdf','ocr-start','ocr-recognize','ocr-cancel','check-update',
  'open-app-folder','watch-folder-start','watch-folder-stop','rust-engine','llm-chat','llm-test',
  'model-search','model-files','model-download','model-cancel','model-list','model-start',
  'model-stop','model-status','model-runtime-install','list-printers','print-html','print-pdf',
  'print-images','model-delete','hw-specs','gpu-list','window-control'])
  ipcMain.handle(ch, async () => (ch === 'list-printers' || ch === 'model-list' ? [] : null));

let pass = 0, fail = 0;
const ok = (c, n, d) => { if (c) { pass++; console.log('  ok', n, d || ''); } else { fail++; console.log('  FAIL', n, d || ''); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
setTimeout(() => { console.log(`ui-pr427-fix-a: ${pass} pass, ${fail + 1} fail (timeout)`); app.exit(2); }, 120000).unref();

async function rectPdf(w, h, r) {
  const doc = await PDFLib.PDFDocument.create();
  const p = doc.addPage([w, h]);
  p.drawRectangle({ x: r[0], y: r[1], width: r[2], height: r[3], color: PDFLib.rgb(0.1, 0.1, 0.1) });
  return await doc.save();
}
async function linePdf() {
  const doc = await PDFLib.PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const stream = doc.context.flateStream('1 0 0 RG 2 w 100 700 m 300 700 l S');
  page.node.set(PDFLib.PDFName.of('Contents'), doc.context.register(stream));
  return await doc.save();
}

app.whenReady().then(async () => {
  const errors = [];
  try {
    const win = new BrowserWindow({ width: 1400, height: 960, show: true,
      webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true } });
    win.webContents.on('console-message', (_e, level, msg) => { if (level >= 3) errors.push(msg); });
    await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
    await sleep(1500);
    const js = s => win.webContents.executeJavaScript(s, true);
    const mouse = (type, x, y, extra) => win.webContents.sendInputEvent(
      Object.assign({ type, x: Math.round(x), y: Math.round(y) }, extra || {}));
    const clickXY = async (x, y) => {
      mouse('mouseMove', x, y); mouse('mouseDown', x, y, { button: 'left', clickCount: 1, buttons: 1 });
      await sleep(80); mouse('mouseUp', x, y, { button: 'left', clickCount: 1, buttons: 0 });
      await sleep(400);
    };
    const clickEl = async (sel, idx) => {
      const r = await js(`(()=>{ const e=document.querySelectorAll(${JSON.stringify(sel)})[${idx || 0}];
        if(!e) return null; const b=e.getBoundingClientRect();
        return {x:b.left+b.width/2, y:b.top+b.height/2}; })()`);
      if (!r) throw new Error('missing element: ' + sel);
      await clickXY(r.x, r.y);
    };
    const dragXY = async (x0, y0, dx, dy) => {
      mouse('mouseMove', x0, y0);
      mouse('mouseDown', x0, y0, { button: 'left', clickCount: 1, buttons: 1 });
      await sleep(200);
      for (let i = 1; i <= 5; i++) { mouse('mouseMove', x0 + dx * i / 5, y0 + dy * i / 5, { buttons: 1 }); await sleep(90); }
      mouse('mouseUp', x0 + dx, y0 + dy, { button: 'left', clickCount: 1, buttons: 0 });
      await sleep(600);
    };
    const badge = () => js(`document.getElementById('vd-diff-badge')?.textContent || ''`);
    const modalOpen = () => js(`!document.getElementById('modal-back').hidden &&
      !!document.getElementById('vd-diff-badge')`);
    const diffPct = async () => {
      const b = await badge();
      if (b.startsWith('無像素差異')) return 0;
      const m = b.match(/差異\s+([0-9.]+)%/);
      return m ? parseFloat(m[1]) : NaN;
    };

    const bytesA = await rectPdf(500, 700, [80, 400, 160, 120]);
    const bytesB2x = await rectPdf(1000, 1400, [160, 800, 320, 240]); // 同內容 2 倍尺寸
    const bytesC = await rectPdf(500, 700, [300, 100, 120, 90]);

    // --- 1+2：docA 比 docB（2 倍尺寸） ---
    await js(`window.AppBridge.openDocument('docA.pdf', new Uint8Array(${JSON.stringify([...bytesA])}), null, false)`);
    await sleep(800);
    queued = { name: 'docB.pdf', bytes: bytesB2x };
    await js(`window.AppBridge.actions.compare()`);
    await sleep(900);
    queued = null;
    await clickEl('#btn-compare-visual');
    await sleep(900);
    ok(await modalOpen(), 'docA 視覺比對視窗開啟');
    const pct2x = await diffPct();
    ok(pct2x < 1, '同內容 2 倍尺寸差異率 <1%', 'pct=' + pct2x + ' badge=' + await badge());
    ok((await badge()).includes('500×700') && (await badge()).includes('1000×1400'),
      'badge 明示兩邊頁面尺寸', await badge());
    const titles = await js(`[...document.querySelectorAll('.vdiff-pane-title')].map(e=>e.textContent).join(' | ')`);
    ok(titles.includes('docA.pdf') && titles.includes('docB.pdf'), '並排標題為 docA/docB', titles);
    await clickEl('#modal-ok');
    await sleep(400);

    // --- 1：開 docC 新分頁，點視覺比對不得直接比 docC vs docB ---
    await js(`window.AppBridge.openDocument('docC.pdf', new Uint8Array(${JSON.stringify([...bytesC])}), null, true)`);
    await sleep(900);
    queued = null; // 選檔取消
    await clickEl('#btn-compare-visual');
    await sleep(900);
    ok(!(await modalOpen()), 'docC 點視覺比對未直接開啟舊比對（有重新選檔、取消後無視窗）');

    // --- 1：切回 docA 分頁，還原 docA vs docB 直接開啟（不選檔） ---
    await clickEl('.doctab', 0);
    await sleep(700);
    queued = null;
    await clickEl('#btn-compare-visual');
    await sleep(900);
    ok(await modalOpen(), '切回 docA 後視覺比對直接開啟（狀態有保存還原）');
    const titles2 = await js(`[...document.querySelectorAll('.vdiff-pane-title')].map(e=>e.textContent).join(' | ')`);
    ok(titles2.includes('docA.pdf') && titles2.includes('docB.pdf'),
      '還原後仍是 docA vs docB、非比錯檔', titles2);
    await clickEl('#modal-ok');
    await sleep(400);

    // --- 2 裁切：docE 500×700 vs 裁切版 500×350（內容上緣對齊） ---
    const bytesE = await rectPdf(500, 700, [80, 400, 160, 120]); // 距上緣 180..300
    const bytesF = await rectPdf(500, 350, [80, 50, 160, 120]);  // 距上緣 180..300
    await js(`window.AppBridge.openDocument('docE.pdf', new Uint8Array(${JSON.stringify([...bytesE])}), null, true)`);
    await sleep(900);
    queued = { name: 'docF-crop.pdf', bytes: bytesF };
    await js(`window.AppBridge.actions.compare()`);
    await sleep(900);
    queued = null;
    await clickEl('#btn-compare-visual');
    await sleep(900);
    const pctCrop = await diffPct();
    ok(pctCrop < 1, '裁切版 vs 未裁切（上緣對齊）差異率 <1%', 'pct=' + pctCrop + ' badge=' + await badge());
    await clickEl('#modal-ok');
    await sleep(400);

    // --- 3：先選底層向量、拖上層註解 ---
    const bytesL = await linePdf();
    await js(`window.AppBridge.openDocument('lines.pdf', new Uint8Array(${JSON.stringify([...bytesL])}), null, true)`);
    await sleep(900);
    await js(`window.AppBridge.fitPage()`);
    await sleep(600);
    await js(`window.AppBridge.addAnn({type:'rect', x:150, y:660, w:100, h:80,
      color:'#1565c0', lineWidth:2, opacity:1, fill:'#bbdefb', fillOpacity:0.6})`);
    await sleep(400);
    const pt = async (pdfX, pdfY) => js(`(()=>{const h=document.querySelector('#overlay');
      const b=h.getBoundingClientRect();
      return {x:b.left+(${pdfX}/595)*b.width, y:b.top+((842-${pdfY})/842)*b.height}})()`);
    await clickEl('[data-tool="select"]');
    await sleep(300);
    let p = await pt(120, 700); // 線上、註解外
    await clickXY(p.x, p.y);
    await sleep(600);
    ok(await js(`!!window.AppBridge.selectedVector`), '先選到底層向量線條');
    const annBefore = JSON.parse(await js(`JSON.stringify(window.AppBridge.pages[0].anns[0])`));
    p = await pt(200, 700); // 註解內（同時在向量線上）
    await dragXY(p.x, p.y, 60, 40);
    const annAfter = JSON.parse(await js(`JSON.stringify(window.AppBridge.pages[0].anns[0])`));
    const vecEdits = JSON.parse(await js(`JSON.stringify(window.AppBridge.pages[0].vectorEdits || [])`));
    ok(annAfter.x > annBefore.x + 10 && annAfter.y < annBefore.y - 5,
      '拖上層註解：註解有移動', `ann ${annBefore.x},${annBefore.y} -> ${annAfter.x},${annAfter.y}`);
    ok(!vecEdits.some(e => e.dx || e.dy || e.points),
      '拖上層註解：底層向量不動', JSON.stringify(vecEdits));

    // 原行為不退步：選向量後拖無註解處，向量可拖
    p = await pt(120, 700);
    await clickXY(p.x, p.y);
    await sleep(600);
    ok(await js(`!!window.AppBridge.selectedVector`), '再次選到底層向量');
    await dragXY(p.x, p.y, 50, 30);
    const vecEdits2 = JSON.parse(await js(`JSON.stringify(window.AppBridge.pages[0].vectorEdits || [])`));
    ok(vecEdits2.some(e => (e.dx || 0) > 5),
      '拖無註解處向量：向量有移動', JSON.stringify(vecEdits2));

    ok(errors.length === 0, 'zero console errors', errors.join(' | '));
  } catch (e) {
    fail++; console.error('TEST ERROR:', e);
  } finally {
    console.log(`ui-pr427-fix-a: ${pass} pass, ${fail} fail`);
    app.exit(fail ? 1 : 0);
  }
});
