/* 繁中 PDF 編輯器 v11 介面層：本機模型管理面板。
   「模型管理」入口在偏好設定「AI / LLM」分類（#38：不放 AI 對話面板，
   面板只保留推論狀態顯示），開啟面板可：
     - 推薦清單一鍵下載（Qwen2.5 等 GGUF Q4_K_M）
     - 搜尋 HuggingFace GGUF 模型、選檔案下載（進度/速度/取消/續傳）
     - 已下載模型以 llama-server 啟動，或 Ollama pull/run
     - 啟動後自動把 LLM 偏好設定切到本機端點，總結/翻譯直接可用
   後端：Electron 走主程序 IPC、Tauri 走 Rust commands，
   window.api 介面相同（preload.js / bridge.js）。
   偏好設定鍵：modelDir（模型資料夾）、hfToken（只存本機）、
   llamaServerPath、llamaPort。 */
const B = window.AppBridge;
const $ = (s, root) => (root || document).querySelector(s);
const esc = (s) => B.esc(String(s == null ? '' : s));

function prefs() {
  B.store.prefs = B.store.prefs || {};
  return B.store.prefs;
}
async function savePrefs() {
  await window.api.storeSet({ prefs: prefs() });
}
function fmtBytes(n) {
  if (n === null || n === undefined || !isFinite(n)) return '未知大小';
  if (n < 1024) return n + ' B';
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return (v >= 100 ? v.toFixed(0) : v.toFixed(1)) + ' ' + units[i];
}
function fmtNum(n) { return (Number(n) || 0).toLocaleString('zh-TW'); }
function apiReady() {
  return window.api && window.api.hfSearch && window.api.modelDownload;
}

/* ---------- 入口：AI 設定（偏好 AI / LLM 分類）；對話面板只留狀態 ---------- */
let panel = null;
let recommended = [];
let localModels = [];
let effectiveDir = '';
let currentRepo = null; /* {id, license, gated, files} */
let activeId = null;    /* 進行中的下載/pull id（取消用） */
let busy = false;
let runningInf = null; /* {kind,model,port} 啟停狀態機 */
let detectedGpus = [];
function deviceLabel() {
  const mode = prefs().aiDeviceMode || 'auto';
  if (mode === 'cpu') return 'CPU';
  if (!detectedGpus.length) return 'CPU（未偵測到 GPU）';
  const idx = Math.min(prefs().aiGpuIndex || 0, detectedGpus.length - 1);
  return 'GPU：' + detectedGpus[idx].name;
}
function renderGpus(status) {
  detectedGpus = (status && status.gpus) || [];
  const sel = panel && $('#mm-gpu-select', panel);
  const hint = panel && $('#mm-gpu-hint', panel);
  if (!sel) return;
  sel.innerHTML = detectedGpus.length
    ? detectedGpus.map((g, i) => '<option value="' + i + '">' + esc(g.name) +
        (g.vramBytes ? '（VRAM 約 ' + fmtBytes(g.vramBytes) + '）' : '') + '</option>').join('')
    : '<option value="0">（未偵測到 GPU）</option>';
  sel.value = String(Math.min(prefs().aiGpuIndex || 0,
    Math.max(0, detectedGpus.length - 1)));
  sel.disabled = !detectedGpus.length;
  const rt = (status && status.llamaRuntime) || {};
  const hasGpuRuntime = !!(rt.bundledHasGpu || (rt.vulkan && rt.vulkan.installed));
  if (hint) hint.textContent = detectedGpus.length
    ? '偵測到 ' + detectedGpus.length + ' 顆 GPU，預設自動用 GPU（' +
      deviceLabel() + '）。' + (hasGpuRuntime
        ? 'GPU 版 llama-server 已就緒。'
        : '內建 llama-server 是 CPU 版；按啟動時會先下載 GPU 版（Vulkan，約 30 MB），或先按下方按鈕下載。')
    : '未偵測到 GPU，將用 CPU 執行（較慢）。若有顯卡，請確認驅動已安裝後按「重新整理狀態」。';
  const vb = panel && $('#mm-runtime-vulkan', panel);
  if (vb) vb.textContent = hasGpuRuntime
    ? 'GPU 版 llama-server 已下載（Vulkan）'
    : '下載 GPU 版 llama-server（Vulkan，約 30 MB）';
}

function injectPaneStatus() {
  const body = $('#ai-pane-body');
  if (!body) return false;
  if (!$('#mm-pane-status')) {
    const hint = document.createElement('p');
    hint.className = 'hint';
    hint.id = 'mm-pane-status';
    body.appendChild(hint);
  }
  return true;
}
if (!injectPaneStatus()) {
  const timer = setInterval(() => { if (injectPaneStatus()) clearInterval(timer); }, 300);
  setTimeout(() => clearInterval(timer), 10000);
}

/* 偏好設定對話框每次開啟重建 DOM，用 MutationObserver 把入口注入
   「AI / LLM」分類頁。點按鈕先儲存偏好（等同按儲存）再開模型管理，
   避免模型面板與偏好 modal 疊層、確認框排隊。 */
function injectSettingsButton() {
  const page = document.querySelector('.v8-pref-page[data-page="ai"]');
  if (!page || $('#mm-open-btn', page)) return;
  const row = document.createElement('div');
  row.className = 'row';
  row.innerHTML =
    '<label>本機模型</label>' +
    '<button type="button" id="mm-open-btn" ' +
    'title="搜尋/下載本機 GGUF 模型並啟動推論（llama-server / Ollama）">' +
    '模型管理（本機模型下載/啟動）</button>';
  const hint = document.createElement('p');
  hint.className = 'hint';
  hint.textContent = '下載/啟動本機模型、查看推論狀態都在模型管理；' +
    '開啟前會先儲存目前偏好設定。';
  page.appendChild(row);
  page.appendChild(hint);
  $('#mm-open-btn', page).addEventListener('click', () => {
    const ok = $('#modal-ok');
    if (ok && !$('#modal-back').hidden) ok.click();
    setTimeout(openPanel, 60);
  });
}
new MutationObserver(injectSettingsButton)
  .observe(document.body, { childList: true, subtree: true });
