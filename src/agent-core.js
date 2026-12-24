/* 繁中 PDF 編輯器 #55 AI Agent 操作 PDF（第一期）純邏輯核心。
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
  var api = { ACTIONS: ACTIONS, MAX_ACTIONS: MAX_ACTIONS,
    validatePlan: validatePlan, parsePlan: parsePlan,
    describeAction: describeAction, buildMessages: buildMessages,
    repairMessages: repairMessages, schemaText: schemaText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.AgentCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
