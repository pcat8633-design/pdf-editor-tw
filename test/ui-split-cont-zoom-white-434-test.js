/* #434 UI：分割連續快速 Ctrl+滾輪縮放，過程中不得短暫全白、停住後四角完整。
   真因：每次縮放整批重建 holder（舊畫面被丟、舊渲染取消不到排隊），新 canvas
   從白底開始渲染，快速連續縮放時偶爾全白數秒才恢復（最終不裁切）。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-split-cont-zoom-white-434-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs'); const path = require('path');
const L = require('@cantoo/pdf-lib');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox'); app.disableHardwareAcceleration();
const FIXTURE = '/tmp/split-cont-white-434.pdf';
async function makeFixture() {
  const doc = await L.PDFDocument.create();
  for (let p = 0; p < 4; p++) {
    const page = doc.addPage([1191, 842]); // A3 橫向 CAD 圖面尺寸
    for (let i = 0; i < 900; i++) { // 密集線條讓渲染夠慢，白閃才會發生
      page.drawLine({ start: { x: 30 + (i % 60) * 19, y: 30 + Math.floor(i / 60) * 52 },
        end: { x: 30 + (i % 60) * 19 + 14, y: 30 + Math.floor(i / 60) * 52 + 40 },
        thickness: 0.6, color: L.rgb(0.5, 0.5, 0.5) });
    }
    const sq = (x, y, c) => page.drawRectangle({ x, y, width: 60, height: 60, color: c });
    sq(20, 762, L.rgb(1, 0, 0)); sq(1111, 762, L.rgb(0, 0.7, 0));
    sq(20, 20, L.rgb(0, 0, 1)); sq(1111, 20, L.rgb(0, 0, 0));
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
ipcMain.handle('pending-open', async () => null);
ipcMain.handle('app-version', async () => 'test');
for (const ch of ['open-pdf','open-files','open-external','encrypt-pdf','sign-pdf','clipboard-read',
  'clipboard-write-text','clipboard-write-image','office-to-pdf','scanner-list','scanner-scan',
  'verify-signatures','tsa-request','open-app-folder','watch-folder-start','watch-folder-stop',
  'check-update','print-pdf','open-image','choose-folder','save-to-folder','save-overwrite',
  'save-file','save-pdf','email-document','rust-engine','ocr-start','ocr-cancel',
  'ocr-recognize','url-to-pdf','html-to-pdf']) ipcMain.handle(ch, async () => null);
const results = [];
const check = (name, ok, detail) => { results.push(ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
app.whenReady().then(async () => {
  await makeFixture();
  const win = new BrowserWindow({ width: 1500, height: 950, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'),
      contextIsolation: true, nodeIntegration: false } });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  const wc = win.webContents; const js = s => wc.executeJavaScript(s);
  const errors = [];
  wc.on('console-message', (_e, level, msg) => { if (level >= 3) errors.push(msg); });
  for (let i = 0; i < 60 && !(await js('!!window.AppBridge').catch(() => false)); i++) await sleep(150);
  await js(`(async () => { const f = await window.api.readFilePath(${JSON.stringify(FIXTURE)});
    await window.AppBridge.openDocument(f.name, f.bytes, f.path, false); })()`);
  await sleep(1200);
  // 真實滑鼠：點狀態列「分割」，再點分割區「連續瀏覽」
  const click = async (sel) => {
    const pt = await js(`(() => { const el = document.querySelector(${JSON.stringify(sel)});
      if (!el) return null; const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
    if (!pt) throw new Error('找不到 ' + sel);
    wc.sendInputEvent({ type: 'mouseMove', x: pt.x, y: pt.y }); await sleep(60);
    wc.sendInputEvent({ type: 'mouseDown', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
    await sleep(50);
    wc.sendInputEvent({ type: 'mouseUp', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
    await sleep(700);
  };
  await click('#sb-split');
  await click('#split-cont-btn');
  const mode = await js(`({ mode: window.AppBridge.viewMode, cont: window.AppBridge.splitContinuous,
    main: document.querySelectorAll('#split-main-cont .split-cont-page').length,
    side: document.querySelectorAll('#split-side-cont .split-cont-page').length })`);
  check('進入分割＋連續（兩區各 4 頁）', mode.mode === 'split' && mode.cont &&
    mode.main === 4 && mode.side === 4, JSON.stringify(mode));
  // 等第一輪渲染完成（可見頁四角有色）
  const probe = `(() => {
    const out = [];
    document.querySelectorAll('.split-cont-page').forEach(h => {
      const r = h.getBoundingClientRect();
      const box = h.closest('.split-cont').getBoundingClientRect();
      const visH = Math.min(r.bottom, box.bottom) - Math.max(r.top, box.top);
      const visW = Math.min(r.right, box.right) - Math.max(r.left, box.left);
      if (visH < 60 || visW < 60) return; // 只驗真的看得到的頁（被容器裁掉的不算）
      const c = h.querySelector('canvas.page');
      if (!c.width || !c.height) { out.push({ idx: h.dataset.idx, white: true, empty: true }); return; }
      const ctx = c.getContext('2d');
      const at = (fx, fy) => { const d = ctx.getImageData(
        Math.min(c.width - 1, Math.max(0, Math.round(c.width * fx))),
        Math.min(c.height - 1, Math.max(0, Math.round(c.height * fy))), 1, 1).data;
        return [d[0], d[1], d[2], d[3]]; };
      const tl = at(50/1191, 50/842), tr = at(1141/1191, 50/842);
      const bl = at(50/1191, 792/842), br = at(1141/1191, 792/842);
      const isWhite = p => p[3] < 10 || (p[0] > 245 && p[1] > 245 && p[2] > 245); // 透明/白都算空白
      out.push({ idx: h.dataset.idx, pane: h.dataset.pane, w: c.width,
        white: isWhite(tl) && isWhite(tr) && isWhite(bl) && isWhite(br),
        corners: [tl, tr, bl, br] });
    });
    return out;
  })()`;
  let first = [];
  for (let i = 0; i < 40; i++) {
    first = await js(probe);
    if (first.length && first.every(p => !p.white)) break;
    await sleep(250);
  }
  check('縮放前可見頁已渲染（非全白）', first.length > 0 && first.every(p => !p.white),
    JSON.stringify(first.map(p => p.pane + p.idx + (p.white ? ':白' : ':有色'))));
  // 安裝取樣器：縮放過程中每 16ms 檢查可見頁是否全白
  await js(`(() => {
    window.__whiteSamples = 0; window.__samples = 0; window.__whiteDetail = '';
    const probeFn = ${probe.replace(/^\(\(\) => \{/, '() => {').replace(/\}\)\(\)$/, '}')};
    window.__sampler = setInterval(() => {
      try {
        const pages = probeFn();
        if (!pages.length) return;
        window.__samples++;
        const whites = pages.filter(p => p.white);
        if (whites.length) { window.__whiteSamples++;
          window.__whiteDetail = whites.map(p => p.pane + p.idx).join(','); }
      } catch (e) { /* 取樣失敗不計 */ }
    }, 16);
  })()`);
  // 真實 Ctrl+滾輪：主區中央，12 tick 放大/縮小交替大步、30ms 間隔、不等渲染
  const center = await js(`(() => { const el = document.querySelector('#split-main-cont');
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
  wc.sendInputEvent({ type: 'mouseMove', x: center.x, y: center.y });
  for (let i = 0; i < 12; i++) {
    wc.sendInputEvent({ type: 'mouseWheel', x: center.x, y: center.y,
      deltaX: 0, deltaY: i % 2 === 0 ? -420 : 380, modifiers: ['control'] });
    await sleep(30);
  }
  await sleep(400);
  const during = await js(`({ samples: window.__samples, white: window.__whiteSamples,
    detail: window.__whiteDetail, scale: window.AppBridge.scale })`);
  check('快速縮放過程中可見頁不全白', during.samples > 3 && during.white === 0,
    JSON.stringify(during));
  // 停住等渲染完成：四角完整、最終不裁切
  let last = [];
  for (let i = 0; i < 40; i++) {
    last = await js(probe);
    const okCorners = last.length && last.every(p => {
      const [tl, tr, bl, br] = p.corners;
      return tl[0] > 180 && tl[1] < 90 && tr[1] > 110 && tr[0] < 90 &&
        bl[2] > 180 && bl[0] < 90 && br[0] < 60 && br[1] < 60;
    });
    if (okCorners) break;
    await sleep(250);
  }
  await js('clearInterval(window.__sampler)');
  const finalOk = last.length > 0 && last.every(p => {
    const [tl, tr, bl, br] = p.corners;
    return tl[0] > 180 && tl[1] < 90 && tr[1] > 110 && tr[0] < 90 &&
      bl[2] > 180 && bl[0] < 90 && br[0] < 60 && br[1] < 60 && br[3] > 200;
  });
  check('停住後可見頁四角完整（不裁切、不全白）', finalOk,
    JSON.stringify(last.map(p => p.pane + p.idx + ':' + p.corners.map(c => c.join('/')).join(' '))));
  check('console error 0', errors.length === 0, errors.slice(0, 3).join(' | '));
  const passed = results.filter(Boolean).length;
  console.log('ui-split-cont-zoom-white-434-test: ' + passed + '/' + results.length + ' passed');
  app.exit(passed === results.length ? 0 : 1);
}).catch(e => { console.error(e); app.exit(2); });
