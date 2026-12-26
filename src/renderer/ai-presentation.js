/* AI 製作簡報介面層（wang 2026-12-26 核准 v3 設計圖）。
   AI 參考開啟的 PDF：選類型 → 你的提示（提示詞＋快速標籤）→
   36 種範本分類格子（6 分類各 6 種）→ AI 先產大綱 → 使用者改大綱
   （改標題/條列/備註、刪頁、上下移）→ 產生可編輯 pptx 存檔。
   純邏輯在 src/ai-presentation-core.js；無模型時退回書籤/文字大綱。 */
const B = window.AppBridge;
const Core = window.AiPresentationCore;
const $ = (s) => document.querySelector(s);
const esc = (s) => B.esc(s);
let busy = false;

function templateCard(t, selected) {
  const cat = (Core.TEMPLATE_CATEGORIES.find(c => c.id === t.category) || {}).label || '';
  return '<button type="button" class="aipres-tpl' + (selected ? ' selected' : '') +
    '" data-template="' + t.id + '" data-category="' + t.category +
    '" aria-pressed="' + (selected ? 'true' : 'false') + '">' +
    '<span class="aipres-tpl-prev layout-' + t.layout +
    '" style="background:#' + t.bg + ';--acc:#' + t.accent + ';--ttl:#' + t.title + '">' +
    '<i class="pv-accent"></i><i class="pv-line w70"></i>' +
    '<i class="pv-line w90"></i><i class="pv-line w55"></i>' +
    '<i class="pv-check">✓</i></span>' +
    '<span class="aipres-tpl-name">' + esc(t.label) + '</span>' +
    '<span class="aipres-tpl-cat">' + esc(cat) + '</span></button>';
}

/* 簡報語言預設跟介面語言（介面未知/其他語言時繁體中文） */
function defaultLanguage() {
  const ui = (window.I18n && window.I18n.get && window.I18n.get()) || '';
  return Core.normalizeLanguage(ui);
}

