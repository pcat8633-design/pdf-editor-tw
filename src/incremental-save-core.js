/* 增量儲存核心（#5）：在原 PDF 尾端（%%EOF 之後）僅附加新增／修改的物件與
   增量 xref / XRef 串流（含 /Prev 指標），完全不更動原始位元組區段 [0..origLen)，
   保留既有數位簽章的 ByteRange 摘要且大幅減少大檔儲存重寫成本。
   支援傳統 xref 表（PDF 1.4）與交叉參照串流（PDF 1.5+ /Type /XRef）。
   純邏輯，Node 與瀏覽器共用。 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.IncrementalSaveCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function bytesToLatin1(u8, start, end) {
    var s = Math.max(0, start || 0);
    var e = Math.min(u8.length, end == null ? u8.length : end);
    var out = '';
    for (var i = s; i < e; i += 8192) {
      out += String.fromCharCode.apply(null, u8.subarray(i, Math.min(e, i + 8192)));
    }
    return out;
  }

  function latin1ToBytes(str) {
    var u8 = new Uint8Array(str.length);
    for (var i = 0; i < str.length; i++) u8[i] = str.charCodeAt(i) & 0xff;
    return u8;
  }

  function concatBytes(parts) {
    var total = 0;
    for (var i = 0; i < parts.length; i++) total += parts[i].length;
    var out = new Uint8Array(total);
    var off = 0;
    for (var j = 0; j < parts.length; j++) {
      out.set(parts[j], off);
      off += parts[j].length;
    }
    return out;
  }

  /* 擷取最外層 << ... >> 字典字串（支援巢狀 << >> 與括號字串） */
  function extractDict(str, startIdx) {
    var i = str.indexOf('<<', startIdx || 0);
    if (i < 0) return null;
    var depth = 0, inParen = 0;
    for (var p = i; p < str.length - 1; p++) {
      var c = str[p], n = str[p + 1];
      if (inParen > 0) {
        if (c === '\\') { p++; continue; }
        if (c === '(') inParen++;
        else if (c === ')') inParen--;
        continue;
      }
      if (c === '(') { inParen = 1; continue; }
      if (c === '<' && n === '<') { depth++; p++; continue; }
      if (c === '>' && n === '>') {
        depth--; p++;
        if (depth === 0) return str.slice(i, p + 1);
      }
    }
    return null;
  }

  function parseDictFields(dictStr) {
    if (!dictStr) return {};
    var sizeM = /\/Size\s+(\d+)/.exec(dictStr);
    var rootM = /\/Root\s+(\d+\s+\d+\s+R)/.exec(dictStr);
    var infoM = /\/Info\s+(\d+\s+\d+\s+R)/.exec(dictStr);
    var prevM = /\/Prev\s+(\d+)/.exec(dictStr);
    var idM = /\/ID\s*(\[[^\]]*\])/.exec(dictStr);
    var encM = /\/Encrypt\b/.exec(dictStr);
    var typeXref = /\/Type\s*\/XRef\b/.test(dictStr);
    return {
      size: sizeM ? parseInt(sizeM[1], 10) : 0,
      rootRef: rootM ? rootM[1] : null,
      infoRef: infoM ? infoM[1] : null,
      prev: prevM ? parseInt(prevM[1], 10) : null,
      idArray: idM ? idM[1] : null,
      isEncrypted: !!encM,
      isXrefStream: typeXref
    };
  }

  /* 檢查原始 PDF 尾端 trailer 與交叉參照結構 */
  function inspectPdfTrailer(origBytes) {
    var u8 = origBytes instanceof Uint8Array ? origBytes : new Uint8Array(origBytes || 0);
    if (u8.length < 32) return { ok: false, reason: '無效的 PDF 檔案' };
    var tailLen = Math.min(u8.length, 8192);
    var tail = bytesToLatin1(u8, u8.length - tailLen, u8.length);
    var re = /startxref\s+(\d+)\s+%%EOF/g;
    var m, lastM = null;
    while ((m = re.exec(tail))) lastM = m;
    if (!lastM) return { ok: false, reason: '找不到 startxref / %%EOF 結構' };
    var prevXrefOffset = parseInt(lastM[1], 10);
    if (!isFinite(prevXrefOffset) || prevXrefOffset < 0 || prevXrefOffset >= u8.length) {
      return { ok: false, reason: 'startxref 位移超出檔案範圍' };
    }
    var headAtXref = bytesToLatin1(u8, prevXrefOffset, Math.min(u8.length, prevXrefOffset + 256));
    var trimmed = headAtXref.replace(/^\s+/, '');
    var fields = null;
    var isXrefStream = false;
    if (/^xref\b/.test(trimmed)) {
      var searchChunk = bytesToLatin1(u8, prevXrefOffset, u8.length);
      var trIdx = searchChunk.lastIndexOf('trailer');
      if (trIdx < 0) return { ok: false, reason: '找不到傳統 xref trailer 字典' };
      var dictStr = extractDict(searchChunk, trIdx);
      fields = parseDictFields(dictStr);
      isXrefStream = false;
    } else if (/^\d+\s+\d+\s+obj\b/.test(trimmed)) {
      var objChunk = bytesToLatin1(u8, prevXrefOffset, Math.min(u8.length, prevXrefOffset + 4096));
      var dictStr2 = extractDict(objChunk, 0);
      fields = parseDictFields(dictStr2);
      if (!fields.isXrefStream) return { ok: false, reason: '交叉參照位移未指向有效 xref 或 /Type /XRef 物件' };
      isXrefStream = true;
    } else {
      return { ok: false, reason: '無法辨識原始 PDF 的交叉參照格式' };
    }
    if (!fields.size || !fields.rootRef) {
      return { ok: false, reason: 'trailer 缺少必要欄位（/Size 或 /Root）' };
    }
    return {
      ok: true,
      prevXrefOffset: prevXrefOffset,
      isXrefStream: isXrefStream,
      size: fields.size,
      rootRef: fields.rootRef,
      infoRef: fields.infoRef,
      idArray: fields.idArray,
      isEncrypted: fields.isEncrypted
    };
  }

  /* 增量儲存真正能完整寫出的註解類型白名單。其餘類型（圖章 stamp、
     簽名 placeholder、校對 proof、表單欄位 formfield、表格 table、
     標註 callout 的引線等）若硬寫會降級成 FreeText 便箋、形狀與樣式
     靜默遺失，一律擋下改一般另存，不得靜默降級。 */
  var SUPPORTED_ANNOT_TYPES = ['note', 'text', 'typewriter', 'textblock',
    'highlight', 'underline', 'strikethrough', 'rect', 'cloud', 'ellipse',
    'line', 'arrow', 'measure', 'polygon', 'polyline', 'freehand',
    'freehighlight', 'link'];
  var ANNOT_TYPE_LABELS = {
    stamp: '圖章', placeholder: '簽名佔位', proof: '校對標記',
    formfield: '新增表單欄位', table: '表格', callout: '標註（含引線）',
    cover: '覆蓋改字', redact: '遮蔽', image: '圖片', signature: '手寫簽名',
    attachment: '附件圖示', imageedit: '圖片替換', watermark: '浮水印'
  };

  function stableStringify(v) {
    if (v == null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
    var keys = Object.keys(v).filter(function (k) { return k !== '_incrSavedHash'; }).sort();
    return '{' + keys.map(function (k) {
      return JSON.stringify(k) + ':' + stableStringify(v[k]);
    }).join(',') + '}';
  }

  /* 註解內容雜湊：開啟文件時對「檔案既有註解」做快照，存檔前比對
     是否被修改／刪除。增量儲存只會附加新註解、保留原註解，刪改
     既有註解若放行，刪掉的會復活、改過的會變兩份。 */
  function annotHash(a) {
    var s = stableStringify(a || {});
    var h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
    return h.toString(36) + ':' + s.length;
  }
  function annotSnapshot(pages) {
    var out = [];
    (pages || []).forEach(function (pg, pi) {
      ((pg && pg.anns) || []).forEach(function (a) {
        if (a && a.id != null) out.push({ page: pi, id: a.id, type: a.type, hash: annotHash(a) });
      });
    });
    return out;
  }

  function isEmptyValue(v) {
    return v == null || v === '' || v === false;
  }
  function valuesDiffer(cur, orig) {
    /* 任一欄位值與開啟時不同（包含清空）都算變更 */
    var keys = {};
    Object.keys(cur || {}).forEach(function (k) { keys[k] = true; });
    Object.keys(orig || {}).forEach(function (k) { keys[k] = true; });
    return Object.keys(keys).some(function (k) {
      var a = cur ? cur[k] : undefined;
      var b = orig ? orig[k] : undefined;
      if (isEmptyValue(a) && isEmptyValue(b)) return false;
      return stableStringify(a) !== stableStringify(b);
    });
  }

  /* 判斷目前編輯狀態是否適合使用增量儲存（不動原始頁面結構與串流）。
     增量只寫「新增註解 + /Info 中繼資料」；表單值、書籤、浮水印／
     頁首頁尾、OCR 文字層、附件、圖層等變更寫不出去，必須在此擋下
     並誠實提示改一般另存，絕不能存完還標記已儲存讓使用者以為存好了。
     state 需傳入 formValues/extras/metadata 與開啟時快照
     （origFormValues/origBookmarks/origMetadata/origAnnots）；
     沒傳快照時採保守判斷：有非空值就視為已變更擋下。 */
  function canIncrementalSave(state) {
    state = state || {};
    var sources = state.sources || [];
    var pages = state.pages || [];
    if (!sources.length || !sources[0] || !sources[0].bytes) {
      return { ok: false, reason: '找不到原始 PDF 來源檔，請改用一般另存新檔' };
    }
    if (sources.length > 1) {
      return { ok: false, reason: '文件包含合併自其他檔案的頁面，請改用一般另存新檔' };
    }
    var origBytes = sources[0].bytes;
    var trailer = inspectPdfTrailer(origBytes);
    if (!trailer.ok) return { ok: false, reason: trailer.reason };
    if (trailer.isEncrypted) {
      return { ok: false, reason: '加密 PDF 不支援增量儲存，請改用一般另存新檔' };
    }
    var origCount = state.origPageCount != null ? state.origPageCount : sources[0].pageCount;
    if (origCount != null && pages.length !== origCount) {
      return { ok: false, reason: '文件頁數已增刪（需完整重寫結構），請改用一般另存新檔' };
    }

    /* 表單欄位值 */
    if (state.formValues) {
      var curForm = state.formValues[0] || state.formValues;
      if (state.origFormValues) {
        var origForm = state.origFormValues[0] || state.origFormValues;
        if (valuesDiffer(curForm, origForm)) {
          return { ok: false, reason: '表單欄位已填寫或修改，增量儲存無法寫入表單值，請改用一般另存新檔' };
        }
      } else if (Object.keys(curForm || {}).some(function (k) { return !isEmptyValue(curForm[k]); })) {
        return { ok: false, reason: '表單欄位已填寫，增量儲存無法寫入表單值，請改用一般另存新檔' };
      }
    }

    /* 文件層 extras：浮水印／頁首頁尾／附件／新欄位值／OCR／圖層標籤 */
    var extras = state.extras || {};
    if (extras.watermark) {
      return { ok: false, reason: '已設定浮水印，增量儲存無法寫入浮水印，請改用一般另存新檔' };
    }
    if (extras.headerFooter) {
      return { ok: false, reason: '已設定頁首／頁尾／頁碼，增量儲存無法寫入，請改用一般另存新檔' };
    }
    if (extras.attachments && extras.attachments.length) {
      return { ok: false, reason: '已新增文件附件，增量儲存無法寫入附件，請改用一般另存新檔' };
    }
    if (extras.newFieldValues &&
        Object.keys(extras.newFieldValues).some(function (k) { return !isEmptyValue(extras.newFieldValues[k]); })) {
      return { ok: false, reason: '新增表單欄位已填寫，增量儲存無法寫入，請改用一般另存新檔' };
    }
    if (extras.ocrText &&
        Object.keys(extras.ocrText).some(function (k) { return !!extras.ocrText[k]; })) {
      return { ok: false, reason: '已加入 OCR 文字，增量儲存無法寫入 OCR 文字層，請改用一般另存新檔' };
    }
    if (extras.icc || extras.tags) {
      return { ok: false, reason: '已設定色彩描述／標籤結構，增量儲存無法寫入，請改用一般另存新檔' };
    }
    /* 書籤／大綱：與開啟時快照比對；沒快照時有書籤就保守擋下 */
    var bookmarks = extras.bookmarks;
    if (state.origBookmarks) {
      if (stableStringify(bookmarks || []) !== stableStringify(state.origBookmarks || [])) {
        return { ok: false, reason: '書籤／大綱已修改，增量儲存無法寫入書籤，請改用一般另存新檔' };
      }
    } else if (bookmarks && bookmarks.length) {
      return { ok: false, reason: '書籤／大綱已修改，增量儲存無法寫入書籤，請改用一般另存新檔' };
    }
    if (state.outlineDirty) {
      return { ok: false, reason: '書籤／大綱已修改，增量儲存無法寫入書籤，請改用一般另存新檔' };
    }

    /* 中繼資料清空：增量只寫非空欄位，清空不會生效、舊值會留著 */
    if (state.metadata && state.origMetadata) {
      var cleared = ['title', 'author', 'subject', 'keywords', 'creator'].some(function (k) {
        return state.origMetadata[k] && !state.metadata[k];
      });
      if (cleared) {
        return { ok: false, reason: '文件資訊（標題／作者等）已清空，增量儲存無法清除舊值，請改用一般另存新檔' };
      }
    }

    /* 既有註解快照比對：刪除／修改都擋（刪掉會復活、改過會變兩份） */
    if (state.origAnnots && state.origAnnots.length) {
      var byId = {};
      pages.forEach(function (pg) {
        ((pg && pg.anns) || []).forEach(function (a) { if (a && a.id != null) byId[a.id] = a; });
      });
      for (var s = 0; s < state.origAnnots.length; s++) {
        var snap = state.origAnnots[s];
        var now = byId[snap.id];
        if (!now) {
          return { ok: false, reason: '已刪除檔案原有的註解，增量儲存無法刪除既有註解（存檔後會復活），請改用一般另存新檔' };
        }
        if (annotHash(now) !== snap.hash) {
          return { ok: false, reason: '已修改檔案原有的註解，增量儲存無法改寫既有註解（存檔後會變兩份），請改用一般另存新檔' };
        }
      }
    }

    for (var i = 0; i < pages.length; i++) {
      var pg = pages[i];
      if (!pg || pg.blank || pg.imageDataUrl || pg.src !== 0 || pg.srcIndex !== i) {
        return { ok: false, reason: '文件頁面順序或來源已更動，請改用一般另存新檔' };
      }
      if (pg.rot || pg.crop || pg.resize || pg.targetSize || pg.margins ||
          (pg.pageScale && pg.pageScale !== 1) || pg.background || pg.transition) {
        return { ok: false, reason: '頁面包含旋轉／裁切／尺寸／背景等變更，請改用一般另存新檔' };
      }
      if (pg.vectorEdits && pg.vectorEdits.length) {
        return { ok: false, reason: '頁面包含底層向量串流改寫，請改用一般另存新檔' };
      }
      if (pg.ocrWords && pg.ocrWords.length) {
        return { ok: false, reason: '頁面已加入 OCR 文字層，增量儲存無法寫入，請改用一般另存新檔' };
      }
      var anns = pg.anns || [];
      for (var j = 0; j < anns.length; j++) {
        var a = anns[j];
        if (!a) continue;
        if (a._existing || a._fromFile) {
          return { ok: false, reason: '頁面包含檔案原有的註解，增量儲存無法改寫或刪除既有註解，請改用一般另存新檔' };
        }
        if (a.eraseRect || a.coverRects || a.type === 'redact' || a.type === 'imageedit' ||
            a.type === 'cover' || (a.type === 'textblock' && a.cover)) {
          return { ok: false, reason: '頁面包含原文擦除／覆蓋改字／遮蔽／圖片替換，需完整重寫，請改用一般另存新檔' };
        }
        if (a.type === 'image' || a.type === 'signature' || a.type === 'attachment' || a.dataUrl) {
          return { ok: false, reason: '頁面包含圖片／手寫簽名或附件串流，增量儲存不支援內嵌二進位資源，請改用一般另存新檔' };
        }
        if (a.type === 'link' && !a.url) {
          return { ok: false, reason: '頁面包含跳頁連結，增量儲存無法寫入連結目的地，請改用一般另存新檔' };
        }
        if (SUPPORTED_ANNOT_TYPES.indexOf(a.type) < 0) {
          var label = ANNOT_TYPE_LABELS[a.type] || a.type;
          return { ok: false, reason: '頁面包含「' + label + '」，增量儲存無法完整寫入（會降級遺失形狀／樣式），請改用一般另存新檔' };
        }
      }
    }
    return { ok: true, trailer: trailer };
  }

  /* 文字編碼為 PDF 字串（ASCII 用 (...)，含非 ASCII／繁中用 UTF-16BE BOM <FEFF...>） */
  function pdfTextValue(str) {
    var s = String(str == null ? '' : str);
    if (!/[^\x20-\x7e]/.test(s)) {
      return '(' + s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)') + ')';
    }
    var hex = 'FEFF';
    for (var i = 0; i < s.length; i++) {
      hex += s.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
    }
    return '<' + hex + '>';
  }

  function hexToRgbStr(hex, fallback) {
    var h = String(hex || fallback || '#000000').replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (!/^[0-9a-f]{6}$/i.test(h)) h = '000000';
    var r = (parseInt(h.slice(0, 2), 16) / 255).toFixed(3);
    var g = (parseInt(h.slice(2, 4), 16) / 255).toFixed(3);
    var b = (parseInt(h.slice(4, 6), 16) / 255).toFixed(3);
    return '[' + r + ' ' + g + ' ' + b + ']';
  }

  function pdfDateNow() {
    var d = new Date();
    var p = function (n) { return String(n).padStart(2, '0'); };
    return 'D:' + d.getUTCFullYear() + p(d.getUTCMonth() + 1) + p(d.getUTCDate()) +
      p(d.getUTCHours()) + p(d.getUTCMinutes()) + p(d.getUTCSeconds()) + 'Z';
  }

  function fmt(n) { return String(Math.round((Number(n) || 0) * 100) / 100); }

  function annRectArray(a) {
    if (a.rects && a.rects.length) {
      var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      a.rects.forEach(function (r) {
        x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y);
        x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h);
      });
      return [x0, y0, x1, y1];
    }
    if (a.points && a.points.length) {
      var px0 = Infinity, py0 = Infinity, px1 = -Infinity, py1 = -Infinity;
      a.points.forEach(function (pt) {
        px0 = Math.min(px0, pt[0]); py0 = Math.min(py0, pt[1]);
        px1 = Math.max(px1, pt[0]); py1 = Math.max(py1, pt[1]);
      });
      if (a.x != null && a.w != null) {
        px0 = Math.min(px0, a.x); py0 = Math.min(py0, a.y || 0);
        px1 = Math.max(px1, a.x + a.w); py1 = Math.max(py1, (a.y || 0) + (a.h || 24));
      }
      return [px0, py0, Math.max(px0 + 4, px1), Math.max(py0 + 4, py1)];
    }
    var x = a.x || 0;
    var w = a.w || (a.type === 'note' ? 24 : 180);
    var h = a.h || (a.size ? a.size * 1.6 : 24);
    var y = a.y != null ? a.y : (a.yTop != null ? a.yTop - h : 0);
    return [x, y, x + w, y + h];
  }

  /* 將單一編輯器註解序列化為標準 PDF 註解字典 */
  function serializeAnnotDict(a, pageRefStr) {
    var rect = annRectArray(a);
    var rectStr = '[' + rect.map(fmt).join(' ') + ']';
    var common = ['/Type /Annot', '/Rect ' + rectStr, '/F 4', '/M ' + pdfTextValue(pdfDateNow())];
    if (pageRefStr) common.push('/P ' + pageRefStr);
    if (a.author) common.push('/T ' + pdfTextValue(a.author));
    if (a.opacity != null && a.opacity < 1) common.push('/CA ' + fmt(a.opacity));

    switch (a.type) {
      case 'note':
        common.push('/Subtype /Text', '/Name /Note', '/C ' + hexToRgbStr(a.bg || a.color, '#fff59d'));
        if (a.text) common.push('/Contents ' + pdfTextValue(a.text));
        break;
      case 'text': case 'typewriter': case 'textblock': /* stamp/placeholder/proof/callout 不在白名單，閘門擋下不降級 */
        common.push('/Subtype /FreeText', '/C ' + hexToRgbStr(a.bg && a.bg !== 'transparent' ? a.bg : '#ffffff', '#ffffff'));
        common.push('/DA ' + pdfTextValue('/Helv ' + fmt(a.size || 12) + ' Tf 0 g'));
        if (a.text) common.push('/Contents ' + pdfTextValue(a.text));
        break;
      case 'highlight': case 'underline': case 'strikethrough': {
        var sub = a.type === 'highlight' ? '/Highlight' : a.type === 'underline' ? '/Underline' : '/StrikeOut';
        common.push('/Subtype ' + sub, '/C ' + hexToRgbStr(a.color, a.type === 'highlight' ? '#ffeb3b' : '#d32f2f'));
        var rs = a.rects && a.rects.length ? a.rects : [{ x: rect[0], y: rect[1], w: rect[2] - rect[0], h: rect[3] - rect[1] }];
        var qp = [];
        rs.forEach(function (r) {
          qp.push(fmt(r.x), fmt(r.y + r.h), fmt(r.x + r.w), fmt(r.y + r.h),
            fmt(r.x), fmt(r.y), fmt(r.x + r.w), fmt(r.y));
        });
        common.push('/QuadPoints [' + qp.join(' ') + ']');
        break;
      }
      case 'rect': case 'cloud':
        common.push('/Subtype /Square', '/C ' + hexToRgbStr(a.color, '#d32f2f'),
          '/BS << /W ' + fmt(a.lineWidth || 2) + ' >>');
        if (a.type === 'cloud') common.push('/BE << /S /C /I 2 >>');
        if (a.fill) common.push('/IC ' + hexToRgbStr(a.fill));
        break;
      case 'ellipse':
        common.push('/Subtype /Circle', '/C ' + hexToRgbStr(a.color, '#d32f2f'),
          '/BS << /W ' + fmt(a.lineWidth || 2) + ' >>');
        if (a.fill) common.push('/IC ' + hexToRgbStr(a.fill));
        break;
      case 'line': case 'arrow': case 'measure': {
        if (a.type === 'measure' && a.measureKind === 'measureRadius' && a.points && a.points.length >= 2) {
          var rc = a.points[0], re = a.points[1];
          var mr = Math.hypot(re[0] - rc[0], re[1] - rc[1]);
          common[1] = '/Rect [' + [rc[0] - mr, rc[1] - mr, rc[0] + mr, rc[1] + mr].map(fmt).join(' ') + ']';
          common.push('/Subtype /Circle', '/C ' + hexToRgbStr(a.color, '#d32f2f'),
            '/BS << /W ' + fmt(a.lineWidth || 2) + ' >>');
          if (a.text) common.push('/Contents ' + pdfTextValue(a.text));
          break;
        }
        if (a.type === 'measure' && a.points && a.points.length >= 3) {
          var mv = [];
          a.points.forEach(function (pt) { mv.push(fmt(pt[0]), fmt(pt[1])); });
          common.push('/Subtype ' + (a.closed ? '/Polygon' : '/PolyLine'),
            '/Vertices [' + mv.join(' ') + ']',
            '/C ' + hexToRgbStr(a.color, '#d32f2f'), '/BS << /W ' + fmt(a.lineWidth || 2) + ' >>');
          if (a.text) common.push('/Contents ' + pdfTextValue(a.text));
          break;
        }
        var p0 = (a.points && a.points[0]) || [rect[0], rect[1]];
        var p1 = (a.points && a.points[a.points.length - 1]) || [rect[2], rect[3]];
        common.push('/Subtype /Line', '/L [' + [p0[0], p0[1], p1[0], p1[1]].map(fmt).join(' ') + ']',
          '/C ' + hexToRgbStr(a.color, '#d32f2f'), '/BS << /W ' + fmt(a.lineWidth || 2) + ' >>');
        if (a.type === 'arrow') common.push('/LE [/None /OpenArrow]');
        if (a.text) common.push('/Contents ' + pdfTextValue(a.text));
        break;
      }
      case 'polygon': case 'polyline': {
        var pv = [];
        (a.points || []).forEach(function (pt) { pv.push(fmt(pt[0]), fmt(pt[1])); });
        common.push('/Subtype ' + (a.type === 'polygon' ? '/Polygon' : '/PolyLine'),
          '/Vertices [' + pv.join(' ') + ']',
          '/C ' + hexToRgbStr(a.color, '#d32f2f'), '/BS << /W ' + fmt(a.lineWidth || 2) + ' >>');
        if (a.fill) common.push('/IC ' + hexToRgbStr(a.fill));
        break;
      }
      case 'freehand': case 'freehighlight': {
        var iv = [];
        (a.points || []).forEach(function (pt) { iv.push(fmt(pt[0]), fmt(pt[1])); });
        common.push('/Subtype /Ink', '/InkList [[' + iv.join(' ') + ']]',
          '/C ' + hexToRgbStr(a.color, a.type === 'freehighlight' ? '#ffeb3b' : '#d32f2f'),
          '/BS << /W ' + fmt(a.lineWidth || (a.type === 'freehighlight' ? 14 : 2)) + ' >>');
        if (a.type === 'freehighlight' && (a.opacity == null || a.opacity >= 1)) common.push('/CA 0.35');
        break;
      }
      case 'link':
        common.push('/Subtype /Link', '/Border [0 0 0]');
        if (a.url) common.push('/A << /Type /Action /S /URI /URI ' + pdfTextValue(a.url) + ' >>');
        break;
      default:
        common.push('/Subtype /Text', '/C ' + hexToRgbStr(a.color, '#d32f2f'));
        if (a.text) common.push('/Contents ' + pdfTextValue(a.text));
        break;
    }
    return '<< ' + common.join(' ') + ' >>';
  }

  /* 寫出 /W [1 4 2] 交叉參照串流（PDF 1.5+） */
  function buildXrefStreamObject(xrefObjNum, totalSize, entries, rootRef, infoRef, prevXrefOffset, idArray) {
    var sorted = entries.slice().sort(function (a, b) { return a.num - b.num; });
    // 分成連續子區段（/Index [start count ...]）
    var indexPairs = [];
    var binParts = [];
    var i = 0;
    while (i < sorted.length) {
      var start = sorted[i].num;
      var count = 1;
      while (i + count < sorted.length && sorted[i + count].num === start + count) count++;
      indexPairs.push(start, count);
      for (var k = 0; k < count; k++) {
        var e = sorted[i + k];
        var row = new Uint8Array(7);
        row[0] = 1; // type 1 = uncompressed in-use object
        row[1] = (e.offset >>> 24) & 0xff;
        row[2] = (e.offset >>> 16) & 0xff;
        row[3] = (e.offset >>> 8) & 0xff;
        row[4] = e.offset & 0xff;
        row[5] = (e.gen >>> 8) & 0xff;
        row[6] = e.gen & 0xff;
        binParts.push(row);
      }
      i += count;
    }
    var streamBytes = concatBytes(binParts);
    var dict = [
      '/Type /XRef',
      '/Size ' + totalSize,
      '/W [1 4 2]',
      '/Index [' + indexPairs.join(' ') + ']',
      '/Root ' + rootRef,
      '/Prev ' + prevXrefOffset,
      '/Length ' + streamBytes.length
    ];
    if (infoRef) dict.push('/Info ' + infoRef);
    if (idArray) dict.push('/ID ' + idArray);
    var head = latin1ToBytes(xrefObjNum + ' 0 obj\n<< ' + dict.join(' ') + ' >>\nstream\n');
    var tail = latin1ToBytes('\nendstream\nendobj\n');
    return concatBytes([head, streamBytes, tail]);
  }

  /* 寫出傳統 xref 表與 trailer（PDF 1.4） */
  function buildXrefTable(totalSize, entries, rootRef, infoRef, prevXrefOffset, idArray) {
    var sorted = entries.slice().sort(function (a, b) { return a.num - b.num; });
    var lines = ['xref'];
    var i = 0;
    while (i < sorted.length) {
      var start = sorted[i].num;
      var count = 1;
      while (i + count < sorted.length && sorted[i + count].num === start + count) count++;
      lines.push(start + ' ' + count);
      for (var k = 0; k < count; k++) {
        var e = sorted[i + k];
        var offStr = String(e.offset).padStart(10, '0');
        var genStr = String(e.gen || 0).padStart(5, '0');
        lines.push(offStr + ' ' + genStr + ' n ');
      }
      i += count;
    }
    var tr = ['/Size ' + totalSize, '/Root ' + rootRef, '/Prev ' + prevXrefOffset];
    if (infoRef) tr.push('/Info ' + infoRef);
    if (idArray) tr.push('/ID ' + idArray);
    lines.push('trailer');
    lines.push('<< ' + tr.join(' ') + ' >>');
    return latin1ToBytes(lines.join('\r\n') + '\r\n');
  }

  /* 主函式：建立增量更新 PDF（原檔位元組 [0..origBytes.length) 一字不改） */
  async function buildIncrementalPdf(opts) {
    opts = opts || {};
    var PDFLib = opts.PDFLib;
    var origBytes = opts.origBytes instanceof Uint8Array
      ? opts.origBytes : new Uint8Array(opts.origBytes || 0);
    if (!PDFLib) throw new Error('缺少 PDFLib 元件');
    var trailer = inspectPdfTrailer(origBytes);
    if (!trailer.ok) throw new Error('無法增量儲存：' + trailer.reason);
    if (trailer.isEncrypted) throw new Error('加密文件不支援增量儲存，請改用一般另存新檔');

    // 以唯讀方式載入原檔，取得頁面既有物件編號與字典項目
    var srcDoc = await PDFLib.PDFDocument.load(origBytes, { ignoreEncryption: true });
    var nextObj = trailer.size;
    var chunks = [origBytes];
    var cursor = origBytes.length;
    // 確保在原檔 %%EOF 後先換行再開始附加新物件
    if (origBytes.length > 0 && origBytes[origBytes.length - 1] !== 10) {
      var nl = latin1ToBytes('\n');
      chunks.push(nl);
      cursor += nl.length;
    }

    var written = []; // {num, gen, offset}
    function writeObj(num, gen, bodyStr) {
      var offset = cursor;
      var raw = latin1ToBytes(num + ' ' + (gen || 0) + ' obj\n' + bodyStr + '\nendobj\n');
      chunks.push(raw);
      cursor += raw.length;
      written.push({ num: num, gen: gen || 0, offset: offset });
      return num + ' ' + (gen || 0) + ' R';
    }

    var pages = opts.pages || [];
    var PDFName = PDFLib.PDFName;
    var PDFRef = PDFLib.PDFRef;
    var PDFArray = PDFLib.PDFArray;

    for (var pi = 0; pi < pages.length; pi++) {
      var pg = pages[pi];
      var anns = (pg && pg.anns) || [];
      if (!anns.length) continue;
      if (pi >= srcDoc.getPageCount()) continue;
      var pdfPage = srcDoc.getPage(pi);
      var pageRef = pdfPage.ref;
      var pageRefStr = pageRef.objectNumber + ' ' + pageRef.generationNumber + ' R';
      var newAnnotRefs = [];
      for (var ai = 0; ai < anns.length; ai++) {
        var annToWrite = anns[ai];
        if (annToWrite && (annToWrite._existing || annToWrite._fromFile ||
            SUPPORTED_ANNOT_TYPES.indexOf(annToWrite.type) < 0)) {
          throw new Error('增量儲存無法完整寫入「' +
            (ANNOT_TYPE_LABELS[annToWrite.type] || annToWrite.type) +
            '」註解，請改用一般另存新檔');
        }
        var objNum = nextObj++;
        var annotDict = serializeAnnotDict(anns[ai], pageRefStr);
        newAnnotRefs.push(writeObj(objNum, 0, annotDict));
      }
      // 複製既有 Page 字典，保留所有原間接參照，只附加新的 /Annots 參照
      var existingAnnotsRaw = pdfPage.node.get(PDFName.of('Annots'));
      var existingAnnotItems = [];
      if (existingAnnotsRaw) {
        var resolvedAnnots = srcDoc.context.lookup(existingAnnotsRaw);
        if (resolvedAnnots && resolvedAnnots.asArray) {
          resolvedAnnots.asArray().forEach(function (item) {
            existingAnnotItems.push(item.toString());
          });
        } else if (existingAnnotsRaw instanceof PDFArray) {
          existingAnnotsRaw.asArray().forEach(function (item) {
            existingAnnotItems.push(item.toString());
          });
        }
      }
      var allAnnotsStr = '[' + existingAnnotItems.concat(newAnnotRefs).join(' ') + ']';
      var pageEntries = [];
      pdfPage.node.entries().forEach(function (pair) {
        var key = pair[0], val = pair[1];
        if (key.asString && key.asString() === '/Annots') return;
        if (key.toString() === '/Annots') return;
        var valStr = (val instanceof PDFRef)
          ? (val.objectNumber + ' ' + val.generationNumber + ' R')
          : val.toString();
        pageEntries.push(key.toString() + ' ' + valStr);
      });
      pageEntries.push('/Annots ' + allAnnotsStr);
      writeObj(pageRef.objectNumber, pageRef.generationNumber, '<<\n' + pageEntries.join('\n') + '\n>>');
    }

    // 中繼資料（/Info）增量物件
    var infoRef = trailer.infoRef;
    var meta = opts.metadata || null;
    if (meta && (meta.title || meta.author || meta.subject || meta.keywords || meta.creator)) {
      var infoParts = [];
      if (meta.title) infoParts.push('/Title ' + pdfTextValue(meta.title));
      if (meta.author) infoParts.push('/Author ' + pdfTextValue(meta.author));
      if (meta.subject) infoParts.push('/Subject ' + pdfTextValue(meta.subject));
      if (meta.keywords) infoParts.push('/Keywords ' + pdfTextValue(meta.keywords));
      if (meta.creator) infoParts.push('/Creator ' + pdfTextValue(meta.creator));
      infoParts.push('/ModDate ' + pdfTextValue(pdfDateNow()));
      infoRef = writeObj(nextObj++, 0, '<< ' + infoParts.join(' ') + ' >>');
    }

    // 即使無新物件（例如單純驗證增量存檔），也寫入 /ModDate Info 物件讓增量更新合法
    if (!written.length) {
      infoRef = writeObj(nextObj++, 0, '<< /ModDate ' + pdfTextValue(pdfDateNow()) + ' >>');
    }

    var xrefOffset = cursor;
    if (trailer.isXrefStream) {
      var xrefObjNum = nextObj++;
      written.push({ num: xrefObjNum, gen: 0, offset: xrefOffset });
      var xrefStreamChunk = buildXrefStreamObject(
        xrefObjNum, nextObj, written, trailer.rootRef, infoRef, trailer.prevXrefOffset, trailer.idArray);
      chunks.push(xrefStreamChunk);
      cursor += xrefStreamChunk.length;
    } else {
      var xrefChunk = buildXrefTable(
        nextObj, written, trailer.rootRef, infoRef, trailer.prevXrefOffset, trailer.idArray);
      chunks.push(xrefChunk);
      cursor += xrefChunk.length;
    }

    var eofChunk = latin1ToBytes('startxref\n' + xrefOffset + '\n%%EOF\n');
    chunks.push(eofChunk);
    var outBytes = concatBytes(chunks);

    return {
      bytes: outBytes,
      origSize: origBytes.length,
      addedBytes: outBytes.length - origBytes.length,
      objectsWritten: written.length,
      format: trailer.isXrefStream ? 'xref-stream' : 'xref-table'
    };
  }

  return {
    inspectPdfTrailer: inspectPdfTrailer,
    canIncrementalSave: canIncrementalSave,
    buildIncrementalPdf: buildIncrementalPdf,
    pdfTextValue: pdfTextValue,
    annotHash: annotHash,
    annotSnapshot: annotSnapshot,
    SUPPORTED_ANNOT_TYPES: SUPPORTED_ANNOT_TYPES.slice()
  };
});
