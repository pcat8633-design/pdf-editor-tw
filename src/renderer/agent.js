/* #55 AI Agent 操作 PDF（第一期＋第二期翻譯取代）：下指令 → 模型產生 JSON 計畫 →
   白名單驗證（agent-core.js）→ 預覽逐項勾選 → 整批執行。
   整批只 pushHistory 一次（一次 Ctrl+Z 全復原）；任一項失敗 rollback。
   動作：唯讀查詢、搜尋、跳頁、便箋/文字註解、螢光標記、書籤。 */
const B = window.AppBridge;
const Core = window.AgentCore;
const $ = (s) => document.querySelector(s);
const esc = (s) => B.esc(s);

const host = $('#ai-tab-agent') || $('#ai-pane-body');
const trHost = $('#ai-tab-translate') || host;
let plan = null; // {summary, actions}
let busy = false;
if (host) {
  const box = document.createElement('div');
  box.id = 'ai-agent-box';
  box.innerHTML =
    '<h3 class="ai-panel-title">AI Agent 操作 PDF</h3>' +
    '<p class="hint" id="ai-agent-doc">目前文件：（未開啟）</p>' +
    '<p class="hint">用一句話叫 AI 操作文件：它先產生動作清單給你預覽勾選，' +
    '確認後才執行；整批可用一次 Ctrl+Z 復原。' +
    '例：「把提到『保固』的地方螢光標記，並在第 3 頁加書籤『保固條款』」、' +
    '「搜尋 Skydio 並跳到第一處」、「在第 1 頁加便箋：待確認金額」。' +
    '關鍵字不用打太精準：支援模糊關鍵字，精確找不到會自動放寬同義/近義、部分、近似詞，並明說用了哪個詞。</p>' +
    '<textarea id="ai-agent-input" rows="3" style="width:100%" ' +
    'placeholder="輸入指令，例如：把『警告』螢光標記，每章加書籤"></textarea>' +
    '<div class="row" style="flex-wrap:wrap;gap:6px">' +
    '<button id="ai-agent-plan">產生動作清單</button>' +
    '<button id="ai-agent-run" disabled>執行勾選項目</button></div>' +
    '<div id="ai-agent-preview"></div>' +
    '<p class="hint" id="ai-agent-status"></p>' +
    '<div id="ai-agent-log" class="ai-log" style="white-space:pre-wrap"></div>';
  host.appendChild(box);
  const trBox = document.createElement('div');
  trBox.id = 'ai-tr-box';
  trBox.innerHTML =
    '<h3 class="ai-panel-title">翻譯取代原文</h3>' +
    '<p class="hint">把 PDF 逐段翻成下方所選語言（預設繁體中文台灣用語）並原地取代：' +
    '先產生譯文預覽，逐段勾選（譯文可直接修改）後才套用；' +
    '套用整批可用一次 Ctrl+Z 復原，存檔時舊原文自檔案底層真移除。' +
    '圖片／掃描頁無文字層會自動 OCR 辨識，視覺模型可用時再以視覺辨識補強，再原地取代。也可以在上方指令打「把整份文件翻譯成繁體中文並取代原文」。</p>' +
    '<div class="ai-tr-controls">' +
    '<label class="ai-tr-field"><span>範圍</span><select id="ai-tr-scope">' +
    '<option value="selection">選取文字</option>' +
    '<option value="page" selected>目前頁</option>' +
    '<option value="range">頁面範圍</option>' +
    '<option value="doc">整份文件</option></select></label>' +
    '<input id="ai-tr-range" type="text" placeholder="如 1-3,5" style="width:90px" hidden>' +
    '<label class="ai-tr-field"><span>譯成</span><select id="ai-tr-lang">' +
    /* #152：與總結/翻譯、AI 對話共用同一份語言清單（含俄文），不再各寫一份 */
    window.LlmCore.LANGUAGES.map(([code, label]) =>
      '<option value="' + code + '"' + (code === 'zh-TW' ? ' selected' : '') +
      '>' + esc(label) + '</option>').join('') +
    '</select></label></div>' +
    '<div class="ai-tr-actions">' +
    '<button id="ai-tr-plan">產生翻譯預覽</button>' +
    '<button id="ai-tr-cancel" disabled>取消</button>' +
    '<button id="ai-tr-run" disabled>執行勾選取代</button></div>' +
    '<div id="ai-tr-progress" hidden><div style="height:8px;background:#ddd;border-radius:4px">' +
    '<div id="ai-tr-bar" style="height:8px;width:0;background:#1976d2;border-radius:4px"></div></div></div>' +
    '<p class="hint" id="ai-tr-status"></p>' +
    '<div id="ai-tr-preview"></div>' +
    '<div id="ai-tr-log" class="ai-log" style="white-space:pre-wrap"></div>';
  trHost.appendChild(trBox);
}
function setStatus(m) { const el = $('#ai-agent-status'); if (el) el.textContent = m || ''; }
/* 歷史依文件分開（wang：跨文件混在一起）：計畫/紀錄/翻譯預覽/輸入
   每份文件一組，換文件自動保存舊組、載入新組，並標示所屬文件。 */
const agentDocStates = new Map();
let agentDocKey = null;
function blankAgentState() {
  return { plan: null, log: '', input: '', status: '',
    trItems: null, trStatus: '', trLog: '', planPicks: null, trPicks: null, trTexts: null };
}
function saveAgentDocState() {
  if (!agentDocKey) return;
  const st = agentDocStates.get(agentDocKey) || blankAgentState();
  st.plan = plan;
  st.log = ($('#ai-agent-log') || {}).textContent || '';
  st.input = ($('#ai-agent-input') || {}).value || '';
  st.status = ($('#ai-agent-status') || {}).textContent || '';
  st.trItems = trItems;
  st.trStatus = ($('#ai-tr-status') || {}).textContent || '';
  st.trLog = ($('#ai-tr-log') || {}).textContent || '';
  st.planPicks = [...document.querySelectorAll('.ai-agent-pick')].map(c => c.checked);
  st.trPicks = [...document.querySelectorAll('.ai-tr-pick')].map(c => c.checked);
  st.trTexts = [...document.querySelectorAll('.ai-tr-text')].map(t => t.value);
  agentDocStates.set(agentDocKey, st);
}
function loadAgentDocState(key, name) {
  agentDocKey = key || null;
  const st = (key && agentDocStates.get(key)) || blankAgentState();
  plan = st.plan; trItems = st.trItems;
  const label = $('#ai-agent-doc');
  if (label) label.textContent = '目前文件：' + (name || '（未開啟）') +
    '（AI Agent 歷史依文件分開）';
  const logEl = $('#ai-agent-log'); if (logEl) logEl.textContent = st.log || '';
  const input = $('#ai-agent-input'); if (input) input.value = st.input || '';
  setStatus(st.status || '');
  renderPreview();
  if (st.planPicks) [...document.querySelectorAll('.ai-agent-pick')]
    .forEach((c, i) => { if (st.planPicks[i] != null) c.checked = st.planPicks[i]; });
  renderTrPreview();
  if (st.trPicks) [...document.querySelectorAll('.ai-tr-pick')]
    .forEach((c, i) => { if (st.trPicks[i] != null) c.checked = st.trPicks[i]; });
  if (st.trTexts) [...document.querySelectorAll('.ai-tr-text')]
    .forEach((t, i) => { if (st.trTexts[i] != null) t.value = st.trTexts[i]; });
  trStatus(st.trStatus || '');
  const trLogEl = $('#ai-tr-log'); if (trLogEl) trLogEl.textContent = st.trLog || '';
}
window.addEventListener('pdf-doc-changed', (e) => {
  saveAgentDocState();
  loadAgentDocState(e.detail && e.detail.docId, e.detail && e.detail.name);
});
function log(m, docKey) {
  if (docKey && docKey !== agentDocKey) {
    const st = agentDocStates.get(docKey) || blankAgentState();
    st.log += (st.log ? '\n' : '') + m;
    agentDocStates.set(docKey, st);
    return;
  }
  const el = $('#ai-agent-log');
  if (el) el.textContent += (el.textContent ? '\n' : '') + m;
}
function errText(e) {
  let m = '';
  if (window.LlmCore && window.LlmCore.normalizeError) m = window.LlmCore.normalizeError(e, '');
  else if (typeof e === 'string') m = e;
  else if (e && e.message) m = e.message;
  m = String(m || '').trim();
  if (!m || m === 'undefined' || m === 'null')
    return '模型沒有回應或回覆格式不正確。請確認模型已啟動（使用中）後再試一次，或換大一點的模型、把指令寫得更具體。';
  return m;
}
function logTranslate(m) {
  const el = $('#ai-tr-log');
  if (el) el.textContent += (el.textContent ? '\n' : '') + m;
}
/* #138 結構化任務（翻譯/Agent 計畫）一律低思考強度＋串流＋可中止：
   部分模型 chat template 預設 xhigh 思考（如 Muse-Glimmer-1.5），
   舊版 stream:false 又不送 reasoning_effort，整批翻譯長時間零輸出，
   畫面看起來像卡死；取消也只是旗標，要等整批翻完。現在經
   V10UI.chatFn 串流（onDelta 心跳）並傳 signal，按取消即經
   llmChatCancel 真正中止後端請求（#28 機制）。 */
