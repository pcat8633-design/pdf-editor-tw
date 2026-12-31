/* 繁中 PDF 編輯器 v3 - 全工具 UX 操作方式對齊（比照參考編輯器工作流程）
   選取控制點（八點縮放/旋轉/端點/頂點）、右鍵選單、方向鍵微移、Ctrl+拖曳複製、
   Ctrl+滾輪縮放、手形平移、縮放工具、編輯物件（既有圖片）、縮圖多選、搜尋 Enter 下一筆。 */
(function () {
  'use strict';
  const B = new Proxy({}, { get: (_, k) => window.AppBridge ? window.AppBridge[k] : undefined, set: (_, k, v) => { if (window.AppBridge) window.AppBridge[k] = v; return true; } });
  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));

  /* ---------- 游標形狀 + 狀態列提示 ---------- */
  const CURSORS = {
    select: 'default', editannot: 'default', hand: 'grab', zoomtool: 'zoom-in', textsel: 'text', edittext: 'text',
    text: 'text', typewriter: 'text', cover: 'text', highlight: 'text', underline: 'text',
    strikeout: 'text', editobjects: 'default', formfield: 'crosshair', measure: 'crosshair',
    measureArea: 'crosshair', perimeter: 'crosshair'
  };
  const HINTS = {
    select: '選取工具：點物件選取，空白拖曳圈選多條線/箭頭/註解（Shift 拖曳加選），拖曳移動，控制點縮放，方向鍵微移',
    editannot: '編輯註解工具：點選註解編輯，拖曳移動，控制點縮放，右鍵選單，屬性面板調整',
    hand: '手形：拖曳平移頁面',
    zoomtool: '縮放：框選放大，Alt+點選縮小',
    editobjects: '編輯物件：點頁面文字、線條/形狀或圖片自動辨識並編輯，空白拖曳圈選多選',
    edittext: '編輯文字：移到文字上框出區塊，點一下原地編輯',
    text: '新增文字：點空白處直接打字，或拖曳框出寬度',
    formfield: '表單欄位：拖曳畫出欄位範圍即建立',
    highlight: '螢光筆：拖曳經過文字即標記', underline: '底線：拖曳經過文字即標記', strikethrough: '刪除線：拖曳經過文字即標記', textsel: '選取文字：拖曳流動選取，雙擊選詞，三擊選行，Ctrl+A 全頁'
  };
  document.addEventListener('click', e => {
    const btn = e.target.closest('[data-tool]');
    if (!btn) return;
    const t = btn.dataset.tool;
    const ov = $('#overlay');
    if (ov) ov.style.cursor = CURSORS[t] || 'crosshair';
    if (HINTS[t]) B.status(HINTS[t]);
  });

  /* ---------- 選取控制點 ---------- */
  // 注意：註解的 points 是 [x, y] 陣列（app.js/export-core 一致），不是 {x, y} 物件
  const ptX = p => Array.isArray(p) ? p[0] : p.x;
  const ptY = p => Array.isArray(p) ? p[1] : p.y;
  function bbox(a) {
    if (a.rects && a.rects.length) {
      const xs = a.rects.flatMap(r => [r.x, r.x + r.w]);
      const ys = a.rects.flatMap(r => [r.y, r.y + r.h]);
      return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    }
    if (a.points && a.points.length && a.type !== 'cloud') {
      const xs = a.points.map(ptX), ys = a.points.map(ptY);
      const b = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
      if (a.type === 'callout' && a.x != null)
        return { x: a.x, y: a.y, w: a.w || 100, h: a.h || 40 }; // 只框文字框，不含引線目標
      return b;
    }
    if (a.x1 != null) return { x: Math.min(a.x1, a.x2), y: Math.min(a.y1, a.y2), w: Math.abs(a.x2 - a.x1), h: Math.abs(a.y2 - a.y1) };
    if ((a.type === 'text' || a.type === 'typewriter') && a.yTop != null) {
      const lines = String(a.text || '').split('\n').length;
      const h = lines * (a.size || 16) * (a.lineSpacing || 1.35);
      return { x: a.x || 0, y: a.yTop - h, w: a.w || 300, h };
    }
    return { x: a.x || 0, y: a.y != null ? a.y : (a.yTop || 0) - (a.h || 30), w: a.w || 100, h: a.h || 30 };
  }
  // 與 app.js translateAnn 相同的平移語意
  function translate(a, dx, dy) {
    if (a.rects) a.rects = a.rects.map(r => ({ ...r, x: r.x + dx, y: r.y + dy }));
    if (a.points) a.points = a.points.map(p => [ptX(p) + dx, ptY(p) + dy]);
    if (a.x != null && (!(a.points && a.type !== 'callout') || a.type === 'cloud')) a.x += dx;
    if (a.type === 'text' || a.type === 'typewriter') { if (a.yTop != null) a.yTop += dy; }
    else if (a.y != null && (!(a.points && a.type !== 'callout') || a.type === 'cloud')) a.y += dy;
    if (a.x1 != null) { a.x1 += dx; a.x2 += dx; a.y1 += dy; a.y2 += dy; }
  }
  function duplicate(a, dx, dy) {
    const c = JSON.parse(JSON.stringify(a));
    if (c.type === 'table') { delete c._restoredRect; delete c._restoredData; }
    c.id = Date.now() + Math.random();
    translate(c, dx, dy);
    return c;
  }
  function selectedAnn() {
    if (!window.AppBridge) return null;
    const p = B.pages && B.pages[B.current];
    if (!p || B.selectedId == null) return null;
    return (p.anns || []).find(a => a.id === B.selectedId) || null;
  }
  let handleLayer = null;
  let lastHandleKey = null, lastHandleAnn = null;
  function ensureLayer() {
    if (handleLayer && document.body.contains(handleLayer)) return handleLayer;
    handleLayer = document.createElement('div');
    handleLayer.id = 'ux-handles';
    handleLayer.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:30;';
    const holder = $('#page-holder');
    if (holder) { holder.style.position = 'relative'; holder.appendChild(handleLayer); }
    return handleLayer;
  }
  function drawHandles() {
    const layer = ensureLayer();
    const a = selectedAnn();
    if (!a || !['select','editobjects','editannot','callout'].includes(B.tool)) {
      if (layer.innerHTML) layer.innerHTML = '';
      lastHandleKey = null; lastHandleAnn = null;
      return;
    }
    const bb = bbox(a);
    /* 定時重畫只在狀態真的變了才重建控制點：每 400ms 無條件重建會在
       拖曳/懸停中把手換掉。物件身分也入 key，Undo 還原出新物件時
       控制點閉包才不會指到舊物件。 */
    const dims = B.curDims || {};
    const key = [a.id, a.type, B.tool, B.current, B.scale, B.viewMode,
      dims.w, dims.h, dims.rot, bb.x, bb.y, bb.w, bb.h,
      a.points ? a.points.length : 0].join('|');
    if (key === lastHandleKey && a === lastHandleAnn && layer.children.length) return;
    lastHandleKey = key; lastHandleAnn = a;
    layer.innerHTML = '';
    const tl = B.pdfToView(bb.x, bb.y + bb.h);
    const br = B.pdfToView(bb.x + bb.w, bb.y);
    const box = document.createElement('div');
    box.style.cssText = `position:absolute;left:${tl[0]}px;top:${tl[1]}px;width:${br[0] - tl[0]}px;height:${br[1] - tl[1]}px;border:1.5px solid #1565c0;pointer-events:none;`;
    layer.appendChild(box);
    const pts = [];
    // 端點/頂點把手（points 為 [x, y] 陣列）
    if ((a.type === 'line' || a.type === 'arrow') && a.points && a.points.length >= 2) {
      pts.push({ kind: 'vertex', i: 0, x: ptX(a.points[0]), y: ptY(a.points[0]) },
               { kind: 'vertex', i: 1, x: ptX(a.points[1]), y: ptY(a.points[1]) });
    } else if (a.x1 != null) pts.push({ kind: 'end1', x: a.x1, y: a.y1 }, { kind: 'end2', x: a.x2, y: a.y2 });
    else if (a.points && a.points.length && a.points.length <= 40 &&
             !['callout', 'cloud'].includes(a.type) && a.w == null) {
      a.points.forEach((p, i) => pts.push({ kind: 'vertex', i, x: ptX(p), y: ptY(p) }));
    } else {
      const cx = bb.x + bb.w / 2, cy = bb.y + bb.h / 2;
      [[bb.x, bb.y + bb.h, 'nw'], [cx, bb.y + bb.h, 'n'], [bb.x + bb.w, bb.y + bb.h, 'ne'],
       [bb.x, cy, 'w'], [bb.x + bb.w, cy, 'e'],
       [bb.x, bb.y, 'sw'], [cx, bb.y, 's'], [bb.x + bb.w, bb.y, 'se']]
        .forEach(([x, y, dir]) => pts.push({ kind: 'resize', dir, x, y }));
      if (a.type !== 'table')
        pts.push({ kind: 'rotate', x: cx, y: bb.y + bb.h + 24 / B.scale });
    }
    pts.forEach(pt => {
      const v = B.pdfToView(pt.x, pt.y);
      const h = document.createElement('div');
      const isRot = pt.kind === 'rotate';
      h.style.cssText = `position:absolute;left:${v[0] - 5}px;top:${v[1] - 5}px;width:10px;height:10px;background:${isRot ? '#ff9800' : '#fff'};border:1.5px solid #1565c0;border-radius:${isRot ? '50%' : '2px'};pointer-events:auto;cursor:${isRot ? 'grab' : ({n:'ns-resize',s:'ns-resize',e:'ew-resize',w:'ew-resize',ne:'nesw-resize',sw:'nesw-resize',nw:'nwse-resize',se:'nwse-resize'}[pt.dir] || 'nwse-resize')};z-index:31;`;
      h.title = isRot ? '拖曳旋轉' : '拖曳調整大小（上下左右/四角）';
      h.dataset.handleDir = pt.dir || pt.kind;
      h.addEventListener('pointerdown', e => startHandleDrag(e, a, pt, bb));
      layer.appendChild(h);
    });
  }
  function startHandleDrag(e, a, pt, bb0) {
    e.preventDefault(); e.stopPropagation();
    const orig = JSON.parse(JSON.stringify(a));
    const ratio = bb0.h ? bb0.w / bb0.h : 1;
    let historyPushed = false; // 真的拖動了才寫歷史，點一下控制點不污染 Undo
    const move = ev => {
      const rect = $('#overlay').getBoundingClientRect();
      const pv = B.viewToPdf(ev.clientX - rect.left, ev.clientY - rect.top);
      const p = { x: pv[0], y: pv[1] };
      if (!historyPushed) {
        if (Math.hypot(p.x - pt.x, p.y - pt.y) < 0.5) return;
        B.pushHistory(); // 此時 a 尚未被本次拖曳修改，快照即拖動前狀態
        historyPushed = true;
      }
      if (pt.kind === 'end1') { a.x1 = p.x; a.y1 = p.y; }
      else if (pt.kind === 'end2') { a.x2 = p.x; a.y2 = p.y; }
      else if (pt.kind === 'vertex') { a.points[pt.i] = [p.x, p.y]; }
      else if (pt.kind === 'rotate') {
        const c = bbox(orig);
        const ang = Math.atan2(p.y - (c.y + c.h / 2), p.x - (c.x + c.w / 2)) * 180 / Math.PI - 90;
        a.rotation = Math.round(ang / (ev.shiftKey ? 15 : 1)) * (ev.shiftKey ? 15 : 1);
      } else if (pt.kind === 'resize') {
        let { x, y, w, h } = bbox(orig);
        if (pt.dir.includes('e')) w = Math.max(8, p.x - x);
        if (pt.dir.includes('w')) { const nx = Math.min(p.x, x + w - 8); w = w + (x - nx); x = nx; }
        if (pt.dir.includes('n')) h = Math.max(8, p.y - y);
        if (pt.dir.includes('s')) { const ny = Math.min(p.y, y + h - 8); h = h + (y - ny); y = ny; }
        if (ev.shiftKey && pt.dir.length === 2) {
          /* Shift+角點等比例：以對角為錨，寬決定高（或高決定寬，取變化大者） */
          const ob = bbox(orig);
          const anchorX = pt.dir.includes('e') ? ob.x : ob.x + ob.w;
          const anchorY = pt.dir.includes('n') ? ob.y : ob.y + ob.h;
          if (Math.abs(w - ob.w) >= Math.abs(h - ob.h) * ratio) h = w / ratio;
          else w = h * ratio;
          w = Math.max(8, w); h = Math.max(8, h);
          x = pt.dir.includes('e') ? anchorX : anchorX - w;
          y = pt.dir.includes('n') ? anchorY : anchorY - h;
        }
        if (a.points && a.points.length && !['callout', 'cloud'].includes(a.type) && orig.w == null) {
          const ob = bbox(orig);
          a.points = orig.points.map(q => [
            x + (ptX(q) - ob.x) * (ob.w ? w / ob.w : 1),
            y + (ptY(q) - ob.y) * (ob.h ? h / ob.h : 1)
          ]);
        } else {
          if (a.type === 'table' && window.TableCore && orig.cols) {
            const ob2 = bbox(orig);
            a.cols = orig.cols.map(v => Math.max(8, v * (ob2.w ? w / ob2.w : 1)));
            a.rows = orig.rows.map(v => Math.max(8, v * (ob2.h ? h / ob2.h : 1)));
          }
          a.x = x; a.y = y; a.w = w; a.h = h;
          if (a.type === 'table' && window.TableCore) window.TableCore.syncSize(a);
          if (a.yTop != null) a.yTop = y + h;
          if (a.type === 'cloud' && a.points && a.points.length) a.points = [[x, y]];
          // callout 只改註解框，目標點 points[0] 不動
        }
      }
      B.drawOverlay(); drawHandles();
    };
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      B.drawOverlay(); drawHandles(); B.updateProps();
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  }
  setInterval(drawHandles, 400);
  document.addEventListener('pointerup', () => setTimeout(drawHandles, 30));

  /* ---------- 右鍵選單 ---------- */
  let menu = null;
  function closeMenu() { if (menu) { menu.remove(); menu = null; } }
  function showMenu(x, y, items) {
    closeMenu();
    menu = document.createElement('div');
    menu.className = 'ux-menu';
    menu.style.cssText = `position:fixed;left:${x}px;top:${y}px;z-index:999;background:var(--panel,#fff);color:inherit;border:1px solid #888;border-radius:6px;box-shadow:0 4px 16px rgba(0,0,0,.3);padding:4px 0;min-width:160px;font-size:12.5px;`;
    const fillMenu = (box, list) => list.forEach(it => {
      if (it === '-') { const hr = document.createElement('hr'); hr.style.margin = '4px 0'; box.appendChild(hr); return; }
      const d = document.createElement('div');
      d.className = 'ux-menu-item';
      d.textContent = it.label + (it.children ? '　▸' : '');
      d.style.cssText = 'padding:6px 14px;cursor:pointer;white-space:nowrap;position:relative;';
      d.addEventListener('mouseenter', () => {
        d.style.background = 'rgba(21,101,192,.15)';
        box.querySelectorAll(':scope > .ux-menu-item > .ux-submenu').forEach(sub => {
          if (sub.parentElement !== d) sub.remove();
        });
        if (it.children && !d.querySelector('.ux-submenu')) {
          const sub = document.createElement('div');
          sub.className = 'ux-submenu';
          sub.style.cssText = 'position:absolute;left:100%;top:-5px;z-index:1000;background:var(--panel,#fff);color:inherit;border:1px solid #888;border-radius:6px;box-shadow:0 4px 16px rgba(0,0,0,.3);padding:4px 0;min-width:190px;';
          fillMenu(sub, it.children);
          d.appendChild(sub);
          const r = sub.getBoundingClientRect();
          if (r.right > innerWidth) { sub.style.left = 'auto'; sub.style.right = '100%'; }
          if (r.bottom > innerHeight) sub.style.top = (innerHeight - r.bottom - 8) + 'px';
        }
      });
      d.addEventListener('mouseleave', () => d.style.background = '');
      d.addEventListener('click', e => {
        if (it.children) { e.stopPropagation(); d.dispatchEvent(new MouseEvent('mouseenter')); return; }
        closeMenu(); it.fn();
      });
      box.appendChild(d);
    });
    fillMenu(menu, items);
    document.body.appendChild(menu);
    const r = menu.getBoundingClientRect();
    if (r.right > innerWidth) menu.style.left = (innerWidth - r.width - 8) + 'px';
    if (r.bottom > innerHeight) menu.style.top = (innerHeight - r.height - 8) + 'px';
  }
  document.addEventListener('click', closeMenu);
  const TEXT_ANN = ['text','typewriter','textblock','cover','callout','note','stamp','placeholder','proof'];
  function annMenuItems(a, editCtx) {
    // #92 逐功能補齊：以註解實際所在頁為準（雙頁右頁/連續捲動不再複製到目前頁）
    const pageIdx = editCtx && editCtx.pageIdx != null ? editCtx.pageIdx
      : (B.pages || []).findIndex(pg => (pg.anns || []).includes(a));
    const page = B.pages && B.pages[pageIdx >= 0 ? pageIdx : B.current];
    const redraw = () => { B.drawOverlay();
      if (window.ScrollView) window.ScrollView.refreshAnns(); drawHandles(); };
    const moveZ = dir => () => {
      if (!page) return;
      B.pushHistory();
      const i = page.anns.indexOf(a);
      if (i < 0) return;
      page.anns.splice(i, 1);
      if (dir === 'top') page.anns.push(a);
      else if (dir === 'bottom') page.anns.unshift(a);
      else if (dir === 'up') page.anns.splice(Math.min(page.anns.length, i + 1), 0, a);
      else page.anns.splice(Math.max(0, i - 1), 0, a);
      redraw(); B.buildAnnotList();
    };
    const focusProp = id => () => { B.updateProps();
      const el = document.getElementById(id);
      if (el) { el.focus({ preventScroll: true }); if (el.select) el.select(); } };
    const items = [
      ...(TEXT_ANN.includes(a.type)
        ? [{ label: '編輯文字', fn: () => B.inlineEditAnn &&
            B.inlineEditAnn(pageIdx >= 0 ? pageIdx : B.current, a, editCtx || {}) }, '-']
        : []),
      { label: '複製', fn: () => { if (!page) return; B.pushHistory();
          const c = duplicate(a, 14, -14); page.anns.push(c);
          B.selectedId = c.id; B.multiSel.clear(); B.multiSel.add(c.id);
          redraw(); B.buildAnnotList(); B.updateProps(); } },
      ...((a.dataUrl && a.w > 0 && a.h > 0)
        ? [{ label: '複製圖片（保留大小）',
             fn: () => B.actions.copyImage && B.actions.copyImage() }] : []),
      { label: '剪下', fn: () => B.actions.cutAnn && B.actions.cutAnn() },
      { label: '刪除', fn: () => B.deleteSelected() },
      { label: '屬性（右側面板）', fn: () => B.updateProps() },
      '-',
      { label: '複製樣式', fn: () => B.actions.copyStyle && B.actions.copyStyle() },
      { label: '套用樣式', fn: () => B.actions.pasteStyle && B.actions.pasteStyle() },
      ...((a.points || ['image','signature','imageedit','stamp'].includes(a.type))
        ? [{ label: '旋轉 15°', fn: () => B.actions.rotateAnn && B.actions.rotateAnn() }] : []),
      ...((a.points || a.rects)
        ? [{ label: '水平翻轉', fn: () => B.actions.flipAnn && B.actions.flipAnn() }] : []),
      '-',
      { label: '移到最上層', fn: moveZ('top') },
      { label: '上移一層', fn: moveZ('up') },
      { label: '下移一層', fn: moveZ('down') },
      { label: '移到最下層', fn: moveZ('bottom') }
    ];
    if (a.type === 'callout')
      items.push('-',
        { label: '箭頭樣式…', fn: focusProp('prop-arrow-style') },
        { label: '箭頭大小…', fn: focusProp('prop-arrow-size-num') },
        { label: '引線線型…', fn: focusProp('prop-leader-style') },
        { label: '標註樣式庫…', fn: () => B.actions.calloutStyles && B.actions.calloutStyles() });
    if (a.type === 'arrow')
      items.push('-',
        { label: '箭頭樣式…', fn: focusProp('prop-arrow-style') },
        { label: '箭頭大小…', fn: focusProp('prop-arrow-size-num') });
    if (a.type === 'link') {
      items.push('-',
        a.url
          ? { label: '開啟連結', fn: () => window.api.openExternal(a.url) }
          : { label: '跳到第 ' + ((a.targetPage || 0) + 1) + ' 頁',
              fn: () => B.goPage(a.targetPage || 0) },
        { label: '編輯連結目標', fn: focusProp(a.url ? 'prop-url' : 'prop-targetpage') });
    }
    if (a.type === 'attachment')
      items.push('-', { label: '另存附件…', fn: async () => {
          if (!a.fileDataUrl) { B.status('此附件無可另存資料'); return; }
          const bytes = Uint8Array.from(atob(a.fileDataUrl.split(',')[1]),
            c => c.charCodeAt(0));
          await window.api.saveFile(bytes, a.fileName || '附件');
        } });
    if (a.type === 'barcode')
      items.push('-', { label: '編輯條碼內容', fn: focusProp('prop-text') });
    if (a.type === 'formfield')
      items.push('-', { label: '編輯欄位屬性', fn: focusProp('prop-fname') });
    if (a.type === 'measure')
      items.push('-', { label: '編輯測量標籤', fn: focusProp('prop-text') });
    if (['image','imageedit','signature','stamp'].includes(a.type)) {
      items.push('-',
        { label: '轉成 CAD 圖塊…', fn: () => {
            if (!a.dataUrl) { B.status('此圖片無法擷取像素，無法轉成 CAD 圖塊'); return; }
            if (B.actions.pdfImageToCadBlock)
              B.actions.pdfImageToCadBlock(a.dataUrl, pageIdx >= 0 ? pageIdx : B.current);
          } },
        ...(a.dataUrl && window.ImageEditor
          ? [{ label: '編輯圖片…', fn: () => window.ImageEditor.open(a, redraw) }] : []),
        { label: '取代圖片…', fn: async () => {
            const f = await window.api.openImage();
            if (!f) return;
            B.pushHistory();
            a.dataUrl = f.dataUrl;
            if (a.type === 'stamp') a.text = '';
            redraw();
          } },
        { label: '擷取/另存圖片…', fn: async () => {
            if (!a.dataUrl) { B.status('此圖片無可擷取資料'); return; }
            const bytes = Uint8Array.from(atob(a.dataUrl.split(',')[1]), c => c.charCodeAt(0));
            await window.api.saveFile(bytes, '擷取圖片.png');
          } },
        { label: '裁切（縮小顯示範圍）', fn: () => { B.pushHistory(); a.w *= 0.8; a.h *= 0.8; redraw(); B.status('已裁切顯示範圍，可用控制點再調整'); } });
    }
    return items;
  }
  let ctxSeq = 0; /* 右鍵非同步競態：快速連點捨棄過期選單 */
  document.addEventListener('contextmenu', e => {
    const seq = ++ctxSeq;
    const thumb = e.target.closest('.thumb');
    const thumbPane = e.target.closest('#side-thumbs');
    const bm = e.target.closest('#outline-list li, .outline-item');
    const annItem = e.target.closest('#annot-list li, .annot-item');
    /* 縮圖右鍵新增：空白頁（選尺寸）/插入圖片/插入 PDF，插在該頁之後；
       右鍵點窗格空白處（截圖情境）以前跳系統選單，現在同樣給選單、插在文件最後 */
    const insertItems = (after, where) => [
      { label: '新增空白頁（' + where + '）', children: [
        { label: '與此頁相同', fn: () => B.actions.blank && B.actions.blank(after, 'same') },
        ...((window.V8Core && window.V8Core.PAGE_SIZES) || []).map(z =>
          ({ label: z.label, fn: () => B.actions.blank && B.actions.blank(after, z.kind) })),
        { label: '自訂尺寸…', fn: () => B.actions.blank && B.actions.blank(after, 'custom') }
      ] },
      { label: '插入圖片為新頁面（' + where + '）…',
        fn: () => B.actions.insertImageAt && B.actions.insertImageAt(after) },
      { label: '插入 PDF（' + where + '）…',
        fn: () => B.actions.insertPdfAt && B.actions.insertPdfAt(after) }
    ];
    if (thumbPane && !thumb && !e.target.closest('.thumb-tools')) {
      e.preventDefault();
      if (!B.pages || !B.pages.length) { B.status('請先開啟或建立 PDF'); return; }
      showMenu(e.clientX, e.clientY, [
        ...(B.actions.hasPageClipboard && B.actions.hasPageClipboard()
          ? [{ label: '貼上頁面',
              fn: () => B.actions.pastePages && B.actions.pastePages(B.pages.length) }, '-'] : []),
        ...insertItems(B.pages.length - 1, '文件最後')]);
      return;
    }
    if (thumb) {
      e.preventDefault();
      const idx = $$('.thumb').indexOf(thumb);
      B.goPage(idx);
      /* #353 多選中右鍵＝整批；右鍵未選頁＝只該頁 */
      const selIdx = thumbSel.has(idx) && thumbSel.size >= 1
        ? [...thumbSel].sort((a, b) => a - b) : [idx];
      thumbPaneFocus = true;
      const otherDocs = (B.docs || []).map((d, di) => ({ d, di }))
        .filter(x => x.di !== B.activeDoc);
      const crossItems = [
        { label: '複製頁面',
          fn: () => B.actions.copyPages && B.actions.copyPages(selIdx) },
        { label: '剪下頁面',
          fn: () => B.actions.cutPages && B.actions.cutPages(selIdx) },
        ...(B.actions.hasPageClipboard && B.actions.hasPageClipboard()
          ? [{ label: '貼上頁面',
              fn: () => B.actions.pastePages && B.actions.pastePages(idx + 1) }] : []),
        ...(otherDocs.length ? [{ label: '複製到其他文件',
          children: otherDocs.flatMap(x => [
            { label: x.d.name + '（文件最後）',
              fn: () => B.actions.copyPagesToDoc && B.actions.copyPagesToDoc(selIdx, x.di, null) },
            { label: x.d.name + '（其目前頁之後）',
              fn: () => B.actions.copyPagesToDoc &&
                B.actions.copyPagesToDoc(selIdx, x.di, (x.d.current || 0) + 1) }
          ]) }] : [])
      ];
      showMenu(e.clientX, e.clientY, [
        ...crossItems,
        '-',
        ...insertItems(idx, '在此頁後'),
        '-',
        { label: '旋轉此頁', fn: () => B.actions.rotate && B.actions.rotate() },
        { label: '刪除頁面', fn: () => B.actions.deletePages && B.actions.deletePages(selIdx) },
        { label: '擷取頁面…', fn: () => B.actions.extract && B.actions.extract() },
        { label: '取代頁面…', fn: () => B.actions.replacePage && B.actions.replacePage() },
        '-',
        { label: '交換頁面…', fn: () => B.actions.v6SwapPages && B.actions.v6SwapPages() },
        { label: '反轉頁序…', fn: () => B.actions.v6ReversePages && B.actions.v6ReversePages() },
        { label: '正規化尺寸…', fn: () => B.actions.v6Normalize && B.actions.v6Normalize() },
        { label: '光柵化此頁…', fn: () => B.actions.v6Rasterize && B.actions.v6Rasterize() },
        { label: '找重複頁…', fn: () => B.actions.v6FindDup && B.actions.v6FindDup() },
        '-',
        { label: '裁切頁面…', fn: () => { B.goPage(idx); B.actions.cropSplit && B.actions.cropSplit('crop'); } },
        { label: '分割頁面…', fn: () => { B.goPage(idx); B.actions.cropSplit && B.actions.cropSplit('split'); } },
        { label: '調整頁面尺寸…', fn: () => B.actions.v6Normalize && B.actions.v6Normalize() },
        { label: '頁面屬性', fn: () => B.actions.pageProperties && B.actions.pageProperties(idx) }
      ]);
      return;
    }
    if (bm) {
      e.preventDefault();
      const bmIdx = bm.dataset && bm.dataset.bmIndex != null ? parseInt(bm.dataset.bmIndex, 10) : -1;
      if (bmIdx >= 0 && B.selectedBookmark !== undefined) B.selectedBookmark = bmIdx;
      showMenu(e.clientX, e.clientY, [
        { label: '新增書籤', fn: () => B.actions.addBookmark && B.actions.addBookmark() },
        { label: '書籤改名', fn: () => B.actions.renameBookmark && B.actions.renameBookmark() },
        { label: '刪除書籤', fn: () => B.actions.deleteBookmark && B.actions.deleteBookmark() },
        '-',
        { label: '由標題產生書籤…', fn: () => B.actions.v6BmFromHeadings && B.actions.v6BmFromHeadings() },
        { label: '尋找取代標題…', fn: () => B.actions.v6BmFindReplace && B.actions.v6BmFindReplace() },
        { label: '展開/收合全部', fn: () => B.actions.v6BmExpand && B.actions.v6BmExpand() },
        { label: '驗證書籤…', fn: () => B.actions.v6BmValidate && B.actions.v6BmValidate() },
        { label: '匯出書籤…', fn: () => B.actions.v6BmExport && B.actions.v6BmExport() }
      ]);
      return;
    }
    if (annItem) {
      e.preventDefault();
      const a = selectedAnn();
      if (a) showMenu(e.clientX, e.clientY, annMenuItems(a));
      return;
    }
    const scrollHolder = e.target.closest && e.target.closest('#scroll-view .scroll-page, .split-cont-page');
    if (e.target.id === 'overlay' || e.target.id === 'overlay2' || scrollHolder) {
      e.preventDefault();
      const rect = e.target.getBoundingClientRect();
      const isAlt = e.target.id === 'overlay2' || !!scrollHolder;
      const pageIdx = e.target.id === 'overlay2' ? B.secondPageIndex()
        : scrollHolder ? Number(scrollHolder.dataset.idx || B.current) : B.current;
      const holder = scrollHolder || (e.target.id === 'overlay2' ? $('#page-holder2') : $('#page-holder'));
      const scaleVal = scrollHolder && scrollHolder.closest('#scroll-view') && window.ScrollView ? window.ScrollView.getScale() : B.scale;
      const pv = isAlt && B.viewToPdfAlt
        ? B.viewToPdfAlt(e.clientX - rect.left, e.clientY - rect.top, B.pages[pageIdx], scaleVal)
        : B.viewToPdf(e.clientX - rect.left, e.clientY - rect.top);
    const p = { x: pv[0], y: pv[1] };
      const page = B.pages && B.pages[pageIdx];
      const sel = B.selection;
      const selSeg = sel && (sel.pageRects && sel.pageRects.length
        ? sel.pageRects.find(s => s.page === pageIdx)
        : (sel.page === pageIdx ? sel : null));
      if (selSeg &&
          selSeg.rects.some(r => p.x >= r.x - 2 && p.x <= r.x + r.w + 2 && p.y >= r.y - 2 && p.y <= r.y + r.h + 2)) {
        showMenu(e.clientX, e.clientY, [
          { label: '複製選取文字', fn: () => B.actions.copySel && B.actions.copySel() },
          '-',
          { label: '螢光筆標記', fn: () => B.actions.hlSel && B.actions.hlSel() },
          { label: '底線標記', fn: () => B.actions.ulSel && B.actions.ulSel() },
          { label: '刪除線標記', fn: () => B.actions.stSel && B.actions.stSel() },
          { label: '對選取文字加註解', fn: () => B.actions.noteSel && B.actions.noteSel() },
          { label: '加入書籤', fn: () => B.actions.addBookmarkFromSelection && B.actions.addBookmarkFromSelection({ page: pageIdx, y: p.y }) },
          { label: '翻譯選取文字', fn: () => B.actions.v10TranslateSelection && B.actions.v10TranslateSelection() },
          '-',
          { label: '全選本頁文字', fn: () => B.selectAllText && B.selectAllText() }
        ]);
        return;
      }
      const hit = page && (page.anns || []).slice().reverse().find(a => {
        const bb = bbox(a);
        return p.x >= bb.x - 4 && p.x <= bb.x + bb.w + 4 && p.y >= bb.y - 4 && p.y <= bb.y + bb.h + 4;
      });
      if (hit) {
        B.selectedId = hit.id; B.multiSel.clear(); B.multiSel.add(hit.id);
        B.drawOverlay(); B.updateProps(); drawHandles();
        showMenu(e.clientX, e.clientY, annMenuItems(hit,
          { pageIdx, holder, scaleVal, clientX: e.clientX, clientY: e.clientY,
            onCommit: () => { B.drawOverlay();
              if (window.ScrollView) window.ScrollView.refreshAnns(); } }));
      } else {
        const genericItems = [
          { label: '貼上（圖片/文字）', fn: () => B.actions.pasteClipboard && B.actions.pasteClipboard(pageIdx, p.x, p.y) },
          { label: '貼上註解', fn: () => B.actions.pasteAnn && B.actions.pasteAnn() },
          { label: '加入書籤', fn: () => B.actions.addBookmarkFromSelection && B.actions.addBookmarkFromSelection({ page: pageIdx, y: p.y }) },
          { label: '翻譯本頁', fn: () => B.actions.v10TranslatePage && B.actions.v10TranslatePage() },
          { label: '全選註解', fn: () => B.actions.selectAllAnns && B.actions.selectAllAnns() },
          '-',
          { label: '符合頁面', fn: () => B.actions.fitP && B.actions.fitP() },
          { label: '實際大小', fn: () => B.actions.actualSize && B.actions.actualSize() },
          { label: '連續捲動', fn: () => { if (window.__scrollModeCtl) window.__scrollModeCtl.enter(); } }
        ];
        /* 右鍵落在 PDF 內嵌圖片（尚未選取成註解）或整頁圖片上：
           選單最上方給「轉成 CAD 圖塊」，擷取該圖片像素轉換，
           不刪、不覆寫原 PDF。偵測失敗就只顯示一般選單。 */
        (async () => {
          let imgHit = null, wholePageDataUrl = null;
          try {
            if (page && page.imageDataUrl) wholePageDataUrl = page.imageDataUrl;
            else {
              const imgs = await pageImages(pageIdx);
              imgHit = imgs.slice().reverse().find(im =>
                p.x >= im.x && p.x <= im.x + im.w && p.y >= im.y && p.y <= im.y + im.h) || null;
            }
          } catch (err) { imgHit = null; }
          if (seq !== ctxSeq) return; /* 已有更新的右鍵事件，捨棄過期選單 */
          if (!imgHit && !wholePageDataUrl) {
            showMenu(e.clientX, e.clientY, genericItems);
            return;
          }
          showMenu(e.clientX, e.clientY, [
            { label: '轉成 CAD 圖塊…', fn: async () => {
                const dataUrl = wholePageDataUrl ||
                  await extractImageDataUrl(imgHit.page, imgHit.name);
                if (!dataUrl) {
                  B.status('此圖片無法擷取像素，無法轉成 CAD 圖塊');
                  return;
                }
                if (B.actions.pdfImageToCadBlock)
                  B.actions.pdfImageToCadBlock(dataUrl, pageIdx);
              } },
            ...(imgHit ? [{ label: '選取此圖片',
              fn: () => editObjectAtPage(pageIdx, p.x, p.y, {}) }] : []),
            '-',
            ...genericItems
          ]);
        })();
      }
    }
  });

  /* #463 複驗：拖曳註解跨過介面文字會產生視窗文字選取，下一次拖曳
     被原生 HTML5 拖曳（dragstart）劫持、pointercancel 後拖不動，
     Ctrl+X 也誤走文字複製。頁面區不做原生拖曳，一律擋 dragstart，
     註解拖曳走 pointer 事件。 */
  document.addEventListener('dragstart', e => {
    if (e.target.closest && e.target.closest('#overlay, #overlay2, #scroll-view, .split-cont-page'))
      e.preventDefault();
  });

  /* ---------- 鍵盤：方向鍵微移 / Esc / Ctrl+D ---------- */
  document.addEventListener('keydown', e => {
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable) return;
    if (!$('#modal-back').hidden) return;
    const a = selectedAnn();
    /* Ctrl+C 優先序：文字選取/圖片註解 > 多選頁面 > 目前頁
       （wang 實機：縮圖多選還在時複製文字，貼上卻變頁面標記，
       真因舊優先序多選頁面壓過文字、標記寫入系統剪貼簿蓋掉文字）。
       有文字/圖片選取就不攔截，交 app.js 複製文字/圖片。
       輸入框/彈窗中維持原生（上方已 return）。 */
    const inThumbs = thumbSel.size > 0 || thumbPaneFocus ||
      (e.target.closest && e.target.closest('#side-thumbs'));
    const textSel = (B.selection && B.selection.text) ||
      (window.getSelection && String(window.getSelection()).trim());
    /* #463 複驗：雙頁右頁/分割區選取的註解不在目前頁，selectedAnn()
       只找目前頁會回 null，舊判定把 Ctrl+C/X 誤當剪/複製目前頁。
       任一頁有選取註解（selectedId/multiSel）就不走頁面剪貼簿，
       除非使用者正在縮圖區操作（inThumbs 優先剪頁面）。 */
    const annSel = !!(a || B.multiSel.size ||
      (B.selectedId != null && B.pages && B.pages.some(pg =>
        (pg.anns || []).some(x => x.id === B.selectedId))));
    const pageCopy = B.pages && B.pages.length && !textSel &&
      !(a && a.dataUrl) &&
      (thumbSel.size > 0 || inThumbs || !annSel);
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && pageCopy) {
      e.preventDefault();
      const sel = thumbSel.size ? [...thumbSel].sort((x, y) => x - y) : [B.current];
      if (B.actions.copyPages) B.actions.copyPages(sel);
      return;
    }
    /* #460 Ctrl+C 複製選取註解（圖片單選走 app.js 系統剪貼簿，
       多選/一般註解走註解剪貼簿，Ctrl+V 貼到上下頁） */
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && !textSel &&
        annSel && !(a && a.dataUrl && B.multiSel.size <= 1)) {
      e.preventDefault();
      if (B.actions.copyAnn) B.actions.copyAnn();
      return;
    }
    /* #460 Ctrl+X 剪下：優先序比照 Ctrl+C（縮圖區剪頁面、
       選取註解/圖片剪註解、文字選取只能複製） */
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'x') {
      if (textSel) {
        e.preventDefault();
        if (B.actions.copySel) B.actions.copySel();
        B.status('原文文字不能剪下，已複製到剪貼簿');
        return;
      }
      const pageCut = B.pages && B.pages.length &&
        (thumbSel.size > 0 || inThumbs || !annSel);
      e.preventDefault();
      if (pageCut) {
        const sel = thumbSel.size ? [...thumbSel].sort((x, y) => x - y) : [B.current];
        if (B.actions.cutPages) B.actions.cutPages(sel);
        thumbSel.clear(); paintThumbSel();
      } else if (B.actions.cutAnn) B.actions.cutAnn();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
      e.preventDefault();
      /* 一律以系統剪貼簿實際內容決定貼文字/圖片/頁面，
         縮圖焦點不再強制貼頁面（複製文字後在縮圖區貼上要貼文字）。 */
      if (B.actions.pasteClipboard) B.actions.pasteClipboard();
      return;
    }
    if (e.key === 'Escape') {
      if (B.tool !== 'select') B.setTool('select');
      B.selectedId = null; B.multiSel.clear(); B.selectedVector = null;
      if (B.updateProps) B.updateProps();
      /* Esc 取消縮圖多選（wang 實機：多選無法取消、Esc 沒用。
         真因：Esc 只清註解/文字選取，沒清 thumbSel） */
      if (thumbSel.size) {
        thumbSel.clear(); thumbAnchor = -1; paintThumbSel();
        B.status('已取消多選');
      }
      if (B.clearTextSelection) B.clearTextSelection();
      B.drawOverlay(); drawHandles();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && a) {
      e.preventDefault();
      const copyItem = annMenuItems(a).find(it => it.label === '複製');
      if (copyItem) copyItem.fn();
      return;
    }
    if ((B.selectedVectors || []).length && e.key.startsWith('Arrow')) {
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? step : e.key === 'ArrowDown' ? -step : 0;
      B.pushHistory();
      /* #430 方向鍵一次移動整組多選（線+箭頭+已多選註解） */
      B.selectedVectors.forEach(sv => {
        const cur = B.vectorEditOf(B.pages[sv.pageIdx], sv.shape.index);
        B.applyVectorEdit(sv.pageIdx, sv.shape, {
          dx: (cur.dx || 0) + dx, dy: (cur.dy || 0) + dy });
      });
      const page = B.pages && B.pages[B.current];
      if (page && B.multiSel.size)
        (page.anns || []).filter(x => B.multiSel.has(x.id))
          .forEach(x => translate(x, dx, dy));
      B.drawOverlay(); drawHandles(); return;
    }
    if (a && e.key.startsWith('Arrow')) {
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? step : e.key === 'ArrowDown' ? -step : 0;
      const page = B.pages && B.pages[B.current];
      B.pushHistory();
      (page.anns || []).filter(x => B.multiSel.has(x.id) || x.id === a.id)
        .forEach(x => translate(x, dx, dy));
      B.drawOverlay(); drawHandles();
    }
  });

  /* ---------- Ctrl+拖曳複製 / 手形平移 / 縮放工具 / 編輯物件 ---------- */
  let panDrag = null, zoomDrag = null;
  // 物件拖曳（Ctrl+拖曳複製、編輯物件按住直接拖共用）：
  // 移動超過門檻才真正開始；複製與移動是同一個 Undo 步驟；點一下不複製、不寫歷史
  let objDrag = null;
  function pdfPoint(e) {
    const rect = $('#overlay').getBoundingClientRect();
    const pv = B.viewToPdf(e.clientX - rect.left, e.clientY - rect.top);
    return { x: pv[0], y: pv[1] };
  }
  function hitAnn(e) {
    const p = pdfPoint(e);
    const page = B.pages && B.pages[B.current];
    if (!page) return null;
    return (page.anns || []).slice().reverse().find(a => {
      const bb = bbox(a);
      return p.x >= bb.x - 4 && p.x <= bb.x + bb.w + 4 && p.y >= bb.y - 4 && p.y <= bb.y + bb.h + 4;
    }) || null;
  }
  const SHAPE_TOOLS = ['rect','ellipse','cloud','line','arrow','freehand','polygon','polyline'];
  document.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    if (e.target.id !== 'overlay') return;
    // 既有向量選取：控制點縮放 / 框內拖曳移動（編輯內容與形狀工具皆可）
    /* 上層註解優先：點在註解上時不讓已選底層向量接管拖曳/縮放，
       交給 app.js 註解拖曳（與 app.js pointerdown 的 hitTest 守衛成對）。 */
    if (B.selectedVector && B.selectedVector.pageIdx === B.current && !hitAnn(e) &&
        (B.tool === 'editobjects' || B.tool === 'select' || SHAPE_TOOLS.includes(B.tool))) {
      const sv = B.selectedVector, pg = B.pages[sv.pageIdx], sh = sv.shape;
      const edit0 = B.vectorEditOf(pg, sh.index);
      const b = B.vectorBBox(sh, edit0);
      const p0 = pdfPoint(e);
      const tol = 8 / Math.max(B.scale, 0.5);
      /* #406 端點/中點控制點（比照參考影片）：端點拖曳改形狀、
         開放線條中點拖曳移動整條、封閉形狀/圓形邊中點調整該邊。 */
      const handles = B.vectorHandles ? B.vectorHandles(sh, edit0) : [];
      const hitHandle = handles
        .map(h => ({ h, d: Math.hypot(p0.x - h.x, p0.y - h.y) }))
        .filter(x => x.d <= tol).sort((a, b2) => a.d - b2.d)[0];
      const flatPts = [];
      (sh.segments || []).forEach(seg => (seg.pts || []).forEach(pt =>
        flatPts.push({ seg, pt })));
      if (hitHandle && hitHandle.h.kind === 'endpoint' && !hitHandle.h.curve) {
        const nodeIdx = hitHandle.h.nodeIdx;
        e.preventDefault(); e.stopPropagation();
        let pushed = false;
        /* 先把目前顯示座標（含既有縮放）烘成 points，拖端點才不會
           因 scale 被 points 取代而整條跳回原尺寸。 */
        const basePoints = flatPts.map((f, i) => {
          const q = B.vectorDisplayPoint(sh, edit0, f.pt, i);
          return [q[0] - (edit0.dx || 0), q[1] - (edit0.dy || 0)];
        });
        const move = ev => {
          const p = pdfPoint(ev);
          if (!pushed) { B.pushHistory(); pushed = true; }
          const pts = basePoints.map(q => q.slice());
          pts[nodeIdx] = [p.x - (edit0.dx || 0), p.y - (edit0.dy || 0)];
          B.applyVectorEdit(sv.pageIdx, sh,
            { points: pts, scaleX: 1, scaleY: 1 });
          B.drawOverlay();
        };
        const up = () => { document.removeEventListener('pointermove', move);
          document.removeEventListener('pointerup', up); B.drawOverlay();
          if (B.updateProps) B.updateProps();
          if (pushed) B.status('端點已移動，存檔時真改寫內容串流'); };
        document.addEventListener('pointermove', move);
        document.addEventListener('pointerup', up);
        return;
      }
      const hitDir = hitHandle && hitHandle.h.dir ? [hitHandle.h.dir] : null;
      const inside = B.vectorDragHit ? B.vectorDragHit(p0.x, p0.y)
        : (p0.x>=b.x-tol && p0.x<=b.x+b.w+tol && p0.y>=b.y-tol && p0.y<=b.y+b.h+tol);
      if (hitDir || inside) {
        e.preventDefault(); e.stopPropagation();
        const additiveAtDown = !!(e.shiftKey || e.ctrlKey || e.metaKey);
        const hitItem = (B.selectedVectors || []).find(x =>
          B.vectorDragHit && B.vectorDragHit(p0.x, p0.y, x.shape)) || sv;
        /* #430 整組快照：拖任一已選線/箭頭，全部同量移動；
           已多選的註解（箭頭標註等）也一起。 */
        const group = (B.selectedVectors || []).map(x => ({
          pageIdx: x.pageIdx, shape: x.shape,
          edit0: B.vectorEditOf(B.pages[x.pageIdx], x.shape.index) }));
        const groupAnns = (pg.anns || []).filter(x => B.multiSel.has(x.id));
        let lastDelta = [0, 0];
        let pushed = false;
        const move = ev => {
          const p = pdfPoint(ev);
          if (!pushed) { if (Math.hypot(p.x-p0.x,p.y-p0.y)<0.5) return; B.pushHistory(); pushed=true; }
          const [ox,oy,ow,oh] = sh.bbox;
          let patch;
          if (!hitDir) patch = { dx:(edit0.dx||0)+(p.x-p0.x), dy:(edit0.dy||0)+(p.y-p0.y) };
          else {
            const dir = hitDir[0];
            let dx = edit0.dx||0, dy = edit0.dy||0;
            let sx = edit0.scaleX!=null?edit0.scaleX:1, sy = edit0.scaleY!=null?edit0.scaleY:1;
            const right = ox+ow*sx+dx, top = oy+oh*sy+dy;
            if (dir.includes('e') && ow>0) sx = Math.max(0.02,(p.x-(ox+dx))/ow);
            if (dir.includes('w') && ow>0) { sx = Math.max(0.02,(right-p.x)/ow); dx = p.x-ox; }
            if (dir.includes('n') && oh>0) sy = Math.max(0.02,(p.y-(oy+dy))/oh);
            if (dir.includes('s') && oh>0) { sy = Math.max(0.02,(top-p.y)/oh); dy = p.y-oy; }
            if (ev.shiftKey && dir.length===2 && ow>0 && oh>0) {
              const k = Math.max(sx,sy); sx=k; sy=k;
              if (dir.includes('w')) dx = right-ow*sx-ox;
              if (dir.includes('s')) dy = top-oh*sy-oy;
            }
            if (edit0.points) {
              /* 已改端點的形狀以 points 為準，縮放改為變換 points，
                 否則 scale 被 points 蓋掉、拖邊中點看似沒作用。 */
              const bb0 = B.vectorBBox(sh, edit0);
              const tw = dir.includes('e') ? Math.max(1, p.x - bb0.x)
                : dir.includes('w') ? Math.max(1, bb0.x + bb0.w - p.x) : bb0.w;
              const th = dir.includes('n') ? Math.max(1, p.y - bb0.y)
                : dir.includes('s') ? Math.max(1, bb0.y + bb0.h - p.y) : bb0.h;
              const kx = bb0.w > 0.1 ? tw / bb0.w : 1;
              const ky = bb0.h > 0.1 ? th / bb0.h : 1;
              const nx = dir.includes('w') ? p.x : bb0.x;
              const ny = dir.includes('s') ? p.y : bb0.y;
              patch = { points: edit0.points.map(q => [
                nx + (q[0] + (edit0.dx || 0) - bb0.x) * kx - (edit0.dx || 0),
                ny + (q[1] + (edit0.dy || 0) - bb0.y) * ky - (edit0.dy || 0)]) };
            } else patch = { dx, dy, scaleX:sx, scaleY:sy };
          }
          if (!hitDir && group.length + groupAnns.length > 1) {
            const ddx = p.x - p0.x, ddy = p.y - p0.y;
            group.forEach(g => B.applyVectorEdit(g.pageIdx, g.shape, {
              dx: (g.edit0.dx || 0) + ddx, dy: (g.edit0.dy || 0) + ddy }));
            groupAnns.forEach(x => translate(x, ddx - lastDelta[0], ddy - lastDelta[1]));
            lastDelta = [ddx, ddy];
          } else B.applyVectorEdit(sv.pageIdx, sh, patch);
          B.drawOverlay();
        };
        const up = () => { document.removeEventListener('pointermove',move);
          document.removeEventListener('pointerup',up);
          if (!pushed && !hitDir && additiveAtDown) {
            /* Shift/Ctrl 點已選物件但沒拖動＝取消該物件多選 */
            B.selectVector(hitItem.pageIdx, hitItem.shape, { additive: true });
            B.status('已多選 ' + ((B.selectedVectors || []).length + B.multiSel.size) +
              ' 個物件，拖曳任一個一起移動');
          } else if (!pushed && !hitDir &&
              group.length + groupAnns.length > 1) {
            /* #469 一般點一下已多選線（沒拖動）收合為單選，
               與拖曳整組移動分開判定。 */
            B.selectVector(hitItem.pageIdx, hitItem.shape);
            B.status('已選取既有向量形狀：拖端點改形狀、拖中點/線身移動、Shift/Ctrl 點選多條線/箭頭一起移動、Delete 刪除');
          }
          B.drawOverlay();
          if (B.updateProps) B.updateProps();
          if (pushed) B.status(group.length + groupAnns.length > 1 && !hitDir
            ? '已一起移動 ' + (group.length + groupAnns.length) + ' 個物件，存檔時真改寫內容串流'
            : '向量線條已移動/調整（原處無殘留），存檔時真改寫內容串流'); };
        document.addEventListener('pointermove',move);
        document.addEventListener('pointerup',up);
        return;
      }
    }
    // 形狀/選取工具點一下既有線條=選取（拖曳仍畫新形狀/選文字）
    // #378：wang 用一般選取點 CAD 線沒反應，舊版只有編輯內容工具能選。
    // 上層已有註解時註解優先，不可讓底層 PDF 向量框搶走選取與縮放控制點。
    if ((SHAPE_TOOLS.includes(B.tool) || B.tool === 'select') && B.pickVectorAt && !hitAnn(e)) {
      const start = { x:e.clientX, y:e.clientY }, p0 = pdfPoint(e);
      const additive = !!(e.shiftKey || e.ctrlKey || e.metaKey);
      const up = async ev => {
        document.removeEventListener('pointerup',up);
        if (Math.hypot(ev.clientX-start.x,ev.clientY-start.y)>4) return;
        if (B.tool === 'select' && B.selectedId != null) return;
        try {
          const sh = await B.pickVectorAt(B.current,p0.x,p0.y,B.scale);
          if (sh && !sh.hasClip) {
            if (B.tool === 'select' && B.selectedId != null) return;
            B.selectVector(B.current,sh,{ additive });
            if (window.V8Layer) { B.showSide('content');
              await window.V8Layer.buildContentTreePane(B.current);
              window.V8Layer.renderShapeEditor(B.pages[B.current],sh); B.drawOverlay(); }
            B.status((B.selectedVectors || []).length > 1
              ? '已多選 ' + B.selectedVectors.length + ' 個線條／箭頭：拖曳任一個一起移動，Shift/Ctrl 點選增減'
              : '已選取既有向量形狀：拖端點改形狀、拖中點/線身移動、Shift/Ctrl 點選多條線/箭頭一起移動、Delete 刪除');
          }
        } catch(err) {}
      };
      document.addEventListener('pointerup',up);
    }
    if (B.tool === 'hand') {
      panDrag = { x: e.clientX, y: e.clientY, sl: $('#viewer-wrap').scrollLeft, st: $('#viewer-wrap').scrollTop };
      $('#overlay').style.cursor = 'grabbing';
      e.preventDefault(); e.stopPropagation();
      return;
    }
    if (B.tool === 'zoomtool') {
      e.preventDefault(); e.stopPropagation();
      if (e.altKey) { B.setScale(B.scale / 1.4, { anchorClient: [e.clientX, e.clientY] }); return; }
      zoomDrag = { x: e.clientX, y: e.clientY };
      return;
    }
    if (B.tool === 'editobjects' || B.tool === 'editimage') {
      e.preventDefault(); e.stopPropagation();
      const pending = { startX: e.clientX, startY: e.clientY, startPdf: pdfPoint(e), down: true };
      const onUp = () => { pending.down = false; document.removeEventListener('pointerup', onUp); };
      document.addEventListener('pointerup', onUp);
      /* #465 編輯物件空白拖曳圈選；點一下仍走原本辨識編輯 */
      if (B.tool === 'editobjects' && !hitAnn(e) && B.marqueeSelectObjects) {
        const startPdf = pending.startPdf;
        const additive = !!(e.shiftKey || e.ctrlKey || e.metaKey);
        const move = ev => {
          const p = pdfPoint(ev);
          const r = { x: Math.min(startPdf.x, p.x), y: Math.min(startPdf.y, p.y),
            w: Math.abs(p.x - startPdf.x), h: Math.abs(p.y - startPdf.y) };
          if ((r.w > 2 || r.h > 2) && B.setMarqueeDraft) B.setMarqueeDraft(r);
        };
        const up = async ev => {
          document.removeEventListener('pointermove', move);
          document.removeEventListener('pointerup', up);
          if (B.setMarqueeDraft) B.setMarqueeDraft(null);
          const p = pdfPoint(ev);
          const r = { x: Math.min(startPdf.x, p.x), y: Math.min(startPdf.y, p.y),
            w: Math.abs(p.x - startPdf.x), h: Math.abs(p.y - startPdf.y) };
          if (r.w >= 4 && r.h >= 4)
            await B.marqueeSelectObjects(B.current, r, { additive });
          B.drawOverlay(); drawHandles(); B.updateProps();
        };
        document.addEventListener('pointermove', move);
        document.addEventListener('pointerup', up);
      }
      editObjectAt(e, pending, B.tool === 'editimage');
      return;
    }
    if ((B.tool === 'select' || B.tool === 'editannot') && (e.ctrlKey || e.metaKey)) {
      const hit = hitAnn(e);
      if (!hit) return; // Ctrl+點空白：交給一般選取邏輯（取消選取），不複製
      e.preventDefault(); e.stopPropagation();
      const page = B.pages[B.current];
      const group = (B.multiSel.size > 1 && B.multiSel.has(hit.id))
        ? page.anns.filter(a => B.multiSel.has(a.id)) : [hit];
      B.selectedId = hit.id;
      if (group.length === 1) { B.multiSel.clear(); B.multiSel.add(hit.id); }
      B.drawOverlay(); B.updateProps(); drawHandles();
      const startPdf = pdfPoint(e);
      objDrag = { startX: e.clientX, startY: e.clientY, lastPdf: startPdf,
        copyFrom: group, targets: null, started: false, historyPushed: false,
        fromIdx: B.current,
        grab: [startPdf.x - B.annAnchor(hit)[0], startPdf.y - B.annAnchor(hit)[1]] };
    }
  }, true);
  document.addEventListener('pointermove', e => {
    if (panDrag) {
      $('#viewer-wrap').scrollLeft = panDrag.sl - (e.clientX - panDrag.x);
      $('#viewer-wrap').scrollTop = panDrag.st - (e.clientY - panDrag.y);
    }
    if (objDrag) {
      if (!objDrag.started) {
        if (Math.hypot(e.clientX - objDrag.startX, e.clientY - objDrag.startY) < 4) return;
        objDrag.started = true;
        if (objDrag.copyFrom) {
          B.pushHistory();
          const page = B.pages[B.current];
          objDrag.targets = objDrag.copyFrom.map(a => duplicate(a, 0, 0));
          objDrag.targets.forEach(c => page.anns.push(c));
          B.selectedId = objDrag.targets[objDrag.targets.length - 1].id;
          B.multiSel.clear();
          objDrag.targets.forEach(c => B.multiSel.add(c.id));
          B.buildAnnotList();
          B.status('已複製物件，拖曳到想要的位置放開');
        } else if (!objDrag.historyPushed) {
          B.pushHistory();
          objDrag.historyPushed = true;
        }
      }
      const p = pdfPoint(e);
      const dx = p.x - objDrag.lastPdf.x, dy = p.y - objDrag.lastPdf.y;
      if (dx || dy) {
        (objDrag.targets || []).forEach(a => translate(a, dx, dy));
        objDrag.lastPdf = p;
        B.drawOverlay(); if (objDrag.onMove) objDrag.onMove(); drawHandles();
      }
    }
  });
  document.addEventListener('pointerup', e => {
    if (objDrag) {
      const wasStarted = objDrag.started;
      const od = objDrag;
      objDrag = null;
      if (wasStarted) {
        /* #461 放開落在另一頁/拖出上下緣＝移到上下頁 */
        if (od.targets && od.targets.length && od.grab && B.annDropTarget) {
          const p = pdfPoint(e);
          const t = B.annDropTarget(od.targets[0], od.fromIdx, p.x, p.y,
            od.grab[0], od.grab[1], e.clientX, e.clientY);
          if (t) B.moveAnnsToPage(od.targets, od.fromIdx, t.idx, t.px, t.py,
            od.grab[0], od.grab[1]);
        }
        B.drawOverlay(); drawHandles(); B.updateProps();
        if (od.onMove) od.onMove();
      }
    }
    if (panDrag) { panDrag = null; $('#overlay').style.cursor = 'grab'; }
    if (zoomDrag) {
      const w = Math.abs(e.clientX - zoomDrag.x);
      const h = Math.abs(e.clientY - zoomDrag.y);
      const wrap = $('#viewer-wrap');
      const anchorClient = [(e.clientX + zoomDrag.x) / 2, (e.clientY + zoomDrag.y) / 2];
      if (w > 30 && h > 20) {
        const factor = Math.min(wrap.clientWidth / w, wrap.clientHeight / h) * 0.95;
        B.setScale(B.scale * Math.max(1.05, factor), { anchorClient });
      } else if (w > 30) {
        B.setScale(B.scale * Math.max(1.2, wrap.clientWidth / w), { anchorClient });
      } else {
        B.setScale(B.scale * 1.4, { anchorClient: [e.clientX, e.clientY] });
      }
      zoomDrag = null;
    }
  });
  /* 滾輪：Ctrl+滾輪縮放（錨點=滑鼠）；plain 滾輪先捲動頁面內容，
     捲到底/頂（或頁面整頁可見無可捲）再滾就翻上下頁（單頁/雙頁/分割）。
     連續捲動模式有自己的捲動容器，不在此翻頁。 */
  let wheelAcc = 0, wheelAccDir = 0, wheelAccAt = 0, wheelTurnAt = 0;
  /* 連續/分割 Ctrl+滾輪 capture 先攔：只縮放目前模式，絕不跳單頁，
     也避免 WebView 把 Ctrl+滾輪當瀏覽器頁面縮放。stopPropagation 防重複縮放。 */
  document.addEventListener('wheel', e => {
    if (!(e.ctrlKey || e.metaKey) || !e.target.closest) return;
    const inScroll = e.target.closest('#scroll-view');
    const inSplit = e.target.closest('#split-pane') || e.target.closest('.split-cont');
    if (!inScroll && !inSplit) return;
    e.preventDefault(); e.stopPropagation();
    const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
    const factor = Math.max(0.5, Math.min(2, Math.exp(-dy * 0.0011)));
    if (inScroll && window.ScrollView) window.ScrollView.zoomBy(factor);
    else if (inSplit && B.setScale) B.setScale(B.scale * factor,
      { clientX: e.clientX, clientY: e.clientY });
  }, { passive: false, capture: true });
  document.addEventListener('wheel', e => {
    if (!e.target.closest || !e.target.closest('#viewer-wrap')) return;
    if (e.target.closest('#scroll-view')) return; // 連續捲動自行處理（capture 攔截見下）
    if (e.target.closest('#split-pane') || e.target.closest('.split-cont')) return; // 分割/分割連續自行捲動
    const dy = e.deltaMode === 1 ? e.deltaY * 33 : (e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY);
    if (e.ctrlKey || e.metaKey) {
      if (!e.target.closest('#viewer')) return;
      e.preventDefault();
      const smooth = !(B.store && B.store.prefs && B.store.prefs.smoothZoom === false);
      const factor = smooth
        ? Math.max(0.5, Math.min(2, Math.exp(-dy * 0.0011)))
        : (dy < 0 ? 1.25 : 1 / 1.25); // 非平滑：固定級距
      B.setScale(B.scale * factor, { wheelFactor: factor, clientX: e.clientX, clientY: e.clientY });
      return;
    }
    if (!B.pages || !B.pages.length || Math.abs(dy) < 1) return;
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return; // 水平滾輪交給原生水平捲動
    const wrap = B.viewMode === 'split' ? $('#viewer') : $('#viewer-wrap');
    const maxTop = Math.max(0, wrap.scrollHeight - wrap.clientHeight);
    const dir = dy > 0 ? 1 : -1;
    const atEdge = dir > 0 ? wrap.scrollTop >= maxTop - 2 : wrap.scrollTop <= 2;
    if (!atEdge) { wheelAcc = 0; return; } // 內容還可捲：原生捲動
    const now = Date.now();
    if (now - wheelTurnAt < 500) { e.preventDefault(); return; } // 翻頁後冷卻，避免一串 tick 跳多頁
    if (wheelAccDir !== dir || now - wheelAccAt > 450) { wheelAcc = 0; wheelAccDir = dir; }
    wheelAccAt = now;
    wheelAcc += Math.abs(dy);
    e.preventDefault();
    if (wheelAcc < 50) return; // 觸控板小量累積到門檻才翻，避免誤觸
    wheelAcc = 0;
    const step = B.viewMode === 'two' ? 2 : 1;
    const target = B.current + dir * step;
    if (target < 0 || target >= B.pages.length) {
      B.status(dir > 0 ? '已是最後一頁' : '已是第一頁');
      return;
    }
    wheelTurnAt = now;
    Promise.resolve(B.goPage(target)).then(() => {
      if (dir < 0) {
        // 往上翻：落在上一頁底部接續閱讀（等 fit 重算後再定位）
        setTimeout(() => {
          if (B.current === target) wrap.scrollTop = Math.max(0, wrap.scrollHeight - wrap.clientHeight);
        }, 140);
      }
    });
  }, { passive: false });

  /* ---------- 編輯物件：偵測既有圖片 ---------- */
  async function pageImages(pageIdx) {
    const pg = B.pages[pageIdx == null ? B.current : pageIdx];
    if (!pg || pg.blank || pg.imageDataUrl || !B.sources[pg.src]) return [];
    const src = B.sources[pg.src];
    const page = await src.doc.getPage(pg.srcIndex + 1);
    const ops = await page.getOperatorList();
    const OPS = window.pdfjsLib.OPS;
    let ctm = [1, 0, 0, 1, 0, 0];
    const stack = [];
    const mul = (m, n) => [
      m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
      m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
      m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]
    ];
    const imgs = [];
    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i], args = ops.argsArray[i];
      if (fn === OPS.save) stack.push(ctm.slice());
      else if (fn === OPS.restore) ctm = stack.pop() || ctm;
      else if (fn === OPS.transform) ctm = mul(args, ctm);
      else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject || fn === OPS.paintImageMaskXObject) {
        const corners = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => [
          ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]
        ]);
        const xs = corners.map(c => c[0]), ys = corners.map(c => c[1]);
        imgs.push({
          name: args[0],
          x: Math.min(...xs), y: Math.min(...ys),
          w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys),
          page
        });
      }
    }
    return imgs;
  }
  async function extractImageDataUrl(page, name) {
    return new Promise(resolve => {
      let done = false;
      const finish = v => { if (!done) { done = true; resolve(v); } };
      setTimeout(() => finish(null), 3000);
      try {
        const store = (page.commonObjs && page.commonObjs.has(name))
          ? page.commonObjs : page.objs;
        store.get(name, img => {
          try {
            if (!img || !img.width) return finish(null);
            const c = document.createElement('canvas');
            c.width = img.width; c.height = img.height;
            const ctx = c.getContext('2d');
            if (img.bitmap) ctx.drawImage(img.bitmap, 0, 0);
            else if (img.data) {
              const id = ctx.createImageData(img.width, img.height);
              const ch = img.data.length / (img.width * img.height);
              for (let i = 0, j = 0; i < img.data.length; i += ch, j += 4) {
                id.data[j] = img.data[i];
                id.data[j + 1] = ch > 1 ? img.data[i + 1] : img.data[i];
                id.data[j + 2] = ch > 2 ? img.data[i + 2] : img.data[i];
                id.data[j + 3] = ch > 3 ? img.data[i + 3] : 255;
              }
              ctx.putImageData(id, 0, 0);
            } else return finish(null);
            finish(c.toDataURL('image/png'));
          } catch (err) { finish(null); }
        });
      } catch (err) { finish(null); }
    });
  }
  /* #415 編輯／移動既有圖片時遮原圖要用底下真實背景，不能填白框：
     選取當下以原頁渲染＋原圖 alpha 反解背景（不透明處以邊緣擴散），
     存 ann.bgPatch 供畫面預覽與存檔備援路徑使用。非同步擷取，
     完成前預覽不填白（寧可短暫透出原圖也不出現白底方框）。 */
  async function captureImageBgPatch(pageIdx, ann) {
    if (!ann || ann.type !== 'imageedit' || !ann.orig || !ann.dataUrl) return;
    if (ann.bgPatch || ann._bgCapturing) return;
    if (!window.ImageCore || !B.renderPageToCanvas || !B.pdfToViewAlt) return;
    ann._bgCapturing = true;
    try {
      const page = B.pages[pageIdx];
      if (!page) return;
      const o = ann.orig;
      /* #451 貼片解析度要夠：舊上限 2 倍/長邊 1200px，放大顯示時
         貼片內文字被拉伸平滑變模糊（wang：移動無人機圖片後
         Skydio X2E 文字模糊）。提高到 4 倍/長邊 1800px。 */
      const rs = Math.max(0.5, Math.min(4, 1800 / Math.max(o.w, o.h, 1)));
      const { canvas } = await B.renderPageToCanvas(page, rs);
      const c1 = B.pdfToViewAlt(o.x, o.y, page, rs);
      const c2 = B.pdfToViewAlt(o.x + o.w, o.y + o.h, page, rs);
      const vx0 = Math.min(c1[0], c2[0]), vy0 = Math.min(c1[1], c2[1]);
      const vw = Math.abs(c2[0] - c1[0]), vh = Math.abs(c2[1] - c1[1]);
      const m = Math.round(14 * rs); // 邊緣取樣帶：不透明圖靠它擴散背景
      const cx0 = Math.max(0, Math.floor(vx0 - m)), cy0 = Math.max(0, Math.floor(vy0 - m));
      const cx1 = Math.min(canvas.width, Math.ceil(vx0 + vw + m));
      const cy1 = Math.min(canvas.height, Math.ceil(vy0 + vh + m));
      const cw = cx1 - cx0, ch = cy1 - cy0;
      if (cw < 2 || ch < 2) return;
      const patch = document.createElement('canvas');
      patch.width = cw; patch.height = ch;
      const pctx = patch.getContext('2d', { willReadFrequently: true });
      pctx.drawImage(canvas, cx0, cy0, cw, ch, 0, 0, cw, ch);
      const rendered = pctx.getImageData(0, 0, cw, ch);
      const img = await B.loadImage(ann.dataUrl);
      const ic = document.createElement('canvas');
      ic.width = cw; ic.height = ch;
      const ictx = ic.getContext('2d', { willReadFrequently: true });
      ictx.drawImage(img, vx0 - cx0, vy0 - cy0, vw, vh);
      const imgData = ictx.getImageData(0, 0, cw, ch);
      ann.origHasAlpha = window.ImageCore.hasAlphaPixels(imgData.data);
      const bg = window.ImageCore.reconstructBackground(
        rendered.data, imgData.data, cw, ch);
      pctx.putImageData(new ImageData(bg, cw, ch), 0, 0);
      /* #451 邊距只用於取樣/擴散，存下來的貼片裁回原圖範圍：
         舊版整片（含 14pt 邊距）畫到畫面與存檔備援，原圖旁邊的
         向量文字被低解析點陣圖蓋住而模糊。裁回原圖後旁邊文字
         不受影響，貼片只遮原圖本身。 */
      const cropX = Math.max(0, Math.min(cw - 1, Math.round(vx0 - cx0)));
      const cropY = Math.max(0, Math.min(ch - 1, Math.round(vy0 - cy0)));
      const cropW = Math.max(1, Math.min(cw - cropX, Math.round(vw)));
      const cropH = Math.max(1, Math.min(ch - cropY, Math.round(vh)));
      const cropped = document.createElement('canvas');
      cropped.width = cropW; cropped.height = cropH;
      cropped.getContext('2d').drawImage(patch, cropX, cropY, cropW, cropH,
        0, 0, cropW, cropH);
      /* patch 在 PDF 座標的位置（rot 0 時精確；旋轉頁以包圍框近似，
         與既有遮蓋繪製一致） */
      const pA = B.viewToPdfAlt(cx0 + cropX, cy0 + cropY, page, rs);
      const pB = B.viewToPdfAlt(cx0 + cropX + cropW, cy0 + cropY + cropH,
        page, rs);
      ann.bgPatchRect = {
        x: Math.min(pA[0], pB[0]), y: Math.min(pA[1], pB[1]),
        w: Math.abs(pB[0] - pA[0]), h: Math.abs(pB[1] - pA[1])
      };
      ann.bgPatch = cropped.toDataURL('image/png');
      B.drawOverlay();
    } catch (e) { /* 擷取失敗：預覽不填白，存檔走底層替換 */ }
    finally { delete ann._bgCapturing; }
  }
  async function editObjectAtPage(pageIdx, px, py, opts) {
    opts = opts || {};
    if (!B.pages.length) { B.status('請先開啟 PDF'); return null; }
    const page = B.pages[pageIdx];
    if (!page) return null;
    const redraw = () => { if (opts.onCommit) opts.onCommit(); else B.drawOverlay(); };
    const armDrag = (ann, historyPushed) => {
      if (opts.pending && opts.pending.down) {
        objDrag = { startX: opts.pending.startX, startY: opts.pending.startY,
          lastPdf: opts.pending.startPdf, copyFrom: null, targets: [ann],
          started: false, historyPushed, fromIdx: pageIdx,
          grab: [opts.pending.startPdf.x - B.annAnchor(ann)[0],
            opts.pending.startPdf.y - B.annAnchor(ann)[1]],
          onMove: opts.onCommit || null };
      }
    };
    const existing = (page.anns || []).slice().reverse().find(a =>
      (a.type === 'imageedit' || a.type === 'image') &&
      px >= a.x && px <= a.x + a.w && py >= a.y && py <= a.y + a.h);
    if (existing) {
      captureImageBgPatch(pageIdx, existing);
      B.selectedId = existing.id; B.multiSel.clear(); B.multiSel.add(existing.id);
      B.setTool('select'); redraw(); B.updateProps(); drawHandles();
      B.status('已選取第 ' + (pageIdx + 1) + ' 頁圖片：拖曳移動、拉角縮放（Shift 等比例）、橘色把手旋轉、右鍵更多功能');
      if (opts.openEditor && window.ImageEditor) {
        window.ImageEditor.open(existing, opts.onCommit);
        return { ann: existing, created: false };
      }
      armDrag(existing, false);
      return { ann: existing, created: false };
    }
    B.status('偵測第 ' + (pageIdx + 1) + ' 頁圖片中…');
    const imgs = await pageImages(pageIdx);
    const hit = imgs.slice().reverse().find(im =>
      px >= im.x && px <= im.x + im.w && py >= im.y && py <= im.y + im.h);
    if (!hit) {
      B.status('第 ' + (pageIdx + 1) + ' 頁此處沒有圖片物件（本頁共 ' + imgs.length + ' 張圖片）');
      return null;
    }
    const dataUrl = await extractImageDataUrl(hit.page, hit.name);
    /* #415 只是選取既有圖片不算編輯：不 pushHistory（snapshot 會標
       dirty），記原圖指紋供未編輯判定；真的拖曳移動時才寫歷史。 */
    const ann = {
      id: Date.now() + Math.random(), type: 'imageedit',
      x: hit.x, y: hit.y, w: hit.w, h: hit.h,
      orig: { x: hit.x, y: hit.y, w: hit.w, h: hit.h },
      dataUrl, opacity: 1, rotation: 0,
      origDataHash: dataUrl && window.ImageCore
        ? window.ImageCore.dataUrlHash(dataUrl) : null
    };
    page.anns.push(ann);
    captureImageBgPatch(pageIdx, ann);
    B.selectedId = ann.id; B.multiSel.clear(); B.multiSel.add(ann.id);
    B.setTool('select');
    redraw(); B.updateProps(); drawHandles();
    B.status(dataUrl
      ? '已選取第 ' + (pageIdx + 1) + ' 頁既有圖片：拖曳移動、拉角縮放、旋轉、右鍵取代/擷取/刪除（匯出時底層替換原圖）'
      : '已選取第 ' + (pageIdx + 1) + ' 頁圖片位置（無法擷取像素，可右鍵取代圖片或刪除）');
    if (opts.openEditor && window.ImageEditor) {
      window.ImageEditor.open(ann, opts.onCommit);
      return { ann, created: true };
    }
    armDrag(ann, false);
    return { ann, created: true };
  }
  async function editObjectAt(e, pending, openEditor) {
    const p = pdfPoint(e);
    if (!openEditor && B.smartEditObjectAt) {
      const res = await B.smartEditObjectAt(B.current, p.x, p.y, {
        holder: $('#page-holder'),
        scaleVal: B.scale,
        clientX: e.clientX,
        clientY: e.clientY,
        pending
      });
      if (res && res.kind === 'ann' && res.ann && pending && pending.down) {
        objDrag = {
          startX: pending.startX, startY: pending.startY,
          lastPdf: pending.startPdf, copyFrom: null, targets: [res.ann],
          started: false, historyPushed: false, onMove: null
        };
      }
      B.drawOverlay(); B.updateProps(); drawHandles();
      return res;
    }
    return editObjectAtPage(B.current, p.x, p.y, { pending, openEditor });
  }

  /* ---------- 縮圖多選（Ctrl 點選、Shift 範圍；#353 拖曳/複製整批） ---------- */
  const thumbSel = new Set();
  let thumbAnchor = -1;
  let thumbPaneFocus = false; /* 最近在縮圖區操作：鍵盤 Ctrl+C/V 複製貼上頁面 */
  document.addEventListener('pointerdown', e => {
    if (e.target.closest && e.target.closest('#side-thumbs')) thumbPaneFocus = true;
    else if (e.target.closest && e.target.closest('#viewer, #overlay, #overlay2, #scroll-view'))
      thumbPaneFocus = false;
  }, true);
  window.__thumbSel = thumbSel;
  const paintThumbSel = () => $$('.thumb').forEach((t, i) => {
    t.classList.toggle('thumb-selected', thumbSel.has(i));
    t.style.outline = thumbSel.has(i) ? '3px solid #1565c0' : '';
  });
  window.addEventListener('pdf-doc-changed', () => {
    thumbSel.clear(); thumbAnchor = -1;
  });
  /* Delete 鍵刪多頁：縮圖區操作中才觸發（capture 先攔，避免同時刪註解）；
     在編輯區按 Delete 仍是刪選取註解。至少保留一頁在 deletePages 守。 */
  document.addEventListener('keydown', e => {
    if (e.key !== 'Delete' || e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable) return;
    if (!($('#modal-back') && $('#modal-back').hidden)) return;
    if (!(thumbSel.size || thumbPaneFocus)) return;
    if (!B.pages || !B.pages.length) return;
    e.preventDefault(); e.stopPropagation();
    const sel = thumbSel.size ? [...thumbSel].sort((x, y) => x - y) : [B.current];
    if (B.actions.deletePages && B.actions.deletePages(sel)) {
      thumbSel.clear(); thumbAnchor = -1; paintThumbSel();
    }
  }, true);
  document.addEventListener('click', e => {
    const thumb = e.target.closest('.thumb');
    if (!thumb) {
      /* 點縮圖區空白取消多選 */
      if (e.target.closest && e.target.closest('#side-thumbs') &&
          !e.target.closest('.thumb-tools') && thumbSel.size) {
        thumbSel.clear(); thumbAnchor = -1; paintThumbSel();
        B.status('已取消多選');
      }
      return;
    }
    if (!(e.ctrlKey || e.metaKey || e.shiftKey)) {
      /* 單點＝選這一頁並設 Shift 範圍起點（先單點再 Shift 點＝整段多選，
         以前沒錨點，Shift 只加一頁，複製就只剩一頁） */
      thumbSel.clear(); thumbAnchor = $$('.thumb').indexOf(thumb);
      thumbPaneFocus = true; paintThumbSel();
      return;
    }
    e.preventDefault(); e.stopPropagation();
    const idx = $$('.thumb').indexOf(thumb);
    if (e.shiftKey && thumbAnchor >= 0) {
      const [a, b] = [Math.min(thumbAnchor, idx), Math.max(thumbAnchor, idx)];
      for (let i = a; i <= b; i++) thumbSel.add(i);
    } else if (thumbSel.has(idx)) { thumbSel.delete(idx); thumbAnchor = idx; }
    else { thumbSel.add(idx); thumbAnchor = idx; }
    paintThumbSel();
    B.status('已多選 ' + thumbSel.size + ' 頁（Ctrl+C 複製、Delete 刪除、拖到其他文件分頁複製過去）');
  }, true);

  /* ---------- 搜尋 Enter 下一筆 / Shift+Enter 上一筆 ---------- */
  let searchIdx = -1;
  document.addEventListener('keydown', e => {
    if (e.target.id !== 'search-input' || e.key !== 'Enter') return;
    const items = $$('#search-results .search-hit, #search-results li');
    if (!items.length) return;
    e.preventDefault();
    searchIdx = e.shiftKey
      ? (searchIdx - 1 + items.length) % items.length
      : (searchIdx + 1) % items.length;
    items.forEach((el, i) => el.style.background = i === searchIdx ? 'rgba(255,213,79,.6)' : '');
    items[searchIdx].click();
    items[searchIdx].scrollIntoView({ block: 'nearest' });
    B.status('搜尋結果 ' + (searchIdx + 1) + ' / ' + items.length);
  });

  /* ---------- 雙擊註解編輯屬性 ---------- */
  document.addEventListener('dblclick', e => {
    const scrollHolder = e.target.closest && e.target.closest('#scroll-view .scroll-page');
    if (e.target.id !== 'overlay' && e.target.id !== 'overlay2' && !scrollHolder) return;
    const pageIdx = e.target.id === 'overlay2' ? B.secondPageIndex()
      : scrollHolder ? Number(scrollHolder.dataset.idx || B.current) : B.current;
    const holder = scrollHolder || (e.target.id === 'overlay2' ? $('#page-holder2') : $('#page-holder'));
    const scaleVal = scrollHolder && window.ScrollView ? window.ScrollView.getScale() : B.scale;
    const rect = e.target.getBoundingClientRect();
    const pv = (e.target.id === 'overlay2' || scrollHolder) && B.viewToPdfAlt
      ? B.viewToPdfAlt(e.clientX - rect.left, e.clientY - rect.top, B.pages[pageIdx], scaleVal)
      : B.viewToPdf(e.clientX - rect.left, e.clientY - rect.top);
    const page = B.pages && B.pages[pageIdx];
    const hit = page && (page.anns || []).slice().reverse().find(a => {
      if (!TEXT_ANN.includes(a.type)) return false;
      const bb = bbox(a);
      return pv[0] >= bb.x - 4 && pv[0] <= bb.x + bb.w + 4 &&
             pv[1] >= bb.y - 4 && pv[1] <= bb.y + bb.h + 4;
    });
    if (hit && B.inlineEditAnn) {
      B.selectedId = hit.id;
      B.inlineEditAnn(pageIdx, hit, { holder, scaleVal,
        clientX: e.clientX, clientY: e.clientY,
        onCommit: () => { B.drawOverlay();
          if (window.ScrollView) window.ScrollView.refreshAnns(); } });
      return;
    }
    const a = selectedAnn();
    if (a) { B.updateProps(); B.status('在右側屬性面板編輯此物件，修改即時預覽'); }
  });

  window.UxLayer = { drawHandles, showMenu, pageImages, editObjectAtPage };
})();
