/* Google 翻譯（免費線上、免金鑰）：wang 2026-12-31 要求 AI/Google
   翻譯可選。走 translate.googleapis.com 的 gtx 端點（非官方 API，
   可能限流或變更）；要翻譯的文字會送到 Google，介面有明示，
   機密文件應改用本機 AI 模型。Electron 主程序執行，Tauri 版
   對應 Rust core-lib llm::google_translate，行為一致。 */
'use strict';

/* 本程式語言代碼 → Google 代碼（多數相同，繁/簡需完整代碼） */
function googleLangCode(code) {
  const c = String(code || 'auto').trim();
  if (!c || c === 'auto') return 'auto';
  return c;
}

/* gtx 回應：[[["譯文","原文",null,null,3],...],null,"en",...]
   回 {text, detectedLang}；格式不符回 null。 */
function parseGoogleTranslate(data) {
  if (!Array.isArray(data) || !Array.isArray(data[0])) return null;
  const text = data[0]
    .map(seg => (Array.isArray(seg) && typeof seg[0] === 'string') ? seg[0] : '')
    .join('');
  if (!text) return null;
  return { text, detectedLang: typeof data[2] === 'string' ? data[2] : 'auto' };
}

/* 長文切段（POST 表單仍有長度上限）：優先在段落/句末切，保順序。 */
function chunkForGoogle(text, maxChars) {
  const max = maxChars || 1500;
  const chunks = [];
  let rest = String(text || '');
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n\n', max);
    if (cut < max * 0.4) cut = rest.lastIndexOf('\n', max);
    if (cut < max * 0.4) cut = rest.lastIndexOf('。', max);
    if (cut < max * 0.4) cut = rest.lastIndexOf('. ', max);
    if (cut < max * 0.4) cut = max;
    else cut += 1;
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest) chunks.push(rest);
  return chunks.filter(c => c.trim());
}

async function translateGoogle(text, source, target, fetchImpl) {
  const doFetch = fetchImpl || fetch;
  const src = googleLangCode(source);
  const tgt = googleLangCode(target);
  if (tgt === 'auto') throw new Error('Google 翻譯需選擇譯成語言');
  const chunks = chunkForGoogle(text, 1500);
  if (!chunks.length) throw new Error('沒有可翻譯的文字');
  const out = [];
  let detectedLang = 'auto';
  for (const chunk of chunks) {
    const url = 'https://translate.googleapis.com/translate_a/single' +
      '?client=gtx&sl=' + encodeURIComponent(src) +
      '&tl=' + encodeURIComponent(tgt) + '&dt=t';
    let res;
    try {
      res = await doFetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) PWD-Editor'
        },
        body: 'q=' + encodeURIComponent(chunk),
        signal: AbortSignal.timeout(20000)
      });
    } catch (e) {
      throw new Error('Google 翻譯連線失敗（可能離線）：' +
        String((e && e.message) || e));
    }
    if (!res.ok)
      throw new Error('Google 翻譯回應 ' + res.status +
        '（可能被限流，稍後再試或改用 AI 模型）');
    const parsed = parseGoogleTranslate(await res.json());
    if (!parsed) throw new Error('Google 翻譯回應格式異常，請改用 AI 模型再試');
    if (detectedLang === 'auto') detectedLang = parsed.detectedLang;
    out.push(parsed.text.trim());
  }
  return { text: out.join('\n\n'), detectedLang, chunks: chunks.length,
    backend: 'google' };
}

module.exports = { translateGoogle, parseGoogleTranslate, chunkForGoogle,
  googleLangCode };
