/* 解密核心：以密碼開啟加密 PDF 後，把頁面與文件層結構（書籤／大綱、
   AcroForm 表單、文件附件、XMP 中繼資料、圖層、頁面標籤、檢視偏好等）
   深複製到未加密的新文件，並回報保留／未保留清單，不得靜默遺失。
   舊做法只 copyPages + 複製標題等四欄，上述結構全數遺失且無提示。
   深複製時先播種「原頁面參照 → 新頁面參照」映射，書籤目的地、註解 /P、
   表單欄位 Kids 等參照才會指向新文件的正確頁面／物件，不會複製出
   不在頁面樹裡的影子頁面。純邏輯，Node 與瀏覽器共用。 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.DecryptCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var FRIENDLY_ERROR = '解密失敗：密碼不正確、文件損壞或加密方式不受支援，無法開啟。';

  /* catalog 項目 → 使用者看得懂的名稱；不在此表且非 Pages/Type 的項目
     一律列入未保留清單誠實回報，不默默丟掉。 */
  var CATALOG_LABELS = {
    Outlines: '書籤／大綱',
    PageMode: '頁面顯示模式',
    ViewerPreferences: '檢視偏好',
    PageLabels: '頁面標籤',
    Metadata: 'XMP 中繼資料',
    Names: '文件附件／命名目的地',
    OCProperties: '圖層',
    AcroForm: '表單結構與欄位值',
    Dests: '命名目的地',
    OpenAction: '開啟動作',
    AA: '文件動作',
    Lang: '文件語言',
    MarkInfo: '標記資訊',
    StructTreeRoot: '標籤結構',
    AF: '附件關聯',
    Collection: '附件集合檢視',
    Legal: '法律聲明',
    OutputIntents: '輸出意圖',
    PieceInfo: '製作資訊',
    NeedsRendering: '渲染需求標記',
    SpiderInfo: '網路擷取資訊',
    Extensions: '擴充功能宣告'
  };
  /* 解密重寫後必然失效或不應搬移的項目：明說未保留。 */
  var NEVER_COPY = {
    Perms: '簽章權限設定（解密重寫後失效）',
    Encrypt: null /* 加密字典本來就不搬，不列入遺失 */
  };

  function hasSigField(PDFLib, src) {
    var PDFName = PDFLib.PDFName;
    try {
      var acro = src.context.lookup(src.catalog.get(PDFName.of('AcroForm')));
      if (!acro || !acro.get) return false;
      var sigFlags = acro.lookup(PDFName.of('SigFlags'));
      if (sigFlags && sigFlags.asNumber && (sigFlags.asNumber() & 1)) return true;
      var seen = new Set();
      var walk = function (obj, depth) {
        if (!obj || depth > 12) return false;
        var dict = src.context.lookup(obj);
        if (!dict || !dict.get) return false;
        if (seen.has(dict)) return false;
        seen.add(dict);
        var ft = dict.lookup(PDFName.of('FT'));
        if (ft && ft.asString && ft.asString() === '/Sig') return true;
        var kids = dict.lookup(PDFName.of('Kids'));
        if (kids && kids.asArray) {
          return kids.asArray().some(function (k) { return walk(k, depth + 1); });
        }
        return false;
      };
      var fields = acro.lookup(PDFName.of('Fields'));
      if (fields && fields.asArray) {
        return fields.asArray().some(function (f) { return walk(f, 0); });
      }
    } catch (e) { /* 偵測不到就不宣稱 */ }
    return false;
  }

  async function decryptPdfBytes(PDFLib, bytes, password) {
    if (!PDFLib || !PDFLib.PDFDocument) throw new Error(FRIENDLY_ERROR);
    var u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    var PDFName = PDFLib.PDFName;

    var probe = null;
    try {
      probe = await PDFLib.PDFDocument.load(u8.slice(), { ignoreEncryption: true });
    } catch (e) { probe = null; }
    if (probe && !probe.isEncrypted) {
      return { bytes: u8, preserved: [], lost: [], wasEncrypted: false };
    }

    var src;
    try {
      src = await PDFLib.PDFDocument.load(u8.slice(), { password: password || '' });
    } catch (e) {
      throw new Error(FRIENDLY_ERROR);
    }

    var out = await PDFLib.PDFDocument.create();
    var refMap = new Map(); /* 原參照字串 → 新文件參照 */

    function copyValue(obj) {
      if (obj == null) return obj;
      if (obj instanceof PDFLib.PDFRef) {
        var key = obj.toString();
        if (refMap.has(key)) return refMap.get(key);
        var destRef = out.context.nextRef();
        refMap.set(key, destRef); /* 先登記，循環參照（大綱 Parent、欄位 Parent）才不會無限遞迴 */
        var target = src.context.lookup(obj);
        if (target == null) {
          out.context.assign(destRef, PDFLib.PDFNull);
          return destRef;
        }
        out.context.assign(destRef, copyValue(target));
        return destRef;
      }
      if (obj instanceof PDFLib.PDFStream) {
        var dict = PDFLib.PDFDict.withContext(out.context);
        var contents = obj.getContents ? obj.getContents() : new Uint8Array(0);
        obj.dict.entries().forEach(function (pair) {
          if (pair[0].asString && pair[0].asString() === '/Length') return;
          dict.set(pair[0], copyValue(pair[1]));
        });
        dict.set(PDFName.of('Length'), PDFLib.PDFNumber.of(contents.length));
        return new PDFLib.PDFRawStream(dict, contents);
      }
      if (obj instanceof PDFLib.PDFDict) {
        var nd = PDFLib.PDFDict.withContext(out.context);
        obj.entries().forEach(function (pair) {
          nd.set(pair[0], copyValue(pair[1]));
        });
        return nd;
      }
      if (obj instanceof PDFLib.PDFArray) {
        var na = PDFLib.PDFArray.withContext(out.context);
        obj.asArray().forEach(function (item) { na.push(copyValue(item)); });
        return na;
      }
      if (obj.clone) return obj.clone();
      return obj;
    }

    /* 頁面：先播種全部頁面參照映射，再逐頁深複製（註解、表單 widget、
       圖層資源都在頁面字典底下，一併複製且參照一致）。 */
    var srcPages = src.getPages();
    var pageRefs = srcPages.map(function (page) {
      var destRef = out.context.nextRef();
      refMap.set(page.ref.toString(), destRef);
      return destRef;
    });
    srcPages.forEach(function (page, i) {
      var leaf = page.node.clone(out.context);
      /* 繼承屬性（Resources/MediaBox/CropBox/Rotate）搬到頁面本身，
         父層頁面樹不複製。 */
      ['Resources', 'MediaBox', 'CropBox', 'Rotate'].forEach(function (k) {
        var key = PDFName.of(k);
        if (!leaf.get(key)) {
          var inherited = page.node.getInheritableAttribute
            ? page.node.getInheritableAttribute(key) : null;
          if (inherited) leaf.set(key, inherited);
        }
      });
      leaf.delete(PDFName.of('Parent'));
      leaf.entries().slice().forEach(function (pair) {
        leaf.set(pair[0], copyValue(pair[1]));
      });
      out.context.assign(pageRefs[i], leaf);
      out.addPage(PDFLib.PDFPage.of(leaf, pageRefs[i], out));
    });

    var preserved = [];
    var lost = [];
    Object.keys(CATALOG_LABELS).forEach(function (key) {
      var value = src.catalog.get(PDFName.of(key));
      if (!value) return;
      try {
        out.catalog.set(PDFName.of(key), copyValue(value));
        preserved.push(CATALOG_LABELS[key]);
      } catch (e) {
        try { out.catalog.delete(PDFName.of(key)); } catch (e2) { /* ignore */ }
        lost.push(CATALOG_LABELS[key]);
      }
    });
    /* 未知 catalog 項目誠實列入未保留，不靜默丟棄。 */
    src.catalog.entries().forEach(function (pair) {
      var name = pair[0].asString ? pair[0].asString().replace(/^\//, '') : '';
      if (!name || name === 'Type' || name === 'Pages') return;
      if (CATALOG_LABELS[name]) return;
      if (name in NEVER_COPY) {
        if (NEVER_COPY[name]) lost.push(NEVER_COPY[name]);
        return;
      }
      lost.push('文件結構 /' + name);
    });
    /* 附件檔名是名稱樹的字串鍵，某些加密檔解密後讀不到檔名（內容仍在）：
       偵測到空檔名就誠實列入未保留，不假裝完整保留。 */
    try {
      var namesDict = src.context.lookup(src.catalog.get(PDFName.of('Names')));
      var ef = namesDict && namesDict.lookup(PDFName.of('EmbeddedFiles'));
      var efNames = ef && ef.lookup(PDFName.of('Names'));
      if (efNames && efNames.asArray) {
        var arr = efNames.asArray();
        for (var ni = 0; ni + 1 < arr.length; ni += 2) {
          var nm = src.context.lookup(arr[ni]);
          var text = nm && nm.decodeText ? nm.decodeText() : '';
          if (!text) { lost.push('附件檔名（附件內容保留）'); break; }
        }
      }
    } catch (e) { /* 偵測不到就不宣稱 */ }
    if (hasSigField(PDFLib, src)) {
      lost.push('數位簽章效力（解密重寫後原簽章失效）');
    }

    /* /Info 中繼資料 */
    var infoCopied = false;
    [['getTitle', 'setTitle'], ['getAuthor', 'setAuthor'],
     ['getSubject', 'setSubject'], ['getCreator', 'setCreator'],
     ['getProducer', 'setProducer'], ['getLanguage', 'setLanguage']
    ].forEach(function (pair) {
      try {
        var v = src[pair[0]]();
        if (v) { out[pair[1]](v); infoCopied = true; }
      } catch (e) { /* ignore */ }
    });
    try {
      var kw = src.getKeywords();
      if (kw) { out.setKeywords([kw]); infoCopied = true; }
    } catch (e) { /* ignore */ }
    try {
      var cd = src.getCreationDate();
      if (cd) out.setCreationDate(cd);
    } catch (e) { /* ignore */ }
    if (infoCopied) preserved.push('文件資訊（標題／作者等）');

    var saved;
    try {
      saved = await out.save();
      /* 存檔重開驗證：解密結果必須能以無密碼開啟且頁數一致，
         否則寧可友善報錯，不開半套文件。 */
      var check = await PDFLib.PDFDocument.load(saved.slice());
      if (check.isEncrypted || check.getPageCount() !== srcPages.length) {
        throw new Error(FRIENDLY_ERROR);
      }
    } catch (e) {
      if (e && e.message === FRIENDLY_ERROR) throw e;
      throw new Error(FRIENDLY_ERROR);
    }
    return { bytes: saved, preserved: preserved, lost: lost, wasEncrypted: true };
  }

  return { decryptPdfBytes: decryptPdfBytes, FRIENDLY_ERROR: FRIENDLY_ERROR };
});
