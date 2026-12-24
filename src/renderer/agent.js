/* #55 AI Agent 操作 PDF（第一期）：下指令 → 模型產生 JSON 計畫 →
   白名單驗證（agent-core.js）→ 預覽逐項勾選 → 整批執行。
   整批只 pushHistory 一次（一次 Ctrl+Z 全復原）；任一項失敗 rollback。
   動作：唯讀查詢、搜尋、跳頁、便箋/文字註解、螢光標記、書籤。 */
const B = window.AppBridge;
const Core = window.AgentCore;
const $ = (s) => document.querySelector(s);
const esc = (s) => B.esc(s);

const host = $('#ai-pane-body');
let plan = null; // {summary, actions}
let busy = false;
if (host) {
  const box = document.createElement('div');
  box.id = 'ai-agent-box';
  box.innerHTML =
    '<hr><h3 style="margin:8px 0">AI Agent 操作 PDF</h3>' +
    '<p class="hint">用一句話叫 AI 操作文件：它先產生動作清單給你預覽勾選，' +
    '確認後才執行；整批可用一次 Ctrl+Z 復原。' +
    '例：「把提到『保固』的地方螢光標記，並在第 3 頁加書籤『保固條款』」、' +
    '「搜尋 Skydio 並跳到第一處」、「在第 1 頁加便箋：待確認金額」。</p>' +
    '<textarea id="ai-agent-input" rows="3" style="width:100%" ' +
    'placeholder="輸入指令，例如：把『警告』螢光標記，每章加書籤"></textarea>' +
    '<div class="row" style="flex-wrap:wrap;gap:6px">' +
    '<button id="ai-agent-plan">產生動作清單</button>' +
    '<button id="ai-agent-run" disabled>執行勾選項目</button></div>' +
    '<div id="ai-agent-preview"></div>' +
    '<p class="hint" id="ai-agent-status"></p>' +
    '<div id="ai-agent-log" style="white-space:pre-wrap"></div>';
  host.appendChild(box);
}
function setStatus(m) { const el = $('#ai-agent-status'); if (el) el.textContent = m || ''; }
function log(m) {
  const el = $('#ai-agent-log');
  if (el) el.textContent += (el.textContent ? '\n' : '') + m;
}
async function llmReply(messages) {
  const cfg = window.V10UI.llmConfig();
  const invalid = window.LlmCore.validateConfig(cfg);
  if (invalid) throw new Error(invalid);
  const r = await window.api.llmChat({
    id: 'agent-' + Date.now(),
    config: {
      llmEngine: cfg.engine, llmApiBaseUrl: cfg.apiBaseUrl,
      llmApiKey: cfg.apiKey, llmApiModel: cfg.apiModel,
      llmOllamaUrl: cfg.ollamaUrl, llmOllamaModel: cfg.ollamaModel,
      llmLlamaUrl: cfg.llamaUrl, llmLlamaModel: cfg.llamaModel,
      llmTargetLang: cfg.targetLang, llmChunkChars: cfg.chunkChars,
      llmStream: false
    },
    messages
  });
  return r.text || '';
}
async function makePlan() {
  if (busy || !B.needDoc()) return;
  const instruction = $('#ai-agent-input').value.trim();
  if (!instruction) { setStatus('先輸入指令'); return; }
  busy = true; plan = null; renderPreview();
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
        lastErr = [e.message];
        messages = Core.repairMessages(messages, reply, lastErr);
        setStatus('回覆不是有效 JSON，自動要求模型修正（' + (attempt + 1) + '/2）…');
      }
    }
    if (!plan) throw new Error('計畫驗證失敗：' + (lastErr || []).join('；'));
    renderPreview();
    setStatus('共 ' + plan.actions.length + ' 項動作，勾選要執行的再按「執行勾選項目」。');
  } catch (e) {
    setStatus('產生清單失敗：' + e.message);
  } finally { busy = false; }
}
function renderPreview() {
  const el = $('#ai-agent-preview');
  const run = $('#ai-agent-run');
  if (!el) return;
  if (!plan) { el.innerHTML = ''; if (run) run.disabled = true; return; }
  el.innerHTML = (plan.summary
      ? '<p class="hint">' + esc(plan.summary) + '</p>' : '') +
    plan.actions.map((a, i) =>
      '<label class="row" style="gap:6px;align-items:flex-start">' +
      '<input type="checkbox" class="ai-agent-pick" data-i="' + i + '" checked>' +
      '<span>' + esc(Core.describeAction(a)) +
      (Core.ACTIONS[a.action].mutating ? '' : '（唯讀）') + '</span></label>'
    ).join('');
  if (run) run.disabled = false;
}
/* ---- 執行器 ---- */
async function findHits(query, pageIdx) {
  const hits = [];
  const from = pageIdx == null ? 0 : pageIdx;
  const to = pageIdx == null ? B.pages.length - 1 : pageIdx;
  for (let i = from; i <= to; i++) {
    const pg = B.pages[i];
    if (!pg || pg.blank || pg.imageDataUrl) continue;
    const { text, items } = await B.pageText(pg);
    let at = 0;
    for (;;) {
      const idx = text.toLowerCase().indexOf(query.toLowerCase(), at);
      if (idx < 0) break;
      const its = items.filter(it => it.end > idx && it.start < idx + query.length);
      if (its.length) hits.push({ page: i, items: its });
      at = idx + Math.max(1, query.length);
      if (hits.length >= 300) return hits;
    }
  }
  return hits;
}
function itemRect(it) {
  const h = it.height || Math.abs(it.transform[3]) || 10;
  return { x: it.transform[4], y: it.transform[5] - h * 0.2, w: it.width, h: h * 1.2 };
}
async function execAction(a) {
  switch (a.action) {
    case 'query': {
      const i = a.page ? a.page - 1 : B.current;
      const { text } = await B.pageText(B.pages[i]);
      return '第 ' + (i + 1) + ' 頁內容節錄：' +
        (text.trim().slice(0, 300) || '（無文字層）');
    }
    case 'search': {
      const hits = await findHits(a.query, null);
      if (!hits.length) return '搜尋「' + a.query + '」：找不到';
      await B.goPage(hits[0].page);
      const si = $('#search-input'); if (si) si.value = a.query;
      return '搜尋「' + a.query + '」：共 ' + hits.length +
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
      B.addAnnNoHistory({ type: 'text', text: a.text,
        x: a.x == null ? 48 : a.x, y: a.y == null ? 700 : a.y,
        w: 320, size: 12, color: a.color || '#d32f2f' }, a.page - 1);
      return '第 ' + a.page + ' 頁已加文字註解';
    case 'add_highlight': {
      const hits = await findHits(a.query, a.page ? a.page - 1 : null);
      if (!hits.length)
        throw new Error('找不到「' + a.query + '」，無法螢光標記');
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
      return '已螢光標記「' + a.query + '」共 ' + hits.length + ' 處';
    }
    case 'add_bookmark': {
      B.extras.bookmarks = B.extras.bookmarks || [];
      B.extras.bookmarks.push({ title: a.title, page: a.page - 1,
        depth: a.depth || 0 });
      B.extras.bookmarks.sort((x, y) => x.page - y.page);
      B.renderOutline();
      return '已加書籤「' + a.title + '」（第 ' + a.page + ' 頁）';
    }
    default:
      throw new Error('未知動作：' + a.action);
  }
}
async function runPlan() {
  if (busy || !plan || !B.needDoc()) return;
  const picks = [...document.querySelectorAll('.ai-agent-pick')]
    .filter(c => c.checked).map(c => plan.actions[Number(c.dataset.i)]);
  if (!picks.length) { setStatus('沒有勾選任何項目'); return; }
  busy = true;
  const mutating = picks.some(a => Core.ACTIONS[a.action].mutating);
  const before = mutating ? B.snapshotState() : null;
  if (mutating) B.pushHistory(); // 整批一次 undo
  try {
    for (const a of picks) log('✓ ' + await execAction(a));
    B.drawOverlay(); B.buildAnnotList();
    setStatus('完成 ' + picks.length + ' 項' +
      (mutating ? '；不滿意按一次 Ctrl+Z 整批復原。' : '。'));
    plan = null; renderPreview();
  } catch (e) {
    if (before) B.restoreState(before); // 失敗 rollback，不留半套
    log('✗ 執行失敗，已整批回復：' + e.message);
    setStatus('執行失敗，已回復到執行前狀態：' + e.message);
  } finally { busy = false; }
}
if (host) {
  $('#ai-agent-plan').addEventListener('click', makePlan);
  $('#ai-agent-run').addEventListener('click', runPlan);
}
Object.assign(B.actions, {
  aiAgent: () => {
    window.V10UI.openAiPane();
    const input = $('#ai-agent-input');
    if (input) { input.scrollIntoView(); input.focus(); }
  }
});
window.AgentUI = { makePlan, runPlan, execAction,
  get plan() { return plan; }, setPlan: (p) => { plan = p; renderPreview(); } };
