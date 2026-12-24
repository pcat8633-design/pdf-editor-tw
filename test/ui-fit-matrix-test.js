/* #11 解析度/DPI 矩陣：fit-width 依工作區實際寬（非 window 寬），
   連續模式窗格開關/視窗 resize 後頁面完整可見；ribbon 溢出可達。
   環境：UI_W=1366 UI_DPR=1.5 xvfb-run -a npx electron --no-sandbox test/ui-fit-matrix-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const L = require('@cantoo/pdf-lib');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();
const W = parseInt(process.env.UI_W || '1366', 10);
const DPR = process.env.UI_DPR || '1.5';
app.commandLine.appendSwitch('force-device-scale-factor', DPR);

let store = {};
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('pending-open', async () => null);
ipcMain.handle('app-version', async () => 'test');
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))));
ipcMain.handle('read-file-path', async () => null);
for (const ch of ['open-pdf','open-files','save-file','save-pdf','clipboard-read','clipboard-write-text',
  'clipboard-write-image','rust-engine','llm-chat','llm-test','open-external','print-pdf',
  'choose-folder','save-to-folder','save-overwrite','email-document','open-image'])
  ipcMain.handle(ch, async () => null);

const results = [];
function check(name, ok, detail) {
  results.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : ''));
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

app.whenReady().then(async () => {
  const doc = await L.PDFDocument.create();
  for (let i = 0; i < 5; i++) {
    const p = doc.addPage([612, 792]);
    p.drawRectangle({ x: 2, y: 2, width: 608, height: 788, borderColor: L.rgb(0, 0, 0), borderWidth: 3 });
    p.drawText('LEFT page ' + (i + 1), { x: 12, y: 752, size: 16 });
    p.drawText('RIGHT-EDGE', { x: 492, y: 752, size: 16 });
  }
  const bytes = await doc.save();
  const win = new BrowserWindow({ width: W, height: 800, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true, nodeIntegration: false } });
  const errors = [];
  win.webContents.on('console-message', (_e, lv, m) => { if (lv >= 3) errors.push(m); });
  const wc = win.webContents;
  const js = s => wc.executeJavaScript(s);
  async function waitFor(expr, ms) {
    const t0 = Date.now();
    while (Date.now() - t0 < (ms || 10000)) {
      try { if (await js(expr)) return true; } catch (e) { /* retry */ }
      await sleep(80);
    }
    return false;
  }
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  await waitFor(`!!window.AppBridge`);
  await js(`window.__fixture = new Uint8Array(${JSON.stringify(Array.from(bytes))})`);
  await js(`window.AppBridge.openDocument('matrix.pdf', window.__fixture, null, false)`);
  await waitFor(`window.AppBridge.pages.length === 5`);
  await sleep(600);

  const measure = () => js(`(() => {
    const wrap = document.querySelector('#viewer-wrap');
    const wr = wrap.getBoundingClientRect();
    const holder = document.querySelector('#scroll-view .scroll-page') ||
                   document.querySelector('#page-holder');
    const hr = holder ? holder.getBoundingClientRect() : null;
    const panel = document.querySelector('.panel.active');
    return {
      innerW: window.innerWidth, dpr: window.devicePixelRatio,
      wrapW: wrap.clientWidth, wrapLeft: wr.left, wrapRight: wr.right,
      holderW: hr ? hr.width : 0, holderLeft: hr ? hr.left : 0, holderRight: hr ? hr.right : 0,
      fitMode: window.AppBridge.fitMode,
      panelScrollW: panel ? panel.scrollWidth : 0, panelClientW: panel ? panel.clientWidth : 0,
      moreHidden: document.querySelector('#ribbon-more') ? document.querySelector('#ribbon-more').hidden : null
    };
  })()`);

  // 單頁 fit-width
  await js(`window.AppBridge.fitW()`);
  await sleep(500);
  let m = await measure();
  check(`[${W}@${DPR}] 單頁 fit 完整`, m.holderW <= m.wrapW - 20 && m.holderLeft >= m.wrapLeft - 1 && m.holderRight <= m.wrapRight + 1,
    `holder ${Math.round(m.holderW)} wrap ${m.wrapW} dpr ${m.dpr}`);

  // 開縮圖窗格後自動重算
  await js(`document.querySelector('[data-pane="thumbs"]')?.click()`);
  await sleep(700);
  m = await measure();
  check(`[${W}@${DPR}] 縮圖開 fit 完整`, m.holderW <= m.wrapW - 20 && m.holderRight <= m.wrapRight + 1,
    `holder ${Math.round(m.holderW)} wrap ${m.wrapW} fitMode ${m.fitMode}`);

  // 連續模式
  await js(`document.querySelector('[data-act="v3Scroll"]').click()`);
  await sleep(900);
  m = await measure();
  check(`[${W}@${DPR}] 連續 fit 完整`, m.holderW <= m.wrapW - 20 && m.holderLeft >= m.wrapLeft - 1 && m.holderRight <= m.wrapRight + 1,
    `holder ${Math.round(m.holderW)} wrap ${m.wrapW} fitMode ${m.fitMode}`);

  // 連續模式下縮小視窗（模擬解析度/縮放改變）應自動重算
  win.setSize(Math.max(900, Math.round(W * 0.72)), 800);
  await sleep(900);
  m = await measure();
  check(`[${W}@${DPR}] 連續 resize 後 fit 完整`, m.holderW <= m.wrapW - 20 && m.holderRight <= m.wrapRight + 1,
    `holder ${Math.round(m.holderW)} wrap ${m.wrapW} inner ${m.innerW}`);

  // ribbon 溢出：更多按鈕或無溢出，且最後按鈕可捲到
  await js(`document.querySelector('[data-tab="home"]').click()`);
  await sleep(400);
  const ribbon = await js(`(() => {
    const p = document.querySelector('.panel.active');
    const overflow = p.scrollWidth > p.clientWidth + 4;
    const more = document.querySelector('#ribbon-more');
    p.scrollLeft = p.scrollWidth;
    const last = p.querySelector('.group:last-child');
    const lr = last.getBoundingClientRect(), pr = p.getBoundingClientRect();
    return { overflow, moreHidden: more ? more.hidden : null,
      lastVisible: lr.right <= pr.right + 30 && lr.left >= pr.left - 30,
      scrollW: p.scrollWidth, clientW: p.clientWidth };
  })()`);
  check(`[${W}@${DPR}] ribbon 所有功能可達`, ribbon.lastVisible && (!ribbon.overflow || ribbon.moreHidden === false || ribbon.scrollW > ribbon.clientW),
    JSON.stringify(ribbon));

  // 回單頁：檢視模式按鈕（狀態列單頁/雙頁/連續）存在且可切換
  await js(`document.querySelector('#sb-single')?.click()`);
  await sleep(800);
  const btns = await js(`(() => ({
    single: !!document.querySelector('#sb-single'),
    two: !!document.querySelector('#sb-two'),
    scroll: !!document.querySelector('#sb-scroll'),
    viewSingle: !!document.querySelector('#btn-singlepage'),
    scrollView: !!document.querySelector('#scroll-view'),
    singleActive: document.querySelector('#sb-single')?.classList.contains('active')
  }))()`);
  check(`[${W}@${DPR}] 狀態列單頁/雙頁/連續按鈕`, btns.single && btns.two && btns.scroll && btns.viewSingle && !btns.scrollView && btns.singleActive,
    JSON.stringify(btns));
  await js(`document.querySelector('#sb-two').click()`);
  await sleep(800);
  let vm = await js(`window.AppBridge.viewMode + ':' + document.querySelector('#sb-two').classList.contains('active')`);
  check(`[${W}@${DPR}] 雙頁切換`, vm === 'two:true', vm);
  await js(`document.querySelector('#sb-single').click()`);
  await sleep(800);

  // 連續模式點縮圖跳頁
  await js(`document.querySelector('#sb-scroll').click()`);
  await sleep(900);
  await js(`document.querySelectorAll('.thumb')[3]?.click()`);
  await sleep(700);
  const jump = await js(`(() => { const sv = document.querySelector('#scroll-view');
    return { cur: window.AppBridge.current, top: sv ? sv.scrollTop : -1,
      active: document.querySelector('#sb-scroll').classList.contains('active') }; })()`);
  check(`[${W}@${DPR}] 連續模式點縮圖跳頁`, jump.cur === 3 && jump.top > 100 && jump.active, JSON.stringify(jump));
  await js(`document.querySelector('#sb-single').click()`);
  await sleep(800);

  // DPR 內容裁切回歸：右邊框墨跡必須在 canvas 右緣內（雙重 DPR 會被裁掉）
  await js(`window.AppBridge.fitW()`);
  await sleep(900);
  const ink = await js(`(() => {
    const c = document.querySelector('#page-canvas');
    const ctx = c.getContext('2d');
    const x0 = Math.floor(c.width * 0.985);
    const d = ctx.getImageData(x0, Math.floor(c.height*0.3), c.width-x0, Math.floor(c.height*0.4)).data;
    let dark = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] < 80 && d[i+1] < 80 && d[i+2] < 80) dark++;
    return { w: c.width, h: c.height, dark, dpr: window.devicePixelRatio };
  })()`);
  check(`[${W}@${DPR}] 頁面右緣內容未裁切`, ink.dark > 20, JSON.stringify(ink));

  check('console error 0', errors.length === 0, errors.join(' | ').slice(0, 200));
  const pass = results.filter(Boolean).length;
  console.log(`\n矩陣 ${W}@${DPR}：${pass}/${results.length} 通過`);
  app.exit(pass === results.length ? 0 : 1);
}).catch(err => { console.error(err); app.exit(1); });