function settingsHTML() {
  const name = B.activeDocName || '文件';
  const lang = defaultLanguage();
  const langOptions = Core.LANGUAGES.map(l =>
    '<option value="' + l.id + '"' + (l.id === lang ? ' selected' : '') +
    '>' + esc(l.label) + '</option>').join('');
  const typePills = Object.keys(Core.TYPES).map((k, i) =>
    '<button type="button" class="aipres-pill' + (i === 0 ? ' selected' : '') +
    '" data-type="' + k + '">' + esc(Core.TYPES[k].label) + '</button>').join('');
  const tagPills = Core.QUICK_TAGS.map(tag =>
    '<button type="button" class="aipres-tag" data-tag="' + B.escapeAttr(tag) +
    '">+' + esc(tag) + '</button>').join('');
  const catPills = '<button type="button" class="aipres-pill selected" ' +
    'data-filter="all">全部 ' + Core.TEMPLATES.length + '</button>' +
    Core.TEMPLATE_CATEGORIES.map(c =>
      '<button type="button" class="aipres-pill" data-filter="' + c.id + '">' +
      esc(c.label) + ' ' +
      Core.TEMPLATES.filter(t => t.category === c.id).length + '</button>').join('');
  const cards = Core.TEMPLATES.map((t, i) => templateCard(t, i === 0)).join('');
  return '<div class="aipres-settings">' +
    '<p class="hint">AI 參考開啟的 PDF，先產大綱給你改，再做成簡報（.pptx）。</p>' +
    '<h4>1 參考 PDF</h4>' +
    '<div class="row"><label>參考文件</label><span>' + esc(name) +
    '（共 ' + B.pages.length + ' 頁）</span></div>' +
    '<h4>2 簡報類型</h4>' +
    '<input id="aipres-type" type="hidden" value="teaching">' +
    '<div class="aipres-pills" id="aipres-types">' + typePills + '</div>' +
    '<div class="row"><label>簡報語言</label>' +
    '<select id="aipres-language" data-no-i18n>' + langOptions + '</select>' +
    '<span class="hint">大綱、條列與講者備註依所選語言產生；' +
    'PDF 是英文也可以選繁體中文，AI 會翻譯後再寫。</span></div>' +
    '<h4>3 你的提示（告訴 AI 重點與樣式）<span class="aipres-optional">選填</span></h4>' +
    '<textarea id="aipres-prompt" rows="3" placeholder="例如：重點放在飛行前檢查與安全警告，適合新手，每頁字不要太多，多放操作圖片，風格簡潔專業。"></textarea>' +
    '<div class="aipres-tags">' + tagPills + '</div>' +
    '<h4>4 選簡報範本<span class="aipres-optional">共 ' + Core.TEMPLATES.length +
    ' 種・點格子預覽，選中的套用配色與版型</span></h4>' +
    '<input id="aipres-template" type="hidden" value="' + Core.TEMPLATES[0].id + '">' +
    '<div class="aipres-pills" id="aipres-filters">' + catPills + '</div>' +
    '<div class="aipres-tpl-grid" id="aipres-tpl-grid">' + cards + '</div>' +
    '<h4>5 頁數與 AI 怎麼編</h4>' +
    '<div class="row"><label>頁數</label>' +
    '<input id="aipres-pages" type="number" min="3" max="30" value="10">' +
    '<label><input id="aipres-notes" type="checkbox" checked> 加上講者備註</label>' +
    '<label><input id="aipres-source" type="checkbox"> 每頁標來源頁碼</label>' +
    '<label><input id="aipres-images" type="checkbox" checked> 放入來源頁圖片（有圖才放）</label></div>' +
    '<p class="hint">每頁只留重點條列，不整段複製。' +
    '使用目前啟動的本機模型，檔案不外傳；沒有模型時用書籤與文字先組大綱，' +
    '原文與所選語言不同時會明說尚未翻譯，不會靜默產出全原文語言。</p></div>';
}

/* 綁設定對話框：類型藥丸、快速標籤（點了加進/移出提示詞）、
   範本分類篩選與格子選取（藍框＋勾勾）。 */