async function llmReply(messages, opts) {
  opts = opts || {};
  const baseCfg = window.V10UI.llmConfig();
  /* #138 審查：低思考強度/輸出上限是本機 llama.cpp 防卡死參數，
     只對 llama 引擎設定；雲端 API/Ollama 維持原本不送，避免
     max_tokens 被部分雲端模型拒收或截斷原本能用的翻譯。 */
  const cfg = Object.assign({}, baseCfg, {
    reasoningEffort: baseCfg.engine === 'llama' ? 'low' : '',
    stream: true,
    maxTokens: baseCfg.engine === 'llama' ? (opts.maxTokens || 4096) : 0
  });
  const invalid = window.LlmCore.validateConfig(cfg);
  if (invalid) throw new Error(invalid);
  if (window.V10UI.chatFn) {
    const r = await window.V10UI.chatFn(cfg, messages,
      { signal: opts.signal, onDelta: opts.onDelta });
    return (r && r.text) || '';
  }
  /* 無 V10UI.chatFn 的 fallback 路徑同樣要真取消：通知後端中止
     該 id 的請求，並 race 中止訊號，不等無輸出的請求自己回來。 */
  const reqId = 'agent-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  let rejectAborted = null;
  const abortedPromise = new Promise((_, reject) => { rejectAborted = reject; });
  const onAbort = () => {
    if (window.api && window.api.llmChatCancel)
      Promise.resolve(window.api.llmChatCancel(reqId)).catch(() => {});
    rejectAborted(window.LlmCore.chatAbortedError());
  };
  if (opts.signal) {
    if (opts.signal.aborted) throw window.LlmCore.chatAbortedError();
    opts.signal.addEventListener('abort', onAbort, { once: true });
  }
  let r;
  try {
    r = await Promise.race([window.api.llmChat({
    id: reqId,
    config: {
      llmEngine: cfg.engine, llmApiBaseUrl: cfg.apiBaseUrl,
      llmApiKey: cfg.apiKey, llmApiModel: cfg.apiModel,
      llmOllamaUrl: cfg.ollamaUrl, llmOllamaModel: cfg.ollamaModel,
      llmLlamaUrl: cfg.llamaUrl, llmLlamaModel: cfg.llamaModel,
      llmTargetLang: cfg.targetLang, llmChunkChars: cfg.chunkChars,
      llmStream: true, llmReasoningEffort: cfg.reasoningEffort,
      llmMaxTokens: cfg.maxTokens
    },
    messages
    }), abortedPromise]);
  } finally {
    if (opts.signal) opts.signal.removeEventListener('abort', onAbort);
  }
  if (!r) throw new Error('模型沒有回應');
  if (r.aborted) throw window.LlmCore.chatAbortedError();
  return typeof r === 'string' ? r : (r.text || r.content || '');
}
async function makePlan() {
  if (busy || !B.needDoc()) return;
  const instruction = $('#ai-agent-input').value.trim();
  if (!instruction) { setStatus('先輸入指令'); return; }
  if (/翻譯|翻成|譯成/.test(instruction) &&
      /(取代|改成|換成|繁體|繁中|中文|原地)/.test(instruction)) {
    if (window.V10UI && window.V10UI.showAiTab) window.V10UI.showAiTab('translate');
    const scopeEl = $('#ai-tr-scope');
    if (scopeEl) scopeEl.value = /整份|全部|全文件/.test(instruction) ? 'doc'
      : /選取/.test(instruction) ? 'selection' : 'page';
    setStatus('改走「翻譯取代原文」：產生譯文預覽中…');
    return makeTranslatePreview();
  }
  busy = true; plan = null; renderPreview();
  const docKey0 = agentDocKey;
  try {
    setStatus('讀取文件內容並產生動作清單中…');
    const info = await window.V10UI.pagesTextInfo(0, B.pages.length - 1,
      (m) => setStatus(m)).catch(() => ({ text: '' }));
    const docName = (B.docs[B.activeDoc] && B.docs[B.activeDoc].name) || '';
    let messages = Core.buildMessages(instruction, {
      name: docName, pageCount: B.pages.length, currentPage: B.current + 1,
      context: (info.text || '').slice(0, 12000)
    });
    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt++) { // 驗證失敗自動修復，最多 2 次
      const reply = await llmReply(messages);
      try {
        const v = Core.validatePlan(Core.parsePlan(reply),
          { pageCount: B.pages.length });
        if (v.ok) { plan = v; break; }
        lastErr = v.errors;
        messages = Core.repairMessages(messages, reply, v.errors);
        setStatus('計畫未通過驗證，自動要求模型修正（' + (attempt + 1) + '/2）…');
      } catch (e) {
        lastErr = [errText(e)];
        messages = Core.repairMessages(messages, reply, lastErr);
        setStatus('回覆不是有效 JSON，自動要求模型修正（' + (attempt + 1) + '/2）…');
      }
    }
    if (!plan) {
      const local = Core.localPlan && Core.localPlan(instruction, B.pages.length);
      if (local) { plan = Core.validatePlan(local, { pageCount: B.pages.length }); }
      if (!plan || !plan.ok) throw new Error('模型回覆格式不正確（' +
        ((lastErr || []).join('；') || '沒有可用計畫') +
        '）。請把指令寫得更具體，或換大一點的模型再試一次。');
    }
    if (docKey0 !== agentDocKey) { // 產生期間換了文件：存回原文件，不串到新文件
      const st = agentDocStates.get(docKey0) || blankAgentState();
      st.plan = plan; st.status = '動作清單已產生，勾選要執行的再按「執行勾選項目」。';
      agentDocStates.set(docKey0, st);
      plan = (agentDocStates.get(agentDocKey) || blankAgentState()).plan;
      renderPreview();
      return;
    }
    renderPreview();
    setStatus('共 ' + plan.actions.length + ' 項動作，勾選要執行的再按「執行勾選項目」。');
  } catch (e) {
    const local = Core.localPlan && Core.localPlan(instruction, B.pages.length);
    if (local) {
      plan = Core.validatePlan(local, { pageCount: B.pages.length });
      renderPreview();
      setStatus('模型回覆異常（' + errText(e) + '），已用本機規則產生清單，勾選後按「執行勾選項目」。');
    } else setStatus('產生清單失敗：' + errText(e));
  } finally { busy = false; }
}
function renderPreview() {
  const el = $('#ai-agent-preview');
  const run = $('#ai-agent-run');
  if (!el) return;
  if (!plan) { el.innerHTML = ''; if (run) run.disabled = true; return; }
  /* 預覽即正規化：階層不跳級、名稱壓空白（與 agent-core 同規則） */
  let prevBmDepth = -1;
  plan.actions.forEach(a => {
    if (a.action !== 'add_bookmark') return;
    a.title = String(a.title || '').replace(/\s+/g, ' ').trim();
    a.depth = Math.max(0, Math.min(a.depth || 0, prevBmDepth + 1));
    prevBmDepth = a.depth;
  });
  el.innerHTML = (plan.summary
      ? '<p class="hint">' + esc(plan.summary) + '</p>' : '') +
    plan.actions.map((a, i) => {
      if (a.action === 'add_bookmark') {
        /* AI 書籤預覽（wang）：名稱/頁數/階層逐項顯示、子層縮排，
           且可直接修改，執行前再驗證正規化，所見即所得。 */
        const depth = a.depth || 0;
        const opts = [0, 1, 2, 3, 4, 5].map(d =>
          '<option value="' + d + '"' + (d === depth ? ' selected' : '') +
          '>第 ' + (d + 1) + ' 層</option>').join('');
        return '<div class="row ai-bm-row" data-i="' + i +
          '" style="gap:6px;align-items:center;flex-wrap:wrap;margin-left:' +
          (depth * 18) + 'px">' +
          '<input type="checkbox" class="ai-agent-pick" data-i="' + i + '" checked>' +
          '<span aria-hidden="true">' + (depth ? '└' : '🔖') + '</span>' +
          '<label>書籤名稱 <input type="text" class="ai-bm-title" data-i="' + i +
          '" value="' + esc(a.title) + '" style="width:150px"></label>' +
          '<label>第 <input type="number" class="ai-bm-page" data-i="' + i +
          '" value="' + a.page + '" min="1" max="' + B.pages.length +
          '" style="width:64px"> 頁</label>' +
          '<label>階層 <select class="ai-bm-depth" data-i="' + i + '">' +
          opts + '</select></label></div>';
      }
      return '<label class="row" style="gap:6px;align-items:flex-start">' +
        '<input type="checkbox" class="ai-agent-pick" data-i="' + i + '" checked>' +
        '<span>' + esc(Core.describeAction(a)) +
        (Core.ACTIONS[a.action].mutating ? '' : '（唯讀）') + '</span></label>';
    }).join('');
  if (run) run.disabled = false;
}
/* ---- 執行器 ---- */
/* 模糊關鍵字（wang：太精準常常失敗）：精確找不到自動依序放寬
   同義/近義→部分→近似（agent-core fuzzySearchText），全文件只取
   最低放寬等級的命中，訊息明說實際用了哪個詞。 */
