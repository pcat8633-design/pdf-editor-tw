/* 頁首頁尾與頁碼介面層（重新設計）：
   功能表「頁首頁尾」「頁碼」各有下拉（加入…／全部移除…／管理…），
   加入對話框含六格插入代碼、邊距、字型、頁面範圍/子集、設定範本與
   即時預覽實際頁面；管理視窗維護範本（localStorage 持久化）。
   純邏輯在 src/header-footer-core.js，寫入/移除標記在 export-core.js。
   套用後先記在 extras 並即時預覽，存檔時寫入 PDF（帶標記）；
   全部移除會真的把已寫入的標記段落自目前文件移除（Ctrl+Z 可復原）。 */
const B = window.AppBridge;
const HF = window.HeaderFooterCore;
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
const esc = (s) => B.esc(s);
const escapeAttr = (s) => B.escapeAttr(s);

const SLOT_LABELS = {
  headerLeft: '左對齊頁首', headerCenter: '置中頁首', headerRight: '右對齊頁首',
  footerLeft: '左對齊頁尾', footerCenter: '置中頁尾', footerRight: '右對齊頁尾'
};
const RANGE_MODES = [
  ['all', '全部'], ['current', '目前頁'], ['selected', '選取頁'], ['custom', '自訂']
];
const SUBSETS = [['all', '全部'], ['odd', '奇數頁'], ['even', '偶數頁']];

function kindLabel(kind) { return kind === 'pageNumber' ? '頁碼' : '頁首頁尾'; }
function slotOf(kind) { return kind === 'pageNumber' ? 'pageNumber' : 'headerFooter'; }
function docFileName() {
  const src = B.sources && B.sources[0];
  return (src && src.name) || B.activeDocName || '';
}
function docTitle() { return (B.metadata && B.metadata.title) || ''; }
function selectedPages1() {
  const sel = window.__thumbSel;
  if (sel && sel.size) return Array.from(sel).map(i => i + 1).sort((a, b) => a - b);
  return [B.current + 1];
}
function templatesOf(kind) {
  return HF.loadTemplates().filter(t => t.settings.kind === kind);
}
function persistTemplates(all) { HF.saveTemplates(null, all); }

/* 目前文件已套用的設定（extras 形狀）→ 對話框設定形狀 */
function currentSettings(kind) {
  const ex = B.extras[slotOf(kind)];
  if (ex) return HF.normalizeSettings(Object.assign({}, ex,
    { range: ex.rangeSpec || ex.range }), kind);
  const s = HF.normalizeSettings({}, kind);
  if (kind === 'headerFooter') s.footerCenter = '第 &P 頁 / 共 &N 頁';
  return s;
}

