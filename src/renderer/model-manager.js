/* 繁中 PDF 編輯器 v11 介面層：本機模型管理面板。
   「模型管理」入口在偏好設定「AI / LLM」分類（#38：不放 AI 對話面板，
   面板只保留推論狀態顯示），開啟面板可：
     - 推薦清單一鍵下載（gemma-4-E2B 優先）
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
const Llm = window.LlmCore || null;
const VC_REDIST_URL = (Llm && Llm.VC_REDIST_URL) ||
  'https://aka.ms/vs/17/release/vc_redist.x64.exe';
/* 錯誤正規化：Tauri invoke 以純字串 reject、Electron IPC 包前綴、
   物件缺 message 時，直接讀 message 會變 undefined——一律經此還原真因。 */
function errText(e, fallback) {
  if (Llm && Llm.normalizeError) return Llm.normalizeError(e, fallback);
  if (typeof e === 'string' && e.trim()) return e.trim();
  if (e && typeof e.message === 'string' && e.message.trim()) return e.message.trim();
  return fallback || '未知錯誤（後端沒有回傳錯誤細節）';
}
function llamaErrText(e) {
  return (Llm && Llm.llamaStartErrorText) ? Llm.llamaStartErrorText(e) : errText(e);
}
/* 缺 VC++ runtime（0xC0000135 / 缺 MSVCP140 等 DLL），或程序無輸出就結束
   （載入階段失敗的典型樣子）時，介面直接顯示官方下載連結。 */
function needsVcHelp(e) {
  if (Llm && Llm.isMissingVcRuntime && Llm.isMissingVcRuntime(e)) return true;
  return /stderr 為空|沒有輸出任何訊息/.test(errText(e, ''));
}
function vcHelpHtml() {
  return '<div class="mm-vc-help" id="mm-vc-help" hidden>' +
    '<b>缺少 Microsoft VC++ runtime？</b>' +
    '<span>llama-server 需要 VC++ 2015-2022 x64 Redistributable 才能啟動。</span>' +
    '<a id="mm-vc-link" class="mm-vc-link" href="' + VC_REDIST_URL + '">' +
    '下載 Microsoft VC++ 2015-2022 x64 Redistributable（官方）</a>' +
    '<span>下載安裝完成後，請<b>重啟本程式</b>，再重新啟動模型。</span></div>';
}
function showVcHelp(show) {
  const el = panel && $('#mm-vc-help', panel);
  if (el) el.hidden = !show;
}
/* 一鍵複製錯誤詳情：wang 回報時貼上即可看出真因（exit code/stderr/
   參數/路徑）。不含 HF token / API 金鑰。 */
let lastErrorDetailText = '';
function showErrorDetail(title, err, extra) {
  const detail = [
    '【繁中 PDF 編輯器 錯誤詳情】',
    '時間：' + new Date().toISOString(),
    '執行環境：' + (window.__APP_RUNTIME__ === 'tauri' ? 'Tauri' : 'Electron'),
    '項目：' + title,
    extra || '',
    '錯誤：' + llamaErrText(err)
  ].filter(Boolean).join('\n');
  lastErrorDetailText = detail;
  const box = panel && $('#mm-error-box', panel);
  const pre = panel && $('#mm-error-detail', panel);
  if (pre) pre.textContent = detail;
  if (box) box.hidden = false;
  return detail;
}
function hideErrorDetail() {
  const box = panel && $('#mm-error-box', panel);
  if (box) box.hidden = true;
  lastErrorDetailText = '';
}
async function copyErrorDetail() {
  if (!lastErrorDetailText) { msg('目前沒有錯誤詳情可複製。'); return; }
  try {
    await window.api.clipboardText(lastErrorDetailText);
    msg('錯誤詳情已複製，貼上即可回報（不含 token/金鑰）。');
  } catch (e) {
    try {
      await navigator.clipboard.writeText(lastErrorDetailText);
      msg('錯誤詳情已複製，貼上即可回報（不含 token/金鑰）。');
    } catch (e2) {
      msg('複製失敗（' + errText(e2) + '），請手動選取上方錯誤詳情文字複製。');
    }
  }
}
/* 連結點擊走既有 openExternal bridge（Electron shell.openExternal /
   Tauri opener plugin），preventDefault 避免 WebView 內導航吞掉。 */
async function openVcDownload(ev) {
  if (ev) ev.preventDefault();
  try {
    await window.api.openExternal(VC_REDIST_URL);
    msg('已開啟官方 VC++ 下載頁：下載安裝後請重啟本程式，再重新啟動模型。');
  } catch (e) {
    msg('無法自動開啟下載連結（' + errText(e) + '），請手動開啟：' + VC_REDIST_URL);
  }
}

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

/* 模型檔案分類：repo 內常混主模型與輔助檔。mmproj（視覺投影）、
   dflash（推測解碼草稿模型）都不能單獨聊天/啟動；舊版只看量化
   標「推薦/品質較好」，使用者會誤選 1.8GB dflash 以為是便宜好模型。
   分類只認明確輔助檔名，其餘一律主模型，避免誤擋正常模型。 */
function classifyModelFile(name, gguf) {
  /* #359 檔頭優先：檔名沒關鍵字、檔頭確認是 LoRA/加速/mmproj 也認得；
     檔頭讀不到才退回檔名關鍵字。 */
  const n0 = String(name || '').toLowerCase();
  const base0 = n0.split('/').pop();
  /* 明確輔助檔名優先於檔頭 main：mtp-/mmproj-/dflash- 開頭的草稿/視覺檔
     檔頭架構與主模型相同，後端會判 main，曾讓輔助檔列成主模型卡（wang 實機）。 */
  if (/^mmproj([/_.-]|$)/.test(base0)) return { kind: 'aux', auxType: 'mmproj', label: '視覺 mmproj' };
  if (/^dflash\d*([/_.-]|$)/.test(base0)) return { kind: 'aux', auxType: 'dflash', label: 'DFlash 草稿模型' };
  if (/^mtp([/_.-]|$)/.test(base0) || n0.includes('/mtp/') || /mtp[-_]draft|draft[-_]mtp/.test(n0))
    return { kind: 'aux', auxType: 'mtp', label: 'MTP 草稿模型' };
  const hk = gguf && gguf.auxKind;
  if (hk === 'lora' || hk === 'adapter')
    return { kind: 'aux', auxType: 'adapter', label: 'LoRA 適配器' };
  if (hk === 'dflash') return { kind: 'aux', auxType: 'dflash', label: 'DFlash 草稿模型' };
  if (hk === 'mtp') return { kind: 'aux', auxType: 'mtp', label: 'MTP 草稿模型' };
  if (hk === 'mmproj') return { kind: 'aux', auxType: 'mmproj', label: '視覺 mmproj' };
  if (hk === 'main') return { kind: 'main', auxType: '', label: '主模型' };
  const n = String(name || '').toLowerCase();
  const base = n.split('/').pop();
  if (/(^|[/_-])mmproj([/_.-]|$)/.test(n)) return { kind: 'aux', auxType: 'mmproj', label: '視覺 mmproj' };
  if (/(^|[/_-])dflash\d*([/_.-]|$)/.test(n)) return { kind: 'aux', auxType: 'dflash', label: 'DFlash 草稿模型' };
  /* MTP 輔助檔：mtp- 開頭 / mtp 資料夾 / mtp-draft；主模型名含 -MTP-量化
     是內建 MTP head 的主模型（可獨立下載，啟動自動啟用加速），不算輔助檔。 */
  if (/(^|[/_-])mtp([/_.-]|$)/.test(n) &&
      (/^mtp[/_-]/.test(base) || n.includes('/mtp/') || /mtp[-_]draft|draft[-_]mtp/.test(n)))
    return { kind: 'aux', auxType: 'mtp', label: 'MTP 草稿模型' };
  if (/(^|[/_-])imatrix([/_.-]|$)/.test(n)) return { kind: 'aux', auxType: 'imatrix', label: 'imatrix 校準檔' };
  if (/(^|[/_-])(tokenizer|vocab)([/_.-]|$)/.test(base)) return { kind: 'aux', auxType: 'tokenizer', label: '分詞器檔' };
  if (/(^|[/_-])(lora|adapter)([/_.-]|$)/.test(n)) return { kind: 'aux', auxType: 'adapter', label: 'LoRA 適配器' };
  return { kind: 'main', auxType: '', label: '主模型' };
}
function isAuxModelFile(name, gguf) { return classifyModelFile(name, gguf).kind === 'aux'; }
function hasBuiltinMtp(name) {
  return classifyModelFile(name).kind === 'main' &&
    /(^|[/_-])mtp([/_.-]|$)/i.test(String(name || ''));
}
/* 量化白話：數字越大通常精度越高、檔案與記憶體越大。
   只描述該檔案本身；輔助檔量化不代表主模型品質（fileNote 分開寫）。 */
function quantInfo(name) {
  const q = String(name || '').toUpperCase();
  if (/BF16|F16|FP16/.test(q)) return { tag: 'BF16/F16', note: '接近原始精度，檔案最大、最吃記憶體' };
  if (/F32|FP32/.test(q)) return { tag: 'F32', note: '原始精度，檔案非常大' };
  if (/NVFP4|FP4/.test(q)) return { tag: 'NVFP4/FP4', note: '4-bit 浮點量化，需確認引擎與硬體支援，不一定能跑' };
  if (/Q8(_0|_K)?\b/.test(q) || /Q8_/.test(q)) return { tag: 'Q8_0', note: '精度高、接近原始品質，檔案與記憶體需求大' };
  if (/Q6/.test(q)) return { tag: 'Q6', note: '品質好，檔案偏大' };
  if (/Q5/.test(q)) return { tag: 'Q5', note: '品質與大小兼顧，檔案比 Q4 大' };
  if (/Q4_K_M/.test(q)) return { tag: 'Q4_K_M', note: '大小與品質平衡，一般最推薦' };
  if (/IQ4|Q4/.test(q)) return { tag: 'Q4', note: '大小與品質平衡' };
  if (/IQ3|Q3/.test(q)) return { tag: 'Q3/IQ3', note: '檔案較小、省記憶體，品質下降較明顯' };
  if (/IQ2|Q2/.test(q)) return { tag: 'Q2/IQ2', note: '檔案最小、省記憶體，品質下降明顯' };
  if (/IQ1|Q1|INT4/.test(q)) return { tag: '低位元量化', note: '檔案小，品質下降明顯' };
  return { tag: '', note: 'GGUF 模型檔' };
}
function modelFileNote(f) {
  const name = (f && (f.name || f)) || '';
  const cls = classifyModelFile(name);
  const quant = quantInfo((f && f.quant) || name);
  const quantText = quant.tag ? '（' + quant.tag + ' 量化：' + quant.note + '）' : '';
  if (cls.kind === 'main') {
    const rec = quant.tag === 'Q4_K_M' ? '推薦・' : '';
    return rec + '主模型' + quantText + '，可獨立下載啟動' +
      (hasBuiltinMtp(name) ? '；內建 MTP 加速，在下方加速模型選單挑選「內建 MTP」後啟用推測解碼' : '');
  }
  const role = cls.auxType === 'mmproj'
    ? '輔助檔・視覺 mmproj：讓主模型能看圖，不能單獨啟動；★ 為建議下載的視覺模型，由你自行勾選要不要下載'
    : cls.auxType === 'dflash'
      ? '輔助檔・DFlash 草稿模型（備選加速）：推測解碼加速用，不能單獨聊天/啟動，必須搭配對應主模型；與 MTP 選一種就好、不用兩個一起下載使用，由你自行勾選（會多佔記憶體）'
      : cls.auxType === 'mtp'
        ? '輔助檔・MTP 草稿模型（★ 優先建議的加速）：推測解碼加速用、較穩省記憶體，不能單獨聊天/啟動，必須搭配對應主模型；與 DFlash 選一種就好，由你自行勾選（會多佔記憶體）'
        : cls.auxType === 'adapter'
          ? '輔助檔・LoRA 適配器：調整主模型行為/風格，不能單獨啟動；下載後不會自動套用，要到「我的模型」的 LoRA 選單自行挑選，選「不使用」就不套用'
          : '輔助檔・' + cls.label + '：不能單獨啟動，需搭配主模型，由你自行勾選';
  return role + quantText +
    '。注意：這裡的量化只代表輔助檔本身精度，不代表主模型品質較好';
}
/* 建議輔助檔判定（只標註建議，不自動配對）：優先與主模型同量化，其次 Q4_K_M（dflash）/
   F16・BF16（mmproj），同條件優先頂層檔案（dflash/ 子資料夾重複檔不選）。 */
function pickAuxPair(files, mainName, auxType) {
  if (classifyModelFile(mainName).kind !== 'main') return null;
  const cands = (files || []).filter(f => {
    const c = classifyModelFile(f.name);
    return c.kind === 'aux' && c.auxType === auxType && /\.gguf$/i.test(f.name);
  });
  if (!cands.length) return null;
  const mainQuant = quantInfo(mainName).tag;
  const score = (f) => {
    let s = 0;
    if (mainQuant && quantInfo(f.name).tag === mainQuant) s += 100;
    if ((auxType === 'dflash' || auxType === 'mtp') && /Q4_K_M/i.test(f.name)) s += 50;
    if (auxType === 'mmproj' && /F16|BF16/i.test(f.name)) s += 50;
    if (!String(f.name).includes('/')) s += 10;
    return s;
  };
  return cands.slice().sort((a, b) =>
    score(b) - score(a) || (a.size || 0) - (b.size || 0))[0];
}
/* 建議下載/選用標註：用 pickAuxPair 判定每類最適合主模型的一個，
   太小（<50MB，疑似不適用）不標建議。只標註、不預勾、不自動配對，
   視覺/加速仍由使用者自行挑選。 */
const AUX_MIN_BYTES = 50 * 1024 * 1024;
function isTinyAux(f) { return !!(f && f.size && f.size < AUX_MIN_BYTES && classifyModelFile(f.name).auxType !== 'adapter'); }
function recommendedAux(files, mainName, auxType) {
  const usable = (files || []).filter(f => !isTinyAux(f));
  return pickAuxPair(usable, mainName, auxType);
}
function auxRecommendReason(f, mainName, auxType) {
  if (!f) return '';
  const mainQuant = quantInfo(mainName).tag;
  if (mainQuant && quantInfo(f.name).tag === mainQuant)
    return '與主模型同量化（' + mainQuant + '）';
  if (auxType === 'mmproj' && /F16|BF16/i.test(f.name))
    return '視覺投影建議 F16/BF16 精度';
  if ((auxType === 'dflash' || auxType === 'mtp') && /Q4_K_M/i.test(f.name))
    return '加速草稿建議 Q4_K_M，速度與品質平衡';
  if (auxType === 'adapter')
    return 'LoRA 要與主模型同家族/版本才適合套用，下載後自行挑選、不自動套用';
  return '此類別最適合搭配這個主模型';
}
/* 加速建議：MTP 優先（較穩、省記憶體），沒有 MTP 才建議 DFlash；
   兩者二選一，不用一起下載使用。 */
