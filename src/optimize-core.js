/* 進階 PDF 最佳化核心：支援物件串流壓縮、內嵌圖片降取樣與 JPEG 重壓縮、
   灰階內容轉換、移除頁面縮圖（/Thumb）與中繼資料（/Info 與 XMP /Metadata
   整段移除並存檔後驗證），並提供最佳化前後體積分析報告。圖片收集會遞迴
   深入頁面內容的巢狀 Form XObject（多層），分析計數與重壓縮都含巢狀圖。
   範圍邊界：註解外觀串流（Annots /AP）、Pattern、Type3 字型 CharProcs
   內的圖片不掃描——不改動註解／簽章外觀，也不無聲擴大風險；分析數字
   同樣不含這些位置。純邏輯，Node 與瀏覽器共用。
   安全邊界：非 /DeviceRGB、/DeviceGray 圖片（如 CMYK/ICC/Lab/Separation）
   一律不碰、原樣保留，避免瀏覽器解碼 CMYK JPEG 反相/偏色後寫回 RGB；
   加密輸入一律拒絕（ignoreEncryption 載入後存檔會產出未加密、甚至損壞的
   輸出），須先解密再最佳化，輸出為未加密檔。灰階不豁免膨脹保護：
   轉灰後比原圖大就不替換。 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.OptimizeCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function numVal(v) {
    if (!v) return 0;
    if (typeof v.asNumber === 'function') return v.asNumber();
    if (typeof v.numberValue === 'function') return v.numberValue();
    return Number(v) || 0;
  }

  function nameVal(v) {
    if (!v) return '';
    if (typeof v.asString === 'function') return v.asString();
    return String(v);
  }

  function filterNameOf(dict, ctx, PDFName) {
    var f = dict.get(PDFName.of('Filter'));
    if (!f) return '';
    var resolved = ctx.lookup(f) || f;
    if (resolved && typeof resolved.asArray === 'function') {
      var arr = resolved.asArray();
      if (arr.length === 1) return nameVal(ctx.lookup(arr[0]) || arr[0]);
      return arr.map(function (x) { return nameVal(ctx.lookup(x) || x); }).join('+');
    }
    return nameVal(resolved);
  }

  function colorSpaceNameOf(dict, ctx, PDFName) {
    var cs = dict.get(PDFName.of('ColorSpace'));
    if (!cs) return '';
    var resolved = ctx.lookup(cs) || cs;
    if (resolved && typeof resolved.asArray === 'function') {
      var arr = resolved.asArray();
      return arr.length ? nameVal(ctx.lookup(arr[0]) || arr[0]) : '';
    }
    return nameVal(resolved);
  }

  /* 收集文件所有頁面中的唯一內嵌圖片 XObject 資訊，遞迴深入巢狀
     Form XObject（圖片常被包在表單／群組 Form 裡，只掃頁面直接
     Resources 會漏掉、最佳化不到，分析計數也少算）。
     - Form 無自己的 /Resources 時依 PDF 規格繼承上層 Resources。
     - 循環參照（Form 參照自己或互相參照、或經繼承 Resources 繞回）
       以「目前路徑上的祖先 Form」擋下，不卡死；同一 Form 在不同頁
       以不同頁面尺寸再出現時仍會重掃，讓共用圖片的 pageW/pageH
       取最大值，避免用小頁尺寸過度降取樣大頁上同一張圖。
     - 同一圖片 ref 去重只收一次（共用圖片只重壓縮／替換一次，
       避免重複改寫）；pageW/pageH 各取出現過的最大值。
     - 被別張圖當 /SMask 或 /Mask 參照的圖片也標 hasMask 跳過：
       它若同時掛在 Resources 裡被當一般圖重壓成 JPEG，透明遮罩
       就被壓壞了（巢狀 Form 的 Resources 常同時掛本體與遮罩）。 */
  function collectEmbeddedImages(doc, PDFLib) {
    var PDFName = PDFLib.PDFName;
    var ctx = doc.context;
    var byKey = new Map(); /* 圖片 ref key -> 收集結果（去重＋尺寸取大） */
    var out = [];
    var maskTargetKeys = new Set(); /* 被當 SMask/Mask 參照的圖片 ref key */
    /* 已掃過的 Form：key = form ref + 實際生效的 Resources 身分
       （無自有 Resources 的 Form 在不同上層下繼承到不同 Resources，
       名稱解析結果不同，不能只用 form ref 判重）。值為掃過的最大
       頁面寬高；新出現的頁面若寬高都不大於已掃過的，結果不會變，
       直接跳過，避免共用 Form 的 DAG 形參照指數膨脹。 */
    var visitedForms = new Map();
    var dictIds = new WeakMap(); /* 直接字典物件的身分編號 */
    var nextDictId = 1;
    var MAX_FORM_DEPTH = 100; /* 病態深鏈防堆疊溢位；正常檔案遠低於此 */

    function refKey(ref) {
      return ref && ref.objectNumber != null
        ? (ref.objectNumber + ':' + ref.generationNumber) : null;
    }
    /* Resources 值的身分：間接參照用 ref，直接字典用物件身分 */
    function resIdentity(rawRes, resDict) {
      var k = refKey(rawRes);
      if (k) return 'ref:' + k;
      if (!dictIds.has(resDict)) dictIds.set(resDict, nextDictId++);
      return 'dict:' + dictIds.get(resDict);
    }

    function recordImage(ref, key, obj, pageIndex, pageW, pageH) {
      var existing = byKey.get(key);
      if (existing) {
        if (pageW > existing.pageW) existing.pageW = pageW;
        if (pageH > existing.pageH) existing.pageH = pageH;
        return;
      }
      /* 記下本圖的遮罩參照目標，掃完後統一標記（目標可能先被收集） */
      ['SMask', 'Mask'].forEach(function (n) {
        var mk = refKey(obj.dict.get(PDFName.of(n)));
        if (mk) maskTargetKeys.add(mk);
      });
      var raw = obj.getContents();
      var entry = {
        ref: ref,
        stream: obj,
        pageIndex: pageIndex,
        pageW: pageW,
        pageH: pageH,
        width: numVal(ctx.lookup(obj.dict.get(PDFName.of('Width')))),
        height: numVal(ctx.lookup(obj.dict.get(PDFName.of('Height')))),
        bitsPerComponent: numVal(ctx.lookup(obj.dict.get(PDFName.of('BitsPerComponent')))) || 8,
        filter: filterNameOf(obj.dict, ctx, PDFName),
        colorSpace: colorSpaceNameOf(obj.dict, ctx, PDFName),
        hasMask: !!(obj.dict.get(PDFName.of('SMask')) || obj.dict.get(PDFName.of('Mask')) ||
          obj.dict.get(PDFName.of('ImageMask'))),
        hasDecodeParms: !!obj.dict.get(PDFName.of('DecodeParms')),
        hasCustomDecode: !!obj.dict.get(PDFName.of('Decode')),
        rawBytes: raw,
        rawLength: raw ? raw.length : 0
      };
      byKey.set(key, entry);
      out.push(entry);
    }

    /* 掃一份 Resources 的 XObject：圖片收集、Form 遞迴。
       ancestors 為目前路徑上的 Form ref key 集合（循環參照防護）。 */
    function walkResources(resDict, resId, pageIndex, pageW, pageH, ancestors, depth) {
      var xobjs = ctx.lookup(resDict.get(PDFName.of('XObject')));
      if (!xobjs || typeof xobjs.entries !== 'function') return;
      xobjs.entries().forEach(function (pair) {
        var ref = pair[1];
        var key = refKey(ref);
        if (!key) return;
        var obj = ctx.lookup(ref);
        if (!obj || !obj.dict || typeof obj.getContents !== 'function') return;
        var subtype = nameVal(ctx.lookup(obj.dict.get(PDFName.of('Subtype'))));
        if (subtype === '/Image') {
          recordImage(ref, key, obj, pageIndex, pageW, pageH);
          return;
        }
        if (subtype !== '/Form') return;
        if (ancestors.has(key)) return; /* 循環參照：已在目前路徑上 */
        if (depth >= MAX_FORM_DEPTH) return;
        /* Form 實際生效的 Resources：自有優先，無則繼承上層（規格） */
        var rawFormRes = obj.dict.get(PDFName.of('Resources'));
        var formRes = rawFormRes ? ctx.lookup(rawFormRes) : null;
        var effRes = (formRes && typeof formRes.get === 'function') ? formRes : resDict;
        var effResId = effRes === resDict ? resId : resIdentity(rawFormRes, effRes);
        var visitKey = key + '|' + effResId;
        var visited = visitedForms.get(visitKey);
        if (visited && pageW <= visited.pageW && pageH <= visited.pageH) return;
        visitedForms.set(visitKey, {
          pageW: Math.max(pageW, visited ? visited.pageW : 0),
          pageH: Math.max(pageH, visited ? visited.pageH : 0)
        });
        ancestors.add(key);
        walkResources(effRes, effResId, pageIndex, pageW, pageH, ancestors, depth + 1);
        ancestors.delete(key);
      });
    }

    var pageCount = doc.getPageCount();
    for (var pi = 0; pi < pageCount; pi++) {
      var page = doc.getPage(pi);
      var size = page.getSize();
      /* 頁面 Resources 可繼承自 Pages 樹節點，往上找（與 Form 繼承同理） */
      var node = page.node;
      var rawRes = null;
      var res = null;
      var seenNodes = new Set(); /* 壞檔的 Parent 循環防護 */
      while (node && typeof node.get === 'function' && !seenNodes.has(node)) {
        seenNodes.add(node);
        rawRes = node.get(PDFName.of('Resources'));
        if (rawRes) { res = ctx.lookup(rawRes); break; }
        node = ctx.lookup(node.get(PDFName.of('Parent')));
      }
      if (!res || typeof res.get !== 'function') continue;
      walkResources(res, resIdentity(rawRes, res), pi, size.width, size.height, new Set(), 0);
    }
    /* 被當遮罩參照的圖片一律標 hasMask（重壓縮時跳過，保透明） */
    out.forEach(function (im) {
      if (maskTargetKeys.has(refKey(im.ref))) im.hasMask = true;
    });
    return out;
  }

  /* 計算目標降取樣尺寸（不放大，僅於超過頁面尺寸 × targetDpi 時縮小） */
  function computeTargetDims(imgW, imgH, pageW, pageH, targetDpi) {
    if (!imgW || !imgH) return { width: imgW, height: imgH, scaled: false };
    var dpi = Math.max(50, Math.min(600, Number(targetDpi) || 150));
    var maxW = Math.max(64, Math.round((pageW / 72) * dpi));
    var maxH = Math.max(64, Math.round((pageH / 72) * dpi));
    if (imgW <= maxW && imgH <= maxH) return { width: imgW, height: imgH, scaled: false };
    var ratio = Math.min(maxW / imgW, maxH / imgH);
    return {
      width: Math.max(1, Math.round(imgW * ratio)),
      height: Math.max(1, Math.round(imgH * ratio)),
      scaled: true
    };
  }

  /* 分析 PDF 體積結構：圖片總大小、頁面縮圖、中繼資料 */
  async function analyzePdfSize(PDFLib, pdfBytes) {
    var u8 = pdfBytes instanceof Uint8Array ? pdfBytes : new Uint8Array(pdfBytes || 0);
    /* updateMetadata:false：否則載入當下 pdf-lib 就自動建立 /Info，
       hasMetadata 永遠為真、分析失真。 */
    var doc = await PDFLib.PDFDocument.load(u8, { ignoreEncryption: true, updateMetadata: false });
    var PDFName = PDFLib.PDFName;
    var imgs = collectEmbeddedImages(doc, PDFLib);
    var imageBytes = 0;
    imgs.forEach(function (im) { imageBytes += im.rawLength; });
    var thumbCount = 0;
    for (var i = 0; i < doc.getPageCount(); i++) {
      if (doc.getPage(i).node.get(PDFName.of('Thumb'))) thumbCount++;
    }
    var hasMetadata = !!(doc.catalog.get(PDFName.of('Metadata')) ||
      (doc.context.trailerInfo && doc.context.trailerInfo.Info));
    var unsupportedColorSpaceCount = imgs.filter(function (im) {
      return im.colorSpace && im.colorSpace !== '/DeviceRGB' && im.colorSpace !== '/DeviceGray';
    }).length;
    return {
      totalBytes: u8.length,
      pageCount: doc.getPageCount(),
      imageCount: imgs.length,
      imageBytes: imageBytes,
      thumbCount: thumbCount,
      hasMetadata: hasMetadata,
      isEncrypted: !!doc.isEncrypted,
      unsupportedColorSpaceCount: unsupportedColorSpaceCount
    };
  }

  /* 執行進階最佳化 */
  async function optimizePdf(params) {
    params = params || {};
    var PDFLib = params.PDFLib;
    var pdfBytes = params.pdfBytes instanceof Uint8Array
      ? params.pdfBytes : new Uint8Array(params.pdfBytes || 0);
    var opts = Object.assign({
      useObjectStreams: true,
      recompressImages: true,
      targetDpi: 150,
      jpegQuality: 0.75,
      grayscale: false,
      stripMetadata: false,
      stripThumbnails: true
    }, params.opts || {});
    var recompressImage = typeof params.recompressImage === 'function' ? params.recompressImage : null;
    var onProgress = typeof params.onProgress === 'function' ? params.onProgress : null;

    var doc = await PDFLib.PDFDocument.load(pdfBytes, { ignoreEncryption: true });
    var PDFName = PDFLib.PDFName;
    var ctx = doc.context;
    var warnings = [];
    /* 加密檔防呆：ignoreEncryption 只是讓 pdf-lib 不擋載入，串流仍是密文；
       直接存檔會得到未加密且內容損壞的輸出。核心一律拒絕、不產出檔案，
       呼叫端須先以密碼解密（輸出為未加密檔，要再加密請走加密另存）。 */
    if (doc.isEncrypted) {
      throw new Error('此 PDF 已加密，最佳化已停止，未產生輸出：直接最佳化會得到未加密且可能損壞的檔案。' +
        '請先以密碼開啟／解密後再最佳化；最佳化輸出為未加密檔，如需密碼請再用加密另存。');
    }

    var imagesProcessed = 0;
    var imagesShrunk = 0;
    var imageBytesSaved = 0;
    var imagesSkippedColorSpace = 0;
    var imagesSkippedBloat = 0;

    if (opts.recompressImages && recompressImage) {
      var imgs = collectEmbeddedImages(doc, PDFLib);
      for (var i = 0; i < imgs.length; i++) {
        var im = imgs[i];
        if (onProgress) onProgress((i + 1) / Math.max(1, imgs.length), i + 1, imgs.length);
        /* CMYK/ICC/Lab/Separation 等非 RGB/灰階不碰：DCTDecode 走瀏覽器
           <img> 解碼時 Adobe CMYK JPEG 可能反相/偏色，寫回 DeviceRGB 就
           把印刷檔顏色改掉還不自知。原樣保留並計數回報。 */
        if (im.colorSpace && im.colorSpace !== '/DeviceRGB' && im.colorSpace !== '/DeviceGray') {
          imagesSkippedColorSpace++;
          continue;
        }
        // 跳過遮罩／透明通道圖片、極小圖示、自訂 Decode 或帶 DecodeParms（如 PNG Predictor）的串流
        if (im.hasMask || im.hasCustomDecode || (im.width <= 32 && im.height <= 32)) continue;
        // 僅處理標準 DCTDecode（JPEG）、FlateDecode（無 Predictor）或未壓縮且 8-bit 圖片
        if (im.bitsPerComponent !== 8) continue;
        if (im.filter && im.filter !== '/DCTDecode' && im.filter !== '/FlateDecode') continue;
        if (im.filter !== '/DCTDecode' && im.hasDecodeParms) continue;
        var tgt = computeTargetDims(im.width, im.height, im.pageW, im.pageH, opts.targetDpi);
        imagesProcessed++;
        var res = null;
        try {
          res = await recompressImage({
            stream: im.stream,
            rawBytes: im.rawBytes,
            rawLength: im.rawLength,
            filter: im.filter,
            colorSpace: im.colorSpace,
            bitsPerComponent: im.bitsPerComponent,
            width: im.width,
            height: im.height,
            targetW: tgt.width,
            targetH: tgt.height,
            scaled: tgt.scaled,
            quality: Math.max(0.25, Math.min(0.95, Number(opts.jpegQuality) || 0.75)),
            grayscale: !!opts.grayscale
          });
        } catch (e) { res = null; }
        if (!res || !res.jpegBytes || !res.jpegBytes.length) continue;
        /* 膨脹保護不豁免灰階：勾灰階只是內容轉灰（canvas JPEG 仍是
           RGB 三通道封裝），若結果比原圖大就保留原圖，不為了灰階讓
           檔案變大。未縮圖須真的更小；已縮圖容許 15% 內誤差。 */
        if (!tgt.scaled && res.jpegBytes.length >= im.rawLength) { imagesSkippedBloat++; continue; }
        if (tgt.scaled && res.jpegBytes.length > im.rawLength * 1.15) { imagesSkippedBloat++; continue; }

        var newDict = ctx.obj({
          Type: 'XObject',
          Subtype: 'Image',
          Width: res.width || tgt.width,
          Height: res.height || tgt.height,
          ColorSpace: res.isGrayscale ? 'DeviceGray' : 'DeviceRGB',
          BitsPerComponent: 8,
          Filter: 'DCTDecode',
          Length: res.jpegBytes.length
        });
        var newStream = PDFLib.PDFRawStream.of(newDict, res.jpegBytes);
        ctx.assign(im.ref, newStream);
        imagesShrunk++;
        imageBytesSaved += Math.max(0, im.rawLength - res.jpegBytes.length);
      }
    }

    var thumbsRemoved = 0;
    if (opts.stripThumbnails) {
      for (var p = 0; p < doc.getPageCount(); p++) {
        var pgNode = doc.getPage(p).node;
        if (pgNode.get(PDFName.of('Thumb'))) {
          pgNode.delete(PDFName.of('Thumb'));
          thumbsRemoved++;
        }
      }
    }

    var metadataStripped = false;
    if (opts.stripMetadata) {
      /* 真移除，不是清空欄位：刪 catalog /Metadata（XMP）與 /PieceInfo，
         並刪 trailer /Info 參照與其物件本身。只刪 trailer 參照不夠——
         孤兒 Info 物件仍會被序列化進輸出（標題/作者/日期還在檔裡）；
         只 setTitle('') 更是鍵與日期都留著。 */
      var metaRef = doc.catalog.get(PDFName.of('Metadata'));
      if (metaRef) {
        doc.catalog.delete(PDFName.of('Metadata'));
        if (metaRef.objectNumber != null && typeof ctx.delete === 'function') ctx.delete(metaRef);
      }
      if (doc.catalog.get(PDFName.of('PieceInfo'))) doc.catalog.delete(PDFName.of('PieceInfo'));
      var infoRef = ctx.trailerInfo && ctx.trailerInfo.Info;
      if (infoRef) {
        delete ctx.trailerInfo.Info;
        if (infoRef.objectNumber != null && typeof ctx.delete === 'function') ctx.delete(infoRef);
      }
      metadataStripped = true;
    }

    var outBytes = await doc.save({ useObjectStreams: opts.useObjectStreams !== false });
    if (opts.stripMetadata) {
      /* 存檔後重開驗證真移除（注意：getTitle() 等 getter 會自動重建
         /Info，必須先看 trailerInfo/catalog 本身）。驗證不過就不宣稱
         已移除，改以警告誠實回報。 */
      try {
        var verifyDoc = await PDFLib.PDFDocument.load(outBytes, { updateMetadata: false });
        var infoGone = !(verifyDoc.context.trailerInfo && verifyDoc.context.trailerInfo.Info);
        var xmpGone = !verifyDoc.catalog.get(PDFName.of('Metadata'));
        if (!infoGone || !xmpGone) {
          metadataStripped = false;
          warnings.push('中繼資料未能完全移除（/Info 或 XMP 仍在輸出中），請勿以此檔作隱私用途。');
        }
      } catch (e) {
        metadataStripped = false;
        warnings.push('中繼資料移除後無法驗證輸出，請勿以此檔作隱私用途。');
      }
    }
    if (imagesSkippedColorSpace > 0)
      warnings.push('有 ' + imagesSkippedColorSpace + ' 張非 RGB/灰階圖片（如 CMYK）未重壓縮，原樣保留，避免顏色反相或偏色。');
    if (opts.grayscale && imagesSkippedBloat > 0)
      warnings.push('有 ' + imagesSkippedBloat + ' 張圖片轉灰階後反而變大，已保留原圖（檔案不膨脹優先）。');
    var beforeBytes = pdfBytes.length;
    var afterBytes = outBytes.length;
    var savedBytes = Math.max(0, beforeBytes - afterBytes);
    var savedPercent = beforeBytes > 0 ? Math.round((savedBytes / beforeBytes) * 1000) / 10 : 0;

    return {
      bytes: outBytes,
      beforeBytes: beforeBytes,
      afterBytes: afterBytes,
      savedBytes: savedBytes,
      savedPercent: savedPercent,
      imagesProcessed: imagesProcessed,
      imagesShrunk: imagesShrunk,
      imageBytesSaved: imageBytesSaved,
      imagesSkippedColorSpace: imagesSkippedColorSpace,
      imagesSkippedBloat: imagesSkippedBloat,
      thumbsRemoved: thumbsRemoved,
      metadataStripped: metadataStripped,
      warnings: warnings
    };
  }

  return {
    analyzePdfSize: analyzePdfSize,
    collectEmbeddedImages: collectEmbeddedImages,
    computeTargetDims: computeTargetDims,
    optimizePdf: optimizePdf
  };
});