/* ---------- 共用小元件 HTML ---------- */
function segHtml(id, options, value) {
  return '<span class="hf-seg" id="' + id + '">' + options.map(([v, label]) =>
    '<button type="button" data-val="' + v + '"' +
    (v === value ? ' class="active"' : '') + '>' + label + '</button>').join('') + '</span>';
}
function segValue(id) {
  const b = $('#' + id + ' button.active');
  return b ? b.dataset.val : 'all';
}
function segSet(id, value) {
  $$('#' + id + ' button').forEach(b =>
    b.classList.toggle('active', b.dataset.val === value));
}
function fontPanelHtml(s) {
  const fonts = window.V8Core ? window.V8Core.fontOptions() : [['jhenghei', '微軟正黑體']];
  return '<div class="hf-font-panel" id="hf-font-panel" hidden>' +
    '<label>字型</label><select id="hf-font-family">' +
    fonts.map(([id, label]) => '<option value="' + id + '"' +
      (id === s.fontFamily ? ' selected' : '') + '>' + esc(label) + '</option>').join('') +
    '</select>' +
    '<label>大小</label><input id="hf-font-size" type="number" min="6" max="72" value="' + s.size + '">' +
    '<label>顏色</label><input id="hf-font-color" type="color" value="' + s.color + '">' +
    '<label class="hf-check"><input id="hf-font-bold" type="checkbox"' + (s.bold ? ' checked' : '') + '>粗體</label>' +
    '<label class="hf-check"><input id="hf-font-italic" type="checkbox"' + (s.italic ? ' checked' : '') + '>斜體</label>' +
    '<span class="hint">存檔時以程式內建繁中字型嵌入，字形可能與所選字型略有不同。</span></div>';
}
function rangeHtml(s) {
  return '<div class="hf-row"><span class="hf-label">頁面範圍</span>' +
    segHtml('hf-range-mode', RANGE_MODES, s.range.mode) +
    '<input id="hf-range-custom" type="text" placeholder="2-4,7" value="' +
    escapeAttr(s.range.custom) + '"' + (s.range.mode === 'custom' ? '' : ' hidden') + '>' +
    '<span class="hf-label">子集</span>' + segHtml('hf-subset', SUBSETS, s.range.subset) +
    '</div>';
}
function templateRowHtml(kind) {
  const list = templatesOf(kind);
  return '<div class="hf-row"><span class="hf-label">設定範本</span>' +
    '<select id="hf-template"><option value="">&lt;自訂&gt;</option>' +
    list.map(t => '<option value="' + escapeAttr(t.name) + '">' +
      esc(t.name) + '</option>').join('') + '</select>' +
    '<button type="button" id="hf-template-save">儲存範本</button>' +
    '<span id="hf-template-name-row" hidden>' +
    '<input id="hf-template-name" type="text" placeholder="範本名稱">' +
    '<button type="button" id="hf-template-save-ok">確認儲存</button></span></div>';
}
function previewHtml(kind) {
  return '<div class="hf-preview-box"><div class="hf-preview-head">' +
    '<span>預覽</span><span class="hint">邊距虛線即時顯示</span>' +
    '<span class="hf-preview-nav"><button type="button" id="hf-prev">◀ 上一頁</button>' +
    '<span id="hf-preview-page"></span>' +
    '<button type="button" id="hf-next">下一頁 ▶</button></span></div>' +
    '<canvas id="hf-preview" data-hf-kind="' + kind + '"></canvas>' +
    '<div class="hint" id="hf-preview-note"></div></div>';
}

/* ---------- 預覽繪製（實際頁面 + 邊距虛線 + 展開後文字） ---------- */
function makePreview(kind, readSettings) {
  let previewIdx = B.current;
  const cache = new Map();
  async function draw() {
    const canvas = $('#hf-preview');
    if (!canvas || !B.pages.length || canvas.dataset.hfKind !== kind) return;
    previewIdx = Math.max(0, Math.min(B.pages.length - 1, previewIdx));
    const s = readSettings();
    const pages1 = HF.resolvePages(s.range, B.pages.length, B.current + 1, selectedPages1());
    const inRange = pages1.includes(previewIdx + 1);
    $('#hf-preview-page').textContent = (previewIdx + 1) + ' / ' + B.pages.length;
    $('#hf-preview-note').textContent = inRange ? '' : '此頁不在套用範圍，文字不會出現在這一頁。';
    let bmp = cache.get(previewIdx);
    if (!bmp) {
      try { bmp = await B.renderPageToCanvas(B.pages[previewIdx], 1.4); }
      catch (e) { bmp = null; }
      if (bmp) cache.set(previewIdx, bmp);
      if (!canvas.isConnected || $('#hf-preview') !== canvas) return;
    }
    const vs = B.pageViewSize(B.pages[previewIdx]);
    const maxW = 560, maxH = 290; /* Bates 列+縮小提示加入後，預覽讓位避免範本列被擠出 */
    const k = Math.min(maxW / vs.w, maxH / vs.h);
    canvas.width = Math.round(vs.w * k);
    canvas.height = Math.round(vs.h * k);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (bmp) ctx.drawImage(bmp.canvas, 0, 0, canvas.width, canvas.height);
    const ml = HF.mmToPt(s.marginsMm.left) * k, mr = HF.mmToPt(s.marginsMm.right) * k;
    const mt = HF.mmToPt(s.marginsMm.top) * k, mb = HF.mmToPt(s.marginsMm.bottom) * k;
    ctx.save();
    ctx.strokeStyle = '#2f6fed'; ctx.setLineDash([5, 4]); ctx.lineWidth = 1;
    ctx.strokeRect(ml, mt, canvas.width - ml - mr, canvas.height - mt - mb);
    ctx.restore();
    const exportShape = HF.toExport(s, { total: B.pages.length,
      current: B.current + 1, selected: selectedPages1() });
    ctx.save();
    ctx.globalAlpha = inRange ? 1 : 0.35;
    ctx.fillStyle = s.color;
    ctx.font = (s.italic ? 'italic ' : '') + (s.bold ? 'bold ' : '') +
      Math.max(8, s.size * k) + 'px ' +
      (window.V8Core ? window.V8Core.fontCss(s.fontFamily) : 'sans-serif');
    const put = (tpl, y, align) => {
      if (!tpl) return;
      const text = HF.expandTemplate(tpl, {
        page: previewIdx + 1, total: B.pages.length,
        displayPage: HF.displayPage(exportShape, previewIdx + 1),
        fileName: docFileName(), title: docTitle() });
      if (!text) return;
      ctx.textAlign = align; ctx.textBaseline = 'alphabetic';
      ctx.fillText(text, align === 'left' ? ml
        : align === 'right' ? canvas.width - mr : canvas.width / 2, y);
    };
    const hy = mt + s.size * k;
    put(s.headerLeft, hy, 'left'); put(s.headerCenter, hy, 'center');
    put(s.headerRight, hy, 'right');
    const fy = canvas.height - mb;
    put(s.footerLeft, fy, 'left'); put(s.footerCenter, fy, 'center');
    put(s.footerRight, fy, 'right');
    if (s.batesPrefix) {
      ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic';
      ctx.fillText(HF.batesText(s, previewIdx + 1),
        canvas.width - mr, fy - s.size * k - 6 * k);
    }
    ctx.restore();
  }
  return {
    draw,
    bind() {
      $('#hf-prev').onclick = () => { previewIdx--; draw(); };
      $('#hf-next').onclick = () => { previewIdx++; draw(); };
    }
  };
}