/* 搜尋用文字：文字層優先；圖片/掃描頁或文字太少時自動 OCR 取
   帶座標的詞（與產生計畫時的上下文 OCR 一致）。舊版只查文字層
   並跳過圖片頁，頁面明明看得到 Skydio 卻說找不到、無法螢光。 */
async function pageSearchData(pg, i) {
  let data = { text: '', items: [] };
  if (!pg.blank && !pg.imageDataUrl) {
    try { data = await B.pageText(pg); } catch (e) { /* 走 OCR */ }
  }
  const plain = (data.text || '').replace(/\s+/g, '');
  if (plain.length >= 20) return { ...data, ocr: false };
  if (pg.ocrWords && pg.ocrWords.length) {
    const built = Core.buildSearchItems(pg.ocrWords.map(w => ({
      str: w.text, width: w.w, height: w.h,
      transform: [w.h || 11, 0, 0, w.h || 11, w.x, w.y] })));
    if (built.text.trim()) return { ...built, ocr: true };
  }
  if (B.ocrItemsForExport && !pg.blank) {
    try {
      setStatus('第 ' + (i + 1) + ' 頁沒有文字層（掃描件），自動 OCR 辨識中…');
      const built = Core.buildSearchItems(await B.ocrItemsForExport(pg));
      if (built.text.trim()) {
        B.extras.ocrText = B.extras.ocrText || {};
        B.extras.ocrText[i] = built.text.trim();
        return { ...built, ocr: true };
      }
    } catch (e) { /* OCR 失敗保留文字層結果，錯誤訊息會明說 */ }
  }
  return { ...data, ocr: false };
}
async function findHitsInRange(query, from, to, keywords) {
  const perPage = [];
  let ocrUsed = false;
  for (let i = from; i <= to; i++) {
    const pg = B.pages[i];
    if (!pg || pg.blank) continue;
    const { text, items, ocr } = await pageSearchData(pg, i);
    if (ocr) ocrUsed = true;
    if (!text.trim()) continue;
    const r = Core.fuzzySearchText(text, query,
      { keywords: keywords || [], maxHits: 300 });
    if (r.matches.length) perPage.push({ page: i, items, result: r });
  }
  if (!perPage.length)
    return { hits: [], level: -1, via: '', relaxed: false, note: '', ocrUsed };
  const level = Math.min(...perPage.map(x => x.result.level));
  const hits = [], vias = [];
  for (const x of perPage) {
    if (x.result.level !== level) continue;
    if (vias.indexOf(x.result.via) < 0) vias.push(x.result.via);
    for (const m of x.result.matches) {
      const its = x.items.filter(it => it.end > m.start && it.start < m.end);
      if (its.length) hits.push({ page: x.page, items: its, matched: m.matched });
      if (hits.length >= 300) break;
    }
    if (hits.length >= 300) break;
  }
  const via = vias.join('、');
  const note = level > 0
    ? '（精確找不到「' + query + '」，已自動放寬用' +
      Core.FUZZY_LEVELS[level] + '關鍵字「' + via + '」）' : '';
  return { hits, level, via, relaxed: level > 0, note, ocrUsed };
}
async function findHits(query, pageIdx, keywords) {
  if (pageIdx == null)
    return findHitsInRange(query, 0, B.pages.length - 1, keywords);
  const one = await findHitsInRange(query, pageIdx, pageIdx, keywords);
  if (one.hits.length || B.pages.length <= 1) return one;
  /* 計畫只指定一頁但那頁找不到（模型常自己猜第 1 頁）：自動
     擴大搜全文件，不讓使用者卡在單頁失敗，訊息明說。 */
  const all = await findHitsInRange(query, 0, B.pages.length - 1, keywords);
  if (all.hits.length)
    all.note = '（第 ' + (pageIdx + 1) + ' 頁找不到，已自動搜尋全文件）' + all.note;
  all.ocrUsed = all.ocrUsed || one.ocrUsed;
  return all;
}
function itemRect(it) {
  const h = it.height || Math.abs(it.transform[3]) || 10;
  return { x: it.transform[4], y: it.transform[5] - h * 0.2, w: it.width, h: h * 1.2 };
}
async function execAction(a) {
  switch (a.action) {
    case 'query': {
      const i = a.page ? a.page - 1 : B.current;
      const { text } = await pageSearchData(B.pages[i], i);
      return '第 ' + (i + 1) + ' 頁內容節錄：' +
        (text.trim().slice(0, 300) || '（無文字層，自動 OCR 也未辨識出文字）');
    }
    case 'search': {
      const found = await findHits(a.query, null, a.keywords);
      const hits = found.hits;
      if (!hits.length) return '搜尋「' + a.query + '」：找不到' +
        '（已試同義/近義、部分、近似關鍵字，圖片頁也已自動 OCR，都沒有，換個說法再試）';
      await B.goPage(hits[0].page);
      const si = $('#search-input'); if (si) si.value = found.via || a.query;
      return '搜尋「' + a.query + '」' + found.note + '：共 ' + hits.length +
        ' 處（第 ' + [...new Set(hits.map(h => h.page + 1))].join('、') +
        ' 頁），已跳到第一處';
    }
    case 'goto_page':
      await B.goPage(a.page - 1);
      return '已跳到第 ' + a.page + ' 頁';
    case 'add_note':
      B.addAnnNoHistory({ type: 'note', text: a.text,
        x: a.x == null ? 48 : a.x, y: a.y == null ? 640 : a.y,
        w: 320, h: 160, size: 12, color: a.color || '#7e57c2' }, a.page - 1);
      return '第 ' + a.page + ' 頁已加便箋';
    case 'add_annotation':
      /* 文字註解以 yTop 為準（app.js annBBox/移動/存檔，#306）：
         只給 y 會讓位置計算壞掉、註解不顯示；yTop = y + 行高。 */
      B.addAnnNoHistory({ type: 'text', text: a.text,
        x: a.x == null ? 48 : a.x, y: a.y == null ? 700 : a.y,
        yTop: (a.y == null ? 700 : a.y) + 18,
        w: 320, size: 12, color: a.color || '#d32f2f' }, a.page - 1);
      return '第 ' + a.page + ' 頁已加文字註解';
    case 'add_highlight': {
      const found = await findHits(a.query, a.page ? a.page - 1 : null, a.keywords);
      const hits = found.hits;
      if (!hits.length)
        throw new Error('找不到「' + a.query + '」（已搜全文件、試同義/近義、部分、近似關鍵字，圖片頁也已自動 OCR，都沒有），無法螢光標記');
      const byPage = {};
      hits.forEach(h => { (byPage[h.page] = byPage[h.page] || [])
        .push(...h.items.map(itemRect)); });
      Object.keys(byPage).forEach(p => {
        const rects = byPage[p];
        const x = Math.min(...rects.map(r => r.x)), y = Math.min(...rects.map(r => r.y));
        B.addAnnNoHistory({ type: 'highlight', x, y,
          w: Math.max(...rects.map(r => r.x + r.w)) - x,
          h: Math.max(...rects.map(r => r.y + r.h)) - y,
          rects, color: a.color || '#ffee58', opacity: 0.45 }, Number(p));
      });
      return '已螢光標記「' + a.query + '」' + found.note + '共 ' + hits.length + ' 處';
    }
    case 'add_bookmark': {
      B.extras.bookmarks = B.extras.bookmarks || [];
      const bm = { title: a.title, page: a.page - 1, depth: a.depth || 0 };
      /* 插入到第一個頁碼更大的既有書籤前：同頁父→子順序保留，
         不用全域 sort 打亂階層（子書籤不會跑到父書籤前面）。 */
      let at = B.extras.bookmarks.findIndex(b => b.page > bm.page);
      if (at < 0) at = B.extras.bookmarks.length;
      B.extras.bookmarks.splice(at, 0, bm);
      B.renderOutline();
      return '已加書籤「' + a.title + '」（第 ' + a.page + ' 頁，第 ' +
        ((a.depth || 0) + 1) + ' 層）';
    }
    default:
      throw new Error('未知動作：' + a.action);
  }
}
async function runPlan() {
  if (busy || !plan || !B.needDoc()) return;
  let picks = [...document.querySelectorAll('.ai-agent-pick')]
    .filter(c => c.checked).map(c => {
      const i = Number(c.dataset.i);
      const a = { ...plan.actions[i] };
      if (a.action === 'add_bookmark') { // 預覽可修正名稱/頁數/階層
        const t = document.querySelector('.ai-bm-title[data-i="' + i + '"]');
        const p = document.querySelector('.ai-bm-page[data-i="' + i + '"]');
        const d = document.querySelector('.ai-bm-depth[data-i="' + i + '"]');
        if (t) a.title = t.value;
        if (p) a.page = Number(p.value);
        if (d) a.depth = Number(d.value);
      }
      return a;
    });
  if (!picks.length) { setStatus('沒有勾選任何項目'); return; }
  const v = Core.validatePlan({ actions: picks }, { pageCount: B.pages.length });
  if (!v.ok) {
    setStatus('預覽內容有誤，請修正：' + v.errors.join('；'));
    return;
  }
  picks = v.actions; // 階層正規化後執行（取消勾選父層也不留孤兒階層）
  busy = true;
  const docKey0 = agentDocKey;
  const mutating = picks.some(a => Core.ACTIONS[a.action].mutating);
  const before = mutating ? B.snapshotState() : null;
  if (mutating) B.pushHistory(); // 整批一次 undo
  try {
    for (const a of picks) log('✓ ' + await execAction(a), docKey0);
    B.drawOverlay(); B.buildAnnotList();
    setStatus('完成 ' + picks.length + ' 項' +
      (mutating ? '；不滿意按一次 Ctrl+Z 整批復原。' : '。'));
    plan = null; renderPreview();
  } catch (e) {
    if (before) B.restoreState(before); // 失敗 rollback，不留半套
    log('✗ 執行失敗，已整批回復：' + errText(e), docKey0);
    setStatus('執行失敗，已回復到執行前狀態：' + errText(e));
  } finally { busy = false; }
}

