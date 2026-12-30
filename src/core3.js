/* 繁中 PDF 編輯器 v3 核心模組（UMD：瀏覽器 window.Core3 / Node module.exports）
   目錄頁、頁面標籤、重疊頁面、多媒體嵌入、無障礙檢查、註解回覆串、
   語音註解、FDF、Tab 順序、表單送出、PDF/A、PDF/X、印刷預檢、灰階轉換、
   連續捲動虛擬化數學、版面預設、檢查更新版本比較、剪貼簿分類、XFDF 註解匯入 */
(function (global) {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function bytesToLatin1(bytes) {
    var out = '', CH = 32768;
    for (var i = 0; i < bytes.length; i += CH) {
      out += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    }
    return out;
  }
  function latin1ToBytes(str) {
    var b = new Uint8Array(str.length);
    for (var i = 0; i < str.length; i++) b[i] = str.charCodeAt(i) & 0xff;
    return b;
  }

  /* ---------- 檢查更新（手動、使用者自訂網址） ---------- */
  function compareVersions(a, b) {
    var pa = String(a || '0').replace(/^v/i, '').split('.').map(function (x) { return parseInt(x, 10) || 0; });
    var pb = String(b || '0').replace(/^v/i, '').split('.').map(function (x) { return parseInt(x, 10) || 0; });
    for (var i = 0; i < Math.max(pa.length, pb.length); i++) {
      var d = (pa[i] || 0) - (pb[i] || 0);
      if (d) return d > 0 ? 1 : -1;
    }
    return 0;
  }
  /* 更新驗證：更新 JSON 與下載連結都必須 https（本機測試允許
     http loopback）。舊版任意 http/downloadUrl 皆可，中間人或
     惡意更新伺服器可把使用者導向假安裝檔。程式不自動安裝，
     只開瀏覽器下載；若 JSON 附 sha256，顯示供使用者核對。 */
  function isLoopbackHost(host) {
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  }
  function validateUpdateUrl(url) {
    var u;
    try { u = new URL(String(url || '').trim()); } catch (e) { return false; }
    if (u.protocol === 'https:') return true;
    return u.protocol === 'http:' && isLoopbackHost(u.hostname.toLowerCase());
  }
  function evaluateUpdate(currentVersion, info) {
    if (!info || !info.version) return { ok: false, hasUpdate: false, message: '更新資訊格式不正確（缺少 version）' };
    var version = String(info.version).trim();
    if (!/^v?\d+(\.\d+){0,3}([-+][0-9A-Za-z.-]+)?$/.test(version))
      return { ok: false, hasUpdate: false, message: '更新資訊格式不正確（version 不是版號）' };
    var cmp = compareVersions(version, currentVersion);
    var downloadUrl = String(info.downloadUrl || '').trim();
    var downloadHost = '';
    if (downloadUrl) {
      if (!validateUpdateUrl(downloadUrl)) downloadUrl = '';
      else { try { downloadHost = new URL(downloadUrl).host; } catch (e) { downloadUrl = ''; } }
    }
    var sha256 = /^[a-f0-9]{64}$/i.test(String(info.sha256 || '').trim())
      ? String(info.sha256).trim().toLowerCase() : '';
    return {
      ok: true, hasUpdate: cmp > 0, latestVersion: version,
      downloadUrl: downloadUrl, downloadHost: downloadHost, sha256: sha256,
      notes: String(info.notes || '').slice(0, 500),
      message: cmp > 0 ? '有新版本 v' + version.replace(/^v/i, '') + ' 可下載'
        : '目前已是最新版本（v' + currentVersion + '）'
    };
  }

  /* ---------- 連續捲動虛擬化 ---------- */
  function computeScrollLayout(pageSizes, scale, gap, columns, coverAlone) {
    gap = gap == null ? 14 : gap; columns = columns === 2 ? 2 : 1;
    var offsets = [], heights = [], widths = [], lefts = [], y = gap, maxW = 0;
    var sizes = pageSizes || [], i = 0;
    while (i < sizes.length) {
      var row = (columns === 2 && !(coverAlone && i === 0)) ? sizes.slice(i, i + 2) : sizes.slice(i, i + 1);
      var rowH = 0, rowW = 0, dims = row.map(function (s) {
        var d = { h: Math.round((s.h || 842) * scale), w: Math.round((s.w || 595) * scale) };
        rowH = Math.max(rowH, d.h); rowW += d.w; return d;
      });
      if (dims.length > 1) rowW += 18;
      maxW = Math.max(maxW, rowW);
      var x = 22;
      dims.forEach(function (d) {
        offsets.push(y); heights.push(d.h); widths.push(d.w);
        lefts.push(columns === 2 ? x : null); x += d.w + 18;
      });
      y += rowH + gap; i += row.length;
    }
    return { offsets: offsets, heights: heights, widths: widths, lefts: lefts,
      totalHeight: y, totalWidth: maxW + 44, gap: gap, scale: scale, columns: columns };
  }
  function visibleRange(layout, scrollTop, viewportH, overscan) {
    overscan = overscan == null ? 1 : overscan;
    var n = layout.offsets.length;
    if (!n) return { start: 0, end: -1, current: 0 };
    var lo = 0, hi = n - 1, first = n - 1;
    while (lo <= hi) { // 二分搜尋第一個底部 > scrollTop 的頁
      var mid = (lo + hi) >> 1;
      if (layout.offsets[mid] + layout.heights[mid] > scrollTop) { first = mid; hi = mid - 1; }
      else lo = mid + 1;
    }
    var last = first;
    while (last + 1 < n && layout.offsets[last + 1] < scrollTop + viewportH) last++;
    var center = scrollTop + viewportH / 2, current = first;
    for (var i = first; i <= last; i++) {
      if (layout.offsets[i] <= center) current = i;
    }
    return {
      start: Math.max(0, first - overscan),
      end: Math.min(n - 1, last + overscan),
      firstVisible: first, lastVisible: last, current: current
    };
  }

  /* ---------- 自訂工具列/版面預設 ---------- */
  var LAYOUT_PRESETS = {
    standard: { name: '標準版面', sidebar: true, props: true, ribbonTabs: ['file', 'home', 'view', 'comment', 'protect', 'form', 'organize', 'convert', 'share', 'review', 'access', 'bookmarks', 'help', 'ai'] },
    reading: { name: '閱讀模式', sidebar: false, props: false, ribbonTabs: ['file', 'home', 'view'] },
    editing: { name: '編輯模式', sidebar: true, props: true, ribbonTabs: ['file', 'home', 'comment', 'organize', 'bookmarks', 'ai'] },
    forms: { name: '表單模式', sidebar: true, props: true, ribbonTabs: ['file', 'home', 'form', 'protect'] },
    minimal: { name: '精簡模式', sidebar: false, props: false, ribbonTabs: ['file', 'home'] }
  };
  function layoutPreset(key) {
    return JSON.parse(JSON.stringify(LAYOUT_PRESETS[key] || LAYOUT_PRESETS.standard));
  }

  /* ---------- 剪貼簿分類 ---------- */
  function classifyClipboard(info) {
    info = info || {};
    if (info.hasImage) return { kind: 'image', label: '剪貼簿圖片' };
    if (info.text && String(info.text).trim()) return { kind: 'text', label: '剪貼簿文字' };
    return { kind: 'empty', label: '剪貼簿是空的' };
  }

  /* ---------- 頁面標籤 ---------- */
  function toRoman(n) {
    var table = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'],
      [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
    var out = '';
    table.forEach(function (p) { while (n >= p[0]) { out += p[1]; n -= p[0]; } });
    return out || 'I';
  }
  function toLetters(n) { // 1=A ... 26=Z, 27=AA
    var out = '';
    while (n > 0) { n--; out = String.fromCharCode(65 + (n % 26)) + out; n = Math.floor(n / 26); }
    return out || 'A';
  }
  function formatPageLabel(style, prefix, num) {
    var body = '';
    if (style === 'D') body = String(num);
    else if (style === 'r') body = toRoman(num).toLowerCase();
    else if (style === 'R') body = toRoman(num);
    else if (style === 'a') body = toLetters(num).toLowerCase();
    else if (style === 'A') body = toLetters(num);
    return (prefix || '') + body;
  }
  function labelsForRules(rules, total) {
    var sorted = (rules || []).slice().sort(function (a, b) { return a.startPage - b.startPage; });
    if (!sorted.length || sorted[0].startPage > 0) {
      sorted.unshift({ startPage: 0, style: 'D', prefix: '', startAt: 1 });
    }
    var labels = [];
    for (var i = 0; i < total; i++) {
      var rule = sorted[0];
      sorted.forEach(function (r) { if (r.startPage <= i) rule = r; });
      labels.push(formatPageLabel(rule.style, rule.prefix, (rule.startAt || 1) + (i - rule.startPage)));
    }
    return labels;
  }
  function findPageByLabel(rules, total, label) {
    var labels = labelsForRules(rules, total);
    var idx = labels.indexOf(String(label).trim());
    return idx >= 0 ? idx : -1;
  }
  async function setPageLabels(opts) {
    var PDFLib = opts.PDFLib;
    var doc = await PDFLib.PDFDocument.load(opts.bytes, { ignoreEncryption: true });
    var nums = [];
    (opts.rules || []).slice().sort(function (a, b) { return a.startPage - b.startPage; })
      .forEach(function (r) {
        var dict = {};
        if (r.style) dict.S = PDFLib.PDFName.of(r.style);
        if (r.prefix) dict.P = PDFLib.PDFString.of(r.prefix);
        if (r.startAt && r.startAt !== 1) dict.St = PDFLib.PDFNumber.of(r.startAt);
        nums.push(PDFLib.PDFNumber.of(r.startPage));
        nums.push(doc.context.obj(dict));
      });
    var labelsDict = doc.context.obj({ Nums: doc.context.obj(nums) });
    doc.catalog.set(PDFLib.PDFName.of('PageLabels'), doc.context.register(labelsDict));
    return doc.save();
  }
  async function parsePageLabels(opts) {
    var PDFLib = opts.PDFLib;
    var doc = await PDFLib.PDFDocument.load(opts.bytes, { ignoreEncryption: true });
    var total = doc.getPageCount();
    var ref = doc.catalog.get(PDFLib.PDFName.of('PageLabels'));
    var rules = [];
    if (ref) {
      var dict = doc.context.lookup(ref);
      var nums = dict && dict.get(PDFLib.PDFName.of('Nums'));
      var arr = nums ? doc.context.lookup(nums) : null;
      if (arr && arr.asArray) {
        var items = arr.asArray();
        for (var i = 0; i + 1 < items.length; i += 2) {
          var startPage = doc.context.lookup(items[i]).asNumber();
          var d = doc.context.lookup(items[i + 1]);
          var s = d.get(PDFLib.PDFName.of('S'));
          var p = d.get(PDFLib.PDFName.of('P'));
          var st = d.get(PDFLib.PDFName.of('St'));
          rules.push({
            startPage: startPage,
            style: s ? s.decodeText() : null,
            prefix: p ? doc.context.lookup(p).decodeText() : '',
            startAt: st ? doc.context.lookup(st).asNumber() : 1
          });
        }
      }
    }
    return { rules: rules, labels: labelsForRules(rules, total), total: total };
  }

  /* ---------- 建立目錄頁 TOC ---------- */
  async function addTocPages(opts) {
    var PDFLib = opts.PDFLib;
    var doc = await PDFLib.PDFDocument.load(opts.bytes, { ignoreEncryption: true });
    doc.registerFontkit(opts.fontkit);
    var font = await doc.embedFont(opts.fontBytes, { subset: true });
    var bookmarks = (opts.bookmarks || []).filter(function (b) { return b && b.title; });
    if (!bookmarks.length) throw new Error('沒有書籤，無法建立目錄頁。請先新增書籤。');
    var perPage = 36;
    var tocCount = Math.ceil(bookmarks.length / perPage);
    var size = doc.getPage(0).getSize();
    var tocPages = [];
    for (var t = 0; t < tocCount; t++) {
      var page = doc.insertPage(t, [size.width, size.height]);
      tocPages.push(page);
      page.drawText(t === 0 ? (opts.title || '目錄') : '目錄（續）', {
        x: 56, y: size.height - 64, size: 22, font: font, color: PDFLib.rgb(0.1, 0.15, 0.35)
      });
      page.drawLine({
        start: { x: 56, y: size.height - 78 }, end: { x: size.width - 56, y: size.height - 78 },
        thickness: 1.2, color: PDFLib.rgb(0.1, 0.15, 0.35)
      });
    }
    bookmarks.forEach(function (bm, i) {
      var tp = tocPages[Math.floor(i / perPage)];
      var row = i % perPage;
      var y = size.height - 108 - row * 19;
      var indent = 56 + (bm.depth || 0) * 18;
      var title = String(bm.title).slice(0, 60);
      var pageNo = String((bm.page || 0) + tocCount + 1);
      var titleW = font.widthOfTextAtSize(title, 12);
      var noW = font.widthOfTextAtSize(pageNo, 12);
      tp.drawText(title, { x: indent, y: y, size: 12, font: font, color: PDFLib.rgb(0.12, 0.12, 0.12) });
      var dotsX = indent + titleW + 6, dotsEnd = size.width - 56 - noW - 6;
      if (dotsEnd > dotsX + 8) {
        var dotW = font.widthOfTextAtSize('.', 12) || 3;
        var dots = '.'.repeat(Math.max(1, Math.floor((dotsEnd - dotsX) / dotW)));
        tp.drawText(dots, { x: dotsX, y: y, size: 12, font: font, color: PDFLib.rgb(0.55, 0.55, 0.55) });
      }
      tp.drawText(pageNo, { x: size.width - 56 - noW, y: y, size: 12, font: font });
      // 可點擊連結
      var target = doc.getPage(Math.min(doc.getPageCount() - 1, tocCount + (bm.page || 0)));
      var annot = doc.context.obj({
        Type: 'Annot', Subtype: 'Link',
        Rect: [indent - 2, y - 3, size.width - 54, y + 14],
        Border: [0, 0, 0], F: 4,
        A: doc.context.obj({ S: 'GoTo', D: [target.ref, PDFLib.PDFName.of('Fit')] })
      });
      var annotRef = doc.context.register(annot);
      var existing = tp.node.get(PDFLib.PDFName.of('Annots'));
      var arr = existing ? doc.context.lookup(existing) : null;
      if (arr && arr.push) arr.push(annotRef);
      else tp.node.set(PDFLib.PDFName.of('Annots'), doc.context.obj([annotRef]));
    });
    return { bytes: await doc.save(), tocPages: tocCount, entries: bookmarks.length };
  }

  /* ---------- 重疊頁面 Overlay ---------- */
  async function overlayPdf(opts) {
    var PDFLib = opts.PDFLib;
    var doc = await PDFLib.PDFDocument.load(opts.bytes, { ignoreEncryption: true });
    var over = await PDFLib.PDFDocument.load(opts.overlayBytes, { ignoreEncryption: true });
    var embedded = await doc.embedPdf(over);
    var pages = doc.getPages();
    var range = opts.range || [1, pages.length];
    var opacity = opts.opacity == null ? 0.5 : opts.opacity;
    var scale = opts.scale || 1;
    var applied = 0;
    pages.forEach(function (page, i) {
      if (i + 1 < range[0] || i + 1 > range[1]) return;
      var ep = embedded[Math.min(i, embedded.length - 1)];
      if (!ep) return;
      var ps = page.getSize();
      var w = ep.width * scale, h = ep.height * scale;
      var x = (ps.width - w) / 2, y = (ps.height - h) / 2;
      if (opts.position === 'topleft') { x = 0; y = ps.height - h; }
      if (opts.position === 'bottomright') { x = ps.width - w; y = 0; }
      if (opts.fit) { w = ps.width; h = ps.height; x = 0; y = 0; }
      page.drawPage(ep, { x: x, y: y, width: w, height: h, opacity: opacity });
      applied++;
    });
    return { bytes: await doc.save(), applied: applied };
  }

  /* ---------- 嵌入檔案 / 多媒體 / 語音 ---------- */
  function makeFileSpec(doc, PDFLib, name, data, mime, description) {
    var stream = doc.context.flateStream(data, {
      Type: 'EmbeddedFile', Subtype: mime ? PDFLib.PDFName.of(mime.replace('/', '#2F')) : undefined,
      Params: doc.context.obj({ Size: data.length })
    });
    var streamRef = doc.context.register(stream);
    var spec = doc.context.obj({
      Type: 'Filespec', F: PDFLib.PDFString.of(name), UF: PDFLib.PDFHexString.fromText(name),
      Desc: PDFLib.PDFString.of(description || ''),
      EF: doc.context.obj({ F: streamRef, UF: streamRef })
    });
    return doc.context.register(spec);
  }
  function addAnnotToPage(doc, PDFLib, page, annotDict) {
    var ref = doc.context.register(doc.context.obj(annotDict));
    var existing = page.node.get(PDFLib.PDFName.of('Annots'));
    var arr = existing ? doc.context.lookup(existing) : null;
    if (arr && arr.push) arr.push(ref);
    else page.node.set(PDFLib.PDFName.of('Annots'), doc.context.obj([ref]));
    return ref;
  }
  async function embedMediaFile(opts) {
    var PDFLib = opts.PDFLib;
    var doc = await PDFLib.PDFDocument.load(opts.bytes, { ignoreEncryption: true });
    var page = doc.getPage(Math.min(opts.pageIndex || 0, doc.getPageCount() - 1));
    var specRef = makeFileSpec(doc, PDFLib, opts.name, opts.data, opts.mime, opts.description || '多媒體附件');
    addAnnotToPage(doc, PDFLib, page, {
      Type: 'Annot', Subtype: 'FileAttachment',
      Rect: [opts.x || 56, opts.y || 56, (opts.x || 56) + 28, (opts.y || 56) + 28],
      FS: specRef, Contents: PDFLib.PDFString.of(opts.description || opts.name),
      T: PDFLib.PDFString.of(opts.author || ''), F: 4, Name: 'PushPin'
    });
    // 同時登錄到名稱樹，附件面板可見
    try { await doc.attach(opts.data, opts.name, { mimeType: opts.mime, description: opts.description || '' }); } catch (e) { /* 已有同名 */ }
    return doc.save();
  }
  async function listEmbeddedFiles(opts) {
    var PDFLib = opts.PDFLib;
    var doc = await PDFLib.PDFDocument.load(opts.bytes, { ignoreEncryption: true });
    var out = [];
    var names = doc.catalog.get(PDFLib.PDFName.of('Names'));
    if (!names) return out;
    var namesDict = doc.context.lookup(names);
    var ef = namesDict.get(PDFLib.PDFName.of('EmbeddedFiles'));
    if (!ef) return out;
    var efDict = doc.context.lookup(ef);
    var arrRef = efDict.get(PDFLib.PDFName.of('Names'));
    var arr = arrRef ? doc.context.lookup(arrRef) : null;
    if (!arr || !arr.asArray) return out;
    var items = arr.asArray();
    for (var i = 0; i + 1 < items.length; i += 2) {
      var nameObj = doc.context.lookup(items[i]);
      var spec = doc.context.lookup(items[i + 1]);
      var size = 0, mime = '';
      try {
        var efd = doc.context.lookup(spec.get(PDFLib.PDFName.of('EF')));
        var stream = doc.context.lookup(efd.get(PDFLib.PDFName.of('F')));
        var params = stream.dict.get(PDFLib.PDFName.of('Params'));
        if (params) size = doc.context.lookup(params).get(PDFLib.PDFName.of('Size')).asNumber();
        var sub = stream.dict.get(PDFLib.PDFName.of('Subtype'));
        if (sub) mime = sub.decodeText();
      } catch (e) { /* ignore */ }
      out.push({ name: nameObj.decodeText(), size: size, mime: mime });
    }
    return out;
  }
  async function extractEmbeddedFile(opts) {
    var PDFLib = opts.PDFLib;
    var doc = await PDFLib.PDFDocument.load(opts.bytes, { ignoreEncryption: true });
    var namesDict = doc.context.lookup(doc.catalog.get(PDFLib.PDFName.of('Names')));
    var efDict = doc.context.lookup(namesDict.get(PDFLib.PDFName.of('EmbeddedFiles')));
    var arr = doc.context.lookup(efDict.get(PDFLib.PDFName.of('Names'))).asArray();
    for (var i = 0; i + 1 < arr.length; i += 2) {
      if (doc.context.lookup(arr[i]).decodeText() === opts.name) {
        var spec = doc.context.lookup(arr[i + 1]);
        var efd = doc.context.lookup(spec.get(PDFLib.PDFName.of('EF')));
        var stream = doc.context.lookup(efd.get(PDFLib.PDFName.of('F')));
        return PDFLib.decodePDFRawStream(stream).decode();
      }
    }
    throw new Error('找不到嵌入檔案：' + opts.name);
  }

  /* ---------- 無障礙檢查與修正 ---------- */
  async function accessibilityCheck(opts) {
    var PDFLib = opts.PDFLib;
    var doc = await PDFLib.PDFDocument.load(opts.bytes, { ignoreEncryption: true });
    var cat = doc.catalog;
    var langRef = cat.get(PDFLib.PDFName.of('Lang'));
    var markInfo = cat.get(PDFLib.PDFName.of('MarkInfo'));
    var marked = false;
    if (markInfo) {
      var mi = doc.context.lookup(markInfo);
      var m = mi.get(PDFLib.PDFName.of('Marked'));
      marked = !!(m && m.asBoolean && m.asBoolean());
    }
    var struct = cat.get(PDFLib.PDFName.of('StructTreeRoot'));
    var tagged = false;
    if (struct) {
      var st = doc.context.lookup(struct);
      var k = st.get(PDFLib.PDFName.of('K'));
      tagged = !!k;
    }
    var title = doc.getTitle() || '';
    var vp = cat.get(PDFLib.PDFName.of('ViewerPreferences'));
    var displayTitle = false;
    if (vp) {
      var vpd = doc.context.lookup(vp);
      var dt = vpd.get(PDFLib.PDFName.of('DisplayDocTitle'));
      displayTitle = !!(dt && dt.asBoolean && dt.asBoolean());
    }
    var raw = bytesToLatin1(opts.bytes);
    var hasAlt = /\/Alt\s*\(/.test(raw);
    var issues = [];
    if (!langRef) issues.push({ level: 'error', item: '文件語言（Lang）', fix: '可自動設定為 zh-Hant' });
    if (!marked) issues.push({ level: 'warn', item: 'MarkInfo Marked 標記', fix: '可自動開啟' });
    if (!title) issues.push({ level: 'error', item: '文件標題', fix: '請在文件屬性填標題' });
    if (!displayTitle) issues.push({ level: 'warn', item: '以標題顯示（DisplayDocTitle）', fix: '可自動開啟' });
    if (!tagged) issues.push({ level: 'warn', item: '結構標籤樹（StructTreeRoot）', fix: '本工具不產生完整標籤樹，非 PDF/UA' });
    if (!hasAlt) issues.push({ level: 'info', item: '圖片替代文字（Alt）', fix: '未偵測到 Alt 文字' });
    var checks = 6, passed = checks - issues.filter(function (i) { return i.level !== 'info'; }).length;
    return {
      lang: langRef ? doc.context.lookup(langRef).decodeText() : '',
      marked: marked, tagged: tagged, title: title, displayDocTitle: displayTitle,
      hasAltText: hasAlt, issues: issues,
      score: Math.round(Math.max(0, passed) / checks * 100)
    };
  }
  async function fixAccessibility(opts) {
    var PDFLib = opts.PDFLib;
    var doc = await PDFLib.PDFDocument.load(opts.bytes, { ignoreEncryption: true });
    doc.catalog.set(PDFLib.PDFName.of('Lang'), PDFLib.PDFString.of(opts.lang || 'zh-Hant'));
    doc.catalog.set(PDFLib.PDFName.of('MarkInfo'),
      doc.context.register(doc.context.obj({ Marked: true })));
    doc.catalog.set(PDFLib.PDFName.of('ViewerPreferences'),
      doc.context.register(doc.context.obj({ DisplayDocTitle: true })));
    if (opts.title) doc.setTitle(opts.title);
    return doc.save();
  }

  /* ---------- 註解回覆串 / 狀態 / 語音 ---------- */
  var REVIEW_STATES = { accepted: 'Accepted', rejected: 'Rejected', completed: 'Completed', cancelled: 'Cancelled', none: 'None' };
  function pdfDate(d) {
    d = d || new Date();
    function p(n) { return String(n).padStart(2, '0'); }
    return 'D:' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) +
      p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
  }
  async function addCommentThreads(opts) {
    var PDFLib = opts.PDFLib;
    var doc = await PDFLib.PDFDocument.load(opts.bytes, { ignoreEncryption: true });
    var count = 0;
    (opts.threads || []).forEach(function (th) {
      var page = doc.getPage(Math.min(th.page || 0, doc.getPageCount() - 1));
      var x = th.x || 72, y = th.y || 720;
      var parentRef = addAnnotToPage(doc, PDFLib, page, {
        Type: 'Annot', Subtype: 'Text', Rect: [x, y, x + 24, y + 24],
        Contents: PDFLib.PDFHexString.fromText(th.text || ''),
        T: PDFLib.PDFHexString.fromText(th.author || ''),
        Subj: PDFLib.PDFHexString.fromText(th.subject || '註解'),
        M: PDFLib.PDFString.of(pdfDate(th.date ? new Date(th.date) : null)),
        State: REVIEW_STATES[th.status] || 'None', StateModel: 'Review',
        Name: 'Comment', Open: false, F: 4
      });
      count++;
      (th.replies || []).forEach(function (r, ri) {
        addAnnotToPage(doc, PDFLib, page, {
          Type: 'Annot', Subtype: 'Text', Rect: [x, y, x + 24, y + 24],
          Contents: PDFLib.PDFHexString.fromText(r.text || ''),
          T: PDFLib.PDFHexString.fromText(r.author || ''),
          M: PDFLib.PDFString.of(pdfDate(r.date ? new Date(r.date) : null)),
          IRT: parentRef, RT: 'R',
          State: REVIEW_STATES[r.status] || 'None', StateModel: 'Review',
          Name: 'Comment', Open: false, F: 4
        });
        count++; void ri;
      });
    });
    return { bytes: await doc.save(), annotations: count };
  }
  async function parseCommentThreads(opts) {
    var PDFLib = opts.PDFLib;
    var doc = await PDFLib.PDFDocument.load(opts.bytes, { ignoreEncryption: true });
    var threads = [], byRef = {};
    doc.getPages().forEach(function (page, pi) {
      var annotsRef = page.node.get(PDFLib.PDFName.of('Annots'));
      if (!annotsRef) return;
      var arr = doc.context.lookup(annotsRef);
      if (!arr || !arr.asArray) return;
      arr.asArray().forEach(function (ref) {
        var a = doc.context.lookup(ref);
        if (!a || !a.get) return;
        var sub = a.get(PDFLib.PDFName.of('Subtype'));
        if (!sub || sub.decodeText() !== 'Text') return;
        function txt(key) {
          var v = a.get(PDFLib.PDFName.of(key));
          return v ? doc.context.lookup(v).decodeText() : '';
        }
        var entry = {
          page: pi, author: txt('T'), text: txt('Contents'), subject: txt('Subj'),
          status: txt('State') || 'None', replies: [], _ref: String(ref)
        };
        var irt = a.get(PDFLib.PDFName.of('IRT'));
        if (irt && byRef[String(irt)]) byRef[String(irt)].replies.push(entry);
        else { threads.push(entry); byRef[String(ref)] = entry; }
      });
    });
    threads.forEach(function (t) { delete t._ref; t.replies.forEach(function (r) { delete r._ref; }); });
    return threads;
  }

  /* ---------- FDF ---------- */
  function fdfEscape(s) {
    return String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(')
      .replace(/\)/g, '\\)').replace(/\r/g, '\\r').replace(/\n/g, '\\n');
  }
  function formDataToFdf(values, pdfFileName) {
    var fields = Object.keys(values || {}).map(function (name) {
      var v = values[name];
      var val = typeof v === 'boolean' ? (v ? '/Yes' : '/Off') : '(' + fdfEscape(v) + ')';
      return '<< /T (' + fdfEscape(name) + ') /V ' + val + ' >>';
    }).join('\n');
    return '%FDF-1.2\n1 0 obj\n<< /FDF << /Fields [\n' + fields + '\n] /F (' +
      fdfEscape(pdfFileName || '') + ') >> >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n';
  }
  function fdfUnescape(s) {
    return s.replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\([()\\])/g, '$1');
  }
  function parseFdf(text) {
    var values = {};
    var re = /\/T\s*\((?:\\.|[^()\\])*\)\s*\/V\s*(\((?:\\.|[^()\\])*\)|\/[A-Za-z0-9_]+)/g;
    var m;
    while ((m = re.exec(String(text))) !== null) {
      var namePart = m[0].match(/\/T\s*\(((?:\\.|[^()\\])*)\)/)[1];
      var raw = m[1];
      if (raw[0] === '/') values[fdfUnescape(namePart)] = raw === '/Yes' || raw === '/On';
      else values[fdfUnescape(namePart)] = fdfUnescape(raw.slice(1, -1));
    }
    return values;
  }

  /* ---------- Tab 順序 ---------- */
  async function setTabOrder(opts) {
    var PDFLib = opts.PDFLib;
    var doc = await PDFLib.PDFDocument.load(opts.bytes, { ignoreEncryption: true });
    var order = opts.order || [];
    var rank = {};
    order.forEach(function (n, i) { rank[n] = i; });
    var form = doc.getForm();
    var fields = form.getFields();
    function fieldNameOfRef(ref) {
      for (var i = 0; i < fields.length; i++) {
        if (fields[i].ref && String(fields[i].ref) === String(ref)) return fields[i].getName();
      }
      try {
        var d = doc.context.lookup(ref);
        var t = d.get(PDFLib.PDFName.of('T'));
        if (t) return doc.context.lookup(t).decodeText();
        var parent = d.get(PDFLib.PDFName.of('Parent'));
        if (parent) {
          var pd = doc.context.lookup(parent);
          var pt = pd.get(PDFLib.PDFName.of('T'));
          if (pt) return doc.context.lookup(pt).decodeText();
        }
      } catch (e) { /* ignore */ }
      return '';
    }
    // AcroForm Fields 順序
    try {
      var acroRef = doc.catalog.get(PDFLib.PDFName.of('AcroForm'));
      var acro = doc.context.lookup(acroRef);
      var fieldsArr = doc.context.lookup(acro.get(PDFLib.PDFName.of('Fields')));
      var items = fieldsArr.asArray().slice();
      items.sort(function (a, b) {
        return (rank[fieldNameOfRef(a)] == null ? 999 : rank[fieldNameOfRef(a)]) -
               (rank[fieldNameOfRef(b)] == null ? 999 : rank[fieldNameOfRef(b)]);
      });
      acro.set(PDFLib.PDFName.of('Fields'), doc.context.obj(items));
    } catch (e) { /* 無 AcroForm */ }
    // 每頁 Annots 順序 + /Tabs
    doc.getPages().forEach(function (page) {
      page.node.set(PDFLib.PDFName.of('Tabs'), PDFLib.PDFName.of('R'));
      var annotsRef = page.node.get(PDFLib.PDFName.of('Annots'));
      if (!annotsRef) return;
      var arr = doc.context.lookup(annotsRef);
      if (!arr || !arr.asArray) return;
      var items = arr.asArray().slice();
      items.sort(function (a, b) {
        var ra = rank[fieldNameOfRef(a)], rb = rank[fieldNameOfRef(b)];
        return (ra == null ? 999 : ra) - (rb == null ? 999 : rb);
      });
      page.node.set(PDFLib.PDFName.of('Annots'), doc.context.obj(items));
    });
    return doc.save();
  }
  async function getTabOrder(opts) {
    var PDFLib = opts.PDFLib;
    var doc = await PDFLib.PDFDocument.load(opts.bytes, { ignoreEncryption: true });
    var names = [];
    doc.getPages().forEach(function (page) {
      var annotsRef = page.node.get(PDFLib.PDFName.of('Annots'));
      if (!annotsRef) return;
      var arr = doc.context.lookup(annotsRef);
      if (!arr || !arr.asArray) return;
      arr.asArray().forEach(function (ref) {
        try {
          var d = doc.context.lookup(ref);
          var sub = d.get(PDFLib.PDFName.of('Subtype'));
          if (!sub || sub.decodeText() !== 'Widget') return;
          var t = d.get(PDFLib.PDFName.of('T'));
          if (!t) {
            var parent = d.get(PDFLib.PDFName.of('Parent'));
            if (parent) t = doc.context.lookup(parent).get(PDFLib.PDFName.of('T'));
          }
          if (t) names.push(doc.context.lookup(t).decodeText());
        } catch (e) { /* ignore */ }
      });
    });
    return names;
  }

  /* ---------- 表單送出 ---------- */
  function buildSubmitData(values, format) {
    values = values || {};
    if (format === 'fdf') return formDataToFdf(values, '');
    if (format === 'html') {
      return Object.keys(values).map(function (k) {
        return encodeURIComponent(k) + '=' + encodeURIComponent(values[k] === true ? 'Yes' : values[k]);
      }).join('&');
    }
    var fields = Object.keys(values).map(function (k) {
      return '  <field name="' + esc(k) + '"><value>' + esc(values[k] === true ? 'Yes' : values[k]) + '</value></field>';
    }).join('\n');
    return '<?xml version="1.0" encoding="UTF-8"?>\n<xfdf xmlns="http://ns.adobe.com/xfdf/" xml:space="preserve">\n<fields>\n' +
      fields + '\n</fields>\n</xfdf>\n';
  }
  async function addSubmitButton(opts) {
    var PDFLib = opts.PDFLib;
    var doc = await PDFLib.PDFDocument.load(opts.bytes, { ignoreEncryption: true });
    doc.registerFontkit(opts.fontkit);
    var font = await doc.embedFont(opts.fontBytes, { subset: true });
    var form = doc.getForm();
    var name = opts.name || '送出按鈕';
    var button;
    try { button = form.getButton(name); } catch (e) { button = form.createButton(name); }
    var page = doc.getPage(Math.min(opts.pageIndex || 0, doc.getPageCount() - 1));
    button.addToPage(opts.label || '送出表單', page, {
      x: opts.x || 56, y: opts.y || 56, width: opts.w || 140, height: opts.h || 32,
      font: font, fontSize: 13,
      backgroundColor: PDFLib.rgb(0.12, 0.35, 0.75), textColor: PDFLib.rgb(1, 1, 1),
      borderColor: PDFLib.rgb(0.08, 0.25, 0.55), borderWidth: 1
    });
    // 寫入 SubmitForm 動作
    var flags = opts.format === 'html' ? 4 : (opts.format === 'fdf' ? 0 : 32); // 32=XFDF
    var action = doc.context.obj({
      S: 'SubmitForm',
      F: doc.context.obj({ FS: 'URL', F: PDFLib.PDFString.of(opts.url || '') }),
      Flags: flags
    });
    var widgets = button.acroField.getWidgets();
    widgets.forEach(function (w) {
      w.dict.set(PDFLib.PDFName.of('A'), doc.context.register(action));
    });
    return doc.save({ useObjectStreams: false });
  }

  /* ---------- XMP / 輸出意圖 / PDF-A / PDF-X ---------- */
  function buildXmp(opts) {
    var now = new Date().toISOString();
    var extra = '';
    if (opts.pdfaid) {
      extra += '<pdfaid:part>' + opts.pdfaid.part + '</pdfaid:part>' +
        '<pdfaid:conformance>' + opts.pdfaid.conformance + '</pdfaid:conformance>';
    }
    if (opts.pdfxid) extra += '<pdfxid:GTS_PDFXVersion>' + esc(opts.pdfxid) + '</pdfxid:GTS_PDFXVersion>';
    return '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>\n' +
      '<x:xmpmeta xmlns:x="adobe:ns:meta/">\n<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">\n' +
      '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" ' +
      'xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:pdf="http://ns.adobe.com/pdf/1.3/" ' +
      'xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/" xmlns:pdfxid="http://ns.adobe.com/pdfx/1.3/">\n' +
      '<dc:title><rdf:Alt><rdf:li xml:lang="x-default">' + esc(opts.title || '文件') + '</rdf:li></rdf:Alt></dc:title>\n' +
      '<dc:language><rdf:Bag><rdf:li>' + esc(opts.lang || 'zh-Hant') + '</rdf:li></rdf:Bag></dc:language>\n' +
      '<xmp:CreateDate>' + now + '</xmp:CreateDate><xmp:ModifyDate>' + now + '</xmp:ModifyDate>\n' +
      '<xmp:CreatorTool>PWD-Editor</xmp:CreatorTool><pdf:Producer>PWD-Editor</pdf:Producer>\n' +
      extra + '\n</rdf:Description>\n</rdf:RDF>\n</x:xmpmeta>\n<?xpacket end="w"?>';
  }
  function setXmpMetadata(doc, PDFLib, xml) {
    var stream = doc.context.flateStream(latin1ToBytes(unescape(encodeURIComponent(xml))), {
      Type: 'Metadata', Subtype: 'XML'
    });
    doc.catalog.set(PDFLib.PDFName.of('Metadata'), doc.context.register(stream));
  }
  function addOutputIntent(doc, PDFLib, iccBytes, subtype, identifier) {
    var iccStream = doc.context.flateStream(iccBytes, { N: 3, Alternate: 'DeviceRGB' });
    var intent = doc.context.obj({
      Type: 'OutputIntent', S: subtype,
      OutputConditionIdentifier: PDFLib.PDFString.of(identifier),
      Info: PDFLib.PDFString.of(identifier),
      RegistryName: PDFLib.PDFString.of('http://www.color.org'),
      DestOutputProfile: doc.context.register(iccStream)
    });
    doc.catalog.set(PDFLib.PDFName.of('OutputIntents'),
      doc.context.obj([doc.context.register(intent)]));
  }
  function stripForArchive(doc, PDFLib) {
    ['OpenAction', 'AA', 'Names'].forEach(function (k) {
      try { doc.catalog.delete(PDFLib.PDFName.of(k)); } catch (e) { /* ignore */ }
    });
    try {
      var acroRef = doc.catalog.get(PDFLib.PDFName.of('AcroForm'));
      if (acroRef) {
        var acro = doc.context.lookup(acroRef);
        acro.delete(PDFLib.PDFName.of('XFA'));
      }
    } catch (e) { /* ignore */ }
  }
  async function convertPdfA(opts) {
    var PDFLib = opts.PDFLib;
    var doc = await PDFLib.PDFDocument.load(opts.bytes, { ignoreEncryption: true });
    stripForArchive(doc, PDFLib);
    doc.catalog.set(PDFLib.PDFName.of('Lang'), PDFLib.PDFString.of(opts.lang || 'zh-Hant'));
    doc.catalog.set(PDFLib.PDFName.of('MarkInfo'),
      doc.context.register(doc.context.obj({ Marked: true })));
    if (opts.title) doc.setTitle(opts.title);
    doc.setProducer('PWD-Editor');
    setXmpMetadata(doc, PDFLib, buildXmp({
      title: opts.title || doc.getTitle() || '文件', lang: opts.lang,
      pdfaid: { part: 2, conformance: 'B' }
    }));
    if (opts.iccBytes) addOutputIntent(doc, PDFLib, opts.iccBytes, 'GTS_PDFA1', 'sRGB IEC61966-2.1');
    var bytes = await doc.save({ useObjectStreams: false });
    var report = await validatePdfA({ PDFLib: PDFLib, bytes: bytes });
    return { bytes: bytes, report: report };
  }
  async function convertPdfX(opts) {
    var PDFLib = opts.PDFLib;
    var doc = await PDFLib.PDFDocument.load(opts.bytes, { ignoreEncryption: true });
    stripForArchive(doc, PDFLib);
    var bleed = opts.bleedPt == null ? 9 : opts.bleedPt; // 3mm
    doc.getPages().forEach(function (page) {
      var mb = page.getMediaBox();
      try {
        page.setTrimBox(mb.x + bleed, mb.y + bleed,
          Math.max(10, mb.width - bleed * 2), Math.max(10, mb.height - bleed * 2));
        page.setBleedBox(mb.x, mb.y, mb.width, mb.height);
      } catch (e) { /* ignore */ }
    });
    if (opts.title) doc.setTitle(opts.title);
    setXmpMetadata(doc, PDFLib, buildXmp({
      title: opts.title || doc.getTitle() || '文件', lang: opts.lang, pdfxid: 'PDF/X-4'
    }));
    if (opts.iccBytes) addOutputIntent(doc, PDFLib, opts.iccBytes, 'GTS_PDFX', 'sRGB IEC61966-2.1');
    // GTS_PDFXVersion 資訊字典
    try {
      var infoRef = doc.context.trailerInfo.Info;
      if (infoRef) {
        var info = doc.context.lookup(infoRef);
        info.set(PDFLib.PDFName.of('GTS_PDFXVersion'), PDFLib.PDFString.of('PDF/X-4'));
        info.set(PDFLib.PDFName.of('Trapped'), PDFLib.PDFName.of('False'));
      }
    } catch (e) { /* ignore */ }
    var bytes = await doc.save({ useObjectStreams: false });
    var report = await validatePdfX({ PDFLib: PDFLib, bytes: bytes });
    return { bytes: bytes, report: report };
  }
  function readXmp(doc, PDFLib) {
    try {
      var ref = doc.catalog.get(PDFLib.PDFName.of('Metadata'));
      if (!ref) return '';
      var stream = doc.context.lookup(ref);
      var data = PDFLib.decodePDFRawStream(stream).decode();
      return decodeURIComponent(escape(bytesToLatin1(data)));
    } catch (e) { return ''; }
  }
  async function fontInventory(doc, PDFLib) {
    var fonts = {}, seen = new Set();
    doc.context.enumerateIndirectObjects().forEach(function (pair) {
      var obj = pair[1];
      if (!obj || !obj.get || seen.has(String(pair[0]))) return;
      seen.add(String(pair[0]));
      try {
        var type = obj.get(PDFLib.PDFName.of('Type'));
        var subtype = obj.get(PDFLib.PDFName.of('Subtype'));
        if (!subtype) return;
        var st = subtype.decodeText();
        if (['Type1', 'TrueType', 'Type0', 'CIDFontType0', 'CIDFontType2', 'MMType1'].indexOf(st) < 0) return;
        if (type && type.decodeText() !== 'Font') return;
        var base = obj.get(PDFLib.PDFName.of('BaseFont'));
        var name = base ? base.decodeText() : '(未命名)';
        var embedded = false;
        var fdRef = obj.get(PDFLib.PDFName.of('FontDescriptor'));
        if (fdRef) {
          var fd = doc.context.lookup(fdRef);
          embedded = !!(fd.get(PDFLib.PDFName.of('FontFile')) ||
            fd.get(PDFLib.PDFName.of('FontFile2')) || fd.get(PDFLib.PDFName.of('FontFile3')));
        }
        if (st === 'Type0') {
          var desc = obj.get(PDFLib.PDFName.of('DescendantFonts'));
          if (desc) {
            var arr = doc.context.lookup(desc).asArray();
            arr.forEach(function (r) {
              var d = doc.context.lookup(r);
              var fd2 = d.get(PDFLib.PDFName.of('FontDescriptor'));
              if (fd2) {
                var fdd = doc.context.lookup(fd2);
                if (fdd.get(PDFLib.PDFName.of('FontFile2')) || fdd.get(PDFLib.PDFName.of('FontFile3'))) embedded = true;
              }
            });
          }
        }
        if (!fonts[name] || embedded) fonts[name] = { name: name, subtype: st, embedded: embedded };
      } catch (e) { /* ignore */ }
    });
    return Object.values(fonts);
  }
  async function validatePdfA(opts) {
    var PDFLib = opts.PDFLib;
    var doc = await PDFLib.PDFDocument.load(opts.bytes, { ignoreEncryption: true });
    var xmp = readXmp(doc, PDFLib);
    var fonts = await fontInventory(doc, PDFLib);
    var raw = bytesToLatin1(opts.bytes);
    var checks = [
      { item: 'XMP pdfaid 標識（part=2, conformance=B）', ok: /pdfaid:part>2</.test(xmp) && /pdfaid:conformance>B</.test(xmp) },
      { item: 'sRGB 輸出意圖（OutputIntent）', ok: !!doc.catalog.get(PDFLib.PDFName.of('OutputIntents')) },
      { item: '所有字型已嵌入', ok: fonts.length > 0 && fonts.every(function (f) { return f.embedded; }),
        detail: fonts.filter(function (f) { return !f.embedded; }).map(function (f) { return f.name; }).join('、') },
      { item: '未加密', ok: !/\/Encrypt\b/.test(raw) },
      { item: '無 JavaScript / 開啟動作', ok: !/\/JavaScript\b/.test(raw) && !doc.catalog.get(PDFLib.PDFName.of('OpenAction')) },
      { item: '無附件名稱樹', ok: !doc.catalog.get(PDFLib.PDFName.of('Names')) },
      { item: '文件語言已設定', ok: !!doc.catalog.get(PDFLib.PDFName.of('Lang')) },
      { item: 'MarkInfo Marked', ok: !!doc.catalog.get(PDFLib.PDFName.of('MarkInfo')) }
    ];
    return { standard: 'PDF/A-2b（自檢）', checks: checks,
      passed: checks.filter(function (c) { return c.ok; }).length, total: checks.length,
      allPassed: checks.every(function (c) { return c.ok; }) };
  }
  async function validatePdfX(opts) {
    var PDFLib = opts.PDFLib;
    var doc = await PDFLib.PDFDocument.load(opts.bytes, { ignoreEncryption: true });
    var xmp = readXmp(doc, PDFLib);
    var fonts = await fontInventory(doc, PDFLib);
    var raw = bytesToLatin1(opts.bytes);
    var hasTrim = doc.getPages().every(function (p) { return !!p.node.get(PDFLib.PDFName.of('TrimBox')); });
    var checks = [
      { item: 'XMP pdfxid 標識', ok: /GTS_PDFXVersion/.test(xmp) },
      { item: '輸出意圖（OutputIntent）', ok: !!doc.catalog.get(PDFLib.PDFName.of('OutputIntents')) },
      { item: 'TrimBox / BleedBox 已設定', ok: hasTrim },
      { item: '所有字型已嵌入', ok: fonts.length > 0 && fonts.every(function (f) { return f.embedded; }),
        detail: fonts.filter(function (f) { return !f.embedded; }).map(function (f) { return f.name; }).join('、') },
      { item: '未加密', ok: !/\/Encrypt\b/.test(raw) },
      { item: '無 JavaScript', ok: !/\/JavaScript\b/.test(raw) }
    ];
    return { standard: 'PDF/X-4（自檢）', checks: checks,
      passed: checks.filter(function (c) { return c.ok; }).length, total: checks.length,
      allPassed: checks.every(function (c) { return c.ok; }) };
  }

  /* ---------- 印刷預檢 / 灰階 ---------- */
  async function preflightReport(opts) {
    var PDFLib = opts.PDFLib;
    var doc = await PDFLib.PDFDocument.load(opts.bytes, { ignoreEncryption: true });
    var fonts = await fontInventory(doc, PDFLib);
    var colorspaces = {}, images = [], transparency = false;
    var pageSizes = doc.getPages().map(function (p) { return p.getSize(); });
    doc.context.enumerateIndirectObjects().forEach(function (pair) {
      var obj = pair[1];
      if (!obj) return;
      try {
        if (obj.dict && obj.dict.get) { // stream
          var subtype = obj.dict.get(PDFLib.PDFName.of('Subtype'));
          if (subtype && subtype.decodeText() === 'Image') {
            var w = obj.dict.get(PDFLib.PDFName.of('Width'));
            var h = obj.dict.get(PDFLib.PDFName.of('Height'));
            var cs = obj.dict.get(PDFLib.PDFName.of('ColorSpace'));
            var csName = cs ? String(cs) : '';
            if (csName) colorspaces[csName.replace(/^\//, '')] = true;
            var iw = w ? w.asNumber() : 0, ih = h ? h.asNumber() : 0;
            var pageW = pageSizes[0] ? pageSizes[0].width : 595;
            images.push({ width: iw, height: ih, colorSpace: csName,
              approxDpi: pageW ? Math.round(iw / (pageW / 72)) : 0 });
            if (obj.dict.get(PDFLib.PDFName.of('SMask'))) transparency = true;
          }
        }
        if (obj.get) {
          var ca = obj.get(PDFLib.PDFName.of('ca')) || obj.get(PDFLib.PDFName.of('CA'));
          if (ca && ca.asNumber && ca.asNumber() < 1) transparency = true;
          var cs2 = obj.get(PDFLib.PDFName.of('ColorSpace'));
          if (cs2) colorspaces[String(cs2).replace(/^\//, '')] = true;
        }
      } catch (e) { /* ignore */ }
    });
    // 內容串流色彩運算子掃描
    var operators = { rgb: 0, cmyk: 0, gray: 0 };
    doc.getPages().forEach(function (page) {
      try {
        var contents = page.node.get(PDFLib.PDFName.of('Contents'));
        if (!contents) return;
        var refs = [];
        var looked = doc.context.lookup(contents);
        if (looked && looked.asArray) refs = looked.asArray();
        else refs = [contents];
        refs.forEach(function (r) {
          var stream = doc.context.lookup(r);
          var text = bytesToLatin1(PDFLib.decodePDFRawStream(stream).decode());
          operators.rgb += (text.match(/[\d.]+\s+[\d.]+\s+[\d.]+\s+(rg|RG)\b/g) || []).length;
          operators.cmyk += (text.match(/[\d.]+\s+[\d.]+\s+[\d.]+\s+[\d.]+\s+(k|K)\b/g) || []).length;
          operators.gray += (text.match(/[\d.]+\s+(g|G)\b/g) || []).length;
        });
      } catch (e) { /* ignore */ }
    });
    var sizes = {};
    pageSizes.forEach(function (s) { sizes[Math.round(s.width) + 'x' + Math.round(s.height)] = true; });
    var issues = [];
    fonts.filter(function (f) { return !f.embedded; }).forEach(function (f) {
      issues.push('字型未嵌入：' + f.name);
    });
    images.filter(function (im) { return im.approxDpi > 0 && im.approxDpi < 150; }).forEach(function (im) {
      issues.push('圖片解析度偏低（約 ' + im.approxDpi + ' dpi，' + im.width + 'x' + im.height + '）');
    });
    if (Object.keys(sizes).length > 1) issues.push('頁面尺寸不一致：' + Object.keys(sizes).join('、'));
    return {
      pages: doc.getPageCount(), fonts: fonts,
      colorspaces: Object.keys(colorspaces), colorOperators: operators,
      images: images, transparency: transparency,
      pageSizes: Object.keys(sizes), issues: issues
    };
  }
  function grayOf(r, g, b) { return (0.299 * r + 0.587 * g + 0.114 * b).toFixed(4); }
  function grayscaleContent(text) {
    return text
      .replace(/([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+rg\b/g, function (_m, r, g, b) { return grayOf(+r, +g, +b) + ' g'; })
      .replace(/([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+RG\b/g, function (_m, r, g, b) { return grayOf(+r, +g, +b) + ' G'; })
      .replace(/([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+k\b/g, function (_m, c, m, y, k) {
        return (1 - Math.min(1, +k + 0.3 * +c + 0.59 * +m + 0.11 * +y)).toFixed(4) + ' g';
      })
      .replace(/([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+K\b/g, function (_m, c, m, y, k) {
        return (1 - Math.min(1, +k + 0.3 * +c + 0.59 * +m + 0.11 * +y)).toFixed(4) + ' G';
      });
  }
  async function grayscaleConvert(opts) {
    var PDFLib = opts.PDFLib;
    var doc = await PDFLib.PDFDocument.load(opts.bytes, { ignoreEncryption: true });
    var changed = 0;
    doc.getPages().forEach(function (page) {
      var contents = page.node.get(PDFLib.PDFName.of('Contents'));
      if (!contents) return;
      var looked = doc.context.lookup(contents);
      var refs = looked && looked.asArray ? looked.asArray() : [contents];
      var newRefs = refs.map(function (r) {
        var stream = doc.context.lookup(r);
        var text = bytesToLatin1(PDFLib.decodePDFRawStream(stream).decode());
        var converted = grayscaleContent(text);
        if (converted !== text) changed++;
        return doc.context.register(doc.context.flateStream(latin1ToBytes(converted)));
      });
      page.node.set(PDFLib.PDFName.of('Contents'),
        newRefs.length === 1 ? newRefs[0] : doc.context.obj(newRefs));
    });
    return { bytes: await doc.save(), changedStreams: changed };
  }

  /* ---------- XFDF 註解匯入 ---------- */
  function parseAnnotXfdf(xml) {
    var anns = [];
    var re = /<(text|freetext|highlight|square|circle|line|ink|stamp)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
    var m;
    function attr(attrs, name) {
      var mm = attrs.match(new RegExp(name + '="([^"]*)"'));
      return mm ? mm[1] : '';
    }
    while ((m = re.exec(String(xml))) !== null) {
      var contents = (m[3].match(/<contents>([\s\S]*?)<\/contents>/i) || [])[1] || '';
      var rect = attr(m[2], 'rect').split(',').map(Number);
      anns.push({
        type: m[1].toLowerCase(), page: parseInt(attr(m[2], 'page'), 10) || 0,
        x: rect[0] || 0, y: rect[1] || 0,
        w: (rect[2] || 0) - (rect[0] || 0), h: (rect[3] || 0) - (rect[1] || 0),
        text: contents.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'),
        author: attr(m[2], 'title'), color: attr(m[2], 'color')
      });
    }
    return anns;
  }

  /* ---------- 文字區塊分組（原地編輯） ----------
     items: pdfjs text items {str, transform:[a,b,c,d,x,y], width, height}
     先依 y 分行、行內依大間隔切段（表格欄位），再依行距/對齊/字級合併成段落區塊 */
  function groupTextBlocks(items, opts) {
    /* 表格逐格切分（wang 2026-12-27）：opts.vLines/hLines 為頁面格線
       （PDF 座標）。同列跨垂直格線或欄距過大強制拆格；跨水平格線或
       水平範圍不重疊不上下合併；同格多行（無格線隔開）仍合併。
       opts 選填，舊呼叫完全向下相容。 */
    opts = opts || {};
    var vLines = (opts.vLines || []).filter(function (l) {
      return l && isFinite(l.x) && isFinite(l.y0) && isFinite(l.y1);
    }).map(function (l) {
      return { x: l.x, y0: Math.min(l.y0, l.y1), y1: Math.max(l.y0, l.y1) };
    });
    var hLines = (opts.hLines || []).filter(function (l) {
      return l && isFinite(l.y) && isFinite(l.x0) && isFinite(l.x1);
    }).map(function (l) {
      return { y: l.y, x0: Math.min(l.x0, l.x1), x1: Math.max(l.x0, l.x1) };
    });
    /* 有格線（橫或豎）才放寬鄰欄防護，且放寬只給起點對齊（<=6pt）、
       不跨豎線的同格續行（#306：只有豎線、右欄有字時續行也要合併，
       否則送翻譯漏翻尾行）；無格線維持 #76 防護，有鄰欄逐行獨立，
       無橫線檢查表不整欄黏成一塊。 */
    var hasGrid = vLines.length > 0 || hLines.length > 0;
    /* 目錄頁掉字根因（wang 實機）：子節編號與標題間隔大於切段門檻、章頁碼被
       定位空白隔開，先被切成不同段，再跨行合併成整頁巨型區塊；編輯時覆蓋框
       涵蓋不屬於該區塊的標題/點線/頁碼，一併擦掉且以單一字級重畫。
       修法：同行定位空白/點線連接、點線行不跨行合併、字級/粗體不同不合併，
       且區塊覆蓋框若涵蓋他人文字就拆回逐行——編輯一處不得擦掉別處。 */
    var spaces = [];
    var norm = [];
    (items || []).forEach(function (it) {
      if (!it || !it.str || !it.transform) return;
      /* 旋轉文字（圖面標籤）：transform 的 b/c 是方向，舊版只取 |d|
         當字級、把 width 當水平寬，斜向標籤的框完全錯位，翻譯取代
         遮不住原文、譯文與中文重疊。改算方向/字級/四角 quad 與
         軸對齊 bbox，遮蓋以 quad 多邊形為準。 */
      var tr = it.transform;
      var size = Math.hypot(tr[0], tr[1]) || Math.abs(tr[3]) || it.height || 12;
      var ux = size ? tr[0] / size : 1, uy = size ? tr[1] / size : 0;
      if (!isFinite(ux) || !isFinite(uy) || (Math.abs(ux) < 1e-6 && Math.abs(uy) < 1e-6)) { ux = 1; uy = 0; }
      var angle = Math.atan2(uy, ux) * 180 / Math.PI;
      var tw = it.width || it.str.length * size * 0.6;
      var ox = tr[4], oy = tr[5], vx = -uy, vy = ux;
      var quad = [
        [ox - vx * size * 0.28 - ux * 1, oy - vy * size * 0.28 - uy * 1],
        [ox + ux * (tw + 1) - vx * size * 0.28, oy + uy * (tw + 1) - vy * size * 0.28],
        [ox + ux * (tw + 1) + vx * size * 1.08, oy + uy * (tw + 1) + vy * size * 1.08],
        [ox - ux * 1 + vx * size * 1.08, oy - uy * 1 + vy * size * 1.08]];
      var xs = quad.map(function (q) { return q[0]; }), ys = quad.map(function (q) { return q[1]; });
      var bx = Math.min.apply(null, xs), by = Math.min.apply(null, ys);
      var rec = { str: it.str, x: ox, y: oy, w: tw, size: size,
        angle: angle, quad: quad, bx: bx, by: by,
        bw: Math.max.apply(null, xs) - bx, bh: Math.max.apply(null, ys) - by,
        perp: -uy * ox + ux * oy, along: ux * ox + uy * oy,
        fontName: it.fontName || '' };
      if (it.str.trim()) norm.push(rec); else spaces.push(rec);
    });
    if (!norm.length) return [];
    norm.sort(function (a, b) { return b.y - a.y || a.x - b.x; });
    var lines = [];
    norm.forEach(function (it) {
      var line = lines.find(function (l) {
        return Math.abs(l.angle - it.angle) <= 3 &&
          Math.abs(l.perp - it.perp) <= Math.max(2, it.size * 0.45);
      });
      if (!line) { line = { y: it.y, angle: it.angle, perp: it.perp, items: [] }; lines.push(line); }
      line.items.push(it);
    });
    var leaderRe = /\.{3,}|…{2,}|·{3,}/;
    /* #376 表格逐格（格線擷取不到時）：上下列的欄位間隔在同一 x 位置
       對齊（表頭與資料列的格界），就是儲存格邊界證據。要求另一列也有
       夠寬的間隔且間隔中心接近，避免一般段落詞距誤拆。 */
    function columnGapEvidence(line, prev, it) {
      var size = Math.max(it.size, prev.size);
      var g0 = prev.x + prev.w, g1 = it.x;
      if (g1 - g0 < Math.max(6, size * 0.45)) return false;
      var center = (g0 + g1) / 2;
      return lines.some(function (other) {
        if (other === line || Math.abs(other.angle) > 3) return false;
        var dy = Math.abs(other.y - line.y);
        if (dy < size * 0.8 || dy > size * 4.5) return false;
        var items = other.items.slice().sort(function (a, b) { return a.x - b.x; });
        for (var i = 0; i + 1 < items.length; i++) {
          var aEnd = items[i].x + items[i].w, bStart = items[i + 1].x;
          if (bStart - aEnd < Math.max(6, size * 0.45)) continue;
          if (Math.abs((aEnd + bStart) / 2 - center) <= Math.max(10, size * 1.25) &&
              aEnd < center && bStart > center) return true;
        }
        return false;
      });
    }
    var segments = [];
    lines.forEach(function (line) {
      line.items.sort(function (a, b) { return a.along - b.along; });
      var seg = null;
      line.items.forEach(function (it) {
        var join = false;
        if (seg) {
          var gap = it.along - seg.alongEnd;
          var segText = seg.parts.map(function (p) { return p.str; }).join(' ');
          // 定位空白（tab）橫跨間隔 = 同一行排版（章標題→頁碼），不是欄位
          var bridged = Math.abs(it.angle) <= 3 && spaces.some(function (sp) {
            return Math.abs(sp.y - it.y) <= Math.max(2, it.size * 0.45) &&
              sp.x <= seg.x + seg.w + 2 && sp.x + sp.w >= it.x - 2;
          });
          join = gap <= Math.max(12, it.size * 1.35) || bridged ||
            // 點線引導（目錄）：編號與標題/頁碼是同一行，即使間隔較大
            (gap <= 72 && (leaderRe.test(segText) || leaderRe.test(it.str)));
          /* 表格逐格：跨垂直格線一律拆（即使標籤與值靠得很近、或有
             定位空白/點線連接）；欄距過大也拆，但目錄點線/定位空白
             連接是同一行排版，不因欄距拆（否則目錄編號與頁碼分家）。 */
          if (Math.abs(it.angle) <= 3) {
            var prev = seg.parts[seg.parts.length - 1];
            var fontSize = Math.max(it.size, prev.size);
            var crossV = vLines.some(function (vl) {
              return vl.x >= prev.x + prev.w - 2 && vl.x <= it.x + 2 &&
                vl.y0 <= it.y + fontSize && vl.y1 >= it.y - fontSize * 0.3;
            });
            var wideGap = it.x - (prev.x + prev.w) >
              (hasGrid ? Math.max(fontSize * 0.9, 10)
                : Math.max(fontSize * 1.8, 18));
            if (crossV) join = false;
            else if (!bridged && !leaderRe.test(segText) &&
                !leaderRe.test(it.str) &&
                (wideGap || columnGapEvidence(line, prev, it))) join = false;
          }
        }
        if (!join) {
          seg = { x: it.bx, y: it.by + it.size * 0.25, w: it.bw,
            size: it.size, angle: it.angle, parts: [it],
            alongEnd: it.along + it.w };
          segments.push(seg);
        } else {
          seg.parts.push(it);
          seg.alongEnd = Math.max(seg.alongEnd, it.along + it.w);
          seg.size = Math.max(seg.size, it.size);
        }
        /* seg 框 = 所有 part quad 的軸對齊 bbox（旋轉標籤也框得住） */
        var qx = [], qy = [];
        seg.parts.forEach(function (pp) { pp.quad.forEach(function (q) {
          qx.push(q[0]); qy.push(q[1]); }); });
        if (Math.abs(seg.angle || 0) <= 3) {
          seg.x = Math.min.apply(null, seg.parts.map(function (pp) { return pp.x; }));
          seg.w = Math.max.apply(null, seg.parts.map(function (pp) {
            return pp.x + pp.w; })) - seg.x;
          seg.y = seg.parts[0].y;
        } else {
          seg.x = Math.min.apply(null, qx);
          seg.w = Math.max.apply(null, qx) - seg.x;
          seg.y = Math.min.apply(null, qy) + seg.size * 0.25;
        }
        seg.quad = seg.parts.map(function (pp) { return pp.quad; });
      });
    });
    segments.forEach(function (seg) {
      seg.text = seg.parts.map(function (p) { return p.str; }).join(' ')
        .replace(/\s+/g, ' ').trim();
      seg.h = seg.size * 1.25;
      seg.leader = leaderRe.test(seg.text);
      var boldChars = 0, italicChars = 0, totalChars = 0;
      seg.parts.forEach(function (p) {
        var n = p.str.trim().length;
        totalChars += n;
        if (/bold|black|heavy|semibold|demibold/i.test(p.fontName)) boldChars += n;
        if (/italic|oblique/i.test(p.fontName)) italicChars += n;
      });
      seg.bold = totalChars > 0 && boldChars > totalChars / 2;
      seg.italic = totalChars > 0 && italicChars > totalChars / 2;
    });
    /* 表格列偵測（wang 截圖 #76）：同一行有左右欄位鄰居、或段內有欄位級
       大間隔的段落是表格儲存格/列，不得上下合併成整表區塊，否則編輯框
       以單一字級白底重排，欄位與列高全跑掉。逐格/逐列編輯保留原位置。 */
    segments.forEach(function (seg) {
      var maxGap = 0;
      for (var i = 1; i < seg.parts.length; i++) {
        var prev = seg.parts[i - 1];
        maxGap = Math.max(maxGap, seg.parts[i].along - (prev.along + prev.w));
      }
      seg.tabular = seg.parts.length >= 2 && maxGap >= seg.size * 0.85;
      seg.hasColumnNeighbor = Math.abs(seg.angle || 0) <= 3 && segments.some(function (o) {
        return o !== seg && Math.abs(o.y - seg.y) <= Math.max(2, seg.size * 0.45);
      });
    });
    segments.sort(function (a, b) { return b.y - a.y || a.x - b.x; });
    var blocks = [];
    segments.forEach(function (seg) {
      var best = null;
      /* 有格線時改以格線判定：同格多行即使有鄰欄也要合併（日期+時間），
         跨水平/垂直格線才擋；有鄰欄時另要求起點對齊 <=6pt，避免把
         鄰欄的錯位行黏進來（#306 過度合併）。無格線維持舊防護
         （有鄰欄的表格逐行獨立）；無鄰欄的一般段落不要求對齊
         （置中/縮排續行照常合併）。 */
      if (!seg.leader && !seg.tabular &&
          Math.abs(seg.angle || 0) <= 3) blocks.forEach(function (b) {
        var last = b.lines[b.lines.length - 1];
        if (last.leader || last.tabular) return; // 目錄/表格逐行獨立
        var neighbor = seg.hasColumnNeighbor || last.hasColumnNeighbor;
        if (neighbor && !hasGrid) return;
        if (neighbor && Math.abs(seg.x - last.x) > 6) return;
        var gap = last.y - seg.y;
        var sizeRatio = Math.max(b.fontSize, seg.size) / Math.min(b.fontSize, seg.size);
        var overlap = Math.min(b.x + b.w, seg.x + seg.w) - Math.max(b.x, seg.x);
        var lineOverlap = Math.min(last.x + last.w, seg.x + seg.w) -
          Math.max(last.x, seg.x);
        // 跨水平格線（格線在兩行之間且水平區間與兩行都重疊）不可合併
        var crossH = hLines.some(function (hl) {
          return hl.y < last.y && hl.y > seg.y &&
            Math.min(hl.x1, last.x + last.w) > Math.max(hl.x0, last.x) &&
            Math.min(hl.x1, seg.x + seg.w) > Math.max(hl.x0, seg.x);
        });
        /* 跨垂直格線不可合併（#306）：豎線跨兩行高度、且落在兩行
           合併範圍內部（分開兩行起點或穿過任一行文字）表示兩行
           分屬豎線兩側儲存格；貼在文字外側的格框邊不擋。 */
        var crossV = vLines.some(function (vl) {
          return vl.y0 <= seg.y + seg.size && vl.y1 >= last.y - last.size * 0.3 &&
            vl.x > Math.min(last.x, seg.x) + 2 &&
            vl.x < Math.max(last.x + last.w, seg.x + seg.w) - 2;
        });
        if (!crossH && !crossV && lineOverlap > 0 &&
            gap > seg.size * 0.4 && gap < Math.max(b.fontSize, seg.size) * 1.7 &&
            sizeRatio < 1.15 && !!last.bold === !!seg.bold && overlap > 0) {
          if (!best || gap < best._gap) { best = b; best._gap = gap; }
        }
      });
      if (best) {
        best.lines.push(seg);
        best.x = Math.min(best.x, seg.x);
        best.w = Math.max(best.x + best.w, seg.x + seg.w) - best.x;
        best.y = Math.min(best.y, seg.y - seg.size * 0.25);
        best.h = (best.top - best.y);
      } else {
        blocks.push({ x: seg.x, y: seg.y - seg.size * 0.25, w: seg.w,
          top: seg.y - seg.size * 0.25 + Math.max(seg.size * 1.25,
            (seg.parts[0] ? seg.parts[0].bh : 0) +
            (seg.parts.length > 1 ? seg.size : 0)),
          h: seg.size * 1.25, fontSize: seg.size, angle: seg.angle || 0,
          lines: [seg] });
      }
      var blk = best || blocks[blocks.length - 1];
      blk.top = Math.max.apply(null, blk.lines.map(function (l) {
        return Math.max(l.y + l.size,
          Math.max.apply(null, l.parts.map(function (pp) { return pp.by + pp.bh; })));
      }));
      blk.h = blk.top - blk.y;
      blk.angle = blk.lines[0].angle || 0;
      blk.coverPolys = [];
      blk.lines.forEach(function (l) { l.parts.forEach(function (pp) {
        blk.coverPolys.push(pp.quad); }); });
    });
    /* 不變量：區塊覆蓋框不得涵蓋不屬於它的文字，否則編輯/覆蓋/翻譯取代時
       會把別人的字一起擦掉。涵蓋到就拆回逐行區塊。 */
    var safe = [];
    blocks.forEach(function (b) {
      var coversForeign = b.lines.length > 1 && segments.some(function (seg) {
        if (b.lines.indexOf(seg) >= 0) return false;
        var cx = seg.x + seg.w / 2, cy = seg.y + seg.size / 2;
        return cx > b.x && cx < b.x + b.w && cy > b.y && cy < b.y + b.h;
      });
      if (!coversForeign) { safe.push(b); return; }
      b.lines.forEach(function (seg) {
        safe.push({ x: seg.x, y: seg.y - seg.size * 0.25, w: seg.w,
          top: seg.y + seg.size, h: seg.size * 1.25, fontSize: seg.size,
          angle: seg.angle || 0,
          coverPolys: seg.parts.map(function (pp) { return pp.quad; }),
          lines: [seg] });
      });
    });
    blocks = safe;
    blocks.forEach(function (b) {
      delete b._gap;
      b.lines.sort(function (a, c) { return c.y - a.y || a.x - c.x; });
      b.text = b.lines.map(function (l) { return l.text; }).join('\n');
      var sizes = b.lines.map(function (l) { return l.size; }).sort(function (a, c) { return a - c; });
      b.fontSize = Math.round(sizes[Math.floor(sizes.length / 2)] * 10) / 10;
      b.bold = b.lines.filter(function (l) { return l.bold; }).length * 2 >= b.lines.length;
      b.italic = b.lines.every(function (l) { return l.italic; });
      b.lineHeight = b.lines.length > 1
        ? Math.round(((b.lines[0].y - b.lines[b.lines.length - 1].y) / (b.lines.length - 1)) / b.fontSize * 100) / 100
        : 1.3;
      if (b.lineHeight < 1 || b.lineHeight > 2.2) b.lineHeight = 1.3;
    });
    return blocks.sort(function (a, b) { return b.top - a.top || a.x - b.x; });
  }

  /* ---------- #1 文件初始檢視 / ViewerPreferences ---------- */
  var PAGE_MODES = ['UseNone','UseOutlines','UseThumbs','FullScreen','UseOC','UseAttachments'];
  var PAGE_LAYOUTS = ['SinglePage','OneColumn','TwoColumnLeft','TwoColumnRight','TwoPageLeft','TwoPageRight'];
  async function setViewerPreferences(opts) {
    var PDFLib = opts.PDFLib, v = opts.prefs || {};
    var doc = await PDFLib.PDFDocument.load(opts.bytes, { ignoreEncryption: true });
    var vp = {};
    ['HideToolbar','HideMenubar','HideWindowUI','FitWindow','CenterWindow','DisplayDocTitle']
      .forEach(function (k) { if (v[k] !== undefined) vp[k] = !!v[k]; });
    if (v.NonFullScreenPageMode && PAGE_MODES.indexOf(v.NonFullScreenPageMode) >= 0)
      vp.NonFullScreenPageMode = v.NonFullScreenPageMode;
    if (v.Direction === 'L2R' || v.Direction === 'R2L') vp.Direction = v.Direction;
    if (v.PrintScaling === 'None' || v.PrintScaling === 'AppDefault')
      vp.PrintScaling = v.PrintScaling;
    doc.catalog.set(PDFLib.PDFName.of('ViewerPreferences'),
      doc.context.register(doc.context.obj(vp)));
    if (v.PageMode && PAGE_MODES.indexOf(v.PageMode) >= 0)
      doc.catalog.set(PDFLib.PDFName.of('PageMode'), PDFLib.PDFName.of(v.PageMode));
    if (v.PageLayout && PAGE_LAYOUTS.indexOf(v.PageLayout) >= 0)
      doc.catalog.set(PDFLib.PDFName.of('PageLayout'), PDFLib.PDFName.of(v.PageLayout));
    var openPage = Math.max(0, Math.min(doc.getPageCount() - 1, (v.openPage || 1) - 1));
    var dest;
    if (v.zoom === 'fit') dest = [doc.getPage(openPage).ref, 'Fit'];
    else if (v.zoom === 'fitWidth') dest = [doc.getPage(openPage).ref, 'FitH', null];
    else if (v.zoom > 0) dest = [doc.getPage(openPage).ref, 'XYZ', null, null, v.zoom / 100];
    if (dest) doc.catalog.set(PDFLib.PDFName.of('OpenAction'),
      doc.context.obj(dest.map(function (d) {
        return typeof d === 'string' ? PDFLib.PDFName.of(d) : d;
      })));
    return doc.save();
  }
  async function getViewerPreferences(opts) {
    var PDFLib = opts.PDFLib;
    var doc = await PDFLib.PDFDocument.load(opts.bytes, { ignoreEncryption: true });
    var out = {};
    var vpRef = doc.catalog.get(PDFLib.PDFName.of('ViewerPreferences'));
    if (vpRef) {
      var vp = doc.context.lookup(vpRef);
      ['HideToolbar','HideMenubar','HideWindowUI','FitWindow','CenterWindow','DisplayDocTitle']
        .forEach(function (k) { var x = vp.get(PDFLib.PDFName.of(k));
          out[k] = !!(x && x.asBoolean && x.asBoolean()); });
      ['NonFullScreenPageMode','Direction','PrintScaling'].forEach(function (k) {
        var x = vp.get(PDFLib.PDFName.of(k));
        out[k] = x ? doc.context.lookup(x).decodeText() : '';
      });
    }
    ['PageMode','PageLayout'].forEach(function (k) {
      var x = doc.catalog.get(PDFLib.PDFName.of(k));
      out[k] = x ? doc.context.lookup(x).decodeText() : '';
    });
    return out;
  }

  /* ---------- #4 文章串（Article Threads, /Threads） ---------- */
  async function addArticleThreads(opts) {
    var PDFLib = opts.PDFLib;
    var doc = await PDFLib.PDFDocument.load(opts.bytes, { ignoreEncryption: true });
    var ctx = doc.context, threadRefs = [];
    (opts.threads || []).forEach(function (th) {
      var beads = (th.beads && th.beads.length) ? th.beads
        : doc.getPages().map(function (pg, i) {
            var sz = pg.getSize();
            return { page: i, rect: [36, 36, sz.width - 36, sz.height - 36] };
          });
      var beadRefs = beads.map(function () { return ctx.nextRef(); });
      var threadRef = ctx.nextRef();
      beads.forEach(function (b, i) {
        var page = doc.getPage(Math.max(0, Math.min(doc.getPageCount() - 1, b.page || 0)));
        var bead = ctx.obj({
          T: threadRef, P: page.ref,
          R: b.rect || [36, 36, 559, 806],
          N: beadRefs[(i + 1) % beadRefs.length],
          V: beadRefs[(i - 1 + beadRefs.length) % beadRefs.length]
        });
        ctx.assign(beadRefs[i], bead);
        var existing = page.node.get(PDFLib.PDFName.of('B'));
        var arr = existing ? ctx.lookup(existing) : null;
        if (arr && arr.push) arr.push(beadRefs[i]);
        else page.node.set(PDFLib.PDFName.of('B'), ctx.obj([beadRefs[i]]));
      });
      var info = { Title: PDFLib.PDFHexString.fromText(th.title || '文章串') };
      if (th.author) info.Author = PDFLib.PDFHexString.fromText(th.author);
      if (th.subject) info.Subject = PDFLib.PDFHexString.fromText(th.subject);
      ctx.assign(threadRef, ctx.obj({ F: beadRefs[0], I: ctx.obj(info) }));
      threadRefs.push(threadRef);
    });
    doc.catalog.set(PDFLib.PDFName.of('Threads'), ctx.obj(threadRefs));
    return { bytes: await doc.save(), threads: threadRefs.length };
  }
  async function parseArticleThreads(opts) {
    var PDFLib = opts.PDFLib;
    var doc = await PDFLib.PDFDocument.load(opts.bytes, { ignoreEncryption: true });
    var ctx = doc.context, out = [];
    var threadsRef = doc.catalog.get(PDFLib.PDFName.of('Threads'));
    if (!threadsRef) return out;
    var arr = ctx.lookup(threadsRef);
    if (!arr || !arr.asArray) return out;
    arr.asArray().forEach(function (tRef) {
      var t = ctx.lookup(tRef);
      if (!t || !t.get) return;
      var info = t.get(PDFLib.PDFName.of('I'));
      var infoDict = info ? ctx.lookup(info) : null;
      function txt(k) { var v = infoDict && infoDict.get(PDFLib.PDFName.of(k));
        return v ? ctx.lookup(v).decodeText() : ''; }
      var beads = [], seen = {}, cur = t.get(PDFLib.PDFName.of('F')), guard = 0;
      while (cur && guard++ < 10000) {
        var key = String(cur);
        if (seen[key]) break;
        seen[key] = true;
        var bead = ctx.lookup(cur);
        if (!bead || !bead.get) break;
        var pRef = bead.get(PDFLib.PDFName.of('P'));
        var pageIdx = doc.getPages().findIndex(function (pg) {
          return String(pg.ref) === String(pRef); });
        var rRef = bead.get(PDFLib.PDFName.of('R'));
        var rArr = rRef ? ctx.lookup(rRef) : null;
        beads.push({ page: pageIdx,
          rect: rArr && rArr.asArray ? rArr.asArray().map(function (n) {
            return ctx.lookup(n).asNumber(); }) : [] });
        cur = bead.get(PDFLib.PDFName.of('N'));
      }
      out.push({ title: txt('Title'), author: txt('Author'),
        subject: txt('Subject'), beads: beads });
    });
    return out;
  }

  var api = {
    esc: esc, compareVersions: compareVersions, evaluateUpdate: evaluateUpdate,
    validateUpdateUrl: validateUpdateUrl,
    computeScrollLayout: computeScrollLayout, visibleRange: visibleRange,
    LAYOUT_PRESETS: LAYOUT_PRESETS, layoutPreset: layoutPreset,
    classifyClipboard: classifyClipboard,
    formatPageLabel: formatPageLabel, labelsForRules: labelsForRules,
    findPageByLabel: findPageByLabel, setPageLabels: setPageLabels, parsePageLabels: parsePageLabels,
    addTocPages: addTocPages, overlayPdf: overlayPdf,
    embedMediaFile: embedMediaFile, listEmbeddedFiles: listEmbeddedFiles,
    extractEmbeddedFile: extractEmbeddedFile,
    accessibilityCheck: accessibilityCheck, fixAccessibility: fixAccessibility,
    addCommentThreads: addCommentThreads, parseCommentThreads: parseCommentThreads,
    setViewerPreferences: setViewerPreferences, getViewerPreferences: getViewerPreferences,
    addArticleThreads: addArticleThreads, parseArticleThreads: parseArticleThreads,
    formDataToFdf: formDataToFdf, parseFdf: parseFdf,
    setTabOrder: setTabOrder, getTabOrder: getTabOrder,
    buildSubmitData: buildSubmitData, addSubmitButton: addSubmitButton,
    buildXmp: buildXmp, convertPdfA: convertPdfA, convertPdfX: convertPdfX,
    validatePdfA: validatePdfA, validatePdfX: validatePdfX,
    preflightReport: preflightReport, grayscaleConvert: grayscaleConvert,
    grayscaleContent: grayscaleContent, parseAnnotXfdf: parseAnnotXfdf,
    groupTextBlocks: groupTextBlocks,
    fontInventory: fontInventory
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.Core3 = api;
})(typeof window !== 'undefined' ? window : globalThis);
