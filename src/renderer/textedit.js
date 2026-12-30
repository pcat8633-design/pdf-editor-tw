/* 原地文字編輯（比照參考編輯器文字編輯 工作流程）
   - 編輯文字工具：滑鼠移過即時框出文字區塊，點一下原地編輯（游標、選取、換行重排）
   - 新增文字工具：點空白處直接打字，或拖曳框出範圍
   - 無浮動工具列（wang 2026-12-30：紅框那條編輯時很礙事，移除）：
     字型/字級/粗斜底線/顏色/背景色（可透明）/邊框/對齊/行距/刪除
     一律在右側屬性面板調整；區塊可拖曳移動與調整寬度，Esc 或點外面完成 */
const B = window.AppBridge;
const Core3 = window.Core3;
const $ = (s) => document.querySelector(s);

let blocks = [];
let blocksPage = -1;
let blocksPageObj = null;
const gridByPage = new WeakMap(); // pg -> {vLines,hLines} 表格格線快取
let hoverBox = null;
let editor = null; // {el, wrap, ann|null, block, pageIdx}

/* 擷取頁面表格格線（wang 2026-12-27）：解析向量形狀 segments，
   m/l 直線段與 re 矩形四邊，依方向分類垂直/水平線。解析失敗退回
   空陣列，不得影響既有編輯流程。 */
async function extractGridLines(pg) {
  try {
    if (!window.V8Layer || !window.V8Core) return { vLines: [], hLines: [] };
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
      /* #376 含裁切但有實際繪製的路徑（儲存格框常同時當裁切）仍是看得見的
         格線；純裁切路徑 paint=n 已被解析器排除，不會進 shapes */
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
    // 圖面線段極多時保留最長者，避免分組比對爆量
    const cap = (arr, len) => arr.length <= 2000 ? arr
      : arr.sort((a, b) => len(b) - len(a)).slice(0, 2000);
    return { vLines: cap(vLines, l => l.y1 - l.y0),
      hLines: cap(hLines, l => l.x1 - l.x0) };
  } catch (e) { return { vLines: [], hLines: [] }; }
}
/* 遮蓋/擦除範圍外擴不得壓到鄰近格線：以格線為界收斂外擴，
   但不縮進文字區塊本身（舊字仍要遮得住）。 */
function clampRectToGrid(rect, blockRect, grid) {
  if (!grid || (!grid.vLines.length && !grid.hLines.length)) return rect;
  let { x, y, w, h } = rect;
  let x1 = x + w, y1 = y + h;
  grid.vLines.forEach(vl => {
    if (Math.min(vl.y1, blockRect.y + blockRect.h) <= Math.max(vl.y0, blockRect.y)) return;
    if (vl.x >= x && vl.x <= blockRect.x)
      x = Math.min(blockRect.x, Math.max(x, vl.x + 0.5));
    if (vl.x >= blockRect.x + blockRect.w && vl.x <= x1)
      x1 = Math.max(blockRect.x + blockRect.w, Math.min(x1, vl.x - 0.5));
  });
  grid.hLines.forEach(hl => {
    if (Math.min(hl.x1, blockRect.x + blockRect.w) <= Math.max(hl.x0, blockRect.x)) return;
    if (hl.y >= y && hl.y <= blockRect.y)
      y = Math.min(blockRect.y, Math.max(y, hl.y + 0.5));
    if (hl.y >= blockRect.y + blockRect.h && hl.y <= y1)
      y1 = Math.max(blockRect.y + blockRect.h, Math.min(y1, hl.y - 0.5));
  });
  return { x, y, w: x1 - x, h: y1 - y };
}
async function ensureBlocks(pageIdx) {
  const idx = pageIdx == null ? B.current : pageIdx;
  const pg = B.pages[idx];
  if (!pg || pg.blank || pg.imageDataUrl) {
    blocks = []; blocksPage = idx; blocksPageObj = pg || null; return blocks;
  }
  // 以頁面物件本身判快取：換文件後頁碼相同也不能沿用舊文件的區塊
  if (blocksPageObj === pg && blocks.length) return blocks;
  const { items } = await B.pageText(pg);
  const { vLines, hLines } = await extractGridLines(pg);
  gridByPage.set(pg, { vLines, hLines });
  blocks = Core3.groupTextBlocks(items, { vLines, hLines });
  blocksPage = idx;
  blocksPageObj = pg;
  return blocks;
}
function annRect(a) {
  if ((a.type === 'text' || a.type === 'typewriter') && a.yTop != null) {
    const lines = String(a.text || '').split('\n').length;
    const h = Math.max((a.size || 16) * 1.4, lines * (a.size || 16) * (a.lineSpacing || a.lineHeight || 1.35));
    return { x: a.x || 0, y: a.yTop - h, w: a.w || 320, h };
  }
  return { x: a.x || 0, y: a.y || 0, w: a.w || 320, h: a.h || (a.size || 14) * 1.4 };
}
function blockAt(px, py, pageIdx) {
  // 已編輯過的區塊優先
  const pg = B.pages[pageIdx == null ? B.current : pageIdx];
  const ann = (pg.anns || []).filter(a => ['textblock', 'cover', 'text', 'typewriter'].includes(a.type))
    .slice().reverse().find(a => {
      const b = annRect(a);
      return px >= b.x - 4 && px <= b.x + b.w + 4 && py >= b.y - 4 && py <= b.y + b.h + 4;
    });
  if (ann) { const b = annRect(ann);
    return { ann, x: b.x, y: b.y, w: b.w, h: b.h, text: ann.text,
      fontSize: ann.size, lineHeight: ann.lineSpacing || ann.lineHeight || 1.3,
      bold: ann.bold, italic: ann.italic, eraseRect: ann.eraseRect }; }
  return blocks.find(b => px >= b.x - 4 && px <= b.x + b.w + 4 &&
    py >= b.y - 3 && py <= b.y + b.h + 3) || null;
}
function viewRect(x, y, w, h, toView) {
  const conv = toView || B.pdfToView;
  const c1 = conv(x, y + h);
  const c2 = conv(x + w, y);
  return { left: Math.min(c1[0], c2[0]), top: Math.min(c1[1], c2[1]),
    width: Math.abs(c2[0] - c1[0]), height: Math.abs(c2[1] - c1[1]) };
}
function showHover(block) {
  hideHover();
  if (!block) return;
  const r = viewRect(block.x, block.y, block.w, block.h);
  hoverBox = document.createElement('div');
  hoverBox.className = 'te-hover';
  hoverBox.style.left = (r.left - 3) + 'px';
  hoverBox.style.top = (r.top - 3) + 'px';
  hoverBox.style.width = (r.width + 6) + 'px';
  hoverBox.style.height = (r.height + 6) + 'px';
  $('#page-holder').appendChild(hoverBox);
}
function hideHover() { if (hoverBox) { hoverBox.remove(); hoverBox = null; } }

