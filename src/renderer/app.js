import * as pdfjsLib from '../../node_modules/pdfjs-dist/build/pdf.min.mjs';

pdfjsLib.GlobalWorkerOptions.workerSrc =
  new URL('../../node_modules/pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).href;
const CMAPS = new URL('../../node_modules/pdfjs-dist/cmaps/', import.meta.url).href;
const STD_FONTS = new URL('../../node_modules/pdfjs-dist/standard_fonts/', import.meta.url).href;
const PDFLib = window.PDFLib;
const Core2 = window.Core2;
const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));

/* ---------- 文件狀態（多分頁） ---------- */
let docs = [];        // 每個分頁一份狀態
let activeDoc = -1;
let sources = [], pages = [], current = 0, formValues = {}, metadata = { title: '', author: '' };
let extras = freshExtras();
let undoStack = [], redoStack = [];
let scale = 1.2, tool = 'select', selectedId = null, multiSel = new Set();
let selectedVector = null; // {pageIdx, shape} 主要選取（控制點/屬性面板）
let selectedVectors = []; // #430 多選：[{pageIdx, shape}]，含線條與箭頭等既有向量
function vectorSelectionList() { return selectedVectors.slice(); }
function setVectorSelection(list) {
  selectedVectors = (list || []).filter(x => x && x.shape);
  selectedVector = selectedVectors.length ? selectedVectors[selectedVectors.length - 1] : null;
}
let calloutStyleName = '紅色'; // #60 標註樣式庫目前選取
let calloutArrowStyle = 'solid'; // #94 標註箭頭樣式預設（樣式庫/屬性同步）
let calloutArrowSize = 1;
let calloutLeaderStyle = 'solid';
let calloutLeaderShape = 'elbow';
let fontBytes = null, pendingPlace = null, curViewport = null, curDims = null, renderToken = 0, uid = 1;
let store = { stamps: [], recent: [], prefs: { author: '', dark: false }, dict: [] };
let viewMode = 'single'; // single | two | scroll | split（#82 單一狀態來源，連續不再記成 single）
let viewModeGen = 0; // 模式世代：非同步開檔/渲染完成時不得覆寫使用者剛切的模式
let splitPage = 1, loupeOn = false, rulersOn = false;
let splitOrient = 'row', splitRatio = 0.5, coverAlone = false;
let splitContinuous = false; // #107 分割+連續：兩區各自連續捲動 // v12 分割方向/比例、雙頁封面單獨
let guides = { v: [], h: [] }; // v7 可拖曳參考線（PDF 座標）
let guideDrag = null;
let pageRenderTask = null;
let selection = null;    // {text, rects:[{x,y,w,h}], page}
let compareResults = [], compareName = '', compareOtherSource = null;
/* 比對狀態綁定文件：compareDocRef 是執行比對時的文件物件。
   切換分頁時 saveDocState/switchDoc 保存還原各自的比對狀態；
   萬一狀態外漏到別的文件（開新檔取代分頁等），openVisualDiffModal
   以參照不符判定並清除重選，絕不拿目前文件去比舊比對檔。 */
let compareDocRef = null;
function clearCompareState() {
  compareResults = []; compareName = ''; compareOtherSource = null; compareDocRef = null;
}
function compareBoundToActive() {
  return !compareOtherSource || compareDocRef === docs[activeDoc];
}
let styleClipboard = null, measureScale = null; // {unitPerPt, unit}
let selectedBookmark = -1;
let selectedBookmarks = new Set();
let bookmarkAnchor = -1;
let bookmarkDrag = null; // {x, depth} 拖曳起點，左右位移決定升/降層
let lastHighlight = null; // {rects, cls, page} 縮放後重繪高亮用
let lastRenderedKey = null;
let zoomPreview = null;   // Ctrl+滾輪預覽狀態（錨點/目標倍率）
let zoomPadL = 0, zoomPadT = 0; // 錨點縮放時補的左/上留白
let fitMode = null; // 'width' | 'page' | null：符合模式下窗格開關/視窗 resize 自動重算（v10.1）
const imgCache = new Map();

function freshExtras() {
  return { watermark: null, headerFooter: null, pageNumber: null,
    removeHeaderFooter: null, bookmarks: null, attachments: [],
    newFieldValues: {}, ocrText: {} };
}
function status(msg) { $('#status-msg').textContent = msg || ''; }
function curPage() { return pages[current]; }
function opts() {
  const fillOn = $('#opt-fill-on') && $('#opt-fill-on').checked;
  return {
    color: $('#opt-color').value,
    size: parseInt($('#opt-size').value, 10) || 16,
    lineWidth: Math.max(0.5, Math.min(60, parseFloat($('#opt-linewidth').value) || 2)),
    opacity: Math.max(0, Math.min(100, parseInt($('#opt-opacity').value, 10) || 0)) / 100,
    fill: fillOn ? ($('#opt-fill-color') ? $('#opt-fill-color').value : '#ffee58') : null,
    fillOpacity: Math.max(0, Math.min(100,
      parseInt(($('#opt-fill-opacity-num') || {}).value, 10) || 0)) / 100,
    arrowStyle: $('#opt-arrow-style') ? $('#opt-arrow-style').value : 'solid',
    arrowSize: calloutArrowSize, leaderStyle: calloutLeaderStyle, leaderShape: calloutLeaderShape
  };
}
function esc(s) { return Core2.esc(s); }
/* Tauri invoke 失敗以字串 reject（不是 Error），只讀 err.message 會變
   undefined、錯誤視窗空白（#455 PDF 轉 DWG）。統一取訊息文字。 */
function errText(err) { return (err && err.message) || String(err || '未知錯誤'); }
/* 箭頭形式四路徑統一：opt/fmt/prop/ie 任一改了同步彼此、
   即時套用選取箭頭、新畫箭頭讀 opt 最新值。 */
let arrowStyleSyncing = false;
function setArrowStyle(v, applySelected) {
  if (!v || arrowStyleSyncing) return;
  arrowStyleSyncing = true;
  ['opt-arrow-style', 'fmt-arrow-style', 'prop-arrow-style', 'ie-arrow-style'].forEach(id => {
    const el = document.getElementById(id);
    if (el && el.value !== v) el.value = v;
  });
  arrowStyleSyncing = false;
  calloutArrowStyle = v;
  if (applySelected !== false) {
    /* #36 多選/各模式：選取集合內所有箭頭即時寫入並重繪
       （單頁 overlay、雙頁/分割 overlay2、連續捲動各頁 overlay） */
    const ids = new Set(typeof multiSel !== 'undefined' ? multiSel : []);
    if (typeof selectedId !== 'undefined' && selectedId != null) ids.add(selectedId);
    const arrows = [];
    if (typeof pages !== 'undefined')
      for (const pg of pages)
        for (const a of (pg.anns || []))
          if (ids.has(a.id) && ['arrow', 'callout'].includes(a.type) && a.arrowStyle !== v) arrows.push(a);
    if (arrows.length) {
      pushHistory();
      arrows.forEach(a => { a.arrowStyle = v; });
      drawOverlay();
      if (typeof viewMode !== 'undefined' && viewMode !== 'single' &&
          typeof drawAltOverlay === 'function') drawAltOverlay();
      if (window.ScrollView && window.ScrollView.refreshAnns) window.ScrollView.refreshAnns();
      if (typeof buildAnnotList === 'function') buildAnnotList();
      if (window.UxLayer && window.UxLayer.drawHandles) window.UxLayer.drawHandles();
      status('箭頭形式已改為：' + v);
    }
  }
}
window.__setArrowStyle = setArrowStyle;
document.addEventListener('change', e => {
  if (['opt-arrow-style', 'fmt-arrow-style', 'prop-arrow-style', 'ie-arrow-style'].includes(e.target.id))
    setArrowStyle(e.target.value);
});
/* 屬性隨選即時生效：格式列/選項列任一控制改變，立刻寫入選取註解 */
document.addEventListener('input', e => {
  const id = e.target.id || '';
  if (!/^(opt|fmt)-/.test(id) || id.includes('arrow')) return;
  if (typeof selectedAnn !== 'function') return;
  const a = selectedAnn(); if (!a) return;
  const o = opts();
  a.color = o.color; a.opacity = o.opacity; a.lineWidth = o.lineWidth;
  if (['rect','ellipse','polygon','cloud','arrow'].includes(a.type)) {
    a.fill = o.fill; a.fillOpacity = o.fillOpacity;
  }
  if (a.size != null || ['text','typewriter','callout','note'].includes(a.type)) a.size = o.size;
  drawOverlay();
  if (typeof viewMode !== 'undefined' && viewMode !== 'single' && typeof drawAltOverlay === 'function') drawAltOverlay();
  if (window.ScrollView && window.ScrollView.refreshAnns) window.ScrollView.refreshAnns();
});
function escapeAttr(s) { return String(s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); }

/* ---------- 歷史 ---------- */
function snapshot() {
  const ex = JSON.parse(JSON.stringify(extras, (k, v) => (v && v.type === 'Buffer') ? v : v));
  ex.attachments = (extras.attachments || []).map(a => ({
    name: a.name, mime: a.mime,
    bytesB64: a.bytes ? btoa(String.fromCharCode.apply(null, Array.from(new Uint8Array(a.bytes).subarray(0, 0)))) : null
  }));
  // 大附件分段轉 base64，避免 apply 參數過多
  ex.attachments.forEach((a, i) => {
    const src = extras.attachments[i].bytes;
    if (!src) return;
    const u8 = new Uint8Array(src); let bin = '';
    for (let j = 0; j < u8.length; j += 32768) bin += String.fromCharCode.apply(null, u8.subarray(j, j + 32768));
    a.bytesB64 = btoa(bin);
  });
  markDirty();
  return JSON.stringify({ pages, formValues, metadata, current, extras: ex });
}
/* #413 未存狀態每份文件各自記（docs[i]._dirty），docDirty 只鏡射目前文件。
   舊版只有全域旗標且 closeDoc 無條件跳「未儲存的修改會遺失」，
   已存檔/未編輯關閉也警示，切換頁籤狀態還會串到別份文件。 */
let docDirty = false;
function markDirty() {
  docDirty = true;
  if (docs[activeDoc]) docs[activeDoc]._dirty = true;
  const el = $('#docname'); if (el && el.textContent && !el.textContent.endsWith(' *')) el.textContent += ' *';
}
function markClean() {
  docDirty = false;
  if (docs[activeDoc]) docs[activeDoc]._dirty = false;
  const el = $('#docname'); if (el) el.textContent = el.textContent.replace(/ \*$/, '');
}
function docIsDirty(i) { return i === activeDoc ? docDirty : !!(docs[i] && docs[i]._dirty); }
function hasUnsavedDocs() { return docs.some((d, i) => docIsDirty(i)); }
/* 歷史項目同時記住 sources 參照：壓平會把目前文件換成壓平後的新來源，
   Ctrl+Z 要能把來源一起換回來，否則頁面註解回來了、底層卻還是壓平檔。
   sources 只存參照陣列（不複製 bytes），成本低。 */
function historyEntry() { return { json: snapshot(), sources: sources.slice() }; }
function pushHistory() {
  undoStack.push(historyEntry());
  if (undoStack.length > 60) undoStack.shift();
  redoStack = [];
}
function restore(entry) {
  let json = entry;
  if (entry && typeof entry === 'object') {
    if (Array.isArray(entry.sources)) sources = entry.sources.slice();
    json = entry.json;
  }
  const s = JSON.parse(json);
  pages = s.pages; formValues = s.formValues; metadata = s.metadata; extras = s.extras || freshExtras();
  (extras.attachments || []).forEach(a => {
    if (a.bytesB64) { a.bytes = Uint8Array.from(atob(a.bytesB64), c => c.charCodeAt(0)); delete a.bytesB64; }
  });
  current = pages.length ? Math.max(0, Math.min(s.current, pages.length - 1)) : 0;
  selectedId = null; multiSel.clear();
  refreshAll(); buildFormPanel(); buildAnnotList(); renderOutline(); updateProps();
}
function undo() { if (activeDoc < 0 || !undoStack.length) return; redoStack.push(historyEntry()); restore(undoStack.pop()); status('已復原'); }
function redo() { if (activeDoc < 0 || !redoStack.length) return; undoStack.push(historyEntry()); restore(redoStack.pop()); status('已重做'); }

/* ---------- 分頁文件 ---------- */
function saveDocState() {
  if (activeDoc < 0 || !docs[activeDoc]) return;
  Object.assign(docs[activeDoc], { sources, pages, current, formValues, metadata, extras, undoStack, redoStack, scale, _dirty: docDirty,
    compare: compareDocRef === docs[activeDoc]
      ? { results: compareResults, name: compareName, other: compareOtherSource } : null });
}
async function switchDoc(i) {
  if (i === activeDoc) return;
  if (window.ScrollView) window.ScrollView.exit();
  saveDocState();
  activeDoc = i;
  const d = docs[i];
  sources = d.sources; pages = d.pages; current = d.current; formValues = d.formValues;
  metadata = d.metadata; extras = d.extras; undoStack = d.undoStack; redoStack = d.redoStack;
  scale = d.scale || 1.2;
  docDirty = !!d._dirty;
  if (d.compare && d.compare.other) {
    compareResults = d.compare.results || []; compareName = d.compare.name || '';
    compareOtherSource = d.compare.other; compareDocRef = d;
  } else clearCompareState();
  selectedId = null; multiSel.clear(); selection = null; selectedBookmark = -1; selectedBookmarks.clear(); bookmarkAnchor = -1;
  if (typeof disarmDrawingTool === 'function') disarmDrawingTool();
  $('#docname').textContent = d.name + '（' + pages.length + ' 頁）' + (docDirty ? ' *' : '');
  $('#welcome').hidden = true; $('#viewer').hidden = false;
  renderDocTabs(); buildFormPanel(); buildAnnotList(); renderOutline(); buildAttachPanel();
  refreshAll(); updateProps();
  if (fitMode) refitIfFitMode(); // 換文件後維持符合寬度/頁面，避免舊倍率裁切
  if (!d._docId) d._docId = 'doc-' + (uid++);
  window.dispatchEvent(new CustomEvent('pdf-doc-changed',
    { detail: { docId: d._docId, name: d.name, index: activeDoc } }));
  status('已切換到 ' + d.name);
}
/* #61 關閉文件：最後一份關閉回初始畫面（歡迎+最近文件），狀態全清理 */
function showWelcome() {
  if (window.ScrollView) window.ScrollView.exit();
  const sv = document.getElementById('scroll-view');
  if (sv) sv.remove();
  setViewMode('single');
  $('#welcome').hidden = false;
  $('#viewer').hidden = true;
  $('#docname').textContent = '';
  $('#page-input').value = 1;
  $('#page-total').textContent = '0';
  if (typeof renderRecent === 'function') renderRecent();
  window.dispatchEvent(new CustomEvent('pdf-doc-changed',
    { detail: { docId: null, name: '', index: -1 } }));
  status('已關閉文件');
}
async function closeDoc(i) {
  if (i == null) i = activeDoc;
  if (i < 0 || !docs[i]) { showWelcome(); return false; }
  const name = docs[i].name;
  /* #413 只在這份文件真有未存變更時才警示；已存檔/未編輯直接關閉 */
  if (docIsDirty(i)) {
    const ok = await showModal('關閉文件', '<p>確定關閉「' + esc(name) + '」？未儲存的修改會遺失。</p>');
    if (!ok) return false;
  }
  const wasActive = i === activeDoc;
  docs.splice(i, 1);
  if (!docs.length) {
    activeDoc = -1; sources = []; pages = []; current = 0;
    undoStack = []; redoStack = []; extras = freshExtras(); formValues = {}; metadata = {};
    selectedId = null; multiSel.clear(); selection = null; selectedBookmark = -1; selectedBookmarks.clear(); bookmarkAnchor = -1;
    docDirty = false; draftAnn = null; drag = null; clearCompareState();
    renderDocTabs(); buildThumbs(); buildFormPanel(); buildAnnotList();
    renderOutline(); updateProps();
    $('#attach-list').innerHTML = '<p class="hint">尚無附件</p>';
    $('#layer-list').innerHTML = '<p class="hint">此文件沒有圖層</p>';
    showWelcome();
    return true;
  }
  if (wasActive) {
    activeDoc = -1;
    await switchDoc(Math.min(i, docs.length - 1));
  } else {
    if (i < activeDoc) activeDoc--;
    renderDocTabs();
  }
  status('已關閉「' + name + '」');
  return true;
}
function renderDocTabs() {
  const box = $('#doctabs');
  box.innerHTML = '';
  docs.forEach((d, i) => {
    const div = document.createElement('div');
    div.className = 'doctab' + (i === activeDoc ? ' active' : '');
    const span = document.createElement('span');
    span.textContent = d.name;
    span.title = d.name;
    const x = document.createElement('button');
    x.className = 'x'; x.textContent = '✕'; x.title = '關閉分頁';
    x.addEventListener('click', async (e) => {
      e.stopPropagation();
      await closeDoc(i);
    });
    div.appendChild(span); div.appendChild(x);
    div.addEventListener('click', () => switchDoc(i));
    /* #353 縮圖拖到文件分頁：完整頁面複製插入該文件最後並切過去看結果 */
    div.addEventListener('dragover', e => {
      if (!Array.from(e.dataTransfer.types || []).includes('application/x-pwd-pages')) return;
      e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
      div.classList.add('drop-target');
    });
    div.addEventListener('dragleave', () => div.classList.remove('drop-target'));
    div.addEventListener('drop', async e => {
      div.classList.remove('drop-target');
      let payload = null;
      try { payload = JSON.parse(e.dataTransfer.getData('application/x-pwd-pages')); } catch (err) {}
      if (!payload) return;
      e.preventDefault();
      if (payload.doc === i) { status('這是目前文件，拖到縮圖之間可改頁序'); return; }
      await copyPagesToDoc(payload.doc, payload.indices || [], i, null);
    });
    box.appendChild(div);
  });
}
/* 文件頁籤列「+」：開新空白檔或開啟舊檔，都在新頁籤、不關目前文件（wang 12:49）。
   開啟舊檔取消選擇不建空頁籤（openFlow 本來就如此）。 */
function bindDocTabNew() {
  const btn = $('#doctab-new'), menu = $('#doctab-new-menu');
  if (!btn || !menu || btn.dataset.bound) return;
  btn.dataset.bound = '1';
  const close = () => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!menu.hidden) { close(); return; }
    const bar = $('#doctab-bar').getBoundingClientRect();
    const br = btn.getBoundingClientRect();
    menu.style.left = Math.max(4, Math.min(br.left - bar.left,
      bar.width - 180)) + 'px';
    menu.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    const first = menu.querySelector('button');
    if (first) first.focus();
  });
  menu.addEventListener('click', async (e) => {
    const item = e.target.closest('[data-doctab-new]');
    if (!item) return;
    e.stopPropagation();
    close();
    if (item.dataset.doctabNew === 'blank') await createBlankDocument();
    else await openFlow(true);
  });
  document.addEventListener('pointerdown', (e) => {
    if (!menu.hidden && !menu.contains(e.target) && e.target !== btn) close();
  }, true);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !menu.hidden) { close(); btn.focus(); }
  }, true);
}

/* ---------- 開啟文件 ---------- */
async function loadSource(name, bytes, path) {
  let doc;
  let usedPassword = null;
  try {
    doc = await pdfjsLib.getDocument({ data: bytes.slice(), cMapUrl: CMAPS, cMapPacked: true, standardFontDataUrl: STD_FONTS }).promise;
  } catch (err) {
    if (err && err.name === 'PasswordException') {
      const ok = await showModal('需要密碼', '<div class="row"><label>開啟密碼</label><input id="open-pw" type="password"></div>');
      if (!ok) throw new Error('已取消開啟');
      usedPassword = $('#open-pw').value;
      try {
        doc = await pdfjsLib.getDocument({ data: bytes.slice(), password: usedPassword, cMapUrl: CMAPS, cMapPacked: true, standardFontDataUrl: STD_FONTS }).promise;
      } catch (pwErr) {
        if (pwErr && pwErr.name === 'PasswordException') throw new Error('密碼不正確或文件損壞，無法開啟。');
        throw pwErr;
      }
    } else if (err && /Invalid PDF|No PDF header/i.test(err.message || '')) {
      throw new Error('檔案損壞或不是 PDF，無法開啟。');
    } else throw err;
  }
  // 加密文件（含僅權限密碼）：先解密再編輯，避免存檔時內容靜默變空白（QA B-1）。
  // 解密保留書籤／表單／附件／圖層等結構並回報未保留項目；解密失敗一律
  // 友善中文錯誤且不開半套文件（舊版僅權限密碼解密失敗會被吞掉、開出
  // 加密原檔，存檔時內容靜默遺失）。
  let decryptNote = '';
  // 原檔是否加密（最佳化另存要警告輸出為未加密檔）；解密流程本身見下。
  let wasEncrypted = false;
  let probe = null;
  try {
    probe = await PDFLib.PDFDocument.load(bytes.slice(), { ignoreEncryption: true });
  } catch (e) { probe = null; }
  let isEncryptedDoc = probe ? !!probe.isEncrypted : null;
  if (isEncryptedDoc === null) {
    try {
      const perms = doc.getPermissions ? await doc.getPermissions() : null;
      isEncryptedDoc = perms != null;
    } catch (e) { isEncryptedDoc = false; }
  }
  if (isEncryptedDoc) {
    wasEncrypted = true;
    const friendly = '解密失敗：密碼不正確、文件損壞或加密方式不受支援，無法開啟。';
    let decBytes = null, decReport = null;
    try {
      const dec = window.api.decryptPdf
        ? await window.api.decryptPdf(bytes, usedPassword || '') : null;
      if (dec && dec.bytes) { decBytes = dec.bytes; decReport = dec; }
      else if (dec && (dec.byteLength || dec.length)) decBytes = dec;
      if (!decBytes && window.DecryptCore) {
        const r = await window.DecryptCore.decryptPdfBytes(PDFLib, bytes, usedPassword || '');
        decBytes = r.bytes; decReport = r;
      }
    } catch (e) {
      throw new Error(friendly);
    }
    if (!decBytes || !(decBytes.byteLength || decBytes.length)) throw new Error(friendly);
    bytes = decBytes instanceof Uint8Array ? decBytes : new Uint8Array(decBytes);
    try {
      doc = await pdfjsLib.getDocument({ data: bytes.slice(), cMapUrl: CMAPS, cMapPacked: true, standardFontDataUrl: STD_FONTS }).promise;
    } catch (e) {
      throw new Error(friendly);
    }
    decryptNote = '此文件已加密，已解密開啟' +
      (decReport && decReport.preserved && decReport.preserved.length
        ? '；已保留' + decReport.preserved.join('、') : '') +
      (decReport && decReport.lost && decReport.lost.length
        ? '；未保留：' + decReport.lost.join('、') : '') +
      '；另存時可再加密';
    status(decryptNote);
  }
  const dims = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const p = await doc.getPage(i);
    const vp = p.getViewport({ scale: 1, rotation: 0 });
    dims.push({ w: vp.width, h: vp.height, rot: p.rotate || 0,
      ox: (p.view && p.view[0]) || 0, oy: (p.view && p.view[1]) || 0 });
  }
  let fields = [];
  try { fields = await window.ExportCore.getFormFields(PDFLib, bytes); } catch (e) { /* 無表單 */ }
  let tables = [];
  try { tables = await window.ExportCore.readTables(PDFLib, bytes); } catch (e) { /* 無表格物件 */ }
  return { name, bytes, path: path || null, doc, pageCount: doc.numPages, fields, dims, tables, textCache: new Map(), decryptNote, wasEncrypted };
}



/* ---------- #353 跨文件複製頁面（拖曳/複製貼上/右鍵） ----------
   複製的是完整頁面本體：底頁來源、旋轉、空白/圖片頁、全部註解深複製
   （新 id），插入目標文件；原文件保留不刪。存檔走既有 buildOutput，
   目標文件 sources 加入來源參照，頁面內容存檔後還在。書籤不跟著複製。 */
let pageClipboard = null; // {name, items:[{page, source, formVals}]}
let pageClipboardMarkerOk = false; /* 系統剪貼簿標記是否寫入成功（間歇性貼上真因之一） */
function pageItemsFromDoc(d, indices) {
  return indices.filter(i => d.pages[i]).map(i => {
    const pg = JSON.parse(JSON.stringify(d.pages[i]));
    return { page: pg,
      source: (!pg.blank && pg.src >= 0) ? (d.sources[pg.src] || null) : null,
      formVals: (!pg.blank && pg.src >= 0 && d.formValues && d.formValues[pg.src])
        ? Object.assign({}, d.formValues[pg.src]) : {} };
  });
}
function clonePageItemsInto(items, target) {
  const srcMap = new Map();
  return items.map(it => {
    const pg = JSON.parse(JSON.stringify(it.page));
    pg.id = uid++;
    pg.anns = (pg.anns || []).map(a => Object.assign({}, a, { id: uid++ }));
    if (!pg.blank && it.source) {
      if (!srcMap.has(it.source)) {
        let idx = target.sources.indexOf(it.source);
        if (idx < 0) {
          idx = target.sources.length;
          target.sources.push(it.source);
          target.formValues = target.formValues || {};
          target.formValues[idx] = Object.assign({}, it.formVals || {});
        }
        srcMap.set(it.source, idx);
      }
      pg.src = srcMap.get(it.source);
    } else if (!pg.blank && pg.src >= 0 && !it.source) {
      pg.blank = true; pg.src = -1; pg.srcIndex = -1; // 來源遺失誠實轉空白頁，不指向錯來源
    }
    return pg;
  });
}
function docHistoryEntry(d) {
  const ex = JSON.parse(JSON.stringify(d.extras || freshExtras()));
  ex.attachments = ((d.extras && d.extras.attachments) || []).map(a => {
    let b64 = null;
    if (a.bytes) { const u8 = new Uint8Array(a.bytes); let bin = '';
      for (let j = 0; j < u8.length; j += 32768)
        bin += String.fromCharCode.apply(null, u8.subarray(j, j + 32768));
      b64 = btoa(bin); }
    return { name: a.name, mime: a.mime, bytesB64: b64 };
  });
  return { json: JSON.stringify({ pages: d.pages, formValues: d.formValues,
    metadata: d.metadata, current: d.current, extras: ex }),
    sources: d.sources.slice() };
}
async function insertPageItems(items, toIdx, insertAt, opts) {
  opts = opts || {};
  saveDocState();
  const target = docs[toIdx];
  if (!target || !items.length) return 0;
  const at = insertAt == null ? target.pages.length
    : Math.max(0, Math.min(target.pages.length, insertAt));
  if (toIdx === activeDoc) pushHistory();
  else {
    target.undoStack = target.undoStack || []; target.redoStack = [];
    target.undoStack.push(docHistoryEntry(target));
    if (target.undoStack.length > 60) target.undoStack.shift();
  }
  const cloned = clonePageItemsInto(items, target);
  target.pages.splice(at, 0, ...cloned);
  target.current = at;
  target._dirty = true;
  if (toIdx === activeDoc) {
    current = at; markDirty();
    refreshAll(); buildFormPanel(); buildAnnotList(); updateProps();
  } else if (opts.switchTo !== false) {
    await switchDoc(toIdx);
    current = at; refreshAll(); buildFormPanel(); buildAnnotList(); updateProps();
    markDirty();
  }
  status('已複製 ' + cloned.length + ' 頁到「' + target.name + '」第 ' + (at + 1) +
    ' 頁起，目前共 ' + target.pages.length + ' 頁（原文件保留，可 Ctrl+Z 復原）');
  return cloned.length;
}
async function copyPagesToDoc(fromIdx, indices, toIdx, insertAt) {
  saveDocState();
  const src = docs[fromIdx];
  if (!src || !docs[toIdx]) return 0;
  const sorted = [...new Set(indices)].sort((a, b) => a - b);
  return insertPageItems(pageItemsFromDoc(src, sorted), toIdx, insertAt);
}
function copyPagesToClipboard(indices) {
  saveDocState();
  const d = docs[activeDoc];
  if (!d) return 0;
  const sorted = [...new Set(indices)].sort((a, b) => a - b);
  const items = pageItemsFromDoc(d, sorted);
  if (!items.length) return 0;
  clearAnnClipboard();
  pageClipboard = { name: d.name, items };
  /* 系統剪貼簿寫標記：Ctrl+V 時辨認是頁面剪貼簿；使用者之後複製
     外部圖片/文字標記就被蓋掉，不會誤貼頁面。 */
  pageClipboardMarkerOk = false;
  if (window.api.clipboardText)
    window.api.clipboardText('PWD-Editor頁面剪貼簿:' + items.length + '頁')
      .then(() => { pageClipboardMarkerOk = true; })
      .catch(() => { pageClipboardMarkerOk = false; });
  status('已複製 ' + items.length + ' 頁（完整頁面含註解），切到其他 PDF 按 Ctrl+V 貼上');
  return items.length;
}
/* 最後一次複製贏：複製文字/圖片後頁面剪貼簿失效，
   Ctrl+V 貼剛複製的內容，不被舊頁面標記綁死（wang 實機）。 */
function clearPageClipboard() {
  pageClipboard = null; pageClipboardMarkerOk = false;
  if (typeof clearAnnClipboard === 'function') clearAnnClipboard();
}
async function pastePagesFromClipboard(at) {
  if (!pageClipboard) { status('尚未複製頁面'); return 0; }
  return insertPageItems(pageClipboard.items, activeDoc,
    at == null ? current + 1 : at);
}

/* #460 註解剪貼簿（Ctrl+C 複製註解 / Ctrl+X 剪下 / Ctrl+V 貼上）：
   與頁面剪貼簿同一套標記機制，最後一次複製贏。 */
let annClipboard = null; // {items:[{ann,pageIdx}]}
function clearAnnClipboard() { annClipboard = null; }
function selectedAnnsWithPage() {
  const out = [];
  pages.forEach((pg, pi) => (pg.anns || []).forEach(a => {
    if (multiSel.size ? multiSel.has(a.id) : a.id === selectedId)
      out.push({ ann: a, pageIdx: pi });
  }));
  return out;
}
function copyAnnSelection(cut) {
  const sel = selectedAnnsWithPage();
  if (!sel.length) { status('請先選取註解/圖片再' + (cut ? '剪下' : '複製')); return 0; }
  clearPageClipboard();
  annClipboard = { items: sel.map(x => ({
    ann: JSON.parse(JSON.stringify(x.ann)), pageIdx: x.pageIdx })) };
  if (window.api.clipboardText)
    window.api.clipboardText('PWD-Editor註解剪貼簿:' + sel.length + '個').catch(() => {});
  if (cut) {
    pushHistory();
    sel.forEach(({ ann, pageIdx }) => {
      const pg = pages[pageIdx];
      const i = pg.anns.indexOf(ann);
      if (i >= 0) pg.anns.splice(i, 1);
      leaveImageCover(pg, ann);
      if (ann.type === 'table' && ann._restoredRect)
        pg.anns.push({ id: uid++, type: 'cover', text: '', size: 12,
          color: '#000000', bg: '#ffffff',
          x: ann._restoredRect.x - 1, y: ann._restoredRect.y - 1,
          w: ann._restoredRect.w + 2, h: ann._restoredRect.h + 2 });
    });
    selectedId = null; multiSel.clear();
    drawOverlay(); buildAnnotList(); buildFormPanel(); updateProps();
    if (window.ScrollView && window.ScrollView.refreshAnns) window.ScrollView.refreshAnns();
    if (window.UxLayer && window.UxLayer.drawHandles) window.UxLayer.drawHandles();
  }
  status('已' + (cut ? '剪下' : '複製') + ' ' + sel.length +
    ' 個註解/圖片，換頁按 Ctrl+V 貼上' + (cut ? '（Ctrl+Z 可復原）' : ''));
  return sel.length;
}
function pasteAnnSelection(pageIdx) {
  if (!annClipboard || !annClipboard.items.length) {
    status('尚未複製註解'); return 0;
  }
  const pi = pageIdx == null ? current : pageIdx;
  if (!pages[pi]) return 0;
  pushHistory();
  const samePage = annClipboard.items.every(x => x.pageIdx === pi);
  const dims = pageDimsOf(pi);
  const pasted = annClipboard.items.map(({ ann }) => {
    const c = JSON.parse(JSON.stringify(ann));
    c.id = uid++;
    detachImageEdit(c); // 貼上的是副本，不跟原頁底層圖片綁定
    if (samePage) translateAnn(c, 14, -14);
    const [ax, ay] = annAnchor(c);
    const nx = Math.max(0, Math.min(Math.max(0, dims.w - (c.w || 0)), ax));
    const ny = Math.max(0, Math.min(Math.max(0, dims.h - (c.h || 0)), ay));
    translateAnn(c, nx - ax, ny - ay);
    pages[pi].anns.push(c);
    return c;
  });
  selectedId = pasted[pasted.length - 1].id;
  multiSel.clear(); pasted.forEach(c => multiSel.add(c.id));
  drawOverlay(); buildAnnotList(); updateProps();
  if (window.ScrollView && window.ScrollView.refreshAnns) window.ScrollView.refreshAnns();
  if (window.UxLayer && window.UxLayer.drawHandles) window.UxLayer.drawHandles();
  status('已貼上 ' + pasted.length + ' 個註解/圖片到第 ' + (pi + 1) + ' 頁');
  return pasted.length;
}

/* 編輯文字進行中若縮放/換頁/開新檔，先以目前倍率完成編輯，
   否則編輯框的像素座標會被新倍率誤讀，區塊位置/大小跑掉 */
function commitTextEditor() {
  if (window.TextEdit && window.TextEdit.commitEditor) window.TextEdit.commitEditor(true);
}
async function openDocument(name, bytes, path, newTab) {
  let openGen = viewModeGen;
  commitTextEditor();
  status('開啟中…');
  try {
    const src = await loadSource(name, bytes, path);
    const d = {
      name, sources: [src],
      pages: Array.from({ length: src.pageCount }, (_, i) => ({ id: uid++, src: 0, srcIndex: i, blank: false, rot: 0, anns: [] })),
      current: 0, formValues: { 0: {} }, metadata: { title: '', author: '' },
      extras: freshExtras(), undoStack: [], redoStack: [], scale: 1.2
    };
    src.fields.forEach(f => { d.formValues[0][f.name] = f.value; });
    /* #435 重開還原表格物件：整張可再編輯（向量已在來源頁） */
    (src.tables || []).forEach(it => {
      if (d.pages[it.page]) d.pages[it.page].anns.push(
        Object.assign({}, it.ann, { id: uid++ }));
    });
    try {
      const md = await src.doc.getMetadata();
      d.metadata.title = (md.info && md.info.Title) ||
        ((!store.prefs || store.prefs.a11yTitleFromFile !== false)
          ? name.replace(/\.pdf$/i, '') : '');
      d.metadata.author = (md.info && md.info.Author) || '';
      d.metadata.subject = (md.info && md.info.Subject) || '';
      d.metadata.keywords = (md.info && md.info.Keywords) || '';
    } catch (e) { /* ignore */ }
    // 書籤初始化（可編輯）
    d.extras.bookmarks = await outlineToBookmarks(src);
    /* 增量儲存閘門的開啟時快照：表單值／書籤／文件資訊／既有註解
       與目前狀態比對，變更寫不進增量更新的項目要擋下改一般另存，
       不得靜默遺失後還標記已儲存。檔案原有註解未載入編輯清單，
       快照為空；原註解由增量儲存原樣保留。 */
    d._incrBaseline = {
      formValues: JSON.parse(JSON.stringify(d.formValues)),
      bookmarks: JSON.parse(JSON.stringify(d.extras.bookmarks || [])),
      metadata: Object.assign({}, d.metadata),
      annots: window.IncrementalSaveCore
        ? window.IncrementalSaveCore.annotSnapshot(d.pages) : []
    };
    const genBeforeSwitch = viewModeGen;
    if (newTab || !docs.length) {
      saveDocState();
      docs.push(d);
      activeDoc = -1;
      await switchDoc(docs.length - 1);
    } else {
      docs[activeDoc] = d;
      activeDoc = -1;
      await switchDoc(docs.length - 1 >= 0 ? docs.indexOf(d) : 0);
    }
    if (path) addRecent(name, path);
    /* switchDoc 內部離開連續捲動會 bump viewModeGen，那不是使用者切模式，
       不得因此擋掉預設檢視模式（顯示模式沒修正的真因之一）。 */
    if (genBeforeSwitch === openGen) openGen = viewModeGen;
    // #9 偏好接線：預設檢視模式 + 預設縮放（0=符合寬度）
    const prefs = store.prefs || {};
    // 使用者在開檔非同步期間已切模式（例如雙頁→連續），預設檢視不得把他打回單頁
    if (viewModeGen === openGen) {
      if (prefs.defaultView === 'two' && pages.length > 1 && viewMode !== 'two') setViewMode('two');
      else if (prefs.defaultView === 'scroll' && viewMode !== 'scroll') setViewMode('scroll');
      else if (prefs.defaultView === 'single' && viewMode !== 'single') setViewMode('single');
    }
    if (prefs.defaultZoom > 0) setScale(Math.max(0.1, prefs.defaultZoom / 100));
    else {
      fitWidth();
      // v12.1：開檔時窗格/捲軸/WebView2 視窗尺寸可能尚未定案，
      // 版面穩定後再 fit 一次並歸零捲動，避免一打開就裁切。
      requestAnimationFrame(() => requestAnimationFrame(() => { if (fitMode === 'width') fitWidth(); }));
      setTimeout(() => { if (fitMode === 'width') fitWidth(); }, 160);
    }
    // defaultView=scroll 已在上方以 setViewMode('scroll') 處理（舊 ScrollMode 不存在）
    if (prefs.showRulers && !rulersOn) actions.rulers();
    status('已開啟 ' + name + '（' + src.pageCount + ' 頁）' + (src.decryptNote ? '；' + src.decryptNote : ''));
  } catch (err) {
    console.error(err);
    status('開啟失敗：' + errText(err));
  }
}
async function outlineToBookmarks(src) {
  let outline = null;
  try { outline = await src.doc.getOutline(); } catch (e) { return []; }
  if (!outline) return [];
  const out = [];
  const walk = async (items, depth) => {
    for (const item of items) {
      let page = 0, y = null;
      try {
        let dest = item.dest;
        if (typeof dest === 'string') dest = await src.doc.getDestination(dest);
        if (dest) {
          page = await src.doc.getPageIndex(dest[0]);
          if (dest[1] && dest[1].name === 'XYZ' && typeof dest[3] === 'number') y = dest[3];
        }
      } catch (e) { /* ignore */ }
      out.push(y != null ? { title: item.title, page, depth, y } : { title: item.title, page, depth });
      if (item.items && item.items.length) await walk(item.items, depth + 1);
    }
  };
  await walk(outline, 0);
  return out;
}
async function mergeDocuments(files, insertAt) {
  if (!pages.length) { if (files.length) await openDocument(files[0].name, files[0].bytes, files[0].path, false); return; }
  pushHistory();
  let at = insertAt == null ? pages.length : insertAt;
  for (const f of files) {
    const src = await loadSource(f.name, f.bytes, f.path);
    const srcIdx = sources.length;
    sources.push(src);
    formValues[srcIdx] = {};
    src.fields.forEach(fl => { formValues[srcIdx][fl.name] = fl.value; });
    const newPages = Array.from({ length: src.pageCount }, (_, i) =>
      ({ id: uid++, src: srcIdx, srcIndex: i, blank: false, rot: 0, anns: [] }));
    (src.tables || []).forEach(it => {
      if (newPages[it.page]) newPages[it.page].anns.push(
        Object.assign({}, it.ann, { id: uid++ }));
    });
    pages.splice(at, 0, ...newPages);
    at += newPages.length;
  }
  buildFormPanel();
  refreshAll();
  status('已加入頁面，目前共 ' + pages.length + ' 頁');
}
function addRecent(name, path) {
  store.recent = [{ name, path }].concat((store.recent || []).filter(r => r.path !== path)).slice(0, 12);
  window.api.storeSet({ recent: store.recent });
  renderRecent();
}
function renderRecent() {
  const sel = $('#recent-select');
  sel.innerHTML = '<option value="">（選擇最近檔案）</option>';
  (store.recent || []).forEach((r, i) => {
    const op = document.createElement('option');
    op.value = i; op.textContent = r.name;
    sel.appendChild(op);
  });
  const box = $('#welcome-recent');
  box.innerHTML = (store.recent || []).length ? '<h3>最近開啟</h3>' : '';
  (store.recent || []).slice(0, 6).forEach(r => {
    const div = document.createElement('div');
    div.className = 'recent-item';
    div.textContent = r.name;
    div.addEventListener('click', async () => {
      const f = await window.api.readFilePath(r.path);
      if (f) openDocument(f.name, f.bytes, f.path, true);
      else status('找不到檔案：' + r.path);
    });
    box.appendChild(div);
  });
}

/* ---------- 座標轉換 ---------- */
function pdfToView(x, y) {
  if (curViewport) return curViewport.convertToViewportPoint(x, y);
  const { w, h, rot } = curDims, s = scale;
  /* CropBox 原點非 (0,0) 的圖面：註解座標是 PDF 使用者座標，
     快照/縮圖/連續捲動不用 viewport 時必須先扣原點，否則翻譯取代
     註解整批位移、快照看起來還是原文（wang 實機）。 */
  x -= curDims.ox || 0; y -= curDims.oy || 0;
  if (rot === 90) return [y * s, x * s];
  if (rot === 180) return [(w - x) * s, y * s];
  if (rot === 270) return [(h - y) * s, (w - x) * s];
  return [x * s, (h - y) * s];
}
function viewToPdf(vx, vy) {
  if (curViewport) return curViewport.convertToPdfPoint(vx, vy);
  const { w, h, rot } = curDims, s = scale;
  const ox = curDims.ox || 0, oy = curDims.oy || 0;
  if (rot === 90) return [vy / s + ox, vx / s + oy];
  if (rot === 180) return [w - vx / s + ox, vy / s + oy];
  if (rot === 270) return [w - vy / s + ox, h - vx / s + oy];
  return [vx / s + ox, h - vy / s + oy];
}
function pageViewSize(pg) {
  /* 空白文件頁 src=-1、sources 為空；若頁面旗標遺失（還原/舊狀態）
     也不可去讀 sources[-1] 讓快照/渲染整批拋錯靜默失敗（wang 實機：
     建立空白文件後快照失敗）。無來源的頁一律當空白頁尺寸處理。 */
  const srcDims = (!pg.blank && !pg.imageDataUrl && sources[pg.src])
    ? sources[pg.src].dims[pg.srcIndex] : null;
  const d = srcDims || { w: pg.w || 595, h: pg.h || 842, rot: 0 };
  const rot = (((d.rot + (pg.rot || 0)) % 360) + 360) % 360;
  const swap = rot === 90 || rot === 270;
  /* 裁切／真分割：只要有 crop，檢視尺寸就是框內尺寸，含預設套用
     CropBox（#402 wang：以前只認 MediaBox/配合裁切，CropBox 只畫
     虛線框整頁照顯示，看起來裁切沒用）。檢視器應尊重 CropBox。 */
  const effCrop = (pg.crop && pg.crop.w > 0 && pg.crop.h > 0) ? pg.crop : null;
  if (effCrop) return { w: swap ? effCrop.h : effCrop.w,
    h: swap ? effCrop.w : effCrop.h, rot, baseW: effCrop.w, baseH: effCrop.h,
    ox: effCrop.x, oy: effCrop.y, fullW: d.w, fullH: d.h,
    fullOx: d.ox || 0, fullOy: d.oy || 0, fullBaseW: d.w, fullBaseH: d.h,
    cropRect: effCrop };
  return { w: swap ? d.h : d.w, h: swap ? d.w : d.h, rot, baseW: d.w, baseH: d.h,
    ox: d.ox || 0, oy: d.oy || 0, fullW: d.w, fullH: d.h };
}
/* 把 PDF 頁畫到 ctx（identity transform，dest 為裝置像素）；
   有真分割 crop 時先畫整頁到暫存、只裁該塊貼上。 */
async function renderPdfPageCropped(ctx, page, vs, scaleFactor, destW, destH, opts) {
  const vp = page.getViewport({ scale: scaleFactor, rotation: vs.rot });
  /* #428：渲染工作必須交回呼叫端保存，下一次縮放才能真的取消舊渲染。
     以前 pageRenderTask 從未賦值，取消永遠沒生效；大圖面渲染慢時
     舊倍率畫面晚到、蓋在新尺寸 canvas 上，頁面就被裁掉一塊。 */
  const start = (c) => {
    const task = page.render({ canvasContext: c, viewport: vp });
    if (opts && opts.onTask) opts.onTask(task);
    return task.promise;
  };
  if (!vs.cropRect) {
    await start(ctx);
    return vp;
  }
  const tmp = document.createElement('canvas');
  tmp.width = Math.ceil(vp.width); tmp.height = Math.ceil(vp.height);
  await start(tmp.getContext('2d'));
  if (opts && opts.isCurrent && !opts.isCurrent()) return vp; // 舊倍率不貼上畫面
  const c = vs.cropRect, fw = vs.fullW, fh = vs.fullH;
  const toView = (x, y) => {
    x -= vs.fullOx || 0; y -= vs.fullOy || 0;
    if (vs.rot === 90) return [y * scaleFactor, x * scaleFactor];
    if (vs.rot === 180) return [(fw - x) * scaleFactor, y * scaleFactor];
    if (vs.rot === 270) return [(fh - y) * scaleFactor, (fw - x) * scaleFactor];
    return [x * scaleFactor, (fh - y) * scaleFactor];
  };
  const pts = [toView(c.x, c.y), toView(c.x + c.w, c.y),
    toView(c.x, c.y + c.h), toView(c.x + c.w, c.y + c.h)];
  const sx = Math.min(...pts.map(q => q[0])), sy = Math.min(...pts.map(q => q[1]));
  const sw = Math.max(...pts.map(q => q[0])) - sx;
  const sh = Math.max(...pts.map(q => q[1])) - sy;
  ctx.drawImage(tmp, sx, sy, sw, sh, 0, 0, destW, destH);
  return vp;
}

/* ---------- 頁面渲染 ---------- */
async function renderPage() {
  if (!pages.length) return;
  const token = ++renderToken;
  // #428：先取消上一倍率還在畫的渲染，再改 canvas 尺寸（順序不可反）
  if (pageRenderTask) { try { pageRenderTask.cancel(); } catch (e) { /* ignore */ } pageRenderTask = null; }
  const pg = curPage();
  const vs = pageViewSize(pg);
  curDims = { w: vs.baseW, h: vs.baseH, rot: vs.rot, ox: vs.ox || 0, oy: vs.oy || 0 };
  const dpr = Math.min(window.devicePixelRatio || 1, (store.prefs && store.prefs.renderScaleCap) || 3);
  const canvas = $('#page-canvas'), overlay = $('#overlay');
  const cssW = Math.round(vs.w * scale), cssH = Math.round(vs.h * scale);
  // 同一頁縮放時先保留舊畫面縮放顯示，避免白閃（v3.1）
  const renderKey = current + ':' + (pg.src != null ? pg.src + '/' + pg.srcIndex : 'blank');
  let snapshot = null;
  if (lastRenderedKey === renderKey && canvas.width > 0) {
    snapshot = document.createElement('canvas');
    snapshot.width = canvas.width; snapshot.height = canvas.height;
    snapshot.getContext('2d').drawImage(canvas, 0, 0);
  }
  lastRenderedKey = renderKey;
  for (const c of [canvas, overlay]) {
    c.width = cssW * dpr; c.height = cssH * dpr;
    c.style.width = cssW + 'px'; c.style.height = cssH + 'px';
  }
  $('#search-layer').style.width = cssW + 'px';
  $('#search-layer').style.height = cssH + 'px';
  const fl = $('#form-layer');
  if (fl) { fl.style.width = cssW + 'px'; fl.style.height = cssH + 'px'; }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cssW, cssH);
  if (snapshot) ctx.drawImage(snapshot, 0, 0, cssW, cssH);
  if (pg.blank || (!pg.imageDataUrl && !sources[pg.src])) {
    curViewport = null;
  } else if (pg.imageDataUrl) {
    curViewport = null;
    const img = await loadImage(pg.imageDataUrl);
    if (token !== renderToken) return;
    ctx.drawImage(img, 0, 0, cssW, cssH);
  } else {
    const page = await sources[pg.src].doc.getPage(pg.srcIndex + 1);
    if (token !== renderToken) return;
    curViewport = vs.cropRect ? null : page.getViewport({ scale, rotation: vs.rot });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    try { await renderPdfPageCropped(ctx, page, vs, scale * dpr, cssW * dpr, cssH * dpr,
      { onTask: t => { pageRenderTask = t; }, isCurrent: () => token === renderToken }); }
    catch (e) {
      if (token !== renderToken || /cancel/i.test(e.message || '')) return;
      status('頁面渲染失敗：' + e.message); return;
    }
    if (token !== renderToken) return;
  }
  $('#page-input').value = current + 1;
  $('#page-total').textContent = pages.length;
  $('#zoom-label').textContent = Math.round(scale * 100) + '%';
  const selSeg = selection && (selection.pageRects && selection.pageRects.length
    ? selection.pageRects.find(s => s.page === current)
    : (selection.page === current ? selection : null));
  if (selSeg) highlightRects(selSeg.rects, 'sel-box');
  else if (lastHighlight && lastHighlight.page === current) highlightRects(lastHighlight.rects, lastHighlight.cls);
  drawOverlay();
  renderFormLayer();
  if (window.UxLayer) window.UxLayer.drawHandles();
  $$('.thumb').forEach((t, i) => t.classList.toggle('current', i === current));
  if (viewMode !== 'single') renderSecondPage();
  else $('#page-holder2').hidden = true;
}
function pagesAcross() {
  if (viewMode === 'two') return (coverAlone && current === 0) ? 1 : 2;
  return 1; // single 與 split（每區一頁）
}
function secondPageIndex() {
  if (viewMode === 'split') return splitPage;
  if (viewMode === 'two') {
    if (coverAlone && current === 0) return -1; // 封面單獨
    return current + 1;
  }
  return -1;
}
let secondRenderTask = null, secondRenderSeq = 0;
async function renderSecondPage() {
  const myToken = renderToken;
  const mySeq = ++secondRenderSeq;
  if (secondRenderTask) { try { secondRenderTask.cancel(); } catch (e) { /* ignore */ } secondRenderTask = null; }
  const scaleUsed = scale; // v12.1：與主頁同一 scale 來源，途中變倍率就重畫
  const idx = secondPageIndex();
  const holder = $('#page-holder2');
  if (idx < 0 || idx >= pages.length || idx === current && viewMode === 'two') { holder.hidden = true; return; }
  holder.hidden = false;
  holder.dataset.idx = String(idx);
  const pg = pages[idx];
  const vs = pageViewSize(pg);
  const canvas = $('#page-canvas2');
  const dpr = window.devicePixelRatio || 1;
  const cssW = Math.round(vs.w * scale), cssH = Math.round(vs.h * scale);
  canvas.width = cssW * dpr; canvas.height = cssH * dpr;
  canvas.style.width = cssW + 'px'; canvas.style.height = cssH + 'px';
  const ov2 = $('#overlay2');
  if (ov2) {
    ov2.width = cssW * dpr; ov2.height = cssH * dpr;
    ov2.style.width = cssW + 'px'; ov2.style.height = cssH + 'px';
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cssW, cssH);
  if (pg.imageDataUrl) {
    const img = await loadImage(pg.imageDataUrl);
    if (mySeq !== secondRenderSeq) return;
    ctx.drawImage(img, 0, 0, cssW, cssH);
  } else if (!pg.blank && sources[pg.src]) {
    const page = await sources[pg.src].doc.getPage(pg.srcIndex + 1);
    if (mySeq !== secondRenderSeq) return;
    if (scale !== scaleUsed) { renderSecondPage(); return; }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    try { await renderPdfPageCropped(ctx, page, vs, scaleUsed * dpr, cssW * dpr, cssH * dpr,
      { onTask: t => { secondRenderTask = t; }, isCurrent: () => mySeq === secondRenderSeq }); }
    catch (e) { return; }
    if (myToken !== renderToken) return;
  }
  $('#pnum2').textContent = viewMode === 'split'
    ? '分割區：第 ' + (idx + 1) + ' 頁（可直接編輯）'
    : '第 ' + (idx + 1) + ' 頁';
  const spInput = $('#split-page-input');
  if (spInput && viewMode === 'split') spInput.value = idx + 1;
  drawAltOverlay();
  holder.onclick = null; // v12：右頁/分割區直接編輯，不再點一下跳頁/交換（交換用分割工具列按鈕）
}
/* ---------- v12 跨頁編輯（雙頁右頁/分割區/連續捲動） ----------
   點哪頁改哪頁：第二頁與連續捲動頁面都有自己的 overlay，
   註解直接建立在被點的那一頁，不必回單頁。 */
let altDraft = null;
function drawAnnsToCanvas(canvasEl, pageIdx, scaleVal, draft) {
  const pg = pages[pageIdx];
  if (!pg || !canvasEl) return;
  const vs = pageViewSize(pg);
  const dpr = canvasEl.width / Math.max(1, parseFloat(canvasEl.style.width) || canvasEl.width);
  const ctx = canvasEl.getContext('2d');
  const saved = { scale, curDims, curViewport };
  scale = scaleVal;
  curDims = { w: vs.baseW, h: vs.baseH, rot: vs.rot, ox: vs.ox || 0, oy: vs.oy || 0 };
  curViewport = null;
  try {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
    (pg.anns || []).concat(draft ? [draft] : []).forEach(a => {
      /* 單一註解畫失敗不可整批中斷：快照曾因此失敗、剪貼簿留舊圖，
         看起來像翻譯後快照還是原文。跳過壞的、其餘照畫。 */
      try { drawAnn(ctx, a); } catch (e) { /* skip bad ann */ }
    });
    scheduleThumbRefresh(pageIdx); // 雙頁/分割/連續捲動改的頁也要同步縮圖
    /* #465 殘影真因：右頁/分割/連續 overlay 以前不畫向量編輯預覽，
       多選移動後原線還在（殘影）、新位置不畫，圈選也看不到高亮。 */
    drawVectorEditsPreview(ctx, pageIdx);
    drawVectorSelection(ctx, pageIdx);
    const selIds = new Set(multiSel);
    if (selectedId != null) selIds.add(selectedId);
    selIds.forEach(id => {
      const sel = (pg.anns || []).find(a => a.id === id);
      if (!sel) return;
      const b = annBBox(sel);
      const c1 = pdfToView(b.x, b.y + b.h), c2 = pdfToView(b.x + b.w, b.y);
      ctx.save();
      ctx.strokeStyle = '#2f6fed'; ctx.setLineDash([6, 4]); ctx.lineWidth = 1.5;
      ctx.strokeRect(Math.min(c1[0], c2[0]), Math.min(c1[1], c2[1]),
        Math.abs(c2[0] - c1[0]), Math.abs(c2[1] - c1[1]));
      ctx.restore();
    });
  } finally {
    scale = saved.scale; curDims = saved.curDims; curViewport = saved.curViewport;
  }
}
function drawAltOverlay() {
  const idx = secondPageIndex();
  const ov2 = $('#overlay2');
  if (idx < 0 || !ov2) return;
  drawAnnsToCanvas(ov2, idx, scale, altDraft);
}
function viewToPdfAlt(vx, vy, pg, scaleVal) {
  const vs = pageViewSize(pg);
  const x = vx / scaleVal, y = vy / scaleVal;
  const ox = vs.ox || 0, oy = vs.oy || 0;
  if (vs.rot === 90) return [y + ox, x + oy];
  if (vs.rot === 180) return [vs.baseW - x + ox, y + oy];
  if (vs.rot === 270) return [vs.baseW - y + ox, vs.baseH - x + oy];
  return [x + ox, vs.baseH - y + oy];
}
function pdfToViewAlt(x, y, pg, scaleVal) {
  const vs = pageViewSize(pg), s = scaleVal;
  x -= vs.ox || 0; y -= vs.oy || 0;
  if (vs.rot === 90) return [y * s, x * s];
  if (vs.rot === 180) return [(vs.baseW - x) * s, y * s];
  if (vs.rot === 270) return [(vs.baseH - y) * s, (vs.baseW - x) * s];
  return [x * s, (vs.baseH - y) * s];
}
/* #71 各模式原地文字編輯：ctx={holder,scaleVal,clientX,clientY,onCommit}，
   無 ctx 時用單頁 holder。永遠不跳窗。 */
async function inlineEditAt(pageIdx, px, py, ctx) {
  ctx = ctx || {};
  if (!window.TextEdit) { status('文字編輯器尚未載入'); return false; }
  const pg = pages[pageIdx];
  const sv = ctx.scaleVal || scale;
  return window.TextEdit.openInlineAt({ pageIdx, px, py,
    holder: ctx.holder || $('#page-holder'), scaleVal: sv,
    toView: (x, y) => pdfToViewAlt(x, y, pg, sv),
    toPdf: (vx, vy) => viewToPdfAlt(vx, vy, pg, sv),
    clientX: ctx.clientX, clientY: ctx.clientY, onCommit: ctx.onCommit });
}
function inlineNewText(pageIdx, px, py, ctx) {
  ctx = ctx || {};
  if (!window.TextEdit) { status('文字編輯器尚未載入'); return false; }
  const pg = pages[pageIdx];
  const sv = ctx.scaleVal || scale;
  const o = opts();
  return window.TextEdit.openInlineNew({ pageIdx, px, py, size: o.size,
    holder: ctx.holder || $('#page-holder'), scaleVal: sv,
    toView: (x, y) => pdfToViewAlt(x, y, pg, sv),
    toPdf: (vx, vy) => viewToPdfAlt(vx, vy, pg, sv),
    onCommit: ctx.onCommit });
}
async function inlineCoverAt(pageIdx, rect, ctx) {
  ctx = ctx || {};
  if (!window.TextEdit) { status('文字編輯器尚未載入'); return false; }
  const pg = pages[pageIdx];
  const sv = ctx.scaleVal || scale;
  return window.TextEdit.openInlineCover({ pageIdx, rect, size: opts().size,
    holder: ctx.holder || $('#page-holder'), scaleVal: sv,
    toView: (x, y) => pdfToViewAlt(x, y, pg, sv),
    toPdf: (vx, vy) => viewToPdfAlt(vx, vy, pg, sv),
    onCommit: ctx.onCommit });
}
function inlineEditAnn(pageIdx, ann, ctx) {
  ctx = ctx || {};
  if (!window.TextEdit) { status('文字編輯器尚未載入'); return false; }
  const pg = pages[pageIdx];
  const sv = ctx.scaleVal || scale;
  return window.TextEdit.openInlineAnn({ pageIdx, ann,
    holder: ctx.holder || $('#page-holder'), scaleVal: sv,
    toView: (x, y) => pdfToViewAlt(x, y, pg, sv),
    toPdf: (vx, vy) => viewToPdfAlt(vx, vy, pg, sv),
    clientX: ctx.clientX, clientY: ctx.clientY, onCommit: ctx.onCommit });
}
function hitTestPage(pageIdx, px, py) {
  const anns = pages[pageIdx].anns || [];
  for (let i = anns.length - 1; i >= 0; i--) {
    const b = annBBox(anns[i]);
    if (px >= b.x - 3 && px <= b.x + b.w + 3 && py >= b.y - 3 && py <= b.y + b.h + 3)
      return anns[i];
  }
  return null;
}
/* #91 箭頭標註：只認文字框本身（不含引線目標到框之間的空白），
   點既有框原地編輯、點空白才新增，避免疊新框。 */
function hitCalloutBox(pageIdx, px, py) {
  const anns = (pages[pageIdx] && pages[pageIdx].anns) || [];
  for (let i = anns.length - 1; i >= 0; i--) {
    const a = anns[i];
    if (a.type !== 'callout' || a.x == null || a.y == null) continue;
    if (px >= a.x - 4 && px <= a.x + (a.w || 0) + 4 &&
        py >= a.y - 4 && py <= a.y + (a.h || 0) + 4) return a;
  }
  return null;
}
/* 在指定頁面以目前工具建立註解（拖曳型工具由呼叫端給 rect/points） */
async function altCreateAnn(pageIdx, kind, data) {
  const o = opts();
  if (kind === 'rect' || kind === 'ellipse' || kind === 'cloud') {
    return addAnn({ type: kind, ...data.rect, color: o.color, lineWidth: o.lineWidth,
      opacity: o.opacity, fill: o.fill, fillOpacity: o.fillOpacity,
      points: kind === 'cloud' ? [[data.rect.x, data.rect.y]] : undefined }, pageIdx);
  }
  if (kind === 'highlight' || kind === 'underline' || kind === 'strikethrough') {
    return addAnn({ type: kind, ...data.rect, rects: [data.rect],
      color: kind === 'highlight' ? '#ffee58' : o.color,
      lineWidth: o.lineWidth, opacity: o.opacity }, pageIdx);
  }
  if (kind === 'line' || kind === 'arrow') {
    return addAnn({ type: kind, points: data.points, color: o.color,
      lineWidth: o.lineWidth, opacity: o.opacity, arrowStyle: o.arrowStyle,
      fill: o.fill, fillOpacity: o.fillOpacity }, pageIdx);
  }
  if (kind === 'freehand') {
    return addAnn({ type: 'freehand', points: data.points, color: o.color,
      lineWidth: o.lineWidth, opacity: o.opacity }, pageIdx);
  }
  if (kind === 'cover' || kind === 'redact' || kind === 'link') {
    if (kind === 'cover') {
      // 原地編輯不跳窗；commit 成 textblock 真蓋/真刪舊字
      await inlineCoverAt(pageIdx, data.rect, data.ctx);
      return null;
    }
    if (kind === 'link') {
      const url = await textModal('建立連結', '輸入網址 URL');
      if (!url) return null;
      return addAnn({ type: 'link', ...data.rect,
        url: /^https?:\/\//i.test(url) ? url : 'https://' + url }, pageIdx);
    }
    return addAnn({ type: 'redact', ...data.rect }, pageIdx);
  }
  if (kind.startsWith('field')) {
    await createFieldFlow(kind, data.rect, pageIdx);
    return null;
  }
  if (kind === 'table') {
    const pend = window.TableUI && window.TableUI.pending
      ? window.TableUI.pending() : { rows: 3, cols: 3, style: 'grid' };
    const r = data.rect;
    const created = addAnn(window.TableCore.create(
      r.x, r.y, Math.max(40, r.w), Math.max(30, r.h),
      pend.rows, pend.cols, pend.style), pageIdx);
    if (window.TableUI && window.TableUI.afterCreate)
      window.TableUI.afterCreate(pageIdx, created, data.ctx || {});
    return created;
  }
  if (kind === 'callout') {
    // #91 連續/雙頁/分割空白新增：與單頁同一流程（先點目標、拖出文字框、原地打字）
    const cst = window.CalloutCore.styleByName(calloutStyleName);
    const created = addAnn({ type: 'callout', points: [data.target], ...data.rect,
      text: '標註文字', color: cst.color, borderColor: cst.color, fill: cst.fill, cloud: cst.cloud,
      dashed: cst.dashed, shape: cst.shape, borderStyle: cst.borderStyle, lineWidthMul: cst.lineWidthMul, textColor: cst.textColor, styleName: cst.name, lineWidth: o.lineWidth, size: 12,
      arrowStyle: calloutArrowStyle, arrowSize: calloutArrowSize,
      leaderStyle: calloutLeaderStyle, leaderShape: calloutLeaderShape }, pageIdx);
    inlineEditAnn(pageIdx, created, data.ctx || {});
    return created;
  }
  return null;
}
async function altClickAnn(pageIdx, px, py, ctx) {
  const o = opts();
  if (pendingPlace) {
    const fitP = clampPlacedInPage(pendingPlace.w, pendingPlace.h, pageDimsOf(pageIdx), px, py);
    const ann = addAnn({ type: pendingPlace.type, dataUrl: pendingPlace.dataUrl, ...fitP }, pageIdx);
    pendingPlace = null;
    selectPlacedImage(ann);
    status('已放上第 ' + (pageIdx + 1) + ' 頁：拖曳移動，拉四角/四邊控制點調整大小（Shift+角點等比例）');
    return ann;
  }
  if (tool === 'text' || tool === 'typewriter') {
    inlineNewText(pageIdx, px, py, ctx); // #71 原地打字，不跳窗
    return null;
  } else if (tool === 'note') {
    const ann = addAnn({ type: 'note', text: '', x: px, y: py - 100, w: 175, h: 100,
      size: 12, color: '#d9b310', bg: '#fff59d' }, pageIdx);
    selectedId = ann.id; drawOverlay();
    if (!store.prefs || store.prefs.notePopup !== false)
      inlineEditAnn(pageIdx, ann, ctx); // 原地打字，不跳窗（偏好 notePopup 可關）
    else status('便利貼已新增（偏好設定為不自動開啟內容，雙擊或右鍵編輯）');
    return ann;
  } else if (tool === 'stamp') {
    const st = stampText();
    return addAnn(stampAnnFields(st, px, py, o.opacity), pageIdx);
  } else if (tool === 'placeholder') {
    return addAnn({ type: 'placeholder', text: '請在此簽名',
      x: px - 90, y: py - 25, w: 180, h: 50, size: 12, color: '#2f6fed' }, pageIdx);
  } else if (tool === 'edittext') {
    await inlineEditAt(pageIdx, px, py, ctx); // #71 原地編輯，不跳窗
  }
  return null;
}
const ALT_DRAG_TOOLS = ['rect', 'ellipse', 'cloud', 'cover', 'redact', 'link', 'callout', 'table',
  'highlight', 'underline', 'strikethrough', 'line', 'arrow', 'freehand',
  'fieldText', 'fieldCheck', 'fieldDropdown', 'fieldRadio', 'fieldButton',
  'fieldList', 'fieldSignature', 'snapshot', 'crop'];
/* 統一物件命中測試（編輯所有內容 editobjects）：
   既有註解 → 原文件文字區塊 → 原文件向量線條/形狀 → 原文件圖片。
   審查補強（規格原稿外）：曲線 c/v/y 取樣命中、封閉填色用點在多邊形內
   （不用 bbox 誤判）、描邊矩形只認邊、最上層（後繪）形狀優先、
   內容窗格以被點頁面重建（雙頁/分割/連續非目前頁亦正確）。 */
function distToSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (!len2) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}
function shapeHitDistance(sh, px, py) {
  const [bx, by, bw, bh] = sh.bbox || [0, 0, 0, 0];
  const bboxDist = Math.hypot(Math.max(bx - px, 0, px - (bx + bw)),
    Math.max(by - py, 0, py - (by + bh)));
  if (bboxDist > 60) return bboxDist;
  // 攤平路徑為折線點列（曲線取樣），同時收集封閉子路徑供填色判定
  const subpaths = [];
  let cur = null, start = null, pts = null;
  const begin = (p) => { pts = [p]; subpaths.push(pts); cur = p; start = p; };
  const cubic = (p0, p1, p2, p3) => {
    for (let i = 1; i <= 16; i++) {
      const t = i / 16, u = 1 - t;
      pts.push([
        u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
        u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]]);
    }
    cur = p3;
  };
  for (const seg of (sh.segments || [])) {
    if (seg.op === 'm' && seg.pts[0]) begin(seg.pts[0]);
    else if (seg.op === 'l' && seg.pts[0]) { if (!pts) begin(seg.pts[0]); else { pts.push(seg.pts[0]); cur = seg.pts[0]; } }
    else if (seg.op === 'c' && cur && seg.pts.length >= 3) cubic(cur, seg.pts[0], seg.pts[1], seg.pts[2]);
    else if (seg.op === 'v' && cur && seg.pts.length >= 2) cubic(cur, cur, seg.pts[0], seg.pts[1]);
    else if (seg.op === 'y' && cur && seg.pts.length >= 2) cubic(cur, seg.pts[0], seg.pts[1], seg.pts[1]);
    else if (seg.op === 're' && seg.pts.length >= 4) {
      begin(seg.pts[0]);
      pts.push(seg.pts[1], seg.pts[2], seg.pts[3], seg.pts[0]);
      cur = seg.pts[0];
    } else if (seg.op === 'h' && pts && start) { pts.push(start); cur = start; }
  }
  // 描邊（含 fillStroke 的邊）：點到任一線段距離在容差內
  let best = Infinity;
  if (sh.paint !== 'fill') {
    for (const sp of subpaths)
      for (let i = 1; i < sp.length; i++)
        best = Math.min(best, distToSeg(px, py, sp[i - 1][0], sp[i - 1][1], sp[i][0], sp[i][1]));
  }
  // 填色：點在封閉子路徑內（ray casting），不用 bbox 誤判
  if (sh.paint && sh.paint !== 'stroke') {
    for (const sp of subpaths) {
      if (sp.length < 3) continue;
      let inside = false;
      for (let i = 0, j = sp.length - 1; i < sp.length; j = i++) {
        const [xi, yi] = sp[i], [xj, yj] = sp[j];
        if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) inside = !inside;
      }
      if (inside) return 0;
    }
  }
  return best;
}
function shapeHitTest(sh, px, py, tol) { return shapeHitDistance(sh, px, py) <= tol; }

function vectorEditOf(pg, index) {
  return ((pg && pg.vectorEdits) || []).find(e => e.index === index) || {};
}
function vectorBBox(shape, edit) {
  const [x, y, w, h] = shape.bbox || [0, 0, 0, 0];
  const e = edit || {};
  if (e.points && e.points.length) {
    const xs = e.points.map(p => p[0] + (e.dx || 0));
    const ys = e.points.map(p => p[1] + (e.dy || 0));
    return { x: Math.min(...xs), y: Math.min(...ys),
      w: Math.max(0.1, Math.max(...xs) - Math.min(...xs)),
      h: Math.max(0.1, Math.max(...ys) - Math.min(...ys)) };
  }
  return { x: x + (e.dx || 0), y: y + (e.dy || 0),
    w: Math.max(0.1, w * (e.scaleX != null ? e.scaleX : 1)),
    h: Math.max(0.1, h * (e.scaleY != null ? e.scaleY : 1)) };
}
/* #406 已編輯形狀登記：取消選取後預覽仍要遮原線、畫新樣子，
   不能只在選取時畫，否則移動/刪除看起來像背景殘留。 */
const vectorShapeRegistry = new WeakMap();
function registerVectorShape(pg, shape) {
  if (!pg || !shape) return;
  let m = vectorShapeRegistry.get(pg);
  if (!m) { m = new Map(); vectorShapeRegistry.set(pg, m); }
  m.set(shape.index, shape);
}
function registeredVectorShape(pg, index) {
  const m = pg && vectorShapeRegistry.get(pg);
  return m ? m.get(index) : null;
}
const vectorShapeLoading = new WeakSet();
const vectorShapesLoaded = new WeakSet();
/* #469 整頁形狀只嘗試載入一次：編輯紀錄找不到對應形狀時
   載入後仍 missing，若每次重繪都再載入＋重繪會無限迴圈凍結。 */
const vectorShapeLoadAttempted = new WeakSet();
function ensureVectorShapes(pg) {
  if (!pg || pg.blank || pg.imageDataUrl || !window.V8Layer || !window.V8Core) return;
  if (!(pg.vectorEdits || []).length || vectorShapeLoading.has(pg)) return;
  /* #430 需要整頁形狀才能在遮罩後重繪交叉線/箭頭，只登記已編輯的
     形狀不夠；整頁載入過一次就不再重載。 */
  if (vectorShapesLoaded.has(pg)) return;
  vectorShapeLoading.add(pg);
  window.V8Layer.pageContentString(pg).then(content => {
    (window.V8Core.buildContentTree(content).shapes || [])
      .forEach(sh => registerVectorShape(pg, sh));
    vectorShapesLoaded.add(pg);
    vectorShapeLoading.delete(pg);
    drawOverlay();
    if (typeof renderSecondPage === 'function') renderSecondPage();
    window.dispatchEvent(new CustomEvent('vector-shapes-loaded',
      { detail: { pageIdx: pages.indexOf(pg) } }));
  }).catch(() => vectorShapeLoading.delete(pg));
}
function vectorEditActive(edit) {
  if (!edit) return false;
  return !!(edit.delete || edit.stroke || edit.fill || edit.lineWidth != null ||
    edit.paint || (edit.opacity != null && edit.opacity < 0.999) ||
    edit.dx || edit.dy || edit.points ||
    (edit.scaleX != null && edit.scaleX !== 1) ||
    (edit.scaleY != null && edit.scaleY !== 1));
}
function vectorDragHit(px, py, onlyShape, pageIdx, scaleVal) {
  const idx = pageIdx == null ? current : pageIdx;
  const list = onlyShape ? [{ pageIdx: idx, shape: onlyShape }]
    : selectedVectors.filter(x => x.pageIdx === idx);
  return list.some(x => vectorDragHitShape(px, py, x.shape, idx, scaleVal));
}
/* #469 已多選向量命中（帶頁碼）：右頁/分割/連續拖已選線本身
   要建立整組移動，不能落入重新圈選。座標以編輯後位置判定。 */
function vectorDragHitItem(pageIdx, px, py, scaleVal) {
  return selectedVectors.find(x => x.pageIdx === pageIdx &&
    vectorDragHitShape(px, py, x.shape, pageIdx, scaleVal)) || null;
}
function vectorDragHitShape(px, py, sh, pageIdx, scaleVal) {
  const pg = pages[pageIdx == null ? current : pageIdx];
  if (!pg || !sh) return false;
  const edit = vectorEditOf(pg, sh.index);
  const b = vectorBBox(sh, edit);
  const tol = 10 / Math.max(scaleVal || scale, 0.5);
  if (px < b.x - tol || px > b.x + b.w + tol ||
      py < b.y - tol || py > b.y + b.h + tol) return false;
  // 控制點附近可拖縮放
  const handles = [[b.x, b.y], [b.x + b.w / 2, b.y], [b.x + b.w, b.y],
    [b.x, b.y + b.h / 2], [b.x + b.w, b.y + b.h / 2],
    [b.x, b.y + b.h], [b.x + b.w / 2, b.y + b.h], [b.x + b.w, b.y + b.h]];
  if (handles.some(h => Math.abs(px - h[0]) <= tol && Math.abs(py - h[1]) <= tol)) return true;
  // 封閉/填色形狀框內可拖；開放線條須靠近線本身，
  // 否則長斜線的大外框會擋住選取其他物件。
  if (sh.closed || sh.paint !== 'stroke') return true;
  const sx = edit.scaleX != null ? edit.scaleX : 1;
  const sy = edit.scaleY != null ? edit.scaleY : 1;
  const qx = edit.points ? px - (edit.dx || 0)
    : sh.bbox[0] + (px - (edit.dx || 0) - sh.bbox[0]) / (sx || 1);
  const qy = edit.points ? py - (edit.dy || 0)
    : sh.bbox[1] + (py - (edit.dy || 0) - sh.bbox[1]) / (sy || 1);
  const probe = edit.points
    ? Object.assign({}, sh, { segments: edit.points.map((p, i) =>
        ({ op: i ? 'l' : 'm', pts: [p] })) })
    : sh;
  return shapeHitDistance(probe, qx, qy) <= tol;
}

/* #406 控制點（比照 wang 參考影片）：端點小圓點拖曳改形狀、
   中點小圓點拖曳移動（開放線條）或調整該邊（封閉形狀/圓形）。
   不畫大外框方塊，只留細高亮＋端點/中點。 */
function vectorDisplayPoint(sh, edit, raw, flatIdx) {
  const e = edit || {};
  if (e.points && flatIdx < e.points.length)
    return [e.points[flatIdx][0] + (e.dx || 0), e.points[flatIdx][1] + (e.dy || 0)];
  const sx = e.scaleX != null ? e.scaleX : 1, sy = e.scaleY != null ? e.scaleY : 1;
  return [sh.bbox[0] + (raw[0] - sh.bbox[0]) * sx + (e.dx || 0),
          sh.bbox[1] + (raw[1] - sh.bbox[1]) * sy + (e.dy || 0)];
}
function vectorHandles(sh, edit) {
  const e = edit || {}, handles = [];
  let flatIdx = 0, prev = null;
  for (const seg of (sh.segments || [])) {
    const pts = seg.pts || [];
    pts.forEach((raw, pi) => {
      const q = vectorDisplayPoint(sh, e, raw, flatIdx);
      const isEnd = seg.op === 'm' || seg.op === 'l' || seg.op === 're' ||
        ((seg.op === 'c' || seg.op === 'v' || seg.op === 'y') && pi === pts.length - 1);
      if (isEnd) handles.push({ x: q[0], y: q[1], kind: 'endpoint',
        nodeIdx: flatIdx, curve: !(seg.op === 'm' || seg.op === 'l' || seg.op === 're') });
      if (!sh.closed && seg.op === 'l' && prev)
        handles.push({ x: (prev[0] + q[0]) / 2, y: (prev[1] + q[1]) / 2, kind: 'midpoint' });
      if (isEnd) prev = q;
      flatIdx++;
    });
    if (seg.op === 'h') prev = null;
  }
  if (sh.closed) {
    const b = vectorBBox(sh, e);
    if (b.w > 4) {
      handles.push({ x: b.x + b.w / 2, y: b.y + b.h, kind: 'midpoint', dir: 'n' });
      handles.push({ x: b.x + b.w / 2, y: b.y, kind: 'midpoint', dir: 's' });
    }
    if (b.h > 4) {
      handles.push({ x: b.x, y: b.y + b.h / 2, kind: 'midpoint', dir: 'w' });
      handles.push({ x: b.x + b.w, y: b.y + b.h / 2, kind: 'midpoint', dir: 'e' });
    }
  }
  // 端點與中點重疊時只留端點（圓形四邊中點即曲線端點，拖曳走調整該邊）
  return handles.filter((h, i) => !handles.some((o, j) => j !== i &&
    Math.hypot(o.x - h.x, o.y - h.y) < 2 &&
    ((h.kind === 'endpoint' && o.kind === 'midpoint' && o.dir) ||
     (j < i && o.kind === h.kind))));
}
function applyVectorEdit(pageIdx, shape, patch) {
  const pg = pages[pageIdx]; if (!pg || !shape) return null;
  registerVectorShape(pg, shape);
  const cur = vectorEditOf(pg, shape.index);
  const next = Object.assign({}, cur, patch, { index: shape.index });
  pg.vectorEdits = (pg.vectorEdits || []).filter(e => e.index !== shape.index);
  pg.vectorEdits.push(next);
  markDirty();
  return next;
}
/* #436 編輯後形狀的顯示座標：命中判定必須跟畫面一致。
   舊版 pickVectorNear 直接用內容串流的原始座標算距離，沒看
   vectorEdits，線條移動後點新位置選不到、點舊空位置反而選得到，
   刪除後還能把已刪線條選回來；選取中的 vectorDragHit 有反變換，
   所以移動當下看不出來，取消選取後才爆。 */
function editedVectorShape(sh, edit) {
  const e = edit || {};
  if (!e.dx && !e.dy && !e.points && e.scaleX == null && e.scaleY == null &&
      !e.paint) return sh;
  let flatIdx = 0;
  const segments = (sh.segments || []).map(seg => ({ op: seg.op,
    pts: (seg.pts || []).map(p => vectorDisplayPoint(sh, e, p, flatIdx++)) }));
  const b = vectorBBox(sh, e);
  return Object.assign({}, sh, { segments,
    bbox: [b.x, b.y, b.w, b.h], paint: e.paint || sh.paint });
}
function editedShapeHitDistance(sh, edit, px, py) {
  if (edit && edit.delete) return Infinity;
  return shapeHitDistance(editedVectorShape(sh, edit), px, py);
}
const vectorShapeCache = new Map();
async function loadVectorShapes(idx) {
  const pg = pages[idx];
  if (!pg || pg.blank || pg.imageDataUrl || !window.V8Layer || !window.V8Core) return [];
  const content = await window.V8Layer.pageContentString(pg);
  /* CAD 大圖內容串流常超過 4MB：舊版 slice 截斷後，後半段線條
     根本不在解析結果裡，怎麼點都選不到（#378 真因之一）。
     改解析完整串流並快取，避免每次點擊重解析。 */
  const key = pg.src + ':' + pg.srcIndex + ':' + content.length;
  let shapes = vectorShapeCache.get(key);
  if (!shapes) {
    shapes = window.V8Core.buildContentTree(content).shapes || [];
    if (vectorShapeCache.size > 8) vectorShapeCache.clear();
    vectorShapeCache.set(key, shapes);
  }
  shapes.forEach(sh => registerVectorShape(pg, sh));
  vectorShapesLoaded.add(pg);
  return shapes;
}
async function pickVectorNear(idx, px, py, scaleVal) {
  const pg = pages[idx];
  if (!pg || pg.blank || pg.imageDataUrl || !window.V8Layer || !window.V8Core) return null;
  const shapes = await loadVectorShapes(idx);
  /* 細線容差放大到螢幕 10px，且取距離最近的一條：
     舊版 5px 且取最上層，CAD 細線/箭頭很容易點偏或被長線搶走。 */
  const tol = Math.max(3, 10 / Math.max(scaleVal || scale, 0.2));
  let best = null;
  for (const sh of shapes) {
    /* #436 用編輯後顯示座標判定；已刪除形狀跳過，不再被選取 */
    const edit = vectorEditOf(pg, sh.index);
    if (edit.delete) continue;
    const d = editedShapeHitDistance(sh, edit, px, py);
    if (d <= tol && (!best || d < best.dist)) best = { shape: sh, dist: d, tol };
  }
  return best;
}
async function pickVectorAt(idx, px, py, scaleVal) {
  const hit = await pickVectorNear(idx, px, py, scaleVal);
  return hit ? hit.shape : null;
}
function selectVector(pageIdx, shape, opts) {
  opts = opts || {};
  if (!shape) { setVectorSelection([]); }
  else if (opts.additive) {
    /* #430 Shift/Ctrl 點選加入/取消多選，線與箭頭一起移動 */
    const exists = selectedVectors.some(x => x.pageIdx === pageIdx && x.shape.index === shape.index);
    setVectorSelection(exists
      ? selectedVectors.filter(x => !(x.pageIdx === pageIdx && x.shape.index === shape.index))
      : selectedVectors.concat([{ pageIdx, shape }])); // #469 跨頁加選保留先前頁選取
    registerVectorShape(pages[pageIdx], shape);
  } else {
    setVectorSelection([{ pageIdx, shape }]);
    selectedId = null; multiSel.clear();
    registerVectorShape(pages[pageIdx], shape);
  }
  drawOverlay();
  if (typeof updateProps === 'function') updateProps();
  return selectedVectors.length;
}
/* #465 滑鼠圈選多選：舊版只有 Shift/Ctrl 逐支點選，空白拖曳只選文字。
   圈選框與線段相交就算選到（長線穿過框、端點在框外也選），
   註解以範圍相交判定；已刪除/含裁切向量不選，已移動以顯示位置判定。 */
function rectsIntersect(a, b) {
  return a.x <= b.x + b.w && a.x + a.w >= b.x &&
    a.y <= b.y + b.h && a.y + a.h >= b.y;
}
function pointInRect(p, r) {
  return p[0] >= r.x && p[0] <= r.x + r.w && p[1] >= r.y && p[1] <= r.y + r.h;
}
function segmentIntersectsRect(p, q, r) {
  if (pointInRect(p, r) || pointInRect(q, r)) return true;
  const edges = [
    [[r.x, r.y], [r.x + r.w, r.y]], [[r.x + r.w, r.y], [r.x + r.w, r.y + r.h]],
    [[r.x + r.w, r.y + r.h], [r.x, r.y + r.h]], [[r.x, r.y + r.h], [r.x, r.y]]];
  const cross = (a, b, c) =>
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const onSeg = (a, b, c) => Math.min(a[0], c[0]) <= b[0] && b[0] <= Math.max(a[0], c[0]) &&
    Math.min(a[1], c[1]) <= b[1] && b[1] <= Math.max(a[1], c[1]);
  return edges.some(([a, b]) => {
    const d1 = cross(a, b, p), d2 = cross(a, b, q);
    const d3 = cross(p, q, a), d4 = cross(p, q, b);
    return (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
      ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) ||
      (d1 === 0 && onSeg(a, p, b)) || (d2 === 0 && onSeg(a, q, b)) ||
      (d3 === 0 && onSeg(p, a, q)) || (d4 === 0 && onSeg(p, b, q));
  });
}
function vectorShapeIntersectsRect(sh, edit, r) {
  const shown = editedVectorShape(sh, edit);
  const b = shown.bbox || [0, 0, 0, 0];
  if (!rectsIntersect({ x: b[0], y: b[1], w: b[2], h: b[3] }, r)) return false;
  if (shown.closed || shown.paint !== 'stroke') return true;
  let prev = null, start = null;
  for (const seg of (shown.segments || [])) {
    if (seg.op === 'h') {
      if (prev && start && segmentIntersectsRect(prev, start, r)) return true;
      prev = null; start = null; continue;
    }
    for (const pt of (seg.pts || [])) {
      if (pointInRect(pt, r)) return true;
      if (prev && seg.op !== 'm' && segmentIntersectsRect(prev, pt, r)) return true;
      if (seg.op === 'm' || !start) start = pt;
      prev = pt;
    }
    if (seg.op === 're' && prev && start &&
        segmentIntersectsRect(prev, start, r)) return true;
  }
  return false;
}
async function marqueeSelectObjects(idx, rect, opts) {
  opts = opts || {};
  const pg = pages[idx];
  if (!pg || !rect || rect.w < 1 || rect.h < 1) return 0;
  const annHits = (pg.anns || []).filter(a => rectsIntersect(annBBox(a), rect));
  let shapes = [];
  try { shapes = await loadVectorShapes(idx); } catch (e) { shapes = []; }
  const vectorHits = shapes.filter(sh => {
    if (sh.hasClip) return false;
    const edit = vectorEditOf(pg, sh.index);
    return !edit.delete && vectorShapeIntersectsRect(sh, edit, rect);
  });
  if (!annHits.length && !vectorHits.length) return 0;
  if (opts.additive) {
    const haveVec = new Set(selectedVectors
      .filter(x => x.pageIdx === idx).map(x => x.shape.index));
    /* #469 跨頁加選保留先前頁選取，不再只留本頁 */
    setVectorSelection(selectedVectors.concat(
      vectorHits.filter(sh => !haveVec.has(sh.index))
        .map(shape => ({ pageIdx: idx, shape }))));
    annHits.forEach(a => multiSel.add(a.id));
  } else {
    setVectorSelection(vectorHits.map(shape => ({ pageIdx: idx, shape })));
    multiSel.clear();
    annHits.forEach(a => multiSel.add(a.id));
  }
  selectedId = annHits.length ? annHits[annHits.length - 1].id
    : (opts.additive ? selectedId : null);
  const total = selectedVectors.length + multiSel.size;
  status('已圈選多選 ' + total + ' 個物件（線條／箭頭 ' +
    selectedVectors.length + '、註解 ' + multiSel.size +
    '）：拖曳任一個一起移動，方向鍵整組移動，Delete 整組刪除，Shift 拖曳圈選加選');
  drawOverlay();
  if (idx !== current && typeof renderSecondPage === 'function') renderSecondPage();
  if (typeof updateProps === 'function') updateProps();
  return total;
}
/* #465 整組移動：拖已多選註解時，已多選線條/箭頭同量移動；
   舊版主頁只移註解、右頁/連續只移單一註解，線條留在原處看似殘影。 */
function moveSelectionGroup(pageIdx, dx, dy, primaryAnn) {
  const pg = pages[pageIdx]; if (!pg || (!dx && !dy)) return 0;
  /* primaryAnn 為 null＝拖已多選線條本身發起，整組（本頁線條＋
     已多選註解）一起移動；拖未多選註解則只移該註解。 */
  const groupMove = !primaryAnn || multiSel.has(primaryAnn.id);
  const anns = groupMove && multiSel.size
    ? (pg.anns || []).filter(a => multiSel.has(a.id))
    : (primaryAnn ? [primaryAnn] : []);
  anns.forEach(a => translateAnn(a, dx, dy));
  let moved = anns.length;
  if (groupMove) {
    selectedVectors.filter(x => x.pageIdx === pageIdx).forEach(x => {
      const cur = vectorEditOf(pg, x.shape.index);
      applyVectorEdit(pageIdx, x.shape,
        { dx: (cur.dx || 0) + dx, dy: (cur.dy || 0) + dy });
      moved++;
    });
  }
  return moved;
}
function marqueeDraftAnn(rect) {
  return { type: 'rect', ...rect, color: '#2f6fed', lineWidth: 1.5,
    fill: '#2f6fed', fillOpacity: 0.12, opacity: 0.9 };
}
function rgbArrHex(c) {
  if (!c) return '#000000';
  return '#' + c.map(v => Math.round(Math.max(0, Math.min(1, v)) * 255)
    .toString(16).padStart(2, '0')).join('');
}
function traceVectorPath(ctx, sh, edit) {
  const e = edit || {};
  const sx = e.scaleX != null ? e.scaleX : 1, sy = e.scaleY != null ? e.scaleY : 1;
  const ox = sh.bbox[0], oy = sh.bbox[1];
  let ptIdx = 0;
  const xf = p => {
    const q = (e.points && ptIdx < e.points.length) ? e.points[ptIdx] : p;
    ptIdx++;
    if (e.points) return [q[0] + (e.dx || 0), q[1] + (e.dy || 0)];
    return [ox + (p[0] - ox) * sx + (e.dx || 0), oy + (p[1] - oy) * sy + (e.dy || 0)];
  };
  ctx.beginPath();
  for (const seg of (sh.segments || [])) {
    if (seg.op === 'h') { ctx.closePath(); continue; }
    if (seg.op === 're') {
      seg.pts.forEach((p, i) => { const v = pdfToView(...xf(p));
        i ? ctx.lineTo(v[0], v[1]) : ctx.moveTo(v[0], v[1]); });
      ctx.closePath(); continue;
    }
    const pts = seg.pts.map(p => pdfToView(...xf(p)));
    if (!pts.length) continue;
    if (seg.op === 'm') ctx.moveTo(pts[0][0], pts[0][1]);
    else if (seg.op === 'l') ctx.lineTo(pts[0][0], pts[0][1]);
    else if (seg.op === 'c') ctx.bezierCurveTo(pts[0][0], pts[0][1], pts[1][0], pts[1][1], pts[2][0], pts[2][1]);
    else if (seg.op === 'v' || seg.op === 'y') ctx.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1]);
  }
}
/* #406/#430 編輯預覽：遮住原路徑後，必須重繪與原路徑相交的
   其他既有向量（交叉線、箭頭），否則白色遮罩會把它們切出缺口，
   看起來像斷掉。順序：先遮全部已編輯原路徑 → 重繪未編輯的相交
   形狀 → 畫全部編輯後路徑。存檔真改寫內容串流，遮罩只是預覽。 */
function drawVectorShapeAppearance(ctx, sh, edit) {
  const e = edit || {};
  if (e.delete) return;
  traceVectorPath(ctx, sh, e);
  ctx.globalAlpha = e.opacity != null ? e.opacity
    : (sh.opacity != null ? sh.opacity : 1);
  ctx.fillStyle = e.fill || rgbArrHex(sh.fill);
  ctx.strokeStyle = e.stroke || rgbArrHex(sh.stroke);
  ctx.lineWidth = Math.max(0.5,
    (e.lineWidth != null ? e.lineWidth : (sh.lineWidth || 1)) * scale);
  if (sh.dash && sh.dash.array && sh.dash.array.length)
    ctx.setLineDash(sh.dash.array.map(v => v * scale));
  else ctx.setLineDash([]);
  const paint = e.paint || sh.paint;
  if (paint !== 'stroke') ctx.fill();
  if (paint !== 'fill') ctx.stroke();
  ctx.globalAlpha = 1;
}
function maskVectorOriginal(ctx, sh) {
  traceVectorPath(ctx, sh, null);
  ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#ffffff';
  /* #465 精確寬度＋2px：+1px 蓋不掉抗鋸齒/方形端點邊緣，
     多選移動後原處留一圈殘影；交叉線在遮罩後會重繪，不會被切斷。 */
  ctx.lineWidth = Math.max(1, (sh.lineWidth || 1) * scale + 2);
  ctx.setLineDash([]);
  if (sh.paint !== 'stroke') ctx.fill();
  ctx.stroke();
}
function drawVectorEditPreview(ctx, sh, edit) {
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  maskVectorOriginal(ctx, sh);
  drawVectorShapeAppearance(ctx, sh, edit);
  ctx.restore();
}
function drawVectorEditsPreview(ctx, pageIdx) {
  const idx = pageIdx == null ? current : pageIdx;
  const pg = pages[idx]; if (!pg) return;
  ensureVectorShapes(pg);
  const items = [];
  let missingShape = false;
  for (const edit of (pg.vectorEdits || [])) {
    if (!vectorEditActive(edit)) continue;
    const sh = registeredVectorShape(pg, edit.index) ||
      (selectedVectors.find(x => x.pageIdx === idx &&
        x.shape.index === edit.index) || {}).shape || null;
    if (sh) items.push({ sh, edit }); else missingShape = true;
  }
  /* #465 殘影：已編輯形狀尚未登記時原線沒被遮罩＝移動後原處殘影。
     載入整頁形狀後重繪主頁/右頁/連續頁，不等下一次操作。 */
  /* #469 整頁只載一次：已載入/已嘗試過仍找不到就放棄，
     不再排程重繪，避免載入→重繪→再載入無限迴圈凍結畫面。 */
  if (missingShape && !vectorShapeLoading.has(pg) &&
      !vectorShapesLoaded.has(pg) && !vectorShapeLoadAttempted.has(pg)) {
    vectorShapeLoadAttempted.add(pg);
    vectorShapeLoading.add(pg);
    loadVectorShapes(idx).then(() => {
      vectorShapeLoading.delete(pg);
      drawOverlay();
      if (typeof renderSecondPage === 'function') renderSecondPage();
      window.dispatchEvent(new CustomEvent('vector-shapes-loaded',
        { detail: { pageIdx: idx } }));
    }).catch(() => vectorShapeLoading.delete(pg));
  }
  if (!items.length) return;
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  items.forEach(it => maskVectorOriginal(ctx, it.sh));
  const editedIdx = new Set(items.map(it => it.sh.index));
  const reg = vectorShapeRegistry.get(pg);
  if (reg) {
    for (const other of reg.values()) {
      if (editedIdx.has(other.index) || !other.bbox) continue;
      const hit = items.some(it => {
        const a = it.sh.bbox || [0, 0, 0, 0], b = other.bbox;
        const pad = Math.max(it.sh.lineWidth || 1, other.lineWidth || 1) + 2;
        return b[0] <= a[0] + a[2] + pad && b[0] + b[2] >= a[0] - pad &&
               b[1] <= a[1] + a[3] + pad && b[1] + b[3] >= a[1] - pad;
      });
      if (hit) drawVectorShapeAppearance(ctx, other, null);
    }
  }
  items.forEach(it => drawVectorShapeAppearance(ctx, it.sh, it.edit));
  ctx.restore();
}
function drawVectorSelection(ctx, pageIdx) {
  const idx = pageIdx == null ? current : pageIdx;
  const list = selectedVectors.filter(x => x.pageIdx === idx);
  if (!list.length) return;
  const pg = pages[idx]; if (!pg) return;
  ctx.save();
  for (const item of list) {
  const sh = item.shape;
  const edit = vectorEditOf(pg, sh.index);
  /* #406 比照參考影片：只畫細高亮（固定 2px 半透明藍）＋端點/中點
     小圓點，不畫大外框、不以原始線寬畫粗藍線蓋住原圖；已編輯路徑
     由 drawVectorEditsPreview 以實際顏色/粗細呈現，高亮仍疊在其上。 */
  traceVectorPath(ctx, sh, edit);
  ctx.strokeStyle = edit.delete ? 'rgba(211,47,47,.85)' : 'rgba(21,101,192,.75)';
  ctx.fillStyle = 'rgba(21,101,192,.10)';
  ctx.lineWidth = 2;
  ctx.setLineDash(edit.delete ? [6, 4] : []);
  if ((edit.paint || sh.paint) !== 'stroke') ctx.fill();
  ctx.stroke();
  }
  ctx.setLineDash([]);
  if (!selectedVector || selectedVector.pageIdx !== idx) { ctx.restore(); return; }
  const sh = selectedVector.shape, edit = vectorEditOf(pg, sh.index);
  for (const h of vectorHandles(sh, edit)) {
    const v = pdfToView(h.x, h.y);
    ctx.beginPath(); ctx.arc(v[0], v[1], 4.5, 0, Math.PI * 2);
    if (h.kind === 'endpoint') {
      ctx.fillStyle = '#fff'; ctx.strokeStyle = '#e65100'; ctx.lineWidth = 1.8;
    } else {
      ctx.fillStyle = '#1565c0'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5;
    }
    ctx.fill(); ctx.stroke();
  }
  ctx.restore();
}
async function smartEditObjectAt(idx, px, py, ctx) {
  ctx = ctx || {};
  const pg = pages[idx];
  if (!pg) return null;
  // 1. 優先偵測既有註解（圖片註解亦在此，維持拖曳）
  const annHit = hitTestPage(idx, px, py);
  if (annHit) {
    if (ctx.additive) {
      if (multiSel.has(annHit.id)) multiSel.delete(annHit.id); else multiSel.add(annHit.id);
      selectedId = annHit.id;
      status('已多選 ' + (selectedVectors.length + multiSel.size) + ' 個物件，拖曳任一個一起移動');
      return { kind: 'ann', ann: annHit, created: false, additive: true };
    }
    setVectorSelection([]);
    selectedId = annHit.id; multiSel.clear(); multiSel.add(annHit.id);
    status('已選取既有物件（' + (ANN_LABEL[annHit.type] || annHit.type) + '），可按住拖曳移動');
    return { kind: 'ann', ann: annHit, created: false };
  }
  // 2a. 線條正中點擊優先於文字區塊：CAD 線常穿過文字框，
  // 舊版文字先搶命中，線永遠選不到（#378）。
  let nearVector = null;
  if (!pg.blank && !pg.imageDataUrl && window.V8Layer && window.V8Core) {
    try { nearVector = await pickVectorNear(idx, px, py, ctx.scaleVal); } catch (e) {}
    if (nearVector && nearVector.dist <= Math.max(1.5, 3 / Math.max(ctx.scaleVal || scale, 0.2))) {
      const hitShape = nearVector.shape;
      if (hitShape.hasClip) {
        status('這條路徑含裁切效果，目前只能看不能改（避免改寫後裁切消失）');
        return { kind: 'vector-clip', shape: hitShape };
      }
      selectVector(idx, hitShape, { additive: !!ctx.additive });
      showSide('content');
      await window.V8Layer.buildContentTreePane(idx);
      window.V8Layer.renderShapeEditor(pg, hitShape);
      drawOverlay();
      status('已選取向量線條／形狀 #' + (hitShape.index + 1) +
        '：拖曳移動、拉控制點縮放、拖節點改端點、Delete 刪除，Shift/Ctrl 點選多條線/箭頭一起移動，右側屬性面板改色/邊框寬度即時生效');
      return { kind: 'vector', shape: hitShape };
    }
  }
  // 2. 偵測原文件文字區塊 → 原地編輯（最小區塊優先，避免大框搶命中）
  if (!pg.blank && !pg.imageDataUrl && window.Core3) {
    try {
      const { items } = await pageText(pg);
      const blocks = window.Core3.groupTextBlocks(items)
        .filter(b => px >= b.x - 3 && px <= b.x + b.w + 3 && py >= b.y - 3 && py <= b.y + b.h + 3)
        .sort((a, b) => (a.w * a.h) - (b.w * b.h));
      if (blocks.length) {
        status('偵測到「文字區塊」，進入原地編輯');
        await inlineEditAt(idx, px, py, ctx);
        return { kind: 'text' };
      }
    } catch (e) { /* 文字解析失敗則續試向量/圖片 */ }
  }
  // 3. 偵測原文件向量線條／形狀 → 開啟左側內容窗格底層編輯器
  if (!pg.blank && !pg.imageDataUrl && window.V8Layer && window.V8Core) {
    try {
      const hitShape = nearVector ? nearVector.shape : await pickVectorAt(idx, px, py, ctx.scaleVal);
      if (hitShape) {
        if (hitShape.hasClip) {
          status('這條路徑含裁切效果，目前只能看不能改（避免改寫後裁切消失）');
          return { kind: 'vector-clip', shape: hitShape };
        }
        selectVector(idx, hitShape, { additive: !!ctx.additive });
        showSide('content');
        await window.V8Layer.buildContentTreePane(idx);
        window.V8Layer.renderShapeEditor(pg, hitShape);
        drawOverlay();
        status('已選取向量線條／形狀 #' + (hitShape.index + 1) +
          '：拖曳移動、拉控制點縮放、Delete 刪除，右側屬性面板改色/邊框寬度即時生效，存檔真改寫');
        return { kind: 'vector', shape: hitShape };
      }
    } catch (e) { /* 解析失敗則退回圖片偵測 */ }
  }
  // 4. 最後偵測圖片（維持既有 imageedit 選取與拖曳移動）
  if (window.UxLayer && window.UxLayer.editObjectAtPage) {
    const res = await window.UxLayer.editObjectAtPage(idx, px, py,
      { openEditor: false, pending: ctx.pending, onCommit: ctx.onCommit });
    return res ? Object.assign({ kind: 'image' }, res) : null;
  }
  return null;
}
function bindPageOverlay(ov, getIdx, holderFn, redrawFn, scrollerFn) {
  if (!ov || ov.dataset.bound) return;
  ov.dataset.bound = '1';
  let drag = null;
  const pos = (e) => {
    const idx = getIdx();
    const r = ov.getBoundingClientRect();
    const vx = e.clientX - r.left, vy = e.clientY - r.top;
    const [px, py] = viewToPdfAlt(vx, vy, pages[idx], scale);
    return { idx, vx, vy, px, py };
  };
  /* #461 註解拖曳在 document 追蹤，拖到主頁/上下頁放開都收得到 */
  const startAltMoveDoc = (d) => {
    d.docBound = true;
    const posFor = (ev) => {
      const r = ov.getBoundingClientRect();
      return viewToPdfAlt(ev.clientX - r.left, ev.clientY - r.top,
        pages[d.idx], scale);
    };
    const move = (ev) => {
      if (drag !== d) return;
      const [px, py] = posFor(ev);
      const dx = px - d.last[0], dy = py - d.last[1];
      if (dx || dy) {
        if (!d.moved && d.ownsHistory === false) {
          pushHistory(); d.ownsHistory = true;
        }
        /* #465/#461 整合：document 追蹤也要整組移動（註解＋已多選線條），
           只移註解會把線條留在原處。 */
        moveSelectionGroup(d.idx, dx, dy, d.ann);
        d.last = [px, py]; d.moved = true;
        redrawFn();
      }
    };
    const up = (ev) => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
      if (drag !== d) return;
      drag = null;
      if (!d.moved && d.ownsHistory !== false) undoStack.pop();
      else if (d.moved && d.grab) {
        const [px, py] = posFor(ev);
        const t = annDropTarget(d.ann, d.idx, px, py, d.grab[0], d.grab[1],
          ev.clientX, ev.clientY);
        if (t && moveAnnsToPage([d.ann], d.idx, t.idx, t.px, t.py,
            d.grab[0], d.grab[1]))
          drawOverlay();
      }
      redrawFn(); updateProps();
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
  };
  ov.addEventListener('pointerdown', async (e) => {
    if (e.button !== 0 || !pages.length) return;
    const idx = getIdx();
    if (idx < 0) return;
    e.preventDefault(); e.stopPropagation();
    try { ov.setPointerCapture(e.pointerId); } catch (err) { /* 合成事件無 active pointer */ }
    const { px, py } = pos(e);
    if (tool === 'hand') {
      const scroller = scrollerFn();
      drag = { kind: 'pan', x: e.clientX, y: e.clientY,
        sl: scroller.scrollLeft, st: scroller.scrollTop, scroller };
      return;
    }
    if (tool === 'zoomtool') { setScale(scale * (e.altKey ? 1 / 1.4 : 1.4)); return; }
    /* #469 右頁/分割/分割連續：先命中已多選向量就整組移動，
       舊版只認註解，拖已選線本身被當重新圈選、整組不動。
       上層註解優先（命中註解時交給下方註解拖曳）。 */
    if (['select', 'editobjects', 'rect', 'ellipse', 'cloud', 'line',
        'arrow', 'freehand'].includes(tool) && !hitTestPage(idx, px, py)) {
      const item = vectorDragHitItem(idx, px, py, scale);
      if (item) {
        drag = { kind: 'move', ann: null, vectorItem: item, idx,
          start: [px, py], last: [px, py], moved: false, ownsHistory: false,
          additive: !!(e.shiftKey || e.ctrlKey || e.metaKey) };
        return;
      }
    }
    if (tool === 'editobjects' || tool === 'editimage') {
      const wasTool = tool;
      let down = true;
      const onUp = () => { down = false; document.removeEventListener('pointerup', onUp); };
      document.addEventListener('pointerup', onUp);
      /* #465 編輯物件空白拖曳圈選候選；點到物件拖移時由 move 取代 */
      if (wasTool === 'editobjects' && !hitTestPage(idx, px, py))
        drag = { kind: 'marquee', idx, start: [px, py], last: [px, py],
          additive: !!(e.shiftKey || e.ctrlKey || e.metaKey) };
      const res = wasTool === 'editobjects'
        ? await smartEditObjectAt(idx, px, py, {
            additive: !!(e.shiftKey || e.ctrlKey || e.metaKey),
            holder: holderFn(), scaleVal: scale,
            clientX: e.clientX, clientY: e.clientY, onCommit: () => redrawFn()
          })
        : (window.UxLayer && window.UxLayer.editObjectAtPage
            ? await window.UxLayer.editObjectAtPage(idx, px, py,
                { openEditor: true, onCommit: () => redrawFn() })
            : null);
      redrawFn(); updateProps();
      if (res && res.ann && !res.additive && wasTool === 'editobjects' && down &&
          !(drag && drag.kind === 'marquee' &&
            Math.hypot(drag.last[0] - px, drag.last[1] - py) >= 4)) {
        if (!res.created) pushHistory();
        drag = { kind: 'move', ann: res.ann, last: [px, py], moved: false, idx,
          ownsHistory: !res.created,
          grab: [px - annAnchor(res.ann)[0], py - annAnchor(res.ann)[1]] };
        startAltMoveDoc(drag);
      }
      return;
    }
    if (pendingPlace || ['text', 'typewriter', 'note', 'stamp', 'placeholder', 'edittext'].includes(tool)) {
      await altClickAnn(idx, px, py, { holder: holderFn(), scaleVal: scale,
        clientX: e.clientX, clientY: e.clientY, onCommit: () => redrawFn() });
      redrawFn();
      return;
    }
    if (tool === 'textsel' || tool === 'select') {
      // 與主頁一致：選擇工具點到註解=選註解，沒點到=拖曳選文字。
      // 舊版右頁/分割區 select 只選註解，wang 實機選不到字（連續同病見 app3）。
      if (tool === 'select') {
        const hit = hitTestPage(idx, px, py);
        const additive = !hit && !!(e.shiftKey || e.ctrlKey || e.metaKey);
        const keepGroup = hit && multiSel.has(hit.id) &&
          (multiSel.size + selectedVectors.length > 1);
        if (!additive && !keepGroup) {
          selectedId = hit ? hit.id : null;
          multiSel.clear();
          setVectorSelection([]);
        } else if (keepGroup) selectedId = hit.id;
        if (hit) {
          pushHistory();
          drag = { kind: 'move', ann: hit, last: [px, py], moved: false, idx, ownsHistory: true,
            grab: [px - annAnchor(hit)[0], py - annAnchor(hit)[1]] };
          startAltMoveDoc(drag);
          redrawFn(); updateProps();
          status('已選取第 ' + (idx + 1) + ' 頁註解，可拖曳移動、右側改屬性');
          return;
        }
        redrawFn(); updateProps();
      }
      // 先同步建立 drag，文字載入期間的 move/up 不遺失（快速拖曳競態）
      drag = { kind: 'textsel', idx, lines: null, anchor: null,
        start: [px, py], last: [px, py], ready: false, finished: false,
        marquee: tool === 'select',
        additive: !!(e.shiftKey || e.ctrlKey || e.metaKey) };
      const d = drag;
      status('選取文字：拖曳選取第 ' + (idx + 1) + ' 頁文字，放開後右鍵可加入書籤');
      const lines = await getTextLines(pages[idx]).catch(() => []);
      d.lines = lines;
      d.anchor = caretFromPoint(lines, d.start[0], d.start[1]);
      d.ready = true;
      if (d.anchor) setTextSelection(selectionFromCarets(
        lines, d.anchor, caretFromPoint(lines, d.last[0], d.last[1]), idx), true);
      if (d.finished && selection && selection.text)
        status('已選取「' + selection.text.slice(0, 30) + '」，右鍵可加入書籤');
      return;
    }
    if (tool === 'editannot') {
      const hit = hitTestPage(idx, px, py);
      selectedId = hit ? hit.id : null;
      multiSel.clear();
      if (hit) { pushHistory(); drag = { kind: 'move', ann: hit, last: [px, py], moved: false, idx, ownsHistory: true,
            grab: [px - annAnchor(hit)[0], py - annAnchor(hit)[1]] }; startAltMoveDoc(drag); }
      redrawFn(); updateProps();
      if (hit) status('已選取第 ' + (idx + 1) + ' 頁註解，可拖曳移動、右側改屬性');
      return;
    }
    if (tool === 'callout') {
      const hit = hitCalloutBox(idx, px, py);
      if (hit) { // #91 點既有標註原地編輯，不新增
        selectedId = hit.id; multiSel.clear(); redrawFn(); updateProps();
        inlineEditAnn(idx, hit, { holder: holderFn(), scaleVal: scale,
          clientX: e.clientX, clientY: e.clientY, onCommit: () => redrawFn() });
        return;
      }
      status('標註（' + calloutStyleName + '）：先點了目標位置，現在拖曳畫出文字框');
    }
    if (POLY_TOOLS.includes(tool)) {
      /* 雙頁右頁/分割/分割連續：多點測量綁被點的這一頁，不落左頁；
         跨頁點第二點由 handlePolyClick 取消重來並提示。 */
      await handlePolyClick(idx, px, py, (d) => { altDraft = d; redrawFn(); });
      return;
    }
    if (ALT_DRAG_TOOLS.includes(tool)) {
      drag = { kind: 'draw', tool, idx, start: [px, py], points: [[px, py]] };
    }
  });
  ov.addEventListener('dblclick', async (e) => {
    if (polyPoints && polyPoints.pageIdx === getIdx()) {
      e.preventDefault(); e.stopPropagation();
      await finishPoly();
    }
  });
  ov.addEventListener('pointermove', (e) => {
    if (!drag) {
      /* 多點測量在這一頁進行中：游標預覽線段畫在這一頁的 overlay */
      if (polyPoints && polyPoints.points.length && polyPoints.pageIdx === getIdx()) {
        const { px, py } = pos(e);
        altDraft = polyDraftAnn(polyPoints.points.concat([[px, py]]));
        redrawFn();
      }
      return;
    }
    if (drag.kind === 'pan') {
      drag.scroller.scrollLeft = drag.sl - (e.clientX - drag.x);
      drag.scroller.scrollTop = drag.st - (e.clientY - drag.y);
      return;
    }
    const { px, py } = pos(e);
    const o = opts();
    if (drag.kind === 'marquee') {
      drag.last = [px, py];
      const r = rectFromDrag(drag.start, [px, py]);
      altDraft = (r.w > 2 || r.h > 2) ? marqueeDraftAnn(r) : null;
      redrawFn();
      return;
    }
    if (drag.kind === 'textsel') {
      drag.last = [px, py];
      if (drag.marquee) {
        const r = rectFromDrag(drag.start, [px, py]);
        altDraft = (r.w > 2 || r.h > 2) ? marqueeDraftAnn(r) : null;
        redrawFn();
      }
      if (drag.ready && drag.anchor) {
        const caret = caretFromPoint(drag.lines, px, py);
        if (caret) setTextSelection(
          selectionFromCarets(drag.lines, drag.anchor, caret, drag.idx), true);
      }
      return;
    }
    if (drag.kind === 'callout-leader') {
      drag.ann.points[0] = [px, py]; drag.moved = true; drawOverlay();
    } else if (drag.kind === 'move') {
      if (drag.docBound) return;
      /* 點一下已多選線（未拖動）要在放開時收合單選，
         微小抖動不算拖曳移動。 */
      if (drag.vectorItem && !drag.moved &&
          Math.hypot(px - drag.start[0], py - drag.start[1]) < 2) return;
      const dx = px - drag.last[0], dy = py - drag.last[1];
      if (dx || dy) {
        /* #415 選取新建的未編輯圖片沒寫歷史，真的拖動才寫 */
        if (!drag.moved && drag.ownsHistory === false) {
          pushHistory(); drag.ownsHistory = true;
        }
        moveSelectionGroup(drag.idx, dx, dy, drag.ann);
        drag.last = [px, py]; drag.moved = true;
        redrawFn();
      }
      return;
    }
    if (drag.kind === 'draw') {
      drag.points.push([px, py]);
      const r = rectFromDrag(drag.start, [px, py]);
      if (drag.tool === 'line' || drag.tool === 'arrow')
        altDraft = { type: drag.tool, points: [drag.start, [px, py]], color: o.color,
          lineWidth: o.lineWidth, opacity: o.opacity, arrowStyle: o.arrowStyle,
          fill: o.fill, fillOpacity: o.fillOpacity };
      else if (drag.tool === 'freehand')
        altDraft = { type: 'freehand', points: drag.points, color: o.color,
          lineWidth: o.lineWidth, opacity: o.opacity };
      else if (drag.tool === 'callout') {
        const cst = window.CalloutCore.styleByName(calloutStyleName);
        altDraft = { type: 'callout', points: [drag.start], ...r, text: '標註文字',
          color: cst.color, borderColor: cst.color, fill: cst.fill, cloud: cst.cloud, dashed: cst.dashed,
          styleName: cst.name, lineWidth: o.lineWidth, size: 12,
          arrowStyle: calloutArrowStyle, arrowSize: calloutArrowSize,
          leaderStyle: calloutLeaderStyle, leaderShape: calloutLeaderShape };
      }
      else if (drag.tool === 'table') {
        const pend = window.TableUI && window.TableUI.pending
          ? window.TableUI.pending() : { rows: 3, cols: 3, style: 'grid' };
        altDraft = window.TableCore.create(r.x, r.y,
          Math.max(4, r.w), Math.max(4, r.h), pend.rows, pend.cols, pend.style);
      }
      else if (drag.tool.startsWith('field'))
        altDraft = { type: 'formfield', fieldType: 'text', name: '欄位', ...r };
      else
        altDraft = { type: drag.tool === 'highlight' || drag.tool === 'underline' ||
            drag.tool === 'strikethrough' ? drag.tool : drag.tool,
          ...r, rects: [r], color: drag.tool === 'highlight' ? '#ffee58' : o.color,
          lineWidth: o.lineWidth, opacity: o.opacity, fill: o.fill, fillOpacity: o.fillOpacity };
      redrawFn();
    }
  });
  ov.addEventListener('pointerup', async (e) => {
    if (!drag) return;
    const d = drag; drag = null;
    const { px, py } = pos(e);
    if (d.kind === 'move') {
      if (d.docBound) { drag = d; return; }
      if (!d.moved && d.ownsHistory !== false) undoStack.pop();
      else if (d.moved && d.grab) {
        /* #461 放開落在另一頁/拖出上下緣＝移到上下頁 */
        const t = annDropTarget(d.ann, d.idx, px, py, d.grab[0], d.grab[1],
          e.clientX, e.clientY);
        if (t && moveAnnsToPage([d.ann], d.idx, t.idx, t.px, t.py, d.grab[0], d.grab[1]))
          drawOverlay();
      }
      if (!d.moved && d.vectorItem) {
        /* #469 點一下已多選線：Shift/Ctrl 取消該支，
           一般點選收合為單選（拖曳才整組移動）。 */
        if (d.additive) selectVector(d.idx, d.vectorItem.shape, { additive: true });
        else if (selectedVectors.length + multiSel.size > 1)
          selectVector(d.idx, d.vectorItem.shape);
      }
      redrawFn(); updateProps();
      return;
    }
    if (d.kind === 'marquee') {
      altDraft = null;
      const r = rectFromDrag(d.start, [px, py]);
      if (r.w >= 4 && r.h >= 4)
        await marqueeSelectObjects(d.idx, r, { additive: d.additive });
      redrawFn(); updateProps();
      return;
    }
    if (d.kind === 'textsel') {
      d.last = [px, py]; d.finished = true;
      altDraft = null;
      if (d.marquee) {
        const r = rectFromDrag(d.start, [px, py]);
        if (r.w >= 4 && r.h >= 4) {
          const n = await marqueeSelectObjects(d.idx, r, { additive: d.additive });
          if (n > 0) {
            clearTextSelection();
            redrawFn(); updateProps();
            return;
          }
        }
      }
      if (d.ready && d.anchor) setTextSelection(selectionFromCarets(
        d.lines, d.anchor, caretFromPoint(d.lines, px, py), d.idx), true);
      redrawFn();
      if (selection && selection.text)
        status('已選取「' + selection.text.slice(0, 30) + '」，右鍵可加入書籤');
      return;
    }
    if (d.kind !== 'draw') return;
    altDraft = null;
    const r = rectFromDrag(d.start, [px, py]);
    if (d.tool === 'crop') {
      pushHistory();
      pages[d.idx].crop = { x: r.x, y: r.y, w: r.w, h: r.h };
      status('已裁切第 ' + (d.idx + 1) + ' 頁，另存時寫入 CropBox'); refreshAll();
      redrawFn();
      return;
    }
    if (d.tool === 'snapshot') { status('快照請在主區頁面框選'); redrawFn(); return; }
    if ((d.tool === 'line' || d.tool === 'arrow'))
      await altCreateAnn(d.idx, d.tool, { points: [d.start, [px, py]] });
    else if (d.tool === 'freehand')
      await altCreateAnn(d.idx, 'freehand', { points: d.points });
    else if (d.tool === 'callout') {
      if (r.w < 30 || r.h < 20) status('註解框太小，請拖大一點');
      else await altCreateAnn(d.idx, 'callout', { target: d.start, rect: r,
        ctx: { holder: holderFn(), scaleVal: scale, onCommit: () => redrawFn() } });
    }
    else if (r.w >= 4 && r.h >= 4)
      await altCreateAnn(d.idx, d.tool, { rect: r, ctx: { holder: holderFn(), scaleVal: scale, onCommit: () => redrawFn() } });
    redrawFn();
  });
}
function bindAltOverlay() {
  bindPageOverlay($('#overlay2'), () => secondPageIndex(), () => $('#page-holder2'),
    () => drawAltOverlay(),
    () => viewMode === 'split' ? $('#split-scroll') : $('#viewer-wrap'));
}
/* 右頁註解預覽（#13 部分）：雙頁/分割右頁也要看得到註解，不再是空白頁。
   座標以未旋轉頁面為準；旋轉頁用近似換算。 */
function drawSecondPageAnns(pg, vs, cssW, cssH, dpr) {
  const c = $('#overlay2');
  if (!c) return;
  c.width = cssW * dpr; c.height = cssH * dpr;
  c.style.width = cssW + 'px'; c.style.height = cssH + 'px';
  const ctx = c.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);
  const k = scale, H = vs.baseH;
  const X = x => (x - (vs.ox || 0)) * k, Y = y => (H - (y - (vs.oy || 0))) * k;
  (pg.anns || []).forEach(a => {
    ctx.save();
    ctx.globalAlpha = a.opacity == null ? 0.9 : a.opacity;
    ctx.strokeStyle = a.color || '#d32f2f';
    ctx.fillStyle = a.color || '#ffeb3b';
    ctx.lineWidth = Math.max(1, (a.lineWidth || 2) * k);
    if (a.type === 'highlight' && a.rects) {
      a.rects.forEach(r => ctx.fillRect(X(r.x), Y(r.y + r.h), r.w * k, r.h * k));
    } else if (['rect', 'ellipse', 'cloud'].includes(a.type) && a.w) {
      if (a.type === 'ellipse') { ctx.beginPath(); ctx.ellipse(X(a.x + a.w / 2), Y(a.y + a.h / 2), a.w * k / 2, a.h * k / 2, 0, 0, 7); ctx.stroke(); }
      else ctx.strokeRect(X(a.x), Y(a.y + a.h), a.w * k, a.h * k);
    } else if (a.type === 'measure' && a.points && a.points.length > 1) {
      ctx.beginPath();
      a.points.forEach((pt, i) => i ? ctx.lineTo(X(pt[0]), Y(pt[1])) : ctx.moveTo(X(pt[0]), Y(pt[1])));
      if (a.closed && a.points.length > 2) ctx.closePath();
      ctx.stroke();
      if (a.measureKind === 'measureRadius' && a.points.length >= 2) {
        const r = Math.hypot(X(a.points[1][0]) - X(a.points[0][0]),
          Y(a.points[1][1]) - Y(a.points[0][1]));
        if (r > 1) {
          ctx.save(); ctx.setLineDash([5, 4]);
          ctx.beginPath(); ctx.arc(X(a.points[0][0]), Y(a.points[0][1]), r, 0, Math.PI * 2); ctx.stroke();
          ctx.restore();
        }
      } else if (a.measureKind === 'measureAngle' && a.points.length >= 3) {
        const vx = X(a.points[1][0]), vy = Y(a.points[1][1]);
        const a1 = Math.atan2(Y(a.points[0][1]) - vy, X(a.points[0][0]) - vx);
        const a2 = Math.atan2(Y(a.points[2][1]) - vy, X(a.points[2][0]) - vx);
        let diff = a2 - a1;
        while (diff > Math.PI) diff -= 2 * Math.PI;
        while (diff < -Math.PI) diff += 2 * Math.PI;
        const armMin = Math.min(
          Math.hypot(X(a.points[0][0]) - vx, Y(a.points[0][1]) - vy),
          Math.hypot(X(a.points[2][0]) - vx, Y(a.points[2][1]) - vy));
        ctx.beginPath();
        ctx.arc(vx, vy, Math.max(10, Math.min(34, armMin * 0.35)), a1, a1 + diff, diff < 0);
        ctx.stroke();
      }
      ctx.fillStyle = a.color || '#c62828';
      a.points.forEach(pt => { ctx.beginPath(); ctx.arc(X(pt[0]), Y(pt[1]), 3, 0, 7); ctx.fill(); });
      if (a.text) {
        const lx = a.measureKind === 'measureAngle' && a.points.length >= 2
          ? a.points[1][0] : a.points.reduce((sum, q) => sum + q[0], 0) / a.points.length;
        const ly = a.measureKind === 'measureAngle' && a.points.length >= 2
          ? a.points[1][1] : a.points.reduce((sum, q) => sum + q[1], 0) / a.points.length;
        ctx.font = '11px "Noto Sans TC", sans-serif';
        const tw = ctx.measureText(a.text).width;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(X(lx) - 2, Y(ly + 14) - 11, tw + 4, 14);
        ctx.fillStyle = a.color || '#c62828';
        ctx.fillText(a.text, X(lx), Y(ly + 14));
      }
    } else if (['line', 'arrow', 'freehand', 'polyline', 'polygon'].includes(a.type) && a.points && a.points.length > 1) {
      ctx.beginPath();
      a.points.forEach((pt, i) => i ? ctx.lineTo(X(pt[0]), Y(pt[1])) : ctx.moveTo(X(pt[0]), Y(pt[1])));
      if (a.type === 'polygon') ctx.closePath();
      ctx.stroke();
    } else if (['text', 'typewriter', 'textblock', 'cover', 'note', 'callout', 'stamp', 'placeholder', 'proof'].includes(a.type) && (a.text || a.type === 'cover' || a.type === 'textblock')) {
      /* #408 譯文底色透明、字色為原文字顏色：只以原底色緊貼遮原文，
         不整塊填色、不預設白色 */
      const coverCol2 = /^#[0-9a-f]{6}$/i.test(a.coverColor || '')
        ? a.coverColor : (a.bg && a.bg !== 'transparent' ? a.bg : null);
      const bg2 = a.type === 'callout' ? (a.bg || a.fill)
        : (a.preserveBackground ? coverCol2 : a.bg);
      if (bg2 && bg2 !== 'transparent') {
        ctx.fillStyle = bg2;
        if (a.type === 'textblock' && a.preserveBackground && a.eraseRect) {
          // 翻譯取代取樣底色：逐行緊貼遮蓋，不遮分隔線/表格線/警告框線
          if (a.coverPolys && a.coverPolys.length && Math.abs(a.origAngle || 0) > 3)
            a.coverPolys.forEach(poly => { ctx.beginPath();
              poly.forEach((q, qi) => qi ? ctx.lineTo(X(q[0]), Y(q[1])) : ctx.moveTo(X(q[0]), Y(q[1])));
              ctx.closePath(); ctx.fill(); });
          else (a.coverRects && a.coverRects.length ? a.coverRects : [a.eraseRect])
            .forEach(r => ctx.fillRect(X(r.x), Y(r.y + r.h), r.w * k, r.h * k));
        } else {
          if (a.type === 'textblock' && a.cover !== false && a.eraseRect)
            ctx.fillRect(X(a.eraseRect.x), Y(a.eraseRect.y + a.eraseRect.h),
              a.eraseRect.w * k, a.eraseRect.h * k);
          ctx.fillRect(X(a.x - 2), Y((a.yTop != null ? a.yTop : a.y + (a.h || 0)) + 3),
            ((a.w || 300) + 4) * k, ((a.h || (a.size || 14) * 1.4) + 6) * k);
        }
      } /* #408 無底色不白底整塊遮（舊版白塊來源） */
      if (/^#[0-9a-f]{6}$/i.test(a.borderColor || '')) {
        ctx.strokeStyle = a.borderColor;
        ctx.lineWidth = Math.max(0.5, (a.lineWidth || 1) * k);
        ctx.strokeRect(X(a.x - 2), Y((a.yTop != null ? a.yTop : a.y + (a.h || 0)) + 3),
          ((a.w || 300) + 4) * k, ((a.h || (a.size || 14) * 1.4) + 6) * k);
      }
      ctx.fillStyle = a.color || '#000';
      ctx.font = (a.italic ? 'italic ' : '') + (a.bold ? 'bold ' : '') +
        ((a.size || 14) * k) + 'px "Noto Sans TC", sans-serif';
      String(a.text).split('\n').forEach((line, li) =>
        ctx.fillText(line, X(a.x), Y((a.yTop != null ? a.yTop : a.y + (a.h || 0)) - (a.size || 14) - li * (a.size || 14) * 1.3)));
    } else if (a.type === 'note') {
      ctx.fillStyle = '#f9a825';
      ctx.fillRect(X(a.x), Y(a.y + 24), 24 * k, 24 * k);
    } else if (a.w && a.h && a.x != null && a.y != null) {
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(X(a.x), Y(a.y + a.h), a.w * k, a.h * k);
    }
    ctx.restore();
  });
}
function loadImage(dataUrl) {
  return new Promise((resolve, reject) => {
    let img = imgCache.get(dataUrl);
    if (img && img.complete && img.naturalWidth) return resolve(img);
    img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = dataUrl;
    imgCache.set(dataUrl, img);
  });
}
async function renderPageToCanvas(pg, renderScale, opts) {
  let vs = pageViewSize(pg);
  if (opts && opts.fullPage && vs.cropRect) {
    /* 裁切對話框重開要用完整原頁預覽，否則二次裁切（#402）。 */
    const swap = vs.rot === 90 || vs.rot === 270;
    vs = { w: swap ? vs.fullBaseH : vs.fullBaseW,
      h: swap ? vs.fullBaseW : vs.fullBaseH, rot: vs.rot,
      baseW: vs.fullBaseW, baseH: vs.fullBaseH,
      ox: vs.fullOx || 0, oy: vs.fullOy || 0,
      fullW: vs.fullW, fullH: vs.fullH, fullOx: vs.fullOx, fullOy: vs.fullOy };
  }
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(vs.w * renderScale);
  canvas.height = Math.round(vs.h * renderScale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (pg.imageDataUrl) {
    const img = await loadImage(pg.imageDataUrl);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  } else if (!pg.blank && sources[pg.src]) {
    const page = await sources[pg.src].doc.getPage(pg.srcIndex + 1);
    await renderPdfPageCropped(ctx, page, vs, renderScale, canvas.width, canvas.height);
  }
  return { canvas, vs };
}

function annBBox(a) {
  if (a.rects && a.rects.length) {
    const xs = a.rects.flatMap(r => [r.x, r.x + r.w]), ys = a.rects.flatMap(r => [r.y, r.y + r.h]);
    return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  }
  if (a.points && a.points.length) {
    const xs = a.points.map(p => p[0]), ys = a.points.map(p => p[1]);
    let b = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    if (a.type === 'callout') b = { x: Math.min(b.x, a.x), y: Math.min(b.y, a.y), w: Math.max(b.x + b.w, a.x + a.w) - Math.min(b.x, a.x), h: Math.max(b.y + b.h, a.y + a.h) - Math.min(b.y, a.y) };
    return b;
  }
  if (a.type === 'text' || a.type === 'typewriter') {
    const lines = String(a.text || '').split('\n');
    const h = lines.length * (a.size || 16) * (a.lineSpacing || 1.35);
    return { x: a.x, y: a.yTop - h, w: a.w || 300, h };
  }
  if (a.type === 'attachment') return { x: a.x, y: a.y, w: 22, h: 22 };
  return { x: a.x, y: a.y, w: a.w || 50, h: a.h || 30 };
}
function translateAnn(a, dx, dy) {
  if (a.rects) a.rects = a.rects.map(r => ({ ...r, x: r.x + dx, y: r.y + dy }));
  if (a.points) a.points = a.points.map(p => [p[0] + dx, p[1] + dy]);
  if (a.x != null && !(a.points && a.type !== 'callout')) a.x += dx;
  if (a.type === 'text' || a.type === 'typewriter') a.yTop += dy;
  else if (a.y != null && !(a.points && a.type !== 'callout')) a.y += dy;
}
/* #461 註解跨頁移動：錨點＝x/y（無則 points/rects 首點）。
   既有圖片（imageedit）離開原頁時，原位置留背景遮蓋、圖片轉一般
   圖片註解，否則原圖還在、遮蓋貼片跟著跑到別頁。 */
function annAnchor(a) {
  if (a.x != null && a.y != null) return [a.x, a.y];
  if (a.points && a.points[0]) return a.points[0];
  if (a.rects && a.rects[0]) return [a.rects[0].x, a.rects[0].y];
  return [0, 0];
}
function leaveImageCover(page, a) {
  if (!page || !a || a.type !== 'imageedit' || !a.orig) return;
  if (a.bgPatch) {
    const r = a.bgPatchRect || a.orig;
    page.anns.push({ id: uid++, type: 'image', dataUrl: a.bgPatch,
      x: r.x, y: r.y, w: r.w, h: r.h, opacity: 1 });
  } else {
    page.anns.push({ id: uid++, type: 'cover', text: '', size: 12,
      color: '#000000', bg: '#ffffff',
      x: a.orig.x, y: a.orig.y, w: a.orig.w, h: a.orig.h });
  }
}
function detachImageEdit(a) {
  if (a.type !== 'imageedit') return;
  a.type = 'image';
  delete a.orig; delete a.bgPatch; delete a.bgPatchRect;
  delete a.origDataHash; delete a.origHasAlpha;
}
/* 把一組註解移到另一頁：primary 落在 (targetPx-grabDX, targetPy-grabDY)，
   其餘保持相對位置。回傳是否真的換頁。 */
function moveAnnsToPage(list, fromIdx, toIdx, targetPx, targetPy, grabDX, grabDY) {
  if (!list || !list.length || fromIdx === toIdx || !pages[toIdx] || !pages[fromIdx])
    return false;
  const from = pages[fromIdx];
  const present = list.filter(a => from.anns.includes(a));
  if (!present.length) return false;
  const primary = present[0];
  const [ax, ay] = annAnchor(primary);
  const dims = pageDimsOf(toIdx);
  let nx = targetPx - (grabDX || 0), ny = targetPy - (grabDY || 0);
  nx = Math.max(0, Math.min(Math.max(0, dims.w - (primary.w || 0)), nx));
  ny = Math.max(0, Math.min(Math.max(0, dims.h - (primary.h || 0)), ny));
  const dx = nx - ax, dy = ny - ay;
  present.forEach(a => {
    from.anns.splice(from.anns.indexOf(a), 1);
    leaveImageCover(from, a);
    detachImageEdit(a);
    translateAnn(a, dx, dy);
    pages[toIdx].anns.push(a);
  });
  selectedId = primary.id;
  status('已把' + (present.length > 1 ? present.length + ' 個物件' : '物件') +
    '移到第 ' + (toIdx + 1) + ' 頁（Ctrl+Z 可復原）');
  return true;
}
/* 拖曳放開落點：落在另一頁（雙頁右頁/分割區/主頁）＝該頁座標；
   拖出頁面上緣＝上一頁下緣、下緣＝下一頁上緣（單頁拉到上下頁）。 */
function annDropTarget(ann, fromIdx, px, py, grabDX, grabDY, clientX, clientY) {
  const holders = [
    { el: $('#page-holder'), ov: $('#overlay'), idx: current },
    { el: $('#page-holder2'), ov: $('#overlay2'), idx: secondPageIndex() }
  ];
  for (const h of holders) {
    if (!h.el || h.el.hidden || h.idx < 0 || h.idx === fromIdx || !pages[h.idx]) continue;
    const r = h.ov.getBoundingClientRect();
    if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
      const [tx, ty] = viewToPdfAlt(clientX - r.left, clientY - r.top, pages[h.idx], scale);
      return { idx: h.idx, px: tx, py: ty };
    }
  }
  const dims = pageDimsOf(fromIdx);
  if (py > dims.h + 10 && fromIdx > 0)
    return { idx: fromIdx - 1, px, py: (grabDY || 0) + 24 };
  if (py < -10 && fromIdx < pages.length - 1) {
    const d2 = pageDimsOf(fromIdx + 1);
    return { idx: fromIdx + 1, px,
      py: Math.max(grabDY || 0, d2.h - (ann.h || 0) - 24 + (grabDY || 0)) };
  }
  return null;
}

let draftAnn = null;
function drawOverlay() {
  const overlay = $('#overlay');
  if (!pages.length || !curDims) return;
  const dpr = window.devicePixelRatio || 1;
  const ctx = overlay.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, overlay.width, overlay.height);
  if (store.prefs && store.prefs.showGrid) drawGrid(ctx);
  if (rulersOn) drawRulers(ctx);
  drawGuides(ctx);
  drawWatermarkPreview(ctx);
  const anns = curPage().anns.concat(draftAnn ? [draftAnn] : []);
  for (const a of anns) drawAnn(ctx, a);
  /* 貼上/新增/刪除/移動/編輯文字/翻譯取代/復原等改頁操作最後都會
     走到 drawOverlay：內容簽名有變才排程刷新縮圖（去抖動）。 */
  scheduleThumbRefresh(current);
  const selIds = new Set(multiSel);
  if (selectedId != null) selIds.add(selectedId);
  selIds.forEach(id => {
    const sel = curPage().anns.find(a => a.id === id);
    if (!sel) return;
    const b = annBBox(sel);
    const corners = [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]]
      .map(p => pdfToView(p[0], p[1]));
    ctx.save();
    ctx.strokeStyle = '#2f6fed'; ctx.setLineDash([6, 4]); ctx.lineWidth = 1.5;
    ctx.beginPath();
    corners.forEach((c, i) => i ? ctx.lineTo(c[0], c[1]) : ctx.moveTo(c[0], c[1]));
    ctx.closePath(); ctx.stroke();
    ctx.restore();
  });
  drawVectorEditsPreview(ctx);
  drawVectorSelection(ctx);
  /* crop 已是檢視範圍本身（#402），不再疊虛線框假裝裁切。 */
}

function drawGrid(ctx) { // #64 showGrid 偏好：36pt 格線
  if (!curDims) return;
  ctx.save(); ctx.strokeStyle = 'rgba(90,140,220,.35)'; ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 36; x < curDims.w; x += 36) { const a = pdfToView(x, 0), b = pdfToView(x, curDims.h); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
  for (let y = 36; y < curDims.h; y += 36) { const a = pdfToView(0, y), b = pdfToView(curDims.w, y); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
  ctx.stroke(); ctx.restore();
}
function drawGuides(ctx) {
  if (!guides.v.length && !guides.h.length) return;
  const w = $('#overlay').clientWidth, h = $('#overlay').clientHeight;
  ctx.save(); ctx.strokeStyle = 'rgba(0,150,200,.85)'; ctx.lineWidth = 1; ctx.setLineDash([6, 4]);
  guides.v.forEach(x => { const vx = pdfToView(x, 0)[0]; ctx.beginPath(); ctx.moveTo(vx, 0); ctx.lineTo(vx, h); ctx.stroke(); });
  guides.h.forEach(y => { const vy = pdfToView(0, y)[1]; ctx.beginPath(); ctx.moveTo(0, vy); ctx.lineTo(w, vy); ctx.stroke(); });
  ctx.restore();
}
function snapToGuides(a) {
  if (store.prefs.snapGuides === false) return;
  if (!guides.v.length && !guides.h.length) return;
  const b = annBBox(a), tol = 6 / Math.max(scale, 0.2);
  guides.v.forEach(x => { [b.x, b.x + b.w / 2, b.x + b.w].forEach(edge => {
    if (Math.abs(edge - x) < tol) translateAnn(a, x - edge, 0); }); });
  guides.h.forEach(y => { [b.y, b.y + b.h / 2, b.y + b.h].forEach(edge => {
    if (Math.abs(edge - y) < tol) translateAnn(a, 0, y - edge); }); });
}
function drawRulers(ctx) {
  const w = $('#overlay').clientWidth, h = $('#overlay').clientHeight;
  ctx.save();
  ctx.strokeStyle = 'rgba(47,111,237,.18)'; ctx.lineWidth = 1;
  const step = 50 * scale / 1.2;
  for (let x = 0; x < w; x += step) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
  for (let y = 0; y < h; y += step) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
  ctx.fillStyle = 'rgba(47,111,237,.85)'; ctx.font = '10px sans-serif';
  for (let x = 0, i = 0; x < w; x += step, i++) ctx.fillText(String(i * 50), x + 2, 11);
  for (let y = 0, i = 0; y < h; y += step, i++) ctx.fillText(String(i * 50), 2, y + 11);
  ctx.restore();
}
function drawWatermarkPreview(ctx) {
  const wm = extras.watermark;
  if (!wm || !wm.text) return;
  const w = $('#overlay').clientWidth, h = $('#overlay').clientHeight;
  ctx.save();
  ctx.globalAlpha = wm.opacity == null ? 0.18 : wm.opacity;
  ctx.fillStyle = wm.color || '#888';
  ctx.font = 'bold ' + (wm.size || 48) * scale + 'px "Microsoft JhengHei",sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const draw = (cx, cy) => {
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(-(wm.rotation == null ? 45 : wm.rotation) * Math.PI / 180);
    ctx.fillText(wm.text, 0, 0); ctx.restore();
  };
  if (wm.tile) { for (let y = 100; y < h; y += 220 * scale) for (let x = 140; x < w; x += 320 * scale) draw(x, y); }
  else draw(w / 2, h / 2);
  ctx.restore();
  /* 頁首頁尾/頁碼即時預覽（存檔才寫入 PDF）：邊距、字型、頁清單與
     代碼展開都與匯出一致，只畫套用範圍內的頁。 */
  [extras.headerFooter, extras.pageNumber].forEach(hf => {
    if (!hf) return;
    if (Array.isArray(hf.pages) && !hf.pages.includes(current + 1)) return;
    const HF = window.HeaderFooterCore;
    const mg = hf.marginsMm && HF ? {
      left: HF.mmToPt(hf.marginsMm.left), right: HF.mmToPt(hf.marginsMm.right),
      top: HF.mmToPt(hf.marginsMm.top), bottom: HF.mmToPt(hf.marginsMm.bottom)
    } : { left: 36, right: 36, top: 30 - (hf.size || 11), bottom: 24 };
    ctx.save();
    ctx.fillStyle = hf.color || '#555';
    ctx.font = (hf.italic ? 'italic ' : '') + (hf.bold ? 'bold ' : '') +
      (hf.size || 11) * scale + 'px ' + annFontCss(hf.fontFamily);
    const put = (tpl, y, align) => {
      if (!tpl) return;
      const text = window.ExportCore.formatPageText(tpl, current + 1, pages.length, hf);
      if (!text) return;
      ctx.textAlign = align;
      ctx.fillText(text, align === 'left' ? mg.left * scale
        : align === 'right' ? w - mg.right * scale : w / 2, y);
    };
    const hy = (mg.top + (hf.size || 11)) * scale;
    put(hf.headerLeft, hy, 'left'); put(hf.headerCenter, hy, 'center'); put(hf.headerRight, hy, 'right');
    put(hf.footerLeft, h - mg.bottom * scale, 'left');
    put(hf.footerCenter, h - mg.bottom * scale, 'center');
    put(hf.footerRight, h - mg.bottom * scale, 'right');
    ctx.restore();
  });
}

/* #358 標註字型 id/舊值 -> CSS fallback 鏈（畫面真的套用所選 Windows 字型） */
function annFontCss(v) {
  return window.V8Core ? window.V8Core.fontCss(v)
    : '"Microsoft JhengHei","Noto Sans TC",sans-serif';
}
function drawAnn(ctx, a) {
  const rotRad = (curDims.rot || 0) * Math.PI / 180;
  ctx.save();
  if (a.blendMode && a.blendMode !== 'Normal')
    ctx.globalCompositeOperation = a.blendMode.charAt(0).toLowerCase() + a.blendMode.slice(1);
  ctx.globalAlpha = a.opacity == null ? 1 : a.opacity;
  ctx.strokeStyle = a.color || '#d32f2f';
  ctx.fillStyle = a.color || '#d32f2f';
  ctx.lineWidth = (a.lineWidth || 2) * Math.max(scale, 0.6);
  if (a.dashed && ['rect','ellipse','polygon','polyline','cloud','line','arrow','freehand'].includes(a.type))
    ctx.setLineDash([7 * scale, 5 * scale]); // #92 虛線（匯出同步分段繪製）
  const poly = (pts, fill, alpha) => {
    ctx.beginPath();
    pts.forEach((p, i) => { const v = pdfToView(p[0], p[1]); i ? ctx.lineTo(v[0], v[1]) : ctx.moveTo(v[0], v[1]); });
    ctx.closePath();
    if (fill) { const old = ctx.globalAlpha; ctx.globalAlpha = alpha * old; ctx.fill(); ctx.globalAlpha = old; }
    else ctx.stroke();
  };
  const rectPts = (r) => { r = r || a; return [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]]; };
  const textAt = (text, x, yTop, size, color, maxW, rich) => {
    rich = rich || {};
    ctx.save();
    ctx.fillStyle = color; ctx.textBaseline = 'top';
    ctx.font = (rich.italic ? 'italic ' : '') + (rich.bold ? 'bold ' : '') + (size * scale) + 'px ' + annFontCss(rich.fontFamily);
    const lines = maxW ? wrapCanvas(ctx, text, maxW * scale) : String(text || '').split('\n');
    // 打字機無固定寬度也要畫背景/邊框：以最長行寬為準
    const bgW = maxW ? maxW * scale
      : Math.max(0, ...lines.map(ln => ctx.measureText(ln).width));
    const totalH = lines.length * size * (rich.lineSpacing || 1.35) * scale;
    /* 斜向圖面標籤翻譯：譯文沿原文角度排（canvas y 向下故取負角），
       以區塊中心為軸；舊版水平白條壓在斜缸上（wang 實機）。 */
    let ox0 = 0, oy0 = 0;
    if (rich.rotation && Math.abs(rich.rotation) > 3 && maxW) {
      const c = pdfToView(x + maxW / 2, yTop - totalH / scale / 2);
      ctx.translate(c[0], c[1]);
      ctx.rotate(rotRad - rich.rotation * Math.PI / 180);
      ox0 = -bgW / 2; oy0 = -totalH / 2;
    } else {
      const v = pdfToView(x, yTop);
      ctx.translate(v[0], v[1]); ctx.rotate(rotRad);
    }
    if (rich.bg && rich.bg !== 'transparent' && bgW) { ctx.fillStyle = rich.bg; ctx.fillRect(ox0 - 3, oy0 - 3, bgW + 6, totalH + 6); ctx.fillStyle = color; }
    if (rich.borderColor && bgW) { ctx.strokeStyle = rich.borderColor;
      ctx.lineWidth = Math.max(0.5, (rich.borderWidth || 1) * scale);
      ctx.strokeRect(ox0 - 3, oy0 - 3, bgW + 6, totalH + 6); }
    lines.forEach((ln, i) => {
      let lx = ox0;
      if (maxW && rich.align === 'center') lx = ox0 + Math.max(0, (maxW * scale - ctx.measureText(ln).width) / 2);
      if (maxW && rich.align === 'right') lx = ox0 + Math.max(0, maxW * scale - ctx.measureText(ln).width);
      ctx.fillText(ln, lx, oy0 + i * size * (rich.lineSpacing || 1.35) * scale);
      if (rich.underline && ln) { // #92 底線畫面與匯出一致
        const uy = oy0 + i * size * (rich.lineSpacing || 1.35) * scale + size * scale * 1.08;
        ctx.strokeStyle = color; ctx.lineWidth = Math.max(0.7, size * scale * 0.06);
        ctx.beginPath(); ctx.moveTo(lx, uy);
        ctx.lineTo(lx + ctx.measureText(ln).width, uy); ctx.stroke();
      }
    });
    ctx.restore();
  };
  const lineSeg = (p, q) => {
    const v0 = pdfToView(p[0], p[1]), v1 = pdfToView(q[0], q[1]);
    ctx.beginPath(); ctx.moveTo(v0[0], v0[1]); ctx.lineTo(v1[0], v1[1]); ctx.stroke();
  };
  const fillAlpha = a.fillOpacity == null ? 0.5 : a.fillOpacity;
  const arrowHead = (tip, ang, style) => {
    if (style === 'none') return;
    const sizeMul = window.CalloutCore && window.CalloutCore.clampArrowSize
      ? window.CalloutCore.clampArrowSize(a.arrowSize) : 1;
    const head = (12 + (a.lineWidth || 2) * 3) * scale * sizeMul *
      (style === 'thick' ? 1.45 : 1);
    if (style === 'dot' || style === 'diamond') {
      const r = Math.max(3 * scale, head * 0.42);
      const cx = tip[0] - Math.cos(ang) * r, cy = tip[1] - Math.sin(ang) * r;
      ctx.beginPath();
      if (style === 'dot') {
        ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
      } else {
        const ux = Math.cos(ang), uy = Math.sin(ang), nx = -uy, ny = ux;
        const pts = [tip, [cx + nx * r * 0.75, cy + ny * r * 0.75],
          [tip[0] - ux * head, tip[1] - uy * head],
          [cx - nx * r * 0.75, cy - ny * r * 0.75]];
        pts.forEach((q, i) => i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]));
        ctx.closePath(); ctx.fill(); ctx.stroke();
      }
      return;
    }
    const p1 = [tip[0] - head * Math.cos(ang - Math.PI / 6),
                tip[1] - head * Math.sin(ang - Math.PI / 6)];
    const p2 = [tip[0] - head * Math.cos(ang + Math.PI / 6),
                tip[1] - head * Math.sin(ang + Math.PI / 6)];
    if (style === 'open') {
      ctx.beginPath();
      ctx.moveTo(p1[0], p1[1]); ctx.lineTo(tip[0], tip[1]); ctx.lineTo(p2[0], p2[1]);
      ctx.stroke();
      return;
    }
    ctx.beginPath();
    ctx.moveTo(tip[0], tip[1]); ctx.lineTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]);
    ctx.closePath();
    if (style === 'hollow') {
      if (a.fill) {
        const old = ctx.globalAlpha, oldFill = ctx.fillStyle;
        ctx.fillStyle = a.fill; ctx.globalAlpha = old * fillAlpha;
        ctx.fill(); ctx.globalAlpha = old; ctx.fillStyle = oldFill;
      }
      ctx.stroke();
    } else ctx.fill();
  };
  switch (a.type) {
    case 'text': case 'typewriter':
      textAt(a.text, a.x, a.yTop, a.size || 16, a.color || '#000', a.type === 'typewriter' ? 0 : a.w,
        { bold: a.bold, italic: a.italic, underline: a.underline, align: a.align,
          fontFamily: a.fontFamily,
          lineSpacing: a.lineSpacing || a.lineHeight, bg: a.bg,
          borderColor: a.borderColor, borderWidth: a.lineWidth });
      break;
    case 'textblock': {
      /* #408 譯文底色透明、字色為原文字顏色：預覽只以原底色緊貼遮原文，
         不整塊填譯文框、不預設白色；使用者手選實心 bg 才整塊填 */
      const coverCol = /^#[0-9a-f]{6}$/i.test(a.coverColor || '')
        ? a.coverColor : (a.bg && a.bg !== 'transparent' ? a.bg : null);
      if ((a.preserveBackground ? !!coverCol
          : (a.bg !== 'transparent' && (a.cover !== false || a.bg))) &&
          (a.cover !== false || a.bg)) {
        ctx.fillStyle = a.preserveBackground ? coverCol : a.bg;
        if (a.preserveBackground && a.eraseRect) {
          if (a.coverPolys && a.coverPolys.length && Math.abs(a.origAngle || 0) > 3)
            a.coverPolys.forEach(poly => { ctx.beginPath();
              poly.forEach((q, qi) => { const [vx, vy] = pdfToView(q[0], q[1]);
                qi ? ctx.lineTo(vx, vy) : ctx.moveTo(vx, vy); });
              ctx.closePath(); ctx.fill(); });
          else (a.coverRects && a.coverRects.length ? a.coverRects : [a.eraseRect])
            .forEach(r => { const [ex, ey] = pdfToView(r.x, r.y + r.h);
              ctx.fillRect(ex, ey, r.w * scale, r.h * scale); });
        } else if (a.preserveBackground) {
          (a.coverRects || []).forEach(r => {
            const [ex, ey] = pdfToView(r.x, r.y + r.h);
            ctx.fillRect(ex, ey, r.w * scale, r.h * scale); });
        } else {
          if (a.cover !== false && a.eraseRect) { // 區塊拖移後原文處也要遮住（#53）
            const [ex, ey] = pdfToView(a.eraseRect.x, a.eraseRect.y + a.eraseRect.h);
            ctx.fillRect(ex, ey, a.eraseRect.w * scale, a.eraseRect.h * scale);
          }
          const [cx, cy] = pdfToView(a.x - 2, a.y + a.h + 3);
          ctx.fillRect(cx, cy, (a.w + 4) * scale, (a.h + 6) * scale);
        }
      }
      if (/^#[0-9a-f]{6}$/i.test(a.borderColor || '')) { ctx.strokeStyle = a.borderColor;
        ctx.lineWidth = Math.max(0.5, (a.lineWidth || 1) * scale);
        const [bx, by] = pdfToView(a.x - 2, a.y + a.h + 3);
        ctx.strokeRect(bx, by, (a.w + 4) * scale, (a.h + 6) * scale); }
      textAt(a.text, a.x, a.y + a.h - (a.size || 14) * 0.25, a.size || 14, a.color || '#000', a.w,
        { bold: a.bold, italic: a.italic, underline: a.underline, align: a.align,
          fontFamily: a.fontFamily, rotation: a.origAngle || 0,
          lineSpacing: a.lineSpacing || a.lineHeight });
      break;
    }
    case 'cover':
      if (a.preserveBackground && a.coverRects && a.coverRects.length &&
          (/^#[0-9a-f]{6}$/i.test(a.coverColor || '') ||
           (a.bg && a.bg !== 'transparent'))) {
        ctx.fillStyle = /^#[0-9a-f]{6}$/i.test(a.coverColor || '')
          ? a.coverColor : a.bg;
        a.coverRects.forEach(r => { const [cx, cy] = pdfToView(r.x, r.y + r.h);
          ctx.fillRect(cx, cy, r.w * scale, r.h * scale); });
      } else if (a.bg !== 'transparent') { ctx.fillStyle = a.bg || '#fff'; poly(rectPts(), true, 1); }
      if (/^#[0-9a-f]{6}$/i.test(a.borderColor || '')) { ctx.strokeStyle = a.borderColor;
        ctx.lineWidth = Math.max(0.5, (a.lineWidth || 1) * scale); poly(rectPts(), false); }
      textAt(a.text, a.x + 2, a.y + a.h - 2, a.size || 14, a.color || '#000', a.w - 4,
        { bold: a.bold, italic: a.italic, underline: a.underline, align: a.align,
          fontFamily: a.fontFamily,
          lineSpacing: a.lineSpacing || a.lineHeight });
      break;
    case 'highlight':
      (a.rects || [a]).forEach(r => poly(rectPts(r), true, 0.35));
      break;
    case 'underline': case 'strikethrough':
      (a.rects || [a]).forEach(r => {
        const yy = a.type === 'underline' ? r.y + 1 : r.y + r.h * 0.45;
        lineSeg([r.x, yy], [r.x + r.w, yy]);
      });
      break;
    case 'rect':
      if (a.fill) { ctx.fillStyle = a.fill; poly(rectPts(), true, fillAlpha); ctx.fillStyle = a.color || '#d32f2f'; }
      poly(rectPts(), false);
      break;
    case 'ellipse': {
      const c = pdfToView(a.x + a.w / 2, a.y + a.h / 2);
      ctx.beginPath();
      ctx.ellipse(c[0], c[1], Math.abs(a.w * scale / 2), Math.abs(a.h * scale / 2), rotRad, 0, Math.PI * 2);
      if (a.fill) { ctx.fillStyle = a.fill; ctx.globalAlpha *= fillAlpha; ctx.fill(); ctx.globalAlpha = a.opacity == null ? 1 : a.opacity; ctx.fillStyle = a.color || '#d32f2f'; }
      ctx.stroke();
      break;
    }
    case 'polygon': case 'polyline': {
      if (a.type === 'polygon' && a.fill && a.points.length > 2) {
        ctx.fillStyle = a.fill; poly(a.points, true, fillAlpha);
        ctx.fillStyle = a.color || '#d32f2f';
      }
      const seq = a.type === 'polygon' && a.points.length > 2 ? a.points.concat([a.points[0]]) : a.points;
      for (let i = 1; i < seq.length; i++) lineSeg(seq[i - 1], seq[i]);
      break;
    }
    case 'cloud': {
      // 雲朵邊框用平滑小弧（與標註雲朵共用 cloudPoints），不要直線鋸齒：
      // 放大檢視時舊版 alternate bump 會變成巨大尖銳鋸齒（wang 截圖 ae017295）
      const cloudPts = window.CalloutCore
        ? window.CalloutCore.cloudPoints(a.x, a.y, a.w, a.h, 7) : rectPts();
      if (a.fill) { ctx.fillStyle = a.fill; poly(cloudPts, true, fillAlpha); ctx.fillStyle = a.color || '#d32f2f'; }
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      poly(cloudPts, false);
      break;
    }
    case 'line': case 'arrow': {
      const v0 = pdfToView(a.points[0][0], a.points[0][1]);
      const v1 = pdfToView(a.points[1][0], a.points[1][1]);
      const style = a.type === 'arrow' ? (a.arrowStyle || 'open') : 'line';
      const ang = Math.atan2(v1[1] - v0[1], v1[0] - v0[0]);
      const len = Math.hypot(v1[0] - v0[0], v1[1] - v0[1]) || 1;
      if (style === 'thick') {
        // 粗箭頭：箭身+箭頭一體多邊形
        const head = Math.min(len * 0.45, (16 + (a.lineWidth || 2) * 5) * scale);
        const hw = Math.max(6 * scale, (a.lineWidth || 2) * 2.2 * scale);
        const sw = hw * 0.42;
        const ux = Math.cos(ang), uy = Math.sin(ang), nx = -uy, ny = ux;
        const base = [v1[0] - ux * head, v1[1] - uy * head];
        const pts = [
          [v0[0] + nx * sw, v0[1] + ny * sw],
          [base[0] + nx * sw, base[1] + ny * sw],
          [base[0] + nx * hw, base[1] + ny * hw],
          v1,
          [base[0] - nx * hw, base[1] - ny * hw],
          [base[0] - nx * sw, base[1] - ny * sw],
          [v0[0] - nx * sw, v0[1] - ny * sw]
        ];
        ctx.beginPath();
        pts.forEach((q, i) => i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]));
        ctx.closePath();
        if (a.fill) {
          const old = ctx.globalAlpha;
          ctx.fillStyle = a.fill; ctx.globalAlpha = old * Math.max(fillAlpha, 0.85);
          ctx.fill(); ctx.globalAlpha = old; ctx.fillStyle = a.color || '#d32f2f';
        } else ctx.fill();
        ctx.stroke();
      } else if (style === 'curved') {
        const mx = (v0[0] + v1[0]) / 2, my = (v0[1] + v1[1]) / 2;
        const bend = len * 0.28;
        const cxp = mx - Math.sin(ang) * bend, cyp = my + Math.cos(ang) * bend;
        ctx.beginPath(); ctx.moveTo(v0[0], v0[1]);
        ctx.quadraticCurveTo(cxp, cyp, v1[0], v1[1]); ctx.stroke();
        arrowHead(v1, Math.atan2(v1[1] - cyp, v1[0] - cxp), 'solid');
      } else {
        lineSeg(a.points[0], a.points[1]);
        if (a.type === 'arrow') {
          arrowHead(v1, ang, style);
          if (style === 'double') arrowHead(v0, ang + Math.PI, 'solid');
        }
      }
      break;
    }
    case 'freehand':
      ctx.beginPath();
      a.points.forEach((p, i) => { const v = pdfToView(p[0], p[1]); i ? ctx.lineTo(v[0], v[1]) : ctx.moveTo(v[0], v[1]); });
      ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.stroke();
      break;
    case 'freehighlight': {
      ctx.beginPath();
      a.points.forEach((p, i) => { const v = pdfToView(p[0], p[1]); i ? ctx.lineTo(v[0], v[1]) : ctx.moveTo(v[0], v[1]); });
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.lineWidth = (a.lineWidth || 14) * scale;
      ctx.globalAlpha = 0.35 * (a.opacity == null ? 1 : a.opacity);
      ctx.stroke();
      break;
    }
    case 'proof': {
      const mark = window.V9Core ? window.V9Core.proofMarkText(a) : (a.text || '');
      if (a.bg && a.bg !== 'transparent') { ctx.fillStyle = a.bg; poly(rectPts(), true, 1); }
      if (a.borderColor === 'none') ctx.strokeStyle = 'rgba(0,0,0,0)';
      else if (/^#[0-9a-f]{6}$/i.test(a.borderColor || '')) ctx.strokeStyle = a.borderColor;
      if (a.proofType === 'insert') {
        lineSeg([a.x - 5, a.y], [a.x, a.y + 10]); lineSeg([a.x, a.y + 10], [a.x + 5, a.y]);
      } else {
        poly(rectPts(), false);
        lineSeg([a.x, a.y + (a.h || 12) / 2], [a.x + (a.w || 40), a.y + (a.h || 12) / 2]);
      }
      if (mark) textAt(mark, a.x + 6, a.y + (a.h || 12) + (a.size || 12) + 2, a.size || 12, a.color || '#c62828', 260, { bg: a.bg === 'transparent' ? 'transparent' : (a.bg || '#ffffff') });
      break;
    }
    case 'note':
      if (a.bg !== 'transparent') { ctx.fillStyle = a.bg || '#fff59d'; poly(rectPts(), true, 1); }
      if (a.borderColor !== 'none') {
        ctx.strokeStyle = /^#[0-9a-f]{6}$/i.test(a.borderColor || '') ? a.borderColor : '#d9b310';
        ctx.lineWidth = Math.max(0.5, (a.lineWidth || 1) * scale); poly(rectPts(), false);
      }
      textAt(a.text, a.x + 6, a.y + a.h - 4, a.size || 12, a.textColor || (a.richText && a.richText.color) || '#333', a.w - 12,
        { bold: a.bold, italic: a.italic, underline: a.underline, align: a.align, fontFamily: a.fontFamily, lineSpacing: a.lineSpacing || a.lineHeight });
      break;
    case 'callout': {
      const st = window.CalloutCore ? window.CalloutCore.styleByName(a.styleName) : null;
      const col = a.color || (st && st.color) || '#d32f2f';
      ctx.strokeStyle = col; ctx.fillStyle = col;
      if (a.points && a.points[0] && window.CalloutCore) {
        const lp = window.CalloutCore.leaderPoints(a.points[0], a, a.leaderShape);
        const leaderStyle = window.CalloutCore.normalizeLeaderStyle(a.leaderStyle);
        ctx.save();
        ctx.lineWidth = Math.max(0.5, (a.lineWidth || 2) * scale);
        if (leaderStyle === 'dashed') ctx.setLineDash([7 * scale, 5 * scale]);
        else if (leaderStyle === 'dotted') ctx.setLineDash([1.5 * scale, 4 * scale]);
        if (window.CalloutCore.normalizeArrowStyle(a.arrowStyle, 'solid') === 'curved') {
          const vt = pdfToView(lp[0][0], lp[0][1]);
          const vb = pdfToView(lp[lp.length-1][0], lp[lp.length-1][1]);
          const vc = pdfToView(lp[1][0], lp[lp.length-1][1]);
          ctx.beginPath(); ctx.moveTo(vt[0], vt[1]);
          ctx.quadraticCurveTo(vc[0], vc[1], vb[0], vb[1]); ctx.stroke();
        } else for (let i = 1; i < lp.length; i++) lineSeg(lp[i - 1], lp[i]);
        ctx.restore();
        ctx.strokeStyle = col; ctx.fillStyle = col;
        ctx.lineWidth = Math.max(0.5, (a.lineWidth || 2) * scale);
        const astyle = window.CalloutCore.normalizeArrowStyle(a.arrowStyle, 'solid');
        const v0 = pdfToView(lp[0][0], lp[0][1]);
        const v1 = pdfToView(lp[1][0], lp[1][1]);
        const ang = Math.atan2(v0[1] - v1[1], v0[0] - v1[0]);
        arrowHead(v0, ang,
          ['curved', 'double'].includes(astyle) ? 'solid' : astyle);
        if (astyle === 'double') {
          const v2 = pdfToView(lp[lp.length-2][0], lp[lp.length-2][1]);
          const v3 = pdfToView(lp[lp.length-1][0], lp[lp.length-1][1]);
          arrowHead(v3, Math.atan2(v3[1] - v2[1], v3[0] - v2[0]), 'solid');
        }
      } else if (a.points && a.points[0]) lineSeg(a.points[0], [a.x, a.y + a.h / 2]);
      const fill = a.bg === 'transparent' ? null
        : a.bg ? a.bg : (a.fill !== undefined ? a.fill : (st && st.fill));
      const cloud = a.cloud !== undefined ? a.cloud : (st && st.cloud);
      const dashed = a.dashed !== undefined ? a.dashed : (st && st.dashed);
      const shape = a.shape || (cloud ? 'cloud' : (st && st.shape) || 'rect');
      const borderPts = window.CalloutCore
        ? window.CalloutCore.shapePoints(a.x, a.y, a.w, a.h, shape) : rectPts();
      if (fill) { ctx.fillStyle = fill; poly(borderPts, true, 0.85); }
      else if (a.bg !== 'transparent') { ctx.fillStyle = '#ffffff'; poly(borderPts, true, 1); }
      if (a.borderColor !== 'none') {
        ctx.strokeStyle = col; // #341 圖框與箭頭／引線同色，不再分開選
        ctx.lineWidth = Math.max(0.5, (a.lineWidth || 2) * (a.lineWidthMul || (st && st.lineWidthMul) || 1) * scale);
        const bs = a.borderStyle || (dashed ? 'dashed' : 'solid');
        if (bs === 'dashed') ctx.setLineDash([6, 4]);
        else if (bs === 'dotted') ctx.setLineDash([1.5, 4]);
        poly(borderPts, false);
        ctx.setLineDash([]);
        if (bs === 'double' && window.CalloutCore)
          poly(window.CalloutCore.shapePoints(a.x + 3, a.y + 3, a.w - 6, a.h - 6, shape), false);
      }
      textAt(a.text, a.x + 8, a.y + a.h - 6, a.size || 12,
        a.textColor || (st && st.textColor) || (fill ? '#ffffff' : col), a.w - 16,
        { bold: a.bold, italic: a.italic, underline: a.underline, align: a.align,
          lineSpacing: a.lineSpacing || a.lineHeight, fontFamily: a.fontFamily });
      break;
    }
    case 'stamp': {
      if (a.dataUrl) { drawImageAnn(ctx, a, rotRad); break; }
      const stampShape = (inset) => {
        const pts = [];
        const x0 = a.x + inset, y0 = a.y + inset, w0 = a.w - inset * 2, h0 = a.h - inset * 2;
        if (a.shape === 'oval' || a.shape === 'circle') {
          for (let i = 0; i <= 40; i++) {
            const t = i / 40 * Math.PI * 2;
            pts.push([x0 + w0 / 2 + Math.cos(t) * w0 / 2, y0 + h0 / 2 + Math.sin(t) * h0 / 2]);
          }
        } else if (a.shape === 'rounded') {
          const r = Math.min(12, w0 / 4, h0 / 3);
          [[x0 + r, y0], [x0 + w0 - r, y0], [x0 + w0, y0 + r], [x0 + w0, y0 + h0 - r],
           [x0 + w0 - r, y0 + h0], [x0 + r, y0 + h0], [x0, y0 + h0 - r], [x0, y0 + r]]
            .forEach(pt => pts.push(pt));
        } else return rectPts();
        return pts;
      };
      if (a.bg && a.bg !== 'transparent') { ctx.fillStyle = a.bg; poly(stampShape(0), true, 1); }
      if (a.borderColor !== 'none') {
        ctx.strokeStyle = /^#[0-9a-f]{6}$/i.test(a.borderColor || '') ? a.borderColor : (a.color || '#d32f2f');
        ctx.lineWidth = Math.max(0.5, (a.lineWidth || 2.5) * scale);
        if (a.borderStyle === 'dashed') ctx.setLineDash([7 * scale, 5 * scale]);
        poly(stampShape(0), false);
        ctx.setLineDash([]);
        if (a.borderStyle === 'double' || !a.borderStyle) {
          ctx.lineWidth = Math.max(0.5, 0.9 * scale);
          poly(stampShape(3.5), false);
        }
      }
      const lines = String(a.text || '').split('\n');
      const size = a.size || 18;
      const v = pdfToView(a.x + a.w / 2, a.y + a.h / 2);
      ctx.save(); ctx.translate(v[0], v[1]); ctx.rotate(rotRad);
      ctx.fillStyle = a.color || '#d32f2f'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = (a.italic ? 'italic ' : '') + (a.bold === false ? '' : 'bold ') + (size * scale) + 'px ' + annFontCss(a.fontFamily);
      lines.forEach((ln, i) => ctx.fillText(ln, 0, (i - (lines.length - 1) / 2) * size * 1.25 * scale));
      ctx.restore();
      break;
    }
    case 'placeholder':
      if (a.bg && a.bg !== 'transparent') { ctx.fillStyle = a.bg; poly(rectPts(), true, 1); }
      if (a.borderColor !== 'none') {
        ctx.setLineDash([6, 4]);
        ctx.strokeStyle = /^#[0-9a-f]{6}$/i.test(a.borderColor || '') ? a.borderColor : (a.color || '#2f6fed');
        ctx.lineWidth = Math.max(0.5, (a.lineWidth || 1) * scale);
        poly(rectPts(), false); ctx.setLineDash([]);
      }
      textAt(a.text || '請在此簽名', a.x + 6, a.y + a.h - 4, a.size || 12, a.textColor || a.color || '#2f6fed', a.w - 12,
        { bold: a.bold, italic: a.italic, underline: a.underline, align: a.align, fontFamily: a.fontFamily, lineSpacing: a.lineSpacing || a.lineHeight });
      break;
    case 'measure': {
      for (let i = 1; i < a.points.length; i++) lineSeg(a.points[i - 1], a.points[i]);
      if (a.closed && a.points.length > 2) lineSeg(a.points[a.points.length - 1], a.points[0]);
      if (a.measureKind === 'measureRadius' && a.points.length >= 2) {
        const vc = pdfToView(a.points[0][0], a.points[0][1]);
        const ve = pdfToView(a.points[1][0], a.points[1][1]);
        const vr = Math.hypot(ve[0] - vc[0], ve[1] - vc[1]);
        if (vr > 1) {
          ctx.save(); ctx.setLineDash([5, 4]);
          ctx.beginPath(); ctx.arc(vc[0], vc[1], vr, 0, Math.PI * 2); ctx.stroke();
          ctx.restore();
        }
      } else if (a.measureKind === 'measureAngle' && a.points.length >= 3) {
        const vp0 = pdfToView(a.points[0][0], a.points[0][1]);
        const vv = pdfToView(a.points[1][0], a.points[1][1]);
        const vp2 = pdfToView(a.points[2][0], a.points[2][1]);
        const a1 = Math.atan2(vp0[1] - vv[1], vp0[0] - vv[0]);
        const a2 = Math.atan2(vp2[1] - vv[1], vp2[0] - vv[0]);
        let diff = a2 - a1;
        while (diff > Math.PI) diff -= 2 * Math.PI;
        while (diff < -Math.PI) diff += 2 * Math.PI;
        const armMin = Math.min(Math.hypot(vp0[0] - vv[0], vp0[1] - vv[1]), Math.hypot(vp2[0] - vv[0], vp2[1] - vv[1]));
        const arcR = Math.max(10, Math.min(34, armMin * 0.35));
        ctx.beginPath();
        ctx.arc(vv[0], vv[1], arcR, a1, a1 + diff, diff < 0);
        ctx.stroke();
      }
      a.points.forEach(p => { const v = pdfToView(p[0], p[1]); ctx.beginPath(); ctx.arc(v[0], v[1], 3, 0, 7); ctx.fill(); });
      if (a.text) {
        const lx = a.measureKind === 'measureAngle' && a.points.length >= 2
          ? a.points[1][0] : a.points.reduce((s, q) => s + q[0], 0) / a.points.length;
        const ly = a.measureKind === 'measureAngle' && a.points.length >= 2
          ? a.points[1][1] : a.points.reduce((s, q) => s + q[1], 0) / a.points.length;
        textAt(a.text, lx, ly + 14, 11, a.color || '#c62828', 0, { bg: '#ffffff' });
      }
      break;
    }
    case 'redact':
      ctx.fillStyle = 'rgba(0,0,0,.85)'; poly(rectPts(), true, 1);
      ctx.strokeStyle = '#c62828'; ctx.setLineDash([5, 4]); poly(rectPts(), false); ctx.setLineDash([]);
      break;
    case 'link':
      ctx.fillStyle = 'rgba(47,111,237,.15)'; poly(rectPts(), true, 1);
      ctx.strokeStyle = '#2f6fed'; poly(rectPts(), false);
      textAt(a.url ? '🔗 ' + a.url : '🔗 第 ' + ((a.targetPage || 0) + 1) + ' 頁', a.x + 2, a.y + a.h, 10, '#2f6fed', a.w);
      break;
    case 'formfield': {
      ctx.fillStyle = 'rgba(255,213,79,.35)'; poly(rectPts(), true, 1);
      ctx.strokeStyle = '#ef6c00'; ctx.lineWidth = 1.5; poly(rectPts(), false);
      const label = a.fieldType === 'checkbox' ? '☑ ' + a.name
        : a.fieldType === 'dropdown' ? '▾ ' + a.name
        : a.fieldType === 'radiogroup' ? '◉ ' + a.name + ':' + (a.option || '')
        : a.fieldType === 'listbox' ? '☰ ' + a.name
        : a.fieldType === 'signature' ? '✍ 簽名欄位：' + a.name
        : a.fieldType === 'button' ? '🔘 ' + (a.defaultValue || a.name)
        : '✎ ' + a.name;
      textAt(label, a.x + 3, a.y + a.h - 2, Math.min(12, a.h - 2), '#e65100', a.w - 6);
      break;
    }
    case 'attachment':
      ctx.fillStyle = '#ffd54f'; poly([[a.x, a.y], [a.x + 22, a.y], [a.x + 22, a.y + 22], [a.x, a.y + 22]], true, 1);
      textAt('附', a.x + 4, a.y + 20, 12, '#333', 0);
      break;
    case 'image': case 'signature':
      drawImageAnn(ctx, a, rotRad);
      break;
    case 'imageedit':
      /* #415 未編輯：什麼都不畫，原頁面（透明底＋底下標誌/標題）直接
         透出；先填白框再疊透明圖會變一大塊白底蓋住背景。
         已編輯／移動：以選取時重建的真實背景遮原圖，不填白框；
         背景尚未擷取完成時寧可不遮，也不出現白底方框（僅舊資料
         且確定原圖不透明時才保留白填色備援）。 */
      if (window.ImageCore && window.ImageCore.isUneditedImageEdit(a)) break;
      if (a.bgPatch) {
        const r = a.bgPatchRect || a.orig;
        if (r) {
          /* #451 貼片只遮原圖範圍：舊貼片含邊距時以原圖範圍裁切，
             不蓋住旁邊向量文字（蓋住會被低解析點陣圖拉伸而模糊）。 */
          ctx.save();
          if (a.orig) {
            ctx.beginPath();
            rectPts(a.orig).forEach((q, i) => {
              const v = pdfToView(q[0], q[1]);
              i ? ctx.lineTo(v[0], v[1]) : ctx.moveTo(v[0], v[1]);
            });
            ctx.closePath(); ctx.clip();
          }
          drawDataUrlRect(ctx, a.bgPatch, r);
          ctx.restore();
        }
      } else if (a.orig && a.origHasAlpha === false) {
        ctx.fillStyle = '#fff'; const v0 = pdfToView(a.orig.x, a.orig.y + a.orig.h);
        ctx.fillRect(v0[0], v0[1], a.orig.w * scale, a.orig.h * scale);
      }
      if (a.dataUrl) drawImageAnn(ctx, a, rotRad);
      break;
    case 'table': {
      /* #435 表格繪製（與匯出同一幾何）：底色、框線、每格文字；
         選取格藍色標示＋四角控制點，與既有 PDF 表格區分。
         重開還原且未修改：來源頁已有向量，不重畫避免疊字；
         已修改先白底遮舊向量再畫新表。 */
      const TC = window.TableCore;
      if (!TC) break;
      const tbl = TC.normalize(a);
      const unchanged = a._restoredData && TC.dataEquals(tbl, a._restoredData);
      if (!unchanged) {
        if (a._restoredRect) {
          const rr = a._restoredRect;
          ctx.fillStyle = '#ffffff';
          poly([[rr.x - 1, rr.y - 1], [rr.x + rr.w + 1, rr.y - 1],
            [rr.x + rr.w + 1, rr.y + rr.h + 1], [rr.x - 1, rr.y + rr.h + 1]], true, 1);
        }
        const borderSeg = (x1, y1, x2, y2, bd) => {
          if (!bd || bd.style === 'none') return;
          ctx.save();
          ctx.strokeStyle = bd.color || '#333333';
          ctx.lineWidth = Math.max(0.4, (bd.width || 0.75) * scale);
          if (bd.style === 'dashed') ctx.setLineDash([6 * scale, 4 * scale]);
          else if (bd.style === 'dotted') ctx.setLineDash([Math.max(1, scale), 3 * scale]);
          const seg = (ax, ay, bx, by) => {
            const v0 = pdfToView(ax, ay), v1 = pdfToView(bx, by);
            ctx.beginPath(); ctx.moveTo(v0[0], v0[1]); ctx.lineTo(v1[0], v1[1]); ctx.stroke();
          };
          if (bd.style === 'double') {
            const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1;
            const nx = -dy / len * 1.4, ny = dx / len * 1.4;
            seg(x1 + nx, y1 + ny, x2 + nx, y2 + ny);
            seg(x1 - nx, y1 - ny, x2 - nx, y2 - ny);
          } else seg(x1, y1, x2, y2);
          ctx.restore();
        };
        tbl.cells.forEach((row, r) => row.forEach((cell, c) => {
          if (cell.covered) return;
          const rect = TC.cellRect(tbl, r, c);
          if (cell.bg && cell.bg !== 'transparent') {
            ctx.fillStyle = cell.bg;
            poly([[rect.x, rect.y], [rect.x + rect.w, rect.y],
              [rect.x + rect.w, rect.y + rect.h], [rect.x, rect.y + rect.h]], true, 1);
          }
        }));
        tbl.cells.forEach((row, r) => row.forEach((cell, c) => {
          if (cell.covered) return;
          const rect = TC.cellRect(tbl, r, c), bd = cell.borders || {};
          borderSeg(rect.x, rect.y + rect.h, rect.x + rect.w, rect.y + rect.h, bd.top);
          borderSeg(rect.x, rect.y, rect.x + rect.w, rect.y, bd.bottom);
          borderSeg(rect.x, rect.y, rect.x, rect.y + rect.h, bd.left);
          borderSeg(rect.x + rect.w, rect.y, rect.x + rect.w, rect.y + rect.h, bd.right);
        }));
        tbl.cells.forEach((row, r) => row.forEach((cell, c) => {
          if (cell.covered || !cell.text) return;
          const rect = TC.cellRect(tbl, r, c);
          const size = cell.size || 12;
          const lines = TC.estimateLines(cell.text, size, rect.w);
          const textH = lines * size * 1.3;
          const yTop = cell.valign === 'top' ? rect.y + rect.h - 3
            : cell.valign === 'bottom' ? rect.y + textH + 3
            : rect.y + (rect.h + textH) / 2;
          textAt(cell.text, rect.x + 4, yTop, size, cell.color || '#000',
            Math.max(10, rect.w - 8),
            { bold: cell.bold, italic: cell.italic, underline: cell.underline,
              align: cell.align, fontFamily: cell.fontFamily, lineSpacing: 1.3 });
        }));
      }
      const selKeys = window.TableUI && window.TableUI.selectionFor
        ? window.TableUI.selectionFor(a.id) : null;
      if (selKeys && selKeys.length) {
        selKeys.forEach(k => {
          const p = TC.parseKey(k);
          if (!tbl.cells[p.r] || !tbl.cells[p.r][p.c]) return;
          const rect = TC.cellRect(tbl, p.r, p.c);
          ctx.fillStyle = 'rgba(47,111,237,.18)';
          poly([[rect.x, rect.y], [rect.x + rect.w, rect.y],
            [rect.x + rect.w, rect.y + rect.h], [rect.x, rect.y + rect.h]], true, 1);
          ctx.save();
          ctx.strokeStyle = '#2f6fed'; ctx.lineWidth = 1.6;
          const pts = [[rect.x, rect.y], [rect.x + rect.w, rect.y],
            [rect.x + rect.w, rect.y + rect.h], [rect.x, rect.y + rect.h]]
            .map(q => pdfToView(q[0], q[1]));
          ctx.beginPath();
          pts.forEach((q, i) => i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]));
          ctx.closePath(); ctx.stroke();
          ctx.restore();
        });
      }
      if (selectedId === a.id) {
        ctx.save();
        ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#2f6fed'; ctx.lineWidth = 1.5;
        [[a.x, a.y], [a.x + a.w, a.y], [a.x + a.w, a.y + a.h], [a.x, a.y + a.h]]
          .forEach(q => {
            const v = pdfToView(q[0], q[1]);
            ctx.beginPath(); ctx.rect(v[0] - 4, v[1] - 4, 8, 8); ctx.fill(); ctx.stroke();
          });
        ctx.restore();
      }
      break;
    }
    case 'barcode': {
      try {
        const enc = (a.modules && a.modules.length) ? { kind: 'linear', modules: a.modules, text: a.text || '' } : window.BarcodeCore.encode(a.format || 'qr', a.text || '');
        const tl = pdfToView(a.x, a.y + a.h);
        ctx.fillStyle = '#fff'; ctx.fillRect(tl[0], tl[1], a.w * scale, a.h * scale);
        ctx.fillStyle = '#000';
        if (enc.kind === 'qr') {
          const n = enc.rows.length, cell = Math.min(a.w, a.h) / (n + 4) * scale;
          const ox = tl[0] + (a.w * scale - cell * n) / 2, oy = tl[1] + (a.h * scale - cell * n) / 2;
          enc.rows.forEach((row, r) => row.forEach((v, c) => {
            if (v) ctx.fillRect(ox + c * cell, oy + r * cell, cell + 0.5, cell + 0.5);
          }));
        } else {
          const mw = a.w * scale / (enc.modules.length + 20);
          const textH = a.showText === false ? 0 : Math.min(16, a.h * 0.22) * scale;
          enc.modules.forEach((v, i) => {
            if (v) ctx.fillRect(tl[0] + (10 + i) * mw, tl[1], mw + 0.5, a.h * scale - textH);
          });
          if (textH) {
            ctx.font = Math.min(12 * scale, textH) + 'px sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(enc.text, tl[0] + a.w * scale / 2, tl[1] + a.h * scale - 2);
            ctx.textAlign = 'left';
          }
        }
      } catch (e) { /* 內容不合法時不畫 */ }
      break;
    }
  }
  ctx.restore();
}
function drawDataUrlRect(ctx, dataUrl, r) {
  let img = imgCache.get(dataUrl);
  if (!img) {
    img = new Image();
    img.onload = () => drawOverlay();
    img.src = dataUrl;
    imgCache.set(dataUrl, img);
  }
  if (img.complete && img.naturalWidth) {
    const v = pdfToView(r.x, r.y + r.h);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high'; // #451 放大時平滑品質
    ctx.drawImage(img, v[0], v[1], r.w * scale, r.h * scale);
    ctx.restore();
  }
}
function drawImageAnn(ctx, a, rotRad) {
  let img = imgCache.get(a.dataUrl);
  if (!img) {
    img = new Image();
    img.onload = () => drawOverlay();
    img.src = a.dataUrl;
    imgCache.set(a.dataUrl, img);
  }
  if (img.complete && img.naturalWidth) {
    const v = pdfToView(a.x, a.y + a.h);
    ctx.save(); ctx.translate(v[0], v[1]); ctx.rotate(rotRad + (a.rotation || 0) * Math.PI / 180);
    if (a.flipH) { ctx.translate(a.w * scale, 0); ctx.scale(-1, 1); }
    ctx.drawImage(img, 0, 0, a.w * scale, a.h * scale);
    ctx.restore();
  }
}
function wrapCanvas(ctx, text, maxW) {
  const out = [];
  String(text || '').split('\n').forEach(para => {
    if (!para) { out.push(''); return; }
    // 英文單字不斷字：Latin 詞整體換行，CJK 逐字可斷
    const tokens = para.match(/[\p{L}\p{N}][\p{L}\p{N}._%+\/-]*|\s+|./gu) || [];
    let line = '';
    const push = () => { out.push(line.replace(/\s+$/, '')); line = ''; };
    for (const tok of tokens) {
      if (/^\s+$/.test(tok)) { if (line && ctx.measureText(line + ' ').width <= maxW) line += ' '; continue; }
      if (ctx.measureText(line + tok).width <= maxW || !line) {
        if (!line && ctx.measureText(tok).width > maxW) {
          for (const ch of tok) {
            if (ctx.measureText(line + ch).width > maxW && line) push();
            line += ch;
          }
        } else line += tok;
      } else { push(); line = tok; }
    }
    if (line || !out.length) out.push(line.replace(/\s+$/, ''));
  });
  return out;
}

/* ---------- 縮圖 ---------- */
let thumbObserver = null;
let thumbSize = 140;
function setThumbSize(px) {
  thumbSize = Math.max(60, Math.min(320, Math.round(px)));
  store.prefs = store.prefs || {}; store.prefs.thumbSize = thumbSize;
  window.api.storeSet({ prefs: store.prefs });
  buildThumbs();
  status('縮圖大小：' + thumbSize + 'px');
}
function buildThumbs() {
  const box = $('#side-thumbs');
  if (store.prefs && store.prefs.thumbSize) thumbSize = store.prefs.thumbSize;
  /* #462 縮圖依大小並列：欄寬跟著縮圖大小，窗格寬決定欄數 */
  box.style.setProperty('--thumb-w', thumbSize + 'px');
  const syncThumbMulti = () => box.classList.toggle('thumb-multi',
    box.clientWidth >= (thumbSize + 12) * 2 - 4);
  syncThumbMulti();
  if (!box.dataset.resizeBound && window.ResizeObserver) {
    box.dataset.resizeBound = '1';
    new ResizeObserver(() => syncThumbMulti()).observe(box);
  }
  box.innerHTML = '<div class="thumb-tools" style="display:flex;gap:4px;align-items:center;padding:6px;position:sticky;top:0;background:var(--surface,#fff);z-index:2">' +
    '<button id="thumb-smaller" title="縮小縮圖">−</button>' +
    '<input id="thumb-size" type="range" min="60" max="320" step="10" value="' + thumbSize + '" style="flex:1;min-width:0" title="縮圖大小（Ctrl+滾輪也可）">' +
    '<button id="thumb-bigger" title="放大縮圖">+</button>' +
    '<button id="thumb-rot-ccw" title="目前頁逆時針旋轉 90 度">↺</button>' +
    '<button id="thumb-rot-cw" title="目前頁順時針旋轉 90 度">↻</button></div>';
  box.querySelector('#thumb-smaller').addEventListener('click', () => setThumbSize(thumbSize - 20));
  box.querySelector('#thumb-bigger').addEventListener('click', () => setThumbSize(thumbSize + 20));
  box.querySelector('#thumb-size').addEventListener('input', e => setThumbSize(Number(e.target.value)));
  box.querySelector('#thumb-rot-cw').addEventListener('click', () => actions.rotate());
  box.querySelector('#thumb-rot-ccw').addEventListener('click', () => actions.rotateCCW());
  if (!box.dataset.wheelBound) {
    box.dataset.wheelBound = '1';
    box.addEventListener('wheel', e => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      setThumbSize(thumbSize + (e.deltaY < 0 ? 20 : -20));
    }, { passive: false });
  }
  if (thumbObserver) thumbObserver.disconnect();
  thumbObserver = new IntersectionObserver(entries => {
    entries.forEach(en => {
      if (en.isIntersecting) { renderThumb(en.target); thumbObserver.unobserve(en.target); }
    });
  }, { root: box, rootMargin: (Math.max(1, (store.prefs && store.prefs.thumbBatch) || 24) * 40) + 'px' });
  pages.forEach((pg, i) => {
    const div = document.createElement('div');
    div.className = 'thumb' + (i === current ? ' current' : '');
    div.draggable = false; /* #353 Tauri 原生拖放攔截 HTML5 drag，改指標拖曳 */
    div.dataset.index = i;
    div.innerHTML = '<canvas width="' + thumbSize + '" height="180"></canvas><div class="pnum">第 ' + (i + 1) + ' 頁</div>';
    div.addEventListener('click', () => {
      if (Date.now() - (window.__thumbDraggedAt || 0) < 300) return;
      goPage(i);
    });
    /* #353 指標拖曳：Tauri（Windows）dragDropEnabled 預設開會攔截
       HTML5 dragstart/drop，Electron 測得過、實機拖不動。改用
       pointerdown/move/up 自行拖曳，保留原生檔案拖放開啟。 */
    div.addEventListener('pointerdown', e => {
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const sel = window.__thumbSel && window.__thumbSel.has(i)
        ? [...window.__thumbSel].sort((a, b) => a - b) : [i];
      const startX = e.clientX, startY = e.clientY;
      /* 指標擷取：實機 WebView2 拖出縮圖範圍/原生拖曳介入時
         pointermove/up 會遺失或 pointercancel，同文件重排就沒反應
         （模擬事件測得過）。擷取後整個拖曳序列都收得到。 */
      try { div.setPointerCapture(e.pointerId); } catch (err) {}
      let started = false, ghost = null, tabEl = null, thumbEl = null, after = false;
      const fromDoc = activeDoc; let hoverTab = -1, hoverTimer = null;
      const clearHi = () => {
        document.querySelectorAll('.doctab.drop-target').forEach(t => t.classList.remove('drop-target'));
        document.querySelectorAll('.thumb.drop-before,.thumb.drop-after')
          .forEach(t => t.classList.remove('drop-before', 'drop-after'));
        tabEl = null; thumbEl = null;
      };
      const onMove = ev => {
        if (!started && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return;
        if (!started) {
          started = true;
          ghost = document.createElement('div');
          ghost.className = 'thumb-drag-ghost';
          ghost.textContent = '拖曳 ' + sel.length + ' 頁';
          document.body.style.cursor = 'grabbing';
          document.body.appendChild(ghost);
          status('拖曳 ' + sel.length + ' 頁：放到其他文件分頁＝複製過去，放到縮圖之間＝改頁序');
        }
        ev.preventDefault();
        ghost.style.left = (ev.clientX + 12) + 'px';
        ghost.style.top = (ev.clientY + 12) + 'px';
        clearHi();
        const under = document.elementFromPoint(ev.clientX, ev.clientY);
        tabEl = under && under.closest ? under.closest('.doctab') : null;
        if (tabEl) {
          tabEl.classList.add('drop-target');
          /* 懸停另一文件分頁 700ms 自動切過去，可再放到縮圖之間指定插入位置；
             直接放開＝插到該文件最後（參考操作對照） */
          const ti2 = [...document.querySelectorAll('#doctabs .doctab')].indexOf(tabEl);
          if (ti2 >= 0 && ti2 !== activeDoc && ti2 !== hoverTab) {
            hoverTab = ti2;
            clearTimeout(hoverTimer);
            hoverTimer = setTimeout(() => { if (started) switchDoc(ti2); }, 700);
          }
          return;
        }
        hoverTab = -1; clearTimeout(hoverTimer);
        /* 縮圖窗格邊緣自動捲動：拖到窗格上下緣可捲到遠處頁面 */
        const pane = document.querySelector('#side-thumbs');
        if (pane && under && under.closest && under.closest('#side-thumbs')) {
          const pr = pane.getBoundingClientRect();
          if (ev.clientY < pr.top + 40) pane.scrollTop -= 24;
          else if (ev.clientY > pr.bottom - 40) pane.scrollTop += 24;
        }
        thumbEl = under && under.closest ? under.closest('.thumb') : null;
        /* #462 多欄並列時插入判定改左右，一欄時上下 */
        const multi = pane && pane.classList.contains('thumb-multi');
        const isAfter = (r) => multi
          ? ev.clientX > r.left + r.width / 2
          : ev.clientY > r.top + r.height / 2;
        if (!thumbEl && under && under.closest && under.closest('#side-thumbs')) {
          /* 放在縮圖之間的空隙/最後一張下方也要能重排：以前只認
             正好壓在縮圖上，空隙放開＝沒反應（實機回報真因之一）。
             以最近縮圖中心判定插入位置。 */
          const thumbs = [...document.querySelectorAll('.thumb')];
          thumbEl = thumbs.reduce((best, t) => {
            const r = t.getBoundingClientRect();
            const d = Math.hypot(ev.clientX - (r.left + r.width / 2),
              ev.clientY - (r.top + r.height / 2));
            return !best || d < best.d ? { t, d } : best;
          }, null)?.t || null;
          if (thumbEl) after = isAfter(thumbEl.getBoundingClientRect());
        } else if (thumbEl) {
          after = isAfter(thumbEl.getBoundingClientRect());
        }
        if (thumbEl) thumbEl.classList.add(after ? 'drop-after' : 'drop-before');
      };
      const onUp = async ev => {
        document.removeEventListener('pointermove', onMove, true);
        document.removeEventListener('pointerup', onUp, true);
        document.removeEventListener('pointercancel', onUp, true);
        clearTimeout(hoverTimer);
        document.body.style.cursor = '';
        if (!started) return;
        window.__thumbDraggedAt = Date.now();
        const dropTab = tabEl, dropThumb = thumbEl, dropAfter = after;
        clearHi();
        if (ghost) ghost.remove();
        if (ev.type === 'pointercancel') return;
        if (dropTab) {
          const toIdx = [...document.querySelectorAll('#doctabs .doctab')].indexOf(dropTab);
          if (toIdx === activeDoc) { status('這是目前文件，拖到縮圖之間可改頁序'); return; }
          if (toIdx >= 0) await copyPagesToDoc(fromDoc, sel, toIdx, null);
          return;
        }
        if (dropThumb) {
          const ti = parseInt(dropThumb.dataset.index, 10);
          if (isNaN(ti)) return;
          const insertAt = ti + (dropAfter ? 1 : 0);
          if (fromDoc !== activeDoc) {
            await copyPagesToDoc(fromDoc, sel, activeDoc, insertAt);
            return;
          }
          if (sel.length === 1 && sel[0] === ti) return;
          pushHistory();
          const moved = sel.map(x => pages[x]);
          const before = sel.filter(x => x < insertAt).length;
          sel.slice().reverse().forEach(x => pages.splice(x, 1));
          const at = Math.max(0, Math.min(pages.length, insertAt - before));
          pages.splice(at, 0, ...moved);
          current = at;
          /* 多頁整批重排後，多選狀態跟著移到新位置，
             否則選取框留在舊索引、指到別的頁（#374） */
          if (window.__thumbSel) { window.__thumbSel.clear();
            moved.forEach((_, k) => window.__thumbSel.add(at + k)); }
          refreshAll();
          status(moved.length > 1
            ? moved.length + ' 頁已移到第 ' + (at + 1) + ' 頁起'
            : '頁面已移動到第 ' + (at + 1) + ' 頁');
        }
      };
      document.addEventListener('pointermove', onMove, true);
      document.addEventListener('pointerup', onUp, true);
      document.addEventListener('pointercancel', onUp, true);
    });
    div.addEventListener('dragstart', e => {
      /* 多選中拖任一張＝整批一起拖；未多選＝單頁 */
      const sel = window.__thumbSel && window.__thumbSel.has(i)
        ? [...window.__thumbSel].sort((a, b) => a - b) : [i];
      e.dataTransfer.effectAllowed = 'copyMove';
      e.dataTransfer.setData('application/x-pwd-pages',
        JSON.stringify({ doc: activeDoc, indices: sel }));
      e.dataTransfer.setData('text/plain', String(i));
      if (sel.length > 1) status('拖曳 ' + sel.length + ' 頁：放到其他文件分頁＝複製過去，放到縮圖之間＝改頁序');
    });
    div.addEventListener('dragover', e => {
      e.preventDefault();
      const r = div.getBoundingClientRect();
      const after = box.classList.contains('thumb-multi')
        ? e.clientX > r.left + r.width / 2
        : e.clientY > r.top + r.height / 2;
      div.classList.toggle('drop-after', after);
      div.classList.toggle('drop-before', !after);
    });
    div.addEventListener('dragleave', () =>
      div.classList.remove('dragover', 'drop-before', 'drop-after'));
    div.addEventListener('drop', async e => {
      e.preventDefault();
      const after = div.classList.contains('drop-after');
      div.classList.remove('dragover', 'drop-before', 'drop-after');
      let payload = null;
      try { payload = JSON.parse(e.dataTransfer.getData('application/x-pwd-pages')); } catch (err) {}
      const insertAt = i + (after ? 1 : 0);
      if (payload && payload.doc !== activeDoc) {
        await copyPagesToDoc(payload.doc, payload.indices || [], activeDoc, insertAt);
        return;
      }
      const indices = payload && payload.indices && payload.indices.length
        ? [...new Set(payload.indices)].sort((a, b) => a - b)
        : [parseInt(e.dataTransfer.getData('text/plain'), 10)];
      if (indices.some(x => isNaN(x))) return;
      if (indices.length === 1 && indices[0] === i) return;
      pushHistory();
      const moved = indices.map(x => pages[x]);
      const before = indices.filter(x => x < insertAt).length;
      indices.slice().reverse().forEach(x => pages.splice(x, 1));
      const at = Math.max(0, Math.min(pages.length, insertAt - before));
      pages.splice(at, 0, ...moved);
      current = at;
      if (window.__thumbSel) { window.__thumbSel.clear();
        moved.forEach((_, k) => window.__thumbSel.add(at + k)); }
      refreshAll();
      status(moved.length > 1
        ? moved.length + ' 頁已移到第 ' + (at + 1) + ' 頁起'
        : '頁面已移動到第 ' + (at + 1) + ' 頁');
    });
    box.appendChild(div);
    thumbSigs.set(i, thumbAnnSig(pg));
    thumbObserver.observe(div);
  });
}
async function renderThumb(div) {
  const i = parseInt(div.dataset.index, 10);
  const pg = pages[i];
  if (!pg) return;
  /* 同一縮圖可能被連續刷新（貼上後又刪除/移動）：只讓最後一次
     渲染落地，舊的非同步渲染完成較晚不可覆蓋新內容。 */
  const seq = (div._thumbSeq = (div._thumbSeq || 0) + 1);
  const canvas = div.querySelector('canvas');
  const vs = pageViewSize(pg);
  const s = thumbSize / vs.w;
  canvas.width = thumbSize; canvas.height = Math.max(30, Math.round(vs.h * s));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  try {
    if (pg.imageDataUrl) {
      const img = await loadImage(pg.imageDataUrl);
      if (seq !== div._thumbSeq) return;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    } else if (!pg.blank && sources[pg.src]) {
      const page = await sources[pg.src].doc.getPage(pg.srcIndex + 1);
      if (seq !== div._thumbSeq) return;
      await renderPdfPageCropped(ctx, page, vs, s, canvas.width, canvas.height);
      if (seq !== div._thumbSeq) return;
    }
    /* 縮圖要跟主畫面一致：底頁之上再畫註解層。舊版只畫底頁，
       空白文件貼上截圖（圖片註解）後縮圖仍整片空白（wang 實機）；
       文字/圖章/標註/翻譯取代等編輯同理都不會出現在縮圖。 */
    const anns = pg.anns || [];
    if (anns.length) {
      await Promise.all(anns.filter(a => a.dataUrl)
        .map(a => loadImage(a.dataUrl).catch(() => null)));
      if (seq !== div._thumbSeq) return;
      const saved = { scale, curDims, curViewport };
      scale = s;
      curDims = { w: vs.baseW, h: vs.baseH, rot: vs.rot, ox: vs.ox || 0, oy: vs.oy || 0 };
      curViewport = null;
      try {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        anns.forEach(a => drawAnn(ctx, a));
      } finally {
        scale = saved.scale; curDims = saved.curDims; curViewport = saved.curViewport;
      }
    }
  } catch (e) { /* ignore */ }
}
/* 頁面內容改動後刷新該頁縮圖（不重建整排，避免捲動位置跳掉）。
   簽名比對避免選取/重繪等無內容變化的 drawOverlay 反覆重渲染底頁。 */
const thumbSigs = new Map();
const thumbTimers = new Map();
function thumbAnnSig(pg) {
  return (pg.anns || []).map(a => [a.id, a.type, a.x, a.y, a.w, a.h, a.yTop,
    a.text || '', a.color || '', a.bg || '', a.size || '', a.opacity,
    a.rotation || 0, a.dataUrl ? a.dataUrl.length : 0,
    a.points ? a.points.flat().join(',') : '',
    a.rects ? a.rects.map(r => [r.x, r.y, r.w, r.h].join(',')).join(';') : '',
  ].join('|')).join('~');
}
function refreshThumb(i) {
  const div = document.querySelector('.thumb[data-index="' + i + '"]');
  if (div) renderThumb(div);
}
function scheduleThumbRefresh(i) {
  const pg = pages[i];
  if (!pg) return;
  const sig = thumbAnnSig(pg);
  if (thumbSigs.get(i) === sig) return;
  thumbSigs.set(i, sig);
  clearTimeout(thumbTimers.get(i));
  thumbTimers.set(i, setTimeout(() => refreshThumb(i), 200));
}

/* ---------- 書籤（可編輯） ---------- */
function applyBookmarkChange(result, msg) {
  if (!result || !result.changed) { status('書籤層級無法再調整'); return; }
  pushHistory();
  extras.bookmarks = result.bookmarks;
  if (result.index != null) selectedBookmark = result.index;
  if (result.indices) { selectedBookmarks = new Set(result.indices); selectedBookmark = result.indices[0] ?? -1; bookmarkAnchor = selectedBookmark; }
  markDirty(); renderOutline(); status(msg);
}
function renderOutline() {
  const box = $('#side-outline');
  box.innerHTML = '';
  const bms = extras.bookmarks || [];
  if (!bms.length) {
    box.innerHTML = '<p class="hint pad">這份文件沒有書籤。可用「組織 → 新增書籤」在目前頁新增。</p>';
    return;
  }
  // #66 層級工具列：縮排/取消縮排/展開收合（隨選立即生效）
  const bar = document.createElement('div');
  bar.className = 'bm-toolbar';
  const allSelected = bms.length > 0 && selectedBookmarks.size >= bms.length;
  bar.innerHTML = '<button type="button" data-bm="outdent" title="取消縮排（Shift+Tab）">⇤ 升層</button>' +
    '<button type="button" data-bm="indent" title="縮排為子書籤（Tab）">⇥ 降層</button>' +
    '<button type="button" data-bm="expand" title="全部展開">展開</button>' +
    '<button type="button" data-bm="collapse" title="全部收合">收合</button>' +
    '<button type="button" data-bm="delete" title="刪除已選書籤（Delete）">刪除</button>' +
    '<button type="button" data-bm="select-all" title="' + (allSelected ? '取消選取全部書籤' : '一鍵選取全部書籤（含收合的子書籤）') + '">' + (allSelected ? '取消全選' : '全選') + '</button>' +
    '<span class="hint bm-count"></span><span class="hint">Ctrl/Shift 複選，拖曳改順序/層級</span>';
  bar.addEventListener('click', e => {
    const act = e.target.dataset && e.target.dataset.bm; if (!act) return;
    if (act === 'select-all') {
      if (selectedBookmarks.size >= bms.length) {
        selectedBookmarks.clear(); selectedBookmark = -1; bookmarkAnchor = -1;
        renderOutline(); status('已取消全選書籤');
      } else {
        selectedBookmarks = new Set(bms.map((_, i) => i));
        selectedBookmark = 0; bookmarkAnchor = 0;
        renderOutline(); status('已全選 ' + bms.length + ' 個書籤');
      }
      return;
    }
    if (act === 'expand' || act === 'collapse') {
      bms.forEach(b => { b.collapsed = act === 'collapse'; }); renderOutline(); return;
    }
    const picked = selectedBookmarks.size ? [...selectedBookmarks] : (selectedBookmark >= 0 ? [selectedBookmark] : []);
    if (!picked.length) { status('請先點選書籤（Ctrl/Shift 可複選）'); return; }
    if (act === 'delete') { applyBookmarkChange(V6Core.bmDeleteMany(bms, picked), '已刪除 ' + picked.length + ' 個書籤'); return; }
    applyBookmarkChange(act === 'indent' ? V6Core.bmIndentMany(bms, picked)
      : V6Core.bmOutdentMany(bms, picked), picked.length + ' 個書籤已' + (act === 'indent' ? '降層' : '升層'));
  });
  bar.querySelector('.bm-count').textContent = selectedBookmarks.size ? '已選 ' + selectedBookmarks.size + ' 個' : '';
  box.appendChild(bar);
  // #118 原地左右拖曳改層級：位移每約 24px 一層，放回自己/子樹/面板空白處都生效，
  // 不必先拖到別的書籤上緣/下緣。拖曳中即時顯示目標層級指示線＋狀態文字。
  delete box.dataset.bmDropDepth; box.style.removeProperty('--bm-drop-indent');
  const dragSteps = e => {
    if (!bookmarkDrag || !isFinite(e.clientX) || !isFinite(bookmarkDrag.x)) return 0;
    return Math.round((e.clientX - bookmarkDrag.x) / 24);
  };
  const dragDepth = e => {
    const steps = dragSteps(e);
    return steps ? Math.max(0, bookmarkDrag.depth + steps) : null;
  };
  const clearDropHint = el => {
    delete el.dataset.bmDropDepth; el.style.removeProperty('--bm-drop-indent');
  };
  const showDropHint = (el, e) => {
    const dd = dragDepth(e);
    if (dd == null) {
      clearDropHint(el);
      if (bookmarkDrag && bookmarkDrag.shownDepth != null) { bookmarkDrag.shownDepth = null; status(''); }
      return null;
    }
    el.dataset.bmDropDepth = dd;
    el.style.setProperty('--bm-drop-indent', (10 + dd * 16) + 'px');
    if (bookmarkDrag.shownDepth !== dd) {
      bookmarkDrag.shownDepth = dd;
      status('將移到第 ' + (dd + 1) + ' 層（放開套用）');
    }
    return dd;
  };
  const parseDragFrom = e => {
    let from;
    try { from = JSON.parse(e.dataTransfer.getData('text/plain')); }
    catch (_) { from = [parseInt(e.dataTransfer.getData('text/plain'), 10)]; }
    if (!Array.isArray(from)) from = [from];
    return from.filter(n => isFinite(n));
  };
  const inDraggedSubtree = (from, i) =>
    from.some(f => i >= f && i < V6Core.bmSubtreeEnd(bms, f));
  const applyDragShift = (from, steps) => {
    if (!steps) { status('書籤層級未變更（往左拖升層、往右拖降層）'); return; }
    applyBookmarkChange(V6Core.bmShiftDepthMany(bms, from, steps),
      from.length + ' 個書籤已' + (steps > 0 ? '降' : '升') + Math.abs(steps) + ' 層');
  };
  // 面板空白處放開：只改層級、不改順序
  box.ondragover = e => {
    if (e.target !== box || !bookmarkDrag) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'move';
    showDropHint(box, e);
  };
  box.ondragleave = e => { if (e.target === box) clearDropHint(box); };
  box.ondrop = e => {
    if (e.target !== box) return;
    e.preventDefault();
    const from = parseDragFrom(e), steps = dragSteps(e);
    clearDropHint(box); bookmarkDrag = null;
    if (from.length) applyDragShift(from, steps);
  };
  let hideDepth = null;
  bms.forEach((bm, i) => {
    const depth = bm.depth || 0;
    if (hideDepth != null && depth > hideDepth) return;
    hideDepth = bm.collapsed ? depth : null;
    const hasKids = i + 1 < bms.length && (bms[i + 1].depth || 0) > depth;
    const div = document.createElement('div');
    div.className = 'outline-item' + (selectedBookmarks.has(i) || i === selectedBookmark ? ' selected' : '');
    div.setAttribute('aria-selected', selectedBookmarks.has(i) ? 'true' : 'false');
    div.dataset.bmIndex = i;
    div.tabIndex = 0;
    div.draggable = false; /* #353 Tauri 原生拖放攔截 HTML5 drag，改指標拖曳 */
    div.title = '拖曳：上下改順序、原地往左升層/往右降層（整棵子樹一起搬，放回自己或空白處也生效）；上緣=移到前面、中間=成為子書籤、下緣=移到後面；Tab/Shift+Tab 改層級';
    div.style.paddingLeft = (10 + depth * 16) + 'px';
    const toggle = document.createElement('span');
    toggle.className = 'bm-toggle';
    toggle.textContent = hasKids ? (bm.collapsed ? '▶ ' : '▼ ') : '　';
    toggle.title = hasKids ? '展開/收合子書籤' : '';
    toggle.addEventListener('click', (e) => {
      e.stopPropagation();
      bm.collapsed = !bm.collapsed;
      renderOutline();
    });
    const check = document.createElement('input');
    check.type = 'checkbox'; check.className = 'bm-check'; check.checked = selectedBookmarks.has(i);
    check.title = '複選此書籤'; check.setAttribute('aria-label', '複選書籤 ' + bm.title);
    check.addEventListener('click', e => { e.stopPropagation();
      selectedBookmarks.has(i) ? selectedBookmarks.delete(i) : selectedBookmarks.add(i);
      selectedBookmark = i; bookmarkAnchor = i; renderOutline(); });
    div.appendChild(check);
    div.appendChild(toggle);
    div.appendChild(document.createTextNode(bm.title + '　（第 ' + (bm.page + 1) + ' 頁）' + (bm.actionUrl ? ' 🔗' : '')));
    div.addEventListener('click', async (e) => {
      if (e.ctrlKey || e.metaKey) {
        selectedBookmarks.has(i) ? selectedBookmarks.delete(i) : selectedBookmarks.add(i);
        selectedBookmark = i; bookmarkAnchor = i; renderOutline(); return;
      }
      if (e.shiftKey && bookmarkAnchor >= 0) {
        const [a,b] = [Math.min(bookmarkAnchor,i), Math.max(bookmarkAnchor,i)];
        selectedBookmarks = new Set(Array.from({length:b-a+1},(_,k)=>a+k));
        selectedBookmark = i; renderOutline(); return;
      }
      selectedBookmark = i; selectedBookmarks = new Set([i]); bookmarkAnchor = i; renderOutline();
      await goPage(bm.page);
      if (bm.zoom) setScale(bm.zoom);
      if (bm.y != null && viewMode === 'single') {
        const wrap = $('#viewer-wrap');
        const vy = pdfToView(0, bm.y)[1];
        if (wrap) wrap.scrollTop = Math.max(0, vy - 40);
      }
    });
    div.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'a' || e.key === 'A')) {
        e.preventDefault();
        selectedBookmarks = new Set(bms.map((_, k) => k));
        selectedBookmark = 0; bookmarkAnchor = 0;
        renderOutline(); status('已全選 ' + bms.length + ' 個書籤'); return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        const picked = selectedBookmarks.has(i) ? [...selectedBookmarks] : [i];
        applyBookmarkChange(V6Core.bmDeleteMany(bms, picked), '已刪除 ' + picked.length + ' 個書籤'); return;
      }
      if (e.key === 'Tab') {
        e.preventDefault(); selectedBookmark = i;
        const picked = selectedBookmarks.has(i) ? [...selectedBookmarks] : [i];
        applyBookmarkChange(e.shiftKey ? V6Core.bmOutdentMany(bms, picked) : V6Core.bmIndentMany(bms, picked),
          picked.length + ' 個書籤已' + (e.shiftKey ? '升層' : '降層'));
        const el = box.querySelector('[data-bm-index="' + selectedBookmark + '"]');
        if (el) el.focus();
      }
    });
    // #66 拖曳改順序與層級（整棵子樹一起搬；左右位移升/降層）
    // #118 原地左右拖（放回自己/子樹）＝只改層級；拖到別人中間＝成為子書籤優先。
    div.addEventListener('dragstart', e => {
      if (!selectedBookmarks.has(i)) { selectedBookmarks = new Set([i]); }
      selectedBookmark = i; bookmarkAnchor = i;
      bookmarkDrag = { x: e.clientX, depth: bm.depth || 0, shownDepth: null };
      e.dataTransfer.setData('text/plain', JSON.stringify([...selectedBookmarks]));
      e.dataTransfer.effectAllowed = 'move';
    });
    div.addEventListener('dragover', e => {
      e.preventDefault(); e.dataTransfer.dropEffect = 'move';
      const r = div.getBoundingClientRect(), y = (e.clientY - r.top) / r.height;
      const onSelf = bookmarkDrag && inDraggedSubtree([...selectedBookmarks], i);
      div.classList.toggle('bm-drop-before', !onSelf && y < 0.3);
      div.classList.toggle('bm-drop-child', !onSelf && y >= 0.3 && y <= 0.7);
      div.classList.toggle('bm-drop-after', !onSelf && y > 0.7);
      // 拖到別人中間是「成為子書籤」，不顯示左右位移的層級指示，避免誤導。
      if (!onSelf && y >= 0.3 && y <= 0.7) clearDropHint(div);
      else showDropHint(div, e);
    });
    div.addEventListener('dragleave', () => {
      div.classList.remove('bm-drop-before', 'bm-drop-child', 'bm-drop-after');
      clearDropHint(div);
    });
    div.addEventListener('dragend', () => {
      bookmarkDrag = null;
      box.querySelectorAll('[data-bm-drop-depth]').forEach(clearDropHint);
      clearDropHint(box);
    });
    div.addEventListener('drop', e => {
      e.preventDefault();
      const from = parseDragFrom(e);
      const r = div.getBoundingClientRect(), y = (e.clientY - r.top) / r.height;
      const where = y < 0.3 ? 'before' : (y > 0.7 ? 'after' : 'child');
      const steps = dragSteps(e);
      const desiredDepth = where === 'child' ? null : dragDepth(e);
      div.classList.remove('bm-drop-before', 'bm-drop-child', 'bm-drop-after');
      clearDropHint(div);
      bookmarkDrag = null;
      if (!from.length) return;
      if (inDraggedSubtree(from, i)) { applyDragShift(from, steps); return; }
      applyBookmarkChange(V6Core.bmMoveMany(bms, from, i, where, desiredDepth),
        from.length + ' 個書籤' + (where === 'child' ? '已成為子書籤'
          : desiredDepth != null ? '已移到第 ' + (desiredDepth + 1) + ' 層' : '順序已調整'));
    });
    box.appendChild(div);
  });
}

/* ---------- 文字擷取 / 搜尋 / 取代 ---------- */
async function pageText(pg) {
  if (pg.blank || pg.imageDataUrl) return { text: '', items: [] };
  const src = sources[pg.src];
  if (src.textCache.has(pg.srcIndex)) return src.textCache.get(pg.srcIndex);
  const page = await src.doc.getPage(pg.srcIndex + 1);
  const tc = await page.getTextContent();
  let text = '';
  const items = tc.items.map(it => {
    const start = text.length;
    text += it.str + ' ';
    let fontName = it.fontName || '';
    try { // 解析真實字型名（Calibri,Bold）供編輯保留粗斜體；未載入時保留內部名
      if (page.commonObjs && page.commonObjs.has(fontName)) {
        const f = page.commonObjs.get(fontName);
        if (f && f.name) fontName = f.name;
      }
    } catch (e) { /* ignore */ }
    return { str: it.str, start, end: start + it.str.length, transform: it.transform, width: it.width, height: it.height, fontName };
  });
  const data = { text, items };
  src.textCache.set(pg.srcIndex, data);
  const cacheCap = Math.max(1, (store.prefs && store.prefs.textCachePages) || 64);
  while (src.textCache.size > cacheCap)
    src.textCache.delete(src.textCache.keys().next().value);
  return data;
}
async function pageLines(pg) {
  const { items } = await pageText(pg);
  const rows = Core2.itemsToRows(items.map(it => ({ str: it.str, transform: it.transform, width: it.width })));
  return rows.map(r => r.join(' ')).join('\n');
}
function searchOpts() {
  return { caseSensitive: $('#search-case').checked, wholeWord: $('#search-word').checked, regex: $('#search-regex').checked };
}
let lastSearch = []; // {pageIdx, match, items}
async function doSearch() {
  const q = $('#search-input').value;
  const box = $('#search-results');
  box.innerHTML = '';
  lastSearch = [];
  if (!q.trim() || !pages.length) return;
  let hits = 0;
  for (let i = 0; i < pages.length && hits < 300; i++) {
    const pg = pages[i];
    if (pg.blank || pg.imageDataUrl) continue;
    if (i % 25 === 0) $('#search-status').textContent = '搜尋中…第 ' + (i + 1) + ' / ' + pages.length + ' 頁';
    const { text, items } = await pageText(pg);
    const matches = Core2.findMatches(text, q, searchOpts());
    if (matches.error) { $('#search-status').textContent = matches.error; return; }
    for (const m of matches) {
      if (hits >= 300) break;
      hits++;
      const matchItems = items.filter(it => it.end > m.index && it.start < m.index + m.length);
      lastSearch.push({ pageIdx: i, match: m, items: matchItems, text });
      const snippet = text.slice(Math.max(0, m.index - 25), m.index + m.length + 25).replace(/\s+/g, ' ');
      const div = document.createElement('div');
      div.className = 'search-hit';
      div.innerHTML = '<b>第 ' + (i + 1) + ' 頁</b>　';
      div.appendChild(document.createTextNode('…' + snippet + '…'));
      const hit = lastSearch[lastSearch.length - 1];
      div.addEventListener('click', async () => { await goPage(hit.pageIdx); highlightItems(hit.items); });
      box.appendChild(div);
    }
  }
  $('#search-status').textContent = hits ? ('找到 ' + hits + ' 處' + (hits >= 300 ? '（只顯示前 300 處）' : '')) : '找不到「' + q + '」';
}
function itemRect(it) {
  const h = it.height || Math.abs(it.transform[3]) || 10;
  return { x: it.transform[4], y: it.transform[5] - h * 0.2, w: it.width, h: h * 1.2 };
}
function highlightRects(rects, cls) {
  const layer = $('#search-layer');
  layer.innerHTML = '';
  lastHighlight = rects && rects.length ? { rects, cls, page: current } : null;
  (rects || []).forEach(r => {
    const c1 = pdfToView(r.x, r.y + r.h), c2 = pdfToView(r.x + r.w, r.y);
    const div = document.createElement('div');
    div.className = cls;
    div.style.left = Math.min(c1[0], c2[0]) + 'px';
    div.style.top = Math.min(c1[1], c2[1]) + 'px';
    div.style.width = Math.abs(c2[0] - c1[0]) + 'px';
    div.style.height = Math.max(4, Math.abs(c2[1] - c1[1])) + 'px';
    layer.appendChild(div);
  });
}
function highlightItems(items) {
  highlightRects(items.map(itemRect), 'search-box');
}
async function replaceMatches(all) {
  const q = $('#search-input').value;
  const replacement = $('#replace-input').value;
  if (!q.trim()) { status('請先輸入搜尋文字'); return; }
  if (!lastSearch.length) await doSearch();
  if (!lastSearch.length) { status('沒有可取代的結果'); return; }
  const targets = all ? lastSearch.slice() : [lastSearch[0]];
  pushHistory();
  let count = 0, colorFallbackCount = 0;
  /* #408 搜尋取代同理：原底色不動、取代文字用原文字顏色，
     底色透明不貼色塊；取不到原字色才用備援色並明說 */
  const bgCache = {};
  const sampleColors = async (pg, r) => {
    try {
      if (!(pg.srcIndex in bgCache))
        bgCache[pg.srcIndex] = await renderPageToCanvas(pg, 1);
      const { canvas, vs } = bgCache[pg.srcIndex];
      const ctx = canvas.getContext('2d'), H = canvas.height;
      const x0 = Math.max(0, Math.floor(r.x - (vs.ox || 0)));
      const x1 = Math.min(canvas.width - 1, Math.ceil(r.x + r.w - (vs.ox || 0)));
      const y0 = Math.max(0, Math.floor(H - (r.y + r.h - (vs.oy || 0))));
      const y1 = Math.min(H - 1, Math.ceil(H - (r.y - (vs.oy || 0))));
      if (x1 <= x0 || y1 <= y0) return null;
      const data = ctx.getImageData(x0, y0, x1 - x0 + 1, y1 - y0 + 1).data;
      const W = x1 - x0 + 1, samples = [];
      for (let yy = 0; yy <= y1 - y0; yy++)
        for (let xx = 0; xx < W; xx++) {
          const i = (yy * W + xx) * 4;
          samples.push([data[i], data[i + 1], data[i + 2]]);
        }
      return window.TranslateReplaceCore
        ? window.TranslateReplaceCore.pickTextAndBackgroundColors(samples)
        : null;
    } catch (e) { return null; }
  };
  for (const hit of targets) {
    const pg = pages[hit.pageIdx];
    if (!pg || !hit.items.length) continue;
    // 只蓋命中詞範圍（依字元比例估算），不蓋整句（QA S1-3）
    const it = hit.items[0];
    const r = itemRect(it);
    // 真取代：整行舊文字自內容串流移除，寫回取代後的整行（v5）
    const lineText = it.str || '';
    const relIdx = Math.max(0, hit.match.index - it.start);
    const newLine = lineText.slice(0, relIdx) + replacement + lineText.slice(relIdx + hit.match.length);
    const sampled = await sampleColors(pg, r);
    const coverColor = sampled ? sampled.backgroundColor : null;
    const origColor = sampled ? sampled.originalTextColor : null;
    if (!origColor) colorFallbackCount++;
    pg.anns.push({ id: uid++, type: 'cover', x: r.x - 1, y: r.y - 1,
      w: Math.max(r.w + 2, newLine.length * r.h * 0.55), h: r.h + 2,
      text: newLine, size: Math.max(8, r.h * 0.75),
      color: sampled ? sampled.textColor : '#000000',
      origColor, colorFallback: !origColor,
      bg: 'transparent', coverColor, preserveBackground: true,
      coverRects: [{ x: r.x - 0.5, y: r.y - 0.5, w: r.w + 1, h: r.h + 1 }],
      eraseRect: { x: r.x - 1, y: r.y - 1, w: r.w + 2, h: r.h + 2 } });
    count++;
  }
  if (all) {
    lastSearch = [];
    $('#search-results').innerHTML = '<p class="hint">已全部取代，請重新搜尋</p>';
    $('#search-status').textContent = '';
  } else {
    lastSearch.shift();
    const next = lastSearch[0];
    if (next) { await goPage(next.pageIdx); highlightItems(next.items); }
  }
  drawOverlay(); buildAnnotList();
  status('已取代 ' + count + ' 處（真取代：另存時舊字自檔案底層移除）' +
    (colorFallbackCount
      ? '；其中 ' + colorFallbackCount +
        ' 處取不到原文字顏色，已用可讀備援色' : '') +
    (all ? '' : '，剩 ' + lastSearch.length + ' 處'));
}

/* ---------- 表單面板 ---------- */
function allFieldDefs() {
  const defs = [];
  pages.forEach((pg, pi) => pg.anns.forEach(a => {
    if (a.type === 'formfield') defs.push({ ...a, page: pi, isNew: true });
  }));
  return defs;
}
/* #8 表單原地填寫：既有 AcroForm 欄位在頁面上產生對齊 widget 的輸入控件，
   與側欄表單面板共用 formValues，存檔走既有匯出路徑。僅選取工具時可互動，
   其他工具讓 overlay 接收拖曳。 */
function renderFormLayer() {
  const layer = $('#form-layer');
  if (!layer) return;
  layer.innerHTML = '';
  layer.style.pointerEvents = 'none'; // 控件個別開啟，避免空層擋住註解拖曳
  if (!pages.length) return;
  const pg = curPage();
  const src = sources[pg.src];
  if (!src || !src.fields) return;
  src.fields.forEach(f => {
    (f.widgets || []).forEach((w, wi) => {
      if (w.pageIndex !== pg.srcIndex) return;
      if (f.type === 'signature' || f.type === 'button') return;
      const [x1, y1] = pdfToView(w.x, w.y + w.h);
      const [x2, y2] = pdfToView(w.x + w.w, w.y);
      const left = Math.min(x1, x2), top = Math.min(y1, y2);
      const width = Math.max(14, Math.abs(x2 - x1)), height = Math.max(14, Math.abs(y2 - y1));
      let input;
      const curVal = formValues[pg.src] && f.name in formValues[pg.src]
        ? formValues[pg.src][f.name] : f.value;
      if (f.type === 'checkbox') {
        input = document.createElement('input');
        input.type = 'checkbox'; input.checked = !!curVal;
      } else if (f.type === 'radiogroup') {
        input = document.createElement('input');
        input.type = 'radio'; input.name = 'form-radio-' + pg.src + '-' + f.name;
        input.checked = curVal === (f.options || [])[wi];
      } else if ((f.type === 'dropdown' || f.type === 'optionlist') && f.options && f.options.length) {
        input = document.createElement('select');
        f.options.forEach(o => {
          const op = document.createElement('option');
          op.value = o; op.textContent = o; input.appendChild(op);
        });
        input.value = curVal || '';
      } else {
        input = document.createElement(f.multiline ? 'textarea' : 'input');
        if (!f.multiline) input.type = 'text';
        input.value = curVal || '';
        if (f.maxLength) input.maxLength = f.maxLength;
      }
      input.className = 'form-widget' +
        ((!store.prefs || store.prefs.highlightFields !== false) ? ' form-widget-hl' : '');
      input.style.pointerEvents = tool === 'select' ? 'auto' : 'none';
      input.dataset.field = f.name;
      input.title = f.name + (f.required ? '（必填）' : '');
      input.disabled = !!f.readOnly;
      input.style.left = left + 'px'; input.style.top = top + 'px';
      input.style.width = width + 'px'; input.style.height = height + 'px';
      input.style.fontSize = Math.max(10, Math.min(16, height * 0.62)) + 'px';
      ['pointerdown', 'mousedown', 'click', 'dblclick'].forEach(ev =>
        input.addEventListener(ev, e => e.stopPropagation()));
      input.addEventListener('change', () => {
        pushHistory();
        formValues[pg.src] = formValues[pg.src] || {};
        if (f.type === 'checkbox') formValues[pg.src][f.name] = input.checked;
        else if (f.type === 'radiogroup') formValues[pg.src][f.name] = (f.options || [])[wi];
        else formValues[pg.src][f.name] = input.value;
        buildFormPanel();
        status('表單欄位「' + f.name + '」已填寫，存檔時寫入');
      });
      layer.appendChild(input);
    });
  });
}
function buildFormPanel() {
  const box = $('#side-form');
  box.innerHTML = '';
  let total = 0;
  const addRow = (name, type, options, getVal, setVal, suffix) => {
    total++;
    const row = document.createElement('div');
    row.className = 'form-row';
    const label = document.createElement('label');
    label.textContent = name + (suffix || '');
    row.appendChild(label);
    let input;
    if (type === 'checkbox') {
      input = document.createElement('input');
      input.type = 'checkbox'; input.checked = !!getVal();
      input.addEventListener('change', () => { pushHistory(); setVal(input.checked); status('表單已修改，另存新檔時寫入'); });
    } else if (type === 'signature') {
      input = document.createElement('span'); input.className = 'hint';
      input.textContent = '簽名欄位（另存後以簽章功能簽署）';
    } else if ((type === 'dropdown' || type === 'optionlist' || type === 'listbox' || type === 'radiogroup') && options && options.length) {
      input = document.createElement('select');
      options.forEach(o => {
        const op = document.createElement('option');
        op.value = o; op.textContent = o;
        input.appendChild(op);
      });
      input.value = getVal() || '';
      input.addEventListener('change', () => { pushHistory(); setVal(input.value); status('表單已修改，另存新檔時寫入'); });
    } else {
      input = document.createElement('input');
      input.type = 'text'; input.value = getVal() || ''; input.placeholder = '在這裡填寫';
      input.addEventListener('change', () => { pushHistory(); setVal(input.value); status('表單已修改，另存新檔時寫入'); });
    }
    row.appendChild(input);
    box.appendChild(row);
  };
  sources.forEach((src, srcIdx) => {
    src.fields.forEach(f => {
      addRow(f.name, f.type, f.options,
        () => formValues[srcIdx] && formValues[srcIdx][f.name],
        v => { formValues[srcIdx] = formValues[srcIdx] || {}; formValues[srcIdx][f.name] = v; },
        sources.length > 1 ? '（' + src.name + '）' : '');
    });
  });
  const seen = new Set();
  allFieldDefs().forEach(d => {
    if (seen.has(d.name)) return;
    seen.add(d.name);
    addRow(d.name, d.fieldType === 'text' ? 'textfield' : d.fieldType, d.options,
      () => extras.newFieldValues[d.name] != null ? extras.newFieldValues[d.name] : d.defaultValue,
      v => {
        if (d.format && window.V7Core) v = window.V7Core.applyFormat(d.format, v);
        extras.newFieldValues[d.name] = v;
        /* v7 即時計算：重算所有有公式的新建欄位 */
        if (window.V7Core) {
          const vals = {};
          allFieldDefs().forEach(x => { vals[x.name] = extras.newFieldValues[x.name] != null ? extras.newFieldValues[x.name] : x.defaultValue; });
          let changed = false;
          allFieldDefs().forEach(x => {
            if (x.calcExpr) {
              const r = window.V7Core.evalCalc(x.calcExpr, vals);
              if (r != null && String(extras.newFieldValues[x.name]) !== String(r)) {
                extras.newFieldValues[x.name] = r; changed = true;
              }
            }
          });
          if (changed) buildFormPanel();
        }
      },
      '（新建欄位・第 ' + (d.page + 1) + ' 頁）');
  });
  if (!total) box.innerHTML = '<p class="hint pad">這份文件沒有表單欄位。可用「表單」分頁建立欄位，或「自動辨識表單」。</p>';
}

/* ---------- 註解清單 ---------- */
const ANN_LABEL = { text: '文字框', typewriter: '打字機', cover: '覆蓋改字', highlight: '螢光筆（拖曳選字標記）', underline: '底線（拖曳選字標記）', strikethrough: '刪除線（拖曳選字標記）',
  underline: '底線', strikethrough: '刪除線', note: '便利貼', callout: '標註', stamp: '圖章',
  rect: '矩形', ellipse: '橢圓', line: '直線', arrow: '箭頭', polygon: '多邊形', polyline: '折線',
  cloud: '雲朵', freehand: '手繪', image: '圖片', signature: '簽名', link: '連結', formfield: '表單欄位',
  placeholder: '簽名提示框', table: '表格', measure: '測量', redact: '遮蔽標記', attachment: '附件註解', barcode: '條碼/QR', proof: '校對標記', freehighlight: '自由螢光' };
function buildAnnotList() {
  const box = $('#annot-list');
  if (!box) return;
  box.innerHTML = '';
  let total = 0;
  pages.forEach((pg, pi) => {
    pg.anns.forEach(a => {
      total++;
      const div = document.createElement('div');
      div.className = 'annot-item';
      div.innerHTML = '<b>第 ' + (pi + 1) + ' 頁・' + (ANN_LABEL[a.type] || a.type) + '</b> ';
      div.appendChild(document.createTextNode((a.text || a.name || a.url || '').slice(0, 40)));
      const del = document.createElement('button');
      del.textContent = '刪除'; del.style.float = 'right';
      del.addEventListener('click', e => {
        e.stopPropagation(); pushHistory();
        pg.anns = pg.anns.filter(x => x.id !== a.id);
        if (a.type === 'table' && a._restoredRect)
          pg.anns.push({ id: uid++, type: 'cover', text: '', size: 12,
            color: '#000000', bg: '#ffffff',
            x: a._restoredRect.x - 1, y: a._restoredRect.y - 1,
            w: a._restoredRect.w + 2, h: a._restoredRect.h + 2 });
        buildAnnotList(); drawOverlay();
      });
      div.appendChild(del);
      div.addEventListener('click', async () => { await goPage(pi); selectedId = a.id; drawOverlay(); updateProps(); });
      box.appendChild(div);
    });
  });
  if (!total) box.innerHTML = '<p class="hint pad">尚無註解。</p>';
}

/* ---------- 屬性面板 ---------- */
function selectedAnn() {
  if (!pages.length || selectedId == null) return null;
  /* #411 編輯文字進行中的草稿 ann（原文/新增/覆蓋尚無既有 ann）：
     屬性面板顯示草稿，改動同步回編輯器，commit 才真寫入。 */
  const teEd = window.TextEdit && window.TextEdit.editor;
  if (teEd && teEd.draftAnn && teEd.draftAnn.id === selectedId)
    return teEd.draftAnn;
  for (const pg of pages) {
    const found = (pg.anns || []).find(a => a.id === selectedId);
    if (found) return found;
  }
  return null;
}

/* #406 右側屬性面板（比照參考影片）：選既有線條/圓形即在右側即時改
   填充色彩、不透明度、邊框色彩、邊框寬度、位置尺寸；隨選即時預覽，
   取消選取不回復，存檔真改寫內容串流。左側內容編輯器同步同一份值。 */
function updateVectorProps() {
  const panel = $('#props');
  if (!selectedVector || selectedVector.pageIdx !== current) return false;
  const pg = pages[selectedVector.pageIdx], sh = selectedVector.shape;
  if (!pg || !sh) return false;
  const edit = vectorEditOf(pg, sh.index);
  const paint = edit.paint || sh.paint;
  const b = vectorBBox(sh, edit);
  panel.hidden = false;
  const badge = document.querySelector('.props-badge');
  if (badge) badge.textContent = selectedVectors.length > 1
    ? '已多選 ' + selectedVectors.length + ' 個線條／箭頭（主要 #' + (sh.index + 1) + '）'
    : '既有向量線條／形狀 #' + (sh.index + 1);
  const sec = t => '<div class="props-sec">' + t + '</div>';
  const prow = (label, inner) =>
    '<div class="row"><label>' + label + '</label><div class="props-ctl">' + inner + '</div></div>';
  const two = (x, y) => '<div class="props-two">' + x + y + '</div>';
  const lw = edit.lineWidth != null ? edit.lineWidth : (sh.lineWidth || 1);
  const op = Math.round((edit.opacity != null ? edit.opacity
    : (sh.opacity != null ? sh.opacity : 1)) * 100);
  $('#props-body').innerHTML =
    sec('型態') +
    prow('填充', '<div class="props-two props-fill">' +
      '<label class="props-chk"><input id="vprop-fill-on" type="checkbox" ' +
      (paint !== 'stroke' ? 'checked' : '') + '>填滿</label>' +
      '<input id="vprop-fill" type="color" value="' +
      (edit.fill || rgbArrHex(sh.fill)) + '" title="填充色彩"></div>') +
    prow('不透明度', two(
      '<input id="vprop-opacity" type="range" min="10" max="100" value="' + op + '">',
      '<input id="vprop-opacity-num" type="number" min="10" max="100" value="' + op + '" title="不透明度 %">')) +
    prow('邊框色彩', '<input id="vprop-stroke" type="color" value="' +
      (edit.stroke || rgbArrHex(sh.stroke)) + '">') +
    prow('邊框寬度', two(
      '<input id="vprop-lw-range" type="range" min="0.25" max="20" step="0.25" value="' + lw + '">',
      '<input id="vprop-lw" type="number" min="0.1" max="60" step="0.25" value="' +
      Math.round(lw * 100) / 100 + '" title="邊框寬度 pt">')) +
    sec('位置與尺寸') +
    prow('位置 X / Y', two(
      '<input id="vprop-geo-x" type="number" step="1" value="' + Math.round(b.x) + '">',
      '<input id="vprop-geo-y" type="number" step="1" value="' + Math.round(b.y) + '">')) +
    prow('寬 / 高', two(
      '<input id="vprop-geo-w" type="number" step="1" min="1" value="' + Math.round(b.w) + '">',
      '<input id="vprop-geo-h" type="number" step="1" min="1" value="' + Math.round(b.h) + '">')) +
    '<p class="hint">拖端點改形狀、拖中點或線身移動；改色/寬度即時生效，' +
    'Shift/Ctrl 點選可多選線條與箭頭一起拖移；取消選取不回復，存檔真改寫，Ctrl+Z 可復原。</p>' +
    '<div class="props-foot"><button id="vprop-clear">取消編輯</button>' +
    '<button id="vprop-delete">刪除</button></div>';
  let pushed = false;
  const syncLeft = () => {
    const cur = vectorEditOf(pg, sh.index);
    const set = (sel, v) => { const el = $(sel); if (el) el.value = v; };
    set('#v8-sh-stroke', cur.stroke || rgbArrHex(sh.stroke));
    set('#v8-sh-fill', cur.fill || rgbArrHex(sh.fill));
    set('#v8-sh-lw', cur.lineWidth != null ? cur.lineWidth : (sh.lineWidth || 1));
    set('#v8-sh-dx', cur.dx || 0); set('#v8-sh-dy', cur.dy || 0);
  };
  const apply = (e) => {
    if (!pushed) { pushHistory(); pushed = true; }
    const cur = vectorEditOf(pg, sh.index);
    const patch = {};
    const id = e && e.target && e.target.id;
    if (id === 'vprop-fill-on' || id === 'vprop-fill') {
      const on = $('#vprop-fill-on').checked;
      patch.fill = $('#vprop-fill').value;
      patch.paint = on ? (paint === 'fill' ? 'fill' : 'fillStroke') : 'stroke';
      if (id === 'vprop-fill' && !on) { $('#vprop-fill-on').checked = true; patch.paint = 'fillStroke'; }
    } else if (id === 'vprop-stroke') patch.stroke = $('#vprop-stroke').value;
    else if (id === 'vprop-lw' || id === 'vprop-lw-range') {
      const src = id === 'vprop-lw-range' ? $('#vprop-lw-range') : $('#vprop-lw');
      patch.lineWidth = Math.max(0.1, Math.min(60, parseFloat(src.value) || lw));
      $('#vprop-lw').value = patch.lineWidth;
      $('#vprop-lw-range').value = patch.lineWidth;
    } else if (id === 'vprop-opacity' || id === 'vprop-opacity-num') {
      const src = id === 'vprop-opacity' ? $('#vprop-opacity') : $('#vprop-opacity-num');
      const v = Math.max(10, Math.min(100, parseInt(src.value, 10) || 100));
      patch.opacity = v / 100;
      $('#vprop-opacity').value = v; $('#vprop-opacity-num').value = v;
    } else if (/^vprop-geo-/.test(id || '')) {
      const bb = vectorBBox(sh, cur);
      const nx = parseFloat($('#vprop-geo-x').value), ny = parseFloat($('#vprop-geo-y').value);
      const nw = Math.max(1, parseFloat($('#vprop-geo-w').value) || bb.w);
      const nh = Math.max(1, parseFloat($('#vprop-geo-h').value) || bb.h);
      const kx = bb.w > 0.1 ? nw / bb.w : 1, ky = bb.h > 0.1 ? nh / bb.h : 1;
      if (cur.points) {
        patch.points = cur.points.map(q => [
          (isFinite(nx) ? nx : bb.x) + (q[0] + (cur.dx || 0) - bb.x) * kx - (cur.dx || 0),
          (isFinite(ny) ? ny : bb.y) + (q[1] + (cur.dy || 0) - bb.y) * ky - (cur.dy || 0)]);
      } else {
        patch.scaleX = (cur.scaleX != null ? cur.scaleX : 1) * kx;
        patch.scaleY = (cur.scaleY != null ? cur.scaleY : 1) * ky;
        /* vectorBBox x = bbox.x + dx（縮放以 bbox 原點為軸，左緣不動），
           故位置修正只需 dx += nx - bb.x。 */
        patch.dx = (cur.dx || 0) + ((isFinite(nx) ? nx : bb.x) - bb.x);
        patch.dy = (cur.dy || 0) + ((isFinite(ny) ? ny : bb.y) - bb.y);
      }
    } else return;
    const styleKeys = ['stroke', 'fill', 'paint', 'lineWidth', 'opacity'];
    if (selectedVectors.length > 1 && Object.keys(patch).every(k => styleKeys.includes(k))) {
      selectedVectors.forEach(x => applyVectorEdit(x.pageIdx, x.shape, patch));
    } else applyVectorEdit(selectedVector.pageIdx, sh, patch);
    drawOverlay(); syncLeft();
    status('向量線條 #' + (sh.index + 1) + ' 已即時更新（原處無殘留），存檔時真改寫');
  };
  $('#props-body').querySelectorAll('input').forEach(el => {
    el.addEventListener('input', apply);
    el.addEventListener('change', apply);
  });
  $('#vprop-delete').addEventListener('click', deleteSelected);
  $('#vprop-clear').addEventListener('click', () => {
    pushHistory();
    pg.vectorEdits = (pg.vectorEdits || []).filter(x => x.index !== sh.index);
    markDirty(); drawOverlay(); updateProps();
    status('已取消向量形狀 ' + (sh.index + 1) + ' 的編輯');
  });
  return true;
}
function updateProps() {
  const panel = $('#props');
  const a = selectedAnn();
  if (a && a.type === 'table' && window.TableUI && window.TableUI.renderProps) {
    panel.hidden = false;
    window.TableUI.renderProps(a);
    return;
  }
  if (!a) { if (updateVectorProps()) return; panel.hidden = true; return; }
  panel.hidden = false;
  const body = $('#props-body');
  const isField = a.type === 'formfield';
  // 屬性依類型顯示：不相關的不出現（出現卻沒作用=空包）
  const TEXT_TYPES = ['text','typewriter','textblock','cover','callout','note','stamp','placeholder','proof'];
  const isText = TEXT_TYPES.includes(a.type);
  const hasColor = !['image','signature','imageedit','attachment','redact','link','formfield'].includes(a.type);
  const hasOpacity = !['redact','link','formfield','attachment'].includes(a.type);
  const hasLw = isText || ['rect','ellipse','polygon','cloud','line','arrow','freehand','freehighlight','underline','strikethrough','measure'].includes(a.type);
  const hasSize = isText || isField;
  const bb0 = a.type === 'callout' ? { x: a.x, y: a.y, w: a.w, h: a.h } : annBBox(a); // 標註以文字框為準，不含引線
  /* #102 屬性面板重新設計（wang 確認設計圖後實作）：6 類分區
     文字區塊／形狀線條箭頭／圖片／便籤標註／表單欄位／螢光底線，
     標籤欄固定 76px 不擠壓不直排、控制項 minmax(0,1fr) 不裁切、
     數字兩欄並排、隨選即時生效無套用按鈕、面板最小寬 300px。
     所有控制項 id 與舊版相同，即時生效邏輯不變。 */
  const sec = t => '<div class="props-sec">' + t + '</div>';
  const prow = (label, inner) =>
    '<div class="row"><label>' + label + '</label><div class="props-ctl">' + inner + '</div></div>';
  const two = (x, y) => '<div class="props-two">' + x + y + '</div>';
  const chk = (id, label, on) =>
    '<label class="props-chk"><input id="' + id + '" type="checkbox" ' +
    (on ? 'checked' : '') + '>' + label + '</label>';
  const CATS = [
    [['text','typewriter','textblock','cover','stamp','placeholder','proof'], '文字區塊'],
    [['rect','ellipse','polygon','polyline','cloud','line','arrow','freehand','measure'], '形狀／線條／箭頭'],
    [['image','signature','imageedit'], '圖片'],
    [['note','callout'], '便籤／標註'],
    [['formfield'], '表單欄位'],
    [['highlight','underline','strikethrough','freehighlight'], '螢光／底線'],
  ];
  const cat = (CATS.find(([types]) => types.includes(a.type)) || [null, ANN_LABEL[a.type] || a.type])[1];
  const badge = document.querySelector('.props-badge');
  if (badge) badge.textContent = cat +
    (cat !== (ANN_LABEL[a.type] || a.type) ? '（' + (ANN_LABEL[a.type] || a.type) + '）' : '') +
    (isField ? '・' + (a.fieldType || 'text') : '');
  const geoRows = prow('位置 X / Y', two(
      '<input id="prop-geo-x" type="number" step="1" value="' + Math.round(bb0.x) + '" title="左下角 X（pt）">',
      '<input id="prop-geo-y" type="number" step="1" value="' + Math.round(bb0.y) + '" title="左下角 Y（pt）">')) +
    (a.type === 'attachment' ? '' : prow('寬 / 高', two(
      '<input id="prop-geo-w" type="number" step="1" min="1" value="' + Math.round(bb0.w) + '" title="寬（pt）">',
      '<input id="prop-geo-h" type="number" step="1" min="1" value="' + Math.round(bb0.h) + '" title="高（pt）">')));
  const contentRows =
    (a.text != null || ['text', 'typewriter', 'note', 'callout', 'cover', 'stamp', 'placeholder'].includes(a.type)
      ? prow('文字', '<textarea id="prop-text" rows="3">' + esc(a.text || '') + '</textarea>') : '') +
    (a.type === 'link'
      ? prow('網址', '<input id="prop-url" type="text" value="' + escapeAttr(a.url || '') + '">') +
        prow('或跳到頁碼', '<input id="prop-targetpage" type="number" min="1" value="' + ((a.targetPage || 0) + 1) + '" title="改此欄會清除網址，改為頁面連結">')
      : '') +
    (a.type === 'attachment'
      ? prow('附件檔名', '<span class="props-val">' + esc(a.fileName || a.text || '') + '</span>') : '') +
    (a.type === 'redact'
      ? '<p class="hint">遮蔽標記：用「保護 → 套用遮蔽」永久移除內容</p>' : '') +
    (a.type === 'barcode'
      ? prow('條碼格式', '<select id="prop-bc-format">' +
          [['qr','QR Code'],['code128','Code 128'],['ean13','EAN-13'],['ean8','EAN-8'],
           ['upca','UPC-A'],['code39','Code 39'],['itf','ITF (2 of 5)']]
            .map(([v,t]) => '<option value="' + v + '"' + ((a.format || 'qr') === v ? ' selected' : '') + '>' + t + '</option>').join('') +
          '</select>') +
        prow('顯示文字', chk('prop-bc-show', '顯示', a.showText !== false)) : '') +
    (a.type === 'measure' && a.points && a.points.length > 2
      ? prow('封閉區域', chk('prop-measure-closed', '封閉', a.closed)) : '');
  const fieldRows = !isField ? '' :
    prow('名稱', '<input id="prop-fname" type="text" value="' + escapeAttr(a.name) + '">') +
    prow('類型', '<span class="props-val">' + esc(a.fieldType || 'text') + '</span>') +
    prow('預設值', '<input id="prop-fdef" type="text" value="' + escapeAttr(a.defaultValue || '') + '">') +
    (a.fieldType === 'dropdown' ? prow('選項', '<input id="prop-fopts" type="text" value="' + escapeAttr((a.options || []).join(',')) + '" title="逗號分隔">') : '') +
    (a.fieldType === 'radiogroup' ? prow('選項值', '<input id="prop-foption" type="text" value="' + escapeAttr(a.option || '') + '">') : '') +
    prow('選項', '<div class="props-checks">' + chk('prop-freq', '必填', a.required) +
      chk('prop-fro', '唯讀', a.readOnly) + '</div>') +
    prow('計算公式', '<input id="prop-fcalc" type="text" placeholder="如 SUM(金額,稅額)" value="' + escapeAttr(a.calcExpr || '') + '">') +
    prow('驗證範圍', '<input id="prop-fval" type="text" placeholder="如 0-100 或 regex:^09\\d{8}$" value="' + escapeAttr(a.validateExpr || '') + '">') +
    prow('格式', '<select id="prop-fformat">' +
      [['none','無'],['number','數字（千分位）'],['currency','金額 NT$'],['percent','百分比'],['date','日期'],['phone','手機']].map(([v,t]) => '<option value="' + v + '"' + ((a.format || 'none') === v ? ' selected' : '') + '>' + t + '</option>').join('') + '</select>') +
    prow('提示文字', '<input id="prop-ftooltip" type="text" value="' + escapeAttr(a.tooltip || '') + '">') +
    prow('邊框 / 底色', two('<input id="prop-fborder" type="color" value="' + (a.borderColor || '#666666') + '" title="邊框色">',
      '<input id="prop-fbg" type="color" value="' + (a.bgColor || '#ffffff') + '" title="底色">')) +
    (a.fieldType === 'text'
      ? prow('進階', '<div class="props-checks">' + chk('prop-fpassword', '密碼欄位', a.password) +
          chk('prop-fcomb', '梳狀欄位', a.comb) + '</div>') +
        prow('最大字數', '<input id="prop-fmaxlen" type="number" min="0" value="' + (a.maxLength || 0) + '">') : '');
  const appearanceRows =
    (hasColor ? prow('顏色', '<input id="prop-color" type="color" value="' + (a.color || '#d32f2f') + '"' + (a.type === 'callout' ? ' title="箭頭、引線與圖框共用同一個顏色"' : '') + '>') : '') +
    (hasOpacity ? prow('不透明度', two(
        '<input id="prop-opacity" type="range" min="10" max="100" value="' + Math.round((a.opacity == null ? 1 : a.opacity) * 100) + '">',
        '<input id="prop-opacity-num" type="number" min="10" max="100" value="' + Math.round((a.opacity == null ? 1 : a.opacity) * 100) + '" title="不透明度 %">')) +
      prow('混色模式', '<select id="prop-blend">' +
        (window.V9Core ? window.V9Core.BLEND_MODES : [['Normal','正常']]).map(([v,t]) => '<option value="' + v + '"' + ((a.blendMode || 'Normal') === v ? ' selected' : '') + '>' + t + '（' + v + '）</option>').join('') + '</select>') : '');
  const lineRows =
    (hasLw ? prow(isText ? '邊框線寬' : '線寬', two(
        '<input id="prop-lw-range" type="range" min="0.5" max="40" step="0.5" value="' + (a.lineWidth || 2) + '">',
        '<input id="prop-lw" type="number" min="0.5" max="60" step="0.5" value="' + (a.lineWidth || 2) + '" title="線寬數值（可自訂）">')) : '') +
    (['rect','ellipse','polygon','polyline','cloud','line','arrow','freehand'].includes(a.type)
      ? prow('線型', chk('prop-dashed', '虛線', a.dashed)) : '') +
    (['rect', 'ellipse', 'polygon', 'cloud', 'arrow'].includes(a.type)
      ? prow('填滿', '<div class="props-two props-fill">' + chk('prop-fill-on', '填滿', a.fill) +
          '<input id="prop-fill-color" type="color" value="' + (a.fill || '#ffee58') + '" title="填滿色"></div>') +
        prow('填滿透明', two(
          '<input id="prop-fill-opacity" type="range" min="0" max="100" value="' + Math.round((a.fillOpacity == null ? 0.5 : a.fillOpacity) * 100) + '">',
          '<input id="prop-fill-opacity-num" type="number" min="0" max="100" value="' + Math.round((a.fillOpacity == null ? 0.5 : a.fillOpacity) * 100) + '" title="填滿不透明度 %（可自訂）">'))
      : '');
  const arrowRows =
    (['arrow', 'callout'].includes(a.type)
      ? prow(a.type === 'arrow' ? '終點箭頭' : '箭頭樣式',
          '<select id="prop-arrow-style" title="箭頭樣式（隨選即時生效）">' +
          window.CalloutCore.ARROW_STYLES
            .map(st => '<option value="' + st.value + '"' +
              (window.CalloutCore.normalizeArrowStyle(a.arrowStyle,
                a.type === 'callout' ? 'solid' : 'open') === st.value
                ? ' selected' : '') + '>' + st.label + '</option>').join('') +
          '</select>') +
        prow('箭頭大小', two(
          '<input id="prop-arrow-size" type="range" min="0.4" max="3" step="0.1" value="' + window.CalloutCore.clampArrowSize(a.arrowSize) + '" title="箭頭大小（隨選即時生效）">',
          '<input id="prop-arrow-size-num" type="number" min="0.4" max="3" step="0.1" value="' + window.CalloutCore.clampArrowSize(a.arrowSize) + '" title="箭頭大小倍率">')) +
        (a.type === 'callout'
          ? prow('引線線型', '<select id="prop-leader-style" title="引線線型（隨選即時生效）">' +
              window.CalloutCore.LEADER_STYLES
                .map(st => '<option value="' + st.value + '"' +
                  (window.CalloutCore.normalizeLeaderStyle(a.leaderStyle) === st.value
                    ? ' selected' : '') + '>' + st.label + '</option>').join('') +
              '</select>') +
            prow('引線形狀', '<select id="prop-leader-shape" title="直線或折線（隨選即時生效）">' +
              window.CalloutCore.LEADER_SHAPES.map(st => '<option value="' + st.value + '"' +
                (window.CalloutCore.normalizeLeaderShape(a.leaderShape) === st.value ? ' selected' : '') +
                '>' + st.label + '</option>').join('') + '</select>')
          : '')
      : '') +
    (a.type === 'callout'
      ? prow('標註樣式', '<select id="prop-callout-style">' +
          window.CalloutCore.STYLES.map(st => '<option value="' + st.name + '"' +
            ((a.styleName || '紅色') === st.name ? ' selected' : '') + '>' + st.name + '</option>').join('') +
          '</select>')
      : '');
  const textRows = !isText && !hasSize ? '' :
    (isText ? prow('字型', '<select id="prop-font" title="Windows 內建字型，畫面即時套用；存檔時以內建繁中字型嵌入，選非預設字型存檔前會提醒替代">' +
        (window.V8Core ? window.V8Core.fontOptions(
            window.FontDetect ? window.FontDetect.available() : null)
          : [['jhenghei', '微軟正黑體']])
          .map(([v, t]) => '<option value="' + escapeAttr(v) + '"' +
            ((window.V8Core ? window.V8Core.normalizeFontId(a.fontFamily) : 'jhenghei') === v
              ? ' selected' : '') + '>' + t + '</option>').join('') +
        '</select>') +
      (['callout','note','placeholder'].includes(a.type)
        ? prow('文字色', '<input id="prop-textcolor" type="color" value="' +
            (/^#[0-9a-f]{6}$/i.test(a.textColor || (a.richText && a.richText.color) || '') ? (a.textColor || a.richText.color) : '#333333') + '">') : '')
      : '') +
    (hasSize ? prow('字級 / 行距', two(
        '<input id="prop-size" type="number" min="6" max="96" value="' + (a.size || a.fontSize || 14) + '" title="字級">',
        '<input id="prop-ls" type="number" step="0.1" min="1" max="3" value="' + (a.lineSpacing || a.lineHeight || 1.35) + '" title="行距">')) +
      prow('樣式', '<div class="props-checks">' + chk('prop-bold', '粗體', a.bold) +
        (isText ? chk('prop-italic', '斜體', a.italic) + chk('prop-underline', '底線', a.underline) : '') +
        '</div>') +
      prow('對齊', '<select id="prop-align">' +
        ['left', 'center', 'right'].map(v => '<option value="' + v + '"' + (a.align === v ? ' selected' : '') + '>' + ({ left: '靠左', center: '置中', right: '靠右' })[v] + '</option>').join('') +
      '</select>') : '') +
    (isText ? prow('背景', '<div class="props-two props-bgrow">' +
        '<input id="prop-bg" type="color" value="' + (/^#[0-9a-f]{6}$/i.test(a.bg || '') ? a.bg : '#fff59d') + '">' +
        '<button id="prop-bg-clear" title="透明背景（無背景色）">' +
        (a.bg === 'transparent' ? '目前：透明' : '透明背景') + '</button></div>') +
      prow('邊框', '<div class="props-two props-fill">' + chk('prop-border-on', '邊框',
          (/^[#][0-9a-f]{6}$/i.test(a.borderColor || '') ||
            (['callout','note','stamp','placeholder'].includes(a.type) && a.borderColor !== 'none'))) +
        (a.type === 'callout'
          ? '<span class="hint">與箭頭同色</span>'
          : '<input id="prop-border-color" type="color" value="' +
            (/^#[0-9a-f]{6}$/i.test(a.borderColor || '') ? a.borderColor
              : a.type === 'note' ? '#d9b310'
              : /^#[0-9a-f]{6}$/i.test(a.color || '') ? a.color : '#333333') + '" title="邊框色">') + '</div>')
      : '');
  const imageRows = !['image','signature','imageedit'].includes(a.type) &&
      !(a.type === 'stamp' && a.dataUrl) ? '' :
    (a.dataUrl ? prow('預覽', '<span class="props-preview"><img alt="" src="' + a.dataUrl + '">' +
        '<span class="hint">' + Math.round(bb0.w) + ' × ' + Math.round(bb0.h) + ' pt</span></span>') : '') +
    prow('旋轉', two(
      '<input id="prop-rotation" type="number" step="5" value="' + (a.rotation || 0) + '" title="旋轉角度">',
      '<button id="prop-flip" title="水平翻轉">水平翻轉</button>'));
  const S = (title, rows) => rows ? sec(title) + rows : '';
  let sections;
  if (cat === '文字區塊')
    sections = S('內容', contentRows + textRows) + S('外觀', appearanceRows + lineRows);
  else if (cat === '形狀／線條／箭頭')
    sections = S('線條', lineRows) + S('箭頭', arrowRows) +
      S('內容', contentRows) + S('外觀', appearanceRows);
  else if (cat === '圖片')
    sections = S('圖片', imageRows + appearanceRows) + S('內容', contentRows + textRows);
  else if (cat === '便籤／標註')
    sections = S('內容', contentRows + textRows) +
      S(a.type === 'callout' ? '引線（標註）' : '引線', arrowRows) +
      S('外觀', appearanceRows + lineRows);
  else if (cat === '表單欄位')
    sections = S('欄位', fieldRows + textRows);
  else if (cat === '螢光／底線')
    sections = S('標記', appearanceRows + lineRows);
  else
    sections = S('內容', contentRows + fieldRows + textRows + imageRows) +
      S('外觀', appearanceRows + lineRows + arrowRows);
  body.innerHTML = sections + S('位置與尺寸', geoRows) +
    '<div class="props-foot"><span class="hint">隨選即時生效，不用按套用</span>' +
    '<button id="prop-delete">刪除</button></div>';
  if (window.FontDetect) window.FontDetect.markOptions($('#prop-font'));
  if ($('#prop-callout-style')) {
    $('#prop-callout-style').addEventListener('change', e => {
      const st = window.CalloutCore.styleByName(e.target.value);
      pushHistory();
      a.styleName = st.name; a.color = st.color; if (a.borderColor !== 'none') a.borderColor = st.color; a.fill = st.fill;
      a.cloud = st.cloud; a.dashed = st.dashed; a.shape = st.shape; a.borderStyle = st.borderStyle; a.lineWidthMul = st.lineWidthMul; a.textColor = st.textColor;
      drawOverlay(); updateProps();
      status('標註樣式已套用：' + st.name);
    });
  }
  let propHistoryPushed = false;
  const applyPropsNow = (e) => {
    if (!propHistoryPushed) { pushHistory(); propHistoryPushed = true; }
    if (e && e.target && e.target.id === 'prop-bg') a._bgTouched = true;
    if ($('#prop-text')) a.text = $('#prop-text').value;
    if ($('#prop-url')) a.url = $('#prop-url').value.trim();
    if ($('#prop-color')) a.color = $('#prop-color').value;
    if ($('#prop-opacity')) a.opacity = Math.max(10, Math.min(100,
      parseInt((e && e.target && e.target.id === 'prop-opacity-num'
        ? $('#prop-opacity-num') : $('#prop-opacity')).value, 10) || 100)) / 100;
    if ($('#prop-lw')) a.lineWidth = Math.max(0.5, Math.min(60, parseFloat(
      (e && e.target && e.target.id === 'prop-lw-range'
        ? $('#prop-lw-range') : $('#prop-lw')).value) || 2));
    if ($('#prop-border-on')) a.borderColor = !$('#prop-border-on').checked ? 'none'
      : a.type === 'callout' ? (a.color || '#d32f2f') // #341 圖框跟箭頭同色
      : $('#prop-border-color').value;
    if ($('#prop-italic')) a.italic = $('#prop-italic').checked;
    if ($('#prop-underline')) a.underline = $('#prop-underline').checked;
    if ($('#prop-fill-on')) {
      a.fill = $('#prop-fill-on').checked ? $('#prop-fill-color').value : null;
      a.fillOpacity = Math.max(0, Math.min(100,
        parseInt((e && e.target && e.target.id === 'prop-fill-opacity'
          ? $('#prop-fill-opacity') : $('#prop-fill-opacity-num')).value, 10) || 0)) / 100;
    }
    if ($('#prop-arrow-style')) { a.arrowStyle = $('#prop-arrow-style').value;
      calloutArrowStyle = a.arrowStyle; }
    if ($('#prop-arrow-size-num')) {
      const src = (e && e.target && e.target.id === 'prop-arrow-size')
        ? $('#prop-arrow-size') : $('#prop-arrow-size-num');
      a.arrowSize = window.CalloutCore.clampArrowSize(src.value);
      calloutArrowSize = a.arrowSize;
      $('#prop-arrow-size').value = a.arrowSize;
      $('#prop-arrow-size-num').value = a.arrowSize;
    }
    if ($('#prop-leader-style')) { a.leaderStyle = $('#prop-leader-style').value;
      calloutLeaderStyle = a.leaderStyle; }
    if ($('#prop-leader-shape')) { a.leaderShape = $('#prop-leader-shape').value;
      calloutLeaderShape = a.leaderShape; }
    if ($('#prop-dashed')) a.dashed = $('#prop-dashed').checked;
    if ($('#prop-font')) a.fontFamily = $('#prop-font').value;
    if (e && e.target && e.target.id === 'prop-textcolor') a.textColor = e.target.value;
    if (e && e.target && e.target.id === 'prop-rotation')
      a.rotation = ((parseFloat(e.target.value) || 0) % 360 + 360) % 360;
    if (e && e.target && e.target.id === 'prop-targetpage') {
      a.targetPage = Math.max(0, Math.min(pages.length - 1,
        (parseInt(e.target.value, 10) || 1) - 1));
      a.url = ''; if ($('#prop-url')) $('#prop-url').value = '';
    }
    if ($('#prop-measure-closed')) a.closed = $('#prop-measure-closed').checked;
    if (a.type === 'barcode' && $('#prop-bc-format')) {
      a.showText = $('#prop-bc-show').checked;
      try {
        const enc = window.BarcodeCore.encode($('#prop-bc-format').value, a.text || '');
        a.format = $('#prop-bc-format').value;
        a.modules = enc.kind === 'linear' ? enc.modules : undefined;
      } catch (err) { status('條碼內容不合法：' + errText(err)); }
    }
    if (e && e.target && /^prop-geo-/.test(e.target.id)) {
      // #92 位置/尺寸數值：以 bbox 為準平移/縮放點位與框
      const bb = a.type === 'callout' ? { x: a.x, y: a.y, w: a.w, h: a.h } : annBBox(a);
      const nx = parseFloat($('#prop-geo-x').value), ny = parseFloat($('#prop-geo-y').value);
      const nw = Math.max(1, parseFloat(($('#prop-geo-w') || {}).value) || bb.w);
      const nh = Math.max(1, parseFloat(($('#prop-geo-h') || {}).value) || bb.h);
      const sx = bb.w ? nw / bb.w : 1, sy = bb.h ? nh / bb.h : 1;
      const mapX = v => (isFinite(nx) ? nx : bb.x) + (v - bb.x) * sx;
      const mapY = v => (isFinite(ny) ? ny : bb.y) + (v - bb.y) * sy;
      if (a.points) a.points = a.points.map(q => [mapX(q[0]), mapY(q[1])]);
      if (a.rects) a.rects = a.rects.map(r => ({ x: mapX(r.x), y: mapY(r.y),
        w: r.w * sx, h: r.h * sy }));
      if (a.x != null && !(a.points && !['callout','cloud'].includes(a.type))) a.x = mapX(a.x);
      if (a.type === 'text' || a.type === 'typewriter') {
        if (isFinite(ny)) a.yTop = ny + bb.h * sy;
        if (a.w) a.w = nw;
      } else {
        if (a.y != null && !(a.points && !['callout','cloud'].includes(a.type))) a.y = mapY(a.y);
        if (a.w != null) a.w = a.w * sx;
        if (a.h != null) a.h = a.h * sy;
      }
      if (a.eraseRect) a.eraseRect = { x: mapX(a.eraseRect.x), y: mapY(a.eraseRect.y),
        w: a.eraseRect.w * sx, h: a.eraseRect.h * sy };
      if (a.type === 'table' && window.TableCore) {
        a.cols = a.cols.map(v => Math.max(8, v * sx));
        a.rows = a.rows.map(v => Math.max(8, v * sy));
        window.TableCore.syncSize(a);
      }
    }
    if ($('#prop-blend')) a.blendMode = $('#prop-blend').value;
    if ($('#prop-size')) { a.size = parseFloat($('#prop-size').value) || 14;
      if (isField) a.fontSize = a.size; }
    if ($('#prop-bold')) a.bold = $('#prop-bold').checked;
    if ($('#prop-align')) a.align = $('#prop-align').value;
    if ($('#prop-ls')) { // lineSpacing 與 lineHeight 同步（textblock 用後者，舊版只寫前者=行距空包）
      a.lineSpacing = parseFloat($('#prop-ls').value) || 1.35;
      a.lineHeight = a.lineSpacing;
    }
    if (a.type === 'note') { a.richText = Object.assign({}, a.richText,
      { bold: !!a.bold, italic: !!a.italic, size: a.size || 12,
        color: a.textColor || (a.richText && a.richText.color) || '#333333' }); }
    if (a._bgTouched && $('#prop-bg')) { a.bg = $('#prop-bg').value;
      if (a.type === 'callout') a.fill = a.bg;
      if (['rect','ellipse','polygon','cloud','arrow'].includes(a.type)) {
        a.fill = a.bg; if ($('#prop-fill-on')) $('#prop-fill-on').checked = true;
        if ($('#prop-fill-color')) $('#prop-fill-color').value = a.bg;
      } }
    if (isField) {
      a.name = $('#prop-fname').value.trim() || a.name;
      a.defaultValue = $('#prop-fdef').value;
      if ($('#prop-fopts')) a.options = $('#prop-fopts').value.split(/[,，]/).map(s => s.trim()).filter(Boolean);
      if ($('#prop-foption')) a.option = $('#prop-foption').value;
      a.required = $('#prop-freq').checked;
      a.readOnly = $('#prop-fro').checked;
      a.calcExpr = $('#prop-fcalc').value.trim();
      a.calc = window.V7Core ? window.V7Core.calcScript(a.calcExpr) : calcToJs(a.calcExpr);
      a.validateExpr = $('#prop-fval').value.trim();
      a.validate = window.V7Core ? window.V7Core.validateScript(a.validateExpr) : validateToJs(a.validateExpr);
      a.format = $('#prop-fformat').value;
      a.tooltip = $('#prop-ftooltip').value;
      a.borderColor = $('#prop-fborder').value;
      a.bgColor = $('#prop-fbg').value;
      if ($('#prop-fpassword')) a.password = $('#prop-fpassword').checked;
      if ($('#prop-fcomb')) a.comb = $('#prop-fcomb').checked;
      if ($('#prop-fmaxlen')) a.maxLength = parseInt($('#prop-fmaxlen').value, 10) || 0;
      buildFormPanel();
    }
    drawOverlay(); buildAnnotList();
    if (viewMode !== 'single') renderSecondPage();
    /* 編輯進行中：面板改動即時同步回原地編輯器（樣式/文字/位置） */
    const teEd2 = window.TextEdit && window.TextEdit.editor;
    if (teEd2 && teEd2.draftAnn && teEd2.draftAnn.id === a.id &&
        teEd2.syncFromDraft) teEd2.syncFromDraft(e);
  };
  if ($('#prop-bg')) $('#prop-bg').addEventListener('input', () => { a._bgTouched = true; });
  body.querySelectorAll('input,select,textarea').forEach(el => {
    el.addEventListener('input', applyPropsNow);
    el.addEventListener('change', applyPropsNow);
  });
  const syncPair = (rangeId, numId) => {
    const r = $(rangeId), n = $(numId);
    if (!r || !n) return;
    r.addEventListener('input', () => { n.value = r.value; });
    n.addEventListener('input', () => { r.value = n.value; });
  };
  syncPair('#prop-opacity', '#prop-opacity-num');
  syncPair('#prop-lw-range', '#prop-lw');
  syncPair('#prop-fill-opacity', '#prop-fill-opacity-num');
  if ($('#prop-bg')) $('#prop-bg').addEventListener('input', () => { a._bgTouched = true; });
  if ($('#prop-bg-clear')) $('#prop-bg-clear').addEventListener('click', () => { pushHistory(); a.bg = 'transparent'; if (a.type === 'callout') a.fill = null; a._bgTouched = false; drawOverlay(); if (viewMode !== 'single') renderSecondPage();
    const teEd3 = window.TextEdit && window.TextEdit.editor;
    if (teEd3 && teEd3.draftAnn && teEd3.draftAnn.id === a.id && teEd3.syncFromDraft)
      teEd3.syncFromDraft({ target: { id: 'prop-bg-clear' } });
    updateProps(); });
  if ($('#prop-flip')) $('#prop-flip').addEventListener('click', () => {
    pushHistory();
    const b = annBBox(a), cx = b.x + b.w / 2;
    if (a.points) a.points = a.points.map(p => [2 * cx - p[0], p[1]]);
    else if (a.rects) a.rects = a.rects.map(r => ({ ...r, x: 2 * cx - r.x - r.w }));
    else a.flipH = !a.flipH;
    drawOverlay(); if (viewMode !== 'single') renderSecondPage();
    status('已水平翻轉');
  });
  $('#prop-delete').addEventListener('click', async () => {
    const teEd4 = window.TextEdit && window.TextEdit.editor;
    if (teEd4 && teEd4.draftAnn && teEd4.draftAnn.id === a.id) {
      if (store.prefs && store.prefs.confirmDelete) {
        const okDel = await showModal('刪除註解', '<p>確定刪除選取的註解？</p>');
        if (!okDel) return;
      }
      window.TextEdit.deleteEditing();
      return;
    }
    deleteSelected();
  });
}
function calcToJs(expr) {
  if (!expr) return '';
  const sum = expr.match(/^SUM\((.+)\)$/i);
  if (sum) {
    const fields = sum[1].split(/[,，]/).map(s => s.trim()).filter(Boolean);
    return 'event.value = ' + fields.map(f => '(Number(this.getField("' + f + '").value)||0)').join(' + ') + ';';
  }
  // 簡單四則運算：欄位名以 [名稱] 表示
  const js = expr.replace(/\[([^\]]+)\]/g, '(Number(this.getField("$1").value)||0)');
  if (/^[0-9+\-*/().\s]+$/.test(js.replace(/\(Number\(this\.getField\("[^"]*"\)\.value\)\|\|0\)/g, '0'))) {
    return 'event.value = ' + js + ';';
  }
  return '';
}
function validateToJs(expr) {
  const m = String(expr || '').match(/^(-?[\d.]+)\s*-\s*(-?[\d.]+)$/);
  if (!m) return '';
  return 'if(event.value!==""&&(Number(event.value)<' + m[1] + '||Number(event.value)>' + m[2] + ')){app.alert("數值必須在 ' + m[1] + ' 到 ' + m[2] + ' 之間");event.rc=false;}';
}

/* ---------- 對話框 / 進度 ---------- */
let modalQueue = Promise.resolve();
let modalOpen = false;
/* 第 4 參數可為 onShow 函數（視窗顯示後綁事件，#156）或 opts 物件
   { wide, resizable:{storageKey,minW,minH,defaultW,defaultH}, onShow }（#159）。 */
function showModal(title, bodyHTML, okText, optsOrOnShow) {
  const opts = typeof optsOrOnShow === 'function' ? { onShow: optsOrOnShow } : optsOrOnShow;
  if (!modalOpen) {
    modalOpen = true;
    const p = showModalNow(title, bodyHTML, okText, opts);
    modalQueue = p.then(() => { modalOpen = false; }, () => { modalOpen = false; });
    return p;
  }
  const run = () => { modalOpen = true; return showModalNow(title, bodyHTML, okText, opts); };
  const p = modalQueue.then(run, run);
  modalQueue = p.then(() => { modalOpen = false; }, () => { modalOpen = false; });
  return p;
}
function showModalNow(title, bodyHTML, okText, opts) {
  return new Promise(resolve => {
    const modal = $('#modal');
    let cleanupResize = null;
    if (opts && opts.wide) modal.classList.add('modal-wide');
    if (opts && opts.resizable)
      /* #401：onResize 在 opts 最外層，必須跟著傳進拉伸機制，
         否則拖曳拉伸從不重畫預覽。 */
      cleanupResize = setupModalResize(modal,
        Object.assign({}, opts.resizable,
          { onResize: opts.onResize || opts.resizable.onResize }));
    $('#modal-title').textContent = title;
    modal.querySelectorAll('.modal-win-btn').forEach(b => b.remove());
    modal.classList.remove('modal-maximized');
    if (opts && opts.windowControls) {
      const mk = (cls, label, title2, fn) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'modal-win-btn ' + cls;
        b.textContent = label; b.title = title2; b.setAttribute('aria-label', title2);
        b.onclick = e => { e.stopPropagation(); fn(b); };
        modal.appendChild(b); return b;
      };
      mk('modal-win-max', '⧉', '還原／最大化', b => {
        const max = modal.classList.toggle('modal-maximized');
        b.textContent = max ? '🗗' : '⧉';
        if (opts.onResize) requestAnimationFrame(() => opts.onResize());
      });
      mk('modal-win-close', '✕', '關閉', () => $('#modal-cancel').click());
    }
    $('#modal-body').innerHTML = bodyHTML;
    $('#modal-ok').textContent = okText || '確定';
    $('#modal-back').hidden = false;
    const first = $('#modal-body textarea, #modal-body input');
    if (first) setTimeout(() => first.focus(), 30);
    const done = val => {
      $('#modal-back').hidden = true;
      $('#modal-ok').onclick = null;
      $('#modal-cancel').onclick = null;
      if (cleanupResize) cleanupResize();
      if (opts && opts.wide) modal.classList.remove('modal-wide');
      resolve(val);
    };
    $('#modal-ok').onclick = () => done(true);
    $('#modal-cancel').onclick = () => done(false);
    const escH = e => {
      if (e.key === 'Escape' && !$('#modal-back').hidden) {
        e.stopPropagation(); document.removeEventListener('keydown', escH, true); done(false);
      }
    };
    document.addEventListener('keydown', escH, true);
    const origDone = done;
    $('#modal-ok').onclick = () => { document.removeEventListener('keydown', escH, true); origDone(true); };
    $('#modal-cancel').onclick = () => { document.removeEventListener('keydown', escH, true); origDone(false); };
    if (opts && opts.onShow) opts.onShow();
  });
}
async function textModal(title, placeholder, preset) {
  const ok = await showModal(title, '<textarea id="modal-text" placeholder="' + escapeAttr(placeholder) + '">' + esc(preset || '') + '</textarea>');
  if (!ok) return null;
  const v = $('#modal-text').value;
  return v.trim() ? v : null;
}
async function rangeModal(title, hint) {
  const ok = await showModal(title,
    '<div class="row"><label>頁面範圍</label><input id="range-input" type="text" value="1-' + pages.length + '"></div>' +
    '<p class="hint">格式：1-3,5,8-（共 ' + pages.length + ' 頁）' + (hint ? '<br>' + hint : '') + '</p>');
  if (!ok) return null;
  const idx = Core2.parsePageRange($('#range-input').value, pages.length);
  return idx.length ? idx : null;
}
/* #238 第二期：匯出對話框 AI 辨識勾選 + 視覺模型呼叫。
   勾選才送圖給目前模型；模型不是視覺/未啟動/回覆驗證失敗，
   一律退回幾何版面辨識並在狀態列明說，不變空包彈。 */
async function aiConvertRangeModal(title, hint) {
  const ok = await showModal(title,
    '<div class="row"><label>頁面範圍</label><input id="range-input" type="text" value="1-' + pages.length + '"></div>' +
    '<div class="row"><label>AI 辨識</label><input id="ai-convert-use" type="checkbox" checked>' +
    '<span class="hint">文字型 PDF 先由程式照座標抽文字表格，AI 只補樣式不改文字欄位；圖片型 PDF 才用視覺模型辨識，沒有視覺模型時會先警告</span></div>' +
    '<div class="row"><label>快速模式</label><input id="ai-convert-fast" type="checkbox">' +
    '<span class="hint">跳過成品比對修正（較快）；不勾選時 AI 會把成品預覽與原頁比對修正 2 輪</span></div>' +
    '<p class="hint">格式：1-3,5,8-（共 ' + pages.length + ' 頁）' + (hint ? '<br>' + hint : '') + '</p>');
  if (!ok) return null;
  const idx = Core2.parsePageRange($('#range-input').value, pages.length);
  return idx.length ? { idx, useAi: $('#ai-convert-use').checked, fast: $('#ai-convert-fast').checked } : null;
}

/* #238 表格還原第4步：依規格畫成品預覽圖，供視覺模型與原頁比對 */
function renderSpecPreview(structure) {
  const W = 1000, cv = document.createElement('canvas');
  cv.width = W; cv.height = 1400;
  const g = cv.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, 1400);
  g.fillStyle = '#000'; g.strokeStyle = '#999';
  let y = 30;
  const text = (t, x, yy, size, bold, align, color) => {
    g.font = (bold ? 'bold ' : '') + size + 'px sans-serif';
    g.fillStyle = color ? '#' + color : '#000';
    g.textAlign = align || 'left';
    g.fillText(String(t || '').slice(0, 80), x, yy);
    g.textAlign = 'left';
  };
  for (const b of (structure && structure.blocks) || []) {
    if (y > 1340) break;
    if (b.kind !== 'table') {
      const size = Math.min(28, Math.max(12, (b.style && b.style.size) || 14));
      if (b.style && b.style.fill) {
        g.fillStyle = '#' + b.style.fill; g.fillRect(20, y - size, W - 40, size + 12);
      }
      text(b.text, (b.style && b.style.align) === 'center' ? W / 2 : 24, y, size,
        b.style && b.style.bold, b.style && b.style.align, b.style && b.style.color);
      y += size + 16;
      continue;
    }
    const widths = (b.colWidths && b.colWidths.length ? b.colWidths : [1]);
    const sum = widths.reduce((a, v) => a + v, 0) || 1;
    const colX = [20];
    widths.forEach(w => colX.push(colX[colX.length - 1] + (W - 40) * w / sum));
    for (const row of b.rows || []) {
      if (y > 1340) break;
      const rh = 26;
      (row || []).forEach((cell, ci) => {
        if (!cell || cell.covered || ci >= widths.length) return;
        const span = Math.min(cell.colSpan || 1, widths.length - ci);
        const x0 = colX[ci], x1 = colX[ci + span];
        const st = cell.style || {};
        if (st.fill) { g.fillStyle = '#' + st.fill; g.fillRect(x0, y, x1 - x0, rh); }
        if (b.borders !== 'none') g.strokeRect(x0, y, x1 - x0, rh);
        const tx = st.align === 'right' ? x1 - 4 : st.align === 'center' ? (x0 + x1) / 2 : x0 + 4;
        text(String(cell.text || '').split('\n')[0], tx, y + 18,
          Math.min(16, Math.max(10, st.size || 12)), st.bold, st.align, st.color);
      });
      y += rh;
    }
    y += 14;
  }
  return cv.toDataURL('image/jpeg', 0.85);
}
async function aiConvertVision(kind, pg, opts) {
  opts = opts || {};
  const Llm = window.LlmCore, C = window.AiConvertCore;
  if (!Llm || !C || !window.api || !window.api.llmChat)
    return { parsed: null, vision: false, reason: 'no-core', note: 'AI 核心未載入' };
  const cfg = Llm.normalizeConfig(store.prefs || {});
  const invalid = Llm.validateConfig(cfg);
  if (invalid) return { parsed: null, vision: false, reason: 'not-ready',
    note: 'AI 未就緒（' + invalid + '）' };
  const modelName = cfg.engine === 'api' ? cfg.apiModel
    : cfg.engine === 'llama' ? cfg.llamaModel : cfg.ollamaModel;
  /* llama 不只看名字：已選/已載入 mmproj 就算視覺（#347 Muse-Glimmer） */
  if (window.V10UI && window.V10UI.visionCapability) {
    const cap = await window.V10UI.visionCapability(cfg);
    if (!cap.ok)
      return { parsed: null, vision: false, reason: 'not-vision',
        note: cap.note || '目前模型不是視覺模型' };
  } else if (!Llm.isVisionModelName(modelName))
    return { parsed: null, vision: false, reason: 'not-vision',
      note: '目前模型不是視覺模型' };
  const isDoc = kind === 'doc' || kind === 'sheet';
  try {
    const vs = pageViewSize(pg);
    /* 文件表格要看清小字與框線：解析度與輸出 token 都加大，
       避免密集報價表 JSON 被截斷（#238 1:1 還原） */
    const scale = Math.min((isDoc ? 220 : 200) / 72,
      (isDoc ? 1792 : 1280) / Math.max(1, vs.w));
    const { canvas } = await renderPageToCanvas(pg, scale);
    const img = canvas.toDataURL('image/jpeg', 0.88);
    const askRaw = async (prompt, images, schema) => {
      const messages = Llm.attachImages(
        [{ role: 'user', content: prompt }], images || [img], cfg.engine);
      const r = await window.api.llmChat({
        id: 'ai-convert-' + Date.now(),
        config: {
          llmEngine: cfg.engine, llmApiBaseUrl: cfg.apiBaseUrl,
          llmApiKey: cfg.apiKey, llmApiModel: cfg.apiModel,
          llmOllamaUrl: cfg.ollamaUrl, llmOllamaModel: cfg.ollamaModel,
          llmLlamaUrl: cfg.llamaUrl, llmLlamaModel: cfg.llamaModel,
          llmStream: false, llmReasoningEffort: 'none',
          llmMaxTokens: isDoc ? 8192 : 4096,
          llmJsonSchema: schema || null
        },
        messages
      });
      return r && r.text;
    };
    const ask = async (prompt) =>
      C.parseAiStructure(await askRaw(prompt, [img],
        isDoc ? C.docJsonSchema() : null), kind);
    let parsed = await ask(C.aiPrompt(kind));
    /* 第3步：固定規格格式不合自動重試（最多再 2 次） */
    for (let attempt = 0; !parsed && isDoc && attempt < 2; attempt++) {
      status('AI 回覆不是合法 JSON，重新辨識一次…');
      parsed = await ask(C.aiPrompt(kind) + C.AI_RETRY_SUFFIX);
    }
    /* 第4步：成品預覽與原頁並排比對修正 2 輪；快速模式跳過。
       文字型修正不得改文字（allowText 由呼叫端依有無文字層給） */
    let compareNote = '';
    if (parsed && isDoc && !opts.fast) {
      for (let round = 0; round < 2; round++) {
        status('成品比對修正中（第 ' + (round + 1) + ' 輪）…');
        const preview = renderSpecPreview(parsed);
        const fixes = C.parseCompareFixes(
          await askRaw(C.comparePrompt(), [img, preview], null));
        if (!fixes || fixes.done || !fixes.fixes.length) break;
        const applied = C.applyCompareFixes(parsed, fixes,
          { allowText: !!opts.allowText });
        if (!applied.applied) break;
        compareNote = '，比對修正 ' + applied.applied;
      }
    }
    if (!parsed) return { parsed: null, vision: true, reason: 'parse-fail',
      note: 'AI 回覆無法驗證' };
    const repairs = (parsed.repairs || []).length;
    return { parsed, vision: true,
      note: 'AI 辨識完成' + (repairs ? '（自動修復 ' + repairs + ' 處）' : '') + compareNote,
      imgW: canvas.width, imgH: canvas.height, vs };
  } catch (e) {
    return { parsed: null, vision: true, reason: 'error', note: 'AI 辨識失敗' };
  }
}
/* #238 無視覺模型警告閘門：圖片型頁面（無文字層）表格重建需視覺
   模型；OCR 退路欄位/樣式不可靠，不靜默產糟糕檔。使用者明選
   OCR 才匯出，且檔案內標警告；取消則不產檔，先啟動視覺模型。 */
const OCR_FALLBACK_WARNING = '警告：本頁為圖片型 PDF，未用視覺模型辨識，' +
  '以下為 OCR 退路結果，表格欄位與樣式可能錯誤。請啟動視覺模型後重新匯出以 1:1 還原。';
async function ocrFallbackGate(pageNos) {
  return showModal('需要視覺模型',
    '<p>第 ' + pageNos.join('、') + ' 頁沒有文字層（圖片型 PDF），' +
    '表格版面重建需要視覺模型，目前沒有可用的視覺辨識結果。</p>' +
    '<p class="hint">建議先在模型管理啟動視覺模型，勾選 AI 辨識再匯出。' +
    '若仍用 OCR 退路，欄位、合併與樣式可能錯誤，檔案開頭會標警告。</p>',
    '仍用 OCR 退路匯出');
}
/* #238 圖片型 PDF（無文字層，如網路報價單範例）Excel 退路：
   AI 視覺不可用時自動 OCR 取字座標，不再靜默匯出空白工作表。 */
async function ocrWordsForExport(pg) {
  if (pg.ocrWords && pg.ocrWords.length) {
    const vs0 = pageViewSize(pg);
    return pg.ocrWords.map(w => ({ str: w.text, x: w.x, conf: w.confidence,
      y: vs0.baseH - w.y - w.h, w: w.w, h: w.h, size: Math.max(9, w.h * 0.85) }));
  }
  if (!window.api || !window.api.ocrRecognize) return [];
  const renderScale = Math.max(72, Math.min(600,
    (store.prefs && store.prefs.ocrDpi) || 300)) / 72;
  const { canvas, vs } = await renderPageToCanvas(pg, renderScale);
  if (window.api.ocrStart)
    await window.api.ocrStart((store.prefs && store.prefs.ocrLang) || 'chi_tra+eng');
  const result = await window.api.ocrRecognize(canvas.toDataURL('image/png'));
  const words = (result.words || []).filter(w => w.text && w.text.trim());
  pg.ocrWords = words.map(w => ({
    text: w.text, confidence: w.confidence,
    x: w.bbox.x0 / renderScale, y: vs.baseH - w.bbox.y1 / renderScale,
    w: (w.bbox.x1 - w.bbox.x0) / renderScale,
    h: (w.bbox.y1 - w.bbox.y0) / renderScale
  }));
  return words.map(w => ({ str: w.text, conf: w.confidence, x: w.bbox.x0 / renderScale,
    y: w.bbox.y0 / renderScale, w: (w.bbox.x1 - w.bbox.x0) / renderScale,
    h: (w.bbox.y1 - w.bbox.y0) / renderScale,
    size: Math.max(9, (w.bbox.y1 - w.bbox.y0) / renderScale * 0.85) }));
}
let progressCancelled = false;
function showProgress(title) {
  progressCancelled = false;
  $('#progress-title').textContent = title;
  $('#progress-fill').style.width = '0%';
  $('#progress-msg').textContent = '';
  $('#progress-back').hidden = false;
}
function setProgress(pct, msg) {
  $('#progress-fill').style.width = Math.round(pct * 100) + '%';
  if (msg) $('#progress-msg').textContent = msg;
}
function hideProgress() { $('#progress-back').hidden = true; }

/* ---------- 滑鼠工具 ---------- */
let drag = null;
let polyPoints = null; // polygon/polyline/measure 累積點
const POLY_TOOLS = ['polygon', 'polyline', 'measureDist', 'measurePerim',
  'measureArea', 'measureAngle', 'measureRadius'];
function overlayPos(e) {
  const r = $('#overlay').getBoundingClientRect();
  return [e.clientX - r.left, e.clientY - r.top];
}
function addAnn(ann, pageIdx, opts) {
  if (!opts || !opts.noHistory) pushHistory(); // #55 整批執行只 push 一次
  ann.id = uid++;
  if (ann.author == null && (store.prefs.annotAuthor || store.prefs.author)) ann.author = store.prefs.annotAuthor || store.prefs.author;
  const pg = pageIdx == null ? curPage() : pages[pageIdx];
  pg.anns.push(ann);
  selectedId = ann.id;
  drawOverlay(); buildAnnotList(); updateProps();
  scheduleThumbRefresh(pageIdx == null ? current : pageIdx);
  if (ann.type === 'formfield') buildFormPanel();
  if (pageIdx != null && pageIdx !== current) renderSecondPage();
  return ann;
}
/* 貼上/放置圖片後現地選取：切到選取工具並立刻顯示八個調整大小控制點
   （共用 ux.js 的控制點機制）。不切工具時控制點不顯示，使用者會以為
   貼上的圖片無法調整大小（截圖 d93a72b4）。 */
function selectPlacedImage(ann) {
  if (!ann) return ann;
  selectedId = ann.id;
  multiSel.clear(); multiSel.add(ann.id);
  setTool('select');
  drawOverlay(); updateProps();
  if (window.UxLayer && window.UxLayer.drawHandles) window.UxLayer.drawHandles();
  return ann;
}
function annPageIndex(id) {
  return pages.findIndex(pg => (pg.anns || []).some(a => a.id === id));
}
function hitTest(px, py) {
  const anns = curPage().anns;
  for (let i = anns.length - 1; i >= 0; i--) {
    const b = annBBox(anns[i]);
    if (px >= b.x - 3 && px <= b.x + b.w + 3 && py >= b.y - 3 && py <= b.y + b.h + 3) return anns[i];
  }
  return null;
}
function rectFromDrag(p0, p1) {
  return { x: Math.min(p0[0], p1[0]), y: Math.min(p0[1], p1[1]),
    w: Math.abs(p1[0] - p0[0]), h: Math.abs(p1[1] - p0[1]) };
}
function stampText() {
  const sel = $('#opt-stamp').value;
  if (sel.startsWith('custom:')) {
    const cs = (store.stamps || [])[parseInt(sel.slice(7), 10)];
    if (cs) {
      if (cs.dataUrl) return { dataUrl: cs.dataUrl, w: 150, h: 56 };
      return { text: fillPlaceholders(cs.text), size: cs.size || 16,
        color: '#c62828', shape: 'rect', borderStyle: 'double', w: 150, h: 56 };
    }
  }
  const st = window.StampCore ? window.StampCore.byId(sel) : null;
  if (st) {
    let text = fillPlaceholders(st.text);
    if (st.id === '__dyn__' && !(store.prefs && store.prefs.author))
      text = '已審閱\n' + fillPlaceholders('{日期}');
    return { text, size: st.size, color: st.color, shape: st.shape,
      borderStyle: st.border, w: st.w, h: st.h, stampId: st.id };
  }
  return { text: sel, size: 20, color: '#c62828', shape: 'rect',
    borderStyle: 'double', w: 150, h: 56 };
}
function stampAnnFields(st, px, py, opacity) {
  const w = st.w || 150, h = st.h || 56;
  return { type: 'stamp', text: st.text || '', dataUrl: st.dataUrl,
    x: px - w / 2, y: py - h / 2, w, h, size: st.size || 18,
    color: st.color || '#c62828', borderColor: st.color || '#c62828',
    shape: st.shape || 'rect', borderStyle: st.borderStyle || 'double',
    stampId: st.stampId || '', opacity };
}
function fillPlaceholders(text) {
  const d = new Date();
  return String(text || '')
    .replace(/\{日期\}/g, window.V8Core.formatStampDate((store.prefs && store.prefs.stampDateFormat) || 'YYYY-MM-DD', d))
    .replace(/\{單位\}/g, (store.prefs && store.prefs.organization) || '')
    .replace(/\{時間\}/g, String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'))
    .replace(/\{姓名\}/g, store.prefs.author || '');
}


/* ---------- 流動選取文字（v3.1 重做，比照參考編輯器） ----------
   把 pdfjs text items 組成閱讀順序的「行」，每行有逐字座標；
   拖曳時以起訖「字元位置」流動選取，跨行正確、高亮貼合文字。 */
const textLinesCache = new WeakMap();
const charMeasureCtx = document.createElement('canvas').getContext('2d');
function itemChars(it) {
  const chars = Array.from(it.str);
  if (!chars.length) return [];
  charMeasureCtx.font = '100px "Microsoft JhengHei","Noto Sans TC",sans-serif';
  const raw = chars.map(ch => Math.max(1, charMeasureCtx.measureText(ch).width));
  const total = raw.reduce((a, b) => a + b, 0) || 1;
  const x0 = it.transform[4];
  let acc = 0;
  return chars.map((ch, i) => {
    const w = it.width * raw[i] / total;
    const c = { ch, x0: x0 + acc, x1: x0 + acc + w };
    acc += w;
    return c;
  });
}
function orderLinesXYCut(lines) {
  if (lines.length <= 1) return lines;
  // 找垂直空白溝（雙欄）：沒有任何行跨過的 x 區間
  const minX = Math.min(...lines.map(l => l.x0));
  const maxX = Math.max(...lines.map(l => l.x1));
  const intervals = lines.map(l => [l.x0, l.x1]).sort((a, b) => a[0] - b[0]);
  let best = null, covered = intervals[0][1];
  for (let i = 1; i < intervals.length; i++) {
    const [a, b] = intervals[i];
    if (a > covered && a - covered >= 16) {
      const split = (covered + a) / 2;
      const left = lines.filter(l => l.x1 <= split);
      const right = lines.filter(l => l.x0 >= split);
      if (left.length >= 2 && right.length >= 2 && left.length + right.length === lines.length) {
        const score = (a - covered) - Math.abs(split - (minX + maxX) / 2) * 0.2;
        if (!best || score > best.score) best = { split, left, right, score };
      }
    }
    covered = Math.max(covered, b);
  }
  if (best) return orderLinesXYCut(best.left).concat(orderLinesXYCut(best.right));
  return lines.slice().sort((a, b) => (b.baseline - a.baseline) || (a.x0 - b.x0));
}
function buildTextLines(items) {
  const usable = items.filter(it => it.str && it.width > 0);
  const sorted = usable.slice().sort((a, b) =>
    (b.transform[5] - a.transform[5]) || (a.transform[4] - b.transform[4]));
  const lines = [];
  for (const it of sorted) {
    const baseline = it.transform[5];
    const h = it.height || Math.abs(it.transform[3]) || 10;
    const x0 = it.transform[4], x1 = x0 + it.width;
    let line = lines.find(l =>
      Math.abs(l.baseline - baseline) <= Math.max(2, 0.45 * Math.min(l.h, h)) &&
      // 同基線但水平距離太遠（表格欄/雙欄）分開成段，避免整列黏住
      !(x0 - l.x1 > 90 || l.x0 - x1 > 90));
    if (!line) {
      line = { baseline, h, x0, x1, items: [] };
      lines.push(line);
    }
    line.items.push(it);
    line.h = Math.max(line.h, h);
    line.x0 = Math.min(line.x0, x0);
    line.x1 = Math.max(line.x1, x1);
  }
  for (const line of lines) {
    line.items.sort((a, b) => a.transform[4] - b.transform[4]);
    line.chars = [];
    let prevEnd = null, prevCh = '';
    for (const it of line.items) {
      const cs = itemChars(it);
      if (prevEnd != null && cs.length) {
        const gap = cs[0].x0 - prevEnd;
        const cjk = /[\u2e80-\u9fff\uff00-\uffef]/;
        // 間距夠大才補空格；中文與中文之間不亂加
        if (gap > line.h * 0.3 && prevCh !== ' ' && cs[0].ch !== ' ' &&
            !(cjk.test(prevCh) && cjk.test(cs[0].ch))) {
          line.chars.push({ ch: ' ', x0: prevEnd, x1: cs[0].x0 });
        }
      }
      line.chars.push(...cs);
      if (cs.length) { prevEnd = cs[cs.length - 1].x1; prevCh = cs[cs.length - 1].ch; }
    }
    line.text = line.chars.map(c => c.ch).join('');
    delete line.items;
  }
  const ordered = orderLinesXYCut(lines.filter(l => l.chars.length));
  ordered.forEach((l, i) => { l.index = i; });
  return ordered;
}
async function getTextLines(pg) {
  if (textLinesCache.has(pg)) return textLinesCache.get(pg);
  const { items } = await pageText(pg);
  const lines = buildTextLines(items);
  textLinesCache.set(pg, lines);
  return lines;
}
function caretFromPoint(lines, px, py) {
  if (!lines.length) return null;
  let best = null, bestScore = Infinity;
  for (const line of lines) {
    const top = line.baseline + line.h * 0.85;
    const bottom = line.baseline - line.h * 0.35;
    const dy = py > top ? py - top : (py < bottom ? bottom - py : 0);
    const dx = px < line.x0 ? line.x0 - px : (px > line.x1 ? px - line.x1 : 0);
    const score = dy * 4 + dx * 0.15;
    if (score < bestScore) { bestScore = score; best = line; }
  }
  let idx = best.chars.length;
  for (let i = 0; i < best.chars.length; i++) {
    if (px < (best.chars[i].x0 + best.chars[i].x1) / 2) { idx = i; break; }
  }
  return { line: best.index, char: idx };
}
function selectionFromCarets(lines, a, b, pageIdx) {
  if (!a || !b) return null;
  let [s, e] = (a.line < b.line || (a.line === b.line && a.char <= b.char)) ? [a, b] : [b, a];
  if (s.line === e.line && s.char === e.char) return null;
  const parts = [], rects = [];
  for (let li = s.line; li <= e.line; li++) {
    const line = lines[li];
    if (!line) continue;
    const from = li === s.line ? s.char : 0;
    const to = li === e.line ? e.char : line.chars.length;
    if (to <= from) { if (li > s.line && li < e.line) parts.push(''); continue; }
    parts.push(line.chars.slice(from, to).map(c => c.ch).join('').replace(/\s+$/, ''));
    rects.push({
      x: line.chars[from].x0,
      y: line.baseline - line.h * 0.28,
      w: line.chars[to - 1].x1 - line.chars[from].x0,
      h: line.h * 1.3
    });
  }
  const text = parts.join('\n');
  if (!text.trim()) return null;
  return { text, rects, page: pageIdx, start: s, end: e };
}
/* 跨頁選取（連續/雙頁連續拖曳跨頁）：文字依閱讀順序串接，
   page/rects 保留第一頁（舊消費者相容），pageRects 逐頁高亮/標記用。 */
async function selectionAcrossPages(startIdx, anchor, endIdx, endCaret) {
  if (!anchor || !endCaret || !pages[startIdx] || !pages[endIdx]) return null;
  if (startIdx === endIdx) {
    const lines = await getTextLines(pages[startIdx]).catch(() => []);
    return selectionFromCarets(lines, anchor, endCaret, startIdx);
  }
  const lo = Math.min(startIdx, endIdx), hi = Math.max(startIdx, endIdx);
  const loCaret = startIdx === lo ? anchor : endCaret;
  const hiCaret = startIdx === lo ? endCaret : anchor;
  const segs = [];
  for (let pi = lo; pi <= hi; pi++) {
    const pg = pages[pi];
    if (!pg || pg.blank || pg.imageDataUrl) continue;
    const lines = await getTextLines(pg).catch(() => []);
    if (!lines.length) continue;
    const last = lines[lines.length - 1];
    const from = pi === lo ? loCaret : { line: 0, char: 0 };
    const to = pi === hi ? hiCaret : { line: last.index, char: last.chars.length };
    const seg = selectionFromCarets(lines, from, to, pi);
    if (seg) segs.push(seg);
  }
  if (!segs.length) return null;
  if (segs.length === 1) return segs[0];
  return {
    text: segs.map(s => s.text).join('\n'),
    rects: segs[0].rects, page: segs[0].page,
    endPage: segs[segs.length - 1].page,
    pages: segs.map(s => s.page),
    pageRects: segs.map(s => ({ page: s.page, rects: s.rects, text: s.text })),
    start: segs[0].start, end: segs[segs.length - 1].end
  };
}
function drawContinuousSelection(sel) {
  document.querySelectorAll('.sel-box-continuous').forEach(el => el.remove());
  if (!sel || !sel.rects) return;
  const segs = sel.pageRects && sel.pageRects.length
    ? sel.pageRects : [{ page: sel.page, rects: sel.rects }];
  segs.forEach(seg => {
    const holders = document.querySelectorAll(
      '#scroll-view .scroll-page[data-idx="' + seg.page + '"], ' +
      '.split-cont-page[data-idx="' + seg.page + '"], ' +
      '#page-holder2[data-idx="' + seg.page + '"]');
    holders.forEach(holder => {
      const inScroll = !!holder.closest('#scroll-view');
      const sv = inScroll && window.ScrollView ? window.ScrollView.getScale() : scale;
      seg.rects.forEach(r => {
        const c1 = pdfToViewAlt(r.x, r.y + r.h, pages[seg.page], sv);
        const c2 = pdfToViewAlt(r.x + r.w, r.y, pages[seg.page], sv);
        const div = document.createElement('div');
        div.className = 'sel-box sel-box-continuous';
        div.style.left = Math.min(c1[0], c2[0]) + 'px';
        div.style.top = Math.min(c1[1], c2[1]) + 'px';
        div.style.width = Math.abs(c2[0] - c1[0]) + 'px';
        div.style.height = Math.max(4, Math.abs(c2[1] - c1[1])) + 'px';
        holder.appendChild(div);
      });
    });
  });
}
function setTextSelection(sel, silent) {
  selection = sel;
  if (sel) {
    // 主頁高亮只畫目前頁那一段（跨頁/他頁選取由 drawContinuousSelection 畫）
    const seg = sel.pageRects && sel.pageRects.length
      ? sel.pageRects.find(s => s.page === current)
      : (sel.page === current ? sel : null);
    if (seg) highlightRects(seg.rects, 'sel-box');
    else { lastHighlight = null; $('#search-layer').innerHTML = ''; }
    drawContinuousSelection(sel); // #108 連續/分割連續也要看得到選取
    if (!silent) status('已選取 ' + sel.text.length + ' 字' +
      (sel.pages && sel.pages.length > 1 ? '（跨 ' + sel.pages.length + ' 頁）' : '') +
      '，Ctrl+C 複製，右鍵可加入書籤/標記');
  } else {
    lastHighlight = null;
    $('#search-layer').innerHTML = '';
    drawContinuousSelection(null);
  }
}
function clearTextSelection() { setTextSelection(null, true); }
function wordSelectionAt(lines, caret) {
  const line = lines[caret.line];
  if (!line || !line.chars.length) return null;
  const idx = Math.min(caret.char, line.chars.length - 1);
  let from = idx, to = idx + 1;
  try {
    if (window.Intl && Intl.Segmenter) {
      const seg = new Intl.Segmenter('zh-Hant', { granularity: 'word' });
      // Segmenter 用 UTF-16 索引，換算成 code point 索引
      const cpIndex = [];
      let u = 0;
      for (const c of line.chars) { cpIndex.push(u); u += c.ch.length; }
      const targetU = cpIndex[idx];
      for (const part of seg.segment(line.text)) {
        if (targetU >= part.index && targetU < part.index + part.segment.length) {
          from = cpIndex.findIndex(v => v >= part.index);
          const endU = part.index + part.segment.length;
          to = cpIndex.findIndex(v => v >= endU);
          if (to < 0) to = line.chars.length;
          break;
        }
      }
    } else throw new Error('no segmenter');
  } catch (err) {
    const cls = ch => /[A-Za-z0-9]/.test(ch) ? 'w' : (/[\u2e80-\u9fff]/.test(ch) ? 'c' : 'p');
    const k = cls(line.chars[idx].ch);
    while (from > 0 && cls(line.chars[from - 1].ch) === k) from--;
    while (to < line.chars.length && cls(line.chars[to].ch) === k) to++;
  }
  return selectionFromCarets(lines, { line: caret.line, char: from }, { line: caret.line, char: to }, current);
}
let textDrag = null; // {mode, lines, anchor, lastPoint, moved, ready}
let marqueeDrag = null; // #465 {start,last,additive} 主頁圈選（與選字並行判定）
let lastTextClick = { t: 0, x: 0, y: 0, count: 0 };
async function startTextDrag(px, py, mode, detail) {
  const pg = curPage();
  if (!pg || pg.blank || pg.imageDataUrl) { status('此頁沒有可選取的文字'); return; }
  textDrag = { mode, lines: null, anchor: null, lastPoint: [px, py], moved: false, ready: false, detail };
  const lines = await getTextLines(pg);
  if (!textDrag || textDrag.mode !== mode) return;
  textDrag.lines = lines;
  textDrag.anchor = caretFromPoint(lines, px, py);
  textDrag.ready = true;
  if (detail === 2 || detail >= 3) {
    if (detail === 2) setTextSelection(wordSelectionAt(lines, textDrag.anchor));
    else {
      const line = lines[textDrag.anchor.line];
      setTextSelection(selectionFromCarets(lines,
        { line: line.index, char: 0 }, { line: line.index, char: line.chars.length }, current));
    }
    const m = mode;
    textDrag = null;
    if (['highlight', 'underline', 'strikethrough'].includes(m) && selection) {
      markSelection(m);
      clearTextSelection();
    }
    return;
  }
  updateTextDrag(textDrag.lastPoint[0], textDrag.lastPoint[1]);
  if (textDrag && textDrag.finished) finishTextDrag();
}
function updateTextDrag(px, py) {
  if (!textDrag || !textDrag.ready) { if (textDrag) textDrag.lastPoint = [px, py]; return; }
  const caret = caretFromPoint(textDrag.lines, px, py);
  const sel = selectionFromCarets(textDrag.lines, textDrag.anchor, caret, current);
  if (sel) textDrag.moved = true;
  setTextSelection(sel, true);
}
function finishTextDrag() {
  if (!textDrag) return;
  if (!textDrag.ready) { textDrag.finished = true; return; }
  const mode = textDrag.mode;
  const hadSel = !!selection;
  textDrag = null;
  if (mode === 'highlight' || mode === 'underline' || mode === 'strikethrough') {
    if (hadSel) {
      markSelection(mode);
      clearTextSelection();
    } else status('拖曳經過文字即可標記');
  } else if (hadSel) {
    status('已選取 ' + selection.text.length + ' 字，Ctrl+C 複製，右鍵可標記');
    window.dispatchEvent(new CustomEvent('text-selection-finished',
      { detail: { text: selection.text, page: selection.page } }));
  }
}
async function selectAllText() {
  const pg = curPage();
  if (!pg || pg.blank || pg.imageDataUrl) { status('此頁沒有可選取的文字'); return; }
  const lines = await getTextLines(pg);
  if (!lines.length) { status('此頁沒有可選取的文字'); return; }
  const last = lines[lines.length - 1];
  setTextSelection(selectionFromCarets(lines,
    { line: 0, char: 0 }, { line: last.index, char: last.chars.length }, current));
}

async function editTextAt(px, py, pageIdx, ctx) {
  // #71：所有模式原地 inline 編輯，移除「編輯原文（整行）」跳窗
  const idx = pageIdx == null ? current : pageIdx;
  return inlineEditAt(idx, px, py, ctx);
}

function measureLabel(kind, points) {
  const dec = store.prefs && store.prefs.measureDecimals != null ? store.prefs.measureDecimals : 1;
  if (kind === 'measureAngle') {
    if (points.length < 3) return '角度 0°';
    return '角度 ' + Core2.measureAngle(points[0], points[1], points[2]).toFixed(dec) + '°';
  }
  if (measureScale) { // 已校正比例尺：以校正單位為準
    const unit = measureScale.unit;
    if (kind === 'measureRadius') {
      const m = Core2.measureRadius(points[0], points[1], measureScale.unitPerPt);
      return '半徑 ' + m.radius.toFixed(dec) + ' / 直徑 ' + m.diameter.toFixed(dec) + ' ' + unit;
    }
    if (kind === 'measureArea')
      return '面積 ' + Core2.measureArea(points, measureScale.unitPerPt).toFixed(dec) + ' ' + unit + '²';
    return (kind === 'measurePerim' ? '周長 ' : '距離 ') +
      Core2.measureDistance(points, measureScale.unitPerPt).toFixed(dec) + ' ' + unit;
  }
  const unit = (store.prefs && (store.prefs.measureUnit || store.prefs.units)) || 'pt'; // #64 units 與 measureUnit 同步
  const conv = window.V8Core.measureConvert;
  if (kind === 'measureRadius') {
    const m = Core2.measureRadius(points[0], points[1], 1);
    return '半徑 ' + conv(m.radius, unit, dec, false) + ' / 直徑 ' + conv(m.diameter, unit, dec, false) + ' ' + unit;
  }
  if (kind === 'measureArea')
    return '面積 ' + conv(Core2.measureArea(points, 1), unit, dec, true) + ' ' + unit + '²';
  return (kind === 'measurePerim' ? '周長 ' : '距離 ') +
    conv(Core2.measureDistance(points, 1), unit, dec, false) + ' ' + unit;
}
/* 多點工具（多邊形/折線/距離/周長/面積/角度/半徑）共用點擊路徑：
   主頁 overlay、雙頁右頁/分割 alt overlay、連續捲動各頁 overlay 都走
   這裡，點綁定被點的那一頁（polyPoints.pageIdx），finishPoly 以該頁
   addAnn——在右頁測量不會落到左頁。中途點到另一頁不跨頁混點：
   取消舊頁的點、在新頁重新開始並提示。setDraft 由各 overlay 提供
   草稿繪製（主頁 draftAnn、右頁 altDraft、連續捲動 refreshScrollAnns）。 */
function polyDraftAnn(points) {
  const o = opts();
  return { type: tool.startsWith('measure') ? 'measure' : tool, measureKind: tool,
    points,
    closed: tool === 'measureArea' || tool === 'measurePerim' || tool === 'polygon',
    color: o.color, lineWidth: o.lineWidth };
}
function cancelPoly() {
  if (polyPoints && polyPoints.setDraft) {
    try { polyPoints.setDraft(null); } catch (e) { /* 草稿清除失敗不擋取消 */ }
  }
  polyPoints = null; draftAnn = null; altDraft = null;
}
async function handlePolyClick(pageIdx, px, py, setDraft) {
  let restartNote = '';
  if (polyPoints && (polyPoints.pageIdx !== pageIdx || polyPoints.kind !== tool)) {
    const oldPage = polyPoints.pageIdx;
    cancelPoly();
    /* 警告要併入後續狀態文字，否則馬上被「已點圓心」之類蓋掉看不到 */
    restartNote = '測量請在同一頁完成：已取消第 ' + (oldPage + 1) +
      ' 頁的點，在第 ' + (pageIdx + 1) + ' 頁重新開始。';
  }
  if (!polyPoints)
    polyPoints = { kind: tool, points: [], pageIdx, setDraft: setDraft || null };
  else if (setDraft) polyPoints.setDraft = setDraft;
  polyPoints.points.push([px, py]);
  const draft = polyDraftAnn(polyPoints.points);
  if (polyPoints.setDraft) polyPoints.setDraft(draft);
  else { draftAnn = draft; drawOverlay(); }
  if ((tool === 'measureRadius' && polyPoints.points.length >= 2) ||
      (tool === 'measureAngle' && polyPoints.points.length >= 3)) {
    await finishPoly();
  } else if (tool === 'measureAngle') {
    status(restartNote + '角度測量（第 ' + (pageIdx + 1) + ' 頁）：已點 ' +
      polyPoints.points.length + ' / 3 點（依序：起點 → 頂點 → 終點）');
  } else if (tool === 'measureRadius') {
    status(restartNote + '半徑測量（第 ' + (pageIdx + 1) + ' 頁）：已點圓心，請再點圓周上一點');
  } else {
    status(restartNote + '已加 ' + polyPoints.points.length + ' 點（第 ' + (pageIdx + 1) +
      ' 頁），雙擊或按 Enter 完成');
  }
}
async function finishPoly() {
  if (!polyPoints) { draftAnn = null; altDraft = null; drawOverlay(); return; }
  const { kind, points, pageIdx, setDraft } = polyPoints;
  const minPts = kind === 'measureAngle' ? 3 : 2;
  polyPoints = null; draftAnn = null; altDraft = null;
  const clearDraft = () => {
    if (setDraft) { try { setDraft(null); } catch (e) { /* ignore */ } }
    drawOverlay();
    if (viewMode !== 'single') renderSecondPage();
  };
  if (points.length < minPts) { clearDraft(); return; }
  const o = opts();
  if (kind === 'polygon' || kind === 'polyline') {
    if (points.length >= (kind === 'polygon' ? 3 : 2)) {
      addAnn({ type: kind, points, color: o.color, lineWidth: o.lineWidth, opacity: o.opacity,
        fill: kind === 'polygon' ? o.fill : null, fillOpacity: o.fillOpacity }, pageIdx);
    }
    clearDraft();
  } else if (kind.startsWith('measure')) {
    const label = measureLabel(kind, points);
    const ok = await showModal('測量結果', '<p style="font-size:16px">' + esc(label) + '</p>' +
      '<p class="hint">按確定把測量標記留在第 ' + (pageIdx + 1) +
      ' 頁上（另存時一併寫入），取消則不留。</p>');
    if (ok) addAnn({ type: 'measure', measureKind: kind, points,
      closed: kind === 'measureArea' || kind === 'measurePerim', text: label, color: o.color, lineWidth: o.lineWidth }, pageIdx);
    clearDraft();
  }
}

function bindOverlay() {
  const ov = $('#overlay');
  /* #461 註解拖曳在 document 追蹤：拖出頁面/到另一頁後起始
     overlay 收不到 move/up（pointer capture 不可靠），舊版圖片
     拉到上下頁放開沒反應。 */
  const startMainMoveDoc = (d) => {
    d.docBound = true;
    const fromIdx = current;
    const move = (ev) => {
      if (drag !== d) return;
      const [px, py] = viewToPdf(...overlayPos(ev));
      const dx = px - d.last[0], dy = py - d.last[1];
      if (dx || dy) {
        if (!d.moved && d.ownsHistory === false) {
          pushHistory(); d.ownsHistory = true;
        }
        /* #465/#461 整合：整組移動含已多選線條，不只註解。 */
        moveSelectionGroup(fromIdx, dx, dy, d.ann);
        d.last = [px, py]; d.moved = true; drawOverlay();
      }
    };
    const up = (ev) => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
      if (drag !== d) return;
      drag = null;
      if (!d.moved && d.ownsHistory !== false) undoStack.pop();
      else if (d.moved) {
        const [upx, upy] = viewToPdf(...overlayPos(ev));
        const t = d.grab && annDropTarget(d.ann, fromIdx, upx, upy,
          d.grab[0], d.grab[1], ev.clientX, ev.clientY);
        const targets = multiSel.size && multiSel.has(d.ann.id)
          ? pages[fromIdx].anns.filter(a => multiSel.has(a.id)) : [d.ann];
        if (!t || !moveAnnsToPage(targets, fromIdx, t.idx, t.px, t.py,
            d.grab[0], d.grab[1]))
          snapToGuides(d.ann);
        else if (viewMode !== 'single') renderSecondPage();
      }
      drawOverlay(); updateProps();
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
  };
  ov.addEventListener('pointerdown', async e => {
    /* v7 參考線：尺規開啟時，從上/左邊緣拖出參考線；拖曳既有參考線移動，拖出頁面刪除 */
    if (rulersOn && pages.length) {
      const [gvx, gvy] = overlayPos(e);
      const [gpx, gpy] = viewToPdf(gvx, gvy);
      const nearV = guides.v.findIndex(x => Math.abs(pdfToView(x, 0)[0] - gvx) < 5);
      const nearH = guides.h.findIndex(y => Math.abs(pdfToView(0, y)[1] - gvy) < 5);
      if (nearV >= 0 || nearH >= 0) {
        guideDrag = nearV >= 0 ? { axis: 'v', idx: nearV } : { axis: 'h', idx: nearH };
        try { ov.setPointerCapture(e.pointerId); } catch (err) { /* 合成事件無 active pointer */ } return;
      }
      if (gvy < 16) { guides.v.push(gpx); guideDrag = { axis: 'v', idx: guides.v.length - 1 }; drawOverlay(); status('已加垂直參考線，拖曳移動、拖出頁面刪除'); try { ov.setPointerCapture(e.pointerId); } catch (err) { /* 合成事件無 active pointer */ } return; }
      if (gvx < 16) { guides.h.push(gpy); guideDrag = { axis: 'h', idx: guides.h.length - 1 }; drawOverlay(); status('已加水平參考線，拖曳移動、拖出頁面刪除'); try { ov.setPointerCapture(e.pointerId); } catch (err) { /* 合成事件無 active pointer */ } return; }
    }
    if (e.button !== 0) return; // 右鍵交給右鍵選單，不清選取
    if (!pages.length) return;
    /* #463 複驗：主頁拖曳註解跨出頁面時，沒 preventDefault 會選到
       介面文字，下一次拖曳被原生拖曳劫持（右頁/分割/連續路徑
       本來就有 preventDefault，只有主頁漏了）。先把輸入框焦點
       放掉，避免 preventDefault 後鍵盤還留在輸入框。 */
    const ae = document.activeElement;
    if (ae && ae !== document.body &&
        (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' ||
         ae.tagName === 'SELECT' || ae.isContentEditable)) ae.blur();
    e.preventDefault();
    try { ov.setPointerCapture(e.pointerId); } catch (err) { /* 合成事件無 active pointer */ }
    const [vx, vy] = overlayPos(e);
    const [px, py] = viewToPdf(vx, vy);
    const o = opts();
    let clickCount = e.detail || 1;
    const nowMs = Date.now();
    if (nowMs - lastTextClick.t < 550 &&
        Math.hypot(vx - lastTextClick.x, vy - lastTextClick.y) < 8) {
      clickCount = Math.max(clickCount, lastTextClick.count + 1);
    }
    lastTextClick = { t: nowMs, x: vx, y: vy, count: clickCount };
    if (pendingPlace) {
      const placedType = pendingPlace.type;
      const fitP = clampPlacedInPage(pendingPlace.w, pendingPlace.h, pageDimsOf(current), px, py);
      const ann = addAnn({ type: pendingPlace.type, dataUrl: pendingPlace.dataUrl, ...fitP });
      pendingPlace = null;
      selectPlacedImage(ann);
      status((placedType === 'signature' ? '簽名已放上' : '圖片已放上') +
        '：拖曳移動，拉四角/四邊控制點調整大小（Shift+角點等比例）');
      return;
    }
    if (POLY_TOOLS.includes(tool)) {
      await handlePolyClick(current, px, py, null);
      return;
    }
    /* #406 選取/形狀工具拖已選向量線條：交給 ux 向量拖曳，
       不啟動選字/畫新形狀，否則選取工具拖不動線條。 */
    /* 上層註解優先：命中註解時不讓已選底層向量接管拖曳，
       落到下方 select 路徑拖註解（hitTest 為純查詢、無副作用）。 */
    if (['select', 'rect', 'ellipse', 'cloud', 'line', 'arrow', 'freehand',
        'polygon', 'polyline'].includes(tool) && !hitTest(px, py) && vectorDragHit(px, py)) return;
    switch (tool) {
      case 'select': case 'editannot': {
        const hit = hitTest(px, py);
        /* #465 拖已多選註解保留整組（線條+註解一起移動）；
           點未多選物件/空白才清舊多選。 */
        const keepGroup = tool === 'select' && hit && multiSel.has(hit.id) &&
          (multiSel.size + selectedVectors.length > 1);
        if (tool === 'select' && !keepGroup &&
            !e.shiftKey && !e.ctrlKey && !e.metaKey) setVectorSelection([]);
        if (e.shiftKey && hit) {
          if (multiSel.has(hit.id)) multiSel.delete(hit.id); else multiSel.add(hit.id);
          selectedId = hit.id;
          drawOverlay(); updateProps();
          break;
        }
        /* #465 Shift/Ctrl 空白拖曳＝圈選加選，先保留既有多選；
           一般空白拖曳圈選取代，沒框到物件才走選字。 */
        const marqueeAdditive = tool === 'select' && !hit &&
          !!(e.shiftKey || e.ctrlKey || e.metaKey);
        if (!marqueeAdditive && !keepGroup) {
          multiSel.clear();
          selectedId = hit ? hit.id : null;
        } else if (keepGroup) selectedId = hit.id;
        // #60 引線目標點可拖：點在 callout 箭頭端附近時拖引線
        const leaderAnn = curPage().anns.find(a => a.type === 'callout' && a.points && a.points[0] &&
          Math.hypot(a.points[0][0] - px, a.points[0][1] - py) < 12 / Math.max(scale, 0.5));
        if (leaderAnn) {
          selectedId = leaderAnn.id; pushHistory();
          drag = { kind: 'callout-leader', ann: leaderAnn, moved: false };
        } else if (hit) {
          /* #415 點選未編輯既有圖片不寫歷史不標 dirty，真的拖動才寫 */
          const pristine = window.ImageCore && window.ImageCore.isUneditedImageEdit(hit);
          if (!pristine) pushHistory();
          drag = { kind: 'move', ann: hit, last: [px, py], moved: false,
            ownsHistory: !pristine,
            grab: [px - annAnchor(hit)[0], py - annAnchor(hit)[1]] };
          startMainMoveDoc(drag);
        }
        else if (tool === 'select') {
          marqueeDrag = { start: [px, py], last: [px, py],
            additive: !!(e.shiftKey || e.ctrlKey || e.metaKey) };
          startTextDrag(px, py, 'select', clickCount);
        }
        drawOverlay(); updateProps();
        break;
      }
      case 'textsel':
        startTextDrag(px, py, 'textsel', clickCount);
        break;
      case 'highlight': case 'underline': case 'strikethrough':
        startTextDrag(px, py, tool, clickCount);
        break;
      case 'snapshot': case 'crop':
        drag = { kind: 'rect', start: [px, py], viewStart: [vx, vy] };
        break;
      case 'edittext':
        // textedit.js overlay 原地編輯接手；此處再開會重複編輯器
        if (!window.TextEdit) await editTextAt(px, py, current, { clientX: e.clientX, clientY: e.clientY });
        break;
      case 'text': case 'typewriter':
        // 與連續/雙頁/分割一致：點下直接原地打字，不跳窗（舊拖曳定寬路徑實機不開編輯器）
        inlineNewText(current, px, py, { clientX: e.clientX, clientY: e.clientY });
        break;
      case 'note': {
        const ann = addAnn({ type: 'note', text: '', x: px, y: py - 100, w: 175, h: 100,
          size: 12, color: '#d9b310', bg: '#fff59d',
          richText: { bold: false, italic: false, color: '#333333', size: 12 } });
        selectedId = ann.id; drawOverlay();
        if (!store.prefs || store.prefs.notePopup !== false)
          inlineEditAnn(current, ann, { clientX: e.clientX, clientY: e.clientY });
        else status('便利貼已新增（偏好設定為不自動開啟內容，雙擊或右鍵編輯）');
        break;
      }
      case 'callout': {
        const hit = hitCalloutBox(current, px, py);
        if (hit) { // #91 點既有標註原地編輯，不新增疊框
          selectedId = hit.id; multiSel.clear(); drawOverlay(); updateProps();
          inlineEditAnn(current, hit, { clientX: e.clientX, clientY: e.clientY });
          break;
        }
        drag = { kind: 'callout-target', target: [px, py] };
        status('標註（' + calloutStyleName + '）：先點了目標位置，現在拖曳畫出文字框');
        break;
      }
      case 'stamp': {
        const st = stampText();
        addAnn(stampAnnFields(st, px, py, o.opacity));
        break;
      }
      case 'placeholder': {
        const ok = await showModal('簽名位置提示框',
          '<div class="row"><label>提示文字</label><input id="ph-text" type="text" value="請在此簽名"></div>');
        if (ok) addAnn({ type: 'placeholder', text: $('#ph-text').value, x: px - 90, y: py - 25, w: 180, h: 50, size: 12, color: '#2f6fed' });
        break;
      }
      case 'attachann': {
        const files = await window.api.openFiles({ title: '選擇附件檔案' });
        if (files.length) {
          const f = files[0];
          let bin = '';
          const bytes = f.bytes;
          for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
          addAnn({ type: 'attachment', x: px, y: py, fileName: f.name,
            fileDataUrl: 'data:application/octet-stream;base64,' + btoa(bin), text: f.name });
          status('附件註解已加入，另存時檔案會嵌入 PDF');
        }
        break;
      }
      case 'rect': case 'ellipse': case 'cloud': case 'cover': case 'redact': case 'link': case 'table':
      case 'fieldText': case 'fieldCheck': case 'fieldDropdown': case 'fieldRadio': case 'fieldButton': case 'fieldList': case 'fieldSignature':
        drag = { kind: 'rect', start: [px, py] };
        break;
      case 'line': case 'arrow':
        drag = { kind: 'line', start: [px, py] };
        break;
      case 'freehand':
        drag = { kind: 'free', points: [[px, py]] };
        break;
    }
  });
  ov.addEventListener('dblclick', async e => {
    if (polyPoints) { finishPoly(); return; }
    if (!['select', 'textsel'].includes(tool) || !pages.length) return;
    const [vx, vy] = overlayPos(e);
    const [px, py] = viewToPdf(vx, vy);
    const lines = await getTextLines(curPage());
    const caret = caretFromPoint(lines, px, py);
    if (caret) setTextSelection(wordSelectionAt(lines, caret));
  });
  ov.addEventListener('pointermove', e => {
    const [vx, vy] = overlayPos(e);
    if (loupeOn) updateLoupe(vx, vy);
    if (!pages.length) return;
    const [px, py] = viewToPdf(vx, vy);
    if (guideDrag) {
      if (guideDrag.axis === 'v') guides.v[guideDrag.idx] = px; else guides.h[guideDrag.idx] = py;
      drawOverlay(); return;
    }
    $('#tool-label').textContent = '工具：' + (TOOL_LABEL[tool] || tool) + '｜座標 ' + Math.round(px) + ', ' + Math.round(py) + ' pt';
    if (polyPoints && polyPoints.points.length && polyPoints.pageIdx === current) {
      draftAnn = polyDraftAnn(polyPoints.points.concat([[px, py]]));
      drawOverlay();
      return;
    }
    if (marqueeDrag) {
      marqueeDrag.last = [px, py];
      const r = rectFromDrag(marqueeDrag.start, [px, py]);
      draftAnn = (r.w > 2 || r.h > 2) ? marqueeDraftAnn(r) : null;
      if (textDrag) updateTextDrag(px, py);
      drawOverlay();
      return;
    }
    if (textDrag) { updateTextDrag(px, py); return; }
    if (!drag) return;
    const o = opts();
    if (drag.kind === 'callout-leader') {
      drag.ann.points[0] = [px, py]; drag.moved = true; drawOverlay();
    } else if (drag.kind === 'move') {
      if (drag.docBound) return; // document 追蹤處理，避免重複移動
      const dx = px - drag.last[0], dy = py - drag.last[1];
      if (dx || dy) {
        if (!drag.moved && drag.ownsHistory === false) {
          pushHistory(); drag.ownsHistory = true;
        }
        moveSelectionGroup(current, dx, dy, drag.ann);
        drag.last = [px, py]; drag.moved = true; drawOverlay();
      }
    } else if (drag.kind === 'rect') {
      const r = rectFromDrag(drag.start, [px, py]);
      if (tool === 'snapshot' || tool === 'crop') {
        draftAnn = { type: 'rect', ...r, color: '#2f6fed', lineWidth: 1.5 };
      } else if (tool.startsWith('field')) {
        draftAnn = { type: 'formfield', fieldType: 'text', name: '欄位', ...r };
      } else if (tool === 'highlight') draftAnn = { type: 'highlight', ...r, color: o.color, opacity: o.opacity };
      else if (tool === 'table') {
        const pend = window.TableUI && window.TableUI.pending
          ? window.TableUI.pending() : { rows: 3, cols: 3, style: 'grid' };
        draftAnn = window.TableCore.create(r.x, r.y,
          Math.max(4, r.w), Math.max(4, r.h), pend.rows, pend.cols, pend.style);
      }
      else if (tool === 'cover') draftAnn = { type: 'cover', ...r, text: '', size: o.size, color: o.color };
      else if (tool === 'ellipse') draftAnn = { type: 'ellipse', ...r, color: o.color, lineWidth: o.lineWidth, opacity: o.opacity, fill: o.fill, fillOpacity: o.fillOpacity };
      else if (tool === 'cloud') draftAnn = { type: 'cloud', points: [[r.x, r.y]], ...r, color: o.color, lineWidth: o.lineWidth, opacity: o.opacity, fill: o.fill, fillOpacity: o.fillOpacity };
      else if (tool === 'redact') draftAnn = { type: 'redact', ...r };
      else if (tool === 'link') draftAnn = { type: 'link', ...r, url: '' };
      else draftAnn = { type: 'rect', ...r, color: o.color, lineWidth: o.lineWidth, opacity: o.opacity, fill: o.fill, fillOpacity: o.fillOpacity };
      drawOverlay();
    } else if (drag.kind === 'callout-target') {
      const r = rectFromDrag(drag.target, [px, py]);
      const cst = window.CalloutCore.styleByName(calloutStyleName);
      draftAnn = { type: 'callout', points: [drag.target], ...r, text: '標註文字',
        color: cst.color, borderColor: cst.color, fill: cst.fill, cloud: cst.cloud, dashed: cst.dashed,
        styleName: cst.name, lineWidth: o.lineWidth, size: 12,
        arrowStyle: calloutArrowStyle, arrowSize: calloutArrowSize,
        leaderStyle: calloutLeaderStyle, leaderShape: calloutLeaderShape };
      drawOverlay();
    } else if (drag.kind === 'line') {
      draftAnn = { type: tool, points: [drag.start, [px, py]], color: o.color, lineWidth: o.lineWidth, opacity: o.opacity, arrowStyle: o.arrowStyle, fill: o.fill, fillOpacity: o.fillOpacity };
      drawOverlay();
    } else if (drag.kind === 'free') {
      drag.points.push([px, py]);
      draftAnn = { type: 'freehand', points: drag.points, color: o.color, lineWidth: o.lineWidth, opacity: o.opacity };
      drawOverlay();
    }
  });
  ov.addEventListener('pointerleave', () => { $('#loupe').hidden = true; });
  ov.addEventListener('pointerup', async e => {
    if (guideDrag) {
      const [gvx, gvy] = overlayPos(e);
      const ow = $('#overlay').clientWidth, oh = $('#overlay').clientHeight;
      if (gvx < -4 || gvy < -4 || gvx > ow + 4 || gvy > oh + 4) {
        guides[guideDrag.axis].splice(guideDrag.idx, 1); status('參考線已刪除');
      }
      guideDrag = null; drawOverlay(); return;
    }
    if (marqueeDrag) {
      const [vx2, vy2] = overlayPos(e);
      const [px2, py2] = viewToPdf(vx2, vy2);
      const m = marqueeDrag; marqueeDrag = null;
      draftAnn = null;
      const r = rectFromDrag(m.start, [px2, py2]);
      if (r.w >= 4 && r.h >= 4) {
        const n = await marqueeSelectObjects(current, r, { additive: m.additive });
        if (n > 0) {
          textDrag = null;
          clearTextSelection();
          drawOverlay(); updateProps();
          return;
        }
      }
      if (textDrag) {
        updateTextDrag(px2, py2);
        finishTextDrag();
      } else drawOverlay();
      return;
    }
    if (textDrag) {
      const [vx2, vy2] = overlayPos(e);
      const [px2, py2] = viewToPdf(vx2, vy2);
      updateTextDrag(px2, py2);
      finishTextDrag();
      return;
    }
    if (!drag) return;
    const d = drag; drag = null;
    const o = opts();
    if (d.kind === 'move' && d.docBound) { drag = d; return; } // document up 處理
    if (d.kind === 'move' || d.kind === 'callout-leader') {
      if (!d.moved && d.ownsHistory !== false) undoStack.pop();
      else if (d.kind === 'move') {
        /* #461 放開落在另一頁/拖出上下緣＝移到上下頁（多選整組） */
        const [upx, upy] = viewToPdf(...overlayPos(e));
        const t = d.grab && annDropTarget(d.ann, current, upx, upy,
          d.grab[0], d.grab[1], e.clientX, e.clientY);
        const targets = multiSel.size && multiSel.has(d.ann.id)
          ? curPage().anns.filter(a => multiSel.has(a.id)) : [d.ann];
        if (!t || !moveAnnsToPage(targets, current, t.idx, t.px, t.py,
            d.grab[0], d.grab[1]))
          snapToGuides(d.ann);
        else if (viewMode !== 'single') renderSecondPage();
      }
      drawOverlay();
      return;
    }
    const ann = draftAnn; draftAnn = null;
    if (!ann) { drawOverlay(); return; }
    if (d.kind === 'callout-target') {
      if (ann.w < 30 || ann.h < 20) { drawOverlay(); status('註解框太小，請拖大一點'); return; }
      ann.size = 12;
      const created = addAnn(ann);
      drawOverlay();
      inlineEditAnn(current, created, {}); // 原地改標註文字，不跳窗
      return;
    }
    if (d.kind === 'rect' && (ann.w < 4 || ann.h < 4)) { drawOverlay(); return; }
    if (tool === 'snapshot') { drawOverlay(); await snapshotRect(ann); return; }
    if (tool === 'crop') {
      pushHistory();
      curPage().crop = { x: ann.x, y: ann.y, w: ann.w, h: ann.h };
      drawOverlay();
      status('已裁切本頁，另存時寫入 CropBox（可用「裁切套用範圍」套到多頁）'); refreshAll();
      return;
    }
    if (tool.startsWith('field')) {
      await createFieldFlow(tool, ann);
      drawOverlay();
      return;
    }
    if (ann.type === 'cover') {
      drawOverlay();
      await inlineCoverAt(current, { x: ann.x, y: ann.y, w: ann.w, h: ann.h });
      return;
    }
    if (ann.type === 'link') {
      const ok = await showModal('建立連結',
        '<div class="row"><label>連結類型</label><select id="link-kind"><option value="url">網址 URL</option><option value="page">本文件頁面</option></select></div>' +
        '<div class="row"><label>網址</label><input id="link-url" type="text" placeholder="https://example.com"></div>' +
        '<div class="row"><label>目標頁碼</label><input id="link-page" type="number" value="1" min="1"></div>');
      if (!ok) { drawOverlay(); return; }
      if ($('#link-kind').value === 'url') {
        let url = $('#link-url').value.trim();
        if (!url) { drawOverlay(); return; }
        if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
        ann.url = url;
      } else {
        ann.targetPage = Math.max(0, Math.min(pages.length - 1, parseInt($('#link-page').value, 10) - 1 || 0));
      }
    }
    const createdAnn = addAnn(ann);
    if (ann.type === 'table' && window.TableUI && window.TableUI.afterCreate)
      window.TableUI.afterCreate(current, createdAnn, {});
    if (ann.type === 'redact') status('已標記遮蔽區。用「保護 → 套用遮蔽」永久移除內容');
  });
}
/* 程式內複製的圖片（快照/已調整大小的圖片）記住原始 PDF 尺寸（pt）：
   剪貼簿只剩像素、DPI 會遺失，貼回時若只用像素換算，
   快照（2 倍解析度）會變小、調整過的圖會變回原始大小（wang 實機）。
   貼上時像素尺寸吻合就用記住的 pt 尺寸，維持原大小。 */
let lastInternalImageCopy = null;
async function finishSnapshot(out, label, ptW, ptH) {
  // 快照完直接複製到剪貼簿，不跳儲存對話框（wang 2026-12-25）
  lastInternalImageCopy = { pxW: out.width, pxH: out.height,
    ptW: ptW || out.width / 2, ptH: ptH || out.height / 2 };
  const dataUrl = out.toDataURL('image/png');
  try {
    await window.api.clipboardImage(dataUrl);
    clearPageClipboard();
    status(label + '快照已複製到剪貼簿，可直接貼上（Ctrl+V）');
  } catch (e) {
    // 剪貼簿寫入失敗不要靜默沒作用：改存 PNG 檔讓使用者至少拿到圖片
    try {
      const saved = await window.api.saveFile(dataUrlToBytes(dataUrl), '快照.png');
      status(saved ? '剪貼簿失敗，已改存圖片：' + saved
        : '快照複製到剪貼簿失敗：' + ((e && e.message) || String(e)));
    } catch (e2) {
      status('快照複製到剪貼簿失敗：' + ((e && e.message) || String(e)));
    }
  }
}
async function compositeAnns(canvas, pageIdx, renderScale) {
  const annCanvas = document.createElement('canvas');
  annCanvas.width = canvas.width; annCanvas.height = canvas.height;
  /* style 尺寸必須等於像素尺寸：drawAnnsToCanvas 會以
     canvas.width/style.width 推算 dpr，再乘上已含 renderScale 的座標。
     舊版 style 除以 renderScale 使 dpr=renderScale，註解與貼上圖片
     被雙重放大，空白頁快照只剩局部、其餘被裁切（wang 實機工作流）。 */
  annCanvas.style.width = canvas.width + 'px';
  annCanvas.style.height = canvas.height + 'px';
  // 圖片型註解先載入完成再合成，剛貼上就快照也不可缺圖
  const imageUrls = (pages[pageIdx] && pages[pageIdx].anns || [])
    .map(a => a && a.dataUrl).filter(Boolean);
  await Promise.all(imageUrls.map(u => loadImage(u).catch(() => null)));
  const keepSel = selectedId; selectedId = null; // 快照不畫選取框
  try { drawAnnsToCanvas(annCanvas, pageIdx, renderScale); }
  finally { selectedId = keepSel; }
  canvas.getContext('2d').drawImage(annCanvas, 0, 0);
  return canvas;
}
async function snapshotRect(rect) {
  try { await snapshotRectInner(rect); }
  catch (e) { status('框選快照失敗：' + ((e && e.message) || String(e))); }
}
async function snapshotRectInner(rect) {
  // 固定 2 倍解析度（與整頁快照一致），不要用目前縮放倍率：
  // 放大檢視時舊版 scale*2 會產出巨大圖片，貼上後看起來被放大裁切
  const renderScale = 2;
  const pageIdx = current, pg = curPage();
  const { canvas } = await renderPageToCanvas(pg, renderScale);
  await compositeAnns(canvas, pageIdx, renderScale);
  /* 裁切座標直接以 renderScale 換算（含 CropBox 原點），不經目前
     viewport/縮放：翻譯註解合成與裁切同一座標系，快照才含譯文。 */
  const c1 = pdfToViewAlt(rect.x, rect.y + rect.h, pg, renderScale);
  const c2 = pdfToViewAlt(rect.x + rect.w, rect.y, pg, renderScale);
  let sx = Math.min(c1[0], c2[0]), sy = Math.min(c1[1], c2[1]);
  let sw = Math.abs(c2[0] - c1[0]), sh = Math.abs(c2[1] - c1[1]);
  // 夾限到頁面範圍：框選超出頁面時不要讓 drawImage 拉伸/裁掉內容
  const cx0 = Math.max(0, sx), cy0 = Math.max(0, sy);
  const cx1 = Math.min(canvas.width, sx + sw), cy1 = Math.min(canvas.height, sy + sh);
  if (cx1 - cx0 < 1 || cy1 - cy0 < 1) { status('快照範圍不在頁面內'); return; }
  sx = cx0; sy = cy0; sw = cx1 - cx0; sh = cy1 - cy0;
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(sw)); out.height = Math.max(1, Math.round(sh));
  out.getContext('2d').drawImage(canvas, sx, sy, sw, sh, 0, 0, out.width, out.height);
  await finishSnapshot(out, '框選區域', sw / renderScale, sh / renderScale);
}
async function snapshotWholePage() {
  if (!needDoc()) return;
  try {
    const renderScale = 2; // 整頁固定 2 倍，含註解
    const pageIdx = current;
    const { canvas } = await renderPageToCanvas(curPage(), renderScale);
    await compositeAnns(canvas, pageIdx, renderScale);
    await finishSnapshot(canvas, '整頁（第 ' + (pageIdx + 1) + ' 頁）',
      canvas.width / renderScale, canvas.height / renderScale);
  } catch (e) { status('整頁快照失敗：' + ((e && e.message) || String(e))); }
}
function dataUrlToBytes(dataUrl) {
  const bin = atob(dataUrl.split(',')[1]);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function updateLoupe(vx, vy) {
  const loupe = $('#loupe');
  loupe.hidden = false;
  loupe.style.left = (vx + 24) + 'px';
  loupe.style.top = (vy - 130) + 'px';
  const src = $('#page-canvas');
  const dpr = window.devicePixelRatio || 1;
  const ctx = $('#loupe-canvas').getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 260, 260);
  const zoom = 2.5, half = 130 / zoom;
  ctx.drawImage(src, (vx - half) * dpr, (vy - half) * dpr, half * 2 * dpr, half * 2 * dpr, 0, 0, 260, 260);
  ctx.strokeStyle = 'rgba(198,40,40,.7)';
  ctx.beginPath(); ctx.moveTo(130, 110); ctx.lineTo(130, 150); ctx.moveTo(110, 130); ctx.lineTo(150, 130); ctx.stroke();
}
async function createFieldFlow(toolName, rect, pageIdx) {
  const typeMap = { fieldText: 'text', fieldCheck: 'checkbox', fieldDropdown: 'dropdown', fieldRadio: 'radiogroup', fieldButton: 'button', fieldList: 'listbox', fieldSignature: 'signature' };
  const fieldType = typeMap[toolName];
  const existing = allFieldDefs().length + sources.reduce((s, x) => s + x.fields.length, 0);
  const ok = await showModal('建立表單欄位',
    '<div class="row"><label>欄位名稱</label><input id="ff-name" type="text" value="欄位' + (existing + 1) + '"></div>' +
    '<div class="row"><label>預設值/按鈕文字</label><input id="ff-def" type="text"></div>' +
    ((fieldType === 'dropdown' || fieldType === 'listbox') ? '<div class="row"><label>選項（逗號分隔）</label><input id="ff-opts" type="text" value="選項1,選項2,選項3"></div>' : '') +
    (fieldType === 'radiogroup' ? '<div class="row"><label>此單選鈕的值</label><input id="ff-option" type="text" value="選項A"></div><p class="hint">同名稱的單選鈕會成一組。</p>' : '') +
    '<div class="row"><label>字級</label><input id="ff-size" type="number" value="12" min="6" max="48"></div>' +
    '<div class="row"><label>必填</label><input id="ff-req" type="checkbox"></div>' +
    '<div class="row"><label>唯讀</label><input id="ff-ro" type="checkbox"></div>' +
    (fieldType === 'text' ? '<div class="row"><label>多行</label><input id="ff-multi" type="checkbox"></div>' +
      '<div class="row"><label>密碼欄位</label><input id="ff-password" type="checkbox"></div>' +
      '<div class="row"><label>梳狀欄位</label><input id="ff-comb" type="checkbox"></div>' +
      '<div class="row"><label>最大字數</label><input id="ff-maxlen" type="number" min="0" value="0"></div>' +
      '<div class="row"><label>格式</label><select id="ff-format"><option value="none">無</option><option value="number">數字</option><option value="currency">金額 NT$</option><option value="percent">百分比</option><option value="date">日期</option><option value="phone">手機</option></select></div>' +
      '<div class="row"><label>計算公式</label><input id="ff-calc" type="text" placeholder="如 SUM(金額,稅額)、AVG(分數1,分數2) 或 [數量]*[單價]"></div>' +
      '<div class="row"><label>驗證</label><input id="ff-val" type="text" placeholder="如 0-100、regex:^09\\d{8}$、len:2-10"></div>' : '') +
    '<div class="row"><label>提示文字</label><input id="ff-tooltip" type="text"></div>' +
    '<div class="row"><label>邊框色</label><input id="ff-border" type="color" value="#666666"></div>' +
    '<div class="row"><label>底色</label><input id="ff-bg" type="color" value="#ffffff"></div>');
  if (!ok) return;
  const ann = { type: 'formfield', fieldType, x: rect.x, y: rect.y, w: rect.w, h: rect.h,
    name: $('#ff-name').value.trim() || '欄位', defaultValue: $('#ff-def').value,
    fontSize: parseInt($('#ff-size').value, 10) || 12,
    required: $('#ff-req').checked, readOnly: $('#ff-ro').checked };
  if ($('#ff-opts')) ann.options = $('#ff-opts').value.split(/[,，]/).map(s => s.trim()).filter(Boolean);
  if ($('#ff-option')) ann.option = $('#ff-option').value;
  if ($('#ff-multi')) ann.multiline = $('#ff-multi').checked;
  if ($('#ff-password')) ann.password = $('#ff-password').checked;
  if ($('#ff-comb')) ann.comb = $('#ff-comb').checked;
  if ($('#ff-maxlen')) ann.maxLength = parseInt($('#ff-maxlen').value, 10) || 0;
  if ($('#ff-format')) ann.format = $('#ff-format').value;
  if ($('#ff-calc')) { ann.calcExpr = $('#ff-calc').value.trim(); ann.calc = window.V7Core ? window.V7Core.calcScript(ann.calcExpr) : calcToJs(ann.calcExpr); }
  if ($('#ff-val')) { ann.validateExpr = $('#ff-val').value.trim(); ann.validate = window.V7Core ? window.V7Core.validateScript(ann.validateExpr) : validateToJs(ann.validateExpr); }
  ann.tooltip = $('#ff-tooltip').value;
  ann.borderColor = $('#ff-border').value;
  ann.bgColor = $('#ff-bg').value;
  addAnn(ann, pageIdx);
  status('表單欄位已建立，另存後在其他閱讀器也可填寫');
}

/* ---------- 導覽與縮放 ---------- */
async function goPage(i) {
  if (!pages.length || !Number.isFinite(i)) return;
  commitTextEditor();
  current = Math.max(0, Math.min(pages.length - 1, i));
  if (viewMode === 'split' && splitContinuous) {
    scrollSplitContTo('main', current);
    $('#page-input').value = current + 1;
    window.dispatchEvent(new CustomEvent('pdf-nav', { detail: { page: current, doc: activeDoc } }));
    updateProps();
    return;
  }
  if (document.querySelector('#scroll-view') && window.ScrollView && window.ScrollView.goPage) {
    window.ScrollView.goPage(current); // 連續模式：捲到該頁，不渲染隱藏的單頁
    window.dispatchEvent(new CustomEvent('pdf-nav', { detail: { page: current, doc: activeDoc } }));
    const th = $$('.thumb')[current];
    if (th) { const box = $('#side-thumbs'); if (box) box.scrollTop = Math.max(0, th.offsetTop - box.clientHeight / 2); }
    $$('.thumb').forEach((t, j) => t.classList.toggle('current', j === current));
    updateProps();
    return;
  }
  selectedId = null; multiSel.clear();
  selection = null; lastHighlight = null;
  $('#search-layer').innerHTML = '';
  resetZoomPadding();
  $('#viewer-wrap').scrollTop = 0; $('#viewer-wrap').scrollLeft = 0;
  if (viewMode === 'split') { $('#viewer').scrollTop = 0; $('#viewer').scrollLeft = 0; }
  await renderPage();
  if (fitMode) refitIfFitMode(); // 換頁尺寸不同時維持符合寬度/頁面
  window.dispatchEvent(new CustomEvent('pdf-nav', { detail: { page: current, doc: activeDoc } }));
  const thumb = $$('.thumb')[current];
  if (thumb) { // 只捲縮圖窗格本身，scrollIntoView 會連帶捲動工作區造成頁頂被切
    const box = $('#side-thumbs');
    if (box) box.scrollTop = Math.max(0, thumb.offsetTop - box.clientHeight / 2);
  }
  updateProps();
}
/* ---------- 縮放（v3.1 重做：錨點不跳、滾輪預覽防閃爍/競態） ----------
   Ctrl+滾輪：先以 CSS transform 以滑鼠位置為原點即時預覽，停手 120ms 後
   才真正重渲染，並補捲軸/留白讓滑鼠下的內容停在原位置（比照參考編輯器）。 */
function clampScale(s) { return Math.max(0.05, Math.min(6, s)); }
function resetZoomPadding() {
  zoomPadL = 0; zoomPadT = 0;
  const v = $('#viewer');
  v.style.paddingLeft = ''; v.style.paddingTop = '';
}
function applyScale(s, anchorClient, anchorViewOld, oldScale) {
  const wrap = $('#viewer-wrap');
  scale = clampScale(s);
  const done = renderPage(); // 同步段會先改 canvas 尺寸，版面立即更新
  if (anchorClient && anchorViewOld && oldScale) {
    const ratio = scale / oldScale;
    const rect = $('#overlay').getBoundingClientRect();
    const wrapRect = wrap.getBoundingClientRect();
    let wantLeft = rect.left + anchorViewOld[0] * ratio - anchorClient[0] + wrap.scrollLeft;
    let wantTop = rect.top + anchorViewOld[1] * ratio - anchorClient[1] + wrap.scrollTop;
    // v9 修 wang 回報「放大再縮小頁面被切掉」：留白補償必須可回收且有上限，
    // 否則縮回後殘留留白把頁面推出可視區被 overflow 裁掉。
    // 頁面放得進可視區時不做錨點補償：清留白、捲軸歸零、靠版面置中完整顯示。
    const holderW = $('#page-holder').offsetWidth +
      ($('#page-holder2').offsetParent ? $('#page-holder2').offsetWidth + 18 : 0);
    const holderH = Math.max($('#page-holder').offsetHeight,
      $('#page-holder2').offsetParent ? $('#page-holder2').offsetHeight : 0);
    const fitsW = ratio <= 1 && holderW + 44 <= wrap.clientWidth; // 僅縮小時置中，放大維持錨點
    const fitsH = ratio <= 1 && holderH + 44 <= wrap.clientHeight;
    const setPad = () => {
      $('#viewer').style.paddingLeft = zoomPadL ? (22 + zoomPadL) + 'px' : '';
      $('#viewer').style.paddingTop = zoomPadT ? (22 + zoomPadT) + 'px' : '';
    };
    if (fitsW) { zoomPadL = 0; wantLeft = 0; }
    else if (wantLeft >= 0 && zoomPadL > 0) {
      // 回收舊留白：內容左移多少、捲軸同步少多少，錨點螢幕位置不變
      const reclaim = Math.min(zoomPadL, wantLeft);
      zoomPadL -= reclaim; wantLeft -= reclaim;
    } else if (wantLeft < 0) {
      // 捲軸不能為負：不足改補左留白（上限 120，錨點盡量停在滑鼠下）
      const pad = Math.min(-wantLeft, Math.max(0, 120 - zoomPadL));
      zoomPadL += pad; wantLeft = Math.max(0, wantLeft + pad);
    }
    if (fitsH) { zoomPadT = 0; wantTop = 0; }
    else if (wantTop >= 0 && zoomPadT > 0) {
      const reclaim = Math.min(zoomPadT, wantTop);
      zoomPadT -= reclaim; wantTop -= reclaim;
    } else if (wantTop < 0) {
      const pad = Math.min(-wantTop, Math.max(0, 120 - zoomPadT));
      zoomPadT += pad; wantTop = Math.max(0, wantTop + pad);
    }
    setPad();
    wrap.scrollLeft = wantLeft;
    wrap.scrollTop = wantTop;
    void wrapRect;
    // 渲染完成後版面可能再微移（捲軸出現等）：校正殘差，錨點精確停在滑鼠下
    const setLeft = wrap.scrollLeft, setTop = wrap.scrollTop;
    Promise.resolve(done).then(() => requestAnimationFrame(() => {
      if (wrap.scrollLeft !== setLeft || wrap.scrollTop !== setTop) return; // 使用者已捲動，不搶
      const r2 = $('#overlay').getBoundingClientRect();
      const dx = r2.left + anchorViewOld[0] * ratio - anchorClient[0];
      const dy = r2.top + anchorViewOld[1] * ratio - anchorClient[1];
      if (!fitsW && Math.abs(dx) > 0.5) {
        if (wrap.scrollLeft + dx >= 0) wrap.scrollLeft += dx;
        else { // 補留白同樣受 120 上限，不得無限累積
          zoomPadL = Math.min(120, Math.max(0, zoomPadL - dx));
          $('#viewer').style.paddingLeft = zoomPadL ? (22 + zoomPadL) + 'px' : '';
        }
      }
      if (!fitsH && Math.abs(dy) > 0.5) {
        if (wrap.scrollTop + dy >= 0) wrap.scrollTop += dy;
        else {
          zoomPadT = Math.min(120, Math.max(0, zoomPadT - dy));
          $('#viewer').style.paddingTop = zoomPadT ? (22 + zoomPadT) + 'px' : '';
        }
      }
    }));
  }
  $('#zoom-label').textContent = Math.round(scale * 100) + '%';
  return done;
}
function commitZoomPreview() {
  if (!zoomPreview) return;
  const zp = zoomPreview;
  zoomPreview = null;
  for (const id of ['#page-holder', '#page-holder2']) {
    const h = $(id);
    h.style.transform = ''; h.style.transformOrigin = '';
  }
  applyScale(zp.target, zp.anchorClient, zp.anchorView, zp.startScale);
}
function setScale(s, opts) {
  if (!pages.length) { status('請先開啟 PDF'); return; }
  if (viewMode === 'split' && splitContinuous) {
    fitMode = null;
    const old = scale;
    scale = clampScale(s);
    const boxes = [splitContContainer('main'), splitContContainer('side')];
    const tops = boxes.map(b => b ? b.scrollTop : 0);
    refreshSplitContinuous(true);
    boxes.forEach((b, i) => { if (b) b.scrollTop = tops[i] * (scale / old); });
    $('#zoom-label').textContent = Math.round(scale * 100) + '%';
    return;
  }
  if (document.querySelector('#scroll-view') && window.ScrollView) {
    window.ScrollView.setScale(s);
    $('#zoom-label').textContent = Math.round(window.ScrollView.getScale() * 100) + '%';
    return;
  }
  fitMode = null; // 手動縮放離開符合模式
  commitTextEditor();
  opts = opts || {};
  if (opts.wheelFactor) {
    // Ctrl+滾輪：累積目標倍率 + transform 預覽，不逐 tick 重渲染
    if (!zoomPreview) {
      const rect = $('#overlay').getBoundingClientRect();
      const anchorView = [opts.clientX - rect.left, opts.clientY - rect.top];
      zoomPreview = { startScale: scale, target: scale,
        anchorClient: [opts.clientX, opts.clientY], anchorView, timer: null };
      const holder = $('#page-holder');
      holder.style.transformOrigin = anchorView[0] + 'px ' + anchorView[1] + 'px';
      const holder2 = $('#page-holder2');
      holder2.style.transformOrigin = '0px ' + anchorView[1] + 'px';
    }
    zoomPreview.target = clampScale(zoomPreview.target * opts.wheelFactor);
    const ratio = zoomPreview.target / zoomPreview.startScale;
    $('#page-holder').style.transform = 'scale(' + ratio + ')';
    $('#page-holder2').style.transform = 'scale(' + ratio + ')';
    $('#zoom-label').textContent = Math.round(zoomPreview.target * 100) + '%';
    clearTimeout(zoomPreview.timer);
    zoomPreview.timer = setTimeout(commitZoomPreview, 120);
    return;
  }
  if (zoomPreview) { clearTimeout(zoomPreview.timer); commitZoomPreview(); }
  // 按鈕/鍵盤/縮放工具：以指定點（預設視窗中心）為錨點
  const wrap = $('#viewer-wrap');
  const wrapRect = wrap.getBoundingClientRect();
  const anchorClient = opts.anchorClient ||
    [wrapRect.left + wrap.clientWidth / 2, wrapRect.top + wrap.clientHeight / 2];
  const rect = $('#overlay').getBoundingClientRect();
  const anchorView = [anchorClient[0] - rect.left, anchorClient[1] - rect.top];
  applyScale(s, anchorClient, anchorView, scale);
}
function paneAvail() {
  const el = viewMode === 'split' ? $('#viewer') : $('#viewer-wrap');
  return { w: el.clientWidth, h: el.clientHeight, el };
}
function fitWidth(opts) {
  if (!pages.length) return;
  if (viewMode === 'split' && splitContinuous) {
    fitMode = 'width';
    const vs0 = pageViewSize(curPage());
    const availW = Math.min($('#viewer').clientWidth || 600,
      ($('#split-scroll').clientWidth || 600));
    scale = clampScale((availW - 44) / vs0.w);
    refreshSplitContinuous(true);
    $('#zoom-label').textContent = Math.round(scale * 100) + '%';
    return;
  }
  if (document.querySelector('#scroll-view') && window.ScrollView) {
    fitMode = 'width'; // 連續模式也要記住，窗格/視窗變化時 ResizeObserver 才會重算（#11）
    const wrap = $('#viewer-wrap');
    const vs = pageViewSize(curPage());
    window.ScrollView.setScale((wrap.clientWidth - 44 - ((window.ScrollView.getColumns ? window.ScrollView.getColumns() : 1) - 1) * 18) / (vs.w * (window.ScrollView.getColumns ? window.ScrollView.getColumns() : 1)));
    $('#zoom-label').textContent = Math.round(window.ScrollView.getScale() * 100) + '%';
    status('連續捲動符合寬度：' +
      Math.round(window.ScrollView.getScale() * 100) + '%');
    return;
  }
  fitMode = 'width';
  commitTextEditor();
  if (zoomPreview) { clearTimeout(zoomPreview.timer); zoomPreview = null;
    $('#page-holder').style.transform = ''; $('#page-holder2').style.transform = ''; }
  resetZoomPadding();
  const wrap = $('#viewer-wrap');
  const vs = pageViewSize(curPage());
  const across = pagesAcross();
  const avail = paneAvail();
  const keep = opts && opts.preserveScroll
    ? { l: wrap.scrollLeft, t: wrap.scrollTop, s: scale } : null;
  scale = clampScale((avail.w - 44 - (across - 1) * 18) / (vs.w * across));
  renderPage();
  if (keep && keep.s) { // #74 refit 保留捲動位置（依倍率比例）
    wrap.scrollLeft = keep.l * (scale / keep.s);
    wrap.scrollTop = keep.t * (scale / keep.s);
  } else {
    wrap.scrollLeft = 0; wrap.scrollTop = 0;
    if (viewMode === 'split') { $('#viewer').scrollLeft = 0; $('#viewer').scrollTop = 0; }
    requestAnimationFrame(() => { // 捲軸出現造成版面微移後再歸零
      if (fitMode === 'width') { wrap.scrollLeft = 0; wrap.scrollTop = 0; }
    });
  }
}
function secondViewSize() {
  if (viewMode === 'single') return null;
  const idx = viewMode === 'two' ? current + 1 : splitPage;
  return idx >= 0 && idx < pages.length ? pageViewSize(pages[idx]) : null;
}
function fitPage(opts) {
  if (!pages.length) return;
  if (viewMode === 'split' && splitContinuous) {
    fitMode = 'page';
    const vs0 = pageViewSize(curPage());
    const availW = Math.min($('#viewer').clientWidth || 600,
      ($('#split-scroll').clientWidth || 600));
    const availH = Math.min($('#viewer').clientHeight || 600,
      ($('#split-scroll').clientHeight || 600));
    scale = clampScale(Math.min((availW - 44) / vs0.w, (availH - 70) / vs0.h));
    refreshSplitContinuous(true);
    $('#zoom-label').textContent = Math.round(scale * 100) + '%';
    return;
  }
  if (document.querySelector('#scroll-view') && window.ScrollView) {
    fitMode = 'page';
    const wrap = $('#viewer-wrap');
    const vs = pageViewSize(curPage());
    window.ScrollView.setScale(Math.min((wrap.clientWidth - 44) / vs.w, (wrap.clientHeight - 44) / vs.h));
    $('#zoom-label').textContent = Math.round(window.ScrollView.getScale() * 100) + '%';
    status('連續捲動符合頁面：' +
      Math.round(window.ScrollView.getScale() * 100) + '%');
    return;
  }
  fitMode = 'page';
  commitTextEditor();
  if (zoomPreview) { clearTimeout(zoomPreview.timer); zoomPreview = null;
    $('#page-holder').style.transform = ''; $('#page-holder2').style.transform = ''; }
  resetZoomPadding();
  const wrap = $('#viewer-wrap');
  const vs = pageViewSize(curPage());
  const across = pagesAcross();
  const avail = paneAvail();
  scale = clampScale(Math.min(
    (avail.w - 44 - (across - 1) * 18) / (vs.w * across),
    (avail.h - 44) / vs.h));
  const keep = opts && opts.preserveScroll
    ? { l: wrap.scrollLeft, t: wrap.scrollTop } : null;
  renderPage();
  if (keep) { wrap.scrollLeft = keep.l; wrap.scrollTop = keep.t; }
  else {
    wrap.scrollLeft = 0; wrap.scrollTop = 0;
    if (viewMode === 'split') { $('#viewer').scrollLeft = 0; $('#viewer').scrollTop = 0; }
  }
}
/* v10.1：符合寬度/頁面模式下，可視畫布尺寸改變（左窗格開關/拖寬、
   右屬性窗格、視窗 resize/最大化）時自動重算倍率，避免頁面被切邊。
   以實際 #viewer-wrap clientWidth/Height（含捲軸）計算。 */
let refitTimer = null, lastWrapW = 0, lastWrapH = 0;
function refitIfFitMode() {
  if (!fitMode || !pages.length) return;
  clearTimeout(refitTimer);
  refitTimer = setTimeout(() => {
    if (!fitMode || !pages.length) return;
    // 編輯文字中版面微變（捲軸/屬性窗格）觸發 refit 不得把編輯器 commit 關掉；
    // 延後到編輯完成再 refit（wang：文字框點了編輯器立刻消失）
    if (window.TextEdit && window.TextEdit.editor) { refitIfFitMode(); return; }
    if (fitMode === 'width') fitWidth({ preserveScroll: true });
    else fitPage({ preserveScroll: true });
  }, 60);
}
if (window.ResizeObserver) {
  new ResizeObserver((entries) => {
    const r = entries[0].contentRect;
    if (Math.abs(r.width - lastWrapW) > 2 || Math.abs(r.height - lastWrapH) > 2) {
      lastWrapW = r.width; lastWrapH = r.height;
      refitIfFitMode();
    }
  }).observe(document.querySelector('#viewer-wrap'));
}
window.addEventListener('resize', refitIfFitMode);
/* ---------- v12 檢視模式（單頁/雙頁/分割） ----------
   舊 bug：切雙頁/分割後不重算倍率，第二頁落在視窗外，看起來沒作用。
   setViewMode 統一處理：離開連續捲動、分割 DOM 掛載/還原、
   按鈕高亮、需要時符合寬度（兩頁並排或分割半寬都完整可見）。 */
function ensureSplitDom() {
  const wrap = $('#viewer-wrap');
  let pane = $('#split-pane');
  if (!pane) {
    const divider = document.createElement('div');
    divider.id = 'split-divider';
    divider.title = '拖曳調整分割比例';
    pane = document.createElement('div');
    pane.id = 'split-pane';
    pane.innerHTML =
      '<div id="split-bar"><strong>分割區</strong>' +
      '<button id="split-prev" title="分割區上一頁">‹</button>' +
      '<input id="split-page-input" type="number" min="1" title="分割區頁碼">' +
      '<button id="split-next" title="分割區下一頁">›</button>' +
      '<button id="split-swap" title="與主區交換頁面">交換</button>' +
      '<button id="split-cont-btn" title="兩區各自連續捲動">連續瀏覽</button>' +
      '<button id="split-orient-btn" title="切換左右/上下分割">上下分割</button>' +
      '<button id="split-close" title="結束分割檢視">✕ 結束分割</button></div>' +
      '<div id="split-scroll"></div>';
    wrap.appendChild(divider);
    wrap.appendChild(pane);
    const setSplitPage = (i) => {
      if (!pages.length) return;
      splitPage = Math.max(0, Math.min(pages.length - 1, i));
      if (splitContinuous) scrollSplitContTo('side', splitPage);
      else renderSecondPage();
      status('分割區：第 ' + (splitPage + 1) + ' 頁');
    };
    pane.querySelector('#split-prev').addEventListener('click', () => setSplitPage(splitPage - 1));
    pane.querySelector('#split-next').addEventListener('click', () => setSplitPage(splitPage + 1));
    pane.querySelector('#split-page-input').addEventListener('change', (e) =>
      setSplitPage((parseInt(e.target.value, 10) || 1) - 1));
    pane.querySelector('#split-swap').addEventListener('click', () => {
      const old = current; const target = splitPage; splitPage = old;
      goPage(target);
      status('已交換：主區第 ' + (target + 1) + ' 頁，分割區第 ' + (old + 1) + ' 頁');
    });
    pane.querySelector('#split-orient-btn').addEventListener('click', () => actions.splitOrient());
    pane.querySelector('#split-cont-btn').addEventListener('click', () => setViewMode('scroll'));
    pane.querySelector('#split-close').addEventListener('click', () => setViewMode('single'));
    /* 分割區滾輪：先捲動本區，到底/頂再滾翻分割區頁（不影響主區） */
    let sAcc = 0, sDir = 0, sAt = 0, sTurnAt = 0;
    pane.querySelector('#split-scroll').addEventListener('wheel', (e) => {
      if (splitContinuous && !(e.ctrlKey || e.metaKey)) return; // 連續：原生捲動逐頁滑過
      if (e.ctrlKey || e.metaKey) { // 分割區 Ctrl+滾輪只縮放，不跳模式
        e.preventDefault();
        const dy0 = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
        setScale(scale * Math.max(0.5, Math.min(2, Math.exp(-dy0 * 0.0011))),
          { clientX: e.clientX, clientY: e.clientY });
        return;
      }
      const sc = e.currentTarget;
      const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      if (Math.abs(dy) < 1 || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      const dir = dy > 0 ? 1 : -1;
      const maxTop = Math.max(0, sc.scrollHeight - sc.clientHeight);
      const atEdge = dir > 0 ? sc.scrollTop >= maxTop - 2 : sc.scrollTop <= 2;
      if (!atEdge) { sAcc = 0; return; }
      const now = Date.now();
      if (now - sTurnAt < 350) { e.preventDefault(); return; }
      if (sDir !== dir || now - sAt > 450) { sAcc = 0; sDir = dir; }
      sAt = now; sAcc += Math.abs(dy);
      e.preventDefault();
      if (sAcc < 50) return;
      sAcc = 0; sTurnAt = now;
      setSplitPage(splitPage + dir);
      sc.scrollTop = dir > 0 ? 0 : Math.max(0, sc.scrollHeight - sc.clientHeight);
    }, { passive: false });
    /* 分割線拖曳（真實滑鼠拖曳，比例 20%–80%） */
    divider.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      divider.classList.add('dragging');
      try { divider.setPointerCapture(e.pointerId); } catch (err) { /* 合成事件 capture 失敗時靠 document 監聽 */ }
      const move = (ev) => {
        const r = wrap.getBoundingClientRect();
        splitRatio = splitOrient === 'row'
          ? Math.max(0.2, Math.min(0.8, (ev.clientX - r.left) / r.width))
          : Math.max(0.2, Math.min(0.8, (ev.clientY - r.top) / r.height));
        applySplitLayout();
      };
      const up = () => {
        divider.classList.remove('dragging');
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        if (fitMode) refitIfFitMode();
      };
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
    });
  }
  return pane;
}

/* #107 分割+連續：主區與分割區各一份連續清單，獨立捲動/頁碼，可直接編輯 */
let splitContObservers = []; // 每區一個，root=該區容器才預渲染得到下一頁
function splitContContainer(paneName) {
  return document.getElementById(paneName === 'main' ? 'split-main-cont' : 'split-side-cont');
}
function scrollSplitContTo(paneName, idx) {
  const box = splitContContainer(paneName);
  if (!box) return;
  const holder = box.querySelector('[data-idx="' + idx + '"]');
  if (holder) box.scrollTop = Math.max(0, holder.offsetTop - 12);
  const input = $('#split-page-input');
  if (input && paneName === 'side') input.value = idx + 1;
}
/* #434 頁面身分：來源/頁序/旋轉/裁切/尺寸任一變了，舊畫面就不能墊底，
   holder 必須重建；沒變時重用 holder，縮放才不會整批丟掉已畫好的畫面。 */
function splitContPageKey(pg) {
  return [pg.src, pg.srcIndex, pg.blank ? 1 : 0, pg.rot || 0,
    pg.w || 0, pg.h || 0, pg.crop ? JSON.stringify(pg.crop) : '',
    pg.imageDataUrl ? pg.imageDataUrl.length + ':' + pg.imageDataUrl.slice(0, 64) : ''
  ].join('|');
}
function cancelSplitContHolder(holder) {
  holder._renderSeq = (holder._renderSeq || 0) + 1; // 作廢舊序號，舊倍率不貼上
  if (holder._renderTask) {
    try { holder._renderTask.cancel(); } catch (e) { /* ignore */ }
    holder._renderTask = null;
  }
}
async function renderSplitContPage(holder) {
  const idx = Number(holder.dataset.idx);
  const pg = pages[idx];
  if (!pg || holder.dataset.rendered === String(scale)) return;
  /* #434 還沒有任何畫面的頁，首次渲染不要取消：讓它畫完當墊底，
     畫完發現倍率已變再以最新倍率重畫（有快照，不會白）。 */
  if (holder._renderTask && !holder._hasBitmap) return;
  holder.dataset.rendered = String(scale);
  const scaleUsed = scale;
  const mySeq = (holder._renderSeq = (holder._renderSeq || 0) + 1);
  if (holder._renderTask) { try { holder._renderTask.cancel(); } catch (e) { /* ignore */ } holder._renderTask = null; }
  const vs = pageViewSize(pg);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cssW = Math.round(vs.w * scale), cssH = Math.round(vs.h * scale);
  const canvas = holder.querySelector('canvas.page');
  const ann = holder.querySelector('canvas.ann');
  /* #434 防白閃：改 canvas 尺寸會清空 bitmap，先快照舊畫面、改完尺寸
     把快照縮放貼回墊底（比照主頁 v3.1）；新倍率先畫離屏，完成且仍是
     最新序號才貼上，渲染途中畫面永遠是舊畫面縮放版，不會短暫全白。 */
  let snapshot = null;
  if (holder._hasBitmap && canvas.width > 0 && canvas.height > 0) {
    snapshot = document.createElement('canvas');
    snapshot.width = canvas.width; snapshot.height = canvas.height;
    snapshot.getContext('2d').drawImage(canvas, 0, 0);
  }
  canvas.width = cssW * dpr; canvas.height = cssH * dpr;
  canvas.style.width = cssW + 'px'; canvas.style.height = cssH + 'px';
  ann.width = canvas.width; ann.height = canvas.height;
  ann.style.width = canvas.style.width; ann.style.height = canvas.style.height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (snapshot) ctx.drawImage(snapshot, 0, 0, canvas.width, canvas.height);
  drawAnnsToCanvas(ann, idx, scaleUsed); // 註解立即以新倍率重畫，不跟著消失
  try {
    if (pg.imageDataUrl) {
      const img = await loadImage(pg.imageDataUrl);
      if (holder._renderSeq !== mySeq) return;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    } else if (!pg.blank && sources[pg.src]) {
      const page = await sources[pg.src].doc.getPage(pg.srcIndex + 1);
      if (holder._renderSeq !== mySeq) return;
      const off = document.createElement('canvas');
      off.width = canvas.width; off.height = canvas.height;
      const offCtx = off.getContext('2d');
      offCtx.fillStyle = '#fff'; offCtx.fillRect(0, 0, off.width, off.height);
      await renderPdfPageCropped(offCtx, page, vs, scaleUsed * dpr, off.width, off.height,
        { onTask: t => { holder._renderTask = t; }, isCurrent: () => holder._renderSeq === mySeq });
      if (holder._renderSeq !== mySeq) return; // 舊倍率畫完也不貼上
      holder._renderTask = null;
      ctx.drawImage(off, 0, 0);
    }
  } catch (e) {
    if (holder._renderSeq === mySeq) { holder.dataset.rendered = ''; holder._renderTask = null; }
    return;
  }
  if (holder._renderSeq !== mySeq) return;
  holder._hasBitmap = true;
  holder.dataset.rendered = String(scaleUsed);
  drawAnnsToCanvas(ann, idx, scaleUsed);
  if (scaleUsed !== scale && holder.isConnected) { // 首次渲染期間又縮放：接著畫最新倍率
    holder.dataset.rendered = '';
    renderSplitContPage(holder);
  }
}
function buildSplitContPane(paneName, parent) {
  let box = splitContContainer(paneName);
  if (!box) {
    box = document.createElement('div');
    box.id = paneName === 'main' ? 'split-main-cont' : 'split-side-cont';
    box.className = 'split-cont';
    box.dataset.pane = paneName;
    parent.appendChild(box);
    box.addEventListener('scroll', () => {
      if (!splitContinuous) return;
      let idx = 0;
      box.querySelectorAll('.split-cont-page').forEach(h => {
        if (h.offsetTop <= box.scrollTop + 90) idx = Number(h.dataset.idx);
      });
      if (paneName === 'main' && idx !== current) {
        current = idx; $('#page-input').value = idx + 1;
        $$('.thumb').forEach((t, j) => t.classList.toggle('current', j === idx));
      }
      if (paneName === 'side' && idx !== splitPage) {
        splitPage = idx;
        const input = $('#split-page-input'); if (input) input.value = idx + 1;
        const pnum = $('#pnum2');
        if (pnum) pnum.textContent = '分割區：第 ' + (idx + 1) + ' 頁（連續，可直接編輯）';
      }
    });
  }
  const keepTop = box.scrollTop;
  /* #434 observer 的 root 必須是該區捲動容器：以前用預設 viewport，
     rootMargin 被容器裁切擋住，下一頁沒預渲染，縮小露出時才從白開始畫。 */
  const observer = typeof IntersectionObserver !== 'undefined'
    ? new IntersectionObserver(entries => {
        entries.forEach(en => { if (en.isIntersecting) renderSplitContPage(en.target); });
      }, { root: box, rootMargin: '600px 0px' })
    : null;
  if (observer) splitContObservers.push(observer);
  /* #434 同文件同頁數且每頁身分未變：重用 holder，只改尺寸。
     以前每次縮放都 innerHTML='' 整批重建，已畫好的畫面被丟掉變全白，
     舊 holder 的渲染又取消不到、排隊拖慢最新倍率，偶爾白數秒才恢復。
     重用時舊 bitmap 以 CSS 即時縮放顯示，舊渲染先取消再排新渲染。 */
  const existing = [...box.querySelectorAll('.split-cont-page')];
  const reusable = existing.length === pages.length && pages.length > 0 &&
    existing.every((h, idx) => h.dataset.idx === String(idx) &&
      h._pageKey === splitContPageKey(pages[idx]) &&
      h._srcDoc === (sources[pages[idx].src] ? sources[pages[idx].src].doc : null));
  if (reusable) {
    existing.forEach((holder, idx) => {
      if (holder._hasBitmap) cancelSplitContHolder(holder); // 無畫面者讓首次渲染畫完墊底
      holder.dataset.rendered = '';
      const vs = pageViewSize(pages[idx]);
      const cssW = Math.round(vs.w * scale), cssH = Math.round(vs.h * scale);
      holder.style.width = cssW + 'px';
      holder.style.height = (cssH + 26) + 'px';
      for (const c of holder.querySelectorAll('canvas')) {
        c.style.width = cssW + 'px'; c.style.height = cssH + 'px';
      }
      if (observer) observer.observe(holder);
      else renderSplitContPage(holder);
    });
    box.scrollTop = keepTop;
    return box;
  }
  existing.forEach(cancelSplitContHolder); // 重建前先取消舊渲染，不留佇列
  box.innerHTML = '';
  pages.forEach((pg, idx) => {
    const vs = pageViewSize(pg);
    const holder = document.createElement('div');
    holder.className = 'split-cont-page';
    holder.dataset.idx = String(idx);
    holder.dataset.pane = paneName;
    holder._pageKey = splitContPageKey(pg);
    holder._srcDoc = sources[pg.src] ? sources[pg.src].doc : null;
    holder.style.width = Math.round(vs.w * scale) + 'px';
    holder.style.height = (Math.round(vs.h * scale) + 26) + 'px';
    holder.innerHTML = '<canvas class="page"></canvas><canvas class="ann"></canvas>' +
      '<div class="split-cont-pnum">第 ' + (idx + 1) + ' / ' + pages.length + ' 頁</div>';
    box.appendChild(holder);
    const ann = holder.querySelector('canvas.ann');
    bindPageOverlay(ann, () => idx, () => holder,
      () => drawAnnsToCanvas(ann, idx, scale, altDraft), () => box);
    holder.addEventListener('click', () => {
      if (paneName === 'main') { current = idx; $('#page-input').value = idx + 1; }
      else { splitPage = idx; const i2 = $('#split-page-input'); if (i2) i2.value = idx + 1; }
    });
    if (observer) observer.observe(holder);
    else renderSplitContPage(holder);
  });
  box.scrollTop = keepTop;
  return box;
}
function refreshSplitContinuous(preserve) {
  if (!splitContinuous || viewMode !== 'split') return;
  splitContObservers.forEach(o => o.disconnect());
  splitContObservers = [];
  $('#page-holder').hidden = true;
  $('#page-holder2').hidden = true;
  const main = buildSplitContPane('main', $('#viewer'));
  const side = buildSplitContPane('side', $('#split-scroll'));
  main.hidden = false; side.hidden = false;
  if (!preserve) {
    scrollSplitContTo('main', current);
    scrollSplitContTo('side', splitPage);
  }
  const btn = $('#split-cont-btn');
  if (btn) btn.classList.toggle('active', splitContinuous);
}
function teardownSplitContinuous() {
  splitContObservers.forEach(o => o.disconnect());
  splitContObservers = [];
  ['split-main-cont', 'split-side-cont'].forEach(id => {
    const el = document.getElementById(id); if (!el) return;
    // #434 離開模式先取消還在畫的渲染，不讓它排隊拖慢下一個模式
    el.querySelectorAll('.split-cont-page').forEach(cancelSplitContHolder);
    el.hidden = true;
  });
  const holder = $('#page-holder'); if (holder) holder.hidden = false;
  const btn = $('#split-cont-btn'); if (btn) btn.classList.remove('active');
}
function setSplitContinuous(on) {
  splitContinuous = !!on;
  if (splitContinuous) {
    ensureSplitDom();
    $('#split-scroll').appendChild($('#page-holder2'));
    $('#split-pane').hidden = false;
    $('#split-divider').hidden = false;
    applySplitLayout();
    // 倍率以較窄的一區符合寬度，兩區都不裁切
    const vs = pageViewSize(curPage());
    const availW = Math.min($('#viewer').clientWidth || 600,
      ($('#split-scroll').clientWidth || 600));
    const fit = clampScale((availW - 44) / vs.w);
    if (scale > fit * 1.02) scale = fit;
    refreshSplitContinuous(false);
    status('分割＋連續瀏覽：主區第 ' + (current + 1) + ' 頁、分割區第 ' +
      (splitPage + 1) + ' 頁，兩區各自連續捲動');
  } else {
    teardownSplitContinuous();
    renderPage();
    status('分割檢視（連續關閉）：主區第 ' + (current + 1) +
      ' 頁，分割區第 ' + (splitPage + 1) + ' 頁');
  }
  syncViewModeButtons();
}
function applySplitLayout() {
  const wrap = $('#viewer-wrap');
  const viewer = $('#viewer');
  wrap.classList.toggle('split-row', viewMode === 'split' && splitOrient === 'row');
  wrap.classList.toggle('split-col', viewMode === 'split' && splitOrient === 'col');
  if (viewMode === 'split') {
    viewer.style.flex = '0 0 ' + (splitRatio * 100) + '%';
    const btn = $('#split-orient-btn');
    if (btn) btn.textContent = splitOrient === 'row' ? '上下分割' : '左右分割';
  } else {
    viewer.style.flex = '';
  }
}
function syncViewModeButtons() {
  const map = { '#sb-single': viewMode === 'single',
    '#sb-scroll': viewMode === 'scroll' || (viewMode === 'split' && splitContinuous),
    '#sb-two': viewMode === 'two',
    '#sb-two-scroll': viewMode === 'two-scroll',
    '#sb-split': viewMode === 'split',
    '#btn-singlepage': viewMode === 'single',
    '#btn-scroll': viewMode === 'scroll' || (viewMode === 'split' && splitContinuous),
    '#btn-twopage': viewMode === 'two',
    '#btn-two-scroll': viewMode === 'two-scroll',
    '#btn-split': viewMode === 'split' };
  for (const [sel, on] of Object.entries(map)) {
    const b = $(sel); if (b) b.classList.toggle('active', on);
  }
}
function setViewMode(mode) {
  if (!['single', 'two', 'scroll', 'two-scroll', 'split'].includes(mode)) return;
  if (!pages.length && mode !== 'single') { status('請先開啟 PDF'); return; }
  if (mode === 'scroll' || mode === 'two-scroll') {
    if (viewMode === 'split') { setSplitContinuous(!splitContinuous); return; }
    if (viewMode === mode && document.querySelector('#scroll-view')) {
      syncViewModeButtons(); return;
    }
    if (window.__scrollModeCtl) window.__scrollModeCtl.enter(mode === 'two-scroll' ? 2 : 1);
    else status('連續捲動尚未載入，請稍候再試');
    status(mode === 'two-scroll' ? '雙頁連續瀏覽：兩頁一列連續捲動，可選字與編輯'
      : '單頁連續瀏覽：逐頁連續捲動，可選字與編輯');
    return;
  }
  const prev = viewMode;
  if (mode === 'split' && (prev === 'scroll' || prev === 'two-scroll')) splitContinuous = true; // 連續中按分割=分割+連續
  if (mode !== 'split' && splitContinuous) { splitContinuous = false; teardownSplitContinuous(); }
  viewMode = mode; viewModeGen++;
  if (prev === 'scroll' || prev === 'two-scroll' || document.querySelector('#scroll-view')) {
    // 先把目標模式寫入狀態再離開連續，exit 過程不得把狀態改回 single
    if (window.__scrollModeCtl) window.__scrollModeCtl.exit({ keepState: true });
    else if (window.ScrollView) window.ScrollView.exit({ keepState: true });
  }
  const wrap = $('#viewer-wrap');
  if (mode === 'split') {
    if (prev !== 'split') {
      splitPage = Math.min(pages.length - 1, current + 1);
      if (splitPage === current && pages.length > 1) splitPage = current - 1;
    }
    const pane = ensureSplitDom();
    $('#split-scroll').appendChild($('#page-holder2'));
    pane.hidden = false;
    $('#split-divider').hidden = false;
  } else {
    const pane = $('#split-pane');
    if (pane) { pane.hidden = true; $('#split-divider').hidden = true; }
    $('#viewer').appendChild($('#page-holder2'));
  }
  applySplitLayout();
  if (mode === 'split' && splitContinuous) { setSplitContinuous(true); return; }
  syncViewModeButtons();
  $('#btn-twopage').classList.toggle('active', mode === 'two');
  $('#btn-split').classList.toggle('active', mode === 'split');
  const coverBtn = $('#btn-cover-alone');
  if (coverBtn) coverBtn.classList.toggle('active', coverAlone);
  /* 倍率：切換模式保留目前倍率（wang：雙頁 103% 切連續/單頁被放大 206%），
     只有放不下新模式（雙頁並排/分割半寬）才縮到符合寬度，確保不裁切。 */
  resetZoomPadding();
  wrap.scrollLeft = 0; wrap.scrollTop = 0;
  const viewerEl = $('#viewer'); viewerEl.scrollLeft = 0; viewerEl.scrollTop = 0;
  const ss = $('#split-scroll'); if (ss) { ss.scrollLeft = 0; ss.scrollTop = 0; }
  if (pages.length) {
    const vs = pageViewSize(curPage());
    const across = pagesAcross();
    const avail = paneAvail();
    const fitScale = clampScale((avail.w - 44 - (across - 1) * 18) / (vs.w * across));
    if (scale <= fitScale * 1.02) {
      fitMode = Math.abs(scale - fitScale) / fitScale < 0.02 ? 'width' : null;
      renderPage();
    } else fitWidth();
  } else renderPage();
  requestAnimationFrame(() => { if (fitMode === 'width') fitWidth(); });
  status(mode === 'two'
    ? '雙頁檢視：第 ' + (current + 1) + (secondPageIndex() >= 0
        ? '、' + (secondPageIndex() + 1) + ' 頁並排' : ' 頁（封面單獨）')
    : mode === 'split'
      ? '分割檢視（' + (splitOrient === 'row' ? '左右' : '上下') +
        '）：主區第 ' + (current + 1) + ' 頁，分割區第 ' + (splitPage + 1) +
        ' 頁，兩區可獨立捲動，拖分割線調整比例'
      : '單頁檢視：第 ' + (current + 1) + ' 頁');
}

function refreshAll() {
  buildThumbs(); renderPage();
  /* #459 連續捲動版面不會自己重算：新增/刪除/插入/移動頁面後，
     新頁不在版面內就不會顯示（雙頁連續右邊空白）。頁面清單有變
     才重建版面並捲到目前頁，沒變不動（見 ScrollView.refreshPages）。 */
  if (window.ScrollView && window.ScrollView.refreshPages) window.ScrollView.refreshPages();
}
/* v12.1 工作階段還原：舊版直接套用儲存倍率（103%）且不歸零捲動，
   實機一打開頁頂/右側被切。還原只保留頁碼，倍率一律重新符合寬度。 */
function restoreView(page, storedScale) {
  if (!pages.length) return;
  current = Math.max(0, Math.min(pages.length - 1, page || 0));
  resetZoomPadding();
  const wrap = $('#viewer-wrap');
  wrap.scrollLeft = 0; wrap.scrollTop = 0;
  fitWidth();
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (fitMode === 'width') fitWidth();
    wrap.scrollLeft = 0; wrap.scrollTop = 0;
  }));
  void storedScale;
}
const TOOL_LABEL = { select: '選取工具', editannot: '編輯註解工具（點選註解編輯）', hand: '手形（拖曳平移）', zoomtool: '縮放（框選放大，Alt 縮小）', editobjects: '編輯所有內容物件（點頁面物件選取）', editimage: '編輯既有圖片（點頁面圖片開啟圖片編輯器）', textsel: '選取文字（拖曳流動選取，雙擊選詞）', edittext: '編輯文字（點文字區塊原地編輯）',
  typewriter: '打字機', text: '文字框', cover: '覆蓋改字（拖曳框選）', highlight: '螢光筆（拖曳選字標記）', underline: '底線（拖曳選字標記）', strikethrough: '刪除線（拖曳選字標記）', freehand: '手繪',
  rect: '矩形', ellipse: '橢圓', line: '直線', arrow: '箭頭', polygon: '多邊形（逐點點擊，雙擊完成）',
  polyline: '折線（逐點點擊，雙擊完成）', cloud: '雲朵（拖曳框選）', note: '便利貼', callout: '標註（先點目標再拖出文字框）',
  stamp: '蓋章', placeholder: '簽名提示框', attachann: '附件註解', link: '連結（拖曳框選）', redact: '標記遮蔽（拖曳框選）',
  snapshot: '快照（拖曳框選）', loupe: '放大鏡（滑鼠移到頁面上放大）', crop: '裁切（拖曳框選）', measureDist: '測量距離（點兩點，雙擊完成）',
  measurePerim: '測量周長（逐點點擊）', measureArea: '測量面積（逐點點擊）',
  measureAngle: '測量角度（依序點起點、頂點、終點）', measureRadius: '測量半徑與直徑（先點圓心再點圓周）',
  fieldText: '建立文字欄位（拖曳）', fieldCheck: '建立勾選框（拖曳）', fieldDropdown: '建立下拉選單（拖曳）',
  fieldRadio: '建立單選鈕（拖曳）', fieldButton: '建立按鈕（拖曳）', fieldList: '建立清單方塊（拖曳）', fieldSignature: '建立簽名欄位（拖曳）',
  table: '表格（拖曳畫出表格，點格打字）', proofInsert: '校對：插入文字（點插入位置）', proofReplace: '校對：取代文字（拖曳框選原文）', proofDelete: '校對：刪除文字（拖曳框選）', proofCorrect: '校對：修正文字（拖曳框選）', freehighlight: '自由螢光（自由拖曳塗抹）' };
function syncToolHighlight(t) {
  // 同一 tool 在同一面板有多顆按鈕（如選取工具/編輯註解工具/選擇）時，
  // 每個面板只亮第一顆，避免同時高亮（#15）；split-item 不參與高亮。
  const litPanels = new Set();
  $$('.tool').forEach(b => {
    let on = b.dataset.tool === t && !b.classList.contains('split-item');
    if (on) {
      const panel = b.closest('.panel') || b.parentElement;
      if (litPanels.has(panel)) on = false; else litPanels.add(panel);
    }
    b.classList.toggle('active', on);
  });
  const lb = $('#btn-loupe');
  if (lb) lb.classList.toggle('active', t === 'loupe');
}
function setTool(t) {
  tool = t;
  cancelPoly();
  /* #145 工具互斥：放大鏡是滑鼠工具之一，與快照/手形/繪圖等
     共用同一 tool 狀態。切到任何其他工具即關放大鏡並清圓圈；
     開放大鏡（setTool('loupe')）即解除先前工具與其草稿框。
     舊版 loupeOn 獨立開關，可與快照同時亮、框與圓同時存在。 */
  loupeOn = t === 'loupe';
  const loupeBtn = $('#btn-loupe');
  if (loupeBtn) {
    loupeBtn.classList.toggle('active', loupeOn);
    loupeBtn.setAttribute('aria-pressed', loupeOn ? 'true' : 'false');
  }
  if (!loupeOn) { const lp = $('#loupe'); if (lp) lp.hidden = true; }
  /* 工具狀態唯一：同一工具在多個面板/分割選單有入口時，每個面板
     只高亮第一個入口（分割選單項目不高亮），可見面板永遠只有一個高亮。
     舊 bug：選取工具與編輯註解工具同為 data-tool=select，兩顆同時亮。 */
  const seenPanels = new Set();
  $$('.tool').forEach(b => {
    let on = false;
    if (((b.dataset.tool === t) || (t === 'editimage' && b.dataset.act === 'image')) && !b.classList.contains('split-item')) {
      const panel = b.closest('.panel');
      const key = panel ? panel.dataset.panel : '';
      if (!seenPanels.has(key)) { seenPanels.add(key); on = true; }
    }
    b.classList.toggle('active', on);
    if (b.classList.contains('rb-lg') || b.classList.contains('rb-sm'))
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  if (t === 'highlight' && $('#opt-color').value === '#d32f2f') $('#opt-color').value = '#ffee58';
  $('#overlay').style.cursor = ({select:'default',editannot:'default',hand:'grab',zoomtool:'zoom-in',loupe:'zoom-in',textsel:'text',highlight:'text',underline:'text',strikethrough:'text',edittext:'text',text:'text',typewriter:'text',editobjects:'default',editimage:'pointer'})[t] || 'crosshair';
  const label = TOOL_LABEL[t] || t;
  const GUIDE = { editimage: '請點頁面上的既有圖片，會開啟圖片編輯器',
    editobjects: '請點頁面文字、線條/形狀或圖片，自動辨識並編輯',
    select: '請點選物件/註解選取（Shift 多選）' };
  status('工具：' + label + (GUIDE[t] ? ' — ' + GUIDE[t] : ''));
  const tl = $('#tool-label');
  if (tl) { tl.textContent = '工具：' + label; tl.dataset.tool = t; }
  if (typeof renderFormLayer === 'function') renderFormLayer();
  if (t === 'highlight' && $('#opt-color').value === '#d32f2f')
    $('#opt-color').value = (store.prefs && store.prefs.highlightColor) || '#ffee58';
  drawOverlay();
}
/* #95 工具狀態殘留：切到 AI/搜尋/書籤/列印/偏好等非繪圖功能時，
   解除標註/箭頭/形狀等繪圖工具，避免回文件拖曳誤新增物件。
   選取/手形/選取文字/編輯註解是安全工具，保留。
   快照是唯讀複製、不新增物件，也保留：建立空白文件/切分頁/開 AI 面板
   若把快照工具靜默解除，使用者拖曳只會變選字，看起來像快照失敗
   （wang 實機：空白文件建立後快照失敗）。 */
const SAFE_TOOLS = ['select', 'editannot', 'hand', 'textsel', 'snapshot'];
function disarmDrawingTool(next) {
  if (!SAFE_TOOLS.includes(tool)) setTool(next || 'select');
  else if (next && tool !== next) setTool(next);
}
async function deleteSelected() {
  const teEd5 = window.TextEdit && window.TextEdit.editor;
  if (teEd5 && teEd5.draftAnn && teEd5.draftAnn.id === selectedId) {
    if (store.prefs && store.prefs.confirmDelete) {
      const okDel = await showModal('刪除註解', '<p>確定刪除選取的註解？</p>');
      if (!okDel) return;
    }
    window.TextEdit.deleteEditing();
    return;
  }
  if (selectedVectors.length || multiSel.size) {
    pushHistory();
    const nVec = selectedVectors.length;
    selectedVectors.forEach(x => {
      if (pages[x.pageIdx]) applyVectorEdit(x.pageIdx, x.shape, { delete: true });
    });
    if (multiSel.size) {
      const ids = new Set(multiSel);
      pages.forEach(pg => { pg.anns = pg.anns.filter(a => !ids.has(a.id)); });
      selectedId = null; multiSel.clear(); buildAnnotList(); buildFormPanel();
    }
    setVectorSelection([]);
    status('已刪除 ' + nVec + ' 個向量線條／箭頭' + (multiSel.size ? '' : '') +
      '（原處無殘留預覽），存檔時真移除；Ctrl+Z 可復原');
    drawOverlay(); updateProps(); return;
  }
  if (!pages.length || (selectedId == null && !multiSel.size)) { status('請先用「選取」點選一個註解'); return; }
  if (store.prefs && store.prefs.confirmDelete) {
    const okDel = await showModal('刪除註解', '<p>確定刪除選取的註解？</p>');
    if (!okDel) return;
  }
  pushHistory();
  const ids = multiSel.size ? multiSel : new Set([selectedId]);
  pages.forEach(pg => {
    /* #435 刪除重開還原的表格：來源向量還在，留白底遮蓋才真的消失 */
    const covers = (pg.anns || [])
      .filter(a => ids.has(a.id) && a.type === 'table' && a._restoredRect)
      .map(a => ({ id: uid++, type: 'cover', text: '', size: 12,
        color: '#000000', bg: '#ffffff',
        x: a._restoredRect.x - 1, y: a._restoredRect.y - 1,
        w: a._restoredRect.w + 2, h: a._restoredRect.h + 2 }));
    pg.anns = pg.anns.filter(a => !ids.has(a.id)).concat(covers);
  });
  selectedId = null; multiSel.clear();
  drawOverlay(); buildAnnotList(); buildFormPanel(); updateProps();
  status('已刪除');
}

/* ---------- 匯出 / 儲存 ---------- */
async function buildOutput(onlyIndices, extraOpts) {
  if (!fontBytes) fontBytes = await window.api.readFont();
  return window.ExportCore.buildPdf(Object.assign({
    PDFLib, fontkit: window.fontkit, fontBytes,
    sources: sources.map(s => s.bytes),
    sourceFields: sources.map(s => s.fields),
    pages, formValues, metadata,
    newFieldValues: extras.newFieldValues,
    watermark: extras.watermark, headerFooter: extras.headerFooter,
    pageNumber: extras.pageNumber, removeHeaderFooter: extras.removeHeaderFooter,
    bookmarks: extras.bookmarks, attachments: extras.attachments,
    flattenForms: $('#opt-flatten').checked,
    optimize: !!(store.prefs && store.prefs.optimizeOnSave),
    embedSubset: !store.prefs || store.prefs.embedFonts !== false,
    docLanguage: (store.prefs && store.prefs.docLanguage) || '',
    organization: (store.prefs && store.prefs.organization) || '',
    icc: extras.icc || null, tags: extras.tags || null,
    onlyIndices: onlyIndices || null
  }, extraOpts || {}));
}
function defaultSaveName(suffix) {
  const base = metadata.title || (sources[0] ? sources[0].name.replace(/\.pdf$/i, '') : '文件');
  return base + (suffix || '-編輯後') + '.pdf';
}
let coverWarned = false;
let fontSubstWarnedKey = '';
async function saveAs(onlyIndices, defaultName, extraOpts, transform) {
  if (!pages.length) { status('請先開啟 PDF'); return null; }
  const redactCount = pages.reduce((n, pg) => n + (pg.anns || []).filter(a => a.type === 'redact').length, 0);
  if (redactCount) {
    const okRedact = await showModal('⚠️ 遮蔽尚未套用，文字仍可被擷取',
      '<p>這份文件有 ' + redactCount + ' 個「標記遮蔽」黑框，但還沒有套用。</p>' +
      '<p><b>直接存檔的話，黑框下面的原文仍然存在，別人用複製/搜尋就能讀出來。</b></p>' +
      '<p>建議先按「取消存檔」，到「保護 → 套用遮蔽」永久移除後再存檔。</p>',
      '我了解風險，仍要存檔');
    if (!okRedact) { status('已取消存檔：請先套用遮蔽'); return null; }
  }
  if ((!store.prefs || store.prefs.warnCoverText !== false) && !coverWarned && pages.some(pg => (pg.anns || []).some(a => a.type === 'cover' || a.type === 'textblock'))) {
    coverWarned = true;
    const okWarn = await showModal('編輯文字將真改寫',
      '<p>這份文件有「編輯文字/覆蓋改字」修改。存檔時程式會把編輯區塊的舊文字' +
      '自 PDF 內容串流真正移除，再寫入新字，舊內容搜尋不到。</p>' +
      '<p>少數複雜頁面（文字藏在表單物件內）可能移除不到，屆時會保留遮蓋並跳出警告；' +
      '機密內容仍建議用「標記遮蔽 → 套用遮蔽」。</p>',
      '了解，繼續存檔');
    if (!okWarn) { status('已取消存檔'); return null; }
  }
  /* #358 字型存檔誠實提醒：標註選了非預設 Windows 字型，畫面用該字型，
     但存檔嵌入的是內建繁中字型（不嵌入 Windows 字型檔），先明說再存。 */
  const substFonts = window.V8Core ? window.V8Core.substitutedFontLabels(pages) : [];
  const substKey = substFonts.join('、');
  if (substFonts.length && fontSubstWarnedKey !== substKey) {
    const okFont = await showModal('字型存檔提醒',
      '<p>這份文件有標註/編輯文字使用下列字型：</p>' +
      '<p><b>' + substFonts.map(esc).join('、') + '</b></p>' +
      '<p>畫面會用所選的 Windows 內建字型顯示；存檔/匯出 PDF 時，文字以程式內建繁中字型嵌入，不會嵌入 Windows 字型檔本身，開啟端看到的會是替代字型，字形可能與畫面略有不同。</p>',
      '了解，繼續存檔');
    if (!okFont) { status('已取消存檔'); return null; }
    fontSubstWarnedKey = substKey;
  }
  status('產生 PDF 中…');
  try {
    let bytes = await buildOutput(onlyIndices, extraOpts);
    if (transform) bytes = await transform(bytes);
    const saved = await window.api.savePdf(bytes, defaultName || defaultSaveName());
    const keepWorking = !!(extraOpts && extraOpts.keepWorkingFile);
    if (saved && !onlyIndices && !keepWorking && sources[0] && /[\\/]/.test(String(saved))) {
      // 另存後更新原路徑，後續 Ctrl+S 存到新位置（#7）
      sources[0].path = String(saved);
      sources[0].name = String(saved).split(/[\\/]/).pop();
    }
    if (saved && !onlyIndices && !keepWorking) markClean();
    status(saved ? '已儲存：' + saved : '已取消儲存');
    return saved;
  } catch (err) {
    console.error(err);
    status('儲存失敗：' + errText(err));
    return null;
  }
}
function parsePageRange(text, total) {
  const out = [];
  String(text || '').split(/[,，]/).forEach((part) => {
    const m = part.trim().match(/^(\d+)\s*-\s*(\d+)$/);
    if (m) {
      const a = Math.max(1, +m[1]), b = Math.min(total, +m[2]);
      for (let i = a; i <= b; i++) out.push(i - 1);
    } else if (/^\d+$/.test(part.trim())) {
      const v = +part.trim();
      if (v >= 1 && v <= total) out.push(v - 1);
    }
  });
  return out;
}
/* 列印對話框（#58 重新設計）：左設定（印表機/份數/雙面/範圍/縮放/進階）
   右即時預覽（紙張 mm/縮放%/頁碼導覽）。在本程式內選印表機直接送印，
   不跳外部 PDF 程式。邏輯在 print-core.js。 */

/* 對話框自由拉伸（#106 列印、#159 AI 書籤預覽共用）：右/下/右下角拖曳，
   記住大小（storageKey 分開存，互不干擾）。opts 可給 minW/minH 與
   defaultW/defaultH（無記憶大小時的初始尺寸）。 */
function setupModalResize(modal, opts) {
  const o = opts || {};
  const minW = o.minW || 720, minH = o.minH || 520;
  const storageKey = o.storageKey || 'printModalSize';
  const onResize = o.onResize || null;
  modal.classList.add('modal-resizable');
  modal.style.setProperty('--modal-min-w', minW + 'px');
  modal.style.setProperty('--modal-min-h', minH + 'px');
  let sized = false;
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
    if (saved && saved.w >= minW && saved.h >= minH) {
      modal.style.width = Math.min(saved.w, window.innerWidth * 0.98) + 'px';
      modal.style.height = Math.min(saved.h, window.innerHeight * 0.96) + 'px';
      sized = true;
    }
  } catch (e) { /* 忽略損壞的偏好 */ }
  if (!sized && (o.defaultW || o.defaultH)) {
    if (o.defaultW)
      modal.style.width = Math.max(Math.min(minW, window.innerWidth * 0.98),
        Math.min(o.defaultW, window.innerWidth * 0.98)) + 'px';
    if (o.defaultH)
      modal.style.height = Math.max(Math.min(minH, window.innerHeight * 0.96),
        Math.min(o.defaultH, window.innerHeight * 0.96)) + 'px';
  }
  const handles = ['e', 's', 'se'].map(dir => {
    const h = document.createElement('div');
    h.className = 'modal-resize-handle handle-' + dir;
    h.dataset.dir = dir;
    h.title = '拖曳調整視窗大小';
    modal.appendChild(h);
    return h;
  });
  let dragState = null, raf = 0;
  const schedule = () => {
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; if (onResize) onResize(); });
  };
  const onMove = e => {
    if (!dragState) return;
    const w = dragState.dir.includes('e')
      ? Math.max(Math.min(minW, window.innerWidth * 0.98),
          Math.min(window.innerWidth * 0.98, dragState.w + e.clientX - dragState.x))
      : dragState.w;
    const h = dragState.dir.includes('s')
      ? Math.max(Math.min(minH, window.innerHeight * 0.96),
          Math.min(window.innerHeight * 0.96, dragState.h + e.clientY - dragState.y))
      : dragState.h;
    modal.style.width = w + 'px';
    modal.style.height = h + 'px';
    schedule();
  };
  const onUp = () => {
    if (!dragState) return;
    dragState = null;
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerup', onUp);
    try {
      localStorage.setItem(storageKey, JSON.stringify(
        { w: modal.offsetWidth, h: modal.offsetHeight }));
    } catch (e) { /* 儲存失敗不擋操作 */ }
    schedule();
  };
  handles.forEach(h => h.addEventListener('pointerdown', e => {
    e.preventDefault(); e.stopPropagation();
    dragState = { dir: h.dataset.dir, x: e.clientX, y: e.clientY,
      w: modal.offsetWidth, h: modal.offsetHeight };
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp);
  }));
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
  if (ro) ro.observe(modal);
  return () => {
    if (ro) ro.disconnect();
    if (raf) cancelAnimationFrame(raf);
    handles.forEach(h => h.remove());
    modal.classList.remove('modal-resizable');
    modal.style.width = ''; modal.style.height = '';
    modal.style.removeProperty('--modal-min-w');
    modal.style.removeProperty('--modal-min-h');
  };
}
/* 列印視窗拉伸（#106）：沿用共用機制，大小存 printModalSize */
function setupPrintModalResize(modal, onResize) {
  return setupModalResize(modal,
    { storageKey: 'printModalSize', minW: 720, minH: 520, onResize });
}
async function printDoc() {
  if (!pages.length) { status('請先開啟 PDF'); return; }
  let printers = [];
  try { printers = await window.api.listPrinters(); } catch (e) { printers = []; }
  const printerOpts = printers.length
    ? printers.map(p => '<option value="' + escapeAttr(p.name) + '"' +
        (p.isDefault ? ' selected' : '') + '>' + esc(p.displayName || p.name) +
        (p.isDefault ? '（預設）' : '') + '</option>').join('')
    : '<option value="">（找不到印表機，將用系統預設）</option>';
  const body =
    '<div class="print-layout"><div class="print-settings">' +
    '<fieldset><legend>印表機</legend>' +
    '<div class="row"><label>名稱</label><select id="pr-printer">' + printerOpts + '</select></div>' +
    '<div class="row"><label>份數</label><input id="pr-copies" type="number" value="' + (store.prefs.printCopies || 1) + '" min="1" max="99">' +
    '<label class="chk"><input id="pr-collate" type="checkbox" checked> 逐份列印</label></div>' +
    '<div class="row"><label>雙面列印</label><select id="pr-duplex">' +
    '<option value="none">單面</option><option value="long">雙面（長邊）</option>' +
    '<option value="short">雙面（短邊）</option></select></div></fieldset>' +
    '<fieldset><legend>頁面範圍</legend>' +
    '<div class="row seg" id="pr-range-seg">' +
    '<button type="button" data-v="all" class="on">全部</button>' +
    '<button type="button" data-v="current">當前：' + (current + 1) + '</button>' +
    '<button type="button" data-v="custom">自定義</button></div>' +
    '<div class="row"><label>自定義</label><input id="pr-custom" type="text" placeholder="如 1-3,5,8-"></div>' +
    '<div class="row"><label>子集合</label><select id="pr-subset"><option value="all">全部</option>' +
    '<option value="odd">奇數頁</option><option value="even">偶數頁</option></select>' +
    '<label class="chk"><input id="pr-reverse" type="checkbox"> 反向順序</label></div>' +
    '<p class="hint" id="pr-range-info"></p></fieldset>' +
    '<fieldset><legend>頁面排布與縮放</legend>' +
    '<div class="row"><label>縮放類型</label><select id="pr-type">' +
    '<option value="fit"' + ((store.prefs.printFit || 'fit') === 'fit' ? ' selected' : '') + '>符合印表機邊界</option>' +
    '<option value="none"' + (store.prefs.printFit === 'actual' ? ' selected' : '') + '>無（實際大小）</option>' +
    '<option value="shrink">拉遠（只縮小）</option><option value="custom">自定義</option>' +
    '<option value="tile">分塊（大圖切多張）</option><option value="nup">每張多頁</option>' +
    '<option value="booklet">小冊子</option></select></div>' +
    '<div class="row"><label>頁面縮放 %</label><input id="pr-zoom" type="number" value="100" min="10" max="400">' +
    '<label>多頁</label><select id="pr-nup"><option value="2x1">2 合 1</option>' +
    '<option value="2x2" selected>4 合 1</option><option value="3x3">9 合 1</option></select></div>' +
    '<div class="row"><label>紙張</label><select id="pr-paper">' +
    '<option value="a4">A4</option><option value="a3">A3</option><option value="a5">A5</option>' +
    '<option value="letter">Letter</option><option value="legal">Legal</option></select>' +
    '<label>方向</label><select id="pr-orient"><option value="auto">自動</option>' +
    '<option value="portrait">直向</option><option value="landscape">橫向</option></select></div>' +
    '<label class="chk"><input id="pr-autorotate" type="checkbox" checked> 自動旋轉</label>' +
    '<label class="chk"><input id="pr-center" type="checkbox" checked> 頁面自動置中</label>' +
    '<label class="chk"><input id="pr-nomargin" type="checkbox"> 忽略印表機邊距</label></fieldset>' +
    '<p class="hint" id="pr-booklet-hint" hidden>小冊子：自動用橫向紙左右拼兩頁，雙面請選「雙面（短邊）」，印好對折裝訂。縮放%與多頁設定不適用。</p>' +
    '<fieldset><legend>進階列印選項</legend>' +
    '<div class="row"><label>列印</label><select id="pr-content">' +
    '<option value="all">所有內容</option><option value="doc">文件（不含註解）</option></select></div>' +
    '<label class="chk"><input id="pr-asimage" type="checkbox" checked> 列印為圖像</label>' +
    '<label class="chk"><input id="pr-gray" type="checkbox"' + (store.prefs.printGrayscale ? ' checked' : '') + '> 灰階列印</label>' +
    '<label class="chk"><input id="pr-bw" type="checkbox"> 黑白列印</label></fieldset>' +
    '</div><div class="print-preview" title="滑鼠滾輪換頁">' +
    '<div class="pr-paper-label" id="pr-paper-label"></div>' +
    '<div class="pr-sheet" id="pr-sheet"><canvas id="pr-canvas"></canvas></div>' +
    '<div class="pr-nav"><button type="button" id="pr-prev">‹</button>' +
    '<span id="pr-nav-label"></span><button type="button" id="pr-next">›</button>' +
    '<span id="pr-scale-label"></span></div>' +
    '</div></div>';
  const modal = $('#modal');
  modal.classList.add('modal-wide');
  const okPromise = showModal('列印', body, '列印');
  const cleanupResize = setupPrintModalResize(modal, () => refreshPreview());
  let rangeKind = 'all', sheetIdx = 0, plan = null, previewSeq = 0;
  const pageSizes = pages.map(pg => { const vs = pageViewSize(pg); return { w: vs.w, h: vs.h }; });
  function readOpts() {
    const nup = ($('#pr-nup').value || '2x2').split('x').map(Number);
    return {
      total: pages.length, current, rangeKind,
      custom: $('#pr-custom').value, subset: $('#pr-subset').value,
      reverse: $('#pr-reverse').checked,
      copies: Math.max(1, Math.min(99, parseInt($('#pr-copies').value, 10) || 1)),
      collate: $('#pr-collate').checked,
      scaleType: $('#pr-type').value,
      zoom: parseFloat($('#pr-zoom').value) || 100,
      nupCols: nup[0], nupRows: nup[1],
      paper: $('#pr-paper').value, orient: $('#pr-orient').value,
      autoRotate: $('#pr-autorotate').checked,
      center: $('#pr-center').checked,
      ignoreMargins: $('#pr-nomargin').checked
    };
  }
  /* 灰階／黑白即時預覽與送印共用：灰階轉亮度，黑白再以門檻二值化 */
  function applyGrayBw(canvas, gray, bw) {
    if (!gray && !bw) return;
    const c = canvas.getContext('2d');
    const img = c.getImageData(0, 0, canvas.width, canvas.height);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const lum = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
      const v = bw ? (lum >= 160 ? 255 : 0) : lum;
      d[i] = d[i + 1] = d[i + 2] = v;
    }
    c.putImageData(img, 0, 0);
  }
  async function refreshPreview() {
    const seq = ++previewSeq;
    const opts = readOpts();
    plan = window.PrintCore.printPlan(opts, pageSizes);
    sheetIdx = Math.max(0, Math.min(sheetIdx, plan.sheets.length - 1));
    $('#pr-range-info').textContent = '共 ' + pages.length + ' 頁中已選取 ' +
      plan.indices.length + ' 頁，列印 ' + plan.sheets.length + ' 張紙';
    const booklet = opts.scaleType === 'booklet';
    $('#pr-zoom').disabled = booklet;
    /* 「多頁」（2合1/4合1…）只在「每張多頁」模式生效，其他縮放類型停用，
       免得選了 4 合 1 卻沒拼版、預覽也對不上 */
    $('#pr-nup').disabled = opts.scaleType !== 'nup';
    /* 「自定義」範圍輸入框只在範圍選自定義時啟用，選全部／當前時停用 */
    $('#pr-custom').disabled = rangeKind !== 'custom';
    const bh = $('#pr-booklet-hint'); if (bh) bh.hidden = !booklet;
    $('#pr-paper-label').textContent = '紙張：' + plan.sheet.name +
      ' (' + plan.sheet.mm[0] + ' x ' + plan.sheet.mm[1] + ' mm)' +
      (booklet ? '・小冊子左右拼版' : '');
    $('#pr-scale-label').textContent = '縮放：' + plan.scalePercent + '%';
    const sheet = plan.sheets[sheetIdx];
    $('#pr-nav-label').textContent = sheet
      ? '紙張 ' + (sheetIdx + 1) + ' / ' + plan.sheets.length +
        '（' + sheet.pages.map(i => i >= 0 ? '頁 ' + (i + 1) : '空白頁').join('｜') + '）'
      : '沒有頁面';
    const canvas = $('#pr-canvas');
    if (!canvas || !sheet) return;
    const previewBox = canvas.closest('.print-preview');
    /* 預覽跟著視窗大小：可用空間以預覽區實際大小為準（扣掉上方紙張標籤、
       下方導覽列與 padding），不再用固定 vh 上限卡住，拉大視窗紙張就放大 */
    const labelEl = $('#pr-paper-label'), navEl = canvas.closest('.print-preview')
      .querySelector('.pr-nav');
    const chromeH = (labelEl ? labelEl.offsetHeight + 8 : 0) +
      (navEl ? navEl.offsetHeight + 10 : 0) + 20;
    /* #142：下限不可大於實際可用空間，否則視窗縮小時紙張被算得比預覽區
       還大、底部頁碼列被截掉；紙張永遠縮到完整放進預覽區。 */
    const availW = Math.max(40, (previewBox ? previewBox.clientWidth : 440) - 20);
    const availH = Math.max(40, (previewBox && previewBox.clientHeight
      ? previewBox.clientHeight : window.innerHeight * 0.62) - chromeH);
    const W = Math.max(40, Math.floor(Math.min(availW, availH * plan.sheet.w / plan.sheet.h)));
    const H = Math.round(W * plan.sheet.h / plan.sheet.w);
    canvas.width = W; canvas.height = H;
    canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    /* 紙張標籤與下方導覽列跟紙張同寬置中，拉大視窗時一起跟著紙張走 */
    if (labelEl) labelEl.style.width = W + 'px';
    if (navEl) navEl.style.width = W + 'px';
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = '#999'; ctx.setLineDash([4, 3]);
    const mg = Math.max(6, 18 * W / plan.sheet.w);
    ctx.strokeRect(mg, mg, W - mg * 2, H - mg * 2); ctx.setLineDash([]);
    if (opts.scaleType === 'booklet') {
      ctx.strokeStyle = '#c4c9d1'; ctx.beginPath();
      ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, H); ctx.stroke();
      ctx.fillStyle = '#8a919c'; ctx.font = '11px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('對折線', W / 2, 14);
    }
    const k = W / plan.sheet.w;
    for (let ci = 0; ci < sheet.pages.length; ci++) {
      const idx = sheet.pages[ci];
      if (idx < 0) {
        const cw = W / plan.cols, ch = H / plan.rows;
        const bx = (ci % plan.cols) * cw, by = Math.floor(ci / plan.cols) * ch;
        ctx.fillStyle = '#f3f4f6'; ctx.fillRect(bx + 8, by + 8, cw - 16, ch - 16);
        ctx.fillStyle = '#8a919c'; ctx.font = '13px sans-serif'; ctx.textAlign = 'center';
        ctx.fillText('空白頁', bx + cw / 2, by + ch / 2);
        continue;
      }
      const pg = pages[idx];
      const ps = pageSizes[idx];
      const cellW = plan.sheet.w / plan.cols, cellH = plan.sheet.h / plan.rows;
      const sc = window.PrintCore.scaleFor(opts, ps.w, ps.h, cellW, cellH);
      const dw = ps.w * sc * k, dh = ps.h * sc * k;
      const col = ci % plan.cols, row = Math.floor(ci / plan.cols);
      let dx = col * cellW * k + (opts.center ? (cellW * k - dw) / 2 : 18);
      let dy = row * cellH * k + (opts.center ? (cellH * k - dh) / 2 : 18);
      if (sheet.tile) {
        const tm = opts.ignoreMargins ? 0 : 36, inset = tm / 2;
        dx = inset - (sheet.tile.index % sheet.tile.cols) * (cellW * k - tm);
        dy = inset - Math.floor(sheet.tile.index / sheet.tile.cols) * (cellH * k - tm);
      }
      try {
        const { canvas: pc } = await renderPageToCanvas(pg, Math.max(0.3, dw / ps.w));
        if (seq !== previewSeq) return; /* 拉伸中舊尺寸的繪製不要蓋掉新尺寸 */
        ctx.save();
        ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
        ctx.drawImage(pc, dx, dy, dw, dh);
        ctx.restore();
      } catch (e) { /* 預覽失敗留白 */ }
    }
    if (seq !== previewSeq) return;
    /* 灰階／黑白勾選即時反映在預覽紙張上 */
    applyGrayBw(canvas, $('#pr-gray').checked, $('#pr-bw').checked);
  }
  document.querySelectorAll('#pr-range-seg button').forEach(btn => {
    btn.addEventListener('click', () => {
      rangeKind = btn.dataset.v;
      document.querySelectorAll('#pr-range-seg button').forEach(b => b.classList.toggle('on', b === btn));
      sheetIdx = 0; refreshPreview();
    });
  });
  ['pr-custom','pr-subset','pr-reverse','pr-copies','pr-collate','pr-type','pr-zoom',
   'pr-nup','pr-paper','pr-orient','pr-autorotate','pr-center','pr-nomargin',
   'pr-gray','pr-bw'].forEach(id => {
    const el = document.getElementById(id);
    if (el) { el.addEventListener('change', refreshPreview); el.addEventListener('input', refreshPreview); }
  });
  $('#pr-prev').addEventListener('click', () => { sheetIdx--; refreshPreview(); });
  $('#pr-next').addEventListener('click', () => { sheetIdx++; refreshPreview(); });
  /* #141：預覽區滾輪換頁（向下下一張、向上上一張，到底停住不繞回）。
     只掛在右側預覽區，左側設定欄滾輪維持捲動設定、不換頁。
     觸控板小量 delta 累積到門檻才換一張，避免一次滑動跳很多張；
     Ctrl+滾輪（縮放手勢）不攔截。 */
  const previewEl = document.querySelector('.print-preview');
  if (previewEl) {
    let wheelAcc = 0, wheelIdle = 0, wheelTurnAt = 0;
    previewEl.addEventListener('wheel', e => {
      if (e.ctrlKey || !e.deltaY) return;
      e.preventDefault();
      if (Date.now() - wheelTurnAt < 250) return; // 換頁冷卻，觸控板一滑不跳多張
      const unit = e.deltaMode === 1 ? 16
        : e.deltaMode === 2 ? previewEl.clientHeight : 1;
      wheelAcc += e.deltaY * unit;
      clearTimeout(wheelIdle);
      wheelIdle = setTimeout(() => { wheelAcc = 0; }, 250);
      if (Math.abs(wheelAcc) < 50) return;
      const step = wheelAcc > 0 ? 1 : -1;
      wheelAcc = 0;
      const last = Math.max(0, (plan ? plan.sheets.length : 1) - 1);
      const next = Math.max(0, Math.min(last, sheetIdx + step));
      if (next !== sheetIdx) {
        sheetIdx = next; wheelTurnAt = Date.now(); refreshPreview();
      }
    }, { passive: false });
  }
  refreshPreview();
  const ok = await okPromise;
  cleanupResize();
  modal.classList.remove('modal-wide');
  if (!ok) return;
  const opts = readOpts();
  plan = window.PrintCore.printPlan(opts, pageSizes);
  if (!plan.indices.length) { status('列印範圍沒有頁面，請檢查自訂範圍'); return; }
  const printer = $('#pr-printer') ? $('#pr-printer').value : '';
  const duplex = $('#pr-duplex').value;
  const asImage = $('#pr-asimage').checked;
  const gray = $('#pr-gray').checked;
  const bw = $('#pr-bw').checked;
  const content = $('#pr-content').value;
  status('準備列印…');
  try {
    // 產生列印用 PDF（拼版/縮放/分塊），註解依內容選項
    const savedPages = pages;
    let bytes;
    if (content === 'doc') {
      const stripped = pages.map(pg => Object.assign({}, pg, { anns: [] }));
      bytes = await window.ExportCore.buildPdf({
        PDFLib, fontkit: window.fontkit, fontBytes: fontBytes || await window.api.readFont(),
        sources: sources.map(s => s.bytes), sourceFields: sources.map(s => s.fields),
        pages: stripped, formValues, metadata, onlyIndices: plan.order.filter(i => i >= 0)
      });
    } else {
      bytes = await buildOutput(plan.order.filter(i => i >= 0));
    }
    void savedPages;
    const type = opts.scaleType;
    if (type === 'nup' || type === 'booklet') {
      bytes = await window.ExportCore.imposePdf({ PDFLib, bytes,
        cols: plan.cols, rows: plan.rows, sheetW: plan.sheet.w, sheetH: plan.sheet.h,
        order: (() => { let n = 0; return plan.sheets.flatMap(sh =>
          sh.pages.map(i => i < 0 ? -1 : n++)); })() });
    } else if (type !== 'tile') {
      const zoom = type === 'custom' ? opts.zoom / 100
        : type === 'none' ? 1 : null;
      bytes = await window.ExportCore.imposePdf({ PDFLib, bytes, cols: 1, rows: 1,
        sheetW: plan.sheet.w, sheetH: plan.sheet.h, zoom });
    }
    /* PDF 虛擬印表機（Microsoft Print to PDF 等）：不要送給驅動程式，
       直接把拼版好的 PDF 跳存檔對話框存下來。舊路徑送圖像直印會失敗，
       且 Tauri 以字串 reject、前端讀 err.message 變成「undefined」。 */
    const virtualPdf = /(print\s+to\s+pdf|列印成\s*pdf|列印至\s*pdf|adobe\s+pdf|pdfcreator|pdf\s*虛擬印表機)/i.test(printer);
    if (virtualPdf && !gray && !bw) {
      const saved = await window.api.savePdf(bytes, defaultSaveName('-列印'));
      status(saved ? '已列印成 PDF：' + saved : '已取消列印成 PDF');
      return;
    }
    // 灰階／黑白走圖像路徑逐像素處理（預覽同效果）；未勾列印為圖像時也強制圖像路徑
    if (!asImage && !gray && !bw && window.__APP_RUNTIME__ !== 'tauri') {
      await window.api.printPdf(bytes, { printer, copies: 1, duplex });
      status('已送印' + (printer ? '到 ' + printer : '') + '（' + plan.sheets.length + ' 張紙）');
    } else {
      // Electron：每張紙渲染成圖像，silent 指定印表機列印
      const imgs = [];
      for (const sheet of plan.sheets) {
        const sheetCanvas = document.createElement('canvas');
        const dpiScale = 200 / 72;
        sheetCanvas.width = Math.round(plan.sheet.w * dpiScale);
        sheetCanvas.height = Math.round(plan.sheet.h * dpiScale);
        const sctx = sheetCanvas.getContext('2d');
        sctx.fillStyle = '#fff'; sctx.fillRect(0, 0, sheetCanvas.width, sheetCanvas.height);
        for (let ci = 0; ci < sheet.pages.length; ci++) {
          const idx = sheet.pages[ci];
          if (idx < 0) continue;
          const ps = pageSizes[idx];
          const cellW = plan.sheet.w / plan.cols, cellH = plan.sheet.h / plan.rows;
          const sc = window.PrintCore.scaleFor(opts, ps.w, ps.h, cellW, cellH);
          const { canvas: pc } = await renderPageToCanvas(pages[idx], sc * dpiScale);
          const col = ci % plan.cols, row = Math.floor(ci / plan.cols);
          let dx = col * cellW * dpiScale + (opts.center ? (cellW - ps.w * sc) / 2 * dpiScale : 0);
          let dy = row * cellH * dpiScale + (opts.center ? (cellH - ps.h * sc) / 2 * dpiScale : 0);
          if (sheet.tile) {
            const tm = opts.ignoreMargins ? 0 : 36;
            dx = -(sheet.tile.index % sheet.tile.cols) * (cellW - tm) * dpiScale;
            dy = -Math.floor(sheet.tile.index / sheet.tile.cols) * (cellH - tm) * dpiScale;
          }
          if (gray) sctx.filter = 'grayscale(1)';
          sctx.drawImage(pc, dx, dy);
          sctx.filter = 'none';
        }
        applyGrayBw(sheetCanvas, gray, bw);
        imgs.push(sheetCanvas.toDataURL('image/png'));
      }
      const html = '<!DOCTYPE html><html><head><meta charset="utf-8"><style>' +
        '@page{size:' + plan.sheet.mm[0] + 'mm ' + plan.sheet.mm[1] + 'mm;margin:0}' +
        'body{margin:0}img{width:100vw;height:100vh;object-fit:contain;page-break-after:always}' +
        '</style></head><body>' + imgs.map(src => '<img src="' + src + '">').join('') + '</body></html>';
      if (virtualPdf) {
        /* 灰階／黑白列印成 PDF：把處理好的紙張圖像組回 PDF 存檔，效果與預覽一致 */
        const out = await PDFLib.PDFDocument.create();
        for (const src of imgs) {
          const png = await out.embedPng(Uint8Array.from(atob(src.split(',')[1]),
            ch => ch.charCodeAt(0)));
          const pg = out.addPage([plan.sheet.w, plan.sheet.h]);
          pg.drawImage(png, { x: 0, y: 0, width: plan.sheet.w, height: plan.sheet.h });
        }
        const saved = await window.api.savePdf(await out.save(), defaultSaveName('-列印'));
        status(saved ? '已列印成 PDF：' + saved : '已取消列印成 PDF');
        return;
      }
      if (window.__APP_RUNTIME__ === 'tauri') {
        // 圖像直印：不依賴預設 PDF 程式的 PrintTo（#58 實機無動作修正）
        status('送印中…（' + imgs.length + ' 張紙）');
        const res = await window.api.printImages(imgs, { printer, copies: 1, duplex,
          landscape: plan.sheet.landscape });
        status('已送印' + (printer ? '到 ' + printer : '') + '（' + plan.sheets.length + ' 張紙）');
        void res;
        return;
      }
      await window.api.printHtml({ html, printer, copies: 1, duplex,
        landscape: plan.sheet.landscape,
        pageSize: { width: Math.round(plan.sheet.mm[0] * 1000), height: Math.round(plan.sheet.mm[1] * 1000) } });
      status('已送印' + (printer ? '到 ' + printer : '') + '（' + plan.sheets.length + ' 張紙）');
    }
  } catch (err) {
    /* Tauri invoke 失敗以字串 reject（不是 Error），err.message 會是 undefined */
    const msg = errText(err);
    status('列印失敗：' + msg); alert('列印失敗：' + msg);
  }
}
async function extractAllText(indices) {
  const out = [];
  for (const i of indices) out.push(await pageLines(pages[i]));
  return out;
}

/* 無文字層（整頁圖片/掃描）時 OCR 取得帶座標的詞，供 Word/Excel 匯出；
   不再靜默產出只有標題的空檔（#238 報價單範例）。 */
async function ocrItemsForExport(pg) {
  if (pg.ocrWords && pg.ocrWords.length)
    return pg.ocrWords.map(w => ({ str: w.text, confidence: w.confidence, width: w.w, height: w.h,
      transform: [w.h || 11, 0, 0, w.h || 11, w.x, w.y] }));
  if (!window.api || !window.api.ocrRecognize) return [];
  const vs = pageViewSize(pg);
  const scale = 300 / 72;
  const { canvas } = await renderPageToCanvas(pg, scale);
  await window.api.ocrStart((store.prefs && store.prefs.ocrLang) || 'chi_tra+eng');
  const result = await window.api.ocrRecognize(canvas.toDataURL('image/png'));
  const items = (result.words || []).filter(w => w.text && w.text.trim()).map(w => {
    const h = Math.max(7, (w.bbox.y1 - w.bbox.y0) / scale);
    return { str: w.text, confidence: w.confidence, width: (w.bbox.x1 - w.bbox.x0) / scale, height: h,
      transform: [h, 0, 0, h, w.bbox.x0 / scale, vs.baseH - w.bbox.y1 / scale] };
  });
  /* 快取回頁面，匯出共用，不重複 OCR */
  pg.ocrWords = items.map(it => ({ text: it.str, confidence: it.confidence,
    x: it.transform[4], y: it.transform[5], w: it.width, h: it.height }));
  return items;
}
function blocksHaveContent(blocks) {
  return (blocks || []).some(b => b && (b.type === 'image' || b.text || (b.items && b.items.length) ||
    (b.rows && b.rows.some(r => r.some(c => String(c && c.text != null ? c.text : c || '').trim())))));
}


/* #387 第一期（不靠 AI）：匯出 Word/Excel 前量測格線/底色與內嵌圖片 */
async function pageShapesForExport(pg) {
  if (!pg || pg.blank || pg.imageDataUrl || !window.V8Layer || !window.V8Core) return [];
  try {
    const content = await window.V8Layer.pageContentString(pg);
    return window.V8Core.buildContentTree(content).shapes || [];
  } catch (e) { return []; }
}
async function pageImagesForExport(pg) {
  if (!pg || pg.blank || pg.imageDataUrl || !sources[pg.src]) return [];
  try {
    const page = await sources[pg.src].doc.getPage(pg.srcIndex + 1);
    const ops = await page.getOperatorList();
    const OPS = pdfjsLib.OPS;
    const paintFns = [OPS.paintImageXObject, OPS.paintInlineImageXObject,
      OPS.paintImageXObjectRepeat].filter(fn => fn != null);
    const mul = (m, n) => [m[0]*n[0]+m[2]*n[1], m[1]*n[0]+m[3]*n[1],
      m[0]*n[2]+m[2]*n[3], m[1]*n[2]+m[3]*n[3],
      m[0]*n[4]+m[2]*n[5]+m[4], m[1]*n[4]+m[3]*n[5]+m[5]];
    let ctm = [1,0,0,1,0,0]; const stack = []; const placed = [];
    ops.fnArray.forEach((fn, i) => {
      const args = ops.argsArray[i] || [];
      if (fn === OPS.save) stack.push(ctm.slice());
      else if (fn === OPS.restore) ctm = stack.pop() || [1,0,0,1,0,0];
      else if (fn === OPS.transform && args.length >= 6) ctm = mul(ctm, args.slice(0,6));
      else if (paintFns.includes(fn) && args[0] != null) {
        const corners = [[0,0],[1,0],[0,1],[1,1]].map(([x,y]) =>
          [ctm[0]*x+ctm[2]*y+ctm[4], ctm[1]*x+ctm[3]*y+ctm[5]]);
        const xs = corners.map(c=>c[0]), ys = corners.map(c=>c[1]);
        placed.push({ ref: args[0], x: Math.min(...xs), y: Math.min(...ys),
          w: Math.max(...xs)-Math.min(...xs), h: Math.max(...ys)-Math.min(...ys) });
      }
    });
    const vs = pageViewSize(pg);
    const out = [];
    for (const pl of placed.slice(0, 20)) {
      /* 略過小圖示與整頁掃描背景（避免與 OCR 文字重複整頁圖） */
      if (pl.w < 24 || pl.h < 18) continue;
      if (pl.w > vs.baseW * 0.92 && pl.h > vs.baseH * 0.92) continue;
      const img = await new Promise(res => {
        if (pl.ref && typeof pl.ref === 'object') return res(pl.ref);
        let done = false;
        const finish = v => { if (!done) { done = true; res(v || null); } };
        setTimeout(() => finish(null), 4000);
        try {
          const store = (page.commonObjs && page.commonObjs.has(pl.ref))
            ? page.commonObjs : page.objs;
          store.get(pl.ref, finish);
        } catch (e) { finish(null); }
      });
      if (!img || !img.width || !img.height) continue;
      const canvas = document.createElement('canvas');
      canvas.width = img.width; canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (img.bitmap) ctx.drawImage(img.bitmap, 0, 0);
      else if (img.data && img.data.length) {
        const total = img.width * img.height;
        const imageData = ctx.createImageData(img.width, img.height);
        const ch = Math.max(1, Math.round(img.data.length / total));
        for (let px = 0; px < total; px++) {
          const si = px * ch, o = px * 4;
          imageData.data[o] = img.data[si];
          imageData.data[o+1] = ch > 1 ? img.data[si+1] : img.data[si];
          imageData.data[o+2] = ch > 2 ? img.data[si+2] : img.data[si];
          imageData.data[o+3] = ch > 3 ? img.data[si+3] : 255;
        }
        ctx.putImageData(imageData, 0, 0);
      } else continue;
      out.push({ type: 'image', dataUrl: canvas.toDataURL('image/png'),
        w: pl.w, h: pl.h, y: pl.y + pl.h });
    }
    return out;
  } catch (e) { return []; }
}

async function extractAllBlocks(indices) {
  const out = [];
  for (const i of indices) {
    const pg = pages[i];
    const { items } = await pageText(pg);
    const vs = pageViewSize(pg);
    const shapes = await pageShapesForExport(pg);
    let blocks = window.V7Core
      ? window.V7Core.itemsToBlocks(items, { shapes, pageW: vs.baseW }) : [];
    /* 內嵌圖片照頁面位置插入區塊順序（#387 Word 嵌圖） */
    const imgs = await pageImagesForExport(pg);
    if (imgs.length) {
      blocks = blocks.concat(imgs)
        .sort((a, b) => (b.y || 0) - (a.y || 0));
    }
    out.push(blocks);
  }
  return out;
}

/* ---------- 簽名與圖片 ---------- */
async function signatureFlow() {
  if (!pages.length) { status('請先開啟 PDF'); return; }
  const okPromise = showModal('手寫簽名',
    '<canvas id="sign-pad" width="800" height="360"></canvas>' +
    '<div class="row"><button id="sign-clear" type="button">清除重寫</button>' +
    '<span class="hint">用滑鼠簽名，按確定後點頁面要放的位置。</span></div>');
  const pad = $('#sign-pad');
  const ctx = pad.getContext('2d');
  ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.strokeStyle = '#1a237e';
  let drawing = false, last = null, hasInk = false;
  const pos = e => {
    const r = pad.getBoundingClientRect();
    return [(e.clientX - r.left) * pad.width / r.width, (e.clientY - r.top) * pad.height / r.height];
  };
  pad.addEventListener('pointerdown', e => { drawing = true; last = pos(e); pad.setPointerCapture(e.pointerId); });
  pad.addEventListener('pointermove', e => {
    if (!drawing) return;
    const p = pos(e);
    ctx.beginPath(); ctx.moveTo(last[0], last[1]); ctx.lineTo(p[0], p[1]); ctx.stroke();
    last = p; hasInk = true;
  });
  pad.addEventListener('pointerup', () => { drawing = false; });
  $('#sign-clear').addEventListener('click', () => { ctx.clearRect(0, 0, pad.width, pad.height); hasInk = false; });
  const ok = await okPromise;
  if (!ok || !hasInk) { if (ok) status('還沒簽名，已取消'); return; }
  pendingPlace = { type: 'signature', dataUrl: pad.toDataURL('image/png'), w: 200, h: 90 };
  status('請點一下頁面上要放簽名的位置');
}
async function imageFlow() {
  if (!pages.length) { status('請先開啟 PDF'); return; }
  const img = await window.api.openImage();
  if (!img) return;
  const el = new Image();
  el.onload = () => {
    /* 外部圖片以 96 dpi 換算 PDF 尺寸（72pt/吋）：像素直接當 pt 會變大，
       寫死上限 320 又會把大圖縮小（wang 實機）。放上頁面時再夾限不超出頁邊。 */
    const w = el.naturalWidth * 72 / 96;
    pendingPlace = { type: 'image', dataUrl: img.dataUrl, w, h: w * el.naturalHeight / el.naturalWidth };
    status('請點一下頁面上要放圖片的位置');
  };
  el.src = img.dataUrl;
}

/* ---------- 頁面操作 ---------- */
function pageOp(fn, msg) {
  if (!pages.length) { status('請先開啟 PDF'); return; }
  pushHistory();
  fn();
  current = Math.max(0, Math.min(pages.length - 1, current));
  selectedId = null; multiSel.clear();
  refreshAll(); buildAnnotList(); updateProps();
  if (msg) status(msg);
}
function needDoc() {
  if (!pages.length) { status('請先開啟 PDF'); return false; }
  return true;
}

/* ---------- 附件 / 圖層面板 ---------- */
async function buildAttachPanel() {
  const list = $('#attach-list');
  const layerList = $('#layer-list');
  if (!sources.length) return;
  list.innerHTML = '';
  let found = 0;
  try {
    const atts = await sources[0].doc.getAttachments();
    if (atts) {
      Object.values(atts).forEach(at => {
        found++;
        const div = document.createElement('div');
        div.className = 'attach-item';
        div.innerHTML = '<span>📎 ' + esc(at.filename) + '</span>';
        const btn = document.createElement('button');
        btn.textContent = '儲存';
        btn.addEventListener('click', async () => {
          const saved = await window.api.saveFile(at.content, at.filename);
          status(saved ? '附件已儲存：' + saved : '已取消');
        });
        div.appendChild(btn);
        list.appendChild(div);
      });
    }
  } catch (e) { /* ignore */ }
  (extras.attachments || []).forEach((at, i) => {
    found++;
    const div = document.createElement('div');
    div.className = 'attach-item';
    div.innerHTML = '<span>📎 ' + esc(at.name) + '（待嵌入）</span>';
    const btn = document.createElement('button');
    btn.textContent = '移除';
    btn.addEventListener('click', () => { pushHistory(); extras.attachments.splice(i, 1); buildAttachPanel(); });
    div.appendChild(btn);
    list.appendChild(div);
  });
  if (!found) list.innerHTML = '<p class="hint">無附件</p>';
  // 圖層
  layerList.innerHTML = '';
  try {
    const doc = await PDFLib.PDFDocument.load(sources[0].bytes, { ignoreEncryption: true });
    const groups = doc.getOptionalContentGroups ? doc.getOptionalContentGroups() : [];
    if (!groups || !groups.length) {
      layerList.innerHTML = '<p class="hint">這份文件沒有圖層（OCG）。</p>';
    } else {
      groups.forEach(g => {
        const name = g.name || String(g);
        const div = document.createElement('div');
        div.className = 'layer-item';
        const cb = document.createElement('input');
        cb.type = 'checkbox'; cb.checked = (!store.prefs || store.prefs.layerDefaultVisible !== false) && g.visible !== false;
        cb.addEventListener('change', async () => {
          try {
            const d2 = await PDFLib.PDFDocument.load(sources[0].bytes, { ignoreEncryption: true });
            d2.setOptionalContentGroupVisibility(name, cb.checked);
            const newBytes = await d2.save();
            const src = await loadSource(sources[0].name, newBytes, sources[0].path);
            src.textCache = sources[0].textCache;
            sources[0] = src;
            renderPage(); buildThumbs();
            status('圖層「' + name + '」已' + (cb.checked ? '顯示' : '隱藏') + '，另存時生效');
          } catch (err) { status('圖層切換失敗：' + errText(err)); }
        });
        div.appendChild(cb);
        div.appendChild(document.createTextNode(name));
        layerList.appendChild(div);
      });
    }
  } catch (e) {
    layerList.innerHTML = '<p class="hint">無法讀取圖層資訊。</p>';
  }
}

/* ---------- 功能動作 ---------- */
async function openFlow(newTab) {
  const files = await window.api.openPdf(false);
  if (files.length) openDocument(files[0].name, files[0].bytes, files[0].path,
    newTab || store.prefs.openInNewTab !== false && docs.length > 0);
}
async function imagesToPages(files) {
  const newPages = [];
  for (const f of files) {
    const ext = f.name.split('.').pop().toLowerCase();
    const mime = ext === 'jpg' ? 'image/jpeg' : 'image/' + ext;
    let bin = '';
    for (let i = 0; i < f.bytes.length; i += 8192) bin += String.fromCharCode.apply(null, f.bytes.subarray(i, i + 8192));
    const dataUrl = 'data:' + mime + ';base64,' + btoa(bin);
    const img = await loadImage(dataUrl);
    const w = 595, h = Math.round(595 * img.naturalHeight / img.naturalWidth);
    newPages.push({ id: uid++, src: -1, srcIndex: -1, blank: false, imageDataUrl: dataUrl, w, h: Math.min(h, 1684), rot: 0, anns: [] });
  }
  return newPages;
}
async function createFromImages() {
  const files = await window.api.openFiles({ title: '選擇圖片（可多選）', multi: true,
    filters: [{ name: '圖片', extensions: ['png', 'jpg', 'jpeg'] }] });
  if (!files || !files.length) return;
  const newPages = await imagesToPages(files);
  saveDocState();
  docs.push({ name: '圖片文件.pdf', sources: [], pages: newPages, current: 0, _dirty: true,
    formValues: {}, metadata: { title: '圖片文件', author: '' }, extras: freshExtras(),
    undoStack: [], redoStack: [], scale: 1.2 });
  activeDoc = -1;
  await switchDoc(docs.length - 1);
  fitWidth();
  status('已從 ' + files.length + ' 張圖片建立 PDF，可用 OCR 辨識文字');
}
/* ---------- 頁面尺寸選擇（新建空白檔 / 新增空白頁共用） ---------- */
async function askPageSize(title, opts) {
  opts = opts || {};
  const sizes = (window.V8Core && window.V8Core.PAGE_SIZES) ||
    [{ kind: 'a4', label: 'A4（210×297mm）', w: 595, h: 842 }];
  const def = opts.defaultKind || (store.prefs && store.prefs.newPageSize) || 'a4';
  const options = sizes.map(z =>
    '<option value="' + z.kind + '"' + (z.kind === def ? ' selected' : '') + '>' + z.label + '</option>').join('') +
    (opts.allowSame ? '<option value="same"' + (def === 'same' ? ' selected' : '') + '>與目前頁相同</option>' : '') +
    '<option value="custom">自訂尺寸…</option>';
  const ok = await showModal(title,
    '<div class="row"><label>紙張尺寸</label><select id="ps-kind">' + options + '</select></div>' +
    '<div class="row"><label>方向</label><select id="ps-orient">' +
    '<option value="portrait">直向</option><option value="landscape">橫向</option></select></div>' +
    '<div class="row"><label>自訂寬（mm）</label><input id="ps-w" type="number" value="210" min="10" max="2000" step="1"></div>' +
    '<div class="row"><label>自訂高（mm）</label><input id="ps-h" type="number" value="297" min="10" max="2000" step="1"></div>' +
    (opts.askCount
      ? '<div class="row"><label>頁數</label><input id="ps-count" type="number" value="1" min="1" max="500" step="1"></div>' : '') +
    '<p class="hint">自訂寬高只在選「自訂尺寸」時使用（10–2000mm）。</p>');
  if (!ok) return null;
  const kind = $('#ps-kind').value;
  let w, h, label;
  if (kind === 'custom') {
    const mmW = Math.max(10, Math.min(2000, parseFloat($('#ps-w').value) || 210));
    const mmH = Math.max(10, Math.min(2000, parseFloat($('#ps-h').value) || 297));
    w = Math.round(mmW * 72 / 25.4); h = Math.round(mmH * 72 / 25.4);
    label = '自訂 ' + mmW + '×' + mmH + 'mm';
  } else if (kind === 'same' && pages.length) {
    const vs = pageViewSize(pages[Math.max(0, Math.min(pages.length - 1,
      opts.at != null ? opts.at : current))]);
    w = vs.baseW; h = vs.baseH; label = '與目前頁相同';
  } else {
    const z = sizes.find(x => x.kind === kind) || sizes[1] || sizes[0];
    w = z.w; h = z.h; label = z.label;
  }
  if ($('#ps-orient').value === 'landscape' && kind !== 'same' && w < h) { const t = w; w = h; h = t; }
  if ($('#ps-orient').value === 'portrait' && kind !== 'same' && kind !== 'custom' && w > h) { const t = w; w = h; h = t; }
  const count = opts.askCount
    ? Math.max(1, Math.min(500, parseInt($('#ps-count').value, 10) || 1)) : 1;
  return { w, h, label, count };
}
async function createBlankDocument() {
  const sz = await askPageSize('建立空白檔', { askCount: true });
  if (!sz) return;
  const newPages = Array.from({ length: sz.count }, () =>
    ({ id: uid++, src: -1, srcIndex: -1, blank: true, w: sz.w, h: sz.h, rot: 0, anns: [] }));
  saveDocState();
  docs.push({ name: '空白文件.pdf', sources: [], pages: newPages, current: 0, _dirty: true,
    formValues: {}, metadata: { title: '空白文件', author: '' }, extras: freshExtras(),
    undoStack: [], redoStack: [], scale: 1.2 });
  activeDoc = -1;
  await switchDoc(docs.length - 1);
  fitWidth();
  status('已建立空白檔（' + sz.label + '，共 ' + sz.count + ' 頁），可直接加文字/標註，存檔時另存新檔');
}
async function createFromText() {
  const ok = await showModal('從文字建立 PDF',
    '<p class="hint">貼上文字，或按取消後用「合併多檔建立」選 .txt 檔。</p>' +
    '<textarea id="ct-text" rows="10" placeholder="輸入或貼上文字"></textarea>' +
    '<div class="row"><label>標題</label><input id="ct-title" type="text" value="文字文件"></div>');
  if (!ok) return;
  const text = $('#ct-text').value;
  if (!text.trim()) { status('沒有輸入文字'); return; }
  const linesPerPage = 38;
  const allLines = [];
  text.split('\n').forEach(para => {
    if (!para) { allLines.push(''); return; }
    for (let i = 0; i < para.length; i += 42) allLines.push(para.slice(i, i + 42));
  });
  const newPages = [];
  for (let i = 0; i < allLines.length; i += linesPerPage) {
    newPages.push({ id: uid++, src: -1, srcIndex: -1, blank: true, w: 595, h: 842, rot: 0,
      anns: [{ id: uid++, type: 'text', text: allLines.slice(i, i + linesPerPage).join('\n'),
        x: 56, yTop: 786, w: 483, size: 14, color: '#000000' }] });
  }
  saveDocState();
  docs.push({ name: ($('#ct-title').value || '文字文件') + '.pdf', sources: [], pages: newPages, current: 0, _dirty: true,
    formValues: {}, metadata: { title: $('#ct-title').value, author: '' }, extras: freshExtras(),
    undoStack: [], redoStack: [], scale: 1.2 });
  activeDoc = -1;
  await switchDoc(docs.length - 1);
  fitWidth();
  status('已建立文字 PDF，共 ' + newPages.length + ' 頁');
}


/* #147 深色/淺色模式：兩顆按鈕上下排，啟用狀態與 body.dark 同步，
   設定存 prefs.dark，重開程式由 init/applyPrefs 還原後再同步按鈕。 */
function syncThemeButtons() {
  const dark = document.body.classList.contains('dark');
  const d = $('#btn-dark'), l = $('#btn-light');
  if (d) { d.classList.toggle('active', dark); d.setAttribute('aria-pressed', dark ? 'true' : 'false'); }
  if (l) { l.classList.toggle('active', !dark); l.setAttribute('aria-pressed', !dark ? 'true' : 'false'); }
}
function setTheme(dark) {
  document.body.classList.toggle('dark', !!dark);
  store.prefs = store.prefs || {};
  store.prefs.dark = !!dark;
  syncThemeButtons();
  window.api.storeSet({ prefs: store.prefs });
  status(dark ? '深色模式' : '淺色模式');
}
/* #150 圖章格狀預覽：功能區下拉改按鈕跳格狀視窗（保留分類），
   #opt-stamp 隱藏 select 仍是選值唯一來源，蓋章/偏好/自訂圖章不變。 */
function stampPreviewHtml(st) {
  const radius = st.shape === 'oval' || st.shape === 'circle' ? '50%'
    : st.shape === 'rounded' ? '12px' : '3px';
  const border = st.border === 'dashed' ? '2.5px dashed ' + st.color
    : '2.5px solid ' + st.color;
  const inner = st.border === 'double'
    ? 'box-shadow:inset 0 0 0 3px var(--surface,#fff),inset 0 0 0 4.5px ' + st.color + ';' : '';
  const today = new Date().toISOString().slice(0, 10);
  const author = (store.prefs && store.prefs.author) || '姓名';
  const text = esc(String(st.text).replace('{日期}', today).replace('{姓名}', author)
    .replace('{時間}', '09:30')).split('\n').join('<br>');
  return '<span class="stamp-preview" style="border:' + border + ';border-radius:' + radius +
    ';color:' + st.color + ';' + inner + '">' + text + '</span>';
}
function syncStampLabel() {
  const sel = $('#opt-stamp'), label = $('#stamp-current-label');
  if (!sel || !label) return;
  const op = sel.options[sel.selectedIndex];
  label.textContent = op ? op.textContent : '已核准';
  const btn = $('#btn-stamp-grid');
  const origName = op && op.value && !String(op.value).startsWith('custom:') ? op.value : label.textContent;
  if (btn) btn.title = '圖章：' + origName + '（點此跳出格狀預覽，依分類點選）';
}
/* 格狀視窗重入防護（#156 審查）：同一個格狀視窗已開啟或排隊中時，
   重複觸發直接忽略，不再排第二個一樣的視窗；卡片事件改在 onShow
   （視窗真正顯示後）才綁，排在其他視窗後面顯示時卡片也不會變死按鈕。 */
let stampGridOpen = false;
let calloutGridOpen = false;
async function stampGridFlow() {
  if (stampGridOpen) return;
  stampGridOpen = true;
  try {
  const sel = $('#opt-stamp');
  const catalog = window.StampCore ? window.StampCore.STAMPS : [];
  const cats = window.StampCore ? window.StampCore.CATEGORIES : [];
  let html = '<p class="hint">共 ' + catalog.length + ' 種內建樣式，依用途分類；預覽的顏色、形狀與邊框就是蓋下去的樣子，點選後點頁面蓋章。</p>';
  cats.forEach(cat => {
    html += '<h5 class="stamp-cat">' + esc(cat) + '</h5><div class="stamp-grid">';
    catalog.filter(st => st.category === cat).forEach(st => {
      const on = sel && sel.value === st.id;
      html += '<button type="button" class="stamp-card' + (on ? ' active' : '') +
        '" data-stamp-pick="' + esc(st.id) + '" title="' + esc(st.label) +
        '" aria-pressed="' + (on ? 'true' : 'false') + '">' + stampPreviewHtml(st) +
        '<small>' + esc(st.label) + '</small></button>';
    });
    html += '</div>';
  });
  const customs = store.stamps || [];
  if (customs.length) {
    html += '<h5 class="stamp-cat">自訂圖章</h5><div class="stamp-grid">';
    customs.forEach((cs, i) => {
      const label = cs.text || '圖片圖章';
      const inner = cs.dataUrl
        ? '<img class="stamp-preview-img" src="' + escapeAttr(cs.dataUrl) + '" alt="">'
        : '<span class="stamp-preview" style="border:2.5px solid #c62828;border-radius:3px;color:#c62828">' +
          esc(label.slice(0, 12)) + '</span>';
      const on = sel && sel.value === 'custom:' + i;
      html += '<button type="button" class="stamp-card' + (on ? ' active' : '') +
        '" data-stamp-pick="custom:' + i + '" title="' + esc(label) +
        '" aria-pressed="' + (on ? 'true' : 'false') + '">' + inner +
        '<small>' + esc(label.slice(0, 16)) + '</small></button>';
    });
    html += '</div>';
  }
  html += '<div class="row"><button type="button" id="stamp-grid-custom">＋ 自訂圖章</button></div>';
  await showModal('圖章樣式庫', '<div class="stamp-lib">' + html + '</div>', '關閉', () => {
    document.querySelectorAll('#modal-body [data-stamp-pick]').forEach(el =>
      el.addEventListener('click', () => {
        if (sel) sel.value = el.dataset.stampPick;
        syncStampLabel();
        setTool('stamp');
        status('已選圖章：' + ($('#stamp-current-label') || {}).textContent + '，點頁面蓋章');
        const okBtn = $('#modal-ok'); if (okBtn) okBtn.click();
      }));
    const customBtn = $('#stamp-grid-custom');
    if (customBtn) customBtn.addEventListener('click', () => {
      const okBtn = $('#modal-ok'); if (okBtn) okBtn.click();
      if (actions.customStamp) actions.customStamp();
    });
  });
  } finally { stampGridOpen = false; }
}
async function calloutStylesFlow() {
  if (calloutGridOpen) return;
  calloutGridOpen = true;
  try {
  const grid = window.CalloutCore.STYLES.map(st =>
    '<button type="button" class="callout-style-btn' + (st.name === calloutStyleName ? ' active' : '') + '" data-style="' + st.name + '" title="' + st.name + '" aria-pressed="' + (st.name === calloutStyleName ? 'true' : 'false') + '">' +
    '<span class="cs-box cs-' + (st.shape || 'rect') + (st.borderStyle === 'dotted' ? ' cs-dotted' : st.dashed ? ' cs-dashed' : '') + (st.borderStyle === 'double' ? ' cs-double' : '') +
    '" style="border-color:' + st.color + ';background:' + (st.fill || '#fff') +
    ';color:' + (st.textColor || (st.fill ? '#fff' : st.color)) + ';border-width:' + (st.lineWidthMul > 1.5 ? 4 : 2) + 'px">T</span>' +
    '<span class="cs-name">' + st.name + '</span></button>').join('');
  const arrowOpts = window.CalloutCore.ARROW_STYLES.map(st =>
    '<option value="' + st.value + '"' +
    (calloutArrowStyle === st.value ? ' selected' : '') + '>' + st.label + '</option>').join('');
  const leaderShapeOpts = window.CalloutCore.LEADER_SHAPES.map(st => '<option value="' + st.value + '"' + (calloutLeaderShape === st.value ? ' selected' : '') + '>' + st.label + '</option>').join('');
  const leaderOpts = window.CalloutCore.LEADER_STYLES.map(st =>
    '<option value="' + st.value + '"' +
    (calloutLeaderStyle === st.value ? ' selected' : '') + '>' + st.label + '</option>').join('');
  await showModal('標註樣式庫', '<div class="callout-style-grid">' + grid + '</div>' +
    '<div class="callout-lib-controls">' +
    '<label class="clc-field"><span>箭頭樣式</span><select id="callout-lib-arrow">' + arrowOpts + '</select></label>' +
    '<label class="clc-field"><span>箭頭大小</span><input id="callout-lib-arrow-size" type="number" min="0.4" max="3" step="0.1" value="' + calloutArrowSize + '"></label>' +
     '<label class="clc-field"><span>引線線型</span><select id="callout-lib-leader">' + leaderOpts + '</select></label>' +
    '<label class="clc-field"><span>引線形狀</span><select id="callout-lib-leader-shape">' + leaderShapeOpts + '</select></label></div>' +
    '<p class="hint">點選樣式即用：之後在頁面上先點目標、再拖出文字框。已選取標註時直接套用到該標註；箭頭樣式/大小/引線隨選即時套用。</p>', '關閉', () => {
  const applyLibArrow = () => {
    calloutArrowStyle = $('#callout-lib-arrow').value;
    calloutArrowSize = window.CalloutCore.clampArrowSize($('#callout-lib-arrow-size').value);
    calloutLeaderStyle = $('#callout-lib-leader').value;
    calloutLeaderShape = $('#callout-lib-leader-shape').value;
    setArrowStyle(calloutArrowStyle, false);
    const sel = selectedAnn();
    if (sel && sel.type === 'callout') {
      pushHistory();
      sel.arrowStyle = calloutArrowStyle; sel.arrowSize = calloutArrowSize;
      sel.leaderStyle = calloutLeaderStyle; sel.leaderShape = calloutLeaderShape;
      drawOverlay(); updateProps();
      status('標註箭頭已更新：' + calloutArrowStyle);
    }
  };
  ['callout-lib-arrow', 'callout-lib-arrow-size', 'callout-lib-leader', 'callout-lib-leader-shape'].forEach(id => {
    const el = document.getElementById(id);
    if (el) { el.addEventListener('change', applyLibArrow);
      el.addEventListener('input', applyLibArrow); }
  });
  document.querySelectorAll('#modal-body .callout-style-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const st = window.CalloutCore.styleByName(btn.dataset.style);
      calloutStyleName = st.name;
      const sel = selectedAnn();
      if (sel && sel.type === 'callout') {
        pushHistory();
        sel.styleName = st.name; sel.color = st.color; if (sel.borderColor !== 'none') sel.borderColor = st.color; sel.fill = st.fill;
        sel.cloud = st.cloud; sel.dashed = st.dashed; sel.shape = st.shape; sel.borderStyle = st.borderStyle; sel.lineWidthMul = st.lineWidthMul; sel.textColor = st.textColor;
        sel.arrowStyle = calloutArrowStyle; sel.arrowSize = calloutArrowSize;
        sel.leaderStyle = calloutLeaderStyle; sel.leaderShape = calloutLeaderShape;
        drawOverlay(); updateProps();
        status('已套用標註樣式：' + st.name);
      } else {
        setTool('callout');
        status('標註樣式：' + st.name + '，先點目標位置，再拖出文字框');
      }
      const okBtn = $('#modal-ok'); if (okBtn) okBtn.click();
    });
  });
  });
  } finally { calloutGridOpen = false; }
}
function pageDimsOf(pi) {
  const page = pages[pi];
  if (!page) return curDims || { w: 595, h: 842 };
  return (page.blank || page.imageDataUrl ? { w: page.w, h: page.h }
    : (sources[page.src] && sources[page.src].dims[page.srcIndex])) ||
    curDims || { w: 595, h: 842 };
}
/* 貼上圖片維持原尺寸（wang 實機：快照貼上變小、Windows 擷取圖變大）：
   - 程式內複製（快照/調整過的圖片）：用記住的 PDF 尺寸 pt，原大小貼回。
   - 外部圖片（Windows 擷取等）：像素以 96 dpi 換算 pt（72/96），
     不再像素直接當 pt（變大）、也不再寫死上限 320/80% 頁面（變小）。
   只有比整頁還大時才等比例縮到完整落在頁面內，不裁切；
   放大檢視時圖片可能超出可見區（文件內完整，可捲動/縮小檢視），
   不為了塞進畫面而改變尺寸。位置夾限不超出頁邊。 */
function fitImageInPage(nw, nh, dims, cx, cy, vis, ptSize) {
  nw = nw || 320; nh = nh || 240;
  const wantW = ptSize && ptSize.w > 0 ? ptSize.w : nw * 72 / 96;
  const wantH = ptSize && ptSize.h > 0 ? ptSize.h : nh * 72 / 96;
  const scaleF = Math.min(1, dims.w / wantW, dims.h / wantH);
  const w = Math.max(1, wantW * scaleF), h = Math.max(1, wantH * scaleF);
  let x = Math.max(0, Math.min(Math.max(0, dims.w - w), cx - w / 2));
  let y = Math.max(0, Math.min(Math.max(0, dims.h - h), cy - h / 2));
  if (vis && vis.w > w && vis.h > h) {
    x = Math.max(vis.x, Math.min(vis.x + vis.w - w, x));
    y = Math.max(vis.y, Math.min(vis.y + vis.h - h, y));
  }
  return { x, y, w, h };
}
function clampPlacedInPage(w, h, dims, cx, cy) {
  const scaleF = Math.min(1, dims.w / w, dims.h / h);
  const ww = w * scaleF, hh = h * scaleF;
  return { x: Math.max(0, Math.min(Math.max(0, dims.w - ww), cx - ww / 2)),
    y: Math.max(0, Math.min(Math.max(0, dims.h - hh), cy - hh / 2)), w: ww, h: hh };
}
/* 複製已調整大小的圖片到剪貼簿：以目前顯示尺寸（pt）2 倍解析度輸出，
   並記住 pt 尺寸，貼回時維持調整後的大小，不變回原始像素大小。 */
async function copySelectedImage() {
  const a = selectedAnn();
  if (!a || !a.dataUrl || !(a.w > 0) || !(a.h > 0)) {
    status('請先選取一張圖片再複製'); return false;
  }
  const ok = await new Promise(resolve => {
    const el = new Image();
    el.onload = async () => {
      const out = document.createElement('canvas');
      out.width = Math.max(1, Math.round(a.w * 2));
      out.height = Math.max(1, Math.round(a.h * 2));
      out.getContext('2d').drawImage(el, 0, 0, out.width, out.height);
      lastInternalImageCopy = { pxW: out.width, pxH: out.height, ptW: a.w, ptH: a.h };
      try { await window.api.clipboardImage(out.toDataURL('image/png')); clearPageClipboard(); resolve(true); }
      catch (e) { resolve(false); }
    };
    el.onerror = () => resolve(false);
    el.src = a.dataUrl;
  });
  status(ok ? '圖片已複製到剪貼簿，貼上時維持目前大小' : '圖片複製到剪貼簿失敗');
  return ok;
}
async function pasteClipboardAt(pageIdx, px, py) {
  if (!pages.length) { status('請先開啟 PDF'); return null; }
  const clip = await window.api.clipboardRead().catch(() => null);
  /* Ctrl+V 以系統剪貼簿實際內容為準：標記在或剪貼簿空才貼頁面；
     有其他文字/圖片＝使用者後來複製了那個，文字/圖片優先貼那個，
     不被頁面剪貼簿綁死（wang 實機：複製文字貼上變頁面標記）。 */
  if (annClipboard && (!clip || (!clip.imageDataUrl &&
      (!(clip.text || '').trim() || (clip.text || '').startsWith('PWD-Editor註解剪貼簿:'))))) {
    return pasteAnnSelection(pageIdx == null ? current : pageIdx);
  }
  if (pageClipboard && (!clip || (!clip.imageDataUrl &&
      (!(clip.text || '').trim() || (clip.text || '').startsWith('PWD-Editor頁面剪貼簿:'))))) {
    return pastePagesFromClipboard(current + 1);
  }
  if (!clip || (!clip.imageDataUrl && !(clip.text || '').trim())) { status('剪貼簿是空的，請先複製圖片或文字'); return null; }
  const pi = pageIdx == null ? current : pageIdx;
  const page = pages[pi]; const dims = (page.blank || page.imageDataUrl ? { w: page.w, h: page.h } : (sources[page.src] && sources[page.src].dims[page.srcIndex])) || curDims || { w: 595, h: 842 };
  let cx = px == null ? dims.w / 2 : px, cy = py == null ? dims.h / 2 : py;
  let vis = null;
  if (pi === current) {
    /* 目前可見區（PDF 座標）：貼上尺寸與位置都夾在可見區內，
       放大檢視時圖片不超出畫面被裁切。 */
    const ov = $('#overlay'), wrap = $('#viewer-wrap');
    if (ov && wrap) {
      const r = ov.getBoundingClientRect(), wr = wrap.getBoundingClientRect();
      const l = Math.max(r.left, wr.left), rr = Math.min(r.right, wr.right);
      const t = Math.max(r.top, wr.top), bb = Math.min(r.bottom, wr.bottom);
      if (rr - l > 40 && bb - t > 40) {
        const p1 = viewToPdf(l - r.left, t - r.top);
        const p2 = viewToPdf(rr - r.left, bb - r.top);
        vis = { x: Math.min(p1[0], p2[0]), y: Math.min(p1[1], p2[1]),
          w: Math.abs(p2[0] - p1[0]), h: Math.abs(p2[1] - p1[1]) };
        if (px == null) {
          /* Ctrl+V 無指定位置：貼在目前可見區中心，不是頁面中心。 */
          cx = Math.max(0, Math.min(dims.w, vis.x + vis.w / 2));
          cy = Math.max(0, Math.min(dims.h, vis.y + vis.h / 2));
        }
      }
    }
  }
  if (clip.imageDataUrl) {
    const ann = await new Promise(resolve => {
      const el = new Image();
      el.onload = () => {
        const internal = lastInternalImageCopy &&
          el.naturalWidth === lastInternalImageCopy.pxW &&
          el.naturalHeight === lastInternalImageCopy.pxH
          ? { w: lastInternalImageCopy.ptW, h: lastInternalImageCopy.ptH } : null;
        const fit = fitImageInPage(el.naturalWidth, el.naturalHeight, dims, cx, cy, vis, internal);
        resolve(addAnn({ type: 'image', dataUrl: clip.imageDataUrl, ...fit }, pi));
      };
      el.onerror = () => resolve(null);
      el.src = clip.imageDataUrl;
    });
    if (ann) {
      selectPlacedImage(ann);
      status('已貼上圖片：拖曳移動，拉四角/四邊控制點調整大小（Shift+角點等比例）');
    }
    return ann;
  }
  const text = clip.text.trim();
  const ann = addAnn({ type: 'text', text, x: Math.max(36, cx - 150), yTop: cy + 40, w: 300, size: 14, color: '#000000', bg: null }, pi);
  status('已貼上文字，可拖曳移動、右鍵編輯');
  return ann;
}
let saveOptimizedRunning = false; /* #139 防重複點擊疊加產生 */
/* 圖片轉 DXF 即時向量預覽：原圖縮圖＋程式描繪輪廓疊圖（細節量連動） */
async function drawImageCadPreview(f) {
  const cv = document.querySelector('#icb-preview');
  if (!cv) return;
  const g = cv.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
  try {
    const url = f.dataUrl || URL.createObjectURL(new Blob([f.bytes]));
    const img = await new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = reject;
      im.src = url;
    });
    if (!f.dataUrl) URL.revokeObjectURL(url);
    const sc = Math.min(cv.width / img.naturalWidth, cv.height / img.naturalHeight);
    const w = Math.max(1, Math.round(img.naturalWidth * sc));
    const h = Math.max(1, Math.round(img.naturalHeight * sc));
    const off = document.createElement('canvas');
    off.width = w; off.height = h;
    const og = off.getContext('2d', { willReadFrequently: true });
    og.drawImage(img, 0, 0, w, h);
    g.globalAlpha = 0.35;
    g.drawImage(off, 0, 0);
    g.globalAlpha = 1;
    const detailEl = document.querySelector('#icb-detail');
    const detail = detailEl ? parseInt(detailEl.value, 10) || 95 : 95;
    const r = window.ImageCadCore.imageToBlockDxf(
      { width: w, height: h, data: og.getImageData(0, 0, w, h).data },
      { detail, targetWidthMm: w, name: 'PREVIEW', mode: 'trace' });
    const sx = w / (r.stats.widthMm || w), sy = h / (r.stats.heightMm || h);
    g.strokeStyle = '#1565c0'; g.lineWidth = 1;
    for (const e of r.block.entities) {
      if (e.type === 'circle') {
        g.beginPath(); g.arc(e.cx * sx, h - e.cy * sy, e.r * sx, 0, Math.PI * 2); g.stroke();
      } else if (e.points && e.points.length > 1) {
        g.beginPath();
        e.points.forEach((pt, i) => {
          const px = pt[0] * sx, py = h - pt[1] * sy;
          if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
        });
        if (e.closed) g.closePath();
        g.stroke();
      }
    }
    if (detailEl) detailEl.onchange = () => drawImageCadPreview(f);
  } catch (e) {
    g.fillStyle = '#666'; g.fillText('預覽載入失敗，仍可轉換', 10, 20);
  }
}

/* 轉換遺失清單：轉換完成視窗逐項列出跳過/近似/正規化項目，
   不默默丟東西。diagnostics 由 CadCore 診斷收集器產生；meta 帶
   轉換資訊（類型/來源/輸出/引擎等），供「儲存 log」寫入文字檔。
   複製與 log 內容都依按下當下的介面語言（繁中/English/Русский）
   輸出；存 log 永不刪除或覆寫任何檔案，同名自動改新檔名。 */
let lastConversionLoss = null;
function conversionLossLocale() {
  return (window.I18n && window.I18n.get && window.I18n.get()) ||
    document.documentElement.lang || 'zh-Hant';
}
function conversionLossOpts() {
  const locale = conversionLossLocale();
  return { locale,
    translate: zh => window.I18nCore ? window.I18nCore.t(locale, zh) : zh };
}
function conversionLossHtml(diagnostics, meta) {
  const items = diagnostics || [];
  const sum = window.CadCore.summarizeDiagnostics(items);
  lastConversionLoss = { diagnostics: items, meta: meta || {} };
  const kindLabel = window.CadCore.DIAG_KIND_LABEL;
  let html = '<div class="conversion-loss"><div class="conversion-loss-head">' +
    '<strong>轉換遺失清單</strong><span>已跳過 ' + sum.skipped + ' 項・已近似 ' +
    sum.approx + ' 項・已正規化 ' + sum.normalized + ' 項</span>' +
    '<span class="conversion-loss-actions">' +
    '<button type="button" class="conversion-loss-copy">複製清單</button>' +
    '<button type="button" class="conversion-loss-save-log">儲存 log</button>' +
    '</span></div>';
  if (!items.length)
    html += '<p class="conversion-loss-empty">沒有偵測到跳過或近似項目。</p>';
  else {
    html += '<div class="conversion-loss-list">';
    for (const it of items) {
      const where = [it.entityType, it.layer ? '所在圖層 ' + it.layer : '']
        .filter(Boolean).join('／');
      html += '<div class="conversion-loss-row kind-' + it.kind + '">' +
        '<span class="conversion-loss-badge">' + esc(kindLabel[it.kind] || it.kind) + '</span>' +
        '<div class="conversion-loss-main"><b>' + esc(it.title) +
        (it.count > 1 ? ' ×' + it.count : '') + '</b>' +
        (where ? ' <span class="conversion-loss-where">' + esc(where) + '</span>' : '') +
        (it.detail ? '<div class="hint">' + esc(it.detail) + '</div>' : '') +
        '</div></div>';
    }
    html += '</div>';
  }
  html += '<p class="hint">這份清單只列程式能偵測到的項目；外部引擎內部處理無法逐項檢查。</p></div>';
  return html;
}
function bindConversionLossActions() {
  const copyBtn = document.querySelector('.conversion-loss-copy');
  if (copyBtn) copyBtn.onclick = async () => {
    try {
      const text = window.CadCore.formatDiagnostics(
        lastConversionLoss ? lastConversionLoss.diagnostics : [],
        null, conversionLossOpts());
      await navigator.clipboard.writeText(text);
      status('轉換遺失清單已複製');
    } catch (e) { status('複製清單失敗：' + e.message); }
  };
  const saveBtn = document.querySelector('.conversion-loss-save-log');
  if (saveBtn) saveBtn.onclick = async () => {
    if (saveBtn.disabled) return;
    saveBtn.disabled = true;
    try {
      const opts = conversionLossOpts();
      const meta = Object.assign({}, lastConversionLoss && lastConversionLoss.meta,
        { time: new Date().toLocaleString(opts.locale) });
      const text = window.CadCore.formatConversionLog(
        lastConversionLoss ? lastConversionLoss.diagnostics : [], meta, opts);
      const suffix = opts.locale === 'en' ? '-conversion-log.txt'
        : opts.locale === 'ru' ? '-журнал-преобразования.txt'
        : '-轉換log.txt';
      const base = String(meta.fileBase || 'conversion')
        .replace(/[\\/:*?"<>|]/g, '_');
      /* noOverwrite：同名自動改「名稱 (1).txt」，受保護的原檔/輸出檔
         也絕不覆寫，更不刪除任何檔案。 */
      const saved = await window.api.saveFile(
        new TextEncoder().encode(text), base + suffix,
        { noOverwrite: true, protectPaths: meta.protectPaths || [] });
      status(saved ? '轉換 log 已儲存：' + saved : '已取消儲存 log');
    } catch (e) { status('儲存 log 失敗：' + e.message); }
    finally { saveBtn.disabled = false; }
  };
}
/* 內建 DXF 渲染出 PDF：線條/圓/弧/橢圓/文字（嵌入 NotoSansTC），
   圖面等比縮放置中於 A3 橫式。INSERT 圖塊已在 parseDxf 展開；
   誠實限制：填充圖案與線型不保留，複雜圖面請用 AutoCAD 出圖。 */
async function renderDxfToPdf(dxfText, selectedLayoutIds) {
  const parsed = window.CadCore.parseDxf(dxfText);
  /* #464 每個勾選頁籤一頁；未指定勾選時轉全部非空白頁籤 */
  const allPages = parsed.pages && parsed.pages.length ? parsed.pages
    : [{ id: 'model', name: '模型', kind: 'model',
        entities: parsed.entities, bbox: parsed.bbox, empty: !parsed.entities.length }];
  const selPages = selectedLayoutIds
    ? allPages.filter(pg => selectedLayoutIds.includes(pg.id))
    : allPages.filter(pg => !pg.empty);
  if (!selPages.length)
    throw new Error('DXF 內沒有可渲染的圖元（ENTITIES 為空）。');
  const mm = window.CadCore.insUnitsToMm(parsed.insUnits);
  const doc = await PDFLib.PDFDocument.create();
  doc.registerFontkit(window.fontkit);
  if (!fontBytes) fontBytes = await window.api.readFont();
  const font = await doc.embedFont(fontBytes, { subset: true });
  const black = PDFLib.rgb(0, 0, 0);
  const hair = 0.3;
  const diag = window.CadCore.createDiagnostics();
  (parsed.diagnostics || []).forEach(d =>
    diag.add(d.kind, d.code, d.title, d.detail,
      { count: d.count, layer: d.layer, entityType: d.entityType }));
  diag.add('normalized', 'fit-to-page', '圖面已等比縮放置中',
    '圖面依實際範圍等比縮放，置中放在 A3 橫式頁面；PDF 內座標不是原圖座標。');
  if (selPages.length > 1 || allPages.length > 1)
    diag.add('info', 'layouts-rendered', '已依勾選頁籤逐頁轉換',
      '每個勾選頁籤出 PDF 一頁，順序同頁籤順序，書籤以頁籤名稱標示。',
      { count: selPages.length });
  let entityCount = 0;
  const drawPage = (pg) => {
  entityCount += pg.entities.length;
  /* 圖紙版面依該版面紙張尺寸出頁；模型/無尺寸資料用 A3 橫式 */
  let pageW = 1190.55, pageH = 841.89;
  if (pg.kind === 'layout' && pg.paperWidthMm >= 50 && pg.paperWidthMm <= 2000 &&
      pg.paperHeightMm >= 50 && pg.paperHeightMm <= 2000) {
    pageW = pg.paperWidthMm * 72 / 25.4;
    pageH = pg.paperHeightMm * 72 / 25.4;
    if (pg.rotation === 1 || pg.rotation === 3) [pageW, pageH] = [pageH, pageW];
  }
  const page = doc.addPage([pageW, pageH]);
  const margin = Math.min(36, pageW * 0.05, pageH * 0.05);
  /* 等比縮放置中（fitToPage）：舊版靠左下、字級下限 4pt、線寬固定
     0.7pt，小比例圖面文字相對放大好幾倍擠成黑團、上半頁全白。
     現在字級/線寬都照圖面比例，放大檢視向量仍可讀。 */
  const fit = window.CadCore.fitToPage(pg.bbox,
    page.getWidth(), page.getHeight(), margin, mm);
  const X = x => fit.offsetX + (x - fit.minX) * fit.k;
  const Y = y => fit.offsetY + (y - fit.minY) * fit.k;
  const S = v => v * fit.k;
  const line = (a, b) => page.drawLine({ start: { x: X(a[0]), y: Y(a[1]) },
    end: { x: X(b[0]), y: Y(b[1]) }, thickness: hair, color: black });
  const drawEntity = e => {
    if (e.type === 'line') line(e.points[0], e.points[1]);
    else if (e.type === 'polyline') {
      for (let i = 0; i + 1 < e.points.length; i++) line(e.points[i], e.points[i + 1]);
      if (e.closed && e.points.length > 2) line(e.points[e.points.length - 1], e.points[0]);
    } else if (e.type === 'circle') {
      page.drawCircle({ x: X(e.cx), y: Y(e.cy), size: Math.max(0.05, S(e.r)),
        borderWidth: hair, borderColor: black });
    } else if (e.type === 'arc') {
      const steps = 48;
      let prev = null;
      for (let i = 0; i <= steps; i++) {
        const deg = e.startDeg + (e.endDeg - e.startDeg) * i / steps;
        const rad = deg * Math.PI / 180;
        const p = [e.cx + e.r * Math.cos(rad), e.cy + e.r * Math.sin(rad)];
        if (prev) line(prev, p);
        prev = p;
      }
    } else if (e.type === 'ellipse') {
      page.drawEllipse({ x: X(e.cx), y: Y(e.cy),
        xScale: Math.max(0.05, S(e.rx)), yScale: Math.max(0.05, S(e.ry)),
        rotate: e.angle ? PDFLib.degrees(e.angle * 180 / Math.PI) : undefined,
        borderWidth: hair, borderColor: black });
    } else if (e.type === 'point') {
      const px = X(e.x), py = Y(e.y), arm = 2;
      page.drawLine({ start: { x: px - arm, y: py }, end: { x: px + arm, y: py },
        thickness: hair, color: black });
      page.drawLine({ start: { x: px, y: py - arm }, end: { x: px, y: py + arm },
        thickness: hair, color: black });
    } else if (e.type === 'text' && e.text) {
      try {
        /* 字級照比例不設下限；對齊點（72/73＋11/21）、寬度係數（41）、
           MTEXT 附著點（71）都套用，%%o/%%u 上下劃線段真的畫線。 */
        const tSize = Math.max(0.05, S(e.height || 2.5));
        const tRot = (e.rotation || 0) * Math.PI / 180;
        const dirX = Math.cos(tRot), dirY = Math.sin(tRot);
        const upX = -Math.sin(tRot), upY = Math.cos(tRot);
        const wf = e.widthFactor || 1;
        const segLines = [[]];
        (e.segments && e.segments.length ? e.segments
          : [{ text: String(e.text) }]).forEach(seg => {
          String(seg.text).split('\n').forEach((part, pi) => {
            if (pi) segLines.push([]);
            if (part) segLines[segLines.length - 1].push(
              { text: part, overline: !!seg.overline,
                underline: !!seg.underline, strike: !!seg.strike });
          });
        });
        const lineW = segs => segs.reduce((a, sg) =>
          a + font.widthOfTextAtSize(sg.text, tSize) * wf, 0);
        const widths = segLines.map(lineW);
        const maxW = Math.max(0, ...widths);
        let halign = e.halign || 0, valign = e.valign || 0;
        if (e._rawType === 'MTEXT' || (!halign && !valign && e.attach)) {
          const at = e.attach || 1;
          if (e._rawType === 'MTEXT') {
            halign = (at - 1) % 3 === 1 ? 1 : (at - 1) % 3 === 2 ? 2 : 0;
            valign = at <= 3 ? 3 : at <= 6 ? 2 : 1;
          }
        }
        const useAlign = (halign || valign) && e.alignX != null && e.alignY != null;
        const ox = X(useAlign ? e.alignX : e.x);
        const oy = Y(useAlign ? e.alignY : e.y);
        segLines.forEach((segs, li) => {
          if (!segs.length) return;
          const w = widths[li];
          let dx = halign === 1 || halign === 4 ? -w / 2 : halign === 2 ? -w : 0;
          if (halign === 0 && maxW && e._rawType === 'MTEXT') dx = 0;
          const dy = tSize * (valign === 3 ? -0.85 - 1.2 * li
            : valign === 2 ? (segLines.length - 1) * 0.6 - 0.35 - 1.2 * li
            : valign === 1 ? 0.25 + 1.2 * (segLines.length - 1 - li)
            : -1.2 * li);
          let cx = ox + dirX * dx + upX * dy;
          let cy = oy + dirY * dx + upY * dy;
          segs.forEach(sg => {
            const sw = font.widthOfTextAtSize(sg.text, tSize) * wf;
            if (wf !== 1 && PDFLib.concatTransformationMatrix) {
              /* 沿文字方向水平縮放寬度係數，字形真的變窄不重疊：
                 L = R·S(wf,1)·R⁻¹，繞段落起點縮放 */
              const a = wf * dirX * dirX + upX * upX;
              const b = wf * dirY * dirX + upY * upX;
              const c = wf * dirX * dirY + upX * upY;
              const d = wf * dirY * dirY + upY * upY;
              page.pushOperators(PDFLib.pushGraphicsState(),
                PDFLib.concatTransformationMatrix(a, b, c, d,
                  cx - (a * cx + c * cy), cy - (b * cx + d * cy)));
              page.drawText(sg.text, { x: cx, y: cy, font, size: tSize,
                color: black,
                rotate: e.rotation ? PDFLib.degrees(e.rotation) : undefined });
              page.pushOperators(PDFLib.popGraphicsState());
            } else {
              page.drawText(sg.text, { x: cx, y: cy, font, size: tSize,
                color: black,
                rotate: e.rotation ? PDFLib.degrees(e.rotation) : undefined });
            }
            const rule = (off) => page.drawLine({
              start: { x: cx + upX * off, y: cy + upY * off },
              end: { x: cx + dirX * sw + upX * off,
                y: cy + dirY * sw + upY * off },
              thickness: Math.max(0.2, tSize * 0.06), color: black });
            if (sg.overline) rule(tSize * 1.05);
            if (sg.underline) rule(-tSize * 0.18);
            if (sg.strike) rule(tSize * 0.35);
            cx += dirX * sw; cy += dirY * sw;
          });
        });
      } catch (err) {
        diag.add('skipped', 'text-glyph', '文字因字型缺字已跳過',
          '嵌入字型沒有這段文字的字形，該段文字未畫進 PDF。',
          { entityType: 'TEXT', layer: e.layer });
      }
    }
  };
  for (const e of pg.entities) {
    if (e.clipRect && PDFLib.moveTo && PDFLib.clip && PDFLib.endPath) {
      /* 視埠裁切：模型圖元只畫在視埠框內 */
      page.pushOperators(PDFLib.pushGraphicsState(),
        PDFLib.moveTo(X(e.clipRect.minX), Y(e.clipRect.minY)),
        PDFLib.lineTo(X(e.clipRect.maxX), Y(e.clipRect.minY)),
        PDFLib.lineTo(X(e.clipRect.maxX), Y(e.clipRect.maxY)),
        PDFLib.lineTo(X(e.clipRect.minX), Y(e.clipRect.maxY)),
        PDFLib.closePath(), PDFLib.clip(), PDFLib.endPath());
      try { drawEntity(e); }
      finally { page.pushOperators(PDFLib.popGraphicsState()); }
    } else drawEntity(e);
  }
  };
  selPages.forEach(drawPage);
  /* 書籤以頁籤名稱標示每一頁，方便對照原圖頁籤 */
  try {
    if ((selPages.length > 1 || allPages.length > 1) && PDFLib.PDFName && PDFLib.PDFHexString) {
      const ctx = doc.context;
      const outlineRef = ctx.nextRef();
      const refs = selPages.map(() => ctx.nextRef());
      selPages.forEach((pg, i) => {
        const dict = ctx.obj({});
        dict.set(PDFLib.PDFName.of('Title'),
          PDFLib.PDFHexString.fromText(pg.name));
        dict.set(PDFLib.PDFName.of('Parent'), outlineRef);
        dict.set(PDFLib.PDFName.of('Dest'), ctx.obj(
          [doc.getPage(i).ref, PDFLib.PDFName.of('Fit')]));
        if (i > 0) dict.set(PDFLib.PDFName.of('Prev'), refs[i - 1]);
        if (i < refs.length - 1)
          dict.set(PDFLib.PDFName.of('Next'), refs[i + 1]);
        ctx.assign(refs[i], dict);
      });
      const od = ctx.obj({});
      od.set(PDFLib.PDFName.of('Type'), PDFLib.PDFName.of('Outlines'));
      od.set(PDFLib.PDFName.of('First'), refs[0]);
      od.set(PDFLib.PDFName.of('Last'), refs[refs.length - 1]);
      od.set(PDFLib.PDFName.of('Count'), PDFLib.PDFNumber.of(refs.length));
      ctx.assign(outlineRef, od);
      doc.catalog.set(PDFLib.PDFName.of('Outlines'), outlineRef);
      doc.catalog.set(PDFLib.PDFName.of('PageMode'),
        PDFLib.PDFName.of('UseOutlines'));
    }
  } catch (e) { /* 書籤失敗不擋轉換 */ }
  const diagnostics = diag.list();
  return { bytes: await doc.save(), diagnostics,
    summary: window.CadCore.summarizeDiagnostics(diagnostics),
    entityCount, pageCount: selPages.length,
    layoutNames: selPages.map(pg => pg.name) };
}
/* #464 頁籤勾選視窗：預設全選（空白頁籤除外），至少勾一個 */
async function chooseCadLayouts(layouts) {
  const rows = layouts.map((lo, i) =>
    '<label class="row" style="justify-content:flex-start;gap:8px">' +
    '<input type="checkbox" class="cad-layout-check" value="' + i + '"' +
    (lo.empty ? '' : ' checked') + '>' +
    '<span>' + esc(lo.name) + '</span>' +
    '<span class="hint">' + (lo.kind === 'model' ? '模型' : '圖紙版面') +
    (lo.empty ? '・空白頁籤' : '・' + lo.entityCount + ' 圖元') +
    '</span></label>').join('');
  const ok = await showModal('選擇要轉換的頁籤',
    '<p class="hint">每個勾選頁籤出 PDF 一頁，順序同頁籤順序。</p>' +
    '<div class="row" style="justify-content:flex-start;gap:8px">' +
    '<button type="button" id="cad-layout-all">全選</button>' +
    '<button type="button" id="cad-layout-none">全不選</button></div>' +
    '<div style="max-height:50vh;overflow:auto">' + rows + '</div>',
    '開始轉換', { onShow: () => {
      const checks = [...document.querySelectorAll('.cad-layout-check')];
      const okBtn = $('#modal-ok');
      const sync = () => {
        okBtn.disabled = !checks.some(c => c.checked);
      };
      checks.forEach(c => { c.onchange = sync; });
      $('#cad-layout-all').onclick = () => {
        checks.forEach(c => { c.checked = true; }); sync(); };
      $('#cad-layout-none').onclick = () => {
        checks.forEach(c => { c.checked = false; }); sync(); };
      sync();
    } });
  if (!ok) return null;
  return [...document.querySelectorAll('.cad-layout-check')]
    .filter(c => c.checked).map(c => layouts[Number(c.value)].id);
}
/* 圖片轉 CAD 圖塊：本地 AI＋AutoCAD script、不要簡化。
   只用本機引擎（llama/Ollama）的視覺模型逐部件填固定規格，
   程式驗證換算＋量測補齊；本地 AI 不可用時明說並退回程式量測
   不簡化方式，不靜默假裝 AI 做過。 */
async function imageCadAiSpec(canvas) {
  const Llm = window.LlmCore, C = window.ImageCadCore;
  if (!Llm || !C || !window.api || !window.api.llmChat)
    return { spec: null, note: '本地 AI 核心未載入，改用程式量測（不簡化）' };
  const cfg = Llm.normalizeConfig(store.prefs || {});
  if (cfg.engine === 'api')
    return { spec: null, note: '目前是雲端引擎，本地 AI 未啟動，改用程式量測（不簡化）' };
  const invalid = Llm.validateConfig(cfg);
  if (invalid) return { spec: null, note: '本地 AI 未就緒（' + invalid + '），改用程式量測（不簡化）' };
  const modelName = cfg.engine === 'llama' ? cfg.llamaModel : cfg.ollamaModel;
  /* llama 不只看名字：已選/已載入 mmproj 就算視覺（#347 Muse-Glimmer） */
  if (window.V10UI && window.V10UI.visionCapability) {
    const cap = await window.V10UI.visionCapability(cfg);
    if (!cap.ok)
      return { spec: null, note: (cap.note || '目前本地模型不是視覺模型') +
        '，改用程式量測（不簡化）' };
  } else if (!Llm.isVisionModelName(modelName))
    return { spec: null, note: '目前本地模型不是視覺模型，改用程式量測（不簡化）' };
  try {
    const img = canvas.toDataURL('image/jpeg', 0.9);
    const ask = async (prompt) => {
      const messages = Llm.attachImages([{ role: 'user', content: prompt }], [img], cfg.engine);
      const r = await window.api.llmChat({
        id: 'image-cad-' + Date.now(),
        config: { llmEngine: cfg.engine, llmApiBaseUrl: cfg.apiBaseUrl,
          llmApiKey: cfg.apiKey, llmApiModel: cfg.apiModel,
          llmOllamaUrl: cfg.ollamaUrl, llmOllamaModel: cfg.ollamaModel,
          llmLlamaUrl: cfg.llamaUrl, llmLlamaModel: cfg.llamaModel,
          llmStream: false, llmReasoningEffort: 'none', llmMaxTokens: 8192 },
        messages });
      const text = String((r && r.text) || '');
      const a = text.indexOf('{'), b = text.lastIndexOf('}');
      if (a < 0 || b <= a) return null;
      return C.parseAiAssistSpec(text.slice(a, b + 1));
    };
    let spec = await ask(C.buildAiAssistPrompt());
    if (!spec || !(spec.partList || []).some(pt => pt.box)) {
      status('本地 AI 部件規格不完整，重新辨識一次…');
      spec = await ask(C.buildAiAssistPrompt() + ' 再次提醒：每個部件都要有 box 相對位置範圍，不要簡化。');
    }
    if (!spec || !(spec.partList || []).some(pt => pt.box))
      return { spec: null, note: '本地 AI 回覆無法驗證，改用程式量測（不簡化）' };
    const n = spec.partList.filter(pt => pt.box).length;
    return { spec, note: '本地 AI 已逐部件辨識 ' + n + ' 個部件，程式量測補齊漏掉的小配件' };
  } catch (e) {
    return { spec: null, note: '本地 AI 辨識失敗，改用程式量測（不簡化）' };
  }
}

const actions = {
  calloutStyles: () => calloutStylesFlow(),
  stampGrid: () => stampGridFlow(),
  pasteClipboard: (pi, x, y) => pasteClipboardAt(pi, x, y),
  copyImage: () => copySelectedImage(),
  closeDoc: () => closeDoc(),
  open: () => openFlow(false),
  openTab: () => openFlow(true),
  // #7：Ctrl+S 原地儲存（無原路徑時另存），Ctrl+Shift+S 另存新檔
  save: () => {
    if (sources[0] && sources[0].path && actions.v8SaveOverwrite) return actions.v8SaveOverwrite();
    return saveAs(null);
  },
  saveAs: () => saveAs(null),
  saveOptimized: async () => {
    if (!needDoc()) return;
    /* #139 防重複點擊；進階最佳化：圖片降取樣／JPEG 重壓縮／灰階／移除縮圖與中繼資料 */
    if (saveOptimizedRunning) { status('最佳化另存處理中，請稍候…'); return; }
    saveOptimizedRunning = true;
    try {
      const encWarn = sources.some(src => src && src.wasEncrypted)
        ? '<p class="hint">注意：原文件為加密檔，已解密開啟；最佳化輸出為未加密檔，如需密碼請再用加密另存。</p>' : '';
      const optOk = await showModal('進階最佳化另存', encWarn +
        '<div class="row"><label><input id="opt-objstm" type="checkbox" checked> 物件串流壓縮（減少結構冗餘）</label></div>' +
        '<div class="row"><label><input id="opt-reimg" type="checkbox" checked> 圖片降取樣與重新壓縮</label></div>' +
        '<div class="row"><label>目標解析度</label><select id="opt-dpi">' +
          '<option value="72">72 DPI（最小檔體）</option><option value="96">96 DPI（網頁閱讀）</option>' +
          '<option value="150" selected>150 DPI（均衡推薦）</option><option value="200">200 DPI（清晰）</option>' +
          '<option value="300">300 DPI（印刷級）</option></select></div>' +
        '<div class="row"><label>JPEG 品質</label><input id="opt-qual" type="number" min="30" max="95" step="5" value="75"><span>%</span></div>' +
        '<div class="row"><label><input id="opt-gray" type="checkbox"> 圖片轉灰階內容（省墨；仍以 RGB JPEG 封裝，非單通道灰階，變大則保留原圖）</label></div>' +
        '<div class="row"><label><input id="opt-thumb" type="checkbox" checked> 移除內嵌頁面縮圖</label></div>' +
        '<div class="row"><label><input id="opt-meta" type="checkbox"> 移除文件中繼資料（/Info 標題作者日期與 XMP 整段移除）</label></div>');
      if (!optOk) { status('最佳化另存已取消'); return; }
      const useObjStm = $('#opt-objstm').checked;
      const recompressImages = $('#opt-reimg').checked;
      const targetDpi = parseInt($('#opt-dpi').value, 10) || 150;
      const jpegQuality = Math.max(0.3, Math.min(0.95, (parseInt($('#opt-qual').value, 10) || 75) / 100));
      const grayscale = $('#opt-gray').checked;
      const stripThumbnails = $('#opt-thumb').checked;
      const stripMetadata = $('#opt-meta').checked;

      status('最佳化另存：產生中…');
      showProgress('最佳化另存');
      setProgress(0.08, '組裝文件內容…');
      await new Promise(r => setTimeout(r, 30));
      const normal = await buildOutput(null);
      if (progressCancelled) { status('最佳化另存已取消'); return; }

      const canvasRecompress = async (info) => {
        /* 防呆（核心已先擋）：CMYK/ICC 等非 RGB/灰階不進瀏覽器解碼，
           Adobe CMYK JPEG 可能反相/偏色，寧可原樣保留。 */
        if (info.colorSpace && info.colorSpace !== '/DeviceRGB' &&
            info.colorSpace !== '/DeviceGray') return null;
        let srcCanvas = null;
        if (info.filter === '/DCTDecode') {
          const blob = new Blob([info.rawBytes], { type: 'image/jpeg' });
          const url = URL.createObjectURL(blob);
          try {
            const img = await loadImage(url);
            srcCanvas = document.createElement('canvas');
            srcCanvas.width = img.naturalWidth || info.width;
            srcCanvas.height = img.naturalHeight || info.height;
            srcCanvas.getContext('2d').drawImage(img, 0, 0);
          } finally { URL.revokeObjectURL(url); }
        } else {
          const decoded = info.filter === '/FlateDecode'
            ? PDFLib.decodePDFRawStream(info.stream).decode()
            : info.rawBytes;
          const pixels = info.width * info.height;
          const isRgb = info.colorSpace === '/DeviceRGB' && decoded.length === pixels * 3;
          const isGray = info.colorSpace === '/DeviceGray' && decoded.length === pixels;
          if (!isRgb && !isGray) return null;
          srcCanvas = document.createElement('canvas');
          srcCanvas.width = info.width; srcCanvas.height = info.height;
          const sctx = srcCanvas.getContext('2d');
          const id = sctx.createImageData(info.width, info.height);
          for (let p = 0; p < pixels; p++) {
            const o = p * 4;
            if (isRgb) { id.data[o] = decoded[p * 3]; id.data[o + 1] = decoded[p * 3 + 1]; id.data[o + 2] = decoded[p * 3 + 2]; }
            else { const g = decoded[p]; id.data[o] = g; id.data[o + 1] = g; id.data[o + 2] = g; }
            id.data[o + 3] = 255;
          }
          sctx.putImageData(id, 0, 0);
        }
        const dst = document.createElement('canvas');
        dst.width = info.targetW; dst.height = info.targetH;
        const dctx = dst.getContext('2d');
        dctx.drawImage(srcCanvas, 0, 0, info.targetW, info.targetH);
        if (info.grayscale) {
          const id = dctx.getImageData(0, 0, dst.width, dst.height);
          for (let i = 0; i < id.data.length; i += 4) {
            const y = Math.round(0.299 * id.data[i] + 0.587 * id.data[i + 1] + 0.114 * id.data[i + 2]);
            id.data[i] = y; id.data[i + 1] = y; id.data[i + 2] = y;
          }
          dctx.putImageData(id, 0, 0);
        }
        const jpegBlob = await new Promise(resolve => dst.toBlob(resolve, 'image/jpeg', info.quality));
        if (!jpegBlob) return null;
        /* 誠實標示：canvas JPEG 是 RGB 三通道封裝，勾灰階只是內容轉灰，
           不是單通道 DeviceGray，故 isGrayscale 恆為 false（寫 DeviceRGB）。 */
        return { jpegBytes: new Uint8Array(await jpegBlob.arrayBuffer()), width: dst.width, height: dst.height, isGrayscale: false };
      };

      setProgress(0.45, '最佳化圖片與結構…');
      await new Promise(r => setTimeout(r, 30));
      let optRes;
      if (window.OptimizeCore) {
        optRes = await window.OptimizeCore.optimizePdf({
          PDFLib, pdfBytes: normal,
          opts: { useObjectStreams: useObjStm, recompressImages, targetDpi, jpegQuality, grayscale, stripMetadata, stripThumbnails },
          recompressImage: canvasRecompress,
          onProgress: (ratio, done, tot) => setProgress(0.45 + ratio * 0.45, '重壓縮圖片 ' + done + '/' + tot + '…')
        });
      } else {
        const fallbackBytes = await buildOutput(null, { optimize: true });
        optRes = { bytes: fallbackBytes, beforeBytes: normal.length, afterBytes: fallbackBytes.length,
          savedBytes: Math.max(0, normal.length - fallbackBytes.length),
          savedPercent: normal.length ? Math.round(Math.max(0, normal.length - fallbackBytes.length) / normal.length * 1000) / 10 : 0,
          imagesShrunk: 0, thumbsRemoved: 0 };
      }
      if (progressCancelled) { status('最佳化另存已取消'); return; }
      setProgress(1, '產生完成');
      hideProgress();
      const kb = n => (n / 1024).toFixed(1) + ' KB';
      const warnHtml = (optRes.warnings || []).map(w =>
        '<p class="hint">' + esc(w) + '</p>').join('');
      const ok = await showModal('最佳化另存',
        '<p>一般另存：' + kb(optRes.beforeBytes) + '<br>最佳化後：' + kb(optRes.afterBytes) +
        '（節省 ' + optRes.savedPercent + '%）</p>' +
        '<p class="hint">圖片重壓縮 ' + optRes.imagesShrunk + ' 張、移除縮圖 ' + optRes.thumbsRemoved + ' 張。按確定儲存最佳化版。</p>' +
        warnHtml);
      if (!ok) { status('最佳化另存已取消'); return; }
      const saved = await window.api.savePdf(optRes.bytes, defaultSaveName('-最佳化'));
      if (saved) {
        /* #413 最佳化另存也是存檔成功：清未存旗標，後續 Ctrl+S 存到新位置 */
        if (sources[0] && /[\\/]/.test(String(saved))) {
          sources[0].path = String(saved);
          sources[0].name = String(saved).split(/[\\/]/).pop();
        }
        markClean();
      }
      status(saved ? '已儲存：' + saved : '已取消');
    } catch (err) {
      console.error(err);
      hideProgress();
      status('最佳化另存失敗：' + errText(err));
      await showModal('最佳化另存失敗',
        '<p>' + esc(errText(err)) + '</p>' +
        '<p class="hint">檔案尚未儲存。可以先用一般「另存新檔」，或把這段錯誤回報。</p>');
    } finally {
      hideProgress();
      saveOptimizedRunning = false;
    }
  },
  optimizeInfo: () => actions.saveOptimized(),
  saveIncremental: async () => {
    if (!needDoc()) return;
    if (!window.IncrementalSaveCore) { status('增量儲存元件未載入'); return; }
    const baseline = (docs[activeDoc] && docs[activeDoc]._incrBaseline) || null;
    const chk = window.IncrementalSaveCore.canIncrementalSave({
      sources, pages, origPageCount: sources[0] ? sources[0].pageCount : null,
      formValues, extras, metadata,
      origFormValues: baseline ? baseline.formValues : null,
      origBookmarks: baseline ? baseline.bookmarks : null,
      origMetadata: baseline ? baseline.metadata : null,
      origAnnots: baseline ? baseline.annots : null
    });
    if (!chk.ok) {
      const goFull = await showModal('無法使用增量儲存',
        '<p>' + esc(chk.reason) + '</p>' +
        '<p class="hint">按確定改用一般「另存新檔」。</p>');
      if (goFull) return saveAs(null);
      return;
    }
    status('增量儲存：產生增量更新中…');
    try {
      const res = await window.IncrementalSaveCore.buildIncrementalPdf({
        PDFLib, origBytes: sources[0].bytes, pages, metadata
      });
      const kb = n => (n / 1024).toFixed(1) + ' KB';
      const ok = await showModal('增量儲存',
        '<p>原始檔案：' + kb(res.origSize) + '<br>附加增量：+' + kb(res.addedBytes) +
        '（' + res.objectsWritten + ' 個物件）<br>總大小：' + kb(res.bytes.length) + '</p>' +
        '<p class="hint">原檔原始位元組完全保留（既有數位簽章摘要不受破壞），僅於檔尾附加新增註解與中繼資料。</p>');
      if (!ok) { status('增量儲存已取消'); return; }
      const saved = await window.api.savePdf(res.bytes, defaultSaveName('-增量'));
      if (saved) {
        if (sources[0] && /[\\/]/.test(String(saved))) {
          sources[0].path = String(saved);
          sources[0].name = String(saved).split(/[\\/]/).pop();
        }
        markClean();
      }
      status(saved ? '已增量儲存：' + saved : '已取消');
    } catch (err) {
      console.error(err);
      status('增量儲存失敗：' + errText(err));
    }
  },
  print: () => { disarmDrawingTool(); return printDoc(); },
  props: async () => {
    if (!needDoc()) return;
    const vs = pageViewSize(curPage());
    const mm = v => (v * 25.4 / 72).toFixed(1);
    const ok = await showModal('文件屬性',
      '<div class="row"><label>頁數</label><span>' + pages.length + ' 頁</span></div>' +
      '<div class="row"><label>本頁大小</label><span>' + mm(vs.baseW) + ' × ' + mm(vs.baseH) + ' mm</span></div>' +
      '<div class="row"><label>標題</label><input id="prop-title" type="text" value="' + escapeAttr(metadata.title) + '"></div>' +
      '<div class="row"><label>作者</label><input id="prop-author" type="text" value="' + escapeAttr(metadata.author) + '"></div>' +
      '<div class="row"><label>主題</label><input id="prop-subject" type="text" value="' + escapeAttr(metadata.subject || '') + '"></div>' +
      '<div class="row"><label>關鍵字</label><input id="prop-kw" type="text" value="' + escapeAttr(metadata.keywords || '') + '" placeholder="逗號分隔"></div>');
    if (!ok) return;
    pushHistory();
    metadata.title = $('#prop-title').value;
    metadata.author = $('#prop-author').value;
    metadata.subject = $('#prop-subject').value;
    metadata.keywords = $('#prop-kw').value;
    status('文件屬性已更新，另存新檔時生效');
  },
  /* 頁面屬性（右鍵縮圖）：尺寸/方向/旋轉/頁面框/註解與表單數/真實預覽。
     顯示在既有內建屬性面板（#props），不另開對話框；旋轉隨選即時套用。 */
  pageProperties: async (idx) => {
    if (!needDoc()) return;
    const i = (idx == null || !pages[idx]) ? current : idx;
    const pg = pages[i], vs = pageViewSize(pg);
    const mm = v => (v * 25.4 / 72).toFixed(1);
    /* 調整尺寸只存 targetSize、另存才寫入；屬性要顯示套用後的有效尺寸，
       不能讀原始檔尺寸，否則 wang 看到 420.2×297 沒變以為沒套用。 */
    const eff = (pg.targetSize && pg.targetSize.w > 0)
      ? { w: pg.targetSize.w, h: pg.targetSize.h } : vs;
    const paper = [[210,297,'A4'],[297,420,'A3'],[148,210,'A5'],[216,279,'Letter'],[216,356,'Legal']]
      .find(z => Math.abs(mm(eff.w)-z[0])<2 && Math.abs(mm(eff.h)-z[1])<2);
    let boxes = null;
    try {
      if (!pg.blank && sources[pg.src]) {
        const doc = await PDFLib.PDFDocument.load(sources[pg.src].bytes.slice(), { ignoreEncryption: true });
        const page = doc.getPage(pg.srcIndex);
        boxes = { MediaBox: page.getMediaBox(), CropBox: page.getCropBox(),
          TrimBox: page.getTrimBox(), BleedBox: page.getBleedBox(), ArtBox: page.getArtBox() };
      }
    } catch (e) { boxes = null; }
    if (!boxes) {
      const b = { x: vs.ox || 0, y: vs.oy || 0, width: vs.baseW, height: vs.baseH };
      boxes = { MediaBox: b, CropBox: b, TrimBox: b, BleedBox: b, ArtBox: b };
    }
    if (pg.crop) boxes.CropBox = { x: pg.crop.x, y: pg.crop.y, width: pg.crop.w, height: pg.crop.h };
    if (pg.targetSize && pg.targetSize.w > 0) {
      const tb = { x: 0, y: 0, width: pg.targetSize.w, height: pg.targetSize.h };
      boxes = { MediaBox: tb, CropBox: tb, TrimBox: tb, BleedBox: tb, ArtBox: tb };
    }
    const boxRow = name => {
      const b = boxes[name], same = name !== 'CropBox' &&
        ['x','y','width','height'].every(k => Math.abs(b[k]-boxes.CropBox[k]) < 0.5);
      return '<div class="row"><label>' + name + '</label><span>' +
        (same ? '同 CropBox' : mm(b.x) + ', ' + mm(b.y) + ' — ' + mm(b.width) + ' × ' + mm(b.height) + ' mm') +
        '</span></div>';
    };
    const fieldCount = (!pg.blank && sources[pg.src] ? (sources[pg.src].fields || []) : [])
      .filter(fl => (fl.widgets || []).some(w => w.pageIndex === pg.srcIndex)).length;
    let preview = '';
    try {
      const { canvas } = await renderPageToCanvas(pg, Math.min(0.5, 260 / vs.w));
      preview = canvas.toDataURL('image/png');
    } catch (e) { preview = ''; }
    const rotOpts = [0,90,180,270].map(r =>
      '<option value="' + r + '"' + (vs.rot === r ? ' selected' : '') + '>' + r + '°</option>').join('');
    /* wang 指定：用之前內建的屬性面板顯示，不另開對話框。 */
    const panel = $('#props'), body = $('#props-body');
    const badge = document.querySelector('.props-badge');
    if (badge) badge.textContent = '頁面屬性 — 第 ' + (i + 1) + ' 頁';
    body.innerHTML =
      '<div class="props-sec">頁面</div>' +
      '<div class="row"><label>頁面大小</label><span>' + mm(eff.w) + ' × ' + mm(eff.h) + ' mm' +
        (paper ? '（' + paper[2] + '）' : '') + '</span></div>' +
      '<div class="row"><label>點數尺寸</label><span>' + Math.round(eff.w) + ' × ' + Math.round(eff.h) + ' pt</span></div>' +
      '<div class="row"><label>方向</label><span>' + (eff.w > eff.h ? '橫式' : '直式') + '</span></div>' +
      '<div class="row"><label>旋轉角度</label><select id="pp-rot">' + rotOpts + '</select></div>' +
      '<div class="row"><label>註解數量</label><span>' + (pg.anns || []).length + '</span></div>' +
      '<div class="row"><label>表單欄位</label><span>' + fieldCount + '</span></div>' +
      '<div class="props-sec">頁面框（mm）</div>' +
      ['MediaBox','CropBox','TrimBox','BleedBox','ArtBox'].map(boxRow).join('') +
      ((pg.crop || pg.margins || pg.targetSize) ? '<p class="hint">含尚未另存的尺寸／裁切設定，另存時寫入 PDF。</p>' : '') +
      (preview ? '<div class="props-sec">真實頁面預覽</div><img alt="真實頁面預覽" src="' + preview + '" style="max-width:100%;border:1px solid #c9d3e0">' : '') +
      '<div class="row"><button id="pp-crop" type="button">裁切頁面…</button>' +
      '<button id="pp-resize" type="button">調整頁面尺寸…</button></div>';
    panel.hidden = false;
    $('#pp-rot').addEventListener('change', e => {
      const sel = parseInt(e.target.value, 10);
      if (!isNaN(sel) && sel !== vs.rot) {
        const baseRot = ((vs.rot - (pg.rot || 0)) % 360 + 360) % 360;
        pageOp(() => { pg.rot = ((sel - baseRot) % 360 + 360) % 360; },
          '第 ' + (i + 1) + ' 頁旋轉角度已改為 ' + sel + '°');
        actions.pageProperties(i);
      }
    });
    $('#pp-crop').onclick = () => { goPage(i); actions.cropSplit('crop'); };
    $('#pp-resize').onclick = () => { goPage(i); if (actions.v6Normalize) actions.v6Normalize(); };
  },
  /* 裁切／分割頁面（#381，設計 v5）：同一對話框兩分頁。
     邊距裁切：手動邊距／去白邊、套用到頁面框、真實預覽拖框。
     X/Y 線分割：快速切塊、切一半可疊加、按鈕新增線（各最多 10 條）、
     線條可拖拉、右鍵線條刪除；每塊變一頁、保持原尺寸不縮放。 */
  cropSplit: async (startTab) => {
    if (!needDoc()) return;
    const C = window.CropSplitCore;
    if (!C) { status('裁切／分割核心未載入'); return; }
    const pg = curPage();
    const mmOf = pt => pt * 25.4 / 72, ptOf = mm => mm * 72 / 25.4;
    /* 裁切分頁用完整原頁（重開還原既有邊距、不二次裁切 #402）；
       分割分頁用目前檢視範圍（已裁切就切框內）。 */
    const fullVsOf = q => {
      const v = pageViewSize(q);
      if (!v.cropRect) return v;
      const swap = v.rot === 90 || v.rot === 270;
      return { w: swap ? v.fullBaseH : v.fullBaseW,
        h: swap ? v.fullBaseW : v.fullBaseH, rot: v.rot,
        baseW: v.fullBaseW, baseH: v.fullBaseH,
        ox: v.fullOx || 0, oy: v.fullOy || 0 };
    };
    let vs = startTab === 'split' ? pageViewSize(pg) : fullVsOf(pg);
    let preview = '', scanCanvas = null;
    const previews = {};
    try {
      const rf = await renderPageToCanvas(pg,
        Math.min(3, 1600 / Math.max(fullVsOf(pg).w, fullVsOf(pg).h)),
        { fullPage: true });
      previews.crop = rf.canvas.toDataURL('image/png');
      if (pg.crop) {
        const rv = await renderPageToCanvas(pg,
          Math.min(3, 1600 / Math.max(pageViewSize(pg).w, pageViewSize(pg).h)));
        previews.split = rv.canvas.toDataURL('image/png');
        scanCanvas = startTab === 'split' ? rv.canvas : rf.canvas;
      } else { previews.split = previews.crop; scanCanvas = rf.canvas; }
      preview = startTab === 'split' ? previews.split : previews.crop;
    } catch (e) { preview = ''; }
    const initMg = pg.crop
      ? (() => { const m = C.cropToMargins(pg.crop, fullVsOf(pg));
          return { left: mmOf(m.left), right: mmOf(m.right),
            top: mmOf(m.top), bottom: mmOf(m.bottom) }; })()
      : { left: 10, right: 10, top: 10, bottom: 10 };
    const st = { tab: startTab === 'split' ? 'split' : 'crop',
      mg: initMg, x: [0.5], y: [0.5] };
    const num = (id, label, v) =>
      '<div class="row"><label>' + label + '</label>' +
      '<input id="' + id + '" type="number" min="0" step="0.5" value="' + v + '" style="width:80px"> mm</div>';
    const body =
      '<div style="display:flex;justify-content:flex-end;gap:6px;margin-bottom:6px">' +
      '<button id="cs-max" type="button" title="還原／最大化">☐</button>' +
      '<button id="cs-close" type="button" title="關閉">✕</button></div>' +
      '<div class="cs-layout">' +
      '<div class="cs-settings">' +
      '<div class="row seg" id="cs-tabs">' +
      '<button type="button" data-tab="crop">邊距裁切</button>' +
      '<button type="button" data-tab="split">X／Y 線分割</button></div>' +
      '<div id="cs-pane-crop">' +
      '<div class="row"><label>裁切方式</label><select id="cs-mode">' +
      '<option value="manual">手動邊距</option><option value="white">去白邊</option></select></div>' +
      num('cs-mg-l', '左邊距', initMg.left.toFixed(1)) + num('cs-mg-r', '右邊距', initMg.right.toFixed(1)) +
      num('cs-mg-t', '上邊距', initMg.top.toFixed(1)) + num('cs-mg-b', '下邊距', initMg.bottom.toFixed(1)) +
      '<div class="row"><label>套用到框</label><select id="cs-box">' +
      ['CropBox', 'MediaBox', 'TrimBox', 'BleedBox', 'ArtBox']
        .map(b => '<option value="' + b + '">' + b + '</option>').join('') + '</select></div>' +
      '<label class="chk"><input id="cs-showboxes" type="checkbox"> 顯示所有頁面框</label> ' +
      '<label class="chk"><input id="cs-ratio" type="checkbox"> 保持比例</label><br>' +
      '<label class="chk"><input id="cs-remove" type="checkbox"> 移除框外內容</label> ' +
      '<label class="chk"><input id="cs-fitsize" type="checkbox"> 頁面大小配合裁切</label><br>' +
      '<label class="chk"><input id="cs-zero" type="checkbox"> MediaBox 原點歸零</label>' +
      '<div class="row" style="margin-top:8px">' +
      '<button id="cs-mg-zero" type="button">邊距歸零</button>' +
      '<button id="cs-mg-restore" type="button">還原</button>' +
      '<button id="cs-mg-white" type="button">設為白邊</button></div>' +
      '<p class="hint">拖拉方框四邊／四角調整裁切範圍，框內可拖移整框；移除框外內容為視覺蓋除，機密內容請用遮蔽。</p>' +
      '</div>' +
      '<div id="cs-pane-split" hidden>' +
      '<p><b>快速切塊</b></p><div class="row" id="cs-quick">' +
      [2, 4, 6, 9].map(n => '<button type="button" data-n="' + n + '">' + n + ' 塊</button>').join('') +
      '<button type="button" data-n="0">自訂</button></div>' +
      '<p><b>切中間一半（可疊加）</b></p><div class="row">' +
      '<button id="cs-half-x" type="button">X 軸切一半</button>' +
      '<button id="cs-half-y" type="button">Y 軸切一半</button></div>' +
      '<p class="hint">X：左右分一半　Y：上下分一半；兩個一起按 → 十字切成 4 塊</p>' +
      '<p><b>新增線條（按鈕）</b></p><div class="row">' +
      '<button id="cs-add-x" type="button">＋ 新增垂直線 (X)</button>' +
      '<button id="cs-add-y" type="button">＋ 新增水平線 (Y)</button></div>' +
      '<p class="hint">X、Y 各最多 10 條；新增後拖拉移動位置<br>' +
      '刪除線條：在該線條上按右鍵 → 刪除線條</p>' +
      '<div class="row"><button id="cs-dist" type="button">平均分配</button>' +
      '<button id="cs-clear" type="button">清除全部線條</button></div>' +
      '<p id="cs-result" style="font-weight:bold"></p>' +
      '<p class="hint">切完後：每塊變成一頁 PDF，保持原尺寸、不放大也不縮小；' +
      '要改尺寸，請再用「調整頁面尺寸」功能自己調整。</p>' +
      '</div>' +
      '<fieldset style="margin-top:10px"><legend>頁面範圍</legend>' +
      '<div class="row"><label>範圍</label><select id="cs-range-kind">' +
      '<option value="current">目前頁面</option><option value="all">全部頁面</option>' +
      '<option value="custom">自訂</option></select>' +
      '<input id="cs-range" type="text" placeholder="如 1-3,5" style="width:110px"></div>' +
      '<div class="row"><label>子集</label><select id="cs-subset">' +
      '<option value="all">全部</option><option value="odd">奇數頁</option>' +
      '<option value="even">偶數頁</option></select></div></fieldset>' +
      '</div>' +
      '<div class="cs-preview-pane">' +
      '<p><b>真實 PDF 即時預覽</b>（第 ' + (current + 1) + ' 頁）</p>' +
      '<div id="cs-preview">' +
      (preview ? '<img id="cs-img" alt="真實頁面預覽" src="' + preview +
        '" draggable="false">' : '') +
      '<div id="cs-overlay" style="position:absolute;inset:0"></div></div>' +
      '<p class="hint" id="cs-preview-hint"></p></div></div>';
    let drawRef = null;
    const ok = await showModal('裁切／分割頁面', body, '確定',
      { wide: true, windowControls: true,
        resizable: { storageKey: 'cropSplitModalSize', minW: 820, minH: 560,
          defaultW: 1180, defaultH: 760 },
        onResize: () => { if (drawRef) drawRef(); },
        onShow: () => {
          const $id = id => document.getElementById(id);
          const overlay = $id('cs-overlay'), wrap = $id('cs-preview');
          const readMg = () => {
            st.mg = { left: +$id('cs-mg-l').value || 0, right: +$id('cs-mg-r').value || 0,
              top: +$id('cs-mg-t').value || 0, bottom: +$id('cs-mg-b').value || 0 };
          };
          const writeMg = () => {
            $id('cs-mg-l').value = st.mg.left.toFixed(1);
            $id('cs-mg-r').value = st.mg.right.toFixed(1);
            $id('cs-mg-t').value = st.mg.top.toFixed(1);
            $id('cs-mg-b').value = st.mg.bottom.toFixed(1);
          };
          const draw = () => {
            /* 右邊預覽跟著視窗縮放：依預覽窗可用寬高等比塞滿置中（#401） */
            const pane = wrap.parentElement;
            if (pane && pane.clientWidth > 0) {
              const availW = pane.clientWidth - 4;
              const availH = Math.max(160, pane.clientHeight - 76);
              const wpx = Math.max(120, Math.min(availW, availH * vs.w / vs.h));
              wrap.style.width = wpx + 'px';
              wrap.style.height = (wpx * vs.h / vs.w) + 'px';
            }
            overlay.innerHTML = '';
            document.querySelectorAll('#cs-tabs button').forEach(b =>
              b.classList.toggle('on', b.dataset.tab === st.tab));
            $id('cs-pane-crop').hidden = st.tab !== 'crop';
            $id('cs-pane-split').hidden = st.tab !== 'split';
            if (st.tab === 'crop') {
              readMg();
              const l = ptOf(st.mg.left) / vs.w * 100, r = ptOf(st.mg.right) / vs.w * 100;
              const t = ptOf(st.mg.top) / vs.h * 100, b = ptOf(st.mg.bottom) / vs.h * 100;
              /* 真正的裁切方框（#402 wang）：框外變暗、框線在框邊、
                 拖把只在四邊/四角，不再是貫穿全圖的粗線。 */
              const shade = css => {
                const d = document.createElement('div');
                d.style.cssText = 'position:absolute;background:rgba(30,35,45,.45);' +
                  'pointer-events:none;' + css;
                overlay.appendChild(d);
              };
              shade('left:0;right:0;top:0;height:' + t + '%');
              shade('left:0;right:0;bottom:0;height:' + b + '%');
              shade('left:0;width:' + l + '%;top:' + t + '%;bottom:' + b + '%');
              shade('right:0;width:' + r + '%;top:' + t + '%;bottom:' + b + '%');
              const frame = document.createElement('div');
              frame.id = 'cs-crop-frame';
              frame.title = '拖移整框調整裁切位置';
              frame.style.cssText = 'position:absolute;border:2px solid #e65100;' +
                'box-sizing:border-box;cursor:move;left:' + l + '%;right:' + r +
                '%;top:' + t + '%;bottom:' + b + '%';
              overlay.appendChild(frame);
              if ($id('cs-showboxes').checked) {
                ['MediaBox', 'CropBox', 'TrimBox', 'BleedBox', 'ArtBox'].forEach((bn, i) => {
                  const bx = document.createElement('div');
                  const inset = i * 1.2;
                  bx.style.cssText = 'position:absolute;pointer-events:none;' +
                    'border:1px dashed ' + ['#888', '#e65100', '#2f6fed', '#0a0', '#a0a'][i] +
                    ';left:' + inset + '%;right:' + inset + '%;top:' + inset +
                    '%;bottom:' + inset + '%';
                  bx.innerHTML = '<span style="font-size:10px;background:#fff">' + bn + '</span>';
                  overlay.appendChild(bx);
                });
              }
              const dragMg = (sides, e) => {
                e.preventDefault(); e.stopPropagation();
                const rect = wrap.getBoundingClientRect();
                const startMg = Object.assign({}, st.mg);
                const sx = e.clientX, sy = e.clientY;
                const move = ev => {
                  const fx = (ev.clientX - rect.left) / rect.width;
                  const fy = (ev.clientY - rect.top) / rect.height;
                  if (sides.includes('move')) {
                    const dx = mmOf((ev.clientX - sx) / rect.width * vs.w);
                    const dy = mmOf((ev.clientY - sy) / rect.height * vs.h);
                    const wMm = mmOf(vs.w) - startMg.left - startMg.right;
                    const hMm = mmOf(vs.h) - startMg.top - startMg.bottom;
                    st.mg.left = Math.max(0, Math.min(mmOf(vs.w) - wMm, startMg.left + dx));
                    st.mg.right = mmOf(vs.w) - wMm - st.mg.left;
                    st.mg.top = Math.max(0, Math.min(mmOf(vs.h) - hMm, startMg.top + dy));
                    st.mg.bottom = mmOf(vs.h) - hMm - st.mg.top;
                  } else {
                    if (sides.includes('left')) st.mg.left = Math.max(0, mmOf(fx * vs.w));
                    if (sides.includes('right')) st.mg.right = Math.max(0, mmOf((1 - fx) * vs.w));
                    if (sides.includes('top')) st.mg.top = Math.max(0, mmOf(fy * vs.h));
                    if (sides.includes('bottom')) st.mg.bottom = Math.max(0, mmOf((1 - fy) * vs.h));
                    if ($id('cs-ratio').checked && sides.length === 1 &&
                        startMg[sides[0]] > 0) {
                      const k = st.mg[sides[0]] / startMg[sides[0]];
                      ['left', 'right', 'top', 'bottom'].forEach(s2 => {
                        if (s2 !== sides[0]) st.mg[s2] = startMg[s2] * k;
                      });
                    }
                  }
                  writeMg(); draw();
                };
                const up = () => {
                  window.removeEventListener('pointermove', move);
                  window.removeEventListener('pointerup', up);
                };
                window.addEventListener('pointermove', move);
                window.addEventListener('pointerup', up);
              };
              frame.addEventListener('pointerdown', e => dragMg(['move'], e));
              /* 四邊拖把：只佔框邊那一段（透明熱區＋中點小方塊） */
              [['left', 'left:' + l + '%;top:' + t + '%;bottom:' + b +
                  '%;width:12px;margin-left:-6px;cursor:ew-resize'],
               ['right', 'left:' + (100 - r) + '%;top:' + t + '%;bottom:' + b +
                  '%;width:12px;margin-left:-6px;cursor:ew-resize'],
               ['top', 'top:' + t + '%;left:' + l + '%;right:' + r +
                  '%;height:12px;margin-top:-6px;cursor:ns-resize'],
               ['bottom', 'top:' + (100 - b) + '%;left:' + l + '%;right:' + r +
                  '%;height:12px;margin-top:-6px;cursor:ns-resize']]
                .forEach(([side, css]) => {
                  const hnd = document.createElement('div');
                  hnd.className = 'cs-frame-edge';
                  hnd.dataset.side = side;
                  hnd.title = '拖拉方框' + side + '邊調整裁切範圍';
                  hnd.style.cssText = 'position:absolute;z-index:3;' + css;
                  hnd.addEventListener('pointerdown', e => dragMg([side], e));
                  overlay.appendChild(hnd);
                });
              /* 四角拖把 */
              [['left,top', l, t, 'nwse-resize'], ['right,top', 100 - r, t, 'nesw-resize'],
               ['left,bottom', l, 100 - b, 'nesw-resize'],
               ['right,bottom', 100 - r, 100 - b, 'nwse-resize']]
                .forEach(([sides, px, py, cur]) => {
                  const hnd = document.createElement('div');
                  hnd.className = 'cs-frame-corner';
                  hnd.dataset.side = sides;
                  hnd.title = '拖拉方框角調整裁切範圍';
                  hnd.style.cssText = 'position:absolute;z-index:4;width:12px;height:12px;' +
                    'background:#fff;border:2px solid #e65100;box-sizing:border-box;' +
                    'margin:-6px 0 0 -6px;left:' + px + '%;top:' + py +
                    '%;cursor:' + cur;
                  hnd.addEventListener('pointerdown',
                    e => dragMg(sides.split(','), e));
                  overlay.appendChild(hnd);
                });
              $id('cs-preview-hint').textContent = '拖拉方框四邊／四角調整裁切範圍，框內可拖移整框';
            } else {
              const cs = C.cells(st.x, st.y);
              cs.forEach(cell => {
                const badge = document.createElement('div');
                badge.textContent = cell.n;
                badge.style.cssText = 'position:absolute;width:22px;height:22px;' +
                  'border-radius:50%;background:#14549e;color:#fff;font-weight:bold;' +
                  'display:flex;align-items:center;justify-content:center;pointer-events:none;' +
                  'left:calc(' + (cell.x0 * 100) + '% + 6px);top:calc(' + (cell.y0 * 100) + '% + 6px)';
                overlay.appendChild(badge);
              });
              const lineEl = (axis, frac, idx) => {
                const el = document.createElement('div');
                el.title = (axis === 'x' ? 'X ' : 'Y ') + Math.round(frac * 100) +
                  '%（拖拉移動，右鍵刪除線條）';
                el.style.cssText = 'position:absolute;background:#f60;z-index:3;' +
                  (axis === 'x'
                    ? 'top:0;bottom:0;width:6px;margin-left:-3px;left:' + (frac * 100) + '%;cursor:ew-resize'
                    : 'left:0;right:0;height:6px;margin-top:-3px;top:' + (frac * 100) + '%;cursor:ns-resize');
                const tag = document.createElement('span');
                tag.textContent = (axis === 'x' ? 'X ' : 'Y ') + Math.round(frac * 100) + '%';
                tag.style.cssText = 'position:absolute;background:#fff;border:1px solid #f60;' +
                  'color:#c40;font-size:11px;padding:0 4px;border-radius:8px;white-space:nowrap;' +
                  (axis === 'x' ? 'top:6px;left:6px' : 'right:6px;top:-22px');
                el.appendChild(tag);
                el.addEventListener('contextmenu', e => {
                  e.preventDefault(); e.stopPropagation();
                  st[axis] = C.removeLine(st[axis], idx);
                  status('已刪除線條');
                  draw();
                });
                el.addEventListener('pointerdown', e => {
                  if (e.button !== 0) return;
                  e.preventDefault();
                  const rect = wrap.getBoundingClientRect();
                  let cur = frac;
                  const move = ev => {
                    const f = axis === 'x'
                      ? (ev.clientX - rect.left) / rect.width
                      : (ev.clientY - rect.top) / rect.height;
                    const nf = Math.max(0.001, Math.min(0.999, f));
                    let bi = 0, bd = 1e9;
                    st[axis].forEach((v, vi) => {
                      const d = Math.abs(v - cur); if (d < bd) { bd = d; bi = vi; }
                    });
                    st[axis][bi] = nf; cur = nf;
                    st[axis] = C.sortLines(st[axis]);
                    draw();
                  };
                  const up = () => {
                    window.removeEventListener('pointermove', move);
                    window.removeEventListener('pointerup', up);
                  };
                  window.addEventListener('pointermove', move);
                  window.addEventListener('pointerup', up);
                });
                overlay.appendChild(el);
              };
              st.x.forEach((f, i) => lineEl('x', f, i));
              st.y.forEach((f, i) => lineEl('y', f, i));
              $id('cs-half-x').textContent = (C.hasHalf(st.x) ? '✓ ' : '') + 'X 軸切一半';
              $id('cs-half-y').textContent = (C.hasHalf(st.y) ? '✓ ' : '') + 'Y 軸切一半';
              $id('cs-result').textContent = '結果：' + (st.x.length + 1) + ' × ' +
                (st.y.length + 1) + '，共 ' + cs.length + ' 塊（每塊變一頁）';
              $id('cs-preview-hint').textContent = '線條可拖拉微調；右鍵線條可刪除';
            }
          };
          document.querySelectorAll('#cs-tabs button').forEach(b =>
            b.onclick = () => {
              st.tab = b.dataset.tab;
              vs = st.tab === 'split' ? pageViewSize(pg) : fullVsOf(pg);
              const img = $id('cs-img');
              if (img && previews[st.tab]) img.src = previews[st.tab];
              draw();
            });
          ['cs-mg-l', 'cs-mg-r', 'cs-mg-t', 'cs-mg-b', 'cs-showboxes']
            .forEach(id => $id(id).addEventListener('input', draw));
          const setWhite = () => {
            if (!scanCanvas) { status('預覽未就緒，無法去白邊'); return; }
            const ctx = scanCanvas.getContext('2d');
            const data = ctx.getImageData(0, 0, scanCanvas.width, scanCanvas.height).data;
            const wm = C.whiteMargins(data, scanCanvas.width, scanCanvas.height);
            if (!wm) { status('本頁找不到內容，白邊未套用'); return; }
            st.mg = { left: mmOf(wm.left * vs.w), right: mmOf(wm.right * vs.w),
              top: mmOf(wm.top * vs.h), bottom: mmOf(wm.bottom * vs.h) };
            writeMg(); draw();
          };
          $id('cs-mode').onchange = e => { if (e.target.value === 'white') setWhite(); };
          $id('cs-mg-white').onclick = setWhite;
          $id('cs-mg-zero').onclick = () => {
            st.mg = { left: 0, right: 0, top: 0, bottom: 0 }; writeMg(); draw();
          };
          $id('cs-mg-restore').onclick = () => {
            st.mg = { left: 10, right: 10, top: 10, bottom: 10 }; writeMg(); draw();
          };
          document.querySelectorAll('#cs-quick button').forEach(b =>
            b.onclick = () => {
              const q = C.quickBlocks(+b.dataset.n);
              if (q) { st.x = q.x; st.y = q.y; }
              draw();
            });
          $id('cs-half-x').onclick = () => { st.x = C.toggleHalf(st.x).lines; draw(); };
          $id('cs-half-y').onclick = () => { st.y = C.toggleHalf(st.y).lines; draw(); };
          $id('cs-add-x').onclick = () => {
            const r = C.addLine(st.x);
            if (!r) { status('X 線條已達最多 10 條'); return; }
            st.x = r; draw();
          };
          $id('cs-add-y').onclick = () => {
            const r = C.addLine(st.y);
            if (!r) { status('Y 線條已達最多 10 條'); return; }
            st.y = r; draw();
          };
          $id('cs-dist').onclick = () => {
            st.x = C.distribute(st.x); st.y = C.distribute(st.y); draw();
          };
          $id('cs-clear').onclick = () => { st.x = []; st.y = []; draw(); };
          $id('cs-close').onclick = () => $('#modal-cancel').click();
          $id('cs-max').onclick = () => {
            $('#modal').classList.toggle('modal-maximized');
            requestAnimationFrame(draw);
          };
          drawRef = draw;
          draw();
        } });
    if (!ok) return;
    const $id = id => document.getElementById(id);
    const kind = $id('cs-range-kind').value;
    const idx = C.rangeIndices(kind === 'custom' ? $id('cs-range').value : kind,
      pages.length, $id('cs-subset').value, current);
    if (!idx.length) { status('頁面範圍沒有頁面，未套用'); return; }
    if (st.tab === 'crop') {
      const mgPt = { left: ptOf(st.mg.left), right: ptOf(st.mg.right),
        top: ptOf(st.mg.top), bottom: ptOf(st.mg.bottom) };
      const box = $id('cs-box').value;
      pushHistory();
      idx.forEach(i => {
        const p = pages[i];
        p.crop = C.marginsToCrop(mgPt, fullVsOf(p));
        p.cropBoxes = [box];
        p.cropRemoveOutside = $id('cs-remove').checked;
        p.cropFitSize = $id('cs-fitsize').checked;
        p.cropZeroOrigin = $id('cs-zero').checked;
        delete p.margins;
      });
      refreshAll();
      status('已裁切 ' + idx.length + ' 頁（' + box + '），畫面即時顯示框內，另存時寫入 PDF');
      return;
    }
    const cs = C.cells(st.x, st.y);
    if (cs.length < 2) { status('至少要一條線才能分割'); return; }
    const skipped = idx.filter(i => pages[i].imageDataUrl).length;
    const targetIdx = idx.filter(i => !pages[i].imageDataUrl);
    if (!targetIdx.length) { status('所選頁面為圖片頁，無法分割'); return; }
    pushHistory();
    const r = C.splitPageList(pages, targetIdx, st.x, st.y,
      p => pageViewSize(p),
      (p, cell, v) => {
        const np = JSON.parse(JSON.stringify(p));
        np.id = uid++;
        const crop = C.viewRectToPdfCrop(cell, v);
        np.crop = crop;
        np.cropBoxes = ['CropBox', 'MediaBox', 'TrimBox', 'BleedBox', 'ArtBox'];
        delete np.margins; delete np.targetSize; delete np.pageScale;
        delete np.cropRemoveOutside; delete np.cropFitSize; delete np.cropZeroOrigin;
        if (np.blank) {
          np.w = (cell.x1 - cell.x0) * v.w;
          np.h = (cell.y1 - cell.y0) * v.h;
          np.crop = { x: 0, y: 0, w: np.w, h: np.h };
          np.anns = (np.anns || []).map(a => Object.assign({}, a,
            { id: uid++, x: (a.x || 0) - crop.x, y: (a.y || 0) - crop.y }));
        } else {
          np.anns = (np.anns || [])
            .filter(a => a.x == null ||
              (a.x + (a.w || 0) > crop.x && a.x < crop.x + crop.w &&
               a.y + (a.h || 0) > crop.y && a.y < crop.y + crop.h))
            .map(a => Object.assign({}, a, { id: uid++ }));
        }
        return np;
      });
    pages = r.pages;
    if (extras.bookmarks && extras.bookmarks.length)
      extras.bookmarks = C.bookmarkShift(extras.bookmarks, targetIdx, cs.length);
    refreshAll(); buildAnnotList(); renderOutline(); updateProps();
    status('已分割 ' + targetIdx.length + ' 頁，每頁 ' + cs.length +
      ' 塊，共 ' + pages.length + ' 頁（每塊保持原尺寸）' +
      (skipped ? '；圖片頁略過 ' + skipped + ' 頁' : ''));
  },
  createBlank: createBlankDocument,
  createImages: createFromImages,
  imagesToPdf: createFromImages,
  createText: createFromText,
  createWeb: async () => {
    const ok = await showModal('從網頁建立 PDF',
      '<div class="row"><label>網址</label><input id="web-url" type="text" placeholder="https://example.com"></div>' +
      '<p class="hint">需要網路連線；會把網頁列印成 A4 PDF 開在新分頁。</p>');
    if (!ok) return;
    let url = $('#web-url').value.trim();
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    status('抓取網頁中…');
    try {
      const bytes = await window.api.urlToPdf(url);
      await openDocument(url.replace(/^https?:\/\//, '').slice(0, 40) + '.pdf', bytes, null, true);
    } catch (err) { status('網頁轉 PDF 失敗：' + errText(err)); }
  },
  combine: async () => {
    const files = await window.api.openFiles({ title: '選擇要合併的檔案（PDF/圖片/文字）', multi: true,
      filters: [{ name: '支援檔案', extensions: ['pdf', 'png', 'jpg', 'jpeg', 'txt', 'md'] }] });
    if (!files.length) return;
    const pdfs = files.filter(f => /\.pdf$/i.test(f.name));
    const imgs = files.filter(f => /\.(png|jpe?g)$/i.test(f.name));
    const txts = files.filter(f => /\.(txt|md)$/i.test(f.name));
    if (pdfs.length) await openDocument(pdfs[0].name, pdfs[0].bytes, pdfs[0].path, true);
    else if (imgs.length) { await createFromImagesFrom(imgs); }
    else {
      saveDocState();
      docs.push({ name: '合併文件.pdf', sources: [], _dirty: true, pages: [{ id: uid++, src: -1, srcIndex: -1, blank: true, w: 595, h: 842, rot: 0, anns: [] }],
        current: 0, formValues: {}, metadata: { title: '合併文件', author: '' }, extras: freshExtras(), undoStack: [], redoStack: [], scale: 1.2 });
      activeDoc = -1; await switchDoc(docs.length - 1);
    }
    if (pdfs.length > 1) await mergeDocuments(pdfs.slice(1));
    if (imgs.length && pdfs.length) {
      pushHistory();
      pages.push(...await imagesToPages(imgs));
      refreshAll();
    }
    for (const t of txts) {
      pushHistory();
      const text = new TextDecoder().decode(t.bytes);
      pages.push({ id: uid++, src: -1, srcIndex: -1, blank: true, w: 595, h: 842, rot: 0,
        anns: [{ id: uid++, type: 'text', text: text.slice(0, 3000), x: 56, yTop: 786, w: 483, size: 13, color: '#000' }] });
    }
    refreshAll();
    status('合併完成，共 ' + pages.length + ' 頁');
  },
  portfolio: async () => {
    const files = await window.api.openFiles({ title: '選擇要放進作品集的檔案', multi: true });
    if (!files.length) return;
    const ok = await showModal('建立 PDF 作品集',
      '<div class="row"><label>作品集標題</label><input id="pf-title" type="text" value="文件作品集"></div>' +
      '<p class="hint">會產生一份封面頁列出檔案清單，所有檔案以附件形式嵌入 PDF，在閱讀器的附件面板開啟。</p>');
    if (!ok) return;
    const title = $('#pf-title').value || '文件作品集';
    const listing = files.map((f, i) => (i + 1) + '. ' + f.name + '（' + (f.bytes.length / 1024).toFixed(0) + ' KB）').join('\n');
    saveDocState();
    docs.push({ name: title + '.pdf', sources: [], _dirty: true,
      pages: [{ id: uid++, src: -1, srcIndex: -1, blank: true, w: 595, h: 842, rot: 0, anns: [
        { id: uid++, type: 'text', text: title, x: 56, yTop: 760, w: 483, size: 28, color: '#2f6fed', bold: true },
        { id: uid++, type: 'text', text: '附件檔案清單：\n\n' + listing + '\n\n請在 PDF 閱讀器的「附件」面板開啟各檔案。',
          x: 56, yTop: 700, w: 483, size: 14, color: '#000' }
      ] }],
      current: 0, formValues: {}, metadata: { title, author: '' },
      extras: Object.assign(freshExtras(), { attachments: files.map(f => ({ name: f.name, bytes: f.bytes })) }),
      undoStack: [], redoStack: [], scale: 1.2 });
    activeDoc = -1;
    await switchDoc(docs.length - 1);
    status('作品集已建立，按「另存新檔」儲存');
  },
  portfolioPrint: async () => {
    if (!needDoc()) return;
    const atts = (extras.attachments || []).filter(a => /\.pdf$/i.test(a.name));
    if (!atts.length) { status('目前文件沒有 PDF 附件可列印（作品集列印需 PDF 附件）'); return; }
    const ok = await showModal('作品集列印',
      '<p class="hint">將封面頁與 ' + atts.length + ' 份 PDF 附件合併成一份列印用 PDF 另存；非 PDF 附件不會納入。</p>');
    if (!ok) return;
    await saveAs(null, defaultSaveName('-作品集列印'), null, async bytes => {
      const out = await PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true });
      for (const a of atts) {
        const src = await PDFLib.PDFDocument.load(a.bytes, { ignoreEncryption: true });
        const copied = await out.copyPages(src, src.getPageIndices());
        copied.forEach(pg => out.addPage(pg));
      }
      return out.save();
    });
  },
  initialView: async () => {
    if (!needDoc()) return;
    const ok = await showModal('文件初始檢視（ViewerPreferences）',
      '<div class="row"><label>開啟頁面</label><input id="iv-page" type="number" value="1" min="1" max="' + pages.length + '"></div>' +
      '<div class="row"><label>開啟縮放</label><select id="iv-zoom"><option value="">預設</option><option value="fit">符合頁面</option><option value="fitWidth">符合寬度</option><option value="100">100%</option><option value="125">125%</option><option value="150">150%</option></select></div>' +
      '<div class="row"><label>頁面模式</label><select id="iv-pagemode"><option value="UseNone">僅頁面</option><option value="UseOutlines">書籤窗格</option><option value="UseThumbs">縮圖窗格</option><option value="UseAttachments">附件窗格</option><option value="FullScreen">全螢幕</option></select></div>' +
      '<div class="row"><label>頁面配置</label><select id="iv-layout"><option value="SinglePage">單頁</option><option value="OneColumn">連續捲動</option><option value="TwoPageLeft">雙頁（左起）</option><option value="TwoPageRight">雙頁（右起）</option></select></div>' +
      '<div class="row"><label>隱藏工具列</label><input id="iv-ht" type="checkbox"></div>' +
      '<div class="row"><label>隱藏選單列</label><input id="iv-hm" type="checkbox"></div>' +
      '<div class="row"><label>視窗置中</label><input id="iv-center" type="checkbox"></div>' +
      '<div class="row"><label>以文件標題顯示</label><input id="iv-title" type="checkbox" checked></div>' +
      '<p class="hint">另存新檔時寫入 PDF catalog（ViewerPreferences/PageMode/PageLayout/OpenAction）。</p>');
    if (!ok) return;
    const zoomRaw = $('#iv-zoom').value;
    const prefs = { openPage: parseInt($('#iv-page').value, 10) || 1,
      zoom: zoomRaw === '' ? undefined : (isNaN(Number(zoomRaw)) ? zoomRaw : Number(zoomRaw)),
      PageMode: $('#iv-pagemode').value, PageLayout: $('#iv-layout').value,
      HideToolbar: $('#iv-ht').checked, HideMenubar: $('#iv-hm').checked,
      CenterWindow: $('#iv-center').checked, DisplayDocTitle: $('#iv-title').checked };
    await saveAs(null, defaultSaveName('-初始檢視'), null,
      bytes => window.Core3.setViewerPreferences({ PDFLib, bytes, prefs }));
  },
  articleThreads: async () => {
    if (!needDoc()) return;
    let existing = [];
    try { existing = await window.Core3.parseArticleThreads({ PDFLib, bytes: await buildOutput(null) }); } catch (e) { /* ignore */ }
    const list = existing.length
      ? existing.map((t, i) => (i + 1) + '. ' + esc(t.title || '（無標題）') + '（' + t.beads.length + ' 個段落）').join('<br>')
      : '（目前文件沒有文章串）';
    const ok = await showModal('文章串（Threads）',
      '<p class="hint">' + list + '</p>' +
      '<div class="row"><label>新文章串標題</label><input id="at-title" type="text" placeholder="留空只查看"></div>' +
      '<p class="hint">建立時依頁序把每一頁串成一個閱讀段落（bead），另存新檔寫入 /Threads。</p>', '建立並另存');
    if (!ok || !$('#at-title').value.trim()) return;
    const title = $('#at-title').value.trim();
    await saveAs(null, defaultSaveName('-文章串'), null, async bytes => {
      const r = await window.Core3.addArticleThreads({ PDFLib, bytes,
        threads: [{ title, author: store.prefs.author || '' }] });
      return r.bytes;
    });
  },

  /* 首頁 */
  undo, redo, delann: deleteSelected,
  duplicate: () => {
    const a = selectedAnn();
    if (!a) { status('請先選取一個註解'); return; }
    const copy = JSON.parse(JSON.stringify(a));
    copy.id = uid++;
    translateAnn(copy, 14, -14);
    pushHistory();
    curPage().anns.push(copy);
    selectedId = copy.id;
    drawOverlay(); buildAnnotList(); updateProps();
    status('註解已複製');
  },
  snapshotPage: () => snapshotWholePage(),
  copySel: async () => {
    if (!selection) {
      setTool('textsel');
      status('複製選取文字：請先在頁面上拖曳選取文字，再按一次複製（或 Ctrl+C）');
      return;
    }
    clearPageClipboard();
    await window.api.clipboardText(selection.text);
    status('已複製 ' + selection.text.length + ' 字到剪貼簿');
  },
  hlSel: () => markSelection('highlight'),
  ulSel: () => markSelection('underline'),
  stSel: () => markSelection('strikethrough'),
  noteSel: async () => {
    if (!selection) { status('請先拖曳選取原文文字'); return; }
    const text = await textModal('對選取文字加註解', '輸入註解內容', '');
    if (!text) return;
    const r = selection.rects[0];
    addAnn({ type: 'note', text: '「' + selection.text.slice(0, 60) + '」\n' + text,
      x: Math.min(r.x + r.w + 10, 400), y: r.y - 60, w: 190, h: 90, size: store.prefs.fieldFontSize || 12, color: '#d9b310' });
  },

  /* 檢視 */
  prev: () => goPage(current - 1),
  next: () => goPage(current + 1),
  zoomIn: () => setScale(scale * 1.2),
  zoomOut: () => setScale(scale / 1.2),
  fitW: fitWidth,
  fitP: fitPage,
  actualSize: () => setScale(1),
  fullscreen: () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => status('此環境無法全螢幕'));
  },
  /* #82 檢視模式明確切換（不 toggle）：點雙頁就是雙頁、點連續就是連續，
     重複點同一模式停在該模式，不跳回單頁。 */
  singlePage: () => setViewMode('single'),
  twoPage: () => setViewMode('two'),
  scrollPage: () => setViewMode('scroll'),
  twoScrollPage: () => setViewMode('two-scroll'),
  twoPageCover: () => {
    coverAlone = !coverAlone;
    const b = $('#btn-cover-alone');
    if (b) b.classList.toggle('active', coverAlone);
    if (viewMode === 'two') { if (fitMode) fitWidth(); else renderPage(); }
    if (viewMode === 'two-scroll' && window.ScrollView) window.ScrollView.setColumns(2);
    status('雙頁封面單獨顯示：' + (coverAlone ? '開（第 1 頁單獨，之後兩頁一組）' : '關'));
  },
  splitView: () => setViewMode('split'),
  splitOrient: () => {
    splitOrient = splitOrient === 'row' ? 'col' : 'row';
    if (viewMode !== 'split') { setViewMode('split'); return; }
    applySplitLayout();
    if (fitMode) fitWidth(); else renderPage();
    status('分割檢視：' + (splitOrient === 'row' ? '左右分割' : '上下分割'));
  },
  loupe: () => {
    /* #145：與其他滑鼠工具互斥（見 setTool），再按一次回選取工具 */
    if (tool === 'loupe') { setTool('select'); status('放大鏡已關閉'); }
    else { setTool('loupe'); status('放大鏡已開啟，滑鼠移到頁面上（其他工具已解除）'); }
  },
  rulers: () => {
    rulersOn = !rulersOn;
    $('#btn-rulers').classList.toggle('active', rulersOn);
    drawOverlay();
  },
  readAloud: async () => {
    if (!needDoc()) return;
    const text = (await pageLines(curPage())) || extras.ocrText[current] || '';
    if (!text.trim()) { status('本頁沒有可朗讀的文字（可先 OCR）'); return; }
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'zh-TW';
    u.rate = window.V8Core ? window.V8Core.clampNum(store.prefs.readRate, 0.5, 2, 1) : 0.95;
    u.pitch = window.V8Core ? window.V8Core.clampNum(store.prefs.readPitch, 0.5, 2, 1) : 1;
    speechSynthesis.speak(u);
    status('朗讀中…');
  },
  readStop: () => { speechSynthesis.cancel(); status('已停止朗讀'); },
  dark: () => setTheme(true),
  light: () => setTheme(false),

  /* 編輯 */
  searchReplace: () => { showSide('search'); $('#search-input').focus(); },
  spell: async () => {
    if (!needDoc()) return;
    status('拼字檢查中…');
    const texts = await extractAllText(pages.map((_, i) => i).slice(0, 60));
    const bad = Core2.spellCheck(texts.join('\n'), store.dict);
    const ok = await showModal('拼字檢查（英文常用字表）',
      bad.length
        ? '<p>以下英文單字不在常用字表中（可能是專有名詞或拼錯）：</p><p>' +
          bad.slice(0, 60).map(b => esc(b.word) + '×' + b.count).join('、') + '</p>' +
          '<p class="hint">按確定把這些字加入個人字典，之後不再提醒。</p>'
        : '<p>沒有發現疑似拼錯的英文單字。</p>');
    if (ok && bad.length) {
      store.dict = Array.from(new Set((store.dict || []).concat(bad.map(b => b.word.toLowerCase()))));
      window.api.storeSet({ dict: store.dict });
      status('已加入個人字典');
    }
  },
  fonts: async () => {
    if (!needDoc()) return;
    const names = new Set();
    sources.forEach(src => {
      const text = new TextDecoder('latin1').decode(src.bytes);
      const re = /\/BaseFont\s*\/([A-Za-z0-9+\-_,]+)/g;
      let m;
      while ((m = re.exec(text)) !== null) names.add(m[1].replace(/^[A-Z]{6}\+/, ''));
    });
    await showModal('文件使用的字型',
      names.size ? '<p>' + Array.from(names).sort().map(esc).join('<br>') + '</p>'
        : '<p>無法從文件讀出字型清單（可能已壓縮或加密）。</p>');
  },
  alignLeft: () => alignAnns('left'), alignCenter: () => alignAnns('center'),
  alignRight: () => alignAnns('right'), alignTop: () => alignAnns('top'),
  alignBottom: () => alignAnns('bottom'),
  distH: () => distributeAnns(true), distV: () => distributeAnns(false),
  rotateAnn: () => {
    const a = selectedAnn();
    if (!a) { status('請先選取註解'); return; }
    pushHistory();
    a.rotation = ((a.rotation || 0) + 15) % 360;
    if (a.points) {
      const b = annBBox(a), cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      const rad = 15 * Math.PI / 180;
      a.points = a.points.map(p => {
        const dx = p[0] - cx, dy = p[1] - cy;
        return [cx + dx * Math.cos(rad) - dy * Math.sin(rad), cy + dx * Math.sin(rad) + dy * Math.cos(rad)];
      });
    }
    drawOverlay();
    status('註解已旋轉（圖片/形狀點位生效）');
  },
  flipAnn: () => {
    const a = selectedAnn();
    if (!a) { status('請先選取註解'); return; }
    pushHistory();
    const b = annBBox(a), cx = b.x + b.w / 2;
    if (a.points) a.points = a.points.map(p => [2 * cx - p[0], p[1]]);
    else if (a.rects) a.rects = a.rects.map(r => ({ ...r, x: 2 * cx - r.x - r.w }));
    drawOverlay();
    status('註解已水平翻轉');
  },
  replaceImage: async () => {
    const a = selectedAnn();
    if (!a || !['image', 'imageedit', 'signature', 'stamp'].includes(a.type)) {
      setTool('editimage');
      await showModal('替換圖片', '<p>尚未選取圖片。已切換到「編輯既有圖片」工具：請先點頁面上的圖片選取它，再回來按「替換圖片」。</p>');
      status('替換圖片：請先點頁面圖片選取，再按替換圖片');
      return;
    }
    const img = await window.api.openImage();
    if (!img) return;
    pushHistory();
    a.dataUrl = img.dataUrl;
    if (a.type === 'stamp') a.text = '';
    drawOverlay();
    status('圖片已替換');
  },
  extractImages: async () => {
    if (!needDoc()) return;
    const pg = curPage();
    if (pg.blank || pg.imageDataUrl) { status('本頁沒有內嵌圖片'); return; }
    status('讀取頁面圖片清單中…');
    try {
      const page = await sources[pg.src].doc.getPage(pg.srcIndex + 1);
      const ops = await page.getOperatorList();
      const OPS = pdfjsLib.OPS;
      /* 不含 paintImageMaskXObject：那是圖片的透明遮罩，不是獨立圖片 */
      const paintFns = [OPS.paintImageXObject, OPS.paintInlineImageXObject,
        OPS.paintImageXObjectRepeat].filter(fn => fn != null);
      const refs = [], seenIds = new Set();
      ops.fnArray.forEach((fn, i) => {
        if (!paintFns.includes(fn)) return;
        const arg = (ops.argsArray[i] || [])[0];
        if (arg == null) return;
        /* inline image 的 arg 是圖片物件本身；XObject 是 id 字串（去重） */
        if (typeof arg === 'string') {
          if (seenIds.has(arg)) return;
          seenIds.add(arg);
        }
        refs.push(arg);
      });
      if (!refs.length) { status('本頁沒有內嵌圖片'); return; }
      const resolveImg = (ref) => new Promise(res => {
        if (ref && typeof ref === 'object') return res(ref);
        let done = false;
        const finish = v => { if (!done) { done = true; res(v || null); } };
        setTimeout(() => finish(null), 5000);
        try {
          const store = (page.commonObjs && page.commonObjs.has(ref))
            ? page.commonObjs : page.objs;
          store.get(ref, finish);
        } catch (e) { console.warn('擷取 get 例外', ref, e && e.message); finish(null); }
      });
      const items = [];
      let skipped = 0;
      for (let k = 0; k < refs.length; k++) {
        try {
          const img = await resolveImg(refs[k]);
          if (!img || !img.width || !img.height) { skipped++; console.warn('擷取略過：物件未解析', refs[k]); continue; }
          const canvas = document.createElement('canvas');
          canvas.width = img.width; canvas.height = img.height;
          const ctx = canvas.getContext('2d');
          /* pdf.js 在 Chromium 多回 ImageBitmap 且 data=null（#32 根因），
             必須先走 bitmap；沒有 bitmap 才讀像素資料 */
          if (img.bitmap) {
            ctx.drawImage(img.bitmap, 0, 0);
          } else if (img.data && img.data.length) {
            const srcData = img.data, total = img.width * img.height;
            const imageData = ctx.createImageData(img.width, img.height);
            if (img.kind === 1 && srcData.length < total) {
              /* GRAYSCALE_1BPP：每列 ceil(w/8) bytes 打包位元 */
              const rowBytes = Math.ceil(img.width / 8);
              for (let y = 0; y < img.height; y++)
                for (let x = 0; x < img.width; x++) {
                  const bit = (srcData[y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1;
                  const v = bit ? 255 : 0, o = (y * img.width + x) * 4;
                  imageData.data[o] = imageData.data[o + 1] = imageData.data[o + 2] = v;
                  imageData.data[o + 3] = 255;
                }
            } else {
              const ch = Math.max(1, Math.round(srcData.length / total));
              for (let px = 0; px < total; px++) {
                const s = px * ch, o = px * 4;
                imageData.data[o] = srcData[s];
                imageData.data[o + 1] = ch > 1 ? srcData[s + 1] : srcData[s];
                imageData.data[o + 2] = ch > 2 ? srcData[s + 2] : srcData[s];
                imageData.data[o + 3] = ch > 3 ? srcData[s + 3] : 255;
              }
            }
            ctx.putImageData(imageData, 0, 0);
          } else { skipped++; console.warn('擷取略過：無 bitmap/data', img.width, img.height, img.kind); continue; }
          items.push({ canvas, w: img.width, h: img.height });
        } catch (e) { skipped++; console.warn('擷取略過：', e && e.message); }
      }
      if (!items.length) { status('圖片擷取失敗（格式不支援）'); return; }
      if (skipped) status('有 ' + skipped + ' 張圖片格式不支援已略過，其餘可擷取');
      /* 先列清單/縮圖與選項，確認後才選儲存資料夾；取消不跳資料夾 */
      const listHtml = items.map((it, i) =>
        '<label class="row" style="gap:8px;align-items:center">' +
        '<input type="checkbox" class="extract-pick" value="' + i + '" checked>' +
        '<img alt="" style="max-width:96px;max-height:64px;border:1px solid var(--border)" src="' +
        it.canvas.toDataURL('image/png') + '">' +
        '<span>圖片 ' + (i + 1) + '（' + it.w + '×' + it.h + '）</span></label>').join('');
      const ok = await showModal('擷取頁面圖片（第 ' + (current + 1) + ' 頁，共 ' + items.length + ' 張）',
        '<p class="hint">勾選要擷取的圖片，選格式後按「下一步：選擇儲存位置」。</p>' + listHtml +
        '<div class="row"><label>格式</label><select id="extract-format">' +
        '<option value="png">PNG</option><option value="jpg">JPG</option></select></div>',
        '下一步：選擇儲存位置');
      if (!ok) { status('已取消擷取'); return; }
      const picked = [...document.querySelectorAll('.extract-pick:checked')].map(el => Number(el.value));
      const fmtEl = document.querySelector('#extract-format');
      const fmt = fmtEl ? fmtEl.value : 'png';
      if (!picked.length) { status('未勾選任何圖片，已取消擷取'); return; }
      const folder = await window.api.chooseFolder('選擇儲存圖片的資料夾');
      if (!folder) { status('已取消選擇儲存位置'); return; }
      const files = picked.map(i => ({
        name: '第' + (current + 1) + '頁-圖片' + (i + 1) + '.' + fmt,
        bytes: dataUrlToBytes(items[i].canvas.toDataURL(fmt === 'jpg' ? 'image/jpeg' : 'image/png', 0.92))
      }));
      const saved = await window.api.saveToFolder(folder, files);
      status('已擷取 ' + ((saved && saved.length) || files.length) + ' 張圖片到 ' + folder);
    } catch (err) { status('擷取圖片失敗：' + errText(err)); }
  },

  /* 註解 */
  sign: signatureFlow,
  image: imageFlow,
  customStamp: async () => {
    let pickedImage = null;
    /* onShow 綁定：從圖章格狀視窗點「＋自訂圖章」進來時本視窗會排隊，
       立刻綁會綁不到 #cs-image（死按鈕），顯示後綁才正確（#156 審查同類）。 */
    const ok = await showModal('自訂圖章',
      '<div class="row"><label>圖章文字</label><input id="cs-text" type="text" placeholder="如：{姓名} 已核准 {日期}"></div>' +
      '<p class="hint">可用占位符 {日期} {時間} {姓名}，蓋章時自動填入。姓名在「工具 → 偏好設定」設定。</p>' +
      '<div class="row"><label>或用圖片圖章</label><button id="cs-image" type="button">選擇圖片…</button></div>' +
      '<div class="hint" id="cs-list">' + (store.stamps || []).map((s, i) => (i + 1) + '. ' + esc(s.text || '圖片圖章')).join('<br>') + '</div>',
      undefined, () => {
        const imgBtn = $('#cs-image');
        if (imgBtn) imgBtn.addEventListener('click', async () => {
          const img = await window.api.openImage();
          if (img) { pickedImage = img.dataUrl; imgBtn.textContent = '已選圖片：' + img.name; }
        });
      });
    if (!ok) return;
    if (pickedImage) {
      store.stamps = (store.stamps || []).concat([{ dataUrl: pickedImage }]);
      await window.api.storeSet({ stamps: store.stamps });
      refreshStampOptions();
      $('#opt-stamp').value = 'custom:' + (store.stamps.length - 1);
      syncStampLabel();
      setTool('stamp');
      status('圖片圖章已加入圖章庫，點頁面蓋章');
      return;
    }
    const text = $('#cs-text').value.trim();
    if (!text) { status('請輸入圖章文字，或用圖片圖章'); return; }
    store.stamps = (store.stamps || []).concat([{ text }]);
    await window.api.storeSet({ stamps: store.stamps });
    refreshStampOptions();
    $('#opt-stamp').value = 'custom:' + (store.stamps.length - 1);
    syncStampLabel();
    setTool('stamp');
    status('自訂圖章已加入圖章庫，點頁面蓋章');
  },
  calibrate: async () => {
    const ok = await showModal('校準測量比例',
      '<p class="hint">先用「距離」工具量一段已知長度，或直接輸入：圖面上 1 pt 等於實際多少單位。</p>' +
      '<div class="row"><label>1 pt =</label><input id="cal-value" type="number" step="0.001" value="0.353"></div>' +
      '<div class="row"><label>單位</label><input id="cal-unit" type="text" value="mm"></div>' +
      '<p class="hint">預設 1 pt ≈ 0.353 mm（實際尺寸）。工程圖請依比例尺換算，例如 1:50 圖面填 17.65 mm。</p>');
    if (!ok) return;
    measureScale = { unitPerPt: parseFloat($('#cal-value').value) || 0.353, unit: $('#cal-unit').value || 'mm' };
    status('測量比例已校準：1 pt = ' + measureScale.unitPerPt + ' ' + measureScale.unit);
  },
  annotExport: async () => {
    if (!needDoc()) return;
    const ok = await showModal('匯出註解',
      '<div class="row"><label>格式</label><select id="ae-fmt"><option value="json">JSON（可再匯入）</option><option value="xfdf">XFDF</option><option value="txt">文字清單 TXT</option></select></div>');
    if (!ok) return;
    const fmt = $('#ae-fmt').value;
    let content, name;
    if (fmt === 'json') {
      content = JSON.stringify({ app: 'pdf-editor-tw', version: 2, pages: pages.map(p => p.anns) }, null, 2);
      name = '註解.json';
    } else if (fmt === 'xfdf') {
      content = Core2.annotationsToXfdf(pages.map(p => p.anns));
      name = '註解.xfdf';
    } else {
      content = annotListText();
      name = '註解清單.txt';
    }
    const saved = await window.api.saveFile(new TextEncoder().encode(content), name);
    status(saved ? '註解已匯出：' + saved : '已取消');
  },
  annotImport: async () => {
    if (!needDoc()) return;
    const files = await window.api.openFiles({ title: '選擇註解 JSON 檔', filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (!files.length) return;
    try {
      const data = JSON.parse(new TextDecoder().decode(files[0].bytes));
      if (!data.pages) throw new Error('格式不正確');
      pushHistory();
      let count = 0;
      data.pages.forEach((anns, pi) => {
        if (pi >= pages.length) return;
        (anns || []).forEach(a => { a.id = uid++; pages[pi].anns.push(a); count++; });
      });
      drawOverlay(); buildAnnotList(); buildFormPanel();
      status('已匯入 ' + count + ' 個註解');
    } catch (err) { status('匯入失敗：' + errText(err)); }
  },
  copyStyle: () => {
    const a = selectedAnn();
    if (!a) { status('請先選取註解'); return; }
    styleClipboard = { color: a.color, opacity: a.opacity, lineWidth: a.lineWidth, size: a.size, bold: a.bold, align: a.align, bg: a.bg, fill: a.fill || null, fillOpacity: a.fillOpacity, arrowStyle: a.arrowStyle, arrowSize: a.arrowSize, leaderStyle: a.leaderStyle };
    status('樣式已複製，選取其他註解後按「套用樣式」');
  },
  pasteStyle: () => {
    const a = selectedAnn();
    if (!a || !styleClipboard) { status('請先選取註解並複製樣式'); return; }
    pushHistory();
    Object.assign(a, JSON.parse(JSON.stringify(styleClipboard)));
    drawOverlay(); updateProps();
    status('樣式已套用');
  },
  autoLinks: async () => {
    if (!needDoc()) return;
    pushHistory();
    let count = 0;
    for (let i = 0; i < pages.length; i++) {
      const { text, items } = await pageText(pages[i]);
      const re = /(https?:\/\/[^\s]+|www\.[^\s]+)/g;
      let m;
      while ((m = re.exec(text)) !== null) {
        const hit = items.filter(it => it.end > m.index && it.start < m.index + m[0].length);
        if (!hit.length) continue;
        const rects = hit.map(itemRect);
        const x = Math.min(...rects.map(r => r.x)), y = Math.min(...rects.map(r => r.y));
        const w = Math.max(...rects.map(r => r.x + r.w)) - x;
        const h = Math.max(...rects.map(r => r.y + r.h)) - y;
        pages[i].anns.push({ id: uid++, type: 'link', x, y, w, h,
          url: m[0].startsWith('www.') ? 'https://' + m[0] : m[0] });
        count++;
      }
    }
    drawOverlay(); buildAnnotList();
    status(count ? '已建立 ' + count + ' 個網址連結，另存後可點' : '文件裡沒有找到網址');
  }
};
async function createFromImagesFrom(files) {
  const newPages = await imagesToPages(files);
  saveDocState();
  docs.push({ name: '圖片文件.pdf', sources: [], pages: newPages, current: 0, _dirty: true, formValues: {},
    metadata: { title: '圖片文件', author: '' }, extras: freshExtras(), undoStack: [], redoStack: [], scale: 1.2 });
  activeDoc = -1;
  await switchDoc(docs.length - 1);
}
function markSelection(type) {
  if (!selection) { status('請先拖曳選取原文文字'); return; }
  const o = opts();
  // 跨頁選取逐頁各建一個標記（同一步 Undo），不只標第一頁
  const segs = selection.pageRects && selection.pageRects.length
    ? selection.pageRects : [{ page: selection.page, rects: selection.rects, text: selection.text }];
  if (segs[0].page !== current) { goPage(segs[0].page); }
  pushHistory();
  segs.forEach(seg => {
    const ann = { type, rects: seg.rects, color: type === 'highlight' ? '#ffee58' : o.color,
      lineWidth: o.lineWidth, opacity: o.opacity,
      text: (seg.text || selection.text).slice(0, 80), id: uid++ };
    pages[seg.page].anns.push(ann);
    selectedId = ann.id;
  });
  drawOverlay(); buildAnnotList(); updateProps();
  if (window.ScrollView) window.ScrollView.refreshAnns();
  status('已標記選取文字' + (segs.length > 1 ? '（跨 ' + segs.length + ' 頁）' : ''));
}
function alignAnns(mode) {
  if (!pages.length) { status('請先開啟 PDF'); return; }
  const ids = multiSel.size ? Array.from(multiSel) : (selectedId != null ? [selectedId] : []);
  const anns = curPage().anns.filter(a => ids.includes(a.id));
  if (anns.length < 2) { status('請用 Shift 點選至少兩個註解再對齊'); return; }
  pushHistory();
  const boxes = anns.map(annBBox);
  const minX = Math.min(...boxes.map(b => b.x)), maxX = Math.max(...boxes.map(b => b.x + b.w));
  const minY = Math.min(...boxes.map(b => b.y)), maxY = Math.max(...boxes.map(b => b.y + b.h));
  anns.forEach((a, i) => {
    const b = boxes[i];
    let dx = 0, dy = 0;
    if (mode === 'left') dx = minX - b.x;
    if (mode === 'right') dx = maxX - (b.x + b.w);
    if (mode === 'center') dx = (minX + maxX) / 2 - (b.x + b.w / 2);
    if (mode === 'bottom') dy = minY - b.y;
    if (mode === 'top') dy = maxY - (b.y + b.h);
    translateAnn(a, dx, dy);
  });
  drawOverlay();
  status('已對齊 ' + anns.length + ' 個註解');
}
function distributeAnns(horizontal) {
  if (!pages.length) { status('請先開啟 PDF'); return; }
  const ids = Array.from(multiSel);
  const anns = curPage().anns.filter(a => ids.includes(a.id));
  if (anns.length < 3) { status('均分需要 Shift 選取至少三個註解'); return; }
  pushHistory();
  const withBox = anns.map(a => ({ a, b: annBBox(a) }))
    .sort((x, y) => horizontal ? x.b.x - y.b.x : x.b.y - y.b.y);
  const first = withBox[0].b, last = withBox[withBox.length - 1].b;
  const span = horizontal ? (last.x - first.x) : (last.y - first.y);
  withBox.forEach((item, i) => {
    const target = (horizontal ? first.x : first.y) + span * i / (withBox.length - 1);
    if (horizontal) translateAnn(item.a, target - item.b.x, 0);
    else translateAnn(item.a, 0, target - item.b.y);
  });
  drawOverlay();
  status('已均分');
}
function annotListText() {
  const lines = ['註解清單', '文件：' + (docs[activeDoc] ? docs[activeDoc].name : ''), ''];
  pages.forEach((pg, pi) => pg.anns.forEach(a => {
    lines.push('第 ' + (pi + 1) + ' 頁【' + (ANN_LABEL[a.type] || a.type) + '】' +
      (a.author ? '（' + a.author + '）' : '') + ' ' + (a.text || a.name || a.url || ''));
  }));
  return lines.join('\n');
}
function refreshStampOptions() {
  const sel = $('#opt-stamp');
  if (!sel) return;
  const current = sel.value;
  sel.innerHTML = '';
  if (window.StampCore) {
    window.StampCore.CATEGORIES.forEach(cat => {
      const group = document.createElement('optgroup');
      group.label = cat;
      window.StampCore.STAMPS.filter(st => st.category === cat).forEach(st => {
        const op = document.createElement('option');
        op.value = st.id; op.textContent = st.label;
        group.appendChild(op);
      });
      sel.appendChild(group);
    });
  }
  (store.stamps || []).forEach((s, i) => {
    const op = document.createElement('option');
    op.value = 'custom:' + i;
    op.dataset.custom = '1';
    op.textContent = '自訂：' + (s.text || '圖片圖章').slice(0, 16);
    sel.appendChild(op);
  });
  const legacy = window.StampCore && window.StampCore.byId(current);
  sel.value = Array.from(sel.options).some(o => o.value === current)
    ? current : (legacy ? legacy.id : 'approved');
  syncStampLabel();
}

Object.assign(actions, {
  /* 組織 */
  rotate: () => pageOp(() => { curPage().rot = ((curPage().rot || 0) + 90) % 360; }, '本頁已順時針旋轉 90 度'),
  rotateCCW: () => pageOp(() => { curPage().rot = ((curPage().rot || 0) + 270) % 360; }, '本頁已逆時針旋轉 90 度'),
  rotateRange: async () => {
    if (!needDoc()) return;
    const idx = await rangeModal('旋轉頁面範圍');
    if (!idx) return;
    pageOp(() => idx.forEach(i => { pages[i].rot = ((pages[i].rot || 0) + 90) % 360; }),
      '已旋轉 ' + idx.length + ' 頁');
  },
  /* 新增空白頁：at=插在此頁之後（縮圖右鍵傳該頁，省略=目前頁）；
     kind 省略用偏好尺寸，'custom' 跳尺寸對話框，其餘為 PAGE_SIZES kind/'same' */
  blank: async (at, kind) => {
    if (!needDoc()) return;
    const after = at == null ? current : Math.max(0, Math.min(pages.length - 1, at));
    let sz;
    if (kind === 'custom') {
      sz = await askPageSize('新增空白頁', { allowSame: true, at: after, defaultKind: 'custom' });
      if (!sz) return;
    } else {
      const vs = pageViewSize(pages[after]);
      sz = window.V8Core.blankPageSize(kind || store.prefs.newPageSize, vs.baseW, vs.baseH);
    }
    pageOp(() => {
      pages.splice(after + 1, 0, { id: uid++, src: -1, srcIndex: -1, blank: true, w: sz.w, h: sz.h, rot: 0, anns: [] });
      current = after + 1;
    }, '已在第 ' + (after + 1) + ' 頁後插入空白頁');
  },
  insertImageAt: async (at) => {
    if (!needDoc()) return;
    const after = at == null ? current : Math.max(0, Math.min(pages.length - 1, at));
    const files = await window.api.openFiles({ title: '選擇圖片（可多選，每張一頁）', multi: true,
      filters: [{ name: '圖片', extensions: ['png', 'jpg', 'jpeg'] }] });
    if (!files || !files.length) return;
    const newPages = await imagesToPages(files);
    pushHistory();
    pages.splice(after + 1, 0, ...newPages);
    current = after + 1;
    refreshAll(); buildAnnotList(); updateProps();
    status('已在第 ' + (after + 1) + ' 頁後插入 ' + newPages.length + ' 張圖片頁面');
  },
  insertPdfAt: async (at) => {
    if (!needDoc()) return;
    const after = at == null ? current : Math.max(0, Math.min(pages.length - 1, at));
    const files = await window.api.openPdf(true);
    if (!files || !files.length) return;
    await mergeDocuments(files, after + 1);
    current = Math.min(pages.length - 1, after + 1);
    refreshAll();
    status('已在第 ' + (after + 1) + ' 頁後插入 PDF，目前共 ' + pages.length + ' 頁');
  },
  /* #353 跨文件複製頁面 */
  copyPages: (indices) => copyPagesToClipboard(indices && indices.length ? indices : [current]),
  pastePages: (at) => pastePagesFromClipboard(at),
  copyPagesToDoc: (indices, toIdx, insertAt) =>
    copyPagesToDoc(activeDoc, indices && indices.length ? indices : [current], toIdx, insertAt),
  hasPageClipboard: () => !!pageClipboard,
  /* #460 剪下/複製/貼上註解與剪下頁面（Ctrl+X/C/V、右鍵選單） */
  copyAnn: () => copyAnnSelection(false),
  cutAnn: () => copyAnnSelection(true),
  pasteAnn: (pi) => pasteAnnSelection(pi),
  hasAnnClipboard: () => !!annClipboard,
  cutPages: (indices) => {
    const sel = [...new Set(indices && indices.length ? indices : [current])]
      .filter(i => pages[i]).sort((a, b) => a - b);
    if (!sel.length) return 0;
    if (sel.length >= pages.length) {
      status('不能剪下全部頁面，至少保留一頁'); return 0;
    }
    copyPagesToClipboard(sel);
    actions.deletePages(sel);
    status('已剪下 ' + sel.length + ' 頁，換文件/位置按 Ctrl+V 貼上（Ctrl+Z 可復原）');
    return sel.length;
  },
  /* 刪除多頁（縮圖多選＋右鍵/Delete鍵）：至少保留一頁，可 Ctrl+Z 復原 */
  deletePages: (indices) => {
    const sel = [...new Set(indices && indices.length ? indices : [current])]
      .filter(i => pages[i]).sort((a, b) => a - b);
    if (!sel.length) return 0;
    if (sel.length >= pages.length) { status('不能刪除全部頁面，至少保留一頁'); return 0; }
    pushHistory();
    sel.slice().reverse().forEach(i => pages.splice(i, 1));
    current = Math.max(0, Math.min(pages.length - 1, sel[0]));
    selectedId = null; multiSel.clear(); selection = null;
    markDirty(); refreshAll(); buildFormPanel(); buildAnnotList(); updateProps();
    status('已刪除 ' + sel.length + ' 頁，目前共 ' + pages.length + ' 頁（可 Ctrl+Z 復原）');
    return sel.length;
  },
  delpage: () => {
    if (pages.length <= 1) { status('只剩一頁，不能再刪'); return; }
    pageOp(() => pages.splice(current, 1), '已刪除本頁');
  },
  deleteRange: async () => {
    if (!needDoc()) return;
    const idx = await rangeModal('刪除頁面範圍');
    if (!idx || idx.length >= pages.length) { status('不能刪除全部頁面'); return; }
    pageOp(() => { pages = pages.filter((_, i) => !idx.includes(i)); }, '已刪除 ' + idx.length + ' 頁');
  },
  moveup: () => {
    if (current === 0) { status('已經是第一頁'); return; }
    pageOp(() => { [pages[current - 1], pages[current]] = [pages[current], pages[current - 1]]; current -= 1; }, '頁面已上移');
  },
  movedown: () => {
    if (current >= pages.length - 1) { status('已經是最後一頁'); return; }
    pageOp(() => { [pages[current + 1], pages[current]] = [pages[current], pages[current + 1]]; current += 1; }, '頁面已下移');
  },
  merge: async () => {
    const files = await window.api.openPdf(true);
    if (files.length) mergeDocuments(files);
  },
  insertFrom: async () => {
    if (!needDoc()) return;
    const ok = await showModal('插入其他檔案頁面',
      '<div class="row"><label>插入位置</label><select id="ins-pos"><option value="after">目前頁之後</option><option value="before">目前頁之前</option><option value="end">文件最後</option></select></div>');
    if (!ok) return;
    const pos = $('#ins-pos').value;
    const files = await window.api.openFiles({ title: '選擇要插入的檔案', multi: true,
      filters: [{ name: 'PDF/圖片', extensions: ['pdf', 'png', 'jpg', 'jpeg'] }] });
    if (!files.length) return;
    const at = pos === 'before' ? current : pos === 'after' ? current + 1 : pages.length;
    const pdfs = files.filter(f => /\.pdf$/i.test(f.name));
    const imgs = files.filter(f => /\.(png|jpe?g)$/i.test(f.name));
    if (pdfs.length) await mergeDocuments(pdfs, at);
    if (imgs.length) {
      pushHistory();
      pages.splice(at, 0, ...await imagesToPages(imgs));
      refreshAll();
    }
    status('頁面已插入');
  },
  replacePage: async () => {
    if (!needDoc()) return;
    const files = await window.api.openPdf(false);
    if (!files.length) return;
    const ok = await showModal('取代本頁',
      '<div class="row"><label>用來源第幾頁</label><input id="rp-page" type="number" value="1" min="1"></div>' +
      '<p class="hint">目前第 ' + (current + 1) + ' 頁內容會被取代，註解保留。</p>');
    if (!ok) return;
    pushHistory();
    const src = await loadSource(files[0].name, files[0].bytes, files[0].path);
    const srcIdx = sources.length;
    sources.push(src);
    formValues[srcIdx] = {};
    const pno = Math.max(0, Math.min(src.pageCount - 1, parseInt($('#rp-page').value, 10) - 1 || 0));
    const anns = curPage().anns;
    pages[current] = { id: uid++, src: srcIdx, srcIndex: pno, blank: false, rot: 0, anns };
    refreshAll();
    status('本頁已取代');
  },
  extract: async () => {
    if (!needDoc()) return;
    const idx = await rangeModal('擷取頁面範圍', '擷取的頁面另存成新 PDF，註解一併帶過去。');
    if (!idx) return;
    saveAs(idx, '擷取頁面.pdf');
  },
  splitRange: async () => {
    if (!needDoc()) return;
    const ok = await showModal('依範圍分割',
      '<div class="row"><label>每份頁數</label><input id="split-n" type="number" value="10" min="1"></div>' +
      '<p class="hint">把文件切成多份 PDF 存到選擇的資料夾。</p>');
    if (!ok) return;
    const n = Math.max(1, parseInt($('#split-n').value, 10) || 10);
    const folder = await window.api.chooseFolder('選擇分割輸出資料夾');
    if (!folder) return;
    const base = defaultSaveName('').replace(/\.pdf$/, '');
    const files = [];
    showProgress('分割中…');
    for (let i = 0; i < pages.length; i += n) {
      const idx = [];
      for (let k = i; k < Math.min(pages.length, i + n); k++) idx.push(k);
      files.push({ name: base + '-第' + (i + 1) + '-' + (i + idx.length) + '頁.pdf', bytes: await buildOutput(idx) });
      setProgress((i + idx.length) / pages.length, '已產生 ' + files.length + ' 份');
    }
    const saved = await window.api.saveToFolder(folder, files);
    hideProgress();
    status('已分割成 ' + saved.length + ' 份到 ' + folder);
  },
  splitBookmarks: async () => {
    if (!needDoc()) return;
    const bms = (extras.bookmarks || []).filter(b => (b.depth || 0) === 0);
    if (bms.length < 2) { status('需要至少兩個頂層書籤才能依書籤分割'); return; }
    const folder = await window.api.chooseFolder('選擇分割輸出資料夾');
    if (!folder) return;
    const files = [];
    showProgress('依書籤分割中…');
    for (let i = 0; i < bms.length; i++) {
      const from = bms[i].page;
      const to = i + 1 < bms.length ? bms[i + 1].page : pages.length;
      const idx = [];
      for (let k = from; k < to; k++) idx.push(k);
      if (!idx.length) continue;
      files.push({ name: String(i + 1).padStart(2, '0') + '-' + bms[i].title.replace(/[\\/:*?"<>|]/g, '_') + '.pdf',
        bytes: await buildOutput(idx) });
      setProgress((i + 1) / bms.length, bms[i].title);
    }
    const saved = await window.api.saveToFolder(folder, files);
    hideProgress();
    status('已依書籤分割成 ' + saved.length + ' 份');
  },
  cropRange: async () => {
    if (!needDoc()) return;
    const crop = curPage().crop;
    if (!crop) { status('請先用「裁切框選」在本頁框出裁切範圍'); return; }
    const idx = await rangeModal('裁切套用範圍');
    if (!idx) return;
    pageOp(() => idx.forEach(i => { pages[i].crop = { ...crop }; }),
      '裁切已套用到 ' + idx.length + ' 頁，另存時生效');
  },
  resizePages: async () => {
    if (!needDoc()) return;
    const ok = await showModal('調整頁面大小',
      '<div class="row"><label>縮放比例 %</label><input id="rs-pct" type="number" value="90" min="10" max="400"></div>' +
      '<div class="row"><label>套用範圍</label><input id="rs-range" type="text" value="1-' + pages.length + '"></div>');
    if (!ok) return;
    const pct = (parseFloat($('#rs-pct').value) || 100) / 100;
    const idx = Core2.parsePageRange($('#rs-range').value, pages.length);
    pageOp(() => idx.forEach(i => { pages[i].pageScale = pct; }),
      '已設定 ' + idx.length + ' 頁縮放為 ' + Math.round(pct * 100) + '%，另存時生效');
  },
  background: async () => {
    if (!needDoc()) return;
    const ok = await showModal('頁面背景',
      '<div class="row"><label>背景顏色</label><input id="bg-color" type="color" value="#fff8e1"></div>' +
      '<div class="row"><label>不透明度 %</label><input id="bg-op" type="number" value="35" min="5" max="100"></div>' +
      '<div class="row"><label>套用範圍</label><input id="bg-range" type="text" value="1-' + pages.length + '"></div>');
    if (!ok) return;
    const idx = Core2.parsePageRange($('#bg-range').value, pages.length);
    pageOp(() => idx.forEach(i => {
      pages[i].background = $('#bg-color').value;
      pages[i].backgroundOpacity = (parseInt($('#bg-op').value, 10) || 35) / 100;
    }), '背景已套用到 ' + idx.length + ' 頁，另存時生效');
  },
  transition: async () => {
    if (!needDoc()) return;
    const ok = await showModal('頁面轉場（簡報播放）',
      '<div class="row"><label>轉場效果</label><select id="tr-kind">' +
      '<option value="Fade">淡入淡出</option><option value="Wipe">擦除</option><option value="Dissolve">溶解</option>' +
      '<option value="Box">方框</option><option value="Blinds">百葉窗</option><option value="Cover">覆蓋</option></select></div>' +
      '<div class="row"><label>套用範圍</label><input id="tr-range" type="text" value="1-' + pages.length + '"></div>');
    if (!ok) return;
    const idx = Core2.parsePageRange($('#tr-range').value, pages.length);
    pageOp(() => idx.forEach(i => { pages[i].transition = $('#tr-kind').value; }),
      '轉場已套用到 ' + idx.length + ' 頁');
  },
  watermark: async () => {
    if (!needDoc()) return;
    const wm = extras.watermark || {};
    const ok = await showModal('浮水印',
      '<div class="row"><label>文字</label><input id="wm-text" type="text" value="' + escapeAttr(wm.text || '機密文件') + '"></div>' +
      '<div class="row"><label>字級</label><input id="wm-size" type="number" value="' + (wm.size || 54) + '"></div>' +
      '<div class="row"><label>顏色</label><input id="wm-color" type="color" value="' + (wm.color || '#888888') + '"></div>' +
      '<div class="row"><label>不透明度 %</label><input id="wm-op" type="number" value="' + Math.round((wm.opacity == null ? 0.18 : wm.opacity) * 100) + '"></div>' +
      '<div class="row"><label>旋轉角度</label><input id="wm-rot" type="number" value="' + (wm.rotation == null ? 45 : wm.rotation) + '"></div>' +
      '<div class="row"><label>平鋪重複</label><input id="wm-tile" type="checkbox" ' + (wm.tile ? 'checked' : '') + '></div>' +
      '<div class="row"><label>套用範圍</label><input id="wm-range" type="text" value="1-' + pages.length + '"></div>' +
      '<p class="hint">清空文字按確定可移除浮水印。</p>');
    if (!ok) return;
    pushHistory();
    const text = $('#wm-text').value.trim();
    const rangeIdx = Core2.parsePageRange($('#wm-range').value, pages.length);
    extras.watermark = text ? {
      text, size: parseInt($('#wm-size').value, 10) || 54, color: $('#wm-color').value,
      opacity: (parseInt($('#wm-op').value, 10) || 18) / 100,
      rotation: parseInt($('#wm-rot').value, 10) || 0, tile: $('#wm-tile').checked,
      range: rangeIdx.length ? [rangeIdx[0] + 1, rangeIdx[rangeIdx.length - 1] + 1] : null
    } : null;
    drawOverlay();
    status(text ? '浮水印已設定，另存時寫入' : '浮水印已移除');
  },
  /* 頁首頁尾/頁碼：由 header-footer.js 註冊覆寫（加入/全部移除/管理） */
  headerFooter: async () => { status('頁首頁尾模組未載入'); },
  addBookmark: async () => {
    if (!needDoc()) return;
    const ok = await showModal('新增書籤',
      '<div class="row"><label>書籤名稱</label><input id="bm-title" type="text" value="第 ' + (current + 1) + ' 頁"></div>' +
      '<div class="row"><label>層級</label><select id="bm-depth"><option value="0">第一層</option><option value="1">第二層</option><option value="2">第三層</option></select></div>');
    if (!ok) return;
    pushHistory();
    extras.bookmarks = extras.bookmarks || [];
    const bmZoom = window.V8Core.bookmarkZoomValue(store.prefs.bookmarkZoom, scale);
    extras.bookmarks.push(Object.assign({ title: $('#bm-title').value || '書籤', page: current,
      depth: parseInt($('#bm-depth').value, 10) }, bmZoom ? { zoom: bmZoom } : {}));
    extras.bookmarks.sort((a, b) => a.page - b.page);
    renderOutline();
    showSide('outline');
    status('書籤已新增，另存時寫入 PDF 大綱');
  },
  // #43 右鍵「加入書籤」：選取文字為標題（截斷 60 字）、指向選取頁與位置；無選取則第 N 頁
  addBookmarkFromSelection: (fallback) => {
    if (!needDoc()) return;
    const sel = selection && selection.text && selection.text.trim() ? selection : null;
    let title, page, y = null;
    if (sel) {
      title = sel.text.replace(/\s+/g, ' ').trim();
      if (title.length > 60) title = title.slice(0, 60) + '…';
      page = sel.page;
      if (sel.rects && sel.rects.length) y = sel.rects[0].y + sel.rects[0].h;
    } else {
      page = fallback && fallback.page != null ? fallback.page : current;
      if (fallback && fallback.y != null) y = fallback.y;
      title = '第 ' + (page + 1) + ' 頁';
    }
    pushHistory();
    extras.bookmarks = extras.bookmarks || [];
    const bm = y != null ? { title, page, depth: 0, y } : { title, page, depth: 0 };
    const bmZoom2 = window.V8Core.bookmarkZoomValue(store.prefs.bookmarkZoom, scale);
    if (bmZoom2) bm.zoom = bmZoom2;
    extras.bookmarks.push(bm);
    extras.bookmarks.sort((a, b) => (a.page - b.page) || ((b.y || 0) - (a.y || 0)));
    selectedBookmark = extras.bookmarks.indexOf(bm);
    renderOutline();
    showSide('outline');
    status('書籤已加入：「' + title + '」（第 ' + (page + 1) + ' 頁），另存時寫入 PDF 大綱');
  },
  renameBookmark: async () => {
    const bm = (extras.bookmarks || [])[selectedBookmark];
    if (!bm) { status('請先在左側書籤清單點選一個書籤'); return; }
    const ok = await showModal('書籤改名', '<div class="row"><label>名稱</label><input id="bm-new" type="text" value="' + escapeAttr(bm.title) + '"></div>');
    if (!ok) return;
    pushHistory();
    bm.title = $('#bm-new').value;
    renderOutline();
  },
  deleteBookmark: () => {
    if (selectedBookmark < 0 || !(extras.bookmarks || [])[selectedBookmark]) { status('請先在左側書籤清單點選一個書籤'); return; }
    pushHistory();
    extras.bookmarks.splice(selectedBookmark, 1);
    selectedBookmark = -1; selectedBookmarks.clear(); bookmarkAnchor = -1;
    renderOutline();
    status('書籤已刪除');
  },

  /* 表單 */
  gotoform: () => showSide('form'),
  autoForm: async () => {
    if (!needDoc()) return;
    status('自動辨識表單中…');
    const candidates = [];
    for (let i = 0; i < pages.length; i++) {
      const { items } = await pageText(pages[i]);
      (window.V7Core ? window.V7Core.detectFormCandidatesV7(items, i, Core2.detectFormCandidates) : Core2.detectFormCandidates(items, i)).forEach(c => candidates.push(c));
    }
    if (!candidates.length) { status('沒有辨識到可能的表單欄位（底線/□/標籤）'); return; }
    const ok = await showModal('自動辨識表單',
      '<p>辨識到 ' + candidates.length + ' 個候選欄位：</p><p class="hint">' +
      candidates.slice(0, 30).map(c => '第' + (c.page + 1) + '頁 ' + esc(c.name) + '（' + c.reason + '）').join('<br>') +
      (candidates.length > 30 ? '<br>…' : '') + '</p><p>按確定全部建立為真表單欄位，之後可逐一調整。</p>');
    if (!ok) return;
    pushHistory();
    candidates.forEach(c => {
      pages[c.page].anns.push({ id: uid++, type: 'formfield', fieldType: c.fieldType,
        name: c.name, x: c.x, y: c.y, w: c.w, h: c.h, fontSize: 12, format: c.format || 'none' });
    });
    drawOverlay(); buildAnnotList(); buildFormPanel();
    status('已建立 ' + candidates.length + ' 個表單欄位');
  },
  resetForm: () => {
    if (!needDoc()) return;
    pushHistory();
    sources.forEach((src, i) => { formValues[i] = {}; src.fields.forEach(f => { formValues[i][f.name] = f.type === 'checkbox' ? false : ''; }); });
    extras.newFieldValues = {};
    buildFormPanel();
    status('表單已重設');
  },
  fieldRename: async () => {
    if (!needDoc()) return;
    const defs = allFieldDefs();
    if (!defs.length) { status('沒有新建欄位可改名'); return; }
    const names = Array.from(new Set(defs.map(d => d.name)));
    const ok = await showModal('欄位批次改名',
      '<p class="hint">每行一個「舊名稱=新名稱」。</p><textarea id="fr-text" rows="8">' +
      esc(names.map(n => n + '=' + n).join('\n')) + '</textarea>');
    if (!ok) return;
    pushHistory();
    const map = {};
    $('#fr-text').value.split('\n').forEach(line => {
      const [a, b] = line.split('=').map(s => (s || '').trim());
      if (a && b) map[a] = b;
    });
    pages.forEach(pg => pg.anns.forEach(a => {
      if (a.type === 'formfield' && map[a.name]) a.name = map[a.name];
    }));
    const newVals = {};
    Object.keys(extras.newFieldValues).forEach(k => { newVals[map[k] || k] = extras.newFieldValues[k]; });
    extras.newFieldValues = newVals;
    buildFormPanel(); drawOverlay();
    status('欄位已改名');
  },
  formExport: async () => {
    if (!needDoc()) return;
    const values = {};
    sources.forEach((src, i) => Object.assign(values, formValues[i] || {}));
    Object.assign(values, extras.newFieldValues);
    const ok = await showModal('匯出表單資料',
      '<div class="row"><label>格式</label><select id="fe-fmt"><option value="json">JSON</option><option value="xfdf">XFDF</option><option value="csv">CSV（試算表）</option></select></div>');
    if (!ok) return;
    const fmt = $('#fe-fmt').value;
    const content = fmt === 'json' ? JSON.stringify(values, null, 2) : fmt === 'csv' ? window.V7Core.formValuesToCsv(values) : Core2.formDataToXfdf(values);
    const saved = await window.api.saveFile(new TextEncoder().encode(content), '表單資料.' + fmt);
    status(saved ? '表單資料已匯出：' + saved : '已取消');
  },
  formImport: async () => {
    if (!needDoc()) return;
    const files = await window.api.openFiles({ title: '選擇表單資料檔',
      filters: [{ name: '表單資料', extensions: ['json', 'xfdf', 'xml', 'csv'] }] });
    if (!files.length) return;
    try {
      const text = new TextDecoder().decode(files[0].bytes);
      const values = files[0].name.endsWith('.json') ? JSON.parse(text) : files[0].name.endsWith('.csv') ? (window.V7Core.csvToFormRows(text)[0] || {}) : Core2.parseXfdf(text);
      pushHistory();
      let count = 0;
      Object.keys(values).forEach(name => {
        let placed = false;
        sources.forEach((src, i) => {
          if (src.fields.some(f => f.name === name)) { formValues[i][name] = values[name]; placed = true; }
        });
        if (!placed) extras.newFieldValues[name] = values[name];
        count++;
      });
      buildFormPanel();
      status('已匯入 ' + count + ' 個欄位值');
    } catch (err) { status('匯入失敗：' + errText(err)); }
  },

  batchFill: async () => {
    if (!needDoc()) return;
    const files = await window.api.openFiles({ title: '選擇批次填入 CSV（第一列為欄位名稱）',
      filters: [{ name: 'CSV', extensions: ['csv'] }] });
    if (!files || !files.length) return;
    const rows = window.V7Core.csvToFormRows(new TextDecoder().decode(files[0].bytes));
    if (!rows.length) { status('CSV 沒有資料列（第一列需為欄位名稱）'); return; }
    const ok = await showModal('批次填入表單',
      '<p>CSV 共 ' + rows.length + ' 筆資料、欄位：' + esc(Object.keys(rows[0]).join('、')) + '</p>' +
      '<div class="row"><label>套用第幾筆</label><input id="bf-row" type="number" value="1" min="1" max="' + rows.length + '"></div>' +
      '<p class="hint">選一筆套用到目前表單；其餘筆可逐筆重複此操作另存。</p>');
    if (!ok) return;
    const values = rows[Math.max(0, Math.min(rows.length - 1, (parseInt($('#bf-row').value, 10) || 1) - 1))];
    pushHistory();
    let count = 0;
    Object.keys(values).forEach(name => {
      let placed = false;
      sources.forEach((src, i) => {
        if (src.fields.some(f => f.name === name)) { formValues[i] = formValues[i] || {}; formValues[i][name] = values[name]; placed = true; }
      });
      if (!placed) extras.newFieldValues[name] = values[name];
      count++;
    });
    buildFormPanel();
    status('已批次填入 ' + count + ' 個欄位值');
  },

  /* 保護 */
  encrypt: async () => {
    if (!needDoc()) return;
    const polOpts = window.V8Core.PASSWORD_POLICIES.map(p =>
      '<option value="' + p.id + '">' + esc(p.name) + '</option>').join('');
    const ok = await showModal('密碼加密另存（AES-256）',
      '<div class="row"><label>密碼政策範本</label><select id="enc-policy">' + polOpts + '</select></div>' +
      '<div class="row"><label>開啟密碼</label><input id="enc-user" type="password"></div>' +
      '<div class="row"><label>權限密碼</label><input id="enc-owner" type="password" placeholder="留空同開啟密碼"></div>' +
      '<div class="row"><label>允許列印</label><input id="enc-print" type="checkbox" checked></div>' +
      '<div class="row"><label>允許修改</label><input id="enc-modify" type="checkbox"></div>' +
      '<div class="row"><label>允許複製文字</label><input id="enc-copy" type="checkbox"></div>' +
      '<div class="row"><label>允許註解</label><input id="enc-annot" type="checkbox" checked></div>' +
      '<p class="hint">請記好密碼，遺失無法復原。</p>');
    if (!ok) return;
    const userPassword = $('#enc-user').value;
    if (!userPassword) { status('請輸入開啟密碼'); return; }
    const polCheck = window.V8Core.validatePasswordPolicy(userPassword, $('#enc-policy').value);
    if (!polCheck.ok) { status('密碼不符合「' + polCheck.policy.name + '」：' + polCheck.errors.join('、')); return; }
    await saveAs(null, defaultSaveName('-加密'), null, bytes => window.api.encryptPdf(bytes, {
      algorithm: (store.prefs && store.prefs.encryptMethod) || 'AES-256',
      userPassword, ownerPassword: $('#enc-owner').value || userPassword,
      permissions: { print: $('#enc-print').checked, modify: $('#enc-modify').checked,
        copy: $('#enc-copy').checked, annotate: $('#enc-annot').checked }
    }));
  },
  signDigital: async () => {
    if (!needDoc()) return;
    const ok = await showModal('數位簽章另存（自簽憑證）',
      '<div class="row"><label>簽署人姓名</label><input id="ds-name" type="text" value="' + escapeAttr((store.prefs && (store.prefs.signerName || store.prefs.author)) || '') + '"></div>' +
      '<div class="row"><label>簽署原因</label><input id="ds-reason" type="text" value="核准文件"></div>' +
      '<div class="row"><label>地點</label><input id="ds-loc" type="text" value="台灣"></div>' +
      '<p class="hint">使用自簽憑證簽署：可驗證文件未被竄改，但憑證非第三方 CA 核發，閱讀器會顯示「簽署者身分未驗證」。</p>');
    if (!ok) return;
    store.prefs = store.prefs || {};
    store.prefs.signerName = $('#ds-name').value.trim(); // 記住簽署人，下次預填（偏好 signerName）
    try { await window.api.storeSet({ prefs: store.prefs }); } catch (e) { /* ignore */ }
    await saveAs(null, defaultSaveName('-簽署'), null, bytes => window.api.signPdf(bytes, {
      name: $('#ds-name').value || '簽署人', reason: $('#ds-reason').value, location: $('#ds-loc').value
    }));
  },
  applyRedact: async () => {
    if (!needDoc()) return;
    const affected = pages.map((pg, i) => ({ pg, i })).filter(x => x.pg.anns.some(a => a.type === 'redact'));
    if (!affected.length) { status('請先用「標記遮蔽」框選要遮蔽的區域'); return; }
    const ok = await showModal('套用遮蔽（永久移除）',
      '<p>將把 ' + affected.length + ' 頁轉成圖片（200 dpi）並塗黑標記區，底層文字永久移除、無法復原。</p>' +
      '<p class="hint">這些頁的文字將不可搜尋（可再 OCR）。其他註解會保留在圖片上方。</p>');
    if (!ok) return;
    pushHistory();
    showProgress('套用遮蔽中…');
    for (let k = 0; k < affected.length; k++) {
      const { pg } = affected[k];
      const renderScale = 200 / 72;
      const { canvas, vs } = await renderPageToCanvas(pg, renderScale);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#000';
      pg.anns.filter(a => a.type === 'redact').forEach(a => {
        // PDF 座標 → 圖片座標（未旋轉頁面；旋轉頁以檢視座標近似）
        const x = a.x * renderScale;
        const y = (vs.baseH - (a.y + a.h)) * renderScale;
        ctx.fillRect(x, y, a.w * renderScale, a.h * renderScale);
      });
      const keepAnns = pg.anns.filter(a => a.type !== 'redact');
      const idx = pages.indexOf(pg);
      pages[idx] = { id: pg.id, src: -1, srcIndex: -1, blank: false,
        imageDataUrl: canvas.toDataURL('image/png'), w: vs.baseW, h: vs.baseH, rot: 0, anns: keepAnns };
      setProgress((k + 1) / affected.length, '第 ' + (idx + 1) + ' 頁完成');
    }
    hideProgress();
    refreshAll(); buildAnnotList();
    status('遮蔽已套用，另存後遮蔽文字無法被擷取');
  },
  sanitize: async () => {
    if (!needDoc()) return;
    const ok = await showModal('文件清理另存',
      '<p>移除文件 metadata（標題/作者/關鍵字）、附件清單、開啟動作與 JavaScript，另存成乾淨副本。</p>');
    if (!ok) return;
    await saveAs(null, defaultSaveName('-清理'), { sanitize: true, attachments: [] });
  },
  flattenAll: async () => {
    if (!needDoc()) return;
    /* #243 wang：壓平不要強制存檔。壓平直接套用到目前開啟的文件，
       不跳存檔視窗；要不要存、存原檔或另存，由使用者自己決定。
       壓平前狀態進歷史，Ctrl+Z 可回到壓平前（來源一起還原）。 */
    const redactCount = pages.reduce((n, pg) => n + (pg.anns || []).filter(a => a.type === 'redact').length, 0);
    const ok = await showModal('壓平',
      '<p>把註解、表單填寫與圖章壓進頁面內容，直接套用到目前開啟的文件。</p>' +
      '<p><b>壓平後</b>：註解與表單不能再編輯或填寫，連結會移除，數位簽章會失效。</p>' +
      '<p>不會跳存檔視窗，也不會覆蓋原檔；壓平後可按 Ctrl+Z 回到壓平前，要保存再自己按存檔或另存新檔。</p>' +
      (redactCount
        ? '<p><b>注意</b>：文件有 ' + redactCount + ' 個「標記遮蔽」黑框尚未套用，' +
          '壓平只會把黑框固定在頁面上，黑框下面的原文仍然存在、搜尋得到。' +
          '機密內容請先「保護 → 套用遮蔽」永久移除。</p>'
        : ''),
      '壓平');
    if (!ok) return;
    status('壓平中…');
    try {
      const bytes = await buildOutput(null, { flattenAll: true, flattenForms: true });
      const name = (docs[activeDoc] && docs[activeDoc].name) ||
        (sources[0] && sources[0].name) || '文件.pdf';
      const path = sources[0] ? sources[0].path : null;
      const src = await loadSource(name, bytes, path);
      if (src.pageCount !== pages.length)
        throw new Error('壓平後頁數不一致（' + src.pageCount + ' / ' + pages.length + '），已取消壓平');
      pushHistory();
      const keepIds = pages.map(pg => pg.id);
      sources = [src];
      pages = Array.from({ length: src.pageCount }, (_, i) =>
        ({ id: keepIds[i] != null ? keepIds[i] : uid++, src: 0, srcIndex: i, blank: false, rot: 0, anns: [] }));
      formValues = { 0: {} };
      /* 已烘進頁面的東西清掉，避免之後存檔重複套用：
         浮水印、頁首頁尾、附件、新欄位值。書籤保留（存檔時重寫大綱，不疊加）。 */
      extras = Object.assign({}, extras, {
        watermark: null, headerFooter: null, attachments: [],
        pageNumber: null, removeHeaderFooter: null, newFieldValues: {}
      });
      selectedId = null; multiSel.clear(); selection = null;
      markDirty();
      refreshAll(); buildFormPanel(); buildAnnotList(); buildAttachPanel(); renderOutline(); updateProps();
      status('已壓平（註解、表單與圖章固定在頁面上）；尚未存檔，可按 Ctrl+Z 回到壓平前');
    } catch (err) {
      console.error(err);
      status('壓平失敗：' + errText(err));
    }
  }
});

/* ---------- OCR ---------- */
let ocrOpts = { deskew: true, contrast: true, binarize: false, upscale: 1, prefInit: false };
async function ocrOptionsFlow() {
  if (!ocrOpts.prefInit) { // 首次以偏好設定為預設
    ocrOpts.prefInit = true;
    const pre = !store.prefs || store.prefs.ocrPreprocess !== false;
    ocrOpts.contrast = pre; ocrOpts.deskew = pre;
  }
  const ok = await showModal('OCR 選項（開源 Tesseract，非商業 OCR 引擎）',
    '<div class="row"><label>自動去歪斜</label><input id="ocr-deskew" type="checkbox" ' + (ocrOpts.deskew ? 'checked' : '') + '></div>' +
    '<div class="row"><label>對比拉伸</label><input id="ocr-contrast" type="checkbox" ' + (ocrOpts.contrast ? 'checked' : '') + '></div>' +
    '<div class="row"><label>二值化（掃描件）</label><input id="ocr-bin" type="checkbox" ' + (ocrOpts.binarize ? 'checked' : '') + '></div>' +
    '<div class="row"><label>放大倍率</label><select id="ocr-up"><option value="1">1x（300dpi）</option><option value="1.5">1.5x</option><option value="2">2x（小字）</option></select></div>' +
    '<p class="hint">語言與 DPI 依偏好設定（目前：' + esc((store.prefs && store.prefs.ocrLang) || 'chi_tra+eng') + ' / ' + ((store.prefs && store.prefs.ocrDpi) || 300) + ' DPI）。前處理在辨識前套用，座標會換算回原頁。</p>');
  if (!ok) return false;
  ocrOpts = { deskew: $('#ocr-deskew').checked, contrast: $('#ocr-contrast').checked,
    binarize: $('#ocr-bin').checked, upscale: parseFloat($('#ocr-up').value) || 1 };
  return true;
}
async function ocrPages(indices) {
  if (!needDoc()) return;
  if (!(await ocrOptionsFlow())) return;
  showProgress('OCR 文字辨識（' + ((store.prefs && store.prefs.ocrLang) || 'chi_tra+eng') + '）');
  setProgress(0, '啟動辨識引擎…');
  let cancelled = false;
  $('#progress-cancel').onclick = async () => {
    cancelled = true;
    try { await window.api.ocrCancel(); } catch (e) { /* ignore */ }
  };
  try {
    await window.api.ocrStart((store.prefs && store.prefs.ocrLang) || 'chi_tra+eng');
    pushHistory();
    for (let k = 0; k < indices.length; k++) {
      if (cancelled || progressCancelled) break;
      const i = indices[k];
      const pg = pages[i];
      setProgress(k / indices.length, '辨識第 ' + (i + 1) + ' 頁（' + (k + 1) + '/' + indices.length + '）…');
      const renderScale = Math.max(72, Math.min(600, (store.prefs && store.prefs.ocrDpi) || 300)) / 72;
      const { canvas, vs } = await renderPageToCanvas(pg, renderScale);
      let ocrCanvas = canvas, coordScale = renderScale, skewAngle = 0;
      if (window.V7Core) {
        try {
          const ctx0 = canvas.getContext('2d');
          const img = ctx0.getImageData(0, 0, canvas.width, canvas.height);
          const pre = window.V7Core.preprocessOcr(
            { data: img.data, w: canvas.width, h: canvas.height }, ocrOpts);
          skewAngle = pre.angle;
          ocrCanvas = document.createElement('canvas');
          ocrCanvas.width = pre.image.w; ocrCanvas.height = pre.image.h;
          ocrCanvas.getContext('2d').putImageData(
            new ImageData(pre.image.data, pre.image.w, pre.image.h), 0, 0);
          coordScale = renderScale * (pre.image.w / canvas.width);
        } catch (e) { /* 前處理失敗用原圖 */ }
      }
      const result = await window.api.ocrRecognize(ocrCanvas.toDataURL('image/png'));
      pg.ocrMeta = { angle: skewAngle, opts: { ...ocrOpts },
        lowConf: window.V7Core ? window.V7Core.lowConfidenceWords(result.words).length : 0,
        words: result.words || [] };
      const metaEl = $('#ocr-meta');
      if (metaEl) metaEl.textContent = '第 ' + (i + 1) + ' 頁：歪斜校正 ' + skewAngle.toFixed(1) +
        '°，低信心字 ' + pg.ocrMeta.lowConf + ' 個（可用「校正低信心字」逐一修正）';
      extras.ocrText[i] = result.text;
      pg.ocrWords = (result.words || []).map(w => ({
        text: w.text, confidence: w.confidence,
        x: w.bbox.x0 / coordScale,
        y: vs.baseH - w.bbox.y1 / coordScale,
        w: (w.bbox.x1 - w.bbox.x0) / coordScale,
        h: (w.bbox.y1 - w.bbox.y0) / coordScale
      }));
      if (i === current) $('#ocr-text').value = result.text;
    }
    hideProgress();
    showSide('ocr');
    if (extras.ocrText[current]) $('#ocr-text').value = extras.ocrText[current];
    status(cancelled ? 'OCR 已取消' : 'OCR 完成，另存後文字層可搜尋');
  } catch (err) {
    hideProgress();
    status('OCR 失敗：' + errText(err));
  }
}

/* ---------- 文件比對 ---------- */
async function compareFlow() {
  if (!needDoc()) return;
  const files = await window.api.openPdf(false);
  if (!files.length) return;
  status('比對中…');
  try {
    const other = await loadSource(files[0].name, files[0].bytes, files[0].path);
    const textsA = [], textsB = [];
    for (let i = 0; i < pages.length; i++) textsA.push(await pageLines(pages[i]));
    for (let i = 0; i < other.pageCount; i++) {
      const pg = { src: -99, srcIndex: i, blank: false };
      const page = await other.doc.getPage(i + 1);
      const tc = await page.getTextContent();
      const items = tc.items.map(it => ({ str: it.str, transform: it.transform, width: it.width }));
      textsB.push(Core2.itemsToRows(items).map(r => r.join(' ')).join('\n'));
      void pg;
    }
    compareResults = Core2.compareDocuments(textsA, textsB);
    compareName = files[0].name;
    compareOtherSource = other;
    compareDocRef = docs[activeDoc] || null;
    const box = $('#compare-results');
    box.innerHTML = '<p class="hint pad">與「' + esc(compareName) + '」比對：共 ' + compareResults.length + ' 處差異</p>';
    const label = { add: '新增', del: '刪除', mod: '修改' };
    compareResults.slice(0, 400).forEach(r => {
      const div = document.createElement('div');
      div.className = 'compare-item ' + r.type;
      div.innerHTML = '<b>第 ' + r.page + ' 頁【' + label[r.type] + '】</b> ';
      div.appendChild(document.createTextNode(r.text.slice(0, 70) + (r.type === 'mod' ? ' → ' + r.newText.slice(0, 70) : '')));
      div.addEventListener('click', async () => {
        await goPage(r.page - 1);
        const { items } = await pageText(curPage());
        const needle = r.text.slice(0, 12);
        const hit = items.filter(it => it.str.includes(needle.slice(0, 6)));
        if (hit.length) highlightItems(hit);
      });
      box.appendChild(div);
    });
    showSide('compare');
    status('比對完成：' + compareResults.length + ' 處差異');
  } catch (err) { status('比對失敗：' + errText(err)); }
}

async function openVisualDiffModal(startPageIdx) {
  if (!needDoc()) return;
  if (!compareBoundToActive()) clearCompareState();
  if (!compareOtherSource) {
    await compareFlow();
    if (!compareOtherSource) return;
  }
  const totalPages = Math.max(pages.length, compareOtherSource.pageCount || 0);
  if (!totalPages) { status('尚無可比對的頁面'); return; }
  let pageIdx = Math.max(0, Math.min(totalPages - 1, startPageIdx != null ? startPageIdx : current));
  let mode = 'side'; // 'side' | 'overlay' | 'wipe'
  let threshold = 24;
  let wipePct = 50;
  let cachedPageIdx = -1, cachedA = null, cachedB = null, cachedW = 0, cachedH = 0, cachedNote = '';

  const docAName = (docs[activeDoc] && docs[activeDoc].name) || '原文件';
  const docBName = compareName || '比對文件';

  const html =
    '<div class="vdiff-wrap">' +
      '<div class="vdiff-toolbar">' +
        '<div class="vdiff-modes">' +
          '<button type="button" id="vd-m-side" class="on">並排檢視</button>' +
          '<button type="button" id="vd-m-overlay">差異疊圖</button>' +
          '<button type="button" id="vd-m-wipe">捲簾對照</button>' +
        '</div>' +
        '<div class="vdiff-nav">' +
          '<button type="button" id="vd-prev">上一頁</button>' +
          '<span id="vd-page-lbl">1 / ' + totalPages + '</span>' +
          '<button type="button" id="vd-next">下一頁</button>' +
        '</div>' +
        '<span class="vdiff-badge" id="vd-diff-badge">計算中…</span>' +
        '<label class="vdiff-sens"><span>靈敏度</span><input id="vd-thresh" type="range" min="8" max="80" step="2" value="24"></label>' +
      '</div>' +
      '<div class="vdiff-legend">' +
        '<span><i class="vdiff-dot" style="background:#e12d39"></i>僅原檔（刪除）</span>' +
        '<span><i class="vdiff-dot" style="background:#2563eb"></i>僅新檔（新增）</span>' +
        '<span><i class="vdiff-dot" style="background:#a828d2"></i>雙方皆改</span>' +
      '</div>' +
      '<div class="vdiff-stage" id="vd-stage"></div>' +
    '</div>';

  async function renderPairPixels(idx) {
    if (cachedPageIdx === idx && cachedA && cachedB) return;
    let cA = null, cB = null;
    /* 差異率正規化：兩邊渲染到共同寬度（560px）再逐像素比對，
       不再各自夾倍率——頁面尺寸差 2 倍時舊法兩邊倍率不同、內容
       對不齊，差異率全是對齊假象。高度不同補白，尺寸差在 badge 明示。 */
    const sizeA = idx < pages.length ? pageViewSize(pages[idx]) : null;
    let pgB = null, vp0 = null;
    if (idx < (compareOtherSource.pageCount || 0)) {
      pgB = await compareOtherSource.doc.getPage(idx + 1);
      vp0 = pgB.getViewport({ scale: 1 });
    }
    let rScale = sizeA ? 560 / Math.max(1, sizeA.w) : 1;
    let rScaleB = vp0 ? 560 / Math.max(1, vp0.width) : 1;
    const maxH = Math.max(sizeA ? sizeA.h * rScale : 0, vp0 ? vp0.height * rScaleB : 0);
    if (maxH > 1200) { const k = 1200 / maxH; rScale *= k; rScaleB *= k; }
    cachedNote = '';
    if (!sizeA || !vp0) cachedNote = '（缺頁：' + (!sizeA ? '原文件' : '新文件') + '無此頁）';
    else if (Math.abs(sizeA.w - vp0.width) > 1 || Math.abs(sizeA.h - vp0.height) > 1)
      cachedNote = '（頁面尺寸不同：原 ' + Math.round(sizeA.w) + '×' + Math.round(sizeA.h) +
        'pt／新 ' + Math.round(vp0.width) + '×' + Math.round(vp0.height) + 'pt，已等比例對齊）';
    if (sizeA) {
      const pg = pages[idx];
      const rendered = await renderPageToCanvas(pg, rScale);
      cA = rendered.canvas;
      // 疊上註解與編輯覆蓋層，讓視覺比對反映目前畫面
      const annLayer = document.createElement('canvas');
      annLayer.width = cA.width; annLayer.height = cA.height;
      annLayer.style.width = cA.width + 'px'; annLayer.style.height = cA.height + 'px';
      try { drawAnnsToCanvas(annLayer, idx, rScale); } catch (_) {}
      cA.getContext('2d').drawImage(annLayer, 0, 0);
    }
    if (pgB) {
      const vp = pgB.getViewport({ scale: rScaleB });
      cB = document.createElement('canvas');
      cB.width = Math.max(1, Math.round(vp.width));
      cB.height = Math.max(1, Math.round(vp.height));
      const ctxB = cB.getContext('2d');
      ctxB.fillStyle = '#fff'; ctxB.fillRect(0, 0, cB.width, cB.height);
      await pgB.render({ canvasContext: ctxB, viewport: vp }).promise;
    }
    const w = Math.max(cA ? cA.width : 1, cB ? cB.width : 1);
    const h = Math.max(cA ? cA.height : 1, cB ? cB.height : 1);
    const normA = document.createElement('canvas'); normA.width = w; normA.height = h;
    const naCtx = normA.getContext('2d'); naCtx.fillStyle = '#fff'; naCtx.fillRect(0, 0, w, h);
    if (cA) naCtx.drawImage(cA, 0, 0);
    const normB = document.createElement('canvas'); normB.width = w; normB.height = h;
    const nbCtx = normB.getContext('2d'); nbCtx.fillStyle = '#fff'; nbCtx.fillRect(0, 0, w, h);
    if (cB) nbCtx.drawImage(cB, 0, 0);
    cachedPageIdx = idx;
    cachedA = normA;
    cachedB = normB;
    cachedW = w;
    cachedH = h;
  }

  function makeDiffCanvas() {
    const imgA = cachedA.getContext('2d').getImageData(0, 0, cachedW, cachedH);
    const imgB = cachedB.getContext('2d').getImageData(0, 0, cachedW, cachedH);
    const res = Core2.computeVisualDiff(imgA.data, imgB.data, cachedW, cachedH, { threshold });
    const diffC = document.createElement('canvas');
    diffC.width = cachedW; diffC.height = cachedH;
    const dctx = diffC.getContext('2d');
    const id = dctx.createImageData(cachedW, cachedH);
    id.data.set(res.diffRgba);
    dctx.putImageData(id, 0, 0);
    return { diffC, res };
  }

  await showModal('視覺並排比對', html, '關閉', {
    wide: true,
    windowControls: true,
    resizable: { storageKey: 'vdiffModal', minW: 720, minH: 520, defaultW: 1120, defaultH: 780 },
    onShow: () => {
      const stage = $('#vd-stage');
      const badge = $('#vd-diff-badge');
      const pageLbl = $('#vd-page-lbl');
      const btnPrev = $('#vd-prev'), btnNext = $('#vd-next');
      const modeBtns = { side: $('#vd-m-side'), overlay: $('#vd-m-overlay'), wipe: $('#vd-m-wipe') };
      const threshEl = $('#vd-thresh');

      let paintToken = 0;
      async function paint() {
        const tok = ++paintToken;
        pageLbl.textContent = (pageIdx + 1) + ' / ' + totalPages;
        btnPrev.disabled = pageIdx <= 0;
        btnNext.disabled = pageIdx >= totalPages - 1;
        badge.textContent = '比對計算中…';
        Object.keys(modeBtns).forEach(k => modeBtns[k].classList.toggle('on', k === mode));
        await renderPairPixels(pageIdx);
        if (tok !== paintToken) return;
        const { diffC, res } = makeDiffCanvas();
        badge.textContent = (res.diffPixels === 0 ? '無像素差異' : ('差異 ' + res.diffPercent + '%')) + cachedNote;
        stage.innerHTML = '';

        if (mode === 'side') {
          const row = document.createElement('div'); row.className = 'vdiff-side';
          const paneA = document.createElement('div'); paneA.className = 'vdiff-pane';
          const tA = document.createElement('div'); tA.className = 'vdiff-pane-title';
          tA.textContent = '原文件：' + docAName + (pageIdx >= pages.length ? '（缺頁）' : '');
          const cA2 = document.createElement('canvas'); cA2.width = cachedW; cA2.height = cachedH;
          cA2.getContext('2d').drawImage(cachedA, 0, 0);
          paneA.append(tA, cA2);

          const paneB = document.createElement('div'); paneB.className = 'vdiff-pane';
          const tB = document.createElement('div'); tB.className = 'vdiff-pane-title';
          tB.textContent = '新文件：' + docBName + (pageIdx >= (compareOtherSource.pageCount || 0) ? '（缺頁）' : '');
          const cB2 = document.createElement('canvas'); cB2.width = cachedW; cB2.height = cachedH;
          cB2.getContext('2d').drawImage(cachedB, 0, 0);
          paneB.append(tB, cB2);

          row.append(paneA, paneB);
          stage.appendChild(row);
        } else if (mode === 'overlay') {
          const box = document.createElement('div'); box.className = 'vdiff-overlay-box';
          box.appendChild(diffC);
          stage.appendChild(box);
        } else {
          const box = document.createElement('div'); box.className = 'vdiff-wipe-box';
          const ctrl = document.createElement('div'); ctrl.className = 'vdiff-wipe-ctrl';
          const lblL = document.createElement('span'); lblL.textContent = '原文件';
          const slider = document.createElement('input');
          slider.id = 'vd-wipe-range'; slider.type = 'range'; slider.min = '0'; slider.max = '100'; slider.value = String(wipePct);
          const lblR = document.createElement('span'); lblR.textContent = '新文件';
          ctrl.append(lblL, slider, lblR);

          const wStage = document.createElement('div'); wStage.className = 'vdiff-wipe-stage';
          const baseC = document.createElement('canvas'); baseC.width = cachedW; baseC.height = cachedH;
          baseC.getContext('2d').drawImage(cachedB, 0, 0);
          const topWrap = document.createElement('div'); topWrap.className = 'vdiff-wipe-top';
          const topC = document.createElement('canvas'); topC.width = cachedW; topC.height = cachedH;
          topC.getContext('2d').drawImage(cachedA, 0, 0);
          topWrap.appendChild(topC);
          const line = document.createElement('div'); line.className = 'vdiff-wipe-line';
          const applyWipe = (pct) => {
            wipePct = pct;
            topWrap.style.clipPath = 'inset(0 ' + (100 - pct) + '% 0 0)';
            line.style.left = pct + '%';
          };
          applyWipe(wipePct);
          slider.addEventListener('input', () => applyWipe(parseInt(slider.value, 10) || 0));
          wStage.append(baseC, topWrap, line);
          box.append(ctrl, wStage);
          stage.appendChild(box);
        }
      }

      modeBtns.side.onclick = () => { mode = 'side'; paint(); };
      modeBtns.overlay.onclick = () => { mode = 'overlay'; paint(); };
      modeBtns.wipe.onclick = () => { mode = 'wipe'; paint(); };
      btnPrev.onclick = () => { if (pageIdx > 0) { pageIdx--; paint(); } };
      btnNext.onclick = () => { if (pageIdx < totalPages - 1) { pageIdx++; paint(); } };
      threshEl.oninput = () => { threshold = parseInt(threshEl.value, 10) || 24; paint(); };
      paint();
    }
  });
}

Object.assign(actions, {
  /* 轉換 */
  ocr: () => ocrPages([current]),
  ocrRange: async () => {
    const idx = await rangeModal('OCR 頁面範圍', '辨識結果會加隱形文字層，另存後可搜尋複製。');
    if (idx) ocrPages(idx);
  },
  compare: compareFlow,
  /* preset：PDF 內圖片右鍵轉換直接帶入擷取的 dataUrl，不另選檔案；
     原 PDF 路徑列入保護，絕不刪除或覆寫任何檔案。 */
  /* CAD 雙向轉換：DWG/DXF↔PDF。外部引擎分級（AutoCAD→ODA→內建 DXF），
     狀態列與完成視窗誠實顯示實際引擎；不刪除/覆寫任何檔案。 */
  cadToPdf: async () => {
    const files = await window.api.openFiles({ title: '選擇 DWG/DXF 檔（轉 PDF）', multi: false,
      filters: [{ name: 'CAD 圖檔', extensions: ['dwg', 'dxf'] }] });
    if (!files.length) return;
    const f = files[0];
    const prefs = store.prefs || {};
    try {
      const st = window.api.cadStatus ? await window.api.cadStatus(prefs) : null;
      status('CAD 轉 PDF：偵測引擎 ' + (st && st.engine === 'autocad' ? 'AutoCAD'
        : st && st.engine === 'oda' ? 'ODA File Converter' : '內建 DXF 渲染') + '…');
      const r = await window.api.cadDwgToPdf(f.name, f.bytes, prefs);
      let pdfBytes, diagnostics, layoutNames = null;
      if (r.base64) {
        pdfBytes = Uint8Array.from(atob(r.base64), c => c.charCodeAt(0));
        const diag = window.CadCore.createDiagnostics();
        diag.add('info', 'external-engine', '外部引擎出圖，無法逐項檢查',
          'PDF 由 AutoCAD 直接出圖，程式無法逐項檢查它跳過或近似了什麼；請開啟 PDF 對照原圖確認。');
        diag.add('approx', 'autocad-current-layout', 'AutoCAD 直接出圖只出目前版面',
          '這台電腦沒有 ODA File Converter 可橋接列出頁籤，AutoCAD 直接出圖只出目前版面一頁，其他頁籤未轉換；安裝 ODA 後即可勾選全部頁籤轉換。');
        diagnostics = diag.list();
      } else {
        /* #464 先列全部頁籤，兩個以上非空白頁籤跳勾選視窗 */
        let selectedIds = null;
        try {
          const probe = window.CadCore.parseDxf(r.dxfText);
          const layouts = probe.layouts || [];
          if (layouts.filter(lo => !lo.empty).length >= 2) {
            selectedIds = await chooseCadLayouts(layouts);
            if (!selectedIds) { status('CAD 轉 PDF：已取消'); return; }
          }
        } catch (e) { /* 列頁籤失敗就照舊全轉非空白頁籤 */ }
        const rendered = await renderDxfToPdf(r.dxfText, selectedIds);
        layoutNames = rendered.layoutNames;
        pdfBytes = rendered.bytes;
        diagnostics = rendered.diagnostics;
        if (r.engine === 'oda') {
          const diag = window.CadCore.createDiagnostics();
          diagnostics.forEach(d => diag.add(d.kind, d.code, d.title, d.detail,
            { count: d.count, layer: d.layer, entityType: d.entityType }));
          diag.add('info', 'oda-bridge', '經 ODA 橋接轉換',
            'DWG 先由 ODA File Converter 轉成 DXF，再由內建渲染出 PDF；ODA 轉換本身的遺失無法逐項檢查。');
          diagnostics = diag.list();
        }
      }
      const baseName = f.name.replace(/\.[^.]+$/, '');
      const saved = await window.api.saveFile(pdfBytes, baseName + '.pdf',
        { noOverwrite: true, protectPaths: [f.path].filter(Boolean) });
      if (!saved) { status('CAD 轉 PDF：已取消存檔'); return; }
      status('CAD 轉 PDF 完成（' + r.engine + '）：' + saved);
      await showModal('DWG/DXF 轉 PDF 完成',
        '<p>PDF 已儲存到：</p><p style="word-break:break-all"><b>' + esc(saved) + '</b></p>' +
        '<p class="hint">' + esc(r.note || '') + '原檔未被刪除或覆寫。</p>' +
        conversionLossHtml(diagnostics, {
          type: 'DWG/DXF 轉 PDF', fileBase: baseName,
          protectPaths: [f.path, saved].filter(Boolean),
          lines: [
            { label: '來源檔案', value: f.path || f.name },
            { label: '輸出檔案', value: saved },
            { label: '使用引擎', translateValue: true,
              value: r.engine === 'autocad' ? 'AutoCAD'
                : r.engine === 'oda' ? 'ODA File Converter' : '內建 DXF 渲染' },
            { label: '備註', value: r.note || '', translateValue: true },
            ...(layoutNames && layoutNames.length
              ? [{ label: '轉換頁籤', value: layoutNames.join('、'),
                  translateValue: true }] : [])
          ] }), '完成',
        { onShow: bindConversionLossActions });
    } catch (err) {
      status('CAD 轉 PDF 失敗：' + errText(err));
      await showModal('DWG/DXF 轉 PDF 失敗', '<p>' + esc(errText(err)) + '</p>');
    }
  },
  pdfToCad: async () => {
    if (!pages.length) return;
    const prefs = store.prefs || {};
    try {
      /* #384 頁面範圍：目前頁／全部／自訂（1,3-5），每頁各輸出一個檔案 */
      const ok = await showModal('PDF 轉 DWG/DXF',
        '<div class="row"><label>頁面範圍</label><select id="cad-range-mode">' +
        '<option value="current" selected>目前頁面（第 ' + (current + 1) + ' 頁）</option>' +
        '<option value="all">全部頁面（共 ' + pages.length + ' 頁）</option>' +
        '<option value="custom">自訂頁面</option></select></div>' +
        '<div class="row"><label>自訂頁碼</label><input id="cad-range" type="text" value="' +
        (current + 1) + '" placeholder="例如 1,3-5" disabled></div>' +
        '<div class="row"><label>輸出格式</label><select id="cad-out">' +
        '<option value="dxf" selected>DXF</option><option value="dwg">DWG（需自行安裝 ODA File Converter，非商業用途免費）</option></select></div>' +
        '<div class="row"><label>座標單位</label><select id="cad-unit">' +
        ['mm', 'cm', 'm'].map(u => '<option value="' + u + '"' +
          ((prefs.cadScaleUnit || 'mm') === u ? ' selected' : '') + '>' + u + '</option>').join('') +
        '</select></div>' +
        '<p class="hint">每頁各輸出一個檔案（檔名加 -p頁碼），照 PDF 座標轉換' +
        '（顏色線寬圖層、真曲線 SPLINE、填色 HATCH、文字樣式保留）。' +
        '註解與表單欄位文字一併轉成 DXF 文字，無法轉的會列入遺失清單。' +
        '原 PDF 不會刪除或覆寫；同名輸出自動改新檔名。掃描頁（無向量與文字層）會跳過並彙報。</p>',
        '確定', { onShow: () => {
          const mode = $('#cad-range-mode'), input = $('#cad-range');
          mode.onchange = () => { input.disabled = mode.value !== 'custom';
            if (!input.disabled) input.focus(); };
        } });
      if (!ok) return;
      const mode = $('#cad-range-mode').value;
      let idx = mode === 'all' ? pages.map((_, i) => i)
        : mode === 'custom' ? [...new Set(Core2.parsePageRange($('#cad-range').value, pages.length))]
        : [current];
      if (!idx.length) { status('PDF 轉 CAD：頁面範圍無效，請輸入例如 1,3-5'); return; }
      const unit = $('#cad-unit').value || 'mm';
      const wantDwg = $('#cad-out').value === 'dwg';
      const protect = [sources[0] && sources[0].path].filter(Boolean);
      const diag = window.CadCore.createDiagnostics();
      const savedList = [], skipped = [];
      let totalShapes = 0, totalTexts = 0, note = '已用內建向量轉換輸出 DXF。';
      for (const pi of idx) {
        const pg = pages[pi];
        let shapes = [], texts = [], pageImages = 0, pageClips = 0, truncated = false;
        if (pg && !pg.blank && !pg.imageDataUrl && window.V8Layer && window.V8Core) {
          const content = await window.V8Layer.pageContentString(pg);
          const limit = (prefs.contentStreamLimitMB || 4) * 1024 * 1024;
          truncated = content.length > limit;
          const tree = window.V8Core.buildContentTree(content.slice(0, limit));
          shapes = tree.shapes || [];
          pageImages = (tree.images || []).length;
          pageClips = tree.clips || 0;
          const { items } = await pageText(pg);
          texts = items.filter(it => it.str && it.str.trim()).map(it => ({
            text: it.str, x: it.transform[4], y: it.transform[5],
            fontName: it.fontName || '',
            rotation: Math.atan2(it.transform[1], it.transform[0]) * 180 / Math.PI,
            height: Math.abs(it.transform[3]) || it.height || 10 }));
        }
        /* 註解與表單文字：內容文字不含註解外觀/表單值，另外收集。
           編輯器註解在空白/圖片頁也算；來源註解讀不到時計入遺失
           清單，不默默丟。座標與內容文字同系（PDF pt、y 向上），
           pdfVectorToDxf 未傳 pageHeightPt，Y() 直接使用不翻轉。
           診斷先合併：整頁被跳過時，空值/非文字註解也要彙報。 */
        if (pg && window.CadCore.collectAnnotationTexts) {
          let sourceAnnots = [];
          if (!pg.blank && !pg.imageDataUrl && sources[pg.src]) {
            try {
              const srcPage = await sources[pg.src].doc.getPage(pg.srcIndex + 1);
              sourceAnnots = await srcPage.getAnnotations();
            } catch (e) {
              diag.add('skipped', 'annotation-read-failed', '來源註解讀取失敗未轉換',
                '這一頁的來源 PDF 註解讀取失敗，註解與表單文字沒有轉換。');
            }
          }
          const collected = window.CadCore.collectAnnotationTexts(
            pg.anns || [], sourceAnnots, {
              fieldValues: formValues[pg.src] || {},
              newFieldValues: extras.newFieldValues || {} });
          texts = texts.concat(collected.texts);
          (collected.diagnostics || []).forEach(d =>
            diag.add(d.kind, d.code, d.title, d.detail,
              { count: d.count, layer: d.layer, entityType: d.entityType }));
        }
        if (!shapes.length && !texts.length) { skipped.push(pi + 1); continue; }
        totalShapes += shapes.length; totalTexts += texts.length;
        const r = window.CadCore.pdfVectorToDxf(shapes, texts, { unit });
        const baseName = (sources[0] ? sources[0].name.replace(/\.[^.]+$/, '') : 'drawing') +
          '-p' + (pi + 1);
        let saved = null;
        if (wantDwg) {
          const pack = await window.api.cadDxfToDwg(baseName, r.dxf, prefs);
          note = pack.note || note;
          if (pack.ext === 'dwg' && pack.base64) {
            const dwgBytes = Uint8Array.from(atob(pack.base64), c => c.charCodeAt(0));
            saved = await window.api.saveFile(dwgBytes, baseName + '.dwg',
              { noOverwrite: true, protectPaths: protect });
          }
        }
        if (!saved)
          saved = await window.api.saveFile(new TextEncoder().encode(r.dxf), baseName + '.dxf',
            { noOverwrite: true, protectPaths: protect });
        if (!saved) { status('PDF 轉 CAD：已取消存檔'); return; }
        savedList.push(saved);
        (r.diagnostics || []).forEach(d => diag.add(d.kind, d.code, d.title, d.detail,
          { count: d.count, layer: d.layer, entityType: d.entityType }));
        if (pageImages)
          diag.add('skipped', 'page-images', '頁面圖片未轉換',
            'PDF 頁面內的圖片（XObject）不轉成 CAD 圖元；需要時請用圖片轉 CAD 圖塊。',
            { count: pageImages });
        if (pageClips)
          diag.add('approx', 'page-clips', '頁面裁切範圍未保留',
            '頁面裁切路徑不寫入 DXF，被裁掉的部分可能完整出現。', { count: pageClips });
        if (truncated)
          diag.add('skipped', 'content-truncated', '內容串流過大，後段未讀取',
            '內容串流超過讀取上限，超過部分的形狀與文字沒有轉換；可在偏好設定調高上限後重轉。');
      }
      if (!savedList.length) {
        const goImage = await showModal('掃描檔警告',
          '<p>所選頁面都沒有向量路徑與文字層，掃描檔僅能輪廓描圖，非精確工程圖。</p>' +
          '<p class="hint">按確定改走「圖片轉 DXF/DWG」描圖管線（需另選圖片檔），取消則不轉換。</p>');
        if (goImage) return actions.imageToCadBlock();
        status('PDF 轉 CAD：已取消（掃描頁）');
        return;
      }
      if (skipped.length)
        diag.add('skipped', 'scan-pages', '掃描頁已跳過',
          '第 ' + skipped.join('、') + ' 頁無向量與文字層，未輸出；需要時請用圖片轉 CAD 圖塊。',
          { count: skipped.length });
      if (wantDwg && !savedList.some(f => f.endsWith('.dwg')))
        diag.add('normalized', 'dwg-fallback-dxf', 'DWG 改存 DXF',
          '沒有可用的 ODA File Converter 封裝 DWG，已誠實改存 DXF，內容相同。ODA 非會員僅供非商業用途，商業使用需其授權。');
      status('PDF 轉 CAD 完成：' + savedList.length + ' 個檔案');
      const baseName = (sources[0] ? sources[0].name.replace(/\.[^.]+$/, '') : 'drawing');
      await showModal('PDF 轉 DWG/DXF 完成',
        '<p>檔案已儲存到：</p>' + savedList.map(f =>
          '<p style="word-break:break-all"><b>' + esc(f) + '</b></p>').join('') +
        '<p class="hint">' + esc(note) + '</p>' + conversionLossHtml(diag.list(), {
          type: 'PDF 轉 DWG/DXF', fileBase: baseName,
          protectPaths: protect.concat(savedList),
          lines: [
            { label: '來源檔案', value: (sources[0] && (sources[0].path || sources[0].name)) || '' },
            { label: '輸出檔案', value: savedList.join('；') },
            { label: '轉換頁面', value: idx.map(i => i + 1).join('、') },
            { label: '輸出格式', value: savedList[0].endsWith('.dwg') ? 'DWG' : 'DXF' },
            { label: '座標單位', value: unit },
            { label: '向量形狀數', value: totalShapes },
            { label: '文字段數', value: totalTexts },
            { label: '備註', value: note, translateValue: true }
          ] }),
        '完成', { onShow: bindConversionLossActions });
    } catch (err) {
      status('PDF 轉 CAD 失敗：' + errText(err));
      await showModal('PDF 轉 DWG/DXF 失敗', '<p>' + esc(errText(err)) + '</p>');
    }
  },
  imageToCadBlock: async (preset) => {
    let f;
    if (preset && preset.dataUrl) {
      f = { name: preset.name || 'PDF圖片.png', dataUrl: preset.dataUrl,
        path: preset.protectPath || null };
    } else {
      const files = await window.api.openFiles({ title: '選擇圖片（描成 CAD 圖塊）', multi: false,
        filters: [{ name: '圖片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'] }] });
      if (!files.length) return;
      f = files[0];
    }
    const baseName = (preset && preset.baseName) || f.name.replace(/\.[^.]+$/, '');
    const ok = await showModal('圖片轉 CAD 圖塊',
      '<div class="row"><label>轉換方式</label><select id="icb-mode">' +
      '<option value="basic" selected>本地 AI＋AutoCAD script（不簡化，全部部件）</option>' +
      '<option value="trace">描線細節（輪廓＋內部線）</option></select></div>' +
      '<div class="row"><label>細節量</label><select id="icb-detail">' +
      '<option value="95" selected>不簡化（全部部件）</option>' +
      '<option value="65">多（保留較多部件）</option>' +
      '<option value="35">中（主要部件）</option></select></div>' +
      '<div class="row"><label>本地 AI 輔助</label><input id="icb-ai" type="checkbox" checked>' +
      '<span class="hint">用本機視覺模型逐部件辨識（不簡化），程式量測補齊；本地 AI 未啟動會明說並改程式量測</span></div>' +
      '<div class="row"><label>輸出格式</label><select id="icb-output">' +
      '<option value="dxf">DXF 圖塊</option>' +
      '<option value="both" selected>DXF 圖塊＋AutoCAD script</option>' +
      '<option value="scr">AutoCAD script</option>' +
      '<option value="dwg">DWG（需自行安裝 ODA File Converter，非商業用途免費）</option></select></div>' +
      '<div class="row"><label>物體類型</label><select id="icb-kind">' +
      '<option value="general" selected>通用物體</option>' +
      '<option value="equipment">水處理設備</option>' +
      '<option value="vehicle">車輛（腳踏車/汽車）</option>' +
      '<option value="lineart">純線稿</option></select></div>' +
      '<div class="row"><label>即時向量預覽</label>' +
      '<canvas id="icb-preview" width="360" height="220" style="border:1px solid #999;background:#fff;max-width:100%"></canvas></div>' +
      '<div class="row"><label>圖塊寬度 mm</label><input id="icb-width" type="number" value="100" min="1" max="100000"></div>' +
      '<div class="row"><label>圖塊名稱</label><input id="icb-name" type="text" value="' + esc(baseName) + '"></div>' +
      '<p class="hint">不要簡化：本地 AI 逐一列出筒身/收集杯/管路/閥門/泵浦/底座/標籤與小配件，程式量測補齊，以矩形/直線/真圓/橢圓分圖層畫成 CAD 圖塊並產生 AutoCAD script，不描照片陰影。' +
      '背景單純、對比清楚的圖案效果最好；照片陰影會影響輪廓。轉換完成後會跳出存檔視窗。</p>' +
      '<p class="hint">原圖只讀取，不會刪除或覆寫；存檔位置若已有同名檔案，會自動改用新檔名，不覆寫任何檔案。</p>',
      '確定', () => drawImageCadPreview(f));
    if (!ok) return;
    const detail = parseInt($('#icb-detail').value, 10) || 95;
    const icbMode = $('#icb-mode').value || 'basic';
    const icbOutput = $('#icb-output').value || 'dxf';
    const widthMm = parseFloat($('#icb-width').value) || 100;
    const blockName = $('#icb-name').value || baseName;
    const icbAi = $('#icb-ai') ? $('#icb-ai').checked : true;
    status('描圖中：' + f.name);
    try {
      const url = f.dataUrl || URL.createObjectURL(new Blob([f.bytes]));
      let img;
      try {
        img = await new Promise((resolve, reject) => {
          const im = new Image();
          im.onload = () => resolve(im);
          im.onerror = () => reject(new Error('圖片讀取失敗，格式可能不支援'));
          im.src = url;
        });
      } finally { if (!f.dataUrl) URL.revokeObjectURL(url); }
      const maxSide = 900;
      const sc = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      const cw = Math.max(1, Math.round(img.naturalWidth * sc));
      const ch = Math.max(1, Math.round(img.naturalHeight * sc));
      const canvas = document.createElement('canvas');
      canvas.width = cw; canvas.height = ch;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, cw, ch);
      const pixels = ctx.getImageData(0, 0, cw, ch);
      let aiSpec = null, aiNote = '';
      if (icbAi && icbMode === 'basic') {
        status('本地 AI 逐部件辨識中（不簡化）：' + f.name);
        const ai = await imageCadAiSpec(canvas);
        aiSpec = ai.spec; aiNote = ai.note;
        status(aiNote);
      }
      const r0 = window.ImageCadCore.imageToBlockDxf(
        { width: cw, height: ch, data: pixels.data },
        { detail, targetWidthMm: widthMm, name: blockName, mode: icbMode, aiSpec });
      /* 標準圖層 OUTLINE/STRUCTURE/CIRCLES_MECH/PIPING_DETAIL/ANNOTATION */
      const stdBlock = window.CadCore.remapToStandardLayers(r0.block);
      const r = Object.assign({}, r0, { block: stdBlock,
        dxf: window.ImageCadCore.blockToDxf(stdBlock),
        script: window.ImageCadCore.blockToScript(stdBlock) });
      status('轉換完成，請在存檔視窗選擇存放位置與檔名…');
      /* wang 指示：不要刪除任何檔案。原圖只讀取；存檔永不覆寫
         原圖或任何既有檔案，同名自動改新檔名（noOverwrite）。 */
      let saved = null, savedScript = null;
      const protect = [f.path].filter(Boolean);
      if (icbOutput === 'dwg') {
        const pack = await window.api.cadDxfToDwg(baseName, r.dxf, store.prefs || {});
        if (pack.note) aiNote = (aiNote ? aiNote + '；' : '') + pack.note;
        if (pack.ext === 'dwg' && pack.base64) {
          const dwgBytes = Uint8Array.from(atob(pack.base64), c => c.charCodeAt(0));
          saved = await window.api.saveFile(dwgBytes, baseName + '-圖塊.dwg',
            { noOverwrite: true, protectPaths: protect });
        }
      }
      if (!saved && icbOutput !== 'scr')
        saved = await window.api.saveFile(new TextEncoder().encode(r.dxf), baseName + '-圖塊.dxf',
          { noOverwrite: true, protectPaths: protect });
      if (saved !== null || icbOutput === 'scr') {
        if (icbOutput !== 'dxf')
          savedScript = await window.api.saveFile(new TextEncoder().encode(r.script), baseName + '-圖塊.scr',
            { noOverwrite: true, protectPaths: protect.concat(saved || []) });
      }
      saved = saved || savedScript;
      if (!saved) {
        status('圖片轉圖塊：已取消存檔，檔案尚未儲存');
        await showModal('圖片轉 CAD 圖塊', '<p>已取消存檔，圖塊檔案尚未儲存。</p>');
        return;
      }
      status('已轉出圖塊 ' + r.block.name + '：外形 ' + r.stats.outline + ' 條、細節 ' +
        r.stats.detail + ' 條，' + r.stats.widthMm + '×' + r.stats.heightMm + ' mm → ' + saved);
      const diag = window.CadCore.createDiagnostics();
      diag.add('approx', 'raster-to-shapes', '照片內容已轉為基本形狀',
        '顏色、陰影、材質與照片細節不保留；圖塊是基本形狀示意，不是工程尺寸。',
        { count: (r.block.entities || []).length });
      if (sc < 1)
        diag.add('approx', 'image-downscaled', '原圖已縮小後辨識',
          '原圖長邊超過 900px，辨識前先縮小，小細節可能遺失。');
      if (detail < 95)
        diag.add('approx', 'detail-reduced', '細節量未選最高',
          '細節量設定低於「不簡化」，較小的部件可能被省略。');
      if (aiNote)
        diag.add('info', 'ai-note', '本地 AI 使用情形', aiNote + '。');
      if (icbOutput === 'dwg' && !saved.endsWith('.dwg'))
        diag.add('normalized', 'dwg-fallback-dxf', 'DWG 改存 DXF',
          '沒有可用的 ODA File Converter 封裝 DWG，已誠實改存 DXF，內容相同。ODA 非會員僅供非商業用途，商業使用需其授權。');
      await showModal('圖片轉圖塊完成',
        '<p>圖塊檔案已儲存到：</p><p style="word-break:break-all"><b>' + esc(saved) + '</b></p>' +
        '<p class="hint">圖塊「' + esc(r.block.name) + '」：外形 ' + r.stats.outline + ' 條、細節 ' +
        r.stats.detail + ' 條，尺寸 ' + r.stats.widthMm + '×' + r.stats.heightMm +
        ' mm。在 CAD 開啟 DXF 後可用 INSERT 插入此圖塊；script 檔在 AutoCAD 輸入 SCRIPT 選檔即可畫出。</p>' +
        conversionLossHtml(diag.list(), {
          type: '圖片轉 CAD 圖塊', fileBase: baseName,
          protectPaths: protect.concat([saved, savedScript].filter(Boolean)),
          lines: [
            { label: '來源檔案', value: f.path || f.name },
            { label: '輸出檔案', value: saved },
            { label: 'script 檔案', value: savedScript && savedScript !== saved ? savedScript : '' },
            { label: '圖塊名稱', value: r.block.name },
            { label: '轉換方式', translateValue: true,
              value: icbMode === 'trace' ? '描線細節（輪廓＋內部線）'
                : '本地 AI＋AutoCAD script（不簡化，全部部件）' },
            { label: '細節量', value: detail },
            { label: '外形線條數', value: r.stats.outline },
            { label: '細節線條數', value: r.stats.detail },
            { label: '圖塊尺寸', value: r.stats.widthMm + '×' + r.stats.heightMm + ' mm' },
            { label: '備註', value: aiNote || '', translateValue: true }
          ] }) +
        '<div class="row"><button id="icb-open-folder" type="button">開啟所在資料夾</button></div>',
        '完成', { onShow: () => {
          bindConversionLossActions();
          const b = $('#icb-open-folder');
          if (b) b.onclick = async () => {
            try { await window.api.openFolder(saved); }
            catch (e) { status('開啟資料夾失敗：' + e.message); }
          };
        } });
    } catch (err) {
      status('圖片轉圖塊失敗：' + errText(err));
      await showModal('圖片轉圖塊失敗', '<p>' + esc(errText(err)) + '</p>');
    }
  },
  /* PDF 內圖片右鍵「轉成 CAD 圖塊」：dataUrl 由 ux.js 擷取（既有圖片註解
     或頁面內嵌圖片），沿用同一轉換流程；原 PDF 列入保護不刪不覆寫。 */
  pdfImageToCadBlock: async (dataUrl, pageIdx) => {
    if (!dataUrl) { status('此圖片無法擷取像素，無法轉成 CAD 圖塊'); return; }
    const n = (pageIdx == null ? current : pageIdx) + 1;
    await actions.imageToCadBlock({
      dataUrl,
      name: '第' + n + '頁圖片.png',
      baseName: '第' + n + '頁圖片',
      protectPath: sources[0] ? sources[0].path : null
    });
  },
  exportImages: async () => {
    if (!needDoc()) return;
    const ok = await showModal('匯出頁面圖片',
      '<div class="row"><label>格式</label><select id="ei-fmt"><option value="png"' + (store.prefs.exportFormat === 'jpeg' ? '' : ' selected') + '>PNG</option><option value="jpeg"' + (store.prefs.exportFormat === 'jpeg' ? ' selected' : '') + '>JPG</option></select></div>' +
      '<div class="row"><label>解析度 dpi</label><input id="ei-dpi" type="number" value="' + (store.prefs.exportDpi || 200) + '" min="72" max="400"></div>' +
      '<div class="row"><label>頁面範圍</label><input id="ei-range" type="text" value="1-' + pages.length + '"></div>' +
      '<div class="row"><label>JPG 品質</label><input id="ei-quality" type="number" value="92" min="40" max="100"></div>' +
      '<div class="row"><label>灰階</label><input id="ei-gray" type="checkbox"></div>');
    if (!ok) return;
    const idx = Core2.parsePageRange($('#ei-range').value, pages.length);
    const folder = await window.api.chooseFolder('選擇圖片輸出資料夾');
    if (!folder) return;
    const fmt = $('#ei-fmt').value;
    const dpi = parseInt($('#ei-dpi').value, 10) || 200;
    const files = [];
    showProgress('匯出圖片中…');
    const quality = Math.max(0.4, Math.min(1, (parseInt($('#ei-quality').value, 10) || 92) / 100));
    const gray = $('#ei-gray').checked;
    for (let k = 0; k < idx.length; k++) {
      const { canvas } = await renderPageToCanvas(pages[idx[k]], dpi / 72);
      if (gray && window.V7Core) {
        const cctx = canvas.getContext('2d');
        const img = cctx.getImageData(0, 0, canvas.width, canvas.height);
        const g = window.V7Core.toGray({ data: img.data, w: canvas.width, h: canvas.height });
        for (let i = 0; i < g.gray.length; i++) {
          img.data[i * 4] = g.gray[i]; img.data[i * 4 + 1] = g.gray[i]; img.data[i * 4 + 2] = g.gray[i];
        }
        cctx.putImageData(img, 0, 0);
      }
      files.push({ name: '第' + (idx[k] + 1) + '頁.' + (fmt === 'png' ? 'png' : 'jpg'),
        bytes: dataUrlToBytes(canvas.toDataURL('image/' + fmt, quality)) });
      setProgress((k + 1) / idx.length);
    }
    const saved = await window.api.saveToFolder(folder, files);
    hideProgress();
    status('已匯出 ' + saved.length + ' 張圖片到 ' + folder);
  },
  exportText: async () => {
    if (!needDoc()) return;
    const okMode = await showModal('匯出文字 TXT',
      '<div class="row"><label>模式</label><select id="et-mode"><option value="reading">閱讀順序（段落）</option><option value="layout">保留版面（表格對齊）</option><option value="plain">純文字逐行</option></select></div>' +
      '<div class="row"><label>頁面範圍</label><input id="et-range" type="text" value="1-' + pages.length + '"></div>');
    if (!okMode) return;
    const idx = Core2.parsePageRange($('#et-range').value, pages.length);
    if (!idx.length) return;
    const mode = $('#et-mode').value;
    let texts;
    if (mode === 'plain') texts = await extractAllText(idx);
    else {
      const blocks = await extractAllBlocks(idx);
      texts = blocks.map(b => window.V7Core.blocksToText(b, mode));
    }
    const content = texts.map((t, k) => '----- 第 ' + (idx[k] + 1) + ' 頁 -----\n' + t).join('\n\n');
    const saved = await window.api.saveFile(new TextEncoder().encode(content), defaultSaveName('').replace(/\.pdf$/, '.txt'));
    status(saved ? '文字已匯出：' + saved : '已取消');
  },
  exportDocx: async () => {
    if (!needDoc()) return;
    const sel = await aiConvertRangeModal('匯出 Word（.docx）', '版面分析匯出：標題樣式、條列、表格邊框。複雜欄位版面仍為近似。');
    if (!sel) return;
    status('產生 Word 中…');
    const blocks = await extractAllBlocks(sel.idx);
    let aiNote = '';
    if (sel.useAi) {
      for (let k = 0; k < sel.idx.length; k++) {
        status('AI 辨識版面中（第 ' + (sel.idx[k] + 1) + ' 頁）…');
        const r = await aiConvertVision('doc', pages[sel.idx[k]],
          { fast: sel.fast, allowText: !blocksHaveContent(blocks[k]) });
        if (r.parsed) {
          if (blocksHaveContent(blocks[k])) {
            /* 文字型：程式抽的文字/欄位為準，AI 只補樣式（#238） */
            const m = window.AiConvertCore.mergeAiStylesIntoBlocks(blocks[k], r.parsed);
            blocks[k] = m.blocks;
            aiNote = '（文字型先程式抽，AI 只補樣式' +
              (m.rejected ? '，AI 改字 ' + m.rejected + ' 處未採用' : '') + '）';
          } else {
            const aiBlocks = window.AiConvertCore.structureToBlocks(r.parsed);
            if (aiBlocks.length) { blocks[k] = aiBlocks; aiNote = '（' + r.note + '）'; }
          }
        } else if (!blocksHaveContent(blocks[k])) aiNote = '（' + r.note + '）';
      }
    }
    const emptyIdx = sel.idx.filter((_, k) => !blocksHaveContent(blocks[k]));
    if (emptyIdx.length) {
      /* 無文字層又無視覺結果：先警告，不靜默 OCR 產劣質檔 */
      const useOcr = await ocrFallbackGate(emptyIdx.map(i => i + 1));
      if (!useOcr) {
        status('Word 未匯出：圖片型頁面需啟動視覺模型後再匯出');
        return;
      }
      for (let k = 0; k < sel.idx.length; k++) {
        if (blocksHaveContent(blocks[k])) continue;
        status('此頁沒有文字層，OCR 辨識中（第 ' + (sel.idx[k] + 1) + ' 頁）…');
        try {
          const items = await ocrItemsForExport(pages[sel.idx[k]]);
          if (items.length) {
            blocks[k] = [{ type: 'para', text: OCR_FALLBACK_WARNING,
              style: { bold: true, color: 'B00020', fill: 'FFF3CD', size: 11 } }]
              .concat(window.V7Core.itemsToBlocks(items));
            aiNote = '（OCR 退路，已標警告）';
          }
        } catch (e) { /* 下方統一明說 */ }
      }
    }
    if (!blocks.some(blocksHaveContent)) {
      status('Word 匯出失敗：這份 PDF 沒有文字層，AI/OCR 也辨識不到內容，未產生空檔。請啟動視覺模型後再試。');
      return;
    }
    const pageSizes = sel.idx.map(i => { const vs = pageViewSize(pages[i]);
      return { w: vs.baseW, h: vs.baseH }; });
    const bytes = await window.V7Core.buildDocxLayout(window.JSZip, blocks,
      metadata.title || '文件', { pageSizes });
    const saved = await window.api.saveFile(bytes, defaultSaveName('').replace(/\.pdf$/, '.docx'));
    status(saved ? 'Word 已匯出' + aiNote + '：' + saved : '已取消');
  },
  exportXlsx: async () => {
    if (!needDoc()) return;
    const sel = await aiConvertRangeModal('匯出 Excel（.xlsx）',
      '照 PDF 版面與表格樣式轉出（欄寬列高、合併、框線底色、粗體對齊）；圖片型 PDF 需視覺模型 AI 辨識，無視覺模型會先警告。');
    if (!sel) return;
    status('產生 Excel 中…');
    const sheets = [];
    let aiNote = '', emptyPages = [], ocrApproved = null;
    for (const i of sel.idx) {
      const pg = pages[i];
      const vs = pageViewSize(pg);
      const { items } = await pageText(pg);
      const C = window.AiConvertCore;
      const shapes = await pageShapesForExport(pg);
      let sheet = C ? C.itemsToSheet(items, { pageW: vs.baseW, shapes }) : null;
      if (!sheet || !sheet.plainRows.some(r => r.some(c => c))) sheet = null;
      if (sel.useAi) {
        status('AI 辨識版面中（第 ' + (i + 1) + ' 頁）…');
        const r = await aiConvertVision('sheet', pg,
          { fast: sel.fast, allowText: !sheet });
        if (r.parsed && C) {
          if (sheet) {
            /* 文字型：程式抽的文字/欄位為準，AI 只補樣式（#238） */
            const m = C.mergeAiStylesIntoSheet(sheet, r.parsed);
            sheet = m.sheet;
            aiNote = '（文字型先程式抽，AI 只補樣式' +
              (m.rejected ? '，AI 改字 ' + m.rejected + ' 處未採用' : '') + '）';
          } else {
            const aiSheet = C.structureToSheet(r.parsed);
            if (aiSheet.plainRows.some(row => row.some(c => c))) {
              sheet = aiSheet; aiNote = '（AI 版面辨識）';
            } else aiNote = '（' + r.note + '）';
          }
        } else if (!sheet) aiNote = '（' + r.note + '）';
      }
      if (!sheet) {
        /* 圖片型 PDF 無文字層又無視覺結果：先警告閘門，不靜默
           OCR 產劣質表；使用者明選才 OCR 且標警告（#238） */
        if (ocrApproved === null) ocrApproved = await ocrFallbackGate([i + 1]);
        if (!ocrApproved) {
          status('Excel 未匯出：圖片型頁面需啟動視覺模型後再匯出');
          return;
        }
        try {
          status('本頁無文字層，OCR 辨識中（第 ' + (i + 1) + ' 頁）…');
          const words = await ocrWordsForExport(pg);
          if (words.length && C) {
            sheet = C.itemsToSheet(words, { pageW: vs.baseW });
            const warnCols = Math.max(2, sheet.cols || 2);
            sheet.rows.unshift([C.styledCell(OCR_FALLBACK_WARNING,
              { bold: true, color: 'B00020', fill: 'FFF3CD', wrap: true })]
              .concat(Array.from({ length: warnCols - 1 },
                () => C.styledCell('', { fill: 'FFF3CD' }))));
            sheet.plainRows.unshift([OCR_FALLBACK_WARNING]);
            sheet.rowHeights.unshift(36);
            sheet.merges = sheet.merges.map(m => Object.assign({}, m, { r: m.r + 1 }));
            sheet.merges.unshift({ r: 0, c: 0, rowSpan: 1, colSpan: warnCols });
            aiNote = '（OCR 退路，已標警告）';
          }
        } catch (e) { /* OCR 失敗走下方空頁提示 */ }
      }
      if (!sheet || !sheet.plainRows.some(r => r.some(c => c))) {
        emptyPages.push(i + 1);
        sheet = { rows: [[C ? C.styledCell('（本頁未辨識到文字）', { italic: true, color: '808080' })
                              : '（本頁未辨識到文字）']],
                  colWidths: [60], rowHeights: [22], merges: [] };
      }
      sheets.push({ name: '第' + (i + 1) + '頁', rows: sheet.rows,
        colWidths: sheet.colWidths, rowHeights: sheet.rowHeights,
        merges: sheet.merges, freeze: false });
    }
    if (emptyPages.length === sel.idx.length) {
      await showModal('Excel 匯出',
        '<p>選取的頁面沒有辨識到文字，未產生空白 Excel。</p>' +
        '<p class="hint">這可能是圖片型 PDF：請先在模型管理啟動視覺模型後勾選 AI 辨識，或先執行 OCR 再匯出。</p>');
      status('Excel 未匯出：未辨識到文字');
      return;
    }
    const bytes = await Core2.buildXlsx(window.JSZip, sheets);
    const saved = await window.api.saveFile(bytes, defaultSaveName('').replace(/\.pdf$/, '.xlsx'));
    status(saved ? 'Excel 已匯出' + aiNote + '：' + saved : '已取消');
  },
  exportCsv: async () => {
    if (!needDoc()) return;
    const idx = await rangeModal('匯出 CSV', '依文字位置分欄。');
    if (!idx) return;
    const allRows = [];
    for (const i of idx) {
      const { items } = await pageText(pages[i]);
      Core2.itemsToRows(items).forEach(r => allRows.push(r));
    }
    const csv = '﻿' + Core2.rowsToCsv(allRows);
    const saved = await window.api.saveFile(new TextEncoder().encode(csv), defaultSaveName('').replace(/\.pdf$/, '.csv'));
    status(saved ? 'CSV 已匯出：' + saved : '已取消');
  },
  exportPptx: async () => {
    if (!needDoc()) return;
    const idx = await rangeModal('匯出 PowerPoint（.pptx）', '每頁一張投影片，標題與條列依版面分析。');
    if (!idx) return;
    status('產生 PowerPoint 中…');
    const blocks = await extractAllBlocks(idx);
    const texts = blocks.map(b => {
      const sl = window.V7Core.blocksToSlideLines(b);
      return [sl.title].concat(sl.lines).join('\n');
    });
    const bytes = await Core2.buildPptx(window.JSZip, texts, metadata.title || '文件');
    const saved = await window.api.saveFile(bytes, defaultSaveName('').replace(/\.pdf$/, '.pptx'));
    status(saved ? 'PowerPoint 已匯出：' + saved : '已取消');
  },
  exportHtml: async () => {
    if (!needDoc()) return;
    const idx = await rangeModal('匯出 HTML', '標題、條列、表格依版面分析產生。');
    if (!idx) return;
    const blocks = await extractAllBlocks(idx);
    const html = window.V7Core.pagesBlocksToHtml(blocks, metadata.title || '文件');
    const saved = await window.api.saveFile(new TextEncoder().encode(html), defaultSaveName('').replace(/\.pdf$/, '.html'));
    status(saved ? 'HTML 已匯出：' + saved : '已取消');
  },

  /* 工具 */
  batch: async () => {
    const files = await window.api.openPdf(true);
    if (!files.length) return;
    const ok = await showModal('批次處理（' + files.length + ' 份 PDF）',
      '<div class="row"><label>浮水印文字</label><input id="ba-wm" type="text" placeholder="留空不加"></div>' +
      '<div class="row"><label>加頁碼</label><input id="ba-page" type="checkbox" checked></div>' +
      '<div class="row"><label>旋轉</label><select id="ba-rot"><option value="0">不旋轉</option><option value="90">90°</option><option value="180">180°</option><option value="270">270°</option></select></div>' +
      '<div class="row"><label>最佳化</label><input id="ba-opt" type="checkbox"></div>');
    if (!ok) return;
    const folder = await window.api.chooseFolder('選擇批次輸出資料夾');
    if (!folder) return;
    if (!fontBytes) fontBytes = await window.api.readFont();
    const wmText = $('#ba-wm').value.trim();
    const results = [];
    showProgress('批次處理中…');
    for (let i = 0; i < files.length; i++) {
      try {
        const out = await window.ExportCore.batchTransform({
          PDFLib, fontkit: window.fontkit, fontBytes, bytes: files[i].bytes,
          watermark: wmText ? { text: wmText, size: 54, opacity: 0.18, rotation: 45 } : null,
          headerFooter: $('#ba-page').checked ? { footerCenter: '第 {page} 頁 / 共 {total} 頁', size: 11 } : null,
          rotate: parseInt($('#ba-rot').value, 10) || 0,
          optimize: $('#ba-opt').checked
        });
        await window.api.saveToFolder(folder, [{ name: files[i].name.replace(/\.pdf$/i, '') + '-處理後.pdf', bytes: out }]);
        results.push('✓ ' + files[i].name);
      } catch (err) {
        results.push('✗ ' + files[i].name + '：' + errText(err));
      }
      setProgress((i + 1) / files.length, files[i].name);
    }
    hideProgress();
    await showModal('批次處理結果', '<p>' + results.map(esc).join('<br>') + '</p><p class="hint">輸出資料夾：' + esc(folder) + '</p>');
    status('批次處理完成');
  },
  barcode: async () => {
    if (!needDoc()) return;
    const ok = await showModal('加入條碼/QR Code',
      '<div class="row"><label>格式</label><select id="bc-format">' +
      '<option value="qr">QR Code</option><option value="code128">Code 128</option>' +
      '<option value="ean13">EAN-13</option><option value="ean8">EAN-8</option>' +
      '<option value="upca">UPC-A</option><option value="code39">Code 39</option>' +
      '<option value="itf">ITF (2 of 5)</option></select></div>' +
      '<div class="row"><label>內容</label><input id="bc-text" type="text" placeholder="網址、文字或數字"></div>' +
      '<div class="row"><label>寬度 mm</label><input id="bc-w" type="number" value="40" min="10" max="180"></div>' +
      '<div class="row"><label>高度 mm</label><input id="bc-h" type="number" value="40" min="10" max="180"></div>' +
      '<div class="row"><label><input id="bc-show" type="checkbox" checked> 顯示文字（線性條碼）</label></div>' +
      '<p class="hint">EAN-13/8、UPC-A 輸入少一位數字會自動算檢查碼；Code 128 限 ASCII；Code 39 限大寫英數與 - . $ / + %；ITF 限數字。加入後可拖曳移動、拉角縮放。</p>');
    if (!ok) return;
    const format = $('#bc-format').value;
    const text = $('#bc-text').value.trim();
    if (!text) { status('請輸入條碼內容'); return; }
    let encBc = null;
    try { encBc = await window.Engine.encodeBarcodeAsync(format, text); }
    catch (e) { status('條碼內容不合法：' + e.message); return; }
    const w = Math.max(28, (parseFloat($('#bc-w').value) || 40) * 72 / 25.4);
    const h = Math.max(28, (parseFloat($('#bc-h').value) || 40) * 72 / 25.4);
    const vs = pageViewSize(curPage());
    addAnn({ type: 'barcode', format, text: (encBc && encBc.text) || text,
      modules: encBc && encBc.kind === 'linear' ? encBc.modules : undefined,
      x: Math.max(20, (vs.baseW - w) / 2), y: Math.max(20, (vs.baseH - h) / 2),
      w, h, showText: $('#bc-show').checked });
    setTool('select');
    status('條碼已加入本頁中央，可拖曳移動、拉角縮放（編碼引擎：' + (encBc && encBc.backend === 'rust' ? 'Rust 核心' : 'JS') + '）');
  },
  printNup: async () => {
    if (!needDoc()) return;
    const ok = await showModal('多頁合一（N-up）',
      '<div class="row"><label>排列</label><select id="nup-kind"><option value="2x1">2 合 1（橫式）</option><option value="2x2">4 合 1</option><option value="3x3">9 合 1</option></select></div>');
    if (!ok) return;
    const [cols, rows] = $('#nup-kind').value.split('x').map(Number);
    const bytes = await buildOutput(null);
    const out = await window.ExportCore.imposePdf({ PDFLib, bytes, cols, rows, sheetW: cols >= rows ? 842 : 595, sheetH: cols >= rows ? 595 : 842 });
    const saved = await window.api.savePdf(out, defaultSaveName('-Nup'));
    status(saved ? 'N-up 已儲存：' + saved : '已取消');
  },
  printBooklet: async () => {
    if (!needDoc()) return;
    const bytes = await buildOutput(null);
    const out = await window.ExportCore.imposePdf({ PDFLib, bytes, cols: 2, rows: 1,
      sheetW: 842, sheetH: 595, order: window.ExportCore.bookletOrder(pages.length) });
    const saved = await window.api.savePdf(out, defaultSaveName('-小冊子'));
    status(saved ? '小冊子拼版已儲存（雙面列印短邊翻頁後對折）：' + saved : '已取消');
  },
  printPoster: async () => {
    if (!needDoc()) return;
    const ok = await showModal('海報分割',
      '<div class="row"><label>分割</label><select id="poster-kind"><option value="2x2">2×2（4 張拼一張）</option><option value="3x3">3×3（9 張）</option></select></div>' +
      '<p class="hint">把目前頁放大分割成多張 A4，列印後拼接。</p>');
    if (!ok) return;
    const [cols, rows] = $('#poster-kind').value.split('x').map(Number);
    const { canvas } = await renderPageToCanvas(curPage(), 300 / 72);
    const folder = await window.api.chooseFolder('選擇海報圖片輸出資料夾');
    if (!folder) return;
    const files = [];
    const tw = Math.floor(canvas.width / cols), th = Math.floor(canvas.height / rows);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const tile = document.createElement('canvas');
      tile.width = tw; tile.height = th;
      tile.getContext('2d').drawImage(canvas, c * tw, r * th, tw, th, 0, 0, tw, th);
      files.push({ name: '海報-列' + (r + 1) + '-行' + (c + 1) + '.png', bytes: dataUrlToBytes(tile.toDataURL('image/png')) });
    }
    const saved = await window.api.saveToFolder(folder, files);
    status('海報已分割成 ' + saved.length + ' 張圖片');
  },
  jsConsole: async () => {
    if (store.prefs && store.prefs.jsEnabled === false) {
      status('文件 JavaScript 已在偏好設定停用'); return;
    }
    const ok = await showModal('JavaScript 主控台（受限子集）',
      '<p class="hint">可用物件：doc.numPages、doc.page、doc.title、app.alert(msg)、console.log。無法存取檔案系統。</p>' +
      '<textarea id="js-code" rows="6">console.log("頁數：" + doc.numPages);</textarea>' +
      '<div id="js-out" class="hint"></div>', '執行');
    if (!ok) return;
    const docApi = { numPages: pages.length, page: current + 1, title: metadata.title };
    try {
      const logsAll = window.V8Core.evalDocScript($('#js-code').value, docApi);
      const logCap = Math.max(1, (store.prefs && store.prefs.jsConsoleLimit) || 200);
      const logs = logsAll.slice(0, logCap)
        .concat(logsAll.length > logCap ? ['…（輸出超過上限 ' + logCap + ' 行，已截斷）'] : []);
      await showModal('執行結果', '<p>' + esc(logs.join('\n') || '（無輸出）') + '</p>');
    } catch (err) {
      await showModal('執行錯誤', '<p>' + esc(errText(err)) + '</p>');
    }
  },
  calculator: async () => {
    const ok = await showModal('計算機',
      '<div class="row"><label>算式</label><input id="calc-expr" type="text" placeholder="如 (1200+350)*1.05"></div>' +
      '<div id="calc-out" style="font-size:18px"></div>', '計算');
    if (!ok) return;
    const expr = $('#calc-expr').value;
    if (!/^[0-9+\-*/().\s%]+$/.test(expr)) { status('算式只能包含數字和 + - * / ( )'); return; }
    try {
      const val = window.V8Core.evalArithmetic(expr);
      await showModal('計算結果', '<p style="font-size:20px">' + esc(expr) + ' = ' + esc(String(val)) + '</p>');
    } catch (err) { status('計算錯誤：' + errText(err)); }
  },
  prefs: async () => {
    disarmDrawingTool();
    const ok = await showModal('偏好設定',
      '<div class="row"><label>您的姓名</label><input id="pref-author" type="text" value="' + escapeAttr(store.prefs.author || '') + '" placeholder="用於圖章 {姓名} 與註解作者"></div>' +
      '<div class="row"><label>深色模式</label><input id="pref-dark" type="checkbox" ' + (store.prefs.dark ? 'checked' : '') + '></div>');
    if (!ok) return;
    store.prefs.author = $('#pref-author').value.trim();
    store.prefs.dark = $('#pref-dark').checked;
    document.body.classList.toggle('dark', store.prefs.dark);
    syncThemeButtons();
    await window.api.storeSet({ prefs: store.prefs });
    status('偏好設定已儲存');
  },
  about: async () => {
    /* wang 2026-12-28：關於框加上 GitHub repo 網址（#335）。
       點選走既有 openExternal 用系統瀏覽器開啟，不在 WebView 內導航。 */
    const repoUrl = 'https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor';
    await showModal('關於 PWD-Editor v12.10.47',
      '<p>PWD-Editor（PingtungWanDan PDF Editor），原創開發的離線 PDF 編輯器，繁體中文介面。</p>' +
      (window.__APP_RUNTIME__ === 'electron'
        ? '<p class="hint">目前執行的是 Electron 開發/測試備援版（未對外發版）；正式版為 Tauri 版，請從 GitHub Releases 下載。</p>' : '') +
      '<p>GitHub 專案網址：<a href="#" id="about-repo-link" class="about-repo-link">' + repoUrl + '</a></p>' +
      '<p class="hint">完整功能對照表請看 ZIP 裡的「功能對照表.txt」，逐項標示已完成／部分完成／未完成。' +
      'OCR 使用開源 Tesseract（繁中+英文），準確率可能低於商業引擎。AI 助理依需求不做。</p>',
      null, {
        onShow: () => {
          const link = document.getElementById('about-repo-link');
          if (!link) return;
          link.addEventListener('click', async (ev) => {
            ev.preventDefault();
            try { await window.api.openExternal(repoUrl); }
            catch (e) { status('無法自動開啟連結，請手動開啟：' + repoUrl); }
          });
        }
      });
  }
});

/* ---------- UI 綁定 ---------- */
function showSide(name) {
  if (['ai', 'search', 'outline'].includes(name)) disarmDrawingTool();
  $$('#side-tabs button, #side-tabs2 button').forEach(b => b.classList.toggle('active', b.dataset.side === name));
  /* AI 結果面板在右側獨立停靠（預覽圖）：開啟時左側縮圖等窗格保持顯示 */
  if (name === 'ai') {
    const dock = $('#ai-dock'); if (dock) dock.hidden = false;
    $$('.side-pane').forEach(p => { if (p.id === 'side-ai') p.classList.add('active'); });
  } else {
    $$('.side-pane').forEach(p => { if (p.id !== 'side-ai') p.classList.toggle('active', p.id === 'side-' + name); });
  }
  if (name === 'annots') buildAnnotList();
  if (name === 'attach' || name === 'layers') buildAttachPanel();
}
function bindUI() {
  $$('.tab').forEach(tab => tab.addEventListener('click', () => {
    $$('.tab').forEach(t => t.classList.toggle('active', t === tab));
    $$('.panel').forEach(p => p.classList.toggle('active', p.dataset.panel === tab.dataset.tab));
  }));
  $$('#side-tabs button, #side-tabs2 button').forEach(b => b.addEventListener('click', () => showSide(b.dataset.side)));
  $$('.tool').forEach(b => b.addEventListener('click', () => {
    setTool(b.dataset.tool);
    /* #149 標註框按鈕：跳格狀樣式預覽，點選樣式後即以該樣式標註；
       直接關閉樣式庫則保留標註工具（原行為）。 */
    if (b.id === 'btn-callout') calloutStylesFlow();
  }));
  /* v12 形狀樣式：粗細/填滿透明度滑桿與數值互相同步，填滿關閉時停用填滿色/透明度 */
  const syncStylePair = (rangeSel, numSel) => {
    const r = $(rangeSel), n = $(numSel);
    if (!r || !n) return;
    r.addEventListener('input', () => { n.value = r.value; });
    n.addEventListener('input', () => { r.value = n.value; });
  };
  syncStylePair('#opt-linewidth-range', '#opt-linewidth');
  syncStylePair('#opt-fill-opacity', '#opt-fill-opacity-num');
  const syncFillEnabled = () => {
    const on = $('#opt-fill-on') && $('#opt-fill-on').checked;
    ['#opt-fill-color', '#opt-fill-opacity', '#opt-fill-opacity-num'].forEach(sel => {
      const el = $(sel); if (el) el.disabled = !on;
    });
  };
  if ($('#opt-fill-on')) $('#opt-fill-on').addEventListener('change', syncFillEnabled);
  syncFillEnabled();
  setTool(tool); // 啟動預設工具擇一高亮，狀態列一致
  bindAltOverlay(); // 雙頁右頁/分割區直接編輯
  document.addEventListener('click', e => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const fn = actions[btn.dataset.act];
    if (fn) Promise.resolve(fn()).catch(err => { console.error(err); status('發生錯誤：' + errText(err)); });
  });
  $('#page-input').addEventListener('change', e => goPage(parseInt(e.target.value, 10) - 1));
  $('#search-input').addEventListener('keydown', e => { if (e.key === 'Enter') doSearch(); });
  $('#btn-replace-one').addEventListener('click', () => replaceMatches(false));
  $('#btn-replace-all').addEventListener('click', () => replaceMatches(true));
  $('#btn-annots-txt').addEventListener('click', async () => {
    const saved = await window.api.saveFile(new TextEncoder().encode(annotListText()), '註解清單.txt');
    status(saved ? '已匯出：' + saved : '已取消');
  });
  $('#btn-ocr-copy').addEventListener('click', async () => {
    clearPageClipboard();
    await window.api.clipboardText($('#ocr-text').value);
    status('OCR 文字已複製');
  });
  const ocrCorrectBtn = $('#btn-ocr-correct');
  if (ocrCorrectBtn) ocrCorrectBtn.addEventListener('click', async () => {
    const pg = pages[current];
    const words = (pg && pg.ocrMeta && pg.ocrMeta.words) || [];
    const low = window.V7Core ? window.V7Core.lowConfidenceWords(words).slice(0, 30) : [];
    if (!low.length) { status('本頁沒有低信心 OCR 字（或尚未 OCR）'); return; }
    const ok = await showModal('OCR 校正（低信心字）',
      '<p class="hint">每行「原字=修正」，信心值越低越可能辨識錯誤。</p>' +
      '<textarea id="ocr-fix" rows="12">' +
      esc(low.map(w => w.text + '=' + w.text + '  # 信心 ' + Math.round(w.confidence)).join('\n')) + '</textarea>');
    if (!ok) return;
    const corrections = {};
    $('#ocr-fix').value.split('\n').forEach(line => {
      const clean = line.replace(/\s*#.*$/, '');
      const eq = clean.indexOf('=');
      if (eq > 0) { const a = clean.slice(0, eq).trim(), b = clean.slice(eq + 1).trim(); if (a && a !== b) corrections[a] = b; }
    });
    if (!Object.keys(corrections).length) { status('沒有要套用的修正'); return; }
    pushHistory();
    extras.ocrText[current] = window.V7Core.applyOcrCorrections(extras.ocrText[current] || '', corrections);
    if (pg.ocrWords) pg.ocrWords.forEach(w => { if (corrections[w.text]) w.text = corrections[w.text]; });
    $('#ocr-text').value = extras.ocrText[current];
    status('已套用 ' + Object.keys(corrections).length + ' 處 OCR 校正，另存後文字層更新');
  });
  $('#btn-compare-visual').addEventListener('click', () => openVisualDiffModal(current));
  $('#btn-compare-export').addEventListener('click', async () => {
    if (!compareBoundToActive()) clearCompareState();
    if (!compareResults.length) { status('尚無比對結果'); return; }
    const report = Core2.diffReportText(compareResults, docs[activeDoc].name, compareName);
    const saved = await window.api.saveFile(new TextEncoder().encode(report), '文件比對報告.txt');
    status(saved ? '比對報告已匯出：' + saved : '已取消');
  });
  $('#btn-add-attach').addEventListener('click', async () => {
    if (!needDoc()) return;
    const files = await window.api.openFiles({ title: '選擇附件檔案', multi: true });
    if (!files.length) return;
    const warnMB = (store.prefs && store.prefs.attachWarnSize) || 0;
    const big = warnMB > 0 ? files.filter(f => (f.bytes ? f.bytes.length : 0) > warnMB * 1024 * 1024) : [];
    if (big.length) {
      const okBig = await showModal('附件過大警告',
        '<p>' + big.map(f => esc(f.name) + '（' + (f.bytes.length / 1048576).toFixed(1) + ' MB）').join('<br>') +
        '</p><p>超過偏好設定警告門檻 ' + warnMB + ' MB，仍要嵌入嗎？</p>');
      if (!okBig) return;
    }
    pushHistory();
    files.forEach(f => extras.attachments.push({ name: f.name, bytes: f.bytes }));
    buildAttachPanel();
    status('附件已加入，另存時嵌入 PDF');
  });
  $('#recent-select').addEventListener('change', async e => {
    const r = (store.recent || [])[parseInt(e.target.value, 10)];
    if (!r) return;
    const f = await window.api.readFilePath(r.path);
    if (f) openDocument(f.name, f.bytes, f.path, true);
    else status('找不到檔案：' + r.path);
    e.target.value = '';
  });
  $('#progress-cancel').addEventListener('click', () => { progressCancelled = true; });
  if (window.api.onOcrProgress) {
    window.api.onOcrProgress(p => {
      const fill = $('#progress-fill');
      if (!$('#progress-back').hidden && fill) {
        const base = parseFloat(fill.style.width) || 0;
        void base;
        $('#progress-msg').textContent = '辨識中 ' + Math.round(p * 100) + '%';
      }
    });
  }

  document.addEventListener('keydown', e => {
    const tag = (e.target.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select';
    if ((e.ctrlKey || e.metaKey) && !typing) {
      const k = e.key.toLowerCase();
      if (k === 'o') { e.preventDefault(); openFlow(false); }
      else if (k === 's') { e.preventDefault(); if (e.shiftKey) actions.saveAs(); else actions.save(); }
      else if (k === 'f') { e.preventDefault(); showSide('search'); $('#search-input').focus(); }
      else if (k === 't' && e.shiftKey) { e.preventDefault(); actions.cropSplit('crop'); }
      else if (k === 'z') { e.preventDefault(); undo(); }
      else if (k === 'y') { e.preventDefault(); redo(); }
      else if (k === 'c' && selection) { e.preventDefault(); actions.copySel(); }
      else if (k === 'c' && selectedAnn() && selectedAnn().dataUrl) {
        e.preventDefault(); copySelectedImage();
      }
      else if (k === 'a' && pages.length && ['select', 'textsel', 'highlight', 'underline', 'strikethrough'].includes(tool)) {
        e.preventDefault(); selectAllText();
      }
      return;
    }
    if (typing) return;
    if (e.key === 'Enter' && polyPoints) { e.preventDefault(); finishPoly(); }
    else if (e.key === 'PageDown') { e.preventDefault(); goPage(current + 1); }
    else if (e.key === 'PageUp') { e.preventDefault(); goPage(current - 1); }
    else if (e.key === '+' || e.key === '=') setScale(scale * 1.2);
    else if (e.key === '-') setScale(scale / 1.2);
    else if (e.key === 'Delete' || e.key === 'Backspace') deleteSelected();
    else if (e.key === 'Escape') {
      pendingPlace = null; selectedId = null; multiSel.clear(); setVectorSelection([]);
      cancelPoly();
      clearTextSelection();
      drawOverlay(); updateProps();
    }
  });

  /* 拖曳檔案到視窗開啟：Electron 走 HTML5 drop；Tauri（Windows 版）
     原生拖放會攔截、HTML5 收不到檔案，改聽 Tauri drag-drop 事件拿
     路徑再讀檔（保留原路徑，存檔/最近檔案正確）。 */
  async function openDroppedFiles(files) {
    const pdfs = files.filter(f => /\.pdf$/i.test(f.name));
    const imgs = files.filter(f => /\.(png|jpe?g)$/i.test(f.name));
    if (pdfs.length) {
      for (const f of pdfs) await openDocument(f.name, f.bytes, f.path || null, docs.length > 0);
    } else if (imgs.length) {
      await createFromImagesFrom(imgs.map(f => ({ name: f.name, bytes: f.bytes })));
    } else if (files.length) {
      status('拖放開啟只支援 PDF 與 PNG/JPG 圖片');
    }
  }
  document.addEventListener('dragover', e => {
    if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) {
      e.preventDefault(); document.body.classList.add('dragover');
    }
  });
  document.addEventListener('dragleave', e => {
    if (!e.relatedTarget) document.body.classList.remove('dragover');
  });
  document.addEventListener('drop', async e => {
    e.preventDefault();
    document.body.classList.remove('dragover');
    const files = [];
    for (const f of Array.from(e.dataTransfer.files || [])) {
      files.push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()), path: f.path || null });
    }
    await openDroppedFiles(files);
  });
  if (window.__TAURI__ && window.__TAURI__.event && window.__TAURI__.event.listen) {
    const listen = window.__TAURI__.event.listen;
    listen('tauri://drag-enter', () => document.body.classList.add('dragover'));
    listen('tauri://drag-over', () => document.body.classList.add('dragover'));
    listen('tauri://drag-leave', () => document.body.classList.remove('dragover'));
    listen('tauri://drag-drop', async ev => {
      document.body.classList.remove('dragover');
      const paths = (ev && ev.payload && ev.payload.paths) || [];
      const files = [];
      for (const p of paths) {
        try { const f = await window.api.readFilePath(p); if (f) files.push(f); }
        catch (err) { status('拖放開啟失敗：' + p); }
      }
      await openDroppedFiles(files);
    });
  }
  // 連結點擊（選取工具點連結框開啟）
  $('#overlay').addEventListener('click', e => {
    if ((tool !== 'select' && tool !== 'editannot') || !pages.length) return;
    const [vx, vy] = overlayPos(e);
    const [px, py] = viewToPdf(vx, vy);
    const hit = hitTest(px, py);
    if (hit && hit.type === 'link' && e.ctrlKey) {
      if (hit.url) window.api.openExternal(hit.url);
      else if (hit.targetPage != null) goPage(hit.targetPage);
    }
  });
}

/* ---------- 初始化 ---------- */
async function init() {
  bindDocTabNew();
  bindUI();
  bindOverlay();
  try {
    store = Object.assign(store, await window.api.storeGet());
    store.stamps = store.stamps || [];
    store.recent = store.recent || [];
    store.prefs = store.prefs || { author: '', dark: false };
    store.dict = store.dict || [];
  } catch (e) { /* ignore */ }
  if (store.prefs.dark) document.body.classList.add('dark');
  syncThemeButtons();
  syncToolHighlight(tool);
  refreshStampOptions();
  renderRecent();
  status('請開啟一份 PDF，或把 PDF 拖進視窗');
  // v3：命令列 --open / 檔案關聯傳入的檔案
  try {
    const pending = window.api.pendingOpen ? await window.api.pendingOpen() : null;
    if (pending) {
      await openDocument(pending.name, pending.bytes, pending.path, false);
      if (pending.page > 1) goPage(pending.page - 1);
    }
  } catch (e) { /* ignore */ }
}
/* v3 橋接：app3.js 透過此介面存取文件狀態與既有功能 */
window.AppBridge = {
  get pages() { return pages; }, get sources() { return sources; },
  get current() { return current; }, get extras() { return extras; },
  get metadata() { return metadata; }, get formValues() { return formValues; },
  get store() { return store; }, get scale() { return scale; },
  get docs() { return docs; }, get activeDoc() { return activeDoc; },
  get activeDocId() { const d = docs[activeDoc];
    if (!d) return null; if (!d._docId) d._docId = 'doc-' + (uid++); return d._docId; },
  get activeDocName() { return docs[activeDoc] ? docs[activeDoc].name : ''; },
  status, showModal, needDoc, goPage, setScale, buildOutput, saveAs, fitWidth, fitPage,
  openDocument, pushHistory, buildAnnotList, buildFormPanel, renderPage,
  drawOverlay, esc, escapeAttr, defaultSaveName, renderFormLayer,
  getFontBytes: async () => { if (!fontBytes) fontBytes = await window.api.readFont(); return fontBytes; },
  addAnn, setTool, disarmDrawingTool, syncThemeButtons, syncStampLabel, refreshAll, buildThumbs, refreshThumb, renderOutline, closeDoc, showWelcome,
  setCurrent: (i) => { current = i; },
  get tool() { return tool; },
  get selectedId() { return selectedId; },
  get selectedVector() { return selectedVector; },
  set selectedVector(v) { setVectorSelection(v ? [v] : []); },
  get selectedVectors() { return vectorSelectionList(); },
  vectorEditOf, vectorBBox, applyVectorEdit, pickVectorAt, pickVectorNear, selectVector, vectorDragHit, vectorHandles, vectorDisplayPoint, translateAnn, editedVectorShape, editedShapeHitDistance,
  marqueeSelectObjects, marqueeDraftAnn, loadVectorShapes, hitTestPage, annBBox,
  moveSelectionGroup, vectorDragHitItem,
  setMarqueeDraft: (rect) => { draftAnn = rect ? marqueeDraftAnn(rect) : null; drawOverlay(); },
  set selectedId(v) { selectedId = v; },
  get multiSel() { return multiSel; },
  get undoStack() { return undoStack; },
  get actions() { return actions; },
  deleteSelected, updateProps, applyArrowStyle: (v) => setArrowStyle(v),
  pageText, ocrItemsForExport, pdfToView, viewToPdf, getTextLines, buildTextLines, clearTextSelection, selectAllText,
  caretFromPoint, selectionFromCarets, selectionAcrossPages, setTextSelection,
  get selection() { return selection; },
  get curDims() { return curDims; },
  newId: () => uid++,
  saveDocState, switchDoc, renderDocTabs, copyPagesToDoc, copyPagesToClipboard, pastePagesFromClipboard,
  get pageClipboardCount() { return pageClipboard ? pageClipboard.items.length : 0; }, buildThumbs, buildFormPanel, buildAttachPanel,
  updateProps, showSide, renderPageToCanvas, pageViewSize, loadImage,
  get selectedBookmark() { return selectedBookmark; },
  set selectedBookmark(v) { selectedBookmark = v; },
  get selectedBookmarks() { return [...selectedBookmarks]; },
  setScaleValue: (v) => { scale = v; fitMode = null; },
  setFitMode: (v) => { fitMode = v; },
  get fitMode() { return fitMode; },
  restoreView, fitW: fitWidth, fitP: fitPage,
  setExtrasBookmarks: (bms) => { extras.bookmarks = bms; },
  setSources: (list) => { sources = list; },
  loadSource, markDirty, markClean, docIsDirty, hasUnsavedDocs, showProgress, setProgress, hideProgress,
  get docDirty() { return docDirty; },
  get viewMode() { return viewMode; },
  setViewMode, syncViewModeButtons, secondPageIndex,
  // #82 連續模式狀態：進入即記 scroll（不再記 single），離開由呼叫端指定目標模式
  enterScrollModeState: (columns) => { viewMode = columns === 2 ? 'two-scroll' : 'scroll'; viewModeGen++;
    const pane = $('#split-pane');
    if (pane) { pane.hidden = true; const d = $('#split-divider'); if (d) d.hidden = true; }
    const h2 = $('#page-holder2'); if (h2) $('#viewer').appendChild(h2);
    applySplitLayout(); syncViewModeButtons(); },
  leaveScrollModeState: (nextMode) => {
    if (['single', 'two', 'scroll', 'two-scroll', 'split'].includes(nextMode)) { viewMode = nextMode; viewModeGen++; }
    syncViewModeButtons(); },
  get viewModeGen() { return viewModeGen; },
  get splitPage() { return splitPage; },
  get splitContinuous() { return splitContinuous; }, setSplitContinuous,
  get coverAlone() { return coverAlone; },
  opts, addAnnToPage: (ann, i) => addAnn(ann, i),
  addAnnNoHistory: (ann, i) => addAnn(ann, i, { noHistory: true }),
  snapshotState: () => snapshot(), restoreState: (j) => restore(j),
  altCreateAnn, altClickAnn, drawAnnsToCanvas, drawAltOverlay, viewToPdfAlt, hitTestPage, hitCalloutBox, smartEditObjectAt,
  handlePolyClick, polyDraftAnn, finishPoly,
  get polyPoints() { return polyPoints; },
  get calloutStyleName() { return calloutStyleName; },
  editTextAt, inlineEditAt, inlineNewText, inlineCoverAt, inlineEditAnn, pdfToViewAlt, createFieldFlow, textModal, stampText, annBBox, translateAnn,
  annAnchor, moveAnnsToPage, annDropTarget, viewToPdfAlt,
  get pendingPlace() { return pendingPlace; },
  get splitOrient() { return splitOrient; },
  get coverAlone() { return coverAlone; }
};
init();