function recommendedAccel(files, mainName) {
  return recommendedAux(files, mainName, 'mtp') ||
    recommendedAux(files, mainName, 'dflash');
}
function auxPriorityNote(auxType, hasMtp) {
  if (auxType === 'mmproj') return '視覺模型，建議下載';
  if (auxType === 'mtp') return '★ 優先建議下載（加速首選）';
  if (auxType === 'dflash') return hasMtp
    ? '備選加速（與 MTP 二選一，不用兩個一起下載）'
    : '★ 建議下載（加速；與 MTP 二選一）';
  if (auxType === 'adapter') return 'LoRA 適配器，自行決定是否下載；下載後不會自動套用，要自行挑選';
  return '自行決定是否下載';
}

/* wang 原則：下載前不預判相容／不相容，只標未確認；
   實際能否載入以啟動後 llama.cpp 訊息為準。 */
function compatLabel(compat) {
  return '未確認（啟動後以 llama.cpp 為準）';
}
function compatText(compat) {
  if (!compat) return '相容性無法確認（尚未檢查或檔頭讀不到）';
  const reasons = (compat.reasons || []).join('；');
  return compatLabel(compat) + (reasons ? '：' + reasons : '');
}
function compatBadgeHtml(compat) {
  const cls = 'aux-compat-unknown';
  return '<span class="aux-compat-badge ' + cls + '">' +
    esc(compatLabel(compat)) + '</span>';
}
async function fetchAuxCompat(mainRef, auxRefs) {
  if (!window.api || !window.api.modelAuxCompat || !auxRefs.length) return [];
  try {
    const r = await window.api.modelAuxCompat({
      main: mainRef, auxes: auxRefs, token: prefs().hfToken || '' });
    return (r && r.results) || [];
  } catch (e) { return []; }
}
/* 已下載輔助檔相容結果快取（mainPath|auxPath -> compat），
   模型管理卡片標示用；查完重繪一次，不重複查。 */
const localCompatCache = new Map();
const localCompatPending = new Set();
function localCompatOf(m, auxPath) {
  return localCompatCache.get(m.path + '|' + auxPath) || null;
}
function ensureLocalCompat(m, auxFiles) {
  const todo = auxFiles.filter(x =>
    !localCompatCache.has(m.path + '|' + x.path) &&
    !localCompatPending.has(m.path + '|' + x.path));
  if (!todo.length || !window.api || !window.api.modelAuxCompat) return;
  todo.forEach(x => localCompatPending.add(m.path + '|' + x.path));
  fetchAuxCompat({ path: m.path },
    todo.map(x => ({ path: x.path,
      kind: classifyModelFile(x.name, x.gguf).auxType === 'adapter'
        ? 'lora' : classifyModelFile(x.name, x.gguf).auxType })))
    .then(results => {
      todo.forEach((x, i) => {
        localCompatPending.delete(m.path + '|' + x.path);
        localCompatCache.set(m.path + '|' + x.path, results[i] || null);
      });
      if (panel && !panel.hidden) renderLocal();
    });
}
/* 運行中輔助檔狀態（llama.cpp 回報）：已載入／已選未載入請重啟／
   不相容／無法確認。runningInf.auxState 由後端探測產生。 */
function runningAuxStatusText(m, kind, selectedPath) {
  if (!selectedPath) return '';
  if (!runningInf || !runningInf.running || runningInf.kind !== 'llama' ||
      runningInf.model !== m.name)
    return '已選用，啟動模型後載入';
  const st = runningInf.auxState && runningInf.auxState[kind];
  if (!st) return '無法確認是否已載入（llama.cpp 未回報）';
  const selName = selectedPath === '__builtin__' ? '內建 MTP'
    : String(selectedPath).replace(/\\/g, '/').split('/').pop();
  if (st.name && st.name !== selName)
    return '已選但未載入，請停止後重新啟動';
  if (st.status === 'loaded') return '已載入（llama.cpp 回報）';
  if (st.status === 'selected-not-loaded')
    return '已選但未載入，請停止後重新啟動';
  if (st.status === 'incompatible') return '不相容：' + st.reason;
  return '無法確認是否已載入（llama.cpp 未回報）';
}

