/* #428 UI：大圖面快速連續放大/縮小後，頁面四角必須完整（舊渲染不得蓋新倍率）。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-zoom-race-428-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs'); const path = require('path');
const L = require('@cantoo/pdf-lib');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox'); app.disableHardwareAcceleration();
const FIXTURE = '/tmp/zoom-race-428.pdf';
async function makeFixture() {
  const doc = await L.PDFDocument.create();
  const page = doc.addPage([1191, 842]); // A3 橫向 CAD 圖面尺寸
  for (let i = 0; i < 900; i++) { // 密集線條讓渲染夠慢，競態才會發生
    page.drawLine({ start: { x: 30 + (i % 60) * 19, y: 30 + Math.floor(i / 60) * 52 },
      end: { x: 30 + (i % 60) * 19 + 14, y: 30 + Math.floor(i / 60) * 52 + 40 },
      thickness: 0.6, color: L.rgb(0.5, 0.5, 0.5) });
  }
  const sq = (x, y, c) => page.drawRectangle({ x, y, width: 60, height: 60, color: c });
  sq(20, 762, L.rgb(1, 0, 0)); sq(1111, 762, L.rgb(0, 0.7, 0));
  sq(20, 20, L.rgb(0, 0, 1)); sq(1111, 20, L.rgb(0, 0, 0));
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
  for (let i = 0; i < 60 && !(await js('!!window.AppBridge').catch(() => false)); i++) await sleep(150);
  await js(`(async () => { const f = await window.api.readFilePath(${JSON.stringify(FIXTURE)});
    await window.AppBridge.openDocument(f.name, f.bytes, f.path, false); })()`);
  await sleep(900);
  const corners = () => js(`(() => {
    const c = document.querySelector('#page-canvas');
    const ctx = c.getContext('2d');
    const at = (fx, fy) => { const d = ctx.getImageData(
      Math.min(c.width - 1, Math.round(c.width * fx)),
      Math.min(c.height - 1, Math.round(c.height * fy)), 1, 1).data;
      return [d[0], d[1], d[2]]; };
    return { w: c.width, h: c.height, cssW: c.style.width,
      tl: at(50/1191, 50/842), tr: at(1141/1191, 50/842),
      bl: at(50/1191, 792/842), br: at(1141/1191, 792/842) };
  })()`);
  const isRed = p => p[0] > 180 && p[1] < 90 && p[2] < 90;
  const isGreen = p => p[1] > 110 && p[0] < 90 && p[2] < 90;
  const isBlue = p => p[2] > 180 && p[0] < 90 && p[1] < 90;
  const isBlack = p => p[0] < 60 && p[1] < 60 && p[2] < 60;
  for (const endScale of [0.81, 1.6, 0.5]) {
    // 不等渲染完成就連續改倍率（放大、縮小交替），最後停在 endScale
    await js(`(() => { const B = window.AppBridge;
      for (const s of [3, 0.5, 2.6, 0.7, 2.2, 0.9, 1.8]) B.setScale(s);
      B.setScale(${endScale}); })()`);
    await sleep(1800);
    const c = await corners();
    check('快速縮放停在 ' + Math.round(endScale * 100) + '% 四角完整',
      isRed(c.tl) && isGreen(c.tr) && isBlue(c.bl) && isBlack(c.br),
      JSON.stringify(c));
  }
  const passed = results.filter(Boolean).length;
  console.log('ui-zoom-race-428-test: ' + passed + '/' + results.length + ' passed');
  app.exit(passed === results.length ? 0 : 1);
}).catch(e => { console.error(e); app.exit(2); });