injectSettingsButton();

/* ---------- 面板 ---------- */
function buildPanel() {
  if (panel) return panel;
  const back = document.createElement('div');
  back.id = 'mm-back';
  back.hidden = true;
  back.innerHTML =
    '<div id="mm-panel" role="dialog" aria-label="本機模型管理">' +
    '<div class="mm-head"><h3>本機模型管理</h3>' +
    '<button id="mm-close">關閉</button></div>' +
    '<p class="hint">從 HuggingFace 下載 GGUF 模型到本機，以 llama-server（llama.cpp）' +
    '或 Ollama 啟動推論；文件內容只在本機處理。搜尋/下載只在你按下按鈕時連網。</p>' +

    '<h4>目前狀態</h4>' +
    '<div id="mm-status" class="mm-box">尚未查詢…</div>' +
    '<div class="row"><button id="mm-refresh">重新整理狀態</button>' +
    '<button id="mm-stop" disabled>停止推論</button></div>' +

    '<h4>AI 執行裝置（CPU / GPU）</h4>' +
    '<div class="row"><label>執行裝置</label>' +
    '<select id="mm-device-mode">' +
    '<option value="auto">自動（有 GPU 用 GPU）</option>' +
    '<option value="gpu">GPU</option>' +
    '<option value="cpu">CPU</option></select>' +
    '<label>GPU</label><select id="mm-gpu-select"></select>' +
    '<label>GPU layers</label>' +
    '<input id="mm-gpu-layers" type="number" min="0" max="999" style="width:80px" ' +
    'title="999=全部層放 GPU（最快）；VRAM 不足時調小"></div>' +
    '<p class="hint" id="mm-gpu-hint">偵測 GPU 中…</p>' +
    '<div class="row"><button id="mm-runtime-vulkan">' +
    '下載 GPU 版 llama-server（Vulkan，約 30 MB）</button></div>' +

    '<h4>已下載模型（啟動/停止）</h4>' +
    '<div id="mm-local" class="mm-box">載入中…</div>' +
    '<details><summary><b>搜尋下載新模型</b>（推薦 / HuggingFace）</summary>' +
    '<h4>推薦模型（一鍵下載）</h4>' +
    '<div id="mm-recommended" class="mm-box">載入中…</div>' +

    '<h4>搜尋 HuggingFace GGUF 模型</h4>' +
    '<div class="row"><input id="mm-search" type="text" placeholder="例如 qwen2.5、llama、phi（留空看熱門）">' +
    '<select id="mm-sort">' +
    '<option value="downloads">依下載量</option>' +
    '<option value="likes">依讚數</option>' +
    '<option value="lastModified">依最近更新</option></select>' +
    '<button id="mm-search-btn">搜尋</button></div>' +
    '<div id="mm-results" class="mm-box mm-scroll">尚未搜尋。</div>' +
    '<div id="mm-files"></div>' +

    '<div id="mm-progress-wrap" hidden>' +
    '<h4>下載進度</h4>' +
    '<div class="mm-progress"><div id="mm-progress-fill"></div></div>' +
    '<div class="row"><span id="mm-progress-text" class="hint"></span>' +
    '<button id="mm-cancel">取消</button></div></div>' +

    '</details>' +
    '<details><summary><b>進階設定</b>（Ollama / 路徑 / token / port）</summary>' +
    '<h4>Ollama 模型</h4>' +
    '<div class="row"><label>Ollama 模型名</label>' +
    '<input id="mm-ollama-model" type="text" placeholder="例如 qwen2.5:7b">' +
    '<button id="mm-ollama-start">pull / 啟動</button></div>' +
    '<p class="hint" id="mm-ollama-hint"></p>' +

    '<h4>路徑與連線</h4>' +
    '<div class="row"><label>模型資料夾</label>' +
    '<span id="mm-dir" class="mm-path"></span>' +
    '<button id="mm-dir-change">更改…</button>' +
    '<button id="mm-dir-default">用預設</button></div>' +
    '<div class="row"><label>HF token</label>' +
    '<input id="mm-token" type="password" placeholder="gated 模型才需要（只存本機）">' +
    '<button id="mm-token-save">儲存</button></div>' +
    '<p class="hint">gated 模型需先在 HuggingFace 模型頁同意授權，再填 token' +
    '（網站 Settings → Access Tokens 建立）。token 只存本機設定檔。</p>' +
    '<div class="row"><label>llama-server</label>' +
    '<input id="mm-server-path" type="text" placeholder="留空自動偵測 PATH">' +
    '<button id="mm-server-pick">選擇…</button>' +
    '<button id="mm-server-save">儲存</button></div>' +
    '<div class="row"><label>llama port</label>' +
    '<input id="mm-port" type="number" min="1024" max="65535" style="width:90px">' +
    '<button id="mm-port-save">儲存</button></div>' +
    '<div class="row"><button id="mm-runtime-install">一鍵下載 llama-server（約 27 MB）</button></div>' +
    '<p class="hint" id="mm-runtime-hint">還沒有 llama-server 也沒關係：按上面按鈕，' +
    '程式會從 llama.cpp 官方 GitHub Releases（ggml-org/llama.cpp，MIT 授權）下載固定版本 ' +
    'Windows CPU x64 包、驗證 SHA-256 後自動設定路徑，下載完就能按模型的「啟動」。' +
    '也可以手動指定路徑，或改用 Ollama（https://ollama.com）。</p>' +
    '</details>' +
    '<p class="hint" id="mm-msg"></p>' +
    '</div>';
  document.body.appendChild(back);
  panel = back;

  $('#mm-close', back).addEventListener('click', () => { back.hidden = true; });
  back.addEventListener('click', (e) => { if (e.target === back) back.hidden = true; });
  $('#mm-refresh', back).addEventListener('click', refreshAll);
  $('#mm-stop', back).addEventListener('click', stopInference);
  $('#mm-search-btn', back).addEventListener('click', doSearch);
  $('#mm-search', back).addEventListener('keydown', (e) => {
    if (e.key === 'Enter') doSearch();
  });
  $('#mm-cancel', back).addEventListener('click', async () => {
    if (activeId) {
      msg('取消中…');
      try { await window.api.modelCancel(activeId); } catch (e) { /* ignore */ }
    }
  });
  $('#mm-ollama-start', back).addEventListener('click', startOllama);
  $('#mm-runtime-vulkan', back).addEventListener('click', () => installRuntime(true, 'vulkan'));
  const saveDevice = async () => {
    prefs().aiDeviceMode = $('#mm-device-mode', back).value;
    prefs().aiGpuIndex = parseInt($('#mm-gpu-select', back).value, 10) || 0;
    const layers = parseInt($('#mm-gpu-layers', back).value, 10);
    prefs().aiGpuLayers = (layers >= 0 && layers <= 999) ? layers : 999;
    await savePrefs();
    msg('執行裝置已設定（下次啟動模型生效）：' + deviceLabel());
  };
  ['#mm-device-mode', '#mm-gpu-select', '#mm-gpu-layers'].forEach(sel =>
    $(sel, back).addEventListener('change', saveDevice));
  $('#mm-runtime-install', back).addEventListener('click', () => installRuntime(true));
  $('#mm-dir-change', back).addEventListener('click', async () => {
    const dir = await window.api.chooseFolder('選擇模型資料夾');
    if (!dir) return;
    prefs().modelDir = dir;
    await savePrefs();
    await refreshLocal();
    msg('模型資料夾已改為：' + dir);
  });
  $('#mm-dir-default', back).addEventListener('click', async () => {
    delete prefs().modelDir;
    await savePrefs();
    await refreshLocal();
    msg('模型資料夾已回復預設（app data/models）。');
  });
  $('#mm-token-save', back).addEventListener('click', async () => {
    prefs().hfToken = $('#mm-token', back).value.trim();
    await savePrefs();
    msg(prefs().hfToken ? 'HF token 已儲存（只存本機）。' : 'HF token 已清除。');
  });
  $('#mm-server-pick', back).addEventListener('click', async () => {
    const files = await window.api.openFiles({
      title: '選擇 llama-server 執行檔',
      filters: [{ name: '所有檔案', extensions: ['*'] }]
    });
    if (files && files[0]) $('#mm-server-path', back).value = files[0].path;
  });
  $('#mm-server-save', back).addEventListener('click', async () => {
    prefs().llamaServerPath = $('#mm-server-path', back).value.trim();
    await savePrefs();
    await refreshStatus();
    msg('llama-server 路徑已儲存。');
  });
  $('#mm-port-save', back).addEventListener('click', async () => {
    const port = parseInt($('#mm-port', back).value, 10);
    prefs().llamaPort = (port >= 1024 && port <= 65535) ? port : 8080;
    await savePrefs();
    msg('llama port 已設為 ' + prefs().llamaPort + '（下次啟動生效）。');
  });

  if (window.api && window.api.onModelDownloadProgress) {
    window.api.onModelDownloadProgress(onProgress);
  }
  return panel;
}