/* ---------- 加入對話框（頁首頁尾 / 頁碼共用骨架） ---------- */
async function addDialog(kind, opts) {
  opts = opts || {};
  if (!opts.templateMode && !B.needDoc()) return;
  const init = opts.settings
    ? HF.normalizeSettings(opts.settings, kind) : currentSettings(kind);
  const isPn = kind === 'pageNumber';
  let body = '';
  if (opts.templateMode) {
    body += '<div class="hf-row"><span class="hf-label">範本名稱</span>' +
      '<input id="hf-tpl-name" type="text" value="' +
      escapeAttr(opts.templateName || '') + '"></div>';
  }
  if (!isPn) {
    body += '<div class="hf-grid">' + HF.SLOTS.map(slot =>
      '<div class="hf-cell"><div class="hf-cell-head"><span>' + SLOT_LABELS[slot] +
      '</span><select class="hf-insert" data-slot="' + slot + '">' +
      '<option value="">插入</option>' +
      HF.CODES.map(c => '<option value="' + c.code + '">' + c.label + ' ' +
        c.code + '</option>').join('') + '</select></div>' +
      '<input id="hf-' + slot + '" type="text" value="' +
      escapeAttr(init[slot]) + '"></div>').join('') + '</div>' +
      '<p class="hint">插入代碼：頁碼 &P　總頁數 &N　日期 &D　時間 &T　檔名 &F　標題 &A</p>' +
      '<div class="hf-row hf-bates"><span class="hf-label">Bates 前綴</span>' +
      '<input id="hf-bates-prefix" type="text" placeholder="如 DOC-" value="' +
      escapeAttr(init.batesPrefix || '') + '">' +
      '<label class="hf-margin">起始號碼' +
      '<input id="hf-bates-start" type="number" min="0" max="999999999" value="' +
      (init.batesStart == null ? 1 : init.batesStart) + '"></label>' +
      '<label class="hf-margin">位數' +
      '<input id="hf-bates-pad" type="number" min="1" max="12" value="' +
      (init.pad || 6) + '"></label>' +
      '<span class="hint">留空表示不加 Bates 編號</span></div>';
  } else {
    const fmtKnown = HF.PAGE_NUMBER_FORMATS.includes(init.format);
    body += '<div class="hf-row"><span class="hf-label">位置</span>' +
      '<select id="hf-pn-position">' + HF.PAGE_NUMBER_POSITIONS.map(p =>
        '<option value="' + p.value + '"' +
        (p.value === init.position ? ' selected' : '') + '>' + p.label +
        '</option>').join('') + '</select></div>' +
      '<div class="hf-row"><span class="hf-label">格式</span>' +
      '<select id="hf-pn-format">' + HF.PAGE_NUMBER_FORMATS.map(f =>
        '<option value="' + escapeAttr(f) + '"' +
        (f === init.format ? ' selected' : '') + '>' + esc(f) + '</option>').join('') +
      '<option value="__custom"' + (fmtKnown ? '' : ' selected') + '>自訂格式…</option></select>' +
      '<input id="hf-pn-format-custom" type="text" value="' +
      escapeAttr(fmtKnown ? '' : init.format) + '"' + (fmtKnown ? ' hidden' : '') +
      ' placeholder="第 &P 頁"></div>' +
      '<div class="hf-row"><span class="hf-label">起始頁碼</span>' +
      '<input id="hf-pn-start" type="number" min="0" max="99999" value="' +
      init.startPage + '"></div>';
  }
  body += previewHtml(kind);
  body += '<div class="hf-row"><span class="hf-label">頁邊距（mm）</span>' +
    [['left', '左'], ['right', '右'], ['top', '上'], ['bottom', '下']].map(([k, label]) =>
      '<label class="hf-margin">' + label +
      '<input id="hf-margin-' + k + '" type="number" min="0" max="100" step="0.5" value="' +
      init.marginsMm[k] + '"></label>').join('') +
    '<button type="button" id="hf-font-btn">字型…</button>' +
    '<label class="hf-check"><input id="hf-shrink" type="checkbox"' +
    (init.shrink ? ' checked' : '') + '>縮小頁面內容，避免覆蓋</label></div>' +
    '<p class="hint">縮小後移除頁首頁尾不會還原內容大小；重複套用縮小會再縮小一次。</p>';
  body += fontPanelHtml(init) + rangeHtml(init) + templateRowHtml(kind) +
    '<div class="hint" id="hf-error"></div>';

  const readSettings = () => {
    const raw = {
      marginsMm: {
        left: $('#hf-margin-left').value, right: $('#hf-margin-right').value,
        top: $('#hf-margin-top').value, bottom: $('#hf-margin-bottom').value
      },
      fontFamily: $('#hf-font-family').value,
      size: $('#hf-font-size').value, color: $('#hf-font-color').value,
      bold: $('#hf-font-bold').checked, italic: $('#hf-font-italic').checked,
      shrink: $('#hf-shrink').checked,
      range: { mode: segValue('hf-range-mode'),
        custom: $('#hf-range-custom').value, subset: segValue('hf-subset') }
    };
    if (!isPn) {
      HF.SLOTS.forEach(slot => { raw[slot] = $('#hf-' + slot).value; });
      raw.batesPrefix = $('#hf-bates-prefix').value;
      raw.batesStart = $('#hf-bates-start').value;
      raw.pad = $('#hf-bates-pad').value;
    }
    else {
      raw.position = $('#hf-pn-position').value;
      raw.format = $('#hf-pn-format').value === '__custom'
        ? $('#hf-pn-format-custom').value : $('#hf-pn-format').value;
      raw.startPage = $('#hf-pn-start').value;
    }
    return HF.normalizeSettings(raw, kind);
  };
  const applySettings = (s) => {
    s = HF.normalizeSettings(s, kind);
    if (!isPn) {
      HF.SLOTS.forEach(slot => { $('#hf-' + slot).value = s[slot]; });
      $('#hf-bates-prefix').value = s.batesPrefix || '';
      $('#hf-bates-start').value = s.batesStart == null ? 1 : s.batesStart;
      $('#hf-bates-pad').value = s.pad || 6;
    }
    else {
      $('#hf-pn-position').value = s.position;
      if (HF.PAGE_NUMBER_FORMATS.includes(s.format)) {
        $('#hf-pn-format').value = s.format;
        $('#hf-pn-format-custom').hidden = true;
      } else {
        $('#hf-pn-format').value = '__custom';
        $('#hf-pn-format-custom').value = s.format;
        $('#hf-pn-format-custom').hidden = false;
      }
      $('#hf-pn-start').value = s.startPage;
    }
    ['left', 'right', 'top', 'bottom'].forEach(k => {
      $('#hf-margin-' + k).value = s.marginsMm[k];
    });
    $('#hf-font-family').value = s.fontFamily;
    $('#hf-font-size').value = s.size;
    $('#hf-font-color').value = s.color;
    $('#hf-font-bold').checked = s.bold;
    $('#hf-font-italic').checked = s.italic;
    $('#hf-shrink').checked = s.shrink;
    segSet('hf-range-mode', s.range.mode);
    $('#hf-range-custom').value = s.range.custom;
    $('#hf-range-custom').hidden = s.range.mode !== 'custom';
    segSet('hf-subset', s.range.subset);
  };

  const title = opts.templateMode
    ? (opts.templateName ? '編輯範本' : '新增範本')
    : (isPn ? '加入頁碼' : '加入頁首頁尾');
  let preview = null, validateOk = null;
  const ok = await B.showModal(title, '<div class="hf-dialog">' + body + '</div>',
    '確定', {
      wide: true,
      onShow: () => {
        preview = makePreview(kind, readSettings);
        preview.bind();
        const redraw = () => preview.draw();
        $$('.hf-dialog input, .hf-dialog select').forEach(el => {
          el.addEventListener('input', redraw);
          el.addEventListener('change', redraw);
        });
        $$('.hf-seg button').forEach(b => {
          b.onclick = () => {
            $$('button', b.parentElement).forEach(x =>
              x.classList.toggle('active', x === b));
            if (b.parentElement.id === 'hf-range-mode')
              $('#hf-range-custom').hidden = b.dataset.val !== 'custom';
            redraw();
          };
        });
        $$('.hf-insert').forEach(sel => {
          sel.onchange = () => {
            const input = $('#hf-' + sel.dataset.slot);
            const code = sel.value;
            if (code && input) {
              const at = input.selectionStart != null
                ? input.selectionStart : input.value.length;
              input.value = input.value.slice(0, at) + code + input.value.slice(at);
              input.focus();
              input.setSelectionRange(at + code.length, at + code.length);
            }
            sel.value = '';
            redraw();
          };
        });
        const fmtSel = $('#hf-pn-format');
        if (fmtSel) fmtSel.addEventListener('change', () => {
          $('#hf-pn-format-custom').hidden = fmtSel.value !== '__custom';
        });
        $('#hf-font-btn').onclick = () => {
          const panel = $('#hf-font-panel');
          panel.hidden = !panel.hidden;
        };
        $('#hf-template').onchange = (e) => {
          const t = templatesOf(kind).find(x => x.name === e.target.value);
          if (t) { applySettings(t.settings); redraw(); }
        };
        $('#hf-template-save').onclick = () => {
          $('#hf-template-name-row').hidden = false;
          $('#hf-template-name').focus();
        };
        $('#hf-template-save-ok').onclick = () => {
          const name = $('#hf-template-name').value.trim();
          if (!name) { $('#hf-error').textContent = '請先輸入範本名稱。'; return; }
          persistTemplates(HF.upsertTemplate(HF.loadTemplates(), name, readSettings()));
          const sel = $('#hf-template');
          if (!Array.from(sel.options).some(o => o.value === name)) {
            const o = document.createElement('option');
            o.value = name; o.textContent = name; sel.appendChild(o);
          }
          sel.value = name;
          $('#hf-template-name-row').hidden = true;
          $('#hf-error').textContent = '';
          B.status('範本已儲存：' + name);
        };
        /* 確定前驗證：沒內容/範圍空/範本沒名字就不關閉，明說原因。
           監聽器掛在共用 #modal-btns 上，對話框關閉後必須移除，
           否則舊 closure 會在下一個對話框按確定時讀不存在的欄位。 */
        validateOk = (e) => {
          if (e.target.id !== 'modal-ok') return;
          const s = readSettings();
          let err = '';
          if (opts.templateMode && !$('#hf-tpl-name').value.trim())
            err = '請先輸入範本名稱。';
          else if (!HF.hasAnyText(s))
            err = isPn ? '請先選頁碼格式。' : '六格與 Bates 前綴都是空的，請先輸入頁首或頁尾文字。';
          else if (!opts.templateMode &&
              !HF.resolvePages(s.range, B.pages.length, B.current + 1,
                selectedPages1()).length)
            err = '頁面範圍沒有任何頁面，請檢查自訂頁碼或子集。';
          if (err) {
            e.stopPropagation(); e.preventDefault();
            $('#hf-error').textContent = err;
          }
        };
        $('#modal-btns').addEventListener('click', validateOk, true);
        redraw();
      }
    });
  if (validateOk) $('#modal-btns').removeEventListener('click', validateOk, true);
  if (!ok) return false;
  const s = readSettings();
  if (opts.templateMode) {
    /* modal 關閉後 body 未清除，名稱輸入值還讀得到 */
    const nameEl = $('#hf-tpl-name');
    return { settings: s, name: nameEl ? nameEl.value.trim() : '' };
  }
  B.pushHistory();
  B.extras[slotOf(kind)] = HF.toExport(s, {
    total: B.pages.length, current: B.current + 1,
    selected: selectedPages1(), fileName: docFileName(), title: docTitle()
  });
  clearRemoveFlag(kind);
  B.drawOverlay();
  B.status(kindLabel(kind) + '已加入，存檔時寫入 PDF；重新加入會取代舊的');
  return true;
}