function pairedAux(m, list, auxType) {
  const dirOf = p => String(p || '').replace(/\\/g, '/').replace(/\/[^/]*$/, '');
  return (list || localModels).find(x => {
    const c = classifyModelFile(x.name, x.gguf);
    return c.kind === 'aux' && c.auxType === auxType && !x.partial &&
      ((m.repoFolder && x.repoFolder === m.repoFolder) ||
       (m.path && x.path && dirOf(x.path) === dirOf(m.path)));
  }) || null;
}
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
let startingModel = null; /* 啟動中的模型名（狀態卡/清單徽章用） */
let lastStatus = null;    /* 最近一次 modelStatus 結果（狀態卡重繪用） */
let lastDownload = null;  /* 最近一次下載進度欄位（狀態卡/進度區用） */
let detectedGpus = [];
let gpusDetected = false; /* 偵測完成前不可誤報「未偵測到 GPU」（#46 截圖矛盾） */
let deviceMsgShown = false;
/* wang 2026-12-27：模型載入完成半透明提示，3 秒自動消失、不擋操作。 */
let modelLoadedToastTimer = null;
let modelLoadedToastKey = '';
let modelLoadedToastAt = 0;
function showModelLoadedToast(modelName) {
  const name = String(modelName || '').trim();
  const now = Date.now();
  if (name && name === modelLoadedToastKey && now - modelLoadedToastAt < 3000) return;
  modelLoadedToastKey = name; modelLoadedToastAt = now;
  let el = document.getElementById('model-loaded-toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'model-loaded-toast';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    document.body.appendChild(el);
  }
  el.textContent = '模型載入完成' + (name ? '：' + name : '');
  el.classList.remove('model-loaded-toast-hide');
  el.classList.add('model-loaded-toast-show');
  if (modelLoadedToastTimer) clearTimeout(modelLoadedToastTimer);
  modelLoadedToastTimer = setTimeout(() => {
    el.classList.remove('model-loaded-toast-show');
    el.classList.add('model-loaded-toast-hide');
    modelLoadedToastTimer = setTimeout(() => { el.remove(); }, 350);
  }, 3000);
}
window.showModelLoadedToast = showModelLoadedToast;
function deviceLabel() {
  const mode = prefs().aiDeviceMode || 'auto';
  if (mode === 'cpu') return 'CPU';
  if (!gpusDetected)
    return prefs().aiGpuName
      ? 'GPU：' + prefs().aiGpuName + '（偵測顯示卡中…）'
      : 'GPU（偵測顯示卡中…）';
  if (!detectedGpus.length) return 'CPU（未偵測到 GPU）';
  const idx = Math.min(prefs().aiGpuIndex || 0, detectedGpus.length - 1);
  return 'GPU：' + detectedGpus[idx].name;
}
function syncDeviceUi() {
  if (!panel) return;
  const mode = prefs().aiDeviceMode || 'auto';
  const sel = $('#mm-device-mode', panel);
  if (sel) sel.value = mode;
  panel.querySelectorAll('[data-device-mode]').forEach(b => {
    const on = b.dataset.deviceMode === mode;
    b.classList.toggle('mm-seg-on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  const dc = $('#mm-device-current', panel);
  if (dc) dc.textContent = '目前選擇：' + deviceLabel();
  if (deviceMsgShown) {
    const el = $('#mm-msg', panel);
    if (el) el.textContent =
      '執行裝置已設定（隨選即時儲存，下次啟動模型生效）：' + deviceLabel();
  }
}
/* 裝置選擇 read-modify-write：只寫裝置鍵到最新儲存的 prefs，
   避免整包舊 prefs 覆蓋其他設定、或被其他整包儲存蓋掉選擇。 */
async function saveDevicePrefs() {
  const p = prefs();
  let latest = {};
  try {
    const s = await window.api.storeGet();
    latest = (s && s.prefs) || {};
  } catch (e) { /* 讀不到就以目前 prefs 為底 */ }
  const merged = Object.assign({}, latest, p, {
    aiDeviceMode: p.aiDeviceMode || 'auto',
    aiGpuIndex: p.aiGpuIndex || 0,
    aiGpuName: p.aiGpuName || '',
    aiGpuLayers: p.aiGpuLayers === undefined ? 999 : p.aiGpuLayers
  });
  B.store.prefs = merged;
  await window.api.storeSet({ prefs: merged });
}
function renderGpus(status) {
  detectedGpus = (status && status.gpus) || [];
  gpusDetected = true;
  /* 記住的是哪一顆卡（名稱），序號因驅動/插槽變動時自動對回同一顆 */
  if (prefs().aiGpuName && detectedGpus.length) {
    const byName = detectedGpus.findIndex(g => g.name === prefs().aiGpuName);
    if (byName >= 0 && byName !== (prefs().aiGpuIndex || 0)) {
      prefs().aiGpuIndex = byName;
      saveDevicePrefs().catch(() => {});
    }
  }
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
    ? '偵測到 ' + detectedGpus.length + ' 顆顯示卡，自動模式會用顯示卡跑（' +
      deviceLabel() + '，快很多）。' + (hasGpuRuntime
        ? 'GPU 版已內建，不用另外下載。'
        : '內建引擎缺 GPU 後端（檔案可能遺失），啟動時會提示修復。')
    : '未偵測到顯示卡，將用 CPU 處理器執行（較慢）。若有顯卡，請確認驅動已安裝後按「重新整理狀態」。';
  syncDeviceUi();
  const vb = panel && $('#mm-runtime-vulkan', panel);
  if (vb) vb.textContent = hasGpuRuntime
    ? '內建引擎：CPU＋GPU 已就緒'
    : '內建引擎：GPU 後端缺失（見詳細資訊）';
  window.dispatchEvent(new CustomEvent('ai-device-changed',
    { detail: { source: 'model-manager', gpus: detectedGpus } }));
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
/* #137：AI 面板下方推論狀態與上方「目前模型」必須同源。
   由 model-inference-changed 事件直接更新，不受模型管理面板
   開/關影響（舊版只在 refreshStatus 寫入，面板未開時不刷新，
   切換/停止後下方仍停在舊模型）。停止（running=false）即清空。 */
function updatePaneStatus(inf) {
  const paneStatus = $('#mm-pane-status');
  if (!paneStatus) return;
  paneStatus.textContent = inf && inf.running
    ? '本機推論執行中：' + (inf.kind === 'llama' ? 'llama-server' : 'Ollama') +
      '（' + inf.model + '）'
    : '';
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
  const slot = page.querySelector('#mm-prefs-slot');
  (slot || page).appendChild(row);
  (slot || page).appendChild(hint);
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
     '<div class="mm-head"><h3>本機模型</h3>' +
    '<button id="mm-close">關閉</button></div>' +
    '<p class="hint">在本機跑 AI，文件內容不出這台電腦。下載模型只在你按下按鈕時連網。</p>' +
    '<div class="mm-tabs" role="tablist" aria-label="本機模型設定分類">' +
    '<button type="button" role="tab" data-mm-tab="status" class="mm-tab mm-tab-on" aria-selected="true">目前狀態</button>' +
    '<button type="button" role="tab" data-mm-tab="device" class="mm-tab" aria-selected="false">AI 跑在哪裡</button>' +
    '<button type="button" role="tab" data-mm-tab="mine" class="mm-tab" aria-selected="false">我的模型</button>' +
    '<button type="button" role="tab" data-mm-tab="recommend" class="mm-tab" aria-selected="false">推薦下載</button>' +
    '<button type="button" role="tab" data-mm-tab="search" class="mm-tab" aria-selected="false">搜尋下載</button>' +
    '<button type="button" role="tab" data-mm-tab="advanced" class="mm-tab" aria-selected="false">進階設定</button></div>' +

    '<section class="mm-tab-pane" data-mm-pane="status">' +
    '<h4 class="mm-step"><span class="mm-step-no">1</span>目前狀態</h4>' +
    '<div id="mm-status" class="mm-box mm-status-card">尚未查詢…</div>' +
    vcHelpHtml() +
    '<div id="mm-error-box" class="mm-error-box" hidden>' +
    '<div class="mm-progress-head"><b>啟動失敗詳情</b>' +
    '<button id="mm-copy-error">複製錯誤詳情</button></div>' +
    '<pre id="mm-error-detail"></pre>' +
    '<p class="hint">把這段貼給支援人員或回報 Issue，能直接看出真因' +
    '（不含 HF token / API 金鑰）。</p></div>' +
    '<div class="row"><button id="mm-refresh">重新整理狀態</button>' +
    '<button id="mm-stop" disabled>停止推論</button></div>' +
    /* 下載進度放在狀態卡下方常駐顯示，不藏在摺疊區裡 */
    '<div id="mm-progress-wrap" class="mm-progress-card" hidden>' +
    '<div class="mm-progress-head"><b id="mm-progress-title">下載進度</b>' +
    '<span id="mm-progress-percent" class="mm-chip"></span></div>' +
    '<div class="mm-progress"><div id="mm-progress-fill"></div></div>' +
    '<div class="mm-progress-grid">' +
    '<span>檔案：<b id="mm-progress-file">—</b></span>' +
    '<span>大小：<b id="mm-progress-size">—</b></span>' +
    '<span>速度：<b id="mm-progress-speed">—</b></span>' +
    '<span>續傳：<b id="mm-progress-resume">中斷後可續傳（保留 .part 檔）</b></span>' +
    '</div>' +
    '<div class="row"><span id="mm-progress-text" class="hint"></span>' +
    '<button id="mm-cancel">取消</button></div></div></section>' +

    '<section class="mm-tab-pane" data-mm-pane="device" hidden>' +
    '<h4 class="mm-step"><span class="mm-step-no">2</span>AI 跑在哪裡？</h4>' +
    '<div class="mm-seg" role="group" aria-label="AI 執行裝置">' +
    '<button type="button" data-device-mode="auto">自動（推薦）</button>' +
    '<button type="button" data-device-mode="gpu">GPU 顯示卡</button>' +
    '<button type="button" data-device-mode="cpu">CPU 處理器</button></div>' +
    '<select id="mm-device-mode" hidden aria-hidden="true" tabindex="-1">' +
    '<option value="auto">自動（有 GPU 用 GPU）</option>' +
    '<option value="gpu">GPU</option>' +
    '<option value="cpu">CPU</option></select>' +
    '<div class="row"><label>哪一顆顯示卡</label><select id="mm-gpu-select"></select>' +
    '<span id="mm-runtime-vulkan" class="mm-chip">內建引擎：CPU＋GPU</span></div>' +
    '<p class="hint" id="mm-gpu-hint">偵測顯示卡中…</p>' +
    '<p class="hint"><span id="mm-device-current" class="mm-chip"></span> ' +
    '隨選即時儲存，下次啟動模型生效（執行中的模型不會被中斷）。GPU 版已內建，不用另外下載。</p></section>' +

    '<section class="mm-tab-pane" data-mm-pane="mine" hidden>' +
     '<h4 class="mm-step"><span class="mm-step-no">3</span>我的模型</h4>' +
    '<p class="hint mm-relation">按「啟動」後才會成為目前模型（<b>使用中</b>），總結/翻譯/對話才會用它。切換模型時會先停舊的再啟動新的。</p>' +
    '<div id="mm-local" class="mm-box">載入中…</div></section>' +

    '<section class="mm-tab-pane" data-mm-pane="recommend" hidden>' +
    '<h4 class="mm-step"><span class="mm-step-no">4</span>推薦下載</h4>' +
    '<p class="hint">不知道選哪個先用這些，gemma-4-E2B 為優先推薦。</p>' +
    '<div id="mm-recommended" class="mm-box">載入中…</div></section>' +

    '<section class="mm-tab-pane" data-mm-pane="search" hidden>' +
    '<h4 class="mm-step"><span class="mm-step-no">5</span>搜尋下載</h4>' +
    '<div class="row"><input id="mm-search" type="text" placeholder="輸入關鍵字，例如 gemma-4、llama（留空看熱門）">' +
    '<select id="mm-sort">' +
    '<option value="downloads">依下載量</option>' +
    '<option value="likes">依讚數</option>' +
    '<option value="lastModified">依最近更新</option></select>' +
    '<button id="mm-search-btn">搜尋</button></div>' +
    '<div id="mm-results" class="mm-box mm-scroll">尚未搜尋。</div>' +
    '<div id="mm-files"></div></section>' +

    '<section class="mm-tab-pane" data-mm-pane="advanced" hidden>' +
    '<h4 class="mm-step"><span class="mm-step-no">6</span>進階設定</h4>' +
    '<h4>顯示卡進階</h4>' +
    '<div class="row"><label>GPU layers</label>' +
    '<input id="mm-gpu-layers" type="number" min="0" max="999" style="width:80px" ' +
    'title="999=全部層放 GPU（最快）；VRAM 不足時調小">' +
    '<span class="hint">模型放幾層到顯示卡，預設 999＝全部（最快）；顯示卡記憶體不足時調小。</span></div>' +
    '<h4>Ollama 模型</h4>' +
    '<div class="row"><label>Ollama 模型名</label>' +
    '<input id="mm-ollama-model" type="text" placeholder="例如 gemma3:4b">' +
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
    '<button id="mm-server-save">儲存</button>' +
    '<button id="mm-server-open">開啟存放資料夾</button></div>' +
    '<p class="hint" id="mm-server-path-hint">llama.cpp 存放路徑與下載偵測狀態見上方狀態卡；' +
    '未填路徑時自動偵測內建版／一鍵下載版。</p>' +
    '<div class="row"><label>llama port</label>' +
    '<input id="mm-port" type="number" min="1024" max="65535" style="width:90px">' +
    '<button id="mm-port-save">儲存</button></div>' +
    '<div class="row"><button id="mm-runtime-install">一鍵下載 llama-server（約 30 MB，CPU+GPU）</button></div>' +
    '<p class="hint" id="mm-runtime-hint">還沒有 llama-server 也沒關係：按上面按鈕，' +
    '程式會從 llama.cpp 官方 GitHub Releases（ggml-org/llama.cpp，MIT 授權）下載固定版本 ' +
    'Windows CPU x64 包、驗證 SHA-256 後自動設定路徑，下載完就能按模型的「啟動」。' +
    '也可以手動指定路徑，或改用 Ollama（https://ollama.com）。</p></section>' +
    '<p class="hint mm-msg" id="mm-msg" role="status"></p>' +
    '</div>';
  document.body.appendChild(back);
  panel = back;

  $('#mm-close', back).addEventListener('click', () => { back.hidden = true; });
  back.querySelectorAll('[data-mm-tab]').forEach(btn =>
    btn.addEventListener('click', () => {
      back.querySelectorAll('[data-mm-tab]').forEach(b => {
        const on = b === btn;
        b.classList.toggle('mm-tab-on', on);
        b.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      back.querySelectorAll('[data-mm-pane]').forEach(pane => {
        pane.hidden = pane.dataset.mmPane !== btn.dataset.mmTab;
      });
    }));
  back.addEventListener('click', (e) => { if (e.target === back) back.hidden = true; });
  $('#mm-vc-link', back).addEventListener('click', openVcDownload);
  $('#mm-copy-error', back).addEventListener('click', copyErrorDetail);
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
  back.querySelectorAll('[data-device-mode]').forEach(b =>
    b.addEventListener('click', () => {
      const sel = $('#mm-device-mode', back);
      sel.value = b.dataset.deviceMode;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }));
  const saveDevice = async () => {
    prefs().aiDeviceMode = $('#mm-device-mode', back).value;
    /* 偵測未完成時下拉是空的，不可把已記住的顯示卡序號/名稱洗成 0 */
    if (gpusDetected && detectedGpus.length) {
      const idx = Math.min(
        parseInt($('#mm-gpu-select', back).value, 10) || 0,
        detectedGpus.length - 1);
      prefs().aiGpuIndex = idx;
      prefs().aiGpuName = detectedGpus[idx].name;
    }
    const layers = parseInt($('#mm-gpu-layers', back).value, 10);
    prefs().aiGpuLayers = (layers >= 0 && layers <= 999) ? layers : 999;
    await saveDevicePrefs();
    deviceMsgShown = true;
    syncDeviceUi();
    /* 與 AI 面板模型狀態同步同一份 GPU/CPU 選擇 */
    window.dispatchEvent(new CustomEvent('ai-device-changed',
      { detail: { source: 'model-manager', gpus: detectedGpus } }));
    msg('執行裝置已設定（隨選即時儲存，下次啟動模型生效）：' + deviceLabel());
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
  $('#mm-server-open', back).addEventListener('click', async () => {
    const manual = $('#mm-server-path', back).value.trim();
    const rt = (lastStatus && lastStatus.llamaRuntime) || {};
    const llama = (lastStatus && lastStatus.llamaServer) || {};
    const target = manual || llama.path || rt.path || rt.bundledPath ||
      rt.downloadedPath || '';
    if (!target) {
      msg('尚未偵測到 llama.cpp 存放路徑（內建版未偵測到、一鍵下載版未下載）；' +
        '預定下載位置：' + (rt.expectedPath || '（未知）'));
      return;
    }
    await openLlamaFolder(target);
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
  syncDeviceUi(); /* 重開面板立即還原上次選擇，不等偵測完成 */
  await refreshAll();
}

async function refreshAll() {
  await Promise.all([refreshStatus(), refreshLocal()]);
}


/* llama.cpp 存放路徑 + 開啟資料夾按鈕（#78 併案）：路徑不存在時
   只顯示預定位置、不給按鈕，避免按了才報錯。 */
function llamaPathRow(label, state, pathText, openTarget) {
  return '<div class="mm-llama-row"><span>' + esc(label) + '：<b>' +
    esc(state) + '</b></span>' +
    (pathText ? '<span class="mm-path" title="' + esc(pathText) + '">' +
      esc(pathText) + '</span>' : '') +
    (openTarget ? '<button type="button" data-open-folder="' +
      esc(openTarget) + '">開啟資料夾</button>' : '') + '</div>';
}
async function openLlamaFolder(target) {
  try {
    if (!window.api.openFolder) throw new Error('此版本後端不支援開啟資料夾，請更新程式。');
    await window.api.openFolder(target);
    msg('已開啟資料夾：' + target);
  } catch (e) { msg('開啟資料夾失敗：' + errText(e)); }
}

/* 狀態卡（#46）：目前模型一眼看懂——使用中/啟動中/未啟動、引擎、裝置、
   端點、已下載數、下載進度；已下載與使用中的關係寫清楚。 */
function renderStatusCard(s) {
  const box = panel && $('#mm-status', panel);
  if (!box || !s) return;
  const inf = s.inference || {};
  const llama = s.llamaServer || {};
  const ollama = s.ollama || {};
  const ollamaModels = ollama.models || [];
  const downloaded = localModels.filter(m => !m.partial && !isAuxModelFile(m.name));
  const partials = localModels.filter(m => m.partial && !isAuxModelFile(m.name));
  const state = startingModel ? 'starting' : (inf.running ? 'running' : 'idle');
  const badge = state === 'starting' ? '啟動中'
    : state === 'running' ? '使用中' : '未啟動';
  const currentName = startingModel || (inf.running ? inf.model : '') ||
    '尚未啟動任何模型';
  const engine = inf.running
    ? (inf.kind === 'llama' ? 'llama-server（llama.cpp）' : 'Ollama')
    : (startingModel ? '啟動中…' : '—');
  const device = inf.running && inf.kind === 'llama'
    ? (inf.deviceNote || (inf.device === 'gpu' ? 'GPU 執行' : 'CPU 執行'))
    : deviceLabel();
  const endpoint = inf.running
    ? (inf.kind === 'llama' ? 'http://localhost:' + inf.port + '/v1' : inf.baseUrl)
    : '—';
  const dl = lastDownload;
  let html =
    '<div class="mm-status-head">' +
    '<span class="mm-dot mm-dot-' + state + '" aria-hidden="true"></span>' +
    '<div class="mm-status-current"><span class="hint">目前模型</span>' +
    '<b id="mm-current-model">' + esc(currentName) + '</b></div>' +
    '<span class="mm-badge mm-badge-' + state + '" id="mm-current-badge">' +
    badge + '</span></div>' +
    '<div class="mm-chips">' +
    '<span class="mm-chip">執行裝置 <b>' + esc(device) + '</b></span>' +
    '<span class="mm-chip">內建引擎 <b>' + (llama.found
      ? ((s.llamaRuntime && s.llamaRuntime.bundledHasGpu)
        ? 'CPU＋GPU 已就緒' : '已就緒') : '尚未安裝') + '</b></span>' +
    '<span class="mm-chip">已下載模型：<b>' + downloaded.length + ' 個</b>' +
    (partials.length ? '（另有 ' + partials.length + ' 個未完成，可續傳）' : '') +
    '</span></div>' +
    '<details class="mm-details" id="mm-status-details">' +
    '<summary>詳細資訊（引擎路徑 / 端點 / Ollama）</summary>' +
    '<div class="mm-status-grid">' +
    '<span>引擎：<b>' + esc(engine) + '</b></span>' +
    '<span>端點：<b>' + esc(endpoint || '—') + '</b></span>' +
    '<span>llama-server：<b>' + (llama.found
      ? '已就緒' + (llama.path ? '（' + esc(llama.path) + '）' : '')
      : '尚未安裝') + '</b></span>' +
    '<span>Ollama：<b>' + (ollama.running
      ? '執行中（' + esc(ollama.url || '') + '），已有模型：' +
        (ollamaModels.length ? esc(ollamaModels.join('、')) : '（尚無）')
      : '未偵測到（' + esc(ollama.url || 'http://localhost:11434') + '）') +
    '</b></span></div>';
  /* llama.cpp 存放路徑與下載偵測狀態（#78 併案）：內建/一鍵下載 CPU/
     GPU Vulkan 分開標明已偵測或未下載，不再只寫「已就緒」。 */
  const rt = s.llamaRuntime || {};
  const vk = rt.vulkan || {};
  const curPath = llama.path || rt.path || '';
  html += '<div class="mm-llama-box" id="mm-llama-paths">' +
    '<b>llama.cpp 存放位置與下載偵測</b>' +
    llamaPathRow('目前使用', llama.found
      ? '已偵測到' + (llama.source ? '（' + llama.source + '）' : '')
      : '未偵測到（尚未安裝）', curPath, curPath) +
    llamaPathRow('內建版（CPU＋GPU）', rt.bundled ? '已偵測到（隨程式附帶）' : '未偵測到',
      rt.bundledPath || '', rt.bundledPath || '') +
    llamaPathRow('一鍵下載備援版', rt.downloaded ? '已下載' : '未下載',
      rt.downloaded ? (rt.downloadedPath || '') :
        (rt.expectedPath ? '預定位置：' + rt.expectedPath : ''),
      rt.downloaded ? (rt.downloadedPath || '') : '') +
    llamaPathRow('GPU 版（Vulkan）', vk.bundled ? '已內建（可使用）'
      : vk.installed ? '已下載（可使用）'
      : vk.downloaded ? '已下載但檔案不完整（缺 GPU 後端，請重新下載）' : '未下載',
      vk.installed || vk.downloaded ? (vk.path || '') :
        (vk.expectedPath ? '預定位置：' + vk.expectedPath : ''),
      (vk.installed || vk.downloaded) ? (vk.path || '') : '') +
    '</div></details>';
  if (llama.missingFiles && llama.missingFiles.length)
    html += '<div class="hint mm-files-warn">⚠ llama-server 檔案不齊全，缺少：' +
      esc(llama.missingFiles.join('、')) +
      '。請按「一鍵下載 llama-server」重新取得，或重新安裝本程式' +
      '（也可能是防毒軟體隔離了 DLL）。</div>';
  html += '<div class="hint mm-status-note">' + (state === 'running'
    ? '推論執行中，總結/翻譯/對話已切到此本機端點。要換模型，在下方已下載清單按另一個模型的「切換啟動」。'
    : state === 'starting'
      ? '模型載入中（大模型可能需數十秒），就緒後會自動切到此本機端點。'
      : '目前沒有本機推論在執行。「已下載」不等於使用中——在下方清單按模型的「啟動」，或啟動 Ollama 模型。') +
    '</div>';
  html += '<div class="hint" id="mm-status-download">' + (dl
    ? '下載進度：' + esc(dl.file || '') + '　' + esc(dl.sizeText || '') +
      (dl.percentText ? '（' + esc(dl.percentText) + '）' : '') +
      (dl.speedText ? '・' + esc(dl.speedText) : '') +
      (dl.resumeText ? '・' + esc(dl.resumeText) : '')
    : '下載進度：目前沒有下載進行中。') + '</div>';
  if (!llama.found)
    html += '<div class="row"><button id="mm-runtime-install-status">' +
      '一鍵下載 llama-server（約 30 MB，CPU+GPU）</button>' +
      '<span class="hint">官方 llama.cpp，自動取得後就能按模型的「啟動」；' +
      '或在進階設定手動指定路徑 / 改用 Ollama。</span></div>';
  box.innerHTML = html;
  const rtBtn = $('#mm-runtime-install-status', panel);
  if (rtBtn) rtBtn.addEventListener('click', () => installRuntime(true));
  box.querySelectorAll('[data-open-folder]').forEach(b =>
    b.addEventListener('click', () => openLlamaFolder(b.dataset.openFolder)));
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
    if (recommended.length) renderRecommended();
    const inf = s.inference || {};
    runningInf = inf.running ? inf : null;
    lastStatus = s;
    const ollama = s.ollama || {};
    if (localModels.length) renderLocal();
    renderStatusCard(s);
    const rt = s.llamaRuntime || {};
    const rh = $('#mm-runtime-hint', panel);
    if (rh && rt.version) rh.textContent = rt.installed
      ? 'llama-server 偵測狀態：' +
        (rt.bundled ? '內建版已偵測到（' + rt.bundledPath + '）' : '內建版未偵測到') + '；' +
        (rt.downloaded ? '一鍵下載版已下載（' + rt.downloadedPath + '）'
          : '一鍵下載版未下載（預定位置：' + (rt.expectedPath || '') + '）') + '；' +
        ((rt.vulkan && rt.vulkan.installed)
          ? 'GPU 版已下載（' + rt.vulkan.path + '）'
          : 'GPU 版未下載（預定位置：' + ((rt.vulkan && rt.vulkan.expectedPath) || '') + '）') +
        '。llama.cpp ' + rt.version + '，MIT 授權，來源 ' + rt.source +
        '。存放路徑與開啟資料夾按鈕在上方狀態卡。'
      : 'llama-server 偵測狀態：內建版未偵測到、一鍵下載版未下載（預定位置：' +
        (rt.expectedPath || '') + '）。還沒有也沒關係：按「一鍵下載 llama-server」，程式會從 llama.cpp 官方 ' +
        'GitHub Releases（' + rt.source + '，MIT 授權）下載固定版本 ' + rt.version +
        ' Windows Vulkan x64 包（約 30 MB，CPU+GPU）、驗證 SHA-256 後自動設定路徑，' +
        '下載完就能按模型的「啟動」。也可以手動指定路徑，或改用 Ollama。';
    const rib = $('#mm-runtime-install', panel);
    if (rib) rib.textContent = rt.installed
      ? '重新下載 llama-server（llama.cpp ' + (rt.version || '') + '）'
      : '一鍵下載 llama-server（約 30 MB，CPU+GPU）';
    $('#mm-stop', panel).disabled = !inf.running;
    window.dispatchEvent(new CustomEvent('model-inference-changed', { detail: inf }));
    updatePaneStatus(inf);
    const oh = $('#mm-ollama-hint', panel);
    if (oh) oh.textContent = ollama.running
      ? 'Ollama 已有模型：' + ((ollama.models || []).join('、') || '（尚無，pull 後自動下載）')
      : '未偵測到 Ollama：請先安裝並執行 Ollama（https://ollama.com），或改用 llama-server。';
  } catch (e) {
    box.textContent = '查詢狀態失敗：' + errText(e);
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
    if (lastStatus) renderStatusCard(lastStatus);
  } catch (e) {
    msg('讀取模型清單失敗：' + errText(e));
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

/* 依電腦規格推薦：RAM/GPU 顯存/CPU/磁碟逐項判定，標明理由與警告。
   verdict: best（最適合這台）/ ok（可以跑）/ tight（勉強）/ no（不建議） */
function modelVerdict(r, system, gpus) {
  const sys = system || {};
  const reasons = [], warnings = [];
  const size = r.sizeBytesApprox || 0;
  const ramGb = sys.ramTotalBytes ? sys.ramTotalBytes / 1e9 : null;
  const needRam = Math.max(r.ramGb || 0, size / 1e9 * 1.6 + 2);
  let score = 0, hardNo = false;
  if (ramGb == null) warnings.push('偵測不到記憶體大小，請自行確認至少 ' + Math.ceil(needRam) + ' GB');
  else if (ramGb >= needRam * 1.4) { reasons.push('記憶體 ' + ramGb.toFixed(0) + ' GB 充足（需約 ' + Math.ceil(needRam) + ' GB）'); score += 2; }
  else if (ramGb >= needRam) { reasons.push('記憶體 ' + ramGb.toFixed(0) + ' GB 夠用（需約 ' + Math.ceil(needRam) + ' GB）'); score += 1; }
  else if (ramGb >= size / 1e9 + 2) warnings.push('記憶體 ' + ramGb.toFixed(0) + ' GB 偏緊（建議 ' + Math.ceil(needRam) + ' GB），可能變慢或需關其他程式');
  else { warnings.push('記憶體 ' + ramGb.toFixed(0) + ' GB 不足（需約 ' + Math.ceil(needRam) + ' GB），容易載入失敗'); hardNo = true; }
  const gpu = (gpus || []).slice().sort((a, b) =>
    (b.vramBytes || 0) - (a.vramBytes || 0))[0];
  if (gpu && gpu.vramBytes) {
    const vramGb = gpu.vramBytes / 1e9;
    if (size <= gpu.vramBytes * 0.82) { reasons.push('顯存 ' + vramGb.toFixed(0) + ' GB 放得下整個模型，GPU 全速'); score += 3; }
    else if (size <= gpu.vramBytes * 1.25) { reasons.push('顯存 ' + vramGb.toFixed(0) + ' GB 接近模型大小，部分層放 GPU、其餘 CPU'); score += 1; }
    else warnings.push('顯存 ' + vramGb.toFixed(0) + ' GB 放不下 ' + fmtBytes(size) + ' 模型，多數層走 CPU 會慢');
  } else if (gpu) reasons.push('偵測到顯示卡 ' + gpu.name + '（顯存未知），可試 GPU 執行');
  else warnings.push('未偵測到顯示卡，只能用 CPU，速度較慢');
  const cores = sys.cpuCores || 0;
  if (cores && cores < 4 && size > 2.5e9) warnings.push('CPU 只有 ' + cores + ' 執行緒，跑這個大小會很慢');
  else if (cores >= 8) { reasons.push('CPU ' + cores + ' 執行緒足夠'); score += 1; }
  if (sys.diskFreeBytes != null) {
    if (sys.diskFreeBytes < size * 1.15) { warnings.push('模型資料夾磁碟只剩 ' + fmtBytes(sys.diskFreeBytes) + '，放不下 ' + fmtBytes(size) + '，請先清空間或換資料夾'); hardNo = true; }
    else if (sys.diskFreeBytes < size + 5e9) warnings.push('磁碟只剩 ' + fmtBytes(sys.diskFreeBytes) + '，下載後剩不多');
    else reasons.push('磁碟剩 ' + fmtBytes(sys.diskFreeBytes) + '，放得下');
  }
  /* 借鑑 llmfit 的四軸評分概念（自行實作，未打包其程式）：
     契合度／預估速度／品質／上下文。速度以記憶體頻寬粗估，
     只供選模型參考；實際能不能載入、實際速度以 llama.cpp 為準。 */
  const kvGb = r.kvGbPer8k || Math.max(0.25, size / 1e9 * 0.08);
  const estMemoryGb = size / 1e9 * 1.12 + kvGb + 0.7;
  const vramGb = gpu && gpu.vramBytes ? gpu.vramBytes / 1e9 : 0;
  const usableGb = Math.max(vramGb * 0.9, ramGb ? ramGb * 0.72 : 0);
  const fitRatio = usableGb ? estMemoryGb / usableGb : 9;
  const fitLevel = hardNo || fitRatio > 1.25 ? 'too-tight'
    : fitRatio <= 0.62 ? 'perfect' : fitRatio <= 0.88 ? 'good' : 'marginal';
  const runMode = vramGb && size <= gpu.vramBytes * 0.82 ? 'gpu'
    : vramGb && size <= gpu.vramBytes * 1.6 ? 'hybrid' : 'cpu';
  const activeRatio = r.paramsB && r.activeParamsB
    ? Math.min(1, r.activeParamsB / r.paramsB) : 1;
  const bytesPerTokenGb = Math.max(0.25, size / 1e9 * activeRatio);
  const bandwidthGb = runMode === 'gpu' ? 320 : runMode === 'hybrid' ? 110
    : Math.min(55, 18 + cores * 2.2);
  const estTps = Math.max(1, Math.round(bandwidthGb / bytesPerTokenGb));
  const fitScore = fitLevel === 'perfect' ? 40 : fitLevel === 'good' ? 34
    : fitLevel === 'marginal' ? 22 : 0;
  const speedScore = Math.min(25, Math.round(Math.log2(estTps + 1) * 4));
  const qualityScore = Math.round((r.qualityScore || 60) * 0.25);
  const suggestedContext = fitRatio <= 0.7 ? 16384 : fitRatio <= 1 ? 8192 : 4096;
  const contextScore = suggestedContext >= 16384 ? 10 : suggestedContext >= 8192 ? 8 : 5;
  const compositeScore = hardNo ? Math.min(39, fitScore + speedScore + qualityScore + contextScore)
    : fitScore + speedScore + qualityScore + contextScore;
  return { score, hardNo, reasons, warnings, fitLevel, runMode, estTps,
    estTpsLow: Math.max(1, Math.round(estTps * 0.6)),
    estTpsHigh: Math.round(estTps * 1.4), estMemoryGb: +estMemoryGb.toFixed(1),
    suggestedContext, compositeScore,
    level: hardNo ? 'no' : (warnings.length ? 'tight' : 'ok') };
}
/* 評分看裡面的量化版本，不看外面：同一個 repo 內 Q2 到 BF16 大小
   差好幾倍，外層搜尋結果只標參數量、不給分；點進檔案後每個量化檔
   以實際大小評分，品質再依量化精度調整（Q2 省空間但品質下降明顯，
   不能只因檔案小就最高分）。實際載入與速度以 llama.cpp 為準。 */
function parseParamsB(text) {
  const t = String(text || '');
  const active = t.match(/[-_]A(\d+(?:\.\d+)?)B\b/i);
  const m = t.match(/(\d+(?:\.\d+)?)\s*B\b/i);
  if (!m) return null;
  return { paramsB: parseFloat(m[1]),
    activeParamsB: active ? parseFloat(active[1]) : null };
}
function quantQualityFactor(name) {
  const tag = quantInfo(name).tag;
  if (tag === 'F32' || tag === 'BF16/F16') return 1;
  if (tag === 'Q8_0') return 0.98;
  if (tag === 'Q6') return 0.94;
  if (tag === 'Q5') return 0.90;
  if (tag === 'Q4_K_M') return 0.85;
  if (tag === 'Q4' || tag === 'NVFP4/FP4') return 0.82;
  if (tag === 'Q3/IQ3') return 0.72;
  if (tag === 'Q2/IQ2') return 0.55;
  if (tag === '低位元量化') return 0.42;
  return 0.8;
}
function fileVerdict(repoId, file, system, gpus) {
  if (!file || !file.size) return null;
  const p = parseParamsB((repoId || '') + ' ' + file.name) || {};
  const baseQuality = p.paramsB
    ? Math.min(95, 45 + Math.round(Math.log2(p.paramsB + 1) * 12)) : 60;
  return modelVerdict({
    sizeBytesApprox: file.size,
    ramGb: Math.ceil(file.size / 1e9 * 1.6 + 2),
    paramsB: p.paramsB, activeParamsB: p.activeParamsB,
    qualityScore: Math.round(baseQuality *
      quantQualityFactor(file.quant || file.name))
  }, system, gpus);
}
/* wang 2026-12-31：喜歡簡化示意圖的評選機制——一行評分＋右邊短註，
   不要長說明、不要一排標籤。勾選與下載按鈕照舊。 */
function quantShortNote(name) {
  const tag = quantInfo(name).tag;
  if (hasBuiltinMtp(name)) return '內建 MTP 加速';
  return { 'BF16/F16': '接近原始精度，最吃記憶體', F32: '原始精度，檔案非常大',
    'NVFP4/FP4': '需確認硬體支援', Q8_0: '精度高', Q6: '品質好',
    Q5: '品質與大小兼顧', Q4_K_M: '大小與品質平衡', Q4: '大小與品質平衡',
    'Q3/IQ3': '品質下降較明顯', 'Q2/IQ2': '品質下降明顯',
    '低位元量化': '品質下降明顯' }[tag] || '';
}
function auxShortNote(f) {
  const cls = classifyModelFile((f && f.name) || f || '');
  if (cls.auxType === 'mmproj') return '輔助檔・視覺 mmproj：讓主模型能看圖，不能單獨啟動';
  if (cls.auxType === 'mtp') return '輔助檔・MTP 加速：不能單獨啟動，須搭配主模型';
  if (cls.auxType === 'dflash') return '輔助檔・DFlash 加速：不能單獨啟動，須搭配主模型';
  if (cls.auxType === 'adapter') return '輔助檔・LoRA：不能單獨啟動，下載後不會自動套用';
  return '輔助檔・' + cls.label + '：不能單獨啟動';
}
function verdictLineText(v) {
  if (!v) return '';
  return '綜合分 ' + v.compositeScore +
    '　契合 ' + ({perfect:'非常合適',good:'合適',marginal:'勉強','too-tight':'太緊'}[v.fitLevel] || v.fitLevel) +
    ' · ' + ({gpu:'GPU 全速',hybrid:'GPU+CPU 混合',cpu:'CPU 執行'}[v.runMode]) +
    ' · 約 ' + v.estTpsLow + '–' + v.estTpsHigh + ' tok/s';
}
function verdictChipsHtml(v, rightNote) {
  if (!v) return '';
  return '<small class="mm-score-line"><span>' + esc(verdictLineText(v)) + '</span>' +
    (rightNote ? '<span class="mm-score-note">' + esc(rightNote) + '</span>' : '') +
    '</small>';
}
function specsSummary(system, gpus) {
  const sys = system || {};
  const gpu = (gpus || [])[0];
  const parts = [];
  if (!gpusDetected && !gpu) parts.push('顯示卡偵測中…');
  if (sys.ramTotalBytes) parts.push('記憶體 ' + fmtBytes(sys.ramTotalBytes) +
    (sys.ramFreeBytes ? '（可用 ' + fmtBytes(sys.ramFreeBytes) + '）' : ''));
  if (gpu || gpusDetected) parts.push(gpu ? '顯示卡 ' + gpu.name + (gpu.vramBytes ? '（顯存約 ' + fmtBytes(gpu.vramBytes) + '）' : '（顯存未知）')
    : '未偵測到顯示卡（CPU 執行）');
  if (sys.cpuCores) parts.push('CPU ' + (sys.cpuModel ? sys.cpuModel + '，' : '') + sys.cpuCores + ' 執行緒');
  if (sys.diskFreeBytes != null) parts.push('模型磁碟剩 ' + fmtBytes(sys.diskFreeBytes));
  return parts.join('；');
}
function renderRecommended() {
  const box = $('#mm-recommended', panel);
  if (!recommended.length) { box.textContent = '（無推薦清單）'; return; }
  const system = (lastStatus && lastStatus.system) || null;
  const gpus = (lastStatus && lastStatus.gpus) || detectedGpus;
  const verdicts = recommended.map(r => modelVerdict(r, system, gpus));
  /* 推薦順序即優先順序：第一個可跑的就是優先推薦（gemma-4-E2B） */
  let bestIdx = verdicts.findIndex(v => v.level !== 'no');
  const badge = (v, i) => i === bestIdx
    ? '<span class="mm-badge mm-badge-running">★ 優先推薦・最適合這台電腦</span>'
    : v.level === 'ok' ? '<span class="mm-badge mm-badge-downloaded">可以跑</span>'
    : v.level === 'tight' ? '<span class="mm-badge mm-badge-partial">勉強可跑</span>'
    : '<span class="mm-badge mm-badge-partial">不建議</span>';
  box.innerHTML =
    '<div class="mm-specs hint"><b>這台電腦規格：</b>' +
    esc(specsSummary(system, gpus) || '規格偵測中…') +
    '<br>速度僅供參考，實際載入與速度以 llama.cpp 為準。</div>' +
    recommended.map((r, i) => {
    const v = verdicts[i];
    return '<div class="mm-item"><div class="mm-item-main">' +
    '<b>' + esc(r.label) + '</b> ' + badge(v, i) + '<br>' +
    '<span class="hint">' + esc(r.note) + '</span>' +
    (v.warnings.length ? '<div class="hint mm-verdict-warn">⚠ ' + v.warnings.map(esc).join('；') + '</div>' : '') +
    verdictChipsHtml(v, '約 ' + fmtBytes(r.sizeBytesApprox) + '・授權 ' + r.license) +
    '</div>' +
    (isDownloaded(r.fileName)
      ? '<span class="mm-badge mm-badge-downloaded">已下載 ✓</span>'
      : '<button class="mm-btn-primary" data-rec="' + i + '">下載</button>') +
    '</div>'; }).join('');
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
  return /gemma[-_ ]?[34]|llava|qwen[^ ]*vl|vision|minicpm[-_ ]?v|moondream|pixtral|internvl|smolvlm|glimmer|[-_]e[24]b[-_]/i.test(t);
}
function pairedMmproj(m, list) { return pairedAux(m, list, 'mmproj'); }
function pairedDflash(m, list) { return pairedAux(m, list, 'dflash'); }
function pairedMtp(m, list) { return pairedAux(m, list, 'mtp'); }
function pairedLora(m, list) { return pairedAux(m, list, 'adapter'); }
function mmprojState(m, list) {
  const paired = pairedMmproj(m, list);
  /* 名字看不出是視覺模型、但同資料夾已有配對 mmproj（如 Muse-Glimmer
     名字不含 vision 關鍵字）：有配對檔就是多模態，不誤報。 */
  if (!isVisionModel(m) && !paired)
    return { vision: false, paired: null, missing: false };
  return { vision: true, paired, missing: !paired };
}
function dirOfPath(p) {
  return String(p || '').replace(/\\/g, '/').replace(/\/[^/]*$/, '');
}
async function supplementMmproj(model) {
  const repoId = model.repoId || decodeRepoFolder(model.repoFolder);
  if (!repoId) {
    msg('無法從資料夾名還原 repo，無法補下載 mmproj；請用搜尋重新下載主模型（系統會標註建議下載的視覺模型）。');
    return false;
  }
  let mmproj = null;
  try {
    const detail = await window.api.hfFiles({ repoId, token: prefs().hfToken || '' });
    mmproj = recommendedAux(detail.files, model.name, 'mmproj');
  } catch (e) {
    msg('查詢 mmproj 失敗：' + errText(e));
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
    '<p>★ 建議下載：將從 ' + esc(repoId) + ' 下載 <b>' + esc(mmproj.name) + '</b>（' +
    fmtBytes(mmproj.size) + '）到主模型同一資料夾（' +
    esc(dirOfPath(model.path) || model.repoFolder || '') +
    '，' + esc(auxRecommendReason(mmproj, model.name, 'mmproj')) + '），下載後請在已下載清單自行挑選使用。</p>', '補下載');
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
    msg('mmproj 補下載失敗：' + errText(e) + '。視覺功能仍不可用。');
    return false;
  }
}
/* 補下載輔助檔新排版（wang 2026-12-26 核准設計圖）：依視覺/加速/LoRA
   分組、每項一張卡片列（勾選、名稱＋說明小字、右大小＋★建議標籤），
   底部顯示已勾選數量與總大小。不預勾，仍自行挑選、不自動套用。 */
function auxDownloadHtml(pairs, model) {
  const groups = [
    { key: 'vision', title: '視覺模型', tag: '看圖用', types: ['mmproj'],
      side: pairs.some(x => x.type === 'mmproj' && x.have) ? '同資料夾已有同類輔助檔' : '' },
    { key: 'accel', title: '加速模型', tag: 'MTP 優先・DFlash 備選', types: ['mtp', 'dflash'],
      side: '二選一就好' },
    { key: 'lora', title: 'LoRA 模型', tag: '風格／專長微調', types: ['adapter'],
      side: pairs.some(x => x.type === 'adapter') ? '' : '目前無可用項目' },
    { key: 'other', title: '其他輔助檔', tag: '自行勾選', types: ['imatrix', 'tokenizer'], side: '' },
  ];
  const card = (x) => {
    const i = pairs.indexOf(x);
    const notes = [x.label,
      x.recommended ? auxRecommendReason(x.file, model.name, x.type) : quantInfo(x.file.name).note,
      auxPriorityNote(x.type, x.hasMtp),
      compatText(x.compat),
      isTinyAux(x.file) ? '太小疑似不適用' : '',
      x.have ? '同資料夾已有同類輔助檔' : ''].filter(Boolean);
    return '<label class="aux-dl-card' + (x.recommended ? ' aux-dl-rec' : '') + '">' +
      '<input type="checkbox" data-aux-sup="' + i + '">' +
      '<span class="aux-dl-main"><b>' + esc(x.file.name) + '</b>' +
      '<small>' + esc(notes.join('・')) + '</small></span>' +
      '<span class="aux-dl-meta"><span class="aux-dl-size">' + fmtBytes(x.file.size) + '</span>' +
      compatBadgeHtml(x.compat) +
      (x.recommended ? '<span class="aux-dl-badge">★ 建議下載</span>' : '') + '</span></label>';
  };
  let html = '<div class="aux-dl"><p class="aux-dl-intro">主模型：<b>' + esc(model.name) + '</b><br>' +
    '勾選你要下載的輔助檔，不勾就不下載。下載後到「我的模型」自行挑選，不會自動套用。</p>';
  for (const g of groups) {
    const items = pairs.filter(x => g.types.includes(x.type));
    if (!items.length && g.key !== 'lora') continue;
    html += '<div class="aux-dl-group"><div class="aux-dl-head"><b>' + g.title + '</b>' +
      '<span class="aux-dl-tag">' + g.tag + '</span>' +
      (g.side ? '<span class="aux-dl-side">' + g.side + '</span>' : '') + '</div>' +
      (items.length ? items.map(card).join('')
        : '<p class="aux-dl-empty">這個模型目前沒有可下載的 LoRA。下載後不會自動套用，要自行挑選，會多佔記憶體。</p>') +
      '</div>';
  }
  html += '<p class="aux-dl-foot">輔助檔不能單獨啟動，會存到主模型同一資料夾。' +
    '<span data-aux-dl-summary>已勾選 0 個，共約 0 B。</span></p></div>';
  return html;
}
/* 補下載輔助檔：列出 repo 內全部輔助檔，使用者自行勾選要下載哪個；
   系統只備註作用與建議（mmproj 視覺建議、MTP 優先、DFlash 備選二選一）。 */
async function supplementAuxAll(model) {
  const repoId = model.repoId || decodeRepoFolder(model.repoFolder);
  if (!repoId) {
    msg('無法從資料夾名還原 repo，無法補下載輔助檔；請用搜尋重新下載主模型（輔助檔可自行勾選）。');
    return false;
  }
  let pairs = [];
  try {
    const detail = await window.api.hfFiles({ repoId, token: prefs().hfToken || '' });
    const hasMtp = detail.files.some(f => classifyModelFile(f.name).auxType === 'mtp');
    pairs = detail.files
      .filter(f => classifyModelFile(f.name).kind === 'aux')
      .map(f => {
        const type = classifyModelFile(f.name).auxType;
        const rec = recommendedAux(detail.files, model.name, type);
        const isRec = !!(rec && rec.name === f.name && type !== 'adapter' &&
          !(type === 'dflash' && hasMtp && recommendedAux(detail.files, model.name, 'mtp')));
        return { type, label: classifyModelFile(f.name).label, file: f,
          recommended: isRec, hasMtp,
          have: type === 'mmproj' ? pairedMmproj(model)
            : type === 'dflash' ? pairedDflash(model)
            : type === 'mtp' ? pairedMtp(model)
            : type === 'adapter' ? pairedLora(model) : null };
      });
  } catch (e) {
    msg('查詢輔助檔失敗：' + errText(e));
    return false;
  }
  if (!pairs.length) {
    msg('這個 repo 沒有輔助檔可補下載。');
    return false;
  }
  /* #359 下載前核相容性：主模型用本機檔頭，輔助檔只抓 HF 檔頭 */
  const compatResults = await fetchAuxCompat({ path: model.path },
    pairs.map(x => ({ repoId, fileName: x.file.name,
      kind: x.type === 'adapter' ? 'lora' : x.type })));
  pairs.forEach((x, i) => { x.compat = compatResults[i] || null; });
  const ok = await B.showModal('補下載輔助檔（自行勾選）',
    auxDownloadHtml(pairs, model),
    '下載勾選的輔助檔', { onShow: () => {
      const summary = document.querySelector('[data-aux-dl-summary]');
      const update = () => {
        const chosen = pairs.filter(x => x.chosen);
        const total = chosen.reduce((s, x) => s + (Number(x.file.size) || 0), 0);
        if (summary) summary.textContent =
          '已勾選 ' + chosen.length + ' 個，共約 ' + fmtBytes(total) + '。';
      };
      document.querySelectorAll('[data-aux-sup]').forEach(cb => cb.addEventListener('change', () => {
        pairs[Number(cb.dataset.auxSup)].chosen = cb.checked;
        cb.closest('.aux-dl-card').classList.toggle('aux-dl-on', cb.checked);
        update();
      }));
      update();
    } });
  if (!ok) return false;
  const chosen = pairs.filter(x => x.chosen);
  if (!chosen.length) { msg('沒有勾選任何輔助檔，未下載。'); return false; }
  let done = 0;
  for (const x of chosen) {
    try {
      await runDownload(repoId, x.file.name, dirOfPath(model.path));
      done++;
    } catch (e) {
      msg(x.label + ' 補下載失敗：' + errText(e) + '。主模型仍可啟動。');
    }
  }
  await refreshLocal();
  if (done) msg('輔助檔補下載完成（' + done + ' 個），請在已下載清單自行挑選使用（★ 為建議）。');
  return done > 0;
}

/* 視覺/加速模型由使用者自行挑選，不自動配對；選擇存 localStorage */
function auxChoice(m) {
  try { return JSON.parse(localStorage.getItem('auxChoice:' + m.path) || '{}'); } catch (e) { return {}; }
}
function setAuxChoice(m, patch) {
  try { localStorage.setItem('auxChoice:' + m.path, JSON.stringify(Object.assign(auxChoice(m), patch))); } catch (e) {}
}
/* 家族鍵（與 model-manager.js familyKey 同規格）：加速檔與主模型
   家族不對應時在選單標示，啟動時後端也會略過並說明。 */
function auxFamilyKey(name) {
  return String(name || '').split(/[\\/]/).pop().toLowerCase()
    .replace(/\.gguf$/i, '')
    .replace(/(^|[-_])(dflash\d*|mtp|mmproj|draft|lora|adapter)(?=[-_]|$)/g, '$1')
    .replace(/[-_](ud-)?(iq\d+(_[a-z]+)?|q\d+(_k(_[msl])?|_\d)?|bf16|f16|f32|nvfp4)(?=[-_.]|$)/gi, '')
    .replace(/[-_]+/g, '-').replace(/^-|-$/g, '');
}
function auxApplicableUi(auxName, mainName, size) {
  if (size && size < 50 * 1024 * 1024) return false;
  const mk = auxFamilyKey(mainName), ak = auxFamilyKey(auxName);
  if (!mk || !ak) return false;
  if (ak === mk) return true;
  return Math.min(mk.length, ak.length) >= 4 &&
    (ak.includes(mk) || mk.includes(ak));
}
function auxOptions(m, types) {
  const dirOf = p => String(p || '').replace(/\\/g, '/').replace(/\/[^/]*$/, '');
  return localModels.filter(x => { const c = classifyModelFile(x.name, x.gguf);
    return c.kind === 'aux' && types.includes(c.auxType) && !x.partial &&
      ((m.repoFolder && x.repoFolder === m.repoFolder) || (m.path && x.path && dirOf(x.path) === dirOf(m.path))); });
}
function auxSelectHtml(m, i) {
  const ch = auxChoice(m);
  ensureLocalCompat(m, auxOptions(m, ['mmproj', 'dflash', 'mtp', 'adapter']));
  const visionOpts = auxOptions(m, ['mmproj']);
  const accelOpts = auxOptions(m, ['dflash','mtp']);
  const loraOpts = auxOptions(m, ['adapter']);
  const recVision = recommendedAux(visionOpts, m.name, 'mmproj');
  const recAccel = recommendedAccel(accelOpts, m.name);
  /* LoRA 列比照視覺/加速（wang 2026-12-26 截圖）：同家族才標 ★ 建議，
     仍自行挑選、不自動套用；無 LoRA 時整列照樣顯示。 */
  const recLoraCand = recommendedAux(loraOpts, m.name, 'adapter');
  const recLora = (recLoraCand && auxApplicableUi(recLoraCand.name, m.name, 0))
    ? recLoraCand : null;
  const opt = (list, cur, rec, kind) => '<option value="">不使用</option>' + list.map(x =>
    '<option value="' + esc(x.path) + '"' + (cur === x.path ? ' selected' : '') + '>' +
    (rec && x.path === rec.path ? '★ 建議・' : '') +
    esc(x.name) + '（' + fmtBytes(x.size) + '，' +
    compatLabel(localCompatOf(m, x.path)) +
    (isTinyAux(x) && !(localCompatOf(m, x.path) &&
        localCompatOf(m, x.path).status === 'compatible')
      ? '，太小疑似不適用'
      : kind === 'accel' && !auxApplicableUi(x.name, m.name, x.size) &&
          !(localCompatOf(m, x.path) &&
            localCompatOf(m, x.path).status === 'compatible')
        ? '，與主模型家族不對應，啟動時會略過'
        : kind === 'lora' && !auxApplicableUi(x.name, m.name, 0) &&
            !(localCompatOf(m, x.path) &&
              localCompatOf(m, x.path).status === 'compatible')
          ? '，與主模型家族可能不對應，套用失敗會自動不用 LoRA 啟動' : '') + '）</option>').join('');
  const recAccelType = recAccel ? classifyModelFile(recAccel.name).auxType : '';
  const deleteBtn = (kind, selectedPath) =>
    '<button type="button" class="mm-btn-danger" data-delete-aux="' + i +
    '" data-aux-kind="' + kind + '" title="刪除目前選到的檔案（只刪這個檔案）"' +
    (!selectedPath || selectedPath === '__builtin__' ? ' disabled' : '') + '>刪除</button>';
  /* 新排版（wang 2026-12-26 同意設計圖）：輔助檔獨立一區，
     視覺/加速/LoRA 三列對齊（標籤左、下拉中、刪除右），
     ★建議一行淡色小字放在下拉下方，不再擠成一團。 */
  const row = (label, attr, kind, optionsHtml, selectedPath, hintHtml) =>
    '<div class="mm-aux-row"><span class="mm-aux-label">' + label + '</span>' +
    '<select data-aux-' + attr + '="' + i + '" aria-label="' + label + '">' +
    optionsHtml + '</select>' + deleteBtn(kind, selectedPath) +
    '<span class="mm-aux-hint hint">' + hintHtml + '</span></div>';
  const statusHint = (kind, selectedPath) => {
    if (!selectedPath) return '';
    const compat = selectedPath === '__builtin__' ? null
      : localCompatOf(m, selectedPath);
    return '<br>' + esc(runningAuxStatusText(m, kind, selectedPath)) +
      (compat ? '・' + esc(compatText(compat)) : '');
  };
  return '<div class="mm-aux-select">' +
    '<div class="mm-aux-head"><b>輔助檔</b>' +
    '<span class="hint">自行挑選，不自動套用</span></div>' +
    row('視覺模型', 'vision', 'vision',
      opt(visionOpts, ch.mmprojPath, recVision, 'vision'), ch.mmprojPath,
      (recVision
        ? '★ 建議使用 ' + esc(recVision.name) + '（' +
          esc(auxRecommendReason(recVision, m.name, 'mmproj')) + '）'
        : '尚無可建議的 mmproj，可到搜尋下載自行勾選') +
      statusHint('vision', ch.mmprojPath)) +
    row('加速模型', 'accel', 'accel',
      (hasBuiltinMtp(m.name) ? '<option value="__builtin__"' + (ch.draftPath === '__builtin__' ? ' selected' : '') + '>內建 MTP</option>' : '') +
      opt(accelOpts, ch.draftPath, recAccel, 'accel'), ch.draftPath,
      (recAccel
        ? '★ 建議使用 ' + esc(recAccel.name) + '（' +
          (recAccelType === 'mtp' ? 'MTP 優先，較穩省記憶體' : 'DFlash 備選') +
          '；MTP 與 DFlash 選一種就好）'
        : '尚無可建議的 MTP/DFlash，可到搜尋下載自行勾選（MTP 優先）') +
      statusHint('accel', ch.draftPath)) +
    row('LoRA 模型', 'lora', 'lora',
      opt(loraOpts, ch.loraPath, recLora, 'lora'), ch.loraPath,
      (recLora
        ? '★ 建議使用 LoRA 模型：' + esc(recLora.name) + '（' +
          esc(auxRecommendReason(recLora, m.name, 'adapter')) + '）'
        : loraOpts.length
          ? '下載後不會自動套用；選了才套用，選「不使用」就不套用'
          : '尚無已下載的 LoRA，可到「搜尋下載」自行勾選；下載後不會自動套用') +
      statusHint('lora', ch.loraPath)) +
    '</div>';
}
function renderLocal() {
  const box = $('#mm-local', panel);
  if (!localModels.length) {
    box.textContent = '尚無已下載模型。先從推薦清單一鍵下載，或搜尋 HuggingFace。';
    return;
  }
  const visible = localModels.map((m, i) => ({ m, i })).filter(x => !isAuxModelFile(x.m.name, x.m.gguf));
  const stateOf = (m) => m.partial
    ? (downloadingFile === m.name ? 'downloading' : 'partial')
    : (runningInf && runningInf.kind === 'llama' && runningInf.model === m.name)
      ? 'running'
      : (startingModel === m.name ? 'starting' : 'downloaded');
  const badgeOf = (m) => ({
    downloading: '<span class="mm-badge mm-badge-starting">下載中</span>',
    partial: '<span class="mm-badge mm-badge-partial">未完成・可續傳</span>',
    running: '<span class="mm-badge mm-badge-running">使用中</span>',
    starting: '<span class="mm-badge mm-badge-starting">啟動中</span>',
    downloaded: '<span class="mm-badge mm-badge-downloaded">已下載</span>'
  })[stateOf(m)];
  box.innerHTML = visible.map(({ m, i }) => {
    const running = runningInf && runningInf.kind === 'llama' && runningInf.model === m.name;
    const hasAux = !!(pairedMmproj(m) || pairedDflash(m) || pairedMtp(m) || pairedLora(m));
    const auxPill = m.partial ? ''
      : hasAux ? '<span class="mm-aux-pill">● 輔助檔可用</span>'
      : mmprojState(m).missing
        ? '<span class="mm-aux-pill mm-aux-pill-warn">⚠ 多模態模型缺視覺 mmproj，視覺不可用</span>'
        : hasBuiltinMtp(m.name)
          ? '<span class="mm-aux-pill">● 內建 MTP 加速</span>' : '';
    const sizeText = m.partial
      ? (downloadingFile === m.name
        ? '下載中（已下載 ' + fmtBytes(m.partSize) + '）'
        : '未完成（已下載 ' + fmtBytes(m.partSize) + '，可續傳）')
      : fmtBytes(m.size);
    const footerLeft = m.partial
      ? '<button data-resume="' + i + '"' +
        (downloadingFile === m.name ? ' disabled' : '') + '>續傳下載</button>'
      : running
        ? '<span class="hint">運行中・埠 ' + runningInf.port + '</span>'
        : '<button data-mmproj="' + i + '">補下載輔助檔（視覺/加速/LoRA）</button>';
    const footerRight = (running
        ? '<button data-stop-model="' + i + '">停止</button>'
        : m.partial ? ''
        : '<button class="mm-btn-primary" data-start="' + i + '">' +
          (runningInf ? '切換啟動（先停舊）' : '啟動') + '</button>');
    return '<div class="mm-item mm-item-' + stateOf(m) + '">' +
    '<div class="mm-card-head">' + badgeOf(m) +
    '<div class="mm-card-title"><b>' + esc(m.name) + '</b>' +
    ((m.repoId || m.repoFolder)
      ? '<span class="mm-card-repo hint">' + esc(m.repoId || decodeRepoFolder(m.repoFolder)) + '</span>' : '') +
    '</div>' +
    '<div class="mm-card-meta"><span class="mm-card-size">' + sizeText + '</span>' +
    auxPill + '</div></div>' +
    (m.partial ? '' : auxSelectHtml(m, i)) +
    '<div class="mm-card-foot"><div class="mm-card-foot-left">' + footerLeft + '</div>' +
    '<div class="mm-card-foot-right">' +
    '<button class="mm-btn-danger" data-delete-model="' + i + '" title="刪除模型檔案（含 mmproj/dflash/mtp/LoRA 輔助檔）">刪除模型</button>' +
    footerRight + '</div></div></div>';
  }).join('');
  box.querySelectorAll('[data-delete-model]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const m = localModels[Number(btn.dataset.deleteModel)];
      if (!confirm('確定刪除模型「' + m.name + '」？同資料夾的 mmproj/dflash/mtp/LoRA 輔助檔也會一併刪除，無法復原。')) return;
      try {
        if (runningInf) await stopInference();
        await window.api.modelDelete({ path: m.path, dir: prefs().modelDir || '' });
        msg('已刪除模型：' + m.name);
        await refreshLocal();
      } catch (e) { msg('刪除失敗：' + errText(e)); }
    });
  });
  const syncDeleteAuxBtn = (sel, kind) => {
    const btn = sel.closest('.mm-aux-row') &&
      sel.closest('.mm-aux-row').querySelector('[data-delete-aux][data-aux-kind="' + kind + '"]');
    if (btn) btn.disabled = !sel.value || sel.value === '__builtin__';
  };
  box.querySelectorAll('[data-aux-vision]').forEach(sel => sel.addEventListener('change', () => {
    setAuxChoice(localModels[Number(sel.dataset.auxVision)], { mmprojPath: sel.value });
    syncDeleteAuxBtn(sel, 'vision');
    msg(sel.value ? '視覺模型已選：' + sel.options[sel.selectedIndex].text +
      (runningInf && runningInf.running ? '。已選但未載入，請停止後重新啟動' : '')
      : '視覺模型：不使用' +
      (runningInf && runningInf.running ? '。請停止後重新啟動才會生效' : ''));
  }));
  box.querySelectorAll('[data-aux-accel]').forEach(sel => sel.addEventListener('change', () => {
    setAuxChoice(localModels[Number(sel.dataset.auxAccel)], { draftPath: sel.value });
    syncDeleteAuxBtn(sel, 'accel');
    msg(sel.value ? '加速模型已選：' + sel.options[sel.selectedIndex].text +
      (runningInf && runningInf.running ? '。已選但未載入，請停止後重新啟動' : '')
      : '加速模型：不使用' +
      (runningInf && runningInf.running ? '。請停止後重新啟動才會生效' : ''));
  }));
  box.querySelectorAll('[data-aux-lora]').forEach(sel => sel.addEventListener('change', () => {
    setAuxChoice(localModels[Number(sel.dataset.auxLora)], { loraPath: sel.value });
    syncDeleteAuxBtn(sel, 'lora');
    msg(sel.value ? 'LoRA 已選，啟動時套用：' + sel.options[sel.selectedIndex].text +
      (runningInf && runningInf.running ? '。已選但未載入，請停止後重新啟動' : '')
      : 'LoRA：不使用' +
      (runningInf && runningInf.running ? '。請停止後重新啟動才會生效' : ''));
  }));
  box.querySelectorAll('[data-delete-aux]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const m = localModels[Number(btn.dataset.deleteAux)];
      const kind = btn.dataset.auxKind;
      const field = kind === 'vision' ? 'mmprojPath' : kind === 'accel' ? 'draftPath' : 'loraPath';
      const label = kind === 'vision' ? '視覺模型' : kind === 'accel' ? '加速模型' : 'LoRA 模型';
      const targetPath = auxChoice(m)[field] || '';
      if (!targetPath || targetPath === '__builtin__') return;
      const file = localModels.find(x => x.path === targetPath);
      const fileName = file ? file.name : targetPath.split(/[\\/]/).pop();
      if (!confirm('確定刪除' + label + '檔案「' + fileName + '」？只刪除這個檔案，不刪主模型和其他輔助檔，無法復原。')) return;
      try {
        if (runningInf) await stopInference();
        await window.api.modelDelete({ path: targetPath, dir: prefs().modelDir || '', auxOnly: true });
        for (const main of localModels.filter(x => !isAuxModelFile(x.name, x.gguf))) {
          const ch = auxChoice(main);
          const patch = {};
          for (const f of ['mmprojPath', 'draftPath', 'loraPath'])
            if (ch[f] === targetPath) patch[f] = '';
          if (Object.keys(patch).length) setAuxChoice(main, patch);
        }
        msg('已刪除' + label + '檔案：' + fileName);
        await refreshLocal();
      } catch (e) { msg('刪除失敗：' + errText(e)); }
    });
  });
  box.querySelectorAll('[data-start]').forEach(btn => {
    btn.addEventListener('click', () => startLlama(localModels[Number(btn.dataset.start)]));
  });
  box.querySelectorAll('[data-mmproj]').forEach(btn => {
    btn.addEventListener('click', () => supplementAuxAll(localModels[Number(btn.dataset.mmproj)]));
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
    box.innerHTML = results.map((r, i) => {
      const p = parseParamsB(r.id);
      return '<div class="mm-item mm-click" data-result="' + i + '"><div class="mm-item-main">' +
      '<b>' + esc(r.id) + '</b>' +
      (r.gated ? ' <span class="mm-badge">需同意授權</span>' : '') + '<br>' +
      '<span class="hint">下載 ' + fmtNum(r.downloads) + '・讚 ' + fmtNum(r.likes) +
      '・授權 ' + esc(r.license || '未標示') +
      (r.pipelineTag ? '・' + esc(r.pipelineTag) : '') + '</span>' +
      '<span class="mm-chips">' +
      (p ? '<span class="mm-chip">參數量 約 ' + p.paramsB + 'B' +
        (p.activeParamsB ? '（啟用 ' + p.activeParamsB + 'B）' : '') + '</span>' : '') +
      '<span class="mm-chip">點看檔案：依每個量化版本實際大小評分</span></span></div>' +
      '<span class="hint">看檔案 ›</span></div>'; }).join('');
    box.querySelectorAll('[data-result]').forEach(el => {
      el.addEventListener('click', () => showFiles(results[Number(el.dataset.result)]));
    });
  } catch (e) {
    box.textContent = '搜尋失敗：' + errText(e);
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
    /* 主模型單選、輔助檔多選勾選：依所選主模型標註建議，
       使用者自行決定下載哪個輔助檔，不預勾。 */
    const indexed = detail.files.map((f, i) => ({ f, i, cls: classifyModelFile(f.name) }));
    const auxes = indexed.filter(x => x.cls.kind === 'aux');
    const hasMtpFile = auxes.some(x => x.cls.auxType === 'mtp');
    const auxMark = (x, mainName) => {
      const rec = recommendedAux(detail.files, mainName, x.cls.auxType);
      const isRec = !!(rec && rec.name === x.f.name && x.cls.auxType !== 'adapter' &&
        !(x.cls.auxType === 'dflash' && hasMtpFile &&
          recommendedAux(detail.files, mainName, 'mtp')));
      if (isTinyAux(x.f)) return '太小疑似不適用';
      if (isRec) return '★ 建議下載';
      if (x.cls.auxType === 'dflash' && hasMtpFile) return '備選加速';
      return '自行勾選';
    };
    const fileSystem = (lastStatus && lastStatus.system) || null;
    const fileGpus = (lastStatus && lastStatus.gpus) || detectedGpus;
    /* 每個量化版本各自以實際大小＋量化品質評分並標最高分；
       順序與預選維持原習慣（Q4_K_M 平衡版優先），不因評分改預選。 */
    const mains = indexed.filter(x => x.cls.kind === 'main');
    const preferred = mains.find(x => quantInfo(x.f.quant || x.f.name).tag === 'Q4_K_M') ||
      mains[0] || null;
    const mainVerdicts = new Map(mains.map(x =>
      [x.i, fileVerdict(result.id, x.f, fileSystem, fileGpus)]));
    let bestMainIdx = null, bestMainScore = -1;
    mainVerdicts.forEach((v, i) => {
      if (v && v.compositeScore > bestMainScore) {
        bestMainScore = v.compositeScore; bestMainIdx = i;
      }
    });
    const fileOpt = (x) => {
      const isMain = x.cls.kind === 'main';
      const on = preferred && x.i === preferred.i;
      const v = isMain ? mainVerdicts.get(x.i) : null;
      return '<label class="mm-file-opt' + (on ? ' mm-file-on' : '') +
        (isMain ? '' : ' mm-file-aux') + '">' +
        (isMain
          ? '<input type="radio" name="mm-file-radio" value="' + x.i + '"' +
            (on ? ' checked' : '') + '>'
          : '<input type="checkbox" name="mm-aux-check" value="' + x.i + '">') +
        '<span class="mm-file-meta"><b>' + esc(x.f.name) + '</b> ' +
        '<span class="mm-badge' + (isMain ? ' mm-badge-downloaded' : ' mm-badge-partial') + '">' +
        esc(isMain ? '主模型' : '輔助檔・可勾選下載') + '</span>' +
        (isMain
          ? (verdictChipsHtml(v,
              (x.i === bestMainIdx && mains.length > 1 ? '★ 綜合分最高・' : '') +
              quantShortNote(x.f.quant || x.f.name)) ||
            '<small>' + esc(quantShortNote(x.f.quant || x.f.name)) + '</small>')
          : '<small class="mm-score-line"><span>' + esc(auxShortNote(x.f)) + '</span>' +
            '<span class="mm-score-note" data-aux-mark="' + x.i + '">' +
            esc(preferred ? auxMark(x, preferred.f.name) : '自行勾選') +
            '</span></small>') +
        (v && v.warnings.length
          ? '<small class="mm-verdict-warn">⚠ ' + esc(v.warnings.join('；')) + '</small>' : '') +
        '</span>' +
        '<b>' + fmtBytes(x.f.size) + '</b></label>';
    };
    box.innerHTML =
      '<h4>選擇檔案</h4>' +
      '<p class="hint">先選一個主模型（單選），再勾選要一起下載的輔助檔（可多選，不勾就不下載）。</p>' +
      (mains.length
        ? '<h5 class="mm-file-group">主模型（可獨立下載啟動）</h5>' + mains.map(fileOpt).join('')
        : '<p class="hint">這個 repo 沒有可獨立啟動的主模型檔案，只有輔助檔，無法下載使用。</p>') +
      (auxes.length
        ? '<h5 class="mm-file-group">輔助檔案（自行勾選要下載的，★ 為建議）</h5>' +
          auxes.map(fileOpt).join('')
        : '') +
      '<select id="mm-file-select" hidden aria-hidden="true" tabindex="-1">' +
      indexed.map(x =>
        '<option value="' + x.i + '"' + (x.cls.kind === 'aux' ? ' disabled' : '') +
        (preferred && x.i === preferred.i ? ' selected' : '') + '>' + esc(x.f.name) +
        '（' + fmtBytes(x.f.size) + (x.f.quant ? '・' + esc(x.f.quant) : '') +
        '・' + esc(x.cls.label) + '）</option>').join('') +
      '</select>' +
      '<div class="row"><button class="mm-btn-primary" id="mm-file-download"' +
      (mains.length ? '' : ' disabled') + '>下載選取的主模型＋已勾選輔助檔</button></div>' +
      '<p class="hint">授權：' + esc(detail.license || result.license || '未標示') +
      (detail.gated ? '・需同意授權 + HF token' : '') +
      '・下載可取消，取消後保留進度，下次自動續傳。<br>' +
      '速度僅供參考，實際載入與速度以 llama.cpp 為準。</p>';
    box.querySelectorAll('input[name="mm-file-radio"]').forEach(radio => {
      radio.addEventListener('change', () => {
        $('#mm-file-select', box).value = radio.value;
        const mainName = detail.files[Number(radio.value)].name;
        box.querySelectorAll('[data-aux-mark]').forEach(el => {
          const x = indexed[Number(el.dataset.auxMark)];
          el.textContent = auxMark(x, mainName);
        });
        box.querySelectorAll('.mm-file-opt').forEach(el =>
          el.classList.toggle('mm-file-on',
            el.querySelector('input').checked));
      });
    });
    box.querySelectorAll('input[name="mm-aux-check"]').forEach(cb => {
      cb.addEventListener('change', () => {
        cb.closest('.mm-file-opt').classList.toggle('mm-file-on', cb.checked);
      });
    });
    /* #359 檔案清單也標相容性（只抓檔頭）；換主模型重新檢查。
       不相容仍可勾選，只標警告；不預勾、不自動配對。 */
    const updateCompatMarks = async (mainName) => {
      const results = await fetchAuxCompat(
        { repoId: detail.id || result.id, fileName: mainName },
        auxes.map(x => ({ repoId: detail.id || result.id,
          fileName: x.f.name,
          kind: x.cls.auxType === 'adapter' ? 'lora' : x.cls.auxType })));
      auxes.forEach((x, i) => {
        const el = box.querySelector('[data-aux-mark="' + x.i + '"]');
        if (el) el.textContent = auxMark(x, mainName) + '・相容未確認';
      });
    };
    if (preferred && auxes.length) updateCompatMarks(preferred.f.name);
    box.querySelectorAll('input[name="mm-file-radio"]').forEach(radio => {
      radio.addEventListener('change', () => {
        updateCompatMarks(detail.files[Number(radio.value)].name);
      });
    });
    $('#mm-file-download', box).addEventListener('click', () => {
      const f = detail.files[Number($('#mm-file-select', box).value)];
      const auxFiles = Array.from(box.querySelectorAll('input[name="mm-aux-check"]:checked'))
        .map(cb => detail.files[Number(cb.value)].name);
      downloadWithConfirm(detail.id || result.id, f.name,
        { sizeBytesApprox: f.size, license: detail.license || result.license,
          gated: detail.gated, auxFiles });
    });
  } catch (e) {
    box.innerHTML = '<p class="hint">讀取檔案列表失敗：' + esc(errText(e)) + '</p>';
  }
}

/* ---------- 下載 ---------- */
/* 下載模型確認框（wang 2026-12-28「沒有被選取的選項,就不要顯示了,
   另外這個也要美化介面」）：檔案清單已先勾選輔助檔時，確認框只顯示
   已選項目（沒選的完全不顯示），卡片式可取消勾選；沒先選過的入口
   （推薦下載／續傳，known.auxFiles 不是陣列）仍列出全部輔助檔卡片
   讓使用者自行挑選，建議只標註、不預勾、不自動配對/套用。
   沿用補下載輔助檔的 aux-dl 卡片樣式與目前緊湊介面。 */
function downloadConfirmHtml(opts) {
  const auxPairs = opts.auxPairs || [];
  const hasPreselection = !!opts.hasPreselection;
  const visible = hasPreselection ? auxPairs.filter(x => x.chosen) : auxPairs;
  const chosen = auxPairs.filter(x => x.chosen);
  const total = (Number(opts.size) || 0) +
    chosen.reduce((sum, x) => sum + (Number(x.file.size) || 0), 0);
  const card = (x) => {
    const i = auxPairs.indexOf(x);
    const priority = auxPriorityNote(x.type, x.hasMtp);
    const notes = [priority.startsWith(x.label) ? '' : x.label, priority,
      x.recommended ? auxRecommendReason(x.file, opts.fileName, x.type) : '',
      isTinyAux(x.file) ? '太小疑似不適用' : ''].filter(Boolean);
    return '<label class="aux-dl-card' + (x.recommended ? ' aux-dl-rec' : '') +
      (x.chosen ? ' aux-dl-on' : '') + '">' +
      '<input type="checkbox" data-aux-dl="' + i + '"' +
      (x.chosen ? ' checked' : '') + '>' +
      '<span class="aux-dl-main"><b>' + esc(x.file.name) + '</b>' +
      '<small>' + esc(notes.join('・')) + '</small></span>' +
      '<span class="aux-dl-meta"><span class="aux-dl-size">' +
      fmtBytes(x.file.size) + '</span>' + compatBadgeHtml(x.compat) +
      (x.recommended ? '<span class="aux-dl-badge">★ 建議下載</span>' : '') +
      '</span></label>';
  };
  let html = '<div class="dl-confirm aux-dl">' +
    '<div class="dl-confirm-main">' +
    '<div class="dl-confirm-head"><div class="dl-confirm-title">' +
    '<b>' + esc(opts.fileName) + '</b>' +
    '<small>' + esc(opts.repoId) + '</small></div>' +
    '<span class="dl-confirm-size">' + (opts.exact ? '' : '約 ') +
    fmtBytes(opts.size) + '</span></div>' +
    '<div class="dl-confirm-meta">' +
    '<span>大小</span><span>' + (opts.exact ? '' : '約 ') +
    fmtBytes(opts.size) + '</span>' +
    '<span>授權</span><span>' +
    esc(opts.license || '未標示（請到模型頁確認）') + '</span>' +
    '<span>存到</span><span class="dl-confirm-path">' +
    esc(opts.saveTo || '預設模型資料夾') + '</span></div>' +
    (opts.gated
      ? '<p class="dl-confirm-warn">gated 模型：需已在 HuggingFace 同意授權且填 HF token，否則會下載失敗。</p>'
      : '') +
    '</div>';
  if (visible.length) {
    html += '<div class="aux-dl-group"><div class="aux-dl-head"><b>' +
      (hasPreselection ? '已選輔助檔' : '輔助檔（自行勾選）') + '</b>' +
      '<span class="aux-dl-tag">' +
      (hasPreselection ? '只顯示已勾選的' : '自行勾選') + '</span></div>' +
      '<p class="aux-dl-intro">' +
      (hasPreselection
        ? '只顯示你已勾選的輔助檔，沒勾選的不會下載；取消勾選就不下載這一項。'
        : '自行挑選要下載的輔助檔（★ 為建議，不勾就不下載；mmproj 是視覺模型、MTP 是優先建議的加速、DFlash 是備選加速，MTP 與 DFlash 選一種就好；LoRA 下載後不會自動套用，要自行挑選）。') +
      '</p>' + visible.map(card).join('') + '</div>';
  } else {
    html += '<p class="aux-dl-empty dl-confirm-none">未勾選輔助檔，只下載主模型。</p>';
  }
  html += '<p class="aux-dl-foot dl-confirm-foot">' +
    '<span data-dl-confirm-summary>總大小：約 ' + fmtBytes(total) +
    '（主模型＋已勾選輔助檔 ' + chosen.length + ' 個）</span><br>' +
    '<span class="hint">下載可取消，取消後保留 .part 檔，下次下載自動續傳。</span>' +
    '</p></div>';
  return html;
}
async function downloadWithConfirm(repoId, fileName, known) {
  if (busy) { msg('已有下載/啟動進行中，請等它完成或先取消。'); return; }
  /* 下載前即時抓實際大小與授權顯示（抓不到用已知約略值並註明） */
  const fileCls = classifyModelFile(fileName);
  /* 輔助檔可自行挑選下載，下載後在已下載清單自行選用 */
  let auxPairs = [];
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
    const hasMtp = detail.files.some(f => classifyModelFile(f.name).auxType === 'mtp');
    auxPairs = detail.files.filter(f => classifyModelFile(f.name).kind === 'aux')
      .map(f => ({ type: classifyModelFile(f.name).auxType,
        label: classifyModelFile(f.name).label, file: f, hasMtp,
        chosen: !!((known && known.auxFiles) || []).includes(f.name) }));
    /* #359 下載前核相容性（主模型與輔助檔都只抓 HF 檔頭） */
    const compatResults = await fetchAuxCompat(
      { repoId, fileName },
      auxPairs.map(x => ({ repoId, fileName: x.file.name,
        kind: x.type === 'adapter' ? 'lora' : x.type })));
    auxPairs.forEach((x, i) => { x.compat = compatResults[i] || null; });
    for (const t of ['mmproj', 'dflash', 'mtp']) {
      const rec = recommendedAux(detail.files, fileName, t);
      /* MTP 優先：有 MTP 建議時 DFlash 只標備選，不標 ★ 建議下載 */
      if (rec && !(t === 'dflash' && hasMtp &&
          recommendedAux(detail.files, fileName, 'mtp')))
        auxPairs.forEach(x => { if (x.file.name === rec.name) x.recommended = true; });
    }
  } catch (e) { /* 用約略值，確認框註明 */ }
  /* 檔案清單入口會傳 auxFiles 陣列（已先勾選，含一個都沒勾）；
     推薦下載／續傳沒有 auxFiles，確認框仍提供全部勾選卡片。 */
  const hasPreselection = !!(known && Array.isArray(known.auxFiles));
  const ok = await B.showModal('下載模型確認',
    downloadConfirmHtml({ repoId, fileName, size, exact, license, gated,
      saveTo: prefs().modelDir || effectiveDir || '預設模型資料夾',
      auxPairs, hasPreselection }),
    /* #399：showModal 只收 4 參數（標題/內容/按鈕純文字/onShow）；
       舊版確認 HTML 殘留多傳會被當按鈕文字顯示標籤、勾選回呼被丟掉。 */
    '開始下載', () => {
      const summary = document.querySelector('[data-dl-confirm-summary]');
      const update = () => {
        const chosen = auxPairs.filter(x => x.chosen);
        const total = (Number(size) || 0) +
          chosen.reduce((sum, x) => sum + (Number(x.file.size) || 0), 0);
        if (summary) summary.textContent = '總大小：約 ' + fmtBytes(total) +
          '（主模型＋已勾選輔助檔 ' + chosen.length + ' 個）';
      };
      document.querySelectorAll('[data-aux-dl]').forEach(cb => {
        cb.checked = !!auxPairs[Number(cb.dataset.auxDl)].chosen;
        cb.closest('.aux-dl-card').classList.toggle('aux-dl-on', cb.checked);
        cb.addEventListener('change', () => {
          auxPairs[Number(cb.dataset.auxDl)].chosen = cb.checked;
          cb.closest('.aux-dl-card').classList.toggle('aux-dl-on', cb.checked);
          update();
        });
      });
      update();
    });
  if (!ok) return;
  auxPairs = auxPairs.filter(x => x.chosen);
  const mainDl = await runDownload(repoId, fileName);
  for (const x of auxPairs) {
    msg('主模型完成，下載已勾選輔助檔' + x.label + '：' + x.file.name + ' …');
    try {
      await runDownload(repoId, x.file.name, dirOfPath(mainDl && mainDl.path));
      msg(x.label + ' 下載完成：請在已下載清單自行挑選使用。');
    } catch (e) {
      msg(x.label + ' 配對下載失敗：' + errText(e) +
        '。主模型仍可啟動，可稍後按「補下載輔助檔」重試。');
    }
  }
}

async function runDownload(repoId, fileName, destDir) {
  busy = true;
  downloadingFile = fileName;
  activeId = 'dl-' + Date.now();
  showProgress('準備下載 ' + fileName + '…', null, { file: fileName });
  try {
    const r = await window.api.modelDownload({
      id: activeId, repoId, fileName, destDir: destDir || '',
      dir: prefs().modelDir || '', token: prefs().hfToken || ''
    });
    msg(r.renamed
      ? '同名檔案已存在，已自動改名存到：' + r.path
      : r.alreadyComplete
      ? '模型已存在：' + r.path
      : '下載完成：' + fileName + '（' + fmtBytes(r.size) +
        (r.resumedFrom ? '，續傳自 ' + fmtBytes(r.resumedFrom) : '') +
        '）。按已下載列表的「啟動」即可使用。');
    return r;
  } catch (e) {
    msg(/取消/.test(errText(e)) ? errText(e) : '下載失敗：' + errText(e));
    throw e;
  } finally {
    busy = false;
    downloadingFile = null;
    activeId = null;
    hideProgress();
    await refreshLocal();
  }
}

function fmtEta(sec) {
  if (!isFinite(sec) || sec <= 0) return '';
  if (sec < 60) return '剩約 ' + Math.ceil(sec) + ' 秒';
  if (sec < 3600) return '剩約 ' + Math.ceil(sec / 60) + ' 分鐘';
  return '剩約 ' + (sec / 3600).toFixed(1) + ' 小時';
}
/* detail: {title, file, sizeText, speedText, resumeText} 進度欄位；
   同步寫入 lastDownload 供狀態卡顯示。 */
function showProgress(text, percent, detail) {
  const wrap = $('#mm-progress-wrap', panel);
  if (!wrap) return;
  wrap.hidden = false;
  $('#mm-progress-text', panel).textContent = text;
  const pct = (percent === null || percent === undefined || !isFinite(percent))
    ? null : Math.max(0, Math.min(100, percent));
  $('#mm-progress-fill', panel).style.width = (pct === null ? 0 : pct) + '%';
  const d = detail || {};
  const set = (sel, v) => { const el = $(sel, panel); if (el && v) el.textContent = v; };
  set('#mm-progress-title', d.title || '下載進度');
  set('#mm-progress-percent', pct === null ? '進行中…' : pct.toFixed(1) + '%');
  set('#mm-progress-file', d.file);
  set('#mm-progress-size', d.sizeText);
  set('#mm-progress-speed', d.speedText);
  set('#mm-progress-resume', d.resumeText);
  lastDownload = {
    file: d.file || (lastDownload && lastDownload.file) || '',
    sizeText: d.sizeText || '', speedText: d.speedText || '',
    resumeText: d.resumeText || '',
    percentText: pct === null ? '' : pct.toFixed(1) + '%'
  };
  const sd = $('#mm-status-download', panel);
  if (sd) sd.textContent = '下載進度：' + lastDownload.file + '　' +
    lastDownload.sizeText +
    (lastDownload.percentText ? '（' + lastDownload.percentText + '）' : '') +
    (lastDownload.speedText ? '・' + lastDownload.speedText : '') +
    (lastDownload.resumeText ? '・' + lastDownload.resumeText : '');
}
function hideProgress() {
  const wrap = panel && $('#mm-progress-wrap', panel);
  if (wrap) wrap.hidden = true;
  lastDownload = null;
  if (lastStatus) renderStatusCard(lastStatus);
}
function progressDetail(p, fileLabel) {
  const received = p.received !== undefined ? p.received : p.completed;
  const sizeText = fmtBytes(received) +
    (p.total ? ' / ' + fmtBytes(p.total) : '（總大小未知）');
  const eta = (p.total && p.speedBps && p.total > received)
    ? fmtEta((p.total - received) / p.speedBps) : '';
  return {
    file: fileLabel || downloadingFile || '',
    sizeText,
    speedText: p.speedBps
      ? fmtBytes(p.speedBps) + '/s' + (eta ? '・' + eta : '')
      : '速度計算中…',
    resumeText: p.resumedFrom
      ? '續傳自 ' + fmtBytes(p.resumedFrom) + '（斷點續傳）'
      : '中斷後可續傳（保留 .part 檔）'
  };
}
function onProgress(p) {
  if (!panel || !activeId || p.id !== activeId) return;
  if (p.kind === 'llama-runtime') {
    const d = progressDetail(p, 'llama-server（llama.cpp）');
    d.title = '下載 llama-server';
    showProgress('下載 llama-server：' + d.sizeText +
      (p.percent !== null && p.percent !== undefined ? '（' + p.percent.toFixed(1) + '%）' : '') +
      (p.speedBps ? '・' + fmtBytes(p.speedBps) + '/s' : ''), p.percent, d);
    return;
  }
  if (p.kind === 'ollama-pull') {
    const d = progressDetail(p, downloadingFile || 'Ollama 模型');
    d.title = 'Ollama pull';
    showProgress('Ollama pull：' + (p.status || '') +
      (p.total ? '（' + fmtBytes(p.completed) + ' / ' + fmtBytes(p.total) + '）' : ''),
      p.percent, d);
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
  const d = progressDetail(p, downloadingFile);
  showProgress(
    d.sizeText +
    (p.percent !== null && p.percent !== undefined ? '（' + p.percent.toFixed(1) + '%）' : '') +
    (p.speedBps ? '・' + fmtBytes(p.speedBps) + '/s' : '') +
    (p.resumedFrom ? '・續傳' : ''),
    p.percent, d);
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
    (variant === 'vulkan' ? 'Vulkan GPU 版，約 30 MB' : 'CPU+GPU 版，約 30 MB') + '）…', null,
    { title: '下載 llama-server', file: 'llama-server（llama.cpp）' });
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
    msg(/取消/.test(errText(e)) ? errText(e) : '下載 llama-server 失敗：' + errText(e));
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
        msg('GPU 後端缺失，未啟動（避免假裝 GPU 實際 CPU）。' +
          '可改選 CPU 執行，或下載 GPU 版後再啟動。');
        return;
      }
    }
    if (!(s.llamaServer && s.llamaServer.found)) {
      const installed = await installRuntime(true);
      if (!installed) {
        msg('尚未安裝 llama-server，所以還不能啟動。按「一鍵下載 llama-server」' +
          '下載一次（約 30 MB）後，再按「啟動」即可；或改用 Ollama。');
        return;
      }
    }
  } catch (e) { /* 狀態查詢失敗就照原流程啟動，由後端回明確錯誤 */ }
  busy = true;
  startingModel = model.name;
  renderLocal();
  if (lastStatus) renderStatusCard(lastStatus);
  msg('啟動 llama-server 載入 ' + model.name + ' 中（大模型可能需數十秒）…');
  try {
    const r = await window.api.modelStart({
      kind: 'llama', modelPath: model.path, dir: prefs().modelDir || '',
      serverPath: prefs().llamaServerPath || '',
      port: prefs().llamaPort || 8080,
      deviceMode: prefs().aiDeviceMode || 'auto',
      gpuIndex: prefs().aiGpuIndex || 0,
      gpuLayers: prefs().aiGpuLayers === undefined ? 999 : prefs().aiGpuLayers,
      mmprojPath: auxChoice(model).mmprojPath || '',
      draftPath: auxChoice(model).draftPath || '',
      loraPath: auxChoice(model).loraPath || ''
    });
    showVcHelp(false);
    hideErrorDetail();
    showModelLoadedToast(model.name);
    await applyLlmPrefs(r, 'llama-server 已啟動（' + model.name + '，' +
      (r.deviceNote || (r.device === 'gpu' ? 'GPU 執行' : 'CPU 執行')) +
      '，http://localhost:' + (r.port || prefs().llamaPort || 8080) + '/v1）');
  } catch (e) {
    showVcHelp(needsVcHelp(e));
    showErrorDetail('llama-server 啟動失敗', e,
      '模型：' + model.name + '；裝置選擇：' + deviceLabel());
    msg('啟動失敗：' + llamaErrText(e));
    await refreshStatus();
  } finally {
    busy = false;
    startingModel = null;
    renderLocal();
    if (lastStatus) renderStatusCard(lastStatus);
  }
}