function msg(text) {
  const el = panel && $('#mm-msg', panel);
  if (el) el.textContent = text || '';
  if (text) B.status(text);
}

async function openPanel() {
  if (!apiReady()) {
    B.status('此版本後端不支援模型管理（window.api 缺 hfSearch/modelDownload），請更新程式。');
    return;
  }
  buildPanel();
  panel.hidden = false;
  const p = prefs();
  $('#mm-token', panel).value = p.hfToken || '';
  $('#mm-server-path', panel).value = p.llamaServerPath || '';
  $('#mm-port', panel).value = p.llamaPort || 8080;
  $('#mm-ollama-model', panel).value = p.llmOllamaModel || 'qwen2.5:7b';
  $('#mm-device-mode', panel).value = p.aiDeviceMode || 'auto';
  $('#mm-gpu-layers', panel).value =
    (p.aiGpuLayers === undefined ? 999 : p.aiGpuLayers);
  await refreshAll();
}

async function refreshAll() {
  await Promise.all([refreshStatus(), refreshLocal()]);
}

async function refreshStatus() {
  const box = $('#mm-status', panel);
  try {
    const s = await window.api.modelStatus({
      serverPath: prefs().llamaServerPath || '',
      ollamaUrl: prefs().llmOllamaUrl || 'http://localhost:11434',
      dir: prefs().modelDir || ''
    });
    effectiveDir = s.dir || effectiveDir;
    renderGpus(s);
    renderDir();
    const inf = s.inference || {};
    runningInf = inf.running ? inf : null;
    if (localModels.length) renderLocal();
    const llama = s.llamaServer || {};
    const ollama = s.ollama || {};
    let html = '';
    if (inf.running) {
      html += '<div><b>推論執行中</b>：' +
        (inf.kind === 'llama'
          ? 'llama-server（' + esc(inf.model) + '，' +
            esc(inf.deviceNote || (inf.device === 'gpu' ? 'GPU 執行' : 'CPU 執行')) +
            '，http://localhost:' + inf.port + '/v1）'
          : 'Ollama（' + esc(inf.model) + '，' + esc(inf.baseUrl) + '）') +
        '。總結/翻譯已切到此本機端點。</div>';
    } else {
      html += '<div>目前沒有本機推論在執行。下載模型後按「啟動」，或啟動 Ollama 模型。</div>';
    }
    html += '<div class="hint">llama-server：' +
      (llama.found ? '已找到（' + esc(llama.path) + '）'
        : '尚未安裝。按「一鍵下載 llama-server」即可自動取得（官方 llama.cpp，約 27 MB），' +
          '或在下方手動指定路徑 / 改用 Ollama。') + '</div>';
    if (!llama.found)
      html += '<div class="row"><button id="mm-runtime-install-status">' +
        '一鍵下載 llama-server（約 27 MB）</button></div>';
    html += '<div class="hint">Ollama：' +
      (ollama.running
        ? '執行中（' + esc(ollama.url) + '），已有模型：' +
          (ollama.models.length ? esc(ollama.models.join('、')) : '（尚無）')
        : '未偵測到（' + esc(ollama.url || 'http://localhost:11434') + '）') + '</div>';
    box.innerHTML = html;
    const rtBtn = $('#mm-runtime-install-status', panel);
    if (rtBtn) rtBtn.addEventListener('click', () => installRuntime(true));
    const rt = s.llamaRuntime || {};
    const rh = $('#mm-runtime-hint', panel);
    if (rh && rt.version) rh.textContent = rt.installed
      ? 'llama-server 已安裝（llama.cpp ' + rt.version + '，MIT 授權，來源 ' + rt.source +
        '）：' + rt.path + '。按模型的「啟動」即可使用。'
      : '還沒有 llama-server 也沒關係：按「一鍵下載 llama-server」，程式會從 llama.cpp 官方 ' +
        'GitHub Releases（' + rt.source + '，MIT 授權）下載固定版本 ' + rt.version +
        ' Windows CPU x64 包（約 27 MB）、驗證 SHA-256 後自動設定路徑，' +
        '下載完就能按模型的「啟動」。也可以手動指定路徑，或改用 Ollama。';
    const rib = $('#mm-runtime-install', panel);
    if (rib) rib.textContent = rt.installed
      ? '重新下載 llama-server（llama.cpp ' + (rt.version || '') + '）'
      : '一鍵下載 llama-server（約 27 MB）';
    $('#mm-stop', panel).disabled = !inf.running;
    const paneStatus = $('#mm-pane-status');
    if (paneStatus) paneStatus.textContent = inf.running
      ? '本機推論執行中：' + (inf.kind === 'llama' ? 'llama-server' : 'Ollama') +
        '（' + inf.model + '）'
      : '';
    const oh = $('#mm-ollama-hint', panel);
    if (oh) oh.textContent = ollama.running
      ? 'Ollama 已有模型：' + (ollama.models.join('、') || '（尚無，pull 後自動下載）')
      : '未偵測到 Ollama：請先安裝並執行 Ollama（https://ollama.com），或改用 llama-server。';
  } catch (e) {
    box.textContent = '查詢狀態失敗：' + e.message;
  }
}