function clearRemoveFlag(kind) {
  const flags = B.extras.removeHeaderFooter;
  if (Array.isArray(flags)) {
    B.extras.removeHeaderFooter = flags.filter(k => k !== kind);
    if (!B.extras.removeHeaderFooter.length) B.extras.removeHeaderFooter = null;
  }
}

/* ---------- 全部移除（先確認 是/否） ---------- */
async function removeAll(kind) {
  if (!B.needDoc()) return;
  const label = kindLabel(kind);
  const cancelBtn = $('#modal-cancel');
  const ok = await B.showModal('全部移除' + label,
    '<p>移除所有' + label + '？</p>' +
    '<p class="hint">只移除本程式加入的' + label +
    '，文件原有內容不受影響。移除後可按 Ctrl+Z 復原。</p>',
    '是', { onShow: () => { cancelBtn.textContent = '否'; } });
  cancelBtn.textContent = '取消';
  if (!ok) return;
  B.pushHistory();
  const hadPending = !!B.extras[slotOf(kind)];
  B.extras[slotOf(kind)] = null;
  let removed = 0, failed = false, encrypted = false;
  try {
    const newSources = [];
    for (const src of B.sources) {
      const r = await window.ExportCore.removeHeaderFooterFromBytes({
        PDFLib: window.PDFLib, bytes: src.bytes, kind });
      removed += r.removed;
      if (r.encrypted) encrypted = true;
      newSources.push(r.removed
        ? await B.loadSource(src.name, r.bytes, src.path) : src);
    }
    if (removed) {
      B.setSources(newSources);
      B.refreshAll(); B.buildThumbs(); B.renderPage();
    }
  } catch (e) {
    failed = true;
    const flags = Array.isArray(B.extras.removeHeaderFooter)
      ? B.extras.removeHeaderFooter : [];
    if (!flags.includes(kind)) flags.push(kind);
    B.extras.removeHeaderFooter = flags;
  }
  B.drawOverlay();
  if (encrypted && !removed)
    B.status('此文件已加密，無法直接移除' + label +
      '；請先以密碼開啟或解密後再移除');
  else if (failed)
    B.status(label + '將在存檔時移除（目前文件無法直接改寫）');
  else if (removed || hadPending)
    B.status('已移除所有' + label + '（存檔後永久生效，Ctrl+Z 可復原）');
  else
    B.status('沒有可移除的' + label);
}

