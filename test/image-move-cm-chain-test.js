/* #415 多段 cm 圖片拖曳→存檔→重開渲染迴歸測試。
   真因：pdf-lib／本程式存出的圖片放置是多段 cm 疊加
   （平移→單位→縮放→單位…），content-rewrite 舊寫法只把
   最後一段 cm 改成絕對矩陣，前段平移/縮放仍在，合成後
   圖片被放大平移出頁面，移動存檔重開就消失（單段 cm 才
   碰巧正確）。本測試覆蓋：多段/單段/巢狀縮放/無 cm/旋轉/
   奇異鏈、Do 後續繪圖 CTM 不受影響，以及完整拖曳→存檔→
   重開（pdf-lib 內容串流＋pdf.js operator list 渲染落點）、
   再拖第二次（本程式存出格式）仍正確。
   執行：node test/image-move-cm-chain-test.js */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const PDFLib = require('@cantoo/pdf-lib');
const fontkit = require('@cantoo/fontkit');
const ContentRewrite = require('../src/content-rewrite.js');
const ExportCore = require('../src/export-core.js');
const ImageCore = require('../src/image-core.js');

const ROOT = path.join(__dirname, '..');
const fontBytes = fs.readFileSync(path.join(ROOT, 'assets', 'NotoSansTC-Regular.otf'));
let passed = 0;
function ok(cond, name) { assert(cond, name); passed++; console.log('ok -', name); }
function approxRect(rect, exp, name) {
  const good = rect && Math.abs(rect.x - exp.x) < 0.01 &&
    Math.abs(rect.y - exp.y) < 0.01 && Math.abs(rect.w - exp.w) < 0.01 &&
    Math.abs(rect.h - exp.h) < 0.01;
  ok(good, name + '（實際 ' + JSON.stringify(rect) +
    '，預期 ' + JSON.stringify(exp) + '）');
}
function placementOf(content) {
  const rw = ContentRewrite.rewriteContent(content, {});
  return rw.imagePlacements[0] && rw.imagePlacements[0].rect;
}

/* 最小 PNG 編碼器（RGBA），同 image-alpha-noedit-test */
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
function transparentPng(w, h) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 4; y < h - 4; y++) for (let x = 4; x < w - 4; x++) {
    const i = (y * w + x) * 4;
    d[i] = 20; d[i + 1] = 20; d[i + 2] = 20; d[i + 3] = 255;
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 4)] = 0;
    Buffer.from(d.buffer, d.byteOffset + y * w * 4, w * 4)
      .copy(raw, y * (1 + w * 4) + 1);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}
async function pageContentText(bytes) {
  const doc = await PDFLib.PDFDocument.load(bytes);
  let text = '';
  doc.getPages().forEach(page => {
    const raw = page.node.get(PDFLib.PDFName.of('Contents'));
    const contents = doc.context.lookup(raw);
    const refs = contents && contents.asArray ? contents.asArray() : [raw];
    refs.forEach(r => {
      const stream = doc.context.lookup(r);
      text += Buffer.from(PDFLib.decodePDFRawStream(stream).decode())
        .toString('latin1') + '\n';
    });
  });
  return { doc, text };
}
/* pdf.js operator list 模擬渲染 CTM：save/restore/transform 疊加，
   paintImageXObject 時單位正方形落點即渲染位置（PDF 座標）。 */
async function renderedImageRect(pdfjs, bytes) {
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const page = await doc.getPage(1);
  const ops = await page.getOperatorList();
  const mul = (m, n) => [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
  let ctm = [1, 0, 0, 1, 0, 0];
  const stack = [];
  let rect = null;
  ops.fnArray.forEach((fn, i) => {
    if (fn === pdfjs.OPS.save) stack.push(ctm.slice());
    else if (fn === pdfjs.OPS.restore) ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
    else if (fn === pdfjs.OPS.transform) ctm = mul(ctm, ops.argsArray[i]);
    else if (fn === pdfjs.OPS.paintImageXObject) {
      const pts = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) =>
        [ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]]);
      const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
      rect = { x: Math.min(...xs), y: Math.min(...ys),
        w: Math.max(...xs) - Math.min(...xs),
        h: Math.max(...ys) - Math.min(...ys) };
    }
  });
  return rect;
}