function renderDir() {
  const el = panel && $('#mm-dir', panel);
  if (!el) return;
  el.textContent = (prefs().modelDir || effectiveDir || '（預設 app data/models）') +
    (prefs().modelDir ? '' : '（預設）');
}

async function refreshLocal() {
  try {
    const r = await window.api.modelList({ dir: prefs().modelDir || '' });
    effectiveDir = r.dir || effectiveDir;
    recommended = r.recommended || [];
    localModels = r.models || [];
    renderDir();
    renderRecommended();
    renderLocal();
  } catch (e) {
    msg('讀取模型清單失敗：' + e.message);
  }
}

/* 資料夾名還原 repo：新格式 owner__repo；舊 Tauri 單底線 owner_repo 也相容 */
function decodeRepoFolder(folder) {
  const f = String(folder || '');
  if (f.includes('__')) return f.replace('__', '/');
  if (f.includes('_')) return f.replace('_', '/');
  return '';
}
let downloadingFile = null;
function isDownloaded(fileName) {
  return localModels.some(m => !m.partial && m.name === fileName);
}

function renderRecommended() {
  const box = $('#mm-recommended', panel);
  if (!recommended.length) { box.textContent = '（無推薦清單）'; return; }
  box.innerHTML = recommended.map((r, i) =>
    '<div class="mm-item"><div class="mm-item-main">' +
    '<b>' + esc(r.label) + '</b> <span class="hint">' + esc(r.repoId) + '</span><br>' +
    '<span class="hint">約 ' + fmtBytes(r.sizeBytesApprox) + '・建議記憶體 ' + r.ramGb +
    'GB・授權 ' + esc(r.license) + '・Ollama 名稱 ' + esc(r.ollamaModel) + '</span><br>' +
    '<span class="hint">' + esc(r.note) + '</span></div>' +
    (isDownloaded(r.fileName)
      ? '<span class="hint">已下載</span>'
      : '<button data-rec="' + i + '">一鍵下載</button>') +
    '</div>').join('');
  box.querySelectorAll('[data-rec]').forEach(btn => {
    btn.addEventListener('click', () => {
      const r = recommended[Number(btn.dataset.rec)];
      downloadWithConfirm(r.repoId, r.fileName, r);
    });
  });
}