function normText(t) {
  return String(t || '').replace(/\u00a0/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}
/* wang 2026-12-30：編輯文字的屬性視窗不見了——編輯既有文字區塊時
   沒有把該區塊設為選取，右側屬性窗格不出現（或留著上一個物件的
   舊資料）；編輯完成後新產生的文字區塊也沒被選取，下一次
   updateProps 就把屬性窗格藏起來。編輯中與完成後都選取該區塊
   並刷新屬性窗格；刪除時清選取。 */
function showPropsFor(ann) {
  if (!ann) return;
  B.selectedId = ann.id;
  if (B.multiSel) { B.multiSel.clear(); B.multiSel.add(ann.id); }
  if (B.updateProps) B.updateProps();
}
function clearDraftSelection(ed) {
  if (ed && ed.draftAnn && B.selectedId === ed.draftAnn.id &&
      !(ed.ann && ed.ann.id === ed.draftAnn.id)) {
    B.selectedId = null;
    if (B.multiSel) B.multiSel.delete(ed.draftAnn.id);
    if (B.updateProps) B.updateProps();
  }
}
function commitEditor(save) {
  if (!editor) return;
  const ed = editor;
  editor = null;
  const text = normText(ed.el.innerText);
  ed.wrap.remove();
  if (ed.coverEl) ed.coverEl.remove();
  if (!save) { B.drawOverlay(); clearDraftSelection(ed); return; }
  const pg = B.pages[ed.pageIdx];
  if (!pg) return;
  // 完全沒改（文字/樣式/位置/寬度都沒動）：不產生覆蓋區塊、不寫歷史，
  // 文件保持未修改狀態（比照參考編輯器 點入看一眼再離開不算編輯）
  const rectMoved = Math.abs(ed.currentRect.left - ed.origRect.left) > 0.5 ||
    Math.abs(ed.currentRect.top - ed.origRect.top) > 0.5 ||
    Math.abs(ed.currentRect.width - ed.origRect.width) > 0.5;
  if (text === ed.origText && !rectMoved &&
      JSON.stringify(ed.style) === ed.origStyle) {
    B.drawOverlay();
    if (ed.ann) showPropsFor(ed.ann); else clearDraftSelection(ed);
    return;
  }
  if (!ed.ann && !text && !ed.cover) { B.drawOverlay(); clearDraftSelection(ed); return; } // 新增文字沒打字：什麼都不做
  B.pushHistory();
  const rect = ed.currentRect; // view px
  const toPdf = ed.toPdf || B.viewToPdf;
  const [px1, py1] = toPdf(rect.left, rect.top + rect.height);
  const [px2, py2] = toPdf(rect.left + rect.width, rect.top);
  const data = {
    // 再編輯既有便籤/標註/文字框保留原類型與樣式，不變成新 textblock 疊上
    type: ed.ann && ed.ann.type !== 'cover' ? ed.ann.type : 'textblock',
    x: Math.min(px1, px2), y: Math.min(py1, py2),
    w: Math.abs(px2 - px1), h: Math.abs(py2 - py1),
    text, size: ed.style.size, color: ed.style.color,
    bold: ed.style.bold, italic: ed.style.italic, underline: ed.style.underline,
    align: ed.style.align, lineHeight: ed.style.lineHeight,
    fontFamily: ed.style.fontFamily, cover: ed.cover,
    lineSpacing: ed.style.lineHeight,
    /* #408 保留原背景時底色透明、字色為原文字顏色；取樣原底色存
       coverColor 只供遮原文。使用者手選背景色（bgTouched）才存實心
       bg；手選字色（colorTouched）照選的，不被原字色覆蓋。 */
    bg: (ed.preserveBackground && !ed.bgTouched) ? 'transparent' : ed.style.bg,
    coverColor: (ed.preserveBackground && !ed.bgTouched &&
      /^#[0-9a-f]{6}$/i.test(ed.coverColor || ed.coverBg || ''))
      ? (ed.coverColor || ed.coverBg) : null,
    origColor: ed.colorTouched ? null
      : (ed.origColor || (ed.ann && ed.ann.origColor) || null),
    colorFallback: !ed.colorTouched && !!ed.colorFallback,
    preserveBackground: !!(ed.preserveBackground && !ed.bgTouched),
    coverRects: (ed.preserveBackground && !ed.bgTouched) ? ed.coverRects : null,
    borderColor: ed.style.borderColor, // null/'none'=無邊框，hex=邊框色
    lineWidth: ed.style.borderWidth,
    opacity: ed.style.opacity,
    blendMode: ed.style.blendMode,
    textColor: ed.style.textColor,
    yTop: Math.min(py1, py2) + Math.abs(py2 - py1),
    // 原文位置獨立記錄：區塊被拖移/縮放後，存檔仍要擦掉原文處（#53），
    // 不能只擦新位置，否則新舊文字同時存在
    eraseRect: ed.cover === false ? undefined
      : (ed.origEraseRect || { x: Math.min(px1, px2) - 2, y: Math.min(py1, py2) - 2,
          w: Math.abs(px2 - px1) + 4, h: Math.abs(py2 - py1) + 4 })
  };
  if (ed.ann && ed.ann.type === 'callout') {
    data.fill = ed.style.bg === 'transparent' ? null : ed.style.bg;
    data.arrowStyle = ed.style.arrowStyle;
    data.arrowSize = ed.style.arrowSize;
    data.leaderStyle = ed.style.leaderStyle;
  }
  let resultAnn = null;
  if (ed.ann) {
    if (!text && ed.cover === false) {
      // 自己新增的文字框清空 = 刪掉它（刪除改走右側屬性面板或清空文字）
      pg.anns = pg.anns.filter(a => a.id !== ed.ann.id);
      if (B.selectedId === ed.ann.id) {
        B.selectedId = null;
        if (B.multiSel) B.multiSel.delete(ed.ann.id);
        if (B.updateProps) B.updateProps();
      }
      B.status('文字區塊已刪除');
    } else {
      // 覆蓋原文的區塊清空 = 原文被遮掉（刪除生效），保留空區塊
      Object.assign(ed.ann, data);
      resultAnn = ed.ann;
      B.status(text ? '文字已更新（另存時舊字真移除）' : '原文區塊已刪除（另存時舊字真移除）');
    }
  } else if (text || ed.cover) {
    // 原文區塊被清空也要建立空的遮蓋區塊，否則「刪掉這段字」毫無作用
    resultAnn = Object.assign({ id: B.newId() }, data);
    pg.anns.push(resultAnn);
    B.status(text ? '文字區塊已編輯（另存時舊字真移除）' : '原文區塊已刪除（另存時舊字真移除）');
  }
  B.buildAnnotList();
  B.drawOverlay();
  if (resultAnn) showPropsFor(resultAnn);
  if (ed.onCommit) ed.onCommit(ed.pageIdx);
}

function openEditor(block, opts) {
  opts = opts || {};
  commitEditor(true);
  hideHover();
  const pageIdx = opts.pageIdx == null ? B.current : opts.pageIdx;
  const pg = B.pages[pageIdx];
  const annType = block.ann && block.ann.type;
  const bgApplicable = true; // #90 所有編輯文字路徑都要有背景/邊框
  const coverEdit = opts.cover !== false && !(block.ann && block.ann.cover === false) &&
    !(annType === 'text' || annType === 'typewriter');
  const style = {
    size: (block.ann && block.ann.size) || Math.round((block.fontSize || 14) * 10) / 10,
    color: (block.ann && block.ann.color) || '#000000',
    bold: block.ann ? !!block.ann.bold : !!block.bold,
    italic: block.ann ? !!block.ann.italic : !!block.italic,
    underline: !!(block.ann && block.ann.underline),
    align: (block.ann && block.ann.align) || 'left',
    lineHeight: block.lineHeight || 1.3,
    fontFamily: window.V8Core ? window.V8Core.normalizeFontId((block.ann && block.ann.fontFamily) || (B.store.prefs && B.store.prefs.defaultFontFamily)) : 'jhenghei',
    // 背景：既有值優先；編輯/覆蓋原文預設白底遮舊字，新增文字/打字機預設透明
    bg: (block.ann && block.ann.bg) ||
      (annType === 'note' ? '#fff59d'
        : annType === 'callout' ? ((block.ann && block.ann.fill) || 'transparent')
        : coverEdit ? '#ffffff' : 'transparent'),
    borderColor: annType === 'callout'
      ? (block.ann && block.ann.borderColor === 'none' ? 'none'
        : ((block.ann && block.ann.color) || '#d32f2f')) // #341 圖框與箭頭同色
      : block.ann && block.ann.borderColor !== undefined
      ? block.ann.borderColor
      : annType === 'note' ? '#d9b310'
      : ['callout', 'stamp', 'placeholder', 'proof'].includes(annType)
        ? ((block.ann && block.ann.color) || '#d32f2f') : null,
    borderWidth: (block.ann && block.ann.lineWidth) ||
      (annType === 'stamp' ? 2.5 : annType === 'callout' ? 2 : 1),
    opacity: block.ann && block.ann.opacity != null ? block.ann.opacity : 1,
    blendMode: (block.ann && block.ann.blendMode) || 'Normal',
    textColor: (block.ann && (block.ann.textColor ||
      (block.ann.richText && block.ann.richText.color))) || null,
    arrowStyle: (block.ann && block.ann.arrowStyle) || 'solid',
    arrowSize: (block.ann && block.ann.arrowSize) || 1,
    leaderStyle: (block.ann && block.ann.leaderStyle) || 'solid'
  };
  const r = viewRect(block.x, block.y, block.w, Math.max(block.h, style.size * 1.4), opts.toView);
  const wrap = document.createElement('div');
  wrap.className = 'te-wrap';
  wrap.style.left = r.left + 'px';
  wrap.style.top = r.top + 'px';
  wrap.style.width = Math.max(80, r.width) + 'px';
  wrap.style.minHeight = r.height + 'px';
  const el = document.createElement('div');
  el.className = 'te-editor';
  el.contentEditable = 'true';
  el.spellcheck = false;
  el.innerText = block.text || '';
  const moveHandle = document.createElement('div');
  moveHandle.className = 'te-move';
  moveHandle.title = '拖曳移動區塊';
  moveHandle.textContent = '⠿';
  const resizeHandle = document.createElement('div');
  resizeHandle.className = 'te-resize';
  resizeHandle.title = '拖曳調整寬度';
  wrap.appendChild(moveHandle);
  wrap.appendChild(el);
  wrap.appendChild(resizeHandle);
  const holderEl = opts.holder || $('#page-holder');
  /* 編輯期間遮住底下原文/既有文字框，避免透明背景時新舊文字雙影重疊
     （wang 12:53）。遮蓋只在編輯期間顯示，不改使用者選的背景色：
     存檔仍照 style.bg（透明就是透明）。遮蓋固定在原位置，
     編輯框被拖移後原處仍遮住（預覽舊字被擦掉）。 */
  const hideUnderlying = coverEdit || !!(block.ann && normText(block.text || ''));
  const grid = (pg && gridByPage.get(pg)) || { vLines: [], hLines: [] };
  const hasGrid = grid.vLines.length > 0 || grid.hLines.length > 0;
  let coverEl = null;
  if (hideUnderlying) {
    coverEl = document.createElement('div');
    coverEl.className = 'te-edit-cover';
    if (hasGrid) {
      // 表格儲存格：遮蓋緊貼該格並以格線為界，不蓋鄰格藍底與黑線
      const bh = Math.max(block.h, style.size * 1.4);
      const cr = clampRectToGrid(
        { x: block.x - 2, y: block.y - 2, w: block.w + 4, h: bh + 4 },
        { x: block.x, y: block.y, w: block.w, h: bh }, grid);
      const cv = viewRect(cr.x, cr.y, cr.w, cr.h, opts.toView);
      coverEl.style.left = cv.left + 'px';
      coverEl.style.top = cv.top + 'px';
      coverEl.style.width = cv.width + 'px';
      coverEl.style.height = cv.height + 'px';
    } else {
      coverEl.style.left = (r.left - 2) + 'px';
      coverEl.style.top = (r.top - 2) + 'px';
      coverEl.style.width = (Math.max(80, r.width) + 4) + 'px';
      coverEl.style.height = (r.height + 4) + 'px';
    }
    coverEl.style.background =
      /^#[0-9a-f]{6}$/i.test((block.ann && block.ann.coverColor) || '')
        ? block.ann.coverColor
        : /^#[0-9a-f]{6}$/i.test(style.bg || '') ? style.bg : '#ffffff';
    holderEl.appendChild(coverEl);
  }
  /* wang 2026-12-27：點「編輯文字」頁面跳到左下角——聚焦/游標定位
     會讓瀏覽器捲動所有可捲祖先。開啟前記下捲動位置，開啟後還原，
     編輯框就在原地，頁面不跳。 */
  const scrollKeep = ['#viewer-wrap', '#scroll-view', '#split-scroll', '#viewer']
    .map(sel => document.querySelector(sel)).filter(Boolean)
    .map(elm => ({ elm, l: elm.scrollLeft, t: elm.scrollTop }));
  holderEl.appendChild(wrap);

  const coverOrig = coverEdit;
  /* #411 再現（wang 2026-12-30 實機）：編輯原文/新增/覆蓋改字時
     尚無既有 ann，舊版只在 block.ann 存在時 showPropsFor，右側
     屬性窗整片不出現；浮動工具列已移除後編輯中無任何樣式控制。
     編輯期間建一份草稿 ann（不進 pg.anns、不弄髒文件）給屬性
     面板顯示與即時調整，面板改動同步回 editor.style/編輯框，
     commit 才真寫入；沒改就離開不產生區塊。 */
  const draftAnn = Object.assign({}, block.ann || {}, {
    id: (block.ann && block.ann.id) || B.newId(),
    type: (block.ann && block.ann.type) || 'textblock',
    x: block.x, y: block.y, w: block.w, h: Math.max(block.h, style.size * 1.4),
    yTop: block.y + Math.max(block.h, style.size * 1.4),
    text: block.text || '', size: style.size, color: style.color,
    bold: style.bold, italic: style.italic, underline: style.underline,
    align: style.align, lineHeight: style.lineHeight,
    lineSpacing: style.lineHeight, fontFamily: style.fontFamily,
    bg: style.bg, borderColor: style.borderColor,
    lineWidth: style.borderWidth, opacity: style.opacity,
    blendMode: style.blendMode, textColor: style.textColor,
    arrowStyle: style.arrowStyle, arrowSize: style.arrowSize,
    leaderStyle: style.leaderStyle, cover: coverOrig,
    _bgTouched: false });
  editor = { el, wrap, coverEl, hideUnderlying, draftAnn,
    toView: opts.toView || null,
    coverBg: coverEl ? coverEl.style.background : null,
    coverColor: (block.ann && block.ann.coverColor) || null,
    origColor: (block.ann && block.ann.origColor) || null,
    colorFallback: !!(block.ann && block.ann.colorFallback),
    colorTouched: false,
    ann: block.ann || null, pageIdx,
    scaleVal: opts.scaleVal || null, toPdf: opts.toPdf || null, onCommit: opts.onCommit || null,
    style, cover: coverOrig, currentRect: r,
    origEraseRect: !coverOrig ? null
      : (block.eraseRect || (block.ann && block.ann.eraseRect) ||
         clampRectToGrid(
           { x: block.x - 2, y: block.y - 2, w: block.w + 4, h: block.h + 4 },
           { x: block.x, y: block.y, w: block.w, h: block.h }, grid)),
    preserveBackground: coverOrig && !(block.ann && block.ann.bg && !block.ann.preserveBackground),
    coverRects: (block.ann && block.ann.coverRects) ||
      ((block.lines && block.lines.length) ? block.lines.map(l => ({
        x: l.x - 0.5, y: l.y - (l.size || style.size) * 0.22,
        w: l.w + 1, h: (l.size || style.size) * 1.22 })) : null),
    bgTouched: false,
    origText: normText(block.text || ''), origStyle: JSON.stringify(style),
    origRect: { left: r.left, top: r.top, width: Math.max(80, r.width) } };
  const applyStyle = () => {
    const s = editor.scaleVal || B.scale;
    el.style.fontSize = (style.size * s) + 'px';
    el.style.lineHeight = String(style.lineHeight);
    el.style.color = style.color;
    el.style.fontWeight = style.bold ? '700' : '400';
    el.style.fontStyle = style.italic ? 'italic' : 'normal';
    el.style.textDecoration = style.underline ? 'underline' : 'none';
    el.style.textAlign = style.align;
    el.style.fontFamily = window.V8Core ? window.V8Core.fontCss(style.fontFamily)
      : '"Microsoft JhengHei","Noto Sans TC",sans-serif';
    wrap.style.background = style.bg === 'transparent'
      ? (editor.hideUnderlying ? (editor.coverBg || '#ffffff') : 'transparent')
      : (style.bg || '#fff');
    if (editor.coverEl && /^#[0-9a-f]{6}$/i.test(style.bg || '')) {
      editor.coverBg = style.bg;
      editor.coverEl.style.background = style.bg;
    }
    const hasBorder = /^#[0-9a-f]{6}$/i.test(style.borderColor || '');
    wrap.style.opacity = style.opacity == null ? '' : String(style.opacity);
    wrap.style.border = hasBorder
      ? Math.max(0.5, style.borderWidth || 1) + 'px solid ' + style.borderColor
      : '2px dashed rgba(47,111,237,.55)'; // 無邊框時虛線只標示編輯範圍，不存入文件
    updateRect();
  };
  const updateRect = () => {
    editor.currentRect = { left: parseFloat(wrap.style.left), top: parseFloat(wrap.style.top),
      width: wrap.offsetWidth, height: Math.max(wrap.offsetHeight, r.height) };
    if (editor.draftAnn) {
      const toPdf = editor.toPdf || B.viewToPdf;
      try {
        const [x1, y1] = toPdf(editor.currentRect.left,
          editor.currentRect.top + editor.currentRect.height);
        const [x2, y2] = toPdf(editor.currentRect.left + editor.currentRect.width,
          editor.currentRect.top);
        editor.draftAnn.x = Math.min(x1, x2);
        editor.draftAnn.y = Math.min(y1, y2);
        editor.draftAnn.w = Math.abs(x2 - x1);
        editor.draftAnn.h = Math.abs(y2 - y1);
        editor.draftAnn.yTop = editor.draftAnn.y + editor.draftAnn.h;
      } catch (e) { /* 座標換算失敗不影響編輯 */ }
    }
  };
  /* 右側屬性面板改草稿 ann 後同步回編輯器：樣式、文字、位置尺寸
     即時生效；手選字色/背景標記 touched，取樣不覆蓋。 */
  editor.syncFromDraft = (e) => {
    if (editor == null || !editor.draftAnn) return;
    const a = editor.draftAnn;
    const id = e && e.target && e.target.id;
    style.size = a.size || style.size;
    style.color = a.color || style.color;
    style.bold = !!a.bold; style.italic = !!a.italic;
    style.underline = !!a.underline;
    style.align = a.align || 'left';
    style.lineHeight = a.lineSpacing || a.lineHeight || style.lineHeight;
    style.fontFamily = a.fontFamily || style.fontFamily;
    style.bg = a.bg || 'transparent';
    style.borderColor = a.borderColor;
    style.borderWidth = a.lineWidth || style.borderWidth;
    style.opacity = a.opacity == null ? 1 : a.opacity;
    style.blendMode = a.blendMode || 'Normal';
    if (a.textColor) style.textColor = a.textColor;
    style.arrowStyle = a.arrowStyle || style.arrowStyle;
    style.arrowSize = a.arrowSize || style.arrowSize;
    style.leaderStyle = a.leaderStyle || style.leaderStyle;
    if (id === 'prop-color' || id === 'prop-textcolor') editor.colorTouched = true;
    if (id === 'prop-bg') editor.bgTouched = true;
    if (id === 'prop-bg-clear') editor.bgTouched = false;
    if (id === 'prop-text' && normText(a.text) !== normText(el.innerText))
      el.innerText = a.text || '';
    if (/^prop-geo-/.test(id || '')) {
      const gr = viewRect(a.x, a.y, a.w, a.h, editor.toView);
      wrap.style.left = gr.left + 'px';
      wrap.style.top = gr.top + 'px';
      wrap.style.width = Math.max(60, gr.width) + 'px';
      wrap.style.minHeight = gr.height + 'px';
    }
    applyStyle();
  };
  /* 編輯/覆蓋原文取樣原底色與原文字顏色：底色透明不貼色塊，
     編輯文字用原字色；使用者手選背景/字色後照選的（bgTouched/
     colorTouched），取樣不覆蓋。再編輯譯文區塊已有原字色在
     ann.color，不重新取樣覆蓋。 */
  if (editor.preserveBackground && !editor.coverColor &&
      !(block.ann && block.ann.bg && block.ann.bg !== 'transparent') &&
      B.renderPageToCanvas) {
    const edRef = editor;
    B.renderPageToCanvas(B.pages[pageIdx], 1).then(({ canvas }) => {
      if (editor !== edRef) return;
      const ctx = canvas.getContext('2d'), H = canvas.height;
      const x0 = Math.max(0, Math.floor(block.x)), x1 = Math.min(canvas.width - 1, Math.ceil(block.x + block.w));
      const y0 = Math.max(0, Math.floor(H - (block.y + block.h))), y1 = Math.min(H - 1, Math.ceil(H - block.y));
      if (x1 <= x0 || y1 <= y0) return;
      const data = ctx.getImageData(x0, y0, x1 - x0 + 1, y1 - y0 + 1).data;
      const W = x1 - x0 + 1, samples = [];
      for (let yy = 0; yy <= y1 - y0; yy++) for (let xx = 0; xx < W; xx++) {
        const i = (yy * W + xx) * 4;
        /* #408 深色也要計票，黑底才取樣得到黑、不變灰/白塊 */
        samples.push([data[i], data[i + 1], data[i + 2]]);
      }
      const sampled = window.TranslateReplaceCore &&
        window.TranslateReplaceCore.pickTextAndBackgroundColors
        ? window.TranslateReplaceCore.pickTextAndBackgroundColors(samples)
        : null;
      if (!sampled || !sampled.backgroundColor) return;
      /* 原底色只當遮原文；區塊底色透明、字色用原文字顏色。
         使用者已手選背景/字色就不覆蓋那一項。 */
      if (!edRef.bgTouched) {
        edRef.coverColor = sampled.backgroundColor;
        edRef.coverBg = sampled.backgroundColor;
        if (edRef.coverEl)
          edRef.coverEl.style.background = sampled.backgroundColor;
        style.bg = 'transparent';
      }
      if (!edRef.ann && !edRef.colorTouched) {
        style.color = sampled.textColor;
        edRef.origColor = sampled.originalTextColor;
        edRef.colorFallback = sampled.colorFallback;
      }
      edRef.origStyle = JSON.stringify(style);
      if (edRef.draftAnn) {
        edRef.draftAnn.bg = style.bg;
        edRef.draftAnn.color = style.color;
        if (B.updateProps) B.updateProps();
      }
      applyStyle();
    }).catch(() => {});
  }
  void bgApplicable;

  // 拖曳移動 / 調寬
  const dragify = (handle, mode) => {
    handle.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      const startX = e.clientX, startY = e.clientY;
      const orig = { left: parseFloat(wrap.style.left), top: parseFloat(wrap.style.top), width: wrap.offsetWidth };
      const move = (ev) => {
        if (mode === 'move') {
          wrap.style.left = (orig.left + ev.clientX - startX) + 'px';
          wrap.style.top = (orig.top + ev.clientY - startY) + 'px';
        } else {
          wrap.style.width = Math.max(60, orig.width + ev.clientX - startX) + 'px';
        }
        updateRect();
      };
      const up = () => {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        updateRect();
      };
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
    });
  };
  dragify(moveHandle, 'move');
  dragify(resizeHandle, 'resize');

  el.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); commitEditor(true); }
  });
  el.addEventListener('input', () => {
    updateRect();
    if (editor && editor.draftAnn) {
      editor.draftAnn.text = el.innerText;
      const pt = document.getElementById('prop-text');
      if (pt && document.activeElement !== pt) pt.value = el.innerText;
    }
  });
  applyStyle();
  el.focus({ preventScroll: true });
  // 游標落在點選位置（比照參考編輯器 點哪裡就從哪裡改），不是跳回開頭
  const sel = window.getSelection();
  let placed = false;
  if (sel && opts.clientX != null && document.caretRangeFromPoint) {
    try {
      const range = document.caretRangeFromPoint(opts.clientX, opts.clientY);
      if (range && el.contains(range.startContainer)) {
        sel.removeAllRanges();
        sel.addRange(range);
        placed = true;
      }
    } catch (e) { /* ignore */ }
  }
  if (!placed && sel && el.firstChild) {
    try { sel.collapse(el.firstChild, 0); } catch (e) { /* ignore */ }
  }
  scrollKeep.forEach(({ elm, l, t }) => { elm.scrollLeft = l; elm.scrollTop = t; });
  B.status('原地編輯中：直接打字修改，文字自動換行；Esc 或點外面完成，樣式在右側屬性面板調整');
  /* 編輯進行中一律顯示右側屬性窗（原文/新增/覆蓋/既有區塊全路徑，
     草稿 ann）；完成後產生的區塊也會被選取並顯示屬性。 */
  showPropsFor(draftAnn);
  void pg;
}

