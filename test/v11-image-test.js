/* v11 圖片編輯器測試：image-core 純像素運算（去背/調整/卷積/魔術棒）+
   編輯後圖片 ann（image / imageedit）經 export-core 匯出 PDF 再重開，
   驗證圖片 XObject 存在、像素尺寸正確、透明遮罩（SMask）保留。
   執行：node test/v11-image-test.js */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const PDFLib = require('@cantoo/pdf-lib');
const fontkit = require('@cantoo/fontkit');
const ImageCore = require('../src/image-core.js');
const ExportCore = require('../src/export-core.js');

const ROOT = path.join(__dirname, '..');
const fontBytes = fs.readFileSync(path.join(ROOT, 'assets', 'NotoSansTC-Regular.otf'));
let passed = 0;
function ok(cond, name) { assert(cond, name); passed++; console.log('ok -', name); }
function px(data, w, x, y) { const i = (y * w + x) * 4; return [data[i], data[i + 1], data[i + 2], data[i + 3]]; }
function makeImage(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = fn(x, y), i = (y * w + x) * 4;
    d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = c[3] == null ? 255 : c[3];
  }
  return d;
}

/* 最小 PNG 編碼器（RGBA、無濾波），供 node 端產生測試圖片 dataUrl */
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePng(data, w, h) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 4)] = 0;
    Buffer.from(data.buffer, data.byteOffset + y * w * 4, w * 4)
      .copy(raw, y * (1 + w * 4) + 1);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}
const pngDataUrl = (data, w, h) =>
  'data:image/png;base64,' + encodePng(data, w, h).toString('base64');

/* 重開 PDF，列出每頁圖片 XObject 的像素尺寸與是否有透明遮罩 */
function listImages(doc) {
  const out = [];
  doc.getPages().forEach((page, pi) => {
    const res = page.node.Resources();
    const xo = res && res.lookup(PDFLib.PDFName.of('XObject'));
    if (!xo || !xo.entries) return;
    xo.entries().forEach(([name, ref]) => {
      const obj = doc.context.lookup(ref);
      if (!obj || !obj.dict) return;
      const subtype = obj.dict.get(PDFLib.PDFName.of('Subtype'));
      if (!subtype || subtype.toString() !== '/Image') return;
      out.push({
        page: pi, name: name.toString(),
        width: obj.dict.get(PDFLib.PDFName.of('Width')).asNumber(),
        height: obj.dict.get(PDFLib.PDFName.of('Height')).asNumber(),
        hasSMask: !!obj.dict.get(PDFLib.PDFName.of('SMask'))
      });
    });
  });
  return out;
}