/* #40/#42 後續：多模態模型 mmproj 配對檢查（同資料夾才算配對） */
function isVisionModel(m) {
  const t = ((m && m.name) || '') + ' ' + ((m && (m.repoId || m.repoFolder)) || '');
  return /gemma[-_ ]?[34]|llava|qwen[^ ]*vl|vision|minicpm[-_ ]?v|moondream|pixtral|internvl|smolvlm|[-_]e[24]b[-_]/i.test(t);
}
function pairedMmproj(m, list) {
  const dirOf = p => String(p || '').replace(/\\/g, '/').replace(/\/[^/]*$/, '');
  return (list || localModels).find(x => /mmproj/i.test(x.name) && !x.partial &&
    ((m.repoFolder && x.repoFolder === m.repoFolder) ||
     (m.path && x.path && dirOf(x.path) === dirOf(m.path)))) || null;
}
function mmprojState(m, list) {
  if (!isVisionModel(m)) return { vision: false, paired: null, missing: false };
  const paired = pairedMmproj(m, list);
  return { vision: true, paired, missing: !paired };
}
function dirOfPath(p) {
  return String(p || '').replace(/\\/g, '/').replace(/\/[^/]*$/, '');
}
async function supplementMmproj(model) {
  const repoId = model.repoId || decodeRepoFolder(model.repoFolder);
  if (!repoId) {
    msg('無法從資料夾名還原 repo，無法自動補下載 mmproj；請用搜尋重新下載主模型（會自動配對）。');
    return false;
  }
  let mmproj = null;
  try {
    const detail = await window.api.hfFiles({ repoId, token: prefs().hfToken || '' });
    const cands = detail.files.filter(x => /mmproj/i.test(x.name));
    mmproj = cands.find(x => /f16|bf16/i.test(x.name)) || cands[0] || null;
  } catch (e) {
    msg('查詢 mmproj 失敗：' + e.message);
    return false;
  }
  if (!mmproj) {
    await B.showModal('找不到視覺模型',
      '<p>' + esc(repoId) + ' 內沒有 mmproj 檔案，視覺功能無法配對。</p>' +
      '<p class="hint">此模型只能以純文字模式使用；要視覺功能請改下載有 mmproj 配對的多模態模型。</p>');
    return false;
  }
  const ok = await B.showModal('補下載視覺 mmproj',
    '<p>主模型 <b>' + esc(model.name) + '</b> 是多模態模型，但資料夾缺少視覺 mmproj。</p>' +
    '<p>將從 ' + esc(repoId) + ' 下載 <b>' + esc(mmproj.name) + '</b>（' +
    fmtBytes(mmproj.size) + '）到主模型同一資料夾（' +
    esc(dirOfPath(model.path) || model.repoFolder || '') +
    '），啟動時自動帶 --mmproj。</p>', '補下載');
  if (!ok) return false;
  try {
    await runDownload(repoId, mmproj.name, dirOfPath(model.path));
    await refreshLocal();
    const main = localModels.find(m => m.path === model.path) || model;
    if (!pairedMmproj(main)) {
      msg('視覺 mmproj 已下載，但未在主模型同一資料夾配對到，視覺仍不可用。');
      return false;
    }
    msg('視覺 mmproj 補下載完成（與主模型同一資料夾）：' + mmproj.name + '，視覺功能可用。');
    return true;
  } catch (e) {
    msg('mmproj 補下載失敗：' + e.message + '。視覺功能仍不可用。');
    return false;
  }
}
function renderLocal() {
  const box = $('#mm-local', panel);
  if (!localModels.length) {
    box.textContent = '尚無已下載模型。先從推薦清單一鍵下載，或搜尋 HuggingFace。';
    return;
  }
  const visible = localModels.map((m, i) => ({ m, i })).filter(x => !/mmproj/i.test(x.m.name));
  box.innerHTML = visible.map(({ m, i }) =>
    '<div class="mm-item"><div class="mm-item-main"><b>' + esc(m.name) + '</b>' +
    ((m.repoId || m.repoFolder) ? ' <span class="hint">' + esc(m.repoId || decodeRepoFolder(m.repoFolder)) + '</span>' : '') +
    (mmprojState(m).vision
      ? (mmprojState(m).paired
          ? ' <span class="hint">＋視覺 mmproj 已配對（' + esc(mmprojState(m).paired.name) + '）</span>'
          : ' <span class="hint" style="color:#c62828">⚠ 多模態模型缺視覺 mmproj，視覺不可用</span>')
      : '') +
    '<br><span class="hint">' +
    (m.partial
      ? (downloadingFile === m.name
        ? '下載中（已下載 ' + fmtBytes(m.partSize) + '）'
        : '未完成（已下載 ' + fmtBytes(m.partSize) + '，可續傳）')
      : fmtBytes(m.size) + '・' + esc(m.path)) +
    '</span></div>' +
    (m.partial
      ? '<button data-resume="' + i + '"' +
        (downloadingFile === m.name ? ' disabled' : '') + '>續傳下載</button>'
      : (runningInf && runningInf.kind === 'llama' && runningInf.model === m.name
          ? '<span class="hint">運行中・埠 ' + runningInf.port + '</span>' +
            '<button data-stop-model="' + i + '">停止</button>'
          : (mmprojState(m).missing
              ? '<button data-mmproj="' + i + '">補下載視覺 mmproj</button>' : '') +
            '<button data-start="' + i + '">' +
            (runningInf ? '切換啟動（先停舊）' : '啟動（llama-server）') + '</button>')) +
    '<button data-delete-model="' + i + '" title="刪除模型檔案（含 mmproj）">刪除模型</button>' +
    '</div>').join('');
  box.querySelectorAll('[data-delete-model]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const m = localModels[Number(btn.dataset.deleteModel)];
      if (!confirm('確定刪除模型「' + m.name + '」？同資料夾的視覺 mmproj 也會一併刪除，無法復原。')) return;
      try {
        if (runningInf) await stopInference();
        await window.api.modelDelete({ path: m.path, dir: prefs().modelDir || '' });
        msg('已刪除模型：' + m.name);
        await refreshLocal();
      } catch (e) { msg('刪除失敗：' + e.message); }
    });
  });
  box.querySelectorAll('[data-start]').forEach(btn => {
    btn.addEventListener('click', () => startLlama(localModels[Number(btn.dataset.start)]));
  });
  box.querySelectorAll('[data-mmproj]').forEach(btn => {
    btn.addEventListener('click', () => supplementMmproj(localModels[Number(btn.dataset.mmproj)]));
  });
  box.querySelectorAll('[data-stop-model]').forEach(btn => {
    btn.addEventListener('click', stopInference);
  });
  box.querySelectorAll('[data-resume]').forEach(btn => {
    btn.addEventListener('click', () => {
      const m = localModels[Number(btn.dataset.resume)];
      const repoId = m.repoId || decodeRepoFolder(m.repoFolder);
      if (!repoId) { msg('無法從資料夾名還原 repo，請用搜尋重新下載同檔（會自動續傳）。'); return; }
      downloadWithConfirm(repoId, m.name, null);
    });
  });
}