/* 各檢視模式共用原地編輯入口（#71）：連續/雙頁/分割傳入該頁 holder 與座標轉換，
   不再跳「編輯原文」視窗。 */
async function openInlineAt(o) {
  const pg = B.pages[o.pageIdx];
  if (!pg || pg.blank || pg.imageDataUrl) { B.status('此頁沒有原文文字'); return false; }
  await ensureBlocks(o.pageIdx);
  const block = blockAt(o.px, o.py, o.pageIdx);
  if (!block) { B.status('這裡沒有文字區塊；要用「文字框」工具在空白處新增文字'); return false; }
  openEditor(block, { cover: true, pageIdx: o.pageIdx, holder: o.holder,
    scaleVal: o.scaleVal, toView: o.toView, toPdf: o.toPdf, onCommit: o.onCommit,
    clientX: o.clientX, clientY: o.clientY });
  return true;
}
/* 覆蓋改字原地編輯：框選範圍內原文預填、直接改，commit 成 textblock
   （白底真的蓋掉舊字，存檔真刪除），不再跳對話框、新舊不疊。 */
async function openInlineCover(o) {
  const pg = B.pages[o.pageIdx];
  const rect = o.rect;
  let text = '', size = o.size || 14, bold = false, italic = false;
  let hitLines = [];
  if (pg && !pg.blank && !pg.imageDataUrl) {
    const blks = await ensureBlocks(o.pageIdx);
    blks.forEach(b => (b.lines || []).forEach(l => {
      const cx = l.x + l.w / 2, cy = l.y + l.size / 2;
      if (cx >= rect.x - 2 && cx <= rect.x + rect.w + 2 &&
          cy >= rect.y - 2 && cy <= rect.y + rect.h + 2) hitLines.push(l);
    }));
    hitLines.sort((a, b) => b.y - a.y || a.x - b.x);
    if (hitLines.length) {
      text = hitLines.map(l => l.text).join('\n');
      size = Math.round(hitLines[0].size * 10) / 10;
      bold = hitLines.every(l => l.bold);
      italic = hitLines.every(l => l.italic);
    }
  }
  // 覆蓋範圍已有編輯/翻譯區塊：預填該區塊文字並改它本身，
  // 不可從原文層預填，否則舊英文復活、新舊疊字
  let existAnn = null, bestOverlap = 0;
  (pg && pg.anns || []).filter(a =>
    ['textblock', 'cover', 'text', 'typewriter'].includes(a.type)).forEach(a => {
    const b = annRect(a);
    const ov = Math.max(0, Math.min(b.x + b.w, rect.x + rect.w) - Math.max(b.x, rect.x)) *
      Math.max(0, Math.min(b.y + b.h, rect.y + rect.h) - Math.max(b.y, rect.y));
    if (ov > bestOverlap) { bestOverlap = ov; existAnn = a; }
  });
  if (existAnn && bestOverlap > rect.w * rect.h * 0.3) {
    text = existAnn.text || text;
    size = existAnn.size || size;
    bold = !!existAnn.bold; italic = !!existAnn.italic;
  } else existAnn = null;
  const block = { ann: existAnn || undefined, lines: hitLines.length ? hitLines : null,
    x: rect.x, y: rect.y, w: Math.max(rect.w, 60),
    h: Math.max(rect.h, size * 1.4), text, fontSize: size,
    lineHeight: (existAnn && (existAnn.lineSpacing || existAnn.lineHeight)) || 1.3,
    bold, italic,
    eraseRect: (existAnn && existAnn.eraseRect) ||
      clampRectToGrid(
        { x: rect.x - 2, y: rect.y - 2, w: rect.w + 4, h: rect.h + 4 },
        { x: rect.x, y: rect.y, w: rect.w, h: rect.h },
        (pg && gridByPage.get(pg)) || { vLines: [], hLines: [] }) };
  openEditor(block, { cover: true, pageIdx: o.pageIdx, holder: o.holder,
    scaleVal: o.scaleVal, toView: o.toView, toPdf: o.toPdf, onCommit: o.onCommit });
  B.status('覆蓋改字：直接在原地改字，Esc 或點外面完成，舊字會被蓋掉');
  return true;
}
/* 右鍵/雙擊再編輯同一段：開啟既有文字註解的原地編輯器，不新增輸入框 */
function openInlineAnn(o) {
  const a = o.ann;
  if (!a) return false;
  const b = annRect(a);
  const block = { ann: a, x: b.x, y: b.y, w: b.w, h: b.h, text: a.text || '',
    fontSize: a.size || 14, lineHeight: a.lineSpacing || a.lineHeight || 1.3,
    bold: a.bold, italic: a.italic, eraseRect: a.eraseRect };
  openEditor(block, { cover: a.type === 'textblock' || a.type === 'cover',
    pageIdx: o.pageIdx, holder: o.holder, scaleVal: o.scaleVal,
    toView: o.toView, toPdf: o.toPdf, onCommit: o.onCommit,
    clientX: o.clientX, clientY: o.clientY });
  return true;
}
function openInlineNew(o) {
  const size = o.size || 16;
  const block = { x: o.px, y: o.py - size * 1.4, w: o.widthPt || 320,
    h: size * 1.4, text: '', fontSize: size, lineHeight: 1.3 };
  openEditor(block, { cover: false, pageIdx: o.pageIdx, holder: o.holder,
    scaleVal: o.scaleVal, toView: o.toView, toPdf: o.toPdf, onCommit: o.onCommit });
  return true;
}