async function startOllama() {
  if (busy) { msg('已有下載/啟動進行中，請等它完成或先取消。'); return; }
  const model = $('#mm-ollama-model', panel).value.trim();
  if (!model) { msg('請先填 Ollama 模型名（例如 qwen2.5:7b）。'); return; }
  busy = true;
  startingModel = model;
  downloadingFile = model;
  if (lastStatus) renderStatusCard(lastStatus);
  activeId = 'pull-' + Date.now();
  showProgress('Ollama pull / 載入 ' + model + ' 中…', null,
    { title: 'Ollama pull', file: model });
  try {
    const r = await window.api.modelStart({
      kind: 'ollama', ollamaModel: model, id: activeId,
      ollamaUrl: prefs().llmOllamaUrl || 'http://localhost:11434'
    });
    showModelLoadedToast(model);
    await applyLlmPrefs(r, 'Ollama 模型已啟動（' + model + '）');
  } catch (e) {
    if (!/取消/.test(errText(e)))
      showErrorDetail('Ollama 啟動失敗', e, '模型：' + model);
    msg(/取消/.test(errText(e)) ? errText(e) : 'Ollama 啟動失敗：' + errText(e));
    await refreshStatus();
  } finally {
    busy = false;
    startingModel = null;
    downloadingFile = null;
    activeId = null;
    hideProgress();
    if (lastStatus) renderStatusCard(lastStatus);
  }
}

