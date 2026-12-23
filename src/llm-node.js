/* 繁中 PDF 編輯器 v10：LLM HTTP 傳輸（Electron 主程序 / Node 測試共用）。
   Tauri 版由 Rust 後端（src-tauri/core-lib/src/llm.rs）同規格實作，
   前端經 invoke 呼叫；本檔是 Electron fallback 版傳輸層。
   金鑰只放在 Authorization 標頭送往使用者填的服務，不寫 log、
   不出現在錯誤訊息（llm-core redactKey 保底遮罩）。 */
'use strict';
const LlmCore = require('./llm-core.js');

/* chat(cfg, messages, {onDelta, fetchImpl, timeoutMs})
   -> {text, backend:'js'}；失敗 throw Error（.status 為 HTTP 狀態碼，
   message 已翻成中文說明）。cfg 需先經 LlmCore.normalizeConfig。 */
async function chat(cfg, messages, opts) {
  opts = opts || {};
  const invalid = LlmCore.validateConfig(cfg);
  if (invalid) throw new Error(invalid);
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  if (!fetchImpl) throw new Error('此環境沒有 fetch，無法呼叫 LLM 服務。');
  const url = LlmCore.chatEndpoint(cfg);
  const headers = { 'Content-Type': 'application/json' };
  if (cfg.engine === 'api' && cfg.apiKey)
    headers.Authorization = 'Bearer ' + cfg.apiKey;
  const timeoutMs = opts.timeoutMs || 300000;
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(LlmCore.buildChatBody(cfg, messages, cfg.stream)),
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (e) {
    const err = new Error(LlmCore.friendlyError(cfg, e));
    err.cause = e;
    throw err;
  }
  if (!res.ok) {
    let bodyText = '';
    try { bodyText = await res.text(); } catch (e) { /* ignore */ }
    let detail = bodyText.slice(0, 500);
    try {
      const j = JSON.parse(bodyText);
      detail = (j.error && (j.error.message || j.error)) || j.message || detail;
    } catch (e) { /* 非 JSON 錯誤內容，原樣截斷顯示 */ }
    const raw = new Error(String(detail || res.statusText || ''));
    raw.status = res.status;
    const err = new Error(LlmCore.friendlyError(cfg, raw));
    err.status = res.status;
    throw err;
  }
  const contentType = (res.headers && res.headers.get &&
    res.headers.get('content-type')) || '';
  const wantStream = cfg.stream && res.body &&
    !/application\/json/.test(contentType);
  if (wantStream) {
    const parser = LlmCore.createStreamParser(cfg.engine, opts.onDelta);
    const decoder = new TextDecoder();
    try {
      for await (const chunk of res.body)
        parser.push(decoder.decode(chunk, { stream: true }));
      parser.push(decoder.decode());
    } catch (e) {
      const err = new Error(LlmCore.friendlyError(cfg, e));
      err.cause = e;
      throw err;
    }
    return { text: parser.end(), backend: 'js' };
  }
  let json;
  try { json = await res.json(); }
  catch (e) {
    /* 服務回了非 JSON（例如串流格式但標頭沒寫）：當串流文字再解析一次 */
    throw new Error('LLM 服務回應格式無法解析（非 JSON），請確認 base URL / 端點指向相容的 chat 介面。');
  }
  const text = LlmCore.parseChatResponse(cfg.engine, json);
  if (opts.onDelta && text) opts.onDelta(text);
  return { text, backend: 'js' };
}

/* 連線測試：送一句短訊息確認引擎/模型可用。 */
async function testConnection(cfg, opts) {
  const r = await chat(cfg,
    [{ role: 'user', content: '請只回覆兩個字：正常' }],
    Object.assign({}, opts, { timeoutMs: (opts && opts.timeoutMs) || 60000 }));
  return { ok: true, reply: r.text.trim().slice(0, 100), backend: r.backend };
}

module.exports = { chat, testConnection };