/* ---------- 搜尋 / 檔案選擇 ---------- */
async function doSearch() {
  const q = $('#mm-search', panel).value.trim();
  const sort = $('#mm-sort', panel).value;
  const box = $('#mm-results', panel);
  box.textContent = '搜尋中（HuggingFace）…';
  $('#mm-files', panel).innerHTML = '';
  try {
    const results = await window.api.hfSearch({
      search: q, sort, limit: 20, token: prefs().hfToken || ''
    });
    if (!results.length) { box.textContent = '沒有找到 GGUF 模型，換個關鍵字試試。'; return; }
    box.innerHTML = results.map((r, i) =>
      '<div class="mm-item mm-click" data-result="' + i + '"><div class="mm-item-main">' +
      '<b>' + esc(r.id) + '</b>' +
      (r.gated ? ' <span class="mm-badge">gated</span>' : '') + '<br>' +
      '<span class="hint">下載 ' + fmtNum(r.downloads) + '・讚 ' + fmtNum(r.likes) +
      '・授權 ' + esc(r.license || '未標示') +
      (r.pipelineTag ? '・' + esc(r.pipelineTag) : '') + '</span></div>' +
      '<span class="hint">看檔案 ›</span></div>').join('');
    box.querySelectorAll('[data-result]').forEach(el => {
      el.addEventListener('click', () => showFiles(results[Number(el.dataset.result)]));
    });
  } catch (e) {
    box.textContent = '搜尋失敗：' + e.message;
  }
}

async function showFiles(result) {
  const box = $('#mm-files', panel);
  box.innerHTML = '<p class="hint">讀取 ' + esc(result.id) + ' 檔案列表…</p>';
  try {
    const detail = await window.api.hfFiles({
      repoId: result.id, token: prefs().hfToken || ''
    });
    currentRepo = detail;
    if (!detail.files.length) {
      box.innerHTML = '<p class="hint">' + esc(result.id) + ' 內沒有 .gguf 檔案。</p>';
      return;
    }
    box.innerHTML =
      '<div class="row"><label>選擇檔案</label><select id="mm-file-select">' +
      detail.files.map((f, i) =>
        '<option value="' + i + '">' + esc(f.name) + '（' + fmtBytes(f.size) +
        (f.quant ? '・' + esc(f.quant) : '') + '）</option>').join('') +
      '</select><button id="mm-file-download">下載</button></div>' +
      '<p class="hint">授權：' + esc(detail.license || result.license || '未標示') +
      (detail.gated ? '・gated（需同意授權 + HF token）' : '') +
      '・量化 Q4_K_M 通常是大小/品質平衡點，Q8_0 品質較好但檔案約兩倍。</p>';
    $('#mm-file-download', box).addEventListener('click', () => {
      const f = detail.files[Number($('#mm-file-select', box).value)];
      downloadWithConfirm(detail.id || result.id, f.name,
        { sizeBytesApprox: f.size, license: detail.license || result.license, gated: detail.gated });
    });
  } catch (e) {
    box.innerHTML = '<p class="hint">讀取檔案列表失敗：' + esc(e.message) + '</p>';
  }
}

/* ---------- 下載 ---------- */
async function downloadWithConfirm(repoId, fileName, known) {
  if (busy) { msg('已有下載/啟動進行中，請等它完成或先取消。'); return; }
  /* 下載前即時抓實際大小與授權顯示（抓不到用已知約略值並註明） */
  if (/mmproj/i.test(fileName)) {
    msg('mmproj 是視覺投影模型，不能獨立下載/啟動；請下載主模型，程式會自動配對下載相容 mmproj。');
    return;
  }
  let mmproj = null;
  let size = known && known.sizeBytesApprox;
  let license = known && known.license;
  let gated = known && known.gated;
  let exact = false;
  try {
    const detail = await window.api.hfFiles({ repoId, token: prefs().hfToken || '' });
    const f = detail.files.find(x => x.name === fileName);
    if (f && f.size) { size = f.size; exact = true; }
    license = detail.license || license;
    gated = detail.gated;
    const cands = detail.files.filter(x => /mmproj/i.test(x.name));
    mmproj = cands.find(x => /f16|bf16/i.test(x.name)) || cands[0] || null;
  } catch (e) { /* 用約略值，確認框註明 */ }
  const ok = await B.showModal('下載模型確認',
    '<p><b>' + esc(repoId) + '</b><br>' + esc(fileName) + '</p>' +
    '<p>大小：' + (exact ? '' : '約 ') + fmtBytes(size) +
    '<br>授權：' + esc(license || '未標示（請到模型頁確認）') +
    (gated ? '<br>gated 模型：需已在 HuggingFace 同意授權且填 HF token，否則會下載失敗。' : '') +
    '<br>存到：' + esc(prefs().modelDir || effectiveDir || '預設模型資料夾') +
    (mmproj ? '<br>多模態模型：將自動配對下載視覺模型 ' + esc(mmproj.name) +
      '（' + fmtBytes(mmproj.size) + '），啟動時自動帶 --mmproj。' : '') + '</p>' +
    '<p class="hint">下載可取消，取消後保留 .part 檔，下次下載自動續傳。</p>',
    '開始下載');
  if (!ok) return;
  const mainDl = await runDownload(repoId, fileName);
  if (mmproj) {
    msg('主模型完成，配對下載視覺 mmproj：' + mmproj.name + ' …');
    try {
      await runDownload(repoId, mmproj.name, dirOfPath(mainDl && mainDl.path));
      msg('視覺 mmproj 配對完成：啟動主模型時會自動帶 --mmproj，視覺功能可用。');
    } catch (e) {
      msg('視覺 mmproj 配對下載失敗：' + e.message +
        '。主模型可作純文字使用，但視覺功能不可用，請重新下載配對。');
    }
  }
}