/* ---------- 攔截 overlay 事件 ---------- */
const overlay = $('#overlay');
let textDrag = null;

overlay.addEventListener('pointermove', async (e) => {
  if (B.tool !== 'edittext' || editor || !B.pages.length) { hideHover(); return; }
  await ensureBlocks();
  const rect = overlay.getBoundingClientRect();
  const [px, py] = B.viewToPdf(e.clientX - rect.left, e.clientY - rect.top);
  showHover(blockAt(px, py));
}, true);
overlay.addEventListener('pointerleave', hideHover, true);

overlay.addEventListener('pointerdown', async (e) => {
  const tool = B.tool;
  if (tool !== 'edittext') { // text/typewriter 由 app.js inlineNewText 接手，避免重複
    // 不可在此 commit：app.js handler 先開編輯器，本 handler 隨後 commit 會立刻關掉
    return;
  }
  if (!B.pages.length) return;
  e.stopPropagation();
  e.preventDefault();
  const rect = overlay.getBoundingClientRect();
  const vx = e.clientX - rect.left, vy = e.clientY - rect.top;
  const [px, py] = B.viewToPdf(vx, vy);
  if (tool === 'edittext') {
    await ensureBlocks();
    const block = blockAt(px, py);
    if (block) openEditor(block, { cover: true, clientX: e.clientX, clientY: e.clientY });
    else B.status('這裡沒有文字區塊；要用「文字框」工具在空白處新增文字');
    return;
  }
  // 新增文字：拖曳決定寬度，放開後原地打字
  textDrag = { vx, vy, px, py, tool };
}, true);
overlay.addEventListener('pointerup', (e) => {
  if (!textDrag) return;
  e.stopPropagation();
  const rect = overlay.getBoundingClientRect();
  const vx2 = e.clientX - rect.left;
  const dragW = Math.abs(vx2 - textDrag.vx);
  const size = parseInt($('#opt-size').value, 10) || 16;
  const widthPt = dragW > 30 ? dragW / B.scale : 320;
  const block = {
    x: textDrag.px, y: textDrag.py - size * 1.4, w: widthPt, h: size * 1.4,
    text: '', fontSize: size, lineHeight: 1.3
  };
  textDrag = null;
  openEditor(block, { cover: false });
}, true);