/* ---- 第二期：翻譯取代原文 ---- */
let trItems = null; // [{id,page,x,y,w,h,fontSize,lineHeight,orig,translated}]
let trCancel = false;
let trAbort = null; // #138 進行中翻譯請求的 AbortController
function trStatus(m) { const el = $('#ai-tr-status'); if (el) el.textContent = m || ''; }
function trProgress(done, total) {
  const wrap = $('#ai-tr-progress'), bar = $('#ai-tr-bar');
  if (!wrap || !bar) return;
  wrap.hidden = !total;
  bar.style.width = total ? Math.round(done / total * 100) + '%' : '0';
}
function parseRangeInput(v, pageCount) {
  const out = [];
  String(v || '').split(',').forEach(part => {
    const m = part.trim().match(/^(\d+)\s*-\s*(\d*)$/);
    if (m) {
      const a = Number(m[1]), b = m[2] ? Number(m[2]) : pageCount;
      for (let i = a; i <= Math.min(b, pageCount); i++) if (i >= 1) out.push(i - 1);
    } else if (/^\d+$/.test(part.trim())) {
      const i = Number(part.trim());
      if (i >= 1 && i <= pageCount) out.push(i - 1);
    }
  });
  return [...new Set(out)].sort((a, b) => a - b);
}
/* 擷取頁面表格格線（#306，與 textedit.js extractGridLines 同法）：
   V8Layer.pageContentString + V8Core.buildContentTree 解析向量形狀，
   m/l 直線段與 re 矩形四邊分類垂直/水平線。舊版檢查專案不存在
   的 DXF 核心模組，格線永遠 0 條、翻譯排版 inTable 恆 false。
   解析失敗退回空陣列，不得擋整批翻譯。 */
async function pageGridLines(pg) {
  try {
    if (!pg || pg.blank || pg.imageDataUrl ||
        !window.V8Layer || !window.V8Core)
      return { vLines: [], hLines: [] };
    const content = await window.V8Layer.pageContentString(pg);
    const limit = (((B.store && B.store.prefs) || {}).contentStreamLimitMB || 4) * 1024 * 1024;
    const tree = window.V8Core.buildContentTree(content.slice(0, limit));
    const vLines = [], hLines = [], seen = new Set();
    const addSeg = (x0, y0, x1, y1) => {
      if (![x0, y0, x1, y1].every(Number.isFinite)) return;
      if (Math.abs(x1 - x0) <= 1.5 && Math.abs(y1 - y0) >= 6) {
        const l = { x: (x0 + x1) / 2, y0: Math.min(y0, y1), y1: Math.max(y0, y1) };
        const k = 'v' + [l.x, l.y0, l.y1].map(v => Math.round(v * 2)).join(',');
        if (!seen.has(k)) { seen.add(k); vLines.push(l); }
      } else if (Math.abs(y1 - y0) <= 1.5 && Math.abs(x1 - x0) >= 6) {
        const l = { y: (y0 + y1) / 2, x0: Math.min(x0, x1), x1: Math.max(x0, x1) };
        const k = 'h' + [l.y, l.x0, l.x1].map(v => Math.round(v * 2)).join(',');
        if (!seen.has(k)) { seen.add(k); hLines.push(l); }
      }
    };
    (tree.shapes || []).forEach(shape => {
      if (shape.hasClip) return; // 裁切邊界不是看得見的格線
      let cur = null, start = null;
      (shape.segments || []).forEach(seg => {
        if (seg.op === 'm' && seg.pts[0]) { cur = seg.pts[0]; start = cur; }
        else if (seg.op === 'l' && seg.pts[0]) {
          if (cur) addSeg(cur[0], cur[1], seg.pts[0][0], seg.pts[0][1]);
          cur = seg.pts[0];
        } else if (seg.op === 'h') {
          if (cur && start) addSeg(cur[0], cur[1], start[0], start[1]);
          cur = start;
        } else if (seg.op === 're' && seg.pts.length === 4) {
          for (let i = 0; i < 4; i++) {
            const a = seg.pts[i], b = seg.pts[(i + 1) % 4];
            addSeg(a[0], a[1], b[0], b[1]);
          }
          cur = null; start = null;
        } else { cur = null; } // 曲線等不當格線，斷開連續段
      });
    });
    const cap = (arr, len) => arr.length <= 2000 ? arr
      : arr.sort((a, b) => len(b) - len(a)).slice(0, 2000);
    return { vLines: cap(vLines, l => l.y1 - l.y0),
      hLines: cap(hLines, l => l.x1 - l.x0) };
  } catch (e) { return { vLines: [], hLines: [] }; }
}
/* #193 每頁排版障礙：圖片與線條（表格格線/分隔線）供 planTranslateLayout
   避讓；鄰近文字在 collectSegments 另外加入。偵測失敗回空陣列，
   規劃器仍以頁邊與鄰字限制，不因偵測失敗整批翻譯失敗。
   grid 由 collectSegments 傳入共用同一份格線，不重複解析頁面。 */
async function pageLayoutObstacles(pi, pg, grid) {
  const out = [];
  try {
    if (window.UxLayer && window.UxLayer.pageImages) {
      const imgs = await window.UxLayer.pageImages(pi);
      (imgs || []).forEach(im => {
        if (im.w > 4 && im.h > 4)
          out.push({ x: im.x, y: im.y, w: im.w, h: im.h, kind: 'image' });
      });
    }
  } catch (e) { /* 圖片偵測失敗：仍以文字/線條避讓 */ }
  try {
    const g = grid || await pageGridLines(pg);
    (g.vLines || []).forEach(vl => {
      if (vl.y1 - vl.y0 >= 6)
        out.push({ x: vl.x, y: vl.y0, w: 1, h: vl.y1 - vl.y0, kind: 'line' });
    });
    (g.hLines || []).forEach(hl => {
      if (hl.x1 - hl.x0 >= 6)
        out.push({ x: hl.x0, y: hl.y, w: hl.x1 - hl.x0, h: 1, kind: 'line' });
    });
  } catch (e) { /* 線條偵測失敗：仍以圖片/文字避讓 */ }
  return out;
}

/* 圖片/掃描頁翻譯：無文字層（或文字很少）時自動 OCR 取詞座標；
   OCR 取得太少且視覺模型可用時，頁面轉圖送視覺模型逐行辨識。
   回傳可併入文字層的 items（ocr:true），失敗回空陣列不擋整批。 */
