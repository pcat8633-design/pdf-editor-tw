/* 繁中 PDF 編輯器 v4 介面殼層：檔案後台（Backstage）、快速啟動（Quick Launch）、
   分割按鈕選單、左窗格圖示列、情境分頁（手工具/格式）、文件分頁右鍵選單、
   頁面導覽列與參考快捷鍵。只做介面行為，功能仍走 app.js/app3.js 既有 handler。 */
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const B = () => window.AppBridge;
  window.addEventListener('unhandledrejection', (e) => {
    const m = e.reason && e.reason.message ? e.reason.message : String(e.reason || '');
    if (m && B()) B().status('操作未完成：' + m);
  });
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---------- 檔案後台 ---------- */
  const backstage = $('#backstage');
  function populateRecent() {
    const list = $('#bs-recent-list');
    const recent = (B() && B().store && B().store.recent) || [];
    if (!recent.length) {
      list.innerHTML = '<p class="hint">尚無最近開啟的檔案。按左邊「開啟」選一份 PDF。</p>';
      return;
    }
    list.innerHTML = '';
    recent.forEach((r, i) => {
      const div = document.createElement('div');
      div.className = 'bs-recent-item';
      div.innerHTML = '<svg class="ic ic-sm" aria-hidden="true"><use href="#i-textdoc"/></svg>' +
        '<span>' + esc(r.name) + '</span><small>' + esc(r.path || '') + '</small>';
      div.addEventListener('click', () => {
        const sel = $('#recent-select');
        sel.value = String(i);
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        closeBackstage();
      });
      list.appendChild(div);
    });
  }
  function openBackstage() { populateRecent(); backstage.hidden = false; }
  function closeBackstage() { backstage.hidden = true; }
  document.addEventListener('click', (e) => {
    if (e.target.closest('.tab-file')) {
      e.preventDefault(); e.stopPropagation();
      openBackstage();
    }
  }, true);
  $('#bs-back').addEventListener('click', closeBackstage);
  $('#bs-exit').addEventListener('click', () => window.close());
  $$('#bs-nav .bs-item[data-bs]').forEach((b) => b.addEventListener('click', () => {
    $$('#bs-nav .bs-item').forEach((x) => x.classList.toggle('active', x === b));
    $$('.bs-page').forEach((p) => p.classList.toggle('active', p.dataset.bsPage === b.dataset.bs));
    if (b.dataset.bs === 'recent') populateRecent();
  }));
  backstage.addEventListener('click', (e) => {
    if (e.target.closest('[data-act]')) setTimeout(closeBackstage, 60);
  });

  /* ---------- Ribbon 收合＋收合時 hover 頁籤浮動展開（#357） ----------
     wang 2026-12-28：收起時滑鼠移到頁籤展開該頁籤功能，離開頁籤與
     展開區就關閉，移到另一頁籤顯示該頁籤功能。浮動展開用 fixed
     覆蓋文件區（styles.css .ribbon-hover-open），不移除
     ribbon-collapsed、不擠壓文件區、不造成版面跳動；點頁籤/展開鈕
     既有行為不變（點頁籤＝永久展開）。未收合時完全不介入。 */
  const HOVER_OPEN_DELAY = 70;   /* 移入意圖延遲，掃過頁籤列不閃爍 */
  const HOVER_CLOSE_DELAY = 350; /* 離開延遲，頁籤↔展開區之間移動不斷開 */
  let hoverOpenTimer = null;
  let hoverCloseTimer = null;
  let hoverPointerInSafe = false;
  let hoverPointerDownInPanel = false;
  let hoverSuppressUntilLeave = false; /* 剛收合/Esc 時指標還停在頁籤上不立刻重開 */
  let hoverComposing = false;
  let hoverKeyboardNav = false; /* Tab 鍵盤導覽中：焦點在展開區不因滑鼠離開而關 */
  let hoverSuppressFocusOpen = false; /* Esc 後焦點回頁籤不立刻重開 */
  const isCollapsed = () => document.body.classList.contains('ribbon-collapsed');
  const isHoverOpen = () => document.body.classList.contains('ribbon-hover-open');

  function syncCollapseAria() {
    const collapsed = isCollapsed();
    const btn = $('#ribbon-collapse');
    if (btn) btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    $$('#tabs .tab:not(.tab-file)').forEach((t) => {
      if (!collapsed) t.removeAttribute('aria-expanded');
      else t.setAttribute('aria-expanded',
        isHoverOpen() && t.classList.contains('active') ? 'true' : 'false');
    });
  }
  function positionHoverPanel() {
    const tabs = $('#tabs');
    if (tabs) {
      document.body.style.setProperty('--ribbon-hover-top',
        Math.round(tabs.getBoundingClientRect().bottom) + 'px');
    }
  }
  function activateHoverTab(tab) {
    $$('#tabs .tab').forEach((t) => t.classList.toggle('active', t === tab));
    $$('#ribbon .panel').forEach((p) =>
      p.classList.toggle('active', p.dataset.panel === tab.dataset.tab));
  }
  function openHoverPanel(tab) {
    if (!isCollapsed() || !tab || tab.hidden) return;
    clearTimeout(hoverCloseTimer); hoverCloseTimer = null;
    activateHoverTab(tab);
    positionHoverPanel();
    document.body.classList.add('ribbon-hover-open');
    syncCollapseAria();
    /* 浮動寬度＝全寬，群組收合（窄視窗）依此重算，自訂頁籤同路徑 */
    if (window.RibbonOverflow && window.RibbonOverflow.sync) {
      requestAnimationFrame(() => window.RibbonOverflow.sync());
    }
  }
  function closeHoverPanel() {
    clearTimeout(hoverOpenTimer); hoverOpenTimer = null;
    clearTimeout(hoverCloseTimer); hoverCloseTimer = null;
    if (isHoverOpen()) document.body.classList.remove('ribbon-hover-open');
    syncCollapseAria();
  }
  /* 展開區內操作中不誤關：下拉/分割選單、群組浮層、色票盤、右鍵選單
     開著，或焦點在展開區內（鍵盤操作/打字/選取），或正按住拖曳。 */
  function hoverBusy() {
    if (hoverPointerDownInPanel || hoverComposing) return true;
    if ($$('.split-menu').some((m) => !m.hidden)) return true;
    const fly = $('#ribbon-group-flyout');
    if (fly && !fly.hidden) return true;
    if (document.querySelector('.color-picker-pop')) return true;
    const ctx = $('#ribbon-ctx-menu');
    if (ctx && !ctx.hidden) return true;
    const ae = document.activeElement;
    if (ae && ae.closest && ae.closest('#ribbon .panel.active') &&
        (hoverKeyboardNav || ae.matches('input, select, textarea, [contenteditable]'))) return true;
    return false;
  }
  function scheduleHoverClose() {
    if (!isHoverOpen() || hoverCloseTimer) return;
    hoverCloseTimer = setTimeout(() => {
      hoverCloseTimer = null;
      if (hoverPointerInSafe) return;
      if (hoverBusy()) { scheduleHoverClose(); return; } /* 操作完再關 */
      closeHoverPanel();
    }, HOVER_CLOSE_DELAY);
  }
  function hoverSafeZone(el) {
    if (!el || !el.closest) return null;
    const tab = el.closest('#tabs .tab:not(.tab-file)');
    if (tab && !tab.hidden) return { tab };
    if (el.closest('#ribbon .panel.active, #ribbon-group-flyout, ' +
      '.color-picker-pop, #ribbon-ctx-menu, .split-menu')) return { panel: true };
    return null;
  }
  function toggleCollapse(force) {
    const was = isCollapsed();
    document.body.classList.toggle('ribbon-collapsed', force);
    if (!isCollapsed()) closeHoverPanel(); /* 永久展開：浮動狀態清掉 */
    else if (!was) { /* 剛收合：指標還在頁籤上，先不 hover 重開 */
      closeHoverPanel();
      hoverSuppressUntilLeave = hoverPointerInSafe;
    }
    syncCollapseAria();
  }
  $('#ribbon-collapse').addEventListener('click', () => toggleCollapse());
  $$('.tab:not(.tab-file)').forEach((t) => {
    t.addEventListener('dblclick', () => toggleCollapse());
    t.addEventListener('click', () => {
      if (isCollapsed()) toggleCollapse(false);
    });
  });
  /* 自訂功能區等其他模組直接改 ribbon-collapsed 時同步浮動狀態/aria */
  new MutationObserver(() => {
    if (!isCollapsed() && isHoverOpen()) closeHoverPanel();
    else syncCollapseAria();
  }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  const tabsBar = $('#tabs');
  if (tabsBar) {
    new MutationObserver(syncCollapseAria)
      .observe(tabsBar, { childList: true }); /* 自訂頁籤建立後補 aria */
  }

  document.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return; /* 觸控點按走既有點擊展開 */
    const zone = isCollapsed() ? hoverSafeZone(e.target) : null;
    hoverPointerInSafe = !!zone;
    if (!zone) {
      hoverSuppressUntilLeave = false;
      clearTimeout(hoverOpenTimer); hoverOpenTimer = null;
      scheduleHoverClose();
      return;
    }
    clearTimeout(hoverCloseTimer); hoverCloseTimer = null;
    if (zone.tab && !hoverSuppressUntilLeave) {
      if (isHoverOpen()) openHoverPanel(zone.tab); /* 移到另一頁籤立即切換 */
      else if (!hoverOpenTimer) {
        const tab = zone.tab;
        hoverOpenTimer = setTimeout(() => {
          hoverOpenTimer = null;
          if (hoverPointerInSafe) openHoverPanel(tab);
        }, HOVER_OPEN_DELAY);
      }
    }
  });
  document.addEventListener('pointerout', (e) => {
    if (!e.relatedTarget) { /* 指標離開視窗 */
      hoverPointerInSafe = false;
      hoverSuppressUntilLeave = false;
      scheduleHoverClose();
    }
  });
  document.addEventListener('pointerdown', (e) => {
    hoverKeyboardNav = false;
    if (isHoverOpen() && e.target.closest &&
        e.target.closest('#ribbon .panel.active')) {
      hoverPointerDownInPanel = true;
    }
    /* 點文件區（安全區外）立即關閉；點頁籤走既有永久展開不攔 */
    if (isHoverOpen() && !hoverSafeZone(e.target) &&
        !(e.target.closest && e.target.closest('#tabs .tab, #ribbon-collapse'))) {
      closeHoverPanel();
    }
  });
  document.addEventListener('pointerup', () => {
    hoverPointerDownInPanel = false;
    if (!hoverPointerInSafe) scheduleHoverClose();
  });
  document.addEventListener('compositionstart', () => { hoverComposing = true; });
  document.addEventListener('compositionend', () => { hoverComposing = false; });
  /* 鍵盤：焦點到頁籤即展開該頁籤；焦點在功能區內不關；離開功能區才關 */
  document.addEventListener('focusin', (e) => {
    if (!isCollapsed()) return;
    const tab = e.target.closest && e.target.closest('#tabs .tab:not(.tab-file)');
    if (tab && !tab.hidden) {
      if (hoverSuppressFocusOpen) { hoverSuppressFocusOpen = false; return; }
      hoverSuppressUntilLeave = false; openHoverPanel(tab);
    }
    else if (e.target.closest && e.target.closest('#ribbon')) {
      clearTimeout(hoverCloseTimer); hoverCloseTimer = null;
    }
  });
  document.addEventListener('focusout', (e) => {
    if (!isHoverOpen()) return;
    const next = e.relatedTarget;
    if (next && next.closest && next.closest('#ribbon, #ribbon-group-flyout, .color-picker-pop')) return;
    if (!hoverPointerInSafe) scheduleHoverClose();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') hoverKeyboardNav = true;
    if (e.key !== 'Escape' || !isHoverOpen() || hoverComposing) return;
    /* 分割選單/群組浮層開著時 Esc 先關它們（各自 handler），不連帶關展開區 */
    if ($$('.split-menu').some((m) => !m.hidden)) return;
    const fly = $('#ribbon-group-flyout');
    if (fly && !fly.hidden) return;
    closeHoverPanel();
    hoverSuppressUntilLeave = hoverPointerInSafe;
    const tab = $('#tabs .tab.active:not(.tab-file)');
    if (tab && document.activeElement &&
        document.activeElement.closest &&
        document.activeElement.closest('#ribbon .panel')) {
      hoverSuppressFocusOpen = true;
      tab.focus();
    }
  });
  window.addEventListener('resize', () => { if (isHoverOpen()) positionHoverPanel(); });
  window.addEventListener('blur', () => closeHoverPanel());
  syncCollapseAria();

  /* ---------- 分割按鈕選單 ----------
     wang 定案：下拉箭頭本身不需要功能，只顯示下拉選單；
     主按鈕直接啟用該工具/功能（編輯文字等一點就生效），箭頭只開/關選單。 */
  function closeSplitMenus() {
    $$('.split-menu').forEach((m) => { m.hidden = true; });
    $$('.split-arrow').forEach((a) => a.setAttribute('aria-expanded', 'false'));
  }
  function toggleSplitMenu(split) {
    const menu = split.querySelector('.split-menu');
    if (!menu) return;
    const wasHidden = menu.hidden;
    closeSplitMenus();
    if (wasHidden) {
      const r = split.getBoundingClientRect();
      menu.style.position = 'fixed';
      menu.style.left = Math.max(4, Math.min(r.left, window.innerWidth - 230)) + 'px';
      menu.style.top = (r.bottom + 2) + 'px';
      menu.hidden = false;
      const arrow = split.querySelector('.split-arrow');
      if (arrow) arrow.setAttribute('aria-expanded', 'true');
    }
  }
  $$('.split').forEach((split) => {
    const arrow = split.querySelector('.split-arrow');
    if (arrow) {
      arrow.setAttribute('aria-haspopup', 'true');
      arrow.setAttribute('aria-expanded', 'false');
      arrow.addEventListener('click', (e) => {
        e.preventDefault(); e.stopPropagation();
        toggleSplitMenu(split);
      });
    }
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.split')) closeSplitMenus();
    else if (e.target.closest('.split-item')) closeSplitMenus();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const open = $$('.split-menu').find((m) => !m.hidden);
    if (!open) return;
    closeSplitMenus();
    const arrow = open.closest('.split') && open.closest('.split').querySelector('.split-arrow');
    if (arrow) arrow.focus();
  });

  /* ---------- 左窗格：圖示列/標題/釘選/收合/拖曳寬度 ---------- */
  const sidebar = $('#sidebar');
  const PANE_TITLES = { outline: '書籤', thumbs: '縮圖', annots: '註解', attach: '附件', layers: '圖層',
    search: '搜尋', form: '表單欄位', ocr: 'OCR 結果', compare: '比對結果',
    signatures: '簽章', destinations: '目的地', content: '內容', stamps: '圖章調色盤',
    styles: '註解樣式', history: '歷史', links: '連結' };
  /* 固定針（wang 2026-12-27 恢復應有功能）：釘選＝窗格固定停靠、佔版面寬度，
     點文件區不收合；取消釘選＝窗格浮動覆蓋在文件上、不擠壓 PDF，
     滑鼠移開或點文件區自動收合，滑過左欄圖示再浮出。選擇記住、重開保留。 */
  let panePinned = true;
  try { panePinned = localStorage.getItem('panePinned') !== '0'; } catch (e) { /* 無法讀取時預設釘選 */ }
  let paneHideTimer = null;
  function applyPanePin() {
    sidebar.classList.toggle('pane-unpinned', !panePinned);
    const pin = $('#pane-pin');
    pin.classList.toggle('active', panePinned);
    pin.setAttribute('aria-pressed', panePinned ? 'true' : 'false');
    pin.title = panePinned
      ? '釘選窗格（目前固定停靠；點一下改浮動自動收合）'
      : '未釘選窗格（浮動自動收合；點一下固定停靠）';
    try { localStorage.setItem('panePinned', panePinned ? '1' : '0'); } catch (e) { /* 存不了不擋操作 */ }
  }
  function collapsePaneAuto() {
    paneHoverSide = null;
    if (panePinned || sidebar.classList.contains('pane-collapsed')) return;
    sidebar.classList.add('pane-collapsed');
    syncSideRailAria();
  }
  function expandPane() { sidebar.classList.remove('pane-collapsed'); }
  /* wang 2026-12-27：左側欄點一下開功能視窗、再點同一個關閉。
     只攔使用者真的點左欄（isTrusted）；程式 showSide/「更多」選單的
     程式化 click 一律照舊開啟，不會被誤關。AI 面板在右側停靠，
     再點 AI 關右側面板；其餘窗格再點收合左窗格、只留圖示列。 */
  function syncSideRailAria() {
    const collapsed = sidebar.classList.contains('pane-collapsed');
    const dock = $('#ai-dock');
    $$('#side-tabs button[data-side]').forEach((b) => {
      const open = b.classList.contains('active') &&
        (b.dataset.side === 'ai' ? !!(dock && !dock.hidden) : !collapsed);
      b.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    const props = $('#props');
    const rp = $('#rail-props');
    if (rp) rp.setAttribute('aria-expanded', props && !props.hidden ? 'true' : 'false');
  }
  $('#side-tabs').addEventListener('click', (e) => {
    /* 開啟路徑：等其他模組 handler 跑完再同步 aria（AI/順序等按鈕是模組後加的） */
    setTimeout(syncSideRailAria, 0);
    if (!e.isTrusted) return;
    const b = e.target.closest('button[data-side]');
    if (!b || !b.classList.contains('active')) return;
    if (b.dataset.side === 'ai') {
      const dock = $('#ai-dock');
      if (!dock || dock.hidden) return;
      /* 剛滑過入口浮出（未釘選）就點下去＝確認開啟，不要被當成再點關閉 */
      if (Date.now() - (window.__aiHoverOpenedAt || 0) < 800) {
        window.__aiHoverOpenedAt = 0; /* 只吞這一下，下一點照常關閉 */
        e.preventDefault(); e.stopPropagation(); syncSideRailAria(); return;
      }
      e.preventDefault(); e.stopPropagation();
      dock.hidden = true;
      b.classList.remove('active');
      const aiPane = $('#side-ai');
      if (aiPane) aiPane.classList.remove('active');
    } else {
      if (sidebar.classList.contains('pane-collapsed')) return;
      e.preventDefault(); e.stopPropagation();
      sidebar.classList.add('pane-collapsed');
      b.classList.remove('active');
    }
    syncSideRailAria();
  }, true);
  function showPane(name) {
    expandPane();
    const btn = $('#side-tabs button[data-side="' + name + '"]');
    if (btn) btn.click();
    $('#pane-title').textContent = PANE_TITLES[name] || name;
    syncSideRailAria();
  }
  $$('#side-tabs button').forEach((b) => b.addEventListener('click', () => {
    /* AI 面板在右側：點 AI 不要順便展開左窗格（左邊收合就維持收合） */
    if (b.dataset.side !== 'ai') expandPane();
    const label = b.querySelector('span') ? b.querySelector('span').textContent : '';
    if (b.dataset.side !== 'ai') $('#pane-title').textContent = PANE_TITLES[b.dataset.side] || label;
    /* 其他模組的 click handler 可能在 shell 之後才把 active 加上，等這次點擊跑完再同步 */
    setTimeout(syncSideRailAria, 0);
  }));
  $('#pane-close').addEventListener('click', () => {
    sidebar.classList.add('pane-collapsed');
    syncSideRailAria();
  });
  const aiDockCloseBtn = $('#ai-dock-close');
  if (aiDockCloseBtn) aiDockCloseBtn.addEventListener('click', () => setTimeout(syncSideRailAria, 0));
  syncSideRailAria();
  window.addEventListener('load', syncSideRailAria);
  $('#pane-pin').addEventListener('click', () => {
    panePinned = !panePinned;
    if (paneHideTimer) { clearTimeout(paneHideTimer); paneHideTimer = null; }
    applyPanePin();
    if (B()) B().status(panePinned
      ? '窗格已釘選：固定停靠，不會自動收合'
      : '窗格未釘選：浮動顯示不擠壓文件，滑鼠移開或點文件區自動收合');
  });
  applyPanePin();
  /* AI 結果面板固定針（wang 2026-12-28 #333）：沿用左側欄固定針互動——
     釘選＝右側停靠佔版面；取消釘選＝浮動覆蓋文件區、不擠壓 PDF，
     滑鼠移開或點文件區自動收合，滑過左欄 AI 入口再浮出；打字中/
     操作中（焦點在面板內、對話框開著）不收合。選擇記住、重開保留。
     開啟 AI 功能（openAiPane/showSide 把 dock.hidden=false）浮動時
     一樣正確浮出；Esc 或關閉鈕可關。 */
  const aiDock = $('#ai-dock');
  let aiDockPinned = true;
  try { aiDockPinned = localStorage.getItem('aiDockPinned') !== '0'; } catch (e) { /* 無法讀取時預設釘選 */ }
  let aiHideTimer = null;
  let aiDockClickAt = 0;
  function applyAiDockPin() {
    if (!aiDock) return;
    aiDock.classList.toggle('ai-unpinned', !aiDockPinned);
    const pin = $('#ai-dock-pin');
    if (pin) {
      pin.classList.toggle('active', aiDockPinned);
      pin.setAttribute('aria-pressed', aiDockPinned ? 'true' : 'false');
      pin.title = aiDockPinned
        ? '釘選 AI 結果面板（目前固定停靠；點一下改浮動自動收合）'
        : '未釘選 AI 結果面板（浮動自動收合；點一下固定停靠）';
    }
    try { localStorage.setItem('aiDockPinned', aiDockPinned ? '1' : '0'); } catch (e) { /* 存不了不擋操作 */ }
  }
  function aiDockBusy() {
    const ae = document.activeElement;
    if (ae && aiDock && aiDock.contains(ae) &&
      (/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) || ae.isContentEditable)) return true;
    const modal = $('#modal-back');
    if (modal && !modal.hidden) return true;
    return false;
  }
  function hideAiDockAuto() {
    if (aiDockPinned || !aiDock || aiDock.hidden || aiDockBusy()) return;
    aiDock.hidden = true;
    const b = $('#side-tabs button[data-side="ai"]');
    if (b) b.classList.remove('active');
    const p = $('#side-ai');
    if (p) p.classList.remove('active');
    syncSideRailAria();
  }
  function scheduleAiHide() {
    if (aiDockPinned || aiDockBusy()) return;
    if (aiHideTimer) clearTimeout(aiHideTimer);
    aiHideTimer = setTimeout(hideAiDockAuto, 350);
  }
  function cancelAiHide() {
    if (aiHideTimer) { clearTimeout(aiHideTimer); aiHideTimer = null; }
  }
  const aiDockPinBtn = $('#ai-dock-pin');
  if (aiDockPinBtn) aiDockPinBtn.addEventListener('click', () => {
    aiDockPinned = !aiDockPinned;
    cancelAiHide();
    applyAiDockPin();
    if (B()) B().status(aiDockPinned
      ? 'AI 結果面板已釘選：固定停靠，不會自動收合'
      : 'AI 結果面板未釘選：浮動顯示不擠壓文件，滑鼠移開或點文件區自動收合');
  });
  applyAiDockPin();
  if (aiDock) {
    aiDock.addEventListener('mouseenter', cancelAiHide);
    aiDock.addEventListener('mouseleave', scheduleAiHide);
    aiDock.addEventListener('focusout', (e) => {
      if (aiDockPinned) return;
      if (e.relatedTarget && aiDock.contains(e.relatedTarget)) return;
      if (!aiDock.matches(':hover')) hideAiDockAuto();
    });
    /* 面板被開啟（AI 功能/入口）時取消待收合計時，浮動也正確浮出 */
    new MutationObserver(() => { if (!aiDock.hidden) cancelAiHide(); })
      .observe(aiDock, { attributes: true, attributeFilter: ['hidden'] });
  }
  $('#viewer-wrap').addEventListener('mousedown', hideAiDockAuto);
  /* 滑過左欄 AI 入口，浮動面板再浮出（不用點）；剛用點的開/關不要被滑過立刻重開 */
  $('#side-tabs').addEventListener('click', (e) => {
    if (e.isTrusted && e.target.closest('button[data-side="ai"]')) aiDockClickAt = Date.now();
  }, true);
  if (aiDockCloseBtn) aiDockCloseBtn.addEventListener('click', () => { aiDockClickAt = Date.now(); });
  $('#side-tabs').addEventListener('mouseover', (e) => {
    if (aiDockPinned || !aiDock || !aiDock.hidden) return;
    if (Date.now() - aiDockClickAt < 600) return;
    const b = e.target.closest('button[data-side="ai"]');
    if (!b) return;
    cancelAiHide();
    window.__aiHoverOpenedAt = Date.now();
    aiDock.hidden = false;
    b.classList.add('active');
    const p = $('#side-ai');
    if (p) p.classList.add('active');
    syncSideRailAria();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !aiDock || aiDock.hidden) return;
    const modal = $('#modal-back');
    if (modal && !modal.hidden) return;
    if ($$('.split-menu').some((m) => !m.hidden)) return;
    const focusInDock = aiDock.contains(document.activeElement);
    if (aiDockPinned && !focusInDock) return;
    cancelAiHide();
    aiDock.hidden = true;
    aiDockClickAt = Date.now();
    const b = $('#side-tabs button[data-side="ai"]');
    if (b) { b.classList.remove('active'); if (focusInDock) b.focus(); }
    const p = $('#side-ai');
    if (p) p.classList.remove('active');
    syncSideRailAria();
  });
  window.__aiDockPin = { isPinned: () => aiDockPinned,
    setPinned: (v) => { aiDockPinned = !!v; cancelAiHide(); applyAiDockPin(); } };
  $('#viewer-wrap').addEventListener('mousedown', collapsePaneAuto);
  /* 未釘選：滑鼠移開左欄＋浮動窗格就自動收合；正在窗格裡打字（搜尋等）不收合，
     焦點離開窗格才收合。滑過左欄圖示，浮動窗格再浮出（不用點）。 */
  sidebar.addEventListener('mouseenter', () => {
    if (paneHideTimer) { clearTimeout(paneHideTimer); paneHideTimer = null; }
  });
  sidebar.addEventListener('mouseleave', () => {
    if (panePinned) return;
    const ae = document.activeElement;
    if (ae && sidebar.contains(ae) && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) return;
    if (paneHideTimer) clearTimeout(paneHideTimer);
    paneHideTimer = setTimeout(collapsePaneAuto, 350);
  });
  sidebar.addEventListener('focusout', (e) => {
    if (panePinned) return;
    if (e.relatedTarget && sidebar.contains(e.relatedTarget)) return;
    if (!sidebar.matches(':hover')) collapsePaneAuto();
  });
  let paneHoverSide = null;
  let paneSideClickAt = 0;
  $('#side-tabs').addEventListener('click', (e) => {
    if (e.isTrusted) paneSideClickAt = Date.now();
  }, true);
  $('#side-tabs').addEventListener('mouseover', (e) => {
    if (panePinned) return;
    /* 剛用點的開/關窗格，不要被滑過立刻重開或切走 */
    if (Date.now() - paneSideClickAt < 600) return;
    const b = e.target.closest('button[data-side]');
    if (!b || b.dataset.side === 'ai' || b.dataset.side === paneHoverSide) return;
    const collapsed = sidebar.classList.contains('pane-collapsed');
    if (!collapsed && b.classList.contains('active')) return;
    paneHoverSide = b.dataset.side;
    expandPane();
    if (!b.classList.contains('active')) b.click();
    else $('#pane-title').textContent = PANE_TITLES[b.dataset.side] || b.dataset.side;
    syncSideRailAria();
  });
  $('#side-tabs').addEventListener('mouseleave', () => { paneHoverSide = null; });
  $$('[data-pane]').forEach((b) => b.addEventListener('click', () => showPane(b.dataset.pane)));
  const openFind = () => {
    showPane('search');
    setTimeout(() => $('#search-input').focus(), 30);
  };
  const ribbonFind = $('#ribbon-find');
  if (ribbonFind) ribbonFind.addEventListener('click', openFind);

  function dragResize(handle, onMove) {
    handle.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const move = (ev) => onMove(ev);
      const up = () => {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
      };
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    });
  }
  dragResize($('#side-resize'), (ev) => {
    const w = Math.max(170, Math.min(540, ev.clientX - sidebar.getBoundingClientRect().left - 56));
    sidebar.style.setProperty('--side-w', w + 'px');
  });
  dragResize($('#props-resize'), (ev) => {
    const props = $('#props');
    const w = Math.max(300, Math.min(560, props.getBoundingClientRect().right - ev.clientX));
    props.style.width = w + 'px';
  });
  $('#props-close').addEventListener('click', () => { $('#props').hidden = true; syncSideRailAria(); });
  $('#rail-props').addEventListener('click', () => {
    /* 左側欄同規則：屬性窗格開著再點一次就關閉 */
    if (!$('#props').hidden) { $('#props').hidden = true; syncSideRailAria(); return; }
    if (B() && B().selectedId != null) B().updateProps();
    else if (B()) B().status('先用「選取」點一個註解或欄位，屬性窗格會顯示在右側');
    setTimeout(syncSideRailAria, 0);
  });

  /* ---------- 情境分頁（手工具/格式）+ 格式控制同步 ---------- */
  const fmtPairs = [['fmt-color', 'opt-color'], ['fmt-size', 'opt-size'],
    ['fmt-linewidth', 'opt-linewidth'], ['fmt-linewidth-range', 'opt-linewidth-range'],
    ['fmt-opacity', 'opt-opacity'], ['fmt-fill-on', 'opt-fill-on'],
    ['fmt-fill-color', 'opt-fill-color'], ['fmt-fill-opacity', 'opt-fill-opacity'],
    ['fmt-fill-opacity-num', 'opt-fill-opacity-num'],
    ['fmt-arrow-style', 'opt-arrow-style']];
  const copyCtl = (from, to) => {
    if (from.type === 'checkbox') to.checked = from.checked;
    else to.value = from.value;
  };
  const syncFmtFill = () => {
    const on = document.getElementById('fmt-fill-on');
    ['fmt-fill-color', 'fmt-fill-opacity', 'fmt-fill-opacity-num'].forEach((id) => {
      const el = document.getElementById(id);
      if (el && on) el.disabled = !on.checked;
    });
  };
  fmtPairs.forEach(([f, o]) => {
    const fe = document.getElementById(f), oe = document.getElementById(o);
    if (!fe || !oe) return;
    fe.addEventListener('input', () => {
      copyCtl(fe, oe);
      oe.dispatchEvent(new Event('input', { bubbles: true }));
      oe.dispatchEvent(new Event('change', { bubbles: true }));
      syncFmtFill();
    });
    fe.addEventListener('change', () => { copyCtl(fe, oe); syncFmtFill(); });
    oe.addEventListener('input', () => { copyCtl(oe, fe); });
    oe.addEventListener('change', () => { copyCtl(oe, fe); });
  });
  /* 格式面板內滑桿/數值互相同步（fmt-linewidth 與 fmt-fill-opacity） */
  [['fmt-linewidth-range', 'fmt-linewidth'],
   ['fmt-fill-opacity', 'fmt-fill-opacity-num']].forEach(([r, n]) => {
    const re = document.getElementById(r), ne = document.getElementById(n);
    if (!re || !ne) return;
    re.addEventListener('input', () => { ne.value = re.value; });
    ne.addEventListener('input', () => { re.value = ne.value; });
  });
  syncFmtFill();
  let ctxShown = false;
  setInterval(() => {
    const b = B();
    if (!b) return;
    const hasSel = b.selectedId != null && b.pages && b.pages.length > 0;
    if (hasSel === ctxShown) return;
    ctxShown = hasSel;
    $$('.tab.ctx').forEach((t) => { t.hidden = !hasSel; });
    if (hasSel) {
      fmtPairs.forEach(([f, o]) => {
        const fe = document.getElementById(f), oe = document.getElementById(o);
        if (fe && oe) copyCtl(oe, fe);
      });
      syncFmtFill();
    } else {
      const active = $('.tab.active');
      if (active && active.classList.contains('ctx')) {
        const home = $('.tab[data-tab="home"]');
        if (home) home.click();
      }
    }
  }, 250);

  /* ---------- 快速啟動（Quick Launch） ---------- */
  const qlInput = $('#ql-input'), qlList = $('#ql-list');
  const TAB_LABEL = {};
  $$('.tab').forEach((t) => { TAB_LABEL[t.dataset.tab] = t.textContent.trim(); });
  const qlIndex = [];
  $$('.panel button[data-act], .panel button[data-tool], .panel .split-item').forEach((btn) => {
    const labelEl = btn.querySelector('.rb-label') || btn.querySelector('span');
    const label = labelEl ? labelEl.textContent.trim() : '';
    if (!label) return;
    const panel = btn.closest('.panel');
    qlIndex.push({ label, tab: panel ? (TAB_LABEL[panel.dataset.panel] || '') : '', btn });
  });
  let qlSel = 0, qlItems = [];
  function qlRender() {
    const q = qlInput.value.trim();
    if (!q) { qlList.hidden = true; qlItems = []; return; }
    const seen = new Set();
    qlItems = qlIndex.filter((it) => {
      if (!it.label.includes(q) || seen.has(it.label)) return false;
      seen.add(it.label); return true;
    }).slice(0, 12);
    qlSel = 0;
    if (!qlItems.length) {
      qlList.innerHTML = '<div class="hint pad">找不到「' + esc(q) + '」命令</div>';
    } else {
      qlList.innerHTML = qlItems.map((it, i) =>
        '<button class="ql-item' + (i === qlSel ? ' sel' : '') + '" data-ql="' + i + '">' +
        '<span>' + esc(it.label) + '</span><span class="ql-tab">' + esc(it.tab) + '</span></button>').join('');
      $$('#ql-list .ql-item').forEach((el) => el.addEventListener('click', () => qlRun(+el.dataset.ql)));
    }
    qlList.hidden = false;
  }
  function qlRun(i) {
    const it = qlItems[i];
    if (!it) return;
    qlList.hidden = true;
    qlInput.value = '';
    const panel = it.btn.closest('.panel');
    if (panel && !panel.classList.contains('active')) {
      const tab = $('.tab[data-tab="' + panel.dataset.panel + '"]');
      if (tab && !tab.hidden) tab.click();
      toggleCollapse(false);
    }
    it.btn.click();
    if (B()) B().status('快速啟動：' + it.label);
  }
  qlInput.addEventListener('input', qlRender);
  qlInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!qlItems.length) return;
      qlSel = (qlSel + (e.key === 'ArrowDown' ? 1 : -1) + qlItems.length) % qlItems.length;
      $$('#ql-list .ql-item').forEach((el, i) => el.classList.toggle('sel', i === qlSel));
    } else if (e.key === 'Enter') {
      e.preventDefault(); qlRun(qlSel);
    } else if (e.key === 'Escape') {
      qlList.hidden = true; qlInput.value = ''; qlInput.blur();
    }
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#quick-launch')) qlList.hidden = true;
  });

  /* ---------- 文件分頁右鍵選單 ---------- */
  const ctxMenu = $('#ctx-menu');
  function hideCtx() { ctxMenu.hidden = true; }
  document.addEventListener('click', (e) => { if (!e.target.closest('#ctx-menu')) hideCtx(); });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function closeOtherTabs(keepIdx) {
    for (let guard = 0; guard < 30; guard++) {
      const tabs = $$('#doctabs .doctab');
      if (tabs.length <= 1) break;
      const idx = tabs.findIndex((t, i) => i !== keepIdx);
      if (idx < 0) break;
      const x = tabs[idx].querySelector('.x');
      if (!x) break;
      x.click();
      for (let w = 0; w < 40 && $('#modal-back').hidden; w++) await sleep(50);
      if (!$('#modal-back').hidden) $('#modal-ok').click();
      await sleep(120);
      if (idx < keepIdx) keepIdx--;
    }
  }
  $('#doctabs').addEventListener('contextmenu', (e) => {
    const tab = e.target.closest('.doctab');
    if (!tab) return;
    e.preventDefault();
    const tabs = $$('#doctabs .doctab');
    const idx = tabs.indexOf(tab);
    const b = B();
    const doc = b && b.docs ? b.docs[idx] : null;
    ctxMenu.innerHTML =
      '<button data-ctx="close">關閉</button>' +
      '<button data-ctx="closeOthers">關閉其他分頁</button>' +
      '<button data-ctx="copyPath">複製檔案路徑</button>' +
      '<button data-ctx="saveAs">另存新檔</button>';
    ctxMenu.style.left = Math.min(e.clientX, window.innerWidth - 210) + 'px';
    ctxMenu.style.top = e.clientY + 'px';
    ctxMenu.hidden = false;
    ctxMenu.querySelectorAll('button').forEach((btn) => btn.addEventListener('click', async () => {
      hideCtx();
      if (btn.dataset.ctx === 'close') {
        const x = tab.querySelector('.x'); if (x) x.click();
      } else if (btn.dataset.ctx === 'closeOthers') {
        await closeOtherTabs(idx);
      } else if (btn.dataset.ctx === 'copyPath') {
        const docPath = doc && (doc.path || (doc.sources && doc.sources[0] && doc.sources[0].path));
        if (docPath) {
          if (window.api && window.api.clipboardText) await window.api.clipboardText(docPath);
          else if (navigator.clipboard) await navigator.clipboard.writeText(docPath);
          if (b) b.status('已複製路徑：' + docPath);
        } else if (b) b.status('這份文件沒有檔案路徑（新建/拖放開啟）');
      } else if (btn.dataset.ctx === 'saveAs') {
        tab.click();
        if (window.AppBridge.actions.saveAs) window.AppBridge.actions.saveAs();
      }
    }));
  });

  /* ---------- 頁面導覽列：首/末頁、縮放滑桿 ---------- */
  $('#btn-first').addEventListener('click', () => { if (B()) B().goPage(0); });
  $('#btn-last').addEventListener('click', () => {
    if (B() && B().pages.length) B().goPage(B().pages.length - 1);
  });
  const slider = $('#zoom-slider');
  slider.addEventListener('input', () => { if (B()) B().setScale(+slider.value / 100); });
  const zoomLabel = $('#zoom-label');
  new MutationObserver(() => {
    const pct = parseInt(zoomLabel.textContent, 10);
    if (Number.isFinite(pct) && document.activeElement !== slider) {
      slider.value = String(Math.max(10, Math.min(400, pct)));
    }
  }).observe(zoomLabel, { childList: true, characterData: true, subtree: true });

  /* ---------- 首頁縮放下拉（125% 樣式） ---------- */
  const homeZoom = $('#home-zoom');
  if (homeZoom) {
    homeZoom.addEventListener('change', () => {
      if (B()) B().setScale(+homeZoom.value / 100);
    });
    new MutationObserver(() => {
      const pct = parseInt(zoomLabel.textContent, 10);
      if (!Number.isFinite(pct) || document.activeElement === homeZoom) return;
      const opt = Array.from(homeZoom.options).find((o) => +o.value === pct);
      if (opt) homeZoom.value = opt.value;
      else {
        let custom = homeZoom.querySelector('option[data-custom]');
        if (!custom) {
          custom = document.createElement('option');
          custom.dataset.custom = '1';
          homeZoom.appendChild(custom);
        }
        custom.value = String(pct);
        custom.textContent = pct + '%';
        homeZoom.value = String(pct);
      }
    }).observe(zoomLabel, { childList: true, characterData: true, subtree: true });
  }

  /* #64 啟動自動檢查更新（預設關；需填更新網址） */
  setTimeout(async () => {
    try {
      const b = B(); const p = b && b.store && b.store.prefs;
      if (!p || !p.updateAutoCheck || !p.updateUrl) return;
      const info = await window.api.checkUpdate(p.updateUrl);
      const ver = (document.title.match(/v([0-9.]+)/) || [])[1] || '0.0.0';
      if (info && info.version && info.version !== ver)
        b.status('有新版本 ' + info.version + '（目前 ' + ver + '），可到幫助 → 檢查更新下載');
    } catch (e) { /* 離線忽略 */ }
  }, 4000);

  /* ---------- 參考快捷鍵 ---------- */
  document.addEventListener('keydown', (e) => {
    if (!backstage.hidden && e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation(); closeBackstage(); return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === '.') {
      e.preventDefault();
      qlInput.focus();
      qlInput.select();
      return;
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey && /^[a-zA-Z]$/.test(e.key) &&
        !(B() && B().store && B().store.prefs && B().store.prefs.altAccessKeys === false)) {
      const letter = e.key.toUpperCase();
      const cands = $$('.tab[data-access="' + letter + '"]').filter((t) => !t.hidden);
      if (cands.length) {
        e.preventDefault();
        const activeIdx = cands.findIndex((t) => t.classList.contains('active'));
        const next = cands[(activeIdx + 1) % cands.length];
        next.click();
        return;
      }
    }
    const tag = (e.target.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select' ||
      e.target.isContentEditable || (e.target.closest && e.target.closest('.te-editor'));
    if (typing) return;
    if (!$('#modal-back').hidden) return;
    const b = B();
    const clickAct = (act) => {
      const btn = document.querySelector('.panel [data-act="' + act + '"]') ||
        document.querySelector('[data-act="' + act + '"]');
      if (btn) btn.click();
    };
    if (e.key === 'F11') { e.preventDefault(); clickAct('fullscreen'); return; }
    if (e.key === 'F3') {
      e.preventDefault();
      showPane('search');
      const si = $('#search-input');
      if (si.value.trim()) si.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      else si.focus();
      return;
    }
    if (!(e.ctrlKey || e.metaKey)) return;
    const k = e.key.toLowerCase();
    const paneKeys = { b: 'outline', t: 'thumbs', m: 'annots', i: 'form', l: 'attach' };
    if (paneKeys[k] && !e.shiftKey) { e.preventDefault(); showPane(paneKeys[k]); }
    else if (k === '0') { e.preventDefault(); clickAct('fitP'); }
    else if (k === '1') { e.preventDefault(); clickAct('actualSize'); }
    else if (k === 'n' && e.shiftKey) {
      e.preventDefault();
      const pi = $('#page-input'); pi.focus(); pi.select();
    } else if (k === 'w') {
      e.preventDefault();
      const x = $('#doctabs .doctab.active .x');
      if (x) x.click();
    } else if (k === 'tab') {
      e.preventDefault();
      const tabs = $$('#doctabs .doctab');
      if (tabs.length > 1) {
        const cur = tabs.findIndex((t) => t.classList.contains('active'));
        const next = (cur + (e.shiftKey ? -1 : 1) + tabs.length) % tabs.length;
        tabs[next].click();
      }
    } else if (k === 'k') { e.preventDefault(); clickAct('prefs'); }
    else if (k === 'd') {
      if (!b || b.selectedId == null) { e.preventDefault(); clickAct('props'); }
    } else if (k === 'p') { e.preventDefault(); clickAct('print'); }
    else if (k === 'q') { e.preventDefault(); window.close(); }
  }, true);
})();