async function runDownload(repoId, fileName, destDir) {
  busy = true;
  downloadingFile = fileName;
  activeId = 'dl-' + Date.now();
  showProgress('準備下載 ' + fileName + '…', null);
  try {
    const r = await window.api.modelDownload({
      id: activeId, repoId, fileName, destDir: destDir || '',
      dir: prefs().modelDir || '', token: prefs().hfToken || ''
    });
    msg(r.alreadyComplete
      ? '模型已存在：' + r.path
      : '下載完成：' + fileName + '（' + fmtBytes(r.size) +
        (r.resumedFrom ? '，續傳自 ' + fmtBytes(r.resumedFrom) : '') +
        '）。按已下載列表的「啟動」即可使用。');
    return r;
  } catch (e) {
    msg(/取消/.test(e.message) ? e.message : '下載失敗：' + e.message);
    throw e;
  } finally {
    busy = false;
    downloadingFile = null;
    activeId = null;
    hideProgress();
    await refreshLocal();
  }
}

function showProgress(text, percent) {
  const wrap = $('#mm-progress-wrap', panel);
  wrap.hidden = false;
  $('#mm-progress-text', panel).textContent = text;
  $('#mm-progress-fill', panel).style.width =
    (percent === null || percent === undefined ? 0 : percent) + '%';
}
function hideProgress() {
  const wrap = panel && $('#mm-progress-wrap', panel);
  if (wrap) wrap.hidden = true;
}
function onProgress(p) {
  if (!panel || !activeId || p.id !== activeId) return;
  if (p.kind === 'llama-runtime') {
    showProgress('下載 llama-server：' + fmtBytes(p.received) +
      (p.total ? ' / ' + fmtBytes(p.total) : '') +
      (p.percent !== null && p.percent !== undefined ? '（' + p.percent.toFixed(1) + '%）' : '') +
      (p.speedBps ? '・' + fmtBytes(p.speedBps) + '/s' : ''), p.percent);
    return;
  }
  if (p.kind === 'ollama-pull') {
    showProgress('Ollama pull：' + (p.status || '') +
      (p.total ? '（' + fmtBytes(p.completed) + ' / ' + fmtBytes(p.total) + '）' : ''),
      p.percent);
    return;
  }
  // 清單已下載大小與進度同步（舊版清單停在開啟當下數字，與進度不一致）
  const entry = localModels.find(m => m.partial && m.name === downloadingFile);
  if (entry && entry.partSize !== p.received) {
    entry.partSize = p.received;
    const now = Date.now();
    if (!onProgress._lastRender || now - onProgress._lastRender > 500) {
      onProgress._lastRender = now;
      renderLocal();
    }
  }
  showProgress(
    fmtBytes(p.received) + (p.total ? ' / ' + fmtBytes(p.total) : '') +
    (p.percent !== null && p.percent !== undefined ? '（' + p.percent.toFixed(1) + '%）' : '') +
    (p.speedBps ? '・' + fmtBytes(p.speedBps) + '/s' : '') +
    (p.resumedFrom ? '・續傳' : ''),
    p.percent);
}

/* ---------- 啟動 / 停止 ---------- */
async function applyLlmPrefs(result, label) {
  if (result && result.llmPrefs) {
    Object.assign(prefs(), result.llmPrefs);
    await savePrefs();
  }
  msg(label + '。LLM 設定已切到本機端點，AI 總結/翻譯直接可用。');
  if (window.V10UI && window.V10UI.refreshEngineLabel) window.V10UI.refreshEngineLabel();
  await refreshStatus();
}

/* v11.1：一鍵下載 llama-server（官方固定版、驗 SHA-256、自動填路徑）。
   confirmFirst=true 時先跳確認框說明來源/大小/授權。成功回傳路徑，失敗回 null。 */
async function installRuntime(confirmFirst, variant) {
  if (busy) { msg('已有下載/啟動進行中，請等它完成或先取消。'); return null; }
  if (!window.api.modelRuntimeInstall) {
    msg('此版本後端不支援一鍵下載 llama-server，請更新程式，或手動指定路徑 / 改用 Ollama。');
    return null;
  }
  if (confirmFirst) {
    const ok = await B.showModal('下載 llama-server',
      '<p>將從 <b>llama.cpp 官方 GitHub Releases</b>（ggml-org/llama.cpp，MIT 授權）' +
      '下載固定版本 Windows ' + (variant === 'vulkan' ? 'Vulkan GPU' : 'CPU') +
      ' x64 包，約 ' + (variant === 'vulkan' ? '30' : '27') +
      ' MB，下載後自動驗證 SHA-256 並設定路徑。</p>' +
      '<p class="hint">只需要下載一次；之後按模型的「啟動（llama-server）」就能用。' +
      '也可以取消，改用 Ollama 或手動指定路徑。</p>', '開始下載');
    if (!ok) return null;
  }
  busy = true;
  activeId = 'runtime-' + Date.now();
  showProgress('準備下載 llama-server（官方 llama.cpp ' +
    (variant === 'vulkan' ? 'Vulkan GPU 版，約 30 MB' : 'CPU 版，約 27 MB') + '）…', null);
  try {
    const r = await window.api.modelRuntimeInstall({
      id: activeId, dir: prefs().modelDir || '', variant: variant || 'cpu'
    });
    if (variant !== 'vulkan') prefs().llamaServerPath = r.path;
    await savePrefs();
    const input = $('#mm-server-path', panel);
    if (input) input.value = r.path;
    msg(r.alreadyInstalled
      ? 'llama-server 已安裝：' + r.path + '。按模型的「啟動」即可使用。'
      : 'llama-server 下載完成（llama.cpp ' + r.version + '）：' + r.path +
        '。路徑已自動設定，按模型的「啟動」即可使用。');
    await refreshStatus();
    return r.path;
  } catch (e) {
    msg(/取消/.test(e.message) ? e.message : '下載 llama-server 失敗：' + e.message);
    await refreshStatus();
    return null;
  } finally {
    busy = false;
    activeId = null;
    hideProgress();
  }
}

