/* 繁中 PDF 編輯器 #55 AI Agent 操作 PDF（第一期＋第二期翻譯取代）純邏輯核心。
   模型只產生 JSON 動作計畫；本檔負責白名單 schema 嚴格驗證，
   未知動作/欄位、型別錯誤、超出範圍一律拒絕，絕不執行模型給的程式碼。
   執行與預覽 UI 在 src/renderer/agent.js。 */
(function (global) {
  'use strict';
  var MAX_ACTIONS = 50;
  /* 白名單：action -> {fields:{name:[type,required]}, mutating, label} */
  var ACTIONS = {
    query:        { label: '查詢文件', mutating: false,
      fields: { page: ['page', false], question: ['text', false] } },
    search:       { label: '搜尋文字', mutating: false,
      fields: { query: ['text', true] } },
    goto_page:    { label: '跳到頁面', mutating: false,
      fields: { page: ['page', true] } },
    add_note:     { label: '加便箋註解', mutating: true,
      fields: { page: ['page', true], text: ['text', true],
        x: ['coord', false], y: ['coord', false], color: ['color', false] } },
    add_annotation: { label: '加文字註解', mutating: true,
      fields: { page: ['page', true], text: ['text', true],
        x: ['coord', false], y: ['coord', false], color: ['color', false] } },
    add_highlight: { label: '螢光標記文字', mutating: true,
      fields: { page: ['page', false], query: ['text', true],
        color: ['color', false] } },
    add_bookmark: { label: '加書籤', mutating: true,
      fields: { page: ['page', true], title: ['text', true],
        depth: ['depth', false] } }
  };
  function isPlainObject(v) {
    return !!v && typeof v === 'object' && !Array.isArray(v);
  }
  function checkField(type, v, pageCount) {
    if (type === 'page')
      return Number.isInteger(v) && v >= 1 && v <= pageCount
        ? null : '頁碼須為 1–' + pageCount + ' 的整數';
    if (type === 'text')
      return typeof v === 'string' && v.trim().length >= 1 && v.length <= 2000
        ? null : '文字須為 1–2000 字字串';
    if (type === 'coord')
      return typeof v === 'number' && isFinite(v) && v >= 0 && v <= 5000
        ? null : '座標須為 0–5000 數字';
    if (type === 'color')
      return typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v)
        ? null : '顏色須為 #rrggbb';
    if (type === 'depth')
      return Number.isInteger(v) && v >= 0 && v <= 5
        ? null : '書籤層級須為 0–5 整數';
    return '未知欄位型別';
  }
  /* 驗證計畫；回 {ok, errors:[], actions:[正規化後]}。任一錯誤整批拒絕。 */
  function validatePlan(plan, opts) {
    var pageCount = (opts && opts.pageCount) || 0;
    var errors = [];
    if (!isPlainObject(plan)) return { ok: false, errors: ['計畫須為 JSON 物件'], actions: [] };
    Object.keys(plan).forEach(function (k) {
      if (k !== 'actions' && k !== 'summary') errors.push('未知頂層欄位：' + k);
    });
    if (plan.summary != null &&
        (typeof plan.summary !== 'string' || plan.summary.length > 500))
      errors.push('summary 須為 500 字內字串');
    if (!Array.isArray(plan.actions) || !plan.actions.length)
      errors.push('actions 須為非空陣列');
    else if (plan.actions.length > MAX_ACTIONS)
      errors.push('actions 最多 ' + MAX_ACTIONS + ' 項');
    var actions = [];
    (Array.isArray(plan.actions) ? plan.actions : []).forEach(function (a, i) {
      var at = '第 ' + (i + 1) + ' 項';
      if (!isPlainObject(a) || typeof a.action !== 'string' || !ACTIONS[a.action]) {
        errors.push(at + '：未知動作 ' + JSON.stringify(a && a.action)); return;
      }
      var spec = ACTIONS[a.action], out = { action: a.action }, bad = false;
      Object.keys(a).forEach(function (k) {
        if (k === 'action') return;
        if (!spec.fields[k]) { errors.push(at + '（' + a.action + '）：未知欄位 ' + k); bad = true; }
      });
      Object.keys(spec.fields).forEach(function (k) {
        var type = spec.fields[k][0], required = spec.fields[k][1];
        if (a[k] == null) {
          if (required) { errors.push(at + '（' + a.action + '）：缺必填欄位 ' + k); bad = true; }
          return;
        }
        var err = checkField(type, a[k], pageCount);
        if (err) { errors.push(at + '（' + a.action + '）欄位 ' + k + '：' + err); bad = true; }
        else out[k] = type === 'text' ? a[k].trim() : a[k];
      });
      if (!bad) actions.push(out);
    });
    return { ok: !errors.length, errors: errors,
      actions: errors.length ? [] : actions,
      summary: typeof plan.summary === 'string' ? plan.summary : '' };
  }
  /* 從模型回覆擷取 JSON（容許 ```json 圍欄與前後說明文字） */
  function parsePlan(text) {
    var s = String(text || '');
    var m = s.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (m) s = m[1];
    var start = s.indexOf('{'), end = s.lastIndexOf('}');
    if (start < 0 || end <= start) throw new Error('回覆中找不到 JSON 計畫');
    return JSON.parse(s.slice(start, end + 1));
  }
  function describeAction(a) {
    var p = a.page ? '第 ' + a.page + ' 頁' : '';
    switch (a.action) {
      case 'query': return '查詢' + (p || '文件') + (a.question ? '：' + a.question : '');
      case 'search': return '搜尋「' + a.query + '」';
      case 'goto_page': return '跳到' + p;
      case 'add_note': return p + '加便箋：' + a.text;
      case 'add_annotation': return p + '加文字註解：' + a.text;
      case 'add_highlight': return (p || '全文件') + '螢光標記「' + a.query + '」';
      case 'add_bookmark': return p + '加書籤「' + a.title + '」';
      default: return a.action;
    }
  }
  function schemaText(pageCount) {
    return [
      '可用動作（只能用這些，欄位不可多加）：',
      '- {"action":"query","page":頁碼(選填),"question":"問題(選填)"} 唯讀查詢',
      '- {"action":"search","query":"關鍵字"} 全文件搜尋',
      '- {"action":"goto_page","page":頁碼} 跳頁',
      '- {"action":"add_note","page":頁碼,"text":"便箋內容"}',
      '- {"action":"add_annotation","page":頁碼,"text":"註解文字"}',
      '- {"action":"add_highlight","query":"要標記的原文","page":頁碼(選填，省略=全文件)}',
      '- {"action":"add_bookmark","page":頁碼,"title":"書籤名稱","depth":0}',
      '頁碼為 1–' + pageCount + ' 整數（使用者看到的頁碼）。最多 ' + MAX_ACTIONS + ' 項。'
    ].join('\n');
  }
  function buildMessages(instruction, docInfo) {
    var system = '你是 PDF 編輯器的 AI Agent。依使用者指令與文件內容，' +
      '只輸出一個 JSON 物件：{"summary":"一句話說明","actions":[...]}，' +
      '不要輸出任何其他文字、不要寫程式碼。\n' + schemaText(docInfo.pageCount);
    var user = '文件：' + (docInfo.name || '未命名') + '，共 ' +
      docInfo.pageCount + ' 頁，目前在第 ' + docInfo.currentPage + ' 頁。\n' +
      (docInfo.context ? '文件內容（節錄）：\n' + docInfo.context + '\n\n' : '') +
      '指令：' + instruction;
    return [{ role: 'system', content: system }, { role: 'user', content: user }];
  }
  function repairMessages(messages, badReply, errors) {
    return messages.concat([
      { role: 'assistant', content: String(badReply || '').slice(0, 4000) },
      { role: 'user', content: '上面的計畫未通過驗證：' + errors.join('；') +
        '。請只輸出修正後的 JSON 物件，不要其他文字。' }
    ]);
  }

  /* ---------- 第二期：翻譯取代原文 ---------- */
  /* 是否值得翻譯：含字母、非純數字/符號、非已是中文為主。
     數字、日期、編號、網址本身不翻，避免把資料翻壞。 */
  function isTranslatable(text) {
    var t = String(text || '').trim();
    if (t.length < 2) return false;
    var letters = (t.match(/[A-Za-z]/g) || []).length;
    if (!letters) return false;
    var cjk = (t.match(/[\u3400-\u9fff]/g) || []).length;
    if (cjk > letters) return false; // 已是中文為主
    if (/^https?:\/\/\S+$/.test(t)) return false;
    if (/^[\d\s.,:%+\-/()]+$/.test(t)) return false;
    return true;
  }
  /* 依字數/段數切批送模型，避免整份文件一次塞爆上下文 */
  function chunkSegments(segments, maxChars, maxCount) {
    maxChars = maxChars || 3000; maxCount = maxCount || 20;
    var chunks = [], cur = [], chars = 0;
    (segments || []).forEach(function (seg) {
      var len = String(seg.text || '').length;
      if (cur.length && (chars + len > maxChars || cur.length >= maxCount)) {
        chunks.push(cur); cur = []; chars = 0;
      }
      cur.push(seg); chars += len;
    });
    if (cur.length) chunks.push(cur);
    return chunks;
  }
  function buildTranslateMessages(segments, targetLang) {
    var lang = targetLang || '繁體中文（台灣用語）';
    var system = '你是專業文件翻譯。把每段原文翻譯成' + lang + '，' +
      '用台灣慣用詞彙與標點，不要用中國大陸用語。' +
      '保留數字、日期、金額、編號、專有名詞、型號與網址原樣；' +
      '介面按鈕/選單名稱用「中文（English）」中英對照。' +
      '只輸出一個 JSON 物件：{"translations":[{"id":"段落id","text":"譯文"}]}，' +
      '每段都要回、id 不可改、不要加說明、不要寫程式碼。';
    var user = segments.map(function (seg) {
      return '[' + seg.id + ']\n' + String(seg.text || '').replace(/\s*\n\s*/g, ' ');
    }).join('\n\n');
    return [{ role: 'system', content: system }, { role: 'user', content: user }];
  }
  /* 嚴格驗證譯文：id 必須是送出的集合、不可重複、譯文非空且長度合理。
     缺段回報 missing（呼叫端可重送），未知 id 整批拒絕。 */
  function parseTranslations(text, expectedIds) {
    var obj = parsePlan(text);
    if (!isPlainObject(obj) || !Array.isArray(obj.translations))
      throw new Error('譯文回覆須為 {"translations":[...]}');
    var want = {}; (expectedIds || []).forEach(function (id) { want[id] = true; });
    var out = {}, seen = {};
    obj.translations.forEach(function (t) {
      if (!isPlainObject(t) || typeof t.id !== 'string' || !want[t.id])
        throw new Error('譯文含未知段落 id：' + JSON.stringify(t && t.id));
      if (seen[t.id]) throw new Error('譯文段落重複：' + t.id);
      seen[t.id] = true;
      if (typeof t.text !== 'string' || !t.text.trim() || t.text.length > 8000)
        throw new Error('段落 ' + t.id + ' 譯文為空或過長');
      out[t.id] = t.text.trim();
    });
    var missing = (expectedIds || []).filter(function (id) { return !seen[id]; });
    return { translations: out, missing: missing };
  }
  /* 譯文塞回原區塊的字級估算：中文字寬≈字級、半形≈0.55 字級。
     依區塊寬高估行數，必要時縮字級（下限 6），避免譯文溢出蓋到下文。 */
  function estimateWidth(text, size) {
    var w = 0;
    String(text || '').split('').forEach(function (ch) {
      w += /[\u3400-\u9fff\uff00-\uffef]/.test(ch) ? size : size * 0.55;
    });
    return w;
  }
  function fitFontSize(origSize, translated, width, height, lineHeight) {
    var size = Math.max(6, origSize || 12);
    var lh = lineHeight || 1.3;
    var w = Math.max(20, width || 200), h = Math.max(size, height || size * lh);
    while (size > 6) {
      var lines = Math.max(1, Math.ceil(estimateWidth(translated, size) / w));
      if (lines * size * lh <= h + size * 0.35) break;
      size = Math.round((size - 0.5) * 10) / 10;
    }
    return size;
  }
  var api = { ACTIONS: ACTIONS, MAX_ACTIONS: MAX_ACTIONS,
    validatePlan: validatePlan, parsePlan: parsePlan,
    describeAction: describeAction, buildMessages: buildMessages,
    repairMessages: repairMessages, schemaText: schemaText,
    isTranslatable: isTranslatable, chunkSegments: chunkSegments,
    buildTranslateMessages: buildTranslateMessages,
    parseTranslations: parseTranslations, fitFontSize: fitFontSize,
    estimateWidth: estimateWidth };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.AgentCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