async function imageTranslateItems(pi, pg, existingItems, dims) {
  let words = (pg.ocrWords && pg.ocrWords.length) ? pg.ocrWords : null;
  if (!words && window.api && window.api.ocrRecognize) {
    try {
      trStatus('第 ' + (pi + 1) + ' 頁是圖片／掃描頁，自動 OCR 辨識中…');
      const prefs = (B.store && B.store.prefs) || {};
      const scale = Math.max(150, Math.min(400, prefs.ocrDpi || 300)) / 72;
      const { canvas, vs } = await B.renderPageToCanvas(pg, scale);
      if (window.api.ocrStart)
        await window.api.ocrStart(prefs.ocrLang || 'chi_tra+eng');
      const result = await window.api.ocrRecognize(canvas.toDataURL('image/png'));
      words = (result.words || []).filter(w => w.text && w.text.trim())
        .map(w => ({ text: w.text, confidence: w.confidence,
          x: w.bbox.x0 / scale, y: vs.baseH - w.bbox.y1 / scale,
          w: (w.bbox.x1 - w.bbox.x0) / scale,
          h: (w.bbox.y1 - w.bbox.y0) / scale }));
      if (words.length) {
        pg.ocrWords = words;
        B.extras.ocrText = B.extras.ocrText || {};
        if (result.text) B.extras.ocrText[pi] = result.text;
      }
    } catch (e) { words = null; }
  }
  let items = Core.ocrWordsToTranslateItems(words || [], existingItems);
  const chars = items.reduce((n, it) => n + it.str.length, 0);
  if (chars < 20 && window.V10UI && window.V10UI.visionCapability) {
    try {
      const cfg = window.V10UI.llmConfig();
      const cap = await window.V10UI.visionCapability(cfg);
      if (cap.ok) {
        trStatus('第 ' + (pi + 1) + ' 頁 OCR 文字太少，改用視覺模型辨識圖片文字中…');
        const imgs = await window.V10UI.visionPageImages('page');
        // visionPageImages 取目前頁；非目前頁時直接渲染該頁
        let img = imgs[0];
        if (pi !== B.current) {
          const vs = B.pageViewSize(pg);
          const sc = Math.min(200 / 72, 1280 / Math.max(1, vs.w));
          const r = await B.renderPageToCanvas(pg, sc);
          img = r.canvas.toDataURL('image/jpeg', 0.82);
        }
        const msgs = window.LlmCore.attachImages(
          Core.buildVisionOcrMessages(), [img], cfg.engine);
        const reply = await llmReply(msgs, { signal: trAbort && trAbort.signal });
        const vItems = Core.parseVisionOcrItems(reply, dims.w, dims.h)
          .filter(it => !existingItems.some(e =>
            Math.abs(e.transform[4] - it.transform[4]) < 4 &&
            Math.abs(e.transform[5] - it.transform[5]) < 4));
        if (vItems.reduce((n, it) => n + it.str.length, 0) > chars)
          items = vItems;
      }
    } catch (e) {
      if (window.LlmCore && window.LlmCore.isChatAbortedError(e)) throw e;
      /* 視覺辨識失敗：保留 OCR 結果 */
    }
  }
  return items;
}
async function collectSegments(scope, targetLang) {
  let pageIdxs;
  if (scope === 'doc') pageIdxs = B.pages.map((_, i) => i);
  else if (scope === 'range') {
    pageIdxs = parseRangeInput($('#ai-tr-range').value, B.pages.length);
    if (!pageIdxs.length) throw new Error('頁面範圍格式錯誤，請填如 1-3,5');
  } else if (scope === 'selection') {
    if (!B.selection || !B.selection.text)
      throw new Error('請先在頁面上拖曳選取要翻譯的文字');
    pageIdxs = B.selection.pages && B.selection.pages.length
      ? B.selection.pages : [B.selection.page]; // 跨頁選取涵蓋每一頁
  } else pageIdxs = [B.current];
  const segs = [];
  let noTextPages = 0, imagePages = 0;
  for (const pi of pageIdxs) {
    const pg = B.pages[pi];
    if (!pg || pg.blank) { noTextPages++; continue; }
    let items = pg.imageDataUrl ? [] : (await B.pageText(pg)).items;
    const dims0 = (B.sources[pg.src] && B.sources[pg.src].dims &&
      B.sources[pg.src].dims[pg.srcIndex]) ||
      { w: pg.w || 612, h: pg.h || 792 };
    const textChars = items.reduce((n, it) => n + String(it.str || '').trim().length, 0);
    /* 圖片頁/掃描頁/文字很少：自動 OCR＋視覺辨識補圖片文字，
       不再叫使用者先手動辨識（wang 實機圖片報價單翻俄文被擋）。 */
    if (pg.imageDataUrl || textChars < 20) {
      const imgItems = await imageTranslateItems(pi, pg, items, dims0);
      if (imgItems.length) { items = items.concat(imgItems); imagePages++; }
    }
    if (!items.length) { noTextPages++; continue; }
    /* 格線傳入分組（#306）：表格逐格拆分、同格多行合併，
       編號與內文不黏、多行尾端不漏翻；同一份格線再給排版障礙。 */
    const grid = await pageGridLines(pg);
    const { vLines, hLines } = grid;
    let blocks = window.Core3.groupTextBlocks(items, { vLines, hLines });
    if (scope === 'selection') {
      const seg = B.selection.pageRects && B.selection.pageRects.length
        ? B.selection.pageRects.find(s => s.page === pi) : null;
      const rects = seg ? seg.rects : (B.selection.rects || []);
      const hit = blocks.filter(b => rects.some(r =>
        b.x < r.x + r.w && b.x + b.w > r.x && b.y < r.y + r.h && b.y + b.h > r.y));
      if (hit.length) blocks = hit;
      else if (rects.length) {
        const x = Math.min(...rects.map(r => r.x)), y = Math.min(...rects.map(r => r.y));
        blocks = [{ x, y, w: Math.max(...rects.map(r => r.x + r.w)) - x,
          h: Math.max(...rects.map(r => r.y + r.h)) - y,
          fontSize: Math.max(9, rects[0].h * 0.8), lineHeight: 1.3,
          text: seg ? seg.text : B.selection.text }];
      }
    }
    const dims = (B.sources[pg.src] && B.sources[pg.src].dims &&
      B.sources[pg.src].dims[pg.srcIndex]) || { w: pg.w || 612, h: pg.h || 792 };
    const pageObstacles = await pageLayoutObstacles(pi, pg, grid);
    const pageUnits = [];
    blocks.forEach((b, bi) => {
      // 清單逐項拆段：每項對應原位置/欄寬/字級/行距，不擠成一段
      const parts = Core.splitTranslateBlock ? Core.splitTranslateBlock(b) : null;
      const units = parts || [{ x: b.x, y: b.y, w: b.w, h: b.h,
        angle: b.angle || 0, coverPolys: b.coverPolys || null,
        lines: (b.lines || []).map(l => ({ x: l.x, y: l.y, w: l.w, size: l.size,
          angle: l.angle || 0, quad: l.quad || null })),
        fontSize: b.fontSize || 12, lineHeight: b.lineHeight || 1.3,
        bold: !!b.bold, italic: !!b.italic,
        text: String(b.text || '').replace(/\s*\n\s*/g, ' ').trim() }];
      units.forEach((u, ui) => {
        const text = Core.cleanTranslateText ? Core.cleanTranslateText(u.text) : String(u.text || '').trim();
        /* 依目前目標語言篩選：切換語言後重新產生預覽會重新篩選，
           不沿用上一個目標語言的判斷（選俄文時中文段落也要翻） */
        if (!Core.isTranslatable(text, targetLang)) return;
        pageUnits.push({ _blockIdx: bi,
        id: 'p' + (pi + 1) + 'b' + bi + (parts ? 's' + ui : ''),
          page: pi, x: u.x, y: u.y, w: u.w, h: u.h, lines: u.lines || null,
          angle: u.angle || 0, coverPolys: u.coverPolys || null,
          origRect: { x: u.x, y: u.y, w: u.w, h: u.h },
          pageW: dims.w, pageH: dims.h,
          fontSize: u.fontSize || 12, lineHeight: u.lineHeight || 1.3,
          bold: !!u.bold, italic: !!u.italic, text, orig: text,
          source: items.some(it => it.ocr &&
            it.transform[4] >= u.x - 2 && it.transform[4] <= u.x + u.w &&
            it.transform[5] >= u.y - 2 && it.transform[5] <= u.y + u.h + 4)
            ? 'image' : 'text' });
      });
    });
    /* 鄰近文字也是障礙：擴寬/增高不得壓到其他段落；自己不算。 */
    pageUnits.forEach(u => {
      u.obstacles = pageObstacles.concat(
        blocks.filter((o, oi) => oi !== u._blockIdx).map(o =>
        ({ x: o.x, y: o.y, w: o.w, h: o.h, kind: 'text' })),
        pageUnits.filter(o => o !== u)
        .map(o => ({ x: o.x, y: o.y, w: o.w, h: o.h, kind: 'text' })));
      segs.push(u);
    });
  }
  return { segs, noTextPages, imagePages, pageCount: pageIdxs.length };
}
function renderTrPreview() {
  const el = $('#ai-tr-preview'), run = $('#ai-tr-run');
  if (!el) return;
  if (!trItems || !trItems.length) {
    el.innerHTML = ''; if (run) run.disabled = true; return;
  }
  let html = '<div class="row" style="gap:6px">' +
    '<button id="ai-tr-all">全選</button><button id="ai-tr-none">全不選</button>' +
    '<span class="hint">共 ' + trItems.length + ' 段，譯文可直接修改</span></div>';
  let lastPage = -1;
  /* 整頁聯合排版：同頁譯文框互斥，不再每段各自擴框互相壓（炸開）。 */
  const jointPlans = Core.planTranslateLayouts
    ? Core.planTranslateLayouts(trItems.map(it => ({ ...it }))) : null;
  trItems.forEach((it, i) => {
    if (it.page !== lastPage) {
      lastPage = it.page;
      html += '<h4 style="margin:8px 0 4px">第 ' + (it.page + 1) + ' 頁</h4>';
    }
    const layout = it.translated
      ? (jointPlans ? jointPlans[i]
        : Core.planTranslateLayout
          ? Core.planTranslateLayout(it, it.translated, it.obstacles,
              { w: it.pageW, h: it.pageH }) : null) : null;
    it.layout = layout;
    const layoutNote = layout && layout.overflow
      ? '<br><span class="hint">⚠ 排版放不下：' + esc(layout.reason) +
        '，已取消勾選；縮短譯文後再勾選</span>'
      : layout && (layout.shrunk || layout.expanded)
        ? '<br><span class="hint">排版：字級 ' + layout.size +
          '，已避開圖片與線條</span>' : '';
    html += '<label class="row" style="gap:6px;align-items:flex-start">' +
      '<input type="checkbox" class="ai-tr-pick" data-i="' + i + '"' +
      (it.failed || (layout && layout.overflow) ? '' : ' checked') + '>' +
      '<span style="flex:1"><span class="hint">' + esc(it.orig) + '</span>' +
      (it.failed
        ? '<br><span class="hint">⚠ ' + esc(it.failReason || '這段沒翻好') +
          '，可手填譯文後勾選</span>'
        : '') + layoutNote + '<br>' +
      '<textarea class="ai-tr-text" data-i="' + i + '" rows="2" style="width:100%">' +
      esc(it.translated) + '</textarea></span></label>';
  });
  el.innerHTML = html;
  const setAll = (v) => document.querySelectorAll('.ai-tr-pick')
    .forEach(c => { c.checked = v; });
  $('#ai-tr-all').addEventListener('click', () => setAll(true));
  $('#ai-tr-none').addEventListener('click', () => setAll(false));
  if (run) run.disabled = false;
}
async function makeTranslatePreview() {
  if (busy || !B.needDoc()) return;
  busy = true; trCancel = false; trItems = null; renderTrPreview();
  trAbort = new AbortController();
  const docKey0 = agentDocKey;
  const cancelBtn = $('#ai-tr-cancel');
  if (cancelBtn) cancelBtn.disabled = false;
  const done = [];
  const failedSegs = [];
  let totalSegs = 0, noTextPages = 0;
  let segOrder = new Map(); // 原文順序（成功/中斷保留預覽共用）
  /* #138 心跳：串流 delta 與每秒計時都更新狀態列，模型思考/載入
     期間也看得出已等多久、收到多少字，不再無限期看似沒在動。 */
  const hb = { batchStart: 0, chars: 0, lastDeltaAt: 0, timer: null };
  const paintHeartbeat = () => {
    if (!hb.batchStart) return;
    const waited = Math.round((Date.now() - hb.batchStart) / 1000);
    const silent = Math.round((Date.now() -
      (hb.lastDeltaAt || hb.batchStart)) / 1000);
    let m = '翻譯中… ' + (done.length + failedSegs.length) + ' / ' +
      totalSegs + ' 段｜這批已等 ' + waited + ' 秒，已收到 ' +
      hb.chars + ' 字（可按取消）';
    if (silent >= 45)
      m += '；模型已 ' + silent + ' 秒沒有輸出（可能還在載入或思考太久，' +
        '或模型太大跑不動），可按取消後縮小範圍或換小一點的模型';
    trStatus(m);
  };
  try {
    const scope = $('#ai-tr-scope').value;
    /* 選單 value 為語言代碼（與其他兩處一致）；提示詞用語言名稱 */
    const langCode = $('#ai-tr-lang').value;
    const lang = window.LlmCore.languageLabel(langCode);
    trStatus('收集原文段落中…');
    const collected = await collectSegments(scope, langCode);
    const segs = collected.segs;
    noTextPages = collected.noTextPages;
    const imagePages = collected.imagePages || 0;
    if (!segs.length)
      throw new Error(Core.emptyTranslateMessage(langCode, noTextPages));
    totalSegs = segs.length;
    segOrder = new Map(segs.map((x, i) => [x.id, i]));
    /* 小模型容錯：先整批送，格式跑掉/漏段就自動拆小（半批→逐段）
       重送，成功的段落先收下；最後仍失敗的段落也進預覽（未勾選、
       標明原因）。#138 但傳輸層錯誤（逾時/連不上/HTTP 錯誤）不再
       重送拆小——舊版把 5 分鐘逾時乘上重試與拆批，放大成數小時
       無聲卡住且錯誤永遠不顯示；現在立刻停下並揭露真因。 */
    const chunks = Core.chunkSegments(segs, 2400, 12);
    trProgress(0, segs.length);
    hb.timer = setInterval(paintHeartbeat, 1000);
    /* #138 審查：已翻好的段落即時入袋（依 id 去重）。舊版等整批
       跑完才收，傳輸錯誤發生在重送/拆批途中時，這批先前已翻好的
       段落會跟著錯誤一起消失。 */
    const doneIds = new Set();
    const collectDone = (batch, got) => {
      batch.forEach(seg => {
        if (got[seg.id] && !doneIds.has(seg.id)) {
          doneIds.add(seg.id);
          done.push({ ...seg, translated: got[seg.id] });
        }
      });
    };
    async function translateBatch(batch, depth) {
      if (trCancel || !batch.length) return;
      let got = {}, pending = batch, lastErr = null, lastRejected = {};
      for (let attempt = 0; attempt < 2 && pending.length; attempt++) {
        if (trCancel) break;
        hb.batchStart = Date.now(); hb.chars = 0; hb.lastDeltaAt = 0;
        paintHeartbeat();
        const srcChars = pending.reduce((n, x) => n + x.text.length, 0);
        /* 傳輸錯誤直接往外拋（不重試、不拆批）；只有回覆格式
           問題才走下面的容錯重送。 */
        const reply = await llmReply(
          Core.buildTranslateMessages(pending, lang, { strict: attempt > 0 }), {
            signal: trAbort.signal,
            maxTokens: Math.max(1024, Math.min(8192, srcChars * 2 + 512)),
            onDelta: (d) => {
              hb.chars += d.length; hb.lastDeltaAt = Date.now();
              paintHeartbeat();
            }
          });
        try {
          const r = Core.parseTranslations(reply, pending, langCode);
          Object.assign(got, r.translations); Object.assign(lastRejected, r.rejected || {});
          collectDone(batch, got); // 先收下，之後傳輸錯誤也不遺失
          pending = pending.filter(x => r.missing.includes(x.id));
          if (pending.length && attempt === 0)
            trStatus('模型漏譯/殘留原文 ' + pending.length +
              ' 段，自動以嚴格提示重送…');
        } catch (e) {
          lastErr = e;
          if (attempt === 0 && batch.length === 1)
            trStatus('這段格式跑掉，自動再送一次…');
        }
      }
      hb.batchStart = 0;
      collectDone(batch, got);
      trProgress(Math.min(done.length + failedSegs.length, totalSegs),
        totalSegs);
      const rest = batch.filter(seg => !got[seg.id]);
      if (!rest.length || trCancel) return;
      if (rest.length > 1) {
        trStatus('有 ' + rest.length + ' 段沒翻好，自動拆小逐段重送…');
        const mid = Math.ceil(rest.length / 2);
        await translateBatch(rest.slice(0, mid), depth + 1);
        await translateBatch(rest.slice(mid), depth + 1);
      } else {
        failedSegs.push({ ...rest[0], translated: '', failed: true,
          failReason: lastRejected[rest[0].id]
            ? lastRejected[rest[0].id] + '，已自動嚴格重送仍失敗'
            : lastErr
              ? '模型回覆格式跑掉，已自動逐段重送仍失敗'
              : '模型一直漏譯這段，已自動逐段重送仍失敗' });
        trProgress(Math.min(done.length + failedSegs.length, totalSegs),
          totalSegs);
      }
    }
    for (const chunk of chunks) {
      if (trCancel) break;
      await translateBatch(chunk, 0);
    }
    done.sort((a, b) => segOrder.get(a.id) - segOrder.get(b.id));
    failedSegs.forEach(seg => done.push(seg));
    if (docKey0 !== agentDocKey) { // 翻譯期間換文件：預覽存回原文件
      const st = agentDocStates.get(docKey0) || blankAgentState();
      st.trItems = done;
      st.trStatus = '翻譯完成共 ' + done.filter(d => !d.failed).length +
        ' 段。逐段勾選、需要可改譯文，再按「執行勾選取代」。';
      agentDocStates.set(docKey0, st);
      trItems = (agentDocStates.get(agentDocKey) || blankAgentState()).trItems;
      renderTrPreview();
      return;
    }
    trItems = done;
    renderTrPreview();
    const okCount = done.filter(d => !d.failed).length;
    trStatus(trCancel
      ? '已取消翻譯；已完成 ' + okCount + ' 段可預覽套用，其餘未處理。'
      : '翻譯完成共 ' + okCount + ' 段' +
        (failedSegs.length
          ? '，另有 ' + failedSegs.length +
            ' 段模型翻不好（預覽中未勾選，可手填譯文後勾選，或換大一點的模型重跑）'
          : '') +
        (imagePages ? '（圖片頁自動 OCR／視覺辨識：' + imagePages + ' 頁）' : '') +
        (noTextPages ? '（仍未辨識出文字略過：' + noTextPages + ' 頁）' : '') +
        '。逐段勾選、需要可改譯文，再按「執行勾選取代」。');
  } catch (e) {
    /* #138 取消/逾時/傳輸錯誤：已完成的段落保留預覽，錯誤明說，
       不再整批消失或無聲重送。 */
    const aborted = trCancel ||
      (window.LlmCore && window.LlmCore.isChatAbortedError(e));
    /* 已翻段落依原文順序保留（含先前標記失敗的段落）；翻譯途中
       換了文件也要存回原文件，不能只在同一文件時才保留。 */
    const kept = done.concat(failedSegs);
    kept.sort((a, b) => (segOrder.get(a.id) ?? 0) - (segOrder.get(b.id) ?? 0));
    if (kept.length && docKey0 !== agentDocKey) {
      const st = agentDocStates.get(docKey0) || blankAgentState();
      st.trItems = kept;
      st.trStatus = '翻譯中斷，已完成 ' + done.length +
        ' 段保留在預覽，可先套用。';
      agentDocStates.set(docKey0, st);
    } else if (kept.length) {
      trItems = kept;
      renderTrPreview();
    }
    trStatus(aborted
      ? '已取消翻譯；已完成 ' + done.length + ' 段可預覽套用，其餘未處理。'
      : '翻譯停下了：' + errText(e) +
        (done.length ? '已完成 ' + done.length + ' 段保留在預覽，可先套用。' : ''));
  } finally {
    if (hb.timer) clearInterval(hb.timer);
    busy = false; trProgress(0, 0); trAbort = null;
    if (cancelBtn) cancelBtn.disabled = true;
  }
}
function overlaps(a, b) {
  const ix = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const iy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return ix > 0 && iy > 0 && ix * iy > 0.5 * Math.min(a.w * a.h, b.w * b.h);
}

