/* 繁中 PDF 編輯器 v12 介面層：Ribbon 顯示設定。
   圖示大小（小/中/大）與文字顯示（圖示+文字/僅圖示/僅文字）：
   - 偏好設定「工具列/版面」分類（ribbonIconSize / ribbonLabelMode）
   - Ribbon 上按右鍵的選單（勾選目前值）
   兩處共用同一套用函式，立即生效並持久化到 store.prefs。
   純介面行為，不碰文件資料與後端。 */
(function () {
  'use strict';
  var ICON_SIZES = ['small', 'medium', 'large'];
  var LABEL_MODES = ['iconText', 'iconOnly', 'textOnly'];
  var ICON_LABEL = { small: '小', medium: '中', large: '大' };
  var MODE_LABEL = { iconText: '圖示+文字', iconOnly: '僅圖示', textOnly: '僅文字' };
  var current = { ribbonIconSize: 'medium', ribbonLabelMode: 'iconText' };

  function normalize(p) {
    p = p || {};
    return {
      ribbonIconSize: ICON_SIZES.indexOf(p.ribbonIconSize) >= 0
        ? p.ribbonIconSize : 'medium',
      ribbonLabelMode: LABEL_MODES.indexOf(p.ribbonLabelMode) >= 0
        ? p.ribbonLabelMode : 'iconText'
    };
  }
  function apply(p, opts) {
    opts = opts || {};
    current = normalize(Object.assign({}, current, p || {}));
    var b = document.body;
    ICON_SIZES.forEach(function (s) {
      b.classList.toggle('ribbon-icon-' + s, current.ribbonIconSize === s);
    });
    b.classList.toggle('ribbon-label-icon-text', current.ribbonLabelMode === 'iconText');
    b.classList.toggle('ribbon-label-icon-only', current.ribbonLabelMode === 'iconOnly');
    b.classList.toggle('ribbon-label-text-only', current.ribbonLabelMode === 'textOnly');
    b.dataset.ribbonIconSize = current.ribbonIconSize;
    b.dataset.ribbonLabelMode = current.ribbonLabelMode;
    if (opts.persist) persist();
    if (opts.announce && window.AppBridge && window.AppBridge.status) {
      window.AppBridge.status('功能區顯示：圖示' + ICON_LABEL[current.ribbonIconSize] +
        '、' + MODE_LABEL[current.ribbonLabelMode]);
    }
    return Object.assign({}, current);
  }
  function persist() {
    try {
      var B = window.AppBridge;
      if (B && B.store) {
        B.store.prefs = B.store.prefs || {};
        B.store.prefs.ribbonIconSize = current.ribbonIconSize;
        B.store.prefs.ribbonLabelMode = current.ribbonLabelMode;
        if (window.api && window.api.storeSet) {
          var r = window.api.storeSet({ prefs: B.store.prefs });
          if (r && r.catch) r.catch(function () { /* 存檔失敗不擋介面 */ });
        }
        return;
      }
    } catch (e) { /* 落到 localStorage 備援 */ }
    try {
      localStorage.setItem('ribbonDisplay', JSON.stringify(current));
    } catch (e) { /* ignore */ }
  }
  function applyFromPrefs() {
    var B = window.AppBridge;
    if (B && B.store && B.store.prefs &&
        (B.store.prefs.ribbonIconSize || B.store.prefs.ribbonLabelMode)) {
      apply(B.store.prefs);
      return true;
    }
    return false;
  }

  /* ---------- Ribbon 右鍵選單 ---------- */
  var menu = null;
  function buildMenu() {
    if (menu) return menu;
    menu = document.createElement('div');
    menu.id = 'ribbon-ctx-menu';
    menu.hidden = true;
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', '功能區顯示設定');
    document.body.appendChild(menu);
    return menu;
  }
  function renderMenu() {
    var m = buildMenu();
    var item = function (kind, value, label) {
      var on = kind === 'icon'
        ? current.ribbonIconSize === value
        : current.ribbonLabelMode === value;
      return '<button type="button" role="menuitemradio" aria-checked="' + on +
        '" data-rcm-kind="' + kind + '" data-rcm-value="' + value + '">' +
        '<span class="rcm-check">' + (on ? '✓' : '') + '</span>' + label + '</button>';
    };
    m.innerHTML =
      '<div class="rcm-head">圖示大小</div>' +
      ICON_SIZES.map(function (s) { return item('icon', s, ICON_LABEL[s]); }).join('') +
      '<div class="rcm-sep"></div><div class="rcm-head">文字顯示</div>' +
      LABEL_MODES.map(function (s) { return item('label', s, MODE_LABEL[s]); }).join('') +
      '<div class="rcm-sep"></div>' +
      '<button type="button" data-rcm-kind="prefs"><span class="rcm-check"></span>偏好設定…</button>';
    m.querySelectorAll('button[data-rcm-kind]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var kind = btn.dataset.rcmKind, value = btn.dataset.rcmValue;
        hideMenu();
        if (kind === 'icon') apply({ ribbonIconSize: value }, { persist: true, announce: true });
        else if (kind === 'label') apply({ ribbonLabelMode: value }, { persist: true, announce: true });
        else if (kind === 'prefs' && window.AppBridge && window.AppBridge.actions &&
                 window.AppBridge.actions.prefs) window.AppBridge.actions.prefs();
      });
    });
  }
  function showMenu(x, y) {
    renderMenu();
    var m = buildMenu();
    m.hidden = false;
    var r = m.getBoundingClientRect();
    m.style.left = Math.max(4, Math.min(x, window.innerWidth - r.width - 4)) + 'px';
    m.style.top = Math.max(4, Math.min(y, window.innerHeight - r.height - 4)) + 'px';
  }
  function hideMenu() { if (menu) menu.hidden = true; }

  document.addEventListener('contextmenu', function (e) {
    if (!e.target.closest) return;
    if (!e.target.closest('#ribbon .panel, #ribbon #tabs')) return;
    if (e.target.closest('input, textarea, select')) return;
    e.preventDefault();
    showMenu(e.clientX, e.clientY);
  });
  document.addEventListener('pointerdown', function (e) {
    if (menu && !menu.hidden && !e.target.closest('#ribbon-ctx-menu')) hideMenu();
  }, true);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') hideMenu();
  });

  /* 啟動：先套預設，再等 app init 讀完 store 後套用已存設定；
     v8 偏好設定 applyPrefs 也會呼叫 RibbonDisplay.apply。 */
  apply(current);
  var tries = 0;
  var timer = setInterval(function () {
    tries++;
    if (applyFromPrefs() || tries > 40) clearInterval(timer);
  }, 150);


  /* ribbon 溢出「更多」按鈕：面板比視窗寬時出現，點擊橫捲，所有功能可達 */
  var moreBtn = document.createElement('button');
  moreBtn.id = 'ribbon-more';
  moreBtn.type = 'button';
  moreBtn.title = '更多功能（向右捲動功能區）';
  moreBtn.textContent = '›';
  moreBtn.hidden = true;
  var ribbon = document.querySelector('#ribbon');
  if (ribbon) ribbon.appendChild(moreBtn);
  function activePanel() { return document.querySelector('.panel.active'); }
  function fitRibbon() {
    var p = activePanel(); if (!p) return;
    // 依實際溢出逐級收納（不只看視窗寬）：縮圖示/標籤/控制格直到放得下
    for (var lvl = 0; lvl <= 3; lvl++) {
      document.body.classList.remove('rb-fit-1','rb-fit-2','rb-fit-3');
      if (lvl) document.body.classList.add('rb-fit-' + lvl);
      if (p.scrollWidth <= p.clientWidth + 4) break;
    }
  }
  function syncMore() {
    fitRibbon();
    var p = activePanel();
    if (!p) { moreBtn.hidden = true; return; }
    var overflow = p.scrollWidth > p.clientWidth + 4;
    var atEnd = p.scrollLeft + p.clientWidth >= p.scrollWidth - 4;
    moreBtn.hidden = !overflow || atEnd;
    moreBtn.textContent = '›';
  }
  moreBtn.addEventListener('click', function () {
    var p = activePanel();
    if (p) p.scrollBy({ left: Math.max(240, p.clientWidth * 0.6), behavior: 'smooth' });
    setTimeout(syncMore, 350);
  });
  document.addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('#tabs .tab')) setTimeout(syncMore, 60);
  });
  document.querySelectorAll('.panel').forEach(function (p) {
    p.addEventListener('scroll', syncMore);
  });
  window.addEventListener('resize', syncMore);
  setInterval(syncMore, 800);
  syncMore();
  window.RibbonOverflow = { sync: syncMore, fit: fitRibbon };

  window.RibbonDisplay = {
    apply: apply,
    applyFromPrefs: applyFromPrefs,
    get: function () { return Object.assign({}, current); },
    showMenu: showMenu,
    hideMenu: hideMenu,
    ICON_SIZES: ICON_SIZES.slice(),
    LABEL_MODES: LABEL_MODES.slice()
  };
})();
