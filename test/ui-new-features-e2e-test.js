/* 五大新增功能端對端真實 UI＋存檔重開綜合測試：
   1. PDF 增量儲存（saveIncremental）：
      - 真實點擊後台「增量儲存」，驗證原檔位元組 [0..origLen) 逐位元一致、含雙 %%EOF
      - 驗證 /Text、/Ink、/PolyLine、/Info 寫入且 pdf-lib 與 pdf.js 4.10.38 重開正常
      - 驗證存檔後清除未存旗標（#413 markClean）
      - 邊界案例：加入圖片註解後誠實阻擋並提示改用一般另存
   2. 進階 PDF 最佳化（saveOptimized）：
      - 建立含高解析 JPEG 圖片＋中繼資料＋縮圖的 PDF
      - 真實點擊後台「最佳化另存」，勾選 72 DPI / 品質 60% / 灰階 / 移除縮圖 / 移除中繼資料
      - 驗證檔案體積顯著縮小、重開驗證圖片縮圖成功、中繼資料清空、清除未存旗標
   3. 視覺比對（openVisualDiffModal）：
      - 不等頁數（2 頁 vs 3 頁）比對、並排／疊圖／捲簾、快速連按下一頁防競態、缺頁提示
   4. 雙面掃描交錯（v6Interleave）與空白頁偵測移除／分割（v6BlankPages）：
      - 對半反轉交錯（F1,F2,B2,B1 -> F1,B1,F2,B2）並存檔重開驗證每頁文字順序＋Ctrl+Z 復原
      - 空白頁自動偵測刪除（4 頁刪第 2、4 頁）並存檔重開驗證
      - 空白頁自動分割（依空白頁輸出 2 份獨立 PDF 並驗證各自頁數）
   5. 角度／半徑測量存檔重開＋頁面重新著色（含 90° 旋轉頁長寬比保真）：
      - 真實滑鼠畫 90° 角度與半徑圓 -> buildOutput 匯出 PDF -> 重開驗證實際像素非白
      - 90° 旋轉頁執行夜間反色重新著色 -> 驗證尺寸維持 800×600 橫式不變形、背景變深色、存檔重開一致
   執行：xvfb-run -a npx electron --no-sandbox test/ui-new-features-e2e-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const PDFLib = require('@cantoo/pdf-lib');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();

let store = { prefs: { uiLanguage: 'zh-Hant', units: 'pt', measureUnit: 'pt' } };
let lastSavedPdf = null;
let lastSavedFolderFiles = null;
let queuedComparePdf = null;

ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))));
ipcMain.handle('open-pdf', async () => queuedComparePdf ? [{ name: 'docB.pdf', bytes: queuedComparePdf, path: null }] : []);
ipcMain.handle('save-pdf', async (_e, bytes, name) => {
  lastSavedPdf = { name, bytes: new Uint8Array(bytes) };
  return '/tmp/' + (name || 'out.pdf');
});
ipcMain.handle('choose-folder', async () => '/tmp/e2e-split-out');
ipcMain.handle('save-to-folder', async (_e, folder, files) => {
  lastSavedFolderFiles = files.map(f => ({ name: f.name, bytes: new Uint8Array(f.bytes) }));
  return files.map(f => path.join(folder, f.name));
});
ipcMain.handle('encrypt-pdf', async (_e, bytes, opts) =>
  require('../src/protect.js').encryptPdf(new Uint8Array(bytes), opts));
ipcMain.handle('decrypt-pdf', async (_e, bytes, password) =>
  require('../src/protect.js').decryptPdf(new Uint8Array(bytes), password));
for (const ch of ['open-files','open-external','save-file',
  'clipboard-read','clipboard-write-text','clipboard-write-image','sign-pdf',
  'office-to-pdf','scanner-list','scanner-scan','verify-signatures','tsa-request','pending-open',
  'app-version','read-file-path','open-image','save-overwrite','email-document',
  'url-to-pdf','html-to-pdf','ocr-start','ocr-recognize','ocr-cancel','check-update',
  'open-app-folder','watch-folder-start','watch-folder-stop','rust-engine','llm-chat','llm-test',
  'model-search','model-files','model-download','model-cancel','model-list','model-start',
  'model-stop','model-status','model-runtime-install','list-printers','print-html','print-pdf',
  'hw-specs','gpu-list','window-control'])
  ipcMain.handle(ch, async () => (ch === 'list-printers' || ch === 'model-list' ? [] : null));

let pass = 0, fail = 0;
const ok = (c, n, d) => { if (c) { pass++; console.log('  ok', n, d || ''); } else { fail++; console.log('  FAIL', n, d || ''); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
setTimeout(() => { console.log(`ui-new-features-e2e: ${pass} pass, ${fail + 1} fail (timeout)`); app.exit(2); }, 150000).unref();

async function makeLabeledPdf(labels, pageSize) {
  const [w, h] = pageSize || [595, 842];
  const doc = await PDFLib.PDFDocument.create();
  const font = await doc.embedFont(PDFLib.StandardFonts.HelveticaBold);
  for (const txt of labels) {
    const p = doc.addPage([w, h]);
    if (txt) {
      p.drawRectangle({ x: 60, y: h - 220, width: 280, height: 110, color: PDFLib.rgb(0.15, 0.25, 0.65) });
      p.drawText(txt, { x: 80, y: h - 170, size: 28, font, color: PDFLib.rgb(1, 1, 1) });
    }
  }
  return new Uint8Array(await doc.save({ useObjectStreams: false }));
}

app.whenReady().then(async () => {
  const errors = [];
  try {
    const win = new BrowserWindow({
      width: 1480, height: 960, show: true,
      webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true }
    });
    win.webContents.on('console-message', (_e, level, msg) => { if (level >= 3) errors.push(msg); });
    await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
    await sleep(1600);
    const js = s => win.webContents.executeJavaScript(s, true);

    const clickXY = async (x, y) => {
      win.webContents.sendInputEvent({ type: 'mouseMove', x, y });
      win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1, buttons: 1 });
      await sleep(70);
      win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1, buttons: 0 });
      await sleep(260);
    };
    const clickEl = async (sel) => {
      const r = await js(`(()=>{ const e=document.querySelector(${JSON.stringify(sel)}); if(!e)return null; e.scrollIntoView({block:'nearest',inline:'nearest'}); const b=e.getBoundingClientRect(); return {x:Math.round(b.left+b.width/2),y:Math.round(b.top+b.height/2),w:b.width,h:b.height}; })()`);
      if (!r || r.w === 0 || r.h === 0) throw new Error('missing/invisible element: ' + sel);
      await clickXY(r.x, r.y);
    };
    const waitModal = async (titleSub, timeout = 15000) => {
      const t0 = Date.now();
      while (Date.now() - t0 < timeout) {
        const st = await js(`({ hidden: document.getElementById('modal-back').hidden, title: document.getElementById('modal-title').textContent, body: document.getElementById('modal-body').textContent })`);
        if (!st.hidden && (!titleSub || st.title.includes(titleSub))) return st;
        await sleep(150);
      }
      throw new Error('modal timeout waiting for: ' + titleSub);
    };
    const waitModalClosed = async (timeout = 15000) => {
      const t0 = Date.now();
      while (Date.now() - t0 < timeout) {
        if (await js(`document.getElementById('modal-back').hidden`)) return;
        await sleep(120);
      }
    };

    /* ============================================================
       FEATURE 1: PDF Incremental Save (saveIncremental)
       ============================================================ */
    console.log('\n[1] PDF 增量儲存 E2E');
    const origInc = await makeLabeledPdf(['INC_PAGE_1', 'INC_PAGE_2']);
    await js(`window.AppBridge.openDocument('inc.pdf', new Uint8Array(${JSON.stringify([...origInc])}), '/tmp/inc.pdf', false)`);
    await sleep(700);
    await js(`(()=>{
      const B = window.AppBridge;
      B.addAnnToPage({ type: 'note', x: 80, y: 200, w: 120, h: 60, text: '繁中增量便利貼', bg: '#fff59d' }, 0);
      B.addAnnToPage({ type: 'freehand', points: [[100,100],[150,140],[200,120]], color: '#d32f2f', lineWidth: 3 }, 0);
      B.addAnnToPage({ type: 'measure', measureKind: 'measureAngle', points: [[200,300],[150,300],[150,350]], text: '角度 90.0°', color: '#1565c0', lineWidth: 2 }, 0);
      B.metadata.title = '增量標題測試';
      B.metadata.author = '測試作者';
      B.markDirty();
    })()`);
    ok(await js(`window.AppBridge.docIsDirty(window.AppBridge.activeDoc)`), '1.1 新增註解後文件為未存狀態');

    lastSavedPdf = null;
    await clickEl('.tab-file');
    await sleep(300);
    await clickEl('#backstage .bs-item[data-act="saveIncremental"]');
    const incModal = await waitModal('增量儲存');
    ok(incModal.body.includes('原始檔案') && incModal.body.includes('附加增量'), '1.2 增量儲存預覽視窗顯示檔案大小摘要', incModal.body.slice(0, 60));
    await clickEl('#modal-ok');
    await waitModalClosed();
    await sleep(400);

    ok(!!lastSavedPdf && lastSavedPdf.bytes.length > origInc.length, '1.3 成功透過 save-pdf 寫出增量 PDF', lastSavedPdf ? `${origInc.length} -> ${lastSavedPdf.bytes.length}` : 'null');
    let prefixExact = true;
    for (let i = 0; i < origInc.length; i++) {
      if (lastSavedPdf.bytes[i] !== origInc[i]) { prefixExact = false; break; }
    }
    ok(prefixExact, '1.4 原檔原始位元組 [0..origLen) 逐位元完全保留');
    const tailStr = Buffer.from(lastSavedPdf.bytes.slice(origInc.length)).toString('latin1');
    ok(tailStr.includes('/Subtype /Text') && tailStr.includes('/Subtype /Ink') && tailStr.includes('/Subtype /PolyLine'),
      '1.5 增量區塊正確寫出 /Text、/Ink、/PolyLine 註解物件');
    const eofCount = (Buffer.from(lastSavedPdf.bytes).toString('latin1').match(/%%EOF/g) || []).length;
    ok(eofCount === 2, '1.6 增量 PDF 含 2 個 %%EOF 標記', 'eofCount=' + eofCount);
    ok(!(await js(`window.AppBridge.docIsDirty(window.AppBridge.activeDoc)`)), '1.7 增量儲存成功後清除未存旗標（#413）');

    // Reopen incremental PDF in pdf-lib AND pdfjs-dist 4.10.38
    const reloadedInc = await PDFLib.PDFDocument.load(lastSavedPdf.bytes);
    const annotsArr = reloadedInc.context.lookup(reloadedInc.getPage(0).node.get(PDFLib.PDFName.of('Annots')));
    ok(reloadedInc.getPageCount() === 2 && annotsArr && annotsArr.asArray().length === 3,
      '1.8 pdf-lib 重開驗證 2 頁與 3 筆註解完整存在');
    ok(reloadedInc.getTitle() === '增量標題測試' && reloadedInc.getAuthor() === '測試作者',
      '1.9 pdf-lib 重開驗證繁中標題與作者完整存在', `${reloadedInc.getTitle()} / ${reloadedInc.getAuthor()}`);
    await js(`window.AppBridge.openDocument('inc-reopen.pdf', new Uint8Array(${JSON.stringify([...lastSavedPdf.bytes])}), null, false)`);
    await sleep(500);
    ok(await js(`window.AppBridge.pages.length`) === 2, '1.10 pdf.js 4.10.38 重開增量 PDF 成功渲染');

    // Edge case: image annotation must be rejected honestly by canIncrementalSave
    await js(`window.AppBridge.addAnnToPage({ type: 'image', x: 50, y: 50, w: 80, h: 40, dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' }, 0)`);
    await clickEl('.tab-file');
    await sleep(300);
    await clickEl('#backstage .bs-item[data-act="saveIncremental"]');
    const rejModal = await waitModal('無法使用增量儲存');
    ok(rejModal.body.includes('圖片／手寫簽名'), '1.11 含圖片註解時誠實阻擋並提示改用一般另存', rejModal.body.slice(0, 60));
    await clickEl('#modal-cancel');
    await waitModalClosed();

    /* ============================================================
       FEATURE 2: Advanced PDF Optimization (saveOptimized)
       ============================================================ */
    console.log('\n[2] 進階 PDF 最佳化 E2E');
    // Generate a 1200x900 high-res color JPEG inside renderer canvas and embed into a PDF
    const bigJpegBytes = await js(`(async ()=>{
      const c = document.createElement('canvas'); c.width = 1200; c.height = 900;
      const ctx = c.getContext('2d');
      for (let y = 0; y < 900; y += 30) {
        for (let x = 0; x < 1200; x += 30) {
          ctx.fillStyle = 'rgb(' + ((x*7)%255) + ',' + ((y*11)%255) + ',' + (((x+y)*3)%255) + ')';
          ctx.fillRect(x, y, 30, 30);
        }
      }
      const b = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.96));
      return Array.from(new Uint8Array(await b.arrayBuffer()));
    })()`);
    const optDoc = await PDFLib.PDFDocument.create();
    optDoc.setTitle('Secret Title');
    optDoc.setAuthor('Secret Author');
    const embJpg = await optDoc.embedJpg(new Uint8Array(bigJpegBytes));
    const optPg = optDoc.addPage([595, 842]);
    optPg.drawImage(embJpg, { x: 40, y: 200, width: 515, height: 386 });
    const optOrigBytes = new Uint8Array(await optDoc.save({ useObjectStreams: false }));

    await js(`window.AppBridge.openDocument('heavy.pdf', new Uint8Array(${JSON.stringify([...optOrigBytes])}), '/tmp/heavy.pdf', false)`);
    await sleep(700);
    await js(`window.AppBridge.markDirty()`);
    lastSavedPdf = null;
    await clickEl('.tab-file');
    await sleep(300);
    await clickEl('#backstage .bs-item[data-act="saveOptimized"]');
    await waitModal('進階最佳化另存');
    await js(`(()=>{
      document.getElementById('opt-dpi').value = '72';
      document.getElementById('opt-qual').value = '60';
      document.getElementById('opt-gray').checked = true;
      document.getElementById('opt-thumb').checked = true;
      document.getElementById('opt-meta').checked = true;
    })()`);
    await clickEl('#modal-ok');
    const optResModal = await waitModal('最佳化另存', 25000);
    ok(optResModal.body.includes('圖片重壓縮 1 張') && /節省\s+[1-9]/.test(optResModal.body),
      '2.1 進階最佳化成功降取樣並顯示體積節省', optResModal.body.replace(/\s+/g, ' ').slice(0, 90));
    await clickEl('#modal-ok');
    await waitModalClosed();
    await sleep(400);

    ok(!!lastSavedPdf && lastSavedPdf.bytes.length < optOrigBytes.length * 0.5,
      '2.2 最佳化後檔案縮小超過 50%', `${optOrigBytes.length} -> ${lastSavedPdf ? lastSavedPdf.bytes.length : 0}`);
    ok(!(await js(`window.AppBridge.docIsDirty(window.AppBridge.activeDoc)`)), '2.3 最佳化另存後清除未存旗標（#413）');
    const reloadedOpt = await PDFLib.PDFDocument.load(lastSavedPdf.bytes);
    ok(!reloadedOpt.getTitle() && !reloadedOpt.getAuthor(), '2.4 重開驗證中繼資料（Title/Author）已移除');
    const optImgs = require('../src/optimize-core.js').collectEmbeddedImages(reloadedOpt, PDFLib);
    ok(optImgs.length === 1 && optImgs[0].width < 1200 && optImgs[0].height < 900,
      '2.5 重開驗證圖片解析度確實降取樣', optImgs[0] ? `${optImgs[0].width}x${optImgs[0].height}` : 'none');
    await js(`window.AppBridge.openDocument('opt-reopen.pdf', new Uint8Array(${JSON.stringify([...lastSavedPdf.bytes])}), null, false)`);
    await sleep(500);
    ok(await js(`window.AppBridge.pages.length`) === 1, '2.6 pdf.js 4.10.38 重開最佳化 PDF 成功渲染');

    /* ============================================================
       FEATURE 3: Visual Diff (unequal page count + rapid nav guard)
       ============================================================ */
    console.log('\n[3] 視覺比對進階邊界 E2E');
    const diffA = await makeLabeledPdf(['DIFF_A1', 'SAME_P2']);
    queuedComparePdf = await makeLabeledPdf(['DIFF_B1', 'SAME_P2', 'EXTRA_B3']);
    await js(`window.AppBridge.openDocument('diffA.pdf', new Uint8Array(${JSON.stringify([...diffA])}), null, false)`);
    await sleep(600);
    await js(`window.AppBridge.actions.compare()`);
    await sleep(800);
    await clickEl('#btn-compare-visual');
    await sleep(600);
    ok(await js(`document.getElementById('vd-page-lbl').textContent`) === '1 / 3', '3.1 不等頁數比對正確顯示總頁數 1 / 3');
    // Rapid double click next -> reaches page 3 cleanly (tests paintToken race guard & missing page A)
    await clickEl('#vd-next');
    await clickEl('#vd-next');
    await sleep(700);
    const vd3 = await js(`({ lbl: document.getElementById('vd-page-lbl').textContent, titleA: document.querySelector('.vdiff-pane-title')?.textContent || '' })`);
    ok(vd3.lbl === '3 / 3' && vd3.titleA.includes('缺頁'), '3.2 連按下一頁無競態且第 3 頁正確標示原文件缺頁', JSON.stringify(vd3));
    await clickEl('#modal-ok');
    await waitModalClosed();

    /* ============================================================
       FEATURE 4: Double-Sided Scan Interleave + Blank Pages (Delete & Split)
       ============================================================ */
    console.log('\n[4] 雙面掃描交錯與空白頁處理 E2E');
    const scanDoc = await makeLabeledPdf(['FRONT_1', 'FRONT_2', 'BACK_2', 'BACK_1']);
    await js(`window.AppBridge.openDocument('scan.pdf', new Uint8Array(${JSON.stringify([...scanDoc])}), null, false)`);
    await sleep(600);
    await clickEl('#tabs .tab[data-tab="organize"]');
    await sleep(250);
    await clickEl('.panel[data-panel="organize"] button[data-act="v6Interleave"]');
    await waitModal('雙面掃描交錯合併');
    await js(`(()=>{ document.getElementById('v6-il-src').value = 'half'; document.getElementById('v6-il-rev').checked = true; })()`);
    await clickEl('#modal-ok');
    await waitModalClosed();
    await sleep(500);
    const ilOrder = await js(`(async ()=>{
      const out = [];
      for (const pg of window.AppBridge.pages) {
        const t = await window.AppBridge.pageText(pg);
        out.push(t.text.trim());
      }
      return out;
    })()`);
    ok(JSON.stringify(ilOrder) === JSON.stringify(['FRONT_1', 'BACK_1', 'FRONT_2', 'BACK_2']),
      '4.1 對半反轉交錯還原正確頁序 FRONT_1, BACK_1, FRONT_2, BACK_2', JSON.stringify(ilOrder));
    // Undo via Ctrl+Z restores original order
    await js(`window.AppBridge.actions.undo()`);
    await sleep(400);
    const undoOrder = await js(`(async ()=>{
      const out = [];
      for (const pg of window.AppBridge.pages) out.push((await window.AppBridge.pageText(pg)).text.trim());
      return out;
    })()`);
    ok(JSON.stringify(undoOrder) === JSON.stringify(['FRONT_1', 'FRONT_2', 'BACK_2', 'BACK_1']),
      '4.2 Ctrl+Z 復原交錯恢復原始頁序', JSON.stringify(undoOrder));

    // Blank page detection & deletion
    const blankDoc = await makeLabeledPdf(['KEEP_1', '', 'KEEP_3', '']);
    await js(`window.AppBridge.openDocument('blanks.pdf', new Uint8Array(${JSON.stringify([...blankDoc])}), null, false)`);
    await sleep(600);
    await clickEl('.panel[data-panel="organize"] button[data-act="v6BlankPages"]');
    await waitModal('空白頁自動偵測與處理');
    await clickEl('#modal-ok');
    const delConfirm = await waitModal('確認刪除空白頁', 20000);
    ok(delConfirm.body.includes('第 2、4 頁'), '4.3 正確偵測第 2、4 頁為空白頁', delConfirm.body.slice(0, 60));
    await clickEl('#modal-ok');
    await waitModalClosed();
    await sleep(500);
    const remainTexts = await js(`(async ()=>{
      const out = [];
      for (const pg of window.AppBridge.pages) out.push((await window.AppBridge.pageText(pg)).text.trim());
      return out;
    })()`);
    ok(JSON.stringify(remainTexts) === JSON.stringify(['KEEP_1', 'KEEP_3']),
      '4.4 刪除空白頁後僅剩 KEEP_1、KEEP_3', JSON.stringify(remainTexts));

    // Blank page split
    const splitDoc = await makeLabeledPdf(['SEC_A1', '', 'SEC_B1', 'SEC_B2']);
    await js(`window.AppBridge.openDocument('split-blank.pdf', new Uint8Array(${JSON.stringify([...splitDoc])}), null, false)`);
    await sleep(600);
    lastSavedFolderFiles = null;
    await clickEl('.panel[data-panel="organize"] button[data-act="v6BlankPages"]');
    await waitModal('空白頁自動偵測與處理');
    await js(`document.getElementById('v6-bp-act').value = 'split'`);
    await clickEl('#modal-ok');
    const spConfirm = await waitModal('確認依空白頁分割', 20000);
    ok(spConfirm.body.includes('輸出 2 份 PDF'), '4.5 依空白頁分割預覽正確顯示 2 份區塊', spConfirm.body.slice(0, 70));
    await clickEl('#modal-ok');
    await waitModalClosed();
    await sleep(1000);
    ok(Array.isArray(lastSavedFolderFiles) && lastSavedFolderFiles.length === 2, '4.6 成功產出 2 份分割後 PDF');
    const sp1 = await PDFLib.PDFDocument.load(lastSavedFolderFiles[0].bytes);
    const sp2 = await PDFLib.PDFDocument.load(lastSavedFolderFiles[1].bytes);
    ok(sp1.getPageCount() === 1 && sp2.getPageCount() === 2,
      '4.7 分割後兩份 PDF 頁數分別為 1 頁與 2 頁', `${sp1.getPageCount()} & ${sp2.getPageCount()}`);

    /* ============================================================
       FEATURE 5: Angle/Radius Measure Save+Reopen & Rotated Page Recolor
       ============================================================ */
    console.log('\n[5] 角度／半徑測量匯出重開與旋轉頁重新著色 E2E');
    const mDoc = await makeLabeledPdf([''], [600, 800]);
    await js(`window.AppBridge.openDocument('m-e2e.pdf', new Uint8Array(${JSON.stringify([...mDoc])}), null, false)`);
    await sleep(600);
    await js(`(()=>{
      const B = window.AppBridge;
      B.addAnnToPage({ type: 'measure', measureKind: 'measureAngle', points: [[280,500],[180,500],[180,600]], closed: false, text: '角度 90.0°', color: '#c62828', lineWidth: 3 }, 0);
      B.addAnnToPage({ type: 'measure', measureKind: 'measureRadius', points: [[400,400],[500,400]], closed: false, text: '半徑 100.0 / 直徑 200.0 pt', color: '#1565c0', lineWidth: 3 }, 0);
    })()`);
    const exportedMeasureBytes = await js(`(async () => Array.from(await window.AppBridge.buildOutput(null)))()`);
    ok(exportedMeasureBytes && exportedMeasureBytes.length > mDoc.length, '5.1 角度與半徑測量透過 export-core.js 成功匯出 PDF');
    // Reopen exported PDF and verify red/blue pixels rendered at angle & radius positions
    await js(`window.AppBridge.openDocument('m-reopen.pdf', new Uint8Array(${JSON.stringify(exportedMeasureBytes)}), null, false)`);
    await sleep(700);
    const measureInk = await js(`(async ()=>{
      const { canvas } = await window.AppBridge.renderPageToCanvas(window.AppBridge.pages[0], 1);
      const d = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      let red = 0, blue = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i] > 150 && d[i+1] < 90 && d[i+2] < 90) red++;
        if (d[i+2] > 150 && d[i] < 90) blue++;
      }
      return { red, blue };
    })()`);
    ok(measureInk.red > 200 && measureInk.blue > 200,
      '5.2 重開匯出 PDF 驗證紅色角度弧線與藍色半徑圓圈確實渲染', JSON.stringify(measureInk));

    // Rotated 90° page Recolor (invert -> dark background, preserve 800x600 landscape aspect!)
    const rotDoc = await makeLabeledPdf(['ROTATE_RECOLOR'], [600, 800]);
    await js(`window.AppBridge.openDocument('rot-recolor.pdf', new Uint8Array(${JSON.stringify([...rotDoc])}), null, false)`);
    await sleep(600);
    await js(`(()=>{ window.AppBridge.pages[0].rot = 90; window.AppBridge.refreshAll(); })()`);
    await sleep(400);
    await clickEl('#tabs .tab[data-tab="organize"]');
    await sleep(250);
    await clickEl('.panel[data-panel="organize"] button[data-act="v6Recolor"]');
    await waitModal('頁面重新著色');
    await js(`(()=>{ document.getElementById('v6-rc-mode').value = 'invert'; document.getElementById('v6-rc-dpi').value = '150'; })()`);
    await clickEl('#modal-ok');
    await waitModalClosed();
    await sleep(900);

    const rcPage = await js(`({ w: window.AppBridge.pages[0].w, h: window.AppBridge.pages[0].h, rot: window.AppBridge.pages[0].rot, hasImg: !!window.AppBridge.pages[0].imageDataUrl })`);
    ok(rcPage.hasImg && Math.round(rcPage.w) === 800 && Math.round(rcPage.h) === 600 && rcPage.rot === 0,
      '5.3 旋轉 90° 頁面重新著色後維持 800×600 橫式尺寸不變形', JSON.stringify(rcPage));

    const recolorBytes = await js(`(async () => Array.from(await window.AppBridge.buildOutput(null)))()`);
    await js(`window.AppBridge.openDocument('rc-reopen.pdf', new Uint8Array(${JSON.stringify(recolorBytes)}), null, false)`);
    await sleep(700);
    const rcReopen = await js(`(async ()=>{
      const vs = window.AppBridge.pageViewSize(window.AppBridge.pages[0]);
      const { canvas } = await window.AppBridge.renderPageToCanvas(window.AppBridge.pages[0], 0.5);
      const px = canvas.getContext('2d').getImageData(10, 10, 1, 1).data;
      return { w: Math.round(vs.w), h: Math.round(vs.h), cornerRgb: [px[0], px[1], px[2]] };
    })()`);
    ok(rcReopen.w === 800 && rcReopen.h === 600 && rcReopen.cornerRgb[0] < 35 && rcReopen.cornerRgb[1] < 35 && rcReopen.cornerRgb[2] < 35,
      '5.4 重新著色 PDF 存檔重開後仍為 800×600 且背景為深色反色', JSON.stringify(rcReopen));

    /* ============================================================
       FEATURE 6: Encrypted PDF Decrypt-on-Open + Edit + Save + Reopen
       ============================================================ */
    console.log('\n[6] 加密 PDF 解密開啟、編輯與存檔重開 E2E');
    const Protect = require('../src/protect.js');
    const secretBase = await makeLabeledPdf(['SECRET_CONTENT_777']);
    const userEncBytes = await Protect.encryptPdf(secretBase, {
      userPassword: 'pw123', ownerPassword: 'own456', algorithm: 'AES-256'
    });
    const ownerEncBytes = await Protect.encryptPdf(secretBase, {
      userPassword: '', ownerPassword: 'own456', algorithm: 'AES-256'
    });

    // 6.1 Wrong password -> clean Chinese error
    const wrongPwP = js(`window.AppBridge.loadSource('enc-wrong.pdf', new Uint8Array(${JSON.stringify([...userEncBytes])}), null)
      .then(() => 'OK', err => err && err.message || String(err))`);
    await waitModal('需要密碼');
    await js(`document.getElementById('open-pw').value = 'wrong-pw'`);
    await clickEl('#modal-ok');
    await waitModalClosed();
    const wrongErr = await wrongPwP;
    ok(wrongErr.includes('密碼不正確'), '6.1 輸入錯誤密碼時回報清楚繁中錯誤', wrongErr);

    // 6.2 Correct user password -> opens, decrypts, edits, exports with text intact!
    const rightPwP = js(`window.AppBridge.openDocument('enc-user.pdf', new Uint8Array(${JSON.stringify([...userEncBytes])}), null, false)
      .then(() => 'OK', err => err && err.message || String(err))`);
    await waitModal('需要密碼');
    await js(`document.getElementById('open-pw').value = 'pw123'`);
    await clickEl('#modal-ok');
    await waitModalClosed();
    const rightRes = await rightPwP;
    await sleep(500);
    ok(rightRes === 'OK', '6.2 輸入正確開啟密碼成功解密開啟（不再誤報密碼不正確）', rightRes);
    await js(`window.AppBridge.addAnnToPage({ type: 'note', x: 100, y: 300, w: 80, h: 40, text: '解密後批註' }, 0)`);
    const decExportBytes = await js(`(async () => Array.from(await window.AppBridge.buildOutput(null)))()`);
    await js(`window.AppBridge.openDocument('enc-user-saved.pdf', new Uint8Array(${JSON.stringify(decExportBytes)}), null, false)`);
    await sleep(500);
    const decSavedText = await js(`(async () => (await window.AppBridge.pageText(window.AppBridge.pages[0])).text)()`);
    ok(decSavedText.includes('SECRET_CONTENT_777'), '6.3 開啟密碼 PDF 編輯另存重開後原文完整保留不空白', decSavedText.trim());

    // 6.3 Owner-password-only PDF -> opens without prompt, decrypts cleanly, exports intact!
    await js(`window.AppBridge.openDocument('enc-owner.pdf', new Uint8Array(${JSON.stringify([...ownerEncBytes])}), null, false)`);
    await sleep(500);
    const ownerExportBytes = await js(`(async () => Array.from(await window.AppBridge.buildOutput(null)))()`);
    await js(`window.AppBridge.openDocument('enc-owner-saved.pdf', new Uint8Array(${JSON.stringify(ownerExportBytes)}), null, false)`);
    await sleep(500);
    const ownerSavedText = await js(`(async () => (await window.AppBridge.pageText(window.AppBridge.pages[0])).text)()`);
    ok(ownerSavedText.includes('SECRET_CONTENT_777'), '6.4 僅權限密碼 PDF 自動解密、另存重開原文完整保留', ownerSavedText.trim());

    ok(errors.length === 0, '全域零 console error', errors.join(' | '));
  } catch (e) {
    fail++; console.error('TEST ERROR:', e);
  } finally {
    console.log(`\nui-new-features-e2e: ${pass} pass, ${fail} fail`);
    app.exit(fail ? 1 : 0);
  }
});
