/* #415 UI 真實滑鼠測試：深色背景上透明底既有圖片，
   選取／開圖片編輯器取消／套用未修改都不變白底、不標 dirty；
   真的拖曳移動才標 dirty。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-image-alpha-noedit-test.js
   SHOT=/path/out.png 時把套用未修改後的畫面截圖存到該路徑。 */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const PDFLib = require('@cantoo/pdf-lib');

const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();

ipcMain.handle('read-file-path', async (_e, p) => fs.existsSync(p)
  ? { name: path.basename(p), path: p, bytes: new Uint8Array(fs.readFileSync(p)) } : null);
ipcMain.handle('store-get', async () => ({}));
ipcMain.handle('store-set', async (_e, d) => d);
ipcMain.handle('read-font', async () =>
  new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('clipboard-write-text', async () => true);
ipcMain.handle('clipboard-write-image', async () => true);
ipcMain.handle('pending-open', async () => null);
ipcMain.handle('app-version', async () => 'test');
for (const ch of ['open-pdf', 'open-files', 'open-image', 'save-pdf', 'save-file',
  'choose-folder', 'save-to-folder', 'print-pdf', 'open-external', 'url-to-pdf',
  'encrypt-pdf', 'sign-pdf', 'clipboard-read', 'office-to-pdf', 'scanner-list',
  'scanner-scan', 'verify-signatures', 'tsa-request', 'open-app-folder',
  'watch-folder-start', 'watch-folder-stop', 'read-icc', 'check-update']) {
  ipcMain.handle(ch, async () => null);
}

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : ''));
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* 透明底 PNG（中間黑塊），最小編碼器 */
function encodePng(w, h) {
  const crcTable = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c;
  }
  const crc32 = buf => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (x > w * 0.35 && x < w * 0.65 && y > h * 0.35 && y < h * 0.65) {
      const i = y * (1 + w * 4) + 1 + x * 4;
      raw[i] = 10; raw[i + 1] = 10; raw[i + 2] = 10; raw[i + 3] = 255;
    }
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))]);
}