/* #74 翻譯取代完成後停留原頁/原捲動：addAnn 逐段選取會開屬性面板，
   面板開關改變工作區寬度觸發 refit，頁面因此亂跳。執行前記錄，
   完成後（含 refit 延遲）還原頁碼、選取與各捲動容器位置。 */
function captureViewState() {
  const grab = sel => { const el = document.querySelector(sel);
    return el ? { left: el.scrollLeft, top: el.scrollTop } : null; };
  return { current: B.current, selectedId: B.selectedId,
    wrap: grab('#viewer-wrap'), viewer: grab('#viewer'),
    split: grab('#split-scroll'), scroll: grab('#scroll-view') };
}
function restoreViewState(v) {
  if (!v) return;
  const apply = () => {
    if (B.setCurrent) B.setCurrent(v.current);
    const input = document.querySelector('#page-input');
    if (input) input.value = v.current + 1;
    B.selectedId = v.selectedId;
    if (B.multiSel) { B.multiSel.clear();
      if (v.selectedId != null) B.multiSel.add(v.selectedId); }
    const put = (sel, pos) => { const el = document.querySelector(sel);
      if (el && pos) { el.scrollLeft = pos.left; el.scrollTop = pos.top; } };
    put('#viewer-wrap', v.wrap); put('#viewer', v.viewer);
    put('#split-scroll', v.split); put('#scroll-view', v.scroll);
    if (window.ScrollView && window.ScrollView.refreshAnns)
      window.ScrollView.refreshAnns();
    B.drawOverlay(); B.updateProps();
  };
  apply();
  requestAnimationFrame(() => requestAnimationFrame(apply));
  setTimeout(apply, 180); // refit timer(60ms) 之後再還原一次
}

