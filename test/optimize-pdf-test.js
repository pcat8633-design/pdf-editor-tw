/* 進階 PDF 最佳化測試：體積分析、圖片降取樣與重壓縮、SMask 保留、
   /Thumb 與 metadata 移除、不膨脹保護，以及存檔重開底層驗證。 */
'use strict';
const assert = require('assert');
const zlib = require('zlib');
const PDFLib = require('pdf-lib');
const OptimizeCore = require('../src/optimize-core.js');

let passed = 0;
function ok(cond, msg) {
  assert.strictEqual(!!cond, true, msg);
  passed++;
}

function makeFakeJpeg(len) {
  // 合法 SOI (FF D8) + APP0 + EOI (FF D9) 最小結構，供底層 PDFRawStream 儲存重開驗證
  const n = Math.max(16, len);
  const b = Buffer.alloc(n, 0x42);
  b[0] = 0xff; b[1] = 0xd8; b[2] = 0xff; b[3] = 0xe0;
  b[n - 2] = 0xff; b[n - 1] = 0xd9;
  return new Uint8Array(b);
}

async function buildSamplePdf() {
  const doc = await PDFLib.PDFDocument.create();
  doc.setTitle('機密測試報告');
  doc.setAuthor('Tester');
  doc.setSubject('Optimization Audit');
  doc.setKeywords(['pdf', 'optimize']);
  const page = doc.addPage([595, 842]); // A4 ~ 8.26" x 11.69"
  const ctx = doc.context;

  // 1) 1600x1200 FlateDecode RGB 大圖（含漸層雜訊，壓縮後仍數百 KB）
  const w1 = 1600, h1 = 1200;
  const raw1 = Buffer.alloc(w1 * h1 * 3);
  for (let i = 0; i < raw1.length; i++) raw1[i] = (i * 37 + (i >> 7)) & 0xff;
  const flate1 = zlib.deflateSync(raw1);
  const img1Dict = ctx.obj({
    Type: 'XObject', Subtype: 'Image', Width: w1, Height: h1,
    ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'FlateDecode', Length: flate1.length
  });
  const img1Ref = ctx.register(PDFLib.PDFRawStream.of(img1Dict, new Uint8Array(flate1)));

  // 2) 含 SMask 透明遮罩的圖片（必須跳過，不能破壞透明）
  const smaskRaw = zlib.deflateSync(Buffer.alloc(200 * 200, 128));
  const smaskRef = ctx.register(PDFLib.PDFRawStream.of(ctx.obj({
    Type: 'XObject', Subtype: 'Image', Width: 200, Height: 200,
    ColorSpace: 'DeviceGray', BitsPerComponent: 8, Filter: 'FlateDecode', Length: smaskRaw.length
  }), new Uint8Array(smaskRaw)));
  const img2Raw = zlib.deflateSync(Buffer.alloc(200 * 200 * 3, 200));
  const img2Ref = ctx.register(PDFLib.PDFRawStream.of(ctx.obj({
    Type: 'XObject', Subtype: 'Image', Width: 200, Height: 200,
    ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'FlateDecode',
    SMask: smaskRef, Length: img2Raw.length
  }), new Uint8Array(img2Raw)));

  // 掛到頁面 Resources /XObject
  const xobjDict = ctx.obj({ Im1: img1Ref, Im2: img2Ref });
  const resDict = ctx.obj({ XObject: xobjDict });
  page.node.set(PDFLib.PDFName.of('Resources'), resDict);

  // 3) 頁面縮圖 /Thumb
  const thumbData = new Uint8Array(2048).fill(0xaa);
  const thumbRef = ctx.register(PDFLib.PDFRawStream.of(ctx.obj({
    Type: 'XObject', Subtype: 'Image', Width: 64, Height: 64,
    ColorSpace: 'DeviceGray', BitsPerComponent: 8, Length: thumbData.length
  }), thumbData));
  page.node.set(PDFLib.PDFName.of('Thumb'), thumbRef);

  return doc.save({ useObjectStreams: false });
}