async function stopInference() {
  try {
    await window.api.modelStop();
    showVcHelp(false);
    msg('本機推論已停止。LLM 設定仍指向本機端點；要改回雲端 API 請到偏好設定 → AI / LLM。');
  } catch (e) {
    msg('停止失敗：' + errText(e));
  }
  await refreshStatus();
}

let lastInferenceSig = '';
window.addEventListener('model-inference-changed', (e) => {
  const inf = e.detail || {};
  /* #137：先更新下方狀態（面板未開也要），再做面板內刷新去重 */
  updatePaneStatus(inf);
  const sig = [inf.running, inf.kind, inf.model, inf.port].join('|');
  if (sig === lastInferenceSig) return;
  lastInferenceSig = sig;
  if (panel && !panel.hidden) refreshStatus();
});
/* AI 面板改了 GPU/CPU，模型管理這邊即時同步（面板未建時開面板會還原） */
window.addEventListener('ai-device-changed', (e) => {
  const d = e.detail || {};
  if (d.source !== 'ai-panel' || !panel) return;
  const sel = $('#mm-gpu-select', panel);
  if (sel && gpusDetected && detectedGpus.length)
    sel.value = String(Math.min(prefs().aiGpuIndex || 0,
      detectedGpus.length - 1));
  syncDeviceUi();
});
/* 軟體一開就背景取得 AI 系統環境（後端啟動時已偵測並快取）：
   不等打開模型管理才偵測；完成後廣播，AI 面板/模型管理直接用
   同一份結果，裝置選擇還原記住的顯卡、不用重選。失敗不擋操作，
   開面板時 refreshStatus 會再查。 */
