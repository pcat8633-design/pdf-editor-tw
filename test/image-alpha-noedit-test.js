/* #415 透明底既有圖片未編輯不變白、不改文件迴歸測試。
   情境：深色背景上疊透明底圖片（只有中間一塊不透明），
   選取建立 imageedit 後什麼都不改：
   - 未編輯判定（像素指紋＋幾何＋屬性）正確，任一改動即失效
   - 存檔匯出整段略過未編輯 imageedit：不畫白框、不底層替換、
     原圖 XObject 與 SMask 原樣保留
   - 真的移動後仍匯出生效
   - 畫面繪製／選取建註解／圖片編輯器套用三條路徑都有未編輯守衛（靜態檢查）
   執行：node test/image-alpha-noedit-test.js */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const PDFLib = require('@cantoo/pdf-lib');
const fontkit = require('@cantoo/fontkit');
const ImageCore = require('../src/image-core.js');
const ExportCore = require('../src/export-core.js');
const ContentRewrite = require('../src/content-rewrite.js');

const ROOT = path.join(__dirname, '..');
const fontBytes = fs.readFileSync(path.join(ROOT, 'assets', 'NotoSansTC-Regular.otf'));
let passed = 0;
function ok(cond, name) { assert(cond, name); passed++; console.log('ok -', name); }

/* 最小 PNG 編碼器（RGBA），同 v11-image-test */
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
  ihdr[8] = 8; ihdr[9] = 6;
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
function transparentPng(w, h) {
  const d = new Uint8ClampedArray(w * h * 4); // 全透明
  for (let y = 4; y < h - 4; y++) for (let x = 4; x < w - 4; x++) {
    const i = (y * w + x) * 4;
    d[i] = 20; d[i + 1] = 20; d[i + 2] = 20; d[i + 3] = 255;
  }
  return encodePng(d, w, h);
}
function listImages(doc) {
  const out = [];
  doc.getPages().forEach((page, pi) => {
    let xo = null;
    try {
      const res = page.node.Resources();
      xo = res && res.lookup(PDFLib.PDFName.of('XObject'));
    } catch (e) { /* ignore */ }
    if (!xo || !xo.entries) return;
    xo.entries().forEach(([name, ref]) => {
      try {
        const stream = doc.context.lookup(ref);
        const dict = stream && stream.dict;
        if (!dict) return;
        const subtype = dict.get(PDFLib.PDFName.of('Subtype'));
        if (!subtype || subtype.toString() !== '/Image') return;
        const num = k => {
          const v = dict.get(PDFLib.PDFName.of(k));
          return v && v.asNumber ? v.asNumber() : null;
        };
        out.push({ page: pi, name: name.toString(), width: num('Width'),
          height: num('Height'), hasSMask: !!dict.get(PDFLib.PDFName.of('SMask')) });
      } catch (e) { /* ignore */ }
    });
  });
  return out;
}
function pageContentText(doc) {
  let text = '';
  doc.getPages().forEach(page => {
    const raw = page.node.get(PDFLib.PDFName.of('Contents'));
    const contents = doc.context.lookup(raw);
    const refs = contents && contents.asArray ? contents.asArray() : [raw];
    refs.forEach(r => {
      try {
        const stream = doc.context.lookup(r);
        const decoded = PDFLib.decodePDFRawStream(stream).decode();
        text += Buffer.from(decoded).toString('latin1') + '\n';
      } catch (e) { /* ignore */ }
    });
  });
  return text;
}

