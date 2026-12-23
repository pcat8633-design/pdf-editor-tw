/* UI 縮放往返迴歸測試（wang 真 Windows v6 回報：Ctrl+滾輪放大再縮小，頁面被切掉）
   序列：9 頁 A4 橫向表格文件、縮圖窗格開、編輯文字工具，滑鼠在中央/表格區/
   右邊緣/下邊緣，Ctrl+滾輪連續放大到 ~400% 再連續縮小回 ~95%，量測頁面
   四邊相對可視區偏移、留白補償殘留、transform 殘留；另測 +/- 按鈕、
   百分比下拉、符合寬度/頁面、縮圖開關、連續捲動模式縮放。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-zoom-roundtrip-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const L = require('@cantoo/pdf-lib');

const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();
if (process.env.UI_DPR) app.commandLine.appendSwitch('force-device-scale-factor', process.env.UI_DPR);

const FIXTURE = '/tmp/zoom-fixture.pdf';
async function makeFixture() {
  const doc = await L.PDFDocument.create();
  for (let p = 0; p < 9; p++) {
    const page = doc.addPage([842, 595]); // A4 橫向（無人機清單類表格）
    page.drawText('Drone List Page ' + (p + 1), { x: 40, y: 545, size: 18 });
    for (let r = 0; r < 12; r++) {
      page.drawRectangle({ x: 40, y: 500 - r * 34, width: 762, height: 30,
        borderColor: L.rgb(0.4, 0.4, 0.4), borderWidth: 0.7 });
      page.drawText('Model X' + r + '  SN 00' + r + '  status ok', { x: 52, y: 510 - r * 34, size: 11 });
    }
  }
  fs.writeFileSync(FIXTURE, await doc.save());
}

let store = {};
ipcMain.handle('read-file-path', async (_e, p) => fs.existsSync(p)
  ? { name: path.basename(p), path: p, bytes: new Uint8Array(fs.readFileSync(p)) } : null);
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))));
ipcMain.handle('clipboard-write-text', async () => true);
ipcMain.handle('clipboard-write-image', async () => true);
ipcMain.handle('pending-open', async () => null);
ipcMain.handle('app-version', async () => '9.0.0-test');
ipcMain.handle('save-file', async (_e, bytes, name) => '/tmp/' + name);
ipcMain.handle('save-pdf', async (_e, bytes, name) => '/tmp/' + name);
ipcMain.handle('email-document', async () => '/tmp/x.pdf');
ipcMain.handle('rust-engine', async () => null);
for (const ch of ['open-pdf', 'open-files', 'open-external', 'encrypt-pdf', 'sign-pdf',
  'clipboard-read', 'office-to-pdf', 'scanner-list', 'scanner-scan', 'verify-signatures',
  'tsa-request', 'open-app-folder', 'watch-folder-start', 'watch-folder-stop',
  'check-update', 'print-pdf', 'open-image', 'choose-folder', 'save-to-folder',
  'save-overwrite', 'ocr-start', 'ocr-cancel', 'ocr-recognize', 'url-to-pdf', 'html-to-pdf']) {
  ipcMain.handle(ch, async () => null);
}

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : ''));
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

app.whenReady().then(async () => {
  await makeFixture();
  const win = new BrowserWindow({
    width: 1600, height: 950, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  const consoleErrors = [];
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 3) consoleErrors.push(message);
  });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  const wc = win.webContents;
  const js = s => wc.executeJavaScript(s);
  async function waitFor(expr, timeout) {
    const t0 = Date.now();
    while (Date.now() - t0 < (timeout || 8000)) {
      try { if (await js(expr)) return true; } catch (e) { /* retry */ }
      await sleep(120);
    }
    return false;
  }
  check('app 載入', await waitFor('!!window.AppBridge'));
  await js(`(async () => { const f = await window.api.readFilePath(${JSON.stringify(FIXTURE)});
    await window.AppBridge.openDocument(f.name, f.bytes, f.path, false); })()`);
  check('9 頁文件開啟', await waitFor('window.AppBridge.pages.length === 9'));
  await sleep(600);

  const measure = () => js(`(() => {
    const wrap = document.querySelector('#viewer-wrap');
    const holder = document.querySelector('#page-holder');
    const viewer = document.querySelector('#viewer');
    const wr = wrap.getBoundingClientRect(), hr = holder.getBoundingClientRect();
    return {
      scale: window.AppBridge.scale,
      wrap: { left: wr.left, top: wr.top, right: wr.right, bottom: wr.bottom,
              clientW: wrap.clientWidth, clientH: wrap.clientHeight,
              scrollL: wrap.scrollLeft, scrollT: wrap.scrollTop,
              scrollW: wrap.scrollWidth, scrollH: wrap.scrollHeight },
      page: { left: hr.left, top: hr.top, right: hr.right, bottom: hr.bottom,
              w: hr.width, h: hr.height },
      padL: viewer.style.paddingLeft, padT: viewer.style.paddingTop,
      transform: holder.style.transform,
      label: document.querySelector('#zoom-label').textContent
    };
  })()`);
  const fmt = m => 'scale=' + m.scale.toFixed(3) + ' label=' + m.label +
    ' pageL=' + Math.round(m.page.left - m.wrap.left) +
    ' pageR_gap=' + Math.round(m.wrap.right - m.page.right) +
    ' pageT=' + Math.round(m.page.top - m.wrap.top) +
    ' pageB_gap=' + Math.round(m.wrap.bottom - m.page.bottom) +
    ' pageW=' + Math.round(m.page.w) + ' clientW=' + m.wrap.clientW +
    ' scroll=' + Math.round(m.wrap.scrollL) + ',' + Math.round(m.wrap.scrollT) +
    ' pad=' + (m.padL || '-') + '/' + (m.padT || '-') +
    ' tf=' + (m.transform || 'none');

  // 縮圖窗格開啟 + 編輯文字工具（比照 wang 截圖狀態）
  await js(`(() => { const b = document.querySelector('[data-pane="thumbs"], #rail-thumbs, [data-act="paneThumbs"]');
    if (b) b.click(); })()`);
  await js(`window.AppBridge.setTool ? window.AppBridge.setTool('edittext') :
    document.querySelector('[data-tool="edittext"]').click()`);
  await sleep(300);

  // 設到 95% 起點
  await js('window.AppBridge.setScale(0.95)');
  await sleep(700);
  let m0 = await measure();
  console.log('起點95% ' + fmt(m0));

  async function ctrlWheel(x, y, ticks, dir) {
    for (let i = 0; i < ticks; i++) {
      wc.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y) });
      wc.sendInputEvent({ type: 'mouseWheel', x: Math.round(x), y: Math.round(y),
        deltaY: -dir * 100, modifiers: ['control'] });
      await sleep(35);
    }
    await sleep(650); // commit 120ms + 重渲染
  }

  const spots = [
    ['中央', m => [m.wrap.left + m.wrap.clientW / 2, m.wrap.top + m.wrap.clientH / 2]],
    ['表格區', m => [m.page.left + m.page.w * 0.3, m.page.top + m.page.h * 0.35]],
    ['右邊緣', m => [Math.min(m.page.right - 8, m.wrap.right - 30), m.wrap.top + m.wrap.clientH / 2]],
    ['下邊緣', m => [m.wrap.left + m.wrap.clientW / 2, Math.min(m.page.bottom - 8, m.wrap.bottom - 30)]]
  ];
  for (const [name, at] of spots) {
    await js('window.AppBridge.setScale(0.95)');
    await sleep(600);
    // 先捲到頂/左，模擬剛開啟狀態
    await js(`(() => { const w = document.querySelector('#viewer-wrap');
      w.scrollLeft = 0; w.scrollTop = 0; })()`);
    await sleep(200);
    const mStart = await measure();
    const [x, y] = at(mStart);
    await ctrlWheel(x, y, 14, -1); // 放大 ~0.95*exp(14*0.11)=~4.4
    const mIn = await measure();
    console.log(name + ' 放大後 ' + fmt(mIn));
    await ctrlWheel(x, y, 14, 1); // 縮回
    const mOut = await measure();
    console.log(name + ' 縮回後 ' + fmt(mOut));
    const fitsW = mOut.page.w + 44 <= mOut.wrap.clientW;
    const cutR = mOut.page.right > mOut.wrap.right + 1 && fitsW;
    const cutL = mOut.page.left < mOut.wrap.left - 1 && fitsW;
    const leftGap = mOut.page.left - mOut.wrap.left;
    const rightGap = mOut.wrap.right - mOut.page.right;
    check(name + ' Ctrl+滾輪往返後頁面完整可見不被切',
      !cutR && !cutL && Math.abs(mOut.scale - 0.95) < 0.03,
      fmt(mOut));
    check(name + ' 縮回後置中（左右間距差<=16px，含捲軸寬）',
      !fitsW || Math.abs(leftGap - rightGap) <= 16,
      'leftGap=' + Math.round(leftGap) + ' rightGap=' + Math.round(rightGap));
    check(name + ' 無 transform/留白殘留',
      !mOut.transform && (!mOut.padL || mOut.padL === '22px') && (!mOut.padT || mOut.padT === '22px'),
      'pad=' + mOut.padL + '/' + mOut.padT + ' tf=' + mOut.transform);
  }

  // 多輪往返（放大縮小交替 3 輪，滑鼠位置每輪不同）
  await js('window.AppBridge.setScale(0.95)'); await sleep(600);
  for (let round = 0; round < 3; round++) {
    const m = await measure();
    const x = m.wrap.left + m.wrap.clientW * (0.3 + round * 0.2);
    const y = m.wrap.top + m.wrap.clientH * (0.35 + round * 0.15);
    await ctrlWheel(x, y, 10, -1);
    await ctrlWheel(x + 60, y + 40, 10, 1);
  }
  const mRounds = await measure();
  console.log('三輪往返後 ' + fmt(mRounds));
  check('三輪往返後頁面完整可見置中',
    mRounds.page.right <= mRounds.wrap.right + 1 &&
    Math.abs((mRounds.page.left - mRounds.wrap.left) - (mRounds.wrap.right - mRounds.page.right)) <= 16,
    fmt(mRounds));

  // +/- 按鈕往返
  for (let i = 0; i < 5; i++) { await js(`document.querySelector('#pz-in')?.click() ||
    document.querySelector('[data-act="zoomIn"]').click()`); await sleep(350); }
  for (let i = 0; i < 5; i++) { await js(`document.querySelector('#pz-out')?.click() ||
    document.querySelector('[data-act="zoomOut"]').click()`); await sleep(350); }
  const mBtn = await measure();
  console.log('按鈕往返後 ' + fmt(mBtn));
  check('+/- 按鈕往返後頁面完整可見', mBtn.page.right <= mBtn.wrap.right + 1, fmt(mBtn));

  // 符合寬度 / 符合頁面
  await js(`document.querySelector('[data-act="fitW"]').click()`);
  await sleep(700);
  const mFitW = await measure();
  console.log('符合寬度 ' + fmt(mFitW));
  check('符合寬度頁面不被切', mFitW.page.right <= mFitW.wrap.right + 1 &&
    mFitW.page.left >= mFitW.wrap.left - 1, fmt(mFitW));
  await js(`document.querySelector('[data-act="fitP"]').click()`);
  await sleep(700);
  const mFitP = await measure();
  console.log('符合頁面 ' + fmt(mFitP));
  check('符合頁面整頁可見', mFitP.page.right <= mFitP.wrap.right + 1 &&
    mFitP.page.bottom <= mFitP.wrap.bottom + 1 &&
    mFitP.page.left >= mFitP.wrap.left - 1 && mFitP.page.top >= mFitP.wrap.top - 1, fmt(mFitP));

  // 放大後直接符合寬度（殘留清除）
  const mPre = await measure();
  await ctrlWheel(mPre.wrap.left + mPre.wrap.clientW * 0.8, mPre.wrap.top + 200, 12, -1);
  await js(`document.querySelector('[data-act="fitW"]').click()`);
  await sleep(700);
  const mFit2 = await measure();
  console.log('放大後符合寬度 ' + fmt(mFit2));
  check('放大後符合寬度無殘留裁切', mFit2.page.right <= mFit2.wrap.right + 1 &&
    !mFit2.transform, fmt(mFit2));

  // 座標讀數：滑鼠移到頁面已知點，狀態列 pt 讀數應正確
  await js('window.AppBridge.setScale(0.95)'); await sleep(600);
  const mC = await measure();
  const cx = mC.page.left + 100 * 0.95, cy = mC.page.top + 80 * 0.95; // 頁面座標 (100, 515)pt
  wc.sendInputEvent({ type: 'mouseMove', x: Math.round(cx), y: Math.round(cy) });
  await sleep(300);
  const coord = await js(`document.querySelector('#tool-label')?.textContent || ''`);
  console.log('座標讀數: ' + coord);
  check('座標讀數約 100,515pt', /9[0-9]|10[0-9]/.test(coord) && /5[0-2][0-9]/.test(coord), coord);

  check('console 無錯誤', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
  const passed = results.filter(r => r.ok).length;
  console.log('ui-zoom-roundtrip-test: ' + passed + '/' + results.length + ' passed');
  app.exit(passed === results.length ? 0 : 1);
}).catch(e => { console.error(e); app.exit(2); });