/* ---------- 管理範本 ---------- */
async function manageTemplates(kind) {
  const label = kindLabel(kind);
  let selected = null;
  const renderList = () => {
    const list = templatesOf(kind);
    const box = $('#hf-manage-list');
    if (!box) return;
    box.innerHTML = list.length ? list.map(t =>
      '<button type="button" class="hf-manage-item' +
      (t.name === selected ? ' active' : '') + '" data-name="' +
      escapeAttr(t.name) + '">' + esc(t.name) + '</button>').join('')
      : '<p class="hint">尚無範本。用「新增…」建立，或在加入對話框按「儲存範本」。</p>';
    $$('.hf-manage-item', box).forEach(b => {
      b.onclick = () => { selected = b.dataset.name; renderList(); };
      b.ondblclick = () => { selected = b.dataset.name; editSelected(); };
    });
  };
  let nextAction = null;
  const editSelected = () => {
    if (!selected) { $('#hf-manage-error').textContent = '請先選一個範本。'; return; }
    nextAction = { type: 'edit', name: selected };
    $('#modal-cancel').click();
  };
  const cancelBtn = $('#modal-cancel');
  await B.showModal('管理' + label + '範本',
    '<div class="hf-dialog"><div id="hf-manage-list"></div>' +
    '<div class="hf-row">' +
    '<button type="button" id="hf-manage-new">新增…</button>' +
    '<button type="button" id="hf-manage-edit">編輯…</button>' +
    '<button type="button" id="hf-manage-remove">移除</button>' +
    '<button type="button" id="hf-manage-remove-all">移除所有</button></div>' +
    '<div class="hf-row" id="hf-manage-confirm" hidden>' +
    '<span>移除所有範本？</span>' +
    '<button type="button" id="hf-manage-confirm-yes">是</button>' +
    '<button type="button" id="hf-manage-confirm-no">否</button></div>' +
    '<div class="hint" id="hf-manage-error"></div></div>',
    '關閉', {
      onShow: () => {
        cancelBtn.hidden = true;
        renderList();
        $('#hf-manage-new').onclick = () => {
          nextAction = { type: 'new' };
          $('#modal-cancel').click();
        };
        $('#hf-manage-edit').onclick = editSelected;
        $('#hf-manage-remove').onclick = () => {
          if (!selected) {
            $('#hf-manage-error').textContent = '請先選一個範本。'; return;
          }
          persistTemplates(HF.removeTemplate(HF.loadTemplates(), selected));
          B.status('範本已移除：' + selected);
          selected = null; renderList();
        };
        $('#hf-manage-remove-all').onclick = () => {
          $('#hf-manage-confirm').hidden = false;
        };
        $('#hf-manage-confirm-no').onclick = () => {
          $('#hf-manage-confirm').hidden = true;
        };
        $('#hf-manage-confirm-yes').onclick = () => {
          persistTemplates(HF.loadTemplates()
            .filter(t => t.settings.kind !== kind));
          selected = null;
          $('#hf-manage-confirm').hidden = true;
          renderList();
          B.status('已移除所有' + label + '範本');
        };
      }
    });
  cancelBtn.hidden = false;
  if (!nextAction) return;
  const existing = nextAction.type === 'edit'
    ? templatesOf(kind).find(t => t.name === nextAction.name) : null;
  const result = await addDialog(kind, {
    templateMode: true,
    templateName: existing ? existing.name : '',
    settings: existing ? existing.settings : HF.normalizeSettings({}, kind)
  });
  if (result && result.settings) {
    const name = result.name || (existing && existing.name);
    if (name) {
      let all = HF.loadTemplates();
      if (existing && existing.name !== name)
        all = HF.removeTemplate(all, existing.name);
      persistTemplates(HF.upsertTemplate(all, name, result.settings));
      B.status('範本已儲存：' + name);
    }
  }
  manageTemplates(kind);
}

Object.assign(B.actions, {
  headerFooter: () => addDialog('headerFooter'),
  headerFooterRemove: () => removeAll('headerFooter'),
  headerFooterManage: () => manageTemplates('headerFooter'),
  pageNumber: () => addDialog('pageNumber'),
  pageNumberRemove: () => removeAll('pageNumber'),
  pageNumberManage: () => manageTemplates('pageNumber')
});
window.HeaderFooterUI = { addDialog, removeAll, manageTemplates };