async function startLlama(model) {
  if (busy) { msg('已有下載/啟動進行中，請等它完成。'); return; }
  /* 啟動前驗證 mmproj 配對：缺失時明確提示，不假裝視覺可用 */
  const mmState = mmprojState(model);
  if (mmState.missing) {
    const ok = await B.showModal('缺視覺 mmproj',
      '<p><b>' + esc(model.name) + '</b> 是多模態模型，但資料夾只有主模型、缺少視覺 mmproj。</p>' +
      '<p>按「補下載後啟動」先一鍵補下載對應 mmproj；按取消則以<b>純文字模式</b>啟動（視覺功能不可用）。</p>',
      '補下載後啟動');
    if (ok) {
      const done = await supplementMmproj(model);
      if (!done) { msg('mmproj 未補齊，未啟動（避免假裝視覺可用）。'); return; }
    } else {
      msg('以純文字模式啟動 ' + model.name + '（缺 mmproj，視覺功能不可用）。');
    }
  }
  /* 缺 llama-server 時先一鍵取得，不要讓使用者按了啟動才吃錯誤訊息 */
  try {
    const s = await window.api.modelStatus({
      serverPath: prefs().llamaServerPath || '',
      ollamaUrl: prefs().llmOllamaUrl || 'http://localhost:11434',
      dir: prefs().modelDir || ''
    });
    renderGpus(s);
    const wantGpu = (prefs().aiDeviceMode || 'auto') !== 'cpu' &&
      detectedGpus.length > 0;
    const rt = s.llamaRuntime || {};
    if (wantGpu && !rt.bundledHasGpu && !(rt.vulkan && rt.vulkan.installed)) {
      const installed = await installRuntime(true, 'vulkan');
      if (!installed) {
        msg('GPU 版 llama-server 未下載，未啟動（避免假裝 GPU 實際 CPU）。' +
          '可改選 CPU 執行，或下載 GPU 版後再啟動。');
        return;
      }
    }
    if (!(s.llamaServer && s.llamaServer.found)) {
      const installed = await installRuntime(true);
      if (!installed) {
        msg('尚未安裝 llama-server，所以還不能啟動。按「一鍵下載 llama-server」' +
          '下載一次（約 27 MB）後，再按「啟動」即可；或改用 Ollama。');
        return;
      }
    }
  } catch (e) { /* 狀態查詢失敗就照原流程啟動，由後端回明確錯誤 */ }
  busy = true;
  msg('啟動 llama-server 載入 ' + model.name + ' 中（大模型可能需數十秒）…');
  try {
    const r = await window.api.modelStart({
      kind: 'llama', modelPath: model.path, dir: prefs().modelDir || '',
      serverPath: prefs().llamaServerPath || '',
      port: prefs().llamaPort || 8080,
      deviceMode: prefs().aiDeviceMode || 'auto',
      gpuIndex: prefs().aiGpuIndex || 0,
      gpuLayers: prefs().aiGpuLayers === undefined ? 999 : prefs().aiGpuLayers
    });
    await applyLlmPrefs(r, 'llama-server 已啟動（' + model.name + '，' +
      (r.deviceNote || (r.device === 'gpu' ? 'GPU 執行' : 'CPU 執行')) +
      '，http://localhost:' + (r.port || prefs().llamaPort || 8080) + '/v1）');
  } catch (e) {
    msg('啟動失敗：' + e.message);
    await refreshStatus();
  } finally {
    busy = false;
  }
}

async function startOllama() {
  if (busy) { msg('已有下載/啟動進行中，請等它完成或先取消。'); return; }
  const model = $('#mm-ollama-model', panel).value.trim();
  if (!model) { msg('請先填 Ollama 模型名（例如 qwen2.5:7b）。'); return; }
  busy = true;
  activeId = 'pull-' + Date.now();
  showProgress('Ollama pull / 載入 ' + model + ' 中…', null);
  try {
    const r = await window.api.modelStart({
      kind: 'ollama', ollamaModel: model, id: activeId,
      ollamaUrl: prefs().llmOllamaUrl || 'http://localhost:11434'
    });
    await applyLlmPrefs(r, 'Ollama 模型已啟動（' + model + '）');
  } catch (e) {
    msg(/取消/.test(e.message) ? e.message : 'Ollama 啟動失敗：' + e.message);
    await refreshStatus();
  } finally {
    busy = false;
    activeId = null;
    hideProgress();
  }
}

async function stopInference() {
  try {
    await window.api.modelStop();
    msg('本機推論已停止。LLM 設定仍指向本機端點；要改回雲端 API 請到偏好設定 → AI / LLM。');
  } catch (e) {
    msg('停止失敗：' + e.message);
  }
  await refreshStatus();
}

window.ModelManagerUI = { openPanel, refreshAll, _test: { isVisionModel, pairedMmproj, mmprojState } };