let aiEnvStartupStarted = false;
async function detectAiEnvironmentAtStartup() {
  if (aiEnvStartupStarted || !apiReady() || !window.api.modelStatus) return null;
  aiEnvStartupStarted = true;
  try {
    const s = await window.api.modelStatus({
      serverPath: prefs().llamaServerPath || '',
      ollamaUrl: prefs().llmOllamaUrl || 'http://localhost:11434',
      dir: prefs().modelDir || ''
    });
    lastStatus = s;
    effectiveDir = s.dir || effectiveDir;
    renderGpus(s);
    if (panel && !panel.hidden) {
      if (recommended.length) renderRecommended();
      renderStatusCard(s);
    }
    window.dispatchEvent(new CustomEvent('ai-environment-detected', {
      detail: s.aiEnvironment || { gpus: s.gpus || [], system: s.system || {} }
    }));
    return s;
  } catch (e) {
    aiEnvStartupStarted = false;
    return null;
  }
}
if (typeof requestIdleCallback === 'function')
  requestIdleCallback(() => detectAiEnvironmentAtStartup(), { timeout: 3000 });
else setTimeout(() => detectAiEnvironmentAtStartup(), 800);

window.ModelManagerUI = { openPanel, refreshAll, detectAiEnvironmentAtStartup,
  _test: { isVisionModel, pairedMmproj, pairedDflash, pairedMtp, pairedLora, hasBuiltinMtp, mmprojState, classifyModelFile, isAuxModelFile, quantInfo, modelFileNote, pickAuxPair, recommendedAux, recommendedAccel, auxPriorityNote, auxRecommendReason, isTinyAux, auxSelectHtml, auxDownloadHtml, downloadConfirmHtml, compatLabel, compatText, compatBadgeHtml, runningAuxStatusText, errText, needsVcHelp, modelVerdict, parseParamsB, quantQualityFactor, fileVerdict, verdictChipsHtml, verdictLineText, quantShortNote, auxShortNote, specsSummary, deviceLabel,
    VC_REDIST_URL, showVcHelp, showErrorDetail, showModelLoadedToast } };