app.whenReady().then(async () => {
  const pdfPath = path.join(os.tmpdir(), 'pwd-415-alpha-test.pdf');
  const doc = await PDFLib.PDFDocument.create();
  const page = doc.addPage([595, 842]);
  page.drawRectangle({ x: 0, y: 0, width: 595, height: 842,
    color: PDFLib.rgb(0.08, 0.08, 0.25) });
  page.drawRectangle({ x: 60, y: 560, width: 475, height: 60,
    color: PDFLib.rgb(0.75, 0.1, 0.35) });
  const img = await doc.embedPng(encodePng(240, 120));
  page.drawImage(img, { x: 100, y: 350, width: 400, height: 200 });
  fs.writeFileSync(pdfPath, await doc.save());

  const win = new BrowserWindow({
    width: 1400, height: 950, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'),
      contextIsolation: true, nodeIntegration: false }
  });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  const wc = win.webContents;
  const ev = code => wc.executeJavaScript(code, true);
  async function waitFor(code, timeout = 15000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      if (await ev(code)) return true;
      await sleep(120);
    }
    return false;
  }
  const mouse = (type, x, y, extra = {}) => wc.sendInputEvent(
    Object.assign({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 }, extra));
  async function click(x, y) {
    mouse('mouseDown', x, y); await sleep(70); mouse('mouseUp', x, y); await sleep(400);
  }
  const pdfClient = (x, y) => ev(`(() => {
    const r = document.querySelector('#overlay').getBoundingClientRect();
    const v = window.AppBridge.pdfToView(${x}, ${y});
    return { x: r.left + v[0], y: r.top + v[1] };
  })()`);
  const docName = () => ev(`document.querySelector('#docname').textContent`);
  const annInfo = () => ev(`(() => {
    const a = window.AppBridge.pages[0].anns.find(a => a.type === 'imageedit');
    return a ? { x: a.x, y: a.y, w: a.w, h: a.h, hash: a.origDataHash || null,
      dataLen: a.dataUrl ? a.dataUrl.length : 0,
      bgPatch: !!a.bgPatch, bgPatchRect: a.bgPatchRect || null,
      orig: a.orig || null, origHasAlpha: a.origHasAlpha,
      unedited: window.ImageCore.isUneditedImageEdit(a) } : null;
  })()`);
  const overlayPixel = (x, y) => ev(`(() => {
    const c = document.querySelector('#overlay');
    const v = window.AppBridge.pdfToView(${x}, ${y});
    const dpr = c.width / c.clientWidth;
    const d = c.getContext('2d').getImageData(
      Math.round(v[0] * dpr), Math.round(v[1] * dpr), 1, 1).data;
    return [d[0], d[1], d[2], d[3]];
  })()`);

  try {
    check('AppBridge 載入', await waitFor('!!window.AppBridge'));
    await ev(`(async () => {
      const f = await window.api.readFilePath(${JSON.stringify(pdfPath)});
      await window.AppBridge.openDocument(f.name, f.bytes, f.path, false);
    })()`);
    check('文件開啟', await waitFor('window.AppBridge.pages.length === 1'));
    await ev('window.AppBridge.setScale(1)');
    await sleep(800);
    await ev(`document.querySelector('#viewer-wrap').scrollTop = 0;
              document.querySelector('#viewer-wrap').scrollLeft = 0;`);
    await sleep(200);
    await ev(`window.AppBridge.setTool('editimage')`);

    /* 選取透明圖（中心黑塊處） */
    const center = await pdfClient(300, 450);
    await click(center.x, center.y);
    check('選取建立 imageedit', await waitFor(
      `window.AppBridge.pages[0].anns.some(a => a.type === 'imageedit' && a.dataUrl)`));
    /* editimage 點圖片會直接開編輯器，先取消回到選取狀態 */
    if (await waitFor(`document.querySelector('#ie-root') &&
        !document.querySelector('#ie-root').hidden`, 5000)) {
      const cb = await ev(`(() => { const r = document.querySelector('#ie-cancel')
        .getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await click(cb.x, cb.y);
      await waitFor(`document.querySelector('#ie-root').hidden`);
    }
    const a1 = await annInfo();
    check('選取後判定未編輯且有指紋', a1 && a1.unedited && !!a1.hash, JSON.stringify(a1));
    check('選取不標 dirty', !(await docName()).endsWith(' *'), await docName());
    const px1 = await overlayPixel(120, 530);
    check('選取後透明角落 overlay 無白填色（alpha=0）', px1[3] === 0, JSON.stringify(px1));

    /* 開圖片編輯器 → 取消 */
    await ev('window.ImageEditor.openSelected()');
    check('圖片編輯器開啟', await waitFor(
      `document.querySelector('#ie-root') && !document.querySelector('#ie-root').hidden`));
    await sleep(400);
    const cancelBtn = await ev(`(() => { const r = document.querySelector('#ie-cancel')
      .getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await click(cancelBtn.x, cancelBtn.y);
    check('取消後編輯器關閉', await waitFor(
      `document.querySelector('#ie-root').hidden`));
    const a2 = await annInfo();
    check('取消不改文件', a2 && a2.unedited && a2.dataLen === a1.dataLen &&
      !(await docName()).endsWith(' *'));

    /* 開圖片編輯器 → 什麼都不改套用 */
    await ev('window.ImageEditor.openSelected()');
    await waitFor(`!document.querySelector('#ie-root').hidden`);
    await sleep(400);
    const applyBtn = await ev(`(() => { const r = document.querySelector('#ie-apply')
      .getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await click(applyBtn.x, applyBtn.y);
    check('套用未修改後編輯器關閉', await waitFor(
      `document.querySelector('#ie-root').hidden`));
    const a3 = await annInfo();
    check('套用未修改不改文件不標 dirty', a3 && a3.unedited &&
      a3.dataLen === a1.dataLen && !(await docName()).endsWith(' *'),
      JSON.stringify(a3) + ' ' + await docName());
    const px3 = await overlayPixel(120, 530);
    check('套用未修改後透明角落仍無白填色', px3[3] === 0, JSON.stringify(px3));

    if (process.env.SHOT) {
      await sleep(300);
      const shot = await wc.capturePage();
      fs.writeFileSync(process.env.SHOT, shot.toPNG());
      console.log('SHOT saved', process.env.SHOT);
    }

    /* 真的拖曳移動才標 dirty 且位置改變 */
    const c2 = await pdfClient(300, 450);
    mouse('mouseDown', c2.x, c2.y);
    for (let i = 1; i <= 10; i++) {
      mouse('mouseMove', c2.x + i * 4, c2.y + i * 2, { buttons: 1 });
      await sleep(30);
    }
    mouse('mouseUp', c2.x + 40, c2.y + 20);
    await sleep(500);
    const a4 = await annInfo();
    check('拖曳移動後位置改變且不再是未編輯',
      a4 && Math.abs(a4.x - a1.x) > 5 && !a4.unedited, JSON.stringify(a4));
    check('拖曳移動後標 dirty', (await docName()).endsWith(' *'), await docName());
    check('選取時已擷取重建背景且判定原圖有透明',
      a4 && a4.bgPatch && a4.origHasAlpha === true, JSON.stringify(a4));
    await sleep(400);
    const px4 = await overlayPixel(120, 530);
    check('移動後原位置以真實背景遮蓋、不是白底方框',
      px4[3] === 255 && px4[0] < 100 && px4[1] < 100 && px4[2] > 30,
      JSON.stringify(px4));
    const patchPx = await ev(`(async () => {
      const a = window.AppBridge.pages[0].anns.find(a => a.type === 'imageedit');
      const img = await window.AppBridge.loadImage(a.bgPatch);
      const c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      const x = c.getContext('2d'); x.drawImage(img, 0, 0);
      const d = x.getImageData((c.width / 2) | 0, (c.height / 2) | 0, 1, 1).data;
      const img2 = await window.AppBridge.loadImage(a.dataUrl);
      const c2 = document.createElement('canvas');
      c2.width = img2.naturalWidth; c2.height = img2.naturalHeight;
      const x2 = c2.getContext('2d'); x2.drawImage(img2, 0, 0);
      const dc = x2.getImageData((c2.width / 2) | 0, (c2.height / 2) | 0, 1, 1).data;
      const dk = x2.getImageData(2, 2, 1, 1).data;
      return { w: c.width, h: c.height, px: [d[0], d[1], d[2], d[3]],
        srcCenter: [dc[0], dc[1], dc[2], dc[3]],
        srcCorner: [dk[0], dk[1], dk[2], dk[3]],
        srcSize: [c2.width, c2.height] };
    })()`);
    check('背景圖中心為原背景色、無原圖殘影',
      patchPx.px[0] < 100 && patchPx.px[2] > 30, JSON.stringify(patchPx));
    /* #451 移動圖片後旁邊文字模糊：背景貼片不可含邊距蓋住原圖外
       文字，且解析度要夠（舊版含 14pt 邊距、長邊上限 1200px，
       貼片蓋住旁邊向量文字並被拉伸平滑）。 */
    check('#451 背景貼片範圍等於原圖範圍（不含邊距）',
      a4.bgPatchRect && Math.abs(a4.bgPatchRect.x - a4.orig.x) <= 1 &&
      Math.abs(a4.bgPatchRect.y - a4.orig.y) <= 1 &&
      Math.abs(a4.bgPatchRect.w - a4.orig.w) <= 2 &&
      Math.abs(a4.bgPatchRect.h - a4.orig.h) <= 2,
      JSON.stringify(a4.bgPatchRect) + ' orig=' + JSON.stringify(a4.orig));
    check('#451 背景貼片解析度至少原圖寬 3 倍',
      patchPx.w >= a4.orig.w * 3, 'patchW=' + patchPx.w);
    const pxMargin = await overlayPixel(120, 562);
    check('#451 原圖外邊距區不被貼片覆蓋（旁邊文字保持向量清晰）',
      pxMargin[3] === 0, JSON.stringify(pxMargin));
    if (process.env.SHOT2) {
      const shot2 = await wc.capturePage();
      fs.writeFileSync(process.env.SHOT2, shot2.toPNG());
      console.log('SHOT2 saved', process.env.SHOT2);
    }
  } catch (e) {
    check('例外', false, e && e.message);
  }
  const failed = results.filter(r => !r.ok).length;
  console.log(`\nui-image-alpha-noedit-test: ${results.length - failed}/${results.length} passed`);
  app.exit(failed ? 1 : 0);
});