function bindSettings() {
  document.querySelectorAll('#aipres-types .aipres-pill').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#aipres-types .aipres-pill')
        .forEach(b => b.classList.toggle('selected', b === btn));
      $('#aipres-type').value = btn.dataset.type;
    });
  });
  document.querySelectorAll('.aipres-tag').forEach(btn => {
    btn.addEventListener('click', () => {
      const box = $('#aipres-prompt');
      const tag = btn.dataset.tag;
      if (box.value.includes(tag)) {
        box.value = box.value.replace('，' + tag, '').replace(tag + '，', '')
          .replace(tag, '').trim();
        btn.classList.remove('selected');
      } else {
        box.value = box.value.trim()
          ? box.value.trim().replace(/，$/, '') + '，' + tag : tag;
        btn.classList.add('selected');
      }
      box.focus();
    });
  });
  document.querySelectorAll('#aipres-filters .aipres-pill').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#aipres-filters .aipres-pill')
        .forEach(b => b.classList.toggle('selected', b === btn));
      const f = btn.dataset.filter;
      document.querySelectorAll('.aipres-tpl').forEach(card => {
        card.hidden = f !== 'all' && card.dataset.category !== f;
      });
    });
  });
  document.querySelectorAll('.aipres-tpl').forEach(card => {
    card.addEventListener('click', () => {
      document.querySelectorAll('.aipres-tpl').forEach(c => {
        const on = c === card;
        c.classList.toggle('selected', on);
        c.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      $('#aipres-template').value = card.dataset.template;
    });
  });
}

function outlineHTML(slides, notice) {
  const rows = slides.map((s, i) =>
    '<div class="aipres-row" data-i="' + i + '">' +
    '<div class="row"><strong>' + (i + 1) + '.</strong>' +
    '<input type="text" class="aipres-title" value="' + B.escapeAttr(s.title) + '">' +
    '<button type="button" class="aipres-up">往上</button>' +
    '<button type="button" class="aipres-down">往下</button>' +
    '<label><input type="checkbox" class="aipres-del"> 刪掉這頁</label></div>' +
    '<textarea class="aipres-bullets" rows="3" placeholder="重點條列，一行一點">' +
    esc(s.bullets.join('\n')) + '</textarea>' +
    '<div class="row"><label>講者備註</label>' +
    '<input type="text" class="aipres-note" value="' + B.escapeAttr(s.notes || '') + '">' +
    '<label>來源頁 <input type="number" class="aipres-src" min="0" value="' +
    (s.sourcePage || 0) + '"></label></div></div>').join('');
  /* .aipres-outline 撐滿對話框內容區，清單在框內捲動到底，
     底部按鈕由對話框固定在可見區（#240 捲不動修正，見 styles.css） */
  return '<div class="aipres-outline">' +
    '<p class="hint">大綱預覽：改標題、條列與備註，往上/往下改順序，' +
    '勾選刪掉不要的頁。確認後產生簡報並存成 .pptx；' +
    '來源頁有圖片時會自動以圖文版型放入對應頁。</p>' +
    (notice ? '<p class="aipres-notice" data-no-i18n>' + esc(notice) + '</p>' : '') +
    '<div class="aipres-list">' + rows + '</div></div>';
}

function readOutline() {
  return [...document.querySelectorAll('.aipres-row')]
    .filter(r => !r.querySelector('.aipres-del').checked)
    .map(r => ({
      title: r.querySelector('.aipres-title').value,
      bullets: r.querySelector('.aipres-bullets').value.split('\n'),
      notes: r.querySelector('.aipres-note').value,
      sourcePage: Number(r.querySelector('.aipres-src').value) || 0
    }));
}
function bindMoveButtons() {
  document.querySelectorAll('.aipres-row').forEach(row => {
    row.querySelector('.aipres-up').addEventListener('click', () => {
      const prev = row.previousElementSibling;
      if (prev) row.parentNode.insertBefore(row, prev);
    });
    row.querySelector('.aipres-down').addEventListener('click', () => {
      const next = row.nextElementSibling;
      if (next) row.parentNode.insertBefore(next, row);
    });
  });
}

/* 擷取來源頁圖片（#240）：取該頁最大的內嵌圖片（排除透明遮罩與
   小圖示/標誌），縮到寬 1600 內存 JPEG；該頁沒圖就回 null 不亂生。
   頁面本身是圖片頁（imageDataUrl）或有圖片註解時也算來源圖。 */
async function extractPageImage(pageNo) {
  const pg = B.pages[pageNo - 1];
  if (!pg) return null;
  const toJpeg = async (draw, w, h) => {
    const scale = Math.min(1, 1600 / Math.max(1, w));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await draw(ctx, canvas.width, canvas.height);
    return { dataUrl: canvas.toDataURL('image/jpeg', 0.88),
      width: canvas.width, height: canvas.height, sourcePage: pageNo };
  };
  if (pg.imageDataUrl) {
    const img = await B.loadImage(pg.imageDataUrl);
    return toJpeg((ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      img.naturalWidth || img.width, img.naturalHeight || img.height);
  }
  if (!pg.blank && B.sources[pg.src]) {
    const page = await B.sources[pg.src].doc.getPage(pg.srcIndex + 1);
    const ops = await page.getOperatorList();
    const OPS = window.pdfjsLib.OPS;
    const paintFns = [OPS.paintImageXObject, OPS.paintInlineImageXObject,
      OPS.paintImageXObjectRepeat].filter(fn => fn != null);
    const refs = [], seen = new Set();
    ops.fnArray.forEach((fn, i) => {
      if (!paintFns.includes(fn)) return;
      const arg = (ops.argsArray[i] || [])[0];
      if (arg == null) return;
      if (typeof arg === 'string') {
        if (seen.has(arg)) return;
        seen.add(arg);
      }
      refs.push(arg);
    });
    const resolveImg = (ref) => new Promise(res => {
      if (ref && typeof ref === 'object') return res(ref);
      let done = false;
      const finish = v => { if (!done) { done = true; res(v || null); } };
      setTimeout(() => finish(null), 5000);
      try {
        const store = (page.commonObjs && page.commonObjs.has(ref))
          ? page.commonObjs : page.objs;
        store.get(ref, finish);
      } catch (e) { finish(null); }
    });
    let best = null;
    for (const ref of refs) {
      const img = await resolveImg(ref);
      if (!img || !img.width || !img.height) continue;
      /* 小圖示/標誌與極端長寬比（分隔線、橫幅邊）不當輔助圖 */
      if (img.width < 160 || img.height < 90) continue;
      const ratio = img.width / img.height;
      if (ratio > 8 || ratio < 0.12) continue;
      if (!best || img.width * img.height > best.width * best.height) best = img;
    }
    if (best) {
      return toJpeg((ctx, w, h) => {
        if (best.bitmap) { ctx.drawImage(best.bitmap, 0, 0, w, h); return; }
        if (!best.data || !best.data.length) throw new Error('no pixels');
        const src = document.createElement('canvas');
        src.width = best.width; src.height = best.height;
        const sctx = src.getContext('2d');
        const imageData = sctx.createImageData(best.width, best.height);
        const total = best.width * best.height;
        if (best.kind === 1 && best.data.length < total) {
          const rowBytes = Math.ceil(best.width / 8);
          for (let y = 0; y < best.height; y++)
            for (let x = 0; x < best.width; x++) {
              const bit = (best.data[y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1;
              const v = bit ? 255 : 0, o = (y * best.width + x) * 4;
              imageData.data[o] = imageData.data[o + 1] = imageData.data[o + 2] = v;
              imageData.data[o + 3] = 255;
            }
        } else {
          const ch = Math.max(1, Math.round(best.data.length / total));
          for (let px = 0; px < total; px++) {
            const s = px * ch, o = px * 4;
            imageData.data[o] = best.data[s];
            imageData.data[o + 1] = ch > 1 ? best.data[s + 1] : best.data[s];
            imageData.data[o + 2] = ch > 2 ? best.data[s + 2] : best.data[s];
            imageData.data[o + 3] = ch > 3 ? best.data[s + 3] : 255;
          }
        }
        sctx.putImageData(imageData, 0, 0);
        ctx.drawImage(src, 0, 0, w, h);
      }, best.width, best.height);
    }
  }
  const ann = (pg.anns || []).filter(a =>
    (a.type === 'image' || a.type === 'imageedit') && a.dataUrl &&
    a.w >= 80 && a.h >= 45)
    .sort((a, b) => b.w * b.h - a.w * a.h)[0];
  if (ann) {
    const img = await B.loadImage(ann.dataUrl);
    return toJpeg((ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      img.naturalWidth || img.width, img.naturalHeight || img.height);
  }
  return null;
}

/* 依每頁 sourcePage 擷圖掛回投影片；同頁只擷一次。
   回傳實際放入張數（去重後頁數），失敗頁跳過不中斷產生。 */
async function attachSourceImages(slides) {
  const cache = new Map();
  let placed = 0;
  for (const s of slides) {
    const p = s.sourcePage;
    if (!p || p < 1 || p > B.pages.length) continue;
    if (!cache.has(p)) {
      try { cache.set(p, await extractPageImage(p)); }
      catch (e) { cache.set(p, null); }
    }
    const img = cache.get(p);
    if (img) { s.image = img; placed++; }
  }
  return placed;
}

async function openAiPresentation() {
  if (busy) { B.status('AI 製作簡報進行中'); return; }
  if (!B.needDoc()) return;
  const ok = await B.showModal('AI 製作簡報', settingsHTML(), '先產生大綱',
    { wide: true, resizable: { storageKey: 'aiPresentationSettingsSize',
        minW: 720, minH: 520, defaultW: 1080, defaultH: 820 },
      onShow: bindSettings });
  if (!ok) return;
  const type = $('#aipres-type').value;
  const slideCount = Core.clampPages($('#aipres-pages').value);
  const template = $('#aipres-template').value;
  const userPrompt = $('#aipres-prompt').value.trim();
  const templateLabel = Core.templateById(template).label;
  const withNotes = $('#aipres-notes').checked;
  const showSource = $('#aipres-source').checked;
  const language = Core.normalizeLanguage($('#aipres-language').value);
  const withImages = $('#aipres-images').checked;

  busy = true;
  B.showProgress('AI 製作簡報');
  B.setProgress(0.1, '讀取文件文字中…');
  try {
    const info = await window.V10UI.pagesTextInfo(0, B.pages.length - 1,
      (m) => B.setProgress(0.2, m));
    let deck = null;
    const cfg = window.V10UI.llmConfig();
    const invalid = window.LlmCore.validateConfig(cfg);
    if (!invalid && info.text.trim()) {
      try {
        B.setProgress(0.4, 'AI 產生大綱中…');
        const reply = await window.V10UI.chatFn(cfg, Core.buildOutlineMessages({
          type, slideCount, docName: B.activeDocName, text: info.text,
          userPrompt, templateLabel, language }), {});
        deck = Core.parseOutlineReply(
          typeof reply === 'string' ? reply : (reply && reply.content) || '',
          { slideCount, language });
      } catch (e) { deck = null; }
    }
    if (!deck) {
      deck = Core.fallbackOutline({ type, slideCount, docName: B.activeDocName,
        pageTexts: info.pageTexts, bookmarks: B.extras.bookmarks || [], language });
      B.status((invalid ? '尚未設定模型，先用書籤與文字組大綱'
        : 'AI 大綱不合格，先用書籤與文字組大綱') +
        (deck.untranslated ? '（尚未翻譯，見大綱預覽提示）' : ''));
    }
    B.hideProgress();
    const okOutline = await B.showModal('AI 簡報大綱預覽',
      outlineHTML(deck.slides, deck.notice || ''), '產生簡報並存檔',
      { wide: true, resizable: { storageKey: 'aiPresentationSize',
          minW: 640, minH: 420, defaultW: 960, defaultH: 680 },
        onShow: bindMoveButtons });
    if (!okOutline) { B.status('已取消，未產生簡報'); return; }
    const slides = Core.normalizeSlides(readOutline(), { slideCount: 30 });
    if (!slides.length) { B.status('沒有保留任何頁，未產生簡報'); return; }
    let imageCount = 0;
    if (withImages) {
      B.showProgress('AI 製作簡報');
      B.setProgress(0.7, '擷取來源頁圖片中…');
      imageCount = await attachSourceImages(slides);
      B.hideProgress();
    }
    const bytes = await Core.buildPptx(window.JSZip, {
      slides, template, withNotes, showSource, language,
      typeLabel: Core.typeLabel(type, language) });
    const base = String(B.activeDocName || '簡報').replace(/\.pdf$/i, '');
    const saved = await window.api.saveFile(bytes, base + '-簡報.pptx');
    B.status(saved
      ? '簡報已存檔：' + saved +
        (withImages ? '（放入 ' + imageCount + ' 張來源頁圖片）' : '')
      : '已取消存檔');
  } catch (e) {
    B.hideProgress();
    await B.showModal('AI 製作簡報失敗',
      '<p>' + esc((e && e.message) || String(e)) + '</p>');
  } finally {
    busy = false;
    B.hideProgress();
  }
}

Object.assign(B.actions, { aiPresentation: openAiPresentation });
window.AiPresentationUI = { openAiPresentation, get busy() { return busy; } };