(async () => {
  /* ---------- 單元：各種 cm 鏈 ---------- */
  // pdf-lib 實際輸出格式：平移→單位→縮放→單位，四段 cm
  const multi = 'q\n1 0 0 1 50 100 cm\n1 0 0 1 0 0 cm\n' +
    '200 0 0 120 0 0 cm\n1 0 0 1 0 0 cm\n/Im1 Do\nQ\n';
  let rw = ContentRewrite.rewriteContent(multi, { imageAdjusts: [
    { orig: { x: 50, y: 100, w: 200, h: 120 },
      rect: { x: 150, y: 140, w: 200, h: 120 }, rotation: 0 }] });
  ok(rw.adjustedImages.length === 1, '多段 cm：有調整到圖片');
  approxRect(placementOf(rw.content), { x: 150, y: 140, w: 200, h: 120 },
    '多段 cm：拖曳後落點正確（舊寫法會飛出頁面）');

  const single = 'q 200 0 0 120 50 100 cm /Im1 Do Q';
  rw = ContentRewrite.rewriteContent(single, { imageAdjusts: [
    { orig: { x: 50, y: 100, w: 200, h: 120 },
      rect: { x: 90, y: 130, w: 100, h: 60 }, rotation: 0 }] });
  approxRect(placementOf(rw.content), { x: 90, y: 130, w: 100, h: 60 },
    '單段 cm：移動＋縮放落點正確');

  // 巢狀縮放前綴（外層 0.5 倍）＋內層平移縮放
  const nested = 'q 0.5 0 0 0.5 0 0 cm q 1 0 0 1 100 200 cm ' +
    '200 0 0 120 0 0 cm /Im1 Do Q Q';
  approxRect(placementOf(nested), { x: 50, y: 100, w: 100, h: 60 },
    '巢狀縮放：原落點解析正確');
  rw = ContentRewrite.rewriteContent(nested, { imageAdjusts: [
    { orig: { x: 50, y: 100, w: 100, h: 60 },
      rect: { x: 20, y: 30, w: 80, h: 40 }, rotation: 0 }] });
  approxRect(placementOf(rw.content), { x: 20, y: 30, w: 80, h: 40 },
    '巢狀縮放：移動＋縮放落點正確');

  const noCm = '/Im1 Do';
  rw = ContentRewrite.rewriteContent(noCm, { imageAdjusts: [
    { orig: { x: 0, y: 0, w: 1, h: 1 },
      rect: { x: 10, y: 20, w: 50, h: 40 }, rotation: 0 }] });
  approxRect(placementOf(rw.content), { x: 10, y: 20, w: 50, h: 40 },
    '無 cm：也能調整落點');

  rw = ContentRewrite.rewriteContent(multi, { imageAdjusts: [
    { orig: { x: 50, y: 100, w: 200, h: 120 },
      rect: { x: 150, y: 140, w: 200, h: 120 }, rotation: 90 }] });
  const rotCtm = ContentRewrite.rewriteContent(rw.content, {})
    .imagePlacements[0].ctm;
  ok(Math.abs(rotCtm[0]) < 0.01 && Math.abs(rotCtm[1] - 200) < 0.01 &&
    Math.abs(rotCtm[2] + 120) < 0.01 && Math.abs(rotCtm[3]) < 0.01 &&
    Math.abs(rotCtm[4] - 150) < 0.01 && Math.abs(rotCtm[5] - 140) < 0.01,
    '多段 cm＋旋轉 90°：放置矩陣正確 ' + JSON.stringify(rotCtm));

  // Do 後續共用 CTM 的路徑不可被校正矩陣污染
  const shared = 'q 1 0 0 1 50 100 cm 200 0 0 120 0 0 cm /Im1 Do ' +
    '0 0 1 1 re f Q';
  rw = ContentRewrite.rewriteContent(shared, { imageAdjusts: [
    { orig: { x: 50, y: 100, w: 200, h: 120 },
      rect: { x: 150, y: 140, w: 200, h: 120 }, rotation: 0 }] });
  approxRect(placementOf(rw.content), { x: 150, y: 140, w: 200, h: 120 },
    '共用 CTM：圖片落點正確');
  const reOp = ContentRewrite.parseOps(rw.content)
    .filter(o => o.name === 're')[0];
  ok(reOp && Math.abs(reOp.ctm[0] - 200) < 0.01 &&
    Math.abs(reOp.ctm[4] - 50) < 0.01 && Math.abs(reOp.ctm[5] - 100) < 0.01,
    '共用 CTM：Do 後續路徑 CTM 未被污染 ' +
    JSON.stringify(reOp && reOp.ctm));

  // 奇異鏈（縮放為 0）：退回改寫最後一段且扣除前綴
  const singular = 'q 1 0 0 1 50 100 cm 0 0 0 0 0 0 cm /Im1 Do Q';
  rw = ContentRewrite.rewriteContent(singular, { imageAdjusts: [
    { orig: { x: 50, y: 100, w: 0, h: 0 },
      rect: { x: 90, y: 130, w: 200, h: 120 }, rotation: 0 }] });
  approxRect(placementOf(rw.content), { x: 90, y: 130, w: 200, h: 120 },
    '奇異 cm 鏈：退回改寫最後一段、落點正確');

  // 配不到原圖不調整、不假裝成功
  rw = ContentRewrite.rewriteContent(multi, { imageAdjusts: [
    { orig: { x: 300, y: 220, w: 60, h: 40 },
      rect: { x: 10, y: 10, w: 60, h: 40 }, rotation: 0 }] });
  ok(rw.adjustedImages.length === 0 && rw.content === multi,
    '配不到原圖：不調整、內容原樣（走遮蓋備援）');

  /* ---------- 端到端：拖曳→存檔→重開渲染 ---------- */
  const pngBytes = transparentPng(24, 16);
  const dataUrl = 'data:image/png;base64,' + pngBytes.toString('base64');
  const orig = { x: 50, y: 100, w: 200, h: 120 };
  const srcDoc = await PDFLib.PDFDocument.create();
  const page = srcDoc.addPage([400, 300]);
  page.drawRectangle({ x: 0, y: 0, width: 400, height: 300,
    color: PDFLib.rgb(0.05, 0.05, 0.2) });
  const embedded = await srcDoc.embedPng(pngBytes);
  page.drawImage(embedded, { x: orig.x, y: orig.y, width: orig.w, height: orig.h });
  const srcBytes = await srcDoc.save();
  const srcContent = (await pageContentText(srcBytes)).text;
  ok((srcContent.match(/ cm/g) || []).length >= 4,
    '來源確為多段 cm 格式（pdf-lib 輸出）');

  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const warnings = [];
  const ann = { type: 'imageedit', x: 150, y: 140, w: 200, h: 120,
    orig: { ...orig }, dataUrl, opacity: 1, rotation: 0,
    origDataHash: ImageCore.dataUrlHash(dataUrl) };
  const out1 = await ExportCore.buildPdf({
    PDFLib, fontkit, fontBytes, sources: [srcBytes],
    pages: [{ src: 0, srcIndex: 0, blank: false, rot: 0, anns: [ann] }],
    onWarning: m => warnings.push(m)
  });
  ok(warnings.length === 0, '拖曳存檔無警告 ' + warnings.join('|'));
  const reopened1 = await pageContentText(out1);
  approxRect(placementOf(reopened1.text), { x: 150, y: 140, w: 200, h: 120 },
    '拖曳→存檔→重開：內容串流落點正確、圖片不消失');
  ok((reopened1.text.match(/\/\S+ Do/g) || []).length === 1,
    '拖曳→存檔→重開：圖片只繪製一次');
  ok(!/(^|\s)1 1 1 rg/.test(reopened1.text),
    '拖曳→存檔→重開：沒有白色矩形填色');
  approxRect(await renderedImageRect(pdfjs, out1),
    { x: 150, y: 140, w: 200, h: 120 },
    '拖曳→存檔→重開：pdf.js 渲染落點正確');

  // 第二次拖曳：來源是本程式剛存出的多段 cm 格式，再移動＋縮放
  const ann2 = { ...ann, x: 30, y: 60, w: 100, h: 60,
    orig: { x: 150, y: 140, w: 200, h: 120 } };
  const warnings2 = [];
  const out2 = await ExportCore.buildPdf({
    PDFLib, fontkit, fontBytes, sources: [out1],
    pages: [{ src: 0, srcIndex: 0, blank: false, rot: 0, anns: [ann2] }],
    onWarning: m => warnings2.push(m)
  });
  ok(warnings2.length === 0, '第二次拖曳存檔無警告 ' + warnings2.join('|'));
  const reopened2 = await pageContentText(out2);
  approxRect(placementOf(reopened2.text), { x: 30, y: 60, w: 100, h: 60 },
    '第二次拖曳（本程式存出格式）→存檔→重開：落點正確');
  approxRect(await renderedImageRect(pdfjs, out2),
    { x: 30, y: 60, w: 100, h: 60 },
    '第二次拖曳→存檔→重開：pdf.js 渲染落點正確');

  console.log('\nimage-move-cm-chain-test: ' + passed + ' passed');
})().catch(e => { console.error('FAIL', e); process.exit(1); });
