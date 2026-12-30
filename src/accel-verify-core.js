/* #449 加速速度驗證（純邏輯）：同模型同問題，開/不開加速比 tok/s。
   載入成功 != 真的變快。開加速沒明顯快過不開：先換參數
   （--spec-draft-n-max 15 -> 5）再測，還是沒比較快就自動關閉加速。
   速度以 llama.cpp timings.predicted_per_second 為準；
   沒有 timings 才用牆鐘時間估算（source 標明，不假裝精確）。 */
(function (global) {
  'use strict';
  var BENCH_PROMPT = '請用繁體中文寫一段約兩百字的說明，介紹如何把 PDF 檔案整理好，' +
    '包含命名、分類、備份三個重點，條理清楚，不要用條列。';
  var DEFAULT_N_MAX = 15;
  var TUNED_N_MAX = 5;
  var MIN_GAIN = 1.05; /* 至少快 5% 才算有效，避免量測誤差誤判 */

  function benchRequestBody(model) {
    return {
      model: model || 'local',
      messages: [{ role: 'user', content: BENCH_PROMPT }],
      temperature: 0, max_tokens: 160, stream: false,
      cache_prompt: false
    };
  }
  /* 從 llama.cpp /v1/chat/completions 回應取 tok/s。
     elapsedMs: 牆鐘時間（備援估算用）。回 null = 取不到速度。 */
  function tokensPerSecond(resp, elapsedMs) {
    if (!resp || typeof resp !== 'object') return null;
    var t = resp.timings || {};
    if (typeof t.predicted_per_second === 'number' && t.predicted_per_second > 0)
      return { tokPerSec: t.predicted_per_second, source: 'llama.cpp timings',
        predictedN: t.predicted_n || null };
    var usage = resp.usage || {};
    var n = usage.completion_tokens;
    if (typeof n === 'number' && n > 0 && elapsedMs > 0)
      return { tokPerSec: n / (elapsedMs / 1000), source: '牆鐘時間估算',
        predictedN: n };
    return null;
  }
  function faster(on, off) {
    return !!(on && off && on.tokPerSec >= off.tokPerSec * MIN_GAIN);
  }
  /* 決策：samples = {off, on, tuned}（tuned 可缺）。
     回 {action:'keep'|'tune'|'disable'|'unknown', nMax, reason} */
  function decide(samples) {
    samples = samples || {};
    var off = samples.off, on = samples.on, tuned = samples.tuned;
    if (!off || !on)
      return { action: 'unknown', nMax: DEFAULT_N_MAX,
        reason: '測速資料不足，無法驗證加速是否有效，保留使用者選的加速' };
    if (faster(on, off))
      return { action: 'keep', nMax: DEFAULT_N_MAX,
        reason: '加速有效：開 ' + fmt(on) + ' vs 不開 ' + fmt(off) + ' tok/s' };
    if (!tuned)
      return { action: 'tune', nMax: TUNED_N_MAX,
        reason: '開加速 ' + fmt(on) + ' tok/s 沒有比不開 ' + fmt(off) +
          ' tok/s 快，換參數（n-max ' + DEFAULT_N_MAX + '→' + TUNED_N_MAX + '）再測' };
    if (faster(tuned, off))
      return { action: 'keep', nMax: TUNED_N_MAX,
        reason: '換參數後加速有效：n-max ' + TUNED_N_MAX + ' 為 ' + fmt(tuned) +
          ' vs 不開 ' + fmt(off) + ' tok/s' };
    return { action: 'disable', nMax: null,
      reason: '加速沒有比較快（開 ' + fmt(on) + '、換參數 ' + fmt(tuned) +
        '、不開 ' + fmt(off) + ' tok/s），已自動關閉加速' };
  }
  function fmt(s) { return s ? Math.round(s.tokPerSec * 10) / 10 : '?'; }
  /* 同組合快取鍵：主模型+加速檔+裝置，測過不重測 */
  function cacheKey(modelPath, draftPath, device) {
    return [modelPath || '', draftPath || '', device || ''].join('|');
  }
  var api = { BENCH_PROMPT, DEFAULT_N_MAX, TUNED_N_MAX, MIN_GAIN,
    benchRequestBody, tokensPerSecond, decide, cacheKey };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.AccelVerifyCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