async function runTranslateReplace() {
  if (busy || !trItems || !B.needDoc()) return;
  const picks = [...document.querySelectorAll('.ai-tr-pick')]
    .filter(c => c.checked).map(c => {
      const i = Number(c.dataset.i);
      const ta = document.querySelector('.ai-tr-text[data-i="' + i + '"]');
      return { ...trItems[i], translated: Core.cleanTranslateText(ta ? ta.value : trItems[i].translated) };
    });
  if (!picks.length) { trStatus('沒有勾選任何段落'); return; }
  if (picks.some(p => !p.translated)) { trStatus('有勾選段落的譯文是空的，請填寫或取消勾選'); return; }
  /* #193 執行前再驗殘留：預覽手改/舊預覽若仍含中文（目標非中文/
     非日文），不執行、不計入已取代，請改好或取消勾選那幾段。 */
  const runLang = ($('#ai-tr-lang') || {}).value || '';
  const residual = picks.filter(p =>
    !Core.validateTranslation(p.orig || '', p.translated, runLang).ok &&
    /殘留/.test(Core.validateTranslation(p.orig || '', p.translated, runLang).reason));
  if (residual.length) {
    trStatus('有 ' + residual.length + ' 段譯文仍殘留中文（例如「' +
      residual[0].translated.slice(0, 40) +
      '」），未執行取代。請在預覽改掉中文或取消勾選那幾段，再按執行。');
    return;
  }
  if (Core.planTranslateLayouts) {
    const plans = Core.planTranslateLayouts(picks.map(p => ({ ...p })));
    picks.forEach((p, i) => { p.layout = plans[i]; });
  } else picks.forEach(p => {
    p.layout = Core.planTranslateLayout
      ? Core.planTranslateLayout(p, p.translated, p.obstacles,
          { w: p.pageW, h: p.pageH }) : null;
  });
  const overflowPicks = picks.filter(p => p.layout && p.layout.overflow);
  const applyPicks = picks.filter(p => !(p.layout && p.layout.overflow));
  if (!applyPicks.length) {
    trStatus('勾選的 ' + overflowPicks.length +
      ' 段排版都放不下，未執行取代，避免壓到圖片或線條。請縮短譯文後再執行。');
    return;
  }
  busy = true;
  const viewBefore = captureViewState();
  const before = B.snapshotState();
  B.pushHistory(); // 整批一次 undo
  try {
    const byPage = {};
    applyPicks.forEach(p => { (byPage[p.page] = byPage[p.page] || []).push(p); });
    Object.keys(byPage).forEach(pi => {
      const pg = B.pages[Number(pi)];
      // 同位置舊的編輯區塊先移除，避免新舊譯文疊在一起
      pg.anns = (pg.anns || []).filter(a =>
        !(a.type === 'textblock' && byPage[pi].some(p => overlaps(a, p))));
    });
    // 底色保留（wang 截圖：警告框淺橘底被譯文白底蓋掉、表格線被遮）：
    // 取樣原文區塊底色，畫面以取樣色遮舊字；存檔真刪除成功後不畫底色矩形，
    // 原警告框/表格底色與框線原樣保留。eraseRect 緊貼文字，不外擴蓋框線。
    const bgByPage = {};
    for (const pi of Object.keys(byPage)) {
      try {
        const { canvas } = await B.renderPageToCanvas(B.pages[Number(pi)], 1);
        bgByPage[pi] = canvas;
      } catch (e) { bgByPage[pi] = null; }
    }
    const sampleBg = (p) => {
      const pg0 = B.pages[p.page] || {};
      const canvas = bgByPage[p.page];
      if (!canvas) return '#ffffff'; // 取不到底色也要遮原文，不可透明放任重疊
      const ctx = canvas.getContext('2d');
      const H = canvas.height;
      const counts = new Map();
      const orc = p.origRect || p;
      /* CropBox 原點：renderPageToCanvas 是裁切後畫布，取樣座標先扣原點 */
      const dimsBg = (B.sources[pg0.src] && B.sources[pg0.src].dims &&
        B.sources[pg0.src].dims[pg0.srcIndex]) || {};
      const oxBg = dimsBg.ox || 0, oyBg = dimsBg.oy || 0;
      /* 斜向標籤：只取 quad 多邊形內的像素當底色。舊版取軸對齊 bbox，
         斜缸標籤 bbox 多半是白底格線，遮蓋變白條壓在青色缸上。 */
      const polys = (p.coverPolys && p.coverPolys.length &&
        Math.abs(p.angle || 0) > 3) ? p.coverPolys : null;
      let bx0 = orc.x, bx1 = orc.x + orc.w, by0 = orc.y, by1 = orc.y + orc.h;
      if (polys) {
        const qx = polys.flatMap(q => q.map(pt => pt[0]));
        const qy = polys.flatMap(q => q.map(pt => pt[1]));
        bx0 = Math.min(...qx); bx1 = Math.max(...qx);
        by0 = Math.min(...qy); by1 = Math.max(...qy);
      }
      const inPolys = (px, py) => !polys || polys.some(poly => {
        let inside = false;
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
          const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
          if ((yi > py) !== (yj > py) &&
              px < (xj - xi) * (py - yi) / (yj - yi) + xi) inside = !inside;
        }
        return inside;
      });
      /* 取樣框內縮（#306）：緊貼藍底標題列/黑框全框取樣會把相鄰
         藍條/格線算成眾數；內縮 1-2px 避開邊界（框太小時不縮）。 */
      const inset = Math.max(0,
        Math.min(2, Math.floor(orc.w / 6), Math.floor(orc.h / 6)));
      const x0 = Math.max(0, Math.floor(bx0 - oxBg) + inset), x1 = Math.min(canvas.width - 1, Math.ceil(bx1 - oxBg) - inset);
      const y0 = Math.max(0, Math.floor(H - (by1 - oyBg)) + inset), y1 = Math.min(H - 1, Math.ceil(H - (by0 - oyBg)) - inset);
      if (x1 <= x0 || y1 <= y0) return '#ffffff';
      let data;
      try { data = ctx.getImageData(x0, y0, x1 - x0 + 1, y1 - y0 + 1).data; }
      catch (e) { return '#ffffff'; }
      const W = x1 - x0 + 1;
      for (let yy = 0; yy <= y1 - y0; yy += 2) for (let xx = 0; xx < W; xx += 2) {
        if (!inPolys(x0 + xx + oxBg, oyBg + (H - (y0 + yy)))) continue;
        const i = (yy * W + xx) * 4;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        if (r < 40 && g < 40 && b < 40) continue; // 文字筆畫不算底色
        const key = [r, g, b].map(v => Math.round(v / 8) * 8).join(',');
        counts.set(key, (counts.get(key) || 0) + 1);
      }
      let best = null, bestN = 0;
      counts.forEach((n, key) => { if (n > bestN) { bestN = n; best = key; } });
      if (!best) return '#ffffff';
      const [r, g, b] = best.split(',').map(Number);
      if (r > 248 && g > 248 && b > 248) return '#ffffff'; // 白底逐行緊貼遮舊字，存檔真刪除後不畫
      return '#' + [r, g, b].map(v => Math.min(255, v).toString(16).padStart(2, '0')).join('');
    };
    applyPicks.forEach(p => {
      const plan = p.layout || { x: p.x, y: p.y, w: p.w, h: p.h,
        size: Core.fitFontSize(p.fontSize, p.translated, p.w, p.h, p.lineHeight),
        lineHeight: p.lineHeight || 1.3 };
      const orc = p.origRect || p;
      /* 深底自動反白字（#306）：藍底白字標題列譯文寫死黑字會變
         藍底黑字看不清；依取樣底色亮度決定字色。 */
      const bg = sampleBg(p);
      const bgRgb = /^#([0-9a-f]{6})$/i.test(bg)
        ? [0, 2, 4].map(i => parseInt(bg.slice(1 + i, 3 + i), 16))
        : [255, 255, 255];
      const lum = 0.299 * bgRgb[0] + 0.587 * bgRgb[1] + 0.114 * bgRgb[2];
      B.addAnnNoHistory({ type: 'textblock',
        x: plan.x, y: plan.y, w: plan.w, h: plan.h,
        text: (plan.lines && plan.lines.length) ? plan.lines.join('\n') : p.translated,
        size: plan.size,
        color: lum < 140 ? '#ffffff' : '#000000',
        align: 'left', lineHeight: plan.lineHeight,
        lineSpacing: plan.lineHeight,
        /* #151 譯文不繼承斜體：中文無斜體字面，存檔以剪切矩陣模擬
           會讓字形歪斜（畫面正常、重開才歪）；粗體維持層級感。 */
        bold: !!p.bold || (p.fontSize || 0) >= 15, italic: false,
        fontFamily: 'sans', cover: true,
        bg, preserveBackground: p.source !== 'image',
        coverPolys: (p.coverPolys && p.coverPolys.length) ? p.coverPolys : null,
        origAngle: p.angle || 0,
        imageSource: p.source === 'image',
        /* 白底貼合文字：逐行緊貼遮蓋，不用整塊框（遮分隔線/表格線/框線） */
        coverRects: p.source === 'image'
          ? [{ x: orc.x - 1, y: orc.y - 1, w: orc.w + 2, h: orc.h + 2 }]
          : (p.lines && p.lines.length)
          ? p.lines.map(l => {
              const cx = Math.max(orc.x, l.x);
              const cy = Math.max(orc.y, l.y - (l.size || p.fontSize) * 0.22);
              return { x: cx, y: cy,
                w: Math.max(0, Math.min(orc.x + orc.w, l.x + l.w) - cx),
                h: Math.max(0, Math.min(orc.y + orc.h,
                  l.y + (l.size || p.fontSize)) - cy) };
            }).filter(r => r.w > 0 && r.h > 0)
          : null,
        eraseRect: { x: orc.x, y: orc.y, w: orc.w, h: orc.h },
        origText: p.orig, translatedByAgent: true }, p.page);
    });
    B.drawOverlay(); B.buildAnnotList();
    trStatus('已取代 ' + applyPicks.length + ' 段。存檔時舊英文真移除；' +
      '不滿意按一次 Ctrl+Z 整批復原。' +
      (overflowPicks.length
        ? '另有 ' + overflowPicks.length +
          ' 段排版放不下已跳過（保留在預覽，未壓到圖片或線條），縮短譯文後可再執行。'
        : ''));
    logTranslate('✓ 翻譯取代 ' + applyPicks.length + ' 段（第 ' +
      [...new Set(applyPicks.map(p => p.page + 1))].join('、') + ' 頁）' +
      (overflowPicks.length ? '；排版放不下跳過 ' + overflowPicks.length + ' 段' : ''));
    trItems = overflowPicks.length ? overflowPicks : null; renderTrPreview();
    restoreViewState(viewBefore); // #74 停留原頁/原捲動
  } catch (e) {
    B.restoreState(before);
    restoreViewState(viewBefore);
    trStatus('取代失敗，已整批回復：' + errText(e));
  } finally { busy = false; }
}