// 換頁/換工具時清快取與結束編輯
document.addEventListener('click', (e) => {
  const toolBtn = e.target.closest('[data-tool]');
  if (toolBtn) {
    if (editor && toolBtn.dataset.tool !== 'edittext') commitEditor(true);
    if (toolBtn.dataset.tool === 'edittext') {
      blocksPage = -1;
      ensureBlocks().then(() => {
        B.status('編輯文字：滑鼠移到文字上會框出區塊，點一下直接原地修改');
      });
    } else hideHover();
  }
  if (e.target.closest('[data-act="prev"], [data-act="next"]')) {
    commitEditor(true);
    blocksPage = -1;
    hideHover();
  }
}, true);
document.addEventListener('pointerdown', (e) => {
  /* #376 全域選色器彈窗掛在 body：點色票不得當成點外面結束編輯，
     否則編輯器先被移除，顏色送到已移除的輸入框＝選了沒作用 */
  if (e.target.closest && e.target.closest('.color-picker-pop')) return;
  /* 點右側屬性面板調整樣式不是「點外面」：不得先結束編輯，
     否則面板就算出現也點不了（#411 再現）。 */
  if (e.target.closest && e.target.closest('#props')) return;
  if (editor && !editor.wrap.contains(e.target)) {
    commitEditor(true);
  }
}, true);