(async () => {
  /* ---------- 未編輯判定 ---------- */
  ok(typeof ImageCore.isUneditedImageEdit === 'function', 'ImageCore 有未編輯判定');
  ok(typeof ImageCore.dataUrlHash === 'function', 'ImageCore 有 dataUrl 指紋');
  const pngBytes = transparentPng(24, 16);
  const dataUrl = 'data:image/png;base64,' + pngBytes.toString('base64');
  const orig = { x: 50, y: 100, w: 200, h: 120 };
  const base = { type: 'imageedit', x: 50, y: 100, w: 200, h: 120,
    orig: { ...orig }, dataUrl, opacity: 1, rotation: 0,
    origDataHash: ImageCore.dataUrlHash(dataUrl) };
  ok(ImageCore.isUneditedImageEdit(base) === true, '未編輯：同位置同像素判定為未編輯');
  ok(ImageCore.isUneditedImageEdit({ ...base, x: 51 }) === false, '移動後不再是未編輯');
  ok(ImageCore.isUneditedImageEdit({ ...base, w: 190 }) === false, '縮放後不再是未編輯');
  ok(ImageCore.isUneditedImageEdit({ ...base, rotation: 15 }) === false, '旋轉後不再是未編輯');
  ok(ImageCore.isUneditedImageEdit({ ...base, flipH: true }) === false, '翻轉後不再是未編輯');
  ok(ImageCore.isUneditedImageEdit({ ...base, opacity: 0.5 }) === false, '改不透明度後不再是未編輯');
  ok(ImageCore.isUneditedImageEdit({ ...base, blendMode: 'Multiply' }) === false, '改混色後不再是未編輯');
  const otherUrl = 'data:image/png;base64,' + transparentPng(24, 15).toString('base64');
  ok(ImageCore.isUneditedImageEdit({ ...base, dataUrl: otherUrl }) === false,
    '像素被換掉後不再是未編輯');
  const noHash = { ...base }; delete noHash.origDataHash;
  ok(ImageCore.isUneditedImageEdit(noHash) === false,
    '舊資料無指紋不冒充未編輯（避免已編輯像素被略過）');
  ok(ImageCore.isUneditedImageEdit({ ...base, type: 'image' }) === false,
    '一般圖片註解不是未編輯 imageedit');

  /* ---------- 存檔匯出：未編輯整段略過 ---------- */
  const srcDoc = await PDFLib.PDFDocument.create();
  const page = srcDoc.addPage([400, 300]);
  // 深色背景（模擬標誌／標題底），透明圖疊在上面
  page.drawRectangle({ x: 0, y: 0, width: 400, height: 300,
    color: PDFLib.rgb(0.05, 0.05, 0.2) });
  const embedded = await srcDoc.embedPng(pngBytes);
  page.drawImage(embedded, { x: orig.x, y: orig.y, width: orig.w, height: orig.h });
  const srcBytes = await srcDoc.save();

  const out = await ExportCore.buildPdf({
    PDFLib, fontkit, fontBytes,
    sources: [srcBytes],
    pages: [{ src: 0, srcIndex: 0, blank: false, rot: 0, anns: [{ ...base }] }]
  });
  const doc = await PDFLib.PDFDocument.load(out);
  const imgs = listImages(doc);
  console.log('  未編輯匯出 XObjects:', JSON.stringify(imgs));
  ok(imgs.length === 1 && imgs[0].width === 24 && imgs[0].height === 16,
    '未編輯存檔：原圖 XObject 原樣保留、沒有多疊一張');
  ok(imgs[0].hasSMask, '未編輯存檔：透明遮罩（SMask）保留');
  const content = pageContentText(doc);
  ok(!/(^|\s)1 1 1 rg/.test(content), '未編輯存檔：內容串流沒有白色矩形填色');
  ok((content.match(/\/\S+ Do/g) || []).length === 1,
    '未編輯存檔：圖片只繪製一次（原圖），未重疊繪製');

  /* ---------- 真的移動後仍生效 ---------- */
  const moved = { ...base, x: 90, y: 130 };
  const out2 = await ExportCore.buildPdf({
    PDFLib, fontkit, fontBytes,
    sources: [srcBytes],
    pages: [{ src: 0, srcIndex: 0, blank: false, rot: 0, anns: [moved] }]
  });
  const doc2 = await PDFLib.PDFDocument.load(out2);
  const imgs2 = listImages(doc2);
  console.log('  移動後匯出 XObjects:', JSON.stringify(imgs2));
  ok(imgs2.some(i => i.width === 24 && i.height === 16 && i.hasSMask),
    '移動後存檔：圖片仍存在且透明保留');
  const content2 = pageContentText(doc2);
  /* #415 cm 鏈修復後新位置以校正 cm 表達、不再是字面絕對座標，
     改驗重開解析的實際放置矩形（多段 cm 拖曳詳見
     image-move-cm-chain-test） */
  const movedRect = ContentRewrite.rewriteContent(content2, {})
    .imagePlacements[0].rect;
  ok(Math.abs(movedRect.x - 90) < 0.01 && Math.abs(movedRect.y - 130) < 0.01 &&
    Math.abs(movedRect.w - 200) < 0.01 && Math.abs(movedRect.h - 120) < 0.01,
    '移動後存檔：重開放置矩形為新位置 ' + JSON.stringify(movedRect));

  /* ---------- 編輯／移動後背景重建（不再白底） ---------- */
  ok(typeof ImageCore.reconstructBackground === 'function',
    'ImageCore 有背景重建');
  {
    // 4x1：透明、半透明、不透明、透明；背景深藍 (10,20,90)
    const img = new Uint8ClampedArray([
      0, 0, 0, 0, 200, 0, 0, 128, 0, 200, 0, 255, 0, 0, 0, 0]);
    const rendered = new Uint8ClampedArray([
      10, 20, 90, 255,
      Math.round(0.5 * 200 + 0.5 * 10), 10, 45, 255,
      0, 200, 0, 255, 10, 20, 90, 255]);
    const bg = ImageCore.reconstructBackground(rendered, img, 4, 1);
    ok(Math.abs(bg[0] - 10) <= 2 && Math.abs(bg[2] - 90) <= 2,
      '背景重建：透明處還原原背景色');
    ok(Math.abs(bg[4] - 10) <= 4 && Math.abs(bg[6] - 90) <= 4,
      '背景重建：半透明處反解原背景色');
    ok(bg[8] < 60 && bg[10] > 40,
      '背景重建：不透明處以周圍背景擴散填補、不是白色');
    ok(bg[3] === 255 && bg[11] === 255, '背景重建：結果不透明');
    ok(ImageCore.hasAlphaPixels(img) === true &&
      ImageCore.hasAlphaPixels(new Uint8ClampedArray([1, 2, 3, 255])) === false,
      'hasAlphaPixels 判定透明像素');
  }
  ok(!/(^|\s)1 1 1 rg/.test(content2),
    '移動後存檔：內容串流沒有白色矩形填色');
  {
    /* 底層替換配不到原圖（orig 位置不符）走備援：用 bgPatch 遮，
       不畫白框 */
    const patchUrl = 'data:image/png;base64,' +
      transparentPng(24, 16).toString('base64');
    const fallback = { ...base, x: 90, y: 130,
      orig: { x: 300, y: 220, w: 60, h: 40 },
      bgPatch: patchUrl, bgPatchRect: { x: 295, y: 215, w: 70, h: 50 },
      origHasAlpha: true };
    const out3 = await ExportCore.buildPdf({
      PDFLib, fontkit, fontBytes,
      sources: [srcBytes],
      pages: [{ src: 0, srcIndex: 0, blank: false, rot: 0, anns: [fallback] }]
    });
    const doc3 = await PDFLib.PDFDocument.load(out3);
    const content3 = pageContentText(doc3);
    ok(!/(^|\s)1 1 1 rg/.test(content3),
      '備援遮蓋存檔：用背景圖遮原圖、沒有白色矩形');
    ok((content3.match(/\/\S+ Do/g) || []).length >= 3,
      '備援遮蓋存檔：原圖＋背景＋新圖都有繪製');
  }

  /* ---------- 三條路徑的未編輯守衛（靜態） ---------- */
  const app = fs.readFileSync(path.join(ROOT, 'src/renderer/app.js'), 'utf8');
  const ux = fs.readFileSync(path.join(ROOT, 'src/renderer/ux.js'), 'utf8');
  const ie = fs.readFileSync(path.join(ROOT, 'src/renderer/image-editor.js'), 'utf8');
  ok(/case 'imageedit':[\s\S]{0,300}isUneditedImageEdit/.test(app),
    '畫面繪製：未編輯 imageedit 不畫白框（drawAnn 守衛）');
  ok(ux.includes('origDataHash'), '選取建註解：記錄原圖指紋 origDataHash');
  ok(!/const dataUrl = await extractImageDataUrl\(hit\.page, hit\.name\);\s*B\.pushHistory\(\);/.test(ux),
    '選取建註解：不再選取當下 pushHistory 標 dirty');
  ok(ie.includes('未修改') && /S\.origHash|origPixelHash/.test(ie),
    '圖片編輯器：套用未修改像素時不寫回文件');
  ok(app.includes('a.bgPatch') && app.includes('origHasAlpha === false'),
    '畫面繪製：已編輯 imageedit 以真實背景遮原圖、不無條件填白');
  ok(ux.includes('captureImageBgPatch') && ux.includes('reconstructBackground'),
    '選取既有圖片：擷取並重建原圖底下背景');

  console.log('\nimage-alpha-noedit-test: ' + passed + ' passed');
})().catch(e => { console.error('FAIL', e); process.exit(1); });