if (host) {
  loadAgentDocState(B.activeDocId, B.activeDocName);
  $('#ai-agent-plan').addEventListener('click', makePlan);
  $('#ai-agent-run').addEventListener('click', runPlan);
  $('#ai-tr-scope').addEventListener('change', (e) => {
    $('#ai-tr-range').hidden = e.target.value !== 'range';
  });
  $('#ai-tr-lang').addEventListener('change', (e) => {
    /* 切換目標語言：舊預覽是依上一個語言篩選/翻譯的，先清掉，
       重新產生時依新語言重新篩選段落，避免套用到舊語言譯文。 */
    if (trItems && trItems.length) {
      trItems = null; renderTrPreview();
      trStatus('已切換譯成' +
        window.LlmCore.languageLabel(e.target.value) +
        '，請重新按「產生翻譯預覽」（段落會依新語言重新篩選）。');
    }
  });
  $('#ai-tr-plan').addEventListener('click', makeTranslatePreview);
  $('#ai-tr-run').addEventListener('click', runTranslateReplace);
  $('#ai-tr-cancel').addEventListener('click', () => {
    trCancel = true;
    if (trAbort) trAbort.abort(); // #138 真中止，不等這批翻完
    trStatus('取消中…正在中止模型請求。');
  });
}
Object.assign(B.actions, {
  aiAgent: () => {
    window.V10UI.openAiPane();
    if (window.V10UI.showAiTab) window.V10UI.showAiTab('agent');
    const input = $('#ai-agent-input');
    if (input) { input.scrollIntoView(); input.focus(); }
  }
});
async function translateWholeDocReplace() {
  if (busy || !B.needDoc()) return;
  if (window.V10UI && window.V10UI.openAiPane) window.V10UI.openAiPane();
  if (window.V10UI && window.V10UI.showAiTab) window.V10UI.showAiTab('translate');
  const scopeEl = $('#ai-tr-scope'); if (scopeEl) scopeEl.value = 'doc';
  const rangeEl = $('#ai-tr-range'); if (rangeEl) rangeEl.hidden = true;
  trStatus('翻譯整份文件並取代原文中…');
  await makeTranslatePreview();
  if (!trItems || !trItems.some(d => !d.failed)) return;
  document.querySelectorAll('.ai-tr-pick').forEach((c,i)=>{ c.checked = !trItems[i].failed; });
  await runTranslateReplace();
}
window.AgentUI = { makePlan, runPlan, execAction, makeTranslatePreview,
  runTranslateReplace, translateWholeDocReplace, collectSegments, parseRangeInput,
  pageGridLines, pageLayoutObstacles,
  get trItems() { return trItems; },
  get plan() { return plan; }, setPlan: (p) => { plan = p; renderPreview(); },
  get docKey() { return agentDocKey; },
  get docStates() { return agentDocStates; } };