(async () => {
  /* ---------- removeBackground：顏色容差去背 ---------- */
  {
    // 白、近白、羽化帶灰（230）、紅、藍
    const d = makeImage(5, 1, x => [[255, 255, 255], [250, 250, 250], [230, 230, 230],
      [255, 0, 0], [0, 0, 255]][x]);
    const removed = ImageCore.removeBackground(d, 5, 1, [255, 255, 255], 32);
    ok(px(d, 5, 0, 0)[3] === 0 && px(d, 5, 1, 0)[3] === 0, '去背：白與近白 alpha=0');
    ok(removed === 2, '去背：回傳完全去除像素數=2，實際 ' + removed);
    const feather = px(d, 5, 2, 0)[3];
    ok(feather > 0 && feather < 255, '去背：容差外羽化帶 alpha 漸變=' + feather);
    ok(px(d, 5, 3, 0)[3] === 255 && px(d, 5, 4, 0)[3] === 255, '去背：紅/藍前景保留');
    ok(px(d, 5, 3, 0)[0] === 255, '去背：前景顏色不變');
    // rgb 參數格式：hex 與物件
    const d2 = makeImage(2, 1, x => x ? [0, 255, 0] : [255, 255, 255]);
    ImageCore.removeBackground(d2, 2, 1, '#ffffff', 10);
    ok(px(d2, 2, 0, 0)[3] === 0 && px(d2, 2, 1, 0)[3] === 255, '去背：rgb 接受 #rrggbb');
    const d3 = makeImage(1, 1, () => [10, 20, 30]);
    ImageCore.removeBackground(d3, 1, 1, { r: 10, g: 20, b: 30 }, 0);
    ok(px(d3, 1, 0, 0)[3] === 0, '去背：rgb 接受 {r,g,b}、容差 0 精確比對');
  }

  /* ---------- adjustPixels：亮度/對比/飽和/灰階/反相/透明度 ---------- */
  {
    let d = makeImage(1, 1, () => [100, 100, 100]);
    ImageCore.adjustPixels(d, { brightness: 20 }); // +51
    ok(px(d, 1, 0, 0)[0] === 151, '調整：亮度 +20 => 100→151，實際 ' + px(d, 1, 0, 0)[0]);
    d = makeImage(2, 1, x => x ? [200, 200, 200] : [60, 60, 60]);
    ImageCore.adjustPixels(d, { contrast: 50 });
    ok(px(d, 2, 0, 0)[0] < 60 && px(d, 2, 1, 0)[0] > 200,
      '調整：對比 +50 暗更暗亮更亮（' + px(d, 2, 0, 0)[0] + '/' + px(d, 2, 1, 0)[0] + '）');
    d = makeImage(1, 1, () => [200, 100, 100]);
    ImageCore.adjustPixels(d, { saturation: 100 });
    const s = px(d, 1, 0, 0);
    ok(s[0] === 255 && s[1] < 100 && s[1] === s[2], '調整：飽和度 +100 拉開色差 ' + s);
    d = makeImage(1, 1, () => [255, 0, 0]);
    ImageCore.adjustPixels(d, { grayscale: true });
    const g = px(d, 1, 0, 0);
    ok(g[0] === g[1] && g[1] === g[2] && g[0] === 76, '調整：灰階紅→76，實際 ' + g[0]);
    d = makeImage(1, 1, () => [200, 100, 100]);
    ImageCore.adjustPixels(d, { saturation: -100 });
    const g2 = px(d, 1, 0, 0);
    ok(g2[0] === g2[1] && g2[1] === g2[2], '調整：飽和度 -100 等同灰階');
    d = makeImage(1, 1, () => [10, 200, 255]);
    ImageCore.adjustPixels(d, { invert: true });
    ok(px(d, 1, 0, 0).join(',') === '245,55,0,255', '調整：反相');
    d = makeImage(2, 1, x => x ? [10, 20, 30, 0] : [10, 20, 30, 200]);
    ImageCore.adjustPixels(d, { opacity: 0.5, brightness: 50 });
    ok(px(d, 2, 0, 0)[3] === 100, '調整：整體不透明度 0.5 => alpha 200→100');
    ok(px(d, 2, 1, 0).join(',') === '10,20,30,0', '調整：全透明像素顏色不被改動');
    d = makeImage(1, 1, () => [0, 0, 0, 200]);
    ImageCore.adjustPixels(d, { opacity: 50 });
    ok(px(d, 1, 0, 0)[3] === 100, '調整：opacity>1 視為百分比');
  }

  /* ---------- convolve：模糊/銳化/邊緣 ---------- */
  {
    let d = makeImage(3, 3, (x, y) => (x === 1 && y === 1) ? [255, 255, 255] : [0, 0, 0]);
    ImageCore.convolve(d, 3, 3, ImageCore.KERNELS.blur);
    ok(px(d, 3, 1, 1)[0] === 28, '卷積：3x3 模糊中心 255/9=28，實際 ' + px(d, 3, 1, 1)[0]);
    ok(px(d, 3, 0, 0)[0] === 28, '卷積：邊緣 clamp，角落同樣含中心一次=28');
    d = makeImage(4, 4, () => [128, 128, 128, 200]);
    ImageCore.convolve(d, 4, 4, ImageCore.KERNELS.sharpen);
    ok(px(d, 4, 1, 1).join(',') === '128,128,128,200', '卷積：銳化均勻區不變、alpha 保留');
    d = makeImage(3, 3, (x, y) => (x === 1 && y === 1) ? [200, 200, 200] : [100, 100, 100]);
    ImageCore.convolve(d, 3, 3, ImageCore.KERNELS.sharpen);
    ok(px(d, 3, 1, 1)[0] === 255, '卷積：銳化中心 5*200-4*100 clamp=255');
    d = makeImage(2, 2, () => [90, 90, 90]);
    ImageCore.convolve(d, 2, 2, [0, 0, 0, 0, 1, 0, 0, 0, 0]);
    ok(px(d, 2, 0, 0)[0] === 90, '卷積：單位核心不變');
    assert.throws(() => ImageCore.convolve(d, 2, 2, [1, 2, 3]), /奇數邊長/);
    ok(true, '卷積：非方形核心拋錯');
  }

  /* ---------- floodRemove：魔術棒連通去背 ---------- */
  {
    // 5x5：左右白區被紅色直欄（x=2）隔開
    const d = makeImage(5, 5, x => x === 2 ? [255, 0, 0] : [255, 255, 255]);
    const removed = ImageCore.floodRemove(d, 5, 5, 0, 0, 10);
    ok(removed === 10, '魔術棒：只去除連通左半 10 像素，實際 ' + removed);
    ok(px(d, 5, 4, 4)[3] === 255, '魔術棒：被隔開的同色右半保留');
    ok(px(d, 5, 2, 2)[3] === 255, '魔術棒：紅色隔欄保留');
    // 容差：近白連通、較灰擋住擴散
    const d2 = makeImage(3, 1, x => [[255, 255, 255], [245, 245, 245], [200, 200, 200]][x]);
    const r2 = ImageCore.floodRemove(d2, 3, 1, 0, 0, 20);
    ok(r2 === 2 && px(d2, 3, 2, 0)[3] === 255, '魔術棒：容差內近白連通去除、超容差擋住');
    ok(ImageCore.floodRemove(d2, 3, 1, 99, 99, 20) === 0, '魔術棒：種子超出範圍回傳 0');
  }

  /* ---------- 編輯後圖片 ann 匯出 PDF 再重開驗證 ---------- */
  // 模擬編輯器流程：16x12 白底紅塊 → 去背 → 裁切成 12x8 → 調亮
  const src = makeImage(16, 12, (x, y) =>
    (x >= 4 && x < 12 && y >= 3 && y < 9) ? [200, 30, 30] : [255, 255, 255]);
  const origDataUrl = pngDataUrl(src, 16, 12);
  const removedBg = ImageCore.removeBackground(src, 16, 12, '#ffffff', 32);
  ok(removedBg === 16 * 12 - 8 * 6, '編輯流程：去背去除白底 ' + removedBg + ' 像素');
  const cropped = makeImage(12, 8, (x, y) => px(src, 16, x + 2, y + 2));
  ImageCore.adjustPixels(cropped, { brightness: 10 });
  const editedDataUrl = pngDataUrl(cropped, 12, 8);
  ok(editedDataUrl.startsWith('data:image/png;base64,'), '編輯流程：產出 PNG dataUrl');

  // (1) image ann 放在空白頁（ann 尺寸依裁切比例 12/16、8/12 縮小）
  {
    const out = await ExportCore.buildPdf({
      PDFLib, fontkit, fontBytes,
      sources: [null],
      pages: [{ src: -1, srcIndex: -1, blank: true, w: 595, h: 842, rot: 0, anns: [
        { type: 'image', x: 100, y: 600, w: 240 * 12 / 16, h: 180 * 8 / 12,
          dataUrl: editedDataUrl, opacity: 1 }
      ] }]
    });
    const doc = await PDFLib.PDFDocument.load(out);
    ok(doc.getPageCount() === 1, '匯出 image ann：重開頁數=1');
    const imgs = listImages(doc);
    console.log('  image ann XObjects:', JSON.stringify(imgs));
    const hit = imgs.find(i => i.width === 12 && i.height === 8);
    ok(!!hit, '匯出 image ann：圖片存在且像素尺寸 12x8');
    ok(hit && hit.hasSMask, '匯出 image ann：去背透明保留（SMask 存在）');
  }

  // (2) imageedit ann：來源頁有既有圖片，編輯後底層替換
  {
    const srcDoc = await PDFLib.PDFDocument.create();
    const page = srcDoc.addPage([595, 842]);
    const embedded = await srcDoc.embedPng(encodePng(
      makeImage(16, 12, () => [255, 255, 255]), 16, 12));
    page.drawImage(embedded, { x: 100, y: 600, width: 240, height: 180 });
    const srcBytes = await srcDoc.save();

    const out = await ExportCore.buildPdf({
      PDFLib, fontkit, fontBytes,
      sources: [srcBytes],
      pages: [{ src: 0, srcIndex: 0, blank: false, rot: 0, anns: [
        { type: 'imageedit', x: 100, y: 600, w: 240 * 12 / 16, h: 180 * 8 / 12,
          orig: { x: 100, y: 600, w: 240, h: 180 },
          dataUrl: editedDataUrl, opacity: 1, rotation: 0 }
      ] }]
    });
    const doc = await PDFLib.PDFDocument.load(out);
    const imgs = listImages(doc);
    console.log('  imageedit XObjects:', JSON.stringify(imgs));
    const hit = imgs.find(i => i.width === 12 && i.height === 8);
    ok(!!hit, '匯出 imageedit：編輯後圖片存在且像素尺寸 12x8');
    ok(hit && hit.hasSMask, '匯出 imageedit：去背透明保留（SMask 存在）');
    ok(!imgs.some(i => i.width === 16 && i.height === 12),
      '匯出 imageedit：原圖串流已被底層替換（16x12 不再存在）');
  }

  console.log('\nv11-image-test: ' + passed + ' passed');
})().catch(e => { console.error('FAIL', e); process.exit(1); });