/* 屬性面板「刪除」在編輯進行中：原文/覆蓋區塊清空成空遮蓋
   （舊字真移除）、既有新增文字框真刪除、新增未打字直接取消。 */
function deleteEditing() {
  if (!editor) return false;
  const ed = editor;
  if (ed.ann && ed.cover === false) {
    editor = null;
    ed.wrap.remove();
    if (ed.coverEl) ed.coverEl.remove();
    const pg = B.pages[ed.pageIdx];
    B.pushHistory();
    if (pg) pg.anns = pg.anns.filter(a => a.id !== ed.ann.id);
    B.selectedId = null;
    if (B.multiSel) B.multiSel.delete(ed.ann.id);
    B.buildAnnotList(); B.drawOverlay();
    if (B.updateProps) B.updateProps();
    B.status('文字區塊已刪除');
    if (ed.onCommit) ed.onCommit(ed.pageIdx);
    return true;
  }
  if (!ed.ann && !ed.cover) { commitEditor(false); return true; }
  ed.el.innerText = '';
  commitEditor(true);
  return true;
}

window.TextEdit = { ensureBlocks, blockAt, openEditor, commitEditor, deleteEditing, openInlineAt, openInlineNew, openInlineCover, openInlineAnn, annRect,
  get editor() { return editor; },
  get blocks() { return blocks; } };