(async () => {
  // 1. computeTargetDims
  const d1 = OptimizeCore.computeTargetDims(2400, 3200, 595, 842, 150);
  ok(d1.scaled === true, 'high-res image should be downsampled');
  ok(d1.width <= Math.round((595 / 72) * 150) && d1.height <= Math.round((842 / 72) * 150),
    'downsampled dims stay within target DPI bounds');

  const d2 = OptimizeCore.computeTargetDims(600, 800, 595, 842, 150);
  ok(d2.scaled === false && d2.width === 600 && d2.height === 800,
    'smaller image must never be upscaled');

  // 2. analyzePdfSize
  const sampleBytes = await buildSamplePdf();
  const report = await OptimizeCore.analyzePdfSize(PDFLib, sampleBytes);
  ok(report.pageCount === 1, 'analyzePdfSize pageCount=1');
  ok(report.imageCount === 2, 'analyzePdfSize detects 2 page XObject images');
  ok(report.thumbCount === 1, 'analyzePdfSize detects 1 /Thumb');
  ok(report.hasMetadata === true, 'analyzePdfSize detects metadata');
  ok(report.imageBytes > 50000, 'analyzePdfSize sums raw image bytes');

  // 3. optimizePdf 完整流程 + 存檔重開驗證
  const seenCalls = [];
  const opt = await OptimizeCore.optimizePdf({
    PDFLib,
    pdfBytes: sampleBytes,
    opts: {
      useObjectStreams: true,
      recompressImages: true,
      targetDpi: 100,
      jpegQuality: 0.72,
      grayscale: false,
      stripMetadata: true,
      stripThumbnails: true
    },
    recompressImage: async (info) => {
      seenCalls.push(info);
      return {
        jpegBytes: makeFakeJpeg(4096),
        width: info.targetW,
        height: info.targetH,
        isGrayscale: false
      };
    }
  });

  ok(seenCalls.length === 1, 'only non-SMask image passed to recompressImage');
  ok(seenCalls[0].width === 1600 && seenCalls[0].height === 1200, 'recompressImage received Im1');
  ok(seenCalls[0].scaled === true && seenCalls[0].targetW < 1600, 'Im1 downsampled for 100 DPI');
  ok(opt.imagesShrunk === 1, 'imagesShrunk === 1');
  ok(opt.thumbsRemoved === 1, 'thumbsRemoved === 1');
  ok(opt.metadataStripped === true, 'metadataStripped === true');
  ok(opt.afterBytes < opt.beforeBytes && opt.savedPercent > 50,
    'optimized PDF is significantly smaller than original');

  // 存檔後重開底層驗證
  const reopened = await PDFLib.PDFDocument.load(opt.bytes);
  ok(reopened.getPageCount() === 1, 'reopened optimized PDF has 1 page');
  ok(!reopened.getPage(0).node.get(PDFLib.PDFName.of('Thumb')), 'reopened PDF has no /Thumb');
  ok(!reopened.getTitle() && !reopened.getAuthor(), 'reopened PDF metadata cleared');

  const reopenedImgs = OptimizeCore.collectEmbeddedImages(reopened, PDFLib);
  ok(reopenedImgs.length === 2, 'reopened PDF still has both images');
  const mainImg = reopenedImgs.find(im => !im.hasMask);
  const maskImg = reopenedImgs.find(im => im.hasMask);
  ok(mainImg && mainImg.filter === '/DCTDecode', 'main image rewritten as /DCTDecode');
  ok(mainImg.width === seenCalls[0].targetW && mainImg.height === seenCalls[0].targetH,
    'main image dimensions updated in PDF stream dict');
  ok(mainImg.rawLength === 4096, 'main image stream bytes replaced');
  ok(maskImg && maskImg.filter === '/FlateDecode' && maskImg.width === 200,
    'SMask image preserved untouched');

  // 4. 不膨脹保護：未縮圖且重壓後更大時，不應替換
  const noBloat = await OptimizeCore.optimizePdf({
    PDFLib,
    pdfBytes: sampleBytes,
    opts: {
      useObjectStreams: true,
      recompressImages: true,
      targetDpi: 300, // 1600x1200 在 300 DPI 下不縮圖
      jpegQuality: 0.95,
      grayscale: false,
      stripMetadata: false,
      stripThumbnails: false
    },
    recompressImage: async (info) => ({
      jpegBytes: makeFakeJpeg(info.rawLength + 50000),
      width: info.width,
      height: info.height,
      isGrayscale: false
    })
  });
  ok(noBloat.imagesShrunk === 0, 'never-bloat guard skips larger recompressed output');

  // 5. /DecodeParms（PNG Predictor）與自訂 /Decode 陣列必須跳過，避免壓壞影像
  const predDoc = await PDFLib.PDFDocument.create();
  const predPage = predDoc.addPage([595, 842]);
  const predCtx = predDoc.context;
  const predRaw = new Uint8Array(400 * 300 * 3 + 300);
  const predStream = PDFLib.PDFRawStream.of(predCtx.obj({
    Type: 'XObject', Subtype: 'Image', Width: 400, Height: 300,
    ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'FlateDecode',
    DecodeParms: predCtx.obj({ Predictor: 12, Colors: 3, BitsPerComponent: 8, Columns: 400 }),
    Length: predRaw.length
  }), predRaw);
  const decStream = PDFLib.PDFRawStream.of(predCtx.obj({
    Type: 'XObject', Subtype: 'Image', Width: 400, Height: 300,
    ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'DCTDecode',
    Decode: [1, 0, 1, 0, 1, 0],
    Length: 5000
  }), makeFakeJpeg(5000));
  const predRef = predCtx.register(predStream);
  const decRef = predCtx.register(decStream);
  predPage.node.set(PDFLib.PDFName.of('Resources'), predCtx.obj({
    XObject: predCtx.obj({ ImPred: predRef, ImDec: decRef })
  }));
  const predBytes = await predDoc.save({ useObjectStreams: false });
  let predCalls = 0;
  await OptimizeCore.optimizePdf({
    PDFLib, pdfBytes: predBytes,
    opts: { recompressImages: true, targetDpi: 72, jpegQuality: 0.7 },
    recompressImage: async () => { predCalls++; return { jpegBytes: makeFakeJpeg(100), width: 100, height: 75 }; }
  });
  ok(predCalls === 0, 'images with /DecodeParms (PNG Predictor) or custom /Decode are skipped safely');

  // 6. CMYK/ICC 等非 RGB/灰階圖片不碰（不進重壓縮、原樣保留、計數回報）
  const cmykDoc = await PDFLib.PDFDocument.create();
  const cmykPage = cmykDoc.addPage([595, 842]);
  const cmykCtx = cmykDoc.context;
  const cmykBytes = makeFakeJpeg(6000);
  const cmykRef = cmykCtx.register(PDFLib.PDFRawStream.of(cmykCtx.obj({
    Type: 'XObject', Subtype: 'Image', Width: 400, Height: 300,
    ColorSpace: 'DeviceCMYK', BitsPerComponent: 8, Filter: 'DCTDecode',
    Decode: [1, 0, 1, 0, 1, 0, 1, 0], Length: cmykBytes.length
  }), cmykBytes));
  const iccRef = cmykCtx.register(PDFLib.PDFRawStream.of(cmykCtx.obj({
    Type: 'XObject', Subtype: 'Image', Width: 400, Height: 300,
    ColorSpace: ['ICCBased', cmykRef], BitsPerComponent: 8, Filter: 'DCTDecode',
    Length: cmykBytes.length
  }), cmykBytes));
  const rgbRaw = zlib.deflateSync(Buffer.alloc(400 * 300 * 3, 90));
  const rgbRef = cmykCtx.register(PDFLib.PDFRawStream.of(cmykCtx.obj({
    Type: 'XObject', Subtype: 'Image', Width: 400, Height: 300,
    ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'FlateDecode', Length: rgbRaw.length
  }), new Uint8Array(rgbRaw)));
  cmykPage.node.set(PDFLib.PDFName.of('Resources'), cmykCtx.obj({
    XObject: cmykCtx.obj({ ImCmyk: cmykRef, ImIcc: iccRef, ImRgb: rgbRef })
  }));
  const cmykPdf = await cmykDoc.save({ useObjectStreams: false });
  const cmykSeen = [];
  const cmykOpt = await OptimizeCore.optimizePdf({
    PDFLib, pdfBytes: cmykPdf,
    opts: { recompressImages: true, targetDpi: 72, jpegQuality: 0.7, grayscale: true },
    recompressImage: async (info) => {
      cmykSeen.push(info.colorSpace);
      return { jpegBytes: makeFakeJpeg(800), width: info.targetW, height: info.targetH, isGrayscale: false };
    }
  });
  ok(cmykSeen.length === 1 && cmykSeen[0] === '/DeviceRGB',
    'CMYK/ICC images never reach recompressImage (no browser decode, no inversion)');
  ok(cmykOpt.imagesSkippedColorSpace === 2, 'skipped CMYK/ICC counted and reported');
  ok((cmykOpt.warnings || []).some(w => /CMYK/.test(w)), 'CMYK skip warning surfaced');
  const cmykReopened = await PDFLib.PDFDocument.load(cmykOpt.bytes);
  const cmykImgs = OptimizeCore.collectEmbeddedImages(cmykReopened, PDFLib);
  const cmykKept = cmykImgs.find(im => im.colorSpace === '/DeviceCMYK');
  ok(cmykKept && cmykKept.filter === '/DCTDecode' && cmykKept.rawLength === 6000 &&
    Buffer.from(cmykKept.rawBytes).equals(Buffer.from(cmykBytes)),
    'CMYK image bytes preserved untouched after optimize');

  // 7. 灰階不豁免膨脹保護：轉灰後變大就保留原圖（未縮圖與已縮圖兩路）
  const grayBloat = await OptimizeCore.optimizePdf({
    PDFLib, pdfBytes: sampleBytes,
    opts: { recompressImages: true, targetDpi: 300, jpegQuality: 0.95, grayscale: true },
    recompressImage: async (info) => ({
      jpegBytes: makeFakeJpeg(info.rawLength + 50000),
      width: info.width, height: info.height, isGrayscale: false
    })
  });
  ok(grayBloat.imagesShrunk === 0 && grayBloat.imagesSkippedBloat === 1,
    'grayscale result larger than original is not substituted (unscaled)');
  const grayBloatScaled = await OptimizeCore.optimizePdf({
    PDFLib, pdfBytes: sampleBytes,
    opts: { recompressImages: true, targetDpi: 72, jpegQuality: 0.95, grayscale: true },
    recompressImage: async (info) => ({
      jpegBytes: makeFakeJpeg(info.rawLength * 2),
      width: info.targetW, height: info.targetH, isGrayscale: false
    })
  });
  ok(grayBloatScaled.imagesShrunk === 0 && grayBloatScaled.imagesSkippedBloat === 1,
    'grayscale result >115% of original is not substituted (scaled)');

  // 8. metadata 真移除：/Info 物件與 trailer 參照、XMP 都不在輸出裡
  const metaDoc = await PDFLib.PDFDocument.create();
  metaDoc.setTitle('SecretTitleXYZ');
  metaDoc.setAuthor('SecretAuthorXYZ');
  metaDoc.addPage([300, 400]);
  const metaCtx = metaDoc.context;
  const xmp = new TextEncoder().encode('<x:xmpmeta>SecretXmpXYZ</x:xmpmeta>');
  const xmpRef = metaCtx.register(PDFLib.PDFRawStream.of(metaCtx.obj({
    Type: 'Metadata', Subtype: 'XML', Length: xmp.length
  }), xmp));
  metaDoc.catalog.set(PDFLib.PDFName.of('Metadata'), xmpRef);
  const metaPdf = await metaDoc.save({ useObjectStreams: false });
  for (const useObj of [false, true]) {
    const stripped = await OptimizeCore.optimizePdf({
      PDFLib, pdfBytes: metaPdf,
      opts: { useObjectStreams: useObj, recompressImages: false, stripMetadata: true }
    });
    ok(stripped.metadataStripped === true, 'metadataStripped verified (useObjectStreams=' + useObj + ')');
    const raw = Buffer.from(stripped.bytes).toString('latin1');
    ok(!/SecretXmpXYZ|Producer|CreationDate|ModDate/.test(raw),
      'no XMP/Producer/dates left in raw output (useObjectStreams=' + useObj + ')');
    const check = await PDFLib.PDFDocument.load(stripped.bytes, { updateMetadata: false });
    ok(!(check.context.trailerInfo && check.context.trailerInfo.Info),
      'trailer /Info really gone (useObjectStreams=' + useObj + ')');
    ok(!check.catalog.get(PDFLib.PDFName.of('Metadata')),
      'catalog /Metadata really gone (useObjectStreams=' + useObj + ')');
  }

  // 9. 加密檔核心防呆：拒絕並說明，不產出損壞/未加密輸出
  const { encryptPdf } = require('../src/protect.js');
  const encPdf = await encryptPdf(sampleBytes,
    { userPassword: 'open-secret', ownerPassword: 'owner-secret' });
  const encReport = await OptimizeCore.analyzePdfSize(PDFLib, encPdf);
  ok(encReport.isEncrypted === true, 'analyzePdfSize reports encrypted input');
  let encErr = null;
  try {
    await OptimizeCore.optimizePdf({ PDFLib, pdfBytes: encPdf, opts: { recompressImages: false } });
  } catch (e) { encErr = e; }
  ok(encErr && /已加密/.test(encErr.message) && /未產生輸出/.test(encErr.message),
    'encrypted input refused with honest message, no output produced');

  // 10. 巢狀 Form XObject 遞迴：2 層巢狀、Resources 繼承、循環參照、
  //     共用圖片去重＋頁面尺寸取最大、巢狀 CMYK 跳過、遮罩本體保護。
  //     （註解外觀 /AP 內的圖片不在掃描範圍，刻意不測不碰。）
  const nestDoc = await PDFLib.PDFDocument.create();
  const nCtx = nestDoc.context;
  const p1 = nestDoc.addPage([300, 400]);   // 小頁
  const p2 = nestDoc.addPage([1200, 900]);  // 大頁（共用圖出現在這裡）
  const mkImg = (w, h, colorSpace, extra) => {
    const raw = zlib.deflateSync(Buffer.alloc(w * h * 3, 120));
    return nCtx.register(PDFLib.PDFRawStream.of(nCtx.obj(Object.assign({
      Type: 'XObject', Subtype: 'Image', Width: w, Height: h,
      ColorSpace: colorSpace, BitsPerComponent: 8, Filter: 'FlateDecode',
      Length: raw.length
    }, extra || {})), new Uint8Array(raw)));
  };
  const mkForm = (resources, withRes) => {
    const body = new Uint8Array([0x71, 0x0a]); // "q\n"，內容不重要，測的是 Resources 結構
    const dict = { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 300, 400], Length: body.length };
    if (withRes !== false) dict.Resources = resources;
    return nCtx.register(PDFLib.PDFRawStream.of(nCtx.obj(dict), body));
  };
  // 2 層巢狀：page -> OuterForm -> InnerForm -> {深層 RGB 圖, 巢狀 CMYK 圖}
  const deepRef = mkImg(800, 600, 'DeviceRGB');
  const nestCmykBytes = makeFakeJpeg(6000);
  const nestCmykRef = nCtx.register(PDFLib.PDFRawStream.of(nCtx.obj({
    Type: 'XObject', Subtype: 'Image', Width: 400, Height: 300,
    ColorSpace: 'DeviceCMYK', BitsPerComponent: 8, Filter: 'DCTDecode',
    Length: nestCmykBytes.length
  }), nestCmykBytes));
  const innerFormRef = mkForm(nCtx.obj({
    XObject: nCtx.obj({ ImDeep: deepRef, ImCmyk: nestCmykRef })
  }));
  const outerFormRef = mkForm(nCtx.obj({ XObject: nCtx.obj({ Inner: innerFormRef }) }));
  // Resources 繼承：InnerNoRes 無自有 Resources，繼承 InheritOuter 的；
  // 繼承後又看得到 InnerNoRes 自己，靠祖先循環防護停下、圖片去重。
  const inhRef = mkImg(400, 300, 'DeviceRGB');
  const innerNoResRef = mkForm(null, false);
  const inheritOuterRef = mkForm(nCtx.obj({
    XObject: nCtx.obj({ InnerNoRes: innerNoResRef, ImInh: inhRef })
  }));
  // 循環參照：FormA <-> FormB 互相參照，圖在 FormB 裡
  const cycleImgRef = mkImg(500, 400, 'DeviceRGB');
  // 先建 FormB 佔位再回填 Resources（互相參照需要先有 ref）
  const formBRef = mkForm(nCtx.obj({ XObject: nCtx.obj({}) }));
  const formARef = mkForm(nCtx.obj({ XObject: nCtx.obj({ B: formBRef }) }));
  const formB = nCtx.lookup(formBRef);
  formB.dict.set(PDFLib.PDFName.of('Resources'), nCtx.obj({
    XObject: nCtx.obj({ A: formARef, ImCycle: cycleImgRef })
  }));
  // 共用圖片：小頁直接掛、大頁包在 Form 裡，同一 ref
  const sharedRef = mkImg(1000, 800, 'DeviceRGB');
  const sharedFormRef = mkForm(nCtx.obj({ XObject: nCtx.obj({ ImShared: sharedRef }) }));
  // 遮罩本體同時掛在 Form Resources：本體與帶 SMask 的圖都不可重壓
  const maskRef = mkImg(400, 300, 'DeviceGray');
  const baseRef = mkImg(400, 300, 'DeviceRGB', { SMask: maskRef });
  const maskFormRef = mkForm(nCtx.obj({
    XObject: nCtx.obj({ ImBase: baseRef, ImMask: maskRef })
  }));
  p1.node.set(PDFLib.PDFName.of('Resources'), nCtx.obj({
    XObject: nCtx.obj({
      Outer: outerFormRef, InheritOuter: inheritOuterRef, CycleA: formARef,
      ImShared: sharedRef, MaskForm: maskFormRef
    })
  }));
  p2.node.set(PDFLib.PDFName.of('Resources'), nCtx.obj({
    XObject: nCtx.obj({ SharedForm: sharedFormRef })
  }));
  const nestBytes = await nestDoc.save({ useObjectStreams: false });

  // analyze：計數含巢狀（深層/繼承/循環/共用只算一次/遮罩本體/巢狀 CMYK）
  const nestReport = await OptimizeCore.analyzePdfSize(PDFLib, nestBytes);
  ok(nestReport.imageCount === 7,
    'analyze counts nested-form images once each (deep+inh+cycle+shared+base+mask+cmyk=7), got ' + nestReport.imageCount);
  ok(nestReport.unsupportedColorSpaceCount === 1, 'analyze counts nested CMYK as unsupported');
  const nestDocLoaded = await PDFLib.PDFDocument.load(nestBytes);
  const nestImgs = OptimizeCore.collectEmbeddedImages(nestDocLoaded, PDFLib);
  ok(nestImgs.length === 7, 'collect dedupes shared/cyclic/inherited images');
  ok(nestReport.imageBytes === nestImgs.reduce((s, im) => s + im.rawLength, 0) &&
    nestReport.imageBytes > 6000, 'analyze imageBytes includes nested image bytes');
  const shared = nestImgs.find(im => im.width === 1000 && im.height === 800);
  ok(shared && shared.pageW === 1200 && shared.pageH === 900,
    'shared image pageW/pageH take the max across pages (no over-downsample)');
  const maskEntry = nestImgs.find(im => im.colorSpace === '/DeviceGray');
  ok(maskEntry && maskEntry.hasMask === true,
    'image referenced as SMask is marked hasMask even when listed in Resources');

  // optimize：mock 重壓縮只收到可處理的 4 張（深層/繼承/循環/共用），各一次
  const nestCalls = [];
  const nestOpt = await OptimizeCore.optimizePdf({
    PDFLib, pdfBytes: nestBytes,
    opts: { recompressImages: true, targetDpi: 150, jpegQuality: 0.7 },
    recompressImage: async (info) => {
      nestCalls.push(info);
      return { jpegBytes: makeFakeJpeg(64), width: info.targetW, height: info.targetH, isGrayscale: false };
    }
  });
  ok(nestCalls.length === 4,
    'recompress called once each for deep/inherited/cycle/shared, never CMYK/base/mask, got ' + nestCalls.length);
  ok(nestOpt.imagesShrunk === 4 && nestOpt.imagesSkippedColorSpace === 1,
    'nested CMYK skipped+counted, 4 nested/shared images shrunk');
  const deepCall = nestCalls.find(c => c.width === 800 && c.height === 600);
  ok(deepCall && deepCall.scaled === true && deepCall.targetW === 625,
    'deep image downsampled by its page size (300pt @150dpi = 625px)');
  const sharedCall = nestCalls.find(c => c.width === 1000);
  ok(sharedCall && sharedCall.scaled === false,
    'shared image not downsampled to small page (max page size wins)');

  // 存檔重開底層驗證：巢狀圖串流真的被換、CMYK/遮罩原樣、共用只換一次不損壞
  const nestReopened = await PDFLib.PDFDocument.load(nestOpt.bytes);
  const reImgs = OptimizeCore.collectEmbeddedImages(nestReopened, PDFLib);
  ok(reImgs.length === 7, 'reopened nested PDF still collects 7 images');
  const reDeep = reImgs.find(im => im.width === 625);
  ok(reDeep && reDeep.filter === '/DCTDecode' && reDeep.rawLength === 64,
    'deep nested image stream replaced (DCTDecode, new dims/bytes) after reopen');
  const reShared = reImgs.find(im => im.width === 1000 && im.height === 800);
  ok(reShared && reShared.filter === '/DCTDecode' && reShared.rawLength === 64,
    'shared image replaced exactly once and intact after reopen');
  const reCmyk = reImgs.find(im => im.colorSpace === '/DeviceCMYK');
  ok(reCmyk && reCmyk.rawLength === 6000 &&
    Buffer.from(reCmyk.rawBytes).equals(Buffer.from(nestCmykBytes)),
    'nested CMYK bytes preserved untouched');
  const reBase = reImgs.find(im => im.width === 400 && im.colorSpace === '/DeviceRGB' && im.hasMask);
  const reMask = reImgs.find(im => im.colorSpace === '/DeviceGray');
  ok(reBase && reBase.filter === '/FlateDecode' && reMask && reMask.filter === '/FlateDecode',
    'SMask base and mask body preserved untouched inside form');

  // 11. 同一個 Form 先掛小頁、再掛大頁：已掃過不能直接跳過，
  //     共用圖的 pageW/pageH 必須更新成大頁（visited 以尺寸判重）
  const sfDoc = await PDFLib.PDFDocument.create();
  const sfCtx = sfDoc.context;
  const sfSmall = sfDoc.addPage([300, 400]);
  const sfLarge = sfDoc.addPage([1200, 900]);
  const sfRaw = zlib.deflateSync(Buffer.alloc(1000 * 800 * 3, 90));
  const sfImgRef = sfCtx.register(PDFLib.PDFRawStream.of(sfCtx.obj({
    Type: 'XObject', Subtype: 'Image', Width: 1000, Height: 800,
    ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'FlateDecode',
    Length: sfRaw.length
  }), new Uint8Array(sfRaw)));
  const sfBody = new Uint8Array([0x71, 0x0a]);
  const sfFormRef = sfCtx.register(PDFLib.PDFRawStream.of(sfCtx.obj({
    Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 300, 400], Length: sfBody.length,
    Resources: sfCtx.obj({ XObject: sfCtx.obj({ Im: sfImgRef }) })
  }), sfBody));
  for (const pg of [sfSmall, sfLarge]) {
    pg.node.set(PDFLib.PDFName.of('Resources'), sfCtx.obj({
      XObject: sfCtx.obj({ SharedForm: sfFormRef })
    }));
  }
  const sfBytes = await sfDoc.save({ useObjectStreams: false });
  const sfImgs = OptimizeCore.collectEmbeddedImages(
    await PDFLib.PDFDocument.load(sfBytes), PDFLib);
  ok(sfImgs.length === 1 && sfImgs[0].pageW === 1200 && sfImgs[0].pageH === 900,
    'same form on small then large page: image collected once with max page size');

  console.log(`optimize-pdf-test: ${passed} passed, 0 failed`);
})().catch(err => {
  console.error(err);
  process.exit(1);
});
