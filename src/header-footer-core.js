/* 頁首頁尾與頁碼核心（瀏覽器與 Node 共用，純邏輯）：
   代碼展開（&P &N &D &T &F &A 與舊 {page} 等）、頁面範圍解析、
   設定正規化、範本清單操作、以及辨識/移除本程式寫入的標記內容。
   寫入 PDF 時每段頁首/頁尾/頁碼文字都包在標記內容裡：
     /Artifact <</Type/Pagination /Subtype/Header|Footer
                 /PWDHF (headerFooter|pageNumber)>> BDC ... EMC
   「全部移除」只刪帶 /PWDHF 標記的段落，不動使用者原有內容。 */
(function (global) {
  'use strict';

  var MM = 72 / 25.4;
  function mmToPt(mm) { return (Number(mm) || 0) * MM; }
  function ptToMm(pt) { return (Number(pt) || 0) / MM; }

  /* 插入代碼選單（設計圖：頁碼 &P、總頁數 &N、日期 &D、時間 &T、
     檔名 &F、標題 &A） */
  var CODES = [
    { code: '&P', label: '頁碼' },
    { code: '&N', label: '總頁數' },
    { code: '&D', label: '日期' },
    { code: '&T', label: '時間' },
    { code: '&F', label: '檔名' },
    { code: '&A', label: '標題' }
  ];

  var SLOTS = ['headerLeft', 'headerCenter', 'headerRight',
    'footerLeft', 'footerCenter', 'footerRight'];

  /* 頁碼格式（值即範本，&P=顯示頁碼、&N=總頁數） */
  var PAGE_NUMBER_FORMATS = [
    '第 &P 頁', '&P / &N', '第 &P 頁 / 共 &N 頁', '&P', '- &P -', '(&P)'
  ];
  var PAGE_NUMBER_POSITIONS = [
    { value: 'headerLeft', label: '頁首靠左' },
    { value: 'headerCenter', label: '頁首置中' },
    { value: 'headerRight', label: '頁首靠右' },
    { value: 'footerLeft', label: '頁尾靠左' },
    { value: 'footerCenter', label: '頁尾置中' },
    { value: 'footerRight', label: '頁尾靠右' }
  ];

  function pad2(n) { return String(n).padStart(2, '0'); }
  function dateText(now) {
    var d = now || new Date();
    return d.getFullYear() + '/' + pad2(d.getMonth() + 1) + '/' + pad2(d.getDate());
  }
  function timeText(now) {
    var d = now || new Date();
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  /* 顯示頁碼：有起始頁碼時，第一個套用頁顯示起始值，之後每套用一頁 +1；
     沒給起始值就是實際頁碼。hf.pages 為套用頁清單（1-based）。 */
  function displayPage(hf, pageNo) {
    if (!hf || hf.startPage == null) return pageNo;
    var start = parseInt(hf.startPage, 10);
    if (!isFinite(start)) return pageNo;
    if (Array.isArray(hf.pages) && hf.pages.length) {
      var idx = hf.pages.indexOf(pageNo);
      return start + (idx >= 0 ? idx : Math.max(0, pageNo - hf.pages[0]));
    }
    return start + pageNo - 1;
  }

  /* 展開範本。ctx: {page, total, pad, fileName, title, date, time, now,
     displayPage}；&& 為跳脫（輸出一個 &），未知 &X 原樣保留。 */
  function expandTemplate(tpl, ctx) {
    ctx = ctx || {};
    var page = ctx.displayPage != null ? ctx.displayPage : (ctx.page || 1);
    var total = ctx.total || 1;
    var vals = {
      P: String(page), N: String(total),
      D: ctx.date || dateText(ctx.now), T: ctx.time || timeText(ctx.now),
      F: ctx.fileName || '', A: ctx.title || ''
    };
    return String(tpl || '')
      .replace(/\{page\}/g, String(page))
      .replace(/\{total\}/g, String(total))
      .replace(/\{n\}/g, String(page).padStart(ctx.pad || 1, '0'))
      .replace(/\{date\}/g, vals.D)
      .replace(/\{time\}/g, vals.T)
      .replace(/\{file\}/g, vals.F)
      .replace(/\{title\}/g, vals.A)
      .replace(/&([PNDTFA&])/g, function (m, c) { return c === '&' ? '&' : vals[c]; });
  }

  /* 自訂頁碼字串（"2-4,7,9-"）→ 1-based 排序去重陣列；
     格式嚴格（負數/小數/尾隨文字無效），與既有 parsePageRange 同語意。 */
  function parseCustomPages(str, total) {
    var out = [];
    String(str || '').split(/[,，]/).forEach(function (part) {
      part = part.trim();
      if (!part) return;
      var m = part.match(/^(\d+)(?:\s*[-~]\s*(\d*))?$/);
      if (!m) return;
      var a = parseInt(m[1], 10);
      var b = m[2] === '' ? total : (m[2] ? parseInt(m[2], 10) : a);
      if (a < 1 || b < a) return;
      a = Math.max(1, Math.min(a, total));
      b = Math.max(1, Math.min(b, total));
      for (var i = a; i <= b; i++) out.push(i);
    });
    return Array.from(new Set(out)).sort(function (x, y) { return x - y; });
  }

  /* 頁面範圍：mode all|current|selected|custom，subset all|odd|even。
     current/selected 皆 1-based。回傳 1-based 排序陣列（可能為空）。 */
  function resolvePages(range, total, current, selected) {
    range = range || {};
    var base;
    if (range.mode === 'current') base = [current || 1];
    else if (range.mode === 'selected')
      base = (selected && selected.length ? selected.slice() : [current || 1]);
    else if (range.mode === 'custom') base = parseCustomPages(range.custom, total);
    else { base = []; for (var i = 1; i <= total; i++) base.push(i); }
    base = base.filter(function (p) { return p >= 1 && p <= total; });
    if (range.subset === 'odd') base = base.filter(function (p) { return p % 2 === 1; });
    else if (range.subset === 'even') base = base.filter(function (p) { return p % 2 === 0; });
    return Array.from(new Set(base)).sort(function (x, y) { return x - y; });
  }

  function num(v, def, min, max) {
    var n = parseFloat(v);
    if (!isFinite(n)) n = def;
    return Math.max(min, Math.min(max, n));
  }
  function intClamp(v, def, min, max) {
    var n = parseInt(v, 10);
    if (!isFinite(n)) n = def;
    return Math.max(min, Math.min(max, n));
  }
  /* Bates 編號文字：前綴 + 起始號碼依實際頁碼遞增、補零到位數 */
  function batesText(settings, pageNo) {
    if (!settings || !settings.batesPrefix) return '';
    var start = intClamp(settings.batesStart, 1, 0, 999999999);
    var pad = intClamp(settings.pad, 6, 1, 12);
    return settings.batesPrefix +
      String(start + (pageNo || 1) - 1).padStart(pad, '0');
  }

  /* 設定正規化：UI 表單/範本/舊資料共用同一形狀。
     kind: 'headerFooter' | 'pageNumber' */
  function normalizeSettings(raw, kind) {
    raw = raw || {};
    var s = {
      kind: kind === 'pageNumber' ? 'pageNumber' : 'headerFooter',
      marginsMm: {
        left: num(raw.marginsMm && raw.marginsMm.left, 25, 0, 100),
        right: num(raw.marginsMm && raw.marginsMm.right, 20, 0, 100),
        top: num(raw.marginsMm && raw.marginsMm.top, 6, 0, 100),
        bottom: num(raw.marginsMm && raw.marginsMm.bottom, 6, 0, 100)
      },
      fontFamily: raw.fontFamily || 'jhenghei',
      size: num(raw.size, 10, 6, 72),
      color: /^#[0-9a-f]{6}$/i.test(raw.color || '') ? raw.color : '#555555',
      bold: !!raw.bold, italic: !!raw.italic,
      shrink: !!raw.shrink,
      range: {
        mode: ['all', 'current', 'selected', 'custom'].indexOf(raw.range && raw.range.mode) >= 0
          ? raw.range.mode : 'all',
        custom: (raw.range && raw.range.custom) || '',
        subset: ['all', 'odd', 'even'].indexOf(raw.range && raw.range.subset) >= 0
          ? raw.range.subset : 'all'
      }
    };
    SLOTS.forEach(function (k) { s[k] = typeof raw[k] === 'string' ? raw[k] : ''; });
    if (s.kind === 'pageNumber') {
      s.position = SLOTS.indexOf(raw.position) >= 0 ? raw.position : 'footerCenter';
      s.format = typeof raw.format === 'string' && raw.format ? raw.format : PAGE_NUMBER_FORMATS[0];
      /* 起始頁碼：0 是有效值（不被 || 1 吃掉），負數夾到 0，空值/非數字用 1 */
      s.startPage = intClamp(raw.startPage, 1, 0, 99999);
      SLOTS.forEach(function (k) { s[k] = k === s.position ? s.format : ''; });
    }
    var batesPrefix = typeof raw.batesPrefix === 'string'
      ? raw.batesPrefix.trim() : '';
    if (batesPrefix) {
      s.batesPrefix = batesPrefix;
      s.batesStart = intClamp(raw.batesStart, 1, 0, 999999999);
      s.pad = intClamp(raw.pad, 6, 1, 12);
    }
    return s;
  }

  /* 設定 → 匯出用 headerFooter 物件（extras 存放形狀，含解析後頁清單）。
     ctx: {total, current, selected, fileName, title} */
  function toExport(settings, ctx) {
    ctx = ctx || {};
    var s = normalizeSettings(settings, settings && settings.kind);
    var out = {
      kind: s.kind,
      marginsMm: s.marginsMm, fontFamily: s.fontFamily, size: s.size,
      color: s.color, bold: s.bold, italic: s.italic, shrink: s.shrink,
      rangeSpec: s.range,
      pages: resolvePages(s.range, ctx.total || 1, ctx.current || 1, ctx.selected),
      fileName: ctx.fileName || '', title: ctx.title || ''
    };
    SLOTS.forEach(function (k) { out[k] = s[k]; });
    if (s.kind === 'pageNumber') {
      out.position = s.position; out.format = s.format; out.startPage = s.startPage;
    }
    if (s.batesPrefix) { out.batesPrefix = s.batesPrefix; out.batesStart = s.batesStart; out.pad = s.pad; }
    return out;
  }

  function hasAnyText(settings) {
    if (!settings) return false;
    return SLOTS.some(function (k) { return !!(settings[k] || '').trim(); }) ||
      !!settings.batesPrefix;
  }

  /* ---------- 範本（localStorage 持久化，純函式操作清單） ---------- */
  var TEMPLATE_KEY = 'headerFooterTemplates';
  function loadTemplates(storage) {
    try {
      var raw = JSON.parse((storage || global.localStorage).getItem(TEMPLATE_KEY) || '[]');
      if (!Array.isArray(raw)) return [];
      return raw.filter(function (t) { return t && t.name && t.settings; })
        .map(function (t) {
          return { name: String(t.name),
            settings: normalizeSettings(t.settings, t.settings.kind) };
        });
    } catch (e) { return []; }
  }
  function saveTemplates(storage, list) {
    try {
      (storage || global.localStorage).setItem(TEMPLATE_KEY, JSON.stringify(list));
      return true;
    } catch (e) { return false; }
  }
  function upsertTemplate(list, name, settings) {
    name = String(name || '').trim();
    if (!name) return list.slice();
    var out = list.filter(function (t) { return t.name !== name; });
    out.push({ name: name, settings: normalizeSettings(settings, settings && settings.kind) });
    return out;
  }
  function removeTemplate(list, name) {
    return list.filter(function (t) { return t.name !== name; });
  }

  /* ---------- 標記內容辨識/移除（內容串流文字層） ----------
     只認本程式寫的 /PWDHF (kind) 標記；掃描時跳過字串 (...) 與
     十六進位字串 <...> 內容，避免文字裡的 BDC/EMC 誤判。 */
  var MARK_RE = /\/Artifact\s*<<[^>]*?\/PWDHF\s*\((headerFooter|pageNumber)\)[^>]*?>>\s*BDC/g;

  function hasMarked(contentText, kind) {
    MARK_RE.lastIndex = 0;
    var m;
    while ((m = MARK_RE.exec(String(contentText || '')))) {
      if (!kind || m[1] === kind) return true;
    }
    return false;
  }

  /* 從標記 BDC 之後找配對 EMC（計入巢狀 BDC/BMC…EMC），回傳 EMC 結尾索引 */
  function findMatchingEmc(text, from) {
    var depth = 1, i = from, n = text.length;
    while (i < n) {
      var c = text[i];
      if (c === '(') { // 字串：跳過（含跳脫與巢狀括號）
        var d = 1; i++;
        while (i < n && d > 0) {
          if (text[i] === '\\') i += 2;
          else if (text[i] === '(') { d++; i++; }
          else if (text[i] === ')') { d--; i++; }
          else i++;
        }
        continue;
      }
      if (c === '<' && text[i + 1] !== '<') { // 十六進位字串
        var gt = text.indexOf('>', i);
        i = gt < 0 ? n : gt + 1;
        continue;
      }
      if (c === '%') { var nl = text.indexOf('\n', i); i = nl < 0 ? n : nl + 1; continue; }
      var word = /^(BDC|BMC|EMC)(?![A-Za-z0-9])/.exec(text.slice(i, i + 4));
      if (word && (i === 0 || /[\s<>\[\]{}/%]/.test(text[i - 1]))) {
        if (word[1] === 'EMC') { depth--; if (depth === 0) return i + 3; }
        else depth++;
        i += 3; continue;
      }
      i++;
    }
    return -1;
  }

  /* 移除標記段落。kind 省略=兩種都移除。回傳 {text, removed} */
  function stripMarked(contentText, kind) {
    var text = String(contentText || ''), removed = 0, out = '', last = 0;
    MARK_RE.lastIndex = 0;
    var m;
    while ((m = MARK_RE.exec(text))) {
      if (kind && m[1] !== kind) continue;
      var end = findMatchingEmc(text, MARK_RE.lastIndex);
      if (end < 0) break; // 串流損壞：不亂刪，保留原樣
      out += text.slice(last, m.index);
      last = end;
      removed++;
      MARK_RE.lastIndex = end;
    }
    out += text.slice(last);
    return { text: out, removed: removed };
  }

  var api = {
    CODES: CODES, SLOTS: SLOTS,
    PAGE_NUMBER_FORMATS: PAGE_NUMBER_FORMATS,
    PAGE_NUMBER_POSITIONS: PAGE_NUMBER_POSITIONS,
    TEMPLATE_KEY: TEMPLATE_KEY,
    mmToPt: mmToPt, ptToMm: ptToMm,
    dateText: dateText, timeText: timeText,
    displayPage: displayPage, expandTemplate: expandTemplate,
    parseCustomPages: parseCustomPages, resolvePages: resolvePages,
    normalizeSettings: normalizeSettings, toExport: toExport, batesText: batesText,
    hasAnyText: hasAnyText,
    loadTemplates: loadTemplates, saveTemplates: saveTemplates,
    upsertTemplate: upsertTemplate, removeTemplate: removeTemplate,
    hasMarked: hasMarked, stripMarked: stripMarked
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.HeaderFooterCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
